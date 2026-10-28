const test = require('node:test');
const assert = require('node:assert');
const { pool, api, loginAs, makeUser, day, iso } = require('./helpers');

test.after(async () => { await pool.end(); });

let customer, hotel, admin, rival, roomId, otherRoomId, propId;

test.before(async () => {
  customer = await loginAs('customer');
  hotel = await loginAs('hotel');
  admin = await loginAs('admin');
  rival = await makeUser('rival-hotel@example.com', ['hospitality_operator']);
  const [rooms] = await pool.query("SELECT r.id, r.property_id, r.nightly_price FROM rooms r WHERE r.room_type = 'Standard Double'");
  roomId = rooms[0].id; propId = rooms[0].property_id;
  const [[other]] = await pool.query("SELECT id FROM rooms WHERE room_type = 'Single Room'");
  otherRoomId = other.id;
});

const book = (a, body, headers) => api(a, 'post', '/hotel-bookings', body, headers);

test('browse: properties, rooms and filters', async () => {
  const props = await api(customer, 'get', '/properties');
  assert.strictEqual(props.status, 200);
  assert.ok(props.body.data.length >= 2);
  const byGuests = await api(customer, 'get', '/rooms?guests=3');
  assert.ok(byGuests.body.data.every((r) => r.capacity >= 3));
  const byPrice = await api(customer, 'get', '/rooms?maxPrice=100');
  assert.ok(byPrice.body.data.length > 0 && byPrice.body.data.every((r) => Number(r.nightlyPrice) <= 100));
  const withDates = await api(customer, 'get', `/rooms?checkIn=${day(10)}&checkOut=${day(12)}`);
  assert.strictEqual(withDates.body.data[0].nights, 2);
  assert.match(withDates.body.data[0].stayTotal, /^\d+\.\d{2}$/);
  assert.strictEqual((await api(customer, 'get', `/rooms?checkIn=${day(12)}&checkOut=${day(10)}`)).status, 422);
});

test('browse requires login', async () => {
  const request = require('supertest');
  const { app } = require('./helpers');
  assert.strictEqual((await request(app).get('/api/v1/rooms')).status, 401);
  assert.strictEqual((await request(app).get('/api/v1/hotel-bookings')).status, 401);
});

test('booking: price is nights x nightly price, as a decimal string, and is snapshotted', async () => {
  const res = await book(customer, { roomId, checkIn: day(20), checkOut: day(23), guestCount: 2 });
  assert.strictEqual(res.status, 201);
  const b = res.body.data.booking;
  assert.strictEqual(b.nights, 3);
  assert.strictEqual(b.total, '360.00');
  assert.strictEqual(b.status, 'CONFIRMED');
  assert.match(b.reference, /^HB-[A-Z2-9]{8}$/);
  assert.strictEqual(b.canCancel, true);
  // Later price changes never rewrite history.
  await pool.query('UPDATE rooms SET nightly_price = 999.00 WHERE id = ?', [roomId]);
  const again = await api(customer, 'get', `/hotel-bookings/${b.id}`);
  assert.strictEqual(again.body.data.booking.total, '360.00');
  await pool.query('UPDATE rooms SET nightly_price = 120.00 WHERE id = ?', [roomId]);
});

test('booking: overlapping dates rejected (409), adjacent dates allowed, room hidden from search', async () => {
  const clash = await book(customer, { roomId, checkIn: day(21), checkOut: day(24), guestCount: 1 });
  assert.strictEqual(clash.status, 409);
  const sameDay = await book(customer, { roomId, checkIn: day(23), checkOut: day(25), guestCount: 1 }); // checkout day == next check-in
  assert.strictEqual(sameDay.status, 201);
  const before = await book(customer, { roomId, checkIn: day(18), checkOut: day(20), guestCount: 1 });
  assert.strictEqual(before.status, 201);
  const search = await api(customer, 'get', `/rooms?checkIn=${day(21)}&checkOut=${day(22)}`);
  assert.ok(!search.body.data.some((r) => r.id === roomId));
  const avail = await api(customer, 'get', `/rooms/${roomId}/availability?checkIn=${day(21)}&checkOut=${day(22)}`);
  assert.strictEqual(avail.body.data.available, false);
  const free = await api(customer, 'get', `/rooms/${roomId}/availability?checkIn=${day(40)}&checkOut=${day(41)}`);
  assert.strictEqual(free.body.data.available, true);
});

test('booking: validation (past dates, order, too long, too many guests, unknown fields)', async () => {
  const cases = [
    [{ roomId, checkIn: day(-2), checkOut: day(1), guestCount: 1 }, 422],
    [{ roomId, checkIn: day(30), checkOut: day(30), guestCount: 1 }, 422],
    [{ roomId, checkIn: day(30), checkOut: day(29), guestCount: 1 }, 422],
    [{ roomId, checkIn: day(30), checkOut: day(70), guestCount: 1 }, 422],
    [{ roomId, checkIn: day(30), checkOut: day(31), guestCount: 9 }, 422],
    [{ roomId, checkIn: '2027-02-30', checkOut: '2027-03-02', guestCount: 1 }, 422],
    [{ roomId, checkIn: day(30), checkOut: day(31), guestCount: 1, status: 'CHECKED_IN' }, 422],
    [{ roomId, checkIn: day(30), checkOut: day(31), guestCount: 1, price_snapshot: '0.01' }, 422],
    [{ roomId: 999999, checkIn: day(30), checkOut: day(31), guestCount: 1 }, 404],
  ];
  for (const [body, expected] of cases) assert.strictEqual((await book(customer, body)).status, expected, JSON.stringify(body));
});

test('booking: 6 simultaneous requests for the same room/dates -> exactly one succeeds', async () => {
  const body = { roomId: otherRoomId, checkIn: day(50), checkOut: day(52), guestCount: 1 };
  const results = await Promise.all(Array.from({ length: 6 }, () => book(customer, body)));
  const codes = results.map((r) => r.status).sort();
  assert.deepStrictEqual(codes, [201, 409, 409, 409, 409, 409]);
  const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM hotel_bookings WHERE room_id = ? AND check_in = ?", [otherRoomId, day(50)]);
  assert.strictEqual(Number(n), 1);
});

test('booking: duplicate submit with the same Idempotency-Key creates one booking and replays the response', async () => {
  const body = { roomId: otherRoomId, checkIn: day(60), checkOut: day(61), guestCount: 1 };
  const key = 'idem-test-key-0001';
  const first = await book(customer, body, { 'Idempotency-Key': key });
  const second = await book(customer, body, { 'Idempotency-Key': key });
  assert.strictEqual(first.status, 201);
  assert.strictEqual(second.status, 201);
  assert.strictEqual(second.headers['idempotent-replayed'], 'true');
  assert.strictEqual(first.body.data.booking.reference, second.body.data.booking.reference);
  const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM hotel_bookings WHERE room_id = ? AND check_in = ?', [otherRoomId, day(60)]);
  assert.strictEqual(Number(n), 1);
  // A failed attempt must not "burn" the key: the user can retry after fixing the problem.
  const bad = await book(customer, { ...body, checkIn: day(60), checkOut: day(61), guestCount: 1 }, { 'Idempotency-Key': 'idem-test-key-0002' });
  assert.strictEqual(bad.status, 409);
  const retry = await book(customer, { ...body, checkIn: day(65), checkOut: day(66) }, { 'Idempotency-Key': 'idem-test-key-0002' });
  assert.strictEqual(retry.status, 201);
  assert.strictEqual((await book(customer, body, { 'Idempotency-Key': 'bad key!' })).status, 400);
});

test('booking: inactive room or property cannot be booked', async () => {
  await pool.query("UPDATE rooms SET status = 'INACTIVE' WHERE id = ?", [otherRoomId]);
  assert.strictEqual((await book(customer, { roomId: otherRoomId, checkIn: day(80), checkOut: day(81), guestCount: 1 })).status, 409);
  assert.ok(!(await api(customer, 'get', '/rooms')).body.data.some((r) => r.id === otherRoomId));
  await pool.query("UPDATE rooms SET status = 'ACTIVE' WHERE id = ?", [otherRoomId]);
});

test('my bookings: only my own, and strangers get 404 not 403', async () => {
  const mine = await api(customer, 'get', '/hotel-bookings');
  assert.ok(mine.body.meta.total >= 3);
  const stranger = rival.agent;
  assert.strictEqual((await api(stranger, 'get', '/hotel-bookings')).body.data.length, 0);
  const someId = mine.body.data[0].id;
  assert.strictEqual((await api(stranger, 'get', `/hotel-bookings/${someId}`)).status, 404);
  assert.strictEqual((await api(stranger, 'patch', `/hotel-bookings/${someId}/cancel`, {})).status, 404);
});

test('cancel: allowed before the window, frees the room, double cancel and late cancel rejected', async () => {
  const res = await book(customer, { roomId, checkIn: day(90), checkOut: day(92), guestCount: 2 });
  const id = res.body.data.booking.id;
  const c = await api(customer, 'patch', `/hotel-bookings/${id}/cancel`, {});
  assert.strictEqual(c.status, 200);
  assert.strictEqual(c.body.data.booking.status, 'CANCELLED');
  assert.strictEqual((await api(customer, 'patch', `/hotel-bookings/${id}/cancel`, {})).status, 409);
  assert.strictEqual((await book(customer, { roomId, checkIn: day(90), checkOut: day(92), guestCount: 2 })).status, 201); // dates freed

  // Check-in tomorrow => inside the 24h window => online cancellation refused.
  const soon = await book(customer, { roomId: otherRoomId, checkIn: day(1), checkOut: day(2), guestCount: 1 });
  assert.strictEqual(soon.status, 201);
  assert.strictEqual(soon.body.data.booking.canCancel, false);
  assert.strictEqual((await api(customer, 'patch', `/hotel-bookings/${soon.body.data.booking.id}/cancel`, {})).status, 409);
});

test('operator scope: sees only own property bookings; rival and customers are blocked', async () => {
  const list = await api(hotel, 'get', '/admin/hotel-bookings?pageSize=100');
  assert.strictEqual(list.status, 200);
  assert.ok(list.body.data.length >= 5);
  assert.ok(!('customerEmail' in list.body.data[0]));                       // data minimisation for operators
  assert.strictEqual((await api(rival.agent, 'get', '/admin/hotel-bookings')).body.data.length, 0);
  assert.strictEqual((await api(rival.agent, 'get', `/admin/properties/${propId}/rooms`)).status, 404);
  assert.strictEqual((await api(rival.agent, 'patch', `/admin/properties/${propId}`, { name: 'Hijacked' })).status, 404);
  assert.strictEqual((await api(customer, 'get', '/admin/properties')).status, 403);
  assert.strictEqual((await api(customer, 'get', '/admin/hotel-bookings')).status, 403);
  const adminList = await api(admin, 'get', '/admin/hotel-bookings?pageSize=100');
  assert.ok('customerEmail' in adminList.body.data[0]);
  // an events operator has no business in hospitality management
  assert.strictEqual((await api(await loginAs('events'), 'get', '/admin/properties')).status, 403);
});

test('operator: manage properties and rooms; validation; price change does not touch history', async () => {
  const created = await api(hotel, 'post', '/admin/properties', { name: 'Lakeside Inn', location: 'Lake Road', amenities: 'Wi-Fi, Breakfast' });
  assert.strictEqual(created.status, 201);
  const pid = created.body.data.id;
  const [[p]] = await pool.query('SELECT operator_id FROM properties WHERE id = ?', [pid]);
  const [[me]] = await pool.query("SELECT id FROM users WHERE email = 'hotel@tssa.test'");
  assert.strictEqual(p.operator_id, me.id);
  assert.strictEqual((await api(hotel, 'post', '/admin/properties', { name: 'x', location: 'y' })).status, 422);
  assert.strictEqual((await api(hotel, 'post', '/admin/properties', { name: 'Sneaky Place', location: 'Here', operatorId: rival.id })).status, 400);

  const room = await api(hotel, 'post', `/admin/properties/${pid}/rooms`, { roomType: 'Loft', capacity: 3, nightlyPrice: '99.5' });
  assert.strictEqual(room.status, 201);
  const [[r]] = await pool.query('SELECT nightly_price FROM rooms WHERE id = ?', [room.body.data.id]);
  assert.strictEqual(r.nightly_price, '99.50');
  for (const bad of [{ nightlyPrice: '-5' }, { nightlyPrice: '1.999' }, { capacity: 0 }]) {
    assert.strictEqual((await api(hotel, 'patch', `/admin/rooms/${room.body.data.id}`, bad)).status, 422, JSON.stringify(bad));
  }
  assert.strictEqual((await api(hotel, 'patch', `/admin/rooms/${room.body.data.id}`, { status: 'INACTIVE' })).status, 200);
  assert.strictEqual((await api(admin, 'patch', `/admin/properties/${pid}`, { operatorId: rival.id })).status, 200); // admin can reassign
  assert.strictEqual((await api(hotel, 'get', `/admin/properties/${pid}/rooms`)).status, 404);                      // ...and the original operator loses access
});

test('operator: booking status changes follow the state machine and notify the customer', async () => {
  const mk = await book(customer, { roomId, checkIn: day(100), checkOut: day(101), guestCount: 1 });
  const id = mk.body.data.booking.id;
  const put = (status) => api(hotel, 'patch', `/admin/hotel-bookings/${id}/status`, { status });
  assert.strictEqual((await put('CHECKED_OUT')).status, 409);   // can't skip check-in
  assert.strictEqual((await put('CHECKED_IN')).status, 200);
  assert.strictEqual((await put('CANCELLED')).status, 409);     // can't cancel once checked in
  assert.strictEqual((await put('CHECKED_OUT')).status, 200);
  assert.strictEqual((await put('CONFIRMED')).status, 409);     // terminal
  assert.strictEqual((await api(hotel, 'patch', `/admin/hotel-bookings/${id}/status`, { status: 'EXPLODED' })).status, 422);
  assert.strictEqual((await api(rival.agent, 'patch', `/admin/hotel-bookings/${id}/status`, { status: 'CANCELLED' })).status, 404);

  const mk2 = await book(customer, { roomId, checkIn: day(110), checkOut: day(111), guestCount: 1 });
  assert.strictEqual((await api(hotel, 'patch', `/admin/hotel-bookings/${mk2.body.data.booking.id}/status`, { status: 'CANCELLED' })).status, 200);
  const notes = await api(customer, 'get', '/notifications');
  assert.ok(notes.body.meta.unread > 0);
  assert.ok(notes.body.data.some((n) => n.type === 'BOOKING_CANCELLED'));
  assert.strictEqual((await api(customer, 'post', '/notifications/read-all', {})).status, 200);
  assert.strictEqual((await api(customer, 'get', '/notifications')).body.meta.unread, 0);
});

test('audit trail records booking lifecycle with the actor', async () => {
  const [rows] = await pool.query("SELECT DISTINCT action FROM audit_logs WHERE action LIKE 'HOTEL_BOOKING%' OR action LIKE 'PROPERTY%' OR action LIKE 'ROOM%'");
  const actions = rows.map((r) => r.action);
  for (const a of ['HOTEL_BOOKING_CREATED', 'HOTEL_BOOKING_CANCELLED', 'HOTEL_BOOKING_STATUS', 'PROPERTY_CREATED', 'ROOM_CREATED', 'ROOM_UPDATED']) assert.ok(actions.includes(a), a);
  const [[n]] = await pool.query("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'HOTEL_BOOKING_CREATED' AND actor_user_id IS NULL");
  assert.strictEqual(Number(n.n), 0);
});

test('dashboard reflects hospitality activity', async () => {
  const s = await api(customer, 'get', '/dashboard/summary');
  assert.ok(s.body.data.activeBookings >= 3);
  const a = await api(customer, 'get', '/dashboard/activity?limit=5');
  assert.ok(a.body.data.some((r) => r.module === 'HOSPITALITY'));
});
