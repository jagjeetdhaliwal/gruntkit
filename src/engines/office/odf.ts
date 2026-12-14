import type { Platform } from '../../platform.ts';
import { ToolError, type Engine, type FileData, type Param } from '../../registry.ts';
import { parseCsv } from '../json-csv.ts';
import { pickDelimiter, stripBom } from '../data/csv.ts';
import { describeFile, plural } from '../pdf/util.ts';
import { htmlToPdf } from './html.ts';
import { pageParams } from './layout.ts';
import { readRtf } from './rtf.ts';
import { OfficePackage, elements, isEl, type XmlEl } from './xml.ts';
import { maxOf } from '../extremes.ts';

// Documents that become PDFs by way of HTML: OpenDocument text and spreadsheets, RTF and CSV are turned
// into the HTML subset that html-to-pdf lays out, so they share its fonts, tables, lists and pictures.

const esc = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const stemOf = (name: string): string => name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'document';

/** Run html-to-pdf on generated HTML with the caller's page settings. */
async function layout(html: string, args: Record<string, any>, name: string, title: string, platform: Platform, summary: string, extra: Record<string, unknown>) {
  const defaults = Object.fromEntries(Object.entries(htmlToPdf.params).filter(([, p]) => p.default !== undefined).map(([k, p]) => [k, p.default]));
  const pass = Object.fromEntries(Object.keys(htmlToPdf.params).filter((k) => k in args).map((k) => [k, args[k]]));
  const result = await htmlToPdf.run({ ...defaults, ...pass, input: html, title, name }, platform);
  const file = result.files![0]!;
  const data = result.data as Record<string, unknown>;
  const replaced = Number(data.replacedCharacters ?? 0);
  return {
    text: [describeFile(file, Number(data.pages)), summary, ...(replaced ? [`${plural(replaced, 'character')} the PDF fonts cannot draw (such as emoji) printed as "?"`] : [])].join('\n'),
    data: { file: file.name, pages: data.pages, bytes: file.bytes.length, ...extra, replacedCharacters: replaced },
    files: [file],
  };
}

const pages = (fontSize: number, orientation?: readonly string[]): Record<string, Param> => pageParams(fontSize, orientation);

// ---------------------------------------------------------------------------
// CSV

export const csvToPdf: Engine = {
  id: 'csv-to-pdf',
  outputsFiles: true,
  params: {
    input: { type: 'text', description: 'CSV text.', required: true },
    delimiter: { type: 'string', description: 'Delimiter, one character (\\t for tab), or "auto" to use whichever of comma, semicolon, tab and bar the first line has most of (Excel in many European languages saves CSV with semicolons).', default: 'auto' },
    header: { type: 'boolean', description: 'Treat the first row as column headings: shown in bold and repeated at the top of every page.', default: true },
    title: { type: 'string', description: 'Optional heading above the table, also stored as the PDF title.', default: '' },
    ...pages(9, ['landscape', 'portrait']),
    name: { type: 'string', description: 'Output file name without the extension.', default: 'table' },
  },
  async run(args, platform) {
    const delimiter = pickDelimiter(String(args.delimiter), String(args.input));
    const rows = parseCsv(stripBom(String(args.input)), delimiter).filter((row) => !(row.length === 1 && row[0] === ''));
    if (rows.length === 0) throw new ToolError('The CSV is empty');
    if (rows.length > 20_000) throw new ToolError(`The CSV has ${rows.length} rows; the limit is 20,000`);
    const width = maxOf(rows.map((r) => r.length));
    const body = args.header ? rows.slice(1) : rows;
    // A column whose filled cells are all numbers is right-aligned.
    const numeric = Array.from({ length: width }, (_, c) => {
      const values = body.map((r) => (r[c] ?? '').trim()).filter(Boolean);
      return values.length > 0 && values.every((v) => /^[-+(]?[$£€¥]?\s?\d[\d,.\s]*%?\)?$/.test(v));
    });
    const cell = (tag: string, value: string, c: number) => `<${tag}${numeric[c] && tag === 'td' ? ' style="text-align:right"' : ''}>${esc(value)}</${tag}>`;
    const line = (row: string[], tag: string) => `<tr>${Array.from({ length: width }, (_, c) => cell(tag, row[c] ?? '', c)).join('')}</tr>`;
    const html = `${args.title ? `<h1>${esc(args.title)}</h1>\n` : ''}<table style="border-collapse:collapse">${args.header ? `<thead>${line(rows[0]!, 'th')}</thead>` : ''}<tbody>${body.map((r) => line(r, 'td')).join('\n')}</tbody></table>`;
    const auto = String(args.delimiter) === 'auto' || args.delimiter === '';
    const read = auto && delimiter !== ',' ? `; read as ${{ ';': 'semicolon', '\t': 'tab', '|': 'bar' }[delimiter]}-separated` : '';
    return layout(html, args, args.name, args.title, platform, `${plural(body.length, 'row')} x ${plural(width, 'column')}${args.header ? ', with a header row' : ''}${read}`, { rows: body.length, columns: width, delimiter });
  },
};

// ---------------------------------------------------------------------------
// RTF

export const rtfToPdf: Engine = {
  id: 'rtf-to-pdf',
  outputsFiles: true,
  params: {
    input: { type: 'file', description: 'An RTF document (WordPad, Word, TextEdit and others).', required: true, accept: ['.rtf', 'application/rtf', 'text/rtf'] },
    ...pages(11),
  },
  async run(args, platform) {
    const file = args.input as FileData;
    if (file.bytes.length === 0) throw new ToolError(`${file.name} is empty (0 bytes)`);
    const head = new TextDecoder('latin1').decode(file.bytes.subarray(0, 8));
    if (!head.startsWith('{\\rtf')) throw new ToolError(`${file.name} is not an RTF document (it does not start with {\\rtf)`);
    const result = readRtf(file.bytes);
    const html = result.html ?? `<pre>${esc(result.text ?? '')}</pre>`;
    return layout(html, args, stemOf(file.name), '', platform, `Converted by way of HTML: ${plural(result.tables ?? 0, 'table')}, ${plural(result.images ?? 0, 'picture')}; page size, fonts and exact spacing are this tool's own.`,
      { tables: result.tables, images: result.images });
  },
};

// ---------------------------------------------------------------------------
// OpenDocument

interface TextStyle { bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; color?: string; position?: 'super' | 'sub'; align?: string; size?: string }

class Styles {
  private readonly raw = new Map<string, { parent?: string; props: TextStyle }>();
  private readonly lists = new Map<string, boolean[]>();
  constructor(...roots: (XmlEl | undefined)[]) {
    for (const root of roots) if (root) this.scan(root);
  }
  private scan(node: XmlEl): void {
    for (const el of elements(node)) {
      if (el.name === 'style:style' && el.attrs['style:name']) {
        const props: TextStyle = {};
        for (const p of elements(el)) {
          const a = p.attrs;
          if (p.name === 'style:text-properties') {
            if (a['fo:font-weight']) props.bold = a['fo:font-weight'] === 'bold' || Number(a['fo:font-weight']) >= 600;
            if (a['fo:font-style']) props.italic = a['fo:font-style'] === 'italic' || a['fo:font-style'] === 'oblique';
            if (a['style:text-underline-style']) props.underline = a['style:text-underline-style'] !== 'none';
            if (a['style:text-line-through-style']) props.strike = a['style:text-line-through-style'] !== 'none';
            if (/^#[0-9a-f]{6}$/i.test(a['fo:color'] ?? '')) props.color = a['fo:color']!.toLowerCase();
            if (a['fo:font-size'] && /^\d+(\.\d+)?pt$/.test(a['fo:font-size'])) props.size = a['fo:font-size'];
            const position = a['style:text-position'];
            if (position) props.position = /^super|^\d/.test(position) && !/^-/.test(position) && position !== '0%' ? 'super' : /^sub|^-/.test(position) ? 'sub' : undefined;
          } else if (p.name === 'style:paragraph-properties') {
            const align = a['fo:text-align'];
            if (align) props.align = align === 'start' ? 'left' : align === 'end' ? 'right' : align;
          }
        }
        this.raw.set(el.attrs['style:name']!, { parent: el.attrs['style:parent-style-name'], props });
      } else if (el.name === 'text:list-style' && el.attrs['style:name']) {
        const levels: boolean[] = [];
        for (const level of elements(el)) {
          const n = Number(level.attrs['text:level'] ?? 1) - 1;
          levels[n] = level.name === 'text:list-level-style-number';
        }
        this.lists.set(el.attrs['style:name']!, levels);
      } else if (el.name === 'office:styles' || el.name === 'office:automatic-styles' || el.name === 'office:document-styles' || el.name === 'office:document-content') {
        this.scan(el);
      }
    }
  }
  get(name: string | undefined): TextStyle {
    const out: TextStyle = {};
    const chain: TextStyle[] = [];
    for (let at = name, depth = 0; at && depth < 20; depth++) {
      const style = this.raw.get(at);
      if (!style) break;
      chain.unshift(style.props);
      at = style.parent;
    }
    for (const props of chain) Object.assign(out, Object.fromEntries(Object.entries(props).filter(([, v]) => v !== undefined)));
    return out;
  }
  numbered(listStyle: string | undefined, level: number): boolean {
    return listStyle ? this.lists.get(listStyle)?.[level] === true : false;
  }
}

const LENGTH: Record<string, number> = { in: 96, cm: 96 / 2.54, mm: 96 / 25.4, pt: 96 / 72, pc: 16, px: 1 };
const toPx = (value: string | undefined): number | undefined => {
  const match = /^([\d.]+)(in|cm|mm|pt|pc|px)$/.exec(value ?? '');
  return match ? Math.round(Number(match[1]) * LENGTH[match[2]!]!) : undefined;
};

const IMAGE_MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' };

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

class OdtWriter {
  notes: string[] = [];
  counts = { headings: 0, paragraphs: 0, lists: 0, tables: 0, images: 0, imagesSkipped: 0 };
  private readonly pkg: OfficePackage;
  private readonly styles: Styles;
  constructor(pkg: OfficePackage, styles: Styles) {
    this.pkg = pkg;
    this.styles = styles;
  }

  inline(node: XmlEl | string): string {
    // ODF 1.3 part 3, 6.1.2: in a paragraph, runs of spaces, tabs and line ends count as one space; text:s and text:tab give more.
    if (!isEl(node)) return esc(node.replace(/[ \t\r\n]+/g, ' '));
    const a = node.attrs;
    switch (node.name) {
      case 'text:span': return this.styled(this.styles.get(a['text:style-name']), this.inlines(node));
      case 'text:a': {
        const href = a['xlink:href'] ?? '';
        return /^(https?:|mailto:)/i.test(href) ? `<a href="${esc(href)}">${this.inlines(node)}</a>` : this.inlines(node);
      }
      case 'text:line-break': return '<br>';
      case 'text:tab': return '\t';
      case 'text:s': return ' '.repeat(Math.min(100, Math.max(1, Number(a['text:c'] ?? 1))));
      case 'text:note': {
        const body = elements(node, 'text:note-body')[0];
        this.notes.push(body ? elements(body).map((p) => this.inlines(p)).join(' ') : '');
        return `<sup>${this.notes.length}</sup>`;
      }
      case 'draw:frame': return this.frame(node);
      case 'office:annotation': case 'text:bookmark': case 'text:bookmark-start': case 'text:bookmark-end': case 'text:soft-page-break':
      case 'text:reference-mark-start': case 'text:reference-mark-end': case 'text:sequence-decls': case 'text:tracked-changes': case 'text:change-start': case 'text:change-end':
        return '';
      default: return this.inlines(node);
    }
  }

  inlines(node: XmlEl): string {
    return node.children.map((child) => this.inline(child)).join('');
  }

  styled(style: TextStyle, html: string): string {
    if (html === '') return html;
    let out = html;
    if (style.bold) out = `<b>${out}</b>`;
    if (style.italic) out = `<i>${out}</i>`;
    if (style.underline) out = `<u>${out}</u>`;
    if (style.strike) out = `<s>${out}</s>`;
    if (style.position) out = `<${style.position}>${out}</${style.position}>`;
    if (style.color && style.color !== '#000000') out = `<span style="color:${style.color}">${out}</span>`;
    return out;
  }

  frame(node: XmlEl): string {
    const image = elements(node, 'draw:image')[0];
    const href = image?.attrs['xlink:href'];
    if (!image || !href) return '';
    const bytes = this.pkg.bytes(href.replace(/^\.\//, ''));
    const mime = IMAGE_MIME[href.slice(href.lastIndexOf('.') + 1).toLowerCase()];
    if (!bytes || !mime) { this.counts.imagesSkipped++; return ''; }
    this.counts.images++;
    const width = toPx(node.attrs['svg:width']);
    const height = toPx(node.attrs['svg:height']);
    return `<img src="data:${mime};base64,${base64(bytes)}"${width ? ` width="${width}"` : ''}${height ? ` height="${height}"` : ''} alt="">`;
  }

  block(node: XmlEl, listStyle?: string, depth = 0): string {
    const a = node.attrs;
    switch (node.name) {
      case 'text:h': {
        this.counts.headings++;
        const level = Math.min(6, Math.max(1, Number(a['text:outline-level'] ?? 1)));
        return `<h${level}>${this.inlines(node)}</h${level}>`;
      }
      case 'text:p': {
        this.counts.paragraphs++;
        const style = this.styles.get(a['text:style-name']);
        const align = style.align && ['center', 'right', 'justify'].includes(style.align) ? ` style="text-align:${style.align}"` : '';
        const inner = this.styled({ ...style, align: undefined }, this.inlines(node));
        return `<p${align}>${inner || '<br>'}</p>`;
      }
      case 'text:list': {
        this.counts.lists++;
        const styleName = a['text:style-name'] ?? listStyle;
        const tag = this.styles.numbered(styleName, depth) ? 'ol' : 'ul';
        const items = elements(node).filter((el) => el.name === 'text:list-item' || el.name === 'text:list-header')
          .map((item) => `<li>${elements(item).map((child) => this.block(child, styleName, depth + 1)).join('')}</li>`);
        return `<${tag}>${items.join('')}</${tag}>`;
      }
      case 'table:table': return this.table(node);
      case 'draw:frame': return `<p>${this.frame(node)}</p>`;
      case 'text:soft-page-break': case 'text:sequence-decls': case 'office:forms': case 'text:tracked-changes': case 'table:named-expressions': case 'text:variable-decls': case 'text:user-field-decls':
        return '';
      default:
        return elements(node).map((child) => this.block(child, listStyle, depth)).join('\n');
    }
  }

  table(node: XmlEl): string {
    this.counts.tables++;
    const head: string[] = [];
    const body: string[] = [];
    const rows = (parent: XmlEl, into: string[]) => {
      for (const el of elements(parent)) {
        if (el.name === 'table:table-header-rows') rows(el, head);
        else if (el.name === 'table:table-rows' || el.name === 'table:table-row-group') rows(el, into);
        else if (el.name === 'table:table-row') {
          const cells = elements(el).filter((c) => c.name === 'table:table-cell').map((c) => {
            const span = Number(c.attrs['table:number-columns-spanned'] ?? 1);
            const rowSpan = Number(c.attrs['table:number-rows-spanned'] ?? 1);
            const repeat = Math.min(100, Number(c.attrs['table:number-columns-repeated'] ?? 1));
            const one = `<td${span > 1 ? ` colspan="${span}"` : ''}${rowSpan > 1 ? ` rowspan="${rowSpan}"` : ''}>${elements(c).map((child) => this.block(child)).join('')}</td>`;
            return one.repeat(repeat);
          });
          // A row written once with table:number-rows-repeated stands for that many identical rows.
          const times = Math.max(1, Math.min(100, Number(el.attrs['table:number-rows-repeated'] ?? 1) || 1));
          for (let i = 0; i < times; i++) into.push(`<tr>${cells.join('')}</tr>`);
        }
      }
    };
    rows(node, body);
    return `<table>${head.length ? `<thead>${head.join('')}</thead>` : ''}<tbody>${body.join('\n')}</tbody></table>`;
  }
}

/** OpenDocument kinds in words, with the tool on this site that converts each to PDF. */
const ODF_KINDS: Record<string, { what: string; tool?: string }> = {
  'application/vnd.oasis.opendocument.text': { what: 'a text document (.odt)', tool: 'ODT to PDF (odt-to-pdf)' },
  'application/vnd.oasis.opendocument.spreadsheet': { what: 'a spreadsheet (.ods)', tool: 'ODS to PDF (ods-to-pdf)' },
  'application/vnd.oasis.opendocument.presentation': { what: 'a presentation (.odp)' },
  'application/vnd.oasis.opendocument.graphics': { what: 'a drawing (.odg)' },
};

/** Other office packages given the wrong extension, and the tool for each. */
const OTHER_PACKAGES: [string, string, string][] = [
  ['word/document.xml', 'a Word document (.docx)', 'Word to PDF (docx-to-pdf)'],
  ['xl/workbook.xml', 'an Excel workbook (.xlsx)', 'Excel to PDF (xlsx-to-pdf)'],
  ['ppt/presentation.xml', 'a PowerPoint presentation (.pptx)', 'PowerPoint to PDF (pptx-to-pdf)'],
];

function openOdf(file: FileData, extension: string, mime: string): OfficePackage {
  const pkg = new OfficePackage(file, extension, 'LibreOffice or OpenOffice');
  const declared = pkg.bytes('mimetype');
  const type = declared ? new TextDecoder().decode(declared).trim() : '';
  const wanted = ODF_KINDS[mime]!.what;
  if (type && type !== mime && !type.startsWith(`${mime}-template`)) {
    const found = ODF_KINDS[type.replace(/-template$/, '')];
    throw new ToolError(found
      ? `${file.name} is ${found.what}, not ${wanted}${found.tool ? `; use ${found.tool}` : ''}`
      : `${file.name} is not ${wanted}: it declares the type ${type}`);
  }
  if (!pkg.has('content.xml')) {
    const other = OTHER_PACKAGES.find(([part]) => pkg.has(part));
    throw new ToolError(other
      ? `${file.name} is ${other[1]}, not ${wanted}; use ${other[2]}`
      : `${file.name} is not ${wanted} that can be read: it has no content.xml part`);
  }
  return pkg;
}

/** An OpenDocument text file as the HTML subset html-to-pdf lays out, with its title and what was found. */
export function readOdt(file: FileData): { html: string; title: string; counts: OdtWriter['counts']; notes: number } {
  const pkg = openOdf(file, '.odt', 'application/vnd.oasis.opendocument.text');
  const content = pkg.xml('content.xml')!;
  const text = elements(elements(content, 'office:body')[0], 'office:text')[0];
  if (!text) throw new ToolError(`${file.name} has no text body; is it a spreadsheet or presentation saved as .odt?`);
  const writer = new OdtWriter(pkg, new Styles(pkg.xml('styles.xml'), content));
  let html = elements(text).map((el) => writer.block(el)).filter(Boolean).join('\n');
  // Notes under a "Notes" heading as "[1] ...", matching the [1] in the text, as the Word reader writes them.
  if (writer.notes.length) html += `\n<hr>\n<h3>Notes</h3>\n${writer.notes.map((n, i) => `<p>[${i + 1}] ${n}</p>`).join('\n')}`;
  const meta = pkg.xml('meta.xml');
  const titleEl = meta ? findDeep(meta, 'dc:title') ?? findDeep(meta, '_:title') : undefined;
  const title = titleEl ? textDeep(titleEl).trim() : '';
  return { html, title, counts: writer.counts, notes: writer.notes.length };
}

export const odtToPdf: Engine = {
  id: 'odt-to-pdf',
  outputsFiles: true,
  params: {
    input: { type: 'file', description: 'An OpenDocument text file (.odt) from LibreOffice Writer, OpenOffice, Google Docs or Word.', required: true, accept: ['.odt', '.ott', 'application/vnd.oasis.opendocument.text'] },
    ...pages(11),
  },
  async run(args, platform) {
    const file = args.input as FileData;
    const { html, title, counts: c, notes } = readOdt(file);
    return layout(html || '<p></p>', args, stemOf(file.name), title, platform,
      `${plural(c.headings, 'heading')}, ${plural(c.paragraphs, 'paragraph')}, ${plural(c.lists, 'list')}, ${plural(c.tables, 'table')}, ${plural(c.images, 'picture')}${c.imagesSkipped ? ` (${c.imagesSkipped} in other formats left out)` : ''}${notes ? `, ${plural(notes, 'note')} as endnotes` : ''}. The layout is this tool's own: page styles, fonts, headers and footers, and text boxes positioned on the page are not reproduced.`,
      { ...c, notes });
  },
};

function findDeep(node: XmlEl, name: string): XmlEl | undefined {
  for (const el of elements(node)) {
    if (el.name === name) return el;
    const deeper = findDeep(el, name);
    if (deeper) return deeper;
  }
  return undefined;
}

const textDeep = (node: XmlEl): string => node.children.map((c) => (isEl(c) ? textDeep(c) : c)).join('');

// ---------------------------------------------------------------------------
// OpenDocument spreadsheets

const NUMERIC = new Set(['float', 'percentage', 'currency', 'date', 'time']);

export const odsToPdf: Engine = {
  id: 'ods-to-pdf',
  outputsFiles: true,
  params: {
    input: { type: 'file', description: 'An OpenDocument spreadsheet (.ods) from LibreOffice Calc, OpenOffice or Google Sheets.', required: true, accept: ['.ods', '.ots', 'application/vnd.oasis.opendocument.spreadsheet'] },
    sheets: { type: 'string', description: 'Sheet names to include, separated by commas; empty means every sheet.', default: '' },
    ...pages(9, ['landscape', 'portrait']),
  },
  async run(args, platform) {
    const file = args.input as FileData;
    const pkg = openOdf(file, '.ods', 'application/vnd.oasis.opendocument.spreadsheet');
    const content = pkg.xml('content.xml')!;
    const book = elements(elements(content, 'office:body')[0], 'office:spreadsheet')[0];
    if (!book) throw new ToolError(`${file.name} has no spreadsheet body; is it a text document saved as .ods?`);
    const tables = elements(book, 'table:table');
    const wanted = String(args.sheets).split(',').map((s) => s.trim()).filter(Boolean);
    for (const name of wanted) if (!tables.some((t) => t.attrs['table:name'] === name)) throw new ToolError(`No sheet named "${name}" (sheets: ${tables.map((t) => t.attrs['table:name']).join(', ')})`);
    const parts: string[] = [];
    const report: { name: string; rows: number; columns: number }[] = [];
    for (const table of tables) {
      const name = table.attrs['table:name'] ?? `Sheet ${report.length + 1}`;
      if (wanted.length && !wanted.includes(name)) continue;
      const grid: { text: string; numeric: boolean; colspan: number; rowspan: number; covered: boolean }[][] = [];
      const collect = (parent: XmlEl) => {
        for (const el of elements(parent)) {
          if (el.name === 'table:table-header-rows' || el.name === 'table:table-rows' || el.name === 'table:table-row-group') { collect(el); continue; }
          if (el.name !== 'table:table-row') continue;
          const row: (typeof grid)[number] = [];
          for (const cell of elements(el)) {
            if (cell.name !== 'table:table-cell' && cell.name !== 'table:covered-table-cell') continue;
            const repeat = Math.min(Number(cell.attrs['table:number-columns-repeated'] ?? 1), 1024 - row.length);
            const text = elements(cell, 'text:p').map(textDeep).join('\n');
            for (let r = 0; r < repeat; r++) {
              row.push({ text, numeric: NUMERIC.has(cell.attrs['office:value-type'] ?? ''), colspan: Number(cell.attrs['table:number-columns-spanned'] ?? 1), rowspan: Number(cell.attrs['table:number-rows-spanned'] ?? 1), covered: cell.name === 'table:covered-table-cell' });
            }
            if (row.length >= 1024) break;
          }
          const repeat = Math.min(Number(el.attrs['table:number-rows-repeated'] ?? 1), 100_000);
          // Empty rows repeated a million times fill the rest of the sheet; only rows with content are kept.
          const empty = row.every((c) => c.text === '');
          for (let r = 0; r < (empty ? Math.min(repeat, 1) : repeat) && grid.length < 20_000; r++) grid.push(row);
        }
      };
      collect(table);
      let lastRow = grid.length - 1;
      while (lastRow >= 0 && grid[lastRow]!.every((c) => c.text === '')) lastRow--;
      let lastCol = -1;
      for (let r = 0; r <= lastRow; r++) grid[r]!.forEach((c, i) => { if (c.text !== '' && i > lastCol) lastCol = i; });
      report.push({ name, rows: lastRow + 1, columns: lastCol + 1 });
      if (lastRow < 0) { parts.push(`<h2>${esc(name)}</h2>\n<p>(empty sheet)</p>`); continue; }
      const rows = grid.slice(0, lastRow + 1).map((row) => `<tr>${row.slice(0, lastCol + 1).map((c) => (c.covered ? '' : `<td${c.colspan > 1 ? ` colspan="${c.colspan}"` : ''}${c.rowspan > 1 ? ` rowspan="${c.rowspan}"` : ''}${c.numeric ? ' style="text-align:right"' : ''}>${esc(c.text).replace(/\n/g, '<br>')}</td>`)).join('')}</tr>`);
      parts.push(`<h2>${esc(name)}</h2>\n<table style="border-collapse:collapse"><tbody>${rows.join('\n')}</tbody></table>`);
    }
    return layout(parts.join('\n<div style="page-break-before:always"></div>\n'), args, stemOf(file.name), '', platform,
      `${plural(report.length, 'sheet')}: ${report.map((s) => `${s.name} (${s.rows} x ${s.columns})`).join(', ')}. Cells show the text the spreadsheet stored for them (its own number formatting); fonts, colours, borders, column widths and charts are not reproduced.`,
      { sheets: report });
  },
};
