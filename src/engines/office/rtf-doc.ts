// The document side of ordinary RTF: paragraphs, lists, tables, headers, footers and footnotes
// collected as the reader (rtf.ts) goes, then written out as HTML and as plain text.
//
// Every style attribute written here is built from numbers and fixed words: colours as #rrggbb,
// lengths as numbers with pt, font names reduced to letters, digits, spaces and - _ . and quoted.

import { formatCounter, type CounterKind } from './layout.ts';
import { pushAll } from '../extremes.ts';

export const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Points from twips, as a short number. */
const pt = (twips: number) => `${Math.round((twips / 20) * 100) / 100}pt`;

export interface FontInfo { codepage?: number; name: string; family?: string }

/** Character formatting, as the reader's state holds it. */
export interface CharFormat {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  script: 'super' | 'sub' | undefined;
  font: number | undefined;
  /** Half-points. */
  fs: number;
  cf: number;
  bg: number;
  smallCaps: boolean;
  caps: boolean;
}

export interface ListLevel { nfc: number; start: number }
export interface ListDef { id: number; levels: ListLevel[] }
export interface PnDef { kind: CounterKind | 'bullet'; level: number; start: number }

/** Paragraph formatting at the end of a paragraph. */
export interface ParaFormat {
  align: 'left' | 'center' | 'right' | 'justify';
  li: number;
  ri: number;
  fi: number;
  sb: number;
  sa: number;
  sl: number;
  slmult: boolean;
  heading: number | undefined;
  list: { key: string; level: number; kind: CounterKind | 'bullet'; start: number } | undefined;
  rule: boolean;
}

export interface Border { style?: string; width?: number; color?: number }
export interface CellDef { right: number; hmerge: 0 | 1 | 2; vmerge: 0 | 1 | 2; shade: number; borders: Partial<Record<'top' | 'left' | 'bottom' | 'right', Border>> }
export interface RowDef { left: number; align: 'left' | 'center' | 'right'; cells: CellDef[] }

export const newCellDef = (): CellDef => ({ right: 0, hmerge: 0, vmerge: 0, shade: 0, borders: {} });

type Block =
  | { t: 'p'; html: string; text: string; format: ParaFormat; number?: number }
  | { t: 'table'; html: string; text: string }
  | { t: 'rule' }
  | { t: 'page' };

interface CellBuild { blocks: Block[] }
interface TableBuild { rows: { cells: CellBuild[]; def: RowDef }[]; cells: CellBuild[]; current: Block[] }

export class Story {
  blocks: Block[] = [];
  tables: TableBuild[] = [];
  html = '';
  text = '';
  /** Characters other than spaces were written to the paragraph. */
  ink = false;
  openKey = '';
  close = '';
  link: string | undefined;
}

const NFC: Record<number, CounterKind | 'bullet'> = { 0: 'decimal', 1: 'upperRoman', 2: 'lowerRoman', 3: 'upperLetter', 4: 'lowerLetter', 22: 'decimal', 23: 'bullet', 255: 'bullet' };
const OL_TYPE: Partial<Record<CounterKind, string>> = { lowerLetter: 'a', upperLetter: 'A', lowerRoman: 'i', upperRoman: 'I' };
const BORDER_STYLE: Record<string, string> = { brdrs: 'solid', brdrth: 'solid', brdrsh: 'solid', brdrdb: 'double', brdrdot: 'dotted', brdrdash: 'dashed', brdrdashsm: 'dashed', brdrdashd: 'dashed', brdrdashdd: 'dashed', brdrhair: 'solid',
  brdrinset: 'inset', brdroutset: 'outset', brdremboss: 'ridge', brdrengrave: 'groove' };
export const borderStyle = (word: string): string | undefined => (word === 'brdrnone' || word === 'brdrnil' || word === 'brdrtbl' ? 'none' : BORDER_STYLE[word] ?? (word.startsWith('brdr') ? 'solid' : undefined));

const LABELS: Record<string, string> = {
  header: 'Header', headerf: 'First-page header', headerl: 'Left-page header', headerr: 'Right-page header',
  footer: 'Footer', footerf: 'First-page footer', footerl: 'Left-page footer', footerr: 'Right-page footer',
};
export const isHeaderFooter = (word: string) => Object.hasOwn(LABELS, word);

export class RtfDocument {
  readonly fonts = new Map<number, FontInfo>();
  readonly colors: (string | undefined)[] = [];
  deff: number | undefined;
  /** The default font and size of \*\defchp (Word), which like \deff need not be stated on every run. */
  baseFont: number | undefined;
  baseFs: number | undefined;
  images = 0;
  tableCount = 0;
  private readonly body = new Story();
  private story = this.body;
  private readonly parts: { label: string; story: Story }[] = [];
  private readonly footnotes: Story[] = [];
  private readonly counters = new Map<string, number[]>();

  // -------------------------------------------------------------------------
  // Stories: the body, and headers, footers and footnotes while their groups are open.

  /** Start a header, footer or footnote; returns the story to restore when its group ends. */
  begin(kind: string): Story {
    const outer = this.story;
    this.story = new Story();
    if (kind === 'footnote') this.footnotes.push(this.story);
    else this.parts.push({ label: LABELS[kind] ?? kind, story: this.story });
    return outer;
  }

  end(outer: Story): void {
    this.finishStory(this.story);
    this.story = outer;
  }

  get inFootnote(): boolean { return this.footnotes.includes(this.story); }
  get footnoteCount(): number { return this.footnotes.length; }

  // -------------------------------------------------------------------------
  // Inline content

  private styleOf(format: CharFormat): string {
    const css: string[] = [];
    const font = format.font !== undefined && format.font !== this.deff && format.font !== this.baseFont ? this.fonts.get(format.font) : undefined;
    if (font) {
      const name = font.name.replace(/[^\p{L}\p{N} _.-]/gu, '').replace(/\s+/g, ' ').trim();
      const family = [name ? `'${name}'` : '', font.family ?? ''].filter(Boolean).join(',');
      if (family) css.push(`font-family:${family}`);
    }
    if (format.fs !== (this.baseFs ?? 24) && format.fs > 0) css.push(`font-size:${Math.round(format.fs * 50) / 100}pt`);
    const color = format.cf > 0 ? this.colors[format.cf] : undefined;
    if (color) css.push(`color:${color}`);
    const background = format.bg > 0 ? this.colors[format.bg] : undefined;
    if (background) css.push(`background-color:${background}`);
    if (format.smallCaps) css.push('font-variant:small-caps');
    if (format.caps) css.push('text-transform:uppercase');
    return css.join(';');
  }

  private setFormat(format: CharFormat): void {
    const story = this.story;
    const css = this.styleOf(format);
    const key = `${css}|${+format.bold}${+format.italic}${+format.underline}${+format.strike}${format.script ?? ''}`;
    if (key === story.openKey) return;
    story.html += story.close;
    let open = css ? `<span style="${escapeHtml(css)}">` : '';
    let close = css ? '</span>' : '';
    for (const [on, tag] of [[format.bold, 'b'], [format.italic, 'i'], [format.underline, 'u'], [format.strike, 's'], [format.script !== undefined, format.script === 'super' ? 'sup' : 'sub']] as const) {
      if (!on) continue;
      open += `<${tag}>`;
      close = `</${tag}>${close}`;
    }
    story.html += open;
    story.openKey = key;
    story.close = close;
  }

  private closeFormat(): void {
    const story = this.story;
    story.html += story.close;
    story.openKey = '';
    story.close = '';
  }

  write(chars: string, format: CharFormat): void {
    if (chars === '') return;
    this.setFormat(format);
    const story = this.story;
    story.html += escapeHtml(chars).replace(/\t/g, '&nbsp;&nbsp;&nbsp;&nbsp;');
    story.text += chars;
    if (/\S/.test(chars)) story.ink = true;
  }

  lineBreak(format: CharFormat): void {
    this.setFormat(format);
    this.story.html += '<br>';
    this.story.text += '\n';
  }

  /** A picture, already made into a safe img element. */
  image(tag: string, format: CharFormat): void {
    this.setFormat(format);
    this.story.html += tag;
    this.story.ink = true;
    this.images++;
  }

  linkStart(url: string): void {
    this.closeFormat();
    this.story.html += `<a href="${escapeHtml(url)}">`;
    this.story.link = url;
  }

  linkEnd(): void {
    if (this.story.link === undefined) return;
    this.closeFormat();
    this.story.html += '</a>';
    this.story.link = undefined;
  }

  get hasText(): boolean { return this.story.html !== '' && (this.story.ink || this.story.text !== ''); }

  // -------------------------------------------------------------------------
  // Paragraphs and tables

  /** The block list a paragraph at this table depth goes into, closing deeper tables and opening missing ones. */
  private container(depth: number): Block[] {
    const story = this.story;
    while (story.tables.length > depth) this.closeTable(story);
    while (story.tables.length < depth) story.tables.push({ rows: [], cells: [], current: [] });
    return depth === 0 ? story.blocks : story.tables[depth - 1]!.current;
  }

  /** End the paragraph being written. */
  paragraph(format: ParaFormat, depth: number): void {
    const story = this.story;
    const link = story.link;
    if (link !== undefined) { this.closeFormat(); story.html += '</a>'; }
    this.closeFormat();
    const block: Block = { t: 'p', html: story.html, text: story.text, format };
    story.html = '';
    story.text = '';
    if (link !== undefined) story.html = `<a href="${escapeHtml(link)}">`;
    const empty = !story.ink && !block.html.includes('<img');
    story.ink = false;
    const list = this.container(depth);
    if (empty && format.rule) { list.push({ t: 'rule' }); return; }
    if (format.list && !empty) {
      // Numbers run on through the document for each list, as Word counts them.
      const levels = this.counters.get(format.list.key) ?? [];
      const level = format.list.level;
      levels[level] = (levels[level] ?? format.list.start - 1) + 1;
      levels.length = level + 1;
      this.counters.set(format.list.key, levels);
      block.number = levels[level];
    }
    list.push(block);
  }

  pageBreak(): void {
    this.container(0).push({ t: 'page' });
  }

  /** End a table cell at this nesting level (1 for \cell, the paragraph's depth for \nestcell). */
  cell(level: number, format: ParaFormat): void {
    if (this.hasText || this.story.html.includes('<img')) this.paragraph(format, level);
    const current = this.container(level);
    const table = this.story.tables[level - 1]!;
    table.cells.push({ blocks: current.slice() });
    table.current = [];
  }

  row(level: number, def: RowDef, format: ParaFormat): void {
    this.container(level);
    const table = this.story.tables[level - 1]!;
    if (table.current.length) { table.cells.push({ blocks: table.current }); table.current = []; }
    if (table.cells.length === 0 && def.cells.length === 0) return;
    table.rows.push({ cells: table.cells, def: { ...def, cells: def.cells.map((cell) => ({ ...cell, borders: { ...cell.borders } })) } });
    table.cells = [];
    void format;
  }

  private closeTable(story: Story): void {
    const table = story.tables.pop()!;
    if (table.current.length) table.cells.push({ blocks: table.current });
    if (table.cells.length) table.rows.push({ cells: table.cells, def: table.rows[table.rows.length - 1]?.def ?? { left: 0, align: 'left', cells: [] } });
    const parent = story.tables.length === 0 ? story.blocks : story.tables[story.tables.length - 1]!.current;
    if (table.rows.length === 0) return;
    parent.push(this.renderTable(table));
    this.tableCount++;
  }

  private finishStory(story: Story): void {
    const previous = this.story;
    this.story = story;
    if (this.hasText) this.paragraph(plainFormat(), story.tables.length);
    while (story.tables.length) this.closeTable(story);
    this.story = previous;
  }

  // -------------------------------------------------------------------------
  // Output

  private borderCss(cell: CellDef): string[] {
    const sides: string[] = [];
    for (const side of ['top', 'right', 'bottom', 'left'] as const) {
      const border = cell.borders[side];
      if (!border?.style || border.style === 'none') continue;
      const width = Math.round(Math.max((border.width ?? 10) / 20, 0.25) * 100) / 100;
      const color = (border.color !== undefined && this.colors[border.color]) || '#000000';
      sides.push(`border-${side}:${width}pt ${border.style} ${color}`);
    }
    return sides;
  }

  private renderTable(table: TableBuild): Block {
    // Columns are the distinct cell edges of all rows, so rows with different cells still line up.
    const rows = table.rows.map(({ cells, def }) => {
      const defs = def.cells.slice();
      while (defs.length < cells.length) defs.push({ ...newCellDef(), right: (defs[defs.length - 1]?.right ?? def.left) + 1440 });
      let left = def.left;
      const out: { left: number; right: number; def: CellDef; blocks: Block[]; rowspan: number; skip: boolean }[] = [];
      cells.forEach((cell, i) => {
        const cellDef = defs[i]!;
        const right = Math.max(cellDef.right, left + 1);
        const previous = out[out.length - 1];
        if (cellDef.hmerge === 2 && previous) {
          previous.right = right;
          pushAll(previous.blocks, cell.blocks);
        } else {
          out.push({ left, right, def: cellDef, blocks: cell.blocks.slice(), rowspan: 1, skip: false });
        }
        left = right;
      });
      return { cells: out, def };
    });
    const edges = [...new Set(rows.flatMap((row) => row.cells.flatMap((cell) => [cell.left, cell.right])))].sort((a, b) => a - b);
    const column = (edge: number) => edges.indexOf(edge);
    // Vertical merges: a continuing cell adds a row to the cell that started the merge at the same edges.
    const open = new Map<string, { rowspan: number }>();
    for (const row of rows) {
      for (const cell of row.cells) {
        const key = `${cell.left}:${cell.right}`;
        const start = open.get(key);
        if (cell.def.vmerge === 2 && start) { start.rowspan++; cell.skip = true; continue; }
        if (cell.def.vmerge === 1) open.set(key, cell);
        else open.delete(key);
      }
    }
    const align = rows[0]?.def.align ?? 'left';
    const tableCss = ['border-collapse:collapse', ...(align === 'center' ? ['margin-left:auto', 'margin-right:auto'] : align === 'right' ? ['margin-left:auto'] : [])];
    const widths = edges.slice(1).map((edge, i) => edge - edges[i]!);
    const lines = [`<table style="${tableCss.join(';')}">`];
    if (widths.length && widths.every((width) => width > 0)) lines.push(`<colgroup>${widths.map((width) => `<col style="width:${pt(width)}">`).join('')}</colgroup>`);
    const textRows: string[] = [];
    for (const row of rows) {
      let html = '<tr>';
      const texts: string[] = [];
      const first = row.cells[0];
      if (first && column(first.left) > 0) html += `<td colspan="${column(first.left)}"></td>`;
      for (const cell of row.cells) {
        if (cell.skip) { texts.push(''); continue; }
        const span = column(cell.right) - column(cell.left);
        const css = [...this.borderCss(cell.def)];
        const shade = cell.def.shade > 0 ? this.colors[cell.def.shade] : undefined;
        if (shade) css.push(`background-color:${shade}`);
        const only = cell.blocks.length === 1 && cell.blocks[0]!.t === 'p' && !cell.blocks[0]!.format.list && cell.blocks[0]!.format.heading === undefined ? cell.blocks[0]! : undefined;
        if (only?.t === 'p' && only.format.align !== 'left') css.push(`text-align:${only.format.align}`);
        const attrs = (span > 1 ? ` colspan="${span}"` : '') + (cell.rowspan > 1 ? ` rowspan="${cell.rowspan}"` : '') + (css.length ? ` style="${css.join(';')}"` : '');
        const content = only?.t === 'p' ? only.html : this.renderBlocks(cell.blocks);
        html += `<td${attrs}>${content}</td>`;
        texts.push(this.blocksText(cell.blocks).replace(/\n/g, ' '));
      }
      lines.push(`${html}</tr>`);
      textRows.push(texts.join('\t'));
    }
    lines.push('</table>');
    return { t: 'table', html: lines.join('\n'), text: textRows.join('\n') };
  }

  private paragraphCss(format: ParaFormat, inList: boolean): string {
    const css: string[] = [];
    if (format.align !== 'left') css.push(`text-align:${format.align}`);
    if (!inList) {
      if (format.li > 0) css.push(`margin-left:${pt(format.li)}`);
      if (format.ri > 0) css.push(`margin-right:${pt(format.ri)}`);
      if (format.fi !== 0) css.push(`text-indent:${pt(format.fi)}`);
    }
    if (format.sb > 0) css.push(`margin-top:${pt(format.sb)}`);
    if (format.sa > 0) css.push(`margin-bottom:${pt(format.sa)}`);
    if (format.sl !== 0) css.push(format.slmult ? `line-height:${Math.round((Math.abs(format.sl) / 240) * 100) / 100}` : `line-height:${pt(Math.abs(format.sl))}`);
    return css.length ? ` style="${css.join(';')}"` : '';
  }

  /** Blocks as HTML, with runs of list paragraphs made into nested ul and ol. */
  private renderBlocks(blocks: readonly Block[]): string {
    const out: string[] = [];
    let line = '';
    const lists: { key: string; level: number; tag: 'ul' | 'ol' }[] = [];
    const closeLists = (above: number) => {
      while (lists.length && lists[lists.length - 1]!.level > above) line += `</li></${lists.pop()!.tag}>`;
    };
    for (const block of blocks) {
      if (block.t !== 'p' || !block.format.list) {
        closeLists(-1);
        if (line) { out.push(line); line = ''; }
        if (block.t === 'rule') out.push('<hr>');
        else if (block.t === 'page') out.push('<hr style="page-break-after:always">');
        else if (block.t === 'table') out.push(block.html);
        else {
          const tag = block.format.heading ? `h${block.format.heading}` : 'p';
          out.push(block.html === '' && !block.format.heading ? '<p><br></p>' : `<${tag}${this.paragraphCss(block.format, false)}>${block.html}</${tag}>`);
        }
        continue;
      }
      const { key, level, kind } = block.format.list;
      const tag = kind === 'bullet' ? 'ul' : 'ol';
      closeLists(level);
      const top = lists[lists.length - 1];
      if (top && top.level === level && (top.key !== key || top.tag !== tag)) {
        line += `</li></${top.tag}>`;
        lists.pop();
        // A new list at the top level starts on its own line.
        if (lists.length === 0) { out.push(line); line = ''; }
      }
      const same = lists[lists.length - 1];
      if (same && same.level === level) {
        line += '</li>';
      } else {
        const attrs = tag === 'ol' ? (block.number !== undefined && block.number !== 1 ? ` start="${block.number}"` : '') + (OL_TYPE[kind as CounterKind] ? ` type="${OL_TYPE[kind as CounterKind]}"` : '') : '';
        line += `<${tag}${attrs}>`;
        lists.push({ key, level, tag });
      }
      line += `<li${this.paragraphCss(block.format, true)}>${block.html}`;
    }
    closeLists(-1);
    if (line) out.push(line);
    return out.join('\n');
  }

  private blocksText(blocks: readonly Block[]): string {
    const lines: string[] = [];
    for (const block of blocks) {
      if (block.t === 'table') lines.push(block.text);
      else if (block.t === 'p') {
        const list = block.format.list;
        if (list && block.text.trim() !== '') {
          const marker = list.kind === 'bullet' ? '•' : `${formatCounter(block.number ?? 1, list.kind)}.`;
          lines.push(`${'  '.repeat(list.level)}${marker} ${block.text.trim()}`);
        } else lines.push(block.text);
      }
    }
    return lines.join('\n');
  }

  /** Finish every story and write the document. */
  finish(): { html: string; text: string } {
    this.finishStory(this.body);
    const trim = (blocks: Block[]) => {
      while (blocks.length && blocks[blocks.length - 1]!.t === 'p' && (blocks[blocks.length - 1] as { html: string }).html === '') blocks.pop();
      return blocks;
    };
    const html: string[] = [];
    const text: string[] = [];
    const seen = new Set<string>();
    const part = (label: string, story: Story, before: boolean) => {
      const blocks = trim(story.blocks);
      const inner = this.renderBlocks(blocks);
      if (!inner || seen.has(`${label}\n${inner}`)) return;
      seen.add(`${label}\n${inner}`);
      if (!before) html.push('<hr>');
      html.push(`<p><b>${escapeHtml(label)}:</b></p>`, inner);
      if (before) html.push('<hr>');
      text.push(`${label}: ${this.blocksText(blocks).trim()}`);
    };
    for (const { label, story } of this.parts) if (/header/i.test(label)) part(label, story, true);
    const body = trim(this.body.blocks);
    if (body.length) { html.push(this.renderBlocks(body)); text.push(this.blocksText(body)); }
    for (const { label, story } of this.parts) if (/footer/i.test(label)) part(label, story, false);
    if (this.footnotes.length) {
      html.push('<hr>', `<ol>${this.footnotes.map((note) => `<li>${trim(note.blocks).filter((b) => b.t === 'p').map((b) => (b as { html: string }).html.trim()).join('<br>')}</li>`).join('')}</ol>`);
      this.footnotes.forEach((note, i) => text.push(`[${i + 1}] ${this.blocksText(trim(note.blocks)).trim()}`));
    }
    return { html: html.join('\n'), text: text.join('\n').replace(/[ \t]+$/gm, '').replace(/\n+$/, '') };
  }
}

export const plainFormat = (): ParaFormat => ({ align: 'left', li: 0, ri: 0, fi: 0, sb: 0, sa: 0, sl: 0, slmult: false, heading: undefined, list: undefined, rule: false });

export const listKind = (nfc: number): CounterKind | 'bullet' => NFC[nfc] ?? 'decimal';
