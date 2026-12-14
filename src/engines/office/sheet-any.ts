// Any spreadsheet file as one kind of workbook: .xlsx and .xlsm, Excel 97-2003 .xls, OpenDocument
// .ods, and CSV or TSV text. The kind is told from the file's bytes, not its name.
import { ToolError, type FileData } from '../../registry.ts';
import { binaryKind, decimalCommaIn, decodeCsvBytes, detectDelimiter, readAmount, windows1252Note } from '../data/csv.ts';
import { parseCsv } from '../json-csv.ts';
import { isOds, isoToSerial, loadOdsSheet, openOds } from './ods.ts';
import { emptySheet, numberCell, setCell, textCell } from './sheet-cells.ts';
import { isCfb } from '../files/cfb.ts';
import { loadXlsSheet, openXls } from './xls.ts';
import { columnName, findSheet, loadSheet, openWorkbook, type ListedSheet, type Notes, type SheetData, type Shown } from './xlsx.ts';

export type SheetFormat = 'xlsx' | 'xls' | 'ods' | 'csv';
export const SHEET_ACCEPT = ['.xlsx', '.xlsm', '.xls', '.ods', '.csv', '.tsv', '.txt'] as const;
export const SHEET_KIND_NAMES: Record<SheetFormat, string> = { xlsx: 'Excel workbook', xls: 'Excel 97-2003 workbook', ods: 'OpenDocument spreadsheet', csv: 'CSV file' };

export interface AnySheet { name: string; hidden: boolean; chart: boolean }
export interface AnyBook {
  format: SheetFormat;
  date1904: boolean;
  listed: AnySheet[];
  load(entry: AnySheet, notes: Notes): SheetData;
  /** Something said about how the file was read (a CSV in Windows-1252, a column of mixed numbers and text). */
  remarks?: string[];
}

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

/** Leading zeros (as in codes and phone numbers) stay text, as do digit runs too long for a spreadsheet number. */
const keepAsText = (text: string) => /^[+-]?0\d/.test(text) || text.replace(/\D/g, '').length > 15;

const ISO_DATE = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d))?)?$/;
const LOCAL_DATE = /^(\d{1,2})([./])(\d{1,2})\2(\d{4})$/;

/** Day first, month first, or unknown, for a column of dates written 15.01.2025 or 01/15/2025. */
function dateOrder(values: string[]): 'dmy' | 'mdy' | '' {
  let dmy = false, mdy = false;
  for (const value of values) {
    const m = LOCAL_DATE.exec(value);
    if (!m) continue;
    if (m[2] === '.' || Number(m[1]) > 12) dmy = true;
    if (Number(m[3]) > 12) mdy = true;
  }
  return dmy && !mdy ? 'dmy' : mdy && !dmy ? 'mdy' : '';
}

const pad2 = (n: number | string) => String(n).padStart(2, '0');

/** A number format showing `decimals` places, grouped when `grouped`. */
const decimalsFormat = (decimals: number, grouped: boolean) => `${grouped ? '#,##0' : '0'}${decimals ? `.${'0'.repeat(decimals)}` : ''}`;

/**
 * A CSV cell as a typed cell, the way a spreadsheet opening the file reads it: numbers with thousands separators,
 * decimal commas (when the column uses them), percentages and currency amounts become numbers formatted to look the
 * same; ISO dates, and day-month-year or month-day-year dates when the column shows which, become dates.
 */
function typedCell(cell: string, decimalComma: boolean, order: 'dmy' | 'mdy' | '', notes: Notes): Shown | undefined {
  const text = cell.trim();
  if (text === '') return undefined;
  const iso = ISO_DATE.exec(text);
  const local = LOCAL_DATE.exec(text);
  let date: string | undefined, format = '';
  if (iso) {
    date = `${iso[1]}-${iso[2]}-${iso[3]}${iso[4] ? `T${iso[4]}:${iso[5]}:${iso[6] ?? '00'}` : ''}`;
    format = iso[4] ? (iso[6] ? 'yyyy-mm-dd hh:mm:ss' : 'yyyy-mm-dd hh:mm') : 'yyyy-mm-dd';
  } else if (local) {
    const a = Number(local[1]), b = Number(local[3]);
    const dayFirst = order === 'dmy' || (order === '' && (local[2] === '.' || a > 12)) ? true : order === 'mdy' || b > 12 ? false : a === b ? true : undefined;
    if (dayFirst !== undefined) {
      const [day, month] = dayFirst ? [a, b] : [b, a];
      date = `${local[4]}-${pad2(month)}-${pad2(day)}`;
      format = local[2] === '.' ? 'dd.mm.yyyy' : dayFirst ? 'dd/mm/yyyy' : 'mm/dd/yyyy';
    }
  }
  if (date) {
    const [y, m, d] = date.slice(0, 10).split('-').map(Number) as [number, number, number];
    const real = m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
    const serial = real ? isoToSerial(date) : undefined;
    return serial !== undefined && serial >= 1 ? numberCell(serial, format, false, notes) : undefined;
  }
  if (keepAsText(text)) return undefined;
  const amount = readAmount(text, decimalComma);
  if (!amount) return undefined;
  const digits = text.replace(/[^\d.,]/g, '');
  const mark = decimalComma ? ',' : '.';
  const decimals = digits.includes(mark) ? digits.length - digits.lastIndexOf(mark) - 1 : 0;
  const grouped = (decimalComma ? /\d\.\d{3}/ : /\d,\d{3}/).test(text) || /\d[ \u00a0\u202f]\d{3}/.test(text);
  if (amount.percent) return numberCell(+(amount.value / 100).toPrecision(15), `${decimalsFormat(decimals, false)}%`, false, notes);
  if (amount.currency) {
    // A currency symbol is kept in the format; an amount marked with a code (EUR 5) stays text.
    const symbol = /[$€£¥₹₽₩₪₺¢]/.exec(text)?.[0];
    if (!symbol) return undefined;
    const body = decimalsFormat(decimals, true);
    return numberCell(amount.value, /^[+-]?\s*[$€£¥₹₽₩₪₺¢]/.test(text) ? `"${symbol}"${body}` : `${body} "${symbol}"`, false, notes);
  }
  return numberCell(amount.value, grouped || (decimalComma && decimals) ? decimalsFormat(decimals, grouped) : 'General', false, notes);
}

/** CSV text as a one-sheet workbook; numbers become numbers (and, when `typed`, dates and formatted amounts too), everything else text. */
function csvBook(file: FileData, typed: boolean): AnyBook {
  const decoded = decodeCsvBytes(file.bytes);
  const text = decoded.text;
  if (text.includes('\u0000')) throw new ToolError(`${file.name} is not a spreadsheet that can be read: it is neither .xlsx, .xls, .ods nor CSV text`);
  const name = file.name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'Sheet1';
  const delimiter = /\.tsv$/i.test(file.name) ? '\t' : detectDelimiter(text);
  const entry = { name: name.slice(0, 31), hidden: false, chart: false };
  const remarks = decoded.encoding === 'windows-1252' ? [windows1252Note(file.name)] : [];
  return {
    format: 'csv', date1904: false, listed: [entry], remarks,
    load(_entry, notes) {
      const sheet = emptySheet(entry.name);
      const rows = parseCsv(text, delimiter);
      if (!typed) {
        rows.forEach((row, r) => row.forEach((cell, c) => {
          const trimmed = cell.trim();
          const numeric = NUMBER.test(trimmed) && !keepAsText(trimmed);
          setCell(sheet, r, c, numeric ? numberCell(Number(trimmed), 'General', false, notes) : textCell(cell));
        }));
        return sheet;
      }
      const width = rows.reduce((most, row) => Math.max(most, row.length), 0);
      const said = new Set(remarks);
      for (let c = 0; c < width; c++) {
        const column = rows.map((row) => (row[c] ?? '').trim());
        const comma = decimalCommaIn(column, delimiter);
        const order = dateOrder(column);
        // A column of codes such as ZIP 01067 stays text throughout, so 10115 below it is not made a number.
        const codes = column.some((value) => /^0\d+$/.test(value));
        let numbers = 0;
        const texts: number[] = [];
        let unsure = -1;
        column.forEach((value, r) => {
          const cell = codes ? undefined : typedCell(value, comma, order, notes);
          setCell(sheet, r, c, cell ?? textCell(rows[r]![c] ?? ''));
          if (cell) numbers++;
          else if (value !== '') {
            texts.push(r);
            if (unsure < 0 && order === '' && LOCAL_DATE.test(value)) unsure = r;
          }
        });
        // The first row is taken as the header when it is text over numbers.
        const body = codes ? [] : texts.filter((r) => r > 0 || numbers === 0);
        const letter = columnName(c);
        const head = texts.includes(0) && numbers ? ` ("${column[0]}")` : '';
        if (unsure >= 0) said.add(`Column ${letter}${head}: dates such as "${column[unsure]}" (row ${unsure + 1}) could be day/month or month/day, so they were kept as text.`);
        else if (numbers && body.length) said.add(`Column ${letter}${head} mixes numbers and text (such as "${column[body[0]!]}" in row ${body[0]! + 1}); the text cells are not counted by SUM or sorted with the numbers.`);
      }
      remarks.splice(0, remarks.length, ...said);
      return sheet;
    },
  };
}

const WORKBOOK_NAME = /\.(xlsx|xlsm|xls|ods)$/i;

/**
 * Open a spreadsheet of any supported kind, told by its bytes. A file named as a workbook that is not one, and a file
 * that is not text (a PDF, a picture), are refused rather than read as CSV. `typed` reads CSV the way a spreadsheet
 * opening it does (1,234.50, 15%, dates), for writing it into a workbook.
 */
export function openSpreadsheet(file: FileData, options: { typed?: boolean } = {}): AnyBook {
  const bytes = file.bytes;
  if (isCfb(bytes)) {
    const book = openXls(file);
    return { format: 'xls', date1904: book.date1904, listed: book.listed, load: (entry, notes) => loadXlsSheet(book, entry as (typeof book.listed)[number], notes) };
  }
  if (isOds(bytes) || (/\.ods$/i.test(file.name) && bytes[0] === 0x50 && bytes[1] === 0x4b)) {
    const book = openOds(file);
    return { format: 'ods', date1904: book.date1904, listed: book.listed, load: (entry, notes) => loadOdsSheet(book, entry as (typeof book.listed)[number], notes) };
  }
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const book = openWorkbook(file);
    return { format: 'xlsx', date1904: book.date1904, listed: book.listed, load: (entry, notes) => loadSheet(file, book, entry as ListedSheet, notes) };
  }
  if (bytes.length === 0) throw new ToolError(`${file.name} is empty`);
  const kind = binaryKind(bytes);
  const named = WORKBOOK_NAME.exec(file.name)?.[1]?.toLowerCase();
  if (named) throw new ToolError(`${file.name} is not a real .${named} workbook: it holds ${kind ?? 'plain text'}${kind ? '' : '; if it is CSV, give it a .csv name'}`);
  if (kind) throw new ToolError(`${file.name} is ${kind}, not a spreadsheet (.xlsx, .xlsm, .xls, .ods or CSV)`);
  return csvBook(file, !!options.typed);
}

/** The sheets a "sheets" parameter names (names or 1-based positions, comma-separated); empty gives every visible worksheet. */
export function pickSheets(book: AnyBook, wanted: string, param = 'sheets'): AnySheet[] {
  const list = wanted.trim()
    ? wanted.split(',').map((part) => part.trim()).filter(Boolean).map((part) => findSheet(book.listed as ListedSheet[], part, param) as AnySheet)
    : book.listed.filter((sheet) => !sheet.hidden && !sheet.chart);
  for (const sheet of list) if (sheet.chart) throw new ToolError(`"${sheet.name}" is a chart sheet, which has no cells`);
  if (list.length === 0) throw new ToolError(`The workbook has no visible worksheet; name the sheets in "${param}"`);
  return list;
}

/** One sheet by name or position; empty gives the first visible worksheet. */
export function pickSheet(book: AnyBook, wanted: string, param = 'sheet'): AnySheet {
  const want = wanted.trim();
  if (!want) return pickSheets(book, '', param)[0]!;
  const sheet = findSheet(book.listed as ListedSheet[], want, param) as AnySheet;
  if (sheet.chart) throw new ToolError(`"${sheet.name}" is a chart sheet, which has no cells`);
  return sheet;
}

/**
 * Most cells a whole-sheet grid may hold. Cells are stored sparsely, but a grid (and CSV or JSON
 * written from it) has every cell of the used range, so one stray value at XFD1048576 in a 3 KB
 * file would otherwise ask for 17 billion of them.
 */
export const MAX_GRID_CELLS = 5_000_000;

/** Refuse a used range of more than `MAX_GRID_CELLS` cells (counting `rowLimit` rows at most). */
export function checkGridSize(sheet: SheetData, name: string, rowLimit = Infinity): void {
  if (sheet.maxRow < sheet.minRow) return;
  const rows = Math.min(sheet.maxRow - sheet.minRow + 1, rowLimit);
  const columns = sheet.maxCol - sheet.minCol + 1;
  if (rows * columns <= MAX_GRID_CELLS) return;
  const range = `${columnName(sheet.minCol)}${sheet.minRow + 1}:${columnName(sheet.maxCol)}${sheet.maxRow + 1}`;
  throw new ToolError(`Sheet "${name}" uses the range ${range}, ${rows.toLocaleString('en-US')} rows x ${columns.toLocaleString('en-US')} columns: ${(rows * columns).toLocaleString('en-US')} cells, over the limit of ${MAX_GRID_CELLS.toLocaleString('en-US')}. If a stray value far from the data makes the range this big, delete it in the spreadsheet and try again.`);
}

/** The used range of a sheet as rows of cells, from its first used row and column (at most `rowLimit` rows and `columnLimit` columns). */
export function sheetGrid<T>(sheet: SheetData, map: (cell: Shown | undefined) => T, rowLimit = Infinity, columnLimit = Infinity): T[][] {
  const rows: T[][] = [];
  const last = Math.min(sheet.maxRow, sheet.minRow + rowLimit - 1);
  const lastColumn = Math.min(sheet.maxCol, sheet.minCol + columnLimit - 1);
  for (let r = sheet.minRow; r <= last; r++) {
    const cells = sheet.rows.get(r);
    const row: T[] = [];
    for (let c = sheet.minCol; c <= lastColumn; c++) row.push(map(cells?.get(c)));
    rows.push(row);
  }
  return rows;
}
