require('./setup-env');
const test = require('node:test');
const assert = require('node:assert');
const { registerSchema, resetSchema } = require('../src/utils/validators');
const { redact } = require('../src/services/audit');
const { generateReference } = require('../src/utils/reference');

const valid = { name: 'Test User', email: '  Test@Example.COM ', password: 'Abcdefgh12' };

test('register: normalises email and accepts a valid password', () => {
  const out = registerSchema.parse(valid);
  assert.strictEqual(out.email, 'test@example.com');
});

test('register: rejects weak passwords with specific messages', () => {
  for (const pw of ['short1A', 'alllowercase123', 'ALLUPPERCASE123', 'NoDigitsHereAtAll']) {
    assert.throws(() => registerSchema.parse({ ...valid, password: pw }), `should reject ${pw}`);
  }
});

test('register: rejects bad emails and unknown keys (no role injection)', () => {
  assert.throws(() => registerSchema.parse({ ...valid, email: 'not-an-email' }));
  assert.throws(() => registerSchema.parse({ ...valid, roles: ['admin'] }));
  assert.throws(() => registerSchema.parse({ ...valid, role: 'admin' }));
});

test('reset: token must be 64 chars', () => {
  assert.throws(() => resetSchema.parse({ token: 'abc', password: 'Abcdefgh12' }));
});

test('audit redact: strips sensitive keys, recursively', () => {
  const out = redact({ ok: 1, password: 'x', nested: { resetToken: 'y', keep: 2 }, list: [{ cardNumber: '4111' }] });
  assert.deepStrictEqual(out, { ok: 1, password: '[REDACTED]', nested: { resetToken: '[REDACTED]', keep: 2 }, list: [{ cardNumber: '[REDACTED]' }] });
});

test('references: correct prefix, unambiguous alphabet, effectively unique', () => {
  const seen = new Set();
  for (let i = 0; i < 500; i++) {
    const ref = generateReference('hotelBooking');
    assert.match(ref, /^HB-[A-HJ-NP-Z2-9]{8}$/);
    seen.add(ref);
  }
  assert.strictEqual(seen.size, 500);
  assert.throws(() => generateReference('bogus'));
});
