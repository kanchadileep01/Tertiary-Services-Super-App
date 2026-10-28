const crypto = require('crypto');

// Unambiguous alphabet (no 0/O/1/I) for human-readable references.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const PREFIX = {
  hotelBooking: 'HB',
  eventReservation: 'EV',
  order: 'OR',
  demoTransaction: 'DT',
};

/** e.g. HB-7K2M9QXP. Callers must still rely on the UNIQUE constraint and retry on collision. */
function generateReference(kind) {
  const prefix = PREFIX[kind];
  if (!prefix) throw new Error(`Unknown reference kind: ${kind}`);
  const bytes = crypto.randomBytes(8);
  let body = '';
  for (let i = 0; i < 8; i++) body += ALPHABET[bytes[i] % ALPHABET.length];
  return `${prefix}-${body}`;
}

module.exports = { generateReference };
