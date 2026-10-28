const test = require('node:test');
const assert = require('node:assert');
const { pool, api, loginAs, makeUser } = require('./helpers');

test.after(async () => { await pool.end(); });

let customer, retail, admin, other;
const ADDR = { fullName: 'Casey Customer', line1: '12 Harbour Road', city: 'Campus City', postalCode: '12345', country: 'Wonderland' };

const pid = async (sku) => (await pool.query('SELECT id FROM products WHERE sku = ?', [sku]))[0][0].id;
const stock = async (sku) => Number((await pool.query('SELECT stock_quantity AS s FROM products WHERE sku = ?', [sku]))[0][0].s);
const addToCart = (a, sku, quantity = 1) => pid(sku).then((productId) => api(a, 'post', '/cart/items', { productId, quantity }));
const checkout = (a, body = {}, headers) => api(a, 'post', '/orders', { address: ADDR, ...body }, headers);
const clearCart = (a) => api(a, 'delete', '/cart');
const newProduct = async (sku, stockQty, price = '10.00') => {
  const [[c]] = await pool.query("SELECT id FROM categories WHERE name = 'Stationery'");
  const [r] = await pool.query('INSERT INTO products (category_id, sku, name, price, stock_quantity) VALUES (?,?,?,?,?)', [c.id, sku, `Test ${sku}`, price, stockQty]);
  return r.insertId;
};

test.before(async () => {
  customer = await loginAs('customer');
  admin = await loginAs('admin');
  retail = await loginAs('retail');
  other = await makeUser('other-shopper@example.com');
});

test('catalogue: only active products; search, category, price, stock filters and sorting', async () => {
  const all = await api(customer, 'get', '/products?pageSize=100');
  assert.strictEqual(all.status, 200);
  const skus = all.body.data.map((p) => p.sku);
  assert.ok(skus.includes('STN-001') && !skus.includes('HOM-099'));            // inactive hidden
  assert.strictEqual(all.body.data.find((p) => p.sku === 'STN-001').stockLeft, null); // plenty of stock: exact count not revealed
  assert.strictEqual(all.body.data.find((p) => p.sku === 'STN-003').stockLeft, 4);    // low stock: "only 4 left"
  assert.strictEqual(all.body.data.find((p) => p.sku === 'ELC-004').inStock, false);
  assert.deepStrictEqual((await api(customer, 'get', '/products?q=hoodie')).body.data.map((p) => p.sku), ['CWR-001']);
  assert.ok((await api(customer, 'get', '/products?inStock=true&pageSize=100')).body.data.every((p) => p.inStock));
  const cheap = await api(customer, 'get', '/products?maxPrice=9&pageSize=100');
  assert.ok(cheap.body.data.length > 0 && cheap.body.data.every((p) => Number(p.price) <= 9));
  const asc = (await api(customer, 'get', '/products?sort=price_asc&pageSize=100')).body.data.map((p) => Number(p.price));
  assert.deepStrictEqual(asc, [...asc].sort((a, b) => a - b));
  assert.strictEqual((await api(customer, 'get', '/products?sort=price;DROP TABLE users')).status, 422);   // sort is a whitelist
  const [[ec]] = await pool.query("SELECT id FROM categories WHERE name = 'Electronics'");
  assert.ok((await api(customer, 'get', `/products?category=${ec.id}`)).body.data.every((p) => p.category.name === 'Electronics'));
  assert.ok((await api(customer, 'get', '/categories')).body.data.find((c) => c.name === 'Electronics').productCount >= 4);
  assert.strictEqual((await api(customer, 'get', `/products/${await pid('HOM-099')}`)).status, 404);
  assert.strictEqual((await api(customer, 'get', `/products/${await pid('STN-001')}`)).body.data.maxPerOrder, 20);
});

test('catalogue and cart require login', async () => {
  const request = require('supertest'); const { app } = require('./helpers');
  for (const url of ['/products', '/cart', '/orders', '/categories']) assert.strictEqual((await request(app).get(`/api/v1${url}`)).status, 401, url);
});

test('cart: add, merge, update, remove; totals use integer-cent maths and the free-shipping rule', async () => {
  await clearCart(customer);
  let r = await addToCart(customer, 'STN-001', 2);                 // 2 x 6.50 = 13.00
  assert.strictEqual(r.status, 201);
  r = await addToCart(customer, 'STN-001', 1);                     // merges into one line: 3 x 6.50
  assert.strictEqual(r.body.data.items.length, 1);
  assert.strictEqual(r.body.data.items[0].quantity, 3);
  assert.strictEqual(r.body.data.items[0].lineTotal, '19.50');
  assert.deepStrictEqual(r.body.data.totals, { subtotal: '19.50', tax: '1.56', shipping: '5.00', total: '26.06' });
  assert.strictEqual(r.body.data.itemCount, 3);
  r = await addToCart(customer, 'CWR-001', 1);                     // + 35.00 = 54.50 subtotal -> free shipping
  assert.deepStrictEqual(r.body.data.totals, { subtotal: '54.50', tax: '4.36', shipping: '0.00', total: '58.86' });
  const p = await pid('STN-001');
  r = await api(customer, 'patch', `/cart/items/${p}`, { quantity: 1 });
  assert.strictEqual(r.body.data.items.find((i) => i.productId === p).quantity, 1);
  r = await api(customer, 'delete', `/cart/items/${p}`);
  assert.strictEqual(r.body.data.items.length, 1);
  assert.strictEqual((await api(customer, 'patch', `/cart/items/${p}`, { quantity: 1 })).status, 404);     // no longer in cart
  assert.strictEqual((await clearCart(customer)).body.data.items.length, 0);
});

test('cart: validation, stock and availability limits', async () => {
  await clearCart(customer);
  const lowId = await pid('STN-003');                              // 4 in stock
  assert.strictEqual((await addToCart(customer, 'STN-003', 5)).status, 409);
  assert.strictEqual((await addToCart(customer, 'STN-003', 3)).status, 201);
  const more = await addToCart(customer, 'STN-003', 2);            // 3 + 2 > 4
  assert.strictEqual(more.status, 409);
  assert.match(more.body.error.message, /Only 4 in stock/);
  assert.strictEqual((await addToCart(customer, 'ELC-004', 1)).status, 409);          // sold out
  assert.strictEqual((await addToCart(customer, 'HOM-099', 1)).status, 409);          // inactive
  const bad = [{ productId: lowId, quantity: 0 }, { productId: lowId, quantity: 21 }, { productId: lowId, quantity: 1.5 }, { productId: lowId, quantity: 1, price: '0.01' }, { quantity: 1 }];
  for (const b of bad) assert.strictEqual((await api(customer, 'post', '/cart/items', b)).status, 422, JSON.stringify(b));
  assert.strictEqual((await api(customer, 'post', '/cart/items', { productId: 999999, quantity: 1 })).status, 404);
  assert.strictEqual((await addToCart(customer, 'HOM-002', 20)).status, 201);
  assert.strictEqual((await addToCart(customer, 'HOM-002', 1)).status, 409);          // max 20 per line
  await clearCart(customer);
});

test('cart: each shopper has a private cart', async () => {
  await clearCart(customer); await clearCart(other.agent);
  await addToCart(customer, 'STN-004', 2);
  assert.strictEqual((await api(other.agent, 'get', '/cart')).body.data.items.length, 0);
  assert.strictEqual((await api(customer, 'get', '/cart')).body.data.items.length, 1);
  await clearCart(customer);
});

test('checkout: stock drops, cart empties, prices are snapshotted, payment is simulated', async () => {
  await clearCart(customer);
  const before = await stock('STN-002');
  await addToCart(customer, 'STN-002', 2);                          // 16.00
  await addToCart(customer, 'ELC-001', 1);                          // 9.99  -> 25.99 subtotal
  const cart = (await api(customer, 'get', '/cart')).body.data;
  assert.strictEqual(cart.totals.total, '33.07');                  // 25.99 + 2.08 tax + 5.00 shipping
  const res = await checkout(customer, { expectedTotal: cart.totals.total });
  assert.strictEqual(res.status, 201);
  const o = res.body.data.order;
  assert.match(o.reference, /^OR-[A-Z2-9]{8}$/);
  assert.strictEqual(o.status, 'PLACED');
  assert.deepStrictEqual([o.subtotal, o.tax, o.shipping, o.total], ['25.99', '2.08', '5.00', '33.07']);
  assert.strictEqual(o.paymentMode, 'SIMULATED');
  assert.strictEqual(o.demoPaymentStatus, 'DEMO_PAID');
  assert.strictEqual(o.items.length, 2);
  assert.strictEqual(o.address.fullName, 'Casey Customer');
  assert.strictEqual(await stock('STN-002'), before - 2);
  assert.strictEqual((await api(customer, 'get', '/cart')).body.data.items.length, 0);

  // Editing the product afterwards must not rewrite the order.
  await pool.query("UPDATE products SET price = '99.00', name = 'Renamed Pens' WHERE sku = 'STN-002'");
  const again = (await api(customer, 'get', `/orders/${o.id}`)).body.data.order;
  assert.strictEqual(again.total, '33.07');
  assert.ok(again.items.some((i) => i.name === 'Gel Pen Set (10)' && i.unitPrice === '8.00'));
  await pool.query("UPDATE products SET price = '8.00', name = 'Gel Pen Set (10)' WHERE sku = 'STN-002'");
});

test('checkout: validation, empty cart, stale total', async () => {
  await clearCart(customer);
  assert.strictEqual((await checkout(customer)).status, 409);                            // empty cart
  await addToCart(customer, 'STN-004', 1);
  for (const addr of [{ ...ADDR, fullName: '' }, { ...ADDR, postalCode: '1' }, { ...ADDR, phone: 'abc' }, { ...ADDR, role: 'admin' }]) {
    assert.strictEqual((await api(customer, 'post', '/orders', { address: addr })).status, 422, JSON.stringify(addr));
  }
  assert.strictEqual((await api(customer, 'post', '/orders', {})).status, 422);
  assert.strictEqual((await api(customer, 'post', '/orders', { address: ADDR, total: '0.01' })).status, 422);   // unknown key rejected
  const stale = await checkout(customer, { expectedTotal: '1.00' });
  assert.strictEqual(stale.status, 409);
  assert.strictEqual(stale.body.error.code, 'PRICE_CHANGED');
  assert.strictEqual((await api(customer, 'get', '/cart')).body.data.items.length, 1);   // nothing was consumed
  await clearCart(customer);
});

test('checkout is all-or-nothing: if ONE item is short, no stock is deducted for any item', async () => {
  await clearCart(customer);
  const a = await newProduct('AON-A', 10); const b = await newProduct('AON-B', 3);
  await api(customer, 'post', '/cart/items', { productId: a, quantity: 2 });
  await api(customer, 'post', '/cart/items', { productId: b, quantity: 3 });
  await pool.query('UPDATE products SET stock_quantity = 1 WHERE id = ?', [b]);          // someone else bought it meanwhile
  const res = await checkout(customer);
  assert.strictEqual(res.status, 409);
  assert.strictEqual(res.body.error.code, 'CART_CHANGED');
  assert.deepStrictEqual(res.body.error.details.items.map((i) => [i.reason, i.available]), [['INSUFFICIENT_STOCK', 1]]);
  assert.strictEqual(await stock('AON-A'), 10);                                           // item A untouched
  assert.strictEqual(await stock('AON-B'), 1);
  const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM orders o JOIN order_items i ON i.order_id = o.id WHERE i.sku_snapshot IN ('AON-A','AON-B')");
  assert.strictEqual(Number(n), 0);
  const cart = (await api(customer, 'get', '/cart')).body.data;
  assert.strictEqual(cart.canCheckout, false);                                            // cart flags the problem for the UI
  assert.strictEqual(cart.items.find((i) => i.productId === b).issue, 'INSUFFICIENT_STOCK');
  await pool.query("UPDATE products SET status = 'INACTIVE' WHERE id = ?", [a]);          // deactivated while in the cart
  assert.strictEqual((await checkout(customer)).body.error.details.items.some((i) => i.reason === 'UNAVAILABLE'), true);
  await clearCart(customer);
});

test('stock safety: 10 shoppers race for the last 5 units -> exactly 5 orders, stock ends at 0', async () => {
  const id = await newProduct('RACE-1', 5);
  const shoppers = await Promise.all(Array.from({ length: 10 }, (_, i) => makeUser(`racer${i}@example.com`)));
  for (const s of shoppers) assert.strictEqual((await api(s.agent, 'post', '/cart/items', { productId: id, quantity: 1 })).status, 201);
  const results = await Promise.all(shoppers.map((s) => checkout(s.agent)));
  assert.strictEqual(results.filter((r) => r.status === 201).length, 5);
  assert.strictEqual(results.filter((r) => r.status === 409).length, 5);
  assert.strictEqual(await stock('RACE-1'), 0);
  const [[{ n }]] = await pool.query("SELECT COALESCE(SUM(quantity),0) AS n FROM order_items WHERE sku_snapshot = 'RACE-1'");
  assert.strictEqual(Number(n), 5);                                                       // units sold == units that existed
  for (const r of results.filter((x) => x.status === 409)) assert.strictEqual(r.body.error.code, 'CART_CHANGED');
});

test('no deadlocks: shoppers with the same products in opposite cart order all succeed concurrently', async () => {
  const a = await newProduct('DL-A', 100); const b = await newProduct('DL-B', 100);
  const users = await Promise.all(Array.from({ length: 8 }, (_, i) => makeUser(`dl${i}@example.com`)));
  for (let i = 0; i < users.length; i++) {
    const order = i % 2 ? [a, b] : [b, a];
    for (const p of order) await api(users[i].agent, 'post', '/cart/items', { productId: p, quantity: 1 });
  }
  const results = await Promise.all(users.map((u) => checkout(u.agent)));
  assert.deepStrictEqual(results.map((r) => r.status), Array(8).fill(201));
  assert.strictEqual(await stock('DL-A'), 92);
  assert.strictEqual(await stock('DL-B'), 92);
});

test('double-click: same Idempotency-Key places ONE order; a failed attempt can be retried', async () => {
  await clearCart(customer);
  const before = await stock('STN-004');
  await addToCart(customer, 'STN-004', 2);
  const key = 'retail-idem-key-01';
  const [first, second] = [await checkout(customer, {}, { 'Idempotency-Key': key }), await checkout(customer, {}, { 'Idempotency-Key': key })];
  assert.strictEqual(first.status, 201);
  assert.strictEqual(second.headers['idempotent-replayed'], 'true');
  assert.strictEqual(first.body.data.order.reference, second.body.data.order.reference);
  assert.strictEqual(await stock('STN-004'), before - 2);                                // deducted once
  await addToCart(customer, 'STN-004', 1);
  const pair = await Promise.all([checkout(customer, {}, { 'Idempotency-Key': 'retail-idem-key-02' }), checkout(customer, {}, { 'Idempotency-Key': 'retail-idem-key-02' })]);
  assert.strictEqual(pair.filter((r) => r.status === 201).length >= 1, true);
  assert.strictEqual(await stock('STN-004'), before - 3);                                // concurrent double-submit: still one order
  const fail = await checkout(customer, {}, { 'Idempotency-Key': 'retail-idem-key-03' });
  assert.strictEqual(fail.status, 409);                                                  // empty cart releases the key
  await addToCart(customer, 'STN-004', 1);
  assert.strictEqual((await checkout(customer, {}, { 'Idempotency-Key': 'retail-idem-key-03' })).status, 201);
});

test('orders: customers see only their own; strangers get 404', async () => {
  const mine = await api(customer, 'get', '/orders');
  assert.ok(mine.body.meta.total >= 3);
  assert.ok(mine.body.data[0].itemCount >= 1);
  const id = mine.body.data[0].id;
  assert.strictEqual((await api(other.agent, 'get', `/orders/${id}`)).status, 404);
  assert.strictEqual((await api(other.agent, 'patch', `/orders/${id}/cancel`, {})).status, 404);
  assert.ok(!(await api(other.agent, 'get', '/orders')).body.data.some((o) => o.id === id));
});

test('cancel: stock returns exactly once; refund is simulated; too-late and repeat cancels refused', async () => {
  await clearCart(customer);
  const before = await stock('ELC-002');
  await addToCart(customer, 'ELC-002', 3);
  const o = (await checkout(customer)).body.data.order;
  assert.strictEqual(await stock('ELC-002'), before - 3);
  const c = await api(customer, 'patch', `/orders/${o.id}/cancel`, {});
  assert.strictEqual(c.status, 200);
  assert.strictEqual(c.body.data.order.status, 'CANCELLED');
  assert.strictEqual(c.body.data.order.demoPaymentStatus, 'DEMO_REFUNDED');
  assert.strictEqual(await stock('ELC-002'), before);
  assert.strictEqual((await api(customer, 'patch', `/orders/${o.id}/cancel`, {})).status, 409);
  assert.strictEqual(await stock('ELC-002'), before);                                    // not restocked twice

  await addToCart(customer, 'ELC-002', 1);
  const o2 = (await checkout(customer)).body.data.order;
  await pool.query("UPDATE orders SET status = 'PROCESSING' WHERE id = ?", [o2.id]);
  const late = await api(customer, 'patch', `/orders/${o2.id}/cancel`, {});
  assert.strictEqual(late.status, 409);
  assert.strictEqual(await stock('ELC-002'), before - 1);
});

test('retail operator: access control (customers, other sectors) and admin access', async () => {
  for (const [agent, label] of [[customer, 'customer'], [await loginAs('hotel'), 'hotel op'], [await loginAs('events'), 'events op']]) {
    for (const url of ['/admin/products', '/admin/orders']) assert.strictEqual((await api(agent, 'get', url)).status, 403, `${label} ${url}`);
  }
  assert.strictEqual((await api(retail, 'get', '/admin/products')).status, 200);
  assert.strictEqual((await api(admin, 'get', '/admin/orders')).status, 200);
  assert.strictEqual((await api(retail, 'get', '/admin/properties')).status, 403);        // retail op has no hospitality powers
});

test('retail operator: product management, validation, unique SKU, deactivation hides product', async () => {
  const [[c]] = await pool.query("SELECT id FROM categories WHERE name = 'Stationery'");
  const mk = (b) => api(retail, 'post', '/admin/products', { categoryId: c.id, ...b });
  const ok = await mk({ sku: 'NEW-001', name: 'Brush Pen', price: '4.5', stockQuantity: 12, description: 'Flexible tip' });
  assert.strictEqual(ok.status, 201);
  assert.strictEqual((await pool.query("SELECT price FROM products WHERE sku = 'NEW-001'"))[0][0].price, '4.50');
  assert.strictEqual((await mk({ sku: 'NEW-001', name: 'Dup', price: '1' })).status, 409);
  for (const bad of [{ sku: 'X Y', name: 'Bad sku', price: '1' }, { sku: 'NEW-002', name: 'Neg', price: '-1' }, { sku: 'NEW-003', name: 'Dec', price: '1.999' }, { sku: 'NEW-004', name: 'Stock', price: '1', stockQuantity: -1 }, { sku: 'NEW-005', name: 'Cat', price: '1', categoryId: 99999 }]) {
    assert.ok([409, 422].includes((await mk(bad)).status), JSON.stringify(bad));
  }
  const id = ok.body.data.id;
  assert.strictEqual((await api(customer, 'get', `/products/${id}`)).status, 200);
  assert.strictEqual((await api(retail, 'patch', `/admin/products/${id}`, { status: 'INACTIVE' })).status, 200);
  assert.strictEqual((await api(customer, 'get', `/products/${id}`)).status, 404);
  assert.strictEqual((await api(retail, 'patch', `/admin/products/${id}`, { price: '5.25', status: 'ACTIVE', sku: 'HACK' })).status, 422);  // sku immutable
  assert.strictEqual((await api(retail, 'patch', `/admin/products/${id}`, { price: '5.25', status: 'ACTIVE' })).status, 200);
  const list = await api(retail, 'get', '/admin/products?lowStock=true&pageSize=100');
  assert.ok(list.body.data.some((p) => p.sku === 'STN-003' && p.lowStock) && list.body.data.every((p) => p.stock <= 5));
  assert.ok((await api(retail, 'get', '/admin/products?status=INACTIVE')).body.data.every((p) => p.status === 'INACTIVE'));
  assert.strictEqual((await api(retail, 'post', '/admin/categories', { name: 'Gifts' })).status, 201);
  assert.strictEqual((await api(retail, 'post', '/admin/categories', { name: 'Gifts' })).status, 409);
});

test('retail operator: stock adjustments are deltas, never below zero, and audited with a reason', async () => {
  const id = await pid('STN-004'); const s0 = await stock('STN-004');
  const adj = (body) => api(retail, 'post', `/admin/products/${id}/stock`, body);
  assert.strictEqual((await adj({ delta: 25, reason: 'Delivery received' })).body.data.stock, s0 + 25);
  assert.strictEqual((await adj({ delta: -5, reason: 'Damaged in storage' })).body.data.stock, s0 + 20);
  assert.strictEqual((await adj({ delta: -(s0 + 21), reason: 'Too much' })).status, 409);
  for (const bad of [{ delta: 0, reason: 'nothing' }, { delta: 5 }, { delta: 1.5, reason: 'half' }, { delta: 5, reason: 'x' }]) assert.strictEqual((await adj(bad)).status, 422, JSON.stringify(bad));
  assert.strictEqual(await stock('STN-004'), s0 + 20);
  const [[log]] = await pool.query("SELECT metadata_redacted AS m FROM audit_logs WHERE action = 'STOCK_ADJUSTED' ORDER BY id DESC LIMIT 1");
  const m = typeof log.m === 'string' ? JSON.parse(log.m) : log.m;
  assert.deepStrictEqual([m.delta, m.reason, m.after - m.before], [-5, 'Damaged in storage', -5]);
  const s1 = await stock('STN-004');                                                      // concurrent adjustments: none lost
  await Promise.all(Array.from({ length: 10 }, () => adj({ delta: 3, reason: 'Concurrent top-up' })));
  assert.strictEqual(await stock('STN-004'), s1 + 30);
});

test('retail operator: fulfilment queue, state machine, notifications, operator-cancel restocks', async () => {
  await clearCart(customer);
  await addToCart(customer, 'HOM-001', 2);
  const o = (await checkout(customer)).body.data.order;
  const put = (id, status) => api(retail, 'patch', `/admin/orders/${id}/status`, { status });

  const list = await api(retail, 'get', `/admin/orders?q=${o.reference}`);
  assert.strictEqual(list.body.data.length, 1);
  assert.deepStrictEqual(list.body.data[0].allowedStatuses, ['CONFIRMED', 'CANCELLED']);
  const detail = (await api(retail, 'get', `/admin/orders/${o.id}`)).body.data;
  assert.strictEqual(detail.address.line1, '12 Harbour Road');                          // fulfilment sees the address
  assert.strictEqual(detail.items[0].quantity, 2);

  assert.strictEqual((await put(o.id, 'SHIPPED')).status, 409);                          // can't skip steps
  for (const s of ['CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED']) assert.strictEqual((await put(o.id, s)).status, 200, s);
  assert.strictEqual((await put(o.id, 'CANCELLED')).status, 409);                        // delivered is final
  assert.strictEqual((await put(o.id, 'PLACED')).status, 422);
  assert.strictEqual((await api(retail, 'patch', '/admin/orders/999999/status', { status: 'CONFIRMED' })).status, 404);

  const notes = (await api(customer, 'get', '/notifications?pageSize=50')).body.data;
  for (const t of ['ORDER_PLACED', 'ORDER_CONFIRMED', 'ORDER_SHIPPED', 'ORDER_DELIVERED']) assert.ok(notes.some((n) => n.type === t && n.relatedType === 'order'), t);

  const before = await stock('HOM-002');
  await addToCart(customer, 'HOM-002', 4);
  const o2 = (await checkout(customer)).body.data.order;
  assert.strictEqual(await stock('HOM-002'), before - 4);
  assert.strictEqual((await put(o2.id, 'CANCELLED')).status, 200);
  assert.strictEqual(await stock('HOM-002'), before);                                    // operator cancel restocks too
  assert.strictEqual((await api(customer, 'get', `/orders/${o2.id}`)).body.data.order.status, 'CANCELLED');
  assert.ok((await api(customer, 'get', '/notifications?pageSize=50')).body.data.some((n) => n.type === 'ORDER_CANCELLED'));
});

test('privacy and audit: addresses never enter the audit log; retail actions are recorded with the actor', async () => {
  const [rows] = await pool.query('SELECT metadata_redacted AS m FROM audit_logs WHERE metadata_redacted IS NOT NULL');
  const blob = JSON.stringify(rows);
  assert.ok(!blob.includes('Harbour Road') && !blob.includes('Wonderland'));
  const [acts] = await pool.query("SELECT DISTINCT action FROM audit_logs WHERE action LIKE 'ORDER%' OR action LIKE 'PRODUCT%' OR action LIKE 'STOCK%' OR action LIKE 'CATEGORY%'");
  for (const a of ['ORDER_PLACED', 'ORDER_CANCELLED', 'ORDER_STATUS', 'PRODUCT_CREATED', 'PRODUCT_UPDATED', 'STOCK_ADJUSTED', 'CATEGORY_CREATED']) assert.ok(acts.some((r) => r.action === a), a);
  const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM audit_logs WHERE action IN ('ORDER_PLACED','STOCK_ADJUSTED','PRODUCT_CREATED') AND actor_user_id IS NULL");
  assert.strictEqual(Number(n), 0);
});

test('stock invariant: units never go negative, and the database refuses it too', async () => {
  const [[{ bad }]] = await pool.query('SELECT COUNT(*) AS bad FROM products WHERE stock_quantity < 0');
  assert.strictEqual(Number(bad), 0);
  await assert.rejects(pool.query("UPDATE products SET stock_quantity = stock_quantity - 999999 WHERE sku = 'STN-001'"));  // UNSIGNED column backstop
});

test('dashboard reflects retail orders', async () => {
  const s = (await api(customer, 'get', '/dashboard/summary')).body.data;
  assert.ok(s.openOrders >= 1);
  assert.ok((await api(customer, 'get', '/dashboard/activity?limit=50')).body.data.some((r) => r.module === 'RETAIL' && /^OR-/.test(r.reference)));
});
