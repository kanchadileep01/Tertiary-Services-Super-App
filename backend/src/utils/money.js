const { z } = require('zod');

// Money is handled as integer cents inside code and as 'NNN.NN' strings at the edges. Never floats.
const MONEY_RE = /^\d{1,7}(\.\d{1,2})?$/;

function toCents(value) {
  const s = String(value);
  if (!MONEY_RE.test(s)) throw new Error(`Invalid money value: ${s}`);
  const [whole, frac = ''] = s.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}

function fromCents(cents) {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** Zod: accepts "12.5" or 12.5, rejects negatives/3+ decimals, normalises to "12.50". */
const moneySchema = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => MONEY_RE.test(v), 'Enter an amount like 25 or 25.50.')
  .transform((v) => fromCents(toCents(v)));

module.exports = { toCents, fromCents, moneySchema };
