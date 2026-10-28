const express = require('express');
const { z } = require('zod');
const { pool, withTransaction } = require('../../config/db');
const asyncHandler = require('../../utils/asyncHandler');
const { AppError, notFound, conflict } = require('../../utils/errors');
const { paginate } = require('../../utils/pagination');
const { dateSchema, todayUTC } = require('../../utils/dates');
const { toCents, fromCents, moneySchema } = require('../../utils/money');
const { likeContains } = require('../../utils/sql');
const { requireAuth } = require('../../middleware/auth');
const { authLimiter } = require('../../middleware/security');
const { audit } = require('../../services/audit');
const { notify } = require('../../services/notifications');
const { runIdempotent } = require('../../services/idempotency');
const { lockWallets, postEntry, insufficient } = require('../../services/wallet');
const { email } = require('../../utils/validators');
const rules = require('../../services/rules');

const router = express.Router();
// Mounted at the API root; the guard covers only /finance.
router.use('/finance', requireAuth);

const idParam = (v) => z.coerce.number().int().positive().parse(v);
const validation = (field, msg) => new AppError(422, 'VALIDATION_ERROR', 'Some fields need attention.', { [field]: [msg] });
const dayShift = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

// ======================= expenses =======================
const positiveMoney = moneySchema.refine((v) => toCents(v) > 0, 'Amount must be greater than zero.');

const shapeExpense = (e) => ({
  id: e.id, amount: e.amount, currency: e.currency, expenseDate: e.expense_date, description: e.description,
  category: { id: e.category_id, name: e.category_name },
});
const EXPENSE_SELECT = 'SELECT e.*, c.name AS category_name FROM expenses e JOIN expense_categories c ON c.id = e.category_id';

async function assertUsableCategory(userId, categoryId) {
  const [[c]] = await pool.query('SELECT id FROM expense_categories WHERE id = ? AND (user_id IS NULL OR user_id = ?)', [categoryId, userId]);
  if (!c) throw validation('categoryId', 'Choose one of your categories.');
}

function assertExpenseDate(d) {
  if (d > dayShift(1)) throw validation('expenseDate', 'The date can’t be in the future.'); // +1 day tolerates timezones
  if (d < dayShift(-rules.EXPENSE_MAX_AGE_DAYS)) throw validation('expenseDate', 'That date is too far in the past.');
}

router.get('/finance/categories', asyncHandler(async (req, res) => {
  const [rows] = await pool.query('SELECT id, name, user_id IS NULL AS isSystem FROM expense_categories WHERE user_id IS NULL OR user_id = ? ORDER BY isSystem DESC, name', [req.user.id]);
  res.json({ data: rows.map((r) => ({ id: r.id, name: r.name, isSystem: !!r.isSystem })) });
}));

router.post('/finance/categories', asyncHandler(async (req, res) => {
  const { name } = z.object({ name: z.string().trim().min(2).max(80) }).strict().parse(req.body);
  const [dup] = await pool.query('SELECT 1 FROM expense_categories WHERE name = ? AND (user_id IS NULL OR user_id = ?)', [name, req.user.id]);
  if (dup.length) throw conflict('You already have a category with that name.');
  const [r] = await pool.query('INSERT INTO expense_categories (user_id, name) VALUES (?, ?)', [req.user.id, name]);
  res.status(201).json({ data: { id: r.insertId, name, isSystem: false } });
}));

const expenseFields = {
  categoryId: z.coerce.number().int().positive(),
  amount: positiveMoney,
  expenseDate: dateSchema,
  description: z.string().trim().max(255).nullable().optional(),
};
const createExpense = z.object(expenseFields).strict();
const updateExpense = z.object(expenseFields).partial().strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update.');
const expenseFilter = z.object({
  from: dateSchema.optional(), to: dateSchema.optional(),
  categoryId: z.coerce.number().int().positive().optional(), q: z.string().trim().max(100).optional(),
});

function filterWhere(userId, f) {
  const where = ['e.user_id = ?']; const args = [userId];
  if (f.from) { where.push('e.expense_date >= ?'); args.push(f.from); }
  if (f.to) { where.push('e.expense_date <= ?'); args.push(f.to); }
  if (f.categoryId) { where.push('e.category_id = ?'); args.push(f.categoryId); }
  if (f.q) { where.push('e.description LIKE ?'); args.push(likeContains(f.q)); }
  return { sql: where.join(' AND '), args };
}

router.get('/finance/expenses', asyncHandler(async (req, res) => {
  const f = expenseFilter.parse(req.query);
  const { page, pageSize, limit, offset } = paginate(req.query);
  const w = filterWhere(req.user.id, f);
  const [[agg]] = await pool.query(`SELECT COUNT(*) AS total, COALESCE(SUM(e.amount), 0) AS sum FROM expenses e WHERE ${w.sql}`, w.args);
  const [rows] = await pool.query(`${EXPENSE_SELECT} WHERE ${w.sql} ORDER BY e.expense_date DESC, e.id DESC LIMIT ? OFFSET ?`, [...w.args, limit, offset]);
  res.json({ data: rows.map(shapeExpense), meta: { page, pageSize, total: Number(agg.total), sum: String(agg.sum) } });
}));

// Summary for the chosen range (defaults to the last 6 months). Sums are exact DECIMAL maths in the database.
router.get('/finance/expenses/summary', asyncHandler(async (req, res) => {
  const f = expenseFilter.pick({ from: true, to: true }).parse(req.query);
  const from = f.from || `${dayShift(-182).slice(0, 7)}-01`;
  const to = f.to || todayUTC();
  const base = 'FROM expenses e JOIN expense_categories c ON c.id = e.category_id WHERE e.user_id = ? AND e.expense_date BETWEEN ? AND ?';
  const args = [req.user.id, from, to];
  const [[tot]] = await pool.query(`SELECT COUNT(*) AS count, COALESCE(SUM(e.amount), 0) AS total ${base}`, args);
  const [byCat] = await pool.query(`SELECT c.id AS categoryId, c.name, SUM(e.amount) AS total, COUNT(*) AS count ${base} GROUP BY c.id, c.name ORDER BY total DESC, c.name`, args);
  const [byMonth] = await pool.query(`SELECT DATE_FORMAT(e.expense_date, '%Y-%m') AS month, SUM(e.amount) AS total, COUNT(*) AS count ${base} GROUP BY month ORDER BY month`, args);
  const grand = toCents(String(tot.total));
  res.json({
    data: {
      from, to, total: String(tot.total), count: Number(tot.count),
      byCategory: byCat.map((r) => ({ categoryId: r.categoryId, name: r.name, total: String(r.total), count: Number(r.count), sharePercent: grand ? Math.round((toCents(String(r.total)) * 1000) / grand) / 10 : 0 })),
      byMonth: byMonth.map((r) => ({ month: r.month, total: String(r.total), count: Number(r.count) })),
    },
  });
}));

router.post('/finance/expenses', asyncHandler(async (req, res) => {
  const b = createExpense.parse(req.body);
  assertExpenseDate(b.expenseDate);
  await assertUsableCategory(req.user.id, b.categoryId);
  const [r] = await pool.query('INSERT INTO expenses (user_id, category_id, amount, currency, expense_date, description) VALUES (?, ?, ?, ?, ?, ?)',
    [req.user.id, b.categoryId, b.amount, 'USD', b.expenseDate, b.description || null]);
  await audit({ actorUserId: req.user.id, action: 'EXPENSE_CREATED', entityType: 'expense', entityId: r.insertId, metadata: { amount: b.amount } });
  const [[row]] = await pool.query(`${EXPENSE_SELECT} WHERE e.id = ?`, [r.insertId]);
  res.status(201).json({ data: { expense: shapeExpense(row) } });
}));

// Someone else's expense is indistinguishable from a missing one (404).
router.patch('/finance/expenses/:id', asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  const b = updateExpense.parse(req.body);
  const [[own]] = await pool.query('SELECT id FROM expenses WHERE id = ? AND user_id = ?', [id, req.user.id]);
  if (!own) throw notFound('Expense not found.');
  if (b.expenseDate) assertExpenseDate(b.expenseDate);
  if (b.categoryId) await assertUsableCategory(req.user.id, b.categoryId);
  const map = { categoryId: 'category_id', amount: 'amount', expenseDate: 'expense_date', description: 'description' };
  const sets = []; const vals = [];
  for (const [k, col] of Object.entries(map)) if (b[k] !== undefined) { sets.push(`${col} = ?`); vals.push(k === 'description' ? b[k] || null : b[k]); }
  await pool.query(`UPDATE expenses SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`, [...vals, id, req.user.id]);
  await audit({ actorUserId: req.user.id, action: 'EXPENSE_UPDATED', entityType: 'expense', entityId: id, metadata: { changed: Object.keys(b) } });
  const [[row]] = await pool.query(`${EXPENSE_SELECT} WHERE e.id = ?`, [id]);
  res.json({ data: { expense: shapeExpense(row) } });
}));

router.delete('/finance/expenses/:id', asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  const [r] = await pool.query('DELETE FROM expenses WHERE id = ? AND user_id = ?', [id, req.user.id]);
  if (!r.affectedRows) throw notFound('Expense not found.');
  await audit({ actorUserId: req.user.id, action: 'EXPENSE_DELETED', entityType: 'expense', entityId: id });
  res.json({ data: { ok: true } });
}));

// ======================= wallet and transactions =======================
const TXN_SELECT = `SELECT t.id, t.reference, t.type, t.amount, t.status, t.description, t.created_at, le.direction, cu.name AS counterparty_name
  FROM demo_transactions t
  JOIN ledger_entries le ON le.transaction_id = t.id
  LEFT JOIN wallets cw ON cw.id = t.counterparty_wallet_id
  LEFT JOIN users cu ON cu.id = cw.user_id`;

const shapeTxn = (t) => ({
  id: t.id, reference: t.reference, type: t.type, status: t.status, amount: t.amount,
  direction: t.direction === 'CREDIT' ? 'IN' : 'OUT', // money in to / out of YOUR wallet
  description: t.description, counterparty: t.counterparty_name || null, createdAt: t.created_at,
});

async function ownWallet(userId, conn = pool) {
  const [[w]] = await conn.query('SELECT id, user_id, balance, currency, demo_only FROM wallets WHERE user_id = ?', [userId]);
  if (!w) throw notFound('Wallet not found.');
  return w;
}
const shapeWallet = (w) => ({ balance: w.balance, currency: w.currency, demoOnly: true, notice: rules.FINANCE_NOTICE, limits: { perTransaction: fromCents(rules.MOVE_MAX_CENTS), maxBalance: fromCents(rules.WALLET_MAX_CENTS) } });

router.get('/finance/wallet', asyncHandler(async (req, res) => res.json({ data: shapeWallet(await ownWallet(req.user.id)) })));

router.get('/finance/overview', asyncHandler(async (req, res) => {
  const wallet = await ownWallet(req.user.id);
  const from = `${todayUTC().slice(0, 7)}-01`; const to = todayUTC();
  const args = [req.user.id, from, to];
  const [[m]] = await pool.query('SELECT COUNT(*) AS count, COALESCE(SUM(amount), 0) AS total FROM expenses WHERE user_id = ? AND expense_date BETWEEN ? AND ?', args);
  const [top] = await pool.query(
    `SELECT c.name, SUM(e.amount) AS total FROM expenses e JOIN expense_categories c ON c.id = e.category_id
      WHERE e.user_id = ? AND e.expense_date BETWEEN ? AND ? GROUP BY c.id, c.name ORDER BY total DESC LIMIT 5`, args);
  const [recent] = await pool.query(`${TXN_SELECT} WHERE t.wallet_id = ? ORDER BY t.created_at DESC, t.id DESC LIMIT 5`, [wallet.id]);
  res.json({ data: { wallet: shapeWallet(wallet), month: { from, to, count: Number(m.count), total: String(m.total) }, topCategories: top.map((r) => ({ name: r.name, total: String(r.total) })), recent: recent.map(shapeTxn) } });
}));

const txnFilter = z.object({
  type: z.enum(['CREDIT', 'DEBIT', 'TRANSFER_IN', 'TRANSFER_OUT', 'REVERSAL']).optional(),
  status: z.enum(['PENDING', 'DEMO_COMPLETED', 'FAILED', 'REVERSED']).optional(),
  from: dateSchema.optional(), to: dateSchema.optional(),
});

router.get('/finance/transactions', asyncHandler(async (req, res) => {
  const f = txnFilter.parse(req.query);
  const { page, pageSize, limit, offset } = paginate(req.query);
  const wallet = await ownWallet(req.user.id);
  const where = ['t.wallet_id = ?']; const args = [wallet.id];
  if (f.type) { where.push('t.type = ?'); args.push(f.type); }
  if (f.status) { where.push('t.status = ?'); args.push(f.status); }
  if (f.from) { where.push('t.created_at >= ?'); args.push(`${f.from} 00:00:00`); }
  if (f.to) { where.push('t.created_at < DATE_ADD(?, INTERVAL 1 DAY)'); args.push(f.to); }
  const w = where.join(' AND ');
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM demo_transactions t WHERE ${w}`, args);
  const [rows] = await pool.query(`${TXN_SELECT} WHERE ${w} ORDER BY t.created_at DESC, t.id DESC LIMIT ? OFFSET ?`, [...args, limit, offset]);
  res.json({ data: rows.map(shapeTxn), meta: { page, pageSize, total: Number(total), notice: rules.FINANCE_NOTICE } });
}));

const moveAmount = z.object({ amount: positiveMoney }).strict();
const overLimit = (cents) => cents > rules.MOVE_MAX_CENTS && validation('amount', `The limit is ${fromCents(rules.MOVE_MAX_CENTS)} per transaction.`);

async function singleMove(req, endpoint, { type, direction, description, auditAction }) {
  const { amount } = moveAmount.parse(req.body);
  const cents = toCents(amount);
  const over = overLimit(cents); if (over) throw over;
  return runIdempotent(req, endpoint, () => withTransaction(async (conn) => {
    const wallet = (await lockWallets(conn, [(await ownWallet(req.user.id, conn)).id])).values().next().value;
    if (direction === 'DEBIT' && toCents(wallet.balance) < cents) throw insufficient(wallet.balance);
    const t = await postEntry(conn, { wallet, type, direction, cents, description });
    await audit({ actorUserId: req.user.id, action: auditAction, entityType: 'demo_transaction', entityId: t.id, metadata: { reference: t.reference, amount, simulated: true } }, conn);
    const [[row]] = await conn.query(`${TXN_SELECT} WHERE t.id = ?`, [t.id]);
    return { status: 201, body: { data: { transaction: shapeTxn(row), wallet: shapeWallet(wallet), notice: rules.FINANCE_NOTICE } } };
  }));
}

const send = (res, out) => { if (out.replayed) res.set('Idempotent-Replayed', 'true'); res.status(out.status).json(out.body); };

router.post('/finance/wallet/top-up', asyncHandler(async (req, res) =>
  send(res, await singleMove(req, 'wallet-top-up', { type: 'CREDIT', direction: 'CREDIT', description: 'Simulated top-up', auditAction: 'DEMO_TOPUP' }))));

router.post('/finance/wallet/withdraw', asyncHandler(async (req, res) =>
  send(res, await singleMove(req, 'wallet-withdraw', { type: 'DEBIT', direction: 'DEBIT', description: 'Simulated withdrawal', auditAction: 'DEMO_WITHDRAWAL' }))));

const transferSchema = z.object({ toEmail: email, amount: positiveMoney, note: z.string().trim().max(100).optional() }).strict();

// Rate-limited like auth endpoints: this is the one place a signed-in user can probe whether an email has an account.
router.post('/finance/transfers', authLimiter, asyncHandler(async (req, res) => {
  const b = transferSchema.parse(req.body);
  const cents = toCents(b.amount);
  const over = overLimit(cents); if (over) throw over;
  if (b.toEmail === req.user.email) throw validation('toEmail', 'You can’t transfer to yourself.');

  const out = await runIdempotent(req, 'transfer', async () => {
    const [[to]] = await pool.query("SELECT u.id, u.name, w.id AS wallet_id FROM users u JOIN wallets w ON w.user_id = u.id WHERE u.email = ? AND u.status = 'ACTIVE'", [b.toEmail]);
    if (!to) throw validation('toEmail', 'We couldn’t find an active account with that email.');
    const mine = await ownWallet(req.user.id);

    return withTransaction(async (conn) => {
      const wallets = await lockWallets(conn, [mine.id, to.wallet_id]); // id-ordered locks: A->B and B->A can't deadlock
      const from = wallets.get(mine.id); const dest = wallets.get(to.wallet_id);
      if (toCents(from.balance) < cents) throw insufficient(from.balance);
      const note = b.note || 'Simulated transfer';
      const outTx = await postEntry(conn, { wallet: from, type: 'TRANSFER_OUT', direction: 'DEBIT', cents, description: note, counterpartyWalletId: dest.id });
      const inTx = await postEntry(conn, { wallet: dest, type: 'TRANSFER_IN', direction: 'CREDIT', cents, description: note, counterpartyWalletId: from.id, relatedTransactionId: outTx.id });
      await conn.query('UPDATE demo_transactions SET related_transaction_id = ? WHERE id = ?', [inTx.id, outTx.id]); // the two legs point at each other
      await audit({ actorUserId: req.user.id, action: 'DEMO_TRANSFER', entityType: 'demo_transaction', entityId: outTx.id, metadata: { reference: outTx.reference, amount: b.amount, toUserId: to.id, simulated: true } }, conn);
      await notify(to.id, { type: 'TRANSFER_RECEIVED', title: `You received ${b.amount} (simulated)`, body: `From ${req.user.name}. Reference ${inTx.reference}. No real money moved.`, relatedType: 'demo_transaction', relatedId: inTx.id }, conn);
      const [[row]] = await conn.query(`${TXN_SELECT} WHERE t.id = ?`, [outTx.id]);
      return { status: 201, body: { data: { transaction: shapeTxn(row), wallet: shapeWallet(from), notice: rules.FINANCE_NOTICE } } };
    });
  });
  send(res, out);
}));

module.exports = router;
