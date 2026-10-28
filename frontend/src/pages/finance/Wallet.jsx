import { useCallback, useEffect, useRef, useState } from 'react';
import { api, money, newKey } from '../../services/api.js';
import Field from '../../components/Field.jsx';
import { Loading, ErrorNote, Empty, Pager, statusLabel } from '../../components/Common.jsx';
import TxnTable from './TxnTable.jsx';

function MoveForm({ kind, wallet, onDone }) {
  const [f, setF] = useState({ amount: '', toEmail: '', note: '' });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [done, setDone] = useState(null);
  const [busy, setBusy] = useState(false);
  const key = useRef(newKey());
  const set = (k) => (e) => { key.current = newKey(); setF({ ...f, [k]: e.target.value }); };
  const titles = { 'top-up': 'Add demo funds', withdraw: 'Withdraw demo funds', transfer: 'Send to another user' };

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErrors({}); setError(''); setDone(null);
    try {
      const body = kind === 'transfer' ? { toEmail: f.toEmail.trim(), amount: f.amount, ...(f.note.trim() ? { note: f.note.trim() } : {}) } : { amount: f.amount };
      const path = kind === 'transfer' ? '/finance/transfers' : `/finance/wallet/${kind}`;
      const r = await api.post(path, body, { 'Idempotency-Key': key.current });
      setDone(r.data); setF({ amount: '', toEmail: '', note: '' }); key.current = newKey(); onDone();
    } catch (err) { if (err.status === 422) setErrors(err.details); else setError(err.message); key.current = newKey(); }
    finally { setBusy(false); }
  }

  return (
    <form className="panel" onSubmit={submit} noValidate aria-label={titles[kind]}>
      <h3>{titles[kind]}</h3>
      <ErrorNote error={error} />
      {kind === 'transfer' && <Field label="Recipient’s email" type="email" value={f.toEmail} onChange={set('toEmail')} error={errors.toEmail} autoComplete="off" />}
      <Field label="Amount" inputMode="decimal" value={f.amount} onChange={set('amount')} error={errors.amount} placeholder="25.00" hint={`Up to ${money(wallet.limits.perTransaction)} each time.`} />
      {kind === 'transfer' && <Field label="Note (optional)" value={f.note} onChange={set('note')} error={errors.note} />}
      {done && <p className="notice" role="status">Done: <code>{done.transaction.reference}</code>. New balance {money(done.wallet.balance)} <span className="sim-tag">demo</span></p>}
      <button className="btn btn-primary" disabled={busy}>{busy ? 'Working…' : titles[kind]}</button>
    </form>
  );
}

export default function Wallet() {
  const [wallet, setWallet] = useState(null);
  const [tab, setTab] = useState('top-up');
  const [filters, setFilters] = useState({ type: '', status: '' });
  const [page, setPage] = useState(1);
  const [res, setRes] = useState(null);
  const [error, setError] = useState('');

  const loadWallet = useCallback(() => api.get('/finance/wallet').then((r) => setWallet(r.data)).catch((e) => setError(e.message)), []);
  const loadTxns = useCallback(() => {
    const qs = new URLSearchParams({ page }); if (filters.type) qs.set('type', filters.type); if (filters.status) qs.set('status', filters.status);
    api.get(`/finance/transactions?${qs}`).then(setRes).catch((e) => setError(e.message));
  }, [page, filters]);
  useEffect(() => { loadWallet(); }, [loadWallet]);
  useEffect(() => { loadTxns(); }, [loadTxns]);
  const refresh = () => { loadWallet(); loadTxns(); };

  if (!wallet) return <><ErrorNote error={error} />{!error && <Loading />}</>;
  return (
    <>
      <div className="stats"><div className="stat"><span className="stat-num">{money(wallet.balance)}</span><span className="stat-label">Demo wallet balance <span className="sim-tag">demo</span></span></div></div>
      <ErrorNote error={error} />
      <div className="tabs" role="tablist">
        {[['top-up', 'Add funds'], ['withdraw', 'Withdraw'], ['transfer', 'Transfer']].map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'tab active' : 'tab'} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      <div className="narrow"><MoveForm key={tab} kind={tab} wallet={wallet} onDone={refresh} /></div>

      <h2>Transaction history</h2>
      <form className="searchbar" onSubmit={(e) => { e.preventDefault(); setPage(1); loadTxns(); }}>
        <div className="field"><label>Type<select value={filters.type} onChange={(e) => { setPage(1); setFilters({ ...filters, type: e.target.value }); }}><option value="">All</option>{['CREDIT', 'DEBIT', 'TRANSFER_IN', 'TRANSFER_OUT', 'REVERSAL'].map((t) => <option key={t} value={t}>{statusLabel(t)}</option>)}</select></label></div>
        <div className="field"><label>Status<select value={filters.status} onChange={(e) => { setPage(1); setFilters({ ...filters, status: e.target.value }); }}><option value="">All</option>{['DEMO_COMPLETED', 'REVERSED', 'PENDING', 'FAILED'].map((t) => <option key={t} value={t}>{statusLabel(t)}</option>)}</select></label></div>
      </form>
      {!res ? <Loading /> : res.data.length === 0 ? <Empty>No transactions match.</Empty> : <TxnTable rows={res.data} />}
      {res && <Pager meta={res.meta} page={page} setPage={setPage} noun="transactions" />}
    </>
  );
}
