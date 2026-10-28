import { useCallback, useEffect, useState } from 'react';
import { api, money, dateOnly, todayStr, addDaysStr } from '../../services/api.js';
import Field from '../../components/Field.jsx';
import { ConfirmButton, Loading, ErrorNote, Empty, Pager } from '../../components/Common.jsx';
import { Bars } from './FinanceOverview.jsx';

const RANGES = [['month', 'This month'], ['3', 'Last 3 months'], ['6', 'Last 6 months']];
const rangeFrom = (r) => { const d = new Date(); if (r === 'month') return `${todayStr().slice(0, 7)}-01`; d.setUTCMonth(d.getUTCMonth() - (Number(r) - 1)); d.setUTCDate(1); return d.toISOString().slice(0, 10); };
const BLANK = { categoryId: '', amount: '', expenseDate: todayStr(), description: '' };

export default function Expenses() {
  const [cats, setCats] = useState([]);
  const [range, setRange] = useState('month');
  const [summary, setSummary] = useState(null);
  const [filters, setFilters] = useState({ categoryId: '', q: '' });
  const [page, setPage] = useState(1);
  const [res, setRes] = useState(null);
  const [form, setForm] = useState(null);
  const [errors, setErrors] = useState({});
  const [newCat, setNewCat] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadCats = useCallback(() => api.get('/finance/categories').then((r) => setCats(r.data)).catch(() => {}), []);
  useEffect(() => { loadCats(); }, [loadCats]);
  const from = rangeFrom(range);
  const reload = useCallback(() => {
    api.get(`/finance/expenses/summary?from=${from}&to=${todayStr()}`).then((r) => setSummary(r.data)).catch((e) => setError(e.message));
    const qs = new URLSearchParams({ page, from, to: todayStr() }); if (filters.categoryId) qs.set('categoryId', filters.categoryId); if (filters.q) qs.set('q', filters.q);
    api.get(`/finance/expenses?${qs}`).then(setRes).catch((e) => setError(e.message));
  }, [from, page, filters]);
  useEffect(() => { reload(); }, [reload]);

  async function save(e) {
    e.preventDefault(); setErrors({}); setError(''); setNotice('');
    const body = { categoryId: Number(form.categoryId), amount: form.amount, expenseDate: form.expenseDate, description: form.description.trim() || null };
    try {
      if (form.id) await api.patch(`/finance/expenses/${form.id}`, body); else await api.post('/finance/expenses', body);
      setForm(null); setNotice(form.id ? 'Expense updated.' : 'Expense added.'); reload();
    } catch (err) { if (err.status === 422) setErrors(err.details); else setError(err.message); }
  }
  const remove = (x) => api.del(`/finance/expenses/${x.id}`).then(() => { setNotice('Expense deleted.'); reload(); }).catch((e) => setError(e.message));
  async function addCat(e) {
    e.preventDefault(); setError('');
    try { await api.post('/finance/categories', { name: newCat }); setNewCat(''); loadCats(); } catch (err) { setError(err.details ? Object.values(err.details).flat().join(' ') : err.message); }
  }
  const open = (x) => { setErrors({}); setNotice(''); setForm(x ? { id: x.id, categoryId: x.category.id, amount: x.amount, expenseDate: x.expenseDate, description: x.description || '' } : { ...BLANK, categoryId: cats[0]?.id || '' }); };

  return (
    <>
      <div className="section-head"><h2>Expenses</h2><button className="btn btn-primary btn-sm" onClick={() => open(null)}>Add expense</button></div>
      <ErrorNote error={error} />
      {notice && <p className="notice" role="status">{notice}</p>}

      {form && (
        <form className="panel" onSubmit={save} noValidate aria-label={form.id ? 'Edit expense' : 'Add expense'}>
          <h3>{form.id ? 'Edit expense' : 'New expense'}</h3>
          <div className="row3">
            <div className="field"><label>Category<select value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
              {errors.categoryId && <p className="field-error">{errors.categoryId[0]}</p>}</div>
            <Field label="Amount" inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} error={errors.amount} placeholder="12.50" />
            <Field label="Date" type="date" max={todayStr()} value={form.expenseDate} onChange={(e) => setForm({ ...form, expenseDate: e.target.value })} error={errors.expenseDate} />
          </div>
          <Field label="Note (optional)" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} error={errors.description} />
          <button className="btn btn-primary">Save</button> <button type="button" className="btn" onClick={() => setForm(null)}>Cancel</button>
        </form>
      )}

      <div className="tabs" role="tablist" aria-label="Summary period">
        {RANGES.map(([k, l]) => <button key={k} role="tab" aria-selected={range === k} className={range === k ? 'tab active' : 'tab'} onClick={() => { setRange(k); setPage(1); }}>{l}</button>)}
      </div>
      {!summary ? <Loading /> : (
        <div className="split">
          <section>
            <p className="price-big">{money(summary.total)} <span className="small muted">across {summary.count} expense{summary.count === 1 ? '' : 's'}</span></p>
            {summary.byCategory.length === 0 ? <Empty>No expenses in this period.</Empty> : <>
              <h3>By category</h3>
              <Bars rows={summary.byCategory} label={(r) => `${r.name} · ${r.sharePercent}%`} />
            </>}
          </section>
          <section>
            {summary.byMonth.length > 0 && <><h3>By month</h3><Bars rows={summary.byMonth} label={(r) => r.month} /></>}
          </section>
        </div>
      )}

      <h3>All expenses in this period</h3>
      <form className="searchbar" onSubmit={(e) => { e.preventDefault(); setPage(1); reload(); }}>
        <div className="field"><label>Category<select value={filters.categoryId} onChange={(e) => { setPage(1); setFilters({ ...filters, categoryId: e.target.value }); }}><option value="">All</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label></div>
        <Field label="Search notes" value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} />
        <div className="field searchbar-go"><button className="btn">Search</button></div>
      </form>
      {!res ? <Loading /> : res.data.length === 0 ? <Empty>No expenses match.</Empty> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Date</th><th>Category</th><th>Note</th><th className="num">Amount</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{res.data.map((x) => (
            <tr key={x.id}>
              <td>{dateOnly(x.expenseDate)}</td><td>{x.category.name}</td><td className="note-cell">{x.description || <span className="muted">—</span>}</td><td className="num">{money(x.amount)}</td>
              <td className="actions"><button className="btn btn-sm" onClick={() => open(x)}>Edit</button><ConfirmButton label="Delete" confirmLabel="Yes, delete" onConfirm={() => remove(x)} /></td>
            </tr>))}</tbody>
        </table></div>
      )}
      {res && <Pager meta={res.meta} page={page} setPage={setPage} noun="expenses" />}

      <form onSubmit={addCat} className="row3" style={{ marginTop: '1.5rem' }}>
        <Field label="Your own category" value={newCat} onChange={(e) => setNewCat(e.target.value)} placeholder="e.g. Hobbies" />
        <div className="field searchbar-go"><button className="btn">Add category</button></div>
      </form>
    </>
  );
}
