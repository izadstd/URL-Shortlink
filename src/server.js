require('dotenv').config();
const app = require('./app');
const db = require('./db');
const logger = require('./utils/logger');

const PORT = Number(process.env.PORT) || 3000;
const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

app.listen(PORT, () => {
  logger.info('ShortLink API server started', {
    port: PORT,
    baseUrl: process.env.BASE_URL || `http://localhost:${PORT}`,
  });

  // Weekly background keepalive ping for long-running servers (Render/Koyeb/VPS)
  // On Vercel Serverless, vercel.json Cron ("0 0 * * 0") invokes /api/cron/keepalive weekly.
  const keepaliveTimer = setInterval(() => {
    app
      .runKeepalivePing(db, 'server-weekly-interval')
      .then((res) => logger.info('Weekly Supabase keepalive executed', res))
      .catch((err) => logger.warn('Weekly keepalive failed', { error: err.message }));
  }, ONE_WEEK_MS);

  keepaliveTimer.unref();
});
