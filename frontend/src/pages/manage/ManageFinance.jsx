import { useCallback, useEffect, useState } from 'react';
import { api, money, when } from '../../services/api.js';
import SimulatedBanner from '../../components/SimulatedBanner.jsx';
import Field from '../../components/Field.jsx';
import { StatusBadge, Loading, ErrorNote, Empty, Pager, statusLabel } from '../../components/Common.jsx';

function ReverseControl({ t, onDone, onError }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  if (!open) return <button className="btn btn-sm" onClick={() => setOpen(true)}>Reverse</button>;
  async function go(e) {
    e.preventDefault(); setBusy(true);
    try { await api.post(`/admin/finance/transactions/${t.id}/reverse`, { reason }); setOpen(false); setReason(''); onDone(); }
    catch (err) { onError(err.details?.reason?.[0] || err.message); } finally { setBusy(false); }
  }
  return (
    <form className="confirm" onSubmit={go}>
      <label className="sr-only" htmlFor={`why-${t.id}`}>Reason for reversing {t.reference}</label>
      <input id={`why-${t.id}`} className="mini wide" placeholder="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} />
      <button className="btn btn-sm btn-danger" disabled={busy || reason.trim().length < 3}>{busy ? 'Working…' : 'Confirm reversal'}</button>
      <button type="button" className="btn btn-sm" onClick={() => setOpen(false)}>Keep it</button>
    </form>
  );
}

export default function ManageFinance() {
  const [summary, setSummary] = useState(null);
  const [filters, setFilters] = useState({ type: '', status: '', q: '' });
  const [applied, setApplied] = useState(filters);
  const [page, setPage] = useState(1);
  const [res, setRes] = useState(null);
  const [check, setCheck] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadSummary = useCallback(() => api.get('/admin/finance/summary').then((r) => setSummary(r.data)).catch((e) => setError(e.message)), []);
  const load = useCallback(() => {
    const qs = new URLSearchParams({ page }); for (const [k, v] of Object.entries(applied)) if (v) qs.set(k, v);
    api.get(`/admin/finance/transactions?${qs}`).then(setRes).catch((e) => setError(e.message));
  }, [applied, page]);
  useEffect(() => { loadSummary(); }, [loadSummary]);
  useEffect(load, [load]);

  const runCheck = () => api.get('/admin/finance/reconcile').then((r) => setCheck(r.data)).catch((e) => setError(e.message));

  return (
    <>
      <SimulatedBanner />
      <h2>Finance oversight</h2>
      <p className="muted small">You see totals and masked identities only. Reversals add new ledger entries; nothing is ever edited or deleted.</p>
      <ErrorNote error={error} />
      {notice && <p className="notice" role="status">{notice}</p>}
      {summary && (
        <div className="stats">
          <div className="stat"><span className="stat-num">{summary.wallets}</span><span className="stat-label">Demo wallets</span></div>
          <div className="stat"><span className="stat-num">{money(summary.totalDemoBalance)}</span><span className="stat-label">Total demo balance</span></div>
          <div className="stat"><span className="stat-num">{summary.expenses.count}</span><span className="stat-label">Expenses logged ({money(summary.expenses.total)})</span></div>
          {summary.transactionsByType.map((t) => <div className="stat" key={t.type}><span className="stat-num">{t.count}</span><span className="stat-label">{statusLabel(t.type)} ({money(t.total)})</span></div>)}
        </div>
      )}
      <p>
        <button className="btn btn-sm" onClick={runCheck}>Run ledger check</button>{' '}
        {check && (check.ok ? <span className="notice">All {check.checkedWallets} wallets match their ledger.</span> : <span className="form-error">{check.mismatches.length} wallet(s) don’t match their ledger: {check.mismatches.map((m) => `#${m.walletId}`).join(', ')}</span>)}
      </p>

      <h3>Transactions</h3>
      <form className="searchbar" onSubmit={(e) => { e.preventDefault(); setPage(1); setApplied(filters); }}>
        <Field label="Reference" value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} placeholder="DT-…" />
        <div className="field"><label>Type<select value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value })}><option value="">All</option>{['CREDIT', 'DEBIT', 'TRANSFER_IN', 'TRANSFER_OUT', 'REVERSAL'].map((t) => <option key={t} value={t}>{statusLabel(t)}</option>)}</select></label></div>
        <div className="field"><label>Status<select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}><option value="">All</option>{['DEMO_COMPLETED', 'REVERSED'].map((t) => <option key={t} value={t}>{statusLabel(t)}</option>)}</select></label></div>
        <div className="field searchbar-go"><button className="btn btn-primary">Filter</button></div>
      </form>
      {!res ? <Loading /> : res.data.length === 0 ? <Empty>No transactions match.</Empty> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>When</th><th>Reference</th><th>Account</th><th>Type</th><th className="num">Amount</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{res.data.map((t) => (
            <tr key={t.id}>
              <td>{when(t.createdAt)}</td><td><code>{t.reference}</code></td>
              <td>{t.holder}<div className="small muted">{t.holderEmail}</div></td>
              <td>{statusLabel(t.type)}</td>
              <td className={`num ${t.direction === 'IN' ? 'amt-in' : 'amt-out'}`}>{t.direction === 'IN' ? '+' : '−'}{money(t.amount)}<span className="sim-tag">demo</span></td>
              <td><StatusBadge status={t.status} /></td>
              <td className="actions">{t.reversible && <ReverseControl t={t} onError={setError} onDone={() => { setError(''); setNotice(`Reversed ${t.reference}.`); load(); loadSummary(); }} />}</td>
            </tr>))}</tbody>
        </table></div>
      )}
      {res && <Pager meta={res.meta} page={page} setPage={setPage} noun="transactions" />}
    </>
  );
}
