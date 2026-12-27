# ShortLink API (Mini Bitly) — Calm System

Layanan pemendek tautan (*URL Shortener*) & analitik klik berbasis **Node.js + Express + PostgreSQL (Supabase)** dengan antarmuka **CALM / SYSTEM (Emerald & Ivory Soft UI)**.

---

## Langkah Membuat Database di Supabase

1. **Buat Proyek Supabase:**
   - Buka [supabase.com](https://supabase.com) dan login (gratis tanpa kartu kredit).
   - Klik **New Project**, pilih Organization, isi nama proyek (misal `shortlink-api`), buat **Database Password** (simpan password ini!), pilih Region terdekat (misal `Singapore / ap-southeast-1`), lalu klik **Create new project**.

2. **Jalankan SQL Schema (`supabase/schema.sql`):**
   - Di sidebar kiri Supabase Dashboard, buka **SQL Editor** -> klik **New Query**.
   - Salin seluruh isi file [`supabase/schema.sql`](supabase/schema.sql) ke editor, lalu klik **Run**.
   - Pastikan tabel `urls` dan `click_logs` muncul di menu **Table Editor**.

3. **Ambil Connection String (`DATABASE_URL`):**
   - Klik tombol **Connect** di bagian atas dashboard (atau buka **Project Settings -> Database -> Connection string**).
   - Pilih tab **URI**, lalu pilih mode **Transaction Pooler** (port `6543`) atau **Session Pooler** (port `5432`) agar kompatibel dengan IPv4.
   - Salin URL tersebut dan ganti `[YOUR-PASSWORD]` dengan password database yang kamu buat di langkah 1.

4. **Konfigurasi `.env`:**
   - Salin `.env.example` menjadi `.env`:
     ```bash
     cp .env.example .env
     ```
   - Isi `DATABASE_URL` dengan connection string Supabase tadi.

---

## Menjalankan Proyek Secara Lokal

```bash
# 1. Install dependencies
npm install

# 2. Jalankan test otomatis
npm test

# 3. Jalankan server (development)
npm run dev
```

Buka browser ke `http://localhost:3000` untuk melihat antarmuka **CALM / SYSTEM**.

---

## Daftar Endpoint API

| Method | Endpoint | Deskripsi |
| :--- | :--- | :--- |
| `GET` | `/health` | Mengecek status server dan koneksi database Supabase |
| `POST` | `/api/shorten` | Membuat short link baru (`original_url`, `custom_alias` opsional) |
| `GET` | `/:short_code` | Redirect `302` ke URL asli dan mencatat klik secara *asynchronous* |
| `GET` | `/api/stats/:short_code` | Statistik klik (`total_clicks`, `daily_clicks`, `devices`) dengan filter `?period=today\|week\|month\|all` |
| `GET` | `/api/links` | Daftar 20 tautan terbaru beserta jumlah kliknya |
