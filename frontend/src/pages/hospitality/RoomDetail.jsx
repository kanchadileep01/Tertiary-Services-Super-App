import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, money, newKey, dateOnly, todayStr } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.jsx';
import Field from '../../components/Field.jsx';
import { Loading, ErrorNote } from '../../components/Common.jsx';

export default function RoomDetail() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const { user } = useAuth();
  const [room, setRoom] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [form, setForm] = useState({ checkIn: params.get('checkIn') || '', checkOut: params.get('checkOut') || '', guestCount: params.get('guests') || '1', contactPhone: user.phone || '' });
  const [avail, setAvail] = useState(null); // {available, nights, total} | {error}
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const key = useRef(newKey());
  const set = (k) => (e) => { key.current = newKey(); setForm({ ...form, [k]: e.target.value }); };

  useEffect(() => { api.get(`/rooms/${id}`).then((r) => setRoom(r.data)).catch((e) => setLoadError(e.message)); }, [id]);

  // Live availability + price as soon as both dates are valid.
  useEffect(() => {
    setAvail(null);
    if (!form.checkIn || !form.checkOut || form.checkOut <= form.checkIn) return undefined;
    let live = true;
    api.get(`/rooms/${id}/availability?checkIn=${form.checkIn}&checkOut=${form.checkOut}`)
      .then((r) => live && setAvail(r.data)).catch((e) => live && setAvail({ error: e.details?.checkOut?.[0] || e.message }));
    return () => { live = false; };
  }, [id, form.checkIn, form.checkOut]);

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErrors({}); setFormError('');
    try {
      const r = await api.post('/hotel-bookings', {
        roomId: Number(id), checkIn: form.checkIn, checkOut: form.checkOut, guestCount: Number(form.guestCount),
        ...(form.contactPhone.trim() ? { contactPhone: form.contactPhone.trim() } : {}),
      }, { 'Idempotency-Key': key.current });
      setDone(r.data);
    } catch (err) {
      if (err.status === 422) setErrors(err.details); else setFormError(err.message);
      if (err.status === 409) setAvail({ available: false });
    } finally { setBusy(false); }
  }

  if (loadError) return <><p className="form-error" role="alert">{loadError}</p><Link to="/hospitality">Back to search</Link></>;
  if (!room) return <Loading />;

  if (done) {
    const b = done.booking;
    return (
      <div className="narrow">
        <div className="confirmation" role="status">
          <h2>Booking confirmed</h2>
          <p className="ref">{b.reference}</p>
          <p>{b.property.name} · {b.room.type}<br />{dateOnly(b.checkIn)} → {dateOnly(b.checkOut)} ({b.nights} night{b.nights > 1 ? 's' : ''}) · {b.guestCount} guest{b.guestCount > 1 ? 's' : ''}</p>
          <p><strong>{money(b.total)}</strong> <span className="sim-tag">demo</span> — no payment is taken in this prototype.</p>
          <p className="small muted">{done.policy}</p>
        </div>
        <p><Link className="btn btn-primary" to="/hospitality/bookings">View my bookings</Link> <Link className="btn" to="/hospitality">Book another room</Link></p>
      </div>
    );
  }

  const nights = avail?.nights;
  return (
    <div className="split">
      <section>
        <p className="small"><Link to="/hospitality">← Back to search</Link></p>
        <h2>{room.roomType}</h2>
        <p className="lead muted">{room.propertyName} · {room.location}</p>
        {room.description && <p>{room.description}</p>}
        <ul className="facts">
          <li>Sleeps up to <strong>{room.capacity}</strong></li>
          {room.amenities && <li>{room.amenities}</li>}
          <li><strong>{money(room.nightlyPrice)}</strong> per night</li>
        </ul>
        <h3>Cancellation</h3>
        <p className="small">{room.cancellationPolicy}</p>
      </section>

      <form className="panel" onSubmit={submit} noValidate aria-label="Book this room">
        <h3>Your stay</h3>
        <ErrorNote error={formError} />
        <div className="row2">
          <Field label="Check-in" type="date" min={todayStr()} value={form.checkIn} onChange={set('checkIn')} error={errors.checkIn} required />
          <Field label="Check-out" type="date" min={form.checkIn || todayStr()} value={form.checkOut} onChange={set('checkOut')} error={errors.checkOut} required />
        </div>
        <Field label="Guests" type="number" min="1" max={room.capacity} value={form.guestCount} onChange={set('guestCount')} error={errors.guestCount} hint={`Up to ${room.capacity} for this room.`} />
        <Field label="Contact phone (optional)" value={form.contactPhone} onChange={set('contactPhone')} error={errors.contactPhone} />

        <div className="summary" aria-live="polite">
          {!form.checkIn || !form.checkOut ? <span className="muted">Choose your dates to see availability and price.</span>
            : form.checkOut <= form.checkIn ? <span className="field-error">Check-out must be after check-in.</span>
            : !avail ? <span className="muted">Checking availability…</span>
            : avail.error ? <span className="field-error">{avail.error}</span>
            : avail.available ? <><span>{money(room.nightlyPrice)} × {nights} night{nights > 1 ? 's' : ''}</span><strong>{money(avail.total)}</strong></>
            : <span className="field-error">Not available for those dates. Try other dates or another room.</span>}
        </div>
        <p className="small muted">Payment is simulated. Nothing is charged.</p>
        <button className="btn btn-primary btn-block" disabled={busy || !avail?.available}>{busy ? 'Booking…' : 'Confirm booking'}</button>
      </form>
    </div>
  );
}
