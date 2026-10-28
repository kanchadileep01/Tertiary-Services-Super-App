const express = require('express');
const { z } = require('zod');
const { pool, withTransaction } = require('../../config/db');
const asyncHandler = require('../../utils/asyncHandler');
const { AppError, notFound, conflict } = require('../../utils/errors');
const { paginate } = require('../../utils/pagination');
const { toCents, fromCents, moneySchema } = require('../../utils/money');
const { likeContains } = require('../../utils/sql');
const { generateReference } = require('../../utils/reference');
const { requireAuth } = require('../../middleware/auth');
const { audit } = require('../../services/audit');
const { notify } = require('../../services/notifications');
const { runIdempotent } = require('../../services/idempotency');
const { cancelOrderTx } = require('../../services/orders');
const rules = require('../../services/rules');

const router = express.Router();
// Mounted at the API root; the guard covers only this module's own prefixes.
router.use(['/categories', '/products', '/cart', '/orders'], requireAuth);

const idParam = (v) => z.coerce.number().int().positive().parse(v);
const parseJson = (v) => (typeof v === 'string' ? JSON.parse(v) : v); // MySQL returns JSON columns as objects, MariaDB as text

// ---------- catalogue ----------
const shapeProduct = (p) => ({
  id: p.id, sku: p.sku, name: p.name, description: p.description, price: p.price,
  category: { id: p.category_id, name: p.category_name },
  inStock: p.stock_quantity > 0,
  stockLeft: p.stock_quantity > 0 && p.stock_quantity <= rules.LOW_STOCK_THRESHOLD ? p.stock_quantity : null, // only reveal exact stock when it's low
});

router.get('/categories', asyncHandler(async (_req, res) => {
  const [rows] = await pool.query(
    `SELECT c.id, c.name, COUNT(p.id) AS productCount FROM categories c
       LEFT JOIN products p ON p.category_id = c.id AND p.status = 'ACTIVE' GROUP BY c.id ORDER BY c.name`);
  res.json({ data: rows.map((c) => ({ ...c, productCount: Number(c.productCount) })) });
}));

const SORTS = { name: 'p.name ASC, p.id', price_asc: 'p.price ASC, p.id', price_desc: 'p.price DESC, p.id', newest: 'p.id DESC' }; // whitelist: never interpolate user text
const productQuery = z.object({
  q: z.string().trim().max(100).optional(),
  category: z.coerce.number().int().positive().optional(),
  minPrice: z.coerce.number().min(0).max(1e7).optional(), maxPrice: z.coerce.number().min(0).max(1e7).optional(),
  inStock: z.enum(['true', 'false']).optional(),
  sort: z.enum(['name', 'price_asc', 'price_desc', 'newest']).default('name'),
});

// FR-RET-01 / FR-SEARCH-01: only ACTIVE products are visible to customers.
router.get('/products', asyncHandler(async (req, res) => {
  const f = productQuery.parse(req.query);
  const { page, pageSize, limit, offset } = paginate(req.query);
  const where = ["p.status = 'ACTIVE'"]; const args = [];
  if (f.q) { where.push('(p.name LIKE ? OR p.description LIKE ? OR p.sku LIKE ?)'); const l = likeContains(f.q); args.push(l, l, l); }
  if (f.category) { where.push('p.category_id = ?'); args.push(f.category); }
  if (f.minPrice != null) { where.push('p.price >= ?'); args.push(f.minPrice); }
  if (f.maxPrice != null) { where.push('p.price <= ?'); args.push(f.maxPrice); }
  if (f.inStock === 'true') where.push('p.stock_quantity > 0');
  const from = `FROM products p JOIN categories c ON c.id = p.category_id WHERE ${where.join(' AND ')}`;
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total ${from}`, args);
  const [rows] = await pool.query(`SELECT p.*, c.name AS category_name ${from} ORDER BY ${SORTS[f.sort]} LIMIT ? OFFSET ?`, [...args, limit, offset]);
  res.json({ data: rows.map(shapeProduct), meta: { page, pageSize, total: Number(total) } });
}));

router.get('/products/:id', asyncHandler(async (req, res) => {
  const [[p]] = await pool.query("SELECT p.*, c.name AS category_name FROM products p JOIN categories c ON c.id = p.category_id WHERE p.id = ? AND p.status = 'ACTIVE'", [idParam(req.params.id)]);
  if (!p) throw notFound('Product not found.');
  res.json({ data: { ...shapeProduct(p), maxPerOrder: rules.MAX_QTY_PER_LINE } });
}));

// ---------- cart ----------
async function getOrCreateCart(conn, userId) {
  await conn.query('INSERT IGNORE INTO carts (user_id) VALUES (?)', [userId]);
  const [[c]] = await conn.query('SELECT id FROM carts WHERE user_id = ?', [userId]);
  return c.id;
}

/** The cart is always priced from CURRENT product prices; nothing is snapshotted until checkout. */
async function loadCart(userId, conn = pool) {
  const [rows] = await conn.query(
    `SELECT ci.product_id, ci.quantity, p.name, p.sku, p.price, p.stock_quantity, p.status
       FROM cart_items ci JOIN carts c ON c.id = ci.cart_id JOIN products p ON p.id = ci.product_id
      WHERE c.user_id = ? ORDER BY ci.id`, [userId]);
  let subtotal = 0;
  const items = rows.map((r) => {
    const line = toCents(r.price) * r.quantity;
    subtotal += line;
    const issue = r.status !== 'ACTIVE' ? 'UNAVAILABLE' : r.quantity > r.stock_quantity ? 'INSUFFICIENT_STOCK' : null;
    return { productId: r.product_id, name: r.name, sku: r.sku, unitPrice: r.price, quantity: r.quantity, lineTotal: fromCents(line), issue, stockLeft: r.status === 'ACTIVE' ? r.stock_quantity : 0 };
  });
  const t = rules.computeTotals(subtotal);
  return {
    items, itemCount: items.reduce((n, i) => n + i.quantity, 0),
    totals: { subtotal: fromCents(t.subtotal), tax: fromCents(t.tax), shipping: fromCents(t.shipping), total: fromCents(t.total) },
    canCheckout: items.length > 0 && items.every((i) => !i.issue),
    pricing: { taxRatePercent: rules.TAX_RATE_BPS / 100, shipping: fromCents(rules.SHIPPING_CENTS), freeShippingOver: fromCents(rules.FREE_SHIPPING_OVER_CENTS) },
  };
}

router.get('/cart', asyncHandler(async (req, res) => res.json({ data: await loadCart(req.user.id) })));

const qtySchema = z.coerce.number().int().min(1).max(rules.MAX_QTY_PER_LINE);

/** Validate a desired line quantity against the product's live state. Soft check: checkout re-checks under lock. */
function assertCanHold(p, wanted) {
  if (!p || p.status !== 'ACTIVE') throw conflict('That product is no longer available.');
  if (wanted > p.stock_quantity) {
    throw conflict(p.stock_quantity > 0 ? `Only ${p.stock_quantity} in stock.` : 'Sorry, that product is out of stock.', { available: p.stock_quantity });
  }
}

router.post('/cart/items', asyncHandler(async (req, res) => {
  const b = z.object({ productId: z.coerce.number().int().positive(), quantity: qtySchema.default(1) }).strict().parse(req.body);
  await withTransaction(async (conn) => {
    const cartId = await getOrCreateCart(conn, req.user.id);
    const [[p]] = await conn.query('SELECT id, status, stock_quantity FROM products WHERE id = ?', [b.productId]);
    if (!p) throw notFound('Product not found.');
    const [[existing]] = await conn.query('SELECT quantity FROM cart_items WHERE cart_id = ? AND product_id = ? FOR UPDATE', [cartId, b.productId]);
    const wanted = (existing ? existing.quantity : 0) + b.quantity;
    if (wanted > rules.MAX_QTY_PER_LINE) throw conflict(`You can buy up to ${rules.MAX_QTY_PER_LINE} of one item per order.`);
    assertCanHold(p, wanted);
    await conn.query('INSERT INTO cart_items (cart_id, product_id, quantity) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE quantity = VALUES(quantity)', [cartId, b.productId, wanted]);
  });
  res.status(201).json({ data: await loadCart(req.user.id) });
}));

router.patch('/cart/items/:productId', asyncHandler(async (req, res) => {
  const productId = idParam(req.params.productId);
  const { quantity } = z.object({ quantity: qtySchema }).strict().parse(req.body);
  await withTransaction(async (conn) => {
    const cartId = await getOrCreateCart(conn, req.user.id);
    const [[line]] = await conn.query('SELECT id FROM cart_items WHERE cart_id = ? AND product_id = ? FOR UPDATE', [cartId, productId]);
    if (!line) throw notFound('That item isn’t in your cart.');
    const [[p]] = await conn.query('SELECT id, status, stock_quantity FROM products WHERE id = ?', [productId]);
    assertCanHold(p, quantity);
    await conn.query('UPDATE cart_items SET quantity = ? WHERE id = ?', [quantity, line.id]);
  });
  res.json({ data: await loadCart(req.user.id) });
}));

router.delete('/cart/items/:productId', asyncHandler(async (req, res) => {
  await pool.query('DELETE ci FROM cart_items ci JOIN carts c ON c.id = ci.cart_id WHERE c.user_id = ? AND ci.product_id = ?', [req.user.id, idParam(req.params.productId)]);
  res.json({ data: await loadCart(req.user.id) });
}));

router.delete('/cart', asyncHandler(async (req, res) => {
  await pool.query('DELETE ci FROM cart_items ci JOIN carts c ON c.id = ci.cart_id WHERE c.user_id = ?', [req.user.id]);
  res.json({ data: await loadCart(req.user.id) });
}));

// ---------- orders ----------
const addressSchema = z.object({
  fullName: z.string().trim().min(2, 'Enter the recipient’s name.').max(120),
  line1: z.string().trim().min(3, 'Enter a street address.').max(200),
  line2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(2, 'Enter a city.').max(100),
  region: z.string().trim().max(100).optional(),
  postalCode: z.string().trim().min(3, 'Enter a postal code.').max(20),
  country: z.string().trim().min(2, 'Enter a country.').max(60),
  phone: z.string().trim().regex(/^[+\d][\d\s-]{5,28}$/, 'Enter a valid phone number.').optional(),
}).strict();
const checkoutSchema = z.object({ address: addressSchema, expectedTotal: moneySchema.optional() }).strict();

const shapeOrder = (o, items) => ({
  id: o.id, reference: o.reference, status: o.status,
  subtotal: o.subtotal, tax: o.tax, shipping: o.shipping, total: o.total,
  paymentMode: o.payment_mode, demoPaymentStatus: o.demo_payment_status,
  address: o.address_snapshot ? parseJson(o.address_snapshot) : null,
  createdAt: o.created_at, cancelledAt: o.cancelled_at,
  canCancel: rules.canCancelOrder(o.status),
  ...(items ? { items: items.map((i) => ({ productId: i.product_id, name: i.product_name_snapshot, sku: i.sku_snapshot, unitPrice: i.unit_price_snapshot, quantity: i.quantity, lineTotal: i.line_total })) } : {}),
  ...(o.item_count != null ? { itemCount: Number(o.item_count) } : {}),
});

async function placeOrder(user, input) {
  return withTransaction(async (conn) => {
    const [[cart]] = await conn.query('SELECT id FROM carts WHERE user_id = ? FOR UPDATE', [user.id]);
    const [lines] = cart ? await conn.query('SELECT product_id, quantity FROM cart_items WHERE cart_id = ? ORDER BY product_id', [cart.id]) : [[]];
    if (!lines.length) throw conflict('Your cart is empty.');

    // Lock every product in ID ORDER: two shoppers with overlapping carts can never deadlock, and nobody can oversell.
    const [prods] = await conn.query('SELECT id, sku, name, price, stock_quantity, status FROM products WHERE id IN (?) ORDER BY id FOR UPDATE', [lines.map((l) => l.product_id)]);
    const byId = new Map(prods.map((p) => [p.id, p]));
    const problems = [];
    for (const l of lines) {
      const p = byId.get(l.product_id);
      if (!p || p.status !== 'ACTIVE') problems.push({ productId: l.product_id, name: p ? p.name : 'Unknown item', reason: 'UNAVAILABLE' });
      else if (l.quantity > p.stock_quantity) problems.push({ productId: p.id, name: p.name, reason: 'INSUFFICIENT_STOCK', available: p.stock_quantity });
    }
    if (problems.length) throw new AppError(409, 'CART_CHANGED', 'Some items in your cart are no longer available in the quantity you chose. Nothing was ordered.', { items: problems });

    let subtotal = 0;
    const orderLines = lines.map((l) => { const p = byId.get(l.product_id); const line = toCents(p.price) * l.quantity; subtotal += line; return { p, qty: l.quantity, line }; });
    const t = rules.computeTotals(subtotal);
    if (input.expectedTotal && toCents(input.expectedTotal) !== t.total) {
      throw new AppError(409, 'PRICE_CHANGED', `The total changed to ${fromCents(t.total)} since you last viewed your cart. Please review it and try again.`, { total: fromCents(t.total) });
    }

    for (const { p, qty } of orderLines) { // atomic guard on top of the lock
      const [u] = await conn.query('UPDATE products SET stock_quantity = stock_quantity - ? WHERE id = ? AND stock_quantity >= ?', [qty, p.id, qty]);
      if (!u.affectedRows) throw conflict(`Sorry, ${p.name} just sold out. Nothing was ordered.`);
    }

    let orderId; let reference;
    for (let attempt = 0; attempt < 3; attempt++) {
      reference = generateReference('order');
      try {
        const [r] = await conn.query(
          `INSERT INTO orders (reference, user_id, status, subtotal, tax, shipping, total, payment_mode, demo_payment_status, address_snapshot)
           VALUES (?, ?, 'PLACED', ?, ?, ?, ?, 'SIMULATED', 'DEMO_PAID', ?)`,
          [reference, user.id, fromCents(t.subtotal), fromCents(t.tax), fromCents(t.shipping), fromCents(t.total), JSON.stringify(input.address)]);
        orderId = r.insertId; break;
      } catch (err) { if (err.code !== 'ER_DUP_ENTRY' || attempt === 2) throw err; }
    }
    for (const { p, qty, line } of orderLines) { // snapshots: later edits to the product never rewrite this order
      await conn.query(
        'INSERT INTO order_items (order_id, product_id, product_name_snapshot, sku_snapshot, unit_price_snapshot, quantity, line_total) VALUES (?,?,?,?,?,?,?)',
        [orderId, p.id, p.name, p.sku, p.price, qty, fromCents(line)]);
    }
    await conn.query('DELETE FROM cart_items WHERE cart_id = ?', [cart.id]);
    // Deliberately NOT logging the address: personal data stays out of the audit trail.
    await audit({ actorUserId: user.id, action: 'ORDER_PLACED', entityType: 'order', entityId: orderId, metadata: { reference, itemCount: lines.length, total: fromCents(t.total) } }, conn);
    await notify(user.id, { type: 'ORDER_PLACED', title: `Order ${reference} placed`, body: `Total ${fromCents(t.total)} (simulated payment).`, relatedType: 'order', relatedId: orderId }, conn);
    return orderId;
  });
}

async function loadOrder(id, userId, conn = pool) {
  const [[o]] = await conn.query('SELECT * FROM orders WHERE id = ? AND user_id = ?', [id, userId]);
  if (!o) return null;
  const [items] = await conn.query('SELECT * FROM order_items WHERE order_id = ? ORDER BY id', [id]);
  return shapeOrder(o, items);
}

router.post('/orders', asyncHandler(async (req, res) => {
  const input = checkoutSchema.parse(req.body);
  const out = await runIdempotent(req, 'order', async () => {
    const id = await placeOrder(req.user, input);
    return { status: 201, body: { data: { order: await loadOrder(id, req.user.id), policy: rules.ORDER_POLICY_TEXT } } };
  });
  if (out.replayed) res.set('Idempotent-Replayed', 'true');
  res.status(out.status).json(out.body);
}));

router.get('/orders', asyncHandler(async (req, res) => {
  const { page, pageSize, limit, offset } = paginate(req.query);
  const [[{ total }]] = await pool.query('SELECT COUNT(*) AS total FROM orders WHERE user_id = ?', [req.user.id]);
  const [rows] = await pool.query(
    `SELECT o.*, (SELECT COALESCE(SUM(quantity), 0) FROM order_items WHERE order_id = o.id) AS item_count
       FROM orders o WHERE o.user_id = ? ORDER BY o.created_at DESC, o.id DESC LIMIT ? OFFSET ?`, [req.user.id, limit, offset]);
  res.json({ data: rows.map((o) => shapeOrder(o)), meta: { page, pageSize, total: Number(total), policy: rules.ORDER_POLICY_TEXT } });
}));

// A customer can only load their own order; someone else's id is indistinguishable from a missing one.
router.get('/orders/:id', asyncHandler(async (req, res) => {
  const o = await loadOrder(idParam(req.params.id), req.user.id);
  if (!o) throw notFound('Order not found.');
  res.json({ data: { order: o, policy: rules.ORDER_POLICY_TEXT } });
}));

router.patch('/orders/:id/cancel', asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  await withTransaction(async (conn) => {
    const [[o]] = await conn.query('SELECT id, reference, status, user_id FROM orders WHERE id = ? AND user_id = ? FOR UPDATE', [id, req.user.id]);
    if (!o) throw notFound('Order not found.');
    if (o.status === 'CANCELLED') throw conflict('This order is already cancelled.');
    if (!rules.canCancelOrder(o.status)) throw conflict(`It’s too late to cancel: this order is ${o.status.toLowerCase()}. ${rules.ORDER_POLICY_TEXT}`);
    await cancelOrderTx(conn, o, { actorUserId: req.user.id, by: 'customer' });
  });
  res.json({ data: { order: await loadOrder(id, req.user.id) } });
}));

module.exports = router;
