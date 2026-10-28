const { pool } = require('../config/db');
const { AppError, badRequest } = require('../utils/errors');

const KEY_RE = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * Duplicate-submit protection. If the client sends an `Idempotency-Key` header, the first request runs
 * and its response is stored; a repeat with the same key replays that response instead of creating a
 * second record. Failed attempts release the key so the user can retry.
 * `fn` must resolve to { status, body }. Returns { status, body, replayed }.
 */
async function runIdempotent(req, endpoint, fn) {
  const key = req.get('Idempotency-Key');
  if (!key) return { ...(await fn()), replayed: false };
  if (!KEY_RE.test(key)) throw badRequest('Idempotency-Key must be 8-64 letters, numbers, dashes or underscores.');

  try {
    await pool.query('INSERT INTO idempotency_keys (user_id, idem_key, endpoint) VALUES (?, ?, ?)', [req.user.id, key, endpoint]);
  } catch (err) {
    if (err.code !== 'ER_DUP_ENTRY') throw err;
    const [[row]] = await pool.query('SELECT endpoint, response_status, response_body FROM idempotency_keys WHERE user_id = ? AND idem_key = ?', [req.user.id, key]);
    if (!row || row.endpoint !== endpoint) throw new AppError(422, 'IDEMPOTENCY_KEY_REUSED', 'This request key was already used for a different action.');
    if (row.response_status == null) throw new AppError(409, 'REQUEST_IN_PROGRESS', 'This request is already being processed.');
    return { status: row.response_status, body: JSON.parse(row.response_body), replayed: true };
  }

  try {
    const result = await fn();
    await pool.query('UPDATE idempotency_keys SET response_status = ?, response_body = ? WHERE user_id = ? AND idem_key = ?',
      [result.status, JSON.stringify(result.body), req.user.id, key]);
    return { ...result, replayed: false };
  } catch (err) {
    await pool.query('DELETE FROM idempotency_keys WHERE user_id = ? AND idem_key = ?', [req.user.id, key]).catch(() => {});
    throw err;
  }
}

module.exports = { runIdempotent };
