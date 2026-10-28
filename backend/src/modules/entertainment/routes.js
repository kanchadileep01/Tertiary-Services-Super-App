const express = require('express');
const { z } = require('zod');
const { pool, withTransaction } = require('../../config/db');
const asyncHandler = require('../../utils/asyncHandler');
const { AppError, notFound, conflict } = require('../../utils/errors');
const { paginate } = require('../../utils/pagination');
const { dateSchema } = require('../../utils/dates');
const { toCents, fromCents } = require('../../utils/money');
const { likeContains } = require('../../utils/sql');
const { generateReference } = require('../../utils/reference');
const { requireAuth } = require('../../middleware/auth');
const { audit } = require('../../services/audit');
const { notify } = require('../../services/notifications');
const { runIdempotent } = require('../../services/idempotency');
const rules = require('../../services/rules');

const router = express.Router();
router.use(['/events', '/event-reservations'], requireAuth);

const MAX_TICKETS_PER_RESERVATION = 10;
const idParam = (v) => z.coerce.number().int().positive().parse(v);

const shapeReservation = (r) => ({
  id: r.id, reference: r.reference, status: r.status, quantity: r.quantity, total: r.total_snapshot, createdAt: r.created_at, cancelledAt: r.cancelled_at,
  ticketType: { id: r.ticket_type_id, name: r.ticket_type_name },
  event: { id: r.event_id, title: r.title, venue: r.venue, city: r.city, startsAt: r.starts_at, endsAt: r.ends_at, status: r.event_status },
  canCancel: rules.canCancelReservation({ status: r.status, startsAt: r.starts_at }),
  cancelDeadline: rules.ticketCancelDeadline(r.starts_at).toISOString(),
});

const RESERVATION_SELECT = `SELECT er.*, tt.name AS ticket_type_name, e.title, e.venue, e.city, e.starts_at, e.ends_at, e.status AS event_status
  FROM event_reservations er JOIN ticket_types tt ON tt.id = er.ticket_type_id JOIN events e ON e.id = er.event_id`;

// ---------- browse ----------
const eventQuery = z.object({
  q: z.string().trim().max(100).optional(), category: z.string().trim().max(60).optional(), city: z.string().trim().max(100).optional(),
  from: dateSchema.optional(), to: dateSchema.optional(),
});

// FR-ENT-01: only PUBLISHED, upcoming events are visible to customers.
router.get('/events', asyncHandler(async (req, res) => {
  const f = eventQuery.parse(req.query);
  const { page, pageSize, limit, offset } = paginate(req.query);
  const where = ["e.status = 'PUBLISHED'", 'e.starts_at > UTC_TIMESTAMP()']; const args = [];
  if (f.q) { where.push('(e.title LIKE ? OR e.description LIKE ? OR e.venue LIKE ?)'); const l = likeContains(f.q); args.push(l, l, l); }
  if (f.category) { where.push('e.category = ?'); args.push(f.category); }
  if (f.city) { where.push('e.city LIKE ?'); args.push(likeContains(f.city)); }
  if (f.from) { where.push('e.starts_at >= ?'); args.push(`${f.from} 00:00:00`); }
  if (f.to) { where.push('e.starts_at < DATE_ADD(?, INTERVAL 1 DAY)'); args.push(f.to); }
  const w = where.join(' AND ');
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM events e WHERE ${w}`, args);
  const [rows] = await pool.query(
    `SELECT e.id, e.title, e.category, e.venue, e.city, e.starts_at AS startsAt, e.ends_at AS endsAt, e.sale_cutoff AS saleCutoff,
            MIN(tt.price) AS fromPrice, COALESCE(SUM(tt.capacity - tt.sold_or_reserved_count), 0) AS remaining
       FROM events e LEFT JOIN ticket_types tt ON tt.event_id = e.id
      WHERE ${w} GROUP BY e.id ORDER BY e.starts_at, e.id LIMIT ? OFFSET ?`, [...args, limit, offset]);
  const now = Date.now();
  res.json({
    data: rows.map((e) => ({ ...e, remaining: Number(e.remaining), saleOpen: new Date(e.saleCutoff).getTime() > now && Number(e.remaining) > 0 })),
    meta: { page, pageSize, total: Number(total) },
  });
}));

router.get('/events/categories', asyncHandler(async (_req, res) => {
  const [rows] = await pool.query("SELECT DISTINCT category FROM events WHERE status = 'PUBLISHED' AND category IS NOT NULL ORDER BY category");
  res.json({ data: rows.map((r) => r.category) });
}));

router.get('/events/:id', asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  const [[e]] = await pool.query(
    `SELECT e.id, e.title, e.description, e.category, e.venue, e.city, e.starts_at AS startsAt, e.ends_at AS endsAt, e.sale_cutoff AS saleCutoff,
            u.name AS organizer
       FROM events e LEFT JOIN users u ON u.id = e.organizer_id WHERE e.id = ? AND e.status = 'PUBLISHED'`, [id]);
  if (!e) throw notFound('Event not found.');
  const [tts] = await pool.query('SELECT id, name, price, capacity, sold_or_reserved_count AS sold FROM ticket_types WHERE event_id = ? ORDER BY price, id', [id]);
  const saleOpen = new Date(e.saleCutoff).getTime() > Date.now() && new Date(e.startsAt).getTime() > Date.now();
  res.json({
    data: {
      ...e, saleOpen, cancellationPolicy: rules.TICKET_POLICY_TEXT, maxPerReservation: MAX_TICKETS_PER_RESERVATION,
      ticketTypes: tts.map((t) => ({ id: t.id, name: t.name, price: t.price, remaining: t.capacity - t.sold })),
    },
  });
}));

// ---------- reservations ----------
const reserveSchema = z.object({ ticketTypeId: z.coerce.number().int().positive(), quantity: z.coerce.number().int().min(1).max(MAX_TICKETS_PER_RESERVATION) }).strict();

async function reserve(user, input) {
  return withTransaction(async (conn) => {
    // Lock the ticket type (and its event row) so concurrent buyers queue here.
    const [[tt]] = await conn.query(
      `SELECT tt.id, tt.event_id, tt.price, tt.capacity, tt.sold_or_reserved_count AS sold,
              e.status AS event_status, e.sale_cutoff, e.starts_at
         FROM ticket_types tt JOIN events e ON e.id = tt.event_id WHERE tt.id = ? FOR UPDATE`, [input.ticketTypeId]);
    if (!tt || tt.event_status !== 'PUBLISHED') throw notFound('Ticket type not found.');
    const now = Date.now();
    if (new Date(tt.sale_cutoff).getTime() <= now || new Date(tt.starts_at).getTime() <= now) throw conflict('Ticket sales for this event have closed.');
    const left = tt.capacity - tt.sold;
    if (input.quantity > left) {
      throw conflict(left > 0 ? `Only ${left} ticket${left === 1 ? ' is' : 's are'} left for this ticket type.` : 'Sorry, this ticket type is sold out.', { remaining: left });
    }
    // Atomic guard on top of the lock: the UPDATE only succeeds while capacity remains.
    const [u] = await conn.query(
      'UPDATE ticket_types SET sold_or_reserved_count = sold_or_reserved_count + ? WHERE id = ? AND sold_or_reserved_count + ? <= capacity',
      [input.quantity, tt.id, input.quantity]);
    if (!u.affectedRows) throw conflict('Sorry, those tickets were just taken. Please check availability again.');

    const total = fromCents(toCents(tt.price) * input.quantity);
    let id; let reference;
    for (let attempt = 0; attempt < 3; attempt++) {
      reference = generateReference('eventReservation');
      try {
        const [r] = await conn.query(
          "INSERT INTO event_reservations (reference, user_id, event_id, ticket_type_id, quantity, status, total_snapshot) VALUES (?,?,?,?,?, 'RESERVED', ?)",
          [reference, user.id, tt.event_id, tt.id, input.quantity, total]);
        id = r.insertId; break;
      } catch (err) { if (err.code !== 'ER_DUP_ENTRY' || attempt === 2) throw err; }
    }
    await audit({ actorUserId: user.id, action: 'EVENT_RESERVATION_CREATED', entityType: 'event_reservation', entityId: id, metadata: { reference, ticketTypeId: tt.id, quantity: input.quantity, total } }, conn);
    await notify(user.id, { type: 'TICKETS_RESERVED', title: `Tickets reserved: ${reference}`, body: `${input.quantity} ticket${input.quantity > 1 ? 's' : ''}.`, relatedType: 'event_reservation', relatedId: id }, conn);
    return id;
  });
}

async function loadReservation(id, userId) {
  const [[row]] = await pool.query(`${RESERVATION_SELECT} WHERE er.id = ? AND er.user_id = ?`, [id, userId]);
  return row ? shapeReservation(row) : null;
}

router.post('/event-reservations', asyncHandler(async (req, res) => {
  const input = reserveSchema.parse(req.body);
  const out = await runIdempotent(req, 'event-reservation', async () => {
    const id = await reserve(req.user, input);
    return { status: 201, body: { data: { reservation: await loadReservation(id, req.user.id), policy: rules.TICKET_POLICY_TEXT } } };
  });
  if (out.replayed) res.set('Idempotent-Replayed', 'true');
  res.status(out.status).json(out.body);
}));

router.get('/event-reservations', asyncHandler(async (req, res) => {
  const { page, pageSize, limit, offset } = paginate(req.query);
  const [[{ total }]] = await pool.query('SELECT COUNT(*) AS total FROM event_reservations WHERE user_id = ?', [req.user.id]);
  const [rows] = await pool.query(`${RESERVATION_SELECT} WHERE er.user_id = ? ORDER BY e.starts_at DESC, er.id DESC LIMIT ? OFFSET ?`, [req.user.id, limit, offset]);
  res.json({ data: rows.map(shapeReservation), meta: { page, pageSize, total: Number(total), policy: rules.TICKET_POLICY_TEXT } });
}));

router.get('/event-reservations/:id', asyncHandler(async (req, res) => {
  const r = await loadReservation(idParam(req.params.id), req.user.id);
  if (!r) throw notFound('Reservation not found.');
  res.json({ data: { reservation: r } });
}));

// Capacity release and status change happen in ONE transaction (atomic + audited).
router.patch('/event-reservations/:id/cancel', asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  await withTransaction(async (conn) => {
    const [[r]] = await conn.query(
      `SELECT er.id, er.reference, er.status, er.quantity, er.ticket_type_id, e.starts_at
         FROM event_reservations er JOIN events e ON e.id = er.event_id WHERE er.id = ? AND er.user_id = ? FOR UPDATE`, [id, req.user.id]);
    if (!r) throw notFound('Reservation not found.');
    if (r.status === 'CANCELLED') throw conflict('This reservation is already cancelled.');
    if (r.status !== 'RESERVED') throw conflict('This reservation can’t be cancelled.');
    if (!rules.canCancelReservation({ status: r.status, startsAt: r.starts_at })) throw conflict(`It’s too late to cancel online. ${rules.TICKET_POLICY_TEXT}`);
    await conn.query("UPDATE event_reservations SET status = 'CANCELLED', cancelled_at = UTC_TIMESTAMP() WHERE id = ?", [id]);
    await conn.query('UPDATE ticket_types SET sold_or_reserved_count = sold_or_reserved_count - ? WHERE id = ? AND sold_or_reserved_count >= ?', [r.quantity, r.ticket_type_id, r.quantity]);
    await audit({ actorUserId: req.user.id, action: 'EVENT_RESERVATION_CANCELLED', entityType: 'event_reservation', entityId: id, metadata: { reference: r.reference, released: r.quantity } }, conn);
    await notify(req.user.id, { type: 'TICKETS_CANCELLED', title: `Reservation ${r.reference} cancelled`, relatedType: 'event_reservation', relatedId: id }, conn);
  });
  res.json({ data: { reservation: await loadReservation(id, req.user.id) } });
}));

module.exports = router;
