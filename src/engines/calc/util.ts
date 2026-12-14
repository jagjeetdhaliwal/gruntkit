import { ToolError, type Param, type ToolResult } from '../../registry.ts';

/** A numeric param: required unless a default is given. */
export const num = (description: string, def?: number): Param =>
  def === undefined ? { type: 'number', description, required: true } : { type: 'number', description, default: def };

/** An optional numeric param with no default. */
export const optNum = (description: string): Param => ({ type: 'number', description });

/** Drop binary floating-point noise: keep 12 significant digits. */
export const clean = (x: number): number => (Number.isFinite(x) ? Number(x.toPrecision(12)) + 0 : x);

/** Round half away from zero to `dp` decimals, on the decimal representation. */
export function roundTo(x: number, dp: number): number {
  if (!Number.isFinite(x)) return x;
  const a = Math.abs(Number(x.toPrecision(15)));
  const s = String(a);
  if (s.includes('e') || a >= 1e15) return Number(x.toFixed(dp)) + 0;
  const r = Number(`${Math.round(Number(`${s}e${dp}`))}e-${dp}`);
  return (x < 0 ? -r : r) + 0;
}

/** Round a money amount to 2 decimals. */
export const money = (x: number): number => roundTo(x, 2);

export function need(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ToolError(message);
}

export const positive = (name: string, value: number) => need(value > 0, `"${name}" must be greater than 0`);
export const nonNegative = (name: string, value: number) => need(value >= 0, `"${name}" must be 0 or greater`);
export const integer = (name: string, value: number) => need(Number.isSafeInteger(value), `"${name}" must be a whole number`);

/**
 * A value as one readable line: a list as "a, b, c"; an object as "drag 150, rolling 25"; a list
 * of objects as "year 1, value 24000; year 2, value 20400". Nested lists and objects go in brackets.
 * The data keeps the values themselves.
 */
function show(value: unknown): string {
  const isObject = (v: unknown) => typeof v === 'object' && v !== null;
  const inner = (v: unknown) => (isObject(v) ? `(${show(v)})` : String(v));
  if (Array.isArray(value)) return value.every((v) => !isObject(v)) ? value.join(', ') : value.map((v) => (isObject(v) ? show(v) : String(v))).join('; ');
  if (isObject(value)) return Object.entries(value as object).map(([key, v]) => `${key} ${inner(v)}`).join(', ');
  return String(value);
}

const NOT_FINITE = 'The result is not a finite number; check that the inputs are in a sensible range';

/** Infinity or NaN written into text, as String() and template literals write them. */
const NON_FINITE_TEXT = /(?<![A-Za-z])(Infinity|NaN)(?![A-Za-z])/;

/**
 * Round up to a whole count (tiles, tins, bags), forgiving rounding error: 100 m² ÷ 0.25 m² is
 * 400.00000000000006 in binary and is 400 tiles, not 401. The allowance grows with the value, so
 * 110,000,000 tiles are not lost to an absolute 1e-9 that is smaller than one binary step there.
 */
export const ceilUp = (x: number): number => Math.ceil(x - Math.max(1e-9, Math.abs(x) * 1e-12));

/** A number for a result, refused with a ToolError when it is Infinity or NaN. */
export function finite(value: number, message = NOT_FINITE): number {
  if (!Number.isFinite(value)) throw new ToolError(message);
  return value;
}

function checkFinite(value: unknown): void {
  if (typeof value === 'number' && !Number.isFinite(value)) throw new ToolError(NOT_FINITE);
  // Numbers formatted into text ("Infinity km", "NaN:NaN") are as wrong as the numbers themselves.
  if (typeof value === 'string' && NON_FINITE_TEXT.test(value)) throw new ToolError(NOT_FINITE);
  if (Array.isArray(value)) value.forEach(checkFinite);
  else if (typeof value === 'object' && value !== null) Object.values(value).forEach(checkFinite);
}

/** Check every number in a result, and every number written into its text, is finite. */
export const assertFiniteResult = (value: unknown): void => checkFinite(value);

/**
 * Build a result: one `key: value` line per entry, and the same record as data. `labels` gives words
 * for the text in place of a key ("standard deviation" for standardDeviation); null leaves the line
 * out of the text, keeping it in the data.
 */
export function out(record: Record<string, unknown>, labels: Record<string, string | null> = {}): ToolResult {
  const data: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (value === undefined) continue;
    checkFinite(value);
    data[key] = value;
  }
  const label = (key: string) => (Object.hasOwn(labels, key) ? labels[key] : key);
  return { text: Object.entries(data).filter(([key]) => label(key) !== null).map(([key, value]) => `${label(key)}: ${show(value)}`).join('\n'), data };
}

/**
 * A result whose text shows the numbers named in `places` rounded to that many decimals for reading,
 * while the data keeps them to 12 significant digits for agents and checks.
 */
export function rounded(record: Record<string, unknown>, places: Record<string, number>): ToolResult {
  const result = out(record);
  const shown = Object.fromEntries(Object.entries(record).map(([key, value]) =>
    [key, typeof value === 'number' && places[key] !== undefined ? roundTo(value, places[key]) : value]));
  return { ...result, text: out(shown).text };
}

export interface Share { people: number; amount: number }

/**
 * Split a money total between people in whole cents so the shares add up to it exactly: some pay
 * one cent more. One share when the total divides evenly, otherwise two.
 */
export function splitCents(total: number, people: number, name = 'total'): Share[] {
  const cents = Math.round(total * 100);
  need(Number.isSafeInteger(cents), `"${name}" is too large`);
  const low = Math.floor(cents / people);
  const extra = cents - low * people;
  return extra === 0
    ? [{ people, amount: low / 100 }]
    : [{ people: extra, amount: (low + 1) / 100 }, { people: people - extra, amount: low / 100 }];
}

/** Shares in words: "2 people pay 34.40, 1 person pays 34.39". */
export const sharesText = (shares: Share[]): string =>
  shares.map(({ people, amount }) => `${people} ${people === 1 ? 'person pays' : 'people pay'} ${amount.toFixed(2)}`).join(', ');

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

export function parseNumber(token: string, what = 'value'): number {
  const value = NUMBER.test(token) ? Number(token) : NaN;
  need(Number.isFinite(value), `"${token}" is not a valid ${what}; use plain numbers such as 12, -3.5 or 1e6`);
  return value;
}

/**
 * Refuse a list where a comma sits inside a number: "1.234,5 2.000,1" or "1,200 950" (spaces or semicolons
 * separate the numbers on a line), or one "12,5" per line (a column of decimal commas from a European
 * spreadsheet). Splitting at those commas would silently give other numbers. "1,2,3" on one or more lines is a list.
 * With `whole`, the numbers can only be whole, so the advice is about thousands separators alone.
 */
export function refuseCommaNumbers(input: string, options: { whole?: boolean } = {}): void {
  const lines = input.split(/\r\n|\r|\n/).map((line) => line.trim().split(/[\s;]+/).filter(Boolean)).filter((line) => line.length);
  const mixed = lines.flatMap((line) => (line.length > 1 ? line.filter((chunk) => /\d,\d/.test(chunk)) : []));
  const perLine = lines.length > 1 && lines.every((line) => line.length === 1 && /^[+-]?\d+,\d+$/.test(line[0]!)) ? [lines[0]![0]!] : [];
  const joined = [...mixed, ...perLine][0];
  if (joined === undefined) return;
  // Read as one number with a decimal comma (dots grouping thousands), for the suggestion.
  const asDecimal = !options.whole && /^[+-]?[\d.]*\d,\d+$/.test(joined) ? joined.replace(/\./g, '').replace(',', '.') : '';
  throw new ToolError(`"${joined}" has a comma between digits, while spaces, semicolons or line breaks separate the numbers, so it is unclear whether the comma separates two numbers or is part of one (a decimal comma or a thousands separator). ${asDecimal ? `Is ${joined} a decimal? Then write it as ${asDecimal}, with a dot for decimals and no thousands separators; if the comma separates numbers, put ", " between them` : options.whole ? `Write each number without thousands separators (${joined.replace(/[,.]/g, '')}), or put ", " between numbers` : 'Write each number with a dot for decimals and no thousands separators (1234.5), or put ", " between numbers'}`);
}

/** Numbers separated by newlines, spaces, commas or semicolons; a comma inside a number is refused (see refuseCommaNumbers). */
export function parseNumbers(input: string): number[] {
  refuseCommaNumbers(input);
  const tokens = input.split(/[\s,;]+/).filter(Boolean);
  need(tokens.length > 0, 'Give at least one number, separated by newlines, spaces or commas');
  return tokens.map((token) => parseNumber(token, 'number'));
}

const MAX_DIGITS = 2000;

export function parseBigInt(token: string, name = 'value'): bigint {
  const text = token.trim();
  need(/^[+-]?\d+$/.test(text), `"${name}" must be a whole number written in digits (got "${token.slice(0, 40)}")`);
  need(text.length <= MAX_DIGITS + 1, `"${name}" is too long; the limit is ${MAX_DIGITS} digits`);
  return BigInt(text);
}

export const absBig = (x: bigint): bigint => (x < 0n ? -x : x);

export function gcdBig(a: bigint, b: bigint): bigint {
  a = absBig(a);
  b = absBig(b);
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

/** A BigInt as a number when that is exact, otherwise as a decimal string. */
export const bigOut = (x: bigint): number | string =>
  x >= -BigInt(Number.MAX_SAFE_INTEGER) && x <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(x) : x.toString();

/** Turn decimal strings such as "1.5" into integers with a shared power-of-ten scale. */
export function scaleDecimals(parts: string[]): bigint[] {
  const split = parts.map((part) => {
    const text = part.trim();
    need(/^(\d+\.?\d*|\.\d+)$/.test(text), `"${part.trim().slice(0, 40)}" is not a non-negative decimal number such as 16, 2.5 or 0.75`);
    need(text.length <= MAX_DIGITS, `Numbers are limited to ${MAX_DIGITS} digits`);
    const [whole = '', fraction = ''] = text.split('.');
    return { whole, fraction };
  });
  const places = Math.max(...split.map((s) => s.fraction.length));
  return split.map((s) => BigInt((s.whole || '0') + s.fraction.padEnd(places, '0')));
}

/** A number as a plain decimal string (no exponent), for exact ratio work. */
export function plainDecimal(name: string, value: number): string {
  const text = String(value);
  need(!text.includes('e'), `"${name}" is too large or too small; use a value between 0.000001 and 1e21`);
  return text;
}
