import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, money, when } from '../../services/api.js';
import { StatusBadge, ConfirmButton, Loading, ErrorNote, Empty, Pager } from '../../components/Common.jsx';

export default function MyTickets() {
  const [page, setPage] = useState(1);
  const [res, setRes] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = useCallback(() => { api.get(`/event-reservations?page=${page}`).then(setRes).catch((e) => setError(e.message)); }, [page]);
  useEffect(load, [load]);

  async function cancel(r) {
    setError(''); setNotice('');
    try { await api.patch(`/event-reservations/${r.id}/cancel`, {}); setNotice(`Reservation ${r.reference} cancelled.`); load(); }
    catch (e) { setError(e.message); load(); }
  }

  return (
    <>
      <h2>My tickets</h2>
      <ErrorNote error={error} />
      {notice && <p className="notice" role="status">{notice}</p>}
      {!res ? <Loading /> : res.data.length === 0 ? <Empty>No tickets yet. <Link to="/entertainment">Browse events</Link>.</Empty> : (
        <ul className="cards">
          {res.data.map((r) => (
            <li key={r.id} className="card">
              <div>
                <h3>{r.event.title}</h3>
                <p className="small"><code>{r.reference}</code> <StatusBadge status={r.status} /></p>
                <p className="small">{when(r.event.startsAt)} · {r.event.venue}</p>
                <p className="small">{r.quantity} × {r.ticketType.name}</p>
                {r.status === 'EVENT_CANCELLED' && <p className="small field-error">This event was cancelled by the organiser. Any refund is simulated.</p>}
                {r.canCancel && <p className="small muted">Free cancellation until {when(r.cancelDeadline)}.</p>}
              </div>
              <div className="card-price">
                <strong>{Number(r.total) === 0 ? 'Free' : money(r.total)}</strong>
                {r.canCancel && <ConfirmButton label="Cancel tickets" confirmLabel="Yes, cancel" onConfirm={() => cancel(r)} />}
              </div>
            </li>
          ))}
        </ul>
      )}
      {res && <p className="small muted">{res.meta.policy}</p>}
      {res && <Pager meta={res.meta} page={page} setPage={setPage} noun="reservations" />}
    </>
  );
}
