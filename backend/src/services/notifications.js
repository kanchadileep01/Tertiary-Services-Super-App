const { pool } = require('../config/db');

/** FR-NOT-01: in-app notification. Pass `conn` to write inside the caller's transaction. */
async function notify(userId, { type, title, body = null, relatedType = null, relatedId = null }, conn = pool) {
  await conn.query(
    'INSERT INTO notifications (user_id, type, title, body, related_type, related_id) VALUES (?, ?, ?, ?, ?, ?)',
    [userId, type, title, body, relatedType, relatedId]
  );
}

module.exports = { notify };
