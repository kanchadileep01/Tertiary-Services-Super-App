import { useCallback, useEffect, useState } from 'react';
import { api, money, when, toIso, toLocalInput } from '../../services/api.js';
import Field from '../../components/Field.jsx';
import { StatusBadge, ConfirmButton, Loading, ErrorNote, Empty, Pager } from '../../components/Common.jsx';

const BLANK = { title: '', venue: '', city: '', category: '', description: '', startsAt: '', endsAt: '', saleCutoff: '' };

function EventForm({ initial, onDone, onCancel }) {
  const [f, setF] = useState(initial);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault(); setErrors({}); setError('');
    const body = {
      title: f.title, venue: f.venue, city: f.city || null, category: f.category || null, description: f.description || null,
      startsAt: toIso(f.startsAt), endsAt: toIso(f.endsAt), saleCutoff: toIso(f.saleCutoff),
    };
    try {
      if (f.id) await api.patch(`/admin/events/${f.id}`, body); else await api.post('/admin/events', body);
      onDone();
    } catch (err) { if (err.status === 422) setErrors(err.details); else setError(err.message); }
  }

  return (
    <form className="panel" onSubmit={submit} noValidate>
      <h3>{f.id ? 'Edit event' : 'New event (saved as a draft)'}</h3>
      <ErrorNote error={error} />
      <Field label="Title" value={f.title} onChange={set('title')} error={errors.title} />
      <div className="row2">
        <Field label="Venue" value={f.venue} onChange={set('venue')} error={errors.venue} />
        <Field label="City" value={f.city || ''} onChange={set('city')} error={errors.city} />
      </div>
      <Field label="Category" value={f.category || ''} onChange={set('category')} hint="e.g. Music, Community, Sport" />
      <Field label="Description" value={f.description || ''} onChange={set('description')} />
      <div className="row3">
        <Field label="Starts" type="datetime-local" value={f.startsAt} onChange={set('startsAt')} error={errors.startsAt} />
        <Field label="Ends" type="datetime-local" value={f.endsAt} onChange={set('endsAt')} error={errors.endsAt} />
        <Field label="Ticket sales close" type="datetime-local" value={f.saleCutoff} onChange={set('saleCutoff')} error={errors.saleCutoff} />
      </div>
      <button className="btn btn-primary">Save event</button> <button type="button" className="btn" onClick={onCancel}>Cancel</button>
    </form>
  );
}

function Tickets({ event, onChange }) {
  const [rows, setRows] = useState(null);
  const [form, setForm] = useState({ name: '', price: '', capacity: '' });
  const [edit, setEdit] = useState(null);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const load = useCallback(() => api.get(`/admin/events/${event.id}/ticket-types`).then((r) => setRows(r.data)).catch((e) => setError(e.message)), [event.id]);
  useEffect(() => { setRows(null); load(); }, [load]);

  async function add(e) {
    e.preventDefault(); setErrors({}); setError('');
    try { await api.post(`/admin/events/${event.id}/ticket-types`, { name: form.name, price: form.price, capacity: Number(form.capacity) }); setForm({ name: '', price: '', capacity: '' }); load(); onChange(); }
    catch (err) { if (err.status === 422) setErrors(err.details); else setError(err.message); }
  }
  async function saveEdit() {
    setError('');
    try { await api.patch(`/admin/ticket-types/${edit.id}`, { price: edit.price, capacity: Number(edit.capacity) }); setEdit(null); load(); onChange(); }
    catch (err) { setError(err.details ? Object.values(err.details).flat().join(' ') : err.message); }
  }

  return (
    <div className="panel">
      <h3>Ticket types for {event.title}</h3>
      <ErrorNote error={error} />
      {!rows ? <Loading /> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Name</th><th className="num">Price</th><th className="num">Reserved</th><th className="num">Capacity</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{rows.map((t) => (
            <tr key={t.id}>
              <td>{t.name}</td>
              <td className="num">{edit?.id === t.id ? <input aria-label="Price" className="mini" value={edit.price} onChange={(e) => setEdit({ ...edit, price: e.target.value })} /> : money(t.price)}</td>
              <td className="num">{t.sold}</td>
              <td className="num">{edit?.id === t.id ? <input aria-label="Capacity" className="mini" type="number" value={edit.capacity} onChange={(e) => setEdit({ ...edit, capacity: e.target.value })} /> : t.capacity}</td>
              <td className="actions">{edit?.id === t.id ? <><button className="btn btn-primary btn-sm" onClick={saveEdit}>Save</button><button className="btn btn-sm" onClick={() => setEdit(null)}>Cancel</button></>
                : <button className="btn btn-sm" onClick={() => setEdit({ id: t.id, price: t.price, capacity: t.capacity })}>Edit</button>}</td>
            </tr>))}</tbody>
        </table></div>
      )}
      <p className="small muted">Capacity can’t go below the number already reserved.</p>
      <form onSubmit={add} noValidate className="row3">
        <Field label="New ticket type" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} error={errors.name} placeholder="General" />
        <Field label="Price" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} error={errors.price} placeholder="15.00" />
        <Field label="Capacity" type="number" min="1" value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} error={errors.capacity} />
        <div className="field searchbar-go"><button className="btn">Add ticket type</button></div>
      </form>
    </div>
  );
}

function Attendees({ event }) {
  const [page, setPage] = useState(1);
  const [res, setRes] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api.get(`/admin/events/${event.id}/reservations?page=${page}`).then(setRes).catch((e) => setError(e.message)); }, [event.id, page]);
  return (
    <div className="panel">
      <div className="section-head"><h3>Attendees for {event.title}</h3><a className="btn btn-sm" href={`/api/v1/admin/events/${event.id}/reservations.csv`}>Download CSV</a></div>
      <ErrorNote error={error} />
      {!res ? <Loading /> : res.data.length === 0 ? <Empty>No reservations yet.</Empty> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Reference</th><th>Name</th><th>Ticket</th><th className="num">Qty</th><th className="num">Total</th><th>Status</th><th>Reserved</th></tr></thead>
          <tbody>{res.data.map((r) => (<tr key={r.reference}><td><code>{r.reference}</code></td><td>{r.customerName}</td><td>{r.ticketType}</td><td className="num">{r.quantity}</td><td className="num">{money(r.total)}</td><td><StatusBadge status={r.status} /></td><td>{when(r.createdAt)}</td></tr>))}</tbody>
        </table></div>
      )}
      {res && <Pager meta={res.meta} page={page} setPage={setPage} noun="reservations" />}
    </div>
  );
}

export default function ManageEvents() {
  const [events, setEvents] = useState(null);
  const [form, setForm] = useState(null);
  const [panel, setPanel] = useState(null); // {type:'tickets'|'attendees', id}
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = useCallback(() => api.get('/admin/events').then((r) => setEvents(r.data)).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);

  const act = (e, path, msg) => async () => {
    setError(''); setNotice('');
    try { const r = await api.post(`/admin/events/${e.id}/${path}`, {}); setNotice(typeof msg === 'function' ? msg(r.data) : msg); load(); }
    catch (err) { setError(err.message); }
  };
  const selected = panel && events?.find((e) => e.id === panel.id);

  return (
    <>
      <div className="section-head"><h2>Your events</h2><button className="btn btn-primary btn-sm" onClick={() => setForm({ ...BLANK })}>New event</button></div>
      <ErrorNote error={error} />
      {notice && <p className="notice" role="status">{notice}</p>}
      {form && <EventForm initial={form} onDone={() => { setForm(null); load(); }} onCancel={() => setForm(null)} />}
      {!events ? <Loading /> : events.length === 0 ? <Empty>No events yet. Create one, add ticket types, then publish it.</Empty> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Event</th><th>Starts</th><th>Tickets</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{events.map((e) => (
            <tr key={e.id}>
              <td>{e.title}<div className="small muted">{e.venue}</div></td>
              <td>{when(e.startsAt)}</td>
              <td>{e.ticketsReserved} / {e.capacity}</td>
              <td><StatusBadge status={e.status} /></td>
              <td className="actions">
                {e.status !== 'CANCELLED' && <button className="btn btn-sm" onClick={() => setForm({ ...e, startsAt: toLocalInput(e.startsAt), endsAt: toLocalInput(e.endsAt), saleCutoff: toLocalInput(e.saleCutoff) })}>Edit</button>}
                {e.status !== 'CANCELLED' && <button className="btn btn-sm" onClick={() => setPanel({ type: 'tickets', id: e.id })}>Tickets</button>}
                <button className="btn btn-sm" onClick={() => setPanel({ type: 'attendees', id: e.id })}>Attendees</button>
                {e.status === 'DRAFT' && <button className="btn btn-primary btn-sm" onClick={act(e, 'publish', `“${e.title}” is now published.`)}>Publish</button>}
                {e.status === 'PUBLISHED' && <button className="btn btn-sm" onClick={act(e, 'unpublish', `“${e.title}” is hidden from customers.`)}>Unpublish</button>}
                {e.status !== 'CANCELLED' && <ConfirmButton label="Cancel event" confirmLabel="Yes, cancel event" onConfirm={act(e, 'cancel', (d) => `Event cancelled. ${d.reservationsAffected} reservation${d.reservationsAffected === 1 ? '' : 's'} updated and customers notified.`)} />}
              </td>
            </tr>))}</tbody>
        </table></div>
      )}
      {selected && panel.type === 'tickets' && <Tickets event={selected} onChange={load} />}
      {selected && panel.type === 'attendees' && <Attendees event={selected} />}
    </>
  );
}
