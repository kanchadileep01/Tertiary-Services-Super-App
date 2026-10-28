import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, money } from '../../services/api.js';
import Field from '../../components/Field.jsx';
import { Loading, ErrorNote, Empty, Pager } from '../../components/Common.jsx';

export default function Shop() {
  const [form, setForm] = useState({ q: '', category: '', maxPrice: '', inStock: false, sort: 'name' });
  const [applied, setApplied] = useState(form);
  const [cats, setCats] = useState([]);
  const [page, setPage] = useState(1);
  const [res, setRes] = useState(null);
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  useEffect(() => { api.get('/categories').then((r) => setCats(r.data)).catch(() => {}); }, []);
  useEffect(() => {
    const qs = new URLSearchParams({ page, sort: applied.sort });
    if (applied.q) qs.set('q', applied.q);
    if (applied.category) qs.set('category', applied.category);
    if (applied.maxPrice) qs.set('maxPrice', applied.maxPrice);
    if (applied.inStock) qs.set('inStock', 'true');
    setRes(null); setError('');
    api.get(`/products?${qs}`).then(setRes).catch((e) => { setError(e.message); setRes({ data: [], meta: { total: 0, pageSize: 20 } }); });
  }, [applied, page]);

  return (
    <>
      <form className="searchbar" onSubmit={(e) => { e.preventDefault(); setPage(1); setApplied(form); }} aria-label="Find products">
        <Field label="Search" value={form.q} onChange={set('q')} placeholder="Product name or SKU" />
        <div className="field"><label>Category
          <select value={form.category} onChange={set('category')}><option value="">All</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.productCount})</option>)}</select>
        </label></div>
        <Field label="Max price" type="number" min="0" value={form.maxPrice} onChange={set('maxPrice')} />
        <div className="field"><label>Sort by
          <select value={form.sort} onChange={set('sort')}><option value="name">Name</option><option value="price_asc">Price: low to high</option><option value="price_desc">Price: high to low</option><option value="newest">Newest</option></select>
        </label></div>
        <div className="field check"><label><input type="checkbox" checked={form.inStock} onChange={set('inStock')} /> In stock only</label></div>
        <div className="field searchbar-go"><button className="btn btn-primary">Search</button></div>
      </form>
      <ErrorNote error={error} />
      {!res ? <Loading what="Loading products…" /> : res.data.length === 0 ? <Empty>No products match. Try removing a filter.</Empty> : (
        <ul className="grid">
          {res.data.map((p) => (
            <li key={p.id} className="product">
              <Link to={`/retail/products/${p.id}`} className="product-art" aria-hidden="true" tabIndex="-1"><span>{p.name.slice(0, 1)}</span></Link>
              <p className="small muted">{p.category.name}</p>
              <h3><Link to={`/retail/products/${p.id}`}>{p.name}</Link></h3>
              <p className="product-foot"><strong>{money(p.price)}</strong>
                <span className={`small ${!p.inStock ? 'field-error' : p.stockLeft ? 'low' : 'muted'}`}>{!p.inStock ? 'Out of stock' : p.stockLeft ? `Only ${p.stockLeft} left` : 'In stock'}</span></p>
            </li>
          ))}
        </ul>
      )}
      {res && <Pager meta={res.meta} page={page} setPage={setPage} noun="products" />}
    </>
  );
}
