const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { pool, withTransaction } = require('../../config/db');
const env = require('../../config/env');
const asyncHandler = require('../../utils/asyncHandler');
const { AppError, conflict } = require('../../utils/errors');
const { registerSchema, loginSchema, forgotSchema, resetSchema } = require('../../utils/validators');
const { setSessionCookie, clearSessionCookie, sha256 } = require('../../services/tokens');
const { audit } = require('../../services/audit');
const { requireAuth } = require('../../middleware/auth');
const { authLimiter } = require('../../middleware/security');

const router = express.Router();
const BCRYPT_ROUNDS = env.isTest ? 4 : 12;
// Compared against when the email is unknown, so response time does not reveal which emails exist.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', BCRYPT_ROUNDS);

const publicUser = (u, roles) => ({ id: u.id, name: u.name, email: u.email, phone: u.phone, roles });

// FR-AUTH-01: self-registration always creates a CUSTOMER. Roles are never taken from the request body.
router.post('/register', authLimiter, asyncHandler(async (req, res) => {
  const body = registerSchema.parse(req.body);
  const hash = await bcrypt.hash(body.password, BCRYPT_ROUNDS);

  let userId;
  try {
    userId = await withTransaction(async (conn) => {
      const [r] = await conn.query('INSERT INTO users (name, email, password_hash, phone) VALUES (?, ?, ?, ?)',
        [body.name, body.email, hash, body.phone || null]);
      await conn.query("INSERT INTO user_roles (user_id, role_id) SELECT ?, id FROM roles WHERE name = 'customer'", [r.insertId]);
      await conn.query('INSERT INTO wallets (user_id) VALUES (?)', [r.insertId]); // demo wallet, SIMULATED
      await audit({ actorUserId: r.insertId, action: 'USER_REGISTERED', entityType: 'user', entityId: r.insertId }, conn);
      return r.insertId;
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw conflict('An account with this email already exists. Try signing in instead.');
    throw err;
  }

  setSessionCookie(res, userId);
  res.status(201).json({ data: { user: { id: userId, name: body.name, email: body.email, phone: body.phone || null, roles: ['customer'] } } });
}));

// FR-AUTH-02: wrong email and wrong password produce the same generic error.
router.post('/login', authLimiter, asyncHandler(async (req, res) => {
  const { email, password } = loginSchema.parse(req.body);
  const [rows] = await pool.query(
    `SELECT u.id, u.name, u.email, u.phone, u.status, u.password_hash,
            GROUP_CONCAT(r.name ORDER BY r.name) AS roles
       FROM users u
       LEFT JOIN user_roles ur ON ur.user_id = u.id
       LEFT JOIN roles r ON r.id = ur.role_id
      WHERE u.email = ? GROUP BY u.id`, [email]);
  const user = rows[0];
  const ok = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);

  if (!user || !ok || user.status !== 'ACTIVE') {
    await audit({ actorUserId: user ? user.id : null, action: 'LOGIN', entityType: 'user', entityId: user ? user.id : null, outcome: 'FAILURE' });
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
  }
  setSessionCookie(res, user.id);
  await audit({ actorUserId: user.id, action: 'LOGIN', entityType: 'user', entityId: user.id });
  res.json({ data: { user: publicUser(user, user.roles ? user.roles.split(',') : []) } });
}));

router.post('/logout', (_req, res) => {
  clearSessionCookie(res);
  res.json({ data: { ok: true } });
});

router.get('/me', requireAuth, (req, res) => {
  const { id, name, email, phone, roles } = req.user;
  res.json({ data: { user: { id, name, email, phone, roles } } });
});

// Prototype password reset: no email provider. The reset link is printed to the SERVER console.
// The response is identical whether or not the email exists.
router.post('/forgot-password', authLimiter, asyncHandler(async (req, res) => {
  const { email } = forgotSchema.parse(req.body);
  const [rows] = await pool.query("SELECT id FROM users WHERE email = ? AND status = 'ACTIVE'", [email]);
  if (rows[0]) {
    const token = crypto.randomBytes(32).toString('hex');
    await pool.query(
      'INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES (?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 30 MINUTE))',
      [rows[0].id, sha256(token)]);
    await audit({ actorUserId: rows[0].id, action: 'PASSWORD_RESET_REQUESTED', entityType: 'user', entityId: rows[0].id });
    if (!env.isProd) {
      console.log(`[dev] Password reset link for ${email}: ${env.corsOrigins[0]}/reset-password?token=${token}`);
    }
  }
  res.json({ data: { message: 'If that email is registered, a reset link has been sent.' } });
}));

router.post('/reset-password', authLimiter, asyncHandler(async (req, res) => {
  const { token, password } = resetSchema.parse(req.body);
  const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  const userId = await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT id, user_id FROM password_reset_tokens
        WHERE token_hash = ? AND used_at IS NULL AND expires_at > UTC_TIMESTAMP() FOR UPDATE`, [sha256(token)]);
    if (!rows[0]) throw new AppError(400, 'INVALID_RESET_TOKEN', 'This reset link is invalid or has expired. Request a new one.');
    await conn.query('UPDATE users SET password_hash = ? WHERE id = ?', [hash, rows[0].user_id]);
    await conn.query('UPDATE password_reset_tokens SET used_at = UTC_TIMESTAMP() WHERE id = ?', [rows[0].id]);
    await audit({ actorUserId: rows[0].user_id, action: 'PASSWORD_RESET_COMPLETED', entityType: 'user', entityId: rows[0].user_id }, conn);
    return rows[0].user_id;
  });
  res.json({ data: { message: 'Password updated. You can now sign in.', userId } });
}));

module.exports = router;
