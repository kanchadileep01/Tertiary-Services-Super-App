import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, money, dateOnly, when } from '../../services/api.js';
import { StatusBadge, ConfirmButton, Loading, ErrorNote, Empty, Pager } from '../../components/Common.jsx';

export default function MyBookings() {
  const [tab, setTab] = useState('upcoming');
  const [page, setPage] = useState(1);
  const [res, setRes] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(() => {
    setRes(null);
    api.get(`/hotel-bookings?when=${tab}&page=${page}`).then(setRes).catch((e) => setError(e.message));
  }, [tab, page]);
  useEffect(load, [load]);

  async function cancel(b) {
    setError(''); setNotice('');
    try { await api.patch(`/hotel-bookings/${b.id}/cancel`, {}); setNotice(`Booking ${b.reference} cancelled.`); load(); }
    catch (e) { setError(e.message); load(); }
  }

  return (
    <>
      <h2>My bookings</h2>
      <div className="tabs" role="tablist">
        {['upcoming', 'past'].map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'tab active' : 'tab'} onClick={() => { setTab(t); setPage(1); }}>{t === 'upcoming' ? 'Upcoming' : 'Past and cancelled'}</button>
        ))}
      </div>
      <ErrorNote error={error} />
      {notice && <p className="notice" role="status">{notice}</p>}
      {!res ? <Loading /> : res.data.length === 0 ? (
        <Empty>{tab === 'upcoming' ? <>No upcoming stays. <Link to="/hospitality">Find a room</Link>.</> : 'Nothing here yet.'}</Empty>
      ) : (
        <ul className="cards">
          {res.data.map((b) => (
            <li key={b.id} className="card">
              <div>
                <h3>{b.property.name} <span className="muted">· {b.room.type}</span></h3>
                <p className="small"><code>{b.reference}</code> <StatusBadge status={b.status} /></p>
                <p className="small">{dateOnly(b.checkIn)} → {dateOnly(b.checkOut)} · {b.nights} night{b.nights > 1 ? 's' : ''} · {b.guestCount} guest{b.guestCount > 1 ? 's' : ''}</p>
                {b.canCancel && <p className="small muted">Free cancellation until {when(b.cancelDeadline)}.</p>}
              </div>
              <div className="card-price">
                <strong>{money(b.total)}</strong>
                {b.canCancel && <ConfirmButton label="Cancel booking" confirmLabel="Yes, cancel it" onConfirm={() => cancel(b)} />}
              </div>
            </li>
          ))}
        </ul>
      )}
      {res && <p className="small muted">{res.meta.policy}</p>}
      {res && <Pager meta={res.meta} page={page} setPage={setPage} noun="bookings" />}
    </>
  );
}
