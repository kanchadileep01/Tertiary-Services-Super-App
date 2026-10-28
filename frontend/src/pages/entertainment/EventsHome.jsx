import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, money, when } from '../../services/api.js';
import Field from '../../components/Field.jsx';
import { Loading, ErrorNote, Empty, Pager } from '../../components/Common.jsx';

export default function EventsHome() {
  const [form, setForm] = useState({ q: '', category: '', city: '', from: '', to: '' });
  const [applied, setApplied] = useState(form);
  const [cats, setCats] = useState([]);
  const [page, setPage] = useState(1);
  const [res, setRes] = useState(null);
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  useEffect(() => { api.get('/events/categories').then((r) => setCats(r.data)).catch(() => {}); }, []);
  useEffect(() => {
    const qs = new URLSearchParams({ page });
    for (const [k, v] of Object.entries(applied)) if (v) qs.set(k, v);
    setRes(null); setError('');
    api.get(`/events?${qs}`).then(setRes).catch((e) => { setError(e.message); setRes({ data: [], meta: { total: 0, pageSize: 20 } }); });
  }, [applied, page]);

  return (
    <>
      <form className="searchbar" onSubmit={(e) => { e.preventDefault(); setPage(1); setApplied(form); }} aria-label="Find events">
        <Field label="Search" value={form.q} onChange={set('q')} placeholder="Event or venue" />
        <div className="field"><label>Category
          <select value={form.category} onChange={set('category')}><option value="">All</option>{cats.map((c) => <option key={c}>{c}</option>)}</select>
        </label></div>
        <Field label="City" value={form.city} onChange={set('city')} />
        <Field label="From" type="date" value={form.from} onChange={set('from')} />
        <Field label="To" type="date" value={form.to} onChange={set('to')} />
        <div className="field searchbar-go"><button className="btn btn-primary">Find events</button></div>
      </form>
      <ErrorNote error={error} />
      {!res ? <Loading what="Loading events…" /> : res.data.length === 0 ? <Empty>No upcoming events match. Try clearing a filter.</Empty> : (
        <ul className="cards">
          {res.data.map((e) => (
            <li key={e.id} className="card">
              <div>
                <h3><Link to={`/entertainment/events/${e.id}`}>{e.title}</Link></h3>
                <p className="small">{when(e.startsAt)} · {e.venue}{e.city ? `, ${e.city}` : ''}</p>
                {e.category && <p className="small muted">{e.category}</p>}
              </div>
              <div className="card-price">
                {e.fromPrice != null && <><span className="muted small">from </span><strong>{Number(e.fromPrice) === 0 ? 'Free' : money(e.fromPrice)}</strong></>}
                <span className="small">{e.remaining === 0 ? 'Sold out' : !e.saleOpen ? 'Sales closed' : `${e.remaining} left`}</span>
                <Link className="btn btn-sm" to={`/entertainment/events/${e.id}`}>{e.saleOpen ? 'Get tickets' : 'Details'}</Link>
              </div>
            </li>
          ))}
        </ul>
      )}
      {res && <Pager meta={res.meta} page={page} setPage={setPage} noun="events" />}
    </>
  );
}
