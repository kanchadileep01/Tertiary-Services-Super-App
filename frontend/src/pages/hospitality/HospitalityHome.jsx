import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, money, addDaysStr, todayStr } from '../../services/api.js';
import Field from '../../components/Field.jsx';
import { Loading, ErrorNote, Empty, Pager } from '../../components/Common.jsx';

export default function HospitalityHome() {
  const [params, setParams] = useSearchParams();
  const [form, setForm] = useState({
    checkIn: params.get('checkIn') || '', checkOut: params.get('checkOut') || '',
    guests: params.get('guests') || '', maxPrice: params.get('maxPrice') || '', q: params.get('q') || '',
  });
  const [page, setPage] = useState(1);
  const [res, setRes] = useState(null);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  useEffect(() => {
    const qs = new URLSearchParams();
    for (const [k, v] of params.entries()) if (v) qs.set(k, v);
    qs.set('page', page);
    setRes(null); setError(''); setFieldErrors({});
    api.get(`/rooms?${qs}`).then(setRes).catch((e) => { if (e.status === 422) setFieldErrors(e.details); else setError(e.message); setRes({ data: [], meta: { total: 0, pageSize: 20 } }); });
  }, [params, page]);

  function submit(e) {
    e.preventDefault();
    const next = {};
    for (const [k, v] of Object.entries(form)) if (v) next[k] = v;
    if ((next.checkIn && !next.checkOut) || (!next.checkIn && next.checkOut)) { setFieldErrors({ checkOut: ['Choose both check-in and check-out dates.'] }); return; }
    setPage(1); setParams(next);
  }

  const dated = params.get('checkIn') && params.get('checkOut');

  return (
    <>
      <form className="searchbar" onSubmit={submit} noValidate aria-label="Find a room">
        <Field label="Check-in" type="date" min={todayStr()} value={form.checkIn} onChange={set('checkIn')} error={fieldErrors.checkIn} />
        <Field label="Check-out" type="date" min={form.checkIn || todayStr()} value={form.checkOut} onChange={set('checkOut')} error={fieldErrors.checkOut} />
        <Field label="Guests" type="number" min="1" max="20" value={form.guests} onChange={set('guests')} />
        <Field label="Max price / night" type="number" min="0" value={form.maxPrice} onChange={set('maxPrice')} />
        <Field label="Hotel or area" value={form.q} onChange={set('q')} placeholder="e.g. Harbour" />
        <div className="field searchbar-go"><button className="btn btn-primary">Search rooms</button></div>
      </form>
      <p className="muted small">Try <button className="linklike" onClick={() => { const n = { checkIn: addDaysStr(14), checkOut: addDaysStr(16), guests: '2' }; setForm({ ...form, ...n }); setParams(n); }}>2 nights, 2 weeks from now</button>.</p>

      <ErrorNote error={error} />
      {!res ? <Loading what="Finding rooms…" /> : res.data.length === 0 ? (
        <Empty>No rooms match those dates and filters. Try different dates, fewer guests, or a higher price limit.</Empty>
      ) : (
        <ul className="cards">
          {res.data.map((r) => {
            const to = `/hospitality/rooms/${r.id}?${new URLSearchParams({ ...(dated ? { checkIn: params.get('checkIn'), checkOut: params.get('checkOut') } : {}), guests: params.get('guests') || '' })}`;
            return (
              <li key={r.id} className="card">
                <div>
                  <h3><Link to={to}>{r.roomType}</Link> <span className="muted">at {r.propertyName}</span></h3>
                  <p className="muted small">{r.location} · sleeps {r.capacity}{r.amenities ? ` · ${r.amenities}` : ''}</p>
                </div>
                <div className="card-price">
                  <strong>{money(r.nightlyPrice)}</strong><span className="muted small"> / night</span>
                  {r.stayTotal && <div className="small">{money(r.stayTotal)} for {r.nights} night{r.nights > 1 ? 's' : ''}</div>}
                  <Link className="btn btn-primary btn-sm" to={to}>{dated ? 'Book' : 'View'}</Link>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {res && <Pager meta={res.meta} page={page} setPage={setPage} noun="rooms" />}
    </>
  );
}
