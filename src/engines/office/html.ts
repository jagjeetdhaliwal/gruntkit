import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { decodeEntity } from '../text/html.ts';
import type { El, Node } from '../text/html.ts';
import { newPdf, pdfResult, plural } from '../pdf/util.ts';
import { cellContent, checkPage, cleanBlocks, formatCounter, makeStyle, pageParams, pageSize, renderBlocks, replacedNote, resolveImages, spansText } from './layout.ts';
import type { Block, CounterKind, Span, TableBlock, TableCell, TextBlock } from './layout.ts';

// HTML as a document: a stated subset of elements laid out as headings, paragraphs, lists, tables
// and images. There is no CSS and nothing is fetched.

// Named character references of HTML 4 beyond Latin-1 and common typography, so that they become
// the character they stand for (and are then checked against what the fonts can draw).
const GREEK = 'Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho - Sigma Tau Upsilon Phi Chi Psi Omega'.split(' ');
const GREEK_SMALL = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigmaf sigma tau upsilon phi chi psi omega'.split(' ');
const MORE: Record<string, number> = {
  OElig: 338, oelig: 339, Scaron: 352, scaron: 353, Yuml: 376, fnof: 402, circ: 710, tilde: 732, thetasym: 977, upsih: 978, piv: 982,
  oline: 8254, frasl: 8260, image: 8465, weierp: 8472, real: 8476, alefsym: 8501, crarr: 8629, lArr: 8656, uArr: 8657, rArr: 8658, dArr: 8659, hArr: 8660,
  forall: 8704, part: 8706, exist: 8707, empty: 8709, nabla: 8711, isin: 8712, notin: 8713, ni: 8715, prod: 8719, sum: 8721, lowast: 8727, radic: 8730, prop: 8733,
  ang: 8736, and: 8743, or: 8744, cap: 8745, cup: 8746, int: 8747, there4: 8756, sim: 8764, cong: 8773, equiv: 8801, sub: 8834, sup: 8835, nsub: 8836,
  sube: 8838, supe: 8839, oplus: 8853, otimes: 8855, perp: 8869, sdot: 8901, lceil: 8968, rceil: 8969, lfloor: 8970, rfloor: 8971, lang: 0x27e8, rang: 0x27e9,
  loz: 9674, spades: 9824, clubs: 9827, hearts: 9829, diams: 9830, check: 10003, nbsp: 160,
};
GREEK.forEach((name, i) => { if (name !== '-') MORE[name] = 913 + i; });
GREEK_SMALL.forEach((name, i) => { MORE[name] = 945 + i; });

/** Decode character references; an unknown name stays as written. A few are also accepted without the closing semicolon, as browsers do. */
function decode(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(/&(?:(#\d+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);|(amp|lt|gt|quot|nbsp|copy|reg)(?![A-Za-z0-9;]))/g, (whole, body: string | undefined, legacy: string | undefined) => {
    const name = body ?? legacy!;
    return decodeEntity(name) ?? (Object.hasOwn(MORE, name) ? String.fromCodePoint(MORE[name]!) : whole);
  });
}

const isEl = (node: Node): node is El => typeof node !== 'string';

// ---------------------------------------------------------------------------
// Tokenizer and tree builder: a reduced form of the HTML parsing rules, enough for documents written
// by hand or by tools. Text is kept raw (character references are decoded when it is laid out);
// attribute values are decoded here.

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr', 'keygen', 'basefont', 'bgsound', 'frame']);
/** Elements whose content is not markup: it runs to the matching end tag. */
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes']);
/** Opening one of these ends an open paragraph. */
const CLOSES_P = new Set(['address', 'article', 'aside', 'blockquote', 'center', 'details', 'dialog', 'dir', 'div', 'dl', 'fieldset', 'figcaption', 'figure', 'footer', 'form',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'li', 'dd', 'dt', 'listing', 'main', 'menu', 'nav', 'ol', 'p', 'pre', 'search', 'section', 'summary', 'table', 'ul']);
/** Where a search for an element to close stops (the "scope" of the HTML standard). */
const SCOPE = new Set(['applet', 'caption', 'html', 'table', 'td', 'th', 'marquee', 'object', 'template', 'button']);
const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const TABLE_PARTS = new Set(['table', 'caption', 'colgroup', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th']);
const MAX_DEPTH = 500;
const TAG_ATTR = /[\s/]*([^\s"'<>\/=][^\s"'<>\/=]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/y;
const TAG_CLOSE = /[\s/]*?(\/?)>/y;

/** Parse HTML into a tree, with the end tags HTML lets authors leave out (p, li, dt, dd, tr, td, th, table sections, head) implied. */
export function parseDocument(source: string): El {
  const html = source.replace(/\r\n?/g, '\n');
  const lower = html.toLowerCase();
  const root: El = { name: '#root', attrs: {}, children: [] };
  const stack: El[] = [root];
  const top = () => stack[stack.length - 1]!;
  const text = (value: string) => { if (value !== '') top().children.push(value); };
  /** Index of the nearest open element named in `names`, searching down to a scope boundary; -1 when none. */
  const inScope = (names: ReadonlySet<string> | string, extraBoundaries: readonly string[] = []): number => {
    for (let i = stack.length - 1; i > 0; i--) {
      const name = stack[i]!.name;
      if (typeof names === 'string' ? name === names : names.has(name)) return i;
      if (SCOPE.has(name) || extraBoundaries.includes(name)) return -1;
    }
    return -1;
  };
  const closeTo = (index: number) => { if (index > 0) stack.length = index; };
  const foreign = () => stack.some((el) => el.name === 'svg' || el.name === 'math');

  let pos = 0;
  while (pos < html.length) {
    const lt = html.indexOf('<', pos);
    if (lt === -1) { text(html.slice(pos)); break; }
    text(html.slice(pos, lt));
    pos = lt;
    if (html.startsWith('<!--', pos)) {
      const end = html.indexOf('-->', pos + 4);
      pos = end === -1 ? html.length : end + 3;
      continue;
    }
    if (html.startsWith('<!', pos) || html.startsWith('<?', pos) || /^<\/[^A-Za-z>]/.test(html.slice(pos, pos + 3))) {
      // Doctype, CDATA outside foreign content, processing instructions and malformed end tags are bogus comments.
      const end = html.indexOf('>', pos);
      pos = end === -1 ? html.length : end + 1;
      continue;
    }
    const closing = html[pos + 1] === '/';
    const nameMatch = /^[A-Za-z][^\s\/>]*/.exec(html.slice(pos + (closing ? 2 : 1), pos + 200));
    if (!nameMatch) { text('<'); pos++; continue; }
    const name = nameMatch[0].toLowerCase();
    let cursor = pos + (closing ? 2 : 1) + nameMatch[0].length;
    const attrs: Record<string, string> = {};
    for (;;) {
      TAG_ATTR.lastIndex = cursor;
      const attr = TAG_ATTR.exec(html);
      if (!attr) break;
      const key = attr[1]!.toLowerCase();
      if (!Object.hasOwn(attrs, key)) attrs[key] = decode(attr[2] ?? attr[3] ?? attr[4] ?? '');
      cursor = TAG_ATTR.lastIndex;
    }
    TAG_CLOSE.lastIndex = cursor;
    const end = TAG_CLOSE.exec(html);
    if (!end) {
      // A tag that never ends: the rest of the input is inside it and shows nothing.
      const gt = html.indexOf('>', cursor);
      pos = gt === -1 ? html.length : gt + 1;
      continue;
    }
    pos = TAG_CLOSE.lastIndex;

    if (closing) {
      if (name === 'br') { top().children.push({ name: 'br', attrs: {}, children: [] }); continue; }
      if (name === 'p' || name === 'li' || name === 'dt' || name === 'dd' || HEADINGS.has(name)) {
        const extra = name === 'li' ? ['ol', 'ul'] : [];
        closeTo(inScope(HEADINGS.has(name) ? HEADINGS : name, extra));
        continue;
      }
      // Other end tags close the nearest open element of that name, but never reach out of a table cell
      // or table unless they are table tags themselves.
      for (let i = stack.length - 1; i > 0; i--) {
        const open = stack[i]!.name;
        if (open === name) { closeTo(i); break; }
        if (!TABLE_PARTS.has(name) && (SCOPE.has(open) || TABLE_PARTS.has(open))) break;
        if (TABLE_PARTS.has(name) && open === 'table') break;
      }
      continue;
    }

    // Implied end tags before this start tag.
    if (top().name === 'head' && !['title', 'meta', 'link', 'style', 'script', 'base', 'noscript', 'template'].includes(name)) stack.pop();
    if (CLOSES_P.has(name)) closeTo(inScope('p'));
    if (HEADINGS.has(name) && HEADINGS.has(top().name)) stack.pop();
    if (name === 'li') closeTo(inScope('li', ['ol', 'ul']));
    if (name === 'dt' || name === 'dd') closeTo(inScope(new Set(['dt', 'dd']), ['dl']));
    if (name === 'tr' || name === 'td' || name === 'th' || name === 'thead' || name === 'tbody' || name === 'tfoot' || name === 'caption' || name === 'colgroup') {
      // Close back to the table, its section or its row, whichever this part belongs in.
      const keep = name === 'td' || name === 'th' ? ['tr', 'table'] : name === 'tr' ? ['thead', 'tbody', 'tfoot', 'table'] : ['table'];
      for (let i = stack.length - 1; i > 0; i--) {
        const open = stack[i]!.name;
        if (keep.includes(open)) { closeTo(i + 1); break; }
        if (open === 'html' || open === 'body') break;
      }
    }
    if (name === 'body' && stack.some((el) => el.name === 'body')) continue; // A second body adds nothing.

    const el: El = { name, attrs, children: [] };
    top().children.push(el);
    if (RAW_TEXT.has(name)) {
      const stop = lower.indexOf(`</${name}`, pos);
      const after = stop === -1 ? -1 : html.indexOf('>', stop);
      if (stop !== -1 || name !== 'title') el.children.push(html.slice(pos, stop === -1 ? html.length : stop));
      pos = after === -1 ? html.length : after + 1;
      continue;
    }
    const selfClosed = end[1] === '/' && (name === 'svg' || name === 'math' || foreign());
    if (!VOID.has(name) && !selfClosed && stack.length < MAX_DEPTH) stack.push(el);
  }
  return root;
}

const HEAD_ONLY = new Set(['title', 'meta', 'link', 'style', 'script', 'base', 'noscript', 'template']);
const DROPPED = new Set(['script', 'style', 'template', 'title', 'svg', 'math', 'iframe', 'object', 'embed', 'audio', 'video', 'canvas', 'map', 'noembed', 'noframes', 'select', 'datalist', 'input', 'link', 'meta', 'base', 'source', 'track', 'col', 'colgroup', 'area', 'param', 'dialog', 'textarea', 'xmp']);
const BLOCKS = new Set(['address', 'article', 'aside', 'body', 'center', 'details', 'div', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'header', 'hgroup', 'html', 'legend', 'main', 'menu', 'nav', 'p', 'search', 'section', 'summary']);
const INLINE_STYLES: Record<string, Partial<Span>> = {
  b: { bold: true }, strong: { bold: true }, i: { italic: true }, em: { italic: true }, cite: { italic: true }, var: { italic: true }, dfn: { italic: true },
  u: { underline: true }, ins: { underline: true }, s: { strike: true }, strike: { strike: true }, del: { strike: true },
  code: { code: true }, kbd: { code: true }, samp: { code: true }, tt: { code: true }, sup: { script: 'super' }, sub: { script: 'sub' },
};
const LIST_KINDS: Record<string, CounterKind> = { a: 'lowerLetter', A: 'upperLetter', i: 'lowerRoman', I: 'upperRoman', '1': 'decimal' };

/** Raw text of an element, with character references decoded and <br> as a newline. */
function rawText(node: Node): string {
  if (!isEl(node)) return decode(node);
  if (node.name === 'br') return '\n';
  if (DROPPED.has(node.name)) return '';
  return node.children.map(rawText).join('');
}

function dataUrl(src: string): FileData | undefined {
  const match = /^data:([^;,]*)((?:;[^;,]*)*),(.*)$/s.exec(src.trim());
  if (!match) return undefined;
  const type = match[1] || 'text/plain';
  if (!type.toLowerCase().startsWith('image/')) return undefined;
  let bytes: Uint8Array;
  try {
    if (/;base64$/i.test(match[2]!)) {
      const binary = atob(decodeURIComponent(match[3]!).replace(/\s+/g, ''));
      bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    } else {
      bytes = new TextEncoder().encode(decodeURIComponent(match[3]!));
    }
  } catch {
    return undefined;
  }
  return { name: `image.${type.slice(6).replace(/\+.*$/, '').toLowerCase() || 'bin'}`, type, bytes };
}

interface Counts { headings: number; paragraphs: number; listItems: number; tables: number; codeBlocks: number; quotes: number; rules: number; externalImages: number; svgDropped: number }

interface ListState { ordered: boolean; next: number; kind: CounterKind }

class Converter {
  readonly counts: Counts = { headings: 0, paragraphs: 0, listItems: 0, tables: 0, codeBlocks: 0, quotes: 0, rules: 0, externalImages: 0, svgDropped: 0 };
  private out: Block[] = [];
  private spans: Span[] = [];
  private indent = 0;
  private bars: number[] = [];
  private lists: ListState[] = [];
  private marker: string | undefined;
  private heading: number | undefined;
  private depth = 0;

  /** Convert nodes into blocks with a fresh output list (used for the document and for each table cell). */
  convert(nodes: readonly Node[]): Block[] {
    const saved = { out: this.out, spans: this.spans, indent: this.indent, bars: this.bars, lists: this.lists, marker: this.marker, heading: this.heading };
    this.out = [];
    this.spans = [];
    this.indent = 0;
    this.bars = [];
    this.lists = [];
    this.marker = undefined;
    this.heading = undefined;
    for (const node of nodes) this.walk(node, {});
    this.flush();
    const result = this.out;
    Object.assign(this, saved);
    return result;
  }

  /** End the paragraph being collected. */
  private flush(): void {
    const spans = this.spans;
    this.spans = [];
    // Leading and trailing breaks and spaces carry nothing.
    while (spans.length && spans[0]!.text.trim() === '') spans.shift();
    while (spans.length && spans[spans.length - 1]!.text.trim() === '') spans.pop();
    if (spans.length === 0) return;
    const block: TextBlock = { kind: 'text', spans };
    if (this.indent > 0) block.indent = this.indent;
    if (this.bars.length > 0) block.bars = [...this.bars];
    if (this.heading !== undefined) { block.heading = this.heading; this.counts.headings++; }
    else if (this.marker !== undefined) { block.marker = this.marker; this.marker = undefined; }
    else this.counts.paragraphs++;
    this.out.push(block);
  }

  private block(el: El, style: Partial<Span>): void {
    this.flush();
    this.children(el, style);
    this.flush();
  }

  private children(el: El, style: Partial<Span>): void {
    if (this.depth > 150) return;
    this.depth++;
    for (const node of el.children) this.walk(node, style);
    this.depth--;
  }

  private walk(node: Node, style: Partial<Span>): void {
    if (!isEl(node)) {
      const text = decode(node).replace(/[ \t\n\f\r]+/g, ' ');
      if (text !== '') this.spans.push({ ...style, text });
      return;
    }
    const name = node.name;
    if ('hidden' in node.attrs) return;
    if (name === 'svg' || name === 'math') { this.counts.svgDropped++; return; }
    if (DROPPED.has(name)) return;
    const inline = INLINE_STYLES[name];
    if (inline) { this.children(node, { ...style, ...inline }); return; }
    switch (name) {
      case 'br': this.spans.push({ text: '\n' }); return;
      case 'head':
        // Only content that ended up in the head because its end tag was left out is kept.
        for (const item of node.children) if (isEl(item) && !HEAD_ONLY.has(item.name)) this.walk(item, style);
        return;
      case 'wbr': return;
      case 'hr': this.flush(); this.out.push({ kind: 'rule' }); this.counts.rules++; return;
      case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': {
        this.flush();
        const outer = this.heading;
        this.heading = Number(name[1]);
        this.children(node, style);
        this.flush();
        this.heading = outer;
        return;
      }
      case 'a': {
        const start = this.spans.length;
        this.children(node, style);
        const href = (node.attrs.href ?? '').trim();
        const text = spansText(this.spans.slice(start)).trim();
        if (href !== '' && !href.startsWith('#') && !/^javascript:/i.test(href) && text !== '' && text !== href && `mailto:${text}` !== href) this.spans.push({ ...style, text: ` (${href})` });
        else if (href !== '' && text === '' && !href.startsWith('#') && !/^javascript:/i.test(href)) this.spans.push({ ...style, text: href });
        return;
      }
      case 'q': this.spans.push({ ...style, text: '“' }); this.children(node, style); this.spans.push({ ...style, text: '”' }); return;
      case 'img': this.image(node); return;
      case 'pre': {
        this.flush();
        const text = rawText(node).replace(/^\n/, '').replace(/\n+$/, '');
        if (text.trim() !== '') {
          this.out.push({ kind: 'text', pre: true, spans: [{ text }], ...(this.indent > 0 ? { indent: this.indent } : {}), ...(this.bars.length ? { bars: [...this.bars] } : {}) });
          this.counts.codeBlocks++;
        }
        return;
      }
      case 'blockquote': {
        this.flush();
        this.bars.push(this.indent + 4);
        this.indent += 14;
        this.counts.quotes++;
        this.children(node, style);
        this.flush();
        this.indent -= 14;
        this.bars.pop();
        return;
      }
      case 'ul': case 'ol': case 'dir': {
        this.flush();
        const pending = this.marker; // A list that opens an item leaves the item's own marker for its text, which came first.
        this.marker = undefined;
        const start = Number.parseInt(node.attrs.start ?? '', 10);
        this.lists.push({ ordered: name === 'ol', next: Number.isFinite(start) ? start : 1, kind: LIST_KINDS[node.attrs.type ?? '1'] ?? 'decimal' });
        this.indent += 18;
        this.children(node, style);
        this.flush();
        this.indent -= 18;
        this.lists.pop();
        this.marker = pending;
        return;
      }
      case 'li': {
        this.flush();
        const list = this.lists[this.lists.length - 1];
        const loose = !list; // An item outside any list is still shown as a bullet.
        if (loose) this.indent += 18;
        if (list?.ordered) {
          const value = Number.parseInt(node.attrs.value ?? '', 10);
          if (Number.isFinite(value)) list.next = value;
          this.marker = `${formatCounter(list.next++, list.kind)}.`;
        } else {
          this.marker = '•';
        }
        this.counts.listItems++;
        const before = this.out.length;
        this.children(node, style);
        this.flush();
        // An item with no text of its own (empty, or holding only a nested list) still shows its marker.
        if (this.marker !== undefined) {
          this.out.splice(before, 0, { kind: 'text', spans: [{ text: ' ' }], marker: this.marker, indent: this.indent, ...(this.bars.length ? { bars: [...this.bars] } : {}) });
          this.marker = undefined;
        }
        if (loose) this.indent -= 18;
        return;
      }
      case 'dl': this.block(node, style); return;
      case 'dt': this.block(node, { ...style, bold: true }); return;
      case 'dd': this.flush(); this.indent += 18; this.children(node, style); this.flush(); this.indent -= 18; return;
      case 'address': this.block(node, { ...style, italic: true }); return;
      case 'table': this.table(node); return;
      case 'caption': case 'thead': case 'tbody': case 'tfoot': case 'tr': case 'td': case 'th':
        // Table parts outside a table: their text is kept as paragraphs.
        this.block(node, style);
        return;
      default:
        if (BLOCKS.has(name)) this.block(node, style);
        else this.children(node, style); // Unknown and purely inline elements pass their text through.
    }
  }

  private image(node: El): void {
    const src = node.attrs.src ?? '';
    const alt = (node.attrs.alt ?? '').trim();
    const file = dataUrl(src);
    if (!file) {
      // Never fetched: say so where the image would be.
      this.counts.externalImages++;
      const shown = alt || (src.startsWith('data:') ? 'data URL that is not an image' : src.length > 80 ? `${src.slice(0, 77)}...` : src);
      this.spans.push({ text: `[image: ${shown || 'no source'}]`, italic: true });
      return;
    }
    this.flush();
    const points = (value: string | undefined): number | undefined => {
      const n = value !== undefined && /^\s*\d+(\.\d+)?\s*(px)?\s*$/.test(value) ? Number.parseFloat(value) : NaN;
      return n > 0 ? n * 0.75 : undefined;
    };
    this.out.push({ kind: 'imageSource', file, width: points(node.attrs.width), height: points(node.attrs.height), label: alt || undefined, ...(this.indent > 0 ? { indent: this.indent } : {}) });
  }

  private table(table: El): void {
    this.flush();
    const rows: { el: El; head: boolean }[] = [];
    let caption: El | undefined;
    const gather = (parent: El, head: boolean) => {
      for (const node of parent.children) {
        if (!isEl(node)) continue;
        if (node.name === 'tr') rows.push({ el: node, head });
        else if (node.name === 'thead') gather(node, true);
        else if (node.name === 'tbody' || node.name === 'tfoot') gather(node, false);
        else if (node.name === 'caption') caption ??= node;
        else if (node.name === 'td' || node.name === 'th') rows.push({ el: { name: 'tr', attrs: {}, children: [node] }, head }); // A cell with no row.
      }
    };
    gather(table, false);
    // Rows of the foot go last wherever the element stands.
    const foot = table.children.filter((node): node is El => isEl(node) && node.name === 'tfoot').flatMap((el) => el.children.filter((node): node is El => isEl(node) && node.name === 'tr'));
    const ordered = [...rows.filter((row) => !foot.includes(row.el)), ...rows.filter((row) => foot.includes(row.el))];
    if (caption) this.block(caption, { italic: true });
    if (ordered.length === 0) return;

    const block: TableBlock = { kind: 'table', rows: [], headerRows: 0 };
    // Cells that span rows hold their columns in the rows below.
    const held: number[] = [];
    for (const [index, row] of ordered.entries()) {
      const cells: TableCell[] = [];
      let column = 0;
      const fillHeld = () => {
        while ((held[column] ?? 0) > 0) { held[column]!--; cells.push({ content: [], mergeUp: true }); column++; }
      };
      const cellEls = row.el.children.filter((node): node is El => isEl(node) && (node.name === 'td' || node.name === 'th'));
      for (const cell of cellEls) {
        fillHeld();
        const span = Math.min(Math.max(Number.parseInt(cell.attrs.colspan ?? '1', 10) || 1, 1), 1000);
        const down = Math.min(Math.max(Number.parseInt(cell.attrs.rowspan ?? '1', 10) || 1, 1), 65534);
        const content = cellContent(this.convert(cell.children));
        cells.push({ content, span, header: cell.name === 'th' });
        if (down > 1) {
          // A spanning cell is held as single columns below; the first carries the width.
          for (let k = 0; k < span; k++) held[column + k] = down - 1;
        }
        column += span;
      }
      fillHeld();
      const allHead = cellEls.length > 0 && cellEls.every((cell) => cell.name === 'th');
      if ((row.head || allHead) && block.headerRows === index) block.headerRows = index + 1;
      block.rows.push(cells);
    }
    if (block.headerRows === block.rows.length) block.headerRows = 0; // A table of header cells only has nothing to repeat them over.
    this.counts.tables++;
    this.out.push(block);
  }
}

function findTitle(node: Node): string | undefined {
  if (!isEl(node)) return undefined;
  if (node.name === 'title') return rawText({ ...node, name: 'span' }).replace(/\s+/g, ' ').trim();
  if (node.name === 'body' || node.name === 'svg') return undefined;
  for (const item of node.children) {
    const found = findTitle(item);
    if (found !== undefined) return found;
  }
  return undefined;
}

export const htmlToPdf: Engine = {
  id: 'html-to-pdf',
  outputsFiles: true,
  params: {
    input: { type: 'text', description: 'HTML source: a whole document or a fragment.', required: true },
    ...pageParams(11),
    title: { type: 'string', description: 'Document title stored in the PDF metadata; empty uses the <title> element when it has one.', default: '' },
    name: { type: 'string', description: 'Output file name without the extension.', default: 'document' },
  },
  async run(args, platform) {
    checkPage(args);
    const size = pageSize(args.pageSize, args.orientation === 'landscape', args.margin);
    const name = String(args.name).replace(/^.*[\\/]/, '').replace(/\.pdf$/i, '').replace(/[\u0000-\u001f<>:"|?*]/g, '_').trim() || 'document';
    const source = String(args.input);
    if (source.trim() === '') throw new ToolError('"input" is empty; pass HTML source');
    const root = parseDocument(source);
    const converter = new Converter();
    const blocks = converter.convert(root.children);
    const doc = await newPdf();
    const style = makeStyle(doc, args);
    const title = (args.title as string) || findTitle(root) || '';
    if (title) doc.setTitle(style.guard.clean(title));
    cleanBlocks(blocks, style.guard);
    const images = { images: 0, imagesNotShown: 0 };
    await resolveImages(blocks, doc, platform, images);
    renderBlocks(doc, size, args.margin, style, blocks);
    const c = converter.counts;
    const remarks = [
      c.externalImages ? `${plural(c.externalImages, 'image')} not given as a data URL shown as a text placeholder (nothing is fetched)` : '',
      images.imagesNotShown ? `${plural(images.imagesNotShown, 'data URL image')} that could not be decoded` : '',
      c.svgDropped ? `${plural(c.svgDropped, 'inline SVG or MathML element')} dropped` : '', replacedNote(style.guard),
    ].filter(Boolean);
    const note = `${plural(c.headings, 'heading')}, ${plural(c.paragraphs, 'paragraph')}, ${plural(c.listItems, 'list item')}, ${plural(c.tables, 'table')}, ${plural(c.codeBlocks, 'preformatted block')}, ${plural(images.images, 'image')}`
      + `\nA document layout of the content; CSS, scripts and the page's own layout are not applied.${remarks.length ? `\n${remarks.join('; ')}` : ''}`;
    return pdfResult(doc, `${name}.pdf`, { ...c, ...images, title, replacedCharacters: style.guard.replaced }, note);
  },
};
