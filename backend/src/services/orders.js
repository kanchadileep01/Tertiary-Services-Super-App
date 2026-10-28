const { audit } = require('./audit');
const { notify } = require('./notifications');

/**
 * Cancel an order and return its stock, inside the caller's transaction.
 * Shared by the customer "cancel" route and the operator status change so the stock rules live in ONE place.
 * The caller must already hold the order row (FOR UPDATE) and have checked the state machine.
 */
async function cancelOrderTx(conn, order, { actorUserId, by }) {
  const [items] = await conn.query('SELECT product_id, quantity FROM order_items WHERE order_id = ? AND product_id IS NOT NULL ORDER BY product_id', [order.id]);
  // Lock products in id order (same order as checkout) so concurrent transactions can never deadlock.
  if (items.length) await conn.query('SELECT id FROM products WHERE id IN (?) ORDER BY id FOR UPDATE', [items.map((i) => i.product_id)]);
  for (const i of items) {
    await conn.query('UPDATE products SET stock_quantity = stock_quantity + ? WHERE id = ?', [i.quantity, i.product_id]);
  }
  await conn.query("UPDATE orders SET status = 'CANCELLED', demo_payment_status = 'DEMO_REFUNDED', cancelled_at = UTC_TIMESTAMP() WHERE id = ?", [order.id]);
  await audit({ actorUserId, action: 'ORDER_CANCELLED', entityType: 'order', entityId: order.id, metadata: { reference: order.reference, by, restocked: items.reduce((n, i) => n + i.quantity, 0) } }, conn);
  await notify(order.user_id, { type: 'ORDER_CANCELLED', title: `Order ${order.reference} cancelled`, body: 'Stock was returned. Any refund is simulated only.', relatedType: 'order', relatedId: order.id }, conn);
}

module.exports = { cancelOrderTx };
