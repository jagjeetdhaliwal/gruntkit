// Small table jobs: transpose, random sample, pivot, tables to Markdown and HTML, HTML tables and
// SQL INSERT statements back to CSV, masking personal columns, and tidying a list of email addresses.
import { ToolError, type Engine, type Param } from '../../registry.ts';
import { parseCsv } from '../json-csv.ts';
import { decodeEntities, parseHtml, type El, type Node } from '../text/html.ts';
import { columnIndex, columnList, decimalCommaIn, oneColumnWarning, pickDelimiter, readAmount, readTable, resolveDelimiter, round12, stripBom, writeCsv } from './csv.ts';
import { maxOf, minOf, pushAll } from '../extremes.ts';
import { repeatedKeys, repeatNote } from '../json.ts';
import { describeJsonError } from './json-tools.ts';
import { displayWidth } from '../text/shared.ts';

const inputParam: Param = { type: 'text', required: true, description: 'The CSV text; the first row is the header.' };
/** For CSV read in: "auto" finds the separator from the first line. */
const delimiterParam: Param = { type: 'string', default: 'auto', description: 'Field separator, one character (use \\t for tab), or auto to pick comma, semicolon, tab or bar from the first line.' };
/** For CSV written out. */
const outDelimiterParam: Param = { type: 'string', default: ',', description: 'Field separator, one character (use \\t for tab).' };
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
const asNumber = (text: string): number | undefined => (NUMBER.test(text.trim()) ? Number(text.trim()) : undefined);
const show = (n: number) => String(round12(n));

/** mulberry32: the same seed always gives the same sequence. */
function seeded(seed: number): (bound: number) => number {
  let state = seed >>> 0;
  return (bound) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) % bound;
  };
}

/** Every row of delimited text, blank lines left out, padded to the widest row. */
function readRows(input: string, delimiter: string): string[][] {
  const rows = parseCsv(stripBom(input), delimiter).filter((row) => !(row.length === 1 && row[0] === ''));
  if (rows.length === 0) throw new ToolError('The CSV is empty');
  const width = maxOf(rows.map((row) => row.length));
  return rows.map((row) => (row.length < width ? [...row, ...Array<string>(width - row.length).fill('')] : row));
}

// ---------------------------------------------------------------- transpose

export const csvTranspose: Engine = {
  id: 'csv-transpose',
  params: { input: { type: 'text', required: true, description: 'The CSV text.' }, delimiter: { ...delimiterParam, description: `${delimiterParam.description} The output uses the same separator.` } },
  run({ input, delimiter }) {
    const sep = pickDelimiter(delimiter, input);
    const rows = readRows(input, sep);
    const width = rows[0]!.length;
    const out = Array.from({ length: width }, (_, c) => rows.map((row) => row[c]!));
    const note = oneColumnWarning(stripBom(input), rows, sep);
    return { text: writeCsv(out, sep), data: { rows: out.length, columns: rows.length, delimiter: sep }, ...(note ? { note } : {}) };
  },
};

// ---------------------------------------------------------------- sample

export const csvSample: Engine = {
  id: 'csv-sample',
  params: {
    input: inputParam,
    delimiter: delimiterParam,
    count: { type: 'number', default: 10, description: 'How many data rows to pick; all of them when the CSV has fewer.' },
    percent: { type: 'number', default: 0, description: 'Pick this percentage of the rows instead (rounded to the nearest row); 0 uses "count".' },
    seed: { type: 'number', description: 'Seed for the random choice, a whole number: the same seed and CSV always give the same rows. Omitted, a new random seed is used each time and reported, so the draw can be repeated.' },
    keepOrder: { type: 'boolean', default: true, description: 'Keep the picked rows in their original order; off lists them in the order drawn.' },
  },
  run({ input, delimiter, count, percent, seed: given, keepOrder }) {
    const sep = pickDelimiter(delimiter, input);
    const { header, rows } = readTable(input, sep);
    const seed = given ?? Math.floor(Math.random() * 1_000_000);
    if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new ToolError('"seed" must be a whole number from 0 to 4294967295');
    let want: number;
    if (percent) {
      if (!(percent > 0 && percent <= 100)) throw new ToolError('"percent" must be more than 0 and at most 100');
      // A small percentage of a short file still picks one row rather than none.
      want = rows.length ? Math.max(1, Math.round((rows.length * percent) / 100)) : 0;
    } else {
      if (!Number.isInteger(count) || count < 1) throw new ToolError('"count" must be a whole number, 1 or more');
      want = Math.min(count, rows.length);
    }
    // A partial Fisher-Yates shuffle: every set of rows is equally likely.
    const next = seeded(seed);
    const order = rows.map((_, i) => i);
    for (let i = 0; i < want; i++) {
      const j = i + next(order.length - i);
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
    const picked = order.slice(0, want);
    if (keepOrder) picked.sort((a, b) => a - b);
    const note = `${plural(want, 'row')} of ${rows.length} picked with seed ${seed}${given === undefined ? ' (give this seed to draw the same rows again)' : ''}.`;
    return { text: writeCsv([header, ...picked.map((i) => rows[i]!)], sep), data: { rows: want, from: rows.length, seed, picked: picked.map((i) => i + 2) }, note };
  },
};

// ---------------------------------------------------------------- pivot

export const PIVOT_AGGREGATES = ['sum', 'count', 'mean', 'min', 'max', 'count-distinct'] as const;
export type PivotAggregate = (typeof PIVOT_AGGREGATES)[number];

export interface Pivot {
  header: string[];
  rows: string[][];
  skipped: number;
  /** The rows left out because the value was not a number: 0-based index into the rows given, and the value. */
  skippedRows: { index: number; value: string }[];
}

const natural = (a: string, b: string) => {
  const x = asNumber(a), y = asNumber(b);
  if (x !== undefined && y !== undefined) return x - y;
  return a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' }) || (a < b ? -1 : a > b ? 1 : 0);
};

/** Group rows by the row fields (and spread over the distinct values of one column field), folding a value column. */
export function pivotTable(header: string[], rows: string[][], rowFields: number[], columnField: number, valueField: number, aggregate: PivotAggregate, totals: boolean, sort: boolean, decimalComma = false): Pivot {
  const numeric = aggregate !== 'count' && aggregate !== 'count-distinct';
  // Values as people write them: 1,234.50, $2,000, 15% (as 15), or 1.234,50 with a decimal comma.
  const valueOf = (text: string): number | undefined => readAmount(text, decimalComma)?.value;
  const skippedRows: { index: number; value: string }[] = [];
  const cells = new Map<string, Map<string, string[]>>();
  const rowKeys: string[][] = [];
  const rowSeen = new Set<string>();
  const colKeys: string[] = [];
  for (const [index, row] of rows.entries()) {
    const value = valueField >= 0 ? row[valueField]! : '';
    if (numeric && valueOf(value) === undefined) { skippedRows.push({ index, value }); continue; }
    const parts = rowFields.map((i) => row[i]!);
    const rowKey = JSON.stringify(parts);
    if (!rowSeen.has(rowKey)) { rowSeen.add(rowKey); rowKeys.push(parts); }
    const col = columnField >= 0 ? row[columnField]! : '';
    if (!colKeys.includes(col)) colKeys.push(col);
    let byCol = cells.get(rowKey);
    if (!byCol) cells.set(rowKey, (byCol = new Map()));
    const list = byCol.get(col);
    if (list) list.push(value); else byCol.set(col, [value]);
  }
  if (sort) {
    rowKeys.sort((a, b) => { for (let i = 0; i < a.length; i++) { const d = natural(a[i]!, b[i]!); if (d) return d; } return 0; });
    colKeys.sort(natural);
  }
  const fold = (list: string[]): string => {
    if (list.length === 0) return '';
    if (aggregate === 'count') return String(list.length);
    if (aggregate === 'count-distinct') return String(new Set(list).size);
    const numbers = list.map((v) => valueOf(v)!);
    if (aggregate === 'min') return show(minOf(numbers));
    if (aggregate === 'max') return show(maxOf(numbers));
    const sum = numbers.reduce((a, b) => a + b, 0);
    return show(aggregate === 'mean' ? sum / numbers.length : sum);
  };
  const valueName = aggregate === 'count' ? 'count' : `${aggregate} of ${header[valueField]}`;
  const columnHeads = columnField >= 0 ? colKeys.map((key) => key || '(empty)') : [valueName];
  const showTotals = totals && columnField >= 0;
  const out: string[][] = rowKeys.map((parts) => {
    const byCol = cells.get(JSON.stringify(parts))!;
    const values = colKeys.map((col) => fold(byCol.get(col) ?? []));
    return [...parts.map((p) => p || '(empty)'), ...values, ...(showTotals ? [fold([...byCol.values()].flat())] : [])];
  });
  if (totals && rowKeys.length > 1) {
    const all = (col?: string) => rowKeys.flatMap((parts) => {
      const byCol = cells.get(JSON.stringify(parts))!;
      return col === undefined ? [...byCol.values()].flat() : byCol.get(col) ?? [];
    });
    out.push(['Total', ...Array<string>(Math.max(0, rowFields.length - 1)).fill(''), ...colKeys.map((col) => fold(all(col))), ...(showTotals ? [fold(all())] : [])]);
  }
  return { header: [...rowFields.map((i) => header[i]!), ...columnHeads, ...(showTotals ? ['Total'] : [])], rows: out, skipped: skippedRows.length, skippedRows };
}

export const csvPivot: Engine = {
  id: 'csv-pivot',
  params: {
    input: inputParam,
    delimiter: delimiterParam,
    rows: { type: 'string', required: true, description: 'Column (or comma-separated columns) whose values become the rows of the pivot table.' },
    columns: { type: 'string', default: '', description: 'Column whose distinct values become the columns; empty gives a single value column.' },
    values: { type: 'string', default: '', description: 'Column holding the numbers to fold; not needed for count.' },
    aggregate: { type: 'enum', values: PIVOT_AGGREGATES, default: 'sum', description: 'How the values in each cell are folded: sum, count of rows, mean, min, max, or count of distinct values.' },
    totals: { type: 'boolean', default: true, description: 'Add a Total column and a Total row.' },
    sort: { type: 'boolean', default: true, description: 'Sort row and column labels (numbers by value, text in natural order); off keeps the order they first appear in.' },
  },
  run({ input, delimiter, rows: rowList, columns, values, aggregate, totals, sort }) {
    const sep = pickDelimiter(delimiter, input);
    const table = readTable(input, sep);
    if (String(rowList).trim() === '') throw new ToolError('"rows" is empty; name the column to group rows by');
    const rowFields = columnList(table.header, rowList);
    const columnField = String(columns).trim() ? columnIndex(table.header, columns) : -1;
    const needsValues = aggregate !== 'count';
    if (needsValues && String(values).trim() === '') throw new ToolError(`"values" is empty; name the column to ${aggregate === 'count-distinct' ? 'count distinct values of' : `take the ${aggregate} of`}, or use aggregate "count"`);
    const valueField = String(values).trim() ? columnIndex(table.header, values) : -1;
    const decimalComma = valueField >= 0 && decimalCommaIn(table.rows.map((row) => row[valueField]!), sep);
    const pivot = pivotTable(table.header, table.rows, rowFields, columnField, valueField, aggregate as PivotAggregate, totals, sort, decimalComma);
    const first = pivot.skippedRows.find((s) => s.value.trim() !== '');
    if (pivot.rows.length === 0) {
      throw new ToolError(`No row of "${table.header[valueField]}" holds a number to ${aggregate}${first ? `; "${first.value}" (row ${first.index + 2}) is not read as one` : ''}`);
    }
    // Every row left out is named, so a total is never quietly short.
    const listed = pivot.skippedRows.slice(0, 10).map((s) => (s.value.trim() === '' ? `row ${s.index + 2} (empty)` : `"${s.value}" (row ${s.index + 2})`));
    const note = pivot.skipped
      ? `${plural(pivot.skipped, 'row')} left out because "${table.header[valueField]}" is not a number: ${listed.join(', ')}${pivot.skipped > listed.length ? `, and ${pivot.skipped - listed.length} more` : ''}. Row 1 is the header.`
      : '';
    // A semicolon file with decimal commas gets its results written the same way.
    const body = decimalComma && sep === ';'
      ? pivot.rows.map((row) => row.map((cell, c) => (c >= rowFields.length && NUMBER.test(cell) ? cell.replace('.', ',') : cell)))
      : pivot.rows;
    return {
      text: writeCsv([pivot.header, ...body], sep),
      data: { rows: pivot.rows.length, columns: pivot.header.length, skippedRows: pivot.skipped, ...(pivot.skipped ? { skipped: pivot.skippedRows.map((s) => ({ row: s.index + 2, value: s.value })) } : {}) },
      ...(note ? { note } : {}),
    };
  },
};

// ---------------------------------------------------------------- JSON or CSV to a table

/** Read JSON (an array of objects or of arrays) or CSV into a header and rows of text. */
function readTabular(input: string, from: string, delimiter: string): { header: string[]; rows: string[][]; kinds: ('number' | 'text')[]; note: string; extra: Record<string, unknown> } {
  const source = stripBom(input).trim();
  if (!source) throw new ToolError('"input" is empty; paste JSON or CSV');
  const isJson = from === 'json' || (from === 'auto' && /^[[{]/.test(source));
  let header: string[];
  let rows: string[][];
  let note = '';
  let extra: Record<string, unknown> = {};
  if (isJson) {
    let parsed: unknown;
    try { parsed = JSON.parse(source); } catch (error) { throw new ToolError(`Invalid JSON: ${describeJsonError(source) ?? (error as Error).message}`); }
    // JSON.parse keeps only the last of a repeated key: say so rather than lose a value quietly.
    const repeats = repeatedKeys(source);
    if (repeats.length) { note = repeatNote(repeats, 'Only the last value of each is in the table.'); extra = { duplicateKeys: repeats }; }
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) parsed = [parsed];
    if (!Array.isArray(parsed)) throw new ToolError('Expected a JSON array of objects (or of arrays)');
    const cell = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
    if (parsed.length > 0 && parsed.every((item) => Array.isArray(item))) {
      header = (parsed[0] as unknown[]).map(cell);
      rows = (parsed.slice(1) as unknown[][]).map((row) => row.map(cell));
    } else {
      if (parsed.some((item) => item === null || typeof item !== 'object' || Array.isArray(item))) throw new ToolError('Expected a JSON array of objects (or of arrays)');
      header = [...new Set((parsed as Record<string, unknown>[]).flatMap((item) => Object.keys(item)))];
      rows = (parsed as Record<string, unknown>[]).map((item) => header.map((key) => cell(item[key])));
    }
  } else {
    const sep = pickDelimiter(delimiter, source);
    const all = readRows(source, sep);
    note = oneColumnWarning(source, all, sep);
    extra = { delimiter: sep };
    header = all[0]!;
    rows = all.slice(1);
  }
  const width = maxOf(rows.map((row) => row.length), header.length);
  while (header.length < width) header.push('');
  rows = rows.map((row) => Array.from({ length: width }, (_, i) => row[i] ?? ''));
  const kinds = header.map((_, c) => (rows.some((row) => row[c]!.trim() !== '') && rows.every((row) => row[c]!.trim() === '' || asNumber(row[c]!) !== undefined) ? 'number' : 'text') as 'number' | 'text');
  return { header, rows, kinds, note, extra };
}

export const tableToMarkdown: Engine = {
  id: 'table-to-markdown',
  // Padded columns only line up when lines are not wrapped.
  display: { pre: true },
  params: {
    input: { type: 'text', required: true, description: 'A JSON array of objects (or of arrays, the first being the header), or CSV with a header row.' },
    from: { type: 'enum', values: ['auto', 'json', 'csv'], default: 'auto', description: 'What the input is; auto reads text starting with [ or { as JSON, anything else as CSV.' },
    delimiter: delimiterParam,
    align: { type: 'enum', values: ['auto', 'left', 'center', 'right', 'none'], default: 'auto', description: 'Column alignment: auto puts numeric columns on the right and the rest on the left; none leaves the alignment row plain.' },
    pad: { type: 'boolean', default: true, description: 'Pad cells with spaces so the columns line up in plain text.' },
  },
  run({ input, from, delimiter, align, pad }) {
    const { header, rows, kinds, note, extra } = readTabular(String(input), String(from), String(delimiter));
    // A pipe would end the cell and a line break the row, so they are escaped; <, > and & become entities, so
    // text such as List<String> shows as written instead of being read as an HTML tag.
    const esc = (text: string) => text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r?\n/g, '<br>');
    const head = header.map(esc);
    const body = rows.map((row) => row.map(esc));
    // Widths are display columns, so Chinese text and emoji (two columns each) line up too.
    const widths = head.map((h, c) => (pad ? maxOf(body.map((row) => displayWidth(row[c]!)), Math.max(3, displayWidth(h))) : 3));
    const sides = head.map((_, c) => (align === 'auto' ? (kinds[c] === 'number' ? 'right' : 'left') : align));
    const fill = (text: string, c: number) => {
      if (!pad) return text;
      const gap = widths[c]! - displayWidth(text);
      if (sides[c] === 'right') return ' '.repeat(gap) + text;
      if (sides[c] === 'center') return ' '.repeat(Math.floor(gap / 2)) + text + ' '.repeat(Math.ceil(gap / 2));
      return text + ' '.repeat(gap);
    };
    const rule = (c: number) => {
      const w = widths[c]!;
      switch (sides[c]) {
        case 'left': return `:${'-'.repeat(w - 1)}`;
        case 'right': return `${'-'.repeat(w - 1)}:`;
        case 'center': return `:${'-'.repeat(w - 2)}:`;
        default: return '-'.repeat(w);
      }
    };
    const line = (cells: string[]) => `| ${cells.map(fill).join(' | ')} |`;
    const text = [line(head), `| ${head.map((_, c) => rule(c)).join(' | ')} |`, ...body.map(line)].join('\n');
    return { text, data: { rows: rows.length, columns: header.length, ...extra }, ...(note ? { note } : {}) };
  },
};

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const tableToHtml: Engine = {
  id: 'table-to-html',
  params: {
    input: { type: 'text', required: true, description: 'A JSON array of objects (or of arrays, the first being the header), or CSV with a header row.' },
    from: { type: 'enum', values: ['auto', 'json', 'csv'], default: 'auto', description: 'What the input is; auto reads text starting with [ or { as JSON, anything else as CSV.' },
    delimiter: delimiterParam,
    className: { type: 'string', default: '', description: 'A class attribute for the <table>; empty adds none.' },
    caption: { type: 'string', default: '', description: 'A <caption> for the table; empty adds none.' },
    document: { type: 'boolean', default: false, description: 'Return a whole HTML page with simple styling, rather than just the <table>.' },
  },
  run({ input, from, delimiter, className, caption, document }) {
    const { header, rows, kinds, note, extra } = readTabular(String(input), String(from), String(delimiter));
    const cell = (tag: string, text: string, c: number) => `<${tag}${kinds[c] === 'number' && tag === 'td' ? ' class="num"' : ''}>${escapeHtml(text).replace(/\r?\n/g, '<br>')}</${tag}>`;
    const lines = [
      `<table${className ? ` class="${escapeHtml(String(className))}"` : ''}>`,
      ...(caption ? [`  <caption>${escapeHtml(String(caption))}</caption>`] : []),
      '  <thead>',
      `    <tr>${header.map((h) => `<th scope="col">${escapeHtml(h)}</th>`).join('')}</tr>`,
      '  </thead>',
      '  <tbody>',
      ...rows.map((row) => `    <tr>${row.map((text, c) => cell('td', text, c)).join('')}</tr>`),
      '  </tbody>',
      '</table>',
    ];
    let html = lines.join('\n');
    if (document) {
      html = ['<!doctype html>', '<html lang="en">', '<head>', '<meta charset="utf-8">', `<title>${escapeHtml(String(caption) || 'Table')}</title>`,
        '<style>body{font-family:system-ui,sans-serif;margin:2rem}table{border-collapse:collapse}th,td{border:1px solid #ccc;padding:.35rem .6rem;text-align:left;vertical-align:top}th{background:#f3f4f6}td.num{text-align:right;font-variant-numeric:tabular-nums}</style>',
        '</head>', '<body>', html, '</body>', '</html>'].join('\n');
    }
    return { text: html, data: { rows: rows.length, columns: header.length, ...extra }, ...(note ? { note } : {}) };
  },
};

// ---------------------------------------------------------------- HTML tables to CSV

const DROPPED = new Set(['script', 'style', 'template', 'noscript', 'head', 'title']);
const BLOCKS = new Set(['p', 'div', 'li', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'dl', 'dt', 'dd', 'section', 'article']);

/** The text of a cell: whitespace collapsed, <br> and block elements giving line breaks. */
function cellText(el: El): string {
  let out = '';
  const walk = (node: Node) => {
    if (typeof node === 'string') { out += decodeEntities(node.replace(/[ \t\n\r\f]+/g, ' ')); return; }
    if (DROPPED.has(node.name) || node.name === 'table') return;
    if (node.name === 'br') { out += '\n'; return; }
    if (node.name === 'img') { out += node.attrs.alt ?? ''; return; }
    const block = BLOCKS.has(node.name);
    if (block && out && !out.endsWith('\n')) out += '\n';
    node.children.forEach(walk);
    if (block && out && !out.endsWith('\n')) out += '\n';
  };
  el.children.forEach(walk);
  return out.split('\n').map((line) => line.replace(/ +/g, ' ').trim()).join('\n').replace(/\n{2,}/g, '\n').trim();
}

/** Tables in document order, outer ones before the tables nested in their cells; `parents` gets the index of each one's enclosing table (-1 for none). */
function findTables(node: Node, out: El[] = [], parents: number[] = [], inside = -1): El[] {
  if (typeof node === 'string') return out;
  let here = inside;
  if (node.name === 'table') { out.push(node); parents.push(inside); here = out.length - 1; }
  node.children.forEach((kid) => findTables(kid, out, parents, here));
  return out;
}

/** The rows of one table (not of tables nested inside it). */
function tableRows(table: El): El[] {
  const rows: El[] = [];
  const walk = (node: El) => {
    for (const kid of node.children) {
      if (typeof kid === 'string') continue;
      if (kid.name === 'tr') rows.push(kid);
      else if (kid.name === 'thead' || kid.name === 'tbody' || kid.name === 'tfoot') walk(kid);
    }
  };
  walk(table);
  return rows;
}

/** A table as a grid, with cells spanning several rows or columns filled in by `fill`. */
function tableGrid(table: El, repeat: boolean): string[][] {
  const grid: string[][] = [];
  const taken: boolean[][] = [];
  tableRows(table).forEach((tr, r) => {
    grid[r] ??= [];
    taken[r] ??= [];
    let c = 0;
    for (const cell of tr.children) {
      if (typeof cell === 'string' || (cell.name !== 'td' && cell.name !== 'th')) continue;
      while (taken[r]![c]) c++;
      const text = cellText(cell);
      const across = Math.min(1000, Math.max(1, Number.parseInt(cell.attrs.colspan ?? '1', 10) || 1));
      const down = Math.min(1000, Math.max(1, Number.parseInt(cell.attrs.rowspan ?? '1', 10) || 1));
      for (let dr = 0; dr < down; dr++) {
        grid[r + dr] ??= [];
        taken[r + dr] ??= [];
        for (let dc = 0; dc < across; dc++) {
          grid[r + dr]![c + dc] = dr === 0 && dc === 0 ? text : repeat ? text : '';
          taken[r + dr]![c + dc] = true;
        }
      }
      c += across;
    }
  });
  const width = maxOf(grid.map((row) => row.length), 0);
  return grid.map((row) => Array.from({ length: width }, (_, i) => row[i] ?? '')).filter((row) => row.length > 0);
}

export const htmlTableToCsv: Engine = {
  id: 'html-table-to-csv',
  params: {
    input: { type: 'text', required: true, description: 'HTML holding one or more <table> elements, such as a saved web page or a copied table\'s source.' },
    table: { type: 'number', default: 1, description: 'Which table to convert, counting from 1 in document order (nested tables count too).' },
    spans: { type: 'enum', values: ['repeat', 'empty'], default: 'repeat', description: 'For a cell spanning several rows or columns: repeat its text in every cell it covers, or leave the covered cells empty.' },
    delimiter: outDelimiterParam,
  },
  run({ input, table, spans, delimiter }) {
    const sep = resolveDelimiter(delimiter);
    const parents: number[] = [];
    const tables = findTables(parseHtml(String(input)), [], parents);
    if (tables.length === 0) throw new ToolError('The HTML holds no <table>');
    if (!Number.isInteger(table) || table < 1 || table > tables.length) throw new ToolError(`"table" must be from 1 to ${tables.length}; the HTML has ${plural(tables.length, 'table')}`);
    const grid = tableGrid(tables[table - 1]!, spans === 'repeat');
    if (grid.length === 0) throw new ToolError(`Table ${table} has no rows`);
    const summary = tables.map((t, i) => {
      const caption = t.children.find((kid): kid is El => typeof kid !== 'string' && kid.name === 'caption');
      return { table: i + 1, rows: tableRows(t).length, ...(caption ? { caption: cellText(caption) } : {}), ...(parents[i]! >= 0 ? { insideTable: parents[i]! + 1 } : {}) };
    });
    // With several tables, list them so the right number can be picked.
    const note = tables.length > 1
      ? `${tables.length} tables: ${summary.slice(0, 20).map((t) => `${t.table}. ${t.caption ? `"${t.caption.length > 40 ? `${t.caption.slice(0, 39)}…` : t.caption}" ` : ''}${plural(t.rows, 'row')}${t.insideTable ? `, inside table ${t.insideTable}` : ''}${t.table === table ? ' (shown)' : ''}`).join('; ')}${tables.length > 20 ? `; and ${tables.length - 20} more` : ''}. Set "table" to convert another.`
      : '';
    return { text: writeCsv(grid, sep), data: { table, rows: grid.length, columns: grid[0]!.length, tables: summary }, ...(note ? { note } : {}) };
  },
};

// ---------------------------------------------------------------- SQL INSERT to CSV

type SqlValue = { text: string; isNull: boolean };
type SqlInsert = { table: string; columns: string[] | undefined; rows: SqlValue[][] };

// mysqldump marks: backtick names, ENGINE=, LOCK TABLES, /*!40101 ... */ version comments, SET NAMES.
const MYSQL_DUMP = /`|\bENGINE\s*=|\bLOCK\s+TABLES\b|\/\*!\d|\bAUTO_INCREMENT\b|\bSET\s+NAMES\b/i;
// SQLite .dump and pg_dump marks: these write a backslash as itself.
const STANDARD_DUMP = /\bPRAGMA\b|\bBEGIN\s+TRANSACTION\b|standard_conforming_strings|\bpg_catalog\b|\bSET\s+search_path\b|'::\w/i;
const CONSTRAINT = /^(PRIMARY|KEY|UNIQUE|CONSTRAINT|INDEX|FOREIGN|CHECK|FULLTEXT|SPATIAL|EXCLUDE|LIKE|PERIOD)\b/i;

/**
 * Read the INSERT statements of a SQL script (table name, column list if given, rows of values) and the column
 * names of each CREATE TABLE. `backslash` reads \ as an escape inside '...' (MySQL); E'...' strings always do.
 */
export function readInserts(sql: string, backslash = true): { inserts: SqlInsert[]; creates: Map<string, string[]> } {
  const out: SqlInsert[] = [];
  const creates = new Map<string, string[]>();
  let i = 0;
  const n = sql.length;
  const fail = (why: string): never => {
    const line = sql.slice(0, i).split('\n').length;
    throw new ToolError(`SQL line ${line}: ${why}`);
  };
  const space = () => {
    for (;;) {
      while (i < n && /\s/.test(sql[i]!)) i++;
      if (sql.startsWith('--', i) || sql[i] === '#') { while (i < n && sql[i] !== '\n') i++; continue; }
      if (sql.startsWith('/*', i)) { const end = sql.indexOf('*/', i + 2); i = end < 0 ? n : end + 2; continue; }
      return;
    }
  };
  const word = (w: string) => {
    space();
    if (sql.slice(i, i + w.length).toUpperCase() === w && !/[\w$]/.test(sql[i + w.length] ?? '')) { i += w.length; return true; }
    return false;
  };
  const quoted = (open: string, close: string, escapes = backslash): string => {
    i++;
    let text = '';
    while (i < n) {
      const ch = sql[i]!;
      if (ch === '\\' && open === "'" && escapes) {
        const next = sql[i + 1] ?? '';
        const map: Record<string, string> = { n: '\n', r: '\r', t: '\t', '0': '\0', b: '\b', Z: '\x1a' };
        text += map[next] ?? next;
        i += 2;
        continue;
      }
      if (ch === close) {
        if (sql[i + 1] === close) { text += close; i += 2; continue; }
        i++;
        return text;
      }
      text += ch;
      i++;
    }
    return fail(`a ${open === "'" ? 'string' : 'quoted name'} is never closed`);
  };
  const identifier = (): string => {
    space();
    const ch = sql[i];
    if (ch === '`') return quoted('`', '`');
    if (ch === '"') return quoted('"', '"');
    if (ch === '[') return quoted('[', ']');
    const match = /^[\w$#@\u0080-￿]+/.exec(sql.slice(i, i + 256));
    if (!match) return fail('expected a name');
    i += match[0].length;
    return match[0];
  };
  const qualified = () => {
    let name = identifier();
    space();
    while (sql[i] === '.') { i++; name = identifier(); space(); }
    return name;
  };
  /** Move to the next comma or closing bracket at this depth, past strings and nested brackets. */
  const skipItem = () => {
    let depth = 0;
    while (i < n) {
      const c = sql[i]!;
      if (c === "'") { quoted("'", "'"); continue; }
      if (c === '"' || c === '`') { quoted(c, c); continue; }
      if (c === '(') depth++;
      else if (c === ')') { if (depth === 0) return; depth--; }
      else if (c === ',' && depth === 0) return;
      i++;
    }
  };
  const value = (): SqlValue => {
    space();
    const ch = sql[i];
    let text: string | undefined;
    if (ch === "'") text = quoted("'", "'");
    else if ((ch === 'N' || ch === 'n') && sql[i + 1] === "'") { i++; text = quoted("'", "'"); }
    else if ((ch === 'E' || ch === 'e') && sql[i + 1] === "'") { i++; text = quoted("'", "'", true); }
    else if ((ch === 'X' || ch === 'x') && sql[i + 1] === "'") { i++; text = `0x${quoted("'", "'").toUpperCase()}`; }
    if (text !== undefined) {
      // A PostgreSQL cast such as '2024-01-01'::date only names the type.
      space();
      if (sql.startsWith('::', i)) skipItem();
      return { text, isNull: false };
    }
    // Anything else (a number, NULL, TRUE, a function call) up to the next comma or closing bracket at this depth.
    const start = i;
    skipItem();
    let raw = sql.slice(start, i).trim();
    const cast = /^([^'":()]+?)\s*::/.exec(raw);
    if (cast) raw = cast[1]!;
    if (raw === '') fail('expected a value');
    if (/^null$/i.test(raw)) return { text: '', isNull: true };
    if (/^true$/i.test(raw)) return { text: 'TRUE', isNull: false };
    if (/^false$/i.test(raw)) return { text: 'FALSE', isNull: false };
    return { text: raw.replace(/^\+/, ''), isNull: false };
  };
  const list = <T>(item: () => T): T[] => {
    space();
    if (sql[i] !== '(') fail('expected "("');
    i++;
    const items: T[] = [];
    for (;;) {
      items.push(item());
      space();
      if (sql[i] === ',') { i++; continue; }
      if (sql[i] === ')') { i++; return items; }
      fail('expected "," or ")"');
    }
  };
  /** The column names of CREATE TABLE name (...), leaving out keys and constraints. */
  const createColumns = (): string[] => {
    const names: string[] = [];
    list(() => {
      space();
      if (CONSTRAINT.test(sql.slice(i, i + 12))) { skipItem(); return; }
      names.push(identifier());
      skipItem();
    });
    return names;
  };
  while (i < n) {
    space();
    if (i >= n) break;
    const at = i;
    if (word('INSERT') || word('REPLACE')) {
      for (const modifier of ['LOW_PRIORITY', 'DELAYED', 'HIGH_PRIORITY', 'IGNORE', 'OR']) word(modifier);
      word('REPLACE'); word('IGNORE'); word('ABORT'); word('FAIL'); word('ROLLBACK');
      word('INTO');
      const table = qualified();
      space();
      const columns = sql[i] === '(' ? list(identifier) : undefined;
      if (!(word('VALUES') || word('VALUE'))) {
        // INSERT ... SELECT or DEFAULT VALUES: nothing to read, skip the statement.
        while (i < n && sql[i] !== ';') { if (sql[i] === "'") quoted("'", "'"); else i++; }
        continue;
      }
      const rows: SqlValue[][] = [];
      for (;;) {
        rows.push(list(value));
        space();
        if (sql[i] === ',') { i++; continue; }
        break;
      }
      out.push({ table, columns, rows });
    } else if (word('CREATE')) {
      for (const modifier of ['GLOBAL', 'LOCAL', 'TEMPORARY', 'TEMP', 'UNLOGGED']) word(modifier);
      if (word('TABLE')) {
        if (word('IF')) { word('NOT'); word('EXISTS'); }
        // A table definition that cannot be read only costs the header names.
        const before = i;
        try {
          const table = qualified();
          space();
          if (sql[i] === '(') { const names = createColumns(); if (names.length > 0 && !creates.has(table)) creates.set(table, names); }
        } catch { i = before; }
      }
    }
    // Skip to the end of this statement.
    while (i < n && sql[i] !== ';') {
      if (sql[i] === "'") quoted("'", "'");
      else if (sql.startsWith('--', i) || sql.startsWith('/*', i)) space();
      else i++;
    }
    i++;
    if (i <= at) i = at + 1;
  }
  return { inserts: out, creates };
}

/**
 * Read a dump in its own string rules: a mysqldump reads \ as an escape; SQLite and pg_dump write it as itself.
 * With no sign of either, standard SQL is tried first and MySQL escapes when that fails.
 */
function readDump(sql: string): ReturnType<typeof readInserts> {
  if (MYSQL_DUMP.test(sql)) return readInserts(sql, true);
  if (STANDARD_DUMP.test(sql)) return readInserts(sql, false);
  try {
    return readInserts(sql, false);
  } catch (error) {
    try { return readInserts(sql, true); } catch { throw error; }
  }
}

export const sqlInsertToCsv: Engine = {
  id: 'sql-insert-to-csv',
  params: {
    input: { type: 'text', required: true, description: 'SQL holding INSERT INTO ... VALUES statements, such as a mysqldump, pg_dump --inserts or SQLite .dump file; other statements are skipped. Column names come from the INSERT or from the CREATE TABLE.' },
    table: { type: 'string', default: '', description: 'The table to take rows from; empty takes the first table inserted into.' },
    nullAs: { type: 'string', default: '', description: 'Text to write for NULL; empty leaves the field empty.' },
    delimiter: outDelimiterParam,
  },
  run({ input, table: wanted, nullAs, delimiter }) {
    const sep = resolveDelimiter(delimiter);
    const { inserts: statements, creates } = readDump(String(input));
    if (statements.length === 0) throw new ToolError('No INSERT ... VALUES statement found');
    const tables = [...new Set(statements.map((s) => s.table))];
    const want = String(wanted).trim();
    const table = want ? tables.find((t) => t === want) ?? tables.find((t) => t.toLowerCase() === want.toLowerCase()) : tables[0];
    if (!table) throw new ToolError(`No INSERT into "${want}"; the SQL inserts into ${tables.join(', ')}`);
    const chosen = statements.filter((s) => s.table === table);
    // Columns: the CREATE TABLE's, then any other names the INSERTs list. Rows without a list fill them by
    // position, and any values past the last name get column<N>.
    const defined = creates.get(table) ?? [...creates].find(([name]) => name.toLowerCase() === table.toLowerCase())?.[1];
    const header: string[] = [...(defined ?? [])];
    for (const s of chosen) for (const c of s.columns ?? []) if (!header.includes(c)) header.push(c);
    const positional = chosen.filter((s) => !s.columns);
    const widest = maxOf([0, ...positional.flatMap((s) => s.rows.map((r) => r.length))]);
    for (let c = header.length; c < widest; c++) header.push(`column${c + 1}`);
    const rows: string[][] = [];
    for (const s of chosen) {
      for (const r of s.rows) {
        if (s.columns && r.length !== s.columns.length) throw new ToolError(`An INSERT into ${table} lists ${plural(s.columns.length, 'column')} but has a row of ${plural(r.length, 'value')}`);
        const row = Array<string>(header.length).fill('');
        r.forEach((v, c) => { row[s.columns ? header.indexOf(s.columns[c]!) : c] = v.isNull ? String(nullAs) : v.text; });
        rows.push(row);
      }
    }
    const note = !defined && positional.length > 0 && positional.length < chosen.length
      ? `Some INSERTs into ${table} give no column list and no CREATE TABLE names the columns, so their values were placed by position: check that the columns line up.`
      : '';
    return { text: writeCsv([header, ...rows], sep), data: { table, rows: rows.length, columns: header, tables }, ...(note ? { note } : {}) };
  },
};

// ---------------------------------------------------------------- anonymise

const ANON_METHODS = ['hash', 'mask', 'redact', 'pseudonym', 'remove'] as const;

async function sha256Hex(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Mask all but the last `keep` characters; an email keeps its first character and its domain. */
function mask(value: string, keep: number, char: string): string {
  const at = value.lastIndexOf('@');
  if (at > 0 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    const local = [...value.slice(0, at)];
    return local[0] + char.repeat(Math.max(1, local.length - 1)) + value.slice(at);
  }
  const chars = [...value];
  const visible = Math.min(keep, Math.floor(chars.length / 2));
  return chars.map((ch, i) => (i >= chars.length - visible || /[\s\-().+/]/.test(ch) ? ch : char)).join('');
}

export const dataAnonymizer: Engine = {
  id: 'data-anonymizer',
  params: {
    input: inputParam,
    delimiter: { ...delimiterParam, description: `${delimiterParam.description} The output uses the same separator.` },
    columns: { type: 'string', required: true, description: 'The columns to anonymise, comma-separated (a name holding a comma can be double-quoted).' },
    method: { type: 'enum', values: ANON_METHODS, default: 'hash', description: 'hash: a SHA-256 of the value with the salt, so equal values stay equal and joins still work. mask: hide all but the last characters (emails keep their first letter and domain). redact: replace with a fixed text. pseudonym: "<column> 1", "<column> 2", ... numbered by first appearance. remove: drop the columns.' },
    salt: { type: 'string', default: '', secret: true, description: 'For hash: secret text mixed into every value so the hashes cannot be looked up; use the same salt to get the same hashes again.' },
    length: { type: 'number', default: 16, description: 'For hash: hex characters of the hash to keep, 8-64.' },
    keep: { type: 'number', default: 4, description: 'For mask: characters to leave visible at the end (at most half the value).' },
    replacement: { type: 'string', default: 'REDACTED', description: 'For redact: the text that replaces each value.' },
  },
  async run({ input, delimiter, columns, method, salt, length, keep, replacement }) {
    const sep = pickDelimiter(delimiter, input);
    const { header, rows } = readTable(input, sep);
    const indexes = columnList(header, columns);
    if (indexes.length === 0) throw new ToolError('"columns" is empty; name the columns to anonymise');
    if (method === 'hash' && !(Number.isInteger(length) && length >= 8 && length <= 64)) throw new ToolError('"length" must be a whole number from 8 to 64');
    if (method === 'mask' && !(Number.isInteger(keep) && keep >= 0)) throw new ToolError('"keep" must be a whole number, 0 or more');
    if (method === 'remove') {
      const kept = header.map((_, i) => i).filter((i) => !indexes.includes(i));
      if (kept.length === 0) throw new ToolError('Removing every column would leave no data; leave at least one column out of "columns", or use another method');
      return { text: writeCsv([kept.map((i) => header[i]!), ...rows.map((row) => kept.map((i) => row[i]!))], sep), data: { rows: rows.length, columns: indexes.map((i) => header[i]), changed: rows.length * indexes.length } };
    }
    const numbering = indexes.map(() => new Map<string, number>());
    const hashes = new Map<string, string>();
    let changed = 0;
    const out: string[][] = [];
    for (const row of rows) {
      const next = [...row];
      for (const [k, c] of indexes.entries()) {
        const value = row[c]!;
        if (value.trim() === '') continue;
        changed++;
        if (method === 'hash') {
          let hex = hashes.get(value);
          if (hex === undefined) { hex = await sha256Hex(`${salt}${value}`); hashes.set(value, hex); }
          next[c] = hex.slice(0, length);
        } else if (method === 'mask') next[c] = mask(value, keep, '*');
        else if (method === 'redact') next[c] = String(replacement);
        else {
          const seen = numbering[k]!;
          if (!seen.has(value)) seen.set(value, seen.size + 1);
          next[c] = `${header[c]} ${seen.get(value)}`;
        }
      }
      out.push(next);
    }
    return { text: writeCsv([header, ...out], sep), data: { rows: rows.length, columns: indexes.map((i) => header[i]), changed } };
  },
};

// ---------------------------------------------------------------- email list

const LOCAL = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
const LABEL = /^(?!-)[A-Za-z0-9-]{1,63}(?<!-)$/;
// RFC 5322 quoted local part: printable ASCII and spaces in double quotes, with \" and \\ escaped.
const QUOTED_LOCAL = /^"(?:[\x20\x21\x23-\x5b\x5d-\x7e]|\\[\x20-\x7e])*"$/;
/** An address whose local part is quoted, as in "john doe"@example.com: one entry even with spaces or commas inside. */
const QUOTED_ADDRESS = /(?<=^|[\s,;<(:])"(?:[^"\\\r\n]|\\.)*"@[^\s,;<>"]+/g;
const ROLE = new Set(['admin', 'administrator', 'billing', 'contact', 'enquiries', 'help', 'hello', 'info', 'jobs', 'marketing', 'noreply', 'no-reply', 'office', 'postmaster', 'sales', 'support', 'webmaster', 'abuse', 'team', 'careers', 'press']);
const TYPOS: Record<string, string> = {
  'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gmal.com': 'gmail.com', 'gamil.com': 'gmail.com', 'gnail.com': 'gmail.com', 'gmail.co': 'gmail.com', 'gmail.con': 'gmail.com', 'gmail.cm': 'gmail.com', 'gmaill.com': 'gmail.com',
  'hotmial.com': 'hotmail.com', 'hotmai.com': 'hotmail.com', 'hotmal.com': 'hotmail.com', 'hotmail.co': 'hotmail.com', 'hotmail.con': 'hotmail.com',
  'yaho.com': 'yahoo.com', 'yahooo.com': 'yahoo.com', 'yahoo.co': 'yahoo.com', 'yahoo.con': 'yahoo.com',
  'outlok.com': 'outlook.com', 'outloo.com': 'outlook.com', 'outlook.co': 'outlook.com', 'outlook.con': 'outlook.com',
  'icloud.co': 'icloud.com', 'iclod.com': 'icloud.com', 'icoud.com': 'icloud.com',
};

/** Why an address is not valid, or '' when it is. */
export function emailProblem(address: string): string {
  const at = address.lastIndexOf('@');
  if (at < 0) return 'no @';
  const local = address.slice(0, at), domain = address.slice(at + 1);
  const quoted = QUOTED_LOCAL.test(local);
  if (!quoted && address.indexOf('@') !== at) return 'more than one @';
  if (!local) return 'nothing before the @';
  if (local.length > 64) return 'the part before the @ is longer than 64 characters';
  if (!quoted && !LOCAL.test(local)) return /\.\.|^\.|\.$/.test(local) ? 'a misplaced dot before the @' : 'a character not allowed before the @';
  if (!domain) return 'nothing after the @';
  if (domain.length > 253) return 'the domain is longer than 253 characters';
  const labels = domain.split('.');
  if (labels.length < 2) return 'the domain has no dot';
  if (!labels.every((label) => LABEL.test(label))) return 'the domain is not a valid host name';
  if (!/^[A-Za-z]{2,63}$/.test(labels.at(-1)!) && !/^xn--[A-Za-z0-9-]+$/.test(labels.at(-1)!)) return 'the domain ending is not a valid top-level domain';
  return '';
}

const plainTokens = (text: string): string[] => text.split(/[\n\r,;\s]+/)
  .map((p) => p.trim().replace(/^mailto:/i, '').replace(/^["'(<[]+|[>"')\].]+$/g, '')).filter(Boolean);

/** The words of a stretch of text, keeping each address with a quoted local part whole. */
function tokens(text: string): string[] {
  const out: string[] = [];
  let last = 0;
  for (const match of text.matchAll(QUOTED_ADDRESS)) {
    pushAll(out, plainTokens(text.slice(last, match.index)));
    out.push(match[0].replace(/[>)\].]+$/, ''));
    last = match.index + match[0].length;
  }
  return pushAll(out, plainTokens(text.slice(last)));
}

/**
 * The entries of an address list. "Name <address>" gives the address; its display name, quoted or not, may hold
 * commas ("Doe, John <john@x.com>", "\"Smith, Ann\" <ann@y.com>") and runs back to the previous line break,
 * semicolon or address. Everything else splits on line breaks, commas, semicolons and spaces.
 */
function splitAddresses(text: string): string[] {
  const pieces: string[] = [];
  let last = 0;
  for (const match of text.matchAll(/<([^<>]+)>/g)) {
    // Quoted display names are blanked; a quoted local part (followed by @) is an address and stays.
    const before = text.slice(last, match.index).replace(/"(?:[^"\\]|\\.)*"(@?)/g, (quoted, at: string) => (at ? quoted : ' '));
    // Before the display name: entries of their own. In it: words, and any bare address written there.
    const cut = Math.max(before.lastIndexOf('\n'), before.lastIndexOf('\r'), before.lastIndexOf(';'));
    pushAll(pushAll(pieces, tokens(before.slice(0, cut + 1))), tokens(before.slice(cut + 1)).filter((token) => token.includes('@'))).push(match[1]!.trim());
    last = match.index + match[0].length;
  }
  pushAll(pieces, tokens(text.slice(last)));
  return pieces.filter(Boolean);
}

export const emailListCleaner: Engine = {
  id: 'email-list-cleaner',
  params: {
    input: { type: 'text', required: true, description: 'Email addresses, one per line or separated by commas, semicolons or spaces; "Name <address>" forms are read too.' },
    lowercase: { type: 'boolean', default: true, description: 'Lower-case whole addresses (domains are always lower-cased, since they ignore case).' },
    dedupe: { type: 'boolean', default: true, description: 'Keep only the first of addresses that are the same ignoring case.' },
    gmail: { type: 'boolean', default: false, description: 'Treat Gmail addresses that differ only by dots or a +tag as the same person, and write them in their plain form.' },
    removeRoles: { type: 'boolean', default: false, description: 'Leave out role addresses such as info@, sales@ and noreply@.' },
    fixTypos: { type: 'boolean', default: false, description: 'Correct common misspellings of big mail domains, such as gmial.com to gmail.com (each fix is listed).' },
    sort: { type: 'boolean', default: false, description: 'Sort the cleaned list alphabetically.' },
  },
  run({ input, lowercase, dedupe, gmail, removeRoles, fixTypos, sort }) {
    const pieces = splitAddresses(String(input));
    if (pieces.length === 0) throw new ToolError('"input" holds no addresses');
    const kept: string[] = [];
    const seen = new Map<string, string>();
    const invalid: { value: string; reason: string }[] = [];
    const duplicates: string[] = [];
    const roles: string[] = [];
    const fixed: { from: string; to: string }[] = [];
    for (const raw of pieces) {
      const at = raw.lastIndexOf('@');
      let address = at > 0 ? `${raw.slice(0, at)}@${raw.slice(at + 1).toLowerCase()}` : raw;
      if (lowercase) address = address.toLowerCase();
      const problem = emailProblem(address);
      if (problem) { invalid.push({ value: raw, reason: problem }); continue; }
      let [local, domain] = [address.slice(0, address.lastIndexOf('@')), address.slice(address.lastIndexOf('@') + 1)] as [string, string];
      if (fixTypos && TYPOS[domain]) { fixed.push({ from: address, to: `${local}@${TYPOS[domain]}` }); domain = TYPOS[domain]!; }
      if (gmail && (domain === 'gmail.com' || domain === 'googlemail.com')) { local = local.replace(/\+.*$/, '').replace(/\./g, ''); domain = 'gmail.com'; }
      address = `${local}@${domain}`;
      if (removeRoles && ROLE.has(local.toLowerCase().replace(/\+.*$/, ''))) { roles.push(address); continue; }
      const key = address.toLowerCase();
      if (dedupe && seen.has(key)) { duplicates.push(raw); continue; }
      seen.set(key, address);
      kept.push(address);
    }
    if (sort) kept.sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0));
    const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    const notes = [
      `${count(kept.length, 'address', 'addresses')} kept from ${count(pieces.length, 'entry', 'entries')}`,
      duplicates.length ? `${count(duplicates.length, 'duplicate', 'duplicates')} removed` : '',
      invalid.length ? `${count(invalid.length, 'invalid entry', 'invalid entries')} removed: ${invalid.map((x) => `${x.value} (${x.reason})`).join(', ')}` : '',
      roles.length ? `${count(roles.length, 'role address', 'role addresses')} removed: ${roles.join(', ')}` : '',
      fixed.length ? `Typos fixed: ${fixed.map((f) => `${f.from} -> ${f.to}`).join(', ')}` : '',
    ].filter(Boolean);
    // The summary goes under the list as a note, so what was dropped or corrected, and why, is seen.
    return { text: kept.join('\n'), data: { kept: kept.length, entries: pieces.length, duplicates, invalid, roles, fixed, summary: notes.join('\n') }, note: notes.join('\n') };
  },
};
