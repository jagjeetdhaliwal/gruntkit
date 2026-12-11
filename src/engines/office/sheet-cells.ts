// Building the cells of a read sheet, shared by the .xlsx, .xls, .ods and CSV readers so every
// format gives the same kind of value for the same content.
import { formatGeneral, formatNumber, formatText } from './numfmt.ts';
import type { Notes, SheetData, Shown } from './xlsx.ts';

/** A number cell: the stored value, and the text its format shows. */
export function numberCell(value: number, code: string | undefined, date1904: boolean, notes: Notes): Shown {
  const formatted = code === undefined ? undefined : formatNumber(value, code, { date1904 });
  if (formatted === undefined) notes.storedValues++;
  return { text: (formatted ?? formatGeneral(value)).trim(), numeric: true, value, kind: 'number', ...(code !== undefined ? { format: code } : {}) };
}

export function textCell(text: string, code?: string): Shown {
  return { text: (code !== undefined && code !== 'General' && formatText(text, code)) || text, numeric: false, value: text, kind: 'string' };
}

export const boolCell = (value: boolean): Shown => ({ text: value ? 'TRUE' : 'FALSE', numeric: false, value, kind: 'boolean' });
export const errorCell = (code: string): Shown => ({ text: code, numeric: false, value: code, kind: 'error' });

export function emptySheet(name: string): SheetData {
  return { name, rows: new Map(), minRow: Infinity, maxRow: -1, minCol: Infinity, maxCol: -1, merged: 0, hasDrawing: false };
}

/** Put a cell in a sheet, widening its used range; empty text is left out, as in the .xlsx reader. */
export function setCell(sheet: SheetData, row: number, col: number, cell: Shown): void {
  if (cell.text === '' || !(row >= 0 && col >= 0)) return;
  let cells = sheet.rows.get(row);
  if (!cells) sheet.rows.set(row, (cells = new Map()));
  cells.set(col, cell);
  if (row < sheet.minRow) sheet.minRow = row;
  if (row > sheet.maxRow) sheet.maxRow = row;
  if (col < sheet.minCol) sheet.minCol = col;
  if (col > sheet.maxCol) sheet.maxCol = col;
}
