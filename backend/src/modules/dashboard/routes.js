const express = require('express');
const { z } = require('zod');
const { pool } = require('../../config/db');
const asyncHandler = require('../../utils/asyncHandler');
const { requireAuth } = require('../../middleware/auth');

const router = express.Router();
router.use(requireAuth);

// FR-DASH-01: every query is scoped to req.user.id. There is no user id in the URL or body.
router.get('/summary', asyncHandler(async (req, res) => {
  const uid = req.user.id;
  const [[row]] = await pool.query(
    `SELECT
       (SELECT COUNT(*) FROM hotel_bookings WHERE user_id = ? AND status IN ('PENDING','CONFIRMED','CHECKED_IN')) AS activeBookings,
       (SELECT COUNT(*) FROM event_reservations WHERE user_id = ? AND status = 'RESERVED') AS activeTickets,
       (SELECT COUNT(*) FROM orders WHERE user_id = ? AND status NOT IN ('DELIVERED','CANCELLED')) AS openOrders,
       (SELECT COALESCE(SUM(CASE le.direction WHEN 'CREDIT' THEN le.amount ELSE -le.amount END), 0)
          FROM ledger_entries le JOIN wallets w ON w.id = le.wallet_id WHERE w.user_id = ?) AS demoBalance,
       (SELECT currency FROM wallets WHERE user_id = ?) AS currency`,
    [uid, uid, uid, uid, uid]);
  res.json({
    data: {
      activeBookings: Number(row.activeBookings),
      activeTickets: Number(row.activeTickets),
      openOrders: Number(row.openOrders),
      demoBalance: String(row.demoBalance), // decimal string, SIMULATED - NO REAL MONEY
      currency: row.currency || 'USD',
    },
  });
}));

const activityQuery = z.object({ limit: z.coerce.number().int().min(1).max(50).default(10) });

router.get('/activity', asyncHandler(async (req, res) => {
  const { limit } = activityQuery.parse(req.query);
  const uid = req.user.id;
  const [rows] = await pool.query(
    `SELECT * FROM (
       SELECT 'HOSPITALITY' AS module, 'Hotel booking' AS type, reference, created_at, price_snapshot AS amount, status
         FROM hotel_bookings WHERE user_id = ?
       UNION ALL
       SELECT 'ENTERTAINMENT', 'Ticket reservation', reference, created_at, total_snapshot, status
         FROM event_reservations WHERE user_id = ?
       UNION ALL
       SELECT 'RETAIL', 'Order', reference, created_at, total, status
         FROM orders WHERE user_id = ?
       UNION ALL
       SELECT 'FINANCE', 'Demo transaction', t.reference, t.created_at, t.amount, t.status
         FROM demo_transactions t JOIN wallets w ON w.id = t.wallet_id WHERE w.user_id = ?
     ) a ORDER BY created_at DESC LIMIT ?`,
    [uid, uid, uid, uid, limit]);
  res.json({ data: rows.map((r) => ({ ...r, amount: r.amount == null ? null : String(r.amount) })) });
}));

module.exports = router;
