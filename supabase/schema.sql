-- ============================================================================
-- ShortLink API (Mini Bitly) v2 — Full Supabase PostgreSQL Schema
-- Jalankan script ini untuk instalasi baru dari awal.
-- Jika tabel urls & click_logs sudah ada sebelumnya, jalankan migration_v2.sql
-- ============================================================================

-- 1. Tabel users: menyimpan akun Pengguna (user) dan Admin (admin)
CREATE TABLE IF NOT EXISTS public.users (
    id BIGSERIAL PRIMARY KEY,
    username VARCHAR(50) NOT NULL,
    email VARCHAR(255) NOT NULL,
    password_hash TEXT NOT NULL,
    role VARCHAR(20) NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    is_subscribed BOOLEAN NOT NULL DEFAULT FALSE,
    subscribed_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT users_username_unique UNIQUE (username),
    CONSTRAINT users_email_unique UNIQUE (email)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower
    ON public.users (LOWER(username));
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower
    ON public.users (LOWER(email));

-- 2. Tabel device_quotas: membatasi maksimal 2x shorten per device untuk user belum langganan
CREATE TABLE IF NOT EXISTS public.device_quotas (
    device_id VARCHAR(128) PRIMARY KEY,
    fingerprint_hash VARCHAR(128) NOT NULL,
    shorten_count INT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_device_quotas_fingerprint
    ON public.device_quotas (fingerprint_hash);

-- 3. Tabel urls: menyimpan tautan asli dan short_code unik
CREATE TABLE IF NOT EXISTS public.urls (
    id BIGSERIAL PRIMARY KEY,
    short_code VARCHAR(32) NOT NULL,
    original_url TEXT NOT NULL,
    user_id BIGINT NULL REFERENCES public.users(id) ON DELETE SET NULL,
    device_id VARCHAR(128) NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT urls_short_code_unique UNIQUE (short_code)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_urls_short_code
    ON public.urls (short_code);
CREATE INDEX IF NOT EXISTS idx_urls_created_at
    ON public.urls (created_at DESC);

-- 4. Tabel click_logs: menyimpan riwayat klik secara relasional
CREATE TABLE IF NOT EXISTS public.click_logs (
    id BIGSERIAL PRIMARY KEY,
    url_id BIGINT NOT NULL REFERENCES public.urls(id) ON DELETE CASCADE,
    clicked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    user_agent TEXT NULL,
    referrer VARCHAR(255) NULL
);

CREATE INDEX IF NOT EXISTS idx_click_logs_url_id_clicked_at
    ON public.click_logs (url_id, clicked_at DESC);

-- 5. Tabel transactions: mencatat pembayaran langganan Lifetime via Midtrans
CREATE TABLE IF NOT EXISTS public.transactions (
    id BIGSERIAL PRIMARY KEY,
    order_id VARCHAR(64) NOT NULL UNIQUE,
    user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    gross_amount INT NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'pending',
    snap_token TEXT NULL,
    redirect_url TEXT NULL,
    paid_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_transactions_user_id
    ON public.transactions (user_id);

-- 6. Tabel keepalive_logs: menyimpan log ping mingguan agar Supabase tidak terkena auto-pause
CREATE TABLE IF NOT EXISTS public.keepalive_logs (
    id BIGSERIAL PRIMARY KEY,
    source VARCHAR(50) NOT NULL DEFAULT 'cron',
    pinged_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Row Level Security (RLS)
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_quotas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.urls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.click_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.keepalive_logs ENABLE ROW LEVEL SECURITY;
