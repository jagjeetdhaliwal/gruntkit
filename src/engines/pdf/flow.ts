import { rgb } from 'pdf-lib';
import type { PDFDocument, PDFFont, PDFPage, RGB } from 'pdf-lib';

// A small top-to-bottom text layout: styled runs are wrapped to the column width and drawn line by line,
// starting a new page when the current one is full.

export interface Run { text: string; font: PDFFont; size: number; color?: RGB }

interface Atom extends Run { width: number; space: boolean }

const atom = (run: Run, text: string, space: boolean): Atom => ({ ...run, text, space, width: run.font.widthOfTextAtSize(text, run.size) });

/** Break one over-long word into pieces that each fit `width`, always taking at least one character. */
function breakWord(word: Atom, room: number, width: number): Atom[] {
  const pieces: Atom[] = [];
  let current = '';
  let limit = room;
  for (const ch of word.text) {
    if (current !== '' && word.font.widthOfTextAtSize(current + ch, word.size) > limit) {
      pieces.push(atom(word, current, false));
      current = '';
      limit = width;
    }
    current += ch;
  }
  if (current !== '') pieces.push(atom(word, current, false));
  return pieces;
}

/**
 * Wrap runs into lines no wider than `width`. Breaks happen at spaces; a word wider than the column is
 * broken between characters. With `preserve` every space is kept (for plain text and code), otherwise
 * runs of spaces collapse to one and leading spaces are dropped.
 */
export function wrapRuns(runs: readonly Run[], width: number, preserve = false): Atom[][] {
  const lines: Atom[][] = [];
  let line: Atom[] = [];
  let used = 0;
  let word: Atom[] = [];
  const hasInk = () => line.some((a) => !a.space);
  const endLine = () => {
    while (line.length && line[line.length - 1]!.space) line.pop();
    lines.push(line);
    line = [];
    used = 0;
  };
  const flushWord = () => {
    if (word.length === 0) return;
    const wordWidth = word.reduce((sum, a) => sum + a.width, 0);
    if (used + wordWidth > width + 1e-6 && hasInk()) endLine();
    if (used + wordWidth > width + 1e-6) {
      for (const part of word) {
        for (const piece of breakWord(part, Math.max(width - used, 0), width)) {
          if (used + piece.width > width + 1e-6 && (hasInk() || used > 0)) endLine();
          line.push(piece);
          used += piece.width;
        }
      }
    } else {
      line.push(...word);
      used += wordWidth;
    }
    word = [];
  };
  for (const run of runs) {
    for (const piece of run.text.split(/( +)/)) {
      if (piece === '') continue;
      if (piece[0] !== ' ') { word.push(atom(run, piece, false)); continue; }
      flushWord();
      if (preserve) {
        const space = atom(run, piece, true);
        if (used + space.width > width + 1e-6 && hasInk()) continue; // The break replaces spaces at the end of a full line.
        line.push(space);
        used += space.width;
      } else if (hasInk() && !line[line.length - 1]!.space) {
        const space = atom(run, ' ', true);
        line.push(space);
        used += space.width;
      }
    }
  }
  flushWord();
  if (line.length > 0 || lines.length === 0) endLine();
  return lines;
}

/** Wrap plain text in one font and return the lines as strings. */
export function wrapText(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const paragraph of text.split('\n')) {
    for (const line of wrapRuns([{ text: paragraph, font, size }], width)) out.push(line.map((a) => a.text).join(''));
  }
  return out;
}

export interface BlockOptions {
  /** Left indent in points. */
  indent?: number;
  /** Line height as a multiple of the largest font size on the line. */
  leading?: number;
  preserve?: boolean;
  /** Text drawn once, to the left of the first line (a list bullet or number). */
  marker?: Run & { offset: number };
  /** Fill behind every line, across the column. */
  background?: RGB;
  /** A vertical bar at the left of the block, at this x offset. */
  bar?: number;
}

export class Flow {
  readonly doc: PDFDocument;
  readonly size: readonly [number, number];
  readonly margin: number;
  page!: PDFPage;
  /** Top of the next line. */
  y = 0;
  pages = 0;
  private pending = 0;

  constructor(doc: PDFDocument, size: readonly [number, number], margin: number) {
    this.doc = doc;
    this.size = size;
    this.margin = margin;
    this.newPage();
  }

  get width(): number { return this.size[0] - 2 * this.margin; }
  get atTop(): boolean { return this.y === this.size[1] - this.margin; }

  newPage(): void {
    this.page = this.doc.addPage([this.size[0], this.size[1]]);
    this.y = this.size[1] - this.margin;
    this.pending = 0;
    this.pages++;
  }

  /** Make sure `height` more points fit on this page, starting a new one if not. Applies any waiting gap first. */
  need(height: number): void {
    if (!this.atTop) this.y -= this.pending;
    this.pending = 0;
    if (this.y - height < this.margin - 1e-6 && !this.atTop) this.newPage();
  }

  /** Vertical space before the next block. Neighbouring gaps do not add up (the larger wins) and a gap at the top of a page is dropped. */
  gap(height: number): void {
    this.pending = Math.max(this.pending, height);
  }

  rule(): void {
    this.need(1);
    this.page.drawLine({ start: { x: this.margin, y: this.y }, end: { x: this.margin + this.width, y: this.y }, thickness: 0.75, color: rgb(0.6, 0.6, 0.6) });
  }

  /** Draw one wrapped line of atoms with its left edge at `x` and its baseline at `baseline`. */
  private drawLine(line: Atom[], x: number, baseline: number): void {
    // Draw neighbouring atoms that share a style as one string.
    for (let i = 0; i < line.length;) {
      const first = line[i]!;
      let text = '';
      let width = 0;
      while (i < line.length && line[i]!.font === first.font && line[i]!.size === first.size && line[i]!.color === first.color) {
        text += line[i]!.text;
        width += line[i]!.width;
        i++;
      }
      if (text.trim() !== '') this.page.drawText(text, { x, y: baseline, font: first.font, size: first.size, color: first.color });
      x += width;
    }
  }

  /**
   * A table: rows of cells, each cell a list of runs, the first row a header drawn in the runs' own (bold) fonts
   * with a heavier line under it. Columns share the width in proportion to their content, text wraps inside its
   * cell, and a row never splits across pages (a header row is repeated on the next page).
   */
  table(rows: readonly (readonly Run[])[][], align: readonly ('left' | 'center' | 'right')[], fallback: Run, leading = 1.3): void {
    const columns = Math.max(...rows.map((row) => row.length));
    const pad = 4;
    const lineWidth = (runs: readonly Run[]) => runs.reduce((sum, run) => sum + run.font.widthOfTextAtSize(run.text, run.size), 0);
    const natural = Array.from({ length: columns }, (_, c) => Math.max(12, ...rows.map((row) => lineWidth(row[c] ?? []))) + 2 * pad);
    // Too wide for the page: each column keeps room for its longest word, and the rest of the width goes to
    // the columns in proportion to how much more they would like.
    const longestWord = (runs: readonly Run[]) => Math.max(0, ...runs.flatMap((run) => run.text.split(/ +/).map((word) => run.font.widthOfTextAtSize(word, run.size))));
    const least = natural.map((w, c) => Math.min(w, Math.max(...rows.map((row) => longestWord(row[c] ?? []))) + 2 * pad));
    const total = natural.reduce((a, b) => a + b, 0);
    const floor = least.reduce((a, b) => a + b, 0);
    const widths = total <= this.width ? natural
      : floor >= this.width ? least.map((w) => (w / floor) * this.width)
        : least.map((w, c) => w + ((natural[c]! - w) / (total - floor)) * (this.width - floor));
    const tableWidth = widths.reduce((a, b) => a + b, 0);
    const box = fallback.size * leading;
    const grey = rgb(0.6, 0.6, 0.6);
    const hline = (y: number, thickness: number) => this.page.drawLine({ start: { x: this.margin, y }, end: { x: this.margin + tableWidth, y }, thickness, color: grey });
    const layout = (row: readonly (readonly Run[])[]) => widths.map((width, c) => wrapRuns(row[c]?.length ? row[c]! : [{ ...fallback, text: '' }], width - 2 * pad));
    const drawRow = (row: readonly (readonly Run[])[], header: boolean) => {
      const cells = layout(row);
      const height = Math.max(...cells.map((lines) => lines.length)) * box + 2 * pad;
      this.need(height);
      if (header || this.atTop) hline(this.y, header ? 0.75 : 0.5);
      let x = this.margin;
      cells.forEach((lines, c) => {
        lines.forEach((line, n) => {
          const tallest = line.reduce<Run>((best, a) => (a.size > best.size ? a : best), fallback);
          const top = this.y - pad - n * box;
          const baseline = top - (box - tallest.font.heightAtSize(tallest.size)) / 2 - tallest.font.heightAtSize(tallest.size, { descender: false });
          const used = line.reduce((sum, a) => sum + a.width, 0);
          const room = widths[c]! - 2 * pad;
          const shift = align[c] === 'right' ? room - used : align[c] === 'center' ? (room - used) / 2 : 0;
          this.drawLine(line, x + pad + Math.max(0, shift), baseline);
        });
        x += widths[c]!;
      });
      this.y -= height;
      hline(this.y, header ? 1 : 0.5);
    };
    const [head, ...body] = rows;
    if (!head) return;
    drawRow(head, true);
    for (const row of body) {
      const before = this.pages;
      const cells = layout(row);
      const height = Math.max(...cells.map((lines) => lines.length)) * box + 2 * pad;
      this.need(height);
      if (this.pages !== before) drawRow(head, true);
      drawRow(row, false);
    }
  }

  block(runs: readonly Run[], options: BlockOptions = {}): void {
    const indent = options.indent ?? 0;
    const leading = options.leading ?? 1.3;
    const lines = wrapRuns(runs, this.width - indent, options.preserve);
    const fallback = runs[0];
    lines.forEach((line, index) => {
      const tallest = line.reduce<Run | undefined>((best, a) => (!best || a.size > best.size ? a : best), undefined) ?? fallback;
      if (!tallest) return;
      const box = tallest.size * leading;
      this.need(box);
      const baseline = this.y - (box - tallest.font.heightAtSize(tallest.size)) / 2 - tallest.font.heightAtSize(tallest.size, { descender: false });
      if (options.background) {
        this.page.drawRectangle({ x: this.margin + indent - 3, y: this.y - box, width: this.width - indent + 6, height: box, color: options.background });
      }
      if (options.bar !== undefined) {
        this.page.drawLine({ start: { x: this.margin + options.bar, y: this.y }, end: { x: this.margin + options.bar, y: this.y - box }, thickness: 2, color: rgb(0.75, 0.75, 0.75) });
      }
      if (index === 0 && options.marker) {
        const m = options.marker;
        this.page.drawText(m.text, { x: this.margin + m.offset, y: baseline, font: m.font, size: m.size, color: m.color });
      }
      this.drawLine(line, this.margin + indent, baseline);
      this.y -= box;
    });
  }
}
