import { need, type Platform } from '../../platform.ts';
import { pdfjsError } from '../../errors.ts';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { writeCsv, resolveDelimiter } from '../data/csv.ts';
import { inputPdf, lockedPdf, pageSet, plural, refuseEmpty, stem } from './util.ts';

// Reading the layout of a PDF's text: lines with their size, position and weight, from which headings,
// paragraphs and lists (for Markdown) or rows and columns (for tables) are worked out. This reads the
// text layer only: scanned pages give nothing, and the result is a best reading of the layout, not a
// record of the author's structure.

interface Piece { str: string; x: number; right: number; bold: boolean; italic: boolean }

export interface Line {
  text: string;
  /** Font size in points (the tallest run on the line). */
  size: number;
  /** Baseline, in points from the bottom of the page. */
  y: number;
  x: number;
  right: number;
  bold: boolean;
  italic: boolean;
  pieces: Piece[];
}

/** `bottom` is the y of the page's lower edge; line baselines are measured on the same scale. */
export interface PageLines { page: number; height: number; bottom: number; lines: Line[] }

interface ItemLike { str?: string; dir?: string; transform?: number[]; width?: number; height?: number; fontName?: string; hasEOL?: boolean }
interface FontLike { bold?: boolean; black?: boolean; italic?: boolean }

export async function readLines(file: FileData, platform: Platform, pages: string): Promise<PageLines[]> {
  refuseEmpty(file);
  const pdfjs = await need(platform, 'pdfReader')();
  const task = pdfjs.getDocument({ data: file.bytes.slice(), verbosity: 0, useSystemFonts: false, disableFontFace: true });
  try {
    let doc;
    try {
      doc = await task.promise;
    } catch (error) {
      if ((error as Error)?.name === 'PasswordException') throw lockedPdf(file.name);
      throw new ToolError(`${file.name} could not be read as a PDF; the file is damaged or is not a PDF`);
    }
    const out: PageLines[] = [];
    for (const index of pageSet(pages, doc.numPages)) {
      let page;
      try {
        page = await doc.getPage(index + 1);
      } catch (error) {
        throw pdfjsError(error, file.name) ?? error; // a damaged page tree (one that loops, say) shows up here
      }
      // The operator list makes pdf.js load the page's fonts, whose bold and italic flags (taken from the font name and descriptor) mark emphasis.
      const fonts = new Map<string, FontLike>();
      try {
        await page.getOperatorList();
        const objs = page.commonObjs as unknown as { has(id: string): boolean; get(id: string): FontLike };
        const content = await page.getTextContent();
        for (const item of content.items as ItemLike[]) {
          if (item.fontName && !fonts.has(item.fontName)) fonts.set(item.fontName, objs.has(item.fontName) ? objs.get(item.fontName) : {});
        }
        out.push({ page: index + 1, height: page.view[3]! - page.view[1]!, bottom: page.view[1]!, lines: buildLines(content.items as ItemLike[], fonts) });
      } catch (error) {
        throw pdfjsError(error, file.name) ?? error;
      } finally {
        page.cleanup();
      }
    }
    return out;
  } finally {
    await task.destroy();
  }
}

function buildLines(items: ItemLike[], fonts: Map<string, FontLike>): Line[] {
  const lines: Line[] = [];
  let current: Line | undefined;
  let ended = true;
  const finish = () => {
    if (current && current.text.trim() !== '') {
      current.text = current.text.replace(/\s+/g, ' ').trim();
      const inked = current.pieces.filter((p) => p.str.trim() !== '');
      current.bold = inked.length > 0 && inked.every((p) => p.bold);
      current.italic = inked.length > 0 && inked.every((p) => p.italic);
      lines.push(current);
    }
    current = undefined;
  };
  for (const item of items) {
    if (typeof item.str !== 'string' || item.dir === 'ttb') continue;
    const [a = 1, b = 0, , d = 1, e = 0, f = 0] = item.transform ?? [];
    if (Math.abs(b) > 1e-6 || a <= 0) { if (item.hasEOL) ended = true; continue; } // Rotated text is left out.
    const size = item.height || Math.abs(d) || 1;
    const width = item.width ?? 0;
    const font = item.fontName ? fonts.get(item.fontName) ?? {} : {};
    if (item.str === '') { if (item.hasEOL) ended = true; continue; }
    const sameLine = current && !ended && Math.abs(f - current.y) <= 0.5 * Math.max(size, current.size) && e >= current.right - size;
    if (!sameLine) {
      finish();
      current = { text: '', size: 0, y: f, x: e, right: e, bold: false, italic: false, pieces: [] };
    }
    const line = current!;
    if (line.text !== '' && e - line.right > 0.15 * size && !/\s$/.test(line.text) && !/^\s/.test(item.str)) line.text += ' ';
    line.text += item.str;
    if (item.str.trim() !== '') line.size = Math.max(line.size, size);
    line.pieces.push({ str: item.str, x: e, right: e + width, bold: font.bold === true || font.black === true, italic: font.italic === true });
    line.right = Math.max(line.right, e + width);
    line.x = Math.min(line.x, e);
    ended = item.hasEOL === true;
  }
  finish();
  return lines;
}

// ---------------------------------------------------------------------------
// Markdown

const BULLET = /^([•◦▪▫●○■□‣⁃∙·*–—-])\s+/u;
const NUMBERED = /^(\(?\d{1,3}[.)]|\(?[a-z][.)])\s+/;
const round = (n: number) => Math.round(n * 2) / 2;

const escapeMd = (text: string): string => text.replace(/([\\`*])/g, '\\$1').replace(/^(#{1,6}\s|>|\d+[.)]\s|[-+]\s)/, '\\$1');

const PAGE_NUMBER = /^(page\s*)?\d+(\s*(of|\/)\s*\d+)?$/i;

/**
 * The text a running head or footer is compared by. A page number is the only part allowed to change from
 * page to page: "Page 3 of 9" at the start or end of the line, or a number set off by a separator ("Annual report | 3"). Other digits count,
 * so "Chapter 1: Results" and "Chapter 2: Results" are different lines.
 */
function furnitureKey(text: string): string {
  return text.toLowerCase()
    .replace(/^page\s*\d+(\s*(of|\/)\s*\d+)?\b/, 'page #').replace(/\bpage\s*\d+(\s*(of|\/)\s*\d+)?$/, 'page #')
    .replace(/^\d+\s*[|·•–—-]\s*/, '# ').replace(/\s*[|·•–—-]\s*\d+$/, ' #')
    .replace(PAGE_NUMBER, '#');
}

/**
 * Lines that repeat at the top or bottom of most pages (running heads, footers, page numbers). A line counts only
 * when it sits in the outer tenth of the page, and, unless it is a bare page number, when the same line appears at
 * the same place (within 3 pt) on at least half the pages, and at least three.
 */
function furniture(pages: PageLines[]): Set<Line> {
  const out = new Set<Line>();
  interface Edge { line: Line; page: number; band: 'top' | 'bottom'; place: number; key: string }
  const edges: Edge[] = [];
  for (const p of pages) {
    const margin = p.height * 0.1;
    for (const line of p.lines) {
      const fromTop = p.bottom + p.height - line.y;
      const fromBottom = line.y - p.bottom;
      const band = fromTop <= margin ? 'top' : fromBottom <= margin ? 'bottom' : undefined;
      if (band) edges.push({ line, page: p.page, band, place: band === 'top' ? fromTop : fromBottom, key: furnitureKey(line.text) });
    }
  }
  const needed = Math.max(3, Math.ceil(pages.length * 0.5));
  const groups = new Map<string, Edge[]>();
  for (const edge of edges) {
    const id = `${edge.band}\u0000${edge.key}`;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(edge);
  }
  for (const edge of edges) {
    if (PAGE_NUMBER.test(edge.line.text)) { out.add(edge.line); continue; }
    const same = groups.get(`${edge.band}\u0000${edge.key}`)!;
    if (same.length < needed) continue;
    const pagesWithIt = new Set(same.filter((other) => Math.abs(other.place - edge.place) <= 3).map((other) => other.page));
    if (pagesWithIt.size >= needed) out.add(edge.line);
  }
  return out;
}

/** Where a line of text sits: its baseline (PDF y, up from the bottom) and its font size, in points. */
export interface LinePlace { y: number; size: number }

/**
 * Whether `line` starts a new block of text after `previous`: a gap of more than 1.6 lines, a step back
 * up the page (a new column), or a change of font size. pdf-to-markdown and pdf-to-html split paragraphs here.
 */
export function startsBlock(previous: LinePlace, line: LinePlace): boolean {
  const gap = previous.y - line.y;
  return gap > Math.max(line.size, previous.size) * 1.6 || gap < -line.size || Math.abs(round(line.size) - round(previous.size)) >= 1;
}

export function linesToMarkdown(pages: PageLines[], options: { dropRepeated: boolean; pageBreaks: boolean }): { markdown: string; headings: number; paragraphs: number; listItems: number; removed: number } {
  const removed = options.dropRepeated ? furniture(pages) : new Set<Line>();
  const weight = new Map<number, number>();
  for (const p of pages) for (const line of p.lines) if (!removed.has(line)) weight.set(round(line.size), (weight.get(round(line.size)) ?? 0) + line.text.length);
  const body = [...weight].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 12;
  const headingSizes = [...weight.keys()].filter((s) => s >= body * 1.15).sort((a, b) => b - a);
  const level = (size: number) => Math.min(headingSizes.indexOf(round(size)) + 1, 4);
  const blocks: string[] = [];
  const listBlocks = new Set<string>();
  const counts = { headings: 0, paragraphs: 0, listItems: 0 };
  let paragraph: string[] = [];
  let listItem: { marker: string; text: string; x: number } | undefined;
  let previous: Line | undefined;
  const joinText = (parts: string[]) => parts.reduce((all, part) => (all === '' ? part : /[A-Za-z]-$/.test(all) && /^[a-z]/.test(part) ? all.slice(0, -1) + part : `${all} ${part}`), '');
  const flush = () => {
    if (listItem) {
      const item = `${listItem.marker} ${escapeMd(listItem.text)}`;
      blocks.push(item);
      listBlocks.add(item);
      counts.listItems++;
      listItem = undefined;
    }
    if (paragraph.length) {
      const text = joinText(paragraph);
      blocks.push(boldParagraph ? `**${escapeMd(text)}**` : escapeMd(text));
      counts.paragraphs++;
      paragraph = [];
    }
    boldParagraph = true;
  };
  let boldParagraph = true;
  for (const [n, p] of pages.entries()) {
    if (n > 0 && options.pageBreaks) { flush(); blocks.push('---'); previous = undefined; }
    for (const line of p.lines) {
      if (removed.has(line)) continue;
      const newBlock = !previous || startsBlock(previous, line);
      if (round(line.size) >= body * 1.15 && line.text.length <= 200) {
        // Consecutive lines of the same heading size close together are one wrapped heading.
        const last = blocks.at(-1);
        const marks = '#'.repeat(level(line.size));
        if (!newBlock && last?.startsWith(`${marks} `) && previous && round(previous.size) === round(line.size)) {
          blocks[blocks.length - 1] = `${last} ${escapeMd(line.text)}`;
        } else {
          flush();
          blocks.push(`${marks} ${escapeMd(line.text).replace(/^\\(?=#)/, '')}`);
          counts.headings++;
        }
        previous = line;
        continue;
      }
      const bullet = BULLET.exec(line.text);
      const numbered = NUMBERED.exec(line.text);
      if (bullet || numbered) {
        flush();
        const digits = numbered ? /\d+/.exec(numbered[1]!)?.[0] : undefined;
        // Bullets become "-", numbers keep their value; a lettered item keeps its letter in the text.
        listItem = { marker: digits ? `${digits}.` : '-', text: bullet || digits ? line.text.slice((bullet ?? numbered)![0].length) : line.text, x: line.x };
        previous = line;
        continue;
      }
      if (listItem && !newBlock && line.x > listItem.x + 1) {
        listItem.text = joinText([listItem.text, line.text]);
        previous = line;
        continue;
      }
      if (newBlock || listItem) flush();
      paragraph.push(line.text);
      if (!line.bold) boldParagraph = false;
      previous = line;
    }
  }
  flush();
  // Items of one list sit on consecutive lines; other blocks are separated by a blank line.
  const isItem = (block: string) => /^(-|\d+\.) /.test(block) && listBlocks.has(block);
  const markdown = blocks.map((block, i) => (i === 0 ? '' : isItem(block) && isItem(blocks[i - 1]!) ? '\n' : '\n\n') + block).join('');
  return { markdown: markdown + (blocks.length ? '\n' : ''), ...counts, removed: removed.size };
}

export const pdfToMarkdown: Engine = {
  id: 'pdf-to-markdown',
  outputsFiles: true,
  params: {
    input: inputPdf,
    pages: { type: 'string', description: 'Pages to convert, 1-based, such as "1-3,5"; empty means every page.', default: '' },
    dropRepeated: { type: 'boolean', description: 'Leave out page numbers, and lines repeated at the same place in the top or bottom margin of most pages (running heads and footers). The result says how many lines were left out.', default: true },
    pageBreaks: { type: 'boolean', description: 'Put a horizontal rule (---) between pages.', default: false },
  },
  async run({ input, pages, dropRepeated, pageBreaks }, platform) {
    const file = input as FileData;
    const read = await readLines(file, platform, pages);
    const result = linesToMarkdown(read, { dropRepeated, pageBreaks });
    if (result.markdown === '') throw new ToolError(`${file.name} has no text layer on the chosen pages; scanned pages need OCR first, which this tool does not do`);
    const name = `${stem(file.name)}.md`;
    return {
      text: result.markdown.trimEnd(),
      ...(result.removed > 0 ? { note: `${plural(result.removed, 'repeated line')} left out (page numbers, running heads and footers); turn off "dropRepeated" to keep them.` } : {}),
      data: { file: name, pages: read.length, headings: result.headings, paragraphs: result.paragraphs, listItems: result.listItems, repeatedLinesRemoved: result.removed },
      files: [{ name, type: 'text/markdown', bytes: new TextEncoder().encode(result.markdown) }],
    };
  },
};

// ---------------------------------------------------------------------------
// Tables

interface Cell { text: string; x: number; right: number }

/**
 * Split a line into cells where the gap between runs is clearly wider than a word space (0.4 em; a space is
 * about 0.25 em). Tables with tight padding, such as the ones csv-to-pdf and xlsx-to-pdf draw (about 0.85 em
 * between columns), split too; findTables then keeps only the column gaps that run down every row of the block.
 */
function cellsOf(line: Line): Cell[] {
  const cells: Cell[] = [];
  const pieces = [...line.pieces].filter((p) => p.str.trim() !== '').sort((a, b) => a.x - b.x);
  for (const piece of pieces) {
    const last = cells.at(-1);
    if (last && piece.x - last.right < line.size * 0.4) {
      last.text += (piece.x - last.right > line.size * 0.15 && !/\s$/.test(last.text) ? ' ' : '') + piece.str;
      last.right = Math.max(last.right, piece.right);
    } else {
      cells.push({ text: piece.str, x: piece.x, right: piece.right });
    }
  }
  for (const cell of cells) cell.text = cell.text.replace(/\s+/g, ' ').trim();
  return cells;
}

export interface Table { page: number; rows: string[][] }

/**
 * Whether the cells of one column line up, as a table's do: most of them (at least two, and 60%) share a left
 * edge, a right edge or a centre within 1.5 pt. Words of prose that happen to leave a gap down a few lines do not.
 */
function aligned(cells: Cell[]): boolean {
  if (cells.length < 2) return false;
  const shared = (values: number[]) => Math.max(...values.map((v) => values.filter((w) => Math.abs(w - v) <= 1.5).length));
  const best = Math.max(shared(cells.map((c) => c.x)), shared(cells.map((c) => c.right)), shared(cells.map((c) => (c.x + c.right) / 2)));
  return best >= 2 && best >= cells.length * 0.6;
}

export function findTables(pages: PageLines[], minColumns: number): Table[] {
  const tables: Table[] = [];
  for (const p of pages) {
    let run: { cells: Cell[]; size: number }[] = [];
    const close = () => {
      if (run.length >= 2 && !evenlySpaced(run)) {
        // Columns: the x ranges covered by cells, merged where they overlap.
        const spans = run.flatMap((r) => r.cells).map((c) => [c.x, c.right] as [number, number]).sort((a, b) => a[0] - b[0]);
        const columns: [number, number][] = [];
        for (const span of spans) {
          const last = columns.at(-1);
          if (last && span[0] <= last[1] + 1) last[1] = Math.max(last[1], span[1]);
          else columns.push([...span]);
        }
        const placed = columns.map(() => [] as Cell[]);
        const rows = run.map(({ cells }) => {
          const row = columns.map(() => '');
          for (const cell of cells) {
            const index = columns.findIndex(([from, to]) => cell.x >= from - 0.5 && cell.x <= to + 0.5);
            row[index] = row[index] ? `${row[index]} ${cell.text}` : cell.text;
            placed[index]!.push(cell);
          }
          return row;
        });
        if (columns.length >= minColumns && placed.every(aligned)) tables.push({ page: p.page, rows });
      }
      run = [];
    };
    for (const line of p.lines) {
      const cells = cellsOf(line);
      if (cells.length >= 2) run.push({ cells, size: line.size });
      else close();
    }
    close();
  }
  return tables;
}

/**
 * Words set with wide spaces: every gap in the block is narrower than 0.9 em and all are the same width (within
 * 0.1 em). Table columns are padded to their widest cell, so their gaps vary from row to row.
 */
function evenlySpaced(run: { cells: Cell[]; size: number }[]): boolean {
  const gaps = run.flatMap(({ cells, size }) => cells.slice(1).map((cell, i) => (cell.x - cells[i]!.right) / size));
  return Math.max(...gaps) < 0.9 && Math.max(...gaps) - Math.min(...gaps) <= 0.1;
}

export const pdfTables: Engine = {
  id: 'pdf-tables',
  outputsFiles: true,
  params: {
    input: inputPdf,
    pages: { type: 'string', description: 'Pages to read, 1-based, such as "2-4"; empty means every page.', default: '' },
    combine: { type: 'boolean', description: 'Write every table into one CSV, one after another (a header row repeated from the first table is left out); off writes one CSV per table.', default: false },
    minColumns: { type: 'number', description: 'Fewest columns a block of lines needs to count as a table.', default: 2 },
    delimiter: { type: 'string', description: 'Delimiter of the CSV output, one character (\\t for tab).', default: ',' },
  },
  async run({ input, pages, combine, minColumns, delimiter }, platform) {
    const file = input as FileData;
    if (!Number.isInteger(minColumns) || minColumns < 2 || minColumns > 50) throw new ToolError('"minColumns" must be a whole number from 2 to 50');
    const sep = resolveDelimiter(delimiter);
    const read = await readLines(file, platform, pages);
    const tables = findTables(read, minColumns);
    if (tables.length === 0) {
      const empty = read.every((p) => p.lines.length === 0);
      throw new ToolError(empty
        ? `${file.name} has no text layer on the chosen pages; scanned tables need OCR first, which this tool does not do`
        : `No tables found: no two or more lines in a row with text in ${minColumns} or more separate columns`);
    }
    const base = stem(file.name);
    const ext = sep === '\t' ? 'tsv' : 'csv';
    const type = sep === '\t' ? 'text/tab-separated-values' : 'text/csv';
    let files: FileData[];
    if (combine) {
      const width = Math.max(...tables.map((t) => t.rows[0]!.length));
      const header = tables[0]!.rows[0]!.join('\u0000');
      const rows = tables.flatMap((t, i) => (i > 0 && t.rows[0]!.join('\u0000') === header ? t.rows.slice(1) : t.rows)).map((row) => [...row, ...Array(width - row.length).fill('')]);
      files = [{ name: `${base}-tables.${ext}`, type, bytes: new TextEncoder().encode(`${writeCsv(rows, sep)}\n`) }];
    } else {
      const counter = new Map<number, number>();
      files = tables.map((t) => {
        const n = (counter.get(t.page) ?? 0) + 1;
        counter.set(t.page, n);
        return { name: `${base}-p${t.page}-table${n}.${ext}`, type, bytes: new TextEncoder().encode(`${writeCsv(t.rows, sep)}\n`) };
      });
    }
    const text = combine
      ? new TextDecoder().decode(files[0]!.bytes).trimEnd()
      : tables.map((t, i) => `${files[i]!.name} (page ${t.page}, ${plural(t.rows.length, 'row')} x ${plural(t.rows[0]!.length, 'column')}):\n${new TextDecoder().decode(files[i]!.bytes).trimEnd()}`).join('\n\n');
    return {
      text,
      data: { tables: tables.map((t, i) => ({ page: t.page, rows: t.rows.length, columns: t.rows[0]!.length, file: combine ? files[0]!.name : files[i]!.name, cells: t.rows })) },
      files,
    };
  },
};
