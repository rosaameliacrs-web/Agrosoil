# AgroSoil – Soil Environment Monitoring System

Aplikasi Progressive Web App (PWA) berkonsep **Soil Laboratory Dashboard** untuk pemantauan suhu tanah (**DS18B20**) dan kelembapan relatif tanah (**FC-28**) menggunakan mikrokontroler **ESP32** dan **Blynk Cloud** melalui **Netlify Functions**.

## Fitur Utama

- **Identitas Laboratorium Tanah**: Palet warna cokelat tanah, krem, terracotta, hijau zaitun, dan putih tulang dengan dukungan mode terang & mode gelap.
- **Overview**:
  - Visualisasi penampang lapisan tanah berbasis SVG yang menampilkan posisi sensor `FC-28` dan `DS18B20` terhubung ke node `ESP32`.
  - Radial gauge interaktif untuk suhu tanah (`°C`) dan kelembapan relatif tanah (`%`).
  - Pemisahan status koneksi **Internet**, **Blynk Cloud API**, dan **ESP32 Hardware** (tidak menampilkan data lama sebagai data terkini saat perangkat offline atau API gagal).
  - Grafik deret waktu gabungan dan ringkasan piramida DIKW.
- **Statistik**:
  - Grafik terpisah untuk suhu tanah (`°C`) dan kelembapan tanah (`%`).
  - Perhitungan minimum, maksimum, rata-rata, jumlah pengukuran, dan selisih perubahan (`Δ`) dibanding pengukuran sebelumnya.
  - Evaluasi tren (*Meningkat*, *Menurun*, atau *Relatif Stabil*) menggunakan regresi linier sederhana ketika tersedia minimal 5 pengukuran pada periode terpilih, tanpa menyimpulkan hubungan sebab-akibat antar sensor.
  - Filter periode (`Semua Data`, `1 Jam`, `6 Jam`, `24 Jam`, `7 Hari`, dan `Rentang Kustom`).
- **Piramida DIKW Interaktif**:
  - Empat tingkatan segitiga yang dapat diklik: **Data** (krem), **Information** (hijau zaitun), **Knowledge** (terracotta), dan **Wisdom** (cokelat tua).
  - Isi diperbarui langsung dari data aktual dan menampilkan keterangan jelas apabila jumlah pengukuran belum mencukupi untuk analisis.
  - Tidak menghasilkan rekomendasi tanaman, rekomendasi penyiraman, maupun keputusan tindakan otomatis.
- **Riwayat Lokal & Ekspor CSV**:
  - Penyimpanan riwayat secara lokal pada masing-masing browser/perangkat menggunakan `IndexedDB` (bukan database bersama).
  - Pencarian, filter tanggal, pengurutan, paginasi, dan ekspor ke berkas `.csv`.
- **Pengaturan & PWA**:
  - Pengaturan interval pengambilan data (default `10` detik), tema terang/gelap, tombol instal PWA, uji koneksi Blynk, serta penghapusan riwayat lokal dengan dialog konfirmasi.
  - `service-worker.js` hanya menyimpan aset aplikasi statis ke cache dan tidak menyimpan respons API sensor.

## Struktur Proyek

```text
agrosoil/
├── index.html                  # Struktur antarmuka dashboard & navigasi responsif
├── manifest.json               # Konfigurasi Progressive Web App
├── service-worker.js           # Cache aset aplikasi (non-API) untuk dukungan offline
├── netlify.toml                # Konfigurasi build, fungsi, redirect, & header no-store
├── package.json                # Metadata proyek & engine Node.js >= 18
├── .env.example                # Contoh environment variables untuk pengembangan lokal
├── .gitignore                  # Pengecualian berkas sensitif & build lokal
├── css/
│   └── styles.css              # Desain Soil Laboratory (Light/Dark, Sidebar & Bottom Nav)
├── js/
│   ├── db.js                   # Lapisan penyimpanan IndexedDB & ekspor CSV
│   ├── charts.js               # Radial gauge SVG & grafik Canvas interaktif
│   ├── dikw.js                 # Perhitungan statistik, tren, & piramida DIKW interaktif
│   └── app.js                  # State aplikasi, polling 10 detik, & kontrol PWA
├── icons/
│   ├── icon-192.png            # Ikon PWA 192x192 bertema lapisan tanah
│   └── icon-512.png            # Ikon PWA 512x512 bertema lapisan tanah
└── netlify/
    └── functions/
        └── sensor.js           # Serverless proxy aman ke Blynk Cloud API
```

## Integrasi Blynk & Variabel Lingkungan (Netlify)

Aplikasi ini tidak menyimpan atau mengekspos `BLYNK_AUTH_TOKEN` di kode frontend. Pengambilan data dilakukan dari sisi server melalui `netlify/functions/sensor.js`.

Atur keempat **Environment Variables** berikut pada dashboard Netlify (Site configuration -> Environment variables), atau di file `.env` untuk pengujian lokal:

| Variabel | Contoh Nilai | Keterangan |
| --- | --- | --- |
| `BLYNK_AUTH_TOKEN` | `xxxxxxxxxxxxxxxxxxxx` | Auth Token perangkat ESP32 pada Blynk Cloud |
| `BLYNK_SERVER` | `blynk.cloud` | Host/server Blynk Cloud Anda (misal `blynk.cloud` atau `sgp1.blynk.cloud`) |
| `BLYNK_TEMP_PIN` | `V0` | Virtual Pin datastream suhu tanah DS18B20 |
| `BLYNK_MOISTURE_PIN` | `V1` | Virtual Pin datastream kelembapan tanah FC-28 |

> **Catatan Arduino/ESP32:** Tidak ada perubahan yang diperlukan pada kode Arduino/ESP32 selama sketsa Anda sudah mengirimkan nilai suhu ke `BLYNK_TEMP_PIN` dan nilai kelembapan (%) ke `BLYNK_MOISTURE_PIN` pada akun Blynk yang sesuai.

## Cara Deploy ke GitHub & Netlify

1. **Unggah ke GitHub**:
   - Inisialisasi repository Git pada folder `agrosoil`, lalu push ke repository GitHub Anda.
   - Pastikan tidak mengunggah file `.env` (sudah dikecualikan di `.gitignore`).
2. **Deploy di Netlify**:
   - Masuk ke Netlify -> **Add new site** -> **Import an existing project**.
   - Pilih repository GitHub `agrosoil`.
   - Pengaturan build otomatis terbaca dari `netlify.toml` (`publish = "."`, `functions = "netlify/functions"`).
   - Tambahkan `BLYNK_AUTH_TOKEN`, `BLYNK_SERVER`, `BLYNK_TEMP_PIN`, dan `BLYNK_MOISTURE_PIN` di **Environment variables**.
   - Klik **Deploy site** (atau **Trigger deploy** setelah menambahkan environment variables).
3. **Pengujian Lokal (Opsional)**:
   - Salin `.env.example` menjadi `.env` dan isi kredensial Blynk Anda.
   - Jalankan `npx netlify-cli dev` pada folder proyek untuk menjalankan antarmuka beserta `/.netlify/functions/sensor`.
