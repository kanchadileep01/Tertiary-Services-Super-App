require('./setup-env');
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const request = require('supertest');

// Fresh schema + seed for a known starting point.
const root = path.join(__dirname, '..');
execFileSync('node', ['scripts/migrate.js', '--reset'], { cwd: root, env: process.env, stdio: 'pipe' });
execFileSync('node', ['seed/seed.js'], { cwd: root, env: process.env, stdio: 'pipe' });

const app = require('../src/app');
const { pool } = require('../src/config/db');
const { sha256 } = require('../src/services/tokens');

const H = { 'X-Requested-With': 'tssa-web' };
const agent = () => request.agent(app);
const post = (a, url, body) => a.post(`/api/v1${url}`).set(H).send(body);
const patch = (a, url, body) => a.patch(`/api/v1${url}`).set(H).send(body);
const get = (a, url) => a.get(`/api/v1${url}`);

const alice = { name: 'Alice Test', email: 'alice@example.com', password: 'Alicepass123' };
const bob = { name: 'Bob Test', email: 'bob@example.com', password: 'Bobpass12345' };

test.after(async () => { await pool.end(); });

test('health endpoint reports database up', async () => {
  const res = await get(agent(), '/health');
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.data.database, 'up');
});

test('CSRF: state-changing request without the custom header is rejected', async () => {
  const res = await agent().post('/api/v1/auth/login').send({ email: 'a@b.co', password: 'x' });
  assert.strictEqual(res.status, 403);
  assert.strictEqual(res.body.error.code, 'CSRF_REJECTED');
});

test('register: creates a customer, sets an httpOnly cookie, never returns the hash', async () => {
  const a = agent();
  const res = await post(a, '/auth/register', alice);
  assert.strictEqual(res.status, 201);
  assert.deepStrictEqual(res.body.data.user.roles, ['customer']);
  assert.ok(!JSON.stringify(res.body).includes('password'));
  const cookie = res.headers['set-cookie'].join(';');
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Lax/i);

  const [[row]] = await pool.query('SELECT password_hash FROM users WHERE email = ?', [alice.email]);
  assert.match(row.password_hash, /^\$2[aby]\$/);          // bcrypt, never raw
  assert.notStrictEqual(row.password_hash, alice.password);
  const [w] = await pool.query('SELECT demo_only FROM wallets w JOIN users u ON u.id = w.user_id WHERE u.email = ?', [alice.email]);
  assert.strictEqual(w[0].demo_only, 1);                    // wallet is demo-only
});

test('register: duplicate email -> 409, weak password -> 422 with field details', async () => {
  const dup = await post(agent(), '/auth/register', { ...alice, email: 'ALICE@example.com' });
  assert.strictEqual(dup.status, 409);
  const weak = await post(agent(), '/auth/register', { ...bob, password: 'weak' });
  assert.strictEqual(weak.status, 422);
  assert.ok(weak.body.error.details.password.length >= 1);
});

test('register: cannot self-assign a role', async () => {
  const res = await post(agent(), '/auth/register', { ...bob, roles: ['admin'] });
  assert.strictEqual(res.status, 422);
  const [r] = await pool.query('SELECT id FROM users WHERE email = ?', [bob.email]);
  assert.strictEqual(r.length, 0);
});

test('login: wrong password and unknown email give the same generic 401', async () => {
  const wrongPw = await post(agent(), '/auth/login', { email: alice.email, password: 'Wrongpass123' });
  const unknown = await post(agent(), '/auth/login', { email: 'nobody@example.com', password: 'Wrongpass123' });
  assert.strictEqual(wrongPw.status, 401);
  assert.strictEqual(unknown.status, 401);
  assert.strictEqual(wrongPw.body.error.message, unknown.body.error.message);
});

test('session: /auth/me requires login; works after login; ends after logout', async () => {
  assert.strictEqual((await get(agent(), '/auth/me')).status, 401);
  const a = agent();
  assert.strictEqual((await post(a, '/auth/login', { email: alice.email, password: alice.password })).status, 200);
  assert.strictEqual((await get(a, '/auth/me')).body.data.user.email, alice.email);
  await post(a, '/auth/logout', {});
  assert.strictEqual((await get(a, '/auth/me')).status, 401);
});

test('profile: customer can update own name; role/email/status fields are rejected', async () => {
  const a = agent();
  await post(a, '/auth/login', { email: alice.email, password: alice.password });
  const ok = await patch(a, '/users/me', { name: 'Alice Updated' });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(ok.body.data.user.name, 'Alice Updated');
  for (const bad of [{ roles: ['admin'] }, { email: 'x@y.co' }, { status: 'ACTIVE' }, { id: 1 }]) {
    assert.strictEqual((await patch(a, '/users/me', bad)).status, 422);
  }
});

test('RBAC: customer gets 403 on admin routes and the denial is audited', async () => {
  const a = agent();
  await post(a, '/auth/login', { email: alice.email, password: alice.password });
  assert.strictEqual((await get(a, '/admin/summary')).status, 403);
  assert.strictEqual((await get(a, '/admin/users')).status, 403);
  assert.strictEqual((await patch(a, '/admin/users/1', { roles: ['admin'] })).status, 403);
  const [rows] = await pool.query("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'AUTHZ_DENIED' AND outcome = 'DENIED'");
  assert.ok(Number(rows[0].n) >= 3);
  const anon = await get(agent(), '/admin/summary');
  assert.strictEqual(anon.status, 401);
});

test('dashboard: only the signed-in user\'s records are returned', async () => {
  const [[u]] = await pool.query('SELECT id FROM users WHERE email = ?', [alice.email]);
  const [[c]] = await pool.query("SELECT id FROM users WHERE email = 'customer@tssa.test'");
  await pool.query("INSERT INTO orders (reference, user_id, subtotal, total) VALUES ('OR-AAAAAAAA', ?, 10.00, 10.00)", [u.id]);
  await pool.query("INSERT INTO orders (reference, user_id, subtotal, total) VALUES ('OR-BBBBBBBB', ?, 99.00, 99.00)", [c.id]);

  const a = agent();
  await post(a, '/auth/login', { email: alice.email, password: alice.password });
  const act = await get(a, '/dashboard/activity');
  const refs = act.body.data.map((r) => r.reference);
  assert.deepStrictEqual(refs, ['OR-AAAAAAAA']);
  assert.strictEqual(act.body.data[0].amount, '10.00');       // decimal string, not float
  const sum = await get(a, '/dashboard/summary');
  assert.strictEqual(sum.body.data.openOrders, 1);
  assert.strictEqual(sum.body.data.demoBalance, '0.00');
});

test('admin: summary, user list, role change (audited), self-lockout guards', async () => {
  const a = agent();
  assert.strictEqual((await post(a, '/auth/login', { email: 'admin@tssa.test', password: 'Admin#12345' })).status, 200);
  const sum = await get(a, '/admin/summary');
  assert.strictEqual(sum.status, 200);
  assert.ok(sum.body.data.users >= 7);

  const list = await get(a, '/admin/users?pageSize=5&q=alice');
  assert.strictEqual(list.body.data.length, 1);
  assert.strictEqual(list.body.meta.total, 1);
  assert.ok(!JSON.stringify(list.body).includes('password'));

  const aliceId = list.body.data[0].id;
  assert.strictEqual((await patch(a, `/admin/users/${aliceId}`, { roles: ['customer', 'retail_operator'] })).status, 200);
  assert.strictEqual((await patch(a, `/admin/users/${aliceId}`, { roles: ['superuser'] })).status, 400);
  assert.strictEqual((await patch(a, `/admin/users/${aliceId}`, { roles: ['customer'], isAdmin: true })).status, 422);

  const me = (await get(a, '/auth/me')).body.data.user;
  assert.strictEqual((await patch(a, `/admin/users/${me.id}`, { status: 'SUSPENDED' })).status, 400);
  assert.strictEqual((await patch(a, `/admin/users/${me.id}`, { roles: ['customer'] })).status, 400);

  const logs = await get(a, '/admin/audit-logs?pageSize=50');
  assert.ok(logs.body.data.some((l) => l.action === 'ADMIN_USER_UPDATED' && l.actorEmail === 'admin@tssa.test'));
});

test('suspension takes effect immediately on an existing session', async () => {
  const a = agent();
  await post(a, '/auth/login', { email: alice.email, password: alice.password });
  assert.strictEqual((await get(a, '/auth/me')).status, 200);
  await pool.query("UPDATE users SET status = 'SUSPENDED' WHERE email = ?", [alice.email]);
  assert.strictEqual((await get(a, '/auth/me')).status, 401);
  assert.strictEqual((await post(agent(), '/auth/login', { email: alice.email, password: alice.password })).status, 401);
  await pool.query("UPDATE users SET status = 'ACTIVE' WHERE email = ?", [alice.email]);
});

test('password reset: generic response, single-use token, old password stops working', async () => {
  const unknown = await post(agent(), '/auth/forgot-password', { email: 'ghost@example.com' });
  const known = await post(agent(), '/auth/forgot-password', { email: alice.email });
  assert.strictEqual(unknown.status, 200);
  assert.deepStrictEqual(unknown.body, known.body);          // cannot enumerate accounts

  const token = 'a'.repeat(64);
  const [[u]] = await pool.query('SELECT id FROM users WHERE email = ?', [alice.email]);
  await pool.query('INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES (?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 10 MINUTE))', [u.id, sha256(token)]);

  assert.strictEqual((await post(agent(), '/auth/reset-password', { token, password: 'weak' })).status, 422);
  assert.strictEqual((await post(agent(), '/auth/reset-password', { token, password: 'Newalice12345' })).status, 200);
  assert.strictEqual((await post(agent(), '/auth/reset-password', { token, password: 'Another12345' })).status, 400); // reused
  assert.strictEqual((await post(agent(), '/auth/login', { email: alice.email, password: alice.password })).status, 401);
  assert.strictEqual((await post(agent(), '/auth/login', { email: alice.email, password: 'Newalice12345' })).status, 200);

  const expired = 'b'.repeat(64);
  await pool.query('INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES (?, ?, DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 MINUTE))', [u.id, sha256(expired)]);
  assert.strictEqual((await post(agent(), '/auth/reset-password', { token: expired, password: 'Another12345' })).status, 400);
});

test('audit log never contains passwords or tokens', async () => {
  const [rows] = await pool.query('SELECT metadata_redacted FROM audit_logs WHERE metadata_redacted IS NOT NULL');
  const blob = JSON.stringify(rows).toLowerCase();
  assert.ok(!blob.includes('alicepass') && !blob.includes('newalice'));
});

test('errors: malformed JSON -> 400, unknown route -> 404, consistent shape with requestId', async () => {
  const bad = await agent().post('/api/v1/auth/login').set(H).set('Content-Type', 'application/json').send('{"email":');
  assert.strictEqual(bad.status, 400);
  assert.ok(bad.body.error.requestId);
  const nf = await get(agent(), '/nope');
  assert.strictEqual(nf.status, 404);
  assert.ok(nf.body.error.code);
});
