#!/usr/bin/env python3
"""Refresh data/snapshots.json for the Financial Stability Monitor dashboard.

Fetches every series from free public sources (FRED CSV endpoints + DeFiLlama
API) and writes one compact JSON file that the static site loads as its
always-available data layer. Server-side fetches are not subject to browser
CORS restrictions, which is why this works even though the browser cannot
read fred.stlouisfed.org directly.

Run from the dashboard root:
    python3 scripts/snapshot.py            # writes data/snapshots.json
    python3 scripts/snapshot.py --out FILE

Only uses the Python standard library. Used by the included GitHub Action
(.github/workflows/refresh.yml) to commit fresh snapshots daily.
"""
import argparse
import json
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

UA = "financial-stability-monitor/1.0 (static GitHub Pages snapshot script)"
FRED_CSV = "https://fred.stlouisfed.org/graph/fredgraph.csv?id={sid}&cosd={cosd}"

# series id -> history start (chosen to match the Fed's FSR chart windows)
FRED_SERIES = {
    "DGS2":            "1998-01-01",  # Fig 1.1  2-year Treasury yield
    "DGS10":           "1998-01-01",  # Fig 1.1  10-year Treasury yield
    "THREEFYTP10":     "1987-01-01",  # Fig 1.2  ACM 10y term premium (proxy)
    "SP500":           "2016-12-01",  # Fig 1.4  S&P 500 level (context proxy)
    "VIXCLS":          "1998-01-01",  # Fig 1.6  Cboe VIX
    "BAMLC0A0CMEY":    "1996-12-01",  # Fig 1.7  US corporate effective yield
    "BAMLC0A4CBBBEY":  "2023-12-08",  # Fig 1.7  BBB effective yield (short)
    "BAMLH0A0HYM2EY":  "1996-12-01",  # Fig 1.7  High-yield effective yield
    "BAMLC0A0CM":      "1996-12-01",  # Fig 1.8  US corporate OAS
    "BAMLC0A4CBBB":    "2023-12-08",  # Fig 1.8  BBB OAS (short after relaunch)
    "BAMLH0A0HYM2":    "1996-12-01",  # Fig 1.8  High-yield OAS
    "CSUSHPINSA":      "1987-01-01",  # Fig 1.16/1.18  Case-Shiller national
    "CUSR0000SEHA":    "1998-01-01",  # Fig 1.18  CPI rent of primary residence
    "MMMFFAQ027S":     "1970-01-01",  # Fig 4.4   MMF total financial assets ($mm)
}
LLAMA_TOTAL = "https://stablecoins.llama.fi/stablecoincharts/all"
LLAMA_CURRENT = "https://stablecoins.llama.fi/stablecoins?includePrices=false"

# Ramp AI Index (https://ramp.com/data/ai-index) — weekly token volume/spend
# by maker (indexed, 100 = single busiest maker-week per metric) and daily
# blended price per million tokens. The version query param is optional.
RAMP_VOLUMES = "https://ramp.com/data/ai-index/token-data/tokenVolumes"
RAMP_PRICES = "https://ramp.com/data/ai-index/token-data/tokenPrices"
RAMP_TOP_MAKERS = 6


def fetch_ramp_makers():
    """Weekly indexed token volume and spend by maker, top N by latest week.

    Ramp's own UI stacks all makers, so the remainder beyond the top N is
    summed into an Other series, keeping stack heights (total activity
    index) exact. Dates are keyed by period_end ("week ending ...").
    """
    data = json.loads(get(RAMP_VOLUMES))
    out = {}
    for metric, prefix in (("token_volume", "RAMP_TV"), ("token_spend", "RAMP_TS")):
        rows = [r for r in data if r["metric_key"] == metric
                and r["dimension_type"] == "maker"]
        latest = max(r["period_start"] for r in rows)
        top = sorted((r for r in rows if r["period_start"] == latest),
                     key=lambda r: -r["metric_value"])[:RAMP_TOP_MAKERS]
        top_keys = {r["series_key"] for r in top}
        labels = []
        for i, maker in enumerate(top, 1):
            labels.append(maker["series_label"])
            series = sorted(
                (r for r in rows if r["series_key"] == maker["series_key"]),
                key=lambda r: r["period_start"])
            out[f"{prefix}_{i}"] = [
                [r["period_end"], round(r["metric_value"], 4)] for r in series]
        other = {}
        for r in rows:
            if r["series_key"] not in top_keys:
                other[r["period_end"]] = other.get(r["period_end"], 0) + r["metric_value"]
        out[f"{prefix}_OTHER"] = [[d, round(v, 4)]
                                  for d, v in sorted(other.items()) if v > 0]
        out[f"{prefix}_LABELS"] = labels
        if not top or not out[f"{prefix}_1"]:
            raise ValueError(f"no maker rows returned for {metric}")
    return out


def fetch_ramp_prices():
    """Daily price per million tokens (all_tokens = Ramp's 'blended' view)."""
    data = json.loads(get(RAMP_PRICES))
    names = {"blend": "RAMP_PRICE_BLEND", "openai": "RAMP_PRICE_OPENAI",
             "anthropic": "RAMP_PRICE_ANTHROPIC"}
    out = {}
    for series_key, out_key in names.items():
        rows = sorted(
            (r for r in data if r["series_key"] == series_key
             and r["token_type"] == "all_tokens"),
            key=lambda r: r["usage_date"])
        if not rows:
            raise ValueError(f"no price rows returned for {series_key}")
        out[out_key] = [[r["usage_date"], round(r["price_per_million"], 4)]
                        for r in rows]
    return out


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=90) as resp:
        return resp.read()


def fetch_fred(sid, cosd):
    body = get(FRED_CSV.format(sid=sid, cosd=cosd)).decode("utf-8")
    lines = body.strip().split("\n")[1:]          # drop header row
    out = []
    for ln in lines:
        date, val = ln.split(",", 1)
        val = val.strip()
        if val not in ("", ".", "NA"):
            out.append([date, float(val)])
    if not out:
        raise ValueError(f"no observations returned for {sid}")
    return out


def fetch_llama_total():
    data = json.loads(get(LLAMA_TOTAL))
    out = []
    for pt in data:
        ts = int(pt["date"])
        val = (pt.get("totalCirculating") or {}).get("peggedUSD")
        if val:
            day = datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%d")
            out.append([day, round(val / 1e9, 2)])
    if not out:
        raise ValueError("no DeFiLlama total history returned")
    return out


def fetch_llama_composition():
    data = json.loads(get(LLAMA_CURRENT))["peggedAssets"]
    usd = [a for a in data if (a.get("circulating") or {}).get("peggedUSD")]
    usd.sort(key=lambda a: -a["circulating"]["peggedUSD"])
    total = sum(a["circulating"]["peggedUSD"] for a in usd)
    return {
        "total_billions": round(total / 1e9, 1),
        "top": [
            {
                "symbol": a["symbol"],
                "name": a["name"],
                "billions": round(a["circulating"]["peggedUSD"] / 1e9, 1),
            }
            for a in usd[:6]
        ],
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="data/snapshots.json")
    args = ap.parse_args()

    series = {}
    for sid, cosd in FRED_SERIES.items():
        for attempt in range(3):
            try:
                series[sid] = fetch_fred(sid, cosd)
                print(f"  {sid:<16} {len(series[sid]):>6} obs  "
                      f"through {series[sid][-1][0]}")
                break
            except Exception as exc:
                if attempt == 2:
                    raise
                print(f"  {sid:<16} retry after error: {exc}")
                time.sleep(3)

    series["LLAMA_TOTAL"] = fetch_llama_total()
    print(f"  {'LLAMA_TOTAL':<16} {len(series['LLAMA_TOTAL']):>6} obs  "
          f"through {series['LLAMA_TOTAL'][-1][0]}")
    composition = fetch_llama_composition()
    print(f"  stablecoin total: ${composition['total_billions']}B "
          f"(top: {', '.join(a['symbol'] for a in composition['top'])})")

    ramp = fetch_ramp_makers()
    series.update(ramp)
    print(f"  {'RAMP makers':<16} {ramp['RAMP_TV_LABELS']}")
    ramp_prices = fetch_ramp_prices()
    series.update(ramp_prices)
    print(f"  {'RAMP prices':<16} {len(ramp_prices['RAMP_PRICE_BLEND']):>6} obs  "
          f"through {ramp_prices['RAMP_PRICE_BLEND'][-1][0]}")

    snap = {
        "fetched": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ"),
        "series": series,
        "stablecoin_composition": composition,
    }
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(snap, separators=(",", ":")))
    print(f"wrote {out} ({out.stat().st_size / 1e6:.2f} MB)")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"snapshot failed: {exc}", file=sys.stderr)
        sys.exit(1)
