/* app.js — Financial Stability Monitor.
 *
 * Mirrors the monthly & daily-native charts of the Federal Reserve's
 * Financial Stability Report (November 2026) using free public data.
 *
 * Data layers, in order of freshness:
 *   1. LIVE browser fetch on open — DeFiLlama (CORS-open API), and FRED if
 *      the browser can reach it (FRED currently blocks cross-origin reads;
 *      enable PROXY_PREFIXES below if you run your own CORS relay).
 *   2. Committed snapshot (data/snapshots.json, refreshed daily by the
 *      included GitHub Action or scripts/snapshot.py) — always available.
 */
(function () {
  "use strict";

  var FRED_CSV = "https://fred.stlouisfed.org/graph/fredgraph.csv?id=";
  var LLAMA_TOTAL = "https://stablecoins.llama.fi/stablecoincharts/all";
  var SNAPSHOT_URL = "data/snapshots.json";

  // Optional: URLs that prefix a target URL to relay it with CORS headers,
  // e.g. ["https://your-worker.example.workers.dev/?url="]. The direct
  // fetch is always attempted first; snapshots remain the fallback.
  var PROXY_PREFIXES = [];

  var FETCH_TIMEOUT_MS = 10000;

  // ---------------------------------------------------------------- specs
  var CHARTS = [
    {
      fig: "1.1", pillar: 1, freq: "monthly", title: "Nominal Treasury yields",
      note: "2-year and 10-year constant-maturity Treasury yields, averaged within each calendar month — the same method as Fed Figure 1.1.",
      unit: "%", decimals: 2, transform: "monthlyAvg", live: "fred",
      series: [
        { key: "DGS2", label: "2-year", color: "#2563eb", cosd: "1998-01-01" },
        { key: "DGS10", label: "10-year", color: "#0f766e", cosd: "1998-01-01" },
      ],
      source: { label: "Fed H.15 via FRED", url: "https://fred.stlouisfed.org/series/DGS10" },
    },
    {
      fig: "1.2", pillar: 1, freq: "monthly", title: "Treasury term premium (ACM)", proxy: true,
      note: "Fed Figure 1.2 charts a staff estimate from Treasury yields and Blue Chip forecasts. This mirrors it with the free NY Fed ACM 10-year term premium, monthly-averaged.",
      unit: " pp", decimals: 2, transform: "monthlyAvg", live: "fred",
      series: [
        { key: "THREEFYTP10", label: "10-year term premium", color: "#7c3aed", cosd: "1987-01-01" },
      ],
      source: { label: "NY Fed ACM via FRED", url: "https://fred.stlouisfed.org/series/THREEFYTP10" },
    },
    {
      fig: "1.4", pillar: 1, freq: "daily", title: "S&P 500 (index level)", proxy: true,
      note: "Fed Figure 1.4 charts the forward P/E ratio, which requires IBES earnings estimates (subscription). The free index level is shown as market context.",
      unit: "", decimals: 0, transform: "none", live: "fred",
      series: [
        { key: "SP500", label: "S&P 500", color: "#b45309", cosd: "2016-12-01" },
      ],
      source: { label: "S&P via FRED", url: "https://fred.stlouisfed.org/series/SP500" },
    },
    {
      fig: "1.6", pillar: 1, freq: "daily", title: "Equity market volatility",
      note: "Cboe VIX (daily). Fed Figure 1.6 also includes realized volatility from intraday returns, which is not public.",
      unit: "", decimals: 1, transform: "none", live: "fred",
      series: [
        { key: "VIXCLS", label: "VIX", color: "#dc2626", cosd: "1998-01-01" },
      ],
      source: { label: "Cboe via FRED", url: "https://fred.stlouisfed.org/series/VIXCLS" },
    },
    {
      fig: "1.7", pillar: 1, freq: "daily", title: "Corporate bond yields",
      note: "ICE BofA effective yields (daily). FRED relaunched its ICE BofA series on Dec 8, 2023 — free history starts there; the Fed’s chart reaches back to the 1990s.",
      unit: "%", decimals: 2, transform: "none", live: "fred",
      series: [
        { key: "BAMLC0A0CMEY", label: "US corporate", color: "#0f766e", cosd: "2023-12-08" },
        { key: "BAMLC0A4CBBBEY", label: "BBB", color: "#f59e0b", cosd: "2023-12-08" },
        { key: "BAMLH0A0HYM2EY", label: "High yield", color: "#dc2626", cosd: "2023-12-08" },
      ],
      source: { label: "ICE BofA via FRED", url: "https://fred.stlouisfed.org/series/BAMLC0A0CMEY" },
    },
    {
      fig: "1.8", pillar: 1, freq: "daily", title: "Corporate bond spreads (OAS)",
      note: "ICE BofA option-adjusted spreads (daily). Same Dec 2023 history restart as the yield chart.",
      unit: " pp", decimals: 2, transform: "none", live: "fred",
      series: [
        { key: "BAMLC0A0CM", label: "US corporate", color: "#0f766e", cosd: "2023-12-08" },
        { key: "BAMLC0A4CBBB", label: "BBB", color: "#f59e0b", cosd: "2023-12-08" },
        { key: "BAMLH0A0HYM2", label: "High yield", color: "#dc2626", cosd: "2023-12-08" },
      ],
      source: { label: "ICE BofA via FRED", url: "https://fred.stlouisfed.org/series/BAMLH0A0HYM2" },
    },
    {
      fig: "1.16", pillar: 1, freq: "monthly", title: "House price growth (12-month %)", proxy: true,
      note: "Fed Figure 1.16 combines Zillow, Cotality and Case-Shiller measures. This mirrors it with the S&P Case-Shiller U.S. National index (monthly, ~2-month lag).",
      unit: "%", decimals: 1, transform: "yoy", live: "fred",
      series: [
        { key: "CSUSHPINSA", label: "Case-Shiller national", color: "#2563eb", cosd: "1987-01-01" },
      ],
      source: { label: "Case-Shiller via FRED", url: "https://fred.stlouisfed.org/series/CSUSHPINSA" },
    },
    {
      fig: "1.18", pillar: 1, freq: "monthly", title: "House price-to-rent ratio (proxy)", proxy: true,
      note: "Fed Figure 1.18 uses Zillow prices and rents. This proxy rebases Case-Shiller prices and CPI rent-of-primary-residence to Jan 1998 = 100 and plots the ratio.",
      unit: "", decimals: 1, transform: "ratio", live: "fred",
      series: [
        { key: "CSUSHPINSA", denomKey: "CUSR0000SEHA", label: "Price ÷ rent", color: "#2563eb", cosd: "1998-01-01" },
      ],
      source: { label: "Case-Shiller & BLS CPI via FRED", url: "https://fred.stlouisfed.org/series/CSUSHPINSA" },
    },
    {
      fig: "4.4", pillar: 4, freq: "quarterly", title: "Money market fund assets", proxy: true,
      note: "Fed Figure 4.4 uses monthly ICI data (free tables, no public API). Public substitute: Z.1 quarterly series — quarterly, not monthly.",
      unit: " $T", decimals: 2, transform: "trillions", live: "fred",
      series: [
        { key: "MMMFFAQ027S", label: "MMF total financial assets", color: "#4338ca", cosd: "1970-01-01" },
      ],
      source: { label: "Z.1 via FRED", url: "https://fred.stlouisfed.org/series/MMMFFAQ027S" },
    },
    {
      fig: "4.5", pillar: 4, freq: "daily", title: "Total stablecoin market capitalization",
      note: "DeFiLlama — the same source the Fed cites for Figure 4.5. Fetched live in your browser on every page open.",
      unit: " $B", decimals: 0, transform: "none", live: "llama",
      series: [
        { key: "LLAMA_TOTAL", label: "USD-pegged stablecoins", color: "#16a34a" },
      ],
      source: { label: "DeFiLlama API", url: "https://defillama.com/stablecoins" },
      composition: true,
    },
    {
      fig: "R1", pillar: 5, freq: "weekly", type: "bar", wide: true,
      title: "AI token volume, by maker",
      note: "Not an FSR chart — extension. Weekly stacked bars of token consumption by model maker across Ramp’s 85,000+ customer firms, indexed so 100 = the single busiest maker-week (Ramp’s own presentation). Mirrors ramp.com/data/ai-index (token volume, by maker).",
      unit: " idx", decimals: 1, transform: "none", live: "snapshot",
      series: [
        { key: "RAMP_TV_1", label: "Maker 1", color: "#d97706" },
        { key: "RAMP_TV_2", label: "Maker 2", color: "#2563eb" },
        { key: "RAMP_TV_3", label: "Maker 3", color: "#64748b" },
        { key: "RAMP_TV_4", label: "Maker 4", color: "#10b981" },
        { key: "RAMP_TV_5", label: "Maker 5", color: "#ef4444" },
        { key: "RAMP_TV_6", label: "Maker 6", color: "#7c3aed" },
        { key: "RAMP_TV_OTHER", label: "Other", color: "#cbd5e1", footer: false },
      ],
      source: { label: "Ramp AI Index ↗", url: "https://ramp.com/data/ai-index?metric=token-volume&detail=maker&mode=volume" },
      rampLabels: "RAMP_TV_LABELS",
    },
    {
      fig: "R2", pillar: 5, freq: "weekly", type: "bar", wide: true,
      title: "AI token spend, by maker",
      note: "Not an FSR chart — extension. Weekly stacked bars of AI spend (token basis) by model maker across Ramp’s customer firms, indexed so 100 = the single busiest maker-week (Ramp’s own presentation). Mirrors ramp.com/data/ai-index (token spend, by maker).",
      unit: " idx", decimals: 1, transform: "none", live: "snapshot",
      series: [
        { key: "RAMP_TS_1", label: "Maker 1", color: "#d97706" },
        { key: "RAMP_TS_2", label: "Maker 2", color: "#2563eb" },
        { key: "RAMP_TS_3", label: "Maker 3", color: "#64748b" },
        { key: "RAMP_TS_4", label: "Maker 4", color: "#10b981" },
        { key: "RAMP_TS_5", label: "Maker 5", color: "#ef4444" },
        { key: "RAMP_TS_6", label: "Maker 6", color: "#7c3aed" },
        { key: "RAMP_TS_OTHER", label: "Other", color: "#cbd5e1", footer: false },
      ],
      source: { label: "Ramp AI Index ↗", url: "https://ramp.com/data/ai-index?metric=token-spend&detail=maker&mode=volume" },
      rampLabels: "RAMP_TS_LABELS",
    },
    {
      fig: "R3", pillar: 5, freq: "daily", title: "AI token prices (blended)",
      note: "Not an FSR chart — extension. Price per million tokens across Ramp’s customer base, all token types blended: the Ramp “OpenAI & Anthropic” mix alongside each maker. Daily; mirrors ramp.com/data/ai-index (token prices, blended).",
      unit: " $/Mtok", decimals: 2, transform: "none", live: "snapshot",
      series: [
        { key: "RAMP_PRICE_BLEND", label: "OpenAI & Anthropic blend", color: "#4338ca" },
        { key: "RAMP_PRICE_OPENAI", label: "OpenAI", color: "#0ea5e9" },
        { key: "RAMP_PRICE_ANTHROPIC", label: "Anthropic", color: "#d97706" },
      ],
      source: { label: "Ramp AI Index ↗", url: "https://ramp.com/data/ai-index?metric=token-price&detail=blended" },
    },
  ];

  // 13 further monthly-native FSR charts (leveraged-loan spreads, CRE price
  // indexes, loan-level consumer data, IBES estimates, tick-level
  // microstructure, Reg VV filings, ICI tables) need paid or confidential
  // sources and are omitted from this dashboard.
  var TOTAL_NATIVE = 23;

  var PILLARS = {
    1: { name: "1 · Asset valuations", grid: "grid-1" },
    2: { name: "2 · Borrowing by businesses & households", grid: "grid-2" },
    3: { name: "3 · Leverage in the financial sector", grid: "grid-3" },
    4: { name: "4 · Funding risk", grid: "grid-4" },
    5: { name: "5 · AI economy — Ramp AI Index (extension)", grid: "grid-5" },
  };

  // ------------------------------------------------------------ transforms
  function monthlyAvg(points) {
    var acc = {};
    points.forEach(function (p) {
      var ym = p[0].slice(0, 7);
      (acc[ym] = acc[ym] || [0, 0]);
      acc[ym][0] += p[1]; acc[ym][1]++;
    });
    return Object.keys(acc).sort().map(function (ym) {
      return [ym + "-01", acc[ym][0] / acc[ym][1]];
    });
  }

  function yoy(points) {
    var map = {};
    points.forEach(function (p) { map[p[0]] = p[1]; });
    return points.filter(function (p, i) {
      return i >= 12;
    }).map(function (p) {
      var prevY = (+p[0].slice(0, 4) - 1) + p[0].slice(4); // "2025-09-01" -> "2024-09-01"
      var prev = map[prevY];
      return prev !== undefined ? [p[0], (p[1] / prev - 1) * 100] : null;
    }).filter(Boolean);
  }

  function ratio(points, denomPoints) {
    var denom = {};
    denomPoints.forEach(function (p) { denom[p[0]] = p[1]; });
    var shared = points.filter(function (p) { return denom[p[0]] !== undefined; });
    if (!shared.length) return [];
    var baseA = shared[0][1], baseB = denom[shared[0][0]];
    return shared.map(function (p) {
      return [p[0], (p[1] / baseA) / (denom[p[0]] / baseB) * 100];
    });
  }

  function trillions(points) {
    return points.map(function (p) { return [p[0], p[1] / 1e6]; });
  }

  function applyTransform(spec, seriesData) {
    if (spec.transform === "ratio") {
      var denom = seriesData[spec.series[0].denomKey] || [];
      return [ratio(seriesData[spec.series[0].key] || [], denom)];
    }
    return spec.series.map(function (s) {
      var pts = seriesData[s.key] || [];
      if (spec.transform === "monthlyAvg") pts = monthlyAvg(pts);
      else if (spec.transform === "yoy") pts = yoy(pts);
      else if (spec.transform === "trillions") pts = trillions(pts);
      return pts;
    });
  }

  // ---------------------------------------------------------------- fetch
  function timedFetch(url) {
    var ctl = new AbortController();
    var timer = setTimeout(function () { ctl.abort(); }, FETCH_TIMEOUT_MS);
    return fetch(url, { signal: ctl.signal, cache: "no-store" })
      .then(function (r) {
        clearTimeout(timer);
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.text();
      });
  }

  function parseFredCsv(text) {
    var lines = text.trim().split("\n").slice(1);
    var out = [];
    for (var i = 0; i < lines.length; i++) {
      var parts = lines[i].split(",");
      if (parts.length < 2) continue;
      var v = parts[1].trim();
      if (v === "." || v === "" || v === "NA") continue;
      out.push([parts[0], parseFloat(v)]);
    }
    return out;
  }

  function fetchFredWithFallbacks(sid, cosd) {
    var target = FRED_CSV + sid + (cosd ? "&cosd=" + cosd : "");
    return timedFetch(target).catch(function () {
      if (!PROXY_PREFIXES.length) throw new Error("direct fetch blocked");
      var chain = Promise.reject();
      PROXY_PREFIXES.forEach(function (prefix) {
        chain = chain.catch(function () {
          return timedFetch(prefix + encodeURIComponent(target));
        });
      });
      return chain;
    }).then(parseFredCsv);
  }

  function fetchLlamaTotal() {
    return timedFetch(LLAMA_TOTAL).then(function (text) {
      return JSON.parse(text).map(function (pt) {
        var v = (pt.totalCirculating || {}).peggedUSD;
        if (!v) return null;
        var d = new Date(parseInt(pt.date, 10) * 1000);
        return [d.toISOString().slice(0, 10), Math.round(v / 1e9)];
      }).filter(Boolean);
    });
  }

  function fetchLlamaComposition() {
    var url = "https://stablecoins.llama.fi/stablecoins?includePrices=false";
    return timedFetch(url).then(function (text) {
      var assets = JSON.parse(text).peggedAssets
        .filter(function (a) { return (a.circulating || {}).peggedUSD; })
        .sort(function (a, b) {
          return b.circulating.peggedUSD - a.circulating.peggedUSD;
        });
      var total = assets.reduce(function (s, a) {
        return s + a.circulating.peggedUSD;
      }, 0);
      return {
        total_billions: Math.round(total / 1e9 * 10) / 10,
        top: assets.slice(0, 6).map(function (a) {
          return {
            symbol: a.symbol,
            name: a.name,
            billions: Math.round(a.circulating.peggedUSD / 1e9 * 10) / 10,
          };
        }),
      };
    });
  }

  // ---------------------------------------------------------------- render
  var tooltip = null;
  var liveCounts = { live: 0, snap: 0 };
  var dataThrough = "";

  function fmtVal(v, dec) { return v.toFixed(dec); }

  function delta(points, dec, freqLabel) {
    if (points.length < 2) return "";
    var last = points[points.length - 1];
    var target = new Date(new Date(last[0]).getTime() - 30 * 864e5)
      .toISOString().slice(0, 10);
    var prev = null;
    for (var i = points.length - 2; i >= 0; i--) {
      if (points[i][0] <= target) { prev = points[i]; break; }
    }
    if (!prev) prev = points[points.length - 2];
    var d = last[1] - prev[1];
    var arrow = d > 0.005 ? "▲" : d < -0.005 ? "▼" : "▬";
    var cls = d > 0.005 ? "up" : d < -0.005 ? "down" : "flat";
    return '<span class="delta ' + cls + '">' + arrow + " " +
           fmtVal(Math.abs(d), dec) + (freqLabel || " / 30d") + "</span>";
  }

  function badge(kind, text) {
    return '<span class="badge ' + kind + '">' + text + "</span>";
  }

  function chartCard(spec, kind, asOf) {
    var id = "chart-" + spec.fig.replace(".", "-");
    var badges = badge(kind === "live" ? "b-live" : "b-snap",
      (kind === "live" ? "LIVE" : "SNAPSHOT") + (asOf ? " · " + asOf : "")) +
      badge("b-freq", spec.freq) +
      (spec.proxy ? badge("b-proxy", "PROXY") : "");
    var html =
      '<article class="card' + (spec.wide ? " card-wide" : "") + '" id="' + id + '">' +
        '<div class="card-head">' +
          '<div class="card-title">' +
            '<span class="fig-chip">' + spec.fig + "</span>" +
            "<h3>" + spec.title + "</h3>" +
          "</div>" +
          '<div class="card-badges">' + badges + "</div>" +
        "</div>" +
        '<p class="card-note">' + spec.note + "</p>" +
        '<div class="chart-wrap" data-chart="' + spec.fig + '">' +
          '<div class="legend" data-legend="' + spec.fig + '"></div>' +
          '<div class="chart" data-plot="' + spec.fig + '"></div>' +
          (spec.composition
            ? '<div class="composition" data-composition="' + spec.fig + '"></div>'
            : "") +
        "</div>" +
        '<footer class="card-foot">' +
          '<span class="foot-values" data-values="' + spec.fig + '"></span>' +
          '<a class="src" href="' + spec.source.url + '" target="_blank" rel="noopener">' +
            spec.source.label + " ↗</a>" +
        "</footer>" +
      "</article>";
    return html;
  }

  function renderChart(spec, seriesData, kind, snapMeta) {
    var transformed = applyTransform(spec, seriesData);
    var rendered = spec.series.map(function (s, i) {
      return { label: s.label, color: s.color, points: transformed[i] };
    }).filter(function (s) { return s.points.length; });
    if (!rendered.length) return;

    var plot = document.querySelector('[data-plot="' + spec.fig + '"]');
    var legend = document.querySelector('[data-legend="' + spec.fig + '"]');
    var values = document.querySelector('[data-values="' + spec.fig + '"]');
    if (!plot) return;

    if (spec.type === "bar") {
      window.renderBarChart(plot, {
        series: rendered, decimals: spec.decimals, unit: spec.unit,
        height: 260, tooltip: tooltip,
      });
    } else {
      window.renderLineChart(plot, {
        series: rendered, decimals: spec.decimals, unit: spec.unit,
        yZero: spec.fig === "1.16", height: 240, tooltip: tooltip,
      });
    }

    var lastDate = "";
    rendered.forEach(function (s) {
      var d = s.points[s.points.length - 1][0];
      if (d > lastDate) lastDate = d;
    });

    legend.innerHTML = rendered.map(function (s) {
      return '<span class="lg-item"><span class="lg-dot" style="background:' +
        s.color + '"></span>' + s.label + "</span>";
    }).join("");

    var freqLabel = spec.freq === "quarterly" ? " / qtr" : " / 30d";
    var footerSeries = rendered.filter(function (s, i) {
      return spec.series[i] && spec.series[i].footer !== false;
    });
    values.innerHTML = footerSeries.map(function (s, i) {
      var v = s.points[s.points.length - 1];
      return '<span class="latest"><b>' + fmtVal(v[1], spec.decimals) +
        (spec.unit || "") + "</b> " + s.label + " " +
        delta(s.points, spec.decimals, freqLabel) + "</span>";
    }).join("") + '<span class="asof">as of ' + lastDate + "</span>";

    if (spec.composition && snapMeta && snapMeta.stablecoin_composition) {
      var comp = snapMeta.stablecoin_composition;
      var el = document.querySelector('[data-composition="' + spec.fig + '"]');
      var parts = comp.top.slice(0, 5).map(function (a) {
        var pct = Math.round(a.billions / comp.total_billions * 100);
        return a.symbol + " " + pct + "%";
      }).join(" · ");
      el.innerHTML = "Composition: " + parts + " — total $" + comp.total_billions + "B";
    }

    var card = document.getElementById("chart-" + spec.fig.replace(".", "-"));
    if (card) {
      var badgeEl = card.querySelector(".card-badges .badge:first-child");
      var label = (kind === "live" ? "LIVE" : "SNAPSHOT") + " · " + lastDate;
      badgeEl.className = "badge " + (kind === "live" ? "b-live" : "b-snap");
      badgeEl.textContent = label;
      if (kind === "live") {
        card.classList.remove("stale");
      } else if (snapMeta && snapMeta.fetched) {
        card.classList.add("stale");
      }
    }
    if (lastDate > dataThrough) dataThrough = lastDate;
  }

  function renderSummary() {
    var el = document.getElementById("summary");
    var fsr = CHARTS.filter(function (c) { return c.pillar <= 4; }).length;
    var ramp = CHARTS.length - fsr;
    el.innerHTML =
      '<span class="chip"><b>' + fsr + "</b> of <b>" + TOTAL_NATIVE +
      '</b> monthly-native FSR charts reproduced free</span>' +
      '<span class="chip">' + badge("b-live", liveCounts.live + " live") + "</span>" +
      '<span class="chip">' + badge("b-snap", liveCounts.snap + " snapshot-fed") + "</span>" +
      (dataThrough ? '<span class="chip">data through <b>' + dataThrough + "</b></span>" : "") +
      '<span class="chip">+ <b>' + ramp + "</b> AI Index charts (Ramp)</span>" +
      '<span class="chip">FSR data close: <b>Oct 28, 2026</b></span>';
  }

  // ---------------------------------------------------------------- boot
  function boot() {
    tooltip = document.getElementById("tooltip");
    // the tooltip is positioned in document coordinates; hide it on scroll
    // so it never sits detached from the cursor mid-page
    window.addEventListener("scroll", function () { tooltip.hidden = true; },
                            { passive: true });
    var loading =
      '<article class="card"><p class="card-note">Loading data…</p></article>';
    Object.keys(PILLARS).forEach(function (p) {
      document.getElementById(PILLARS[p].grid).innerHTML = loading;
    });

    fetch(SNAPSHOT_URL, { cache: "no-store" })
      .then(function (r) { return r.json(); })
      .catch(function () { throw new Error("snapshot load failed"); })
      .then(function (snap) {
        // build grids; hide pillars with no reproducible charts
        Object.keys(PILLARS).forEach(function (p) {
          var grid = document.getElementById(PILLARS[p].grid);
          grid.innerHTML = CHARTS.filter(function (c) { return c.pillar === +p; })
            .map(function (c) { return chartCard(c, "snap", ""); }).join("");
          if (!grid.children.length) {
            document.getElementById("p" + p).style.display = "none";
          }
        });

        // fill dynamic Ramp maker labels from the snapshot meta arrays
        CHARTS.forEach(function (spec) {
          if (spec.rampLabels && Array.isArray(snap.series[spec.rampLabels])) {
            spec.series.forEach(function (s, i) {
              var lbl = snap.series[spec.rampLabels][i];
              if (lbl) s.label = lbl;
            });
          }
        });

        // render from snapshot data
        CHARTS.forEach(function (spec) {
          var seriesData = {};
          spec.series.forEach(function (s) {
            seriesData[s.key] = snap.series[s.key];
            if (s.denomKey) seriesData[s.denomKey] = snap.series[s.denomKey];
          });
          try { renderChart(spec, seriesData, "snap", snap); } catch (e) { /* keep others */ }
        });
        liveCounts.snap = CHARTS.length;
        renderSummary();
        return snap;
      })
      .then(function (snap) {
        // live upgrades — DeFiLlama always; FRED only if browser can reach it
        var llamaChart = CHARTS.filter(function (c) { return c.fig === "4.5"; })[0];
        Promise.all([fetchLlamaTotal(), fetchLlamaComposition()])
          .then(function (res) {
            renderChart(llamaChart, { LLAMA_TOTAL: res[0] }, "live",
                        { stablecoin_composition: res[1] });
            liveCounts.snap--; liveCounts.live++;
            renderSummary();
          })
          .catch(function () { /* snapshot stays */ });

        // probe once whether FRED is readable from the browser
        fetchFredWithFallbacks("VIXCLS", "2026-01-01")
          .then(function () {
            CHARTS.forEach(function (spec) {
              if (spec.live !== "fred") return;
              var jobs = spec.series.map(function (s) {
                return fetchFredWithFallbacks(s.key, s.cosd);
              });
              var denom = spec.series[0].denomKey;
              if (denom) {
                jobs.push(fetchFredWithFallbacks(denom, spec.series[0].cosd));
              }
              Promise.all(jobs).then(function (results) {
                var seriesData = {};
                spec.series.forEach(function (s, i) {
                  seriesData[s.key] = results[i];
                });
                if (denom) seriesData[denom] = results[results.length - 1];
                renderChart(spec, seriesData, "live", snap);
                liveCounts.snap--; liveCounts.live++;
                renderSummary();
              }).catch(function () { /* keep snapshot */ });
            });
          })
          .catch(function () { /* FRED unreadable from browser — snapshots stay */ });
      })
      .catch(function (err) {
        Object.keys(PILLARS).forEach(function (p) {
          document.getElementById(PILLARS[p].grid).innerHTML =
            '<article class="card"><p class="card-note">Could not load data: ' +
            err.message + "</p></article>";
        });
      });
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
