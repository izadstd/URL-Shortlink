const path = require('path');
const express = require('express');
const cors = require('cors');
const { rateLimit } = require('express-rate-limit');
const defaultDb = require('./db');
const defaultLogger = require('./utils/logger');
const defaultMidtrans = require('./utils/midtrans');
const {
  generateShortCode,
  validateOriginalUrl,
  validateCustomAlias,
} = require('./utils/shortcode');
const {
  FREE_DEVICE_SHORTEN_LIMIT,
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  setAuthCookie,
  clearAuthCookie,
  resolveDeviceIdentity,
  extractAuthToken,
  validateRegistration,
} = require('./utils/auth');

async function runKeepalivePing(db, source = 'weekly-cron') {
  const insertRes = await db.query(
    `INSERT INTO keepalive_logs (source)
     VALUES ($1)
     RETURNING id, source, pinged_at`,
    [source]
  );

  // Keep only the latest 12 ping logs so table stays tiny
  await db.query(
    `DELETE FROM keepalive_logs
     WHERE id NOT IN (
       SELECT id FROM keepalive_logs
       ORDER BY pinged_at DESC
       LIMIT 12
     )`
  );

  const countRes = await db.query(`SELECT COUNT(*)::INT AS total_urls FROM urls`);

  return {
    ping: insertRes.rows[0],
    total_urls: countRes.rows[0] ? countRes.rows[0].total_urls : 0,
  };
}

/**
 * Builds the Express application with injectable db, logger, and midtrans client.
 */
function createApp(options = {}) {
  const db = options.db || defaultDb;
  const logger = options.logger || defaultLogger;
  const midtrans = options.midtrans || defaultMidtrans;
  const enableRateLimit = options.enableRateLimit !== false;

  const app = express();
  app.set('trust proxy', 1);

  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: '32kb' }));

  // Structured request logging
  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      const durationMs = Date.now() - start;
      const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
      logger[level]('HTTP request', {
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        durationMs,
      });
    });
    next();
  });

  // Rate limiting for API endpoints
  if (enableRateLimit) {
    const apiLimiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 120,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        error: 'RATE_LIMIT_EXCEEDED',
        message: 'Terlalu banyak permintaan, silakan coba beberapa saat lagi.',
      },
    });
    app.use('/api/', apiLimiter);
  }

  // Lazy one-time admin seeding from environment variables
  let adminSeeded = false;
  async function ensureAdminSeeded() {
    if (adminSeeded || !process.env.ADMIN_PASSWORD) return;
    adminSeeded = true;
    try {
      const adminUser = (process.env.ADMIN_USERNAME || 'admin').trim();
      const adminEmail = (process.env.ADMIN_EMAIL || 'admin@shortlink.local').trim().toLowerCase();
      const passwordHash = await hashPassword(process.env.ADMIN_PASSWORD);
      await db.query(
        `INSERT INTO users (username, email, password_hash, role, is_subscribed)
         VALUES ($1, $2, $3, 'admin', TRUE)
         ON CONFLICT (username) DO NOTHING`,
        [adminUser, adminEmail, passwordHash]
      );
    } catch (err) {
      adminSeeded = false;
      logger.warn('Admin auto-seed skipped', { error: err.message });
    }
  }

  async function getDeviceQuota(device) {
    const res = await db.query(
      `SELECT COALESCE(SUM(shorten_count), 0)::INT AS used
       FROM device_quotas
       WHERE device_id = $1 OR fingerprint_hash = $2`,
      [device.deviceId, device.fingerprintHash]
    );
    const used = res.rows[0] ? Number(res.rows[0].used) : 0;
    return {
      used,
      limit: FREE_DEVICE_SHORTEN_LIMIT,
      remaining: Math.max(0, FREE_DEVICE_SHORTEN_LIMIT - used),
    };
  }

  async function incrementDeviceQuota(device) {
    await db.query(
      `INSERT INTO device_quotas (device_id, fingerprint_hash, shorten_count, updated_at)
       VALUES ($1, $2, 1, NOW())
       ON CONFLICT (device_id)
       DO UPDATE SET
         shorten_count = device_quotas.shorten_count + 1,
         fingerprint_hash = EXCLUDED.fingerprint_hash,
         updated_at = NOW()`,
      [device.deviceId, device.fingerprintHash]
    );
  }

  function formatQuotaForUser(user, rawQuota) {
    const unlimited = Boolean(user && (user.role === 'admin' || user.is_subscribed));
    return {
      used: rawQuota.used,
      limit: FREE_DEVICE_SHORTEN_LIMIT,
      remaining: unlimited ? null : rawQuota.remaining,
      unlimited,
    };
  }

  // Attach device identity & authenticated user (if token exists) to every /api request
  app.use('/api', async (req, res, next) => {
    try {
      req.device = resolveDeviceIdentity(req, res);
      req.user = null;

      const token = extractAuthToken(req);
      if (!token) return next();

      const payload = verifyToken(token);
      if (!payload || !payload.sub) return next();

      const userRes = await db.query(
        `SELECT id, username, email, role, is_subscribed, subscribed_at, created_at
         FROM users
         WHERE id = $1`,
        [payload.sub]
      );

      if (userRes.rows.length > 0) {
        req.user = userRes.rows[0];
      }
      next();
    } catch (err) {
      next(err);
    }
  });

  function requireAuth(req, res, next) {
    if (!req.user) {
      return res.status(401).json({
        error: 'UNAUTHORIZED',
        message: 'Silakan login terlebih dahulu untuk menggunakan fitur ini.',
      });
    }
    next();
  }

  function requireAdmin(req, res, next) {
    if (!req.user || req.user.role !== 'admin') {
      return res.status(403).json({
        error: 'FORBIDDEN',
        message: 'Akses ditolak. Fitur ini hanya tersedia untuk Admin.',
      });
    }
    next();
  }

  // Serve Calm System Soft UI frontend
  app.use(express.static(path.join(__dirname, '..', 'public')));

  // Avoid querying the database for browser favicon requests
  app.get('/favicon.ico', (req, res) => res.status(204).end());

  // FR-05: Health check
  app.get('/health', async (req, res) => {
    try {
      await db.query('SELECT 1');
      res.status(200).json({
        status: 'ok',
        database: 'connected',
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      logger.error('Health check failed', { error: err.message });
      res.status(503).json({
        status: 'error',
        database: 'disconnected',
        message: err.message,
        timestamp: new Date().toISOString(),
      });
    }
  });

  // Weekly Supabase keepalive cron endpoint (prevents Supabase Free Tier pause)
  app.all('/api/cron/keepalive', async (req, res, next) => {
    try {
      const cronSecret = (process.env.CRON_SECRET || '').trim();
      if (cronSecret) {
        const authHeader = req.get('authorization') || '';
        const querySecret = req.query.secret || '';
        const isAdmin = req.user && req.user.role === 'admin';
        const isAuthorizedCron =
          authHeader === `Bearer ${cronSecret}` || querySecret === cronSecret || isAdmin;

        if (!isAuthorizedCron) {
          return res.status(401).json({
            error: 'UNAUTHORIZED_CRON',
            message: 'Invalid cron secret.',
          });
        }
      }

      const result = await runKeepalivePing(db, 'weekly-cron');
      return res.status(200).json({
        status: 'ok',
        message: 'Weekly Supabase keepalive ping succeeded.',
        ...result,
      });
    } catch (err) {
      next(err);
    }
  });

  // ======================== AUTHENTICATION ENDPOINTS ========================

  app.post('/api/auth/register', async (req, res, next) => {
    try {
      await ensureAdminSeeded();
      const validation = validateRegistration(req.body || {});
      if (!validation.valid) {
        return res.status(400).json({
          error: 'INVALID_INPUT',
          message: validation.error,
        });
      }

      const passwordHash = await hashPassword(validation.password);
      let user;
      try {
        const result = await db.query(
          `INSERT INTO users (username, email, password_hash, role)
           VALUES ($1, $2, $3, 'user')
           RETURNING id, username, email, role, is_subscribed, subscribed_at, created_at`,
          [validation.username, validation.email, passwordHash]
        );
        user = result.rows[0];
      } catch (err) {
        if (err.code === '23505') {
          return res.status(409).json({
            error: 'USER_EXISTS',
            message: 'Username atau email sudah terdaftar.',
          });
        }
        throw err;
      }

      const token = signToken({ sub: user.id, role: user.role });
      setAuthCookie(req, res, token);

      const rawQuota = await getDeviceQuota(req.device);
      return res.status(201).json({
        user,
        token,
        device_id: req.device.deviceId,
        quota: formatQuotaForUser(user, rawQuota),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/login', async (req, res, next) => {
    try {
      await ensureAdminSeeded();
      const body = req.body || {};
      const identifier = String(body.identifier || body.username || body.email || '').trim();
      const password = String(body.password || '');

      if (!identifier || !password) {
        return res.status(400).json({
          error: 'MISSING_CREDENTIALS',
          message: 'Masukkan username/email dan password.',
        });
      }

      const result = await db.query(
        `SELECT id, username, email, password_hash, role, is_subscribed, subscribed_at, created_at
         FROM users
         WHERE LOWER(username) = LOWER($1) OR LOWER(email) = LOWER($1)
         LIMIT 1`,
        [identifier]
      );

      if (result.rows.length === 0) {
        return res.status(401).json({
          error: 'INVALID_CREDENTIALS',
          message: 'Username/email atau password salah.',
        });
      }

      const row = result.rows[0];
      const ok = await verifyPassword(password, row.password_hash);
      if (!ok) {
        return res.status(401).json({
          error: 'INVALID_CREDENTIALS',
          message: 'Username/email atau password salah.',
        });
      }

      const { password_hash, ...user } = row;
      const token = signToken({ sub: user.id, role: user.role });
      setAuthCookie(req, res, token);

      const rawQuota = await getDeviceQuota(req.device);
      return res.status(200).json({
        user,
        token,
        device_id: req.device.deviceId,
        quota: formatQuotaForUser(user, rawQuota),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    clearAuthCookie(req, res);
    res.status(200).json({ message: 'Berhasil logout.' });
  });

  app.get('/api/auth/me', async (req, res, next) => {
    try {
      await ensureAdminSeeded();
      const rawQuota = await getDeviceQuota(req.device);
      res.status(200).json({
        authenticated: Boolean(req.user),
        user: req.user || null,
        device_id: req.device.deviceId,
        quota: formatQuotaForUser(req.user, rawQuota),
      });
    } catch (err) {
      next(err);
    }
  });

  // ======================== SHORTENER ENDPOINT ========================

  // FR-01: Create short URL (requires login; 2x per device limit if not subscribed)
  app.post('/api/shorten', requireAuth, async (req, res, next) => {
    try {
      const { original_url, custom_alias } = req.body || {};

      const urlCheck = validateOriginalUrl(original_url);
      if (!urlCheck.valid) {
        return res.status(400).json({
          error: 'INVALID_URL',
          message: urlCheck.error,
        });
      }

      const aliasCheck = validateCustomAlias(custom_alias);
      if (!aliasCheck.valid) {
        return res.status(400).json({
          error: 'INVALID_ALIAS',
          message: aliasCheck.error,
        });
      }

      const isUnlimited = req.user.role === 'admin' || req.user.is_subscribed;
      if (!isUnlimited) {
        const currentQuota = await getDeviceQuota(req.device);
        if (currentQuota.used >= FREE_DEVICE_SHORTEN_LIMIT) {
          return res.status(403).json({
            error: 'DEVICE_QUOTA_EXCEEDED',
            message: `Kuota gratis perangkat ini sudah habis (${FREE_DEVICE_SHORTEN_LIMIT}/${FREE_DEVICE_SHORTEN_LIMIT}). Silakan berlangganan Lifetime untuk shorten tanpa batas.`,
            quota: formatQuotaForUser(req.user, currentQuota),
          });
        }
      }

      const isCustom = Boolean(aliasCheck.alias);
      const maxAttempts = isCustom ? 1 : 5;
      let inserted = null;

      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const shortCode = isCustom ? aliasCheck.alias : generateShortCode(7);
        try {
          const result = await db.query(
            `INSERT INTO urls (short_code, original_url, user_id, device_id)
             VALUES ($1, $2, $3, $4)
             RETURNING id, short_code, original_url, created_at`,
            [shortCode, urlCheck.url, req.user.id, req.device.deviceId]
          );
          inserted = result.rows[0];
          break;
        } catch (err) {
          if (err.code === '23505') {
            if (isCustom) {
              return res.status(409).json({
                error: 'ALIAS_TAKEN',
                message: `Custom alias "${aliasCheck.alias}" sudah digunakan.`,
              });
            }
            continue;
          }
          throw err;
        }
      }

      if (!inserted) {
        return res.status(500).json({
          error: 'CODE_GENERATION_FAILED',
          message: 'Gagal membuat short code unik. Silakan coba lagi.',
        });
      }

      if (!isUnlimited) {
        await incrementDeviceQuota(req.device);
      }

      const updatedQuota = await getDeviceQuota(req.device);
      const baseUrl = (
        process.env.BASE_URL || `${req.protocol}://${req.get('host')}`
      ).replace(/\/+$/, '');

      return res.status(201).json({
        short_code: inserted.short_code,
        short_url: `${baseUrl}/${inserted.short_code}`,
        original_url: inserted.original_url,
        created_at: inserted.created_at,
        quota: formatQuotaForUser(req.user, updatedQuota),
      });
    } catch (err) {
      next(err);
    }
  });

  // ======================== ADMIN-ONLY ANALYTICS & LINKS ========================

  // 03 Recent Links: Admin-only, displays links from the last 7 days (weekly rolling window)
  app.get('/api/links', requireAuth, requireAdmin, async (req, res, next) => {
    try {
      const result = await db.query(
        `SELECT
           u.short_code,
           u.original_url,
           u.created_at,
           usr.username AS created_by,
           COUNT(c.id)::INT AS total_clicks
         FROM urls u
         LEFT JOIN click_logs c ON c.url_id = u.id
         LEFT JOIN users usr ON usr.id = u.user_id
         WHERE u.created_at >= NOW() - INTERVAL '7 days'
         GROUP BY u.id, usr.username
         ORDER BY u.created_at DESC
         LIMIT 50`
      );

      const baseUrl = (
        process.env.BASE_URL || `${req.protocol}://${req.get('host')}`
      ).replace(/\/+$/, '');

      const links = result.rows.map((row) => ({
        ...row,
        short_url: `${baseUrl}/${row.short_code}`,
      }));

      res.json({
        window: '7d',
        refreshed_at: new Date().toISOString(),
        links,
      });
    } catch (err) {
      next(err);
    }
  });

  // 02 Click Analytics: Admin-only
  app.get('/api/stats/:short_code', requireAuth, requireAdmin, async (req, res, next) => {
    try {
      const { short_code } = req.params;
      const period = (req.query.period || 'all').toLowerCase();

      const periodMap = {
        today: "NOW() - INTERVAL '1 day'",
        week: "NOW() - INTERVAL '7 days'",
        month: "NOW() - INTERVAL '30 days'",
        all: null,
      };

      if (!(period in periodMap)) {
        return res.status(400).json({
          error: 'INVALID_PERIOD',
          message: 'period must be one of: today, week, month, all.',
        });
      }

      const urlResult = await db.query(
        `SELECT id, short_code, original_url, created_at
         FROM urls
         WHERE short_code = $1`,
        [short_code]
      );

      if (urlResult.rows.length === 0) {
        return res.status(404).json({
          error: 'NOT_FOUND',
          message: `Short code "${short_code}" not found.`,
        });
      }

      const urlRow = urlResult.rows[0];
      const timeClause = periodMap[period]
        ? `AND clicked_at >= ${periodMap[period]}`
        : '';

      const dailyResult = await db.query(
        `SELECT
           TO_CHAR(clicked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS date,
           COUNT(*)::INT AS clicks
         FROM click_logs
         WHERE url_id = $1 ${timeClause}
         GROUP BY date
         ORDER BY date ASC`,
        [urlRow.id]
      );

      const deviceResult = await db.query(
        `SELECT
           CASE
             WHEN user_agent ILIKE '%mobile%' OR user_agent ILIKE '%android%' OR user_agent ILIKE '%iphone%' THEN 'Mobile'
             WHEN user_agent ILIKE '%bot%' OR user_agent ILIKE '%crawler%' OR user_agent ILIKE '%curl%' THEN 'Bot / CLI'
             WHEN user_agent IS NULL OR user_agent = '' THEN 'Unknown'
             ELSE 'Desktop'
           END AS device,
           COUNT(*)::INT AS clicks
         FROM click_logs
         WHERE url_id = $1 ${timeClause}
         GROUP BY device
         ORDER BY clicks DESC`,
        [urlRow.id]
      );

      const totalClicks = dailyResult.rows.reduce(
        (sum, item) => sum + item.clicks,
        0
      );

      return res.json({
        short_code: urlRow.short_code,
        original_url: urlRow.original_url,
        created_at: urlRow.created_at,
        period,
        total_clicks: totalClicks,
        daily_clicks: dailyResult.rows,
        devices: deviceResult.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  // ======================== MIDTRANS SUBSCRIPTION ENDPOINTS ========================

  app.get('/api/payments/config', (req, res) => {
    const cfg = midtrans.getMidtransConfig();
    res.json({
      configured: cfg.configured,
      client_key: cfg.configured ? cfg.clientKey : null,
      snap_js_url: cfg.snapJsUrl,
      price: cfg.price,
      plan: 'Lifetime Unlimited',
    });
  });

  app.post('/api/payments/checkout', requireAuth, async (req, res, next) => {
    try {
      if (req.user.is_subscribed || req.user.role === 'admin') {
        return res.status(400).json({
          error: 'ALREADY_SUBSCRIBED',
          message: 'Akun kamu sudah memiliki akses Unlimited.',
        });
      }

      const cfg = midtrans.getMidtransConfig();
      const orderId = `SL-${req.user.id}-${Date.now()}`;

      const snap = await midtrans.createSnapTransaction({
        orderId,
        grossAmount: cfg.price,
        user: req.user,
      });

      await db.query(
        `INSERT INTO transactions (order_id, user_id, gross_amount, status, snap_token, redirect_url)
         VALUES ($1, $2, $3, 'pending', $4, $5)`,
        [orderId, req.user.id, cfg.price, snap.token, snap.redirect_url]
      );

      return res.status(201).json({
        order_id: orderId,
        gross_amount: cfg.price,
        snap_token: snap.token,
        redirect_url: snap.redirect_url,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/payments/verify/:order_id', requireAuth, async (req, res, next) => {
    try {
      const { order_id } = req.params;
      const txRes = await db.query(
        `SELECT id, order_id, user_id, status
         FROM transactions
         WHERE order_id = $1`,
        [order_id]
      );

      if (txRes.rows.length === 0) {
        return res.status(404).json({
          error: 'TRANSACTION_NOT_FOUND',
          message: 'Transaksi tidak ditemukan.',
        });
      }

      const tx = txRes.rows[0];
      if (tx.user_id !== req.user.id && req.user.role !== 'admin') {
        return res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Tidak memiliki akses ke transaksi ini.',
        });
      }

      const statusData = await midtrans.fetchTransactionStatus(order_id);
      const paid = midtrans.isTransactionPaid(
        statusData.transaction_status,
        statusData.fraud_status
      );

      const newStatus = paid ? 'paid' : statusData.transaction_status || tx.status;
      await db.query(
        `UPDATE transactions
         SET status = $1, paid_at = CASE WHEN $2 THEN COALESCE(paid_at, NOW()) ELSE paid_at END
         WHERE order_id = $3`,
        [newStatus, paid, order_id]
      );

      if (paid) {
        await db.query(
          `UPDATE users
           SET is_subscribed = TRUE, subscribed_at = COALESCE(subscribed_at, NOW())
           WHERE id = $1`,
          [tx.user_id]
        );
      }

      return res.json({
        order_id,
        transaction_status: newStatus,
        is_subscribed: paid || req.user.is_subscribed,
      });
    } catch (err) {
      next(err);
    }
  });

  // Midtrans HTTP Notification Webhook
  app.post('/api/payments/webhook', async (req, res, next) => {
    try {
      const body = req.body || {};
      const isValid = midtrans.verifyWebhookSignature(body);
      if (!isValid) {
        return res.status(403).json({
          error: 'INVALID_SIGNATURE',
          message: 'Invalid Midtrans signature key.',
        });
      }

      const paid = midtrans.isTransactionPaid(body.transaction_status, body.fraud_status);
      const newStatus = paid ? 'paid' : body.transaction_status || 'pending';

      const txRes = await db.query(
        `UPDATE transactions
         SET status = $1, paid_at = CASE WHEN $2 THEN COALESCE(paid_at, NOW()) ELSE paid_at END
         WHERE order_id = $3
         RETURNING user_id`,
        [newStatus, paid, body.order_id]
      );

      if (paid && txRes.rows.length > 0) {
        await db.query(
          `UPDATE users
           SET is_subscribed = TRUE, subscribed_at = COALESCE(subscribed_at, NOW())
           WHERE id = $1`,
          [txRes.rows[0].user_id]
        );
      }

      return res.status(200).json({ status: 'ok' });
    } catch (err) {
      next(err);
    }
  });

  // ======================== PUBLIC REDIRECT ENDPOINT ========================

  // FR-02 & FR-03: Redirect URL + Async Click Logging
  app.get('/:short_code', async (req, res, next) => {
    try {
      const { short_code } = req.params;

      const result = await db.query(
        `SELECT id, original_url
         FROM urls
         WHERE short_code = $1`,
        [short_code]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({
          error: 'NOT_FOUND',
          message: `Short code "${short_code}" not found.`,
        });
      }

      const { id: urlId, original_url: originalUrl } = result.rows[0];

      const userAgent = req.get('user-agent') || null;
      const rawReferrer = req.get('referer') || req.get('referrer') || null;
      const referrer = rawReferrer ? rawReferrer.slice(0, 255) : null;

      const logClick = () =>
        db
          .query(
            `INSERT INTO click_logs (url_id, user_agent, referrer)
             VALUES ($1, $2, $3)`,
            [urlId, userAgent, referrer]
          )
          .catch((logErr) => {
            logger.error('Failed to log click asynchronously', {
              urlId,
              shortCode: short_code,
              error: logErr.message,
            });
          });

      if (process.env.VERCEL) {
        await logClick();
        return res.redirect(302, originalUrl);
      }

      res.redirect(302, originalUrl);
      setImmediate(logClick);
    } catch (err) {
      next(err);
    }
  });

  // Global error handler
  app.use((err, req, res, next) => {
    logger.error('Unhandled error', {
      path: req.originalUrl,
      error: err.message,
      code: err.code,
    });

    const status = err.statusCode || 500;
    res.status(status).json({
      error: err.code || 'INTERNAL_SERVER_ERROR',
      message:
        status === 500
          ? 'Terjadi kesalahan pada server. Silakan coba lagi nanti.'
          : err.message,
    });
  });

  return app;
}

const defaultApp = createApp();
defaultApp.createApp = createApp;
defaultApp.runKeepalivePing = runKeepalivePing;

module.exports = defaultApp;
