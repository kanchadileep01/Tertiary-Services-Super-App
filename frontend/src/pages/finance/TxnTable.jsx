import { money, when } from '../../services/api.js';
import { StatusBadge, statusLabel } from '../../components/Common.jsx';

// One transaction table for overview + wallet history. "demo" tag on every amount keeps the simulation visible.
export default function TxnTable({ rows }) {
  return (
    <div className="table-wrap"><table className="table">
      <thead><tr><th>Date</th><th>Reference</th><th>What</th><th>With</th><th className="num">Amount</th><th>Status</th></tr></thead>
      <tbody>{rows.map((t) => (
        <tr key={t.id}>
          <td>{when(t.createdAt)}</td>
          <td><code>{t.reference}</code></td>
          <td>{statusLabel(t.type)}<div className="small muted">{t.description}</div></td>
          <td>{t.counterparty || '—'}</td>
          <td className={`num ${t.direction === 'IN' ? 'amt-in' : 'amt-out'}`}>{t.direction === 'IN' ? '+' : '−'}{money(t.amount)}<span className="sim-tag">demo</span></td>
          <td><StatusBadge status={t.status} /></td>
        </tr>))}</tbody>
    </table></div>
  );
}
