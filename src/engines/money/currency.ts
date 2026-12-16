// Currency conversion over a supplied exchange-rate table. The engines are pure: they take a
// table (the `rates` argument, or one the platform fetches from gruntkit.com/api/rates, which
// web/worker.js builds from Frankfurter, https://frankfurter.dev) and do the arithmetic, so the
// worked examples run offline with tables written into them. A table never carries anything a
// person typed: the request names only which table (latest, a date, or a base and range).
import { ToolError, type Engine, type Param } from '../../registry.ts';
import { need, type Platform } from '../../platform.ts';
import { chartSvg, LIGHT_THEME } from '../data/chart.ts';

export { cachedRates, fetchRates, RATES_PATH } from './rates-fetch.ts';

/** One day's rates: units of each currency per 1 unit of `base`. */
export interface DayTable {
  source?: string;
  url?: string;
  base: string;
  /** The day the table is for (the newest rate in it). */
  date: string;
  rates: Record<string, number>;
  /** Currencies whose newest rate is older than `date`, with the day it is from. */
  dates?: Record<string, string>;
  names?: Record<string, string>;
}

/** A run of days: `rates[code][i]` is the rate on `dates[i]`, or null when there is none. */
export interface SeriesTable {
  source?: string;
  url?: string;
  base: string;
  from: string;
  to: string;
  group: 'day' | 'week' | 'month';
  dates: string[];
  rates: Record<string, (number | null)[]>;
  names?: Record<string, string>;
}

export const RATES_CREDIT = 'Exchange rates: Frankfurter (frankfurter.dev)';
export const FIRST_RATES_DATE = '1999-01-04';
/** Kept in step with SERIES_BASES and SERIES_RANGES in web/worker.js. */
export const SERIES_BASES = ['EUR', 'USD', 'GBP', 'JPY', 'INR', 'CAD', 'AUD', 'CHF', 'CNY', 'MXN', 'PHP', 'NZD', 'SGD', 'HKD', 'ZAR', 'BRL', 'SEK', 'KRW'];
export const SERIES_RANGES = ['1m', '3m', '1y', '5y', '10y'] as const;
const RANGE_WORDS: Record<string, string> = { '1m': '1 month', '3m': '3 months', '1y': '1 year', '5y': '5 years', '10y': '10 years' };
const STEP_WORDS: Record<string, string> = { day: 'daily', week: 'weekly', month: 'monthly' };

// ISO 4217 minor units, where they are not 2.
const ZERO_DECIMALS = new Set(['BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF']);
const THREE_DECIMALS = new Set(['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND']);
export const minorUnits = (code: string): number => (ZERO_DECIMALS.has(code) ? 0 : THREE_DECIMALS.has(code) ? 3 : 2);

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/** An amount in a currency's own minor units, with thousands commas. */
export function money(value: number, code: string): string {
  const fixed = Math.abs(value).toFixed(minorUnits(code));
  const [whole, fraction] = fixed.split('.') as [string, string?];
  const sign = value < 0 && Number(fixed) !== 0 ? '-' : '';
  return `${sign}${group(whole)}${fraction ? `.${fraction}` : ''}`;
}
/** A rate to 6 significant digits, without trailing zeros (0.0117477, 85.1234). */
export const rateText = (value: number): string => {
  if (value === 0) return '0';
  const digits = Math.max(0, 5 - Math.floor(Math.log10(Math.abs(value))));
  const text = value.toFixed(Math.min(digits, 12)).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  const [whole, fraction] = text.split('.') as [string, string?];
  return `${group(whole)}${fraction ? `.${fraction}` : ''}`;
};
const amountText = (value: number): string => {
  const text = String(+value.toPrecision(15));
  if (/e/i.test(text)) return text;
  const [whole, fraction] = text.replace('-', '').split('.') as [string, string?];
  return `${value < 0 ? '-' : ''}${group(whole)}${fraction ? `.${fraction}` : ''}`;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CODE = /^[A-Z]{3}$/;
// From the parts, not Date parsing: V8 rolls 2020-02-30 over to 1 March, while Safari gives an invalid date that throws.
const validDay = (day: string) => {
  if (!DAY.test(day)) return false;
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d;
};

function parseJson(text: string, what: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ToolError(`The ${what} is not JSON`);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ToolError(`The ${what} must be a JSON object`);
  return value as Record<string, unknown>;
}

/** Checks a day table: { base, date, rates: { CODE: number } } and the optional fields. */
export function readDayTable(text: string): DayTable {
  const table = parseJson(text, 'rate table');
  const base = String(table.base ?? '').toUpperCase();
  if (!CODE.test(base)) throw new ToolError('The rate table needs "base", a three-letter currency code');
  const date = String(table.date ?? '');
  if (!validDay(date)) throw new ToolError('The rate table needs "date", as YYYY-MM-DD');
  const raw = table.rates;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ToolError('The rate table needs "rates", an object of currency codes and numbers');
  const rates: Record<string, number> = { [base]: 1 };
  for (const [key, value] of Object.entries(raw)) {
    const code = key.toUpperCase();
    if (!CODE.test(code) || typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new ToolError(`The rate for "${key}" must be a positive number under a three-letter code`);
    rates[code] = value;
  }
  const strings = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).filter(([, v]) => typeof v === 'string').map(([k, v]) => [k.toUpperCase(), v as string]))
    : undefined);
  return { source: typeof table.source === 'string' ? table.source : undefined, url: typeof table.url === 'string' ? table.url : undefined, base, date, rates, dates: strings(table.dates), names: strings(table.names) };
}

/** The spacing of a series given without "group", from the median gap between its dates. */
function stepOf(dates: string[]): 'day' | 'week' | 'month' {
  if (dates.length < 2) return 'day';
  const gaps = dates.slice(1).map((d, i) => (Date.parse(`${d}T00:00:00Z`) - Date.parse(`${dates[i]}T00:00:00Z`)) / 86400000).sort((a, b) => a - b);
  const median = gaps[Math.floor(gaps.length / 2)]!;
  return median >= 28 ? 'month' : median >= 7 ? 'week' : 'day';
}

/** Checks a series table:{ base, dates: [...], rates: { CODE: [number | null, ...] } }. */
export function readSeriesTable(text: string): SeriesTable {
  const table = parseJson(text, 'rate series');
  const base = String(table.base ?? '').toUpperCase();
  if (!CODE.test(base)) throw new ToolError('The rate series needs "base", a three-letter currency code');
  const dates = table.dates;
  if (!Array.isArray(dates) || dates.length === 0 || !dates.every((d) => typeof d === 'string' && validDay(d))) throw new ToolError('The rate series needs "dates", a list of YYYY-MM-DD days');
  for (let i = 1; i < dates.length; i++) if (dates[i]! <= dates[i - 1]!) throw new ToolError('The dates of the rate series must be in order, each once');
  const raw = table.rates;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ToolError('The rate series needs "rates", an object of currency codes and lists of numbers');
  const rates: Record<string, (number | null)[]> = { [base]: dates.map(() => 1) };
  for (const [key, list] of Object.entries(raw)) {
    const code = key.toUpperCase();
    if (!CODE.test(code) || !Array.isArray(list) || list.length !== dates.length || !list.every((v) => v === null || (typeof v === 'number' && Number.isFinite(v) && v > 0))) {
      throw new ToolError(`The rates for "${key}" must be a list of positive numbers (or null), one for each date`);
    }
    rates[code] = list as (number | null)[];
  }
  const group = table.group === 'day' || table.group === 'week' || table.group === 'month' ? table.group : stepOf(dates as string[]);
  const names = table.names && typeof table.names === 'object' ? table.names as Record<string, string> : undefined;
  return { base, from: typeof table.from === 'string' ? table.from : dates[0]!, to: typeof table.to === 'string' ? table.to : dates.at(-1)!, group, dates: dates as string[], rates, names };
}

/** The table given as an argument, or the one the platform fetches. */
async function dayTable(args: { rates?: string }, platform: Platform, path: string): Promise<DayTable> {
  if (args.rates && String(args.rates).trim()) return readDayTable(String(args.rates));
  let text: string;
  try {
    text = await need(platform, 'exchangeRates')(path);
  } catch (error) {
    if (error instanceof ToolError) throw error;
    throw new ToolError(`Could not get exchange rates: ${(error as Error).message.replace(/\.$/, '')}.`);
  }
  return readDayTable(text);
}

/**
 * What people call the widely used currencies besides their codes: the name first, as it is shown, then other
 * names and the signs the currency is written with, in lower case. A name or sign that several currencies share
 * (dollar, peso, $, ¥, kr) is listed under each of them and is never settled here: `code` takes it only when one
 * currency in the rate table answers to it, and otherwise says which ones do.
 */
const CALLED: Record<string, readonly [name: string, ...others: string[]]> = {
  USD: ['US dollar', 'dollar', 'american dollar', 'united states dollar', '$', 'us$'],
  EUR: ['euro', '€'],
  GBP: ['British pound', 'pound', 'pound sterling', 'sterling', 'uk pound', '£'],
  JPY: ['Japanese yen', 'yen', '¥', '円'],
  INR: ['Indian rupee', 'rupee', '₹'],
  CNY: ['Chinese yuan', 'yuan', 'renminbi', 'rmb', '¥', 'cn¥', '元'],
  CAD: ['Canadian dollar', 'dollar', '$', 'c$', 'ca$'],
  AUD: ['Australian dollar', 'dollar', '$', 'a$', 'au$'],
  NZD: ['New Zealand dollar', 'dollar', '$', 'nz$'],
  SGD: ['Singapore dollar', 'dollar', '$', 's$'],
  HKD: ['Hong Kong dollar', 'dollar', '$', 'hk$'],
  TWD: ['New Taiwan dollar', 'taiwan dollar', 'dollar', '$', 'nt$'],
  CHF: ['Swiss franc', 'franc'],
  MXN: ['Mexican peso', 'peso', '$', 'mx$', 'mex$'],
  ARS: ['Argentine peso', 'peso', '$'],
  CLP: ['Chilean peso', 'peso', '$'],
  COP: ['Colombian peso', 'peso', '$'],
  PHP: ['Philippine peso', 'peso', '₱'],
  BRL: ['Brazilian real', 'real', 'r$'],
  ZAR: ['South African rand', 'rand'],
  KRW: ['South Korean won', 'korean won', 'won', '₩'],
  SEK: ['Swedish krona', 'krona', 'kr'],
  NOK: ['Norwegian krone', 'krone', 'kr'],
  DKK: ['Danish krone', 'krone', 'kr'],
  ISK: ['Icelandic krona', 'krona', 'kr'],
  CZK: ['Czech koruna', 'koruna', 'kč'],
  PLN: ['Polish zloty', 'zloty', 'złoty', 'zł'],
  HUF: ['Hungarian forint', 'forint', 'ft'],
  RON: ['Romanian leu', 'leu', 'lei'],
  BGN: ['Bulgarian lev', 'lev'],
  TRY: ['Turkish lira', 'lira', '₺'],
  ILS: ['Israeli shekel', 'shekel', 'new shekel', '₪'],
  THB: ['Thai baht', 'baht', '฿'],
  IDR: ['Indonesian rupiah', 'rupiah', 'rp'],
  MYR: ['Malaysian ringgit', 'ringgit', 'rm'],
  RUB: ['Russian ruble', 'ruble', 'rouble', '₽'],
  AED: ['UAE dirham', 'emirati dirham', 'dirham'],
  SAR: ['Saudi riyal', 'riyal'],
  EGP: ['Egyptian pound', 'pound', 'e£'],
  PKR: ['Pakistani rupee', 'rupee'],
  LKR: ['Sri Lankan rupee', 'rupee'],
  NPR: ['Nepalese rupee', 'rupee'],
  VND: ['Vietnamese dong', 'dong', '₫'],
  NGN: ['Nigerian naira', 'naira', '₦'],
  UAH: ['Ukrainian hryvnia', 'hryvnia', '₴'],
};
/** A sign every currency of one name is written with: $ is each dollar's, £ each pound's, whichever of them the table holds. */
const SIGN_OF: Record<string, string> = { $: 'dollar', '£': 'pound' };
/** The order choices are named in: the most traded first. */
const MAJOR = ['USD', 'EUR', 'GBP', 'JPY', 'CNY', 'INR', 'CAD', 'AUD', 'CHF', 'MXN', 'NZD', 'SGD', 'HKD'];

type RateTable = { rates: Record<string, unknown>; names?: Record<string, string> };
const nameOf = (table: RateTable, each: string): string | undefined => table.names?.[each] ?? CALLED[each]?.[0];

/**
 * The currencies of the table that answer to what was typed: one for a code; for a name or a sign, every currency
 * called that. "dollars" and "U.S. dollar" are read as "dollar" and "us dollar".
 */
export function currenciesCalled(table: RateTable, typed: string): string[] {
  const text = typed.trim();
  if (text.toUpperCase() in table.rates) return [text.toUpperCase()];
  const said = text.toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ');
  // As typed, then without a plural s (dollars, euros, rupees).
  const forms = [...new Set([said, said.replace(/s$/, '')])].filter(Boolean);
  const codes = Object.keys(table.rates);
  const found = new Set<string>();
  for (const form of forms) {
    for (const each of codes) {
      const name = (nameOf(table, each) ?? '').toLowerCase();
      if (CALLED[each]?.some((called) => called.toLowerCase() === form)) found.add(each);
      // The table's own names too, in part: "rupee" finds every rupee it has, "indian" the Indian one.
      else if (form.length >= 3 && name.includes(form)) found.add(each);
      else if (Object.hasOwn(SIGN_OF, form) && (name.includes(SIGN_OF[form]!) || CALLED[each]?.includes(SIGN_OF[form]!))) found.add(each);
    }
    if (found.size) break;
  }
  return [...found].sort((a, b) => ((MAJOR.indexOf(a) + 1 || 99) - (MAJOR.indexOf(b) + 1 || 99)) || a.localeCompare(b));
}

/** A currency code from what was typed (a code in any case, a name or a sign), checked against the table. */
function code(table: RateTable, typed: string, what: string): string {
  const text = typed.trim();
  if (!text) throw new ToolError(`Name a currency for "${what}", such as USD`);
  const found = currenciesCalled(table, text);
  if (found.length === 1) return found[0]!;
  if (found.length === 0) throw new ToolError(`"${text}" is not a currency in the rate table. Use a three-letter code such as USD, EUR or INR.`);
  // A name several currencies share is not guessed at: the ones it fits are named, the most traded first.
  const shown = found.slice(0, 12).map((each) => { const name = nameOf(table, each); return name ? `${each} (${name})` : each; });
  const more = found.length - shown.length;
  throw new ToolError(`"${text}" fits ${found.length} currencies in the rate table: ${shown.join(', ')}${more > 0 ? ` and ${more} more` : ''}. Say which one by its three-letter code.`);
}

/** The cross rate: units of `to` for 1 unit of `from`. */
export const crossRate = (rates: Record<string, number>, from: string, to: string): number => rates[to]! / rates[from]!;

const credit = (table: { source?: string; url?: string }) =>
  table.source && table.source !== 'Frankfurter' ? `Exchange rates: ${table.source}${table.url ? ` (${table.url})` : ''}` : RATES_CREDIT;

/** The day a pair's rate is from: the older of the two currencies' days. */
function pairDate(table: DayTable, from: string, to: string): string {
  const a = table.dates?.[from] ?? table.date;
  const b = table.dates?.[to] ?? table.date;
  return a < b ? a : b;
}

/** A number as its shortest decimal form, exactly: 2.03 is 203 / 10^2. */
function decimal(value: number): { units: bigint; scale: number } {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(String(value));
  if (!match) throw new ToolError(`${value} is not a plain number`);
  const [, sign, whole, fraction = '', exponent = '0'] = match;
  let units = BigInt(`${sign}${whole}${fraction}`);
  let scale = fraction.length - Number(exponent);
  if (scale < 0) { units *= 10n ** BigInt(-scale); scale = 0; }
  return { units, scale };
}

/**
 * amount × toRate / fromRate, from the decimals as written (so 2.03 × 0.5 is exactly 1.015), rounded
 * once, half away from zero, to `places` decimals. Floating point and toFixed would make 1.015 into
 * 1.01499... and round it down.
 */
function convertExact(amount: number, toRate: number, fromRate: number, places: number): number {
  const a = decimal(amount);
  const t = decimal(toRate);
  const f = decimal(fromRate);
  // (a / 10^as) × (t / 10^ts) / (f / 10^fs) × 10^places
  const numerator = a.units * t.units * 10n ** BigInt(f.scale + places);
  const denominator = f.units * 10n ** BigInt(a.scale + t.scale);
  const negative = numerator < 0n;
  const n = negative ? -numerator : numerator;
  const q = (2n * n + denominator) / (2n * denominator);
  const digits = q.toString().padStart(places + 1, '0');
  const text = places ? `${digits.slice(0, -places)}.${digits.slice(-places)}` : digits;
  return Number(`${negative ? '-' : ''}${text}`) + 0;
}

interface Conversion { to: string; result: number; rate: number; inverse: number; date: string }

function convert(table: DayTable, amount: number, fromTyped: string, toTyped: string) {
  if (!Number.isFinite(amount)) throw new ToolError('"amount" must be a number');
  // Past about 10^15 a double no longer holds every cent, and 1e308 converted overflowed to Infinity.
  if (Math.abs(amount) > 1e15) throw new ToolError('"amount" must be at most 1,000,000,000,000,000 (10^15) either way; larger sums cannot be kept to the cent');
  const from = code(table, fromTyped, 'from');
  // Commas part the currencies; codes may also be parted by spaces (usd gbp jpy), where a name keeps its own (Indian rupee).
  const targets = toTyped.split(/[,;\n]+/).map((part) => part.trim()).filter(Boolean).flatMap((part) => {
    const words = part.split(/\s+/);
    return words.length > 1 && currenciesCalled(table, part).length === 0 && words.every((word) => /^[A-Za-z]{3}$/.test(word)) ? words : [part];
  });
  if (targets.length === 0) throw new ToolError('Name one or more currencies for "to", such as EUR or EUR, GBP');
  if (targets.length > 20) throw new ToolError('Convert into at most 20 currencies at once');
  const list: Conversion[] = [...new Set(targets.map((t) => code(table, t, 'to')))].map((to) => {
    const rate = crossRate(table.rates, from, to);
    return { to, rate, inverse: 1 / rate, result: convertExact(amount, table.rates[to]!, table.rates[from]!, minorUnits(to)), date: pairDate(table, from, to) };
  });
  return { from, list };
}

function conversionText(amount: number, from: string, list: Conversion[], table: DayTable, heading?: string): string {
  const lines: string[] = heading ? [heading] : [];
  for (const c of list) lines.push(`${amountText(amount)} ${from} = ${money(c.result, c.to)} ${c.to}`);
  lines.push('');
  for (const c of list) lines.push(`1 ${from} = ${rateText(c.rate)} ${c.to}    1 ${c.to} = ${rateText(c.inverse)} ${from}`);
  const days = [...new Set(list.map((c) => c.date))];
  lines.push('', `Rates for ${days.join(', ')}: mid-market reference rates from central banks, not a bank's buy or sell price.`, `${credit(table)}.`);
  return lines.join('\n');
}

const RATES_PARAM: Param = {
  type: 'text', default: '', agentOnly: true,
  description: 'A rate table to use instead of fetching one from gruntkit.com/api/rates: JSON such as {"base":"EUR","date":"2026-01-02","rates":{"USD":1.1,"GBP":0.85}} (units per 1 base), as that address returns it. Empty fetches the table.',
};
const FROM_PARAM: Param = { type: 'string', default: 'USD', description: 'The currency you have: a three-letter code such as USD, EUR, GBP or INR, or its name or sign (euro, yen, US dollar, €, ₹). A name several currencies share, such as dollar or $, is answered with the list of them.' };
const TO_PARAM: Param = { type: 'string', default: 'EUR', description: 'The currency you want, by code, name or sign, or several separated by commas (EUR, GBP, JPY).' };
const AMOUNT_PARAM: Param = { type: 'number', default: 1, description: 'How much of the "from" currency to convert.' };

/** The amounts a pair's page tabulates. */
export const COMMON_AMOUNTS = [1, 5, 10, 20, 50, 100, 250, 500, 1000, 5000, 10000];

export const currencyConvert: Engine = {
  id: 'currency-convert',
  network: true,
  params: { amount: AMOUNT_PARAM, from: FROM_PARAM, to: TO_PARAM, rates: RATES_PARAM },
  /**
   * A page for one pair of currencies carries its worked example on: the same table of rates, given as an
   * argument, at common amounts. With no such example there is no table, for a rate fetched while the page is
   * built would be another on every build.
   */
  tables(fixed, example) {
    const { from, to } = fixed;
    const code = (value: unknown): value is string => typeof value === 'string' && /^[A-Z]{3}$/.test(value);
    if (!code(from) || !code(to) || !example || typeof example.rates !== 'string' || !example.rates || example.from !== from || example.to !== to) return undefined;
    const { rates } = example;
    return [{
      runs: COMMON_AMOUNTS.map((amount) => ({ amount, from, to, rates })),
      read(data) {
        const runs = data as { amount: number; results: { amount: number; rate: number; date: string }[] }[];
        const { rate, date } = runs[0]!.results[0]!;
        return {
          title: `${from} to ${to} on ${date}`,
          head: [from, to],
          rows: runs.map((run) => [money(run.amount, from), money(run.results[0]!.amount, to)]),
          note: `1 ${from} = ${rateText(rate)} ${to} on ${date}, a mid-market reference rate from central banks, not a bank's buy or sell price. Each row is this converter’s own answer at that rate; the converter above fetches the latest one.`,
        };
      },
    }];
  },
  async run(args, platform) {
    const table = await dayTable(args, platform, '');
    const amount = Number(args.amount);
    const { from, list } = convert(table, amount, String(args.from), String(args.to));
    return {
      text: conversionText(amount, from, list, table),
      data: { amount, from, results: list.map((c) => ({ to: c.to, amount: c.result, rate: c.rate, date: c.date })), date: table.date, source: credit(table).replace('Exchange rates: ', '') },
    };
  },
};

export const historicalRates: Engine = {
  id: 'currency-historical',
  network: true,
  params: {
    date: { type: 'string', required: true, description: `The day, as YYYY-MM-DD, from ${FIRST_RATES_DATE} to today. On a weekend or holiday the last published rate is used.` },
    amount: AMOUNT_PARAM, from: FROM_PARAM, to: TO_PARAM, rates: RATES_PARAM,
  },
  async run(args, platform) {
    const date = String(args.date).trim();
    if (!validDay(date)) throw new ToolError('"date" must be a day as YYYY-MM-DD, such as 2020-03-16');
    if (date < FIRST_RATES_DATE) throw new ToolError(`Rates start on ${FIRST_RATES_DATE}; pick that day or a later one`);
    const table = await dayTable(args, platform, date);
    const amount = Number(args.amount);
    const { from, list } = convert(table, amount, String(args.from), String(args.to));
    const heading = table.date === date ? `On ${date}:` : `On ${date} (the table given is for ${table.date}):`;
    return {
      text: conversionText(amount, from, list, table, heading),
      data: { date, amount, from, results: list.map((c) => ({ to: c.to, amount: c.result, rate: c.rate, date: c.date })), tableDate: table.date, source: credit(table).replace('Exchange rates: ', '') },
    };
  },
};

/** The rate of `to` per 1 `from` on each date of a series, crossed through its base; missing days are left out. */
export function pairSeries(series: SeriesTable, from: string, to: string): { date: string; rate: number }[] {
  const a = series.rates[from]!;
  const b = series.rates[to]!;
  const points: { date: string; rate: number }[] = [];
  series.dates.forEach((date, i) => {
    const x = a[i], y = b[i];
    if (x != null && y != null) points.push({ date, rate: y / x });
  });
  return points;
}

export const currencyChart: Engine = {
  id: 'currency-chart',
  network: true,
  params: {
    from: FROM_PARAM,
    to: { type: 'string', default: 'EUR', description: 'The currency to price it in, such as EUR.' },
    range: { type: 'enum', values: SERIES_RANGES, default: '1y', description: 'How far back from today: 1m and 3m are daily, 1y weekly, 5y and 10y monthly.', valueLabels: { '1m': '1 month', '3m': '3 months', '1y': '1 year', '5y': '5 years', '10y': '10 years' } },
    rates: { ...RATES_PARAM, description: 'A rate series to use instead of fetching one from gruntkit.com/api/rates/series: JSON such as {"base":"EUR","dates":["2026-01-01","2026-02-01"],"rates":{"USD":[1.1,1.12]}}. Empty fetches it.' },
  },
  async run(args, platform) {
    let series: SeriesTable;
    const range = String(args.range);
    if (args.rates && String(args.rates).trim()) series = readSeriesTable(String(args.rates));
    else {
      const typed = String(args.from).trim().toUpperCase();
      // A base the site keeps a series for gives Frankfurter's own figures; other pairs are crossed through the euro.
      const base = SERIES_BASES.includes(typed) ? typed : 'EUR';
      try {
        series = readSeriesTable(await need(platform, 'exchangeRates')(`series/${base}/${range}`));
      } catch (error) {
        if (error instanceof ToolError) throw error;
        throw new ToolError(`Could not get exchange rates: ${(error as Error).message.replace(/\.$/, '')}.`);
      }
    }
    const from = code(series, String(args.from), 'from');
    const to = code(series, String(args.to), 'to');
    if (from === to) throw new ToolError('Pick two different currencies');
    const points = pairSeries(series, from, to);
    if (points.length < 2) throw new ToolError(`The series has fewer than two days with rates for both ${from} and ${to}`);
    const first = points[0]!, last = points.at(-1)!;
    const high = points.reduce((best, p) => (p.rate > best.rate ? p : best));
    const low = points.reduce((best, p) => (p.rate < best.rate ? p : best));
    const change = (last.rate / first.rate - 1) * 100;
    const span = args.rates && String(args.rates).trim() ? `${points.length} ${STEP_WORDS[series.group]} points` : `${RANGE_WORDS[range]}, ${STEP_WORDS[series.group]}`;
    const title = `${from} to ${to}: ${first.date} to ${last.date}`;
    const svg = chartSvg({ kind: 'line', title, xLabel: 'Date', yLabel: `${to} per 1 ${from}`, labels: points.map((p) => p.date), ys: points.map((p) => Number(rateText(p.rate).replace(/,/g, ''))) }, LIGHT_THEME);
    const sign = change > 0 ? '+' : '';
    const text = [
      `${from} to ${to} (${span}, ${first.date} to ${last.date})`,
      `Start: 1 ${from} = ${rateText(first.rate)} ${to} on ${first.date}`,
      `End:   1 ${from} = ${rateText(last.rate)} ${to} on ${last.date}`,
      `Change: ${sign}${change.toFixed(2)}%`,
      `High:  ${rateText(high.rate)} on ${high.date}`,
      `Low:   ${rateText(low.rate)} on ${low.date}`,
      '',
      'Mid-market reference rates from central banks.',
      `${credit(series)}.`,
    ].join('\n');
    return {
      text,
      data: { from, to, points: points.length, first: first.date, last: last.date, start: first.rate, end: last.rate, changePercent: Number(change.toFixed(2)), high: { date: high.date, rate: high.rate }, low: { date: low.date, rate: low.rate }, svg },
    };
  },
};
