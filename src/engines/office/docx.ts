import type { Engine, FileData, Args, ToolResult } from '../../registry.ts';
import type { Platform } from '../../platform.ts';
import { newPdf, pdfResult, plural, stem } from '../pdf/util.ts';
import { cellContent, checkPage, cleanBlocks, formatCounter, makeStyle, pageParams, pageSize, renderBlocks, replacedNote, resolveImages, spansText, withWideFonts } from './layout.ts';
import type { Align, Block, CounterKind, Span, TableBlock, TableCell, TextBlock } from './layout.ts';
import { OfficePackage, child, descend, elements, find, isEl, mediaFile, relOfType, textOf, toggle } from './xml.ts';
import type { Relationship, XmlEl } from './xml.ts';
import { pushAll } from '../extremes.ts';

// Word documents: the text and structure of word/document.xml as paragraphs, lists, tables and
// images. Nothing of Word's page layout is reproduced.

interface RunStyle { bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; caps?: boolean; hidden?: boolean; script?: 'super' | 'sub'; code?: boolean }
interface NumRef { numId: string; level: number }
interface ParaStyle { run: RunStyle; heading?: number; num?: NumRef; align?: Align; breakBefore?: boolean; quote?: boolean; pre?: boolean }

// Styles that mark quotations and code by name: Word's own (Quote, Block Text, HTML Preformatted, HTML Code)
// and the ones pandoc writes (Block Text, Source Code, Verbatim Char).
const QUOTE_STYLE = /^(?:quote|intense quote|block text)$/i;
const CODE_PARAGRAPH = /^(?:source code|html preformatted|code|macro text)$/i;
const CODE_RUN = /^(?:verbatim char|html code|html keyboard|html typewriter|code char|source code char|code)$/i;
interface StyleDef { basedOn?: string; name: string; pPr?: XmlEl; rPr?: XmlEl }

function readRunProps(rPr: XmlEl | undefined): RunStyle {
  const out: RunStyle = {};
  if (!rPr) return out;
  const set = <K extends keyof RunStyle>(key: K, value: RunStyle[K] | undefined) => { if (value !== undefined) out[key] = value; };
  set('bold', toggle(child(rPr, 'w:b'), 'w:val'));
  set('italic', toggle(child(rPr, 'w:i'), 'w:val'));
  set('underline', toggle(child(rPr, 'w:u'), 'w:val'));
  set('strike', toggle(child(rPr, 'w:strike'), 'w:val') ?? toggle(child(rPr, 'w:dstrike'), 'w:val'));
  set('caps', toggle(child(rPr, 'w:caps'), 'w:val'));
  set('hidden', toggle(child(rPr, 'w:vanish'), 'w:val'));
  const vertical = child(rPr, 'w:vertAlign')?.attrs['w:val'];
  if (vertical) out.script = vertical === 'superscript' ? 'super' : vertical === 'subscript' ? 'sub' : undefined;
  return out;
}

function readNum(pPr: XmlEl | undefined): NumRef | undefined {
  const numPr = child(pPr, 'w:numPr');
  const numId = child(numPr, 'w:numId')?.attrs['w:val'];
  if (numId === undefined) return undefined;
  return { numId, level: Math.min(Math.max(Number(child(numPr, 'w:ilvl')?.attrs['w:val'] ?? 0) || 0, 0), 8) };
}

function readAlign(pPr: XmlEl | undefined): Align | undefined {
  const value = child(pPr, 'w:jc')?.attrs['w:val'];
  if (value === undefined) return undefined;
  return value === 'center' ? 'center' : value === 'right' || value === 'end' ? 'right' : 'left';
}

/** Heading level from an outline level element: 0-8 are levels 1-9, 9 means body text. */
function readOutline(pPr: XmlEl | undefined): number | undefined {
  const value = child(pPr, 'w:outlineLvl')?.attrs['w:val'];
  if (value === undefined) return undefined;
  const level = Number(value);
  return level >= 0 && level <= 8 ? level + 1 : -1;
}

class Styles {
  private readonly defs = new Map<string, StyleDef>();
  private readonly cache = new Map<string, ParaStyle>();
  private readonly runCache = new Map<string, RunStyle>();
  readonly defaultParagraph: string | undefined;
  readonly defaults: RunStyle;

  constructor(root: XmlEl | undefined) {
    let defaultParagraph: string | undefined;
    for (const style of elements(root, 'w:style')) {
      const id = style.attrs['w:styleId'];
      if (id === undefined) continue;
      this.defs.set(id, { basedOn: child(style, 'w:basedOn')?.attrs['w:val'], name: child(style, 'w:name')?.attrs['w:val'] ?? id, pPr: child(style, 'w:pPr'), rPr: child(style, 'w:rPr') });
      if (style.attrs['w:type'] === 'paragraph' && toggle(style, 'w:default') && style.attrs['w:default'] !== undefined) defaultParagraph ??= id;
    }
    this.defaultParagraph = defaultParagraph;
    this.defaults = readRunProps(descend(root, 'w:docDefaults', 'w:rPrDefault', 'w:rPr'));
  }

  private chain(id: string | undefined): StyleDef[] {
    const out: StyleDef[] = [];
    const seen = new Set<string>();
    for (let current = id; current !== undefined && !seen.has(current); ) {
      seen.add(current);
      const def = this.defs.get(current);
      if (!def) break;
      out.unshift(def); // Base style first, so that later entries override.
      current = def.basedOn;
    }
    return out;
  }

  paragraph(id: string | undefined): ParaStyle {
    const key = id ?? this.defaultParagraph ?? '';
    let result = this.cache.get(key);
    if (!result) {
      result = { run: { ...this.defaults } };
      for (const def of this.chain(key)) {
        Object.assign(result.run, readRunProps(def.rPr));
        const outline = readOutline(def.pPr);
        const named = /^heading\s*([1-9])$/i.exec(def.name);
        if (outline !== undefined) result.heading = outline === -1 ? undefined : outline;
        else if (named) result.heading = Number(named[1]);
        else if (/^title$/i.test(def.name)) result.heading = 0;
        if (QUOTE_STYLE.test(def.name)) result.quote = true;
        if (CODE_PARAGRAPH.test(def.name)) result.pre = true;
        result.num = readNum(def.pPr) ?? result.num;
        result.align = readAlign(def.pPr) ?? result.align;
        const breakBefore = toggle(child(def.pPr, 'w:pageBreakBefore'), 'w:val');
        if (breakBefore !== undefined) result.breakBefore = breakBefore;
      }
      this.cache.set(key, result);
    }
    return result;
  }

  character(id: string | undefined): RunStyle {
    if (id === undefined) return {};
    let result = this.runCache.get(id);
    if (!result) {
      result = {};
      for (const def of this.chain(id)) {
        Object.assign(result, readRunProps(def.rPr));
        if (CODE_RUN.test(def.name)) result.code = true;
      }
      this.runCache.set(id, result);
    }
    return result;
  }
}

// ---------------------------------------------------------------------------
// Numbering

interface LevelDef { start: number; format: string; text: string }

const COUNTER_KINDS: Record<string, CounterKind> = { decimal: 'decimal', lowerLetter: 'lowerLetter', upperLetter: 'upperLetter', lowerRoman: 'lowerRoman', upperRoman: 'upperRoman' };

class Numbering {
  private readonly abstracts = new Map<string, Map<number, LevelDef>>();
  private readonly nums = new Map<string, { abstractId: string; overrides: Map<number, { start?: number; level?: LevelDef }> }>();
  private readonly counters = new Map<string, (number | undefined)[]>();
  private readonly seen = new Set<string>();

  constructor(root: XmlEl | undefined) {
    const readLevel = (lvl: XmlEl): LevelDef => ({
      start: Number(child(lvl, 'w:start')?.attrs['w:val'] ?? 1) || 0,
      format: child(lvl, 'w:numFmt')?.attrs['w:val'] ?? 'decimal',
      text: child(lvl, 'w:lvlText')?.attrs['w:val'] ?? '',
    });
    for (const abstract of elements(root, 'w:abstractNum')) {
      const levels = new Map<number, LevelDef>();
      for (const lvl of elements(abstract, 'w:lvl')) levels.set(Number(lvl.attrs['w:ilvl'] ?? 0), readLevel(lvl));
      this.abstracts.set(abstract.attrs['w:abstractNumId'] ?? '', levels);
    }
    for (const num of elements(root, 'w:num')) {
      const overrides = new Map<number, { start?: number; level?: LevelDef }>();
      for (const override of elements(num, 'w:lvlOverride')) {
        const start = child(override, 'w:startOverride')?.attrs['w:val'];
        const lvl = child(override, 'w:lvl');
        overrides.set(Number(override.attrs['w:ilvl'] ?? 0), { start: start === undefined ? undefined : Number(start), level: lvl ? readLevel(lvl) : undefined });
      }
      this.nums.set(num.attrs['w:numId'] ?? '', { abstractId: child(num, 'w:abstractNumId')?.attrs['w:val'] ?? '', overrides });
    }
  }

  /**
   * The marker of the next paragraph in a list, advancing its counters. Lists that share a numbering
   * definition count on together, as in Word, unless a list restarts its numbers.
   */
  marker(ref: NumRef): { text: string; counter?: { value: number; kind: CounterKind } } | undefined {
    const num = this.nums.get(ref.numId);
    const levels = num ? this.abstracts.get(num.abstractId) : undefined;
    if (!num || !levels) return undefined;
    const levelDef = (level: number): LevelDef | undefined => num.overrides.get(level)?.level ?? levels.get(level);
    const def = levelDef(ref.level);
    if (!def) return undefined;
    let counters = this.counters.get(num.abstractId);
    if (!counters) this.counters.set(num.abstractId, (counters = []));
    if (!this.seen.has(ref.numId)) {
      this.seen.add(ref.numId);
      for (const [level, override] of num.overrides) if (override.start !== undefined) counters[level] = override.start - 1;
    }
    for (let level = 0; level < ref.level; level++) counters[level] ??= levelDef(level)?.start ?? 1;
    const current = counters[ref.level];
    counters[ref.level] = current === undefined ? (num.overrides.get(ref.level)?.level?.start ?? def.start) : current + 1;
    counters.length = ref.level + 1; // Deeper levels start again.
    if (def.format === 'bullet') return { text: '•' };
    const text = def.text.replace(/%([1-9])/g, (_, digit: string) => {
      const level = Number(digit) - 1;
      const format = levelDef(level)?.format ?? 'decimal';
      const value = counters[level] ?? 1;
      if (format === 'decimalZero') return String(value).padStart(2, '0');
      return formatCounter(value, COUNTER_KINDS[format] ?? 'decimal', true);
    });
    const kind = COUNTER_KINDS[def.format] ?? (def.format === 'decimalZero' ? 'decimal' : undefined);
    return { text: def.format === 'none' ? text.trim() : text, ...(kind ? { counter: { value: counters[ref.level] ?? 1, kind } } : {}) };
  }
}

// ---------------------------------------------------------------------------
// The document body

const EMU_PER_POINT = 12700;

interface Field { instruction: string; inResult: boolean }

export interface DocxCounts {
  paragraphs: number; headings: number; listItems: number; tables: number; notes: number;
  deletedRuns: number; textBoxes: number; equations: number; hiddenRuns: number; otherDrawings: number; linkedImages: number;
}

class Reader {
  readonly counts: DocxCounts = { paragraphs: 0, headings: 0, listItems: 0, tables: 0, notes: 0, deletedRuns: 0, textBoxes: 0, equations: 0, hiddenRuns: 0, otherDrawings: 0, linkedImages: 0 };
  /** Footnotes and endnotes in the order they are first referred to. */
  readonly noteOrder: { kind: 'footnote' | 'endnote'; id: string }[] = [];
  private readonly pkg: OfficePackage;
  private readonly styles: Styles;
  private readonly numbering: Numbering;
  private rels: Map<string, Relationship>;
  private fields: Field[] = [];

  constructor(pkg: OfficePackage, styles: Styles, numbering: Numbering, rels: Map<string, Relationship>) {
    this.pkg = pkg;
    this.styles = styles;
    this.numbering = numbering;
    this.rels = rels;
  }

  /** Read block content with the relationships of another part (footnotes have their own). */
  withRels<T>(rels: Map<string, Relationship>, action: () => T): T {
    const saved = this.rels;
    this.rels = rels;
    try { return action(); } finally { this.rels = saved; }
  }

  blocks(container: XmlEl): Block[] {
    const out: Block[] = [];
    for (const node of container.children) {
      if (!isEl(node)) continue;
      switch (node.name) {
        case 'w:p': pushAll(out, this.paragraph(node)); break;
        case 'w:tbl': out.push(this.table(node)); break;
        case 'w:sdt': { const content = child(node, 'w:sdtContent'); if (content) pushAll(out, this.blocks(content)); break; }
        case 'w:ins': case 'w:moveTo': case 'w:customXml': case 'w:smartTag': pushAll(out, this.blocks(node)); break;
        case 'w:del': case 'w:moveFrom': this.counts.deletedRuns++; break;
        case 'mc:AlternateContent': { const pick = child(node, 'mc:Choice') ?? child(node, 'mc:Fallback'); if (pick) pushAll(out, this.blocks(pick)); break; }
        case 'm:oMathPara': case 'm:oMath': this.counts.equations++; out.push({ kind: 'text', spans: [{ text: '[equation]', italic: true }] }); break;
        default: break; // Section properties, bookmarks and other markers.
      }
    }
    return out;
  }

  private paragraph(p: XmlEl): Block[] {
    const pPr = child(p, 'w:pPr');
    const style = this.styles.paragraph(child(pPr, 'w:pStyle')?.attrs['w:val']);
    const outline = readOutline(pPr);
    const heading = outline === undefined ? style.heading : outline === -1 ? undefined : outline;
    const num = readNum(pPr) ?? style.num;
    const align = readAlign(pPr) ?? style.align;
    const breakBefore = toggle(child(pPr, 'w:pageBreakBefore'), 'w:val') ?? style.breakBefore;

    // Inline content, cut into pieces at page breaks; images go on their own line after the text around them.
    const pieces: { spans: Span[]; images: Block[]; breakAfter: boolean }[] = [{ spans: [], images: [], breakAfter: false }];
    const current = () => pieces[pieces.length - 1]!;
    this.inline(p, style.run, {
      text: (span) => current().spans.push(span),
      image: (block) => current().images.push(block),
      pageBreak: () => { current().breakAfter = true; pieces.push({ spans: [], images: [], breakAfter: false }); },
    });

    const out: Block[] = [];
    if (breakBefore) out.push({ kind: 'pageBreak' });
    let first = true;
    for (const piece of pieces) {
      const hasText = spansText(piece.spans).trim() !== '';
      if (hasText) {
        const block: TextBlock = { kind: 'text', spans: piece.spans, align };
        if (heading !== undefined) block.heading = Math.min(heading, 6);
        else if (style.pre) block.pre = true;
        // A quotation is indented with a bar beside it, as the HTML reader does for <blockquote>.
        if (style.quote && heading === undefined) { block.bars = [4]; block.indent = 14; }
        if (first && num && num.numId !== '0') {
          const marker = this.numbering.marker(num);
          if (marker !== undefined) {
            block.marker = marker.text;
            if (marker.counter) block.counter = marker.counter;
            block.indent = 18 * (num.level + 1);
            this.counts.listItems++;
          }
        }
        if (block.marker === undefined) { if (heading !== undefined) this.counts.headings++; else this.counts.paragraphs++; }
        out.push(block);
        first = false;
      }
      pushAll(out, piece.images);
      if (piece.breakAfter) out.push({ kind: 'pageBreak' });
    }
    // A section that ends in this paragraph starts a new page unless it is continuous.
    const section = child(pPr, 'w:sectPr');
    if (section) {
      const type = child(section, 'w:type')?.attrs['w:val'] ?? 'nextPage';
      if (type !== 'continuous' && type !== 'nextColumn') out.push({ kind: 'pageBreak' });
    }
    return out;
  }

  private inline(parent: XmlEl, base: RunStyle, sink: { text(span: Span): void; image(block: Block): void; pageBreak(): void }): void {
    for (const node of parent.children) {
      if (!isEl(node)) continue;
      switch (node.name) {
        case 'w:r': this.run(node, base, sink); break;
        case 'w:hyperlink': {
          let text = '';
          const rel = this.rels.get(node.attrs['r:id'] ?? '');
          const link = rel?.external && rel.target !== '' ? rel.target : undefined;
          this.inline(node, base, { ...sink, text: (span) => { text += span.text; sink.text(link ? { ...span, link } : span); } });
          if (link && text.trim() !== '' && text.trim() !== link) sink.text({ text: ` (${link})`, linkAddress: true });
          break;
        }
        case 'w:ins': case 'w:moveTo': case 'w:smartTag': case 'w:customXml': case 'w:fldSimple': case 'w:dir': case 'w:bdo':
          this.inline(node, base, sink);
          break;
        case 'w:sdt': { const content = child(node, 'w:sdtContent'); if (content) this.inline(content, base, sink); break; }
        case 'w:del': case 'w:moveFrom': this.counts.deletedRuns += elements(node, 'w:r').length || 1; break;
        case 'm:oMath': case 'm:oMathPara': this.counts.equations++; sink.text({ text: '[equation]', italic: true }); break;
        case 'mc:AlternateContent': { const pick = child(node, 'mc:Choice') ?? child(node, 'mc:Fallback'); if (pick) this.inline(pick, base, sink); break; }
        default: break;
      }
    }
  }

  private run(run: XmlEl, base: RunStyle, sink: { text(span: Span): void; image(block: Block): void; pageBreak(): void }): void {
    const rPr = child(run, 'w:rPr');
    const style: RunStyle = { ...base, ...this.styles.character(child(rPr, 'w:rStyle')?.attrs['w:val']), ...readRunProps(rPr) };
    const emit = (text: string, extra: Partial<Span> = {}) => {
      if (this.fields.some((field) => !field.inResult)) return; // Inside a field's instruction.
      if (style.hidden) { if (text.trim() !== '') this.counts.hiddenRuns++; return; }
      sink.text({
        text: style.caps ? text.toUpperCase() : text,
        ...(style.bold ? { bold: true } : {}), ...(style.italic ? { italic: true } : {}), ...(style.underline ? { underline: true } : {}),
        ...(style.strike ? { strike: true } : {}), ...(style.script ? { script: style.script } : {}), ...(style.code ? { code: true } : {}), ...extra,
      });
    };
    for (const node of run.children) {
      if (!isEl(node)) continue;
      switch (node.name) {
        case 'w:t': emit(textOf(node).replace(/[\r\n]+/g, ' ')); break;
        case 'w:tab': case 'w:ptab': emit('\t'); break;
        case 'w:br': {
          const type = node.attrs['w:type'];
          if (type === 'page') sink.pageBreak(); else emit('\n');
          break;
        }
        case 'w:cr': emit('\n'); break;
        case 'w:noBreakHyphen': emit('-'); break;
        case 'w:sym': {
          const code = Number.parseInt(node.attrs['w:char'] ?? '', 16);
          if (code > 0 && code <= 0x10ffff) emit(String.fromCodePoint(code));
          break;
        }
        case 'w:footnoteReference': case 'w:endnoteReference': {
          const kind = node.name === 'w:footnoteReference' ? 'footnote' : 'endnote';
          const id = node.attrs['w:id'] ?? '';
          let index = this.noteOrder.findIndex((note) => note.kind === kind && note.id === id);
          if (index === -1) index = this.noteOrder.push({ kind, id }) - 1;
          emit(`[${index + 1}]`, { script: 'super' });
          break;
        }
        case 'w:fldChar': {
          const type = node.attrs['w:fldCharType'];
          if (type === 'begin') this.fields.push({ instruction: '', inResult: false });
          else if (type === 'separate') { const field = this.fields[this.fields.length - 1]; if (field) field.inResult = true; }
          else if (type === 'end') {
            const field = this.fields.pop();
            const link = field?.inResult ? /^\s*HYPERLINK\s+"([^"]+)"\s*$/.exec(field.instruction) : null;
            if (link) emit(` (${link[1]})`);
          }
          break;
        }
        case 'w:instrText': { const field = this.fields[this.fields.length - 1]; if (field && !field.inResult) field.instruction += textOf(node); break; }
        case 'w:drawing': case 'w:pict': case 'w:object': this.drawing(node, sink, style); break;
        case 'mc:AlternateContent': {
          const pick = child(node, 'mc:Choice') ?? child(node, 'mc:Fallback');
          if (pick) this.run({ ...pick, name: 'w:r', children: [...(rPr ? [rPr] : []), ...pick.children] }, base, sink);
          break;
        }
        default: break; // Deleted text, comment marks, rendered page break hints and the like.
      }
    }
  }

  private drawing(node: XmlEl, sink: { text(span: Span): void; image(block: Block): void }, style: RunStyle): void {
    if (this.fields.some((field) => !field.inResult) || style.hidden) return;
    if (find(node, 'w:txbxContent')) { this.counts.textBoxes++; return; }
    const blip = find(node, 'a:blip');
    const legacy = blip ? undefined : find(node, 'v:imagedata');
    const id = blip?.attrs['r:embed'] ?? legacy?.attrs['r:id'];
    if (id === undefined) {
      if (blip?.attrs['r:link'] !== undefined) { this.counts.linkedImages++; sink.text({ text: '[linked image not fetched]', italic: true }); } else this.counts.otherDrawings++;
      return;
    }
    const rel = this.rels.get(id);
    const file = rel && !rel.external ? mediaFile(this.pkg, rel.target) : undefined;
    if (!file) { this.counts.linkedImages++; sink.text({ text: '[linked image not fetched]', italic: true }); return; }
    const extent = find(node, 'wp:extent');
    const width = Number(extent?.attrs.cx) / EMU_PER_POINT;
    const height = Number(extent?.attrs.cy) / EMU_PER_POINT;
    sink.image({ kind: 'imageSource', file, ...(width > 0 && height > 0 ? { width, height } : {}) });
  }

  /** Tables being converted, for the nesting limit. */
  private tableDepth = 0;

  private table(tbl: XmlEl): TableBlock {
    this.counts.tables++;
    this.tableDepth++;
    const rows: TableCell[][] = [];
    let headerRows = 0;
    const addRow = (tr: XmlEl) => {
      const trPr = child(tr, 'w:trPr');
      if (child(trPr, 'w:del')) { this.counts.deletedRuns++; return; } // A row deleted with tracked changes.
      const row: TableCell[] = [];
      const before = Number(child(trPr, 'w:gridBefore')?.attrs['w:val'] ?? 0);
      if (before > 0) row.push({ content: [], span: before });
      const addCell = (tc: XmlEl) => {
        const tcPr = child(tc, 'w:tcPr');
        const span = Math.max(Number(child(tcPr, 'w:gridSpan')?.attrs['w:val'] ?? 1) || 1, 1);
        const merge = child(tcPr, 'w:vMerge');
        const mergeUp = merge !== undefined && (merge.attrs['w:val'] ?? 'continue') === 'continue';
        const valign = child(tcPr, 'w:vAlign')?.attrs['w:val'];
        row.push({ content: mergeUp ? [] : cellContent(this.blocks(tc), this.tableDepth < MAX_NESTED_TABLES), span, mergeUp, ...(valign === 'center' ? { valign: 'middle' as const } : valign === 'bottom' ? { valign: 'bottom' as const } : {}) });
      };
      const walk = (parent: XmlEl) => {
        for (const node of elements(parent)) {
          if (node.name === 'w:tc') addCell(node);
          else if (node.name === 'w:sdt') { const content = child(node, 'w:sdtContent'); if (content) walk(content); }
          else if (node.name === 'w:ins' || node.name === 'w:customXml') walk(node);
        }
      };
      walk(tr);
      if (row.length === 0) return;
      if (toggle(child(trPr, 'w:tblHeader'), 'w:val') && headerRows === rows.length) headerRows++;
      rows.push(row);
    };
    const walkRows = (parent: XmlEl) => {
      for (const node of elements(parent)) {
        if (node.name === 'w:tr') addRow(node);
        else if (node.name === 'w:sdt') { const content = child(node, 'w:sdtContent'); if (content) walkRows(content); }
        else if (node.name === 'w:ins' || node.name === 'w:customXml') walkRows(node);
      }
    };
    walkRows(tbl);
    this.tableDepth--;
    // A vertically merged cell covers the rows below it that continue it in the same column, so that its content is laid out across them.
    const starts = rows.map((row) => { let col = 0; return row.map((cell) => { const at = col; col += cell.span ?? 1; return at; }); });
    rows.forEach((row, r) => row.forEach((cell, i) => {
      if (cell.mergeUp) return;
      let n = 1;
      while (r + n < rows.length && rows[r + n]!.some((below, j) => below.mergeUp && starts[r + n]![j] === starts[r]![i])) n++;
      if (n > 1) cell.rowSpan = n;
    }));
    return { kind: 'table', rows, headerRows };
  }
}

/** Tables nested deeper than this become text, one line per row. */
const MAX_NESTED_TABLES = 8;

const KEPT = 'Carried over: paragraphs, heading styles (as six heading sizes), bold, italic, underline, strikethrough, superscript and subscript, all-caps, centred and right-aligned paragraphs, '
  + 'bulleted and numbered lists with their numbering (decimal, letters, roman; every bullet is drawn as a round bullet), tables with merged cells (a vertically merged cell laid out across its rows, with its vertical alignment) and repeated header rows, manual page breaks and section breaks, '
  + 'hyperlinks as their text followed by the address in brackets, footnotes and endnotes as a numbered "Notes" list at the end, and embedded images (PNG and JPEG as they are, other formats if this environment can decode them), each on its own line.';
const DROPPED = 'Dropped: fonts, font sizes, colours and highlighting, tabs and indents (a tab becomes a space), columns, headers and footers, page size and margins of the source, text boxes, shapes, charts and SmartArt, '
  + 'equations (shown as "[equation]"), comments, hidden text, and fields as live fields (the result text stored in the file is printed, so a table of contents shows the page numbers Word last computed). '
  + 'Tracked changes are printed as if all were accepted: inserted text is kept and deleted text is left out. A table inside a table cell is laid out as a table in that cell, up to 8 levels deep (deeper ones are reduced to one line per row).';

/** The blocks of a Word document, with its footnotes and endnotes as a numbered list at the end, and what was found. */
export function readDocx(file: FileData): { blocks: Block[]; counts: DocxCounts; notesFrom?: number } {
  const pkg = new OfficePackage(file, '.docx');
  const main = pkg.main('word/document.xml', 'w:document', '.docx');
  const rels = pkg.rels(main.path);
  const part = (suffix: string): string | undefined => { const rel = relOfType(rels, suffix); return rel && !rel.external ? rel.target : undefined; };
  const stylesPath = part('styles');
  const numberingPath = part('numbering');
  const reader = new Reader(pkg, new Styles(stylesPath ? pkg.xml(stylesPath) : undefined), new Numbering(numberingPath ? pkg.xml(numberingPath) : undefined), rels);
  const body = child(main.root, 'w:body');
  const blocks = body ? reader.blocks(body) : [];

  // Notes are listed at the end, numbered in the order they are referred to. A note can refer to further notes.
  const noteBlocks: Block[] = [];
  for (let i = 0; i < reader.noteOrder.length && i < 5000; i++) {
    const note = reader.noteOrder[i]!;
    const path = part(note.kind === 'footnote' ? 'footnotes' : 'endnotes');
    const element = path ? elements(pkg.xml(path), note.kind === 'footnote' ? 'w:footnote' : 'w:endnote').find((el) => el.attrs['w:id'] === note.id) : undefined;
    const content = element && path ? reader.withRels(pkg.rels(path), () => reader.blocks(element)) : [];
    const label = `[${i + 1}]`;
    const firstText = content.find((block): block is TextBlock => block.kind === 'text');
    if (firstText && firstText.marker === undefined) { firstText.marker = label; firstText.indent = 30; } else content.unshift({ kind: 'text', spans: [{ text: ' ' }], marker: label, indent: 30 });
    for (const block of content) if (block.kind === 'text' && block !== firstText) block.indent = Math.max(block.indent ?? 0, 30);
    pushAll(noteBlocks, content);
  }
  // notesFrom is where the notes section (a rule, the "Notes" heading, then the notes) starts.
  const notesFrom = noteBlocks.length > 0 ? blocks.length : undefined;
  if (noteBlocks.length > 0) blocks.push({ kind: 'rule' }, { kind: 'text', spans: [{ text: 'Notes' }], heading: 3 }, ...noteBlocks);
  reader.counts.notes = reader.noteOrder.length;
  return { blocks, counts: reader.counts, ...(notesFrom !== undefined ? { notesFrom } : {}) };
}

export const docxToPdf: Engine = {
  id: 'docx-to-pdf',
  outputsFiles: true,
  params: {
    input: { type: 'file', description: 'The Word document (.docx). An older .doc file is not read (save it as .docx in Word, LibreOffice or Google Docs first), nor is one protected with a password.', required: true, accept: ['.docx'] },
    ...pageParams(11),
  },
  run: (args, platform) => withWideFonts((attempt) => convertDocx(args, platform, attempt)),
};

/** Converts a Word document; `attempt` says whether the wide fonts are embedded (see withWideFonts). */
async function convertDocx(args: Args, platform: Platform, attempt: 'first' | 'wide'): Promise<ToolResult> {
  const file = args.input as FileData;
  checkPage(args);
  const size = pageSize(args.pageSize, args.orientation === 'landscape', args.margin);
  const { blocks, counts: c } = readDocx(file);
  const doc = await newPdf();
  const style = await makeStyle(doc, args, platform, attempt);
  cleanBlocks(blocks, style.guard);
  const images = { images: 0, imagesNotShown: 0 };
  await resolveImages(blocks, doc, platform, images);
  renderBlocks(doc, size, args.margin, style, blocks);

  const dropped = [
    c.deletedRuns ? `${plural(c.deletedRuns, 'tracked deletion')} left out` : '', c.textBoxes ? `${plural(c.textBoxes, 'text box')} dropped` : '',
    c.otherDrawings ? `${plural(c.otherDrawings, 'shape or chart')} dropped` : '', c.equations ? `${plural(c.equations, 'equation')} not shown` : '',
    c.hiddenRuns ? `${plural(c.hiddenRuns, 'run')} of hidden text dropped` : '', images.imagesNotShown ? `${plural(images.imagesNotShown, 'image')} in a format that could not be decoded` : '',
    c.linkedImages ? `${plural(c.linkedImages, 'linked image')} not fetched` : '', replacedNote(style.guard),
  ].filter(Boolean);
  const note = `${plural(c.headings, 'heading')}, ${plural(c.paragraphs, 'paragraph')}, ${plural(c.listItems, 'list item')}, ${plural(c.tables, 'table')}, ${plural(images.images, 'image')}, ${plural(c.notes, 'note')}`
    + `\nContent and basic structure only; the layout of the original is not reproduced.${dropped.length ? `\n${dropped.join('; ')}` : ''}`;
  return pdfResult(doc, `${stem(file.name)}.pdf`, { ...c, ...images, replacedCharacters: style.guard.replaced }, note);
}


export const DOCX_NOTES = `${KEPT} ${DROPPED}`;
