(function (global) {
  "use strict";

  const chartInstances = new WeakMap();

  function getCssVar(name, fallback) {
    const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return val || fallback;
  }

  function updateRadialGauge(arcEl, valueEl, value, min, max, unit) {
    if (!arcEl || !valueEl) return;

    const totalLen = arcEl.getTotalLength ? arcEl.getTotalLength() : 318.35;
    arcEl.style.strokeDasharray = `${totalLen} ${totalLen}`;

    if (value === null || value === undefined || !Number.isFinite(Number(value))) {
      arcEl.style.strokeDashoffset = String(totalLen);
      arcEl.style.opacity = "0.22";
      valueEl.textContent = "--";
      return;
    }

    const num = Number(value);
    const ratio = Math.min(1, Math.max(0, (num - min) / (max - min)));
    const offset = totalLen * (1 - ratio);

    arcEl.style.strokeDashoffset = offset.toFixed(2);
    arcEl.style.opacity = "1";
    const formatted = unit === "°C" ? num.toFixed(1) : num.toFixed(1);
    valueEl.textContent = `${formatted}${unit}`;
  }

  function formatShortTime(tsMs, multiDay) {
    const d = new Date(tsMs);
    if (multiDay) {
      return d.toLocaleDateString("id-ID", { day: "2-digit", month: "2-digit" }) +
        " " +
        d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", hour12: false });
    }
    return d.toLocaleTimeString("id-ID", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
  }

  function computeBounds(values, padRatio, clampMin, clampMax) {
    let minVal = Math.min(...values);
    let maxVal = Math.max(...values);
    if (minVal === maxVal) {
      minVal -= 2;
      maxVal += 2;
    } else {
      const span = maxVal - minVal;
      minVal -= span * padRatio;
      maxVal += span * padRatio;
    }
    if (typeof clampMin === "number") minVal = Math.max(clampMin, minVal);
    if (typeof clampMax === "number") maxVal = Math.min(clampMax, maxVal);
    if (minVal === maxVal) {
      maxVal = minVal + 1;
    }
    return { min: minVal, max: maxVal };
  }

  function drawLineSeries(ctx, points, color, fillAlpha) {
    if (points.length === 0) return;

    if (fillAlpha > 0 && points.length > 1) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) {
        ctx.lineTo(points[i].x, points[i].y);
      }
      ctx.lineTo(points[points.length - 1].x, points[0].baseY);
      ctx.lineTo(points[0].x, points[0].baseY);
      ctx.closePath();
      ctx.globalAlpha = fillAlpha;
      ctx.fillStyle = color;
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.4;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    points.forEach((pt, idx) => {
      if (idx === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    });
    ctx.stroke();

    if (points.length <= 45) {
      ctx.fillStyle = color;
      for (const pt of points) {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 3.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  function attachTooltipHandlers(canvas, tooltipEl) {
    if (canvas.dataset.tooltipBound === "true") return;
    canvas.dataset.tooltipBound = "true";

    function showNearest(clientX, clientY) {
      const state = chartInstances.get(canvas);
      if (!state || !state.records || state.records.length === 0) {
        if (tooltipEl) tooltipEl.classList.add("hidden");
        return;
      }

      const rect = canvas.getBoundingClientRect();
      const relX = clientX - rect.left;
      const relY = clientY - rect.top;

      let bestIdx = -1;
      let bestDist = Infinity;
      for (let i = 0; i < state.xCoords.length; i++) {
        const dist = Math.abs(state.xCoords[i] - relX);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }

      if (bestIdx === -1 || bestDist > 42) {
        tooltipEl.classList.add("hidden");
        return;
      }

      const rec = state.records[bestIdx];
      const dt = new Date(rec.tsMs || rec.timestamp);
      const timeStr = dt.toLocaleString("id-ID", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      });

      const lines = [`<strong>${timeStr}</strong>`];
      for (const s of state.series) {
        const val = Number(rec[s.key]);
        const formatted = s.unit === "°C" ? val.toFixed(2) : val.toFixed(1);
        lines.push(`${s.label}: <strong>${formatted} ${s.unit}</strong>`);
      }

      tooltipEl.innerHTML = lines.join("<br>");
      tooltipEl.classList.remove("hidden");

      const tipWidth = tooltipEl.offsetWidth || 150;
      const tipHeight = tooltipEl.offsetHeight || 56;
      let left = state.xCoords[bestIdx] + 12;
      if (left + tipWidth > rect.width - 6) {
        left = Math.max(6, state.xCoords[bestIdx] - tipWidth - 12);
      }
      const top = Math.max(6, Math.min(rect.height - tipHeight - 6, relY - tipHeight / 2));

      tooltipEl.style.left = `${left}px`;
      tooltipEl.style.top = `${top}px`;
    }

    canvas.addEventListener("mousemove", (e) => showNearest(e.clientX, e.clientY));
    canvas.addEventListener("mouseleave", () => {
      if (tooltipEl) tooltipEl.classList.add("hidden");
    });
    canvas.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches && e.touches[0]) {
          showNearest(e.touches[0].clientX, e.touches[0].clientY);
        }
      },
      { passive: true }
    );
  }

  function renderTimeSeriesChart({ canvas, emptyEl, tooltipEl, records, series }) {
    if (!canvas) return;
    attachTooltipHandlers(canvas, tooltipEl);

    const parent = canvas.parentElement;
    const cssWidth = Math.max(260, parent ? parent.clientWidth : 560);
    const cssHeight = Number(canvas.getAttribute("height")) || 250;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.floor(cssWidth * dpr);
    canvas.height = Math.floor(cssHeight * dpr);
    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;

    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);

    if (!records || records.length === 0) {
      if (emptyEl) emptyEl.classList.remove("hidden");
      if (tooltipEl) tooltipEl.classList.add("hidden");
      chartInstances.set(canvas, { records: [], xCoords: [], series });
      return;
    }

    if (emptyEl) emptyEl.classList.add("hidden");

    // Batasi maksimum titik tergambar agar tetap ringan sambil mempertahankan rentang penuh
    const maxDraw = 180;
    let drawRecords = records;
    if (records.length > maxDraw) {
      const step = (records.length - 1) / (maxDraw - 1);
      drawRecords = [];
      for (let i = 0; i < maxDraw; i++) {
        drawRecords.push(records[Math.round(i * step)]);
      }
    }

    const isDual = series.length > 1;
    const pad = {
      top: 22,
      right: isDual ? 50 : 18,
      bottom: 34,
      left: 50,
    };
    const plotW = Math.max(80, cssWidth - pad.left - pad.right);
    const plotH = Math.max(80, cssHeight - pad.top - pad.bottom);

    const textColor = getCssVar("--text-muted", "#7C6B5B");
    const gridColor = getCssVar("--border-subtle", "#E3D9C8");

    const boundsList = series.map((s) => {
      const vals = drawRecords.map((r) => Number(r[s.key])).filter(Number.isFinite);
      const isMoist = s.key === "moisture";
      return computeBounds(vals, 0.16, isMoist ? 0 : undefined, isMoist ? 100 : undefined);
    });

    // Horizontal grid & Y axis ticks
    const tickCount = 4;
    ctx.save();
    ctx.font = "11px monospace";
    ctx.lineWidth = 1;

    for (let i = 0; i <= tickCount; i++) {
      const frac = i / tickCount;
      const y = pad.top + plotH - frac * plotH;

      ctx.strokeStyle = gridColor;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();

      // Left axis label
      const leftVal = boundsList[0].min + frac * (boundsList[0].max - boundsList[0].min);
      ctx.fillStyle = series[0].color;
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText(`${leftVal.toFixed(1)}${series[0].unit}`, pad.left - 7, y);

      // Right axis label (if dual)
      if (isDual && boundsList[1]) {
        const rightVal = boundsList[1].min + frac * (boundsList[1].max - boundsList[1].min);
        ctx.fillStyle = series[1].color;
        ctx.textAlign = "left";
        ctx.fillText(`${rightVal.toFixed(0)}${series[1].unit}`, pad.left + plotW + 7, y);
      }
    }
    ctx.restore();

    // X coordinates
    const n = drawRecords.length;
    const xCoords = drawRecords.map((_, idx) => {
      if (n === 1) return pad.left + plotW / 2;
      return pad.left + (idx / (n - 1)) * plotW;
    });

    // X axis labels
    const firstTs = drawRecords[0].tsMs || Date.parse(drawRecords[0].timestamp);
    const lastTs = drawRecords[n - 1].tsMs || Date.parse(drawRecords[n - 1].timestamp);
    const multiDay = lastTs - firstTs > 24 * 3600 * 1000;

    ctx.save();
    ctx.fillStyle = textColor;
    ctx.font = "10.5px monospace";
    ctx.textBaseline = "top";
    const xLabelSlots = Math.min(n, cssWidth < 460 ? 3 : 5);
    for (let s = 0; s < xLabelSlots; s++) {
      const idx = xLabelSlots === 1 ? 0 : Math.round((s / (xLabelSlots - 1)) * (n - 1));
      const x = xCoords[idx];
      ctx.textAlign = s === 0 ? "left" : s === xLabelSlots - 1 ? "right" : "center";
      const ts = drawRecords[idx].tsMs || Date.parse(drawRecords[idx].timestamp);
      ctx.fillText(formatShortTime(ts, multiDay), x, pad.top + plotH + 8);
    }
    ctx.restore();

    // Draw series
    series.forEach((s, sIdx) => {
      const b = boundsList[sIdx];
      const pts = drawRecords.map((rec, idx) => {
        const v = Number(rec[s.key]);
        const norm = (v - b.min) / (b.max - b.min);
        const y = pad.top + plotH - norm * plotH;
        return { x: xCoords[idx], y, baseY: pad.top + plotH };
      });
      drawLineSeries(ctx, pts, s.color, isDual ? 0.06 : 0.13);
    });

    chartInstances.set(canvas, {
      records: drawRecords,
      xCoords,
      series,
    });
  }

  global.AgroSoil = global.AgroSoil || {};
  global.AgroSoil.charts = {
    updateRadialGauge,
    renderTimeSeriesChart,
    getCssVar,
  };
})(window);
