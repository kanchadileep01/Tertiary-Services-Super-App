const express = require('express');
const { z } = require('zod');
const { pool, withTransaction } = require('../../config/db');
const asyncHandler = require('../../utils/asyncHandler');
const { notFound, conflict, AppError } = require('../../utils/errors');
const { paginate } = require('../../utils/pagination');
const { toCents } = require('../../utils/money');
const { maskEmail, maskName } = require('../../utils/mask');
const { likeContains } = require('../../utils/sql');
const { requireAuth, requireRole } = require('../../middleware/auth');
const { audit } = require('../../services/audit');
const { notify } = require('../../services/notifications');
const { lockWallets, postEntry } = require('../../services/wallet');
const rules = require('../../services/rules');

// Mounted at /admin. finance_operator and admin see aggregates and MASKED identities (PRD 8.1);
// only an admin sees full email addresses. Operators can reverse demo transactions; they cannot create money.
const router = express.Router();
const guard = [requireAuth, requireRole('admin', 'finance_operator')];
const isAdmin = (u) => u.roles.includes('admin');
const idParam = (v) => z.coerce.number().int().positive().parse(v);

router.get('/finance/summary', guard, asyncHandler(async (_req, res) => {
  const [[w]] = await pool.query('SELECT COUNT(*) AS wallets, COALESCE(SUM(balance), 0) AS totalBalance FROM wallets');
  const [[e]] = await pool.query('SELECT COUNT(*) AS count, COALESCE(SUM(amount), 0) AS total FROM expenses');
  const [byType] = await pool.query('SELECT type, COUNT(*) AS count, COALESCE(SUM(amount), 0) AS total FROM demo_transactions GROUP BY type ORDER BY type');
  const [byStatus] = await pool.query('SELECT status, COUNT(*) AS count FROM demo_transactions GROUP BY status ORDER BY status');
  res.json({
    data: {
      notice: rules.FINANCE_NOTICE,
      wallets: Number(w.wallets), totalDemoBalance: String(w.totalBalance),
      expenses: { count: Number(e.count), total: String(e.total) },
      transactionsByType: byType.map((r) => ({ type: r.type, count: Number(r.count), total: String(r.total) })),
      transactionsByStatus: byStatus.map((r) => ({ status: r.status, count: Number(r.count) })),
    },
  });
}));

const listQuery = z.object({
  type: z.enum(['CREDIT', 'DEBIT', 'TRANSFER_IN', 'TRANSFER_OUT', 'REVERSAL']).optional(),
  status: z.enum(['PENDING', 'DEMO_COMPLETED', 'FAILED', 'REVERSED']).optional(),
  q: z.string().trim().max(100).optional(),
});

router.get('/finance/transactions', guard, asyncHandler(async (req, res) => {
  const f = listQuery.parse(req.query);
  const { page, pageSize, limit, offset } = paginate(req.query);
  const where = ['1=1']; const args = [];
  if (f.type) { where.push('t.type = ?'); args.push(f.type); }
  if (f.status) { where.push('t.status = ?'); args.push(f.status); }
  if (f.q) { where.push('t.reference LIKE ?'); args.push(likeContains(f.q)); }
  const from = `FROM demo_transactions t JOIN wallets w ON w.id = t.wallet_id JOIN users u ON u.id = w.user_id JOIN ledger_entries le ON le.transaction_id = t.id WHERE ${where.join(' AND ')}`;
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total ${from}`, args);
  const [rows] = await pool.query(
    `SELECT t.id, t.reference, t.type, t.amount, t.status, t.description, t.created_at, le.direction, u.name, u.email ${from} ORDER BY t.created_at DESC, t.id DESC LIMIT ? OFFSET ?`, [...args, limit, offset]);
  const admin = isAdmin(req.user);
  res.json({
    data: rows.map((r) => ({
      id: r.id, reference: r.reference, type: r.type, status: r.status, amount: r.amount, direction: r.direction === 'CREDIT' ? 'IN' : 'OUT',
      description: r.description, createdAt: r.created_at,
      holder: maskName(r.name), holderEmail: admin ? r.email : maskEmail(r.email),
      reversible: r.status === 'DEMO_COMPLETED' && rules.REVERSIBLE_TYPES.includes(r.type),
    })),
    meta: { page, pageSize, total: Number(total), notice: rules.FINANCE_NOTICE },
  });
}));

const reverseSchema = z.object({ reason: z.string().trim().min(3, 'Give a short reason.').max(200) }).strict();

/**
 * Reverse a demo transaction by posting NEW opposite ledger entries (the ledger is append-only).
 * Top-up/withdrawal: one leg. Transfer: both legs together or not at all.
 */
router.post('/finance/transactions/:id/reverse', guard, asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  const { reason } = reverseSchema.parse(req.body);

  const result = await withTransaction(async (conn) => {
    const [[orig]] = await conn.query('SELECT * FROM demo_transactions WHERE id = ? FOR UPDATE', [id]);
    if (!orig) throw notFound('Transaction not found.');
    if (orig.type === 'TRANSFER_IN') throw conflict('Reverse the matching outgoing transfer instead; both sides are reversed together.');
    if (!rules.REVERSIBLE_TYPES.includes(orig.type)) throw conflict('This kind of transaction can’t be reversed.');
    if (orig.status !== 'DEMO_COMPLETED') throw conflict(`A ${orig.status.replace('_', ' ').toLowerCase()} transaction can’t be reversed.`);

    let counter = null;
    if (orig.type === 'TRANSFER_OUT') {
      [[counter]] = await conn.query('SELECT * FROM demo_transactions WHERE id = ? FOR UPDATE', [orig.related_transaction_id]);
      if (!counter || counter.status !== 'DEMO_COMPLETED') throw conflict('The other side of this transfer can’t be reversed.');
    }
    const wallets = await lockWallets(conn, [orig.wallet_id, counter && counter.wallet_id].filter(Boolean)); // id-ordered
    const cents = toCents(orig.amount);
    const label = `Reversal of ${orig.reference}: ${reason}`;
    const affected = [];

    // The leg that originally ADDED money is now debited (must still have the funds); the leg that removed it is credited.
    const legs = [{ tx: orig, back: orig.type === 'CREDIT' || orig.type === 'TRANSFER_IN' ? 'DEBIT' : 'CREDIT' }];
    if (counter) legs.push({ tx: counter, back: 'DEBIT' });
    legs.sort((a, b) => (a.back === 'DEBIT' ? 0 : 1) - (b.back === 'DEBIT' ? 0 : 1)); // debits first: fail before anything is credited
    for (const { tx, back } of legs) {
      const wallet = wallets.get(tx.wallet_id);
      if (back === 'DEBIT' && toCents(wallet.balance) < cents) {
        throw new AppError(409, 'INSUFFICIENT_FUNDS', 'This can’t be reversed because the account no longer has enough demo funds. Nothing was changed.');
      }
      await postEntry(conn, { wallet, type: 'REVERSAL', direction: back, cents, description: label, counterpartyWalletId: tx.counterparty_wallet_id, relatedTransactionId: tx.id });
      await conn.query("UPDATE demo_transactions SET status = 'REVERSED' WHERE id = ?", [tx.id]);
      affected.push(wallet.user_id);
    }
    await audit({ actorUserId: req.user.id, action: 'DEMO_TRANSACTION_REVERSED', entityType: 'demo_transaction', entityId: id, metadata: { reference: orig.reference, reason, legs: legs.length, simulated: true } }, conn);
    for (const userId of new Set(affected)) {
      await notify(userId, { type: 'TRANSACTION_REVERSED', title: `Transaction ${orig.reference} was reversed`, body: 'A simulated correction was applied to your demo wallet.', relatedType: 'demo_transaction', relatedId: id }, conn);
    }
    return legs.length;
  });
  res.json({ data: { ok: true, legsReversed: result } });
}));

// Integrity check: every wallet balance must equal the sum of its immutable ledger entries.
router.get('/finance/reconcile', guard, asyncHandler(async (_req, res) => {
  const [rows] = await pool.query(
    `SELECT w.id AS walletId, w.balance, COALESCE(SUM(CASE le.direction WHEN 'CREDIT' THEN le.amount ELSE -le.amount END), 0) AS ledger
       FROM wallets w LEFT JOIN ledger_entries le ON le.wallet_id = w.id GROUP BY w.id, w.balance`);
  const mismatches = rows.filter((r) => toCents(String(r.balance)) !== toCents(String(r.ledger)));
  res.json({ data: { checkedWallets: rows.length, ok: mismatches.length === 0, mismatches: mismatches.map((m) => ({ walletId: m.walletId, balance: String(m.balance), ledger: String(m.ledger) })) } });
}));

module.exports = router;
