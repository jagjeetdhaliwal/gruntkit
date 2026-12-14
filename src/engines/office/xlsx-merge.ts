// Several Excel workbooks into one: every chosen sheet side by side as its own sheet, or all their
// rows stacked into a single sheet with the columns lined up by header.
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { columnName, findSheet, loadSheet, openWorkbook, type Notes, type SheetData, type Shown } from './xlsx.ts';
import { XLSX_MIME, sheetNames, writeXlsx, type OutCell, type OutSheet } from './xlsx-write.ts';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const stemOf = (name: string) => name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'workbook';

/** A read cell as a cell to write: the stored value with its number format. */
function outCell(cell: Shown | undefined): OutCell | undefined {
  if (!cell) return undefined;
  if (cell.kind === 'error') return { value: String(cell.value), kind: 'error' };
  if (cell.kind === 'number') return { value: cell.value as number, ...(cell.format && cell.format !== 'General' ? { format: cell.format } : {}) };
  if (cell.kind === 'boolean') return { value: cell.value as boolean };
  return { value: String(cell.value) };
}

/** The used range of a sheet as rows of cells, starting at its first used row and column. */
function grid(sheet: SheetData): (OutCell | undefined)[][] {
  const rows: (OutCell | undefined)[][] = [];
  for (let r = sheet.minRow; r <= sheet.maxRow; r++) {
    const cells = sheet.rows.get(r);
    const row: (OutCell | undefined)[] = [];
    for (let c = sheet.minCol; c <= sheet.maxCol; c++) row.push(outCell(cells?.get(c)));
    rows.push(row);
  }
  return rows;
}

const headerText = (cell: OutCell | undefined, column: number): string => {
  const text = cell === undefined ? '' : String(cell.value).trim();
  return text || `Column ${columnName(column)}`;
};

interface Picked { file: FileData; sheet: SheetData; rows: (OutCell | undefined)[][] }

export const excelMerge: Engine = {
  id: 'excel-merge',
  outputsFiles: true,
  params: {
    inputs: { type: 'file', multiple: true, required: true, accept: ['.xlsx', '.xlsm'], description: 'Two or more Excel workbooks (.xlsx or .xlsm), in the order wanted; one workbook with several sheets also works with mode "stack".' },
    mode: { type: 'enum', values: ['sheets', 'stack'], default: 'sheets', description: 'sheets: one workbook holding every chosen sheet as its own sheet. stack: one sheet holding the rows of every chosen sheet, one after another.' },
    sheets: { type: 'string', default: '', description: 'Which sheets to take from each workbook: comma-separated names or 1-based positions (such as "1" for the first); empty takes every visible worksheet.' },
    header: { type: 'boolean', default: true, description: 'For "stack": the first used row of each sheet is a header. Columns are lined up by header name, ignoring capitals and spacing (the first spelling seen is kept), and the header is written once; a column missing from a sheet is left empty for its rows. Off stacks the rows as they are.' },
    sourceColumn: { type: 'string', default: '', description: 'For "stack": name of an extra first column holding the file and sheet each row came from; empty adds none.' },
    name: { type: 'string', default: 'merged', description: 'Name of the new workbook, without .xlsx.' },
  },
  run({ inputs, mode, sheets: wanted, header, sourceColumn, name }) {
    const files = inputs as FileData[];
    if (mode === 'sheets' && files.length < 2) throw new ToolError('Give two or more workbooks to merge (or use mode "stack" to put the sheets of one workbook together)');
    const notes: Notes = { storedValues: 0, uncachedFormulas: 0 };
    const picked: Picked[] = [];
    let merged = 0;
    for (const file of files) {
      const book = openWorkbook(file);
      const list = String(wanted).trim()
        ? String(wanted).split(',').map((part) => part.trim()).filter(Boolean).map((part) => {
          try {
            return findSheet(book.listed, part, 'sheets');
          } catch (error) {
            throw new ToolError(`${file.name}: ${(error as Error).message}`);
          }
        })
        : book.listed.filter((sheet) => !sheet.hidden && !sheet.chart);
      for (const entry of list) {
        if (entry.chart) throw new ToolError(`${file.name}: "${entry.name}" is a chart sheet, which has no cells`);
        const sheet = loadSheet(file, book, entry, notes);
        merged += sheet.merged;
        picked.push({ file, sheet, rows: sheet.maxRow < 0 ? [] : grid(sheet) });
      }
    }
    if (picked.length === 0) throw new ToolError('None of the workbooks has a visible worksheet; name the sheets in "sheets"');
    const out: OutSheet[] = [];
    const report: { file: string; sheet: string; rows: number; to: string }[] = [];
    if (mode === 'sheets') {
      const perFile = new Map<FileData, number>();
      for (const p of picked) perFile.set(p.file, (perFile.get(p.file) ?? 0) + 1);
      // A workbook giving one sheet names it after the file; several are "file - sheet".
      const names = sheetNames(picked.map((p) => (perFile.get(p.file) === 1 ? stemOf(p.file.name) : `${stemOf(p.file.name)} - ${p.sheet.name}`)));
      picked.forEach((p, i) => {
        out.push({ name: names[i]!, rows: p.rows });
        report.push({ file: p.file.name, sheet: p.sheet.name, rows: p.rows.length, to: names[i]! });
      });
    } else {
      const extra = String(sourceColumn);
      const rows: (OutCell | undefined)[][] = [];
      const label = (p: Picked) => ({ value: files.length > 1 ? `${p.file.name} / ${p.sheet.name}` : p.sheet.name });
      if (header) {
        // Headings match ignoring capitals and spacing ("Email" and " email"), as exports of the same data
        // differ so; the first spelling seen is the one written.
        const fold = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();
        const columns: string[] = [];
        const keys: string[] = [];
        const maps = picked.map((p) => {
          const names = (p.rows[0] ?? []).map((cell, c) => headerText(cell, p.sheet.minCol + c));
          const seen = new Set<string>();
          return names.map((text) => {
            // A repeated heading within one sheet stays a separate column.
            let shown = text;
            for (let n = 2; seen.has(fold(shown)); n++) shown = `${text} (${n})`;
            const key = fold(shown);
            seen.add(key);
            if (!keys.includes(key)) { keys.push(key); columns.push(shown); }
            return key;
          });
        });
        if (extra && keys.includes(fold(extra))) throw new ToolError(`A column named "${extra}" already exists; choose another "sourceColumn"`);
        rows.push([...(extra ? [{ value: extra }] : []), ...columns.map((value) => ({ value }))]);
        picked.forEach((p, i) => {
          const at = keys.map((key) => maps[i]!.indexOf(key));
          for (const row of p.rows.slice(1)) rows.push([...(extra ? [label(p)] : []), ...at.map((c) => (c < 0 ? undefined : row[c]))]);
          report.push({ file: p.file.name, sheet: p.sheet.name, rows: Math.max(0, p.rows.length - 1), to: 'stacked' });
        });
      } else {
        for (const p of picked) {
          for (const row of p.rows) rows.push(extra ? [label(p), ...row] : row);
          report.push({ file: p.file.name, sheet: p.sheet.name, rows: p.rows.length, to: 'stacked' });
        }
      }
      out.push({ name: 'Merged', rows });
    }
    const bytes = writeXlsx(out);
    const fileName = `${String(name).replace(/^.*[\\/]/, '').replace(/\.xlsx$/i, '').replace(/[\u0000-\u001f<>:"|?*]/g, '_').trim() || 'merged'}.xlsx`;
    const remarks = [
      notes.uncachedFormulas ? `${plural(notes.uncachedFormulas, 'formula')} without a stored result left empty` : '',
      merged ? `${plural(merged, 'merged range')} unmerged: the value stays in the first cell` : '',
    ].filter(Boolean);
    const lines = report.map((r) => `  ${r.file} / ${r.sheet}: ${plural(r.rows, 'row')}${mode === 'sheets' ? ` -> sheet "${r.to}"` : ''}`);
    // Mode sheets: one output sheet per sheet read, so the count is said once.
    const total = mode === 'stack' ? `, ${plural(out[0]!.rows.length, 'row')} in one sheet` : '';
    return {
      text: [`${fileName}: ${plural(picked.length, 'sheet')} from ${plural(files.length, 'workbook')}${total}`, ...lines,
        'Cell values and number formats are kept; formulas become their stored results, and fonts, colours, column widths, merged cells, charts and pictures are not carried over.',
        ...remarks].join('\n'),
      data: { file: fileName, mode, sheets: report, rows: out.reduce((sum, sheet) => sum + sheet.rows.length, 0), uncachedFormulas: notes.uncachedFormulas, mergedRanges: merged },
      files: [{ name: fileName, type: XLSX_MIME, bytes }],
    };
  },
};
