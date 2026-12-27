-- ============================================================================
-- ShortLink API (Mini Bitly) — Supabase PostgreSQL Schema
-- Jalankan script ini di Supabase Dashboard -> SQL Editor -> New Query
-- ============================================================================

-- 1. Tabel urls: menyimpan tautan asli dan short_code unik
CREATE TABLE IF NOT EXISTS public.urls (
    id BIGSERIAL PRIMARY KEY,
    short_code VARCHAR(32) NOT NULL,
    original_url TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT urls_short_code_unique UNIQUE (short_code)
);

-- Index eksplisit pada short_code (UNIQUE constraint di atas sudah membuat B-tree index,
-- namun kita pastikan penamaan & keberadaannya jelas untuk lookup cepat O(log N))
CREATE UNIQUE INDEX IF NOT EXISTS idx_urls_short_code
    ON public.urls (short_code);

-- 2. Tabel click_logs: menyimpan riwayat klik secara relasional
CREATE TABLE IF NOT EXISTS public.click_logs (
    id BIGSERIAL PRIMARY KEY,
    url_id BIGINT NOT NULL REFERENCES public.urls(id) ON DELETE CASCADE,
    clicked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    user_agent TEXT NULL,
    referrer VARCHAR(255) NULL
);

-- Index untuk mempercepat query agregasi analitik per url_id & rentang waktu
CREATE INDEX IF NOT EXISTS idx_click_logs_url_id_clicked_at
    ON public.click_logs (url_id, clicked_at DESC);

-- 3. Row Level Security (RLS)
-- Karena backend Express mengakses database langsung menggunakan connection string (role postgres),
-- mengaktifkan RLS tanpa policy publik mencegah akses langsung via Supabase PostgREST/Anon Key.
ALTER TABLE public.urls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.click_logs ENABLE ROW LEVEL SECURITY;
