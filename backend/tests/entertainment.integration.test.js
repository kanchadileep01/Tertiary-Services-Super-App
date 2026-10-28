const test = require('node:test');
const assert = require('node:assert');
const { pool, api, loginAs, makeUser, iso } = require('./helpers');

test.after(async () => { await pool.end(); });

let customer, organizer, admin, rival, showcase, general, vip;

const reserve = (a, body, headers) => api(a, 'post', '/event-reservations', body, headers);
const remaining = async (ttId) => { const [[t]] = await pool.query('SELECT capacity - sold_or_reserved_count AS left_ FROM ticket_types WHERE id = ?', [ttId]); return Number(t.left_); };

/** Insert an event + one ticket type directly (lets tests create past/closed events the API refuses to). */
async function makeEvent({ organizerEmail = 'events@tssa.test', startsInDays = 20, cutoffHours = null, status = 'PUBLISHED', capacity = 5, price = '10.00', title = 'Test Event' } = {}) {
  const [[o]] = await pool.query('SELECT id FROM users WHERE email = ?', [organizerEmail]);
  const start = new Date(Date.now() + startsInDays * 86400000);
  const cutoff = cutoffHours == null ? new Date(start.getTime() - 3600000) : new Date(Date.now() + cutoffHours * 3600000);
  const [e] = await pool.query('INSERT INTO events (organizer_id, title, venue, starts_at, ends_at, sale_cutoff, status) VALUES (?,?,?,?,?,?,?)',
    [o.id, title, 'Hall', start, new Date(start.getTime() + 7200000), cutoff, status]);
  const [t] = await pool.query('INSERT INTO ticket_types (event_id, name, price, capacity) VALUES (?,?,?,?)', [e.insertId, 'General', price, capacity]);
  return { eventId: e.insertId, ttId: t.insertId };
}

test.before(async () => {
  customer = await loginAs('customer'); organizer = await loginAs('events'); admin = await loginAs('admin');
  rival = await makeUser('rival-events@example.com', ['event_operator']);
  const [[e]] = await pool.query("SELECT id FROM events WHERE title = 'Innovation Showcase Night'");
  showcase = e.id;
  const [tts] = await pool.query('SELECT id, name FROM ticket_types WHERE event_id = ?', [showcase]);
  general = tts.find((t) => t.name === 'General').id; vip = tts.find((t) => t.name === 'VIP').id;
});

test('browse: only published upcoming events; drafts, cancelled and past events are hidden', async () => {
  const past = await makeEvent({ startsInDays: -2, title: 'Past Event' });
  const cancelled = await makeEvent({ status: 'CANCELLED', title: 'Cancelled Event' });
  const list = await api(customer, 'get', '/events');
  assert.strictEqual(list.status, 200);
  const titles = list.body.data.map((e) => e.title);
  assert.ok(titles.includes('Innovation Showcase Night') && titles.includes('Jazz Under the Stars'));
  assert.ok(!titles.includes('Career Fair (draft)') && !titles.includes('Past Event') && !titles.includes('Cancelled Event'));
  const ev = list.body.data.find((e) => e.id === showcase);
  assert.strictEqual(ev.remaining, 230);
  assert.strictEqual(ev.fromPrice, '15.00');
  assert.strictEqual(ev.saleOpen, true);
  const [[draft]] = await pool.query("SELECT id FROM events WHERE status = 'DRAFT' LIMIT 1");
  assert.strictEqual((await api(customer, 'get', `/events/${draft.id}`)).status, 404);
  assert.strictEqual((await api(customer, 'get', `/events/${cancelled.eventId}`)).status, 404);
  assert.strictEqual((await api(customer, 'get', `/events/${past.eventId}`)).body?.data?.saleOpen ?? false, false);
});

test('browse: search and filters', async () => {
  assert.deepStrictEqual((await api(customer, 'get', '/events?q=jazz')).body.data.map((e) => e.title), ['Jazz Under the Stars']);
  assert.ok((await api(customer, 'get', '/events?category=Music')).body.data.every((e) => e.category === 'Music'));
  assert.strictEqual((await api(customer, 'get', '/events?q=zzzznothing')).body.data.length, 0);
  assert.ok((await api(customer, 'get', '/events/categories')).body.data.includes('Music'));
  const detail = await api(customer, 'get', `/events/${showcase}`);
  assert.strictEqual(detail.body.data.ticketTypes.length, 2);
  assert.ok(detail.body.data.cancellationPolicy);
});

test('reserve: total = price x quantity, capacity decreases, reference issued', async () => {
  const res = await reserve(customer, { ticketTypeId: vip, quantity: 3 });
  assert.strictEqual(res.status, 201);
  const r = res.body.data.reservation;
  assert.strictEqual(r.total, '120.00');
  assert.strictEqual(r.status, 'RESERVED');
  assert.match(r.reference, /^EV-[A-Z2-9]{8}$/);
  assert.strictEqual(await remaining(vip), 27);
});

test('reserve: validation (quantity bounds, unknown fields) and sold-out handling', async () => {
  for (const body of [{ ticketTypeId: vip, quantity: 0 }, { ticketTypeId: vip, quantity: 11 }, { ticketTypeId: vip, quantity: 1.5 }, { ticketTypeId: vip, quantity: 1, price: '0.01' }, { quantity: 1 }]) {
    assert.strictEqual((await reserve(customer, body)).status, 422, JSON.stringify(body));
  }
  const small = await makeEvent({ capacity: 2 });
  assert.strictEqual((await reserve(customer, { ticketTypeId: small.ttId, quantity: 3 })).status, 409);
  assert.strictEqual((await reserve(customer, { ticketTypeId: small.ttId, quantity: 2 })).status, 201);
  const soldOut = await reserve(customer, { ticketTypeId: small.ttId, quantity: 1 });
  assert.strictEqual(soldOut.status, 409);
  assert.match(soldOut.body.error.message, /sold out/i);
  assert.strictEqual(await remaining(small.ttId), 0);
  assert.strictEqual((await reserve(customer, { ticketTypeId: 999999, quantity: 1 })).status, 404);
});

test('reserve: closed sales (cutoff passed), unpublished and cancelled events are refused', async () => {
  const closed = await makeEvent({ cutoffHours: -1 });
  assert.strictEqual((await reserve(customer, { ticketTypeId: closed.ttId, quantity: 1 })).status, 409);
  const draft = await makeEvent({ status: 'DRAFT' });
  assert.strictEqual((await reserve(customer, { ticketTypeId: draft.ttId, quantity: 1 })).status, 404);
  const gone = await makeEvent({ status: 'CANCELLED' });
  assert.strictEqual((await reserve(customer, { ticketTypeId: gone.ttId, quantity: 1 })).status, 404);
  assert.strictEqual(await remaining(closed.ttId), 5);
});

test('reserve: 12 simultaneous buyers for 5 tickets -> exactly 5 succeed, never oversold', async () => {
  const { ttId } = await makeEvent({ capacity: 5 });
  const results = await Promise.all(Array.from({ length: 12 }, () => reserve(customer, { ticketTypeId: ttId, quantity: 1 })));
  const ok = results.filter((r) => r.status === 201).length;
  const conflict = results.filter((r) => r.status === 409).length;
  assert.strictEqual(ok, 5);
  assert.strictEqual(conflict, 7);
  const [[t]] = await pool.query('SELECT sold_or_reserved_count AS s, capacity FROM ticket_types WHERE id = ?', [ttId]);
  assert.strictEqual(t.s, 5);
  const [[{ n }]] = await pool.query("SELECT COALESCE(SUM(quantity),0) AS n FROM event_reservations WHERE ticket_type_id = ? AND status = 'RESERVED'", [ttId]);
  assert.strictEqual(Number(n), 5);
});

test('reserve: the database itself refuses to exceed capacity (backstop)', async () => {
  const { ttId } = await makeEvent({ capacity: 3 });
  await assert.rejects(pool.query('UPDATE ticket_types SET sold_or_reserved_count = 4 WHERE id = ?', [ttId]));
});

test('reserve: duplicate submit with one Idempotency-Key reserves once', async () => {
  const { ttId } = await makeEvent({ capacity: 10 });
  const key = 'ent-idem-key-0001';
  const a = await reserve(customer, { ticketTypeId: ttId, quantity: 2 }, { 'Idempotency-Key': key });
  const b = await reserve(customer, { ticketTypeId: ttId, quantity: 2 }, { 'Idempotency-Key': key });
  assert.strictEqual(a.status, 201);
  assert.strictEqual(b.headers['idempotent-replayed'], 'true');
  assert.strictEqual(a.body.data.reservation.reference, b.body.data.reservation.reference);
  assert.strictEqual(await remaining(ttId), 8);
  const c = await reserve(customer, { ticketTypeId: ttId, quantity: 3 }, { 'Idempotency-Key': key });  // same key, different action payload still replays
  assert.strictEqual(c.body.data.reservation.reference, a.body.data.reservation.reference);
  assert.strictEqual(await remaining(ttId), 8);
});

test('my tickets: own only; strangers get 404; cancel releases capacity exactly once', async () => {
  const { ttId } = await makeEvent({ capacity: 4 });
  const r = (await reserve(customer, { ticketTypeId: ttId, quantity: 3 })).body.data.reservation;
  assert.strictEqual(await remaining(ttId), 1);
  assert.strictEqual((await api(rival.agent, 'get', `/event-reservations/${r.id}`)).status, 404);
  assert.strictEqual((await api(rival.agent, 'patch', `/event-reservations/${r.id}/cancel`, {})).status, 404);
  assert.strictEqual((await api(rival.agent, 'get', '/event-reservations')).body.data.length, 0);
  const c = await api(customer, 'patch', `/event-reservations/${r.id}/cancel`, {});
  assert.strictEqual(c.status, 200);
  assert.strictEqual(c.body.data.reservation.status, 'CANCELLED');
  assert.strictEqual(await remaining(ttId), 4);
  assert.strictEqual((await api(customer, 'patch', `/event-reservations/${r.id}/cancel`, {})).status, 409);
  assert.strictEqual(await remaining(ttId), 4);                                        // not released twice
});

test('cancel: refused inside the 24h window', async () => {
  const soon = await makeEvent({ startsInDays: 0.5, cutoffHours: 6, capacity: 5 });   // starts in 12h
  const r = (await reserve(customer, { ticketTypeId: soon.ttId, quantity: 1 })).body.data.reservation;
  assert.strictEqual(r.canCancel, false);
  assert.strictEqual((await api(customer, 'patch', `/event-reservations/${r.id}/cancel`, {})).status, 409);
  assert.strictEqual(await remaining(soon.ttId), 4);
});

test('organizer: create draft, cannot publish without tickets, validation, then publish', async () => {
  const body = { title: 'Poetry Slam', venue: 'Cafe Hall', city: 'Campus City', category: 'Community', startsAt: iso(30), endsAt: iso(30, 2), saleCutoff: iso(29) };
  const created = await api(organizer, 'post', '/admin/events', body);
  assert.strictEqual(created.status, 201);
  const id = created.body.data.id;
  assert.strictEqual((await api(organizer, 'post', '/admin/events', { ...body, endsAt: iso(29) })).status, 422);           // ends before start
  assert.strictEqual((await api(organizer, 'post', '/admin/events', { ...body, saleCutoff: iso(31) })).status, 422);       // sales close after start
  assert.strictEqual((await api(organizer, 'post', '/admin/events', { ...body, startsAt: 'next friday' })).status, 422);
  assert.strictEqual((await api(organizer, 'post', '/admin/events', { ...body, organizerId: rival.id })).status, 400);
  assert.strictEqual((await api(customer, 'get', `/events/${id}`)).status, 404);                                          // drafts invisible
  assert.strictEqual((await api(organizer, 'post', `/admin/events/${id}/publish`, {})).status, 409);                      // no tickets yet
  for (const bad of [{ name: 'x', price: '-1', capacity: 10 }, { name: 'x', price: '5', capacity: 0 }, { name: 'x', price: '1.234', capacity: 5 }]) {
    assert.strictEqual((await api(organizer, 'post', `/admin/events/${id}/ticket-types`, bad)).status, 422, JSON.stringify(bad));
  }
  const tt = await api(organizer, 'post', `/admin/events/${id}/ticket-types`, { name: 'Entry', price: '7.5', capacity: 40 });
  assert.strictEqual(tt.status, 201);
  assert.strictEqual((await api(organizer, 'post', `/admin/events/${id}/publish`, {})).status, 200);
  assert.strictEqual((await api(customer, 'get', `/events/${id}`)).status, 200);
  assert.strictEqual((await api(organizer, 'post', `/admin/events/${id}/publish`, {})).status, 409);                      // already published

  const r = (await reserve(customer, { ticketTypeId: tt.body.data.id, quantity: 4 })).body.data.reservation;
  assert.strictEqual(r.total, '30.00');
  // capacity can never be reduced below what is already reserved
  assert.strictEqual((await api(organizer, 'patch', `/admin/ticket-types/${tt.body.data.id}`, { capacity: 3 })).status, 422);
  assert.strictEqual((await api(organizer, 'patch', `/admin/ticket-types/${tt.body.data.id}`, { capacity: 4 })).status, 200);
  // price changes do not rewrite existing reservations
  await api(organizer, 'patch', `/admin/ticket-types/${tt.body.data.id}`, { price: '99' });
  assert.strictEqual((await api(customer, 'get', `/event-reservations/${r.id}`)).body.data.reservation.total, '30.00');
  assert.strictEqual((await api(organizer, 'post', `/admin/events/${id}/unpublish`, {})).status, 200);
  assert.strictEqual((await api(customer, 'get', `/events/${id}`)).status, 404);
});

test('organizer scope: rivals and customers cannot touch someone else\'s event', async () => {
  const body = { title: 'Mine', venue: 'Venue', startsAt: iso(30), endsAt: iso(30, 2), saleCutoff: iso(29) };
  const id = (await api(organizer, 'post', '/admin/events', body)).body.data.id;
  assert.strictEqual((await api(rival.agent, 'patch', `/admin/events/${id}`, { title: 'Hijacked' })).status, 404);
  assert.strictEqual((await api(rival.agent, 'post', `/admin/events/${id}/cancel`, {})).status, 404);
  assert.strictEqual((await api(rival.agent, 'get', `/admin/events/${id}/reservations`)).status, 404);
  assert.strictEqual((await api(rival.agent, 'get', `/admin/events/${id}/reservations.csv`)).status, 404);
  assert.strictEqual((await api(rival.agent, 'post', `/admin/events/${id}/ticket-types`, { name: 'x', price: '1', capacity: 1 })).status, 404);
  assert.ok(!(await api(rival.agent, 'get', '/admin/events')).body.data.some((e) => e.id === id));
  assert.strictEqual((await api(customer, 'get', '/admin/events')).status, 403);
  assert.strictEqual((await api(customer, 'post', `/admin/events/${id}/cancel`, {})).status, 403);
  assert.strictEqual((await api(await loginAs('hotel'), 'get', '/admin/events')).status, 403);
  assert.ok((await api(admin, 'get', '/admin/events')).body.data.some((e) => e.id === id));
});

test('event cancellation: reservations flip to EVENT_CANCELLED, customers notified, all in one go', async () => {
  const { eventId, ttId } = await makeEvent({ capacity: 20, title: 'Doomed Gig' });
  const c2 = await makeUser('second-fan@example.com');
  const a = (await reserve(customer, { ticketTypeId: ttId, quantity: 2 })).body.data.reservation;
  const b = (await reserve(c2.agent, { ticketTypeId: ttId, quantity: 1 })).body.data.reservation;
  const res = await api(organizer, 'post', `/admin/events/${eventId}/cancel`, {});
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.data.reservationsAffected, 2);
  for (const [agent, r] of [[customer, a], [c2.agent, b]]) {
    const got = (await api(agent, 'get', `/event-reservations/${r.id}`)).body.data.reservation;
    assert.strictEqual(got.status, 'EVENT_CANCELLED');
    assert.strictEqual(got.canCancel, false);
    const notes = (await api(agent, 'get', '/notifications')).body.data;
    assert.ok(notes.some((n) => n.type === 'EVENT_CANCELLED' && n.title.includes('Doomed Gig')));
  }
  assert.strictEqual((await api(organizer, 'post', `/admin/events/${eventId}/cancel`, {})).status, 409);
  assert.strictEqual((await api(organizer, 'patch', `/admin/events/${eventId}`, { title: 'Zombie' })).status, 409);
  assert.strictEqual((await api(customer, 'patch', `/event-reservations/${a.id}/cancel`, {})).status, 409);
  assert.strictEqual((await reserve(customer, { ticketTypeId: ttId, quantity: 1 })).status, 404);
  const [[log]] = await pool.query("SELECT metadata_redacted AS m FROM audit_logs WHERE action = 'EVENT_CANCELLED' AND entity_id = ?", [String(eventId)]);
  assert.ok(String(typeof log.m === 'string' ? log.m : JSON.stringify(log.m)).includes('"reservationsAffected":2'));
});

test('attendee list and CSV export: scoped, audited, and safe against formula injection', async () => {
  const { eventId, ttId } = await makeEvent({ capacity: 10, title: 'CSV Night' });
  const evil = await makeUser('evil@example.com');
  await pool.query("UPDATE users SET name = '=HYPERLINK(\"http://evil\",\"x\")' WHERE id = ?", [evil.id]);
  await reserve(evil.agent, { ticketTypeId: ttId, quantity: 2 });
  const list = await api(organizer, 'get', `/admin/events/${eventId}/reservations`);
  assert.strictEqual(list.body.data.length, 1);
  assert.ok(!JSON.stringify(list.body).includes('evil@example.com'));                  // no emails in attendee list
  const csv = await api(organizer, 'get', `/admin/events/${eventId}/reservations.csv`);
  assert.strictEqual(csv.status, 200);
  assert.match(csv.headers['content-type'], /text\/csv/);
  assert.match(csv.text, /^Reference,Customer,Ticket type,Quantity,Total,Status,Reserved at/);
  assert.ok(csv.text.includes("\"'=HYPERLINK("), 'formula-like cell must be neutralised');
  assert.ok(!/^=/m.test(csv.text));
  const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'ATTENDEE_EXPORT'");
  assert.ok(Number(n) >= 1);
});

test('dashboard and audit reflect entertainment activity', async () => {
  const s = (await api(customer, 'get', '/dashboard/summary')).body.data;
  assert.ok(s.activeTickets >= 1);
  assert.ok((await api(customer, 'get', '/dashboard/activity?limit=50')).body.data.some((r) => r.module === 'ENTERTAINMENT'));
  const [rows] = await pool.query("SELECT DISTINCT action FROM audit_logs WHERE action LIKE 'EVENT%' OR action LIKE 'TICKET%'");
  const actions = rows.map((r) => r.action);
  for (const a of ['EVENT_RESERVATION_CREATED', 'EVENT_RESERVATION_CANCELLED', 'EVENT_CREATED', 'EVENT_PUBLISHED', 'EVENT_CANCELLED', 'TICKET_TYPE_CREATED']) assert.ok(actions.includes(a), a);
});
