import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, money } from '../../services/api.js';
import { Loading, ErrorNote, Empty } from '../../components/Common.jsx';
import TxnTable from './TxnTable.jsx';

export function Bars({ rows, label = (r) => r.name }) {
  const max = Math.max(...rows.map((r) => Number(r.total)), 0.01);
  return (
    <ul className="bars">
      {rows.map((r) => (
        <li key={label(r)}>
          <span className="bar-label">{label(r)}</span>
          <span className="bar-track"><span className="bar-fill" style={{ width: `${Math.max(2, (Number(r.total) / max) * 100)}%` }} /></span>
          <span className="bar-val">{money(r.total)}</span>
        </li>
      ))}
    </ul>
  );
}

export default function FinanceOverview() {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api.get('/finance/overview').then((r) => setD(r.data)).catch((e) => setError(e.message)); }, []);
  if (error) return <ErrorNote error={error} />;
  if (!d) return <Loading />;
  const month = new Date(`${d.month.from}T00:00:00Z`).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });

  return (
    <>
      <div className="stats">
        <div className="stat"><span className="stat-num">{money(d.wallet.balance)}</span><span className="stat-label">Demo wallet balance <span className="sim-tag">demo</span></span></div>
        <div className="stat"><span className="stat-num">{money(d.month.total)}</span><span className="stat-label">Spent in {month} ({d.month.count} expense{d.month.count === 1 ? '' : 's'})</span></div>
      </div>
      <p><Link className="btn btn-primary btn-sm" to="/finance/expenses">Add an expense</Link> <Link className="btn btn-sm" to="/finance/wallet">Top up or transfer</Link></p>

      <div className="split">
        <section>
          <h2>Where it went this month</h2>
          {d.topCategories.length === 0 ? <Empty>No expenses yet this month. <Link to="/finance/expenses">Add one</Link> to see your spending.</Empty> : <Bars rows={d.topCategories} />}
        </section>
        <section>
          <h2>Recent wallet activity</h2>
          {d.recent.length === 0 ? <Empty>No wallet activity yet.</Empty> : <TxnTable rows={d.recent} />}
          <p className="small"><Link to="/finance/wallet">All transactions</Link></p>
        </section>
      </div>
    </>
  );
}
