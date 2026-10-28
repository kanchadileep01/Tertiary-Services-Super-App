const { pool } = require('../config/db');

const SENSITIVE = /password|token|secret|card|cvv|authorization|cookie/i;

/** Strip anything that looks sensitive before it reaches the audit table (NFR-04, NFR-10). */
function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, SENSITIVE.test(k) ? '[REDACTED]' : redact(v)])
    );
  }
  return value;
}

/**
 * FR-AUD-01: actor, action, target, outcome, timestamp.
 * Pass `conn` to write inside the caller's transaction. Audit failures never break the request.
 */
async function audit({ actorUserId = null, action, entityType, entityId = null, outcome = 'SUCCESS', metadata = null }, conn = pool) {
  try {
    await conn.query(
      'INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, outcome, metadata_redacted) VALUES (?, ?, ?, ?, ?, ?)',
      [actorUserId, action, entityType, entityId == null ? null : String(entityId), outcome, metadata ? JSON.stringify(redact(metadata)) : null]
    );
  } catch (err) {
    console.error('[audit] failed to write audit log:', err.code || err.message);
  }
}

module.exports = { audit, redact };
