const express = require('express');
const { z } = require('zod');
const { pool, withTransaction } = require('../../config/db');
const asyncHandler = require('../../utils/asyncHandler');
const { notFound, conflict, badRequest, AppError } = require('../../utils/errors');
const { paginate } = require('../../utils/pagination');
const { instantSchema } = require('../../utils/dates');
const { moneySchema } = require('../../utils/money');
const { likeContains } = require('../../utils/sql');
const { requireAuth, requireRole } = require('../../middleware/auth');
const { audit } = require('../../services/audit');
const { notify } = require('../../services/notifications');

// Mounted at /admin. Event operators manage ONLY events they organise; admins manage all.
const router = express.Router();
const guard = [requireAuth, requireRole('admin', 'event_operator')];
const isAdmin = (u) => u.roles.includes('admin');
const idParam = (v) => z.coerce.number().int().positive().parse(v);
const scopeSql = (u) => (isAdmin(u) ? { sql: '', args: [] } : { sql: ' AND e.organizer_id = ?', args: [u.id] });

async function ownedEvent(user, id, conn = pool, lock = false) {
  const s = scopeSql(user);
  const [[e]] = await conn.query(`SELECT e.* FROM events e WHERE e.id = ?${s.sql}${lock ? ' FOR UPDATE' : ''}`, [id, ...s.args]);
  if (!e) throw notFound('Event not found.');
  return e;
}

const validationError = (field, msg) => new AppError(422, 'VALIDATION_ERROR', 'Some fields need attention.', { [field]: [msg] });

const eventBase = {
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().max(4000).nullable().optional(),
  category: z.string().trim().max(60).nullable().optional(),
  venue: z.string().trim().min(2).max(200),
  city: z.string().trim().max(100).nullable().optional(),
  startsAt: instantSchema, endsAt: instantSchema, saleCutoff: instantSchema,
};
const createEvent = z.object({ ...eventBase, organizerId: z.coerce.number().int().positive().optional() }).strict();
const updateEvent = z.object(eventBase).partial().strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update.');

function checkTimes({ startsAt, endsAt, saleCutoff }) {
  if (endsAt <= startsAt) throw validationError('endsAt', 'The event must end after it starts.');
  if (saleCutoff > startsAt) throw validationError('saleCutoff', 'Ticket sales must close before the event starts.');
}

router.get('/events', guard, asyncHandler(async (req, res) => {
  const s = scopeSql(req.user);
  const [rows] = await pool.query(
    `SELECT e.id, e.title, e.description, e.category, e.venue, e.city, e.starts_at AS startsAt, e.ends_at AS endsAt, e.sale_cutoff AS saleCutoff,
            e.status, e.organizer_id AS organizerId,
            (SELECT COUNT(*) FROM ticket_types t WHERE t.event_id = e.id) AS ticketTypeCount,
            (SELECT COALESCE(SUM(t.sold_or_reserved_count), 0) FROM ticket_types t WHERE t.event_id = e.id) AS ticketsReserved,
            (SELECT COALESCE(SUM(t.capacity), 0) FROM ticket_types t WHERE t.event_id = e.id) AS capacity
       FROM events e WHERE 1=1${s.sql} ORDER BY e.starts_at DESC, e.id DESC`, s.args);
  res.json({ data: rows.map((e) => ({ ...e, ticketTypeCount: Number(e.ticketTypeCount), ticketsReserved: Number(e.ticketsReserved), capacity: Number(e.capacity) })) });
}));

router.post('/events', guard, asyncHandler(async (req, res) => {
  const b = createEvent.parse(req.body);
  checkTimes(b);
  let organizerId = req.user.id;
  if (b.organizerId && b.organizerId !== req.user.id) {
    if (!isAdmin(req.user)) throw badRequest('Only an administrator can assign another organiser.');
    const [ok] = await pool.query("SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? AND r.name IN ('event_operator','admin')", [b.organizerId]);
    if (!ok.length) throw badRequest('That user is not an event operator.');
    organizerId = b.organizerId;
  }
  const [r] = await pool.query(
    "INSERT INTO events (organizer_id, title, description, category, venue, city, starts_at, ends_at, sale_cutoff, status) VALUES (?,?,?,?,?,?,?,?,?, 'DRAFT')",
    [organizerId, b.title, b.description || null, b.category || null, b.venue, b.city || null, b.startsAt, b.endsAt, b.saleCutoff]);
  await audit({ actorUserId: req.user.id, action: 'EVENT_CREATED', entityType: 'event', entityId: r.insertId, metadata: { title: b.title } });
  res.status(201).json({ data: { id: r.insertId } });
}));

router.patch('/events/:id', guard, asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  const b = updateEvent.parse(req.body);
  const e = await ownedEvent(req.user, id);
  if (e.status === 'CANCELLED') throw conflict('A cancelled event can’t be edited.');
  checkTimes({ startsAt: b.startsAt || e.starts_at, endsAt: b.endsAt || e.ends_at, saleCutoff: b.saleCutoff || e.sale_cutoff });
  const map = { title: 'title', description: 'description', category: 'category', venue: 'venue', city: 'city', startsAt: 'starts_at', endsAt: 'ends_at', saleCutoff: 'sale_cutoff' };
  const sets = []; const vals = [];
  for (const [k, col] of Object.entries(map)) if (b[k] !== undefined) { sets.push(`${col} = ?`); vals.push(b[k] === '' ? null : b[k]); }
  await pool.query(`UPDATE events SET ${sets.join(', ')} WHERE id = ?`, [...vals, id]);
  await audit({ actorUserId: req.user.id, action: 'EVENT_UPDATED', entityType: 'event', entityId: id, metadata: { changed: Object.keys(b) } });
  res.json({ data: { ok: true } });
}));

// ---------- publish / unpublish / cancel ----------
router.post('/events/:id/publish', guard, asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  await withTransaction(async (conn) => {
    const e = await ownedEvent(req.user, id, conn, true);
    if (e.status === 'CANCELLED') throw conflict('A cancelled event can’t be published.');
    if (e.status === 'PUBLISHED') throw conflict('This event is already published.');
    if (new Date(e.starts_at).getTime() <= Date.now()) throw conflict('This event has already started. Update its dates first.');
    const [[{ n }]] = await conn.query('SELECT COUNT(*) AS n FROM ticket_types WHERE event_id = ?', [id]);
    if (!Number(n)) throw conflict('Add at least one ticket type before publishing.');
    await conn.query("UPDATE events SET status = 'PUBLISHED' WHERE id = ?", [id]);
    await audit({ actorUserId: req.user.id, action: 'EVENT_PUBLISHED', entityType: 'event', entityId: id }, conn);
  });
  res.json({ data: { ok: true } });
}));

router.post('/events/:id/unpublish', guard, asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  await withTransaction(async (conn) => {
    const e = await ownedEvent(req.user, id, conn, true);
    if (e.status !== 'PUBLISHED') throw conflict('Only a published event can be unpublished.');
    await conn.query("UPDATE events SET status = 'DRAFT' WHERE id = ?", [id]);
    await audit({ actorUserId: req.user.id, action: 'EVENT_UNPUBLISHED', entityType: 'event', entityId: id }, conn);
  });
  res.json({ data: { ok: true } });
}));

// Event cancellation: mark every active reservation, notify each customer, audit. All or nothing.
router.post('/events/:id/cancel', guard, asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  const affected = await withTransaction(async (conn) => {
    const e = await ownedEvent(req.user, id, conn, true);
    if (e.status === 'CANCELLED') throw conflict('This event is already cancelled.');
    await conn.query("UPDATE events SET status = 'CANCELLED' WHERE id = ?", [id]);
    const [rs] = await conn.query("SELECT id, user_id, reference FROM event_reservations WHERE event_id = ? AND status = 'RESERVED' FOR UPDATE", [id]);
    if (rs.length) await conn.query("UPDATE event_reservations SET status = 'EVENT_CANCELLED' WHERE event_id = ? AND status = 'RESERVED'", [id]);
    for (const r of rs) {
      await notify(r.user_id, {
        type: 'EVENT_CANCELLED', title: `${e.title} has been cancelled`,
        body: `Your reservation ${r.reference} is cancelled. Any refund is simulated only.`, relatedType: 'event_reservation', relatedId: r.id,
      }, conn);
    }
    await audit({ actorUserId: req.user.id, action: 'EVENT_CANCELLED', entityType: 'event', entityId: id, metadata: { reservationsAffected: rs.length } }, conn);
    return rs.length;
  });
  res.json({ data: { ok: true, reservationsAffected: affected } });
}));

// ---------- ticket types ----------
const ticketBase = { name: z.string().trim().min(1).max(80), price: moneySchema, capacity: z.coerce.number().int().min(1).max(100000) };
const createTicket = z.object(ticketBase).strict();
const updateTicket = z.object(ticketBase).partial().strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update.');

router.get('/events/:id/ticket-types', guard, asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  await ownedEvent(req.user, id);
  const [rows] = await pool.query('SELECT id, name, price, capacity, sold_or_reserved_count AS sold FROM ticket_types WHERE event_id = ? ORDER BY price, id', [id]);
  res.json({ data: rows });
}));

router.post('/events/:id/ticket-types', guard, asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  const b = createTicket.parse(req.body);
  const e = await ownedEvent(req.user, id);
  if (e.status === 'CANCELLED') throw conflict('A cancelled event can’t be changed.');
  const [r] = await pool.query('INSERT INTO ticket_types (event_id, name, price, capacity) VALUES (?,?,?,?)', [id, b.name, b.price, b.capacity]);
  await audit({ actorUserId: req.user.id, action: 'TICKET_TYPE_CREATED', entityType: 'ticket_type', entityId: r.insertId, metadata: { eventId: id, price: b.price, capacity: b.capacity } });
  res.status(201).json({ data: { id: r.insertId } });
}));

router.patch('/ticket-types/:id', guard, asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  const b = updateTicket.parse(req.body);
  await withTransaction(async (conn) => {
    const s = scopeSql(req.user);
    const [[t]] = await conn.query(`SELECT t.*, e.status AS event_status FROM ticket_types t JOIN events e ON e.id = t.event_id WHERE t.id = ?${s.sql} FOR UPDATE`, [id, ...s.args]);
    if (!t) throw notFound('Ticket type not found.');
    if (t.event_status === 'CANCELLED') throw conflict('A cancelled event can’t be changed.');
    if (b.capacity !== undefined && b.capacity < t.sold_or_reserved_count) {
      throw validationError('capacity', `${t.sold_or_reserved_count} tickets are already reserved, so capacity can’t go below that.`);
    }
    const sets = []; const vals = [];
    for (const k of ['name', 'price', 'capacity']) if (b[k] !== undefined) { sets.push(`${k} = ?`); vals.push(b[k]); }
    await conn.query(`UPDATE ticket_types SET ${sets.join(', ')} WHERE id = ?`, [...vals, id]);
    await audit({ actorUserId: req.user.id, action: 'TICKET_TYPE_UPDATED', entityType: 'ticket_type', entityId: id, metadata: { changed: Object.keys(b) } }, conn);
  });
  res.json({ data: { ok: true } });
}));

// ---------- attendees ----------
const RES_COLS = `er.reference, er.status, er.quantity, er.total_snapshot, er.created_at, tt.name AS ticket_type, u.name AS customer_name`;
const RES_FROM = 'FROM event_reservations er JOIN ticket_types tt ON tt.id = er.ticket_type_id JOIN users u ON u.id = er.user_id WHERE er.event_id = ?';

router.get('/events/:id/reservations', guard, asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  await ownedEvent(req.user, id);
  const { page, pageSize, limit, offset } = paginate(req.query);
  const q = z.string().trim().max(100).optional().parse(req.query.q);
  const extra = q ? ' AND (er.reference LIKE ? OR u.name LIKE ?)' : ''; const eargs = q ? [likeContains(q), likeContains(q)] : [];
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total ${RES_FROM}${extra}`, [id, ...eargs]);
  const [rows] = await pool.query(`SELECT ${RES_COLS} ${RES_FROM}${extra} ORDER BY er.created_at DESC, er.id DESC LIMIT ? OFFSET ?`, [id, ...eargs, limit, offset]);
  res.json({
    data: rows.map((r) => ({ reference: r.reference, status: r.status, quantity: r.quantity, total: r.total_snapshot, createdAt: r.created_at, ticketType: r.ticket_type, customerName: r.customer_name })),
    meta: { page, pageSize, total: Number(total) },
  });
}));

// Spreadsheet apps run text starting with = + - @ as formulas, so such cells are neutralised (CSV injection).
const csvCell = (v) => {
  let s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

router.get('/events/:id/reservations.csv', guard, asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  const e = await ownedEvent(req.user, id);
  const [rows] = await pool.query(`SELECT ${RES_COLS} ${RES_FROM} ORDER BY er.created_at, er.id`, [id]);
  const header = ['Reference', 'Customer', 'Ticket type', 'Quantity', 'Total', 'Status', 'Reserved at'];
  const lines = [header.join(',')].concat(rows.map((r) => [r.reference, r.customer_name, r.ticket_type, r.quantity, r.total_snapshot, r.status, r.created_at].map(csvCell).join(',')));
  await audit({ actorUserId: req.user.id, action: 'ATTENDEE_EXPORT', entityType: 'event', entityId: id, metadata: { rows: rows.length } });
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="event-${e.id}-reservations.csv"`);
  res.send(`${lines.join('\r\n')}\r\n`);
}));

module.exports = router;
