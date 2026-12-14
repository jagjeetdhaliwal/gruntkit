import { rgb } from 'pdf-lib';
import type { PDFFont, PDFPage } from 'pdf-lib';
import { ToolError, type Engine } from '../../registry.ts';
import { impossibleDate } from '../iso-date.ts';
import { wrapText } from './flow.ts';
import { PAPER, embedFamily, fontText, newPdf, pdfResult } from './util.ts';

// Business documents: one engine, one preset per kind. All money is whole minor units of the currency
// (cents, yen, fils) as BigInt, so totals are exact.

/** A decimal number held exactly: value = units / 10^scale. */
export interface Dec { units: bigint; scale: number }

export function parseDec(value: unknown, label: string, options: { maxScale?: number; allowNegative?: boolean } = {}): Dec {
  const { maxScale = 6, allowNegative = false } = options;
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
  const match = /^(-)?(\d{1,13})(?:\.(\d+))?$/.exec(text);
  // Only a JSON number can lose digits on the way in (1e21, 0.1 + 0.2), so only then is a string suggested.
  if (!match) throw new ToolError(`${label} must be a plain decimal number such as 12 or 12.50 (got ${JSON.stringify(value)})${typeof value === 'number' ? '; for exact values write it as a JSON string' : ''}`);
  const fraction = (match[3] ?? '').replace(/0+$/, '');
  if (fraction.length > maxScale) throw new ToolError(`${label} has more than ${maxScale} decimal places (${text})`);
  const units = BigInt(match[2]! + fraction) * (match[1] ? -1n : 1n);
  if (units < 0n && !allowNegative) throw new ToolError(`${label} must not be negative (${text})`);
  return { units, scale: fraction.length };
}

/** Divide, rounding half away from zero. */
function roundDiv(numerator: bigint, denominator: bigint): bigint {
  const negative = numerator < 0n;
  const n = negative ? -numerator : numerator;
  const q = (2n * n + denominator) / (2n * denominator);
  return negative ? -q : q;
}

const pow10 = (n: number): bigint => 10n ** BigInt(n);
/** quantity / per x unit price, in minor units with `places` decimals (per is 60 for hours given as h:mm). */
export const lineMinor = (quantity: Dec, price: Dec, places: number, per = 1n): bigint =>
  roundDiv(quantity.units * price.units * pow10(places), pow10(quantity.scale + price.scale) * per);
export const toMinor = (amount: Dec, places: number): bigint => roundDiv(amount.units * pow10(places), pow10(amount.scale));
/** quantity x unit price in cents, and an amount in cents (the payslip works in cents). */
export const lineCents = (quantity: Dec, price: Dec): bigint => lineMinor(quantity, price, 2);
export const toCents = (amount: Dec): bigint => toMinor(amount, 2);
const percentOf = (minor: bigint, percent: Dec): bigint => roundDiv(minor * percent.units, 100n * pow10(percent.scale));

const group = (digits: string): string => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** An amount in minor units as text with `places` decimals, thousands grouped unless `grouped` is false. */
export function formatMinor(minor: bigint, places: number, grouped = true): string {
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const whole = (abs / pow10(places)).toString();
  const fraction = places > 0 ? `.${(abs % pow10(places)).toString().padStart(places, '0')}` : '';
  return `${negative ? '-' : ''}${grouped ? group(whole) : whole}${fraction}`;
}

export function formatDec(value: Dec, minScale = 0, grouped = false): string {
  const negative = value.units < 0n;
  const digits = (negative ? -value.units : value.units).toString().padStart(value.scale + 1, '0');
  const whole = digits.slice(0, digits.length - value.scale);
  const fraction = digits.slice(digits.length - value.scale).padEnd(minScale, '0');
  return `${negative ? '-' : ''}${grouped ? group(whole) : whole}${fraction ? `.${fraction}` : ''}`;
}

/** The same value without trailing zeros in its fraction (1.50 becomes 1.5). */
function trimDec(value: Dec): Dec {
  let { units, scale } = value;
  while (scale > 0 && units % 10n === 0n) { units /= 10n; scale--; }
  return { units, scale };
}

/** Letters NFKD does not split into a plain letter and an accent. */
const PLAIN_LETTERS: Record<string, string> = {
  ø: 'o', Ø: 'O', æ: 'ae', Æ: 'AE', œ: 'oe', Œ: 'OE', ß: 'ss', ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ð: 'd', Ð: 'D', þ: 'th', Þ: 'Th', ı: 'i',
};

/**
 * A name as part of a file name: letters with accents become plain letters (Søren is soren, Müller
 * is muller), anything else becomes a dash, and a long name is cut at a word to about `max` characters.
 */
export function nameSlug(text: string, max = 40): string {
  const plain = text.replace(/[øØæÆœŒßłŁđĐðÐþÞı]/g, (letter) => PLAIN_LETTERS[letter]!).normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  let slug = plain.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (slug.length > max) {
    const cut = slug.lastIndexOf('-', max);
    slug = (cut > max / 2 ? slug.slice(0, cut) : slug.slice(0, max)).replace(/-+$/, '');
  }
  return slug;
}

/** Digits after the decimal point, from ISO 4217, for currencies that do not use 2. */
const MINOR_UNITS: Record<string, number> = {
  JPY: 0, KRW: 0, VND: 0, CLP: 0, ISK: 0, PYG: 0, UGX: 0, XAF: 0, XOF: 0, XPF: 0, KMF: 0, GNF: 0, RWF: 0, DJF: 0, BIF: 0, VUV: 0,
  BHD: 3, KWD: 3, OMR: 3, JOD: 3, TND: 3, LYD: 3, IQD: 3,
};
/** Digits after the decimal point in a currency: its ISO 4217 minor unit, or 2 for other codes and for symbols. */
export const minorUnits = (currency: string): number => MINOR_UNITS[currency.trim().toUpperCase()] ?? 2;

/** Currency signs the built-in PDF fonts lack, and the ISO code printed instead. */
const SIGNS: Record<string, string> = {
  '₹': 'INR', '₩': 'KRW', '₽': 'RUB', '₺': 'TRY', '₱': 'PHP', '₦': 'NGN', '₴': 'UAH', '₫': 'VND', '₪': 'ILS',
  '₸': 'KZT', '৳': 'BDT', '₾': 'GEL', '₼': 'AZN', '₵': 'GHS', '₡': 'CRC', '₲': 'PYG', '₮': 'MNT', '₭': 'LAK',
};
const SIGN = new RegExp(`([${Object.keys(SIGNS).join('')}])( ?)`, 'gu');
/** In running text the rupee sign reads as Rs, as it is written in India; other signs as their code. */
const signWord = (sign: string) => (sign === '₹' ? 'Rs' : SIGNS[sign]!);

/** Text with the currency signs the fonts lack written as words, noting each one swapped. */
function replaceSigns(text: string, swapped: Map<string, string>): string {
  return text.replace(SIGN, (match, sign: string, space: string, offset: number, whole: string) => {
    swapped.set(sign, signWord(sign));
    return `${signWord(sign)}${space || /\d/.test(whole.charAt(offset + match.length)) ? ' ' : ''}`;
  });
}

const REFUSAL = /^The (.+) contains (.+?) \(U\+[0-9A-F]+(?:, line (\d+))?\), which .+ cannot draw;/s;

/** User text made drawable (see fontText), refused in plain words when the fonts cannot draw a character. */
function drawable(font: PDFFont, value: unknown, what: string, multiLine: boolean, swapped: Map<string, string>): string {
  try {
    return fontText(font, replaceSigns(String(value ?? ''), swapped), what, multiLine);
  } catch (error) {
    const match = error instanceof ToolError ? REFUSAL.exec(error.message) : null;
    if (!match) throw error;
    const line = match[3] && match[3] !== '1' ? ` on line ${match[3]}` : '';
    throw new ToolError(`The ${match[1]} contains ${match[2]}${line}, which the PDF's built-in fonts cannot draw: they have English and Western European letters only, so remove or replace it`);
  }
}

const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const NAMED_DATE = /^(?:(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]{3,})\.?,?[\s-]+(\d{4})|([a-z]{3,})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4}))$/i;

/**
 * The day a date field names, as yyyymmdd for comparing: 2026-12-31, 31 December 2026 or Dec 31, 2026.
 * Any other text ("On receipt", "March 2026") is printed as given and gives undefined; a date that
 * does not exist (2026-02-29) is refused.
 */
function dayOf(text: string, name: string): number | undefined {
  let parts: number[];
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  const named = iso ? null : NAMED_DATE.exec(text);
  if (iso) parts = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (named) {
    const word = (named[2] ?? named[4])!.toLowerCase();
    const month = MONTH_NAMES.findIndex((full) => full.startsWith(word)) + 1;
    if (month === 0) return undefined;
    parts = [Number(named[3] ?? named[6]), month, Number(named[1] ?? named[5])];
  } else return undefined;
  const problem = impossibleDate(text);
  if (problem) throw new ToolError(`"${name}": ${problem}`);
  return parts[0]! * 10000 + parts[1]! * 100 + parts[2]!;
}

type TableKind = 'priced' | 'hours' | 'packing' | 'expense';

/** `later`: the second date (due, valid until, deliver by) cannot come before the issue date. */
interface Kind { title: string; from: string; to: string; number: string; due: string; total: string; table: TableKind; later: boolean }

const KINDS: Record<string, Kind> = {
  invoice: { title: 'INVOICE', from: 'From', to: 'Bill to', number: 'Invoice no.', due: 'Due date', total: 'Total due', table: 'priced', later: true },
  hours: { title: 'INVOICE', from: 'From', to: 'Bill to', number: 'Invoice no.', due: 'Due date', total: 'Total due', table: 'hours', later: true },
  bill: { title: 'BILL', from: 'From', to: 'Bill to', number: 'Bill no.', due: 'Due date', total: 'Total', table: 'priced', later: true },
  credit: { title: 'CREDIT NOTE', from: 'From', to: 'Credit to', number: 'Credit note no.', due: 'Valid until', total: 'Total credit', table: 'priced', later: true },
  proforma: { title: 'PRO FORMA INVOICE', from: 'From', to: 'Bill to', number: 'Pro forma no.', due: 'Valid until', total: 'Total', table: 'priced', later: true },
  purchase: { title: 'PURCHASE ORDER', from: 'Buyer', to: 'Supplier', number: 'PO no.', due: 'Deliver by', total: 'Total', table: 'priced', later: true },
  quote: { title: 'QUOTE', from: 'From', to: 'Quote for', number: 'Quote no.', due: 'Valid until', total: 'Total', table: 'priced', later: true },
  work: { title: 'WORK ORDER', from: 'From', to: 'Customer', number: 'Work order no.', due: 'Complete by', total: 'Total', table: 'priced', later: true },
  receipt: { title: 'RECEIPT', from: 'From', to: 'Received from', number: 'Receipt no.', due: 'Paid on', total: 'Total paid', table: 'priced', later: false },
  packing: { title: 'PACKING SLIP', from: 'From', to: 'Ship to', number: 'Order no.', due: 'Ship date', total: 'Total quantity', table: 'packing', later: false },
  expense: { title: 'EXPENSE REPORT', from: 'Employee', to: 'Submitted to', number: 'Report no.', due: 'Period', total: 'Total', table: 'expense', later: false },
};

export const DOCUMENT_KINDS = Object.keys(KINDS);

const ITEM_FIELDS: Record<TableKind, { required: string[]; optional: string[] }> = {
  priced: { required: ['description', 'unitPrice'], optional: ['quantity'] },
  hours: { required: ['description', 'hours', 'rate'], optional: [] },
  packing: { required: ['description', 'quantity'], optional: ['sku'] },
  expense: { required: ['description', 'amount'], optional: ['date', 'category'] },
};

export const ITEM_SHAPES: Record<TableKind, string> = {
  priced: '[{"description": "Widget", "quantity": 2, "unitPrice": "19.99"}] (quantity defaults to 1)',
  hours: '[{"description": "Design work", "hours": 1.5, "rate": "80.00"}]',
  packing: '[{"description": "Widget", "quantity": 2, "sku": "W-1"}] (sku is optional)',
  expense: '[{"description": "Train ticket", "amount": "42.50", "date": "2026-03-09", "category": "Travel"}] (date and category are optional)',
};

/** The one-line-per-item form: its columns, and examples. */
export const ITEM_LINES: Record<TableKind, { columns: string; examples: string }> = {
  priced: { columns: 'description, quantity, unit price (a quantity left out is 1; a quantity written as 1:45 is hours and minutes)', examples: '"2 x Design work @ 450" or "Widget, 2, 19.99"' },
  hours: { columns: 'description, hours, rate (hours as 1.5 or 1:30)', examples: '"1:30 x Design work @ 80" or "Design work, 1.5, 80"' },
  packing: { columns: 'description, quantity, SKU (the SKU is optional; when a number comes before the last column, the last column is the SKU, even if it is all digits)', examples: '"Widget, 2, W-1" or "Widget, 2, 40021"' },
  expense: { columns: 'date, category, description, amount (date and category are optional; a first line such as "date, description, category, amount" sets another order)', examples: '"2026-03-09, Travel, Train ticket, 42.50" or "Lunch, 12.30"' },
};

const howToWrite = (table: TableKind) =>
  `write one item per line as ${ITEM_LINES[table].columns}, such as ${ITEM_LINES[table].examples} (tabs or | between columns work too), or give a JSON array such as ${ITEM_SHAPES[table]}`;

interface Column { title: string; width: number; align: 'left' | 'right' }

const NUMBER_CELL = /^[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?$/;
const CLOCK_CELL = /^\d+:[0-5]\d$/;
const DATE_CELL = /^\d{4}-\d{1,2}-\d{1,2}$/;
/** A date written with slashes or dots (28/12/2026), which can be read two ways. */
const SLASH_DATE = /^\d{1,4}[/.]\d{1,2}[/.]\d{2,4}$/;
/** A number typed in a line: a leading currency sign and thousands commas (1,250.00) are dropped. */
export function numberCell(cell: string): string | undefined {
  const text = cell.replace(/^[$€£¥₹]\s*/, '').trim();
  if (CLOCK_CELL.test(text)) return text;
  return /\d/.test(text) && NUMBER_CELL.test(text) ? text.replace(/,/g, '') : undefined;
}
/** A description cell without the quotes a spreadsheet puts round text with commas in it. */
const unquote = (text: string) => text.trim().replace(/^"(.*)"$/s, '$1').replace(/""/g, '"').trim();

/** "2 x Design work @ 450" (the quantity is optional): quantity, description, price. */
const AT_LINE = /^(?:([\d.,:]+)\s*[x×*]\s+)?(.+?)\s+@\s*(\S+)$/i;

/** The cells of a line, split on tabs, |, ; or commas (in that order of preference). */
export function splitCells(line: string): { cells: string[]; separator: string } {
  const separator = line.includes('\t') ? '\t' : line.includes('|') ? '|' : line.includes(';') ? ';' : /,\s/.test(line) ? ', ' : ',';
  return { cells: (separator === ', ' ? line.split(/,\s+/) : line.split(separator)).map((cell) => cell.trim()), separator };
}

/** Column names an expense header line may use, and the field each one fills. */
const EXPENSE_HEADER: Record<string, string> = {
  date: 'date', day: 'date', category: 'category', type: 'category', description: 'description', item: 'description', details: 'description',
  amount: 'amount', cost: 'amount', total: 'amount',
};

/** The field order an expense header line gives ("date, description, category, amount"), if it is one. */
function expenseOrder(line: string): string[] | undefined {
  const names = splitCells(line).cells.map((cell) => EXPENSE_HEADER[cell.toLowerCase().replace(/[^a-z]/g, '')]);
  if (names.some((name) => !name) || !names.includes('amount') || !names.includes('description') || new Set(names).size !== names.length) return undefined;
  return names as string[];
}

/** One line of the simple form as a line item, or undefined when it fits no form. */
function readLine(line: string, table: TableKind, order?: string[]): Record<string, string> | undefined {
  if (table === 'priced' || table === 'hours') {
    const at = AT_LINE.exec(line);
    if (at) {
      const price = numberCell(at[3]!);
      const quantity = at[1] === undefined ? undefined : numberCell(at[1]);
      if (price === undefined || (at[1] !== undefined && quantity === undefined)) return undefined;
      if (table === 'hours') return quantity === undefined ? undefined : { description: unquote(at[2]!), hours: quantity, rate: price };
      return { description: unquote(at[2]!), ...(quantity === undefined ? {} : { quantity }), unitPrice: price };
    }
  }
  const { cells, separator } = splitCells(line);
  const n = cells.length;
  const rest = (count: number) => unquote(cells.slice(0, n - count).join(separator === '\t' ? ' ' : `${separator.trim()} `));
  if (n < 2) return undefined;
  const last = numberCell(cells[n - 1]!);
  const second = n >= 3 ? numberCell(cells[n - 2]!) : undefined;
  if (table === 'priced') {
    if (last === undefined) return undefined;
    return second !== undefined ? { description: rest(2), quantity: second, unitPrice: last } : { description: rest(1), unitPrice: last };
  }
  if (table === 'hours') return last !== undefined && second !== undefined ? { description: rest(2), hours: second, rate: last } : undefined;
  if (table === 'packing') {
    // A number before the last column is the quantity, so the last column is the SKU even when it
    // is all digits (40021, an EAN); otherwise the last column is the quantity.
    if (second !== undefined) return { description: rest(2), quantity: second, sku: cells[n - 1]! };
    return last !== undefined ? { description: rest(1), quantity: last } : undefined;
  }
  if (order) {
    // Columns in the order of the header line; extra cells belong to the description, which had commas.
    if (n < order.length) return undefined;
    const at = order.indexOf('description');
    const extra = n - order.length;
    const item: Record<string, string> = {};
    order.forEach((name, index) => {
      const from = index > at ? index + extra : index;
      item[name] = name === 'description' ? unquote(cells.slice(at, at + extra + 1).join(`${separator.trim()} `)) : cells[from]!;
    });
    const amount = numberCell(item.amount!);
    if (amount === undefined) return undefined;
    item.amount = amount;
    for (const name of ['date', 'category']) if (item[name] === '') delete item[name];
    return item;
  }
  if (last === undefined) return undefined;
  const front = cells.slice(0, n - 1);
  if (front.length === 1) return { description: unquote(front[0]!), amount: last };
  if (front.length === 2) return DATE_CELL.test(front[0]!) || SLASH_DATE.test(front[0]!) ? { date: front[0]!, description: unquote(front[1]!), amount: last } : { category: front[0]!, description: unquote(front[1]!), amount: last };
  return { date: front[0]!, category: front[1]!, description: unquote(front.slice(2).join(`${separator.trim()} `)), amount: last };
}

/** The line items, and for typed lines whether a header line set the column order. */
function readItems(input: string, table: TableKind): { items: Record<string, unknown>[]; typed: boolean; order?: string[] } {
  const text = input.trim();
  let parsed: unknown;
  let typed = false;
  let order: string[] | undefined;
  if (/^[[{]/.test(text)) {
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new ToolError(`"input" is not valid JSON (${(error as Error).message}); ${howToWrite(table)}`);
    }
    if (!Array.isArray(parsed) || parsed.length === 0) throw new ToolError(`"input" must be a non-empty JSON array of line items: ${ITEM_SHAPES[table]}`);
  } else {
    typed = true;
    const lines = text.split(/\r\n?|\n/).map((line) => line.trim());
    const filled = lines.filter(Boolean).length;
    parsed = lines.flatMap((line, index) => {
      if (line === '') return [];
      // A first line of column names (no digits, some columns) above other lines is a header, not an item;
      // on an expense report it can set the column order.
      if (filled > 1 && index === lines.findIndex(Boolean) && !/\d/.test(line) && /[\t|,;]/.test(line)) {
        if (table === 'expense') order = expenseOrder(line);
        return [];
      }
      const item = readLine(line, table, order);
      if (!item) throw new ToolError(`Line ${index + 1} of "input" ("${line.length > 50 ? `${line.slice(0, 50)}...` : line}") is not a line item; ${howToWrite(table)}`);
      return [item];
    });
    if ((parsed as unknown[]).length === 0) throw new ToolError(`"input" has no line items; ${howToWrite(table)}`);
  }
  const list = parsed as unknown[];
  if (list.length > 2000) throw new ToolError('"input" has more than 2,000 line items');
  const { required, optional } = ITEM_FIELDS[table];
  const items = list.map((item, index) => {
    const where = `Item ${index + 1}`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new ToolError(`${where} must be an object: ${ITEM_SHAPES[table]}`);
    for (const name of required) if (!(name in item)) throw new ToolError(`${where} is missing "${name}"; expected ${ITEM_SHAPES[table]}`);
    for (const name of Object.keys(item)) {
      if (!required.includes(name) && !optional.includes(name)) throw new ToolError(`${where} has an unknown field "${name}"; allowed fields are ${[...required, ...optional].join(', ')}`);
    }
    for (const name of ['description', 'sku', 'date', 'category']) {
      const value = (item as Record<string, unknown>)[name];
      if (value !== undefined && typeof value !== 'string') throw new ToolError(`${where}: "${name}" must be a string`);
    }
    return item as Record<string, unknown>;
  });
  return { items, typed, order };
}

/** Hours as a decimal (1.5) or hours and minutes (1:30), with the divisor that keeps minutes exact. */
export function parseHours(value: unknown, label: string): { hours: Dec; per: bigint; shown: string } {
  const text = typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
  const clock = /^(\d{1,6}):([0-5]\d)$/.exec(text);
  if (!clock) {
    if (!/^-?\d+(\.\d+)?$/.test(text)) throw new ToolError(`${label} must be hours such as 1.5 or 1:30 (got ${JSON.stringify(value)})`);
    const hours = parseDec(value, label);
    return { hours, per: 1n, shown: formatDec(hours) };
  }
  const minutes = BigInt(clock[1]!) * 60n + BigInt(clock[2]!);
  // A multiple of 3 minutes is an exact decimal of an hour (1:30 is 1.5); others stay sixtieths.
  if (minutes % 3n === 0n) {
    const hours = trimDec({ units: (minutes / 3n) * 5n, scale: 2 });
    return { hours, per: 1n, shown: formatDec(hours) };
  }
  return { hours: { units: minutes, scale: 0 }, per: 60n, shown: text };
}

/** What each form field becomes on this kind of document, for the hints beside the fields. */
export function documentHints(kindName: string): Record<string, string> {
  const kind = KINDS[kindName]!;
  return {
    input: `Line items, one per line: ${ITEM_LINES[kind.table].columns}, such as ${ITEM_LINES[kind.table].examples}; tabs or | between columns work too. A JSON array such as ${ITEM_SHAPES[kind.table]} is also accepted.`,
    from: `Printed under "${kind.from}": name and address, one line per row; the first line is printed bold.`,
    to: `Printed under "${kind.to}": name and address, one line per row.`,
    number: `Printed as "${kind.number}" and used in the file name.`,
    date: 'Issue date, printed as given; a date written as 2026-12-14 or 14 December 2026 is checked (the tool never reads the clock).',
    dueDate: `Printed as "${kind.due}"${kind.table === 'expense' ? ', such as March 2026' : ''}; a date written as 2026-12-31 or 31 December 2026 is checked${kind.later ? ' and must not be before the issue date' : ''}.`,
  };
}

export const documentGenerator: Engine = {
  id: 'document-generator',
  outputsFiles: true,
  params: {
    input: { type: 'text', label: 'Line items', description: 'Line items, one per line ("2 x Widget @ 19.99" or "Widget, 2, 19.99"), or a JSON array of objects. Numbers in JSON may be numbers or decimal strings; strings are read exactly.', required: true },
    kind: { type: 'enum', values: DOCUMENT_KINDS, description: 'Document kind.', required: true },
    from: { type: 'text', description: 'Issuer name and address, one line per row; the first line is printed bold.', default: '' },
    to: { type: 'text', description: 'Recipient name and address, one line per row.', default: '' },
    number: { type: 'string', description: 'Document number, printed as given.', default: '' },
    date: { type: 'string', description: 'Issue date, printed as given; a date written as 2026-12-14 or 14 December 2026 is checked (the tool never reads the clock).', default: '' },
    dueDate: { type: 'string', description: 'Second date (due date, valid until, deliver by, ship date or period, depending on the document), printed as given; a date written as 2026-12-31 is checked.', default: '' },
    reference: { type: 'string', description: 'A reference such as a purchase order or the original invoice number.', default: '' },
    currency: { type: 'string', description: 'Currency code or symbol shown beside the totals, such as USD, EUR or £. Amounts use the currency\'s decimals: none for JPY and KRW, 3 for BHD, KWD, OMR, JOD and TND, otherwise 2. A sign the PDF fonts lack is printed as its code (₹ as INR).', default: 'USD' },
    discountPercent: { type: 'number', description: 'Discount as a percentage of the subtotal.', default: 0 },
    taxPercent: { type: 'number', description: 'Tax as a percentage of the subtotal after discount.', default: 0 },
    taxLabel: { type: 'string', description: 'Name of the tax, such as VAT or GST.', default: 'Tax' },
    shipping: { type: 'number', description: 'Shipping charge added after tax, untaxed.', default: 0 },
    notes: { type: 'text', description: 'Notes or payment terms printed at the end.', default: '' },
    pageSize: { type: 'enum', values: ['a4', 'letter'], description: 'Paper size.', default: 'a4' },
    title: { type: 'string', description: 'Heading printed at the top, such as TAX INVOICE or DELIVERY NOTE (up to 40 characters); empty uses the usual heading for the document kind.', default: '' },
  },
  async run(args) {
    const kind = KINDS[args.kind as string]!;
    const title = String(args.title ?? '').replace(/\s+/g, ' ').trim() || kind.title;
    if (title.length > 40) throw new ToolError('"title" must be 40 characters or fewer');
    const { items, typed, order } = readItems(args.input, kind.table);
    const discountRate = parseDec(args.discountPercent, '"discountPercent"');
    const taxRate = parseDec(args.taxPercent, '"taxPercent"');
    if (discountRate.units > 100n * pow10(discountRate.scale)) throw new ToolError('"discountPercent" must be between 0 and 100');
    if (taxRate.units > 1000n * pow10(taxRate.scale)) throw new ToolError('"taxPercent" must be between 0 and 1000');

    // Every piece of text is checked against the font, field by field, before anything is drawn.
    const doc = await newPdf();
    const fonts = embedFamily(doc, 'helvetica');
    const swapped = new Map<string, string>();
    const field = (name: string, multiLine = false) => drawable(fonts.regular, args[name], `"${name}" field`, multiLine, swapped);
    const from = field('from', true);
    const to = field('to', true);
    const number = field('number');
    const date = field('date');
    const dueDate = field('dueDate');
    const reference = field('reference');
    // A currency that is only a sign the fonts lack becomes its code (₹ is INR), which also gives its decimals.
    const currencySign = String(args.currency ?? '').trim();
    const signCode = Object.hasOwn(SIGNS, currencySign) ? SIGNS[currencySign]! : undefined;
    if (signCode) swapped.set(currencySign, signCode);
    const currency = signCode ?? field('currency');
    const taxLabel = field('taxLabel');
    const notesText = field('notes', true);
    drawable(fonts.bold, title, '"title" field', false, swapped);
    const cell = (item: Record<string, unknown>, index: number, name: string) =>
      drawable(fonts.regular, item[name] ?? '', `"${name}" of item ${index + 1}`, true, swapped);

    // Dates that are written as dates must exist, and a due or valid-until date cannot come first.
    const issued = dayOf(date, 'date');
    const second = dayOf(dueDate, 'dueDate');
    if (kind.later && issued !== undefined && second !== undefined && second < issued) {
      throw new ToolError(`"dueDate" (${kind.due}: ${dueDate}) is before the issue date in "date" (${date})`);
    }

    const places = kind.table === 'packing' ? 2 : minorUnits(currency);
    const shipping = toMinor(parseDec(args.shipping, '"shipping"', { maxScale: places }), places);
    const amountText = (minor: bigint) => formatMinor(minor, places);
    const plainAmount = (minor: bigint) => formatMinor(minor, places, false);

    // Work out every figure before drawing anything.
    let columns: Column[];
    const rows: string[][] = [];
    const dataItems: Record<string, unknown>[] = [];
    let subtotal = 0n;
    let quantityTotal: Dec = { units: 0n, scale: 0 };
    const categories = new Map<string, bigint>();
    const width = PAPER[args.pageSize as string]![0] - 100;

    items.forEach((item, index) => {
      const where = `Item ${index + 1}`;
      const description = cell(item, index, 'description');
      if (kind.table === 'priced') {
        // Labour written as hours and minutes (1:45) is 1.75 hours.
        const time = typeof item.quantity === 'string' && CLOCK_CELL.test(item.quantity.trim()) ? parseHours(item.quantity, `${where}: "quantity"`) : undefined;
        const quantity = time ? time.hours : parseDec(item.quantity ?? 1, `${where}: "quantity"`);
        const per = time ? time.per : 1n;
        const price = parseDec(item.unitPrice, `${where}: "unitPrice"`, { allowNegative: true });
        const amount = lineMinor(quantity, price, places, per);
        subtotal += amount;
        rows.push([description, per === 1n ? formatDec(quantity, 0, true) : time!.shown, formatDec(price, places, true), amountText(amount)]);
        dataItems.push({ description, quantity: per === 1n ? formatDec(quantity) : time!.shown, unitPrice: formatDec(price, places), amount: plainAmount(amount) });
      } else if (kind.table === 'hours') {
        const { hours, per, shown } = parseHours(item.hours, `${where}: "hours"`);
        if (hours.units === 0n) throw new ToolError(`${where}: "hours" must be more than 0`);
        const rate = parseDec(item.rate, `${where}: "rate"`, { allowNegative: true });
        const amount = lineMinor(hours, rate, places, per);
        subtotal += amount;
        rows.push([description, per === 1n ? formatDec(hours, 0, true) : shown, formatDec(rate, places, true), amountText(amount)]);
        dataItems.push({ description, hours: shown, rate: formatDec(rate, places), amount: plainAmount(amount) });
      } else if (kind.table === 'packing') {
        const quantity = parseDec(item.quantity, `${where}: "quantity"`);
        if (quantity.units === 0n) throw new ToolError(`${where}: "quantity" must be more than 0; leave an item that is not in the parcel off the slip, or name it in the notes`);
        const scale = Math.max(quantity.scale, quantityTotal.scale);
        quantityTotal = { units: quantityTotal.units * pow10(scale - quantityTotal.scale) + quantity.units * pow10(scale - quantity.scale), scale };
        rows.push([cell(item, index, 'sku'), description, formatDec(quantity)]);
        dataItems.push({ sku: item.sku ?? '', description, quantity: formatDec(quantity) });
      } else {
        const amount = toMinor(parseDec(item.amount, `${where}: "amount"`, { maxScale: places, allowNegative: true }), places);
        const category = cell(item, index, 'category').trim();
        // A line's date is checked like the date fields: it must exist, and slashes are refused as ambiguous.
        const day = String(item.date ?? '').trim();
        if (SLASH_DATE.test(day)) throw new ToolError(`${where}: write the date "${day}" as YYYY-MM-DD, such as 2026-03-09 (a date with slashes can be read two ways)`);
        const problem = day ? impossibleDate(day) : undefined;
        if (problem) throw new ToolError(`${where}: ${problem}`);
        subtotal += amount;
        categories.set(category, (categories.get(category) ?? 0n) + amount);
        rows.push([cell(item, index, 'date'), category, description, amountText(amount)]);
        dataItems.push({ date: item.date ?? '', category, description, amount: plainAmount(amount) });
      }
    });

    if (kind.table === 'priced') columns = [{ title: 'Description', width: width - 230, align: 'left' }, { title: 'Qty', width: 60, align: 'right' }, { title: 'Unit price', width: 85, align: 'right' }, { title: 'Amount', width: 85, align: 'right' }];
    else if (kind.table === 'hours') columns = [{ title: 'Description', width: width - 230, align: 'left' }, { title: 'Hours', width: 60, align: 'right' }, { title: 'Rate', width: 85, align: 'right' }, { title: 'Amount', width: 85, align: 'right' }];
    else if (kind.table === 'packing') columns = [{ title: 'SKU', width: 110, align: 'left' }, { title: 'Description', width: width - 190, align: 'left' }, { title: 'Quantity', width: 80, align: 'right' }];
    else columns = [{ title: 'Date', width: 75, align: 'left' }, { title: 'Category', width: 100, align: 'left' }, { title: 'Description', width: width - 265, align: 'left' }, { title: 'Amount', width: 90, align: 'right' }];

    const money = kind.table !== 'packing';
    const discount = money ? percentOf(subtotal, discountRate) : 0n;
    const tax = money ? percentOf(subtotal - discount, taxRate) : 0n;
    const total = subtotal - discount + tax + shipping;
    const totals: [string, string, boolean][] = [];
    if (kind.table === 'packing') {
      totals.push([kind.total, formatDec(quantityTotal), true]);
    } else {
      if (kind.table === 'expense' && (categories.size > 1 || !categories.has(''))) {
        for (const [category, amount] of categories) totals.push([category || 'Uncategorised', amountText(amount), false]);
      }
      const extras = discount !== 0n || tax !== 0n || shipping !== 0n || discountRate.units !== 0n || taxRate.units !== 0n;
      if (extras) totals.push(['Subtotal', amountText(subtotal), false]);
      if (discountRate.units !== 0n) totals.push([`Discount (${formatDec(discountRate)}%)`, amountText(-discount), false]);
      if (taxRate.units !== 0n) totals.push([`${taxLabel} (${formatDec(taxRate)}%)`, amountText(tax), false]);
      if (shipping !== 0n) totals.push(['Shipping', amountText(shipping), false]);
      totals.push([currency ? `${kind.total} (${currency})` : kind.total, amountText(total), true]);
    }
    // A receipt records money received, and a credit note's lines are already credits.
    if (args.kind === 'receipt' && total <= 0n) throw new ToolError(`The total paid is ${amountText(total)}: a receipt records money received, so the total must be above 0; for a refund, make a credit note instead`);
    if (args.kind === 'credit' && total < 0n) throw new ToolError(`The total credit is ${amountText(total)}: enter credited amounts as positive figures, since a credit note already credits them`);
    // Draw.
    doc.setTitle(`${title.charAt(0)}${title.slice(1).toLowerCase()}${number ? ` ${number}` : ''}`);

    const [pageWidth, pageHeight] = PAPER[args.pageSize as string]!;
    const margin = 50;
    const right = pageWidth - margin;
    const grey = rgb(0.4, 0.4, 0.4);
    let page: PDFPage = doc.addPage([pageWidth, pageHeight]);
    let y = pageHeight - margin;
    const draw = (text: string, x: number, baseline: number, font: PDFFont, size: number, color = rgb(0, 0, 0)) => {
      if (text !== '') page.drawText(text, { x, y: baseline, font, size, color });
    };
    const drawRight = (text: string, edge: number, baseline: number, font: PDFFont, size: number, color = rgb(0, 0, 0)) =>
      draw(text, edge - font.widthOfTextAtSize(text, size), baseline, font, size, color);

    // Heading: issuer on the left, title and document details on the right.
    drawRight(title, right, y - 20, fonts.bold, 20);
    let rightY = y - 44;
    const details: [string, string][] = [[kind.number, number], ['Date', date], [kind.due, dueDate], ['Reference', reference]];
    for (const [label, value] of details) {
      if (!value) continue;
      drawRight(`${label}: ${value}`, right, rightY, fonts.regular, 10);
      rightY -= 14;
    }
    const nextPage = () => {
      page = doc.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
    };
    let leftY = y - 12;
    const halfWidth = width / 2 - 10;
    // An address block taller than the page carries on at the top of the next one.
    let addressPages = 0;
    const address = (label: string, text: string, boldFirst: boolean) => {
      const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
      if (lines.length === 0) return;
      if (leftY - 27 < margin) { nextPage(); leftY = y - 12; addressPages++; }
      draw(label.toUpperCase(), margin, leftY, fonts.bold, 8, grey);
      leftY -= 14;
      lines.forEach((line, index) => {
        const font = boldFirst && index === 0 ? fonts.bold : fonts.regular;
        for (const part of wrapText(line, font, 10, halfWidth)) {
          if (leftY - 3 < margin) { nextPage(); leftY = y - 12; addressPages++; }
          draw(part, margin, leftY, font, 10);
          leftY -= 13;
        }
      });
      leftY -= 10;
    };
    address(kind.from, from, true);
    address(kind.to, to, true);
    y = (addressPages ? leftY : Math.min(leftY, rightY)) - 14;

    // Table.
    const fontSize = 10;
    const lineHeight = 13;
    const padding = 5;
    const header = () => {
      let x = margin;
      for (const column of columns) {
        if (column.align === 'right') drawRight(column.title, x + column.width, y - 10, fonts.bold, 9);
        else draw(column.title, x, y - 10, fonts.bold, 9);
        x += column.width;
      }
      y -= 16;
      page.drawLine({ start: { x: margin, y }, end: { x: right, y }, thickness: 1, color: rgb(0, 0, 0) });
      y -= padding;
    };
    if (y - 16 - padding - lineHeight - padding < margin) nextPage();
    header();
    // Lines of a row that fit on a page that starts with the table header.
    const linesPerPage = Math.floor((pageHeight - 2 * margin - 16 - 2 * padding) / lineHeight);
    for (const row of rows) {
      const cells = row.map((cell, index) => wrapText(cell, fonts.regular, fontSize, columns[index]!.width - (columns[index]!.align === 'left' ? 8 : 0)));
      const count = Math.max(...cells.map((lines) => lines.length));
      // A row that fits on a page is kept together; a taller one is split across pages.
      const room = () => Math.floor((y - margin - padding) / lineHeight);
      if (room() < Math.min(count, linesPerPage)) { nextPage(); header(); }
      for (let start = 0; start < count;) {
        if (start > 0) { nextPage(); header(); }
        const end = Math.min(count, start + Math.max(1, room()));
        let x = margin;
        cells.forEach((lines, index) => {
          const column = columns[index]!;
          lines.slice(start, end).forEach((line, n) => {
            const baseline = y - 10 - n * lineHeight;
            if (column.align === 'right') drawRight(line, x + column.width, baseline, fonts.regular, fontSize);
            else draw(line, x, baseline, fonts.regular, fontSize);
          });
          x += column.width;
        });
        y -= (end - start) * lineHeight + padding;
        start = end;
      }
      page.drawLine({ start: { x: margin, y }, end: { x: right, y }, thickness: 0.5, color: rgb(0.8, 0.8, 0.8) });
      y -= padding;
    }

    // Totals, kept together on one page.
    if (y - (totals.length * 16 + 10) < margin) nextPage();
    y -= 6;
    for (const [label, value, strong] of totals) {
      const font = strong ? fonts.bold : fonts.regular;
      const size = strong ? 11 : 10;
      drawRight(label, right - 100, y - 11, font, size);
      drawRight(value, right, y - 11, font, size);
      y -= 16;
    }

    const notes = notesText.trim();
    if (notes) {
      const lines = wrapText(notes, fonts.regular, 10, width);
      y -= 14;
      if (y - 14 - Math.min(lines.length, 3) * lineHeight < margin) nextPage();
      draw('NOTES', margin, y - 8, fonts.bold, 8, grey);
      y -= 14;
      for (const line of lines) {
        if (y - lineHeight < margin) nextPage();
        draw(line, margin, y - 10, fonts.regular, 10);
        y -= lineHeight;
      }
    }


    // A page that comes loose can still be matched to its document.
    const sheets = doc.getPages();
    if (sheets.length > 1) {
      sheets.forEach((sheet, index) => {
        const footer = `${title}${number ? ` ${number}` : ''} · Page ${index + 1} of ${sheets.length}`;
        sheet.drawText(footer, { x: (pageWidth - fonts.regular.widthOfTextAtSize(footer, 8)) / 2, y: margin / 2, font: fonts.regular, size: 8, color: grey });
      });
    }

    const slug = number.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
    const fileKind = args.kind === 'hours' ? 'invoice' : args.kind === 'credit' ? 'credit-note' : args.kind === 'packing' ? 'packing-slip' : args.kind === 'purchase' ? 'purchase-order' : args.kind === 'expense' ? 'expense-report' : args.kind === 'work' ? 'work-order' : args.kind;
    const data = kind.table === 'packing'
      ? { kind: args.kind, number, items: dataItems, totalQuantity: formatDec(quantityTotal) }
      : {
        kind: args.kind, number, currency, items: dataItems,
        subtotal: plainAmount(subtotal), discount: plainAmount(discount), tax: plainAmount(tax), shipping: plainAmount(shipping), total: plainAmount(total),
        ...(kind.table === 'expense' ? { byCategory: Object.fromEntries([...categories].map(([name, amount]) => [name || 'Uncategorised', plainAmount(amount)])) } : {}),
      };
    const lineCount = `${rows.length} line${rows.length === 1 ? '' : 's'}`;
    const summary = kind.table === 'packing'
      ? `${title}: ${lineCount}, total quantity ${formatDec(quantityTotal)}`
      : `${title}: ${lineCount}, ${totals.map(([label, value]) => `${label} ${value}`).join(', ')}`;
    const result = await pdfResult(doc, `${fileKind}${slug ? `-${slug}` : ''}.pdf`, data, summary);
    const remarks = [...swapped].map(([sign, word]) => `The PDF fonts have no "${sign}" sign, so it is printed as ${word}.`);
    if (money && kind.table !== 'expense' && total === 0n) remarks.push(`The total is ${amountText(0n)}: check the quantities and prices.`);
    if (kind.table === 'expense' && typed && !order && dataItems.some((item) => item.category !== '')) {
      remarks.push('Columns were read as date, category, description, amount; if your lines are in another order, start with a line naming the columns, such as "date, description, category, amount".');
    }
    return remarks.length ? { ...result, note: remarks.join(' ') } : result;
  },
};
