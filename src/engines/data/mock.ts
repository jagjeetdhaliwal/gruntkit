import { ToolError, type Engine } from '../../registry.ts';
import { writeCsv } from './csv.ts';
import { utcMs } from '../convert/time-core.ts';

/** Uniform integer in [0, n), by rejection so no value is favoured. */
function randomBelow(n: number): number {
  if (n <= 1) return 0;
  const limit = Math.floor(0x1_0000_0000 / n) * n;
  const buffer = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buffer);
    if (buffer[0]! < limit) return buffer[0]! % n;
  }
}

/** Uniform float in [0, 1) with 53 random bits. */
function randomUnit(): number {
  const buffer = new Uint32Array(2);
  crypto.getRandomValues(buffer);
  return ((buffer[0]! >>> 5) * 0x400_0000 + (buffer[1]! >>> 6)) / 0x20_0000_0000_0000;
}

const pick = <T>(list: readonly T[]): T => list[randomBelow(list.length)]!;

const FIRST = ['Ada', 'Alan', 'Amara', 'Ben', 'Carmen', 'Chen', 'Dana', 'Diego', 'Elena', 'Emeka', 'Fatima', 'Grace', 'Hana', 'Ivan', 'Jamal', 'Julia', 'Kenji', 'Lena', 'Liam', 'Maya', 'Noah', 'Olga', 'Omar', 'Priya', 'Quinn', 'Rosa', 'Sam', 'Tara', 'Victor', 'Zoe'];
const LAST = ['Adams', 'Baker', 'Chen', 'Diaz', 'Evans', 'Fischer', 'Garcia', 'Haddad', 'Ito', 'Jones', 'Kim', 'Lopez', 'Miller', 'Nguyen', 'Okafor', 'Patel', 'Quint', 'Rossi', 'Silva', 'Tanaka', 'Usman', 'Volkov', 'Walker', 'Xu', 'Young', 'Zhang'];
const WORDS = ['lorem', 'ipsum', 'dolor', 'sit', 'amet', 'consectetur', 'adipiscing', 'elit', 'sed', 'do', 'eiusmod', 'tempor', 'incididunt', 'ut', 'labore', 'et', 'dolore', 'magna', 'aliqua', 'enim', 'ad', 'minim', 'veniam', 'quis', 'nostrud', 'exercitation', 'ullamco', 'laboris', 'nisi', 'aliquip', 'ex', 'ea', 'commodo', 'consequat'];
// Domains reserved for documentation by RFC 2606, so no generated address is real.
const DOMAINS = ['example.com', 'example.org', 'example.net'];

// Made-up street and town names for fictional addresses.
const STREETS = ['Maple', 'Oak', 'Cedar', 'Willow', 'Juniper', 'Larkspur', 'Hollow Pine', 'Brightwater', 'Quarry', 'Orchard', 'Kestrel', 'Lantern', 'Mill', 'Foxglove', 'Harbour', 'Saltmarsh', 'Copperleaf', 'Tinker'];
const STREET_KINDS = ['Street', 'Avenue', 'Road', 'Lane', 'Drive', 'Court', 'Way', 'Place'];
const TOWNS = ['Ashvale', 'Brindlemoor', 'Cobbleford', 'Dunmarrow', 'Elderwick', 'Fernhollow', 'Glimmerton', 'Hazelby', 'Ivybridge Falls', 'Juniper Bay', 'Kettlewood', 'Larkhaven', 'Millbrook Crossing', 'Northwold', 'Oakhurst Vale', 'Pebblecombe'];
const AREA_CODES = ['201', '212', '305', '312', '404', '415', '503', '512', '602', '617', '702', '720', '808', '917'];

type Value = string | number | boolean;
type Generator = (row: number) => Value;

function integerArg(text: string | undefined, fallback: number, what: string): number {
  if (text === undefined) return fallback;
  if (!/^-?\d+$/.test(text) || !Number.isSafeInteger(Number(text))) throw new ToolError(`${what} must be a whole number, got "${text}"`);
  return Number(text);
}

function numberArg(text: string | undefined, fallback: number, what: string): number {
  if (text === undefined) return fallback;
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(text)) throw new ToolError(`${what} must be a number, got "${text}"`);
  return Number(text);
}

function dayArg(text: string | undefined, fallback: string, what: string): number {
  const value = text ?? fallback;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const ms = match ? utcMs({ year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) }) : NaN;
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== value) throw new ToolError(`${what} must be a real date written YYYY-MM-DD, got "${value}"`);
  return ms;
}

const DAY = 86_400_000;

const types: Record<string, (args: string[], field: string) => Generator> = {
  'id': ([start], field) => {
    const first = integerArg(start, 1, `${field}: id start`);
    return (row) => first + row;
  },
  'uuid': () => () => crypto.randomUUID(),
  'first-name': () => () => pick(FIRST),
  'last-name': () => () => pick(LAST),
  'full-name': () => () => `${pick(FIRST)} ${pick(LAST)}`,
  'email': () => () => `${pick(FIRST)}.${pick(LAST)}${randomBelow(1000)}@${pick(DOMAINS)}`.toLowerCase(),
  'username': () => () => `${pick(FIRST)}${pick(LAST)}${randomBelow(1000)}`.toLowerCase(),
  'int': ([lo, hi], field) => {
    const min = integerArg(lo, 0, `${field}: int min`), max = integerArg(hi, 1000, `${field}: int max`);
    if (min > max) throw new ToolError(`${field}: int min is greater than max`);
    if (max - min >= 0x1_0000_0000) throw new ToolError(`${field}: int range is wider than 2^32`);
    return () => min + randomBelow(max - min + 1);
  },
  'float': ([lo, hi, places], field) => {
    const min = numberArg(lo, 0, `${field}: float min`), max = numberArg(hi, 1, `${field}: float max`);
    const decimals = integerArg(places, 2, `${field}: float decimals`);
    if (min > max) throw new ToolError(`${field}: float min is greater than max`);
    if (decimals < 0 || decimals > 10) throw new ToolError(`${field}: float decimals must be 0 to 10`);
    return () => Number((min + randomUnit() * (max - min)).toFixed(decimals));
  },
  'boolean': () => () => randomBelow(2) === 1,
  'date': ([from, to], field) => {
    const start = dayArg(from, '2000-01-01', `${field}: date from`), end = dayArg(to, '2030-12-31', `${field}: date to`);
    if (start > end) throw new ToolError(`${field}: date from is after to`);
    return () => new Date(start + randomBelow((end - start) / DAY + 1) * DAY).toISOString().slice(0, 10);
  },
  'datetime': ([from, to], field) => {
    const start = dayArg(from, '2000-01-01', `${field}: datetime from`), end = dayArg(to, '2030-12-31', `${field}: datetime to`);
    if (start > end) throw new ToolError(`${field}: datetime from is after to`);
    const days = (end - start) / DAY + 1;
    return () => new Date(start + randomBelow(days) * DAY + randomBelow(86_400) * 1000).toISOString().replace('.000Z', 'Z');
  },
  'street': () => () => `${1 + randomBelow(9899)} ${pick(STREETS)} ${pick(STREET_KINDS)}`,
  'city': () => () => pick(TOWNS),
  'zip': () => () => String(randomBelow(100_000)).padStart(5, '0'),
  // 555-0100 to 555-0199 is set aside in the North American plan for fiction, so no number rings anyone.
  'phone': () => () => `(${pick(AREA_CODES)}) 555-01${String(randomBelow(100)).padStart(2, '0')}`,
  'word': () => () => pick(WORDS),
  'sentence': () => () => {
    const words = Array.from({ length: 6 + randomBelow(7) }, () => pick(WORDS)).join(' ');
    return `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;
  },
  'enum': (options, field) => {
    if (options.length === 0) throw new ToolError(`${field}: enum needs options, for example enum(red,green,blue)`);
    return () => pick(options);
  },
};

const TYPE_HELP = 'id(start), uuid, first-name, last-name, full-name, email, username, street, city, zip, phone, int(min,max), float(min,max,decimals), boolean, date(from,to), datetime(from,to), word, sentence, enum(a,b,c)';

/** Split at any of `separators`, except inside a quoted argument (one starting with " after "(", "," or the start). */
function splitOutside(text: string, separators: string): string[] {
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"' && /(^|[(,;\n])[ \t]*$/.test(text.slice(start, i))) {
      // Skip to the closing quote; "" is a quote mark inside.
      for (i++; i < text.length; i++) if (text[i] === '"' && text[++i] !== '"') { i--; break; }
    } else if (separators.includes(text[i]!)) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

/** One argument: bare (taken as written), or in double quotes, so it may hold , ; and ), with "" for a quote mark. */
function argument(raw: string, field: string): string {
  const arg = raw.trim();
  if (!arg.startsWith('"')) return arg;
  const match = /^"((?:[^"]|"")*)"$/.exec(arg);
  if (!match) throw new ToolError(`${field}: cannot read the option ${arg}; a quoted option ends at its closing quote, as in enum(free,"team, big"), and a quote mark inside it is written ""`);
  return match[1]!.replaceAll('""', '"');
}

function parseFields(spec: string): { name: string; make: Generator }[] {
  const lines = splitOutside(spec, '\n;').map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) throw new ToolError('fields is empty; give lines such as "id:id" and "name:full-name"');
  const fields = lines.map((line) => {
    const match = /^([^:]+):\s*([a-z-]+)\s*(?:\((.*)\))?$/s.exec(line);
    if (!match) throw new ToolError(`Cannot read field "${line}"; write name:type or name:type(args). Types: ${TYPE_HELP}`);
    const name = match[1]!.trim();
    const type = types[match[2]!];
    if (!type || !Object.hasOwn(types, match[2]!)) throw new ToolError(`${name}: unknown type "${match[2]}". Types: ${TYPE_HELP}`);
    const args = match[3] === undefined || match[3].trim() === '' ? [] : splitOutside(match[3], ',').map((arg) => argument(arg, name));
    return { name, make: type(args, name) };
  });
  const repeated = fields.find((field, i) => fields.findIndex((other) => other.name === field.name) < i);
  if (repeated) throw new ToolError(`Field name "${repeated.name}" is used twice`);
  return fields;
}

export const mockData: Engine = {
  id: 'mock-data',
  params: {
    fields: {
      type: 'text', default: 'id:id\nname:full-name\nemail:email',
      description: `One field per line (or separated by ";") as name:type. Types: ${TYPE_HELP}. Arguments in brackets are optional; dates are YYYY-MM-DD and ranges are inclusive. An enum option holding a comma, ";" or ")" goes in double quotes, as in enum(free,"team, big"), with "" for a quote mark inside.`,
    },
    count: { type: 'number', description: 'Number of records, 1 to 1000.', default: 10 },
    format: { type: 'enum', values: ['json', 'csv'], description: 'Output format: a JSON array of objects, or CSV with a header row.', default: 'json' },
  },
  run({ fields: spec, count, format }) {
    if (!Number.isInteger(count) || count < 1 || count > 1000) throw new ToolError('count must be a whole number from 1 to 1000');
    const fields = parseFields(spec);
    const rows = Array.from({ length: count }, (_, row) => fields.map((field) => field.make(row)));
    const records = rows.map((row) => Object.fromEntries(row.map((value, i) => [fields[i]!.name, value])));
    const text = format === 'csv'
      ? writeCsv([fields.map((field) => field.name), ...rows.map((row) => row.map(String))], ',')
      : JSON.stringify(records, null, 2);
    return { text, data: { count, fields: fields.map((field) => field.name), records } };
  },
};
