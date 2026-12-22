# Arena Komentar LIVE — Game Interaktif TikTok LIVE (Android Termux)

Game interaktif TikTok LIVE ringan tanpa PC yang dijalankan langsung menggunakan **Node.js di Termux Android** dan ditampilkan melalui **browser Android** (`http://localhost:3000`).

Dibangun murni dengan:
- **Node.js** (HTTP server bawaan tanpa framework berat)
- **tiktok-live-connector** (`^2.6.0`)
- **ws** (WebSocket `^8.23.4`)
- **HTML, CSS, dan JavaScript murni** (tanpa React, tanpa Next.js)

Tidak ada data komentar palsu dan tidak ada simulasi koneksi TikTok. Semua komentar, jumlah penonton, like, gift, dan status koneksi berasal langsung dari siaran TikTok LIVE asli.

---

## Struktur Proyek

```text
tiktok-live-game/
├── package.json
├── server.js
├── README.md
└── public/
    ├── index.html
    ├── style.css
    └── game.js
```

---

## Cara Instalasi & Menjalankan di Termux Android (Tanpa PC)

### 1. Perbarui paket & install Node.js
Buka aplikasi **Termux**, lalu jalankan:

```bash
pkg update && pkg upgrade -y
pkg install nodejs -y
```

Pastikan Node.js sudah terpasang (disarankan versi 18 ke atas):

```bash
node -v
npm -v
```

### 2. Masuk ke folder proyek & install dependency

```bash
cd tiktok-live-game
npm install
```

### 3. Jalankan server

```bash
npm start
```

Jika berhasil, akan muncul pesan:

```text
===============================================
  TIKTOK LIVE INTERACTIVE GAME SERVER AKTIF
  Buka di browser Android: http://localhost:3000
  Tekan Ctrl + C untuk menghentikan server.
===============================================
```

> **Tip Opsional:** Anda juga bisa langsung menghubungkan username saat menjalankan server:
> ```bash
> TIKTOK_USERNAME=nama_akun_live npm start
> ```

### 4. Buka di Browser Android
1. Biarkan Termux tetap berjalan di latar belakang.
2. Buka **Chrome** atau browser Android lainnya.
3. Akses alamat:
   ```text
   http://localhost:3000
   ```
4. Ketuk tombol **Aktifkan Audio** sekali agar browser Android mengizinkan suara Text-to-Speech (TTS) Bahasa Indonesia.
5. Masukkan **username TikTok yang sedang LIVE** (tanpa atau dengan `@`, atau tempel URL `https://www.tiktok.com/@username/live`), lalu ketuk **Hubungkan**.

---

## Fitur Utama

1. **Koneksi TikTok LIVE berdasarkan username** langsung dari antarmuka browser.
2. **Pembacaan komentar real-time** (username & isi komentar) menggunakan `tiktok-live-connector` v2.
3. **Pengiriman real-time via WebSocket (`ws`)** ke browser Android dengan heartbeat otomatis.
4. **Game Arena Tarik Tambang (Tim Merah vs Tim Biru)** berbasis HTML5 Canvas yang langsung bereaksi terhadap komentar penonton:
   - `merah`, `api`, `red`, `fire`, `panas`, `kiri`, `1` → Menembakkan proyektil **Tim Merah** (+10 skor & dorong ke kanan).
   - `biru`, `es`, `blue`, `ice`, `dingin`, `kanan`, `2` → Menembakkan proyektil **Tim Biru** (+10 skor & dorong ke kiri).
   - `bom`, `boom`, `ledak`, `serang`, `attack`, `ult`, `ulti` → Memicu **Ledakan Shockwave** + efek getar layar (+12 skor).
   - `gas`, `go`, `lompat`, `jump`, `semangat`, `boost`, `turbo` → Memicu efek **Energi Boost**.
   - **Komentar lainnya** tetap menampilkan teks mengambang dan percikan partikel di arena.
   - **Like & Gift** real-time dari TikTok LIVE ikut memicu efek visual dan bonus skor.
5. **Text-to-Speech (TTS) Bahasa Indonesia** (`id-ID`) dengan sistem **antrean suara FIFO** agar suara tidak bertumpuk, dilengkapi:
   - Tombol **TTS: Aktif / Mati**
   - Tombol **Aktifkan Audio** (untuk membuka izin suara browser Android)
   - Tombol **Mode: Semua Komentar / Hanya Perintah**
   - Tombol **Lewati** (lewati suara yang sedang dibaca)
   - Tombol **Hapus Antrean**
   - *Watchdog timer* otomatis agar antrean tidak macet di Chrome Android.
6. **Tampilan komentar LIVE real-time** dengan batas maksimum 100 item di DOM agar tetap ringan di HP Android.
7. **Indikator koneksi ganda**: status **WebSocket** dan **TikTok LIVE** selalu terlihat jelas di bagian atas.
8. **Auto-Reconnect otomatis** baik pada koneksi TikTok LIVE maupun koneksi WebSocket ketika jaringan terputus sementara (menggunakan *exponential backoff*).

---

## Mengubah Port (Opsional)

Default server berjalan di port `3000`. Jika port `3000` sedang dipakai proses lain:

```bash
PORT=3001 npm start
```

Lalu buka `http://localhost:3001` di browser Android.

---

## Troubleshooting Umum

| Masalah | Solusi |
| --- | --- |
| `Akun tersebut sedang tidak LIVE di TikTok saat ini.` | Pastikan akun target memang sedang siaran LIVE saat menekan **Hubungkan**. |
| Suara TTS tidak keluar di Android | Ketuk tombol **Aktifkan Audio** di halaman game. Pastikan volume media HP tidak bisu dan bahasa **Indonesia** sudah terpasang di pengaturan *Text-to-speech* Android (Google Speech Services). |
| Koneksi terputus saat layar HP mati | Di pengaturan Android, nonaktifkan optimasi baterai untuk **Termux** dan jalankan `termux-wake-lock` sebelum memulai server. |
| `EADDRINUSE: address already in use :::3000` | Hentikan server lama di Termux dengan `Ctrl + C`, atau jalankan di port lain: `PORT=3001 npm start`. |
| `npm install` gagal di Termux | Pastikan paket terbaru dengan `pkg update && pkg upgrade -y && pkg install nodejs -y`, lalu ulangi `npm install`. |
