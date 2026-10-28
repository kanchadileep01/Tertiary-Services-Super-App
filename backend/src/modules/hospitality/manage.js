const express = require('express');
const { z } = require('zod');
const { pool, withTransaction } = require('../../config/db');
const asyncHandler = require('../../utils/asyncHandler');
const { notFound, conflict, badRequest } = require('../../utils/errors');
const { paginate } = require('../../utils/pagination');
const { dateSchema, nightsBetween } = require('../../utils/dates');
const { moneySchema } = require('../../utils/money');
const { likeContains } = require('../../utils/sql');
const { requireAuth, requireRole } = require('../../middleware/auth');
const { audit } = require('../../services/audit');
const { notify } = require('../../services/notifications');
const rules = require('../../services/rules');

// Mounted at /admin. Sector operators manage ONLY properties assigned to them; admins manage all.
const router = express.Router();
const guard = [requireAuth, requireRole('admin', 'hospitality_operator')];
const isAdmin = (u) => u.roles.includes('admin');
const idParam = (v) => z.coerce.number().int().positive().parse(v);
const scopeSql = (u) => (isAdmin(u) ? { sql: '', args: [] } : { sql: ' AND p.operator_id = ?', args: [u.id] });

/** Load a property the caller may manage. Someone else's property looks like a missing one (404). */
async function ownedProperty(user, id, conn = pool, lock = false) {
  const s = scopeSql(user);
  const [[p]] = await conn.query(`SELECT p.* FROM properties p WHERE p.id = ?${s.sql}${lock ? ' FOR UPDATE' : ''}`, [id, ...s.args]);
  if (!p) throw notFound('Property not found.');
  return p;
}
async function ownedRoom(user, id, conn = pool) {
  const s = scopeSql(user);
  const [[r]] = await conn.query(`SELECT r.*, p.operator_id FROM rooms r JOIN properties p ON p.id = r.property_id WHERE r.id = ?${s.sql}`, [id, ...s.args]);
  if (!r) throw notFound('Room not found.');
  return r;
}

const propertyFields = {
  name: z.string().trim().min(2).max(150),
  description: z.string().trim().max(2000).nullable().optional(),
  location: z.string().trim().min(2).max(200),
  amenities: z.string().trim().max(500).nullable().optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
};
const createProperty = z.object({ ...propertyFields, operatorId: z.coerce.number().int().positive().optional() }).strict();
const updateProperty = z.object({ ...propertyFields, operatorId: z.coerce.number().int().positive().optional() }).partial().strict()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update.');

const roomFields = {
  roomType: z.string().trim().min(2).max(80),
  capacity: z.coerce.number().int().min(1).max(20),
  nightlyPrice: moneySchema,
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
};
const createRoom = z.object(roomFields).strict();
const updateRoom = z.object(roomFields).partial().strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update.');

// ---------- properties ----------
router.get('/properties', guard, asyncHandler(async (req, res) => {
  const s = scopeSql(req.user);
  const [rows] = await pool.query(
    `SELECT p.id, p.name, p.description, p.location, p.amenities, p.status, p.operator_id AS operatorId,
            COUNT(r.id) AS roomCount
       FROM properties p LEFT JOIN rooms r ON r.property_id = p.id
      WHERE 1=1${s.sql} GROUP BY p.id ORDER BY p.name`, s.args);
  res.json({ data: rows.map((p) => ({ ...p, roomCount: Number(p.roomCount) })) });
}));

async function assertOperator(conn, userId) {
  const [rows] = await conn.query("SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? AND r.name IN ('hospitality_operator','admin')", [userId]);
  if (!rows.length) throw badRequest('That user is not a hospitality operator.');
}

router.post('/properties', guard, asyncHandler(async (req, res) => {
  const b = createProperty.parse(req.body);
  let operatorId = req.user.id;
  if (b.operatorId && b.operatorId !== req.user.id) {
    if (!isAdmin(req.user)) throw badRequest('Only an administrator can assign another operator.');
    await assertOperator(pool, b.operatorId);
    operatorId = b.operatorId;
  }
  const [r] = await pool.query('INSERT INTO properties (operator_id, name, description, location, amenities, status) VALUES (?,?,?,?,?,?)',
    [operatorId, b.name, b.description || null, b.location, b.amenities || null, b.status || 'ACTIVE']);
  await audit({ actorUserId: req.user.id, action: 'PROPERTY_CREATED', entityType: 'property', entityId: r.insertId, metadata: { name: b.name } });
  res.status(201).json({ data: { id: r.insertId } });
}));

router.patch('/properties/:id', guard, asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  const b = updateProperty.parse(req.body);
  const before = await ownedProperty(req.user, id);
  if (b.operatorId !== undefined) {
    if (!isAdmin(req.user)) throw badRequest('Only an administrator can reassign a property.');
    await assertOperator(pool, b.operatorId);
  }
  const map = { name: 'name', description: 'description', location: 'location', amenities: 'amenities', status: 'status', operatorId: 'operator_id' };
  const sets = []; const vals = [];
  for (const [k, col] of Object.entries(map)) if (b[k] !== undefined) { sets.push(`${col} = ?`); vals.push(b[k] === '' ? null : b[k]); }
  await pool.query(`UPDATE properties SET ${sets.join(', ')} WHERE id = ?`, [...vals, id]);
  await audit({ actorUserId: req.user.id, action: 'PROPERTY_UPDATED', entityType: 'property', entityId: id, metadata: { before: { status: before.status, name: before.name }, changed: Object.keys(b) } });
  res.json({ data: { ok: true } });
}));

// ---------- rooms ----------
router.get('/properties/:id/rooms', guard, asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  await ownedProperty(req.user, id);
  const [rows] = await pool.query('SELECT id, room_type AS roomType, capacity, nightly_price AS nightlyPrice, status FROM rooms WHERE property_id = ? ORDER BY room_type, id', [id]);
  res.json({ data: rows });
}));

router.post('/properties/:id/rooms', guard, asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  const b = createRoom.parse(req.body);
  await ownedProperty(req.user, id);
  const [r] = await pool.query('INSERT INTO rooms (property_id, room_type, capacity, nightly_price, status) VALUES (?,?,?,?,?)',
    [id, b.roomType, b.capacity, b.nightlyPrice, b.status || 'ACTIVE']);
  await audit({ actorUserId: req.user.id, action: 'ROOM_CREATED', entityType: 'room', entityId: r.insertId, metadata: { propertyId: id, nightlyPrice: b.nightlyPrice } });
  res.status(201).json({ data: { id: r.insertId } });
}));

// Changing a price never rewrites old bookings: they carry their own price snapshot.
router.patch('/rooms/:id', guard, asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  const b = updateRoom.parse(req.body);
  const before = await ownedRoom(req.user, id);
  const map = { roomType: 'room_type', capacity: 'capacity', nightlyPrice: 'nightly_price', status: 'status' };
  const sets = []; const vals = [];
  for (const [k, col] of Object.entries(map)) if (b[k] !== undefined) { sets.push(`${col} = ?`); vals.push(b[k]); }
  await pool.query(`UPDATE rooms SET ${sets.join(', ')} WHERE id = ?`, [...vals, id]);
  await audit({ actorUserId: req.user.id, action: 'ROOM_UPDATED', entityType: 'room', entityId: id, metadata: { before: { price: before.nightly_price, status: before.status }, changed: Object.keys(b) } });
  res.json({ data: { ok: true } });
}));

// ---------- bookings ----------
const listQuery = z.object({
  status: z.enum(['PENDING', 'CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT', 'CANCELLED', 'NO_SHOW']).optional(),
  q: z.string().trim().max(100).optional(),
  from: dateSchema.optional(), to: dateSchema.optional(),
  propertyId: z.coerce.number().int().positive().optional(),
});

router.get('/hotel-bookings', guard, asyncHandler(async (req, res) => {
  const f = listQuery.parse(req.query);
  const { page, pageSize, limit, offset } = paginate(req.query);
  const s = scopeSql(req.user);
  const where = [`1=1${s.sql}`]; const args = [...s.args];
  if (f.status) { where.push('b.status = ?'); args.push(f.status); }
  if (f.propertyId) { where.push('p.id = ?'); args.push(f.propertyId); }
  if (f.from) { where.push('b.check_out >= ?'); args.push(f.from); }
  if (f.to) { where.push('b.check_in <= ?'); args.push(f.to); }
  if (f.q) { where.push('(b.reference LIKE ? OR u.name LIKE ? OR b.contact_name LIKE ? OR u.email LIKE ?)'); const l = likeContains(f.q); args.push(l, l, l, l); }
  const from = `FROM hotel_bookings b JOIN rooms r ON r.id = b.room_id JOIN properties p ON p.id = r.property_id JOIN users u ON u.id = b.user_id WHERE ${where.join(' AND ')}`;
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total ${from}`, args);
  const [rows] = await pool.query(
    `SELECT b.id, b.reference, b.status, b.check_in, b.check_out, b.guest_count, b.price_snapshot, b.contact_name, b.contact_phone, b.created_at,
            r.room_type, p.id AS property_id, p.name AS property_name, u.name AS customer_name, u.email AS customer_email
       ${from} ORDER BY b.check_in DESC, b.id DESC LIMIT ? OFFSET ?`, [...args, limit, offset]);
  const admin = isAdmin(req.user);
  res.json({
    data: rows.map((r) => ({
      id: r.id, reference: r.reference, status: r.status, checkIn: r.check_in, checkOut: r.check_out, nights: nightsBetween(r.check_in, r.check_out),
      guestCount: r.guest_count, total: r.price_snapshot, roomType: r.room_type, propertyId: r.property_id, propertyName: r.property_name,
      customerName: r.contact_name || r.customer_name, contactPhone: r.contact_phone,
      ...(admin ? { customerEmail: r.customer_email } : {}), // operators don't need the email (data minimisation)
      allowedStatuses: rules.BOOKING_TRANSITIONS[r.status] || [],
    })),
    meta: { page, pageSize, total: Number(total) },
  });
}));

router.patch('/hotel-bookings/:id/status', guard, asyncHandler(async (req, res) => {
  const id = idParam(req.params.id);
  const { status } = z.object({ status: z.enum(['CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT', 'CANCELLED', 'NO_SHOW']) }).strict().parse(req.body);
  await withTransaction(async (conn) => {
    const s = scopeSql(req.user);
    const [[b]] = await conn.query(
      `SELECT b.id, b.reference, b.status, b.user_id FROM hotel_bookings b JOIN rooms r ON r.id = b.room_id JOIN properties p ON p.id = r.property_id
        WHERE b.id = ?${s.sql} FOR UPDATE`, [id, ...s.args]);
    if (!b) throw notFound('Booking not found.');
    if (!rules.canTransition(b.status, status)) throw conflict(`A ${b.status.replace('_', ' ').toLowerCase()} booking can’t be changed to ${status.replace('_', ' ').toLowerCase()}.`);
    await conn.query('UPDATE hotel_bookings SET status = ?, cancelled_at = IF(? = \'CANCELLED\', UTC_TIMESTAMP(), cancelled_at) WHERE id = ?', [status, status, id]);
    await audit({ actorUserId: req.user.id, action: 'HOTEL_BOOKING_STATUS', entityType: 'hotel_booking', entityId: id, metadata: { reference: b.reference, from: b.status, to: status, by: 'operator' } }, conn);
    if (status === 'CONFIRMED' || status === 'CANCELLED') {
      await notify(b.user_id, { type: `BOOKING_${status}`, title: `Booking ${b.reference} ${status.toLowerCase()}`, relatedType: 'hotel_booking', relatedId: id }, conn);
    }
  });
  res.json({ data: { ok: true } });
}));

module.exports = router;
