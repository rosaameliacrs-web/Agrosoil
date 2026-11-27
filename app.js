(function (global) {
  "use strict";

  const { db, charts, dikw } = global.AgroSoil;

  const STORAGE_KEYS = {
    THEME: "agrosoil_theme",
    INTERVAL: "agrosoil_interval_sec",
    LAST_VALID: "agrosoil_last_valid_meta",
  };

  const PAGE_META = {
    overview: {
      title: "Overview Laboratorium Tanah",
      subtitle: "Pemantauan suhu (DS18B20) dan kelembapan tanah (FC-28) secara aktual",
    },
    statistik: {
      title: "Statistik & Analisis Tren",
      subtitle: "Evaluasi statistik deskriptif dan kecenderungan parameter secara independen",
    },
    dikw: {
      title: "Piramida DIKW Interaktif",
      subtitle: "Transformasi Data → Information → Knowledge → Wisdom berbasis pengukuran aktual",
    },
    riwayat: {
      title: "Riwayat Pengukuran Lokal",
      subtitle: "Penyimpanan lokal berbasis IndexedDB pada masing-masing perangkat",
    },
    pengaturan: {
      title: "Pengaturan Sistem & PWA",
      subtitle: "Konfigurasi interval pengambilan data, tema laboratorium, koneksi Blynk, dan instalasi",
    },
  };

  const state = {
    activePage: "overview",
    activeDikwTier: "wisdom",
    theme: "light",
    intervalSec: 10,
    countdownSec: 10,
    statPeriod: "all",
    statDateFrom: "",
    statDateTo: "",
    histSearch: "",
    histDateFrom: "",
    histDateTo: "",
    histSort: "desc",
    histPage: 1,
    histPageSize: 25,
    records: [],
    live: {
      internetOnline: navigator.onLine,
      blynkConnected: null,
      deviceOnline: null,
      temperature: null,
      moisture: null,
      timestamp: null,
      lastCheckAt: null,
      lastValidAt: null,
      serverHost: null,
      pins: null,
      errorType: null,
      message: "Menunggu sinkronisasi pertama dengan Blynk Cloud...",
    },
    deferredInstallPrompt: null,
    isPollingInFlight: false,
    lastSavedMs: 0,
  };

  let pollTimerId = null;

  function $(id) {
    return document.getElementById(id);
  }

  function formatDateTime(ts) {
    if (!ts) return "--";
    return new Date(ts).toLocaleString("id-ID", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
  }

  // =========================================================================
  // Theme Handling
  // =========================================================================

  function loadInitialSettings() {
    const savedTheme = localStorage.getItem(STORAGE_KEYS.THEME);
    if (savedTheme === "dark" || savedTheme === "light") {
      state.theme = savedTheme;
    }

    const savedInterval = parseInt(localStorage.getItem(STORAGE_KEYS.INTERVAL) || "10", 10);
    if (Number.isFinite(savedInterval) && savedInterval >= 5 && savedInterval <= 3600) {
      state.intervalSec = savedInterval;
    }
    state.countdownSec = state.intervalSec;

    try {
      const lastMeta = JSON.parse(localStorage.getItem(STORAGE_KEYS.LAST_VALID) || "null");
      if (lastMeta && lastMeta.timestamp) {
        state.live.lastValidAt = lastMeta.timestamp;
      }
    } catch {
      // ignore
    }
  }

  function applyTheme(theme) {
    state.theme = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", state.theme);
    localStorage.setItem(STORAGE_KEYS.THEME, state.theme);

    const metaTheme = $("meta-theme-color");
    if (metaTheme) {
      metaTheme.setAttribute("content", state.theme === "dark" ? "#17120E" : "#4A3525");
    }

    const iconChar = state.theme === "dark" ? "☀" : "☾";
    if ($("sidebar-theme-icon")) $("sidebar-theme-icon").textContent = iconChar;
    if ($("topbar-theme-icon")) $("topbar-theme-icon").textContent = iconChar;

    document.querySelectorAll("[data-theme-choice]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.themeChoice === state.theme);
    });

    // Render ulang grafik agar warna garis & kisi menyesuaikan tema
    renderChartsForActivePage();
  }

  // =========================================================================
  // Navigation
  // =========================================================================

  function navigateTo(page) {
    if (!PAGE_META[page]) return;
    state.activePage = page;

    document.querySelectorAll(".page-view").forEach((sec) => {
      sec.classList.toggle("active", sec.id === `page-${page}`);
    });

    document.querySelectorAll(".nav-item, .bottom-nav-item").forEach((btn) => {
      const isActive = btn.dataset.page === page;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-selected", String(isActive));
    });

    $("topbar-title").textContent = PAGE_META[page].title;
    $("topbar-subtitle").textContent = PAGE_META[page].subtitle;

    renderActivePage();
  }

  // =========================================================================
  // Live Sensor Polling (Netlify Function -> Blynk Cloud)
  // =========================================================================

  async function fetchLiveSensorData() {
    if (state.isPollingInFlight) return;
    state.isPollingInFlight = true;
    state.live.internetOnline = navigator.onLine;
    state.live.lastCheckAt = new Date().toISOString();

    if (!navigator.onLine) {
      state.live.blynkConnected = false;
      state.live.deviceOnline = null;
      state.live.temperature = null;
      state.live.moisture = null;
      state.live.errorType = "INTERNET_OFFLINE";
      state.live.message = "Koneksi internet terputus. Pembacaan aktual tidak dapat diambil.";
      state.isPollingInFlight = false;
      renderAllStatusAndLive();
      return;
    }

    try {
      const response = await fetch("/.netlify/functions/sensor", {
        method: "GET",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });

      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }

      if (!payload) {
        throw new Error(`Respons server tidak valid (HTTP ${response.status}).`);
      }

      if (payload.serverHost) state.live.serverHost = payload.serverHost;
      if (payload.pins) state.live.pins = payload.pins;

      if (!response.ok || !payload.ok) {
        state.live.blynkConnected = Boolean(payload.blynkConnected);
        state.live.deviceOnline = Boolean(payload.deviceOnline);
        state.live.temperature = null;
        state.live.moisture = null;
        state.live.errorType = payload.errorType || "BLYNK_API_ERROR";
        state.live.message = payload.message || `Kegagalan API sensor (HTTP ${response.status}).`;
        renderAllStatusAndLive();
        return;
      }

      if (!payload.deviceOnline) {
        // ESP32 offline -> jangan pernah tampilkan data lama sebagai pembacaan terkini
        state.live.blynkConnected = true;
        state.live.deviceOnline = false;
        state.live.temperature = null;
        state.live.moisture = null;
        state.live.errorType = "DEVICE_OFFLINE";
        state.live.message = payload.message || "Perangkat ESP32 offline di Blynk Cloud.";
        renderAllStatusAndLive();
        return;
      }

      // Sukses & ESP32 Online dengan data aktual
      state.live.blynkConnected = true;
      state.live.deviceOnline = true;
      state.live.temperature = Number(payload.temperature);
      state.live.moisture = Number(payload.moisture);
      state.live.timestamp = payload.timestamp || new Date().toISOString();
      state.live.lastValidAt = state.live.timestamp;
      state.live.errorType = null;
      state.live.message = payload.message || "Data aktual berhasil diterima dari ESP32 via Blynk Cloud.";

      localStorage.setItem(
        STORAGE_KEYS.LAST_VALID,
        JSON.stringify({ timestamp: state.live.lastValidAt })
      );

      // Simpan ke IndexedDB lokal jika jarak dari simpanan terakhir >= 2 detik
      const nowMs = Date.now();
      if (nowMs - state.lastSavedMs >= 2000) {
        state.lastSavedMs = nowMs;
        const saved = await db.addMeasurement({
          timestamp: state.live.timestamp,
          tsMs: Date.parse(state.live.timestamp) || nowMs,
          temperature: state.live.temperature,
          moisture: state.live.moisture,
          deviceStatus: "ESP32 Online",
        });
        state.records.push(saved);
      }

      renderAllStatusAndLive();
      renderActivePage();
    } catch (err) {
      const offlineNow = !navigator.onLine;
      state.live.internetOnline = !offlineNow;
      state.live.blynkConnected = false;
      state.live.deviceOnline = null;
      state.live.temperature = null;
      state.live.moisture = null;
      state.live.errorType = offlineNow ? "INTERNET_OFFLINE" : "API_UNREACHABLE";
      state.live.message = offlineNow
        ? "Koneksi internet terputus."
        : `Gagal menghubungi endpoint fungsi sensor: ${err.message || "Koneksi gagal"}`;
      renderAllStatusAndLive();
    } finally {
      state.isPollingInFlight = false;
    }
  }

  function startPollingLoop() {
    if (pollTimerId) clearInterval(pollTimerId);
    state.countdownSec = state.intervalSec;
    updateCountdownBadge();

    pollTimerId = setInterval(() => {
      if (!navigator.onLine) {
        state.countdownSec = state.intervalSec;
        updateCountdownBadge();
        return;
      }
      state.countdownSec -= 1;
      if (state.countdownSec <= 0) {
        state.countdownSec = state.intervalSec;
        fetchLiveSensorData();
      }
      updateCountdownBadge();
    }, 1000);
  }

  function updateCountdownBadge() {
    const el = $("poll-countdown");
    if (el) {
      el.textContent = navigator.onLine ? `${state.countdownSec}d` : "Offline";
    }
  }

  // =========================================================================
  // Render Status, Gauges & Soil Cross-Section
  // =========================================================================

  function setStatusPill(el, text, level) {
    if (!el) return;
    el.classList.remove("is-ok", "is-warn", "is-danger");
    if (level) el.classList.add(level);
    const textNode = el.querySelector(".pill-text");
    if (textNode) textNode.textContent = text;
  }

  function setBadge(el, text, cls) {
    if (!el) return;
    el.className = `badge ${cls}`;
    el.textContent = text;
  }

  function renderAllStatusAndLive() {
    const { internetOnline, blynkConnected, deviceOnline, temperature, moisture, errorType, message } = state.live;

    // 1. Internet Pill & Banner
    if (!internetOnline) {
      setStatusPill($("pill-internet"), "Internet: Terputus", "is-danger");
      setBadge($("ov-net-badge"), "Terputus", "badge-danger");
      $("banner-offline").classList.remove("hidden");
    } else {
      setStatusPill($("pill-internet"), "Internet: Online", "is-ok");
      setBadge($("ov-net-badge"), "Terhubung", "badge-ok");
      $("banner-offline").classList.add("hidden");
    }

    // 2. Blynk Cloud API Pill
    if (!internetOnline) {
      setStatusPill($("pill-blynk"), "Blynk: Tidak Terjangkau", "is-danger");
      setBadge($("ov-blynk-badge"), "Tidak Terjangkau (Offline)", "badge-danger");
    } else if (blynkConnected === true) {
      setStatusPill($("pill-blynk"), "Blynk: Terhubung", "is-ok");
      setBadge($("ov-blynk-badge"), "Terhubung", "badge-ok");
    } else if (blynkConnected === false) {
      setStatusPill($("pill-blynk"), "Blynk: Gagal API", "is-danger");
      setBadge($("ov-blynk-badge"), errorType === "CONFIG_MISSING" ? "Konfigurasi Belum Lengkap" : "Gagal API", "badge-danger");
    } else {
      setStatusPill($("pill-blynk"), "Blynk: Memeriksa", "");
      setBadge($("ov-blynk-badge"), "Memeriksa...", "badge-neutral");
    }

    // 3. ESP32 Hardware Pill & Sidebar Dot
    const sidebarDot = $("sidebar-live-dot");
    const sidebarStatus = $("sidebar-device-status");

    if (!internetOnline || blynkConnected === false) {
      setStatusPill($("pill-esp32"), "ESP32: Tidak Diketahui", "is-warn");
      setBadge($("ov-esp32-badge"), "Tidak Diketahui", "badge-warn");
      if (sidebarDot) sidebarDot.className = "dot-live";
      if (sidebarStatus) sidebarStatus.textContent = !internetOnline ? "Internet terputus" : "API gagal diakses";
    } else if (deviceOnline === true) {
      setStatusPill($("pill-esp32"), "ESP32: Online", "is-ok");
      setBadge($("ov-esp32-badge"), "Online", "badge-ok");
      if (sidebarDot) sidebarDot.className = "dot-live online";
      if (sidebarStatus) sidebarStatus.textContent = "ESP32 Online · Aktif";
    } else if (deviceOnline === false) {
      setStatusPill($("pill-esp32"), "ESP32: Offline", "is-warn");
      setBadge($("ov-esp32-badge"), "Offline", "badge-warn");
      if (sidebarDot) sidebarDot.className = "dot-live offline";
      if (sidebarStatus) sidebarStatus.textContent = "ESP32 Offline";
    } else {
      setStatusPill($("pill-esp32"), "ESP32: Memeriksa", "");
      setBadge($("ov-esp32-badge"), "Memeriksa...", "badge-neutral");
    }

    // Warning banner untuk DEVICE_OFFLINE atau BLYNK_API_ERROR
    const statusBanner = $("banner-status-detail");
    const statusMsgEl = $("banner-status-message");
    if (internetOnline && errorType && errorType !== "INTERNET_OFFLINE") {
      statusMsgEl.textContent = message;
      statusBanner.classList.remove("hidden");
    } else {
      statusBanner.classList.add("hidden");
    }

    // 4. Gauges (strictly null when not live & online)
    const isFreshLive = internetOnline && blynkConnected === true && deviceOnline === true && temperature !== null && moisture !== null;

    charts.updateRadialGauge(
      $("gauge-temp-arc"),
      $("ov-temp-value"),
      isFreshLive ? temperature : null,
      0,
      50,
      "°C"
    );
    charts.updateRadialGauge(
      $("gauge-moisture-arc"),
      $("ov-moisture-value"),
      isFreshLive ? moisture : null,
      0,
      100,
      "%"
    );

    const stateLabel = isFreshLive
      ? `Pembacaan aktual · ${formatDateTime(state.live.timestamp)}`
      : !internetOnline
      ? "Koneksi terputus (data lama tidak ditampilkan)"
      : deviceOnline === false
      ? "ESP32 offline (data lama tidak ditampilkan)"
      : "Menunggu pembacaan aktual yang valid";

    $("ov-temp-state").textContent = stateLabel;
    $("ov-moisture-state").textContent = stateLabel;

    // 5. SVG Soil Cross-Section Labels
    $("svg-ds18b20-reading").textContent = isFreshLive ? `${temperature.toFixed(1)} °C` : "-- °C";
    $("svg-fc28-reading").textContent = isFreshLive ? `${moisture.toFixed(1)} %` : "-- %";

    const led = $("svg-esp32-led");
    const wave1 = $("svg-wave-1");
    const wave2 = $("svg-wave-2");
    const espSub = $("svg-esp32-sub");
    if (led) {
      led.setAttribute("fill", isFreshLive ? "#9DAE75" : deviceOnline === false ? "#D98162" : "#9A8F83");
    }
    if (wave1 && wave2) {
      const op = isFreshLive ? "1" : "0.25";
      wave1.setAttribute("opacity", op);
      wave2.setAttribute("opacity", op);
    }
    if (espSub) {
      espSub.textContent = isFreshLive ? "Blynk Online" : deviceOnline === false ? "ESP32 Offline" : "Blynk Telemetry";
    }

    // 6. Metadata & Timestamps
    $("ov-last-valid-time").textContent = state.live.lastValidAt
      ? formatDateTime(state.live.lastValidAt)
      : "Belum ada data aktual";
    $("ov-last-check-time").textContent = state.live.lastCheckAt
      ? formatDateTime(state.live.lastCheckAt)
      : "--";

    $("ov-blynk-host").textContent = state.live.serverHost || "Blynk Cloud (via Netlify Function)";
    $("ov-pin-mapping").textContent = state.live.pins
      ? `Suhu: ${state.live.pins.temp} | Kelembapan: ${state.live.pins.moisture}`
      : "Menunggu info backend";
    $("ov-interval-label").textContent = `${state.intervalSec} detik`;
    $("ov-history-count").textContent = `${state.records.length} pengukuran`;

    // Settings Blynk info
    $("set-blynk-server").textContent = state.live.serverHost || "Dikonfigurasi di Netlify Env";
    $("set-pin-temp").textContent = state.live.pins ? state.live.pins.temp : "BLYNK_TEMP_PIN";
    $("set-pin-moist").textContent = state.live.pins ? state.live.pins.moisture : "BLYNK_MOISTURE_PIN";
    $("set-conn-detail").textContent = message;
    $("set-record-count").textContent = `${state.records.length} rekaman tersimpan`;
  }

  // =========================================================================
  // Page Renderers
  // =========================================================================

  function renderActivePage() {
    renderOverviewExtras();
    if (state.activePage === "statistik") renderStatistikPage();
    if (state.activePage === "dikw") renderDikwPage();
    if (state.activePage === "riwayat") renderRiwayatPage();
    if (state.activePage === "pengaturan") renderSettingsPage();
  }

  function renderChartsForActivePage() {
    if (state.activePage === "overview") {
      renderOverviewChart();
    } else if (state.activePage === "statistik") {
      renderStatistikCharts(getStatFilteredRecords());
    }
  }

  function renderOverviewChart() {
    const recent = state.records.slice(-60);
    charts.renderTimeSeriesChart({
      canvas: $("chart-overview"),
      emptyEl: $("empty-overview"),
      tooltipEl: $("tooltip-overview"),
      records: recent,
      series: [
        {
          key: "temperature",
          label: "Suhu Tanah",
          unit: "°C",
          color: charts.getCssVar("--terracotta", "#C46A4A"),
        },
        {
          key: "moisture",
          label: "Kelembapan Tanah",
          unit: "%",
          color: charts.getCssVar("--olive", "#6E7B4E"),
        },
      ],
    });
  }

  function renderOverviewExtras() {
    if (state.activePage === "overview") {
      renderOverviewChart();
    }
    const stats = dikw.computeStatistics(state.records);
    dikw.renderDikw({
      records: state.records,
      liveState: state.live,
      stats,
      activeTier: state.activeDikwTier,
      els: getDikwElements(),
    });
  }

  // =========================================================================
  // Statistik Page
  // =========================================================================

  function getStatFilteredRecords() {
    const all = state.records;
    if (all.length === 0) return [];

    const now = Date.now();
    if (state.statPeriod === "1h") return all.filter((r) => r.tsMs >= now - 3600 * 1000);
    if (state.statPeriod === "6h") return all.filter((r) => r.tsMs >= now - 6 * 3600 * 1000);
    if (state.statPeriod === "24h") return all.filter((r) => r.tsMs >= now - 24 * 3600 * 1000);
    if (state.statPeriod === "7d") return all.filter((r) => r.tsMs >= now - 7 * 24 * 3600 * 1000);

    if (state.statPeriod === "custom") {
      const fromMs = state.statDateFrom ? new Date(`${state.statDateFrom}T00:00:00`).getTime() : -Infinity;
      const toMs = state.statDateTo ? new Date(`${state.statDateTo}T23:59:59.999`).getTime() : Infinity;
      return all.filter((r) => r.tsMs >= fromMs && r.tsMs <= toMs);
    }

    return all;
  }

  function renderStatistikCharts(filtered) {
    charts.renderTimeSeriesChart({
      canvas: $("chart-stat-temp"),
      emptyEl: $("empty-stat-temp"),
      tooltipEl: $("tooltip-stat-temp"),
      records: filtered,
      series: [
        {
          key: "temperature",
          label: "Suhu Tanah",
          unit: "°C",
          color: charts.getCssVar("--terracotta", "#C46A4A"),
        },
      ],
    });

    charts.renderTimeSeriesChart({
      canvas: $("chart-stat-moist"),
      emptyEl: $("empty-stat-moist"),
      tooltipEl: $("tooltip-stat-moist"),
      records: filtered,
      series: [
        {
          key: "moisture",
          label: "Kelembapan Tanah",
          unit: "%",
          color: charts.getCssVar("--olive", "#6E7B4E"),
        },
      ],
    });
  }

  function renderStatistikPage() {
    const filtered = getStatFilteredRecords();
    const stats = dikw.computeStatistics(filtered);

    $("stat-period-summary").textContent = `${filtered.length} pengukuran terpilih (dari ${state.records.length} total)`;
    $("stat-total-count-pill").textContent = `Jumlah Pengukuran: ${filtered.length}`;
    $("stat-count-temp").textContent = `${filtered.length} titik`;
    $("stat-count-moist").textContent = `${filtered.length} titik`;

    const fmtVal = (v, dec, unit) => (v === null ? "--" : `${v.toFixed(dec)} ${unit}`);
    const fmtDelta = (v, dec, unit) =>
      v === null ? "--" : `${v >= 0 ? "+" : ""}${v.toFixed(dec)} ${unit}`;

    $("stat-temp-min").textContent = fmtVal(stats.temperature.min, 1, "°C");
    $("stat-temp-max").textContent = fmtVal(stats.temperature.max, 1, "°C");
    $("stat-temp-avg").textContent = fmtVal(stats.temperature.avg, 2, "°C");
    $("stat-temp-delta").textContent = fmtDelta(stats.temperature.delta, 2, "°C");

    const tBadge = $("stat-temp-trend-badge");
    tBadge.textContent = stats.temperature.trend.label;
    tBadge.className = `trend-badge ${stats.temperature.trend.badgeClass}`;
    $("stat-temp-trend-desc").textContent = stats.temperature.trend.description;

    $("stat-moist-min").textContent = fmtVal(stats.moisture.min, 1, "%");
    $("stat-moist-max").textContent = fmtVal(stats.moisture.max, 1, "%");
    $("stat-moist-avg").textContent = fmtVal(stats.moisture.avg, 1, "%");
    $("stat-moist-delta").textContent = fmtDelta(stats.moisture.delta, 1, "%");

    const mBadge = $("stat-moist-trend-badge");
    mBadge.textContent = stats.moisture.trend.label;
    mBadge.className = `trend-badge ${stats.moisture.trend.badgeClass}`;
    $("stat-moist-trend-desc").textContent = stats.moisture.trend.description;

    renderStatistikCharts(filtered);
  }

  // =========================================================================
  // DIKW Page
  // =========================================================================

  function getDikwElements() {
    return {
      ovData: $("ov-dikw-data"),
      ovInfo: $("ov-dikw-info"),
      ovKnowledge: $("ov-dikw-knowledge"),
      ovWisdom: $("ov-dikw-wisdom"),
      pyrSubData: $("pyr-sub-data"),
      pyrSubInfo: $("pyr-sub-information"),
      pyrSubKnowledge: $("pyr-sub-knowledge"),
      pyrSubWisdom: $("pyr-sub-wisdom"),
      readinessChip: $("dikw-readiness-chip"),
      detailBadge: $("dikw-detail-badge"),
      detailTitle: $("dikw-detail-title"),
      detailLead: $("dikw-detail-lead"),
      insufficientBox: $("dikw-insufficient-box"),
      insufficientText: $("dikw-insufficient-text"),
      detailContent: $("dikw-detail-content"),
    };
  }

  function renderDikwPage() {
    const stats = dikw.computeStatistics(state.records);
    dikw.renderDikw({
      records: state.records,
      liveState: state.live,
      stats,
      activeTier: state.activeDikwTier,
      els: getDikwElements(),
    });
  }

  // =========================================================================
  // Riwayat Page
  // =========================================================================

  function getFilteredHistoryRecords() {
    let list = state.records.slice();

    if (state.histDateFrom) {
      const fromMs = new Date(`${state.histDateFrom}T00:00:00`).getTime();
      list = list.filter((r) => r.tsMs >= fromMs);
    }
    if (state.histDateTo) {
      const toMs = new Date(`${state.histDateTo}T23:59:59.999`).getTime();
      list = list.filter((r) => r.tsMs <= toMs);
    }

    const q = state.histSearch.trim().toLowerCase();
    if (q) {
      list = list.filter((r) => {
        const dt = new Date(r.tsMs || r.timestamp);
        const dateStr = dt.toLocaleDateString("id-ID").toLowerCase();
        const timeStr = dt.toLocaleTimeString("id-ID", { hour12: false }).toLowerCase();
        const tempStr = Number(r.temperature).toFixed(2);
        const moistStr = Number(r.moisture).toFixed(1);
        const statusStr = String(r.deviceStatus || "online").toLowerCase();
        return (
          dateStr.includes(q) ||
          timeStr.includes(q) ||
          tempStr.includes(q) ||
          moistStr.includes(q) ||
          statusStr.includes(q)
        );
      });
    }

    list.sort((a, b) => (state.histSort === "desc" ? b.tsMs - a.tsMs : a.tsMs - b.tsMs));
    return list;
  }

  function renderRiwayatPage() {
    const filtered = getFilteredHistoryRecords();
    const totalFiltered = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalFiltered / state.histPageSize));
    if (state.histPage > totalPages) state.histPage = totalPages;

    const startIdx = (state.histPage - 1) * state.histPageSize;
    const pageRows = filtered.slice(startIdx, startIdx + state.histPageSize);

    $("hist-summary-text").textContent = `Menampilkan ${pageRows.length} dari ${totalFiltered} pengukuran cocok (${state.records.length} total tersimpan lokal)`;
    $("hist-page-info").textContent = `Halaman ${state.histPage} / ${totalPages}`;
    $("btn-hist-prev").disabled = state.histPage <= 1;
    $("btn-hist-next").disabled = state.histPage >= totalPages;
    $("btn-export-csv").disabled = totalFiltered === 0;

    const tbody = $("history-tbody");
    if (pageRows.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" class="table-empty-cell">Tidak ada data riwayat yang sesuai dengan filter.</td></tr>`;
      return;
    }

    tbody.innerHTML = pageRows
      .map((item, idx) => {
        const dt = new Date(item.tsMs || item.timestamp);
        const dateStr = dt.toLocaleDateString("id-ID", {
          day: "2-digit",
          month: "short",
          year: "numeric",
        });
        const timeStr = dt.toLocaleTimeString("id-ID", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
        });
        const rowNum = startIdx + idx + 1;

        return `<tr>
          <td class="mono-text">${rowNum}</td>
          <td>${dateStr}</td>
          <td class="mono-text">${timeStr}</td>
          <td class="mono-text">${Number(item.temperature).toFixed(2)} °C</td>
          <td class="mono-text">${Number(item.moisture).toFixed(1)} %</td>
          <td><span class="badge badge-ok">${item.deviceStatus || "ESP32 Online"}</span></td>
        </tr>`;
      })
      .join("");
  }

  // =========================================================================
  // Pengaturan & PWA Install
  // =========================================================================

  function renderSettingsPage() {
    $("input-custom-interval").value = String(state.intervalSec);
    document.querySelectorAll("#interval-presets .filter-chip").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.interval) === state.intervalSec);
    });
    $("set-record-count").textContent = `${state.records.length} rekaman tersimpan`;
    updatePwaInstallUI();
  }

  function updatePwaInstallUI() {
    const btn = $("btn-install-pwa");
    const statusBadge = $("pwa-install-status");
    const guide = $("pwa-manual-guide");

    const isStandalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      window.navigator.standalone === true;

    if (isStandalone) {
      btn.disabled = true;
      btn.textContent = "Sudah Terinstal";
      setBadge(statusBadge, "Berjalan dalam mode aplikasi (PWA)", "badge-ok");
      guide.classList.add("hidden");
      return;
    }

    if (state.deferredInstallPrompt) {
      btn.disabled = false;
      btn.textContent = "Instal Aplikasi AgroSoil";
      setBadge(statusBadge, "Siap diinstal pada perangkat ini", "badge-ok");
      guide.classList.add("hidden");
    } else {
      btn.disabled = false;
      btn.textContent = "Panduan Instalasi PWA";
      setBadge(statusBadge, "Menunggu prompt browser / instal manual", "badge-neutral");
    }
  }

  // =========================================================================
  // Event Wiring
  // =========================================================================

  function bindEvents() {
    // Navigation (Sidebar + Bottom Nav + Overview DIKW CTA)
    document.querySelectorAll(".nav-item, .bottom-nav-item").forEach((btn) => {
      btn.addEventListener("click", () => navigateTo(btn.dataset.page));
    });

    $("btn-goto-dikw").addEventListener("click", () => navigateTo("dikw"));

    // Theme Toggles
    const toggleTheme = () => applyTheme(state.theme === "dark" ? "light" : "dark");
    $("btn-theme-sidebar").addEventListener("click", toggleTheme);
    $("btn-theme-topbar").addEventListener("click", toggleTheme);
    document.querySelectorAll("[data-theme-choice]").forEach((btn) => {
      btn.addEventListener("click", () => applyTheme(btn.dataset.themeChoice));
    });

    // Manual Refresh & Test Connection
    const triggerRefresh = () => {
      state.countdownSec = state.intervalSec;
      updateCountdownBadge();
      fetchLiveSensorData();
    };
    $("btn-refresh-now").addEventListener("click", triggerRefresh);
    $("btn-test-connection").addEventListener("click", triggerRefresh);

    // Statistik Filters
    document.querySelectorAll("#page-statistik .filter-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        state.statPeriod = chip.dataset.period;
        document.querySelectorAll("#page-statistik .filter-chip").forEach((c) =>
          c.classList.toggle("active", c === chip)
        );
        $("stat-custom-range").classList.toggle("hidden", state.statPeriod !== "custom");
        renderStatistikPage();
      });
    });

    $("btn-stat-apply-range").addEventListener("click", () => {
      state.statDateFrom = $("stat-date-from").value;
      state.statDateTo = $("stat-date-to").value;
      renderStatistikPage();
    });

    // DIKW Interactive Tiers
    const selectDikwTier = (tier) => {
      state.activeDikwTier = tier;
      renderDikwPage();
    };
    document.querySelectorAll(".pyramid-tier").forEach((tierEl) => {
      tierEl.addEventListener("click", () => selectDikwTier(tierEl.dataset.tier));
      tierEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          selectDikwTier(tierEl.dataset.tier);
        }
      });
    });
    document.querySelectorAll(".tier-pill").forEach((btn) => {
      btn.addEventListener("click", () => selectDikwTier(btn.dataset.tier));
    });

    // Riwayat Filters & Export
    $("hist-search").addEventListener("input", (e) => {
      state.histSearch = e.target.value;
      state.histPage = 1;
      renderRiwayatPage();
    });
    $("hist-date-from").addEventListener("change", (e) => {
      state.histDateFrom = e.target.value;
      state.histPage = 1;
      renderRiwayatPage();
    });
    $("hist-date-to").addEventListener("change", (e) => {
      state.histDateTo = e.target.value;
      state.histPage = 1;
      renderRiwayatPage();
    });
    $("hist-sort").addEventListener("change", (e) => {
      state.histSort = e.target.value;
      state.histPage = 1;
      renderRiwayatPage();
    });
    $("btn-hist-reset").addEventListener("click", () => {
      state.histSearch = "";
      state.histDateFrom = "";
      state.histDateTo = "";
      state.histSort = "desc";
      state.histPage = 1;
      $("hist-search").value = "";
      $("hist-date-from").value = "";
      $("hist-date-to").value = "";
      $("hist-sort").value = "desc";
      renderRiwayatPage();
    });
    $("btn-hist-prev").addEventListener("click", () => {
      if (state.histPage > 1) {
        state.histPage -= 1;
        renderRiwayatPage();
      }
    });
    $("btn-hist-next").addEventListener("click", () => {
      state.histPage += 1;
      renderRiwayatPage();
    });
    $("btn-export-csv").addEventListener("click", () => {
      const filtered = getFilteredHistoryRecords();
      db.exportMeasurementsToCsv(filtered);
    });

    // Settings Interval
    const saveInterval = (sec) => {
      const parsed = Math.min(3600, Math.max(5, parseInt(sec, 10) || 10));
      state.intervalSec = parsed;
      localStorage.setItem(STORAGE_KEYS.INTERVAL, String(parsed));
      $("input-custom-interval").value = String(parsed);
      $("interval-feedback").textContent = `Interval pembaruan disimpan: setiap ${parsed} detik.`;
      startPollingLoop();
      renderAllStatusAndLive();
      renderSettingsPage();
    };

    document.querySelectorAll("#interval-presets .filter-chip").forEach((btn) => {
      btn.addEventListener("click", () => saveInterval(btn.dataset.interval));
    });
    $("btn-save-interval").addEventListener("click", () => {
      saveInterval($("input-custom-interval").value);
    });

    // Clear History Modal
    const modal = $("clear-history-modal");
    $("btn-open-clear-modal").addEventListener("click", () => {
      $("modal-clear-body").textContent = `Anda akan menghapus ${state.records.length} catatan pengukuran lokal dari IndexedDB perangkat ini. Tindakan ini tidak dapat dibatalkan.`;
      modal.classList.remove("hidden");
    });
    $("btn-cancel-clear").addEventListener("click", () => modal.classList.add("hidden"));
    modal.addEventListener("click", (e) => {
      if (e.target === modal) modal.classList.add("hidden");
    });
    $("btn-confirm-clear").addEventListener("click", async () => {
      await db.clearAllMeasurements();
      state.records = [];
      state.histPage = 1;
      modal.classList.add("hidden");
      renderAllStatusAndLive();
      renderActivePage();
    });

    // PWA Install Prompt
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      updatePwaInstallUI();
    });

    window.addEventListener("appinstalled", () => {
      state.deferredInstallPrompt = null;
      updatePwaInstallUI();
    });

    $("btn-install-pwa").addEventListener("click", async () => {
      if (state.deferredInstallPrompt) {
        state.deferredInstallPrompt.prompt();
        await state.deferredInstallPrompt.userChoice;
        state.deferredInstallPrompt = null;
        updatePwaInstallUI();
        return;
      }
      const guide = $("pwa-manual-guide");
      guide.textContent =
        "Jika dialog instalasi otomatis tidak muncul: di Chrome/Edge desktop klik ikon instal pada bilah alamat; di Safari iOS ketuk tombol Bagikan lalu pilih 'Tambah ke Layar Utama'; di Chrome Android buka menu ⋮ lalu pilih 'Instal aplikasi'.";
      guide.classList.remove("hidden");
    });

    // Online / Offline listeners
    window.addEventListener("online", () => {
      state.live.internetOnline = true;
      updateCountdownBadge();
      fetchLiveSensorData();
    });

    window.addEventListener("offline", () => {
      state.live.internetOnline = false;
      state.live.blynkConnected = false;
      state.live.deviceOnline = null;
      state.live.temperature = null;
      state.live.moisture = null;
      state.live.errorType = "INTERNET_OFFLINE";
      state.live.message = "Koneksi internet terputus.";
      updateCountdownBadge();
      renderAllStatusAndLive();
    });

    // Resize charts smoothly
    let resizeTimer = null;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => renderChartsForActivePage(), 120);
    });
  }

  // =========================================================================
  // Service Worker & Bootstrap
  // =========================================================================

  function registerServiceWorker() {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("./service-worker.js").catch((err) => {
        console.warn("Pendaftaran Service Worker gagal:", err);
      });
    }
  }

  async function init() {
    loadInitialSettings();
    applyTheme(state.theme);
    bindEvents();
    registerServiceWorker();

    try {
      state.records = await db.getAllMeasurements();
    } catch (err) {
      console.error("Gagal memuat IndexedDB:", err);
      state.records = [];
    }

    // Set default date bounds untuk input filter jika data tersedia (zona waktu lokal)
    const toLocalDateStr = (ms) => {
      const d = new Date(ms);
      const pad = (n) => String(n).padStart(2, "0");
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    };
    if (state.records.length > 0) {
      $("stat-date-from").value = toLocalDateStr(state.records[0].tsMs);
      $("stat-date-to").value = toLocalDateStr(state.records[state.records.length - 1].tsMs);
    }

    renderAllStatusAndLive();
    renderActivePage();
    startPollingLoop();
    fetchLiveSensorData();
  }

  document.addEventListener("DOMContentLoaded", init);
})(window);
