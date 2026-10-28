import { useCallback, useEffect, useState } from 'react';
import { api, money, when } from '../../services/api.js';
import Field from '../../components/Field.jsx';
import { StatusBadge, ConfirmButton, Loading, ErrorNote, Empty, Pager, statusLabel } from '../../components/Common.jsx';

function Orders() {
  const [filters, setFilters] = useState({ status: '', q: '' });
  const [applied, setApplied] = useState(filters);
  const [page, setPage] = useState(1);
  const [res, setRes] = useState(null);
  const [open, setOpen] = useState(null);
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    const qs = new URLSearchParams({ page }); for (const [k, v] of Object.entries(applied)) if (v) qs.set(k, v);
    api.get(`/admin/orders?${qs}`).then(setRes).catch((e) => setError(e.message));
  }, [applied, page]);
  useEffect(load, [load]);

  const change = (o, status) => api.patch(`/admin/orders/${o.id}/status`, { status }).then(() => { setError(''); load(); }).catch((e) => { setError(e.message); load(); });
  async function toggle(o) {
    if (open === o.id) { setOpen(null); return; }
    setOpen(o.id); setDetail(null);
    api.get(`/admin/orders/${o.id}`).then((r) => setDetail(r.data)).catch((e) => setError(e.message));
  }

  return (
    <>
      <h2>Orders</h2>
      <form className="searchbar" onSubmit={(e) => { e.preventDefault(); setPage(1); setApplied(filters); }}>
        <Field label="Search" value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} placeholder="Reference or customer" />
        <div className="field"><label>Status<select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
          <option value="">All</option>{['PLACED', 'CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED'].map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}</select></label></div>
        <div className="field searchbar-go"><button className="btn btn-primary">Filter</button></div>
      </form>
      <ErrorNote error={error} />
      {!res ? <Loading /> : res.data.length === 0 ? <Empty>No orders match.</Empty> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Order</th><th>Customer</th><th>Placed</th><th className="num">Items</th><th className="num">Total</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{res.data.flatMap((o) => [
            <tr key={o.id}>
              <td><code>{o.reference}</code></td><td>{o.customerName}</td><td>{when(o.createdAt)}</td><td className="num">{o.itemCount}</td><td className="num">{money(o.total)}</td><td><StatusBadge status={o.status} /></td>
              <td className="actions">
                <button className="btn btn-sm" onClick={() => toggle(o)}>{open === o.id ? 'Hide' : 'Details'}</button>
                {o.allowedStatuses.map((s) => s === 'CANCELLED' ? <ConfirmButton key={s} label="Cancel" confirmLabel="Yes, cancel and restock" onConfirm={() => change(o, s)} /> : <button key={s} className="btn btn-sm btn-primary" onClick={() => change(o, s)}>Mark {statusLabel(s)}</button>)}
              </td>
            </tr>,
            open === o.id && (
              <tr key={`${o.id}-d`}><td colSpan="7" className="detail-cell">
                {!detail ? <Loading /> : <div className="detail-grid">
                  <div><h3>Items</h3><ul className="lines">{detail.items.map((i) => <li key={i.sku}><span>{i.quantity} × {i.name} <span className="muted small">({i.sku})</span></span><span>{money(i.lineTotal)}</span></li>)}</ul></div>
                  <div><h3>Ship to</h3><address className="addr">{detail.address?.fullName}<br />{detail.address?.line1}{detail.address?.line2 && <><br />{detail.address.line2}</>}<br />{detail.address?.city} {detail.address?.postalCode}<br />{detail.address?.country}{detail.address?.phone && <><br />{detail.address.phone}</>}</address></div>
                </div>}
              </td></tr>
            ),
          ])}</tbody>
        </table></div>
      )}
      {res && <Pager meta={res.meta} page={page} setPage={setPage} noun="orders" />}
    </>
  );
}

function Products() {
  const [cats, setCats] = useState([]);
  const [filters, setFilters] = useState({ q: '', status: '', lowStock: false });
  const [applied, setApplied] = useState(filters);
  const [page, setPage] = useState(1);
  const [res, setRes] = useState(null);
  const [form, setForm] = useState(null);
  const [errors, setErrors] = useState({});
  const [adj, setAdj] = useState(null);
  const [catName, setCatName] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadCats = useCallback(() => api.get('/categories').then((r) => setCats(r.data)).catch(() => {}), []);
  useEffect(() => { loadCats(); }, [loadCats]);
  const load = useCallback(() => {
    const qs = new URLSearchParams({ page }); if (applied.q) qs.set('q', applied.q); if (applied.status) qs.set('status', applied.status); if (applied.lowStock) qs.set('lowStock', 'true');
    api.get(`/admin/products?${qs}`).then(setRes).catch((e) => setError(e.message));
  }, [applied, page]);
  useEffect(load, [load]);

  async function save(e) {
    e.preventDefault(); setErrors({}); setError(''); setNotice('');
    try {
      if (form.id) await api.patch(`/admin/products/${form.id}`, { name: form.name, description: form.description || null, categoryId: Number(form.categoryId), price: form.price });
      else await api.post('/admin/products', { sku: form.sku, name: form.name, description: form.description || null, categoryId: Number(form.categoryId), price: form.price, stockQuantity: Number(form.stockQuantity || 0) });
      setForm(null); setNotice('Product saved.'); load(); loadCats();
    } catch (err) { if (err.status === 422) setErrors(err.details); else setError(err.message); }
  }
  async function adjust(e) {
    e.preventDefault(); setError(''); setNotice('');
    try { const r = await api.post(`/admin/products/${adj.id}/stock`, { delta: Number(adj.delta), reason: adj.reason }); setNotice(`Stock is now ${r.data.stock}.`); setAdj(null); load(); }
    catch (err) { setError(err.details ? Object.values(err.details).flat().join(' ') : err.message); }
  }
  const toggle = (p) => api.patch(`/admin/products/${p.id}`, { status: p.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' }).then(load).catch((e) => setError(e.message));
  async function addCat(e) {
    e.preventDefault(); setError('');
    try { await api.post('/admin/categories', { name: catName }); setCatName(''); loadCats(); } catch (err) { setError(err.message); }
  }

  return (
    <>
      <div className="section-head"><h2>Products</h2><button className="btn btn-primary btn-sm" onClick={() => { setForm({ sku: '', name: '', description: '', categoryId: cats[0]?.id || '', price: '', stockQuantity: '0' }); setErrors({}); }}>Add product</button></div>
      <ErrorNote error={error} />
      {notice && <p className="notice" role="status">{notice}</p>}
      {form && (
        <form className="panel" onSubmit={save} noValidate>
          <h3>{form.id ? `Edit ${form.sku}` : 'New product'}</h3>
          <div className="row3">
            {!form.id && <Field label="SKU" value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} error={errors.sku} hint="Can’t be changed later." />}
            <Field label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} error={errors.name} />
            <div className="field"><label>Category<select value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label></div>
            <Field label="Price" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} error={errors.price} placeholder="9.99" hint={form.id ? 'Existing orders keep their price.' : undefined} />
            {!form.id && <Field label="Opening stock" type="number" min="0" value={form.stockQuantity} onChange={(e) => setForm({ ...form, stockQuantity: e.target.value })} error={errors.stockQuantity} />}
          </div>
          <Field label="Description" value={form.description || ''} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          <button className="btn btn-primary">Save</button> <button type="button" className="btn" onClick={() => setForm(null)}>Cancel</button>
        </form>
      )}
      {adj && (
        <form className="panel" onSubmit={adjust} noValidate>
          <h3>Adjust stock for {adj.name} (now {adj.stock})</h3>
          <div className="row3">
            <Field label="Change by" type="number" value={adj.delta} onChange={(e) => setAdj({ ...adj, delta: e.target.value })} hint="Positive adds stock, negative removes." />
            <Field label="Reason" value={adj.reason} onChange={(e) => setAdj({ ...adj, reason: e.target.value })} placeholder="Delivery received" />
            <div className="field searchbar-go"><button className="btn btn-primary">Apply</button> <button type="button" className="btn" onClick={() => setAdj(null)}>Cancel</button></div>
          </div>
        </form>
      )}
      <form className="searchbar" onSubmit={(e) => { e.preventDefault(); setPage(1); setApplied(filters); }}>
        <Field label="Search" value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} placeholder="Name or SKU" />
        <div className="field"><label>Status<select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}><option value="">All</option><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option></select></label></div>
        <div className="field check"><label><input type="checkbox" checked={filters.lowStock} onChange={(e) => setFilters({ ...filters, lowStock: e.target.checked })} /> Low stock only</label></div>
        <div className="field searchbar-go"><button className="btn btn-primary">Filter</button></div>
      </form>
      {!res ? <Loading /> : res.data.length === 0 ? <Empty>No products match.</Empty> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>SKU</th><th>Name</th><th>Category</th><th className="num">Price</th><th className="num">Stock</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{res.data.map((p) => (
            <tr key={p.id}>
              <td><code>{p.sku}</code></td><td>{p.name}</td><td>{p.categoryName}</td><td className="num">{money(p.price)}</td>
              <td className="num">{p.stock}{p.lowStock && <span className={`badge ${p.stock === 0 ? 'badge-warn' : ''}`} style={{ marginLeft: '.4rem' }}>{p.stock === 0 ? 'sold out' : 'low'}</span>}</td>
              <td><StatusBadge status={p.status} /></td>
              <td className="actions">
                <button className="btn btn-sm" onClick={() => { setForm({ id: p.id, sku: p.sku, name: p.name, description: p.description, categoryId: p.categoryId, price: p.price }); setErrors({}); }}>Edit</button>
                <button className="btn btn-sm" onClick={() => setAdj({ id: p.id, name: p.name, stock: p.stock, delta: '', reason: '' })}>Stock</button>
                <button className="btn btn-sm" onClick={() => toggle(p)}>{p.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}</button>
              </td>
            </tr>))}</tbody>
        </table></div>
      )}
      {res && <Pager meta={res.meta} page={page} setPage={setPage} noun="products" />}
      <form onSubmit={addCat} className="row3" style={{ marginTop: '1.5rem' }}>
        <Field label="New category" value={catName} onChange={(e) => setCatName(e.target.value)} placeholder="e.g. Gifts" />
        <div className="field searchbar-go"><button className="btn">Add category</button></div>
      </form>
    </>
  );
}

export default function ManageRetail() {
  const [tab, setTab] = useState('orders');
  return (
    <>
      <div className="tabs" role="tablist">
        {[['orders', 'Orders'], ['products', 'Products and stock']].map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'tab active' : 'tab'} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'orders' ? <Orders /> : <Products />}
    </>
  );
}
