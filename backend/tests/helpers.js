require('./setup-env');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const request = require('supertest');

// Fresh schema + seed for a known starting point (each test file runs sequentially).
const root = path.join(__dirname, '..');
execFileSync('node', ['scripts/migrate.js', '--reset'], { cwd: root, env: process.env, stdio: 'pipe' });
execFileSync('node', ['seed/seed.js'], { cwd: root, env: process.env, stdio: 'pipe' });

const app = require('../src/app');
const { pool } = require('../src/config/db');

const H = { 'X-Requested-With': 'tssa-web' };
const api = (a, method, url, body, headers = {}) => {
  const r = a[method](`/api/v1${url}`).set(H).set(headers);
  return body === undefined ? r : r.send(body);
};

async function login(email, password) {
  const a = request.agent(app);
  const res = await api(a, 'post', '/auth/login', { email, password });
  if (res.status !== 200) throw new Error(`login failed for ${email}: ${res.status}`);
  return a;
}

const SEED = {
  customer: ['customer@tssa.test', 'Customer#12345'],
  hotel: ['hotel@tssa.test', 'Hotel#123456'],
  events: ['events@tssa.test', 'Events#12345'],
  admin: ['admin@tssa.test', 'Admin#12345'],
  retail: ['retail@tssa.test', 'Retail#12345'],
  finance: ['finance@tssa.test', 'Finance#12345'],
};
const loginAs = (k) => login(...SEED[k]);

/** Register a fresh user through the API, then set exactly the given roles directly in the DB. */
async function makeUser(email, roles = ['customer'], password = 'Passw0rd!long') {
  const a = request.agent(app);
  const r = await api(a, 'post', '/auth/register', { name: `User ${email.split('@')[0]}`, email, password });
  if (r.status !== 201) throw new Error(`register failed: ${r.status}`);
  const id = r.body.data.user.id;
  await pool.query('DELETE FROM user_roles WHERE user_id = ?', [id]);
  for (const role of roles) await pool.query('INSERT INTO user_roles (user_id, role_id) SELECT ?, id FROM roles WHERE name = ?', [id, role]);
  return { id, email, password, agent: await login(email, password) };
}

// YYYY-MM-DD, n days from today (UTC)
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const iso = (n, hours = 0) => new Date(Date.now() + n * 86400000 + hours * 3600000).toISOString();

module.exports = { app, pool, api, login, loginAs, makeUser, day, iso };
