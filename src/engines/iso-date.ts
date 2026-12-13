// Dates as ISO 8601 text, safely. Date.prototype.toISOString throws a RangeError for times outside
// ±8.64e15 ms (about ±275,000 years from 1970), and decoders meet such times in their input: a JWT
// exp of 1e300, a CBOR epoch date, a cookie's Max-Age. These say so in words instead of throwing.
import { ToolError } from '../registry.ts';

const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const leap = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
const monthDays = (year: number, month: number) => (month === 2 ? (leap(year) ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31);

/**
 * Why a date written in text does not exist, or undefined if it does. JavaScript's Date rolls an
 * impossible date over without a word (2024-02-30 becomes 1 March, "Feb 30 2024" too, and 25:00
 * the next day), so text is checked before Date reads it: ISO 8601 dates and times, "30 Feb 2024",
 * "February 30, 2024" and the US "02/30/2024" that Date reads month first.
 */
export function impossibleDate(text: string): string | undefined {
  const check = (year: number, month: number, day: number, shown: string) => {
    if (month < 1 || month > 12) return `"${shown}" has no month ${month}`;
    if (day < 1 || day > monthDays(year, month)) return `"${shown}" is not a real date: ${MONTH_NAMES[month - 1]![0]!.toUpperCase()}${MONTH_NAMES[month - 1]!.slice(1)} ${year} has ${monthDays(year, month)} days`;
    return undefined;
  };
  const iso = /(?<![\d.])([+-]?\d{4,6})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(text);
  if (iso) {
    const problem = check(Number(iso[1]), Number(iso[2]), Number(iso[3]), iso[0]);
    if (problem) return problem;
    if (iso[4] !== undefined) {
      const [h, m, s] = [Number(iso[4]), Number(iso[5]), Number(iso[6] ?? 0)];
      if (m > 59 || s > 59 || h > 24 || (h === 24 && (m > 0 || s > 0))) return `"${iso[0]}" is not a real time of day`;
    }
    return undefined;
  }
  const name = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
  const dayFirst = new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?[\\s-]+${name},?[\\s-]+(\\d{4})(?!\\d)`, 'i').exec(text);
  if (dayFirst) return check(Number(dayFirst[3]), MONTH_NAMES.indexOf(dayFirst[2]!.toLowerCase()) + 1, Number(dayFirst[1]), dayFirst[0]);
  const monthFirst = new RegExp(`(?<![a-z])${name}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})(?!\\d)`, 'i').exec(text);
  if (monthFirst) return check(Number(monthFirst[3]), MONTH_NAMES.indexOf(monthFirst[1]!.toLowerCase()) + 1, Number(monthFirst[2]), monthFirst[0]);
  const us = /(?<![\d/])(\d{1,2})\/(\d{1,2})\/(\d{4})(?![\d/])/.exec(text);
  if (us) return check(Number(us[3]), Number(us[1]), Number(us[2]), us[0]);
  return undefined;
}

/** Refuse, with a ToolError, text naming a date or time that does not exist (see impossibleDate). */
export function assertRealDate(text: string, label = ''): void {
  const problem = impossibleDate(text);
  if (problem) throw new ToolError(label ? `${label}: ${problem}` : problem);
}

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
