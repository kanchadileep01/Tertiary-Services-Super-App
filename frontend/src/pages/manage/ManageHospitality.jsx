import { useCallback, useEffect, useState } from 'react';
import { api, money, dateOnly } from '../../services/api.js';
import Field from '../../components/Field.jsx';
import { StatusBadge, ConfirmButton, Loading, ErrorNote, Empty, Pager, statusLabel } from '../../components/Common.jsx';

const BLANK_PROP = { name: '', location: '', amenities: '', description: '' };
const BLANK_ROOM = { roomType: '', capacity: '2', nightlyPrice: '' };

function Properties() {
  const [props, setProps] = useState(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(null);       // property id whose rooms are shown
  const [form, setForm] = useState(null);       // null | {id?, ...fields}
  const [errors, setErrors] = useState({});

  const load = useCallback(() => api.get('/admin/properties').then((r) => setProps(r.data)).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);

  async function save(e) {
    e.preventDefault(); setErrors({}); setError('');
    const body = { name: form.name, location: form.location, amenities: form.amenities || null, description: form.description || null };
    try {
      if (form.id) await api.patch(`/admin/properties/${form.id}`, body); else await api.post('/admin/properties', body);
      setForm(null); load();
    } catch (err) { if (err.status === 422) setErrors(err.details); else setError(err.message); }
  }
  const toggle = (p) => api.patch(`/admin/properties/${p.id}`, { status: p.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' }).then(load).catch((e) => setError(e.message));

  return (
    <>
      <div className="section-head"><h2>Your properties</h2><button className="btn btn-primary btn-sm" onClick={() => { setForm({ ...BLANK_PROP }); setErrors({}); }}>Add property</button></div>
      <ErrorNote error={error} />
      {form && (
        <form className="panel" onSubmit={save} noValidate>
          <h3>{form.id ? 'Edit property' : 'New property'}</h3>
          <Field label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} error={errors.name} />
          <Field label="Location" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} error={errors.location} />
          <Field label="Amenities" value={form.amenities || ''} onChange={(e) => setForm({ ...form, amenities: e.target.value })} hint="Comma separated, e.g. Wi-Fi, Breakfast" />
          <Field label="Description" value={form.description || ''} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          <button className="btn btn-primary">Save</button> <button type="button" className="btn" onClick={() => setForm(null)}>Cancel</button>
        </form>
      )}
      {!props ? <Loading /> : props.length === 0 ? <Empty>No properties assigned to you yet.</Empty> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Name</th><th>Location</th><th>Rooms</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{props.map((p) => (
            <tr key={p.id}>
              <td>{p.name}</td><td>{p.location}</td><td>{p.roomCount}</td><td><StatusBadge status={p.status} /></td>
              <td className="actions">
                <button className="btn btn-sm" onClick={() => setOpen(open === p.id ? null : p.id)}>{open === p.id ? 'Hide rooms' : 'Rooms'}</button>
                <button className="btn btn-sm" onClick={() => { setForm({ ...p }); setErrors({}); }}>Edit</button>
                <button className="btn btn-sm" onClick={() => toggle(p)}>{p.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}</button>
              </td>
            </tr>))}</tbody>
        </table></div>
      )}
      {open && <Rooms propertyId={open} onChange={load} />}
    </>
  );
}

function Rooms({ propertyId, onChange }) {
  const [rooms, setRooms] = useState(null);
  const [form, setForm] = useState({ ...BLANK_ROOM });
  const [edit, setEdit] = useState(null);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const load = useCallback(() => api.get(`/admin/properties/${propertyId}/rooms`).then((r) => setRooms(r.data)).catch((e) => setError(e.message)), [propertyId]);
  useEffect(() => { setRooms(null); load(); }, [load]);

  async function add(e) {
    e.preventDefault(); setErrors({}); setError('');
    try { await api.post(`/admin/properties/${propertyId}/rooms`, { roomType: form.roomType, capacity: Number(form.capacity), nightlyPrice: form.nightlyPrice }); setForm({ ...BLANK_ROOM }); load(); onChange(); }
    catch (err) { if (err.status === 422) setErrors(err.details); else setError(err.message); }
  }
  async function saveEdit() {
    setError('');
    try { await api.patch(`/admin/rooms/${edit.id}`, { nightlyPrice: edit.nightlyPrice, capacity: Number(edit.capacity) }); setEdit(null); load(); }
    catch (err) { setError(err.details ? Object.values(err.details).flat().join(' ') : err.message); }
  }
  const toggle = (r) => api.patch(`/admin/rooms/${r.id}`, { status: r.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' }).then(load).catch((e) => setError(e.message));

  return (
    <div className="panel">
      <h3>Rooms</h3>
      <p className="small muted">Price changes apply to future bookings only. Existing bookings keep the price they were made at.</p>
      <ErrorNote error={error} />
      {!rooms ? <Loading /> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Type</th><th>Sleeps</th><th className="num">Per night</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{rooms.map((r) => (
            <tr key={r.id}>
              <td>{r.roomType}</td>
              <td>{edit?.id === r.id ? <input aria-label="Capacity" className="mini" type="number" min="1" value={edit.capacity} onChange={(e) => setEdit({ ...edit, capacity: e.target.value })} /> : r.capacity}</td>
              <td className="num">{edit?.id === r.id ? <input aria-label="Nightly price" className="mini" value={edit.nightlyPrice} onChange={(e) => setEdit({ ...edit, nightlyPrice: e.target.value })} /> : money(r.nightlyPrice)}</td>
              <td><StatusBadge status={r.status} /></td>
              <td className="actions">
                {edit?.id === r.id ? <><button className="btn btn-primary btn-sm" onClick={saveEdit}>Save</button><button className="btn btn-sm" onClick={() => setEdit(null)}>Cancel</button></>
                  : <><button className="btn btn-sm" onClick={() => setEdit({ id: r.id, capacity: r.capacity, nightlyPrice: r.nightlyPrice })}>Edit</button><button className="btn btn-sm" onClick={() => toggle(r)}>{r.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}</button></>}
              </td>
            </tr>))}</tbody>
        </table></div>
      )}
      <form onSubmit={add} noValidate className="row3">
        <Field label="New room type" value={form.roomType} onChange={(e) => setForm({ ...form, roomType: e.target.value })} error={errors.roomType} />
        <Field label="Sleeps" type="number" min="1" value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} error={errors.capacity} />
        <Field label="Price / night" value={form.nightlyPrice} onChange={(e) => setForm({ ...form, nightlyPrice: e.target.value })} error={errors.nightlyPrice} placeholder="120.00" />
        <div className="field searchbar-go"><button className="btn">Add room</button></div>
      </form>
    </div>
  );
}

function Bookings() {
  const [filters, setFilters] = useState({ status: '', q: '' });
  const [applied, setApplied] = useState(filters);
  const [page, setPage] = useState(1);
  const [res, setRes] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    const qs = new URLSearchParams({ page });
    for (const [k, v] of Object.entries(applied)) if (v) qs.set(k, v);
    api.get(`/admin/hotel-bookings?${qs}`).then(setRes).catch((e) => setError(e.message));
  }, [applied, page]);
  useEffect(load, [load]);

  const change = (b, status) => api.patch(`/admin/hotel-bookings/${b.id}/status`, { status }).then(load).catch((e) => { setError(e.message); load(); });

  return (
    <>
      <h2>Bookings</h2>
      <form className="searchbar" onSubmit={(e) => { e.preventDefault(); setPage(1); setApplied(filters); }}>
        <Field label="Search" value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} placeholder="Reference or guest name" />
        <div className="field"><label>Status
          <select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
            <option value="">All</option>{['PENDING', 'CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT', 'CANCELLED', 'NO_SHOW'].map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
          </select></label></div>
        <div className="field searchbar-go"><button className="btn btn-primary">Filter</button></div>
      </form>
      <ErrorNote error={error} />
      {!res ? <Loading /> : res.data.length === 0 ? <Empty>No bookings match.</Empty> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Reference</th><th>Guest</th><th>Room</th><th>Stay</th><th className="num">Total</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{res.data.map((b) => (
            <tr key={b.id}>
              <td><code>{b.reference}</code></td>
              <td>{b.customerName}{b.contactPhone && <div className="small muted">{b.contactPhone}</div>}</td>
              <td>{b.roomType}<div className="small muted">{b.propertyName}</div></td>
              <td>{dateOnly(b.checkIn)} → {dateOnly(b.checkOut)}</td>
              <td className="num">{money(b.total)}</td>
              <td><StatusBadge status={b.status} /></td>
              <td className="actions">
                {b.allowedStatuses.map((s) => s === 'CANCELLED'
                  ? <ConfirmButton key={s} label="Cancel" confirmLabel="Yes, cancel" onConfirm={() => change(b, s)} />
                  : <button key={s} className="btn btn-sm" onClick={() => change(b, s)}>{statusLabel(s)}</button>)}
              </td>
            </tr>))}</tbody>
        </table></div>
      )}
      {res && <Pager meta={res.meta} page={page} setPage={setPage} noun="bookings" />}
    </>
  );
}

export default function ManageHospitality() {
  const [tab, setTab] = useState('bookings');
  return (
    <>
      <div className="tabs" role="tablist">
        {[['bookings', 'Bookings'], ['properties', 'Properties and rooms']].map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'tab active' : 'tab'} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      {tab === 'bookings' ? <Bookings /> : <Properties />}
    </>
  );
}
