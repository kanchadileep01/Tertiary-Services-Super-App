const express = require('express');
const { z } = require('zod');
const { pool } = require('../../config/db');
const asyncHandler = require('../../utils/asyncHandler');
const { notFound } = require('../../utils/errors');
const { paginate } = require('../../utils/pagination');
const { requireAuth } = require('../../middleware/auth');

const router = express.Router();
router.use(requireAuth);

router.get('/', asyncHandler(async (req, res) => {
  const { page, pageSize, limit, offset } = paginate(req.query);
  const [[{ total, unread }]] = await pool.query(
    'SELECT COUNT(*) AS total, COALESCE(SUM(read_at IS NULL), 0) AS unread FROM notifications WHERE user_id = ?', [req.user.id]);
  const [rows] = await pool.query(
    `SELECT id, type, title, body, related_type AS relatedType, related_id AS relatedId, read_at AS readAt, created_at AS createdAt
       FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`, [req.user.id, limit, offset]);
  res.json({ data: rows, meta: { page, pageSize, total: Number(total), unread: Number(unread) } });
}));

router.post('/read-all', asyncHandler(async (req, res) => {
  await pool.query('UPDATE notifications SET read_at = UTC_TIMESTAMP() WHERE user_id = ? AND read_at IS NULL', [req.user.id]);
  res.json({ data: { ok: true } });
}));

router.patch('/:id/read', asyncHandler(async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const [r] = await pool.query('UPDATE notifications SET read_at = COALESCE(read_at, UTC_TIMESTAMP()) WHERE id = ? AND user_id = ?', [id, req.user.id]);
  if (!r.affectedRows) throw notFound('Notification not found.');
  res.json({ data: { ok: true } });
}));

module.exports = router;
