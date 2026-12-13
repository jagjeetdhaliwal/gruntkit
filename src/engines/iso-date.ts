// Dates as ISO 8601 text, safely. Date.prototype.toISOString throws a RangeError for times outside
// ±8.64e15 ms (about ±275,000 years from 1970), and decoders meet such times in their input: a JWT
// exp of 1e300, a CBOR epoch date, a cookie's Max-Age. These say so in words instead of throwing.

/** The largest distance from 1970, in milliseconds, that a JavaScript Date can hold (ECMAScript 21.4.1.1). */
export const MAX_DATE_MS = 8.64e15;

/** Whether a time in Unix milliseconds can be shown as a date. */
export const isDateMs = (ms: number): boolean => Number.isFinite(ms) && Math.abs(ms) <= MAX_DATE_MS;

/**
 * Unix milliseconds as an ISO 8601 date-time (2024-05-01T12:00:00.000Z); a time outside the range a
 * date can show is described instead ("after +275760-09-13T00:00:00.000Z, outside the range of dates").
 */
export function isoDate(ms: number): string {
  if (isDateMs(ms)) return new Date(ms).toISOString();
  if (Number.isNaN(ms)) return 'not a time';
  return ms > 0 ? 'after +275760-09-13T00:00:00.000Z, outside the range of dates' : 'before -271821-04-20T00:00:00.000Z, outside the range of dates';
}
