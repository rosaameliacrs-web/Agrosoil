const https = require("https");
const http = require("http");

const REQUEST_TIMEOUT_MS = 7500;

const NO_CACHE_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
  "Pragma": "no-cache",
  "Expires": "0",
  "X-Content-Type-Options": "nosniff",
};

function jsonResponse(statusCode, payload) {
  return {
    statusCode,
    headers: NO_CACHE_HEADERS,
    body: JSON.stringify(payload),
  };
}

function sanitizeMessage(msg, token) {
  if (!msg) return "Terjadi kesalahan saat menghubungi Blynk Cloud.";
  let safe = String(msg);
  if (token) {
    safe = safe.split(token).join("[REDACTED]");
  }
  safe = safe.replace(/token=[^&\s]+/gi, "token=[REDACTED]");
  return safe;
}

function normalizeServerUrl(rawServer) {
  const trimmed = String(rawServer || "").trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    return {
      baseUrl: `${parsed.protocol}//${parsed.host}`,
      host: parsed.host,
    };
  } catch {
    return null;
  }
}

function normalizePin(rawPin) {
  return String(rawPin || "").trim().toUpperCase();
}

function httpGetText(urlString, timeoutMs) {
  if (typeof fetch === "function") {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    return fetch(urlString, {
      method: "GET",
      headers: { Accept: "application/json, text/plain;q=0.9, */*;q=0.8" },
      signal: controller.signal,
    })
      .then(async (res) => {
        const text = await res.text();
        return { status: res.status, ok: res.ok, text };
      })
      .finally(() => clearTimeout(timer));
  }

  return new Promise((resolve, reject) => {
    const parsed = new URL(urlString);
    const client = parsed.protocol === "http:" ? http : https;
    const req = client.get(
      parsed,
      { headers: { Accept: "application/json, text/plain;q=0.9, */*;q=0.8" } },
      (res) => {
        let data = "";
        res.on("data", (chunk) => {
          data += chunk;
        });
        res.on("end", () => {
          resolve({
            status: res.statusCode || 500,
            ok: res.statusCode >= 200 && res.statusCode < 300,
            text: data,
          });
        });
      }
    );
    req.setTimeout(timeoutMs, () => {
      const err = new Error("Blynk API request timeout");
      err.name = "AbortError";
      req.destroy(err);
    });
    req.on("error", reject);
  });
}

function parseNumericValue(raw) {
  if (raw === null || raw === undefined || raw === "") return NaN;
  const candidate = Array.isArray(raw) ? raw[0] : raw;
  const num = Number(String(candidate).trim());
  return Number.isFinite(num) ? num : NaN;
}

function parseBooleanResponse(text) {
  const clean = String(text || "").trim().toLowerCase();
  if (clean === "true" || clean === "1") return true;
  if (clean === "false" || clean === "0") return false;
  try {
    const parsed = JSON.parse(clean);
    if (typeof parsed === "boolean") return parsed;
  } catch {
    // ignore JSON parse failure
  }
  return null;
}

function extractBlynkErrorMessage(text, status) {
  try {
    const parsed = JSON.parse(text);
    if (parsed && parsed.error && parsed.error.message) {
      return parsed.error.message;
    }
    if (parsed && parsed.message) {
      return parsed.message;
    }
  } catch {
    // plain text body
  }
  const trimmed = String(text || "").trim();
  if (trimmed) return trimmed.slice(0, 180);
  return `Blynk Cloud mengembalikan status HTTP ${status}`;
}

exports.handler = async function handler(event) {
  if (event && event.httpMethod && event.httpMethod !== "GET") {
    return jsonResponse(405, {
      ok: false,
      errorType: "METHOD_NOT_ALLOWED",
      message: "Metode HTTP tidak diizinkan. Gunakan GET.",
    });
  }

  const token = (process.env.BLYNK_AUTH_TOKEN || "").trim();
  const rawServer = (process.env.BLYNK_SERVER || "").trim();
  const tempPin = normalizePin(process.env.BLYNK_TEMP_PIN);
  const moisturePin = normalizePin(process.env.BLYNK_MOISTURE_PIN);

  const missingVars = [];
  if (!token) missingVars.push("BLYNK_AUTH_TOKEN");
  if (!rawServer) missingVars.push("BLYNK_SERVER");
  if (!tempPin) missingVars.push("BLYNK_TEMP_PIN");
  if (!moisturePin) missingVars.push("BLYNK_MOISTURE_PIN");

  if (missingVars.length > 0) {
    return jsonResponse(500, {
      ok: false,
      errorType: "CONFIG_MISSING",
      deviceOnline: false,
      blynkConnected: false,
      missing: missingVars,
      timestamp: new Date().toISOString(),
      message: `Environment variable belum lengkap: ${missingVars.join(", ")}`,
    });
  }

  const serverInfo = normalizeServerUrl(rawServer);
  if (!serverInfo) {
    return jsonResponse(500, {
      ok: false,
      errorType: "CONFIG_INVALID",
      deviceOnline: false,
      blynkConnected: false,
      timestamp: new Date().toISOString(),
      message: "Format BLYNK_SERVER tidak valid.",
    });
  }

  const encodedToken = encodeURIComponent(token);
  const encodedTempPin = encodeURIComponent(tempPin);
  const encodedMoisturePin = encodeURIComponent(moisturePin);

  const hwStatusUrl = `${serverInfo.baseUrl}/external/api/isHardwareConnected?token=${encodedToken}`;
  const multiPinUrl = `${serverInfo.baseUrl}/external/api/get?token=${encodedToken}&${encodedTempPin}&${encodedMoisturePin}`;

  try {
    const [hwRes, multiRes] = await Promise.all([
      httpGetText(hwStatusUrl, REQUEST_TIMEOUT_MS),
      httpGetText(multiPinUrl, REQUEST_TIMEOUT_MS),
    ]);

    if (!hwRes.ok) {
      return jsonResponse(502, {
        ok: false,
        errorType: "BLYNK_API_ERROR",
        statusCode: hwRes.status,
        deviceOnline: false,
        blynkConnected: false,
        serverHost: serverInfo.host,
        pins: { temp: tempPin, moisture: moisturePin },
        timestamp: new Date().toISOString(),
        message: sanitizeMessage(extractBlynkErrorMessage(hwRes.text, hwRes.status), token),
      });
    }

    const deviceOnline = parseBooleanResponse(hwRes.text);
    if (deviceOnline === null) {
      return jsonResponse(502, {
        ok: false,
        errorType: "BLYNK_API_ERROR",
        deviceOnline: false,
        blynkConnected: false,
        serverHost: serverInfo.host,
        pins: { temp: tempPin, moisture: moisturePin },
        timestamp: new Date().toISOString(),
        message: "Respons status perangkat dari Blynk Cloud tidak dikenali.",
      });
    }

    // Jika perangkat ESP32 offline, jangan tampilkan nilai lama dari datastream Blynk sebagai data terbaru.
    if (!deviceOnline) {
      return jsonResponse(200, {
        ok: true,
        status: "DEVICE_OFFLINE",
        deviceOnline: false,
        blynkConnected: true,
        temperature: null,
        moisture: null,
        serverHost: serverInfo.host,
        pins: { temp: tempPin, moisture: moisturePin },
        timestamp: new Date().toISOString(),
        message: "ESP32 saat ini offline di Blynk Cloud. Data lama tidak ditampilkan sebagai pembacaan terkini.",
      });
    }

    if (!multiRes.ok) {
      return jsonResponse(502, {
        ok: false,
        errorType: "BLYNK_API_ERROR",
        statusCode: multiRes.status,
        deviceOnline: true,
        blynkConnected: false,
        serverHost: serverInfo.host,
        pins: { temp: tempPin, moisture: moisturePin },
        timestamp: new Date().toISOString(),
        message: sanitizeMessage(extractBlynkErrorMessage(multiRes.text, multiRes.status), token),
      });
    }

    let rawTemp;
    let rawMoisture;
    let parsedMulti = null;
    try {
      parsedMulti = JSON.parse(multiRes.text);
    } catch {
      parsedMulti = null;
    }

    if (
      parsedMulti &&
      typeof parsedMulti === "object" &&
      !Array.isArray(parsedMulti) &&
      Object.prototype.hasOwnProperty.call(parsedMulti, tempPin) &&
      Object.prototype.hasOwnProperty.call(parsedMulti, moisturePin)
    ) {
      rawTemp = parsedMulti[tempPin];
      rawMoisture = parsedMulti[moisturePin];
    } else {
      // Fallback ke panggilan per-pin jika format respons server berbeda
      const [tempRes, moistRes] = await Promise.all([
        httpGetText(
          `${serverInfo.baseUrl}/external/api/get?token=${encodedToken}&${encodedTempPin}`,
          REQUEST_TIMEOUT_MS
        ),
        httpGetText(
          `${serverInfo.baseUrl}/external/api/get?token=${encodedToken}&${encodedMoisturePin}`,
          REQUEST_TIMEOUT_MS
        ),
      ]);

      if (!tempRes.ok || !moistRes.ok) {
        const failed = !tempRes.ok ? tempRes : moistRes;
        return jsonResponse(502, {
          ok: false,
          errorType: "BLYNK_API_ERROR",
          statusCode: failed.status,
          deviceOnline: true,
          blynkConnected: false,
          serverHost: serverInfo.host,
          pins: { temp: tempPin, moisture: moisturePin },
          timestamp: new Date().toISOString(),
          message: sanitizeMessage(extractBlynkErrorMessage(failed.text, failed.status), token),
        });
      }

      try {
        rawTemp = JSON.parse(tempRes.text);
      } catch {
        rawTemp = tempRes.text;
      }
      try {
        rawMoisture = JSON.parse(moistRes.text);
      } catch {
        rawMoisture = moistRes.text;
      }
    }

    const temperature = parseNumericValue(rawTemp);
    const moisture = parseNumericValue(rawMoisture);

    if (temperature === -127) {
      return jsonResponse(200, {
        ok: false,
        errorType: "SENSOR_FAULT",
        deviceOnline: true,
        blynkConnected: true,
        temperature: null,
        moisture: Number.isFinite(moisture) ? Number(moisture.toFixed(1)) : null,
        serverHost: serverInfo.host,
        pins: { temp: tempPin, moisture: moisturePin },
        timestamp: new Date().toISOString(),
        message: "Sensor suhu DS18B20 melaporkan kode galat -127°C (kabel/probe tidak terbaca oleh ESP32).",
      });
    }

    if (!Number.isFinite(temperature) || !Number.isFinite(moisture)) {
      return jsonResponse(502, {
        ok: false,
        errorType: "INVALID_SENSOR_DATA",
        deviceOnline: true,
        blynkConnected: true,
        serverHost: serverInfo.host,
        pins: { temp: tempPin, moisture: moisturePin },
        timestamp: new Date().toISOString(),
        message: "Nilai sensor DS18B20 atau FC-28 dari Blynk Cloud bukan angka yang valid.",
      });
    }

    const roundedTemp = Number(temperature.toFixed(2));
    const clampedMoisture = Math.min(100, Math.max(0, Number(moisture.toFixed(1))));

    return jsonResponse(200, {
      ok: true,
      status: "ONLINE",
      deviceOnline: true,
      blynkConnected: true,
      temperature: roundedTemp,
      moisture: clampedMoisture,
      serverHost: serverInfo.host,
      pins: { temp: tempPin, moisture: moisturePin },
      timestamp: new Date().toISOString(),
      message: "Pembacaan aktual berhasil diambil dari Blynk Cloud.",
    });
  } catch (err) {
    const isTimeout = err && err.name === "AbortError";
    return jsonResponse(isTimeout ? 504 : 502, {
      ok: false,
      errorType: "BLYNK_API_ERROR",
      deviceOnline: false,
      blynkConnected: false,
      serverHost: serverInfo.host,
      pins: { temp: tempPin, moisture: moisturePin },
      timestamp: new Date().toISOString(),
      message: isTimeout
        ? "Permintaan ke Blynk Cloud melebihi batas waktu (timeout)."
        : sanitizeMessage(err && err.message, token),
    });
  }
};
