# ShortLink API v2 — Calm System (Supabase + Midtrans)

Layanan pemendek tautan (*URL Shortener*) & analitik klik berbasis **Node.js + Express + PostgreSQL (Supabase)** dengan antarmuka **CALM / SYSTEM (Emerald & Ivory Soft UI)**, manajemen role (**Admin** & **User**), kuota gratis **2x per perangkat**, integrasi **Midtrans Snap (Lifetime Subscription)**, serta **Weekly Keepalive Cron** anti-pause Supabase.

---

## Fitur Utama (v2)
- **Autentikasi & Role (`admin` & `user`):**
  - Wajib login sebelum memperpendek URL (mendukung login menggunakan **Username** atau **Email** + **Password**).
  - Akun Admin pertama otomatis di-*seed* dari variabel `.env` (`ADMIN_USERNAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`).
- **Pembatasan Tampilan Berdasarkan Role:**
  - Role `user`: hanya menampilkan bagian **01 Create Short Link** + panel status kuota / upgrade langganan.
  - Role `admin`: menampilkan **01 Create Short Link**, **02 Click Analytics**, dan **03 Recent Links**.
- **03 Recent Links Auto-Refresh Mingguan:**
  - Hanya menampilkan tautan dari **7 hari terakhir** (*weekly rolling window*, data lama tetap tersimpan aman di database) + auto-refresh mingguan di dashboard Admin.
- **Kuota 2x Per Device & Langganan Lifetime (Midtrans Snap):**
  - Pengguna yang belum berlangganan dibatasi **2x shorten per perangkat** (dilacak via *HttpOnly device cookie*, `X-Device-Id`, dan *device fingerprint* sehingga ganti akun di perangkat yang sama tidak me-reset kuota).
  - Pembayaran sekali bayar (*Lifetime Unlimited*) menggunakan **Midtrans Snap** (Sandbox / Production) lengkap dengan verifikasi status transaksi & HTTP Notification Webhook.
- **Weekly Supabase Keepalive (`1x seminggu`):**
  - Endpoint `/api/cron/keepalive` otomatis dipanggil seminggu sekali oleh **Vercel Cron** (`0 0 * * 0` — setiap Minggu pukul 00:00 UTC) atau *weekly timer* di `src/server.js` untuk mencegah database Supabase Free Tier terkena *auto-pause*.

---

## Langkah Update Database Supabase (Migrasi v2)

Jika kamu sudah menjalankan `schema.sql` versi pertama sebelumnya:
1. Buka **Supabase Dashboard -> SQL Editor -> New Query**.
2. Salin seluruh isi file [`supabase/migration_v2.sql`](supabase/migration_v2.sql), lalu klik **Run**.
3. Pastikan tabel baru (`users`, `device_quotas`, `transactions`, `keepalive_logs`) muncul di **Table Editor**.

*(Untuk proyek Supabase baru dari nol, cukup jalankan [`supabase/schema.sql`](supabase/schema.sql)).*

---

## Konfigurasi Environment Variables (`.env` & Vercel)

Salin `.env.example` ke `.env` dan sesuaikan nilainya:

```env
PORT=3000
BASE_URL=http://localhost:3000
DATABASE_URL=postgresql://postgres.[PROJECT-REF]:[PASSWORD]@aws-1-ap-southeast-1.pooler.supabase.com:6543/postgres

JWT_SECRET=ganti-dengan-secret-key-panjang-dan-acak-2026
ADMIN_USERNAME=admin
ADMIN_EMAIL=admin@shortlink.local
ADMIN_PASSWORD=AdminShortlink2026

CRON_SECRET=shortlink-weekly-keepalive

# Midtrans Sandbox Keys (Daftar gratis di dashboard.sandbox.midtrans.com -> Settings -> Access Keys)
MIDTRANS_SERVER_KEY=SB-Mid-server-xxxxxxxxxxxxxxxxxxxxxxxx
MIDTRANS_CLIENT_KEY=SB-Mid-client-xxxxxxxxxxxxxxxxxxxxxxxx
MIDTRANS_IS_PRODUCTION=false
SUBSCRIPTION_PRICE=25000
```

> Jangan lupa tambahkan variabel-variabel di atas ke **Vercel Dashboard -> Settings -> Environment Variables** sebelum *redeploy*.

---

## Menjalankan & Menguji Proyek

```powershell
# Jalankan test otomatis
npm test

# Jalankan server lokal
npm run dev
```

---

## Daftar Endpoint API

| Method | Endpoint | Akses | Deskripsi |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | Publik | Cek status server & koneksi database |
| `POST` | `/api/auth/register` | Publik | Registrasi akun role `user` |
| `POST` | `/api/auth/login` | Publik | Login dengan `identifier` (Username / Email) & `password` |
| `POST` | `/api/auth/logout` | Publik | Logout & hapus cookie sesi |
| `GET` | `/api/auth/me` | Publik | Cek status login, role, langganan, dan sisa kuota device |
| `POST` | `/api/shorten` | User / Admin | Buat short link (maks 2x/device jika belum berlangganan) |
| `GET` | `/:short_code` | Publik | Redirect `302` ke URL asli + *async click logging* |
| `GET` | `/api/links` | **Admin** | Daftar recent links dalam 7 hari terakhir |
| `GET` | `/api/stats/:short_code` | **Admin** | Statistik klik harian & perangkat (`today\|week\|month\|all`) |
| `GET` | `/api/payments/config` | Publik | Konfigurasi Midtrans Snap Client Key & harga paket |
| `POST` | `/api/payments/checkout` | User | Buat transaksi Midtrans Snap (*Lifetime Unlimited*) |
| `POST` | `/api/payments/verify/:order_id` | User | Verifikasi status transaksi langsung ke Midtrans API |
| `POST` | `/api/payments/webhook` | Midtrans | Webhook notifikasi pembayaran Midtrans (SHA-512 verified) |
| `GET` | `/api/cron/keepalive` | Vercel Cron | Ping baca/tulis mingguan ke Supabase agar tidak *auto-pause* |
