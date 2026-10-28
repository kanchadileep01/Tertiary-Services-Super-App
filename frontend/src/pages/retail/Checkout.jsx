import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, money, newKey, cartChanged } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.jsx';
import Field from '../../components/Field.jsx';
import { Loading, ErrorNote, Empty } from '../../components/Common.jsx';
import { Totals } from './Cart.jsx';

export default function Checkout() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [cart, setCart] = useState(null);
  const [f, setF] = useState({ fullName: user.name, line1: '', line2: '', city: '', region: '', postalCode: '', country: '', phone: user.phone || '' });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [problems, setProblems] = useState([]);
  const [busy, setBusy] = useState(false);
  const key = useRef(newKey());

  useEffect(() => { api.get('/cart').then((r) => setCart(r.data)).catch((e) => setError(e.message)); }, []);
  const set = (k) => (e) => { key.current = newKey(); setF({ ...f, [k]: e.target.value }); };

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErrors({}); setError(''); setProblems([]);
    const address = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
    try {
      const r = await api.post('/orders', { address, expectedTotal: cart.totals.total }, { 'Idempotency-Key': key.current });
      cartChanged();
      navigate(`/retail/orders/${r.data.order.id}`, { replace: true, state: { placed: true } });
    } catch (err) {
      if (err.status === 422) setErrors(err.details);
      else { setError(err.message); if (err.details?.items) setProblems(err.details.items); key.current = newKey(); if (err.status === 409) api.get('/cart').then((r) => setCart(r.data)).catch(() => {}); }
    } finally { setBusy(false); }
  }

  if (!cart) return <><ErrorNote error={error} />{!error && <Loading />}</>;
  if (cart.items.length === 0) return <Empty>Your cart is empty. <Link to="/retail">Browse products</Link>.</Empty>;

  return (
    <div className="split">
      <form onSubmit={submit} noValidate aria-label="Delivery details">
        <h2>Delivery details</h2>
        <ErrorNote error={error} />
        {problems.length > 0 && <ul className="form-error">{problems.map((p) => <li key={p.productId}>{p.name}: {p.reason === 'UNAVAILABLE' ? 'no longer available' : `only ${p.available} left`}</li>)}</ul>}
        {problems.length > 0 && <p><Link to="/retail/cart">Review your cart</Link></p>}
        <Field label="Full name" autoComplete="name" value={f.fullName} onChange={set('fullName')} error={errors['address.fullName']} />
        <Field label="Address" autoComplete="address-line1" value={f.line1} onChange={set('line1')} error={errors['address.line1']} />
        <Field label="Apartment, suite (optional)" autoComplete="address-line2" value={f.line2} onChange={set('line2')} />
        <div className="row2">
          <Field label="City" autoComplete="address-level2" value={f.city} onChange={set('city')} error={errors['address.city']} />
          <Field label="State / region (optional)" autoComplete="address-level1" value={f.region} onChange={set('region')} />
        </div>
        <div className="row2">
          <Field label="Postal code" autoComplete="postal-code" value={f.postalCode} onChange={set('postalCode')} error={errors['address.postalCode']} />
          <Field label="Country" autoComplete="country-name" value={f.country} onChange={set('country')} error={errors['address.country']} />
        </div>
        <Field label="Phone (optional)" autoComplete="tel" value={f.phone} onChange={set('phone')} error={errors['address.phone']} />
        <p className="small muted">Your address is only visible to you and the store team fulfilling your order.</p>
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Placing order…' : `Place order · ${money(cart.totals.total)}`}</button>
      </form>
      <aside className="panel">
        <h2>Order summary</h2>
        <ul className="lines">{cart.items.map((i) => <li key={i.productId}><span>{i.quantity} × {i.name}</span><span>{money(i.lineTotal)}</span></li>)}</ul>
        <Totals totals={cart.totals} pricing={cart.pricing} />
        <p className="sim-banner small"><strong>SIMULATED PAYMENT.</strong> No card is needed and nothing is charged.</p>
      </aside>
    </div>
  );
}
