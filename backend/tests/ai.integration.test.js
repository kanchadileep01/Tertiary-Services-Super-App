const test = require('node:test');
const assert = require('node:assert');
const { pool, api, loginAs, makeUser } = require('./helpers');

test.after(async () => {
  await pool.end();
});

let customer, otherUser;

test.before(async () => {
  customer = await loginAs('customer');
  otherUser = await makeUser('ai-test-other@example.com');
});

test('ai smart search: requires login', async () => {
  const request = require('supertest');
  const app = require('../src/app');
  const res = await request(app).post('/api/v1/ai/search').set('X-Requested-With', 'tssa-web').send({ query: 'hotel' });
  assert.strictEqual(res.status, 401);
});

test('ai smart search: returns structured multi-sector results from MySQL', async () => {
  const res = await api(customer, 'post', '/ai/search', { query: 'Mumbai hotel' });
  assert.strictEqual(res.status, 200);
  assert.ok(res.body.data);
  assert.strictEqual(res.body.data.filters.location, 'Mumbai');
  assert.ok(Array.isArray(res.body.data.hospitality));
  assert.ok(res.body.data.hospitality.length > 0);
  assert.ok(res.body.data.hospitality.some((h) => h.location.includes('Mumbai') || h.propertyName.includes('Mumbai')));
});

test('ai smart search: parses budget constraints correctly', async () => {
  const res = await api(customer, 'post', '/ai/search', { query: 'products under 1000' });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.data.filters.budgetMax, 1000);
  assert.ok(res.body.data.retail.length > 0);
  assert.ok(res.body.data.retail.every((p) => Number(p.price) <= 1000));
});

test('ai search suggestions & history', async () => {
  const suggest = await api(customer, 'get', '/ai/search/suggest?q=Taj');
  assert.strictEqual(suggest.status, 200);
  assert.ok(Array.isArray(suggest.body.data.suggestions));

  const history = await api(customer, 'get', '/ai/search/history');
  assert.strictEqual(history.status, 200);
  assert.ok(Array.isArray(history.body.data.history));
  assert.ok(history.body.data.history.length > 0);
});

test('ai search history: delete clears all stored history for the user', async () => {
  const delRes = await api(customer, 'delete', '/ai/search/history');
  assert.strictEqual(delRes.status, 200);
  assert.strictEqual(delRes.body.success, true);

  const checkRes = await api(customer, 'get', '/ai/search/history');
  assert.strictEqual(checkRes.status, 200);
  assert.strictEqual(checkRes.body.data.history.length, 0);
});

test('ai chatbot: conversational turn with tool execution & session persistence', async () => {
  const res = await api(customer, 'post', '/ai/chat/message', {
    message: 'What is the cancellation policy for hotel bookings?',
    moduleContext: 'hospitality',
  });

  assert.strictEqual(res.status, 200);
  assert.ok(res.body.data.sessionId);
  assert.ok(res.body.data.message.content.includes('cancellation') || res.body.data.message.content.includes('24'));

  const sessionId = res.body.data.sessionId;

  // Verify session retrieval
  const sessionRes = await api(customer, 'get', `/ai/chat/sessions/${sessionId}`);
  assert.strictEqual(sessionRes.status, 200);
  assert.strictEqual(sessionRes.body.data.session.id, sessionId);
  assert.ok(sessionRes.body.data.messages.length >= 2); // user msg + model reply

  // Follow-up message in same session
  const followUp = await api(customer, 'post', '/ai/chat/message', {
    sessionId,
    message: 'Show me available rooms under 20000',
    moduleContext: 'hospitality',
  });
  assert.strictEqual(followUp.status, 200);
  assert.strictEqual(followUp.body.data.sessionId, sessionId);
});

test('ai chatbot: finance sector inquiry includes simulated disclaimer', async () => {
  const res = await api(customer, 'post', '/ai/chat/message', {
    message: 'How much have I spent on food this month?',
    moduleContext: 'finance',
  });
  assert.strictEqual(res.status, 200);
  assert.ok(res.body.data.message.content.toLowerCase().includes('simulated'));
});

test('ai chatbot: user scoping and privacy', async () => {
  const sRes = await api(customer, 'post', '/ai/chat/sessions', { title: 'Private Chat' });
  const custSessionId = sRes.body.data.id;

  // Other user attempts to read customer's chat session -> 404
  const breachAttempt = await api(otherUser.agent, 'get', `/ai/chat/sessions/${custSessionId}`);
  assert.strictEqual(breachAttempt.status, 404);

  // Other user attempts to delete customer's chat session -> 404
  const deleteAttempt = await api(otherUser.agent, 'delete', `/ai/chat/sessions/${custSessionId}`);
  assert.strictEqual(deleteAttempt.status, 404);
});

test('ai recommendations: returns grounded MySQL recommendations', async () => {
  const res = await api(customer, 'get', '/ai/recommendations');
  assert.strictEqual(res.status, 200);
  assert.ok(res.body.data.products.length > 0);
  assert.ok(res.body.data.events.length > 0);
  assert.ok(res.body.data.hotels.length > 0);
  assert.ok(res.body.data.reasons.length > 0);
});

test('ai insights: returns structured spending breakdown and super-app engagement', async () => {
  const res = await api(customer, 'get', '/ai/insights');
  assert.strictEqual(res.status, 200);
  assert.ok(res.body.data.notice.includes('SIMULATED'));
  assert.ok(res.body.data.summary);
  assert.ok(Array.isArray(res.body.data.summary.categoryBreakdown));
  assert.ok(Array.isArray(res.body.data.tips));
  assert.ok(res.body.data.superAppEngagement);
});
