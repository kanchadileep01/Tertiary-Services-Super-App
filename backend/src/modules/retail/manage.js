const express = require('express');
const { z } = require('zod');
const { pool, withTransaction } = require('../../config/db');
const asyncHandler = require('../../utils/asyncHandler');
const { notFound, conflict } = require('../../utils/errors');
const { paginate } = require('../../utils/pagination');
const { moneySchema } = require('../../utils/money');
const { likeContains } = require('../../utils/sql');
const { requireAuth, requireRole } = require('../../middleware/auth');
const { audit } = require('../../services/audit');
const { notify } = require('../../services/notifications');
const { cancelOrderTx } = require('../../services/orders');
const rules = require('../../services/rules');

// Mounted at /admin. The store is a single catalogue, so any retail_operator (or admin) manages all products and orders.
const router = express.Router();
const guard = [requireAuth, requireRole('admin', 'retail_operator')];
const idParam = (v) => z.coerce.number().int().positive().parse(v);
const parseJson = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
const nonEmpty = (v) => Object.keys(v).length > 0;

// ---------- categories ----------
router.post('/categories', guard, asyncHandler(async (req, res) => {
  const { name } = z.object({ name: z.string().trim().min(2).max(80) }).strict().parse(req.body);
  try {
    const [r] = await pool.query('INSERT INTO categories (name) VALUES (?)', [name]);
    await audit({ actorUserId: req.user.id, action: 'CATEGORY_CREATED', entityType: 'category', entityId: r.insertId, metadata: { name } });
    res.status(201).json({ data: { id: r.insertId } });
  } catch (err) { if (err.code === 'ER_DUP_ENTRY') throw conflict('A category with that name already exists.'); throw err; }
}));

// ---------- products ----------
const productBase = {
  name: z.string().trim().min(2).max(200),
  description: z.string().trim().max(4000).nullable().optional(),
  categoryId: z.coerce.number().int().positive(),
  price: moneySchema,
  status: z.enum(['ACTIVE', 'INACTIVE']),
};
const createProduct = z.object({
  ...productBase, status: productBase.status.optional(),
  sku: z.string().trim().min(2).max(50).regex(/^[A-Za-z0-9._-]+$/, 'Use letters, numbers, dots, dashes or underscores.'),
  stockQuantity: z.coerce.number().int().min(0).max(1000000).default(0),
}).strict();
const updateProduct = z.object(productBase).partial().strict().refine(nonEmpty, 'Provide at least one field to update.');

async function assertCategory(conn, id) {
  const [[c]] = await conn.query('SELECT id FROM categories WHERE id = ?', [id]);
  if (!c) throw conflict('That category doesn’t exist.');
}

router.get('/products', guard, asyncHandler(async (req, res) => {
  const { page, pageSize, limit, offset } = paginate(req.query);
  const f = z.object({ q: z.string().trim().max(100).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional(), lowStock: z.enum(['true']).optional(), category: z.coerce.number().int().positive().optional() }).parse(req.query);
  const where = ['1=1']; const args = [];
  if (f.q) { where.push('(p.name LIKE ? OR p.sku LIKE ?)'); args.push(likeContains(f.q), likeContains(f.q)); }
  if (f.status) { where.push('p.status = ?'); args.push(f.status); }
  if (f.category) { where.push('p.category_id = ?'); args.push(f.category); }
  if (f.lowStock) { where.push('p.stock_quantity <= ?'); args.push(rules.LOW_STOCK_THRESHOLD); }
  const from = `FROM products p JOIN categories c ON c.id = p.category_id WHERE ${where.join(' AND ')}`;
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total ${from}`, args);
  const [rows] = await pool.query(
    `SELECT p.id, p.sku, p.name, p.description, p.price, p.stock_quantity AS stock, p.status, p.category_id AS categoryId, c.name AS categoryName ${from} ORDER BY p.name, p.id LIMIT ? OFFSET ?`, [...args, limit, offset]);
  res.json({ data: rows.map((p) => ({ ...p, lowStock: p.stock <= rules.LOW_STOCK_THRESHOLD })), meta: { page, pageSize, total: Number(total), lowStockThreshold: rules.LOW_STOCK_THRESHOLD } });
}));

router.post('/products', guard, asyncHandler(async (req, res) => {
  const b = createProduct.parse(req.body);
  await assertCategory(pool, b.categoryId);
  try {
    const [r] = await pool.query('INSERT INTO products (category_id, sku, name, description, price, stock_quantity, status) VALUES (?,?,?,?,?,?,?)',
      [b.categoryId, b.sku, b.name, b.description || null, b.price, b.stockQuantity, b.status || 'ACTIVE']);
    await audit({ actorUserId: req.user.id, action: 'PRODUCT_CREATED', entityType: 'product', entityId: r.insertId, metadata: { sku: b.sku, price: b.price, stock: b.stockQuantity } });
    res.status(201).json({ data: { id: r.insertId } });
  } catch (err) { if (err.code === 'ER_DUP_ENTRY') throw conflict(`SKU ${b.sku} is already in use.`); throw err; }
}));

// Price/name edits never touch existing orders: those carry their own snapshots.
router.patch('/products/:id', guard, asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  const b = updateProduct.parse(req.body);
  if (b.categoryId) await assertCategory(pool, b.categoryId);
  const [[before]] = await pool.query('SELECT price, status FROM products WHERE id = ?', [id]);
  if (!before) throw notFound('Product not found.');
  const map = { name: 'name', description: 'description', categoryId: 'category_id', price: 'price', status: 'status' };
  const sets = []; const vals = [];
  for (const [k, col] of Object.entries(map)) if (b[k] !== undefined) { sets.push(`${col} = ?`); vals.push(b[k]); }
  await pool.query(`UPDATE products SET ${sets.join(', ')} WHERE id = ?`, [...vals, id]);
  await audit({ actorUserId: req.user.id, action: 'PRODUCT_UPDATED', entityType: 'product', entityId: id, metadata: { before: { price: before.price, status: before.status }, changed: Object.keys(b), ...(b.price ? { newPrice: b.price } : {}) } });
  res.json({ data: { ok: true } });
}));

// Stock is adjusted by a DELTA (never "set to N"), so a correction can't overwrite stock sold a moment earlier.
router.post('/products/:id/stock', guard, asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  const { delta, reason } = z.object({ delta: z.coerce.number().int().min(-1000000).max(1000000).refine((n) => n !== 0, 'Enter a non-zero amount.'), reason: z.string().trim().min(3, 'Give a short reason.').max(200) }).strict().parse(req.body);
  const result = await withTransaction(async (conn) => {
    const [[p]] = await conn.query('SELECT id, stock_quantity FROM products WHERE id = ? FOR UPDATE', [id]);
    if (!p) throw notFound('Product not found.');
    if (p.stock_quantity + delta < 0) throw conflict(`Stock can’t go below zero (currently ${p.stock_quantity}).`);
    await conn.query('UPDATE products SET stock_quantity = stock_quantity + ? WHERE id = ?', [delta, id]);
    await audit({ actorUserId: req.user.id, action: 'STOCK_ADJUSTED', entityType: 'product', entityId: id, metadata: { delta, reason, before: p.stock_quantity, after: p.stock_quantity + delta } }, conn);
    return p.stock_quantity + delta;
  });
  res.json({ data: { stock: result } });
}));

// ---------- orders ----------
const ORDER_FROM = 'FROM orders o JOIN users u ON u.id = o.user_id';

router.get('/orders', guard, asyncHandler(async (req, res) => {
  const { page, pageSize, limit, offset } = paginate(req.query);
  const f = z.object({ status: z.enum(Object.keys(rules.ORDER_TRANSITIONS)).optional(), q: z.string().trim().max(100).optional() }).parse(req.query);
  const where = ['1=1']; const args = [];
  if (f.status) { where.push('o.status = ?'); args.push(f.status); }
  if (f.q) { where.push('(o.reference LIKE ? OR u.name LIKE ?)'); args.push(likeContains(f.q), likeContains(f.q)); }
  const w = where.join(' AND ');
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total ${ORDER_FROM} WHERE ${w}`, args);
  const [rows] = await pool.query(
    `SELECT o.id, o.reference, o.status, o.total, o.demo_payment_status, o.created_at, u.name AS customer_name,
            (SELECT COALESCE(SUM(quantity), 0) FROM order_items WHERE order_id = o.id) AS item_count
       ${ORDER_FROM} WHERE ${w} ORDER BY o.created_at DESC, o.id DESC LIMIT ? OFFSET ?`, [...args, limit, offset]);
  res.json({
    data: rows.map((o) => ({ id: o.id, reference: o.reference, status: o.status, total: o.total, demoPaymentStatus: o.demo_payment_status, createdAt: o.created_at, customerName: o.customer_name, itemCount: Number(o.item_count), allowedStatuses: rules.ORDER_TRANSITIONS[o.status] })),
    meta: { page, pageSize, total: Number(total) },
  });
}));

// Fulfilment staff need the delivery address; it is only ever returned here and to the order's owner.
router.get('/orders/:id', guard, asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  const [[o]] = await pool.query(`SELECT o.*, u.name AS customer_name ${ORDER_FROM} WHERE o.id = ?`, [id]);
  if (!o) throw notFound('Order not found.');
  const [items] = await pool.query('SELECT * FROM order_items WHERE order_id = ? ORDER BY id', [id]);
  res.json({ data: {
    id: o.id, reference: o.reference, status: o.status, customerName: o.customer_name,
    subtotal: o.subtotal, tax: o.tax, shipping: o.shipping, total: o.total, demoPaymentStatus: o.demo_payment_status,
    address: o.address_snapshot ? parseJson(o.address_snapshot) : null, createdAt: o.created_at,
    items: items.map((i) => ({ name: i.product_name_snapshot, sku: i.sku_snapshot, unitPrice: i.unit_price_snapshot, quantity: i.quantity, lineTotal: i.line_total })),
  } });
}));

router.patch('/orders/:id/status', guard, asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  const { status } = z.object({ status: z.enum(['CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED']) }).strict().parse(req.body);
  await withTransaction(async (conn) => {
    const [[o]] = await conn.query('SELECT id, reference, status, user_id FROM orders WHERE id = ? FOR UPDATE', [id]);
    if (!o) throw notFound('Order not found.');
    if (!rules.canTransitionOrder(o.status, status)) throw conflict(`A ${o.status.toLowerCase()} order can’t be changed to ${status.toLowerCase()}.`);
    if (status === 'CANCELLED') return cancelOrderTx(conn, o, { actorUserId: req.user.id, by: 'operator' }); // restocks + notifies
    await conn.query('UPDATE orders SET status = ? WHERE id = ?', [status, id]);
    await audit({ actorUserId: req.user.id, action: 'ORDER_STATUS', entityType: 'order', entityId: id, metadata: { reference: o.reference, from: o.status, to: status, by: 'operator' } }, conn);
    return notify(o.user_id, { type: `ORDER_${status}`, title: `Order ${o.reference} ${status.toLowerCase()}`, relatedType: 'order', relatedId: id }, conn);
  });
  res.json({ data: { ok: true } });
}));

module.exports = router;
