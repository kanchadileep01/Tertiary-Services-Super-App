import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, money, newKey, when } from '../../services/api.js';
import { Loading, ErrorNote } from '../../components/Common.jsx';

export default function EventDetail() {
  const { id } = useParams();
  const [ev, setEv] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [sel, setSel] = useState(null);       // ticket type id
  const [qty, setQty] = useState(1);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const key = useRef(newKey());

  const load = () => api.get(`/events/${id}`).then((r) => setEv(r.data)).catch((e) => setLoadError(e.message));
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [id]);

  const tt = ev?.ticketTypes.find((t) => t.id === sel);
  const maxQty = tt ? Math.min(tt.remaining, ev.maxPerReservation) : 1;

  async function submit() {
    if (busy || !tt) return;
    setBusy(true); setError('');
    try {
      const r = await api.post('/event-reservations', { ticketTypeId: tt.id, quantity: qty }, { 'Idempotency-Key': key.current });
      setDone(r.data);
    } catch (e) {
      setError(e.message); key.current = newKey(); load(); // refresh remaining counts after a conflict
    } finally { setBusy(false); }
  }

  if (loadError) return <><p className="form-error" role="alert">{loadError}</p><Link to="/entertainment">Back to events</Link></>;
  if (!ev) return <Loading />;

  if (done) {
    const r = done.reservation;
    return (
      <div className="narrow">
        <div className="confirmation" role="status">
          <h2>Tickets reserved</h2>
          <p className="ref">{r.reference}</p>
          <p>{r.event.title}<br />{when(r.event.startsAt)} · {r.event.venue}</p>
          <p>{r.quantity} × {r.ticketType.name} · <strong>{money(r.total)}</strong> <span className="sim-tag">demo</span></p>
          <p className="small muted">{done.policy}</p>
        </div>
        <p><Link className="btn btn-primary" to="/entertainment/tickets">View my tickets</Link> <Link className="btn" to="/entertainment">Browse more events</Link></p>
      </div>
    );
  }

  return (
    <div className="split">
      <section>
        <p className="small"><Link to="/entertainment">← All events</Link></p>
        <h2>{ev.title}</h2>
        <p className="lead muted">{when(ev.startsAt)} – {when(ev.endsAt)}<br />{ev.venue}{ev.city ? `, ${ev.city}` : ''}</p>
        {ev.description && <p>{ev.description}</p>}
        {ev.organizer && <p className="small muted">Organised by {ev.organizer}</p>}
        <h3>Cancellation</h3>
        <p className="small">{ev.cancellationPolicy}</p>
      </section>

      <section className="panel" aria-label="Choose tickets">
        <h3>Tickets</h3>
        {!ev.saleOpen && <p className="notice">Ticket sales for this event have closed.</p>}
        <ErrorNote error={error} />
        <ul className="tickets">
          {ev.ticketTypes.map((t) => (
            <li key={t.id}>
              <label className={`ticket ${t.remaining === 0 || !ev.saleOpen ? 'disabled' : ''}`}>
                <input type="radio" name="tt" disabled={t.remaining === 0 || !ev.saleOpen} checked={sel === t.id}
                  onChange={() => { setSel(t.id); setQty(1); key.current = newKey(); }} />
                <span><strong>{t.name}</strong><br /><span className="small muted">{t.remaining === 0 ? 'Sold out' : t.remaining <= 10 ? `Only ${t.remaining} left` : `${t.remaining} available`}</span></span>
                <strong>{Number(t.price) === 0 ? 'Free' : money(t.price)}</strong>
              </label>
            </li>
          ))}
        </ul>
        {tt && (
          <>
            <div className="field"><label>Quantity
              <select value={qty} onChange={(e) => { setQty(Number(e.target.value)); key.current = newKey(); }}>
                {Array.from({ length: maxQty }, (_, i) => i + 1).map((n) => <option key={n}>{n}</option>)}
              </select>
            </label></div>
            <div className="summary"><span>{qty} × {tt.name}</span><strong>{money(Number(tt.price) * qty)}</strong></div>
            <p className="small muted">Payment is simulated. Nothing is charged.</p>
            <button className="btn btn-primary btn-block" onClick={submit} disabled={busy}>{busy ? 'Reserving…' : 'Reserve tickets'}</button>
          </>
        )}
        {!tt && ev.saleOpen && <p className="muted small">Select a ticket type to continue.</p>}
      </section>
    </div>
  );
}
