import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { api, money, when } from '../../services/api.js';
import { StatusBadge, ConfirmButton, Loading, ErrorNote } from '../../components/Common.jsx';

const STEPS = ['PLACED', 'CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED'];

export default function OrderDetail() {
  const { id } = useParams();
  const { state } = useLocation();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const load = () => api.get(`/orders/${id}`).then((r) => setData(r.data)).catch((e) => setError(e.message));
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [id]);

  async function cancel() {
    setError('');
    try { await api.patch(`/orders/${id}/cancel`, {}); await load(); } catch (e) { setError(e.message); load(); }
  }

  if (error && !data) return <><p className="form-error" role="alert">{error}</p><Link to="/retail/orders">All orders</Link></>;
  if (!data) return <Loading />;
  const o = data.order;
  const at = STEPS.indexOf(o.status);

  return (
    <div className="narrow-wide">
      {state?.placed && (
        <div className="confirmation" role="status">
          <h2>Order placed</h2>
          <p className="ref">{o.reference}</p>
          <p>Thanks! The store team has your order. Payment was simulated, so nothing was charged.</p>
        </div>
      )}
      <p className="small"><Link to="/retail/orders">← All orders</Link></p>
      <h2>Order {o.reference} <StatusBadge status={o.status} /></h2>
      <p className="small muted">Placed {when(o.createdAt)} · payment {o.demoPaymentStatus.replace(/_/g, ' ').toLowerCase()} <span className="sim-tag">demo</span></p>
      <ErrorNote error={error} />

      {o.status === 'CANCELLED' ? <p className="notice">This order was cancelled{o.cancelledAt ? ` on ${when(o.cancelledAt)}` : ''}. Stock was returned and any refund is simulated.</p> : (
        <ol className="steps" aria-label="Order progress">{STEPS.map((s, i) => <li key={s} className={i <= at ? 'done' : ''} aria-current={i === at ? 'step' : undefined}>{s.toLowerCase()}</li>)}</ol>
      )}

      <div className="table-wrap"><table className="table">
        <thead><tr><th>Item</th><th className="num">Price</th><th className="num">Qty</th><th className="num">Total</th></tr></thead>
        <tbody>{o.items.map((i) => <tr key={i.sku}><td>{i.name}<div className="small muted">SKU {i.sku}</div></td><td className="num">{money(i.unitPrice)}</td><td className="num">{i.quantity}</td><td className="num">{money(i.lineTotal)}</td></tr>)}</tbody>
      </table></div>
      <dl className="totals right">
        <div><dt>Subtotal</dt><dd>{money(o.subtotal)}</dd></div><div><dt>Tax</dt><dd>{money(o.tax)}</dd></div>
        <div><dt>Shipping</dt><dd>{Number(o.shipping) === 0 ? 'Free' : money(o.shipping)}</dd></div><div className="grand"><dt>Total</dt><dd>{money(o.total)}</dd></div>
      </dl>
      {o.address && <><h3>Delivering to</h3><address className="addr">{o.address.fullName}<br />{o.address.line1}{o.address.line2 && <><br />{o.address.line2}</>}<br />{o.address.city}{o.address.region ? `, ${o.address.region}` : ''} {o.address.postalCode}<br />{o.address.country}</address></>}
      {o.canCancel ? <p><ConfirmButton small={false} label="Cancel order" confirmLabel="Yes, cancel this order" onConfirm={cancel} /><br /><span className="small muted">{data.policy}</span></p> : o.status !== 'CANCELLED' && <p className="small muted">{data.policy}</p>}
    </div>
  );
}
