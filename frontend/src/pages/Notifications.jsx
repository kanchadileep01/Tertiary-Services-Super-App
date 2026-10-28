import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, when } from '../services/api.js';
import { Loading, ErrorNote, Empty, Pager } from '../components/Common.jsx';

const LINKS = { hotel_booking: '/hospitality/bookings', event_reservation: '/entertainment/tickets', order: '/retail/orders', demo_transaction: '/finance/wallet' };

export default function Notifications() {
  const [page, setPage] = useState(1);
  const [res, setRes] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => api.get(`/notifications?page=${page}`).then(setRes).catch((e) => setError(e.message)), [page]);
  useEffect(() => { load(); }, [load]);

  const readAll = () => api.post('/notifications/read-all', {}).then(() => { load(); window.dispatchEvent(new Event('tssa:notifications')); }).catch((e) => setError(e.message));

  return (
    <div className="narrow">
      <div className="section-head"><h1>Notifications</h1>{res?.meta.unread > 0 && <button className="btn btn-sm" onClick={readAll}>Mark all as read</button>}</div>
      <ErrorNote error={error} />
      {!res ? <Loading /> : res.data.length === 0 ? <Empty>Nothing yet. Bookings, tickets and cancellations will show up here.</Empty> : (
        <ul className="notes">
          {res.data.map((n) => (
            <li key={n.id} className={n.readAt ? '' : 'unread'}>
              <strong>{n.title}</strong>
              {n.body && <p className="small">{n.body}</p>}
              <p className="small muted">{when(n.createdAt)}{LINKS[n.relatedType] && <> · <Link to={LINKS[n.relatedType]}>View</Link></>}</p>
            </li>
          ))}
        </ul>
      )}
      {res && <Pager meta={res.meta} page={page} setPage={setPage} noun="notifications" />}
    </div>
  );
}
