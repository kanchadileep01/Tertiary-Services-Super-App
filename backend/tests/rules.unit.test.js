require('./setup-env');
const test = require('node:test');
const assert = require('node:assert');
const { toCents, fromCents, moneySchema } = require('../src/utils/money');
const { nightsBetween, isRealDate } = require('../src/utils/dates');
const rules = require('../src/services/rules');

test('money: cents round-trip with no float drift', () => {
  assert.strictEqual(toCents('120.00'), 12000);
  assert.strictEqual(toCents('0.1') + toCents('0.2'), 30);          // the classic float trap
  assert.strictEqual(fromCents(toCents('19.99') * 3), '59.97');
  assert.strictEqual(fromCents(5), '0.05');
  assert.strictEqual(moneySchema.parse(12.5), '12.50');
  for (const bad of ['-1', '1.234', 'abc', '', '12345678']) assert.throws(() => moneySchema.parse(bad), `reject ${bad}`);
});

test('dates: real calendar dates and night counts', () => {
  assert.ok(isRealDate('2028-02-29'));
  assert.ok(!isRealDate('2027-02-29'));
  assert.ok(!isRealDate('2027-13-01'));
  assert.strictEqual(nightsBetween('2026-12-30', '2027-01-02'), 3);
});

test('booking state machine allows only legal transitions', () => {
  assert.ok(rules.canTransition('CONFIRMED', 'CHECKED_IN'));
  assert.ok(rules.canTransition('CHECKED_IN', 'CHECKED_OUT'));
  assert.ok(!rules.canTransition('CHECKED_OUT', 'CONFIRMED'));
  assert.ok(!rules.canTransition('CANCELLED', 'CONFIRMED'));
  assert.ok(!rules.canTransition('CONFIRMED', 'CHECKED_OUT'));
});

test('cancellation windows are exactly 24h', () => {
  const checkIn = '2030-06-10';
  const deadline = rules.bookingCancelDeadline(checkIn);
  assert.strictEqual(deadline.toISOString(), '2030-06-09T00:00:00.000Z');
  assert.ok(rules.canCancelBooking({ status: 'CONFIRMED', checkIn }, new Date('2030-06-08T23:59:00Z')));
  assert.ok(!rules.canCancelBooking({ status: 'CONFIRMED', checkIn }, new Date('2030-06-09T00:01:00Z')));
  assert.ok(!rules.canCancelBooking({ status: 'CHECKED_IN', checkIn }, new Date('2030-01-01T00:00:00Z')));
  const startsAt = '2030-06-10T18:00:00Z';
  assert.ok(rules.canCancelReservation({ status: 'RESERVED', startsAt }, new Date('2030-06-09T17:59:00Z')));
  assert.ok(!rules.canCancelReservation({ status: 'RESERVED', startsAt }, new Date('2030-06-09T18:01:00Z')));
  assert.ok(!rules.canCancelReservation({ status: 'CANCELLED', startsAt }, new Date('2030-01-01T00:00:00Z')));
});

test('retail totals: tax rounding, flat shipping, free-shipping threshold (integer cents)', () => {
  assert.deepStrictEqual(rules.computeTotals(0), { subtotal: 0, tax: 0, shipping: 0, total: 0 });
  assert.deepStrictEqual(rules.computeTotals(1000), { subtotal: 1000, tax: 80, shipping: 500, total: 1580 });
  assert.deepStrictEqual(rules.computeTotals(4999), { subtotal: 4999, tax: 400, shipping: 500, total: 5899 }); // 399.92 rounds up
  assert.deepStrictEqual(rules.computeTotals(5000), { subtotal: 5000, tax: 400, shipping: 0, total: 5400 });   // exactly 50.00 ships free
  assert.strictEqual(rules.computeTotals(1250).tax, 100);
  assert.strictEqual(rules.computeTotals(1251).tax, 100);   // 100.08 -> 100
  assert.strictEqual(rules.computeTotals(1257).tax, 101);   // 100.56 -> 101
});

test('order state machine: cancel only before processing', () => {
  assert.ok(rules.canTransitionOrder('PLACED', 'CONFIRMED'));
  assert.ok(rules.canTransitionOrder('CONFIRMED', 'PROCESSING'));
  assert.ok(!rules.canTransitionOrder('PLACED', 'SHIPPED'));
  assert.ok(!rules.canTransitionOrder('PROCESSING', 'CANCELLED'));
  assert.ok(!rules.canTransitionOrder('DELIVERED', 'CANCELLED'));
  assert.ok(!rules.canTransitionOrder('CANCELLED', 'PLACED'));
  assert.ok(rules.canCancelOrder('PLACED') && rules.canCancelOrder('CONFIRMED'));
  assert.ok(!rules.canCancelOrder('PROCESSING') && !rules.canCancelOrder('SHIPPED'));
});

test('masking: operators see who, not full contact details', () => {
  const { maskEmail, maskName } = require('../src/utils/mask');
  assert.strictEqual(maskEmail('casey@tssa.test'), 'c***@tssa.test');
  assert.strictEqual(maskEmail('nonsense'), '');
  assert.strictEqual(maskName('Casey Customer'), 'Casey C.');
  assert.strictEqual(maskName('Madonna'), 'Madonna');
  assert.strictEqual(maskName('Mary Jane Watson'), 'Mary W.');
  assert.strictEqual(maskName(''), '');
});

test('finance limits are sane and in cents', () => {
  assert.strictEqual(rules.MOVE_MAX_CENTS, 100000);
  assert.ok(rules.WALLET_MAX_CENTS > rules.MOVE_MAX_CENTS);
  assert.ok(rules.REVERSIBLE_TYPES.includes('TRANSFER_OUT') && !rules.REVERSIBLE_TYPES.includes('TRANSFER_IN') && !rules.REVERSIBLE_TYPES.includes('REVERSAL'));
  assert.match(rules.FINANCE_NOTICE, /SIMULATED/);
});
