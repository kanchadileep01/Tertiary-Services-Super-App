const mysql = require('mysql2/promise');
const env = require('./env');

const pool = mysql.createPool({
  host: env.db.host,
  port: env.db.port,
  user: env.db.user,
  password: env.db.password,
  database: env.db.database,
  waitForConnections: true,
  connectionLimit: 10,
  timezone: 'Z', // store and read everything as UTC
  dateStrings: ['DATE'], // keep DATE columns as 'YYYY-MM-DD' strings
  decimalNumbers: false, // DECIMAL stays a string: never use floats for money
});

/**
 * Run fn(conn) inside a transaction. Commits on success, rolls back on throw.
 * Use for every multi-step write (bookings, reservations, orders, ledger posts).
 */
async function withTransaction(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    try {
      await conn.rollback();
    } catch (_) {
      /* ignore rollback failure, original error matters more */
    }
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = { pool, withTransaction };
