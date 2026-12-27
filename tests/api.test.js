const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');

function createMockDb() {
  let urlSeq = 1;
  let logSeq = 1;
  const urls = [];
  const clickLogs = [];

  return {
    urls,
    clickLogs,
    async query(sql, params = []) {
      const normalized = sql.replace(/\s+/g, ' ').trim();

      if (normalized === 'SELECT 1') {
        return { rows: [{ '?column?': 1 }] };
      }

      if (normalized.startsWith('INSERT INTO urls')) {
        const [shortCode, originalUrl] = params;
        if (urls.some((u) => u.short_code === shortCode)) {
          const err = new Error('duplicate key value violates unique constraint');
          err.code = '23505';
          throw err;
        }
        const row = {
          id: urlSeq++,
          short_code: shortCode,
          original_url: originalUrl,
          created_at: new Date().toISOString(),
        };
        urls.push(row);
        return { rows: [row] };
      }

      if (normalized.startsWith('SELECT id, original_url FROM urls')) {
        const [shortCode] = params;
        const found = urls.find((u) => u.short_code === shortCode);
        return { rows: found ? [{ id: found.id, original_url: found.original_url }] : [] };
      }

      if (normalized.startsWith('SELECT id, short_code, original_url, created_at FROM urls')) {
        const [shortCode] = params;
        const found = urls.find((u) => u.short_code === shortCode);
        return { rows: found ? [found] : [] };
      }

      if (normalized.startsWith('INSERT INTO click_logs')) {
        const [urlId, userAgent, referrer] = params;
        const log = {
          id: logSeq++,
          url_id: urlId,
          clicked_at: new Date().toISOString(),
          user_agent: userAgent,
          referrer,
        };
        clickLogs.push(log);
        return { rows: [log] };
      }

      if (normalized.includes('FROM click_logs') && normalized.includes('GROUP BY date')) {
        const [urlId] = params;
        const counts = new Map();
        for (const log of clickLogs) {
          if (log.url_id !== urlId) continue;
          const date = log.clicked_at.slice(0, 10);
          counts.set(date, (counts.get(date) || 0) + 1);
        }
        const rows = Array.from(counts.entries()).map(([date, clicks]) => ({ date, clicks }));
        return { rows };
      }

      if (normalized.includes('FROM click_logs') && normalized.includes('GROUP BY device')) {
        const [urlId] = params;
        const counts = new Map();
        for (const log of clickLogs) {
          if (log.url_id !== urlId) continue;
          const dev = log.user_agent ? 'Desktop' : 'Unknown';
          counts.set(dev, (counts.get(dev) || 0) + 1);
        }
        const rows = Array.from(counts.entries()).map(([device, clicks]) => ({ device, clicks }));
        return { rows };
      }

      if (normalized.includes('FROM urls u LEFT JOIN click_logs c')) {
        const rows = urls.map((u) => ({
          short_code: u.short_code,
          original_url: u.original_url,
          created_at: u.created_at,
          total_clicks: clickLogs.filter((c) => c.url_id === u.id).length,
        }));
        return { rows };
      }

      throw new Error(`Unhandled mock query: ${normalized}`);
    },
  };
}

describe('ShortLink API', () => {
  let server;
  let baseUrl;
  let mockDb;

  const silentLogger = { info() {}, warn() {}, error() {} };

  before(async () => {
    mockDb = createMockDb();
    const app = createApp({ db: mockDb, logger: silentLogger, enableRateLimit: false });
    await new Promise((resolve) => {
      server = app.listen(0, () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('GET /health returns 200 and connected status', async () => {
    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.database, 'connected');
  });

  it('POST /api/shorten rejects invalid URL', async () => {
    const res = await fetch(`${baseUrl}/api/shorten`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ original_url: 'not-a-valid-url' }),
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error, 'INVALID_URL');
  });

  it('POST /api/shorten creates a short link with custom alias and rejects duplicate', async () => {
    const res1 = await fetch(`${baseUrl}/api/shorten`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        original_url: 'https://example.com/artikel-panjang',
        custom_alias: 'liburan2026',
      }),
    });
    assert.equal(res1.status, 201);
    const body1 = await res1.json();
    assert.equal(body1.short_code, 'liburan2026');
    assert.equal(body1.original_url, 'https://example.com/artikel-panjang');

    const res2 = await fetch(`${baseUrl}/api/shorten`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        original_url: 'https://example.com/other',
        custom_alias: 'liburan2026',
      }),
    });
    assert.equal(res2.status, 409);
    const body2 = await res2.json();
    assert.equal(body2.error, 'ALIAS_TAKEN');
  });

  it('GET /:short_code returns 302 redirect and logs click asynchronously', async () => {
    const res = await fetch(`${baseUrl}/liburan2026`, {
      redirect: 'manual',
      headers: { 'User-Agent': 'Mozilla/5.0 TestBrowser' },
    });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), 'https://example.com/artikel-panjang');

    // Allow setImmediate async click log to complete
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(mockDb.clickLogs.length, 1);
    assert.equal(mockDb.clickLogs[0].user_agent, 'Mozilla/5.0 TestBrowser');
  });

  it('GET /api/stats/:short_code returns aggregated click stats', async () => {
    const res = await fetch(`${baseUrl}/api/stats/liburan2026?period=today`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.short_code, 'liburan2026');
    assert.equal(body.total_clicks, 1);
    assert.equal(body.daily_clicks.length, 1);
  });

  it('GET /:short_code returns 404 for unknown code', async () => {
    const res = await fetch(`${baseUrl}/tidakada999`, { redirect: 'manual' });
    assert.equal(res.status, 404);
    const body = await res.json();
    assert.equal(body.error, 'NOT_FOUND');
  });
});
