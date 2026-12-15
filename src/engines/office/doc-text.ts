// Word and OpenDocument text documents out as HTML, Markdown or plain text. The
// documents are read by docx.ts and odf.ts (the same readers the PDF converters use);
// this file only writes their content out again.
import { ToolError, type Engine, type FileData, type ToolResult } from '../../registry.ts';
import { plural, stem } from '../pdf/util.ts';
import { decodeEntities, htmlToMarkdown, parseHtml, tableGrid, type El, type Node } from '../text/html.ts';
import { formatCounter, type CounterKind } from './layout.ts';
import { readDocx } from './docx.ts';
import type { Block, ImageSource, Span, TableBlock, TableCell } from './layout.ts';
import { readOdt } from './odf.ts';

const esc = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const IMAGE_EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/bmp': 'bmp', 'image/svg+xml': 'svg', 'image/tiff': 'tif' };

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const safeLink = (href: string) => /^(?:https?:|mailto:)/i.test(href.trim());

/** Inline HTML for spans; consecutive spans of one hyperlink become one link (http, https and mailto only). */
function spansHtml(spans: readonly Span[], keepTabs = false): string {
  const groups: { link?: string; spans: Span[] }[] = [];
  for (const span of spans) {
    const link = span.link && safeLink(span.link) ? span.link : undefined;
    if (span.linkAddress && groups.at(-1)?.link) continue; // The link itself is made; its address in brackets is not needed.
    const last = groups.at(-1);
    if (last && last.link === link) last.spans.push(span); else groups.push({ link, spans: [span] });
  }
  return groups.map((group) => {
    const inner = formattedHtml(group.spans, keepTabs);
    return group.link && inner.trim() !== '' ? `<a href="${esc(group.link.trim())}">${inner}</a>` : inner;
  }).join('');
}

/** Spans as HTML; a tab is a space in HTML, unless kept for the plain-text writer. */
function formattedHtml(spans: readonly Span[], keepTabs: boolean): string {
  return spans.map((span) => {
    let out = esc(keepTabs ? span.text : span.text.replace(/\t/g, ' ')).replace(/\n/g, '<br>');
    if (out.trim() === '') return out;
    if (span.code) out = `<code>${out}</code>`;
    if (span.script === 'super') out = `<sup>${out}</sup>`;
    if (span.script === 'sub') out = `<sub>${out}</sub>`;
    if (span.strike) out = `<s>${out}</s>`;
    if (span.underline) out = `<u>${out}</u>`;
    if (span.italic) out = `<em>${out}</em>`;
    if (span.bold) out = `<strong>${out}</strong>`;
    return out;
  }).join('').replace(/<\/strong><strong>|<\/em><em>/g, '');
}

type ImageMode = 'embed' | 'files' | 'drop';

const LIST_TYPE: Record<string, string> = { lowerLetter: 'a', upperLetter: 'A', lowerRoman: 'i', upperRoman: 'I' };

class HtmlWriter {
  images: FileData[] = [];
  dropped = 0;
  private readonly mode: ImageMode;
  /** For the plain-text writer: keep tabs, and write each list item's own marker (such as "a)") in a data-marker attribute. */
  private readonly markers: boolean;
  constructor(mode: ImageMode, markers = false) { this.mode = mode; this.markers = markers; }

  image(source: ImageSource): string {
    if (this.mode === 'drop') { this.dropped++; return ''; }
    const type = source.file.type || 'application/octet-stream';
    const size = source.width && source.height ? ` width="${Math.round((source.width * 4) / 3)}" height="${Math.round((source.height * 4) / 3)}"` : '';
    if (this.mode === 'embed') return `<img src="data:${type};base64,${base64(source.file.bytes)}" alt=""${size}>`;
    const name = `images/image${this.images.length + 1}.${IMAGE_EXT[type] ?? 'bin'}`;
    this.images.push({ name, type, bytes: source.file.bytes });
    return `<img src="${name}" alt=""${size}>`;
  }

  cell(cell: TableCell, header: boolean): string {
    const tag = header ? 'th' : 'td';
    const attrs = `${cell.span && cell.span > 1 ? ` colspan="${cell.span}"` : ''}${cell.rowSpan && cell.rowSpan > 1 ? ` rowspan="${cell.rowSpan}"` : ''}`;
    const inner = cell.content.map((item) => {
      if (Array.isArray(item)) return spansHtml(item, this.markers);
      if (item.kind === 'table') return this.table(item);
      if (item.kind === 'imageSource') return this.image(item);
      return '';
    }).filter(Boolean).join('<br>');
    return `<${tag}${attrs}>${inner}</${tag}>`;
  }

  table(table: TableBlock): string {
    const head = table.headerRows ?? 0;
    const row = (cells: TableCell[], header: boolean) => `<tr>${cells.filter((c) => !c.mergeUp).map((c) => this.cell(c, header)).join('')}</tr>`;
    const thead = head > 0 ? `<thead>${table.rows.slice(0, head).map((r) => row(r, true)).join('')}</thead>` : '';
    return `<table>${thead}<tbody>${table.rows.slice(head).map((r) => row(r, false)).join('\n')}</tbody></table>`;
  }

  /** Blocks as HTML; list items (text blocks with a marker) are gathered into nested lists by their indent. */
  blocks(blocks: Block[]): string {
    const out: string[] = [];
    const open: { indent: number; tag: 'ul' | 'ol' }[] = [];
    const tail = (html: string) => { out[out.length - 1] += html; };
    const closeTo = (indent: number) => {
      while (open.length > 0 && open[open.length - 1]!.indent > indent) tail(`</li></${open.pop()!.tag}>`);
    };
    const closeAll = () => closeTo(-1);
    // The kind of the block written last, so runs of code or quotation paragraphs can be joined.
    let last: 'pre' | 'quote' | undefined;
    for (const block of blocks) {
      const kind = last;
      last = undefined;
      if (block.kind === 'text' && block.marker !== undefined && !/^\[\d+\]$/.test(block.marker)) {
        const indent = block.indent ?? 0;
        const tag = /^\(?[\da-zA-Z]{1,6}[.)]$/.test(block.marker.trim()) ? 'ol' : 'ul';
        closeTo(indent);
        // A list of the other kind at the same depth starts a new list.
        if (open.length > 0 && open[open.length - 1]!.indent === indent && open[open.length - 1]!.tag !== tag) tail(`</li></${open.pop()!.tag}>`);
        const top = open[open.length - 1];
        if (top && top.indent === indent) tail('</li>');
        else open.push({ indent, tag });
        if (!top || top.indent !== indent) {
          // A numbered list keeps its first number and its style (5., a), iv.).
          const counter = tag === 'ol' ? block.counter : undefined;
          out.push(`<${tag}${counter && counter.value !== 1 ? ` start="${counter.value}"` : ''}${counter && LIST_TYPE[counter.kind] ? ` type="${LIST_TYPE[counter.kind]}"` : ''}>`);
        }
        out.push(`<li${this.markers ? ` data-marker="${esc(block.marker.trim())}"` : ''}>${spansHtml(block.spans, this.markers)}`);
        continue;
      }
      closeAll();
      switch (block.kind) {
        case 'text': {
          const inner = spansHtml(block.spans, this.markers);
          if (block.marker !== undefined) out.push(`<p>${esc(block.marker)} ${inner}</p>`);
          else if (block.heading !== undefined) { const level = Math.max(1, Math.min(6, block.heading)); out.push(`<h${level}>${inner}</h${level}>`); }
          else if (block.pre) {
            // Code keeps its line breaks as text; paragraphs of code in a row are one block.
            const code = esc(block.spans.map((span) => span.text).join(''));
            if (kind === 'pre') out[out.length - 1] = out[out.length - 1]!.replace(/<\/pre>$/, `\n${code}</pre>`); else out.push(`<pre>${code}</pre>`);
            last = 'pre';
            continue;
          } else if (block.bars?.length) {
            // Quotation paragraphs in a row are one quotation.
            if (kind === 'quote') out[out.length - 1] = out[out.length - 1]!.replace(/<\/blockquote>$/, `<p>${inner}</p></blockquote>`); else out.push(`<blockquote><p>${inner}</p></blockquote>`);
            last = 'quote';
            continue;
          } else out.push(`<p${block.align === 'center' || block.align === 'right' ? ` style="text-align:${block.align}"` : ''}>${inner}</p>`);
          break;
        }
        case 'table': out.push(this.table(block)); break;
        case 'imageSource': { const img = this.image(block); if (img) out.push(`<p>${img}</p>`); break; }
        case 'rule': out.push('<hr>'); break;
        default: break; // Page breaks have no place in a flowing document.
      }
    }
    closeAll();
    return out.join('\n');
  }
}


// ---------------------------------------------------------------- plain text

const isEl = (node: Node): node is El => typeof node !== 'string';
const SKIP = new Set(['img', 'style', 'script', 'head', 'title']);

/**
 * The text of inline content; <br> and paragraphs inside become line breaks, a footnote number [1], and
 * a link its text with the address in brackets. The HTML comes from the document readers, whose text
 * nodes hold the document's own spaces and tabs, so those are kept.
 */
function inlineOf(nodes: Node[]): string {
  return nodes.map((node) => {
    if (!isEl(node)) return decodeEntities(node);
    if (SKIP.has(node.name)) return '';
    if (node.name === 'br') return '\n';
    if (node.name === 'sup' && /^\s*\d+\s*$/.test(inlineOf(node.children))) return `[${inlineOf(node.children).trim()}]`;
    if (node.name === 'p' || node.name === 'div') return `\n${inlineOf(node.children)}\n`;
    if (node.name === 'a' && node.attrs.href) {
      const text = inlineOf(node.children);
      return text.trim() && text.trim() !== node.attrs.href ? `${text} (${node.attrs.href})` : text;
    }
    return inlineOf(node.children);
  }).join('').replace(/[ \t]*\n[ \t]*/g, '\n');
}

const OL_KINDS: Record<string, CounterKind> = { a: 'lowerLetter', A: 'upperLetter', i: 'lowerRoman', I: 'upperRoman' };

/** HTML as plain text: paragraphs apart, list items marked "- " or "1. " and indented by depth, table rows with tab-separated cells. */
export function documentText(html: string): string {
  const blocks: string[] = [];
  const list = (el: El, depth: number, lines: string[]) => {
    let n = Number(el.attrs.start ?? 1) || 1;
    const kind = OL_KINDS[el.attrs.type ?? ''] ?? 'decimal';
    for (const item of el.children.filter(isEl).filter((c) => c.name === 'li')) {
      const own = item.attrs['data-marker'];
      const marker = own && own !== '•' ? `${own} ` : el.name === 'ol' ? `${formatCounter(n, kind)}. ` : '- ';
      n++;
      const body = inlineOf(item.children.filter((c) => !isEl(c) || (c.name !== 'ul' && c.name !== 'ol'))).trim();
      lines.push(`${'  '.repeat(depth)}${marker}${body.replace(/\n/g, `\n${'  '.repeat(depth + 1)}`)}`);
      for (const sub of item.children.filter(isEl).filter((c) => c.name === 'ul' || c.name === 'ol')) list(sub, depth + 1, lines);
    }
  };
  // Table rows as tab-separated cells; a cell merged across or down leaves its other columns empty, so
  // later cells stay in their own columns.
  const rows = (el: El, lines: string[]) => {
    const trs: El[] = [];
    const collect = (parent: El) => { for (const child of parent.children.filter(isEl)) if (child.name === 'tr') trs.push(child); else if (child.name !== 'table') collect(child); };
    collect(el);
    const cells = (tr: El) => tr.children.filter(isEl).filter((c) => c.name === 'td' || c.name === 'th');
    for (const row of tableGrid(trs.map(cells))) {
      while (row.length && row[row.length - 1] === undefined) row.pop();
      lines.push(row.map((c) => (c ? inlineOf(c.children).replace(/\s*\n\s*/g, ' ').trim() : '')).join('\t'));
    }
  };
  const walk = (nodes: Node[]) => {
    let loose = '';
    const flush = () => { if (loose.trim()) blocks.push(loose.trim()); loose = ''; };
    for (const node of nodes) {
      if (!isEl(node)) { loose += decodeEntities(node.replace(/\s+/g, ' ')); continue; }
      if (SKIP.has(node.name)) continue;
      switch (node.name) {
        case 'ul': case 'ol': { flush(); const lines: string[] = []; list(node, 0, lines); if (lines.length) blocks.push(lines.join('\n')); break; }
        case 'table': { flush(); const lines: string[] = []; rows(node, lines); if (lines.length) blocks.push(lines.join('\n')); break; }
        case 'p': case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': case 'pre': { flush(); const text = inlineOf(node.children).trim(); if (text) blocks.push(text); break; }
        case 'hr': flush(); break;
        case 'div': case 'body': case 'html': case 'section': case 'blockquote': case 'thead': case 'tbody': flush(); walk(node.children); break;
        default: loose += inlineOf([node]);
      }
    }
    flush();
  };
  walk(parseHtml(html).children);
  return blocks.join('\n\n');
}

const accept = ['.docx'];

// Placeholders for Markdown footnotes, put in before the HTML is written and turned into [^1] and "[^1]: " after,
// so the Markdown writer does not escape the brackets. Private-use characters, never in a document's own text.
const REF_OPEN = '\uE000';
const REF_CLOSE = '\uE001';
const NOTE_OPEN = '\uE002';
const NOTE_CLOSE = '\uE003';
const NOTE_MORE = '\uE004';

/** Turn the reader's note references ([1] raised) and its "Notes" section into Markdown footnote placeholders. */
function footnotePlaceholders(blocks: Block[], notesFrom: number): Block[] {
  const refs = (spans: Span[]): Span[] => spans.map((span) => {
    const n = span.script === 'super' ? /^\[(\d+)\]$/.exec(span.text) : null;
    return n ? { text: `${REF_OPEN}${n[1]}${REF_CLOSE}` } : span;
  });
  const inTable = (table: TableBlock): TableBlock => ({ ...table, rows: table.rows.map((row) => row.map((cell) => ({ ...cell, content: cell.content.map((item) => (Array.isArray(item) ? refs(item) : item.kind === 'table' ? inTable(item) : item)) }))) });
  const body = blocks.slice(0, notesFrom).map((block): Block => (block.kind === 'text' ? { ...block, spans: refs(block.spans) } : block.kind === 'table' ? inTable(block) : block));
  // The notes section: its rule and heading go; each note starts "[^n]: ", and its further paragraphs are indented.
  const notes = blocks.slice(notesFrom + 2).map((block): Block => {
    if (block.kind !== 'text') return block;
    const label = block.marker !== undefined ? /^\[(\d+)\]$/.exec(block.marker) : null;
    const { marker: _marker, indent: _indent, ...rest } = block;
    if (label) return { ...rest, spans: [{ text: `${NOTE_OPEN}${label[1]}${NOTE_CLOSE}` }, ...refs(block.spans)] };
    return { ...block, indent: undefined, spans: [{ text: NOTE_MORE }, ...refs(block.spans)] };
  });
  return [...body, ...notes];
}

/** The Markdown with its footnote placeholders written out. */
const markdownFootnotes = (markdown: string): string => markdown
  .replace(new RegExp(`${REF_OPEN}(\\d+)${REF_CLOSE}`, 'g'), '[^$1]')
  .replace(new RegExp(`${NOTE_OPEN}(\\d+)${NOTE_CLOSE}\\s*`, 'g'), '[^$1]: ')
  .replace(new RegExp(NOTE_MORE, 'g'), '    ');

function docxBody(file: FileData, mode: ImageMode, markers = false, footnotes = false): { html: string; writer: HtmlWriter; summary: string } {
  const read = readDocx(file);
  const c = read.counts;
  const blocks = footnotes && read.notesFrom !== undefined ? footnotePlaceholders(read.blocks, read.notesFrom) : read.blocks;
  const writer = new HtmlWriter(mode, markers);
  const html = writer.blocks(blocks);
  const skipped = [
    c.deletedRuns ? `${plural(c.deletedRuns, 'tracked deletion')} left out` : '', c.textBoxes ? `${plural(c.textBoxes, 'text box')} dropped` : '',
    c.otherDrawings ? `${plural(c.otherDrawings, 'shape or chart')} dropped` : '', c.equations ? `${plural(c.equations, 'equation')} shown as [equation]` : '',
    c.hiddenRuns ? `${plural(c.hiddenRuns, 'run')} of hidden text dropped` : '', c.linkedImages ? `${plural(c.linkedImages, 'linked image')} not fetched` : '',
  ].filter(Boolean);
  const summary = `${plural(c.headings, 'heading')}, ${plural(c.paragraphs, 'paragraph')}, ${plural(c.listItems, 'list item')}, ${plural(c.tables, 'table')}, ${plural(c.notes, 'note')}${skipped.length ? `; ${skipped.join('; ')}` : ''}`;
  return { html, writer, summary };
}

function imageNote(writer: HtmlWriter, mode: ImageMode): string {
  if (mode === 'drop') return writer.dropped ? `${plural(writer.dropped, 'image')} left out` : '';
  if (mode === 'files') return writer.images.length ? `${plural(writer.images.length, 'image')} saved as separate files under images/` : '';
  return '';
}

const imagesParam = (fallback: ImageMode, what: string) => ({
  type: 'enum' as const, values: ['embed', 'files', 'drop'], default: fallback,
  description: `Pictures in the document: embed them in the ${what} as data URLs, save them as separate files beside it (images/image1.png, ...), or leave them out.`,
});

export const docxToHtml: Engine = {
  id: 'docx-to-html',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept, description: 'The Word document (.docx). An older .doc file is not read: save it as .docx in Word, LibreOffice or Google Docs first.' },
    images: imagesParam('embed', 'HTML'),
    fullPage: { type: 'boolean', default: true, description: 'Write a complete HTML page with a title and simple styles; off gives just the body content to paste into another page or a CMS.' },
  },
  run(args): ToolResult {
    const file = args.input as FileData;
    const { html, writer, summary } = docxBody(file, args.images);
    const title = stem(file.name);
    const page = args.fullPage
      ? `<!DOCTYPE html>\n<html>\n<head>\n<meta charset="utf-8">\n<title>${esc(title)}</title>\n<style>body{font-family:system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;line-height:1.5}table{border-collapse:collapse}td,th{border:1px solid #999;padding:.25rem .5rem;vertical-align:top}img{max-width:100%;height:auto}</style>\n</head>\n<body>\n${html}\n</body>\n</html>\n`
      : `${html}\n`;
    const name = `${title}.html`;
    const notes = [summary, imageNote(writer, args.images)].filter(Boolean).join('; ');
    return {
      text: `${name}: ${page.length} characters. ${notes}.\nStructure and basic formatting only (bold, italic, underline, lists, tables, links); Word's fonts, colours and page layout are not carried over.`,
      data: { name, characters: page.length, images: writer.images.length, html: page.length <= 200_000 ? page : undefined },
      files: [{ name, type: 'text/html', bytes: new TextEncoder().encode(page) }, ...writer.images],
    };
  },
};

export const docxToMarkdown: Engine = {
  id: 'docx-to-markdown',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept, description: 'The Word document (.docx). An older .doc file is not read: save it as .docx in Word, LibreOffice or Google Docs first.' },
    images: imagesParam('files', 'Markdown'),
  },
  run(args): ToolResult {
    const file = args.input as FileData;
    const { html, writer, summary } = docxBody(file, args.images, false, true);
    // Notes become Markdown footnotes: [^1] in the text and "[^1]: ..." at the end.
    const markdown = `${markdownFootnotes(htmlToMarkdown(html)).trim()}\n`;
    const name = `${stem(file.name)}.md`;
    const notes = [summary, imageNote(writer, args.images)].filter(Boolean).join('; ');
    return {
      text: markdown.length <= 20_000 ? `${markdown}\n---\n${name}: ${notes}.` : `${name}: ${markdown.length} characters. ${notes}.`,
      data: { name, characters: markdown.length, images: writer.images.length, markdown },
      files: [{ name, type: 'text/markdown', bytes: new TextEncoder().encode(markdown) }, ...writer.images],
    };
  },
};

export const docxToText: Engine = {
  id: 'docx-to-text',
  params: {
    input: { type: 'file', required: true, accept, description: 'The Word document (.docx). An older .doc file is not read: save it as .docx in Word, LibreOffice or Google Docs first.' },
  },
  run(args): ToolResult {
    const file = args.input as FileData;
    const { html, summary } = docxBody(file, 'drop', true);
    const text = documentText(html);
    if (text.trim() === '') throw new ToolError(`${file.name} has no text in its body`);
    return { text, data: { text, characters: text.length, summary } };
  },
};

export const odtToText: Engine = {
  id: 'odt-to-text',
  params: {
    input: { type: 'file', required: true, accept: ['.odt', '.ott', 'application/vnd.oasis.opendocument.text'], description: 'An OpenDocument text file (.odt) from LibreOffice Writer, OpenOffice, Google Docs or Word.' },
  },
  run(args): ToolResult {
    const file = args.input as FileData;
    const { html, title, counts: c, notes } = readOdt(file);
    const text = documentText(html);
    if (text.trim() === '') throw new ToolError(`${file.name} has no text in its body`);
    return { text, data: { text, characters: text.length, title, headings: c.headings, paragraphs: c.paragraphs, tables: c.tables, notes } };
  },
};
