(function (global) {
  "use strict";

  const DB_NAME = "AgroSoilDB";
  const DB_VERSION = 1;
  const STORE_NAME = "measurements";

  let dbInstance = null;

  function openDatabase() {
    if (dbInstance) {
      return Promise.resolve(dbInstance);
    }
    return new Promise((resolve, reject) => {
      if (!("indexedDB" in global)) {
        reject(new Error("Browser ini tidak mendukung IndexedDB."));
        return;
      }
      const request = global.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, {
            keyPath: "id",
            autoIncrement: true,
          });
          store.createIndex("tsMs", "tsMs", { unique: false });
          store.createIndex("timestamp", "timestamp", { unique: false });
        }
      };

      request.onsuccess = (event) => {
        dbInstance = event.target.result;
        dbInstance.onclose = () => {
          dbInstance = null;
        };
        resolve(dbInstance);
      };

      request.onerror = () => {
        reject(request.error || new Error("Gagal membuka database IndexedDB."));
      };
    });
  }

  async function addMeasurement(entry) {
    const db = await openDatabase();
    const tsMs = Number.isFinite(entry.tsMs) ? entry.tsMs : Date.parse(entry.timestamp) || Date.now();
    const record = {
      timestamp: entry.timestamp || new Date(tsMs).toISOString(),
      tsMs,
      temperature: Number(entry.temperature),
      moisture: Number(entry.moisture),
      deviceStatus: entry.deviceStatus || "Online",
    };

    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.add(record);
      req.onsuccess = (ev) => {
        resolve({ ...record, id: ev.target.result });
      };
      req.onerror = () => {
        reject(req.error || new Error("Gagal menyimpan pengukuran ke IndexedDB."));
      };
    });
  }

  async function getAllMeasurements() {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const list = Array.isArray(req.result) ? req.result : [];
        list.sort((a, b) => (a.tsMs || 0) - (b.tsMs || 0));
        resolve(list);
      };
      req.onerror = () => {
        reject(req.error || new Error("Gagal membaca riwayat dari IndexedDB."));
      };
    });
  }

  async function clearAllMeasurements() {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.clear();
      req.onsuccess = () => resolve();
      req.onerror = () => {
        reject(req.error || new Error("Gagal menghapus riwayat IndexedDB."));
      };
    });
  }

  function escapeCsvField(val) {
    const str = String(val ?? "");
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function exportMeasurementsToCsv(records) {
    if (!Array.isArray(records) || records.length === 0) {
      return false;
    }

    const headers = [
      "Timestamp_ISO",
      "Tanggal",
      "Waktu",
      "Suhu_Tanah_C",
      "Kelembapan_Tanah_Persen",
      "Status_Perangkat",
    ];

    const lines = [headers.join(",")];

    for (const item of records) {
      const d = new Date(item.tsMs || item.timestamp);
      const tanggal = d.toLocaleDateString("id-ID", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      });
      const waktu = d.toLocaleTimeString("id-ID", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      });

      lines.push(
        [
          escapeCsvField(item.timestamp),
          escapeCsvField(tanggal),
          escapeCsvField(waktu),
          escapeCsvField(Number(item.temperature).toFixed(2)),
          escapeCsvField(Number(item.moisture).toFixed(1)),
          escapeCsvField(item.deviceStatus || "Online"),
        ].join(",")
      );
    }

    const csvContent = "\uFEFF" + lines.join("\r\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);

    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;

    const link = document.createElement("a");
    link.href = url;
    link.download = `agrosoil-riwayat-${stamp}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  }

  global.AgroSoil = global.AgroSoil || {};
  global.AgroSoil.db = {
    openDatabase,
    addMeasurement,
    getAllMeasurements,
    clearAllMeasurements,
    exportMeasurementsToCsv,
  };
})(window);
