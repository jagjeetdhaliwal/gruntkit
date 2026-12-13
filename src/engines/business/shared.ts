// Small helpers shared by the business and pay engines: dates typed as YYYY-MM-DD,
// "label, amount" lines and thresholds given as numbers. Money is whole cents (see ../money/fixed.ts).
import { need } from '../calc/util.ts';
import { utcMs } from '../convert/time-core.ts';
import { cents, fromCents, money, pct, toCents, mul, type Cents } from '../money/fixed.ts';

const DAY = 86400000;

/** Days since 1970-01-01 for a YYYY-MM-DD date, checked to be a real calendar date. */
export function dayNumber(text: unknown, name: string): number {
  const value = String(text ?? '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  need(match, `"${name}" must be a date written YYYY-MM-DD, such as 2026-03-31`);
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const time = utcMs({ year: y, month: m, day: d });
  const back = new Date(time);
  need(back.getUTCFullYear() === y && back.getUTCMonth() === m - 1 && back.getUTCDate() === d, `"${name}" (${value}) is not a real date`);
  return time / DAY;
}

/** A day number back to YYYY-MM-DD. */
export const isoDay = (day: number): string => new Date(day * DAY).toISOString().slice(0, 10);

/** Days in the calendar year of a day number. */
export function yearLength(day: number): number {
  const y = new Date(day * DAY).getUTCFullYear();
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 366 : 365;
}

/** The trimmed, non-comment lines of a text box, with their 1-based line numbers. */
export function lines(input: unknown): { line: string; at: number }[] {
  return String(input ?? '').split(/\r?\n/).map((raw, index) => ({ line: raw.trim(), at: index + 1 })).filter(({ line }) => line && !line.startsWith('#'));
}

/** Split a line on commas (and tabs or semicolons), trimming each field. Thousands commas are not allowed in these lines. */
export const fields = (line: string): string[] => line.split(/\s*[,;\t]\s*/).map((part) => part.trim());

/** A plain decimal number typed in a text field, with an optional currency sign. */
export function amountText(text: string, what: string): number {
  const clean = text.replace(/^[$£€₹¥]\s*/, '').replace(/_/g, '');
  need(/^-?(\d+\.?\d*|\.\d+)$/.test(clean), `${what} ("${text.slice(0, 30)}") is not a number such as 1200 or 99.50; write amounts without thousands separators`);
  return Number(clean);
}

/** "12%" as a percent, or "150" as an amount in cents. */
export function rateOrAmount(text: string, what: string): { percent?: number; amount?: Cents } {
  const trimmed = text.trim();
  if (trimmed.endsWith('%')) {
    const percent = amountText(trimmed.slice(0, -1).trim(), what);
    need(percent >= 0 && percent <= 100, `${what} must be a percentage from 0 to 100`);
    return { percent };
  }
  return { amount: cents(amountText(trimmed, what), what) };
}

/** The cents of `base` at `percent`, rounded half away from zero. */
export const percentOf = (base: Cents, percent: number): Cents => toCents(mul(fromCents(base), pct(percent)));

/** Amount owed under a set of bands, each "rate on the part from `from` up to `to`". */
export interface Band { from: Cents; to: Cents | null; percent: number; label?: string }

export function bandTax(income: Cents, bands: Band[]): { total: Cents; parts: { label: string; from: Cents; to: Cents | null; percent: number; taxed: Cents; tax: Cents }[] } {
  let total = 0n;
  const parts = [];
  for (const band of bands) {
    if (income <= band.from) continue;
    const top = band.to === null || income < band.to ? income : band.to;
    const taxed = top - band.from;
    if (taxed <= 0n) continue;
    const tax = percentOf(taxed, band.percent);
    total += tax;
    parts.push({ label: band.label ?? `${money(band.from)} to ${band.to === null ? 'above' : money(band.to)}`, from: band.from, to: band.to, percent: band.percent, taxed, tax });
  }
  return { total, parts };
}

/** Build bands from "threshold, rate" pairs given in whole currency units: each rate applies up to its threshold, the last to everything above. */
export function bandsOf(table: [number | null, number][], start = 0): Band[] {
  let from = BigInt(Math.round(start * 100));
  return table.map(([to, percent]) => {
    const band = { from, to: to === null ? null : BigInt(Math.round(to * 100)), percent };
    if (to !== null) from = BigInt(Math.round(to * 100));
    return band;
  });
}

/**
 * Bands typed by the user, one per line: "upTo, rate" (such as "12570, 0" or "50,270: 20%"),
 * with "above, rate" (or "*, rate") for the top band. Thresholds must rise.
 */
export function parseBands(input: string, what: string): Band[] {
  const rows = lines(input);
  need(rows.length > 0, `Give the ${what}, one band per line as "up to, rate", such as "12570, 0" then "above, 20"`);
  const bands: Band[] = [];
  let from = 0n;
  rows.forEach(({ line, at }, index) => {
    const match = /^(above|over|rest|\*|[$£€₹]?\s*[\d,_]*\.?\d+)\s*[:;,\t ]\s*(\d+\.?\d*|\.\d+)\s*%?$/i.exec(line);
    need(match, `${what} line ${at} ("${line.slice(0, 40)}") must be "up to, rate", such as "50270, 20" or "above, 45"`);
    const top = /^(above|over|rest|\*)$/i.test(match[1]!) ? null : cents(Number(match[1]!.replace(/[$£€₹,_\s]/g, '')), `${what} line ${at}`);
    const percent = Number(match[2]);
    need(percent <= 100, `${what} line ${at}: the rate must be at most 100%`);
    need(top === null ? index === rows.length - 1 : top > from, top === null ? `${what} line ${at}: "above" must be the last band` : `${what} line ${at}: each threshold must be above the one before`);
    bands.push({ from, to: top, percent });
    if (top !== null) from = top;
  });
  // Without a top band, income past the last threshold would be left out without a word.
  need(bands.at(-1)!.to === null, `${what}s must end with an "above, rate" line for income past ${money(from)} (write "above, 0" if it is not taxed)`);
  return bands;
}

export const ESTIMATE = 'An estimate, not tax advice: check it with the tax authority or an adviser before you rely on it.';
