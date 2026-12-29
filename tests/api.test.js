const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');

function createMockDb() {
  let userSeq = 1;
  let urlSeq = 1;
  let logSeq = 1;
  let txSeq = 1;
  let pingSeq = 1;

  const users = [];
  const deviceQuotas = new Map(); // device_id -> { device_id, fingerprint_hash, shorten_count }
  const urls = [];
  const clickLogs = [];
  const transactions = [];
  const keepaliveLogs = [];

  return {
    users,
    deviceQuotas,
    urls,
    clickLogs,
    transactions,
    keepaliveLogs,
    async query(sql, params = []) {
      const normalized = sql.replace(/\s+/g, ' ').trim();

      if (normalized === 'SELECT 1') {
        return { rows: [{ '?column?': 1 }] };
      }

      // Keepalive logs
      if (normalized.startsWith('INSERT INTO keepalive_logs')) {
        const [source] = params;
        const row = {
          id: pingSeq++,
          source,
          pinged_at: new Date().toISOString(),
        };
        keepaliveLogs.push(row);
        return { rows: [row] };
      }

      if (normalized.startsWith('DELETE FROM keepalive_logs')) {
        return { rows: [] };
      }

      if (normalized === 'SELECT COUNT(*)::INT AS total_urls FROM urls') {
        return { rows: [{ total_urls: urls.length }] };
      }

      // Users
      if (normalized.startsWith('INSERT INTO users')) {
        const [username, email, passwordHash] = params;
        const isAdminSeed = normalized.includes("'admin', TRUE");
        const conflict = users.find(
          (u) =>
            u.username.toLowerCase() === username.toLowerCase() ||
            u.email.toLowerCase() === email.toLowerCase()
        );
        if (conflict) {
          if (normalized.includes('ON CONFLICT')) {
            return { rows: [] };
          }
          const err = new Error('duplicate user');
          err.code = '23505';
          throw err;
        }
        const row = {
          id: userSeq++,
          username,
          email,
          password_hash: passwordHash,
          role: isAdminSeed ? 'admin' : 'user',
          is_subscribed: isAdminSeed,
          subscribed_at: isAdminSeed ? new Date().toISOString() : null,
          created_at: new Date().toISOString(),
        };
        users.push(row);
        const { password_hash, ...publicRow } = row;
        return { rows: [publicRow] };
      }

      if (normalized.includes('FROM users WHERE id = $1')) {
        const [id] = params;
        const found = users.find((u) => u.id === Number(id));
        if (!found) return { rows: [] };
        const { password_hash, ...publicRow } = found;
        return { rows: [publicRow] };
      }

      if (normalized.includes('FROM users WHERE LOWER(username) = LOWER($1)')) {
        const [identifier] = params;
        const needle = String(identifier).toLowerCase();
        const found = users.find(
          (u) => u.username.toLowerCase() === needle || u.email.toLowerCase() === needle
        );
        return { rows: found ? [{ ...found }] : [] };
      }

      if (normalized.startsWith('UPDATE users SET is_subscribed = TRUE')) {
        const [userId] = params;
        const found = users.find((u) => u.id === Number(userId));
        if (found) {
          found.is_subscribed = true;
          found.subscribed_at = found.subscribed_at || new Date().toISOString();
        }
        return { rows: [] };
      }

      // Device Quotas
      if (normalized.includes('FROM device_quotas WHERE device_id = $1 OR fingerprint_hash = $2')) {
        const [deviceId, fpHash] = params;
        let sum = 0;
        for (const item of deviceQuotas.values()) {
          if (item.device_id === deviceId || item.fingerprint_hash === fpHash) {
            sum += item.shorten_count;
          }
        }
        return { rows: [{ used: sum }] };
      }

      if (normalized.startsWith('INSERT INTO device_quotas')) {
        const [deviceId, fpHash] = params;
        const existing = deviceQuotas.get(deviceId);
        if (existing) {
          existing.shorten_count += 1;
          existing.fingerprint_hash = fpHash;
        } else {
          deviceQuotas.set(deviceId, {
            device_id: deviceId,
            fingerprint_hash: fpHash,
            shorten_count: 1,
          });
        }
        return { rows: [] };
      }

      // URLs
      if (normalized.startsWith('INSERT INTO urls')) {
        const [shortCode, originalUrl, userId, deviceId] = params;
        if (urls.some((u) => u.short_code === shortCode)) {
          const err = new Error('duplicate key');
          err.code = '23505';
          throw err;
        }
        const row = {
          id: urlSeq++,
          short_code: shortCode,
          original_url: originalUrl,
          user_id: userId,
          device_id: deviceId,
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

      if (normalized.includes("WHERE u.created_at >= NOW() - INTERVAL '7 days'")) {
        const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
        const rows = urls
          .filter((u) => new Date(u.created_at).getTime() >= sevenDaysAgo)
          .map((u) => {
            const owner = users.find((usr) => usr.id === u.user_id);
            return {
              short_code: u.short_code,
              original_url: u.original_url,
              created_at: u.created_at,
              created_by: owner ? owner.username : null,
              total_clicks: clickLogs.filter((c) => c.url_id === u.id).length,
            };
          });
        return { rows };
      }

      // Click logs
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
        return {
          rows: Array.from(counts.entries()).map(([date, clicks]) => ({ date, clicks })),
        };
      }

      if (normalized.includes('FROM click_logs') && normalized.includes('GROUP BY device')) {
        const [urlId] = params;
        const counts = new Map();
        for (const log of clickLogs) {
          if (log.url_id !== urlId) continue;
          const dev = log.user_agent ? 'Desktop' : 'Unknown';
          counts.set(dev, (counts.get(dev) || 0) + 1);
        }
        return {
          rows: Array.from(counts.entries()).map(([device, clicks]) => ({ device, clicks })),
        };
      }

      // Transactions
      if (normalized.startsWith('INSERT INTO transactions')) {
        const [orderId, userId, grossAmount, snapToken, redirectUrl] = params;
        const row = {
          id: txSeq++,
          order_id: orderId,
          user_id: userId,
          gross_amount: grossAmount,
          status: 'pending',
          snap_token: snapToken,
          redirect_url: redirectUrl,
          paid_at: null,
        };
        transactions.push(row);
        return { rows: [row] };
      }

      if (normalized.includes('FROM transactions WHERE order_id = $1')) {
        const [orderId] = params;
        const found = transactions.find((t) => t.order_id === orderId);
        return { rows: found ? [found] : [] };
      }

      if (normalized.startsWith('UPDATE transactions SET status = $1')) {
        const [newStatus, paid, orderId] = params;
        const found = transactions.find((t) => t.order_id === orderId);
        if (!found) return { rows: [] };
        found.status = newStatus;
        if (paid) found.paid_at = found.paid_at || new Date().toISOString();
        return { rows: [{ user_id: found.user_id }] };
      }

      throw new Error(`Unhandled mock query: ${normalized}`);
    },
  };
}

describe('ShortLink API v2 (Roles, Auth, Device Quota, Midtrans, Keepalive)', () => {
  let server;
  let baseUrl;
  let mockDb;

  const silentLogger = { info() {}, warn() {}, error() {} };
  const mockMidtrans = {
    getMidtransConfig: () => ({
      configured: true,
      clientKey: 'SB-Mid-client-test',
      snapJsUrl: 'https://app.sandbox.midtrans.com/snap/snap.js',
      price: 25000,
    }),
    async createSnapTransaction({ orderId }) {
      return {
        token: `snap-token-for-${orderId}`,
        redirect_url: `https://app.sandbox.midtrans.com/snap/v2/vtweb/${orderId}`,
      };
    },
    async fetchTransactionStatus(orderId) {
      return {
        order_id: orderId,
        transaction_status: 'settlement',
        fraud_status: 'accept',
      };
    },
    verifyWebhookSignature({ signature_key }) {
      return signature_key === 'valid-test-signature';
    },
    isTransactionPaid(status, fraud) {
      return status === 'settlement' || (status === 'capture' && fraud !== 'challenge');
    },
  };

  before(async () => {
    process.env.ADMIN_USERNAME = 'superadmin';
    process.env.ADMIN_EMAIL = 'admin@shortlink.test';
    process.env.ADMIN_PASSWORD = 'AdminSecret123';
    delete process.env.CRON_SECRET;

    mockDb = createMockDb();
    const app = createApp({
      db: mockDb,
      logger: silentLogger,
      midtrans: mockMidtrans,
      enableRateLimit: false,
    });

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

  it('requires authentication before shortening URLs', async () => {
    const res = await fetch(`${baseUrl}/api/shorten`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ original_url: 'https://example.com' }),
    });
    assert.equal(res.status, 401);
  });

  it('registers user and supports login via username OR email', async () => {
    const reg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Device-Id': 'dev_test_device_0001',
      },
      body: JSON.stringify({
        username: 'alice',
        email: 'alice@example.com',
        password: 'password123',
      }),
    });
    assert.equal(reg.status, 201);
    const regBody = await reg.json();
    assert.equal(regBody.user.role, 'user');
    assert.equal(regBody.quota.limit, 2);

    // Login with username
    const loginUser = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'alice', password: 'password123' }),
    });
    assert.equal(loginUser.status, 200);

    // Login with email
    const loginEmail = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'alice@example.com', password: 'password123' }),
    });
    assert.equal(loginEmail.status, 200);
  });

  it('enforces 2x free shorten quota PER DEVICE across different user accounts', async () => {
    const sharedDeviceHeaders = {
      'Content-Type': 'application/json',
      'X-Device-Id': 'dev_shared_laptop_9999',
      'User-Agent': 'DeviceQuotaBrowser/1.0',
    };

    const loginAlice = await (
      await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: sharedDeviceHeaders,
        body: JSON.stringify({ identifier: 'alice', password: 'password123' }),
      })
    ).json();

    // 1st shorten on device by Alice -> succeeds
    const s1 = await fetch(`${baseUrl}/api/shorten`, {
      method: 'POST',
      headers: {
        ...sharedDeviceHeaders,
        Authorization: `Bearer ${loginAlice.token}`,
      },
      body: JSON.stringify({
        original_url: 'https://example.com/one',
        custom_alias: 'link-satu',
      }),
    });
    assert.equal(s1.status, 201);
    const s1Body = await s1.json();
    assert.equal(s1Body.quota.used, 1);

    // Register a brand-new account Bob on the SAME device
    const regBob = await (
      await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: sharedDeviceHeaders,
        body: JSON.stringify({
          username: 'bob',
          email: 'bob@example.com',
          password: 'password123',
        }),
      })
    ).json();

    // Bob already sees 1/2 device quota used!
    assert.equal(regBob.quota.used, 1);

    // 2nd shorten on device by Bob -> succeeds (2/2)
    const s2 = await fetch(`${baseUrl}/api/shorten`, {
      method: 'POST',
      headers: {
        ...sharedDeviceHeaders,
        Authorization: `Bearer ${regBob.token}`,
      },
      body: JSON.stringify({
        original_url: 'https://example.com/two',
        custom_alias: 'link-dua',
      }),
    });
    assert.equal(s2.status, 201);

    // 3rd shorten on device by Bob -> BLOCKED (403 DEVICE_QUOTA_EXCEEDED)
    const s3 = await fetch(`${baseUrl}/api/shorten`, {
      method: 'POST',
      headers: {
        ...sharedDeviceHeaders,
        Authorization: `Bearer ${regBob.token}`,
      },
      body: JSON.stringify({
        original_url: 'https://example.com/three',
      }),
    });
    assert.equal(s3.status, 403);
    const s3Body = await s3.json();
    assert.equal(s3Body.error, 'DEVICE_QUOTA_EXCEEDED');

    // Regular user Bob CANNOT access admin-only /api/links or /api/stats/:code
    const forbiddenLinks = await fetch(`${baseUrl}/api/links`, {
      headers: { Authorization: `Bearer ${regBob.token}` },
    });
    assert.equal(forbiddenLinks.status, 403);

    const forbiddenStats = await fetch(`${baseUrl}/api/stats/link-satu`, {
      headers: { Authorization: `Bearer ${regBob.token}` },
    });
    assert.equal(forbiddenStats.status, 403);

    // Upgrade Bob via Midtrans Snap checkout + verify -> unlocks Lifetime Unlimited!
    const checkoutRes = await fetch(`${baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${regBob.token}` },
    });
    assert.equal(checkoutRes.status, 201);
    const checkoutBody = await checkoutRes.json();
    assert.ok(checkoutBody.snap_token);

    const verifyRes = await fetch(
      `${baseUrl}/api/payments/verify/${checkoutBody.order_id}`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${regBob.token}` },
      }
    );
    assert.equal(verifyRes.status, 200);
    const verifyBody = await verifyRes.json();
    assert.equal(verifyBody.is_subscribed, true);

    // Now Bob can shorten unlimited URLs even on the exhausted device!
    const s4 = await fetch(`${baseUrl}/api/shorten`, {
      method: 'POST',
      headers: {
        ...sharedDeviceHeaders,
        Authorization: `Bearer ${regBob.token}`,
      },
      body: JSON.stringify({
        original_url: 'https://example.com/unlimited-pro',
        custom_alias: 'link-pro',
      }),
    });
    assert.equal(s4.status, 201);
    const s4Body = await s4.json();
    assert.equal(s4Body.quota.unlimited, true);
  });

  it('allows Admin to view 7-day recent links & click analytics', async () => {
    // Seed an expired link older than 7 days to ensure weekly rolling filter hides it
    mockDb.urls.push({
      id: 999,
      short_code: 'old-week-link',
      original_url: 'https://example.com/old',
      user_id: 1,
      device_id: 'dev_old',
      created_at: new Date(Date.now() - 9 * 24 * 60 * 60 * 1000).toISOString(),
    });

    // Trigger a public click on link-satu
    const redirectRes = await fetch(`${baseUrl}/link-satu`, {
      redirect: 'manual',
      headers: { 'User-Agent': 'Mozilla/5.0 Desktop' },
    });
    assert.equal(redirectRes.status, 302);
    await new Promise((r) => setTimeout(r, 20));

    // Login as seeded Admin
    const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: 'superadmin',
        password: 'AdminSecret123',
      }),
    });
    assert.equal(adminLogin.status, 200);
    const adminData = await adminLogin.json();
    assert.equal(adminData.user.role, 'admin');

    // Admin fetches /api/links -> only sees links from the last 7 days
    const linksRes = await fetch(`${baseUrl}/api/links`, {
      headers: { Authorization: `Bearer ${adminData.token}` },
    });
    assert.equal(linksRes.status, 200);
    const linksBody = await linksRes.json();
    assert.equal(linksBody.window, '7d');
    assert.ok(linksBody.links.some((l) => l.short_code === 'link-satu'));
    assert.ok(!linksBody.links.some((l) => l.short_code === 'old-week-link'));

    // Admin fetches /api/stats/link-satu
    const statsRes = await fetch(`${baseUrl}/api/stats/link-satu?period=today`, {
      headers: { Authorization: `Bearer ${adminData.token}` },
    });
    assert.equal(statsRes.status, 200);
    const statsBody = await statsRes.json();
    assert.equal(statsBody.total_clicks, 1);
  });

  it('executes weekly Supabase keepalive cron ping', async () => {
    const cronRes = await fetch(`${baseUrl}/api/cron/keepalive`);
    assert.equal(cronRes.status, 200);
    const cronBody = await cronRes.json();
    assert.equal(cronBody.status, 'ok');
    assert.equal(mockDb.keepaliveLogs.length, 1);
  });
});
