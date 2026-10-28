const { z } = require('zod');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isRealDate(s) {
  if (!DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** 'YYYY-MM-DD' that is a real calendar date. */
const dateSchema = z.string().refine(isRealDate, 'Use a valid date (YYYY-MM-DD).');

/** ISO-8601 instant with offset (e.g. 2026-11-02T18:00:00Z) -> Date. */
const instantSchema = z.string().datetime({ offset: true, message: 'Use a valid date and time.' }).transform((s) => new Date(s));

const todayUTC = (now = new Date()) => now.toISOString().slice(0, 10);

function nightsBetween(checkIn, checkOut) {
  return Math.round((Date.parse(`${checkOut}T00:00:00Z`) - Date.parse(`${checkIn}T00:00:00Z`)) / 86400000);
}

module.exports = { dateSchema, instantSchema, isRealDate, todayUTC, nightsBetween };
