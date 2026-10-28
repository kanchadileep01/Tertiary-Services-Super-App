const express = require('express');
const { z } = require('zod');
const { pool, withTransaction } = require('../../config/db');
const asyncHandler = require('../../utils/asyncHandler');
const { badRequest, notFound } = require('../../utils/errors');
const { paginate } = require('../../utils/pagination');
const { requireAuth, requireRole } = require('../../middleware/auth');
const { audit } = require('../../services/audit');

const router = express.Router();
const adminOnly = [requireAuth, requireRole('admin')];

// FR-ADM-03: counts come from authoritative tables, never hard-coded.
router.get('/summary', adminOnly, asyncHandler(async (_req, res) => {
  const [[r]] = await pool.query(
    `SELECT
       (SELECT COUNT(*) FROM users WHERE status = 'ACTIVE') AS users,
       (SELECT COUNT(*) FROM properties WHERE status = 'ACTIVE') +
       (SELECT COUNT(*) FROM events WHERE status = 'PUBLISHED') +
       (SELECT COUNT(*) FROM products WHERE status = 'ACTIVE') AS activeListings,
       (SELECT COUNT(*) FROM hotel_bookings) AS bookings,
       (SELECT COUNT(*) FROM event_reservations) AS reservations,
       (SELECT COUNT(*) FROM orders) AS orders,
       (SELECT COUNT(*) FROM demo_transactions) AS demoTransactions`);
  res.json({ data: Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Number(v)])) });
}));

router.get('/roles', adminOnly, asyncHandler(async (_req, res) => {
  const [rows] = await pool.query('SELECT name FROM roles ORDER BY name');
  res.json({ data: rows.map((r) => r.name) });
}));

router.get('/users', adminOnly, asyncHandler(async (req, res) => {
  const { page, pageSize, limit, offset } = paginate(req.query);
  const q = z.string().trim().max(100).optional().parse(req.query.q);
  const like = q ? `%${q.replace(/[%_\\]/g, '\\$&')}%` : null;
  const where = like ? 'WHERE u.name LIKE ? OR u.email LIKE ?' : '';
  const args = like ? [like, like] : [];

  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM users u ${where}`, args);
  const [rows] = await pool.query(
    `SELECT u.id, u.name, u.email, u.status, u.created_at AS createdAt, GROUP_CONCAT(r.name ORDER BY r.name) AS roles
       FROM users u LEFT JOIN user_roles ur ON ur.user_id = u.id LEFT JOIN roles r ON r.id = ur.role_id
       ${where} GROUP BY u.id ORDER BY u.created_at DESC, u.id DESC LIMIT ? OFFSET ?`,
    [...args, limit, offset]);
  res.json({
    data: rows.map((u) => ({ ...u, roles: u.roles ? u.roles.split(',') : [] })),
    meta: { page, pageSize, total: Number(total) },
  });
}));

const updateUserSchema = z
  .object({
    status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
    roles: z.array(z.string().min(1).max(50)).min(1).max(10).optional(),
  })
  .strict()
  .refine((v) => v.status || v.roles, 'Provide status or roles.');

// FR-ADM-01: role/status changes are admin-only, validated against the roles table, and audited.
router.patch('/users/:id', adminOnly, asyncHandler(async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const patch = updateUserSchema.parse(req.body);

  if (id === req.user.id) {
    if (patch.status === 'SUSPENDED') throw badRequest('You cannot suspend your own account.');
    if (patch.roles && !patch.roles.includes('admin')) throw badRequest('You cannot remove your own admin role.');
  }

  const result = await withTransaction(async (conn) => {
    const [[target]] = await conn.query('SELECT id, status FROM users WHERE id = ? FOR UPDATE', [id]);
    if (!target) throw notFound('User not found.');
    const [before] = await conn.query('SELECT r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ?', [id]);

    if (patch.roles) {
      const wanted = [...new Set(patch.roles)];
      const [valid] = await conn.query('SELECT id, name FROM roles WHERE name IN (?)', [wanted]);
      if (valid.length !== wanted.length) throw badRequest('One or more roles do not exist.');
      await conn.query('DELETE FROM user_roles WHERE user_id = ?', [id]);
      for (const r of valid) await conn.query('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [id, r.id]);
    }
    if (patch.status) await conn.query('UPDATE users SET status = ? WHERE id = ?', [patch.status, id]);

    await audit({
      actorUserId: req.user.id, action: 'ADMIN_USER_UPDATED', entityType: 'user', entityId: id,
      metadata: { before: { status: target.status, roles: before.map((b) => b.name) }, after: patch },
    }, conn);
    return true;
  });
  res.json({ data: { ok: result } });
}));

router.get('/audit-logs', adminOnly, asyncHandler(async (req, res) => {
  const { page, pageSize, limit, offset } = paginate(req.query);
  const [[{ total }]] = await pool.query('SELECT COUNT(*) AS total FROM audit_logs');
  const [rows] = await pool.query(
    `SELECT a.id, a.action, a.entity_type AS entityType, a.entity_id AS entityId, a.outcome,
            a.metadata_redacted AS metadata, a.created_at AS createdAt, u.email AS actorEmail
       FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id
      ORDER BY a.created_at DESC, a.id DESC LIMIT ? OFFSET ?`, [limit, offset]);
  res.json({ data: rows, meta: { page, pageSize, total: Number(total) } });
}));

module.exports = router;
