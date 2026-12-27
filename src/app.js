const path = require('path');
const express = require('express');
const cors = require('cors');
const { rateLimit } = require('express-rate-limit');
const defaultDb = require('./db');
const defaultLogger = require('./utils/logger');
const {
  generateShortCode,
  validateOriginalUrl,
  validateCustomAlias,
} = require('./utils/shortcode');

/**
 * Builds the Express application with injectable db and logger for testability.
 * @param {{ db?: typeof defaultDb, logger?: typeof defaultLogger, enableRateLimit?: boolean }} [options]
 */
function createApp(options = {}) {
  const db = options.db || defaultDb;
  const logger = options.logger || defaultLogger;
  const enableRateLimit = options.enableRateLimit !== false;

  const app = express();
  app.set('trust proxy', 1);

  app.use(cors());
  app.use(express.json({ limit: '16kb' }));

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
      max: 100,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        error: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many requests, please try again later.',
      },
    });
    app.use('/api/', apiLimiter);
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

  // FR-01: Create short URL
  app.post('/api/shorten', async (req, res, next) => {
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

      const isCustom = Boolean(aliasCheck.alias);
      const maxAttempts = isCustom ? 1 : 5;
      let inserted = null;

      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const shortCode = isCustom ? aliasCheck.alias : generateShortCode(7);
        try {
          const result = await db.query(
            `INSERT INTO urls (short_code, original_url)
             VALUES ($1, $2)
             RETURNING id, short_code, original_url, created_at`,
            [shortCode, urlCheck.url]
          );
          inserted = result.rows[0];
          break;
        } catch (err) {
          if (err.code === '23505') {
            if (isCustom) {
              return res.status(409).json({
                error: 'ALIAS_TAKEN',
                message: `Custom alias "${aliasCheck.alias}" is already in use.`,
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
          message: 'Could not generate a unique short code. Please try again.',
        });
      }

      const baseUrl = (
        process.env.BASE_URL || `${req.protocol}://${req.get('host')}`
      ).replace(/\/+$/, '');

      return res.status(201).json({
        short_code: inserted.short_code,
        short_url: `${baseUrl}/${inserted.short_code}`,
        original_url: inserted.original_url,
        created_at: inserted.created_at,
      });
    } catch (err) {
      next(err);
    }
  });

  // List recent shortened links for dashboard
  app.get('/api/links', async (req, res, next) => {
    try {
      const result = await db.query(
        `SELECT
           u.short_code,
           u.original_url,
           u.created_at,
           COUNT(c.id)::INT AS total_clicks
         FROM urls u
         LEFT JOIN click_logs c ON c.url_id = u.id
         GROUP BY u.id
         ORDER BY u.created_at DESC
         LIMIT 20`
      );

      const baseUrl = (
        process.env.BASE_URL || `${req.protocol}://${req.get('host')}`
      ).replace(/\/+$/, '');

      const links = result.rows.map((row) => ({
        ...row,
        short_url: `${baseUrl}/${row.short_code}`,
      }));

      res.json({ links });
    } catch (err) {
      next(err);
    }
  });

  // FR-04: Analytics endpoint with optional period filter (today | week | month | all)
  app.get('/api/stats/:short_code', async (req, res, next) => {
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

      // Respond immediately with 302 Redirect on long-running servers
      res.redirect(302, originalUrl);

      // Log click asynchronously without blocking the redirect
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
          ? 'An unexpected error occurred. Please try again later.'
          : err.message,
    });
  });

  return app;
}

const defaultApp = createApp();
defaultApp.createApp = createApp;

module.exports = defaultApp;
