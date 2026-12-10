import { assertExactNumbers } from './json-number.ts';
import { ToolError, type Engine } from '../registry.ts';

/** RFC 4180 parser: quoted fields, doubled quotes, newlines inside quotes. */
export function parseCsv(input: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (input[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === delimiter) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (quoted) throw new ToolError('Invalid CSV: a quoted field is never closed');
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
  return rows;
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
      const [header, ...rows] = parseCsv(input, delimiter);
      if (!header) throw new ToolError('The CSV is empty');
      const records = rows.map((row) => Object.fromEntries(header.map((name, i) => [name, row[i] ?? ''])));
      return { text: JSON.stringify(records, null, 2), data: { rows: records.length, columns: header } };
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
    const text = lines.map((line) => line.map((value) => cell(value, delimiter)).join(delimiter)).join('\n');
    return { text, data: { rows: records.length, columns } };
  },
};
