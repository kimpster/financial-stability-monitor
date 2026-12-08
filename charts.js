/* charts.js — dependency-free SVG line-chart renderer.
 *
 * renderLineChart(container, cfg) -> {update, destroy}
 *   cfg.series: [{label, color, points: [["YYYY-MM-DD", number], ...]}]
 *   cfg.decimals, cfg.unit, cfg.yZero, cfg.height (px, default 250)
 *   cfg.tooltip (HTMLElement)  shared tooltip element
 */
(function () {
  "use strict";

  var SVG_NS = "http://www.w3.org/2000/svg";
  var MARGIN = { top: 14, right: 16, bottom: 24, left: 52 };

  function svgEl(name, attrs) {
    var node = document.createElementNS(SVG_NS, name);
    for (var k in attrs) node.setAttribute(k, attrs[k]);
    return node;
  }

  function niceTicks(min, max, count) {
    if (!isFinite(min) || !isFinite(max)) return [];
    if (min === max) { min -= 0.5; max += 0.5; }
    var span = max - min;
    var rough = span / Math.max(1, count - 1);
    var mag = Math.pow(10, Math.floor(Math.log(rough) / Math.LN10));
    var norm = rough / mag;
    var step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
    var out = [];
    for (var v = Math.ceil(min / step) * step; v <= max + step * 1e-6; v += step) {
      out.push(Math.abs(v) < step * 1e-6 ? 0 : +v.toFixed(10));
    }
    return out;
  }

  function fmtValue(v, decimals) {
    if (decimals === 0) return Math.round(v).toLocaleString("en-US");
    return v.toFixed(decimals);
  }

  function fmtTickDate(iso, spanYears) {
    var y = iso.slice(0, 4);
    if (spanYears > 3.5) return y;
    var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                   "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return months[+iso.slice(5, 7) - 1] + " ’" + y.slice(2);
  }

  function fmtFullDate(iso) {
    var months = ["January", "February", "March", "April", "May", "June",
                   "July", "August", "September", "October", "November",
                   "December"];
    return months[+iso.slice(5, 7) - 1] + " " + (+iso.slice(8, 10)) + ", " +
           iso.slice(0, 4);
  }

  window.renderLineChart = function (container, cfg) {
    var resizeTimer = null;
    var state = { cfg: cfg, nodes: {} };

    function teardown() {
      container.innerHTML = "";
      if (state.ro) state.ro.disconnect();
    }

    function render() {
      var c = state.cfg;
      teardown();
      var width = Math.max(300, container.clientWidth || 300);
      var height = c.height || 250;
      var W = width - MARGIN.left - MARGIN.right;
      var H = height - MARGIN.top - MARGIN.bottom;

      // flatten for domains
      var tMin = Infinity, tMax = -Infinity, vMin = Infinity, vMax = -Infinity;
      var allDates = [];
      c.series.forEach(function (s) {
        s.points.forEach(function (p) {
          var t = new Date(p[0]).getTime();
          if (t < tMin) tMin = t;
          if (t > tMax) tMax = t;
          if (p[1] < vMin) vMin = p[1];
          if (p[1] > vMax) vMax = p[1];
          allDates.push(t);
        });
      });
      if (!isFinite(tMin)) { container.innerHTML = ""; return; }
      if (c.yZero) vMin = Math.min(vMin, 0);
      var pad = (vMax - vMin) * 0.06 || Math.abs(vMax) * 0.06 || 1;
      vMin -= pad; vMax += pad;

      var ticks = niceTicks(vMin, vMax, 5);
      if (!ticks.length) return;
      vMin = Math.min(vMin, ticks[0]);
      vMax = Math.max(vMax, ticks[ticks.length - 1]);

      function x(t) { return MARGIN.left + (t - tMin) / (tMax - tMin || 1) * W; }
      function y(v) { return MARGIN.top + H - (v - vMin) / (vMax - vMin || 1) * H; }

      var svg = svgEl("svg", {
        viewBox: "0 0 " + width + " " + height,
        width: width, height: height,
        class: "line-chart",
        role: "img",
      });
      container.appendChild(svg);

      // gridlines + y tick labels
      ticks.forEach(function (v) {
        var yy = y(v);
        svg.appendChild(svgEl("line", {
          x1: MARGIN.left, x2: MARGIN.left + W, y1: yy, y2: yy,
          class: "grid",
        }));
        var lbl = svgEl("text", {
          x: MARGIN.left - 8, y: yy + 4, class: "tick-label",
          "text-anchor": "end",
        });
        lbl.textContent = fmtValue(v, c.decimals);
        svg.appendChild(lbl);
      });

      // x tick labels
      var spanYears = (tMax - tMin) / (365.25 * 864e5);
      var xTickCount = Math.max(2, Math.min(7, Math.floor(W / 90)));
      var seen = {};
      for (var i = 0; i <= xTickCount; i++) {
        var t = tMin + (tMax - tMin) * i / xTickCount;
        var iso = new Date(t).toISOString().slice(0, 10);
        var label = fmtTickDate(iso, spanYears);
        if (seen[label]) continue;
        seen[label] = true;
        svg.appendChild(svgEl("line", {
          x1: x(t), x2: x(t), y1: MARGIN.top, y2: MARGIN.top + H,
          class: "grid grid-x",
        }));
        var xt = svgEl("text", {
          x: x(t), y: MARGIN.top + H + 17, class: "tick-label",
          "text-anchor": "middle",
        });
        xt.textContent = label;
        svg.appendChild(xt);
      }

      // series paths + per-series date->value maps for hover
      var maps = [];
      c.series.forEach(function (s) {
        var d = "";
        s.points.forEach(function (p, i) {
          var px = x(new Date(p[0]).getTime());
          var py = y(p[1]);
          d += (i ? "L" : "M") + px.toFixed(1) + " " + py.toFixed(1);
        });
        if (s.points.length === 1) {
          var p0 = s.points[0];
          svg.appendChild(svgEl("circle", {
            cx: x(new Date(p0[0]).getTime()), cy: y(p0[1]),
            r: 3, fill: s.color,
          }));
        }
        svg.appendChild(svgEl("path", { d: d, class: "line",
                                         stroke: s.color }));

        var m = {};
        s.points.forEach(function (p) { m[p[0]] = p[1]; });
        maps.push(m);

        // last point marker
        var last = s.points[s.points.length - 1];
        svg.appendChild(svgEl("circle", {
          cx: x(new Date(last[0]).getTime()), cy: y(last[1]),
          r: 3, fill: s.color, class: "last-dot",
        }));
      });

      // hover: crosshair + dots + tooltip
      var sortedDates = allDates.slice().sort(function (a, b) { return a - b; });
      var unique = [];
      sortedDates.forEach(function (t) {
        if (!unique.length || unique[unique.length - 1] !== t) unique.push(t);
      });
      var cross = svgEl("line", { class: "crosshair", y1: MARGIN.top,
                                 y2: MARGIN.top + H, visibility: "hidden" });
      svg.appendChild(cross);
      var hoverDots = c.series.map(function (s) {
        var dot = svgEl("circle", { r: 3.5, fill: s.color,
                                    stroke: "#fff", "stroke-width": 1.5,
                                    visibility: "hidden" });
        svg.appendChild(dot);
        return dot;
      });

      var overlay = svgEl("rect", {
        x: MARGIN.left, y: MARGIN.top, width: W, height: H,
        fill: "transparent",
      });
      svg.appendChild(overlay);

      overlay.addEventListener("mousemove", function (e) {
        var rect = svg.getBoundingClientRect();
        var px = (e.clientX - rect.left) * (width / rect.width);
        var t = tMin + (px - MARGIN.left) / W * (tMax - tMin);
        // nearest unique date
        var lo = 0, hi = unique.length - 1;
        while (hi - lo > 1) {
          var mid = (lo + hi) >> 1;
          if (unique[mid] < t) lo = mid; else hi = mid;
        }
        var tNear = (t - unique[lo] <= unique[hi] - t) ? unique[lo] : unique[hi];
        var iso = new Date(tNear).toISOString().slice(0, 10);
        cross.setAttribute("x1", x(tNear));
        cross.setAttribute("x2", x(tNear));
        cross.setAttribute("visibility", "visible");

        var rows = [];
        c.series.forEach(function (s, i) {
          var v = maps[i][iso];
          if (v === undefined) {
            hoverDots[i].setAttribute("visibility", "hidden");
            return;
          }
          hoverDots[i].setAttribute("cx", x(tNear));
          hoverDots[i].setAttribute("cy", y(v));
          hoverDots[i].setAttribute("visibility", "visible");
          rows.push('<div class="tt-row"><span class="tt-dot" style="background:' +
                    s.color + '"></span><span class="tt-label">' +
                    s.label + '</span><span class="tt-val">' +
                    fmtValue(v, c.decimals) + (c.unit === "%" ? "%" : "") +
                    "</span></div>");
        });
        if (!rows.length) return;
        var tip = c.tooltip;
        tip.innerHTML = '<div class="tt-date">' + fmtFullDate(iso) + "</div>" +
                        rows.join("");
        tip.hidden = false;
        // #tooltip sits at body level, so its containing block is the
        // document — position with page coordinates, flipping at the
        // right edge of the viewport.
        var tipW = tip.offsetWidth || 160;
        var left = e.pageX + 14;
        if (e.clientX + 14 + tipW > window.innerWidth) {
          left = e.pageX - tipW - 14;
        }
        tip.style.left = left + "px";
        tip.style.top = (e.pageY - 10) + "px";
      });
      overlay.addEventListener("mouseleave", function () {
        cross.setAttribute("visibility", "hidden");
        hoverDots.forEach(function (d) { d.setAttribute("visibility", "hidden"); });
        cfg.tooltip.hidden = true;
      });

      state.ro = new ResizeObserver(function () {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(render, 120);
      });
      state.ro.observe(container);
      state.svg = svg;
    }

    render();
    return {
      update: function (newCfg) { state.cfg = newCfg; render(); },
      destroy: teardown,
    };
  };

  /* renderBarChart — stacked bars over time (weekly periods).
   * Same cfg contract as renderLineChart: series[].points = [[date, value]],
   * stacked bottom-up in series order; hover highlights the nearest bar and
   * lists every segment plus the stack total in the shared tooltip.
   */
  window.renderBarChart = function (container, cfg) {
    var resizeTimer = null;
    var state = { cfg: cfg };

    function teardown() {
      container.innerHTML = "";
      if (state.ro) state.ro.disconnect();
    }

    function render() {
      var c = state.cfg;
      teardown();
      var width = Math.max(300, container.clientWidth || 300);
      var height = c.height || 240;
      var W = width - MARGIN.left - MARGIN.right;
      var H = height - MARGIN.top - MARGIN.bottom;

      // align all series on the union of dates, stacking bottom-up
      var dates = [];
      var seen = {};
      c.series.forEach(function (s) {
        s.points.forEach(function (p) {
          if (!seen[p[0]]) { seen[p[0]] = true; dates.push(p[0]); }
        });
      });
      dates.sort();
      if (!dates.length) { container.innerHTML = ""; return; }
      var val = {};
      c.series.forEach(function (s, i) {
        var m = {};
        s.points.forEach(function (p) { m[p[0]] = p[1]; });
        val[i] = m;
      });

      var totals = dates.map(function (d) {
        var t = 0;
        c.series.forEach(function (s, i) { t += val[i][d] || 0; });
        return t;
      });
      var vMax = Math.max.apply(null, totals.concat([1]));
      var ticks = niceTicks(0, vMax, 5);
      vMax = Math.max(vMax, ticks[ticks.length - 1]);

      var bw = W / dates.length;              // bar slot width
      function xAt(i) { return MARGIN.left + i * bw; }
      function y(v) { return MARGIN.top + H - (v / vMax) * H; }

      var svg = svgEl("svg", {
        viewBox: "0 0 " + width + " " + height,
        width: width, height: height,
        class: "bar-chart",
        role: "img",
      });
      container.appendChild(svg);

      ticks.forEach(function (v) {
        var yy = y(v);
        svg.appendChild(svgEl("line", {
          x1: MARGIN.left, x2: MARGIN.left + W, y1: yy, y2: yy,
          class: "grid",
        }));
        var lbl = svgEl("text", {
          x: MARGIN.left - 8, y: yy + 4, class: "tick-label",
          "text-anchor": "end",
        });
        lbl.textContent = fmtValue(v, c.decimals);
        svg.appendChild(lbl);
      });

      var spanYears = (new Date(dates[dates.length - 1]) - new Date(dates[0]))
        / (365.25 * 864e5);
      var xTickCount = Math.max(2, Math.min(7, Math.floor(W / 90)));
      var seenX = {};
      for (var t = 0; t <= xTickCount; t++) {
        var idx = Math.round((dates.length - 1) * t / xTickCount);
        var iso = dates[idx];
        var label = fmtTickDate(iso, spanYears);
        if (seenX[label]) continue;
        seenX[label] = true;
        var xt = svgEl("text", {
          x: xAt(idx) + bw / 2, y: MARGIN.top + H + 17, class: "tick-label",
          "text-anchor": "middle",
        });
        xt.textContent = label;
        svg.appendChild(xt);
      }

      // stacked segments
      var hoverRects = [];
      dates.forEach(function (d, i) {
        var base = 0;
        c.series.forEach(function (s, si) {
          var v = val[si][d];
          if (!v) return;
          var rect = svgEl("rect", {
            x: xAt(i) + 0.5, y: y(base + v),
            width: Math.max(1, bw - 1), height: Math.max(0.4, y(base) - y(base + v)),
            fill: s.color, class: "bar",
          });
          svg.appendChild(rect);
          base += v;
        });
        var hr = svgEl("rect", {
          x: xAt(i), y: MARGIN.top, width: Math.max(1, bw),
          height: H, fill: "transparent", class: "bar-slot",
        });
        svg.appendChild(hr);
        hoverRects.push(hr);
      });

      // hover: tooltip with every segment + total for the week
      function onMove(e) {
        var rect = svg.getBoundingClientRect();
        var px = (e.clientX - rect.left) * (width / rect.width);
        var i = Math.max(0, Math.min(dates.length - 1,
          Math.floor((px - MARGIN.left) / (bw || 1))));
        hoverRects.forEach(function (r, ri) {
          r.setAttribute("class", ri === i ? "bar-slot active" : "bar-slot");
        });
        var d = dates[i];
        var rows = [];
        c.series.forEach(function (s, si) {
          var v = val[si][d];
          if (v === undefined) return;
          rows.push('<div class="tt-row"><span class="tt-dot" style="background:' +
            s.color + '"></span><span class="tt-label">' + s.label +
            '</span><span class="tt-val">' + fmtValue(v, c.decimals) +
            "</span></div>");
        });
        if (!rows.length) return;
        var total = totals[i];
        rows.push('<div class="tt-row tt-total"><span class="tt-label">Total' +
          '</span><span class="tt-val">' + fmtValue(total, c.decimals) +
          "</span></div>");
        var tip = c.tooltip;
        tip.innerHTML = '<div class="tt-date">Week ending ' + fmtFullDate(d) + "</div>" +
          rows.join("");
        tip.hidden = false;
        var tipW = tip.offsetWidth || 160;
        var left = e.pageX + 14;
        if (e.clientX + 14 + tipW > window.innerWidth) left = e.pageX - tipW - 14;
        tip.style.left = left + "px";
        tip.style.top = (e.pageY - 10) + "px";
      }
      function onLeave() {
        hoverRects.forEach(function (r) { r.setAttribute("class", "bar-slot"); });
        c.tooltip.hidden = true;
      }
      var overlay = svgEl("rect", {
        x: MARGIN.left, y: MARGIN.top, width: W, height: H, fill: "transparent",
      });
      overlay.addEventListener("mousemove", onMove);
      overlay.addEventListener("mouseleave", onLeave);
      svg.appendChild(overlay);

      state.ro = new ResizeObserver(function () {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(render, 120);
      });
      state.ro.observe(container);
    }

    render();
    return {
      update: function (newCfg) { state.cfg = newCfg; render(); },
      destroy: teardown,
    };
  };
})();
