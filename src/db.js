const { Pool } = require('pg');

/**
 * Creates and configures the PostgreSQL connection pool for Supabase.
 * Supabase requires SSL for remote connections.
 */
function createPool() {
  const connectionString = process.env.DATABASE_URL;

  if (!connectionString) {
    return null;
  }

  const isLocal =
    connectionString.includes('localhost') ||
    connectionString.includes('127.0.0.1');

  return new Pool({
    connectionString,
    ssl: isLocal ? false : { rejectUnauthorized: false },
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  });
}

const pool = createPool();

module.exports = {
  pool,
  query: (text, params) => {
    if (!pool) {
      const err = new Error(
        'DATABASE_URL is not configured. Please set it in your .env file.'
      );
      err.statusCode = 503;
      err.code = 'DB_NOT_CONFIGURED';
      throw err;
    }
    return pool.query(text, params);
  },
};
