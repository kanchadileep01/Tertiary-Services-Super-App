import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, money, cartChanged } from '../../services/api.js';
import { Loading, ErrorNote } from '../../components/Common.jsx';

export default function ProductDetail() {
  const { id } = useParams();
  const [p, setP] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [qty, setQty] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [added, setAdded] = useState(false);

  useEffect(() => { api.get(`/products/${id}`).then((r) => setP(r.data)).catch((e) => setLoadError(e.message)); }, [id]);

  async function add() {
    if (busy) return;
    setBusy(true); setError(''); setAdded(false);
    try { await api.post('/cart/items', { productId: p.id, quantity: qty }); setAdded(true); cartChanged(); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }

  if (loadError) return <><p className="form-error" role="alert">{loadError}</p><Link to="/retail">Back to shop</Link></>;
  if (!p) return <Loading />;
  const max = Math.min(p.maxPerOrder, p.stockLeft || p.maxPerOrder);

  return (
    <div className="split">
      <div className="product-art big" aria-hidden="true"><span>{p.name.slice(0, 1)}</span></div>
      <section>
        <p className="small"><Link to="/retail">← Back to shop</Link></p>
        <p className="small muted">{p.category.name} · SKU {p.sku}</p>
        <h2>{p.name}</h2>
        <p className="price-big">{money(p.price)}</p>
        {p.description && <p>{p.description}</p>}
        <p className={p.inStock ? (p.stockLeft ? 'low' : 'muted') : 'field-error'}>{!p.inStock ? 'Out of stock' : p.stockLeft ? `Only ${p.stockLeft} left` : 'In stock'}</p>
        <ErrorNote error={error} />
        {added && <p className="notice" role="status">Added to your cart. <Link to="/retail/cart">View cart</Link></p>}
        {p.inStock && (
          <div className="buy">
            <label>Quantity <select value={qty} onChange={(e) => setQty(Number(e.target.value))}>{Array.from({ length: max }, (_, i) => i + 1).map((n) => <option key={n}>{n}</option>)}</select></label>
            <button className="btn btn-primary" onClick={add} disabled={busy}>{busy ? 'Adding…' : 'Add to cart'}</button>
          </div>
        )}
      </section>
    </div>
  );
}
