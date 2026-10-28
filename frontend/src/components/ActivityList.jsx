import { useEffect, useState } from 'react';
import { api, money, when } from '../services/api.js';
import { MODULE_BY_KEY } from '../modules.js';

export default function ActivityList({ limit = 10 }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get(`/dashboard/activity?limit=${limit}`).then((r) => setRows(r.data)).catch((e) => setError(e.message));
  }, [limit]);

  if (error) return <p className="form-error" role="alert">{error}</p>;
  if (!rows) return <p className="muted" role="status">Loading activity…</p>;
  if (rows.length === 0) {
    return <p className="empty">No activity yet. Pick a service above to make your first booking, reservation, or order.</p>;
  }
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>Service</th><th>What</th><th>Reference</th><th>Date</th><th className="num">Amount</th><th>Status</th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const m = MODULE_BY_KEY[r.module];
            return (
              <tr key={`${r.module}-${r.reference}`}>
                <td><span className={`dot mod-${m.key}`} aria-hidden="true" />{m.label}</td>
                <td>{r.type}</td>
                <td><code>{r.reference}</code></td>
                <td>{when(r.created_at)}</td>
                <td className="num">{r.amount == null ? '—' : money(r.amount)}{r.module === 'FINANCE' && <span className="sim-tag">demo</span>}</td>
                <td><span className="badge">{r.status.replace(/_/g, ' ').toLowerCase()}</span></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
