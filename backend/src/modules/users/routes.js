const express = require('express');
const bcrypt = require('bcryptjs');
const { pool } = require('../../config/db');
const env = require('../../config/env');
const asyncHandler = require('../../utils/asyncHandler');
const { AppError } = require('../../utils/errors');
const { profileUpdateSchema, changePasswordSchema } = require('../../utils/validators');
const { requireAuth } = require('../../middleware/auth');
const { audit } = require('../../services/audit');

const router = express.Router();
router.use(requireAuth);

const shape = (u) => ({ id: u.id, name: u.name, email: u.email, phone: u.phone, roles: u.roles, createdAt: u.createdAt });

// FR-PROF-01: users only ever read/edit THEIR OWN profile; there is no :id parameter to tamper with.
router.get('/me', (req, res) => res.json({ data: { user: shape(req.user) } }));

// Strict schema: unknown keys (role, email, status, id...) are rejected with 422, not silently ignored.
router.patch('/me', asyncHandler(async (req, res) => {
  const patch = profileUpdateSchema.parse(req.body);
  const fields = [];
  const values = [];
  if (patch.name !== undefined) { fields.push('name = ?'); values.push(patch.name); }
  if (patch.phone !== undefined) { fields.push('phone = ?'); values.push(patch.phone || null); }
  await pool.query(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`, [...values, req.user.id]);
  await audit({ actorUserId: req.user.id, action: 'PROFILE_UPDATED', entityType: 'user', entityId: req.user.id, metadata: { fields: Object.keys(patch) } });
  const updated = { ...req.user, ...(patch.name !== undefined && { name: patch.name }), ...(patch.phone !== undefined && { phone: patch.phone || null }) };
  res.json({ data: { user: shape(updated) } });
}));

router.post('/me/password', asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);
  const [[row]] = await pool.query('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
  if (!(await bcrypt.compare(currentPassword, row.password_hash))) {
    await audit({ actorUserId: req.user.id, action: 'PASSWORD_CHANGED', entityType: 'user', entityId: req.user.id, outcome: 'FAILURE' });
    throw new AppError(400, 'WRONG_PASSWORD', 'Current password is incorrect.');
  }
  const hash = await bcrypt.hash(newPassword, env.isTest ? 4 : 12);
  await pool.query('UPDATE users SET password_hash = ? WHERE id = ?', [hash, req.user.id]);
  await audit({ actorUserId: req.user.id, action: 'PASSWORD_CHANGED', entityType: 'user', entityId: req.user.id });
  res.json({ data: { message: 'Password updated.' } });
}));

module.exports = router;
