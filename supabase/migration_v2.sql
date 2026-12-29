-- ============================================================================
-- ShortLink API — Migration v2 (Users, Roles, Device Quota, Midtrans, Keepalive)
-- Jalankan script ini di Supabase Dashboard -> SQL Editor -> New Query
-- Aman dijalankan meskipun tabel urls & click_logs sudah ada sebelumnya!
-- ============================================================================

-- 1. Buat tabel users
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

-- 2. Buat tabel device_quotas (kuota 2x shorten per device untuk non-subscriber)
CREATE TABLE IF NOT EXISTS public.device_quotas (
    device_id VARCHAR(128) PRIMARY KEY,
    fingerprint_hash VARCHAR(128) NOT NULL,
    shorten_count INT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_device_quotas_fingerprint
    ON public.device_quotas (fingerprint_hash);

-- 3. Tambahkan kolom user_id & device_id pada tabel urls yang sudah ada
ALTER TABLE public.urls
    ADD COLUMN IF NOT EXISTS user_id BIGINT NULL REFERENCES public.users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS device_id VARCHAR(128) NULL;

CREATE INDEX IF NOT EXISTS idx_urls_created_at
    ON public.urls (created_at DESC);

-- 4. Buat tabel transactions (Midtrans Lifetime Subscription)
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

-- 5. Buat tabel keepalive_logs (Anti-pause Supabase mingguan)
CREATE TABLE IF NOT EXISTS public.keepalive_logs (
    id BIGSERIAL PRIMARY KEY,
    source VARCHAR(50) NOT NULL DEFAULT 'cron',
    pinged_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Aktifkan RLS pada semua tabel baru
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_quotas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.keepalive_logs ENABLE ROW LEVEL SECURITY;
