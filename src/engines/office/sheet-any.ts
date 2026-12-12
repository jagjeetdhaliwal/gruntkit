// Any spreadsheet file as one kind of workbook: .xlsx and .xlsm, Excel 97-2003 .xls, OpenDocument
// .ods, and CSV or TSV text. The kind is told from the file's bytes, not its name.
import { ToolError, type FileData } from '../../registry.ts';
import { detectDelimiter } from '../data/chart.ts';
import { stripBom } from '../data/csv.ts';
import { parseCsv } from '../json-csv.ts';
import { isOds, loadOdsSheet, openOds } from './ods.ts';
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
}

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

/** CSV text as a one-sheet workbook; plain numbers become numbers, everything else text. */
function csvBook(file: FileData): AnyBook {
  const text = stripBom(new TextDecoder('utf-8').decode(file.bytes));
  if (text.includes('\u0000')) throw new ToolError(`${file.name} is not a spreadsheet that can be read: it is neither .xlsx, .xls, .ods nor CSV text`);
  const name = file.name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'Sheet1';
  const delimiter = /\.tsv$/i.test(file.name) ? '\t' : detectDelimiter(text);
  const entry = { name: name.slice(0, 31), hidden: false, chart: false };
  return {
    format: 'csv', date1904: false, listed: [entry],
    load(_entry, notes) {
      const sheet = emptySheet(entry.name);
      parseCsv(text, delimiter).forEach((row, r) => row.forEach((cell, c) => {
        const trimmed = cell.trim();
        // Leading zeros (as in codes and phone numbers) stay text, as do very long digit runs.
        const numeric = NUMBER.test(trimmed) && !/^[+-]?0\d/.test(trimmed) && trimmed.replace(/\D/g, '').length <= 15;
        setCell(sheet, r, c, numeric ? numberCell(Number(trimmed), 'General', false, notes) : textCell(cell));
      }));
      return sheet;
    },
  };
}

/** Open a spreadsheet of any supported kind. */
export function openSpreadsheet(file: FileData): AnyBook {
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
  return csvBook(file);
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
