import { useEffect, useState } from 'react';
import { api, when } from '../services/api.js';
import AdminNav from '../components/AdminNav.jsx';

export default function AdminAudit() {
  const [rows, setRows] = useState(null);
  const [meta, setMeta] = useState({ page: 1, pageSize: 25, total: 0 });
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get(`/admin/audit-logs?page=${page}&pageSize=25`).then((r) => { setRows(r.data); setMeta(r.meta); }).catch((e) => setError(e.message));
  }, [page]);

  const pages = Math.max(1, Math.ceil(meta.total / meta.pageSize));
  // MySQL returns JSON columns as objects; MariaDB returns text. Handle both.
  const meta2 = (m) => (m == null ? '' : typeof m === 'string' ? m : JSON.stringify(m));

  return (
    <>
      <h1>Audit log</h1>
      <AdminNav />
      {error && <p className="form-error" role="alert">{error}</p>}
      {!rows ? <p className="muted" role="status">Loading audit log…</p> : rows.length === 0 ? <p className="empty">No audit events yet.</p> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Target</th><th>Result</th><th>Details</th></tr></thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id}>
                  <td>{when(a.createdAt)}</td>
                  <td>{a.actorEmail || 'system / anonymous'}</td>
                  <td><code>{a.action}</code></td>
                  <td>{a.entityType}{a.entityId ? ` #${a.entityId}` : ''}</td>
                  <td><span className={`badge ${a.outcome !== 'SUCCESS' ? 'badge-warn' : ''}`}>{a.outcome.toLowerCase()}</span></td>
                  <td className="details"><code>{meta2(a.metadata)}</code></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="pager">
        <button className="btn btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
        <span className="muted small">Page {page} of {pages} · {meta.total} events</span>
        <button className="btn btn-sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
      </div>
    </>
  );
}
