import { useState } from 'react';
import { NavLink } from 'react-router-dom';

export const statusLabel = (s) => String(s || '').replace(/_/g, ' ').toLowerCase();

export function StatusBadge({ status }) {
  const bad = ['CANCELLED', 'EVENT_CANCELLED', 'NO_SHOW', 'SUSPENDED', 'INACTIVE'].includes(status);
  const good = ['CONFIRMED', 'RESERVED', 'PUBLISHED', 'ACTIVE', 'CHECKED_IN'].includes(status);
  return <span className={`badge ${bad ? 'badge-warn' : good ? 'badge-ok' : ''}`}>{statusLabel(status)}</span>;
}

export function ModuleNav({ items, module }) {
  return (
    <nav aria-label={`${module} sections`} className={`subnav mod-${module}`}>
      {items.map(([to, label, end]) => <NavLink key={to} to={to} end={end}>{label}</NavLink>)}
    </nav>
  );
}

export function Pager({ meta, page, setPage, noun = 'items' }) {
  const pages = Math.max(1, Math.ceil((meta?.total || 0) / (meta?.pageSize || 20)));
  if (pages <= 1) return null;
  return (
    <div className="pager">
      <button className="btn btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
      <span className="muted small">Page {page} of {pages} · {meta.total} {noun}</span>
      <button className="btn btn-sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
    </div>
  );
}

// Two-step destructive action: nobody cancels a booking with a single stray click.
export function ConfirmButton({ label, confirmLabel, onConfirm, small = true, danger = true }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!asking) return <button className={`btn ${small ? 'btn-sm' : ''}`} onClick={() => setAsking(true)}>{label}</button>;
  return (
    <span className="confirm" role="group" aria-label="Confirm action">
      <button className={`btn ${small ? 'btn-sm' : ''} ${danger ? 'btn-danger' : 'btn-primary'}`} disabled={busy}
        onClick={async () => { setBusy(true); try { await onConfirm(); } finally { setBusy(false); setAsking(false); } }}>
        {busy ? 'Working…' : confirmLabel || 'Yes, confirm'}
      </button>
      <button className={`btn ${small ? 'btn-sm' : ''}`} disabled={busy} onClick={() => setAsking(false)}>Keep it</button>
    </span>
  );
}

export const Loading = ({ what = 'Loading…' }) => <p className="muted" role="status">{what}</p>;
export const ErrorNote = ({ error }) => (error ? <p className="form-error" role="alert">{error}</p> : null);
export const Empty = ({ children }) => <p className="empty">{children}</p>;

export function SelectField({ label, children, ...props }) {
  return (
    <div className="field">
      <label>{label}<select {...props}>{children}</select></label>
    </div>
  );
}
