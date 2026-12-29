const crypto = require('crypto');
const { promisify } = require('util');

const scryptAsync = promisify(crypto.scrypt);

const AUTH_COOKIE_NAME = 'sl_token';
const DEVICE_COOKIE_NAME = 'sl_device_id';
const FREE_DEVICE_SHORTEN_LIMIT = 2;

function getJwtSecret() {
  return process.env.JWT_SECRET || 'shortlink-dev-secret-change-in-production';
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scryptAsync(password, salt, 64);
  return `scrypt$${salt}$${Buffer.from(derived).toString('hex')}`;
}

async function verifyPassword(password, storedHash) {
  if (typeof storedHash !== 'string' || !storedHash.startsWith('scrypt$')) {
    return false;
  }
  const parts = storedHash.split('$');
  if (parts.length !== 3) return false;

  const [, salt, keyHex] = parts;
  const expected = Buffer.from(keyHex, 'hex');
  const derived = Buffer.from(await scryptAsync(password, salt, expected.length));
  if (expected.length !== derived.length) return false;
  return crypto.timingSafeEqual(expected, derived);
}

function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(str) {
  const pad = 4 - (str.length % 4 || 4);
  const base64 = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(pad === 4 ? 0 : pad);
  return Buffer.from(base64, 'base64').toString('utf8');
}

function signToken(payload, expiresInSec = 7 * 24 * 3600) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const now = Math.floor(Date.now() / 1000);
  const body = { ...payload, iat: now, exp: now + expiresInSec };

  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedBody = base64UrlEncode(JSON.stringify(body));
  const signingInput = `${encodedHeader}.${encodedBody}`;

  const signature = crypto
    .createHmac('sha256', getJwtSecret())
    .update(signingInput)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  return `${signingInput}.${signature}`;
}

function verifyToken(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [encodedHeader, encodedBody, signature] = parts;
  const signingInput = `${encodedHeader}.${encodedBody}`;
  const expectedSig = crypto
    .createHmac('sha256', getJwtSecret())
    .update(signingInput)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(base64UrlDecode(encodedBody));
    const now = Math.floor(Date.now() / 1000);
    if (payload.exp && payload.exp < now) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return cookies;

  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  }
  return cookies;
}

function isSecureEnv(req) {
  return (
    Boolean(process.env.VERCEL) ||
    process.env.NODE_ENV === 'production' ||
    (req && req.protocol === 'https')
  );
}

function appendSetCookie(res, cookieValue) {
  const existing = res.getHeader('Set-Cookie');
  if (!existing) {
    res.setHeader('Set-Cookie', [cookieValue]);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieValue]);
  } else {
    res.setHeader('Set-Cookie', [String(existing), cookieValue]);
  }
}

function setAuthCookie(req, res, token) {
  const secure = isSecureEnv(req) ? '; Secure' : '';
  const maxAge = 7 * 24 * 3600;
  appendSetCookie(
    res,
    `${AUTH_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`
  );
}

function clearAuthCookie(req, res) {
  const secure = isSecureEnv(req) ? '; Secure' : '';
  appendSetCookie(
    res,
    `${AUTH_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`
  );
}

function resolveDeviceIdentity(req, res) {
  const cookies = parseCookies(req.headers.cookie);
  const cookieDevId = cookies[DEVICE_COOKIE_NAME];
  const headerDevId = req.get('x-device-id');

  const isValidId = (val) => typeof val === 'string' && /^[a-zA-Z0-9_-]{12,64}$/.test(val);

  let deviceId = null;
  if (isValidId(cookieDevId)) {
    deviceId = cookieDevId;
  } else if (isValidId(headerDevId)) {
    deviceId = headerDevId;
  } else {
    deviceId = `dev_${crypto.randomBytes(14).toString('hex')}`;
  }

  if (cookieDevId !== deviceId) {
    const secure = isSecureEnv(req) ? '; Secure' : '';
    const tenYears = 10 * 365 * 24 * 3600;
    appendSetCookie(
      res,
      `${DEVICE_COOKIE_NAME}=${encodeURIComponent(deviceId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${tenYears}${secure}`
    );
  }

  const forwarded = req.headers['x-forwarded-for'];
  const clientIp =
    (typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : null) ||
    req.ip ||
    '0.0.0.0';
  const userAgent = req.get('user-agent') || 'unknown';
  const fingerprintHash = crypto
    .createHash('sha256')
    .update(`${clientIp}|${userAgent}`)
    .digest('hex');

  return { deviceId, fingerprintHash };
}

function extractAuthToken(req) {
  const authHeader = req.get('authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[AUTH_COOKIE_NAME] || null;
}

function validateRegistration({ username, email, password }) {
  if (typeof username !== 'string' || !/^[a-zA-Z0-9_.-]{3,32}$/.test(username.trim())) {
    return {
      valid: false,
      error: 'Username harus 3–32 karakter (huruf, angka, titik, strip, atau underscore).',
    };
  }

  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    return {
      valid: false,
      error: 'Format email tidak valid.',
    };
  }

  if (typeof password !== 'string' || password.length < 6) {
    return {
      valid: false,
      error: 'Password minimal 6 karakter.',
    };
  }

  return {
    valid: true,
    username: username.trim(),
    email: email.trim().toLowerCase(),
    password,
  };
}

module.exports = {
  AUTH_COOKIE_NAME,
  DEVICE_COOKIE_NAME,
  FREE_DEVICE_SHORTEN_LIMIT,
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  parseCookies,
  setAuthCookie,
  clearAuthCookie,
  resolveDeviceIdentity,
  extractAuthToken,
  validateRegistration,
};
