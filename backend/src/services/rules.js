// Business rules shared by routes, tests and the UI copy. Pure functions: easy to unit test.
const HOURS = 3600 * 1000;
const CANCEL_CUTOFF_HOURS = 24;

const BOOKING_ACTIVE = ['PENDING', 'CONFIRMED', 'CHECKED_IN']; // statuses that occupy a room

// Allowed hotel-booking state transitions (PRD 8.2). Anything else is rejected.
const BOOKING_TRANSITIONS = {
  PENDING: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['CHECKED_IN', 'CANCELLED', 'NO_SHOW'],
  CHECKED_IN: ['CHECKED_OUT'],
  CHECKED_OUT: [],
  CANCELLED: [],
  NO_SHOW: [],
};

const canTransition = (from, to) => (BOOKING_TRANSITIONS[from] || []).includes(to);

// Check-in is treated as 00:00 UTC on the check-in date.
const bookingCancelDeadline = (checkIn) => new Date(Date.parse(`${checkIn}T00:00:00Z`) - CANCEL_CUTOFF_HOURS * HOURS);
const canCancelBooking = (b, now = new Date()) =>
  ['PENDING', 'CONFIRMED'].includes(b.status) && now.getTime() <= bookingCancelDeadline(b.checkIn).getTime();

const ticketCancelDeadline = (startsAt) => new Date(new Date(startsAt).getTime() - CANCEL_CUTOFF_HOURS * HOURS);
const canCancelReservation = (r, now = new Date()) =>
  r.status === 'RESERVED' && now.getTime() <= ticketCancelDeadline(r.startsAt).getTime();

const BOOKING_POLICY_TEXT = `Free cancellation until ${CANCEL_CUTOFF_HOURS} hours before check-in (00:00 UTC on the check-in date). After that the booking can't be cancelled online. Any refund is a simulated ledger event only.`;
const TICKET_POLICY_TEXT = `Free cancellation until ${CANCEL_CUTOFF_HOURS} hours before the event starts. Any refund is simulated only.`;

module.exports = {
  CANCEL_CUTOFF_HOURS, BOOKING_ACTIVE, BOOKING_TRANSITIONS, canTransition,
  bookingCancelDeadline, canCancelBooking, ticketCancelDeadline, canCancelReservation,
  BOOKING_POLICY_TEXT, TICKET_POLICY_TEXT,
};

// ---------- Retail (Phase 3) ----------
const MAX_QTY_PER_LINE = 20;
const LOW_STOCK_THRESHOLD = 5;
const TAX_RATE_BPS = 800;                 // 8.00 %
const SHIPPING_CENTS = 500;               // flat 5.00
const FREE_SHIPPING_OVER_CENTS = 5000;    // free when subtotal is 50.00 or more

/** All inputs/outputs in integer cents. Tax is rounded half-up per order, not per line. */
function computeTotals(subtotalCents) {
  if (subtotalCents <= 0) return { subtotal: 0, tax: 0, shipping: 0, total: 0 };
  const tax = Math.round((subtotalCents * TAX_RATE_BPS) / 10000);
  const shipping = subtotalCents >= FREE_SHIPPING_OVER_CENTS ? 0 : SHIPPING_CENTS;
  return { subtotal: subtotalCents, tax, shipping, total: subtotalCents + tax + shipping };
}

const ORDER_TRANSITIONS = {
  PLACED: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PROCESSING', 'CANCELLED'],
  PROCESSING: ['SHIPPED'],
  SHIPPED: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
};
const canTransitionOrder = (from, to) => (ORDER_TRANSITIONS[from] || []).includes(to);
const canCancelOrder = (status) => ['PLACED', 'CONFIRMED'].includes(status); // before processing starts
const ORDER_POLICY_TEXT = 'You can cancel an order until it starts processing. Stock is returned and any refund is simulated only.';

Object.assign(module.exports, {
  MAX_QTY_PER_LINE, LOW_STOCK_THRESHOLD, TAX_RATE_BPS, SHIPPING_CENTS, FREE_SHIPPING_OVER_CENTS,
  computeTotals, ORDER_TRANSITIONS, canTransitionOrder, canCancelOrder, ORDER_POLICY_TEXT,
});

// ---------- Finance (Phase 4, SIMULATED ONLY) ----------
const FINANCE_NOTICE = 'SIMULATED — NO REAL MONEY. Balances and transactions are demo records only.';
const MOVE_MAX_CENTS = 100000;            // 1,000.00 per top-up / withdrawal / transfer
const WALLET_MAX_CENTS = 10000000;        // 100,000.00 maximum demo balance
const EXPENSE_MAX_AGE_DAYS = 1826;        // about 5 years back
const REVERSIBLE_TYPES = ['CREDIT', 'DEBIT', 'TRANSFER_OUT']; // transfers are reversed from the sending side (both legs)

Object.assign(module.exports, { FINANCE_NOTICE, MOVE_MAX_CENTS, WALLET_MAX_CENTS, EXPENSE_MAX_AGE_DAYS, REVERSIBLE_TYPES });
