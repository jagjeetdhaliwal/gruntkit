import { assertExactNumbers } from './json-number.ts';
import { ToolError, type Engine } from '../registry.ts';
import { describeJsonError } from './data/json-tools.ts';

/**
 * RFC 4180 parser: quoted fields, doubled quotes, newlines inside quotes. With skipBlankLines, a line with
 * nothing on it is not a record (a line holding only "" still is: one empty field). Given `lines`, it gets
 * the line each returned row starts on.
 */
export function parseCsv(input: string, delimiter: string, options: { skipBlankLines?: boolean; lines?: number[] } = {}): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let wasQuoted = false;
  let line = 1, start = 1, opened = 1;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (quoted) {
      if (ch === '\n' || (ch === '\r' && input[i + 1] !== '\n')) line++;
      if (ch !== '"') field += ch;
      else if (input[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (ch === '"' && field === '') { quoted = true; wasQuoted = true; opened = line; }
    else if (ch === delimiter) { row.push(field); field = ''; wasQuoted = false; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      const blank = row.length === 0 && field === '' && !wasQuoted;
      if (!(blank && options.skipBlankLines)) { row.push(field); rows.push(row); options.lines?.push(start); }
      row = []; field = ''; wasQuoted = false;
      start = ++line;
    } else field += ch;
  }
  if (quoted) throw new ToolError(`Invalid CSV: the quoted field that starts on line ${opened} is never closed; look for a stray or missing " there`);
  if (field !== '' || row.length > 0 || wasQuoted) { row.push(field); rows.push(row); options.lines?.push(start); }
  return rows;
}

/**
 * Header names made unique and complete: a repeated name gets _2, _3 (a, a, a becomes a, a_2, a_3), and
 * fields beyond the header, in any row, get the names column_N by position.
 */
export function csvKeys(header: string[], width: number): string[] {
  // Names as written are kept first, so a generated a_2 never displaces a column the file itself calls a_2.
  const used = new Set(header);
  const first = new Set<string>();
  const unique = (name: string): string => {
    let candidate = name;
    for (let n = 2; used.has(candidate); n++) candidate = `${name}_${n}`;
    used.add(candidate);
    return candidate;
  };
  // An empty header cell is named by its position, like a field beyond the header.
  const keys = header.map((name, i) => (name === '' ? unique(`column_${i + 1}`) : first.has(name) ? unique(name) : (first.add(name), name)));
  for (let i = header.length; i < width; i++) keys.push(unique(`column_${i + 1}`));
  return keys;
}

function cell(value: unknown, delimiter: string): string {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return text.includes('"') || text.includes(delimiter) || /[\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const kind = (value: unknown): string => (value === null ? 'null' : Array.isArray(value) ? 'an array' : typeof value === 'object' ? 'an object' : `a ${typeof value}`);

/** Nested objects become dotted columns (user.name); arrays and empty objects stay as JSON text in one cell. */
function flattenRecord(record: Record<string, unknown>, row: number): Map<string, unknown> {
  const out = new Map<string, unknown>();
  const stack: [string, unknown][] = Object.entries(record).reverse();
  while (stack.length) {
    const [name, value] = stack.pop()!;
    if (isRecord(value) && Object.keys(value).length > 0) {
      for (const [key, inner] of Object.entries(value).reverse()) stack.push([`${name}.${key}`, inner]);
      continue;
    }
    if (out.has(name)) throw new ToolError(`Record ${row} has two fields that both become the column "${name}" (a key with a dot and a nested object); rename one`);
    out.set(name, value);
  }
  return out;
}

/** The rows to write: an array of objects, one object, or the array of objects held by the only such field of an object. */
function findRecords(parsed: unknown): { records: Record<string, unknown>[]; from?: string } {
  if (Array.isArray(parsed)) {
    const bad = parsed.findIndex((item) => !isRecord(item));
    if (bad >= 0) throw new ToolError(`Expected a JSON array of objects, but item ${bad + 1} is ${kind(parsed[bad])}`);
    return { records: parsed as Record<string, unknown>[] };
  }
  if (!isRecord(parsed)) throw new ToolError(`Expected a JSON array of objects, but found ${kind(parsed)}`);
  const lists = Object.entries(parsed).filter(([, value]) => Array.isArray(value) && value.length > 0 && value.every(isRecord));
  if (lists.length === 1) return { records: lists[0]![1] as Record<string, unknown>[], from: lists[0]![0] };
  if (lists.length > 1) throw new ToolError(`Expected a JSON array of objects, but found an object with several: ${lists.map(([name]) => JSON.stringify(name)).join(', ')}; paste just the one you want`);
  return { records: [parsed] };
}

export const jsonCsv: Engine = {
  id: 'json-csv',
  params: {
    input: { type: 'text', description: 'The CSV or JSON to convert.', required: true },
    direction: { type: 'enum', values: ['csv-to-json', 'json-to-csv'], description: 'Conversion direction.', required: true },
    delimiter: { type: 'string', description: 'Field separator, one character.', default: ',' },
  },
  run({ input, direction, delimiter }) {
    if (delimiter === '\\t') delimiter = '\t';
    if (delimiter.length !== 1) throw new ToolError('delimiter must be exactly one character (use \\t for tab)');

    if (direction === 'csv-to-json') {
      const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
      const [header, ...rows] = parseCsv(text, delimiter, { skipBlankLines: true });
      if (!header) throw new ToolError('The CSV is empty');
      let width = header.length;
      for (const row of rows) width = Math.max(width, row.length);
      const columns = csvKeys(header, width);
      const records = rows.map((row) => Object.fromEntries(columns.map((name, i) => [name, row[i] ?? ''])));
      const renamed = columns.flatMap((name, i) => (name === header[i] ? [] : [{ column: i + 1, header: header[i] ?? null, key: name }]));
      return { text: JSON.stringify(records, null, 2), data: { rows: records.length, columns, ...(renamed.length ? { renamed } : {}) } };
    }

    let parsed: unknown;
    try { parsed = JSON.parse(input); } catch (error) { throw new ToolError(`Invalid JSON: ${describeJsonError(input) ?? (error as Error).message}`); }
    assertExactNumbers(input);
    const { records, from } = findRecords(parsed);
    const flat = records.map((record, r) => flattenRecord(record, r + 1));
    const columns = [...new Set(flat.flatMap((record) => [...record.keys()]))];
    const lines = [columns, ...flat.map((record) => columns.map((column) => record.get(column)))];
    // A record whose only field is empty would be a blank line, which CSV readers skip: write it as "".
    const text = lines.map((line) => line.map((value) => cell(value, delimiter)).join(delimiter) || (columns.length ? '""' : '')).join('\n');
    const note = from !== undefined ? `Wrote the ${records.length} record${records.length === 1 ? '' : 's'} in the "${from}" field.` : undefined;
    return { text, data: { rows: records.length, columns, ...(from !== undefined ? { from } : {}) }, ...(note ? { note } : {}) };
  },
};
