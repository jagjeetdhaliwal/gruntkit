// One sheet of an Excel workbook (or an .xls or .ods one) as CSV or JSON: the values stored in the cells
// (numbers as numbers, dates as ISO 8601), or the text Excel shows for them.
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { resolveDelimiter, writeCsv } from '../data/csv.ts';
import { isDateFormat } from './numfmt.ts';
import { SHEET_ACCEPT, checkGridSize, openSpreadsheet, pickSheet } from './sheet-any.ts';
import { columnName, type Notes, type Shown } from './xlsx.ts';

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/**
 * An Excel date serial as ISO 8601: days since 1899-12-30 (the 1900 system, whose day 60 is
 * the 29 February 1900 that never was) or since 1904-01-01, with the time of day as the fraction.
 */
export function serialToIso(serial: number, date1904: boolean): string | undefined {
  if (!(serial >= 0) || serial >= 2958466) return undefined; // Excel's range ends at 9999-12-31.
  let days = Math.floor(serial);
  let seconds = Math.round((serial - days) * 86400);
  if (seconds === 86400) { days++; seconds = 0; }
  const time = `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor((seconds % 3600) / 60))}:${pad(seconds % 60)}`;
  if (days === 0 && !date1904) return time; // A time of day without a date.
  if (!date1904 && days === 60) return undefined;
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : days < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
  const date = new Date(epoch + days * 86_400_000);
  const day = `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
  return seconds === 0 ? day : `${day}T${time}`;
}

type Value = number | string | boolean | null;

function storedValue(cell: Shown | undefined, date1904: boolean): Value {
  if (!cell) return null;
  if (cell.kind === 'number' && typeof cell.value === 'number' && cell.format && isDateFormat(cell.format)) return serialToIso(cell.value, date1904) ?? cell.value;
  return cell.value;
}

export const xlsxToData: Engine = {
  id: 'xlsx-to-data',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: SHEET_ACCEPT.filter((ext) => ext !== '.csv' && ext !== '.tsv' && ext !== '.txt'), description: 'The workbook: Excel .xlsx or .xlsm, Excel 97-2003 .xls, or OpenDocument .ods. Password-protected files are rejected.' },
    sheet: { type: 'string', default: '', description: 'The sheet to convert, by name or 1-based position; empty means the first visible sheet.' },
    output: { type: 'enum', values: ['csv', 'json'], default: 'csv', description: 'csv: one line per row. json: an array of objects keyed by the header row (or of arrays, with headerRow off).' },
    values: { type: 'enum', values: ['stored', 'formatted'], default: 'stored', description: 'stored: the values in the file (numbers in full, dates and times as ISO 8601, TRUE/FALSE). formatted: the text Excel shows, with each cell’s number format applied.' },
    delimiter: { type: 'string', default: ',', description: 'For CSV: the field separator, one character (\\t or "tab" for tab).' },
    headerRow: { type: 'boolean', default: true, description: 'For JSON: use the first used row as the keys of each object. Off gives an array of arrays.' },
  },
  async run(args) {
    const file = args.input as FileData;
    const book = openSpreadsheet(file);
    if (book.format === 'csv') throw new ToolError(`${file.name} is not a workbook: pass an .xlsx, .xls or .ods file (for CSV, see csv-to-json)`);
    const entry = pickSheet(book, String(args.sheet));
    const delimiter = resolveDelimiter(String(args.delimiter));
    const notes: Notes = { storedValues: 0, uncachedFormulas: 0 };
    const sheet = book.load(entry, notes);
    const sheets = book.listed.map((s) => s.name);
    const stem = file.name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'workbook';
    const formatted = args.values === 'formatted';

    checkGridSize(sheet, entry.name);
    const grid: Value[][] = [];
    for (let r = sheet.minRow; r <= sheet.maxRow; r++) {
      const cells = sheet.rows.get(r);
      const row: Value[] = [];
      for (let c = sheet.minCol; c <= sheet.maxCol; c++) {
        const cell = cells?.get(c);
        row.push(formatted ? (cell?.text ?? null) : storedValue(cell, book.date1904));
      }
      grid.push(row);
    }
    const rows = grid.length;
    const columns = rows ? sheet.maxCol - sheet.minCol + 1 : 0;
    const range = rows ? `${columnName(sheet.minCol)}${sheet.minRow + 1}:${columnName(sheet.maxCol)}${sheet.maxRow + 1}` : '';
    const remarks = [
      notes.uncachedFormulas ? `${notes.uncachedFormulas} formula${notes.uncachedFormulas === 1 ? '' : 's'} without a stored result left empty (formulas are never recalculated)` : '',
      sheet.merged ? `${sheet.merged} merged range${sheet.merged === 1 ? '' : 's'}: the value is in the first cell, the others are empty` : '',
    ].filter(Boolean);
    const summary = { sheet: entry.name, sheets, rows, columns, range, uncachedFormulas: notes.uncachedFormulas, mergedRanges: sheet.merged, notes: remarks };

    if (args.output === 'json') {
      let json: unknown;
      if (args.headerRow && rows > 0) {
        // Keys are the header texts; a blank or repeated header gets its column letter.
        const seen = new Set<string>();
        const keys = grid[0]!.map((value, i) => {
          let name = value === null || value === '' ? columnName(sheet.minCol + i) : String(value);
          if (seen.has(name)) name = `${name} (${columnName(sheet.minCol + i)})`;
          seen.add(name);
          return name;
        });
        json = grid.slice(1).map((row) => Object.fromEntries(keys.map((name, i) => [name, row[i] ?? null])));
      } else json = grid;
      const text = JSON.stringify(json, null, 2);
      return {
        text,
        data: summary,
        files: [{ name: `${stem}.json`, type: 'application/json', bytes: new TextEncoder().encode(`${text}\n`) }],
      };
    }
    const csv = writeCsv(grid.map((row) => row.map((value) => (value === null ? '' : typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : String(value)))), delimiter);
    return {
      text: csv,
      data: summary,
      files: [{ name: `${stem}.csv`, type: 'text/csv', bytes: new TextEncoder().encode(csv.endsWith('\n') || csv === '' ? csv : `${csv}\n`) }],
    };
  },
};
