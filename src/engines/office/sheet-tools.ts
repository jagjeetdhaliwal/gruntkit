// Spreadsheet jobs across formats: JSON or XML into a workbook, converting between .xlsx, .xls,
// .ods and CSV, looking inside a workbook, splitting one, and comparing two.
import { zipSync } from 'fflate';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { writeCsv } from '../data/csv.ts';
import { assertJsonDepth } from '../json-deep.ts';
import { describeJsonError } from '../data/json-tools.ts';
import { repeatedKeys, repeatNote } from '../json.ts';
import { serialToIso } from './xlsx-data.ts';
import { isDateFormat, formatGeneral } from './numfmt.ts';
import { ODS_MIME, writeOds } from './ods.ts';
import { SHEET_ACCEPT, SHEET_KIND_NAMES, checkGridSize, openSpreadsheet, pickSheet, pickSheets, sheetGrid, type AnyBook } from './sheet-any.ts';
import { elements, isEl, parseXml, type XmlEl } from './xml.ts';
import { columnName, type Notes, type SheetData, type Shown } from './xlsx.ts';
import { XLSX_MIME, sheetNames, writeXlsx, type OutCell, type OutSheet } from './xlsx-write.ts';
import { maxOf } from '../extremes.ts';
import { displayWidth } from '../text/shared.ts';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const stemOf = (name: string) => name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'workbook';
const encoder = new TextEncoder();
const MAX_FILES = 2000;

/** A file name from what the caller typed, without the extension and characters file systems refuse. */
const cleanName = (raw: string, fallback: string) => String(raw).replace(/^.*[\\/]/, '').replace(/\.(xlsx|ods|csv|xls)$/i, '').replace(/[\u0000-\u001f<>:"|?*]/g, '_').trim() || fallback;

/** A read cell as a cell to write: the stored value with its number format. */
export function outCell(cell: Shown | undefined): OutCell | undefined {
  if (!cell) return undefined;
  if (cell.kind === 'error') return { value: String(cell.value), kind: 'error' };
  if (cell.kind === 'number') return { value: cell.value as number, ...(cell.format && cell.format !== 'General' ? { format: cell.format } : {}) };
  if (cell.kind === 'boolean') return { value: cell.value as boolean };
  return { value: String(cell.value) };
}

/** A cell's stored value as text: numbers in full, dates in date-formatted cells as ISO 8601, TRUE and FALSE. */
export function storedText(cell: Shown | undefined, date1904: boolean): string {
  if (!cell) return '';
  if (cell.kind === 'number' && typeof cell.value === 'number') {
    if (cell.format && isDateFormat(cell.format)) return serialToIso(cell.value, date1904) ?? formatGeneral(cell.value);
    return formatGeneral(cell.value);
  }
  if (cell.kind === 'boolean') return cell.value ? 'TRUE' : 'FALSE';
  return String(cell.value);
}

type OutFormat = 'xlsx' | 'ods' | 'csv';

/** Write sheets in a format; CSV takes one sheet. */
function writeBook(sheets: OutSheet[], format: OutFormat, base: string, date1904: boolean): FileData {
  if (format === 'ods') return { name: `${base}.ods`, type: ODS_MIME, bytes: writeOds(sheets, { date1904 }) };
  if (format === 'csv') {
    const rows = sheets[0]!.rows.map((row) => Array.from(row, (cell) => (!cell ? '' : cell.kind === 'error' ? String(cell.value) : storedText(toShown(cell), date1904))));
    const text = writeCsv(rows, ',');
    return { name: `${base}.csv`, type: 'text/csv', bytes: encoder.encode(text.endsWith('\n') || text === '' ? text : `${text}\n`) };
  }
  return { name: `${base}.xlsx`, type: XLSX_MIME, bytes: writeXlsx(sheets) };
}

const toShown = (cell: OutCell): Shown => (typeof cell.value === 'number'
  ? { text: '', numeric: true, value: cell.value, kind: 'number', ...(cell.format ? { format: cell.format } : {}) }
  : typeof cell.value === 'boolean' ? { text: '', numeric: false, value: cell.value, kind: 'boolean' } : { text: '', numeric: false, value: cell.value, kind: 'string' });

// ---------------------------------------------------------------------------
// JSON or XML to a workbook

/** Quote number literals with more than 15 significant digits, which a spreadsheet cannot hold exactly. */
function keepLongNumbers(source: string): string {
  return source.replace(/"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g, (literal) => {
    if (literal.startsWith('"')) return literal;
    const digits = literal.replace(/[eE].*$/, '').replace(/\D/g, '').replace(/^0+/, '').replace(/0+$/, '');
    return digits.length > 15 ? `"${literal}"` : literal;
  });
}

export type Scalar = string | number | boolean | null;

/** Flatten one record: nested objects become "a.b" columns, arrays of plain values are joined with "; ", other arrays kept as JSON. */
function flatten(value: unknown, prefix: string, out: Map<string, Scalar>): void {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0 && prefix) out.set(prefix, '');
    for (const [key, inner] of entries) flatten(inner, prefix ? `${prefix}.${key}` : key, out);
  } else if (Array.isArray(value)) {
    const plain = value.every((item) => item === null || typeof item !== 'object');
    out.set(prefix || 'value', plain ? value.map((item) => (item === null ? '' : String(item))).join('; ') : JSON.stringify(value));
  } else out.set(prefix || 'value', value as Scalar);
}

/** Records as a sheet: one column per key, in order of first appearance. */
function recordsSheet(name: string, records: unknown[]): OutSheet {
  if (records.every((record) => Array.isArray(record))) {
    return { name, rows: (records as unknown[][]).map((row) => row.map((value) => scalarCell(value as Scalar))) };
  }
  const flat = records.map((record) => { const map = new Map<string, Scalar>(); flatten(record, '', map); return map; });
  const columns: string[] = [];
  for (const map of flat) for (const key of map.keys()) if (!columns.includes(key)) columns.push(key);
  return { name, rows: [columns.map((value) => ({ value })), ...flat.map((map) => columns.map((column) => scalarCell(map.get(column) ?? null)))] };
}

function scalarCell(value: Scalar | unknown): OutCell | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  if (typeof value === 'number') return Number.isFinite(value) ? { value } : { value: String(value) };
  if (typeof value === 'boolean') return { value };
  if (typeof value === 'object') return { value: JSON.stringify(value) };
  return { value: String(value) };
}

const localName = (name: string) => name.replace(/^[^:]*:/, '');
const xmlText = (el: XmlEl): string => el.children.map((node) => (isEl(node) ? xmlText(node) : node)).join('');

/** The element whose children repeat most often under one name: those children are the records. */
export function findRecords(root: XmlEl, wanted: string): XmlEl[] {
  // Elements with children of their own (records) are preferred to bare repeated leaves: a feed's
  // three <link/> elements do not outrank its two <entry> records.
  const best = { records: { list: [] as XmlEl[], depth: Infinity }, any: { list: [] as XmlEl[], depth: Infinity } };
  const consider = (slot: { list: XmlEl[]; depth: number }, list: XmlEl[], depth: number) => {
    if (list.length > slot.list.length || (list.length === slot.list.length && depth < slot.depth)) { slot.list = list; slot.depth = depth; }
  };
  const stack: [XmlEl, number][] = [[root, 0]];
  while (stack.length) {
    const [el, depth] = stack.pop()!;
    const groups = new Map<string, XmlEl[]>();
    for (const kid of elements(el)) {
      const name = localName(kid.name);
      if (wanted && name !== wanted) continue;
      const list = groups.get(name);
      if (list) list.push(kid); else groups.set(name, [kid]);
    }
    for (const list of groups.values()) {
      consider(best.any, list, depth);
      if (list.some((item) => elements(item).length > 0)) consider(best.records, list, depth);
    }
    for (const kid of elements(el).reverse()) stack.push([kid, depth + 1]);
  }
  if (wanted && localName(root.name) === wanted) return [root];
  const chosen = best.records.list.length > 1 ? best.records.list : best.any.list;
  if (!wanted && chosen.length <= 1 && elements(root).length) return elements(root);
  return chosen;
}

/** One XML record as columns: attributes, then child elements by name ("a.b" when nested), repeated names joined with "; ". */
export function xmlRecord(el: XmlEl): Map<string, Scalar> {
  const out = new Map<string, Scalar>();
  const add = (key: string, value: string) => {
    const before = out.get(key);
    out.set(key, before === undefined ? value : `${before}; ${value}`);
  };
  const walk = (node: XmlEl, prefix: string) => {
    for (const [key, value] of Object.entries(node.attrs)) add(`${prefix}@${localName(key)}`, value);
    const kids = elements(node);
    if (kids.length === 0) {
      const text = xmlText(node).trim();
      if (prefix || text) add(prefix.replace(/\.$/, '') || 'value', text);
      return;
    }
    const own = node.children.filter((n): n is string => !isEl(n)).join('').trim();
    if (own) add(`${prefix}text`, own);
    for (const kid of kids) walk(kid, `${prefix}${localName(kid.name)}.`);
  };
  walk(el, '');
  // Keys were built with a trailing dot before nested names; tidy them.
  return new Map([...out].map(([key, value]) => [key.replace(/\.@/g, '@').replace(/\.$/, ''), value]));
}

/** Text that reads as a plain decimal number becomes a number; codes with leading zeros stay text. */
function typed(value: Scalar): OutCell | undefined {
  if (typeof value !== 'string') return scalarCell(value);
  const trimmed = value.trim();
  if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(trimmed) && !/^[+-]?0\d/.test(trimmed) && trimmed.replace(/\D/g, '').length <= 15) return { value: Number(trimmed) };
  return scalarCell(value);
}

export const dataToExcel: Engine = {
  id: 'data-to-excel',
  outputsFiles: true,
  params: {
    input: { type: 'text', required: true, description: 'The JSON or XML text.' },
    from: { type: 'enum', values: ['json', 'xml'], default: 'json', description: 'What the input is.' },
    format: { type: 'enum', values: ['xlsx', 'ods'], default: 'xlsx', description: 'xlsx: an Excel workbook. ods: an OpenDocument spreadsheet for LibreOffice.' },
    records: { type: 'string', default: '', description: 'For XML: the name of the element that is one row; empty finds the element that repeats most.' },
    sheet: { type: 'string', default: 'Sheet1', description: 'Name of the sheet (for JSON holding several arrays, each array gets a sheet named after its key).' },
    name: { type: 'string', default: 'data', description: 'Name of the new file, without the extension.' },
  },
  run({ input, from, format, records: wanted, sheet: sheetName, name }) {
    const source = String(input).trim();
    if (!source) throw new ToolError(`"input" is empty; paste the ${from === 'xml' ? 'XML' : 'JSON'} to convert`);
    let sheets: OutSheet[];
    const remarks: string[] = [];
    if (from === 'xml') {
      let root: XmlEl;
      try {
        root = parseXml(source, { strict: true });
      } catch (error) {
        const why = (error as Error).message;
        throw new ToolError(`${why.includes('DOCTYPE') ? 'The XML cannot be read' : 'The XML is not well-formed'}: ${why}`);
      }
      const list = findRecords(root, String(wanted).trim());
      if (list.length === 0) throw new ToolError(wanted ? `No element named "${wanted}" in the XML` : 'The XML has no repeating elements to make rows from');
      const flat = list.map(xmlRecord);
      const columns: string[] = [];
      for (const map of flat) for (const key of map.keys()) if (!columns.includes(key)) columns.push(key);
      sheets = [{ name: String(sheetName) || localName(list[0]!.name), rows: [columns.map((value) => ({ value })), ...flat.map((map) => columns.map((column) => typed(map.get(column) ?? null)))] }];
    } else {
      let parsed: unknown;
      try {
        parsed = JSON.parse(keepLongNumbers(source));
      } catch (error) {
        throw new ToolError(`Invalid JSON: ${describeJsonError(source) ?? (error as Error).message}`);
      }
      // Flattening recurses: refuse nesting that would overflow the call stack.
      assertJsonDepth(parsed);
      // JSON.parse keeps the last of a repeated key; say which values were lost.
      const repeats = repeatedKeys(source);
      if (repeats.length) remarks.push(repeatNote(repeats, 'Only the last value of each is in the workbook.'));
      const isRecords = (value: unknown): value is unknown[] => Array.isArray(value) && value.length > 0 && value.every((item) => item !== null && typeof item === 'object');
      if (Array.isArray(parsed)) {
        sheets = [parsed.every((item) => item !== null && typeof item === 'object')
          ? recordsSheet(String(sheetName), parsed)
          : { name: String(sheetName), rows: [[{ value: 'value' }], ...parsed.map((value) => [scalarCell(value)])] }];
      } else if (parsed !== null && typeof parsed === 'object') {
        const entries = Object.entries(parsed);
        const tables = entries.filter(([, value]) => isRecords(value));
        // An object holding arrays of records: one sheet per array. Otherwise the object is one record.
        const split = tables.length > 0 && tables.length === entries.filter(([, value]) => Array.isArray(value)).length && tables.length >= entries.length / 2;
        sheets = split ? tables.map(([key, value]) => recordsSheet(key, value as unknown[])) : [recordsSheet(String(sheetName), [parsed])];
        // The members that are not arrays (a "meta" object, a count) go on a sheet of their own rather than being lost.
        const rest = entries.filter(([, value]) => !isRecords(value));
        if (split && rest.length) {
          sheets.push(recordsSheet('Other fields', [Object.fromEntries(rest)]));
          remarks.push(`${rest.map(([key]) => `"${key}"`).join(', ')} ${rest.length === 1 ? 'is not an array of objects, so it is' : 'are not arrays of objects, so they are'} on the sheet "Other fields".`);
        }
      } else sheets = [{ name: String(sheetName), rows: [[{ value: 'value' }], [scalarCell(parsed)]] }];
    }
    const names = sheetNames(sheets.map((s) => s.name || 'Sheet1'));
    sheets = sheets.map((s, i) => ({ ...s, name: names[i]! }));
    const file = writeBook(sheets, format as OutFormat, cleanName(name, 'data'), false);
    // Each sheet's column names, so nested "a.b" columns and lists kept as text can be seen without opening the file.
    const columnsOf = (s: OutSheet) => (s.rows[0] ?? []).map((cell) => (cell ? String(cell.value) : ''));
    const lines = sheets.flatMap((s) => {
      const names = columnsOf(s);
      const shown = names.slice(0, 20).join(', ') + (names.length > 20 ? `, ... (${names.length - 20} more)` : '');
      return [`  ${s.name}: ${plural(Math.max(0, s.rows.length - 1), 'row')} x ${plural(maxOf(s.rows.map((r) => r.length), 0), 'column')}`, ...(names.length ? [`    columns: ${shown}`] : [])];
    });
    return {
      text: [`${file.name}: ${plural(sheets.length, 'sheet')}`, ...lines, ...remarks].join('\n'),
      data: { file: file.name, sheets: sheets.map((s) => ({ name: s.name, rows: Math.max(0, s.rows.length - 1), columns: (s.rows[0] ?? []).map((cell) => (cell ? String(cell.value) : '')) })) },
      files: [file],
    };
  },
};

// ---------------------------------------------------------------------------
// Converting between spreadsheet formats

const loadAll = (book: AnyBook, list: ReturnType<typeof pickSheets>, notes: Notes) => list.map((entry) => book.load(entry, notes));
const asOut = (sheet: SheetData): OutSheet => ({ name: sheet.name, rows: sheet.maxRow < 0 ? [] : sheetGridFromOrigin(sheet) });

/** Rows from A1 (not from the first used cell), so cell addresses stay the same after converting. */
function sheetGridFromOrigin(sheet: SheetData): (OutCell | undefined)[][] {
  const rows: (OutCell | undefined)[][] = [];
  for (let r = 0; r <= sheet.maxRow; r++) {
    const cells = sheet.rows.get(r);
    const row: (OutCell | undefined)[] = [];
    if (cells) for (let c = 0; c <= sheet.maxCol; c++) row.push(outCell(cells.get(c)));
    rows.push(row);
  }
  return rows;
}

export const spreadsheetConvert: Engine = {
  id: 'spreadsheet-convert',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: SHEET_ACCEPT, description: 'The spreadsheet: .xlsx, .xlsm, .xls (Excel 97-2003, or Excel 5 and 95), .ods, or CSV.' },
    to: { type: 'enum', values: ['xlsx', 'ods', 'csv'], default: 'xlsx', description: 'xlsx: Excel workbook. ods: OpenDocument spreadsheet. csv: one sheet as comma-separated text.' },
    sheets: { type: 'string', default: '', description: 'Sheets to keep, as comma-separated names or 1-based positions; empty keeps every visible worksheet (for CSV, the first).' },
    name: { type: 'string', default: '', description: 'Name of the new file without the extension; empty keeps the input file\'s name.' },
  },
  run({ input, to, sheets: wanted, name }) {
    const file = input as FileData;
    // CSV is read as a spreadsheet opening it would: 1,234.50, 15% and dates become numbers and dates, not text.
    const book = openSpreadsheet(file, { typed: true });
    let list = pickSheets(book, String(wanted));
    if (to === 'csv') list = list.slice(0, 1);
    const notes: Notes = { storedValues: 0, uncachedFormulas: 0 };
    const loaded = loadAll(book, list, notes);
    const out = loaded.map(asOut);
    const target = writeBook(out, to as OutFormat, cleanName(String(name) || stemOf(file.name), 'workbook'), book.date1904);
    const merged = loaded.reduce((sum, sheet) => sum + sheet.merged, 0);
    const hidden = book.listed.filter((sheet) => sheet.hidden).length;
    const remarks = [
      notes.uncachedFormulas ? `${plural(notes.uncachedFormulas, 'formula')} without a stored result left empty` : '',
      merged ? `${plural(merged, 'merged range')} unmerged: the value stays in the first cell` : '',
      !String(wanted).trim() && hidden ? `${plural(hidden, 'hidden sheet')} left out; name ${hidden === 1 ? 'it' : 'them'} in "sheets" to keep ${hidden === 1 ? 'it' : 'them'}` : '',
      to === 'csv' && book.listed.filter((s) => !s.hidden && !s.chart).length > 1 && !String(wanted).trim() ? `CSV holds one sheet, so only "${loaded[0]!.name}" was converted` : '',
      ...(book.remarks ?? []),
    ].filter(Boolean);
    const lines = loaded.map((sheet) => `  ${sheet.name}: ${plural(sheet.maxRow < 0 ? 0 : sheet.maxRow + 1, 'row')}`);
    return {
      text: [`${file.name} (${SHEET_KIND_NAMES[book.format]}) -> ${target.name}`, ...lines,
        to === 'csv' ? 'Values are written as stored: numbers in full, dates as ISO 8601.' : 'Cell values and number formats are kept; formulas become their stored results, and fonts, colours, column widths, charts and pictures are not carried over.',
        ...remarks].join('\n'),
      data: { from: book.format, to, file: target.name, sheets: loaded.map((sheet) => ({ name: sheet.name, rows: sheet.maxRow + 1, columns: sheet.maxCol + 1 })), uncachedFormulas: notes.uncachedFormulas, mergedRanges: merged, ...(book.remarks?.length ? { remarks: book.remarks } : {}) },
      files: [target],
    };
  },
};

// ---------------------------------------------------------------------------
// Looking inside a workbook

/** Most cells the viewer lays out for one sheet. */
const MAX_VIEW_CELLS = 200_000;

const rangeOf = (sheet: SheetData) => (sheet.maxRow < 0 ? '' : `${columnName(sheet.minCol)}${sheet.minRow + 1}:${columnName(sheet.maxCol)}${sheet.maxRow + 1}`);
/** Columns a cell takes in the grid: Chinese text and emoji count two. */
const width = (text: string) => displayWidth(text);

/** The start of `text` that fits in `most` columns. */
function fitWidth(text: string, most: number): string {
  let out = '', used = 0;
  for (const ch of text) {
    used += width(ch);
    if (used > most) break;
    out += ch;
  }
  return out;
}

export const excelViewer: Engine = {
  id: 'excel-viewer',
  // The grid only lines up when its lines are not wrapped.
  display: { pre: true },
  params: {
    input: { type: 'file', required: true, accept: SHEET_ACCEPT, description: 'The spreadsheet: .xlsx, .xlsm, .xls, .ods or CSV.' },
    sheet: { type: 'string', default: '', description: 'The sheet to show, by name or 1-based position; empty shows the first visible sheet, and "*" shows every sheet.' },
    rows: { type: 'number', default: 100, description: 'Most rows to show per sheet, 1-5000.' },
    values: { type: 'enum', values: ['formatted', 'stored'], default: 'formatted', description: 'formatted: the text each cell shows, with its number format applied. stored: the values in the file (numbers in full, dates as ISO 8601).' },
  },
  run({ input, sheet: wanted, rows: most, values }) {
    const file = input as FileData;
    const limit = Number(most);
    if (!Number.isInteger(limit) || limit < 1 || limit > 5000) throw new ToolError('"rows" must be a whole number from 1 to 5000');
    const book = openSpreadsheet(file);
    const notes: Notes = { storedValues: 0, uncachedFormulas: 0 };
    const all = book.listed.map((entry) => (entry.chart ? undefined : book.load(entry, notes)));
    const show = String(wanted).trim() === '*'
      ? book.listed.filter((entry) => !entry.chart)
      : [pickSheet(book, String(wanted))];
    const summary = book.listed.map((entry, i) => {
      const sheet = all[i];
      const size = !sheet ? 'chart sheet' : sheet.maxRow < 0 ? 'empty' : `${rangeOf(sheet)}, ${plural(sheet.maxRow - sheet.minRow + 1, 'row')} x ${plural(sheet.maxCol - sheet.minCol + 1, 'column')}`;
      return `  ${i + 1}. ${entry.name}${entry.hidden ? ' (hidden)' : ''}: ${size}`;
    });
    const out: string[] = [`${file.name} (${SHEET_KIND_NAMES[book.format]}): ${plural(book.listed.length, 'sheet')}`, ...summary];
    const shown: { sheet: string; range: string; rows: string[][] }[] = [];
    for (const entry of show) {
      const sheet = all[book.listed.indexOf(entry)]!;
      out.push('', `Sheet "${entry.name}"${sheet.maxRow < 0 ? ' is empty.' : ` (${rangeOf(sheet)}):`}`);
      if (sheet.maxRow < 0) { shown.push({ sheet: entry.name, range: '', rows: [] }); continue; }
      // Only the rows shown are read out of the sparse sheet, and only as many columns as keep the
      // grid within MAX_VIEW_CELLS: a stray value at XFD1048576 would otherwise ask for billions.
      const rowCount = sheet.maxRow - sheet.minRow + 1;
      const columnCount = sheet.maxCol - sheet.minCol + 1;
      const columnsShown = Math.min(columnCount, Math.max(1, Math.floor(MAX_VIEW_CELLS / Math.min(limit, rowCount))));
      const cut = sheetGrid(sheet, (cell) => (values === 'stored' ? storedText(cell, book.date1904) : cell?.text ?? ''), limit, columnsShown);
      // A plain-text grid with column letters and row numbers, as a spreadsheet shows it.
      const letters = Array.from({ length: columnsShown }, (_, i) => columnName(sheet.minCol + i));
      const shownCells = cut.map((row) => row.map((text) => { const flat = text.replace(/\r?\n/g, ' ⏎ '); return width(flat) > 40 ? `${fitWidth(flat, 39)}…` : flat; }));
      const widths = letters.map((letter, c) => maxOf(shownCells.map((row) => width(row[c]!)), width(letter)));
      const numberWidth = String(sheet.minRow + cut.length).length;
      const padTo = (text: string, n: number) => text + ' '.repeat(Math.max(0, n - width(text)));
      out.push(`${' '.repeat(numberWidth)} | ${letters.map((letter, c) => padTo(letter, widths[c]!)).join(' | ')}`.trimEnd());
      out.push(`${'-'.repeat(numberWidth)}-+-${widths.map((w) => '-'.repeat(w)).join('-+-')}`);
      shownCells.forEach((row, r) => out.push(`${String(sheet.minRow + r + 1).padStart(numberWidth)} | ${row.map((text, c) => padTo(text, widths[c]!)).join(' | ')}`.trimEnd()));
      if (rowCount > cut.length) out.push(`... ${plural(rowCount - cut.length, 'more row')} not shown (raise "rows" to see them)`);
      if (columnCount > columnsShown) out.push(`... ${plural(columnCount - columnsShown, 'more column')} not shown (at most ${MAX_VIEW_CELLS.toLocaleString('en-US')} cells are shown; lower "rows" to see more columns)`);
      shown.push({ sheet: entry.name, range: rangeOf(sheet), rows: cut });
    }
    if (notes.uncachedFormulas) out.push('', `${plural(notes.uncachedFormulas, 'formula')} without a stored result shown empty (formulas are never recalculated).`);
    if (book.remarks?.length) out.push('', ...book.remarks);
    return {
      text: out.join('\n'),
      data: { format: book.format, sheets: book.listed.map((entry, i) => ({ name: entry.name, hidden: entry.hidden, range: all[i] ? rangeOf(all[i]!) : '', chart: entry.chart })), shown },
    };
  },
};

// ---------------------------------------------------------------------------
// Splitting a workbook

/** A value made safe to use in a file name. */
function safeName(value: string): string {
  const cleaned = value.trim().replace(/[\u0000-\u001f<>:"/\\|?*]+/g, '_').replace(/\s+/g, ' ').replace(/^\.+/, '').slice(0, 60).trim();
  return cleaned || 'blank';
}

export const excelSplit: Engine = {
  id: 'excel-split',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: SHEET_ACCEPT, description: 'The spreadsheet: .xlsx, .xlsm, .xls, .ods or CSV.' },
    by: { type: 'enum', values: ['rows', 'column', 'sheets'], default: 'rows', description: 'rows: a new file every "rows" data rows. column: one file per distinct value of "column". sheets: one file per sheet.' },
    rows: { type: 'number', default: 1000, description: 'For "by rows": data rows per file (the header row is not counted).' },
    column: { type: 'string', default: '', description: 'For "by column": the header of the column whose values decide the file, or its letter (such as C).' },
    sheet: { type: 'string', default: '', description: 'For "rows" and "column": the sheet to split, by name or 1-based position; empty takes the first visible sheet.' },
    header: { type: 'boolean', default: true, description: 'The first used row is a header, repeated at the top of every file.' },
    format: { type: 'enum', values: ['xlsx', 'ods', 'csv'], default: 'xlsx', description: 'Format of the files written.' },
    zip: { type: 'boolean', default: false, description: 'Return one ZIP archive holding the files instead of the files themselves.' },
  },
  run({ input, by, rows: perFile, column, sheet: wanted, header, format, zip }) {
    const file = input as FileData;
    const book = openSpreadsheet(file);
    const notes: Notes = { storedValues: 0, uncachedFormulas: 0 };
    const stem = safeName(stemOf(file.name));
    const parts: { label: string; sheets: OutSheet[]; rows: number }[] = [];
    if (by === 'sheets') {
      for (const entry of pickSheets(book, '')) {
        const sheet = book.load(entry, notes);
        parts.push({ label: safeName(entry.name), sheets: [asOut(sheet)], rows: sheet.maxRow < 0 ? 0 : sheet.maxRow - sheet.minRow + 1 });
      }
    } else {
      const entry = pickSheet(book, String(wanted));
      const sheet = book.load(entry, notes);
      if (sheet.maxRow < 0) throw new ToolError(`The sheet "${entry.name}" is empty`);
      checkGridSize(sheet, entry.name);
      const grid = sheetGrid(sheet, outCell);
      const head = header ? grid[0]! : undefined;
      const body = header ? grid.slice(1) : grid;
      if (body.length === 0) throw new ToolError(`The sheet "${entry.name}" has a header but no data rows to split`);
      const make = (rows: (OutCell | undefined)[][]): OutSheet[] => [{ name: entry.name, rows: head ? [head, ...rows] : rows }];
      if (by === 'column') {
        const want = String(column).trim();
        if (!want) throw new ToolError('"column" is empty; name the column whose values decide the file');
        const headers = head?.map((cell) => (cell ? String(cell.value).trim() : '')) ?? [];
        let index = headers.indexOf(want);
        if (index < 0) index = headers.findIndex((h) => h.toLowerCase() === want.toLowerCase());
        if (index < 0 && /^[A-Za-z]{1,3}$/.test(want)) {
          const letters = want.toUpperCase();
          const at = Array.from({ length: sheet.maxCol - sheet.minCol + 1 }, (_, i) => columnName(sheet.minCol + i)).indexOf(letters);
          if (at >= 0) index = at;
        }
        if (index < 0) throw new ToolError(`No column named "${want}"${headers.length ? ` (columns: ${headers.join(', ')})` : '; with "header" off, give a column letter'}`);
        const groups = new Map<string, (OutCell | undefined)[][]>();
        for (const row of body) {
          const cell = row[index];
          const key = cell ? storedText(toShown(cell), book.date1904) : '';
          const list = groups.get(key);
          if (list) list.push(row); else groups.set(key, [row]);
        }
        for (const [key, list] of groups) parts.push({ label: safeName(key), sheets: make(list), rows: list.length });
      } else {
        const n = Number(perFile);
        if (!Number.isInteger(n) || n < 1) throw new ToolError('"rows" must be a whole number, 1 or more');
        const count = Math.ceil(body.length / n);
        const digits = String(count).length;
        for (let i = 0; i < count; i++) {
          const slice = body.slice(i * n, (i + 1) * n);
          parts.push({ label: String(i + 1).padStart(digits, '0'), sheets: make(slice), rows: slice.length });
        }
      }
    }
    if (parts.length > MAX_FILES) throw new ToolError(`This would write ${parts.length} files; the limit is ${MAX_FILES}`);
    const used = new Map<string, number>();
    const files = parts.map((part) => {
      let base = `${stem}-${part.label}`;
      const seen = used.get(base.toLowerCase()) ?? 0;
      used.set(base.toLowerCase(), seen + 1);
      if (seen > 0) base = `${base}-${seen + 1}`;
      return writeBook(part.sheets, format as OutFormat, base, book.date1904);
    });
    const list = files.map((f, i) => ({ file: f.name, rows: parts[i]!.rows }));
    const lines = list.map((entry) => `  ${entry.file} (${plural(entry.rows, 'row')})`);
    const total = parts.reduce((sum, part) => sum + part.rows, 0);
    const summary = by === 'sheets' ? `Split ${plural(parts.length, 'sheet')} into ${plural(files.length, 'file')}` : `Split ${plural(total, 'data row')} into ${plural(files.length, 'file')}${by === 'column' ? ` by "${column}"` : ''}`;
    if (zip) {
      const archive = zipSync(Object.fromEntries(files.map((f) => [f.name, f.bytes])), { mtime: new Date(1980, 0, 1) });
      const zipName = `${stem}-split.zip`;
      return { text: `${summary}, packed in ${zipName}:\n${lines.join('\n')}`, data: { files: list, zip: zipName }, files: [{ name: zipName, type: 'application/zip', bytes: archive }] };
    }
    return { text: `${summary}:\n${lines.join('\n')}`, data: { files: list }, files };
  },
};

// ---------------------------------------------------------------------------
// Comparing two workbooks

interface Change { sheet: string; cell: string; row?: string; column?: string; before: string; after: string }

export const excelCompare: Engine = {
  id: 'excel-compare',
  params: {
    before: { type: 'file', required: true, accept: SHEET_ACCEPT, description: 'The older spreadsheet (.xlsx, .xls, .ods or CSV).' },
    after: { type: 'file', required: true, accept: SHEET_ACCEPT, description: 'The newer spreadsheet to compare it with.' },
    key: { type: 'string', default: '', description: 'Header of a column that identifies each row (such as an ID); rows are then matched by it, so inserted and deleted rows are reported as such. Empty compares cell by cell at the same address.' },
    values: { type: 'enum', values: ['stored', 'formatted'], default: 'stored', description: 'stored: compare the values in the files. formatted: compare the text each cell shows, so a change of number format counts too.' },
    ignoreCase: { type: 'boolean', default: false, description: 'Treat text differing only in letter case as equal.' },
    most: { type: 'number', default: 500, description: 'Most changes to list; the counts always cover every change.' },
  },
  run({ before, after, key, values, ignoreCase, most }) {
    const files = [before as FileData, after as FileData];
    const books = files.map((file) => openSpreadsheet(file));
    const notes: Notes = { storedValues: 0, uncachedFormulas: 0 };
    const textOf = (book: AnyBook) => (cell: Shown | undefined) => (values === 'formatted' ? cell?.text ?? '' : storedText(cell, book.date1904));
    const same = (a: string, b: string) => (ignoreCase ? a.toLowerCase() === b.toLowerCase() : a === b);
    const [oldBook, newBook] = books as [AnyBook, AnyBook];
    const oldSheets = oldBook.listed.filter((s) => !s.chart);
    const newSheets = newBook.listed.filter((s) => !s.chart);
    // Sheets pair up by name; a lone sheet on each side pairs up whatever its name.
    const pairs: [typeof oldSheets[number] | undefined, typeof newSheets[number] | undefined][] = [];
    if (oldSheets.length === 1 && newSheets.length === 1) pairs.push([oldSheets[0], newSheets[0]]);
    else {
      for (const s of oldSheets) pairs.push([s, newSheets.find((t) => t.name.toLowerCase() === s.name.toLowerCase())]);
      for (const t of newSheets) if (!oldSheets.some((s) => s.name.toLowerCase() === t.name.toLowerCase())) pairs.push([undefined, t]);
    }
    const changes: Change[] = [];
    const report: string[] = [];
    const summary: { sheet: string; status: string; changedCells: number; addedRows: number; removedRows: number }[] = [];
    let total = 0;
    const limit = Math.max(0, Math.floor(Number(most)));
    const show = (text: string) => JSON.stringify(text);
    for (const [a, b] of pairs) {
      const label = a && b && a.name !== b.name ? `${a.name} / ${b.name}` : (a ?? b)!.name;
      if (!a || !b) {
        report.push(`Sheet "${label}": only in ${a ? files[0]!.name : files[1]!.name}`);
        summary.push({ sheet: label, status: a ? 'removed' : 'added', changedCells: 0, addedRows: 0, removedRows: 0 });
        total++;
        continue;
      }
      const sa = oldBook.load(a, notes), sb = newBook.load(b, notes);
      const lines: string[] = [];
      let changed = 0, added = 0, removed = 0;
      const note = (change: Change, line: string) => {
        changed++;
        if (changes.length < limit) { changes.push(change); lines.push(`  ${line}`); }
      };
      if (String(key).trim()) {
        checkGridSize(sa, a.name);
        checkGridSize(sb, b.name);
        const ga = sheetGrid(sa, textOf(oldBook)), gb = sheetGrid(sb, textOf(newBook));
        const ha = (ga[0] ?? []).map((h) => h.trim()), hb = (gb[0] ?? []).map((h) => h.trim());
        const want = String(key).trim();
        const ka = ha.findIndex((h) => h.toLowerCase() === want.toLowerCase()), kb = hb.findIndex((h) => h.toLowerCase() === want.toLowerCase());
        if (ka < 0 || kb < 0) throw new ToolError(`Sheet "${label}": no column named "${want}" in ${ka < 0 ? files[0]!.name : files[1]!.name} (columns: ${(ka < 0 ? ha : hb).join(', ')})`);
        const columns = [...ha.filter((h) => h !== ''), ...hb.filter((h) => h !== '' && !ha.includes(h))];
        for (const h of hb) if (h !== '' && !ha.includes(h)) lines.push(`  column "${h}" added`);
        for (const h of ha) if (h !== '' && !hb.includes(h)) lines.push(`  column "${h}" removed`);
        // Every row is indexed by its key, repeats and empty keys included, so no row is quietly left out.
        const index = (grid: string[][], k: number) => {
          const map = new Map<string, { row: string[]; at: number }[]>();
          grid.slice(1).forEach((row, i) => {
            if (row.every((cell) => cell.trim() === '')) return;
            const id = row[k]!.trim();
            const list = map.get(id);
            if (list) list.push({ row, at: i + 2 }); else map.set(id, [{ row, at: i + 2 }]);
          });
          return map;
        };
        const ia = index(ga, ka), ib = index(gb, kb);
        const name = (id: string) => (id === '' ? `(empty ${want})` : `${want}=${show(id)}`);
        // Rows sharing a key (or with none) are paired in order: the first with the first, and so on.
        for (const [map, file, sheet] of [[ia, files[0]!, sa], [ib, files[1]!, sb]] as const) {
          for (const [id, list] of map) {
            if (id === '') lines.push(`  ${plural(list.length, 'row')} in ${file.name} ${list.length === 1 ? 'has' : 'have'} no ${want} (row${list.length === 1 ? '' : 's'} ${list.map((x) => x.at + sheet.minRow).join(', ')}); rows without one are matched in order`);
            else if (list.length > 1) lines.push(`  ${want}=${show(id)} appears ${list.length} times in ${file.name} (rows ${list.map((x) => x.at + sheet.minRow).join(', ')}); repeated keys are matched in order`);
          }
        }
        for (const [id, list] of ia) {
          const others = ib.get(id) ?? [];
          for (const { at } of list.slice(others.length)) { removed++; if (changes.length < limit) lines.push(`  row ${name(id)} removed (was row ${at + sa.minRow})`); }
        }
        for (const [id, list] of ib) {
          const olds = ia.get(id) ?? [];
          list.forEach(({ row: rowB, at: atB }, n) => {
            const old = olds[n];
            if (!old) { added++; if (changes.length < limit) lines.push(`  row ${name(id)} added (row ${atB + sb.minRow})`); return; }
            for (const column of columns) {
              const ca = ha.indexOf(column), cb = hb.indexOf(column);
              if (ca < 0 || cb < 0) continue;
              const va = old.row[ca] ?? '', vb = rowB[cb] ?? '';
              if (!same(va, vb)) {
                const cell = `${columnName(sb.minCol + cb)}${atB + sb.minRow}`;
                note({ sheet: label, cell, row: id, column, before: va, after: vb }, `${name(id)}, ${column} (${cell}): ${show(va)} -> ${show(vb)}`);
              }
            }
          });
        }
      } else {
        const rowsMax = Math.max(sa.maxRow, sb.maxRow), colsMax = Math.max(sa.maxCol, sb.maxCol);
        const ta = textOf(oldBook), tb = textOf(newBook);
        for (let r = 0; r <= rowsMax; r++) {
          const ra = sa.rows.get(r), rb = sb.rows.get(r);
          if (!ra && !rb) continue;
          if (!ra && rb && r > sa.maxRow) added++;
          if (ra && !rb && r > sb.maxRow) removed++;
          for (let c = 0; c <= colsMax; c++) {
            const va = ta(ra?.get(c)), vb = tb(rb?.get(c));
            if (!same(va, vb)) {
              const cell = `${columnName(c)}${r + 1}`;
              note({ sheet: label, cell, before: va, after: vb }, `${cell}: ${va === '' ? '(empty)' : show(va)} -> ${vb === '' ? '(empty)' : show(vb)}`);
            }
          }
        }
      }
      const count = changed + added + removed;
      total += count;
      const parts = [changed ? plural(changed, 'cell') + ' changed' : '', added ? `${plural(added, 'row')} added` : '', removed ? `${plural(removed, 'row')} removed` : ''].filter(Boolean);
      report.push(`Sheet "${label}": ${parts.length ? parts.join(', ') : 'no differences'}`, ...lines);
      summary.push({ sheet: label, status: count ? 'changed' : 'same', changedCells: changed, addedRows: added, removedRows: removed });
    }
    const listed = changes.length;
    const head = total === 0 ? `${files[0]!.name} and ${files[1]!.name} hold the same values.` : `Compared ${files[0]!.name} with ${files[1]!.name}: ${plural(total, 'difference')}`;
    const read = books.flatMap((book) => book.remarks ?? []);
    const tail = summary.reduce((sum, s) => sum + s.changedCells, 0) > listed ? [`Only the first ${listed} changed cells are listed (raise "most" to see more).`] : [];
    return {
      text: [head, ...(total ? report : []), ...tail, ...read].join('\n'),
      data: { identical: total === 0, sheets: summary, changes },
    };
  },
};

