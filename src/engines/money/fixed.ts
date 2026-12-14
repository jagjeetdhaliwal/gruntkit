// Exact decimal arithmetic for the money calculators. Amounts that change hands are whole
// cents (BigInt). Rates and growth factors are fixed-point decimals with 30 places, rounded
// half away from zero at each step, so a cent is never lost to binary floating point.
import { ToolError, type ToolResult } from '../../registry.ts';
import { need, out } from '../calc/util.ts';
import { readNumber } from '../convert/numbers.ts';
import { maxOf } from '../extremes.ts';

/** A fixed-point decimal: value * 10^30. */
export type Fx = bigint;

const PLACES = 30;
export const ONE: Fx = 10n ** BigInt(PLACES);
const PER_CENT = 10n ** BigInt(PLACES - 2);

/** Divide, rounding half away from zero. */
export function roundDiv(numerator: bigint, denominator: bigint): bigint {
  if (denominator < 0n) { numerator = -numerator; denominator = -denominator; }
  const negative = numerator < 0n;
  const n = negative ? -numerator : numerator;
  const q = (2n * n + denominator) / (2n * denominator);
  return negative ? -q : q;
}

/** Divide, rounding towards plus infinity (for "at least this much" amounts). */
export function ceilDiv(numerator: bigint, denominator: bigint): bigint {
  if (denominator < 0n) { numerator = -numerator; denominator = -denominator; }
  const q = numerator / denominator;
  return numerator % denominator > 0n ? q + 1n : q;
}

/** Divide, rounding towards minus infinity. */
export function floorDiv(numerator: bigint, denominator: bigint): bigint {
  if (denominator < 0n) { numerator = -numerator; denominator = -denominator; }
  const q = numerator / denominator;
  return numerator % denominator < 0n ? q - 1n : q;
}

/** A number as typed (its shortest decimal form, so 0.1 is exactly one tenth) as a fixed-point value. */
export function fx(value: number): Fx {
  need(Number.isFinite(value), 'Numbers must be finite');
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(String(value));
  need(match, `${value} is not a plain number`);
  const [, sign, whole, fraction = '', exponent = '0'] = match;
  const places = fraction.length - Number(exponent);
  let units = BigInt(whole! + fraction);
  if (places <= PLACES) units *= 10n ** BigInt(PLACES - places);
  else units = roundDiv(units, 10n ** BigInt(places - PLACES));
  return sign ? -units : units;
}

export const fxInt = (n: number | bigint): Fx => BigInt(n) * ONE;
export const mul = (a: Fx, b: Fx): Fx => roundDiv(a * b, ONE);
export const div = (a: Fx, b: Fx): Fx => {
  need(b !== 0n, 'Division by zero');
  return roundDiv(a * ONE, b);
};
/** A percentage as a fraction: 6.5 becomes 0.065. */
export const pct = (percent: number): Fx => fx(percent) / 100n;

/** a^n for a whole n >= 0, by repeated squaring. */
export function pow(a: Fx, n: number): Fx {
  need(Number.isSafeInteger(n) && n >= 0, 'Internal: pow needs a whole exponent');
  let result = ONE;
  let base = a;
  let e = n;
  while (e > 0) {
    if (e & 1) result = mul(result, base);
    e = Math.floor(e / 2);
    if (e > 0) base = mul(base, base);
  }
  return result;
}

/** a^x for any real x: the whole part exactly, the fraction in floating point. */
export function powReal(a: Fx, x: number): Fx {
  const whole = Math.floor(x);
  const rest = x - whole;
  const exact = pow(a, whole);
  return rest === 0 ? exact : mul(exact, fromFloat(Math.pow(toNumber(a), rest)));
}

export const fromFloat = (x: number): Fx => {
  need(Number.isFinite(x), 'The result is not a finite number; check that the inputs are in a sensible range');
  return fx(Number(x.toPrecision(17)));
};

/** The nearest double, to 12 significant digits. */
export function toNumber(a: Fx): number {
  const whole = a / ONE;
  const rest = a - whole * ONE;
  const value = Number(whole) + Number(rest) / Number(ONE);
  return Number(value.toPrecision(12)) + 0;
}

/** Round to `dp` decimal places, as a number. */
export function round(a: Fx, dp: number): number {
  const unit = 10n ** BigInt(PLACES - dp);
  const scaled = roundDiv(a, unit);
  return Number(scaled) / 10 ** dp + 0;
}

/**
 * A fixed-point value as a number, exactly when its decimal form has at most 15 significant digits
 * (a money amount to the cent up to about 1e13, or 0.3 from 3 x 0.1), so no cent is lost; a longer
 * one (a repeating fraction such as 100 / 3) to 12 significant digits, like `toNumber`.
 */
export function exact(a: Fx): number {
  const negative = a < 0n;
  const abs = negative ? -a : a;
  const whole = (abs / ONE).toString();
  const fraction = (abs % ONE).toString().padStart(PLACES, '0').replace(/0+$/, '');
  const digits = `${whole === '0' ? '' : whole}${fraction}`.replace(/^0+/, '').replace(/0+$/, '');
  if (digits.length > 15) return toNumber(a);
  return Number(`${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`) + 0;
}

/** A fraction as a percentage number with 12 significant digits. */
export const toPercent = (a: Fx): number => toNumber(a * 100n);

// ----- cents -----

export type Cents = bigint;

/** A money amount as typed, in whole cents (amounts with more than 2 decimals are rounded half away from zero). */
export function cents(value: number, name: string, options: { allowNegative?: boolean } = {}): Cents {
  need(Number.isFinite(value), `"${name}" must be a number`);
  need(Math.abs(value) < 1e13, `"${name}" is too large; amounts up to 1e13 are supported`);
  const c = toCents(fx(value));
  need(options.allowNegative || c >= 0n, `"${name}" must be 0 or greater`);
  return c;
}

export const toCents = (a: Fx): Cents => roundDiv(a, PER_CENT);
export const ceilCents = (a: Fx): Cents => ceilDiv(a, PER_CENT);
export const floorCents = (a: Fx): Cents => floorDiv(a, PER_CENT);
export const fromCents = (c: Cents): Fx => c * PER_CENT;
/** Cents as a number of currency units: 119910 becomes 1199.1. */
export const num = (c: Cents): number => Number(c) / 100 + 0;
/**
 * A rate per period kept exact as a fraction, such as an annual rate over 12 months: 7% / 12 is
 * 0.0058333... with no end, so a fixed-point rate would be cut short and a half cent of interest
 * would round down. Cents times a `Rate` divide once and round once.
 */
export interface Fraction { readonly n: Fx; readonly d: bigint }
export type Rate = Fx | Fraction;

/** `annual` spread over `periods` (12 for a monthly rate), exact. */
export const perPeriod = (annual: Fx, periods: number | bigint): Rate => {
  const d = BigInt(periods);
  return annual % d === 0n ? annual / d : { n: annual, d };
};

/** A rate as a fixed-point value (rounded to 30 places), for powers and other formulas. */
export const rateFx = (rate: Rate): Fx => (typeof rate === 'bigint' ? rate : roundDiv(rate.n, rate.d));

/** Cents times a rate, rounded to the cent (once, from the exact product). */
export const centsTimes = (c: Cents, rate: Rate): Cents => (typeof rate === 'bigint' ? roundDiv(c * rate, ONE) : roundDiv(c * rate.n, ONE * rate.d));

/** A fixed-point value times a rate, rounded once to 30 places. */
export const times = (a: Fx, rate: Rate): Fx => (typeof rate === 'bigint' ? mul(a, rate) : roundDiv(a * rate.n, ONE * rate.d));

/**
 * Cents as a plain decimal, as a number would print but exact at any size: 4000n is "40", 119910n
 * is "1199.1", and 10999999999999989n is "109999999999999.89" (beyond a double's 15-16 digits).
 */
export function centsText(c: Cents): string {
  const negative = c < 0n;
  const abs = negative ? -c : c;
  const fraction = (abs % 100n).toString().padStart(2, '0').replace(/0+$/, '');
  return `${negative ? '-' : ''}${abs / 100n}${fraction ? `.${fraction}` : ''}`;
}

/** "1,199.10". */
export function money(c: Cents): string {
  const negative = c < 0n;
  const abs = negative ? -c : c;
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}${whole}.${(abs % 100n).toString().padStart(2, '0')}`;
}

/**
 * A `key: value` result, as out() builds, where amounts given as Cents read as money in the text
 * (1,199.10) and stay plain numbers in the data (1199.1).
 */
export function moneyOut(record: Record<string, unknown>): ToolResult {
  const as = (show: (c: Cents) => unknown) => Object.fromEntries(Object.entries(record).map(([key, value]) => [key, typeof value === 'bigint' ? show(value) : value]));
  return { ...out(as(num)), text: out(as(money)).text };
}

/** Split `total` cents into parts proportional to `weights`, so the parts add up exactly (largest remainder). */
export function share(total: Cents, weights: Fx[]): Cents[] {
  const sum = weights.reduce((a, b) => a + b, 0n);
  need(sum > 0n, 'The shares must add up to more than 0');
  const exact = weights.map((w) => total * w);
  const parts = exact.map((e) => floorDiv(e, sum));
  let left = total - parts.reduce((a, b) => a + b, 0n);
  const order = exact.map((e, i) => ({ i, rest: e - parts[i]! * sum })).sort((a, b) => (b.rest > a.rest ? 1 : b.rest < a.rest ? -1 : a.i - b.i));
  for (const { i } of order) {
    if (left <= 0n) break;
    parts[i]! += 1n;
    left -= 1n;
  }
  return parts;
}

// ----- loans -----

/** A rate as an exact fraction of whole numbers, num / den. */
const ratio = (rate: Rate): { num: bigint; den: bigint } => (typeof rate === 'bigint' ? { num: rate, den: ONE } : { num: rate.n, den: ONE * rate.d });

/**
 * The level payment that repays `principal` over `periods` at periodic rate `rate`:
 * P × i × (1 + i)^n / ((1 + i)^n - 1), worked out exactly in whole numbers and rounded once to
 * 30 places, so a payment of exactly half a cent rounds the documented way.
 */
export function levelPayment(principal: Fx, rate: Rate, periods: number): Fx {
  const { num, den } = levelFactor(rate, periods);
  return roundDiv(principal * num, den);
}

/** The level payment per unit borrowed, i × (1 + i)^n / ((1 + i)^n - 1), as an exact fraction num / den. */
export function levelFactor(rate: Rate, periods: number): { num: bigint; den: bigint } {
  const { num: n, den: d } = ratio(rate);
  if (n === 0n) return { num: 1n, den: BigInt(periods) };
  // With i = n/d: (1 + i)^k = (d + n)^k / d^k.
  const grown = (d + n) ** BigInt(periods);
  const base = d ** BigInt(periods);
  return { num: n * grown, den: d * (grown - base) };
}

/** A rate as an exact fraction of whole numbers, num / den. */
export const rateRatio = (rate: Rate): { num: bigint; den: bigint } => ratio(rate);

/** Present value of `periods` level payments of `payment` at periodic rate `rate`, paid at the end of each period (exact, rounded once). */
export function annuityValue(payment: Fx, rate: Rate, periods: number): Fx {
  const { num: n, den: d } = ratio(rate);
  if (n === 0n) return payment * BigInt(periods);
  const grown = (d + n) ** BigInt(periods);
  const base = d ** BigInt(periods);
  return roundDiv(payment * d * (grown - base), n * grown);
}

/**
 * The periodic rate r at which `payments` (one per period, at each period's end) are worth exactly
 * `received` now: the actuarial APR's monthly rate. The bracket starts at 0 to 100% a period and
 * doubles its upper end until it holds the root; undefined when no rate up to 2^40 per period does.
 */
export function rateFromPayments(payments: number[], received: number): number | undefined {
  const presentValue = (r: number) => payments.reduce((sum, p, k) => sum + p / Math.pow(1 + r, k + 1), 0) - received;
  const atZero = presentValue(0);
  if (atZero === 0) return 0;
  if (atZero < 0) return bisect(presentValue, -0.999999, 0);
  let hi = 1;
  while (presentValue(hi) > 0) {
    hi *= 2;
    if (hi > 2 ** 40) return undefined;
  }
  return bisect(presentValue, 0, hi);
}

export interface Row { month: number; payment: Cents; interest: Cents; principal: Cents; balance: Cents }

export interface Run {
  months: number;
  totalPaid: Cents;
  totalInterest: Cents;
  finalPayment: Cents;
  rows: Row[];
}

/**
 * Repay a balance month by month in whole cents: each month the interest, balance x rate rounded
 * to the cent, is added, then the payment (plus any extra) comes off. The last payment is whatever
 * clears the balance. With `term`, the payment in month `term` clears it whatever its size.
 */
export function repay(options: {
  balance: Cents; rate: Rate; payment: (month: number, balance: Cents) => Cents; term?: number; maxMonths?: number;
}): Run {
  const { rate, term, maxMonths = 1200 } = options;
  let balance = options.balance;
  let totalPaid = 0n;
  let totalInterest = 0n;
  let finalPayment = 0n;
  const rows: Row[] = [];
  let month = 0;
  while (balance > 0n) {
    month++;
    need(month <= maxMonths, `The balance is not paid off within ${maxMonths / 12} years; pay more each month`);
    const interest = centsTimes(balance, rate);
    const owed = balance + interest;
    let payment = options.payment(month, balance);
    if (payment >= owed || month === term) payment = owed;
    need(payment > interest || payment === owed, `A payment of ${money(payment)} does not cover the month's interest of ${money(interest)}, so the balance never goes down`);
    balance = owed - payment;
    totalPaid += payment;
    totalInterest += interest;
    finalPayment = payment;
    rows.push({ month, payment, interest, principal: payment - interest, balance });
  }
  return { months: month, totalPaid, totalInterest, finalPayment, rows };
}

/** Years and months: "4 years 2 months". */
export function span(months: number): string {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const parts = [];
  if (years) parts.push(`${years} year${years === 1 ? '' : 's'}`);
  if (rest || !years) parts.push(`${rest} month${rest === 1 ? '' : 's'}`);
  return parts.join(' ');
}

/** Year-by-year totals of a schedule. */
export function yearly(rows: Row[]): { year: number; paid: number; interest: number; principal: number; balance: number }[] {
  const years: { year: number; paid: number; interest: number; principal: number; balance: number }[] = [];
  for (let start = 0; start < rows.length; start += 12) {
    const chunk = rows.slice(start, start + 12);
    const sum = (key: 'payment' | 'interest' | 'principal') => num(chunk.reduce((a, row) => a + row[key], 0n));
    years.push({ year: start / 12 + 1, paid: sum('payment'), interest: sum('interest'), principal: sum('principal'), balance: num(chunk.at(-1)!.balance) });
  }
  return years;
}

/** A plain text table with right-aligned columns after the first. */
export function table(header: string[], rows: (string | number)[][]): string {
  const cells = [header, ...rows.map((row) => row.map(String))];
  const widths = header.map((_, c) => maxOf(cells.map((row) => row[c]!.length)));
  return cells.map((row) => row.map((cell, c) => (c === 0 ? cell.padEnd(widths[c]!) : cell.padStart(widths[c]!))).join('  ').trimEnd()).join('\n');
}

/** Whole months from years, which may be fractional (12.5 years is 150 months). */
export function monthsOf(years: number, name = 'years'): number {
  const months = Number((years * 12).toPrecision(12));
  need(Number.isInteger(months) && months > 0 && months <= 1200, `"${name}" must give a whole number of months from 1 to 1200 (for example 15, 30 or 12.5)`);
  return months;
}

/**
 * A root of f between lo and hi, where f(lo) and f(hi) differ in sign, by bisection in floating point.
 * Used only where no closed form exists (an interest rate from payments, a yield from a price).
 */
export function bisect(f: (x: number) => number, lo: number, hi: number): number | undefined {
  let flo = f(lo);
  const fhi = f(hi);
  if (flo === 0) return lo;
  if (fhi === 0) return hi;
  if (!(Math.sign(flo) * Math.sign(fhi) < 0)) return undefined;
  for (let k = 0; k < 300 && hi - lo > 1e-15 * Math.max(1, Math.abs(lo)); k++) {
    const mid = (lo + hi) / 2;
    const fmid = f(mid);
    if (fmid === 0) return mid;
    if (Math.sign(fmid) === Math.sign(flo)) { lo = mid; flo = fmid; } else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Every root of f on [lo, hi], found by scanning `steps` sub-intervals for a sign change and bisecting each. */
export function roots(f: (x: number) => number, lo: number, hi: number, steps: number): number[] {
  const found: number[] = [];
  let a = lo;
  let fa = f(a);
  for (let k = 1; k <= steps; k++) {
    const b = lo + ((hi - lo) * k) / steps;
    const fb = f(b);
    if (fa === 0) found.push(a);
    else if (Math.sign(fa) * Math.sign(fb) < 0) found.push(bisect(f, a, b)!);
    a = b;
    fa = fb;
  }
  if (fa === 0) found.push(a);
  return found;
}

/**
 * One typed number, read whole as amount-in-words reads it (readNumber): commas only between groups of
 * three digits, a decimal comma (12,50 or 1.234,56) read with a note, anything else refused. A point
 * before exactly three digits (420.000) is refused too: it is a thousands point to some readers and
 * three decimals to others, and guessing wrong is off by a factor of 1000. `where` names the line.
 */
export function readAmount(text: string, where: string): { value: number; note?: string } {
  const body = text.trim();
  if (/^[+-]?[1-9]\d{0,2}\.\d{3}$/.test(body)) {
    const thousands = body.replace('.', '');
    throw new ToolError(`${where}: "${body}" could mean ${Number(body)} (a decimal point) or ${Number(thousands)} (a point between thousands); write ${thousands} for the thousands, or ${body}0 to keep three decimals`);
  }
  // "1,000" is read as 1000 (the comma between thousands), as readNumber does; its hint to write 1.000
  // for a decimal comma does not apply here, where 1.000 is refused above.
  if (/^[+-]?\d{1,3},\d{3}$/.test(body)) return { value: Number(body.replace(',', '')), note: `${where}: Read "${body}" as ${body.replace(/^\+/, '').replace(',', '')}, the comma separating thousands.` };
  try {
    const { negative, whole, fraction, note } = readNumber(body, 'the number');
    return { value: Number(`${negative ? '-' : ''}${whole}.${fraction || '0'}`), ...(note ? { note: `${where}: ${note}` } : {}) };
  } catch (error) {
    if (error instanceof ToolError) throw new ToolError(`${where}: ${error.message}`);
    throw error;
  }
}

// The last number on a line, written with digits, points and commas.
const AMOUNT = /^(.*?)([+-]?[\d.,]*\d[\d.,]*)$/;

export interface Labelled { label: string; amount: Cents; note?: string }

/**
 * Lines of "label, amount" (or "label: amount", "label 1,250.50", "Miete 1.250,00"): the amount is the
 * last number on the line, read whole with readAmount, after an optional currency sign. Blank lines
 * and # comments are skipped.
 */
export function labelledAmounts(input: string, what: string, options: { allowNegative?: boolean } = {}): Labelled[] {
  const items: Labelled[] = [];
  input.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const item = labelledAmount(line, `${what} line ${index + 1}`, options);
    items.push({ ...item, label: item.label || `item ${items.length + 1}` });
  });
  return items;
}

/** One "label amount" line (see labelledAmounts); the label may be empty. `name` is like "Asset line 2". */
export function labelledAmount(line: string, name: string, options: { allowNegative?: boolean } = {}): Labelled {
  const where = `${name} ("${line.slice(0, 40)}")`;
  const match = AMOUNT.exec(line.trim());
  need(match, `${where} does not end with an amount such as 1200 or 1,200.50`);
  let [, before, token] = match as unknown as [string, string, string];
  // "Rent,1200": a comma straight after the label separates it from the amount.
  if (token.startsWith(',')) { before += ','; token = token.slice(1); }
  // "Miete 1 250,00" may be one number with a space between the thousands: refuse rather than split it.
  const group = /(?:^|\s)(\d{1,3})\s+$/.exec(before);
  need(!(group && /^\d{3}(?:[.,]\d+)?$/.test(token)), `${where}: "${group?.[1]} ${token}" may be one number with a space between the thousands; write it without the space, or put a comma or colon after the label`);
  const { value, note } = readAmount(token, where);
  const label = before.replace(/[\s,:=;|$£€₹¥]+$/, '').trim();
  return { label, amount: cents(value, name, options), ...(note ? { note } : {}) };
}

export const NOT_ADVICE = 'A calculator, not financial advice: check the figures with your lender or adviser before you decide.';
