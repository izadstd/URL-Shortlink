const crypto = require('crypto');

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const RESERVED_ALIASES = new Set([
  'api',
  'health',
  'favicon.ico',
  'assets',
  'static',
  'login',
  'register',
  'admin',
]);

/**
 * Generates a random URL-safe short code of length 6-7 (default 7).
 * @param {number} length
 * @returns {string}
 */
function generateShortCode(length = 7) {
  const bytes = crypto.randomBytes(length);
  let result = '';
  for (let i = 0; i < length; i++) {
    result += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return result;
}

/**
 * Validates that the input is a valid HTTP/HTTPS URL.
 * @param {string} rawUrl
 * @returns {{ valid: boolean, url?: string, error?: string }}
 */
function validateOriginalUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { valid: false, error: 'original_url is required and must be a non-empty string.' };
  }

  const trimmed = rawUrl.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, error: 'original_url must use http:// or https:// protocol.' };
    }
    return { valid: true, url: parsed.toString() };
  } catch {
    return { valid: false, error: 'original_url is not a valid URL.' };
  }
}

/**
 * Validates an optional custom alias (3-32 chars, alphanumeric, hyphen, underscore).
 * @param {string} alias
 * @returns {{ valid: boolean, alias?: string, error?: string }}
 */
function validateCustomAlias(alias) {
  if (alias === undefined || alias === null || alias === '') {
    return { valid: true, alias: null };
  }

  if (typeof alias !== 'string') {
    return { valid: false, error: 'custom_alias must be a string.' };
  }

  const trimmed = alias.trim();
  if (!/^[a-zA-Z0-9_-]{3,32}$/.test(trimmed)) {
    return {
      valid: false,
      error: 'custom_alias must be 3-32 characters and contain only letters, numbers, hyphens (-), or underscores (_).',
    };
  }

  if (RESERVED_ALIASES.has(trimmed.toLowerCase())) {
    return { valid: false, error: `custom_alias "${trimmed}" is reserved.` };
  }

  return { valid: true, alias: trimmed };
}

module.exports = {
  generateShortCode,
  validateOriginalUrl,
  validateCustomAlias,
  RESERVED_ALIASES,
};
