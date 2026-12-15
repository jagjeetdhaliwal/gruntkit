import { ToolError, type Engine, type FileData, type Param, type Args, type ToolResult } from '../../registry.ts';
import type { Platform } from '../../platform.ts';
import { PAPER_NAMES, checkNumber, newPdf, pdfResult, plural, stem } from '../pdf/util.ts';
import { fontParam, makeStyle, pageSize, Renderer, replacedNote, replaceParam, withWideFonts } from './layout.ts';
import type { Block, TableBlock, TableCell } from './layout.ts';
import { BUILTIN_FORMATS, formatGeneral, formatNumber, formatText } from './numfmt.ts';
import { OfficePackage, child, descend, elements, relOfType, textOf } from './xml.ts';
import type { XmlEl } from './xml.ts';

// Excel workbooks: every sheet as a table of the values its cells show.

const MAX_CELLS = 200_000;
const MIN_COLUMN = 40;

/** "A" -> 0, "AB" -> 27. */
function columnIndex(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function columnName(index: number): string {
  let out = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
}

/** Text of a string item: plain <t>, or rich runs joined; phonetic guides are left out. */
function stringItem(item: XmlEl | undefined): string {
  if (!item) return '';
  let out = '';
  for (const node of elements(item)) {
    if (node.name === 'x:t') out += textOf(node);
    else if (node.name === 'x:r') out += textOf(child(node, 'x:t'));
  }
  // Characters that XML cannot hold are stored as _xHHHH_.
  return out.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
}

/** A cell: the text Excel shows, and the value stored in the file. */
export interface Shown {
  text: string;
  numeric: boolean;
  value: number | string | boolean;
  /** Stored type: number, text, boolean, error, or an ISO date ("d" cells). */
  kind: 'number' | 'string' | 'boolean' | 'error' | 'date';
  /** The number format code, when the cell has one Excel can name. */
  format?: string;
}
export interface SheetData { name: string; rows: Map<number, Map<number, Shown>>; minRow: number; maxRow: number; minCol: number; maxCol: number; merged: number; hasDrawing: boolean }
export interface Notes { storedValues: number; uncachedFormulas: number }

export function readSheet(root: XmlEl, name: string, shared: string[], formats: (string | undefined)[], date1904: boolean, notes: Notes): SheetData {
  const sheet: SheetData = { name, rows: new Map(), minRow: Infinity, maxRow: -1, minCol: Infinity, maxCol: -1, merged: elements(child(root, 'x:mergeCells'), 'x:mergeCell').length, hasDrawing: !!child(root, 'x:drawing') };
  let nextRow = 0;
  for (const row of elements(child(root, 'x:sheetData'), 'x:row')) {
    const rowIndex = row.attrs.r !== undefined ? Number(row.attrs.r) - 1 : nextRow;
    nextRow = rowIndex + 1;
    let nextCol = 0;
    for (const cell of elements(row, 'x:c')) {
      const ref = /^([A-Z]+)(\d+)$/.exec(cell.attrs.r ?? '');
      const col = ref ? columnIndex(ref[1]!) : nextCol;
      nextCol = col + 1;
      const type = cell.attrs.t ?? 'n';
      const valueEl = child(cell, 'x:v');
      const raw = valueEl ? textOf(valueEl) : undefined;
      const code = formats[Number(cell.attrs.s ?? 0)] ?? (cell.attrs.s === undefined ? 'General' : undefined);
      let shown: Shown | undefined;
      const asText = (text: string): Shown => ({ text: (code !== undefined && code !== 'General' && formatText(text, code)) || text, numeric: false, value: text, kind: 'string' });
      if (type === 's') shown = raw === undefined ? undefined : asText(shared[Number(raw)] ?? '');
      else if (type === 'inlineStr') shown = asText(stringItem(child(cell, 'x:is')));
      else if (type === 'str') shown = raw === undefined ? undefined : asText(raw);
      else if (type === 'b') shown = raw === undefined ? undefined : { text: raw === '1' || raw === 'true' ? 'TRUE' : 'FALSE', numeric: false, value: raw === '1' || raw === 'true', kind: 'boolean' };
      else if (type === 'e' || type === 'd') shown = raw === undefined ? undefined : { text: raw, numeric: type === 'd', value: raw, kind: type === 'd' ? 'date' : 'error' };
      else if (raw !== undefined && raw.trim() !== '') {
        const value = Number(raw);
        if (!Number.isFinite(value)) shown = { text: raw, numeric: false, value: raw, kind: 'string' };
        else {
          const formatted = code === undefined ? undefined : formatNumber(value, code, { date1904 });
          if (formatted === undefined) notes.storedValues++;
          shown = { text: (formatted ?? formatGeneral(value)).trim(), numeric: true, value, kind: 'number', ...(code !== undefined ? { format: code } : {}) };
        }
      }
      if (shown === undefined && child(cell, 'x:f')) notes.uncachedFormulas++;
      if (shown === undefined || shown.text === '') continue;
      if (!(rowIndex >= 0 && col >= 0)) continue;
      let cells = sheet.rows.get(rowIndex);
      if (!cells) sheet.rows.set(rowIndex, (cells = new Map()));
      cells.set(col, shown);
      sheet.minRow = Math.min(sheet.minRow, rowIndex);
      sheet.maxRow = Math.max(sheet.maxRow, rowIndex);
      sheet.minCol = Math.min(sheet.minCol, col);
      sheet.maxCol = Math.max(sheet.maxCol, col);
    }
  }
  return sheet;
}


export interface ListedSheet { name: string; hidden: boolean; path: string | undefined; chart: boolean }
export interface Workbook { pkg: OfficePackage; shared: string[]; formats: (string | undefined)[]; date1904: boolean; listed: ListedSheet[] }

/** Open an .xlsx package: its shared strings, cell formats and sheet list. */
export function openWorkbook(file: FileData): Workbook {
  const pkg = new OfficePackage(file, '.xlsx');
  const main = pkg.main('xl/workbook.xml', 'x:workbook', '.xlsx');
  const rels = pkg.rels(main.path);
  const date1904 = ['1', 'true'].includes(child(main.root, 'x:workbookPr')?.attrs.date1904 ?? '');

  const sharedPath = relOfType(rels, 'sharedStrings')?.target;
  const shared = elements(sharedPath ? pkg.xml(sharedPath) : undefined, 'x:si').map(stringItem);
  // The format code of each cell style; undefined for a built-in format that depends on the locale.
  const stylesPath = relOfType(rels, 'styles')?.target;
  const stylesRoot = stylesPath ? pkg.xml(stylesPath) : undefined;
  const custom = new Map<number, string>();
  for (const numFmt of elements(child(stylesRoot, 'x:numFmts'), 'x:numFmt')) custom.set(Number(numFmt.attrs.numFmtId), numFmt.attrs.formatCode ?? '');
  const formats = elements(child(stylesRoot, 'x:cellXfs'), 'x:xf').map((xf) => {
    const id = Number(xf.attrs.numFmtId ?? 0);
    return custom.get(id) ?? BUILTIN_FORMATS[id];
  });

  const listed = elements(child(main.root, 'x:sheets'), 'x:sheet').map((sheet, index): ListedSheet => {
    const rel = rels.get(sheet.attrs['r:id'] ?? '');
    return { name: sheet.attrs.name ?? `Sheet${index + 1}`, hidden: (sheet.attrs.state ?? 'visible') !== 'visible', path: rel && !rel.external ? rel.target : undefined, chart: rel?.type.endsWith('/chartsheet') === true };
  });
  if (listed.length === 0) throw new ToolError(`${file.name} has no sheets`);
  return { pkg, shared, formats, date1904, listed };
}

/** A sheet by name (exact, then any case) or 1-based position. */
export function findSheet(listed: ListedSheet[], want: string, param: string): ListedSheet {
  const byName = listed.find((sheet) => sheet.name === want) ?? listed.find((sheet) => sheet.name.toLowerCase() === want.toLowerCase());
  const byPosition = /^\d+$/.test(want) ? listed[Number(want) - 1] : undefined;
  const sheet = byName ?? byPosition;
  if (!sheet) throw new ToolError(`"${param}": there is no sheet "${want}"; this workbook has ${listed.map((s, i) => `${i + 1}: ${s.name}`).join(', ')}`);
  return sheet;
}

/** Read one listed worksheet's cells. */
export function loadSheet(file: FileData, book: Workbook, entry: ListedSheet, notes: Notes, name = entry.name): SheetData {
  const root = entry.path ? book.pkg.xml(entry.path) : undefined;
  if (!root || root.name !== 'x:worksheet') throw new ToolError(`${file.name}: the sheet "${entry.name}" is missing from the package or is not a worksheet`);
  return readSheet(root, name, book.shared, book.formats, book.date1904, notes);
}

const params: Record<string, Param> = {
  input: { type: 'file', description: 'The Excel workbook (.xlsx or .xlsm). An older .xls file is not read (convert it with xls-to-xlsx first), nor is one protected with a password.', required: true, accept: ['.xlsx', '.xlsm'] },
  sheets: { type: 'string', description: 'Sheets to include, as comma-separated names or 1-based positions, in the order wanted; empty means every visible sheet in workbook order.', default: '' },
  headerRow: { type: 'boolean', description: 'Treat the first used row of each sheet as a header: set it in bold and repeat it at the top of every page.', default: true },
  pageSize: { type: 'enum', values: PAPER_NAMES, description: 'Paper size.', default: 'a4' },
  orientation: { type: 'enum', values: ['auto', 'portrait', 'landscape'], description: 'Page orientation; "auto" chooses per sheet, using landscape when the sheet is too wide for a portrait page at the chosen font size.', default: 'auto' },
  margin: { type: 'number', description: 'Page margin in points (1/72 inch).', default: 36 },
  fontSize: { type: 'number', description: 'Font size of cell text in points. A sheet too wide for the page is first set smaller, down to 6 points, and then has its cell text wrapped.', default: 9 },
  font: fontParam,
  replaceUnsupported: replaceParam,
};

export const xlsxToPdf: Engine = {
  id: 'xlsx-to-pdf',
  outputsFiles: true,
  params,
  run: (args, platform) => withWideFonts((attempt) => convertXlsx(args, platform, attempt)),
};

/** Converts a workbook; `attempt` says whether the wide fonts are embedded (see withWideFonts). */
async function convertXlsx(args: Args, platform: Platform, attempt: 'first' | 'wide'): Promise<ToolResult> {
  void platform;
  const file = args.input as FileData;
  checkNumber(args.fontSize, 'fontSize', 4, 72);
  checkNumber(args.margin, 'margin', 0, 400);
  const portrait = pageSize(args.pageSize, false, args.margin);
  const landscape = pageSize(args.pageSize, true, args.margin);
  const book = openWorkbook(file);
  const { listed } = book;
  const wanted = String(args.sheets).split(',').map((part) => part.trim()).filter(Boolean);
  let chosen = wanted.length > 0 ? wanted.map((want) => findSheet(listed, want, 'sheets')) : listed.filter((sheet) => !sheet.hidden);
  const hiddenSkipped = wanted.length > 0 ? 0 : listed.length - chosen.length;
  const chartSheets = chosen.filter((sheet) => sheet.chart).length;
  chosen = chosen.filter((sheet) => !sheet.chart);
  if (chosen.length === 0) throw new ToolError(`${file.name} has no visible worksheet to convert; name a hidden sheet in "sheets" to include it`);

  const notes: Notes = { storedValues: 0, uncachedFormulas: 0 };
  const doc = await newPdf();
  const style = await makeStyle(doc, { ...args, lineHeight: 1.3 }, platform, attempt);
  const report: { sheet: string; rows: number; columns: number; firstCell: string; pages: number; orientation: string; fontSize: number }[] = [];
  let cellsSoFar = 0;
  let merged = 0;
  let drawings = 0;

  for (const entry of chosen) {
    const sheet = loadSheet(file, book, entry, notes, style.guard.clean(entry.name));
    // Text is checked once here, in sheet order, so that replaced characters are counted once.
    for (const cells of sheet.rows.values()) for (const shown of cells.values()) shown.text = style.guard.clean(shown.text);
    merged += sheet.merged;
    if (sheet.hasDrawing) drawings++;
    const pagesBefore = doc.getPageCount();
    const title: Block = { kind: 'text', spans: [{ text: sheet.name }], heading: 3 };
    if (sheet.maxRow < 0) {
      new Renderer(doc, portrait, args.margin, style).render([title, { kind: 'text', spans: [{ text: '(empty sheet)', italic: true }] }]);
      report.push({ sheet: sheet.name, rows: 0, columns: 0, firstCell: '', pages: doc.getPageCount() - pagesBefore, orientation: 'portrait', fontSize: args.fontSize });
      continue;
    }
    const rowCount = sheet.maxRow - sheet.minRow + 1;
    const columnCount = sheet.maxCol - sheet.minCol + 1;
    cellsSoFar += rowCount * columnCount;
    if (cellsSoFar > MAX_CELLS) {
      throw new ToolError(`The sheet "${sheet.name}" spans ${rowCount} rows x ${columnCount} columns (${columnName(sheet.minCol)}${sheet.minRow + 1} to ${columnName(sheet.maxCol)}${sheet.maxRow + 1}), `
        + `which takes the workbook past the limit of ${MAX_CELLS.toLocaleString('en-US')} cells; choose fewer sheets with "sheets", or delete stray cells far from the data`);
    }
    const tableFor = (fromCol: number, toCol: number): TableBlock => {
      const rows: TableCell[][] = [];
      for (let r = sheet.minRow; r <= sheet.maxRow; r++) {
        const cells = sheet.rows.get(r);
        const row: TableCell[] = [];
        for (let c = fromCol; c <= toCol; c++) {
          const shown = cells?.get(c);
          row.push({ content: shown ? [[{ text: shown.text }]] : [], align: shown?.numeric ? 'right' : 'left', header: args.headerRow && r === sheet.minRow && sheet.maxRow > sheet.minRow });
        }
        rows.push(row);
      }
      return { kind: 'table', rows, headerRows: args.headerRow && rows.length > 1 ? 1 : 0, fontSize: args.fontSize, minFontSize: Math.min(6, args.fontSize) };
    };
    // Measure the whole sheet as one table to choose the orientation.
    const whole = tableFor(sheet.minCol, sheet.maxCol);
    let size = args.orientation === 'landscape' ? landscape : portrait;
    if (args.orientation === 'auto') {
      const scratch = new Renderer(await newPdf(), portrait, args.margin, style, { dry: true });
      if (scratch.naturalTableWidth(whole, args.fontSize) > portrait[0] - 2 * args.margin) size = landscape;
    }
    // More columns than can each have a legible width are split into groups, one after the other.
    const perPart = Math.max(1, Math.floor((size[0] - 2 * args.margin) / MIN_COLUMN));
    const blocks: Block[] = [];
    if (columnCount <= perPart) blocks.push(title, whole);
    else {
      for (let from = sheet.minCol; from <= sheet.maxCol; from += perPart) {
        const to = Math.min(from + perPart - 1, sheet.maxCol);
        if (from > sheet.minCol) blocks.push({ kind: 'pageBreak' });
        blocks.push({ kind: 'text', spans: [{ text: `${sheet.name} (columns ${columnName(from)}-${columnName(to)})` }], heading: 3 }, tableFor(from, to));
      }
    }
    new Renderer(doc, size, args.margin, style).render(blocks);
    report.push({ sheet: sheet.name, rows: rowCount, columns: columnCount, firstCell: `${columnName(sheet.minCol)}${sheet.minRow + 1}`, pages: doc.getPageCount() - pagesBefore, orientation: size === landscape ? 'landscape' : 'portrait', fontSize: args.fontSize });
  }

  const remarks = [
    notes.storedValues ? `${plural(notes.storedValues, 'cell')} with a number format that is not supported show${notes.storedValues === 1 ? 's' : ''} the stored value` : '',
    notes.uncachedFormulas ? `${plural(notes.uncachedFormulas, 'formula')} without a stored result left empty` : '',
    merged ? `${plural(merged, 'merged range')} shown as separate cells, value in the first` : '',
    hiddenSkipped ? `${plural(hiddenSkipped, 'hidden sheet')} skipped` : '', chartSheets ? `${plural(chartSheets, 'chart sheet')} skipped` : '',
    drawings ? `charts and pictures on ${plural(drawings, 'sheet')} dropped` : '', replacedNote(style.guard),
  ].filter(Boolean);
  const note = `${report.map((r) => `  ${r.sheet}: ${r.rows} x ${r.columns} cells${r.rows ? ` from ${r.firstCell}` : ''}, ${plural(r.pages, 'page')}, ${r.orientation}`).join('\n')}`
    + `\nCell values in a plain table; the styling and layout of the workbook are not reproduced.${remarks.length ? `\n${remarks.join('; ')}` : ''}`;
  return pdfResult(doc, `${stem(file.name)}.pdf`, {
    sheets: report.map(({ fontSize: _fontSize, ...rest }) => rest), ...notes, mergedRanges: merged, hiddenSheetsSkipped: hiddenSkipped, chartSheetsSkipped: chartSheets, replacedCharacters: style.guard.replaced,
  }, note);
}

