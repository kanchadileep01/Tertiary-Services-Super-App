const { pool } = require('../config/db');
const { COOKIE_NAME, verifySession } = require('../services/tokens');
const { unauthorized, forbidden } = require('../utils/errors');
const { audit } = require('../services/audit');
const asyncHandler = require('../utils/asyncHandler');

/**
 * FR-AUTH-04 / 8.1: identity comes ONLY from the signed session cookie.
 * Roles are re-read from the database on every request so revoked roles and
 * suspended accounts take effect immediately.
 */
const requireAuth = asyncHandler(async (req, _res, next) => {
  const token = req.cookies && req.cookies[COOKIE_NAME];
  if (!token) throw unauthorized();

  let payload;
  try {
    payload = verifySession(token);
  } catch (_) {
    throw unauthorized('Your session has expired. Please sign in again.');
  }

  const [rows] = await pool.query(
    `SELECT u.id, u.name, u.email, u.phone, u.status, u.created_at,
            GROUP_CONCAT(r.name ORDER BY r.name) AS roles
       FROM users u
       LEFT JOIN user_roles ur ON ur.user_id = u.id
       LEFT JOIN roles r ON r.id = ur.role_id
      WHERE u.id = ?
      GROUP BY u.id`,
    [payload.sub]
  );
  const user = rows[0];
  if (!user || user.status !== 'ACTIVE') throw unauthorized('Your session has expired. Please sign in again.');

  req.user = {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    status: user.status,
    createdAt: user.created_at,
    roles: user.roles ? user.roles.split(',') : [],
  };
  next();
});

/** Allow the request only if the user holds at least one of the roles. Use after requireAuth. */
const requireRole = (...allowed) =>
  asyncHandler(async (req, _res, next) => {
    if (!req.user) throw unauthorized();
    if (!req.user.roles.some((r) => allowed.includes(r))) {
      await audit({
        actorUserId: req.user.id,
        action: 'AUTHZ_DENIED',
        entityType: 'route',
        entityId: `${req.method} ${req.baseUrl}${req.path}`,
        outcome: 'DENIED',
        metadata: { required: allowed },
      });
      throw forbidden();
    }
    next();
  });

module.exports = { requireAuth, requireRole };
