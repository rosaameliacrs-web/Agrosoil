(function (global) {
  "use strict";

  const MIN_TREND_SAMPLES = 5;

  function computeTrendForSeries(records, key, stableThreshold) {
    const n = records.length;
    if (n < MIN_TREND_SAMPLES) {
      return {
        sufficient: false,
        status: "insufficient",
        label: "Data Belum Cukup",
        badgeClass: "",
        description: `Analisis tren memerlukan minimal ${MIN_TREND_SAMPLES} pengukuran pada periode terpilih (saat ini tersedia ${n}).`,
      };
    }

    // Regresi linier sederhana y = a + b*x dengan x = 0..n-1
    let sumX = 0;
    let sumY = 0;
    let sumXY = 0;
    let sumXX = 0;

    for (let i = 0; i < n; i++) {
      const y = Number(records[i][key]);
      sumX += i;
      sumY += y;
      sumXY += i * y;
      sumXX += i * i;
    }

    const denom = n * sumXX - sumX * sumX;
    const slope = denom === 0 ? 0 : (n * sumXY - sumX * sumY) / denom;
    const projectedChange = slope * (n - 1);
    const firstVal = Number(records[0][key]);
    const lastVal = Number(records[n - 1][key]);
    const netChange = lastVal - firstVal;
    const unit = key === "temperature" ? "°C" : "%";
    const decimals = key === "temperature" ? 2 : 1;

    if (projectedChange >= stableThreshold) {
      return {
        sufficient: true,
        status: "up",
        label: "Meningkat",
        badgeClass: "trend-up",
        projectedChange,
        netChange,
        description: `Kecenderungan meningkat sebesar +${projectedChange.toFixed(decimals)} ${unit} sepanjang ${n} pengukuran (selisih awal-akhir: ${netChange >= 0 ? "+" : ""}${netChange.toFixed(decimals)} ${unit}).`,
      };
    }

    if (projectedChange <= -stableThreshold) {
      return {
        sufficient: true,
        status: "down",
        label: "Menurun",
        badgeClass: "trend-down",
        projectedChange,
        netChange,
        description: `Kecenderungan menurun sebesar ${projectedChange.toFixed(decimals)} ${unit} sepanjang ${n} pengukuran (selisih awal-akhir: ${netChange >= 0 ? "+" : ""}${netChange.toFixed(decimals)} ${unit}).`,
      };
    }

    return {
      sufficient: true,
      status: "stable",
      label: "Relatif Stabil",
      badgeClass: "trend-stable",
      projectedChange,
      netChange,
      description: `Relatif stabil dalam rentang variasi ${projectedChange >= 0 ? "+" : ""}${projectedChange.toFixed(decimals)} ${unit} sepanjang ${n} pengukuran.`,
    };
  }

  function computeMetricSummary(records, key, stableThreshold) {
    const n = records.length;
    if (n === 0) {
      return {
        count: 0,
        min: null,
        max: null,
        avg: null,
        latest: null,
        previous: null,
        delta: null,
        trend: computeTrendForSeries(records, key, stableThreshold),
      };
    }

    let min = Infinity;
    let max = -Infinity;
    let sum = 0;

    for (const rec of records) {
      const val = Number(rec[key]);
      if (val < min) min = val;
      if (val > max) max = val;
      sum += val;
    }

    const latest = Number(records[n - 1][key]);
    const previous = n >= 2 ? Number(records[n - 2][key]) : null;
    const delta = previous !== null ? latest - previous : null;

    return {
      count: n,
      min,
      max,
      avg: sum / n,
      latest,
      previous,
      delta,
      trend: computeTrendForSeries(records, key, stableThreshold),
    };
  }

  function computeStatistics(records) {
    const list = Array.isArray(records) ? records : [];
    return {
      count: list.length,
      minTrendSamples: MIN_TREND_SAMPLES,
      temperature: computeMetricSummary(list, "temperature", 0.4),
      moisture: computeMetricSummary(list, "moisture", 1.5),
    };
  }

  function formatTime(isoOrMs) {
    if (!isoOrMs) return "--";
    return new Date(isoOrMs).toLocaleString("id-ID", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
  }

  function buildTierPayloads({ records, liveState, stats }) {
    const count = stats.count;
    const latestRec = count > 0 ? records[count - 1] : null;
    const hasLive = liveState && liveState.deviceOnline && liveState.temperature !== null && liveState.moisture !== null;

    const currentTempText = hasLive
      ? `${liveState.temperature.toFixed(2)} °C (Live)`
      : latestRec
      ? `${latestRec.temperature.toFixed(2)} °C (Riwayat terakhir)`
      : "Belum ada pembacaan";

    const currentMoistText = hasLive
      ? `${liveState.moisture.toFixed(1)} % (Live)`
      : latestRec
      ? `${latestRec.moisture.toFixed(1)} % (Riwayat terakhir)`
      : "Belum ada pembacaan";

    const currentTimeText = hasLive
      ? formatTime(liveState.timestamp)
      : latestRec
      ? formatTime(latestRec.tsMs)
      : "--";

    const fmtDelta = (val, dec, unit) => {
      if (val === null || val === undefined) return "Belum cukup data (min. 2)";
      return `${val >= 0 ? "+" : ""}${val.toFixed(dec)} ${unit}`;
    };

    return {
      data: {
        badge: "Tingkat 1 · Data",
        badgeBg: "#E7DEC9",
        badgeColor: "#3B281B",
        title: "Data — Pembacaan Mentah Sensor & Waktu",
        lead: "Data merupakan nilai faktual mentah yang dicatat langsung oleh sensor DS18B20 (suhu tanah) dan FC-28 (kelembapan tanah) beserta stempel waktu pengukuran.",
        insufficient: count === 0 && !hasLive
          ? "Data belum cukup untuk analisis. Belum ada pembacaan sensor DS18B20 dan FC-28 yang tercatat pada perangkat ini."
          : null,
        facts: [
          ["Sensor Suhu (DS18B20)", currentTempText],
          ["Sensor Kelembapan (FC-28)", currentMoistText],
          ["Waktu Pengukuran", currentTimeText],
          ["Jumlah Rekaman Lokal", `${count} pengukuran tersimpan`],
        ],
        summaryShort: count > 0 ? `${count} rekaman (${latestRec.temperature.toFixed(1)}°C · ${latestRec.moisture.toFixed(0)}%)` : "0 rekaman tersimpan",
        pyramidSub: count > 0 ? `${count} rekaman · ${latestRec.temperature.toFixed(1)}°C / ${latestRec.moisture.toFixed(0)}%` : "Belum ada rekaman",
      },

      information: {
        badge: "Tingkat 2 · Information",
        badgeBg: "#6E7B4E",
        badgeColor: "#FAF7F2",
        title: "Information — Ringkasan Statistik Terolah",
        lead: "Information terbentuk ketika kumpulan data mentah diolah menjadi nilai rata-rata, batas minimum, batas maksimum, dan selisih perubahan terhadap pengukuran sebelumnya.",
        insufficient: count < 2
          ? `Data belum cukup untuk analisis perubahan nilai secara lengkap (minimal 2 pengukuran; saat ini tersedia ${count}).`
          : null,
        facts: [
          [
            "Suhu Tanah (Min / Rata-rata / Maks)",
            count > 0
              ? `${stats.temperature.min.toFixed(1)} / ${stats.temperature.avg.toFixed(1)} / ${stats.temperature.max.toFixed(1)} °C`
              : "Data belum cukup",
          ],
          ["Perubahan Suhu (Δ)", fmtDelta(stats.temperature.delta, 2, "°C")],
          [
            "Kelembapan Tanah (Min / Rata-rata / Maks)",
            count > 0
              ? `${stats.moisture.min.toFixed(1)} / ${stats.moisture.avg.toFixed(1)} / ${stats.moisture.max.toFixed(1)} %`
              : "Data belum cukup",
          ],
          ["Perubahan Kelembapan (Δ)", fmtDelta(stats.moisture.delta, 1, "%")],
        ],
        summaryShort:
          count > 0
            ? `Avg ${stats.temperature.avg.toFixed(1)}°C · ${stats.moisture.avg.toFixed(1)}%`
            : "Data belum cukup",
        pyramidSub:
          count > 0
            ? `Avg ${stats.temperature.avg.toFixed(1)}°C · ${stats.moisture.avg.toFixed(0)}%`
            : "Min/Maks/Avg belum tersedia",
      },

      knowledge: {
        badge: "Tingkat 3 · Knowledge",
        badgeBg: "#C46A4A",
        badgeColor: "#FAF7F2",
        title: "Knowledge — Pola & Kecenderungan Kondisi Tanah",
        lead: "Knowledge menginterpretasikan arah perubahan historis masing-masing parameter tanah (meningkat, menurun, atau relatif stabil) secara deskriptif tanpa menyimpulkan hubungan sebab-akibat antar sensor.",
        insufficient:
          count < MIN_TREND_SAMPLES
            ? `Data belum cukup untuk analisis pola dan kecenderungan (dibutuhkan minimal ${MIN_TREND_SAMPLES} pengukuran; saat ini tersedia ${count}).`
            : null,
        facts: [
          ["Tren Suhu Tanah (DS18B20)", `${stats.temperature.trend.label}`],
          ["Interpretasi Termal", stats.temperature.trend.description],
          ["Tren Kelembapan Tanah (FC-28)", `${stats.moisture.trend.label}`],
          ["Interpretasi Higrometri", stats.moisture.trend.description],
        ],
        summaryShort:
          count >= MIN_TREND_SAMPLES
            ? `T: ${stats.temperature.trend.label} · RH: ${stats.moisture.trend.label}`
            : `Butuh min. ${MIN_TREND_SAMPLES} data (${count}/${MIN_TREND_SAMPLES})`,
        pyramidSub:
          count >= MIN_TREND_SAMPLES
            ? `T: ${stats.temperature.trend.label} | RH: ${stats.moisture.trend.label}`
            : `Belum cukup (${count}/${MIN_TREND_SAMPLES})`,
      },

      wisdom: {
        badge: "Tingkat 4 · Wisdom",
        badgeBg: "#4A3525",
        badgeColor: "#FAF7F2",
        title: "Wisdom — Pemanfaatan Analisis untuk Keputusan Pengguna",
        lead: "Wisdom merupakan pemanfaatan hasil pengolahan informasi dan pengenalan pola oleh pengguna sebagai dasar pertimbangan ilmiah atau operasional sesuai konteks lapangan, tanpa sistem memberikan instruksi otomatis.",
        insufficient:
          count < MIN_TREND_SAMPLES
            ? `Data belum cukup untuk analisis komprehensif (${count}/${MIN_TREND_SAMPLES} pengukuran). Pengguna disarankan mengumpulkan riwayat lebih lanjut sebelum menarik kesimpulan kondisi jangka panjang.`
            : null,
        facts: [
          [
            "Peran Hasil Analisis",
            "Menyediakan gambaran objektif kondisi termal dan kelembapan tanah berbasis bukti pengukuran lokal.",
          ],
          [
            "Otoritas Keputusan",
            "Penilaian akhir serta langkah lanjutan sepenuhnya berada pada pertimbangan pengguna berdasarkan konteks lapangan dan pengamatan langsung.",
          ],
          [
            "Batasan Sistem",
            "AgroSoil tidak menghasilkan rekomendasi tanaman, rekomendasi penyiraman, maupun keputusan tindakan otomatis.",
          ],
          [
            "Kesiapan Basis Bukti",
            count >= MIN_TREND_SAMPLES
              ? `Terpenuhi (${count} pengukuran aktual siap ditinjau pengguna)`
              : `Terbatas (${count} pengukuran; perlu ≥ ${MIN_TREND_SAMPLES} pengukuran)`,
          ],
        ],
        summaryShort:
          count >= MIN_TREND_SAMPLES
            ? "Basis bukti siap ditinjau pengguna"
            : "Menunggu kecukupan data analisis",
        pyramidSub:
          count >= MIN_TREND_SAMPLES ? "Basis Keputusan Siap" : "Menunggu Kecukupan Data",
      },
    };
  }

  function renderDikw({ records, liveState, stats, activeTier, els }) {
    const payloads = buildTierPayloads({ records, liveState, stats });

    // Update Overview Mini DIKW
    if (els.ovData) els.ovData.textContent = payloads.data.summaryShort;
    if (els.ovInfo) els.ovInfo.textContent = payloads.information.summaryShort;
    if (els.ovKnowledge) els.ovKnowledge.textContent = payloads.knowledge.summaryShort;
    if (els.ovWisdom) els.ovWisdom.textContent = payloads.wisdom.summaryShort;

    // Update Pyramid SVG Subtitles
    if (els.pyrSubData) els.pyrSubData.textContent = payloads.data.pyramidSub;
    if (els.pyrSubInfo) els.pyrSubInfo.textContent = payloads.information.pyramidSub;
    if (els.pyrSubKnowledge) els.pyrSubKnowledge.textContent = payloads.knowledge.pyramidSub;
    if (els.pyrSubWisdom) els.pyrSubWisdom.textContent = payloads.wisdom.pyramidSub;

    if (els.readinessChip) {
      els.readinessChip.textContent =
        stats.count >= MIN_TREND_SAMPLES
          ? `Siap Analisis (${stats.count} data)`
          : `Data Belum Cukup (${stats.count}/${MIN_TREND_SAMPLES})`;
    }

    const tier = payloads[activeTier] ? activeTier : "wisdom";
    const activeData = payloads[tier];

    if (els.detailBadge) {
      els.detailBadge.textContent = activeData.badge;
      els.detailBadge.style.backgroundColor = activeData.badgeBg;
      els.detailBadge.style.color = activeData.badgeColor;
    }
    if (els.detailTitle) els.detailTitle.textContent = activeData.title;
    if (els.detailLead) els.detailLead.textContent = activeData.lead;

    if (els.insufficientBox && els.insufficientText) {
      if (activeData.insufficient) {
        els.insufficientText.textContent = activeData.insufficient;
        els.insufficientBox.classList.remove("hidden");
      } else {
        els.insufficientBox.classList.add("hidden");
      }
    }

    if (els.detailContent) {
      els.detailContent.innerHTML = activeData.facts
        .map(
          ([label, val]) => `
          <div class="dikw-fact-row">
            <strong>${label}</strong>
            <span>${val}</span>
          </div>`
        )
        .join("");
    }

    // Highlight active SVG polygon & pill
    document.querySelectorAll(".pyramid-tier").forEach((node) => {
      node.classList.toggle("active", node.dataset.tier === tier);
    });
    document.querySelectorAll(".tier-pill").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tier === tier);
    });
  }

  global.AgroSoil = global.AgroSoil || {};
  global.AgroSoil.dikw = {
    MIN_TREND_SAMPLES,
    computeStatistics,
    renderDikw,
  };
})(window);
