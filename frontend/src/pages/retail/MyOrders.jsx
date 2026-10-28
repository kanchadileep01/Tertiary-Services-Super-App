import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, money, when } from '../../services/api.js';
import { StatusBadge, Loading, ErrorNote, Empty, Pager } from '../../components/Common.jsx';

export default function MyOrders() {
  const [page, setPage] = useState(1);
  const [res, setRes] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api.get(`/orders?page=${page}`).then(setRes).catch((e) => setError(e.message)); }, [page]);

  return (
    <>
      <h2>My orders</h2>
      <ErrorNote error={error} />
      {!res ? <Loading /> : res.data.length === 0 ? <Empty>No orders yet. <Link to="/retail">Start shopping</Link>.</Empty> : (
        <ul className="cards">
          {res.data.map((o) => (
            <li key={o.id} className="card">
              <div>
                <h3><Link to={`/retail/orders/${o.id}`}>{o.reference}</Link></h3>
                <p className="small"><StatusBadge status={o.status} /></p>
                <p className="small muted">{when(o.createdAt)} · {o.itemCount} item{o.itemCount === 1 ? '' : 's'}</p>
              </div>
              <div className="card-price"><strong>{money(o.total)}</strong><Link className="btn btn-sm" to={`/retail/orders/${o.id}`}>Details</Link></div>
            </li>
          ))}
        </ul>
      )}
      {res && <p className="small muted">{res.meta.policy}</p>}
      {res && <Pager meta={res.meta} page={page} setPage={setPage} noun="orders" />}
    </>
  );
}
