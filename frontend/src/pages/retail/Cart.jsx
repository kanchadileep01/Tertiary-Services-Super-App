import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, money, cartChanged } from '../../services/api.js';
import { Loading, ErrorNote, Empty } from '../../components/Common.jsx';

export function Totals({ totals, pricing }) {
  return (
    <dl className="totals">
      <div><dt>Subtotal</dt><dd>{money(totals.subtotal)}</dd></div>
      <div><dt>Tax ({pricing.taxRatePercent}%)</dt><dd>{money(totals.tax)}</dd></div>
      <div><dt>Shipping</dt><dd>{Number(totals.shipping) === 0 ? 'Free' : money(totals.shipping)}</dd></div>
      <div className="grand"><dt>Total</dt><dd>{money(totals.total)}</dd></div>
    </dl>
  );
}

export default function Cart() {
  const [cart, setCart] = useState(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  useEffect(() => { api.get('/cart').then((r) => setCart(r.data)).catch((e) => setError(e.message)); }, []);

  async function run(productId, fn) {
    setBusyId(productId); setError('');
    try { const r = await fn(); setCart(r.data); cartChanged(); }
    catch (e) { setError(e.message); api.get('/cart').then((r) => setCart(r.data)).catch(() => {}); }
    finally { setBusyId(null); }
  }

  if (!cart) return <><ErrorNote error={error} />{!error && <Loading />}</>;
  if (cart.items.length === 0) return <Empty>Your cart is empty. <Link to="/retail">Browse products</Link>.</Empty>;

  const left = Number(cart.pricing.freeShippingOver) - Number(cart.totals.subtotal);
  return (
    <div className="split">
      <section>
        <h2>Your cart</h2>
        <ErrorNote error={error} />
        <ul className="cards">
          {cart.items.map((i) => (
            <li key={i.productId} className="card">
              <div>
                <h3><Link to={`/retail/products/${i.productId}`}>{i.name}</Link></h3>
                <p className="small muted">{money(i.unitPrice)} each · SKU {i.sku}</p>
                {i.issue === 'UNAVAILABLE' && <p className="small field-error">No longer available. Remove it to continue.</p>}
                {i.issue === 'INSUFFICIENT_STOCK' && <p className="small field-error">Only {i.stockLeft} in stock. Lower the quantity to continue.</p>}
              </div>
              <div className="card-price">
                <strong>{money(i.lineTotal)}</strong>
                <span className="qty">
                  <label className="sr-only" htmlFor={`q-${i.productId}`}>Quantity for {i.name}</label>
                  <select id={`q-${i.productId}`} value={i.quantity} disabled={busyId === i.productId || i.issue === 'UNAVAILABLE'}
                    onChange={(e) => run(i.productId, () => api.patch(`/cart/items/${i.productId}`, { quantity: Number(e.target.value) }))}>
                    {Array.from({ length: 20 }, (_, n) => n + 1).map((n) => <option key={n}>{n}</option>)}
                  </select>
                  <button className="linklike" disabled={busyId === i.productId} onClick={() => run(i.productId, () => api.del(`/cart/items/${i.productId}`))}>Remove</button>
                </span>
              </div>
            </li>
          ))}
        </ul>
      </section>
      <aside className="panel">
        <h2>Order summary</h2>
        <Totals totals={cart.totals} pricing={cart.pricing} />
        {left > 0 && <p className="small muted">Add {money(left)} more for free shipping.</p>}
        <p className="small muted">Payment is simulated. Nothing is charged.</p>
        {cart.canCheckout
          ? <Link className="btn btn-primary btn-block" to="/retail/checkout">Checkout</Link>
          : <button className="btn btn-primary btn-block" disabled>Fix cart issues to checkout</button>}
      </aside>
    </div>
  );
}
