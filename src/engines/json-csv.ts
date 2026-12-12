import { assertExactNumbers } from './json-number.ts';
import { ToolError, type Engine } from '../registry.ts';

/**
 * RFC 4180 parser: quoted fields, doubled quotes, newlines inside quotes. With skipBlankLines, a line with
 * nothing on it is not a record (a line holding only "" still is: one empty field).
 */
export function parseCsv(input: string, delimiter: string, options: { skipBlankLines?: boolean } = {}): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let wasQuoted = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (input[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (ch === '"' && field === '') { quoted = true; wasQuoted = true; }
    else if (ch === delimiter) { row.push(field); field = ''; wasQuoted = false; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      const blank = row.length === 0 && field === '' && !wasQuoted;
      if (!(blank && options.skipBlankLines)) { row.push(field); rows.push(row); }
      row = []; field = ''; wasQuoted = false;
    } else field += ch;
  }
  if (quoted) throw new ToolError('Invalid CSV: a quoted field is never closed');
  if (field !== '' || row.length > 0 || wasQuoted) { row.push(field); rows.push(row); }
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
  const keys = header.map((name) => (first.has(name) ? unique(name) : (first.add(name), name)));
  for (let i = header.length; i < width; i++) keys.push(unique(`column_${i + 1}`));
  return keys;
}

function cell(value: unknown, delimiter: string): string {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return text.includes('"') || text.includes(delimiter) || /[\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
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
    try { parsed = JSON.parse(input); } catch (error) { throw new ToolError(`Invalid JSON: ${(error as Error).message}`); }
    assertExactNumbers(input);
    if (!Array.isArray(parsed) || parsed.some((item) => !item || typeof item !== 'object' || Array.isArray(item))) {
      throw new ToolError('Expected a JSON array of objects');
    }
    const records = parsed as Record<string, unknown>[];
    const columns = [...new Set(records.flatMap((record) => Object.keys(record)))];
    const lines = [columns, ...records.map((record) => columns.map((column) => record[column]))];
    // A record whose only field is empty would be a blank line, which CSV readers skip: write it as "".
    const text = lines.map((line) => line.map((value) => cell(value, delimiter)).join(delimiter) || (columns.length ? '""' : '')).join('\n');
    return { text, data: { rows: records.length, columns } };
  },
};
