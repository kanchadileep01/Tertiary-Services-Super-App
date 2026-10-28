import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import AdminNav from '../components/AdminNav.jsx';

export default function AdminUsers() {
  const { user: me } = useAuth();
  const [rows, setRows] = useState(null);
  const [meta, setMeta] = useState({ page: 1, pageSize: 20, total: 0 });
  const [roles, setRoles] = useState([]);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState(null); // { id, roles:Set }
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(() => {
    api.get(`/admin/users?page=${page}&pageSize=20${q ? `&q=${encodeURIComponent(q)}` : ''}`)
      .then((r) => { setRows(r.data); setMeta(r.meta); }).catch((e) => setError(e.message));
  }, [page, q]);

  useEffect(load, [load]);
  useEffect(() => { api.get('/admin/roles').then((r) => setRoles(r.data)).catch(() => {}); }, []);

  async function save(u, patch) {
    setError(''); setNotice('');
    try { await api.patch(`/admin/users/${u.id}`, patch); setNotice(`Updated ${u.email}.`); setEditing(null); load(); }
    catch (e) { setError(e.message); }
  }

  const pages = Math.max(1, Math.ceil(meta.total / meta.pageSize));

  return (
    <>
      <h1>Users and roles</h1>
      <AdminNav />
      <form className="search" onSubmit={(e) => { e.preventDefault(); setPage(1); load(); }} role="search">
        <label className="sr-only" htmlFor="user-q">Search users</label>
        <input id="user-q" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search by name or email" />
      </form>
      {error && <p className="form-error" role="alert">{error}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}
      {!rows ? <p className="muted" role="status">Loading users…</p> : rows.length === 0 ? <p className="empty">No users match “{q}”.</p> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Name</th><th>Email</th><th>Roles</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id}>
                  <td>{u.name}</td>
                  <td>{u.email}</td>
                  <td>
                    {editing?.id === u.id ? (
                      <fieldset className="role-edit">
                        <legend className="sr-only">Roles for {u.email}</legend>
                        {roles.map((r) => (
                          <label key={r}><input type="checkbox" checked={editing.roles.has(r)}
                            onChange={() => { const s = new Set(editing.roles); s.has(r) ? s.delete(r) : s.add(r); setEditing({ id: u.id, roles: s }); }} /> {r}</label>
                        ))}
                      </fieldset>
                    ) : u.roles.join(', ') || '—'}
                  </td>
                  <td><span className={`badge ${u.status === 'SUSPENDED' ? 'badge-warn' : ''}`}>{u.status.toLowerCase()}</span></td>
                  <td className="actions">
                    {editing?.id === u.id ? (
                      <>
                        <button className="btn btn-primary btn-sm" disabled={editing.roles.size === 0} onClick={() => save(u, { roles: [...editing.roles] })}>Save roles</button>
                        <button className="btn btn-sm" onClick={() => setEditing(null)}>Cancel</button>
                      </>
                    ) : (
                      <>
                        <button className="btn btn-sm" onClick={() => setEditing({ id: u.id, roles: new Set(u.roles) })}>Edit roles</button>
                        {u.id !== me.id && (
                          <button className="btn btn-sm" onClick={() => save(u, { status: u.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE' })}>
                            {u.status === 'ACTIVE' ? 'Suspend' : 'Reactivate'}
                          </button>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="pager">
        <button className="btn btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
        <span className="muted small">Page {page} of {pages} · {meta.total} users</span>
        <button className="btn btn-sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
      </div>
    </>
  );
}
