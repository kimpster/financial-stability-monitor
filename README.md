# US Financial Stability Monitor

A **static, backend-free** dashboard mirroring the monthly- and daily-native
charts of the Federal Reserve's
[Financial Stability Report (November 2026)](https://www.federalreserve.gov/publications/files/financial-stability-report-20261113.pdf).
It refreshes its data every time you open the page. Unofficial; not affiliated
with the Fed.

## What it shows

The FSR's 23 monthly/daily-native charts split into **10 reproducible free**
and **13 subscription-locked**:

- **10 live chart cards** — Treasury yields, ACM term premium, S&P 500, VIX,
  ICE BofA corporate yields & OAS spreads, house-price growth, price-to-rent
  ratio, money market fund assets, stablecoin market cap.
- **13 charts omitted** — the remaining monthly-native FSR figures
  (PitchBook/LCD leveraged-loan data, MSCI RCA CRE prices, ICE McDash and
  Experian loan-level data, LSEG IBES estimates, tick-level microstructure,
  confidential Reg VV filings, ICI tables) need paid or confidential sources
  and are not shown.

## How it works (no backend)

Two data layers, freshest wins:

1. **Live browser fetch on every open.** DeFiLlama's API sends
   `Access-Control-Allow-Origin: *`, so the stablecoin chart is always live.
   FRED's CSV endpoint does not send CORS headers, so those charts use layer 2
   by default; set `PROXY_PREFIXES` in `app.js` if you run your own CORS relay
   (e.g. a free Cloudflare Worker) to make all FRED charts live too.
2. **Committed snapshots** (`data/snapshots.json`) — refreshed daily by the
   included GitHub Action (`.github/workflows/refresh.yml`) running
   `scripts/snapshot.py`, which fetches everything server-side (no CORS
   restrictions there) and commits the JSON.

Badges on each card tell you which layer you are looking at:
`LIVE · <date>` (browser fetch), `SNAPSHOT · <date>` (committed file),
`PROXY` (free substitute for the Fed's paid source).

## Deploy to GitHub Pages

1. Create a GitHub repository (e.g. `financial-stability-monitor`).
2. Push this folder as the repo root:
   ```bash
   git init
   git add .
   git commit -m "Financial Stability Monitor"
   git remote add origin git@github.com:<you>/financial-stability-monitor.git
   git branch -M main
   git push -u origin main
   ```
3. In GitHub: **Settings → Pages → Source: "Deploy from a branch"**, branch
   `main`, folder `/ (root)` → Save.
4. Your dashboard is live at `https://<you>.github.io/financial-stability-monitor/`.

That's it — GitHub Pages serves only the static files; the included Action
keeps the snapshot layer fresh daily at 12:00 UTC. (If you prefer no automated
commits, delete `.github/workflows/refresh.yml` and run
`python3 scripts/snapshot.py` yourself whenever you want to refresh.)

## Local development

```bash
python3 -m http.server 8123     # from this folder
open http://127.0.0.1:8123
python3 scripts/snapshot.py     # optional: refresh data/snapshots.json
```

## Chart roster & sources

| Fig | Chart | Source (free) | Native freq |
|-----|-------|---------------|-------------|
| 1.1 | Nominal Treasury yields | FRED `DGS2` `DGS10` (H.15) | daily |
| 1.2 | Treasury term premium | FRED `THREEFYTP10` (NY Fed ACM) — proxy | monthly |
| 1.4 | S&P 500 level | FRED `SP500` — proxy for forward P/E | daily |
| 1.6 | Equity market volatility | FRED `VIXCLS` (Cboe) | daily |
| 1.7 | Corporate bond yields | FRED `BAMLC0A0CMEY` `BAMLC0A4CBBBEY` `BAMLH0A0HYM2EY` (ICE BofA) | daily |
| 1.8 | Corporate bond spreads (OAS) | FRED `BAMLC0A0CM` `BAMLC0A4CBBB` `BAMLH0A0HYM2` (ICE BofA) | daily |
| 1.16 | House price growth (12m) | FRED `CSUSHPINSA` (Case-Shiller) — proxy | monthly |
| 1.18 | House price-to-rent | `CSUSHPINSA` ÷ `CUSR0000SEHA` (CPI rent) — proxy | monthly |
| 4.4 | Money market fund assets | FRED `MMMFFAQ027S` (Z.1) — quarterly proxy | quarterly |
| 4.5 | Stablecoin market cap | DeFiLlama API (live in browser) | daily |

Omitted (13): Figs 1.3, 1.5, 1.9, 1.10, 1.11, 1.13, 1.14, 2.9, 2.14, 2.16,
3.9, 4.7, 4.8 — paid/confidential sources; see `data/derived` catalog in the
parent project for the full source mapping of all 78 FSR exhibits.

## AI economy extension (Ramp AI Index)

Section 5 extends the FSR mirror with three charts from
[ramp.com/data/ai-index](https://ramp.com/data/ai-index) (not Fed figures;
Ramp's data covers its 85,000+ customer firms):

| Card | Chart | Endpoint | Grain |
|------|-------|----------|-------|
| R1 | AI token volume, by maker — weekly stacked bars, indexed (peak maker-week = 100) | `/data/ai-index/token-data/tokenVolumes` (`token_volume` × `maker`) | weekly |
| R2 | AI token spend, by maker — weekly stacked bars, indexed (peak maker-week = 100) | `/data/ai-index/token-data/tokenVolumes` (`token_spend` × `maker`) | weekly |
| R3 | AI token prices, blended ($/M tokens: OpenAI & Anthropic mix, OpenAI, Anthropic) — line chart | `/data/ai-index/token-data/tokenPrices` (`all_tokens`) | daily |

Ramp's endpoints serve no CORS headers, so these charts are fed by the daily
snapshot layer. The top-6 makers per metric are picked automatically by
latest-week value (labels travel in `RAMP_TV_LABELS` / `RAMP_TS_LABELS`), so
the roster updates as the ranking shifts without any code change. R1/R2
mirror Ramp's own presentation — stacked bars over all weekly periods, with
the remainder beyond the top 6 aggregated into an "Other" segment so stack
heights (total activity index) match ramp.com exactly.

## Caveats

- **FRED series IDs churn**: ICE BofA series were relaunched Dec 8, 2023
  (free history starts there; the Fed's own charts go back to the 1990s).
  If a chart 404s, find the new ID on fred.stlouisfed.org and update
  `scripts/snapshot.py` + `app.js`.
- **Proxies are approximations**: ACM ≠ the Fed's Blue Chip-based staff
  estimate; Case-Shiller ≠ Zillow/Cotality; Z.1 quarterly ≠ ICI monthly.
  Each card's note says exactly what differs.
- FSR chart definitions drift semiannually — reconcile against each new
  report (next: ~May 2027).

*Not investment advice. Verify against the linked sources before relying on
any figure.*
