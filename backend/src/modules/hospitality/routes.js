const express = require('express');
const { z } = require('zod');
const { pool, withTransaction } = require('../../config/db');
const asyncHandler = require('../../utils/asyncHandler');
const { AppError, notFound, conflict } = require('../../utils/errors');
const { paginate } = require('../../utils/pagination');
const { dateSchema, todayUTC, nightsBetween } = require('../../utils/dates');
const { toCents, fromCents } = require('../../utils/money');
const { likeContains } = require('../../utils/sql');
const { generateReference } = require('../../utils/reference');
const { requireAuth } = require('../../middleware/auth');
const { audit } = require('../../services/audit');
const { notify } = require('../../services/notifications');
const { runIdempotent } = require('../../services/idempotency');
const rules = require('../../services/rules');

const router = express.Router();
// Mounted at the API root; the guard is limited to this module's own prefixes so it can never leak onto other routes.
router.use(['/properties', '/rooms', '/hotel-bookings'], requireAuth);

const MAX_NIGHTS = 30;
const ACTIVE_SQL = rules.BOOKING_ACTIVE.map((s) => `'${s}'`).join(','); // constants, not user input

// ---------- helpers ----------
const stayRange = z
  .object({ checkIn: dateSchema, checkOut: dateSchema })
  .superRefine((v, ctx) => {
    if (v.checkOut <= v.checkIn) ctx.addIssue({ code: 'custom', path: ['checkOut'], message: 'Check-out must be after check-in.' });
    else if (nightsBetween(v.checkIn, v.checkOut) > MAX_NIGHTS) ctx.addIssue({ code: 'custom', path: ['checkOut'], message: `Stays are limited to ${MAX_NIGHTS} nights.` });
  });

const shapeBooking = (r) => ({
  id: r.id, reference: r.reference, status: r.status,
  checkIn: r.check_in, checkOut: r.check_out, nights: nightsBetween(r.check_in, r.check_out),
  guestCount: r.guest_count, total: r.price_snapshot,
  contactName: r.contact_name, contactPhone: r.contact_phone, createdAt: r.created_at, cancelledAt: r.cancelled_at,
  room: { id: r.room_id, type: r.room_type },
  property: { id: r.property_id, name: r.property_name, location: r.location },
  canCancel: rules.canCancelBooking({ status: r.status, checkIn: r.check_in }),
  cancelDeadline: rules.bookingCancelDeadline(r.check_in).toISOString(),
});

const BOOKING_SELECT = `SELECT b.*, r.room_type, r.property_id, p.name AS property_name, p.location
  FROM hotel_bookings b JOIN rooms r ON r.id = b.room_id JOIN properties p ON p.id = r.property_id`;

const idParam = (v) => z.coerce.number().int().positive().parse(v);

// ---------- browse ----------
router.get('/properties', asyncHandler(async (req, res) => {
  const q = z.string().trim().max(100).optional().parse(req.query.q);
  const where = ["p.status = 'ACTIVE'"]; const args = [];
  if (q) { where.push('(p.name LIKE ? OR p.location LIKE ?)'); args.push(likeContains(q), likeContains(q)); }
  const [rows] = await pool.query(
    `SELECT p.id, p.name, p.description, p.location, p.amenities,
            COUNT(r.id) AS roomCount, MIN(r.nightly_price) AS fromPrice
       FROM properties p LEFT JOIN rooms r ON r.property_id = p.id AND r.status = 'ACTIVE'
      WHERE ${where.join(' AND ')} GROUP BY p.id ORDER BY p.name`, args);
  res.json({ data: rows.map((p) => ({ ...p, roomCount: Number(p.roomCount) })) });
}));

router.get('/properties/:id', asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  const [[p]] = await pool.query("SELECT id, name, description, location, amenities FROM properties WHERE id = ? AND status = 'ACTIVE'", [id]);
  if (!p) throw notFound('Property not found.');
  const [rooms] = await pool.query("SELECT id, room_type AS roomType, capacity, nightly_price AS nightlyPrice FROM rooms WHERE property_id = ? AND status = 'ACTIVE' ORDER BY nightly_price", [id]);
  res.json({ data: { ...p, rooms } });
}));

const roomSearch = z.object({
  checkIn: dateSchema.optional(), checkOut: dateSchema.optional(),
  guests: z.coerce.number().int().min(1).max(20).optional(),
  minPrice: z.coerce.number().min(0).max(1e7).optional(), maxPrice: z.coerce.number().min(0).max(1e7).optional(),
  type: z.string().trim().max(80).optional(), q: z.string().trim().max(100).optional(),
  propertyId: z.coerce.number().int().positive().optional(),
});

// FR-HOS-01 / FR-HOS-02: rooms, filtered by dates (hides rooms already booked), guests, price, type.
router.get('/rooms', asyncHandler(async (req, res) => {
  const f = roomSearch.parse(req.query);
  const { page, pageSize, limit, offset } = paginate(req.query);
  let nights = null;
  if (f.checkIn || f.checkOut) {
    const range = stayRange.parse({ checkIn: f.checkIn, checkOut: f.checkOut });
    nights = nightsBetween(range.checkIn, range.checkOut);
    if (range.checkIn < todayUTC()) throw new AppError(422, 'VALIDATION_ERROR', 'Some fields need attention.', { checkIn: ['Check-in can’t be in the past.'] });
  }

  const where = ["r.status = 'ACTIVE'", "p.status = 'ACTIVE'"]; const args = [];
  if (f.guests) { where.push('r.capacity >= ?'); args.push(f.guests); }
  if (f.minPrice != null) { where.push('r.nightly_price >= ?'); args.push(f.minPrice); }
  if (f.maxPrice != null) { where.push('r.nightly_price <= ?'); args.push(f.maxPrice); }
  if (f.type) { where.push('r.room_type LIKE ?'); args.push(likeContains(f.type)); }
  if (f.q) { where.push('(p.name LIKE ? OR p.location LIKE ?)'); args.push(likeContains(f.q), likeContains(f.q)); }
  if (f.propertyId) { where.push('p.id = ?'); args.push(f.propertyId); }
  if (nights) {
    where.push(`NOT EXISTS (SELECT 1 FROM hotel_bookings b WHERE b.room_id = r.id AND b.status IN (${ACTIVE_SQL}) AND b.check_in < ? AND b.check_out > ?)`);
    args.push(f.checkOut, f.checkIn);
  }
  const from = 'FROM rooms r JOIN properties p ON p.id = r.property_id WHERE ' + where.join(' AND ');
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total ${from}`, args);
  const [rows] = await pool.query(
    `SELECT r.id, r.room_type AS roomType, r.capacity, r.nightly_price AS nightlyPrice,
            p.id AS propertyId, p.name AS propertyName, p.location, p.amenities
       ${from} ORDER BY r.nightly_price, r.id LIMIT ? OFFSET ?`, [...args, limit, offset]);
  res.json({
    data: rows.map((r) => ({ ...r, ...(nights ? { nights, stayTotal: fromCents(toCents(r.nightlyPrice) * nights) } : {}) })),
    meta: { page, pageSize, total: Number(total) },
  });
}));

router.get('/rooms/:id', asyncHandler(async (req, res) => {
  const [[r]] = await pool.query(
    `SELECT r.id, r.room_type AS roomType, r.capacity, r.nightly_price AS nightlyPrice,
            p.id AS propertyId, p.name AS propertyName, p.location, p.description, p.amenities
       FROM rooms r JOIN properties p ON p.id = r.property_id
      WHERE r.id = ? AND r.status = 'ACTIVE' AND p.status = 'ACTIVE'`, [idParam(req.params.id)]);
  if (!r) throw notFound('Room not found.');
  res.json({ data: { ...r, cancellationPolicy: rules.BOOKING_POLICY_TEXT } });
}));

router.get('/rooms/:id/availability', asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  const { checkIn, checkOut } = stayRange.parse(req.query);
  const [[room]] = await pool.query(
    `SELECT r.nightly_price FROM rooms r JOIN properties p ON p.id = r.property_id
      WHERE r.id = ? AND r.status = 'ACTIVE' AND p.status = 'ACTIVE'`, [id]);
  if (!room) throw notFound('Room not found.');
  const [clash] = await pool.query(
    `SELECT 1 FROM hotel_bookings WHERE room_id = ? AND status IN (${ACTIVE_SQL}) AND check_in < ? AND check_out > ? LIMIT 1`, [id, checkOut, checkIn]);
  const nights = nightsBetween(checkIn, checkOut);
  res.json({ data: { available: clash.length === 0 && checkIn >= todayUTC(), nights, total: fromCents(toCents(room.nightly_price) * nights) } });
}));

// ---------- bookings ----------
const bookingSchema = z.object({
  roomId: z.coerce.number().int().positive(),
  checkIn: dateSchema, checkOut: dateSchema,
  guestCount: z.coerce.number().int().min(1).max(20),
  contactName: z.string().trim().min(2).max(120).optional(),
  contactPhone: z.string().trim().regex(/^[+\d][\d\s-]{5,28}$/, 'Enter a valid phone number.').optional(),
}).strict();

async function createBooking(user, input) {
  const range = stayRange.parse({ checkIn: input.checkIn, checkOut: input.checkOut });
  if (range.checkIn < todayUTC()) throw new AppError(422, 'VALIDATION_ERROR', 'Some fields need attention.', { checkIn: ['Check-in can’t be in the past.'] });
  const nights = nightsBetween(range.checkIn, range.checkOut);

  return withTransaction(async (conn) => {
    // Lock the room row: concurrent bookings for the same room queue here, so the overlap check below is race-free.
    const [[room]] = await conn.query('SELECT id, property_id, capacity, nightly_price, status FROM rooms WHERE id = ? FOR UPDATE', [input.roomId]);
    if (!room) throw notFound('Room not found.');
    const [[prop]] = await conn.query('SELECT status FROM properties WHERE id = ?', [room.property_id]);
    if (room.status !== 'ACTIVE' || prop.status !== 'ACTIVE') throw conflict('This room is no longer available to book.');
    if (input.guestCount > room.capacity) {
      throw new AppError(422, 'VALIDATION_ERROR', 'Some fields need attention.', { guestCount: [`This room sleeps up to ${room.capacity}.`] });
    }
    const [clash] = await conn.query(
      `SELECT id FROM hotel_bookings WHERE room_id = ? AND status IN (${ACTIVE_SQL}) AND check_in < ? AND check_out > ? LIMIT 1`,
      [room.id, range.checkOut, range.checkIn]);
    if (clash.length) throw conflict('Sorry, that room was just booked for some of those dates. Please pick other dates or another room.');

    const total = fromCents(toCents(room.nightly_price) * nights); // price snapshot (history never changes)
    let id; let reference;
    for (let attempt = 0; attempt < 3; attempt++) {
      reference = generateReference('hotelBooking');
      try {
        const [r] = await conn.query(
          `INSERT INTO hotel_bookings (reference, user_id, room_id, check_in, check_out, guest_count, contact_name, contact_phone, status, price_snapshot)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'CONFIRMED', ?)`,
          [reference, user.id, room.id, range.checkIn, range.checkOut, input.guestCount, input.contactName || user.name, input.contactPhone || user.phone || null, total]);
        id = r.insertId; break;
      } catch (err) { if (err.code !== 'ER_DUP_ENTRY' || attempt === 2) throw err; }
    }
    await audit({ actorUserId: user.id, action: 'HOTEL_BOOKING_CREATED', entityType: 'hotel_booking', entityId: id, metadata: { reference, roomId: room.id, nights, total } }, conn);
    await notify(user.id, { type: 'BOOKING_CONFIRMED', title: `Booking ${reference} confirmed`, body: `${nights} night${nights > 1 ? 's' : ''}, ${range.checkIn} to ${range.checkOut}.`, relatedType: 'hotel_booking', relatedId: id }, conn);
    return id;
  });
}

async function loadBooking(id, userId, conn = pool) {
  const [[row]] = await conn.query(`${BOOKING_SELECT} WHERE b.id = ? AND b.user_id = ?`, [id, userId]);
  return row ? shapeBooking(row) : null;
}

router.post('/hotel-bookings', asyncHandler(async (req, res) => {
  const input = bookingSchema.parse(req.body);
  const out = await runIdempotent(req, 'hotel-booking', async () => {
    const id = await createBooking(req.user, input);
    return { status: 201, body: { data: { booking: await loadBooking(id, req.user.id), policy: rules.BOOKING_POLICY_TEXT } } };
  });
  if (out.replayed) res.set('Idempotent-Replayed', 'true');
  res.status(out.status).json(out.body);
}));

router.get('/hotel-bookings', asyncHandler(async (req, res) => {
  const { page, pageSize, limit, offset } = paginate(req.query);
  const when = z.enum(['upcoming', 'past']).optional().parse(req.query.when);
  const where = ['b.user_id = ?']; const args = [req.user.id];
  if (when === 'upcoming') where.push(`b.check_out >= ? AND b.status IN ('PENDING','CONFIRMED','CHECKED_IN')`);
  if (when === 'past') where.push(`(b.check_out < ? OR b.status IN ('CANCELLED','NO_SHOW','CHECKED_OUT'))`);
  if (when) args.push(todayUTC());
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM hotel_bookings b WHERE ${where.join(' AND ')}`, args);
  const [rows] = await pool.query(`${BOOKING_SELECT} WHERE ${where.join(' AND ')} ORDER BY b.check_in DESC, b.id DESC LIMIT ? OFFSET ?`, [...args, limit, offset]);
  res.json({ data: rows.map(shapeBooking), meta: { page, pageSize, total: Number(total), policy: rules.BOOKING_POLICY_TEXT } });
}));

// Customers can only ever load their own booking; someone else's id looks exactly like a missing one.
router.get('/hotel-bookings/:id', asyncHandler(async (req, res) => {
  const b = await loadBooking(idParam(req.params.id), req.user.id);
  if (!b) throw notFound('Booking not found.');
  res.json({ data: { booking: b, policy: rules.BOOKING_POLICY_TEXT } });
}));

router.patch('/hotel-bookings/:id/cancel', asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  await withTransaction(async (conn) => {
    const [[b]] = await conn.query('SELECT id, reference, status, check_in FROM hotel_bookings WHERE id = ? AND user_id = ? FOR UPDATE', [id, req.user.id]);
    if (!b) throw notFound('Booking not found.');
    if (b.status === 'CANCELLED') throw conflict('This booking is already cancelled.');
    if (!['PENDING', 'CONFIRMED'].includes(b.status)) throw conflict(`A ${b.status.replace('_', ' ').toLowerCase()} booking can’t be cancelled.`);
    if (!rules.canCancelBooking({ status: b.status, checkIn: b.check_in })) throw conflict(`It’s too late to cancel online. ${rules.BOOKING_POLICY_TEXT}`);
    await conn.query("UPDATE hotel_bookings SET status = 'CANCELLED', cancelled_at = UTC_TIMESTAMP() WHERE id = ?", [id]);
    await audit({ actorUserId: req.user.id, action: 'HOTEL_BOOKING_CANCELLED', entityType: 'hotel_booking', entityId: id, metadata: { reference: b.reference, by: 'customer' } }, conn);
    await notify(req.user.id, { type: 'BOOKING_CANCELLED', title: `Booking ${b.reference} cancelled`, relatedType: 'hotel_booking', relatedId: id }, conn);
  });
  res.json({ data: { booking: await loadBooking(id, req.user.id) } });
}));

module.exports = router;
module.exports.shapeBooking = shapeBooking;
