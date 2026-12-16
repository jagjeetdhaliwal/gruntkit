import { ToolError, type Engine, type Param } from '../../registry.ts';
import { parseCsv } from '../json-csv.ts';
import { maxOf, minOf } from '../extremes.ts';
import { displayWidth } from '../text/shared.ts';
import { detect } from '../files/detect.ts';

// Shared CSV helpers. Row numbers in messages count the header as row 1.

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const SEPARATOR_NAMES: Record<string, string> = { ',': 'comma', ';': 'semicolon', '\t': 'tab', '|': 'bar' };
const separatorName = (sep: string) => SEPARATOR_NAMES[sep] ?? `"${sep}"`;

/**
 * When every row came out as one column, the separator the text probably uses instead: the one of comma,
 * semicolon, tab and bar found most often (outside quotes) on the first line. Undefined when nothing better fits.
 */
export function likelySeparator(text: string, rows: readonly (readonly string[])[], used: string): string | undefined {
  if (rows.length === 0 || rows.some((row) => row.length > 1)) return undefined;
  const line = (text.split(/\r?\n|\r/).find((l) => l.trim() !== '') ?? '').replace(/"(?:[^"]|"")*"/g, '');
  let best: string | undefined, most = 0;
  for (const candidate of [',', ';', '\t', '|']) {
    const count = line.split(candidate).length - 1;
    if (candidate !== used && count > most) { most = count; best = candidate; }
  }
  return best;
}

/** Pick the separator that splits the first line into the most fields, ignoring quoted text. */
export function detectDelimiter(source: string): string {
  const line = source.split(/\r?\n/).find((l) => l.trim() !== '') ?? '';
  const bare = line.replace(/"(?:[^"]|"")*"/g, '');
  let best = ',';
  let most = 0;
  for (const candidate of [',', ';', '\t', '|']) {
    const count = bare.split(candidate).length - 1;
    if (count > most) { most = count; best = candidate; }
  }
  return best;
}

/** The separator to read `text` with: "auto" (or empty) picks the most frequent of comma, semicolon, tab and bar on the first line. */
export function pickDelimiter(value: string, text: string, name = 'delimiter'): string {
  return value === 'auto' || value === '' ? detectDelimiter(stripBom(text)) : resolveDelimiter(value, name);
}

/** A sentence for a table read as one column, naming the separator the text seems to use; '' when that is not the case. */
export function oneColumnWarning(text: string, rows: readonly (readonly string[])[], used: string, label = 'The CSV'): string {
  const guess = likelySeparator(text, rows, used);
  return guess === undefined ? '' : `${label} has no ${separatorName(used)}, so every row is one column; it looks ${separatorName(guess)}-separated (set the delimiter to ${guess === '\t' ? '\\t' : guess}, or auto).`;
}

/** CSV bytes as text: UTF-8 (a byte order mark is noted and dropped), else Windows-1252 when the bytes are not valid UTF-8. */
export function decodeCsvBytes(bytes: Uint8Array): { text: string; bom: boolean; encoding: 'utf-8' | 'windows-1252' } {
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  try {
    return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bom ? bytes.subarray(3) : bytes), bom, encoding: 'utf-8' };
  } catch {
    // Older Excel and Windows tools save CSV in the Windows code page: every byte is one character there.
    return { text: new TextDecoder('windows-1252').decode(bytes), bom: false, encoding: 'windows-1252' };
  }
}

/** The note for a file read as Windows-1252. */
export const windows1252Note = (name: string) => `${name} is not UTF-8, so it was read as Windows-1252 (Western European), as older Excel saves CSV; check that accented letters look right.`;

/** What a file that is not text is, in words a person knows ("an Excel workbook"), from its first bytes; undefined for text. */
export function binaryKind(bytes: Uint8Array): string | undefined {
  // UTF-16 text starts with a byte order mark and is still text.
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) return undefined;
  const { detected: found, text } = detect(bytes);
  if (text) return undefined;
  if (found) {
    if (found.mime === 'application/x-ole-storage') return 'an Excel 97-2003 workbook or another legacy Office file';
    if (found.mime === 'application/zip') return 'a ZIP archive (as .xlsx and .ods workbooks are)';
    return /^[aeiou]/i.test(found.label) ? `an ${found.label}` : `a ${found.label}`;
  }
  // Not UTF-8 and no known signature: Windows-1252 text has no control bytes other than tab, line breaks and form feed.
  const sample = bytes.subarray(0, 1 << 16);
  return sample.some((b) => (b < 0x20 && b !== 9 && b !== 10 && b !== 12 && b !== 13 && b !== 0x1a) || b === 0x7f) ? 'binary data, not text' : undefined;
}

/** A CSV file's text, refusing files that are not text (naming what they are); notes a Windows-1252 file. */
export function csvFileText(file: { name: string; bytes: Uint8Array }, hint = ''): { text: string; bom: boolean; note: string } {
  const kind = binaryKind(file.bytes);
  if (kind) throw new ToolError(`${file.name} is ${kind}, not CSV text${hint ? `; ${hint}` : ''}`);
  const { text, bom, encoding } = decodeCsvBytes(file.bytes);
  return { text, bom, note: encoding === 'windows-1252' ? windows1252Note(file.name) : '' };
}

/** 1,234 or 1,234.50: commas group thousands, a dot marks decimals. */
const GROUPED_THOUSANDS = /^[+-]?\d{1,3}(,\d{3})+(\.\d*)?$/;
/** 1,5 or 1.234,5: a comma marks decimals and dots group thousands, as in a semicolon-separated export. */
const DECIMAL_COMMA = /^[+-]?(\d+|\d{1,3}(\.\d{3})+),\d+$/;
const PLAIN_DECIMAL = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

/** A number written for people (1,234.50, or 1.234,5 with `decimalComma`) as plain digits; undefined when it is not one. */
export function numberText(value: string, decimalComma: boolean): string | undefined {
  if (PLAIN_DECIMAL.test(value)) return value;
  if (!decimalComma && GROUPED_THOUSANDS.test(value)) return value.replaceAll(',', '');
  if (decimalComma && DECIMAL_COMMA.test(value)) return value.replaceAll('.', '').replace(',', '.');
  return undefined;
}

/**
 * Whether a column's numbers use a decimal comma: always in a semicolon-separated file, otherwise when some value
 * can only be read that way (1,5 or 1.234,50) and none only the other way (1,234.50).
 */
export function decimalCommaIn(values: readonly string[], sep: string): boolean {
  if (sep === ';') return true;
  const bare = values.map((v) => v.trim().replace(/^[^\d+-]+|[^\d]+$/g, '').replace(/[\s  ]/g, ''));
  return bare.some((v) => DECIMAL_COMMA.test(v) && !GROUPED_THOUSANDS.test(v)) && !bare.some((v) => GROUPED_THOUSANDS.test(v) && !DECIMAL_COMMA.test(v));
}

const CURRENCY = /^[$€£¥₹₽₩₪₺¢]|[$€£¥₹₽₩₪₺¢]$|^(USD|EUR|GBP|CHF|JPY|CAD|AUD|SEK|NOK|DKK|PLN|CZK|INR|CNY)\s|\s(USD|EUR|GBP|CHF|JPY|CAD|AUD|SEK|NOK|DKK|PLN|CZK|INR|CNY)$/;

/**
 * A cell as people write amounts: grouping separators, a currency symbol or code before or after, a trailing
 * percent sign, spaces grouping thousands (1 234,50). `percent` is set for 15%, whose value is then 15.
 */
export function readAmount(cell: string, decimalComma: boolean): { value: number; percent: boolean; currency: boolean } | undefined {
  let text = cell.trim();
  const percent = text.endsWith('%');
  if (percent) text = text.slice(0, -1).trim();
  let currency = false;
  for (let i = 0; i < 2 && CURRENCY.test(text); i++) { text = text.replace(CURRENCY, '').trim(); currency = true; }
  // A sign written before the currency symbol: -$5.
  if (/^[+-]\s*[$€£¥₹₽₩₪₺¢]/.test(text)) { text = text[0] + text.slice(1).replace(/^\s*[$€£¥₹₽₩₪₺¢]\s*/, ''); currency = true; }
  if (/^[+-]?\d{1,3}([   ]\d{3})+([.,]\d+)?$/.test(text)) text = text.replace(/[   ]/g, '');
  const plain = numberText(text, decimalComma);
  if (plain === undefined) return undefined;
  const value = Number(plain);
  return Number.isFinite(value) ? { value, percent, currency } : undefined;
}

/** Rows as a plain text table, padded by display width so CJK text and emoji line up. */
function alignedTable(rows: string[][], right: boolean[]): string {
  const widths = rows[0]!.map((_, c) => maxOf(rows.map((row) => displayWidth(row[c]!))));
  const line = (row: string[]) => row.map((cell, c) => {
    const pad = ' '.repeat(widths[c]! - displayWidth(cell));
    return right[c] ? pad + cell : cell + pad;
  }).join('  ').trimEnd();
  return [line(rows[0]!), widths.map((w) => '-'.repeat(w)).join('  '), ...rows.slice(1).map(line)].join('\n');
}

export function resolveDelimiter(value: string, name = 'delimiter'): string {
  if (value === '\\t' || value === 'tab') return '\t';
  if (value.length !== 1) throw new ToolError(`${name} must be exactly one character (use \\t for tab)`);
  if (value === '"' || value === '\n' || value === '\r') throw new ToolError(`${name} cannot be a double quote or a line break`);
  return value;
}

/** Quote a field per RFC 4180 when it holds the delimiter, a quote or a line break. */
export function csvCell(text: string, delimiter: string, quoteAll = false): string {
  return quoteAll || text.includes('"') || text.includes(delimiter) || /[\r\n]/.test(text)
    ? `"${text.replaceAll('"', '""')}"`
    : text;
}

export function writeCsv(rows: readonly (readonly string[])[], delimiter: string, quoteAll = false): string {
  const lines = rows.map((row) =>
    // A lone empty field would read back as a blank line, so it is always quoted.
    row.length === 1 && row[0] === '' ? '""' : row.map((value) => csvCell(value, delimiter, quoteAll)).join(delimiter));
  const last = rows.at(-1);
  // A final `""` with no line break after it is dropped by the parser.
  return lines.join('\n') + (last && last.length === 1 && last[0] === '' ? '\n' : '');
}

export const stripBom = (input: string) => (input.charCodeAt(0) === 0xfeff ? input.slice(1) : input);

const isBlankLine = (row: readonly string[], width: number) => width !== 1 && row.length === 1 && row[0] === '';

export interface Table { header: string[]; rows: string[][] }

/** Parse CSV with a header row. Blank lines are skipped; a row of the wrong width is an error. */
export function readTable(input: string, delimiter: string): Table {
  const all = parseCsv(stripBom(input), delimiter);
  const header = all[0];
  if (!header) throw new ToolError('The CSV is empty');
  const rows: string[][] = [];
  for (let i = 1; i < all.length; i++) {
    const row = all[i]!;
    if (isBlankLine(row, header.length)) continue;
    if (row.length !== header.length) {
      throw new ToolError(`Row ${i + 1} has ${row.length} fields but the header has ${header.length}; fix the row or the delimiter (csv-validator lists every such row)`);
    }
    rows.push(row);
  }
  return { header, rows };
}

export function columnIndex(header: readonly string[], name: string): number {
  let matches = header.flatMap((column, i) => (column === name ? [i] : []));
  if (matches.length === 0) matches = header.flatMap((column, i) => (column.trim() === name.trim() ? [i] : []));
  if (matches.length === 0) {
    // A header read as one column usually means the wrong separator: say which one the text seems to use.
    const guess = header.length === 1 ? likelySeparator(header[0]!, [header], '') : undefined;
    const hint = guess === undefined ? '' : `; the header was read as one column and looks ${separatorName(guess)}-separated, so set the delimiter to ${guess === '\t' ? '\\t' : guess} (or auto)`;
    throw new ToolError(`No column named "${name}" (columns: ${header.map((column) => `"${column}"`).join(', ')})${hint}`);
  }
  if (matches.length > 1) throw new ToolError(`Column name "${name}" appears ${matches.length} times in the header; rename the duplicates first`);
  return matches[0]!;
}

/** A comma-separated list of column names; a name holding a comma can be double-quoted. */
export function columnList(header: readonly string[], list: string): number[] {
  const names = parseCsv(list, ',')[0] ?? [];
  const indexes = names.map((name) => columnIndex(header, name));
  if (new Set(indexes).size !== indexes.length) throw new ToolError('A column is listed more than once');
  return indexes;
}

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
const INTEGER = /^[+-]?\d+$/;
/** 1,234 or 1,234.50: commas grouping thousands, a dot for decimals. */
const GROUPED = /^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/;

/** A cell as plain number text: grouping commas (1,234.50) are dropped, except in a ;-separated file, where the comma is the decimal mark. */
const plainNumber = (value: string, sep: string): string => {
  const text = value.trim();
  return sep !== ';' && GROUPED.test(text) ? text.replaceAll(',', '') : text;
};

function cellNumber(value: string, sep = ','): number | undefined {
  const text = plainNumber(value, sep);
  if (!NUMBER.test(text)) return undefined;
  const n = Number(text);
  return Number.isFinite(n) ? n : undefined;
}

/** Round to 12 significant digits, which hides binary floating-point noise. */
export const round12 = (n: number) => Number(n.toPrecision(12));

const inputParam: Param = { type: 'text', description: 'The CSV text; the first row is the header.', required: true };
const delimiterParam: Param = { type: 'string', description: 'Field separator, one character (use \\t for tab).', default: ',' };
// What exported data and pandas commonly write for "no value".
const MISSING_MARKERS = 'NA, N/A, #N/A, null, None, NaN, nil, -';

// ---------------------------------------------------------------- convert

export const csvConvert: Engine = {
  id: 'csv-convert',
  params: {
    input: { type: 'text', description: 'The delimited text to convert.', required: true },
    delimiter: { type: 'string', description: 'Field separator of the input, one character (use \\t for tab).', default: ',' },
    outputDelimiter: { type: 'string', description: 'Field separator of the output, one character (use \\t for tab). Empty keeps the input separator.', default: '' },
    quoting: { type: 'enum', values: ['rfc4180', 'none'], description: 'How the input is read: rfc4180 honours double-quoted fields; none treats quotes as ordinary characters and splits on every separator and line break.', default: 'rfc4180' },
    quoteAll: { type: 'boolean', description: 'Quote every output field, not only the ones that need it.', default: false },
  },
  run({ input, delimiter, outputDelimiter, quoting, quoteAll }) {
    const from = resolveDelimiter(delimiter);
    const to = outputDelimiter === '' ? from : resolveDelimiter(outputDelimiter, 'outputDelimiter');
    const text = stripBom(input);
    let rows: string[][];
    if (quoting === 'none') {
      const lines = text.split(/\r\n|\r|\n/);
      if (lines.at(-1) === '') lines.pop();
      rows = lines.map((line) => line.split(from));
    } else rows = parseCsv(text, from);
    if (rows.length === 0) throw new ToolError('The input is empty');
    // Rows are data rows, the header left out, as in the other CSV tools.
    const data = { rows: rows.length - 1, columns: rows[0]!.length };
    const guess = likelySeparator(text, rows, from);
    if (guess === undefined) return { text: writeCsv(rows, to, quoteAll), data };
    const note = `No ${separatorName(from)} found, so every row is one column; the text looks ${separatorName(guess)}-separated (set the input separator to ${guess === '\t' ? '\\t' : guess}).`;
    return { text: writeCsv(rows, to, quoteAll), data: { ...data, likelySeparator: guess }, note };
  },
};

// --------------------------------------------------------------- validate

interface Issue { severity: 'error' | 'warning'; message: string; row?: number; line?: number; column?: number }

const MAX_ISSUES = 100;

/** Find quoting that RFC 4180 does not allow, with line and column. */
function scanQuotes(input: string, delimiter: string): Issue[] {
  const issues: Issue[] = [];
  let line = 1, column = 0, quoted = false, fieldStart = true, afterQuote = false;
  let open = { line: 1, column: 1 };
  for (let i = 0; i < input.length && issues.length < MAX_ISSUES; i++) {
    const ch = input[i]!;
    column++;
    const newline = ch === '\n' || ch === '\r';
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') { i++; column++; }
        else { quoted = false; afterQuote = true; }
      }
    } else if (ch === delimiter || newline) {
      fieldStart = true; afterQuote = false;
    } else if (afterQuote) {
      // A quote that closes lines after it opened, with text after it, usually means a closing quote is missing where it opened.
      if (open.line < line) issues.push({ severity: 'error', ...open, message: `Line ${open.line}, column ${open.column}: the quote opened here is not closed until line ${line}, column ${column - 1}, and text follows it there; a closing quote is probably missing on line ${open.line}` });
      else issues.push({ severity: 'error', line, column, message: `Line ${line}, column ${column}: text after a closing quote; a quoted field must end at the separator` });
      afterQuote = false; fieldStart = false;
    } else if (ch === '"') {
      if (fieldStart) { quoted = true; open = { line, column }; }
      else issues.push({ severity: 'error', line, column, message: `Line ${line}, column ${column}: a quote inside an unquoted field; quote the whole field and double the inner quote` });
      fieldStart = false;
    } else fieldStart = false;
    if (newline) {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      line++; column = 0;
    }
  }
  if (quoted) issues.push({ severity: 'error', ...open, message: `Line ${open.line}, column ${open.column}: this quoted field is never closed` });
  return issues;
}

export const csvValidate: Engine = {
  id: 'csv-validate',
  params: { input: { type: 'text', description: 'The CSV text to check.', required: true }, delimiter: delimiterParam },
  run({ input, delimiter }) {
    const sep = resolveDelimiter(delimiter);
    const text = stripBom(input);
    const issues = scanQuotes(text, sep);
    let rowCount = 0, columns = 0;
    if (!issues.some((issue) => issue.message.endsWith('never closed'))) {
      // Every message names the line a record starts on, since a quoted field can span lines.
      const starts: number[] = [];
      const all = parseCsv(text, sep, { lines: starts });
      const header = all[0];
      if (!header) issues.push({ severity: 'error', message: 'The input is empty' });
      else {
        columns = header.length;
        const at = starts[0]!;
        header.forEach((name, i) => {
          if (name.trim() === '') issues.push({ severity: 'warning', row: 1, line: at, message: `Line ${at}: header column ${i + 1} has no name` });
          else if (header.indexOf(name) < i) issues.push({ severity: 'warning', row: 1, line: at, message: `Line ${at}: header name "${name}" is repeated in column ${i + 1}` });
        });
        for (let i = 1; i < all.length; i++) {
          const row = all[i]!;
          const line = starts[i]!;
          if (isBlankLine(row, columns)) issues.push({ severity: 'warning', row: i + 1, line, message: `Line ${line} is blank` });
          else {
            rowCount++;
            if (row.length !== columns) issues.push({ severity: 'error', row: i + 1, line, message: `Line ${line} has ${plural(row.length, 'field')}; the header has ${columns}` });
          }
        }
        const guess = likelySeparator(text, all, sep);
        if (guess !== undefined) issues.push({ severity: 'warning', line: at, message: `Only one column found; is the separator ${separatorName(guess)} (${guess === '\t' ? '\\t' : guess})? Set the delimiter to it` });
      }
    }
    // In file order: by line, then column.
    issues.sort((a, b) => (a.line ?? 0) - (b.line ?? 0) || (a.column ?? 0) - (b.column ?? 0));
    const errors = issues.filter((issue) => issue.severity === 'error').length;
    const warnings = issues.length - errors;
    const valid = errors === 0;
    const head = valid
      ? `valid: ${plural(rowCount, 'data row')}, ${plural(columns, 'column')}${warnings ? `, ${plural(warnings, 'warning')}` : ''}`
      : `invalid: ${plural(errors, 'error')}${warnings ? `, ${plural(warnings, 'warning')}` : ''}`;
    const shown = issues.slice(0, MAX_ISSUES).map((issue) => `${issue.severity}: ${issue.message}`);
    if (issues.length > MAX_ISSUES) shown.push(`(${issues.length - MAX_ISSUES} more not shown)`);
    return { text: [head, ...shown].join('\n'), data: { valid, rows: rowCount, columns, errors, warnings, issues: issues.slice(0, MAX_ISSUES) } };
  },
};

// ---------------------------------------------------------------- analyze

export const csvAnalyze: Engine = {
  id: 'csv-analyze',
  params: {
    input: inputParam,
    delimiter: delimiterParam,
    missing: { type: 'string', description: 'Values that count as missing besides empty cells, comma-separated and matched whatever their letter case; clear it to count only empty cells.', default: MISSING_MARKERS },
  },
  run({ input, delimiter, missing }) {
    const sep = resolveDelimiter(delimiter);
    const { header, rows } = readTable(input, sep);
    const markers = new Set(String(missing).split(',').map((value: string) => value.trim().toLowerCase()).filter(Boolean));
    // Markers found, with how often each was written that way, for the note.
    const found = new Map<string, number>();
    const isMissing = (value: string) => {
      if (value === '') return true;
      if (!markers.has(value.toLowerCase())) return false;
      found.set(value, (found.get(value) ?? 0) + 1);
      return true;
    };
    const seen = new Set<string>();
    let duplicateRows = 0;
    for (const row of rows) {
      const key = JSON.stringify(row);
      if (seen.has(key)) duplicateRows++;
      else seen.add(key);
    }
    const columns = header.map((name, c) => {
      const absent = rows.map((row) => isMissing(row[c]!.trim()));
      const values = rows.map((row) => row[c]!.trim()).filter((_, r) => !absent[r]);
      const missing = rows.length - values.length;
      const base = {
        name,
        missing,
        missingPercent: rows.length === 0 ? 0 : Number(((missing / rows.length) * 100).toFixed(2)),
        distinct: new Set(values).size,
      };
      if (values.length === 0) return { ...base, type: 'empty' as const };
      const numbers = values.map((value) => cellNumber(value, sep));
      if (numbers.every((n) => n !== undefined)) {
        const list = numbers as number[];
        let min = Infinity, max = -Infinity, sum = 0;
        for (const n of list) { min = Math.min(min, n); max = Math.max(max, n); sum += n; }
        const type = values.every((value) => INTEGER.test(plainNumber(value, sep))) ? 'integer' as const : 'number' as const;
        return { ...base, type, min, max, mean: round12(sum / list.length) };
      }
      const lengths = values.map((value) => [...value].length);
      const type = values.every((value) => /^(true|false)$/i.test(value)) ? 'boolean' as const : 'string' as const;
      // Mostly numbers: name the first value that kept the column from being numeric, so it can be fixed.
      const numeric = numbers.filter((n) => n !== undefined).length;
      const odd = rows.findIndex((row, r) => !absent[r] && cellNumber(row[c]!, sep) === undefined);
      const notNumber = numeric * 2 >= values.length ? { notNumber: { value: rows[odd]![c]!.trim(), row: odd + 2, count: values.length - numeric } } : {};
      return { ...base, type, minLength: minOf(lengths), maxLength: maxOf(lengths), ...notNumber };
    });
    const table = [['column', 'type', 'missing', 'distinct', 'min', 'max', 'mean', 'length']];
    for (const column of columns) {
      const numbers = 'mean' in column ? [String(column.min), String(column.max), String(column.mean)] : ['', '', ''];
      const length = 'minLength' in column ? `${column.minLength}-${column.maxLength}` : '';
      table.push([column.name, column.type, `${column.missing} (${column.missingPercent}%)`, String(column.distinct), ...numbers, length]);
    }
    const notes = columns.flatMap((column) => ('notNumber' in column && column.notNumber
      ? [`${column.name}: text, though most values are numbers; ${plural(column.notNumber.count, 'value')} ${column.notNumber.count === 1 ? 'is' : 'are'} not, such as "${column.notNumber.value}" (row ${column.notNumber.row})`]
      : []));
    // Say when cells holding a marker were counted as missing, so a count higher than the empty cells is explained.
    if (found.size) {
      const list = [...found].map(([value, count]) => `"${value}" (${count})`).join(', ');
      const total = [...found.values()].reduce((a, b) => a + b, 0);
      notes.push(`missing counts empty cells and ${plural(total, 'cell')} holding a missing-value marker: ${list}; set missing to "" to count only empty cells`);
    }
    const head = `rows: ${rows.length} (header not counted), columns: ${header.length}, duplicate rows: ${duplicateRows}`;
    const text = [head, '', alignedTable(table, [false, false, true, true, true, true, true, false]), ...(notes.length ? ['', ...notes] : [])].join('\n');
    return { text, data: { rows: rows.length, columnCount: header.length, duplicateRows, columns, missingMarkers: Object.fromEntries(found) } };
  },
};

// ------------------------------------------------------------------ clean

export const csvClean: Engine = {
  id: 'csv-clean',
  params: {
    input: inputParam,
    delimiter: delimiterParam,
    trim: { type: 'boolean', description: 'Remove whitespace at the start and end of every field, header included.', default: true },
    dropEmptyRows: { type: 'boolean', description: 'Remove rows whose fields are all empty.', default: true },
    dropEmptyColumns: { type: 'boolean', description: 'Remove columns that are empty in every data row.', default: false },
    dropDuplicates: { type: 'boolean', description: 'Remove rows identical to an earlier row, keeping the first.', default: false },
  },
  run({ input, delimiter, trim, dropEmptyRows, dropEmptyColumns, dropDuplicates }) {
    const sep = resolveDelimiter(delimiter);
    let { header, rows } = readTable(input, sep);
    const before = { rows: rows.length, columns: header.length };
    if (trim) {
      header = header.map((value) => value.trim());
      rows = rows.map((row) => row.map((value) => value.trim()));
    }
    if (dropEmptyRows) rows = rows.filter((row) => row.some((value) => value !== ''));
    const emptyRowsRemoved = before.rows - rows.length;
    if (dropDuplicates) {
      const seen = new Set<string>();
      rows = rows.filter((row) => {
        const key = JSON.stringify(row);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
    const duplicatesRemoved = before.rows - emptyRowsRemoved - rows.length;
    if (dropEmptyColumns && rows.length > 0) {
      const keep = header.map((_, c) => rows.some((row) => row[c] !== ''));
      header = header.filter((_, c) => keep[c]);
      rows = rows.map((row) => row.filter((_, c) => keep[c]));
      if (header.length === 0) throw new ToolError('Every column is empty, so nothing would be left');
    }
    return {
      text: writeCsv([header, ...rows], sep),
      data: { rows: rows.length, columns: header.length, emptyRowsRemoved, duplicatesRemoved, emptyColumnsRemoved: before.columns - header.length },
    };
  },
};

// ------------------------------------------------------------- duplicates

export const csvDuplicates: Engine = {
  id: 'csv-duplicates',
  params: {
    input: inputParam,
    delimiter: delimiterParam,
    columns: { type: 'string', description: 'Comma-separated column names to compare. Empty compares whole rows.', default: '' },
    output: { type: 'enum', values: ['report', 'unique', 'duplicates'], description: 'report lists each group of matching rows; unique returns the CSV keeping the first row of each group; duplicates returns the CSV of every row that has a match.', default: 'report' },
    ignoreCase: { type: 'boolean', description: 'Compare without regard to letter case.', default: false },
    trim: { type: 'boolean', description: 'Ignore spaces at the start and end of values when comparing, so "a@x.com " matches "a@x.com". Rows are written out unchanged.', default: true },
  },
  run({ input, delimiter, columns, output, ignoreCase, trim }) {
    const sep = resolveDelimiter(delimiter);
    const { header, rows } = readTable(input, sep);
    const indexes = columns.trim() === '' ? header.map((_, i) => i) : columnList(header, columns);
    const groups = new Map<string, number[]>();
    const comparable = (value: string) => {
      const text = trim ? value.trim() : value;
      return ignoreCase ? text.toLowerCase() : text;
    };
    rows.forEach((row, r) => {
      const values = indexes.map((i) => comparable(row[i]!));
      const key = JSON.stringify(values);
      const group = groups.get(key);
      if (group) group.push(r);
      else groups.set(key, [r]);
    });
    const repeated = [...groups.values()].filter((group) => group.length > 1);
    const duplicateRows = repeated.reduce((sum, group) => sum + group.length - 1, 0);
    const data = {
      rows: rows.length,
      duplicateGroups: repeated.length,
      duplicateRows,
      groups: repeated.map((group) => ({ rows: group.map((r) => r + 2), values: indexes.map((i) => rows[group[0]!]![i]!) })),
    };
    if (output === 'unique') {
      const first = new Set([...groups.values()].map((group) => group[0]!));
      return { text: writeCsv([header, ...rows.filter((_, r) => first.has(r))], sep), data };
    }
    if (output === 'duplicates') {
      const members = new Set(repeated.flat());
      return { text: writeCsv([header, ...rows.filter((_, r) => members.has(r))], sep), data };
    }
    if (repeated.length === 0) return { text: `no duplicates in ${plural(rows.length, 'row')}`, data };
    const lines = data.groups.map((group) => `rows ${group.rows.join(', ')}: ${writeCsv([group.values], sep)}`);
    return { text: [`${plural(duplicateRows, 'duplicate row')} in ${plural(repeated.length, 'group')} (row 1 is the header)`, ...lines].join('\n'), data };
  },
};

// ----------------------------------------------------------- split column

export const csvSplitColumn: Engine = {
  id: 'csv-split-column',
  params: {
    input: inputParam,
    delimiter: delimiterParam,
    column: { type: 'string', description: 'Name of the column to split.', required: true },
    separator: { type: 'string', description: 'Text to split each value on (use \\t for tab).', default: ' ' },
    maxParts: { type: 'number', description: 'Most parts to produce; the last part keeps the remainder. 0 means no limit.', default: 0 },
    names: { type: 'string', description: 'Comma-separated names for the new columns. Empty names them <column>_1, <column>_2, ...', default: '' },
    keepOriginal: { type: 'boolean', description: 'Keep the original column in front of the new ones.', default: false },
    repeats: { type: 'enum', values: ['auto', 'merge', 'keep'], description: 'merge treats a run of the separator (two spaces, say) as one and ignores it at the start and end, so no empty parts appear; keep gives an empty part between two separators; auto merges for a space or tab separator and keeps otherwise.', default: 'auto' },
  },
  run({ input, delimiter, column, separator, maxParts, names, keepOriginal, repeats }) {
    const sep = resolveDelimiter(delimiter);
    const { header, rows } = readTable(input, sep);
    const index = columnIndex(header, column);
    const splitOn: string = separator === '\\t' ? '\t' : separator;
    if (splitOn === '') throw new ToolError('separator must not be empty');
    if (!Number.isInteger(maxParts) || maxParts < 0) throw new ToolError('maxParts must be a whole number, 0 or more');
    const merge = repeats === 'merge' || (repeats === 'auto' && /^[ \t]+$/.test(splitOn));
    const split = (value: string): string[] => {
      if (merge) {
        // Runs of the separator count as one; the last part keeps the rest of the text as written.
        const run = new RegExp(`(?:${splitOn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})+`, 'g');
        const text = value.replace(new RegExp(`^${run.source}|${run.source}$`, 'g'), '');
        if (text === '') return [''];
        const parts: string[] = [];
        let from = 0;
        for (const match of text.matchAll(run)) {
          if (maxParts > 0 && parts.length === maxParts - 1) break;
          parts.push(text.slice(from, match.index));
          from = match.index + match[0].length;
        }
        parts.push(text.slice(from));
        return parts;
      }
      const parts = value.split(splitOn);
      return maxParts > 0 && parts.length > maxParts ? [...parts.slice(0, maxParts - 1), parts.slice(maxParts - 1).join(splitOn)] : parts;
    };
    const pieces = rows.map((row) => split(row[index]!));
    const width = maxOf(pieces.map((parts) => parts.length), 1);
    let newNames = Array.from({ length: width }, (_, i) => `${header[index]}_${i + 1}`);
    if (names.trim() !== '') {
      newNames = (parseCsv(names, ',')[0] ?? []).map((name) => name.trim());
      if (newNames.length < width) throw new ToolError(`names lists ${newNames.length} columns but some values split into ${width} parts; give ${width} names or set maxParts`);
    }
    const others = header.filter((_, i) => keepOriginal || i !== index);
    const clash = newNames.find((name, i) => others.includes(name) || newNames.indexOf(name) < i);
    if (clash !== undefined) throw new ToolError(`New column name "${clash}" would be a duplicate; pass different names`);
    const expand = (row: string[], parts: string[]) => [
      ...row.slice(0, keepOriginal ? index + 1 : index),
      ...newNames.map((_, i) => parts[i] ?? ''),
      ...row.slice(index + 1),
    ];
    const table = [expand(header, newNames), ...rows.map((row, r) => expand(row, pieces[r]!))];
    return { text: writeCsv(table, sep), data: { rows: rows.length, columns: table[0]!.length, newColumns: newNames } };
  },
};

// ---------------------------------------------------------- merge columns

export const csvMergeColumns: Engine = {
  id: 'csv-merge-columns',
  params: {
    input: inputParam,
    delimiter: delimiterParam,
    columns: { type: 'string', description: 'Comma-separated names of the columns to join, in the order their values should appear.', required: true },
    separator: { type: 'string', description: 'Text placed between the joined values (use \\t for tab).', default: ' ' },
    name: { type: 'string', description: 'Name of the merged column. Empty joins the source names with "_".', default: '' },
    skipEmpty: { type: 'boolean', description: 'Leave empty values out, so no doubled separators appear.', default: false },
    keepOriginals: { type: 'boolean', description: 'Keep the source columns and add the merged column after the last column.', default: false },
  },
  run({ input, delimiter, columns, separator, name, skipEmpty, keepOriginals }) {
    const sep = resolveDelimiter(delimiter);
    const { header, rows } = readTable(input, sep);
    const indexes = columnList(header, columns);
    if (indexes.length < 2) throw new ToolError('List at least two columns to merge');
    const joinWith: string = separator === '\\t' ? '\t' : separator;
    const merged = name === '' ? indexes.map((i) => header[i]!).join('_') : name;
    const remaining = header.filter((_, i) => keepOriginals || !indexes.includes(i));
    if (remaining.includes(merged)) throw new ToolError(`A column named "${merged}" already exists; pass a different name`);
    const position = minOf(indexes);
    const build = (row: string[], value: string) => {
      if (keepOriginals) return [...row, value];
      const out: string[] = [];
      row.forEach((cell, i) => {
        if (i === position) out.push(value);
        if (!indexes.includes(i)) out.push(cell);
      });
      return out;
    };
    const table = [
      build(header, merged),
      ...rows.map((row) => build(row, indexes.map((i) => row[i]!).filter((value) => !skipEmpty || value !== '').join(joinWith))),
    ];
    return { text: writeCsv(table, sep), data: { rows: rows.length, columns: table[0]!.length, mergedColumn: merged } };
  },
};

// ------------------------------------------------------------ sort/filter

const filterOps = ['equals', 'not-equals', 'contains', 'not-contains', 'starts-with', 'ends-with', 'gt', 'gte', 'lt', 'lte', 'empty', 'not-empty'] as const;
type FilterOp = (typeof filterOps)[number];

const compare = <T extends string | number>(a: T, b: T) => (a < b ? -1 : a > b ? 1 : 0);

export const csvSortFilter: Engine = {
  id: 'csv-sort-filter',
  params: {
    input: inputParam,
    delimiter: delimiterParam,
    filterColumn: { type: 'string', description: 'Column to filter on. Empty means no filter.', default: '' },
    filterOp: { type: 'enum', values: filterOps, description: 'Filter test. gt, gte, lt and lte compare as numbers when filterValue is a number (numbers written 1,234.50 count; other cells never match, and the result says how many), otherwise as text.', default: 'equals', valueLabels: { equals: 'Equals', 'not-equals': 'Does not equal', contains: 'Contains', 'not-contains': 'Does not contain', 'starts-with': 'Starts with', 'ends-with': 'Ends with', gt: 'Greater than (>)', gte: 'At least (≥)', lt: 'Less than (<)', lte: 'At most (≤)', empty: 'Is empty', 'not-empty': 'Is not empty' } },
    filterValue: { type: 'string', description: 'Value the filter compares against; unused by empty and not-empty.', default: '' },
    sortBy: { type: 'string', description: 'Column to sort by. Empty keeps the row order.', default: '' },
    order: { type: 'enum', values: ['asc', 'desc'], description: 'Sort direction. Empty cells always sort last.', default: 'asc' },
    sortAs: { type: 'enum', values: ['auto', 'number', 'text'], description: 'auto sorts as numbers when every non-empty cell is a number (1,234.50 counts), otherwise as text. Text is ordered character by character: capitals before lowercase letters (unless ignoreCase), accented letters after z.', default: 'auto' },
    ignoreCase: { type: 'boolean', description: 'Ignore letter case in text filters and text sorting.', default: false },
  },
  run({ input, delimiter, filterColumn, filterOp, filterValue, sortBy, order, sortAs, ignoreCase }) {
    const sep = resolveDelimiter(delimiter);
    const table = readTable(input, sep);
    const { header } = table;
    let rows = table.rows;
    if (filterColumn === '' && sortBy === '') throw new ToolError('Pass sortBy, filterColumn, or both');
    const fold = (value: string) => (ignoreCase ? value.toLowerCase() : value);
    const notes: string[] = [];
    /** The row number (header is row 1) of a row from the table, and a count of cells that are not numbers. */
    const rowNumber = (row: string[]) => table.rows.indexOf(row) + 2;
    const notNumbers = (list: string[][], index: number) => list.filter((row) => row[index]!.trim() !== '' && cellNumber(row[index]!, sep) === undefined);

    if (filterColumn !== '') {
      const index = columnIndex(header, filterColumn);
      const op = filterOp as FilterOp;
      if (filterValue === '' && !['equals', 'not-equals', 'empty', 'not-empty'].includes(op)) {
        throw new ToolError(`Enter a value to compare with for the ${op} test (use the empty or not-empty test to find blank cells)`);
      }
      const wanted = fold(filterValue);
      const wantedNumber = cellNumber(filterValue, sep);
      const ordered = (cell: string, test: (order: number) => boolean) => {
        if (wantedNumber === undefined) return test(compare(fold(cell), wanted));
        const n = cellNumber(cell, sep);
        return n !== undefined && test(compare(n, wantedNumber));
      };
      if (wantedNumber !== undefined && ['gt', 'gte', 'lt', 'lte'].includes(op)) {
        const skipped = notNumbers(rows, index);
        if (skipped.length) notes.push(`${plural(skipped.length, 'cell')} in "${filterColumn}" ${skipped.length === 1 ? 'is' : 'are'} not a number and never match${skipped.length === 1 ? 'es' : ''}, such as "${skipped[0]![index]}" (row ${rowNumber(skipped[0]!)})`);
      }
      const tests: Record<FilterOp, (cell: string) => boolean> = {
        'equals': (cell) => fold(cell) === wanted,
        'not-equals': (cell) => fold(cell) !== wanted,
        'contains': (cell) => fold(cell).includes(wanted),
        'not-contains': (cell) => !fold(cell).includes(wanted),
        'starts-with': (cell) => fold(cell).startsWith(wanted),
        'ends-with': (cell) => fold(cell).endsWith(wanted),
        'gt': (cell) => ordered(cell, (o) => o > 0),
        'gte': (cell) => ordered(cell, (o) => o >= 0),
        'lt': (cell) => ordered(cell, (o) => o < 0),
        'lte': (cell) => ordered(cell, (o) => o <= 0),
        'empty': (cell) => cell.trim() === '',
        'not-empty': (cell) => cell.trim() !== '',
      };
      rows = rows.filter((row) => tests[op](row[index]!));
    }

    let sortedAs: 'number' | 'text' | undefined;
    if (sortBy !== '') {
      const index = columnIndex(header, sortBy);
      const filled = rows.filter((row) => row[index]!.trim() !== '');
      const blank = rows.filter((row) => row[index]!.trim() === '');
      const bad = notNumbers(filled, index);
      const badRow = bad[0];
      if (sortAs === 'number' && badRow) throw new ToolError(`Cannot sort "${sortBy}" as numbers: "${badRow[index]}" (row ${rowNumber(badRow)}) is not a number; use sortAs text or auto`);
      sortedAs = sortAs === 'number' || (sortAs === 'auto' && !badRow && filled.length > 0) ? 'number' : 'text';
      // Mostly numbers but sorted as text: say which cell caused it, as 10 would then sort before 9.
      if (sortAs === 'auto' && badRow && bad.length * 2 <= filled.length) {
        notes.push(`Sorted "${sortBy}" as text because ${plural(bad.length, 'cell')} ${bad.length === 1 ? 'is' : 'are'} not a number, such as "${badRow[index]}" (row ${rowNumber(badRow)})`);
      }
      const direction = order === 'desc' ? -1 : 1;
      // Array.prototype.sort is stable, so equal keys keep their input order.
      if (sortedAs === 'number') filled.sort((a, b) => direction * compare(cellNumber(a[index]!, sep)!, cellNumber(b[index]!, sep)!));
      else filled.sort((a, b) => direction * compare(fold(a[index]!), fold(b[index]!)));
      rows = [...filled, ...blank];
    }
    return {
      text: writeCsv([header, ...rows], sep),
      data: { rows: rows.length, rowsBefore: table.rows.length, ...(sortedAs ? { sortedAs } : {}), ...(notes.length ? { notes } : {}) },
      ...(notes.length ? { note: `${notes.join('. ')}.` } : {}),
    };
  },
};
