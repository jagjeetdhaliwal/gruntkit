import { ToolError, type Engine, type FileData, type Args, type ToolResult } from '../../registry.ts';
import type { Platform } from '../../platform.ts';
import { decodeEntity } from '../text/html.ts';
import type { El, Node } from '../text/html.ts';
import { newPdf, pdfResult, plural } from '../pdf/util.ts';
import { cellContent, checkPage, cleanBlocks, formatCounter, makeStyle, pageParams, pageSize, renderBlocks, replacedNote, resolveImages, spansText, withWideFonts } from './layout.ts';
import type { Align, Block, CounterKind, Length, Rgb, Span, TableBlock, TableCell, TextBlock, VAlign } from './layout.ts';
import { SIDES, type BorderSide, type BorderStyle, type Borders, type Side } from './borders.ts';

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

// ---------------------------------------------------------------------------
// Inline styles: a fixed set of properties read from style attributes (and the old font, align and
// bgcolor attributes). Values are parsed into numbers and enumerations here; nothing else is used.

const NAMED_COLORS: Record<string, string> = {
  black: '000000', white: 'ffffff', red: 'ff0000', green: '008000', blue: '0000ff', yellow: 'ffff00', gray: '808080', grey: '808080', silver: 'c0c0c0',
  maroon: '800000', navy: '000080', purple: '800080', teal: '008080', olive: '808000', orange: 'ffa500', lime: '00ff00', aqua: '00ffff', cyan: '00ffff',
  fuchsia: 'ff00ff', magenta: 'ff00ff', darkred: '8b0000', darkblue: '00008b', darkgreen: '006400', lightgray: 'd3d3d3', lightgrey: 'd3d3d3',
};

/** A CSS colour (#rgb, #rrggbb, rgb(), a few names) as channels 0-1; transparent and anything else gives undefined. */
export function parseColor(value: string | undefined): Rgb | undefined {
  if (!value) return undefined;
  const v = value.trim().toLowerCase();
  let hex = NAMED_COLORS[v] ?? (/^#?([0-9a-f]{6})$/.exec(v)?.[1]);
  const short = /^#([0-9a-f]{3})$/.exec(v)?.[1];
  if (short) hex = short.split('').map((c) => c + c).join('');
  if (hex) return [parseInt(hex.slice(0, 2), 16) / 255, parseInt(hex.slice(2, 4), 16) / 255, parseInt(hex.slice(4, 6), 16) / 255];
  const fn = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(v);
  if (fn && (fn[4] === undefined || Number(fn[4]) > 0)) return [Math.min(Number(fn[1]), 255) / 255, Math.min(Number(fn[2]), 255) / 255, Math.min(Number(fn[3]), 255) / 255];
  return undefined;
}

/** A CSS length in points (pt, px, in, cm, mm; a bare number is pixels); undefined for anything else. */
function parseLength(value: string | undefined): number | undefined {
  const m = value ? /^\s*(-?\d+(?:\.\d+)?)\s*(pt|px|in|cm|mm)?\s*$/i.exec(value) : null;
  if (!m) return undefined;
  const n = Number(m[1]);
  const unit = (m[2] ?? 'px').toLowerCase();
  return unit === 'pt' ? n : unit === 'px' ? n * 0.75 : unit === 'in' ? n * 72 : unit === 'cm' ? (n * 72) / 2.54 : (n * 72) / 25.4;
}

/** A table or cell size: px (also a bare number), pt or a percentage; anything else, zero or less gives undefined. Points stop at 2000 and percentages at 100. */
export function parseSize(value: string | undefined): Length | undefined {
  const m = value ? /^\s*(\d+(?:\.\d+)?|\.\d+)\s*(px|pt|%)?\s*$/i.exec(value) : null;
  if (!m) return undefined;
  const n = Number(m[1]);
  if (!(n > 0)) return undefined;
  const unit = (m[2] ?? 'px').toLowerCase();
  return unit === '%' ? { pct: Math.min(n, 100) } : { pt: Math.min(unit === 'pt' ? n : n * 0.75, 2000) };
}

const MAX_PADDING = 36;

/** A padding in points: px (also a bare number) or pt, at most 36 pt. */
function paddingLength(value: string): number | undefined {
  const m = /^(\d+(?:\.\d+)?|\.\d+)(px|pt)?$/.exec(value);
  return m ? Math.min(Number(m[1]) * (m[2] === 'pt' ? 1 : 0.75), MAX_PADDING) : undefined;
}

const FONT_TAG_SIZES = [0, 7.5, 10, 12, 13.5, 18, 24, 36];

function familyOf(value: string): Span['family'] | undefined {
  const first = value.toLowerCase();
  if (/mono|courier|consolas|menlo|lucida console/.test(first)) return 'mono';
  if (/sans-serif|arial|helvetica|verdana|calibri|tahoma|segoe|trebuchet|aptos/.test(first)) return 'sans';
  if (/serif|times|georgia|garamond|cambria|palatino|book antiqua/.test(first)) return 'serif';
  return undefined;
}

interface Css {
  span: Partial<Span>;
  align?: Align;
  indent?: number;
  breakBefore?: boolean;
  breakAfter?: boolean;
  /** For a table: margin-left and margin-right auto. */
  tableAlign?: 'center' | 'right';
  background?: Rgb;
  width?: number;
  /** The width as a table or cell states it (px, pt or %). */
  size?: Length;
  /** Padding per side in points, from padding and padding-top and the rest. */
  padding?: Partial<Record<Side, number>>;
  /** vertical-align (or the valign attribute) for a table cell or row. */
  valign?: VAlign;
  /** Border declarations (border, border-top, border-width and the rest), in the order given. */
  borders?: [string, string][];
  /** border-collapse: true for collapse, false for separate. */
  collapse?: boolean;
  /** border-spacing, horizontal and vertical, in points. */
  spacing?: [number, number];
}

function readCss(el: El): Css {
  const css: Css = { span: {} };
  const span = css.span;
  const attrs = el.attrs;
  if (el.name === 'font') {
    const color = parseColor(attrs.color);
    if (color) span.color = color;
    const size = Number.parseInt(attrs.size ?? '', 10);
    if (size >= 1 && size <= 7) span.size = FONT_TAG_SIZES[size];
    const family = attrs.face ? familyOf(attrs.face) : undefined;
    if (family) span.family = family;
  }
  const align = (attrs.align ?? '').toLowerCase();
  if (align === 'left' || align === 'center' || align === 'right' || align === 'justify') css.align = align;
  if (el.name === 'center') css.align = 'center';
  if (el.name === 'table' && (align === 'center' || align === 'right')) css.tableAlign = align;
  const bg = parseColor(attrs.bgcolor);
  if (bg) css.background = bg;
  if (attrs.width) { css.width = parseLength(attrs.width); css.size = parseSize(attrs.width); }
  const valign = (attrs.valign ?? '').toLowerCase();
  if (valign === 'top' || valign === 'middle' || valign === 'bottom') css.valign = valign;
  else if (valign === 'center') css.valign = 'middle';
  else if (valign === 'baseline') css.valign = 'top';
  const declared = new Map<string, string>();
  for (const part of (attrs.style ?? '').split(';')) {
    const colon = part.indexOf(':');
    if (colon > 0) declared.set(part.slice(0, colon).trim().toLowerCase(), part.slice(colon + 1).replace(/!important/i, '').trim());
  }
  for (const [property, value] of declared) {
    const v = value.toLowerCase();
    switch (property) {
      case 'color': { const c = parseColor(v); if (c) span.color = c; break; }
      case 'background-color': case 'background': { const c = parseColor(v); if (c) { span.background = c; css.background = c; } break; }
      case 'font-size': { const n = parseLength(v); if (n !== undefined && n > 0) span.size = Math.min(n, 96); break; }
      case 'font-family': { const f = familyOf(v); if (f) span.family = f; break; }
      case 'font-weight': if (/^(bold|bolder|[6-9]00)$/.test(v)) span.bold = true; else if (/^(normal|lighter|[1-4]00)$/.test(v)) span.bold = false; break;
      case 'font-style': if (v === 'italic' || v === 'oblique') span.italic = true; else if (v === 'normal') span.italic = false; break;
      case 'text-decoration': case 'text-decoration-line':
        if (v.includes('underline')) span.underline = true;
        if (v.includes('line-through')) span.strike = true;
        if (v === 'none') { span.underline = false; span.strike = false; }
        break;
      case 'vertical-align':
        if (v === 'super') span.script = 'super'; else if (v === 'sub') span.script = 'sub';
        else if (v === 'top' || v === 'middle' || v === 'bottom') css.valign = v;
        else if (v === 'baseline') css.valign = 'top';
        break;
      case 'font-variant': if (v === 'small-caps') span.smallCaps = true; break;
      case 'text-transform': if (v === 'uppercase') span.caps = true; break;
      case 'text-align': if (v === 'left' || v === 'center' || v === 'right' || v === 'justify') css.align = v; break;
      case 'margin-left': case 'padding-left': {
        const n = parseLength(v);
        if (n !== undefined && n > 0) css.indent = (css.indent ?? 0) + Math.min(n, 300);
        if (property === 'padding-left') { const p = paddingLength(v); if (p !== undefined) (css.padding ??= {}).left = p; }
        break;
      }
      case 'padding-top': case 'padding-right': case 'padding-bottom': { const p = paddingLength(v); if (p !== undefined) (css.padding ??= {})[property.slice(8) as Side] = p; break; }
      case 'padding': {
        const all = fourSides(v.split(/\s+/).map(paddingLength));
        if (all && SIDES.every((side) => all[side] !== undefined)) css.padding = { ...all } as Record<Side, number>;
        break;
      }
      case 'page-break-before': case 'break-before': if (v === 'always' || v === 'page') css.breakBefore = true; break;
      case 'page-break-after': case 'break-after': if (v === 'always' || v === 'page') css.breakAfter = true; break;
      case 'width': { const n = parseLength(v); if (n !== undefined && n > 0) css.width = n; const size = parseSize(v); if (size) css.size = size; break; }
      case 'border-collapse': if (v === 'collapse') css.collapse = true; else if (v === 'separate') css.collapse = false; break;
      case 'border-spacing': {
        const parts = v.split(/\s+/).map(borderLength);
        if (parts.length <= 2 && parts.every((n) => n !== undefined)) css.spacing = [Math.min(parts[0]!, 30), Math.min(parts[1] ?? parts[0]!, 30)];
        break;
      }
      default: if (property.startsWith('border')) (css.borders ??= []).push([property, v]);
    }
  }
  if (el.name === 'table' && declared.get('margin-left') === 'auto') css.tableAlign = declared.get('margin-right') === 'auto' ? 'center' : 'right';
  return css;
}

// ---------------------------------------------------------------------------
// Table borders: the border shorthands and longhands, the old border, bordercolor and cellspacing
// attributes, and border-collapse. Only widths in px or pt (and thin, medium, thick), the styles
// below and colours parseColor accepts are taken; a declaration with anything else is ignored whole.

/** A border as declared so far: what is not given stays at the CSS initial value (medium, none, the text colour). */
interface BorderDraft { width?: number; style?: BorderStyle; color?: Rgb }
type BorderDrafts = Partial<Record<Side, BorderDraft>>;

const BORDER_KEYWORDS: Record<string, number> = { thin: 0.75, medium: 2.25, thick: 3.75 };
const MAX_BORDER = 9;

/** A border width or spacing in points: px (also a bare number) or pt, at most 9 pt. */
function borderLength(value: string): number | undefined {
  if (Object.hasOwn(BORDER_KEYWORDS, value)) return BORDER_KEYWORDS[value];
  const m = /^(\d+(?:\.\d+)?|\.\d+)(px|pt)?$/.exec(value);
  if (!m) return undefined;
  const n = Number(m[1]) * (m[2] === 'pt' ? 1 : 0.75);
  return Math.min(n, MAX_BORDER);
}

function borderStyleWord(value: string): BorderStyle | undefined {
  if (value === 'none' || value === 'hidden' || value === 'solid' || value === 'dashed' || value === 'dotted' || value === 'double'
    || value === 'groove' || value === 'ridge' || value === 'inset' || value === 'outset') return value;
  return undefined;
}

const borderTokens = (value: string): string[] => value.match(/rgba?\([^)]*\)|[^\s]+/g) ?? [];

/** A border shorthand ("1px solid red" in any order); undefined when any part is not understood. */
function borderShorthand(value: string): BorderDraft | undefined {
  const draft: BorderDraft = {};
  for (const token of borderTokens(value)) {
    const width = borderLength(token);
    const style = borderStyleWord(token);
    const color = token === 'currentcolor' ? undefined : parseColor(token);
    if (width !== undefined && draft.width === undefined) draft.width = width;
    else if (style !== undefined && draft.style === undefined) draft.style = style;
    else if ((color !== undefined || token === 'currentcolor') && !('color' in draft)) draft.color = color;
    else return undefined;
  }
  // A shorthand resets what it leaves out.
  return { width: draft.width, style: draft.style ?? 'none', color: draft.color };
}

/** One to four values for top, right, bottom and left, as CSS repeats them. */
function fourSides<T>(values: T[]): Record<Side, T> | undefined {
  if (values.length < 1 || values.length > 4) return undefined;
  const [top, right = top, bottom = top, left = right] = values;
  return { top: top!, right: right!, bottom: bottom!, left: left! };
}

/** Apply border declarations, in order, to the drafts of the four sides. */
function applyBorders(drafts: BorderDrafts, declarations: readonly [string, string][]): void {
  const set = (side: Side, part: keyof BorderDraft, value: unknown) => { drafts[side] = { ...drafts[side], [part]: value }; };
  for (const [property, value] of declarations) {
    if (property === 'border') {
      const draft = borderShorthand(value);
      if (draft) for (const side of SIDES) drafts[side] = { ...draft };
      continue;
    }
    const m = /^border(?:-(top|right|bottom|left))?(?:-(width|style|color))?$/.exec(property);
    if (!m) continue;
    const side = m[1] as Side | undefined;
    const part = m[2] as 'width' | 'style' | 'color' | undefined;
    if (side && !part) {
      const draft = borderShorthand(value);
      if (draft) drafts[side] = draft;
      continue;
    }
    if (!part) continue;
    const parse = (token: string): unknown => (part === 'width' ? borderLength(token) : part === 'style' ? borderStyleWord(token) : token === 'currentcolor' ? null : parseColor(token));
    const values = (side ? [value] : borderTokens(value)).map(parse);
    if (values.some((one) => one === undefined)) continue;
    if (side) { set(side, part, values[0] ?? undefined); continue; }
    const all = fourSides(values);
    if (all) for (const each of SIDES) set(each, part, all[each] ?? undefined);
  }
}

/** The borders the drafts describe; a side with no style, "none" or no width has none. */
function finishBorders(drafts: BorderDrafts, textColor: Rgb): Borders {
  const out: Borders = {};
  for (const side of SIDES) {
    const draft = drafts[side];
    if (!draft?.style || draft.style === 'none') continue;
    const border: BorderSide = { width: draft.width ?? BORDER_KEYWORDS.medium!, style: draft.style, color: draft.color ?? textColor };
    if (border.width > 0 || border.style === 'hidden') out[side] = border;
  }
  return out;
}

const BLACK: Rgb = [0, 0, 0];
/** The padding the layout gives a cell that states none, in points. */
const CELL_PADDING = 3.5;
const ATTRIBUTE_GREY: Rgb = [0.5, 0.5, 0.5];
/** Tables nested deeper than this become text, one line per row. */
const MAX_NESTED_TABLES = 8;

/** Elements whose alignment, indent and page breaks apply to the paragraphs inside them. */
const ALIGNABLE = new Set([...BLOCKS, 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'ul', 'ol', 'blockquote', 'dl', 'dd', 'dt', 'pre']);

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
  private align: Align | undefined;
  private depth = 0;
  /** For each table being converted, outermost first: whether it uses the CSS border model. */
  private tables: boolean[] = [];

  /** Convert nodes into blocks with a fresh output list (used for the document and for each table cell). */
  convert(nodes: readonly Node[]): Block[] {
    const saved = { out: this.out, spans: this.spans, indent: this.indent, bars: this.bars, lists: this.lists, marker: this.marker, heading: this.heading, align: this.align };
    this.out = [];
    this.spans = [];
    this.indent = 0;
    this.bars = [];
    this.lists = [];
    this.marker = undefined;
    this.heading = undefined;
    this.align = undefined;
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
    if (this.align && this.align !== 'left') block.align = this.align;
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
    if (!node.attrs.style && !node.attrs.align && name !== 'font' && name !== 'center') { this.element(node, style); return; }
    const css = readCss(node);
    const inner = Object.keys(css.span).length ? { ...style, ...css.span } : style;
    if (name === 'hr' && (css.breakBefore || css.breakAfter)) { this.flush(); this.out.push({ kind: 'pageBreak' }); return; }
    if (!ALIGNABLE.has(name) && name !== 'center') { this.element(node, inner); return; }
    // A block with its own alignment, indent or page breaks: they apply to the paragraphs inside it.
    this.flush();
    if (css.breakBefore) this.out.push({ kind: 'pageBreak' });
    const saved = { align: this.align, indent: this.indent };
    if (css.align) this.align = css.align;
    if (css.indent) this.indent += css.indent;
    this.element(node, inner);
    this.flush();
    this.align = saved.align;
    this.indent = saved.indent;
    if (css.breakAfter) this.out.push({ kind: 'pageBreak' });
  }

  private element(node: El, style: Partial<Span>): void {
    const name = node.name;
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
    const tableCss = readCss(table);
    if (tableCss.tableAlign) block.align = tableCss.tableAlign;
    // The CSS border model applies once the table, a row or a cell says anything about borders, and
    // to every table nested in one that does; other tables get the usual light grid.
    const attrs = table.attrs;
    const rowCss = ordered.map((row) => (row.el.attrs.style || row.el.attrs.bgcolor || row.el.attrs.valign ? readCss(row.el) : undefined));
    const cellEls = ordered.map((row) => row.el.children.filter((node): node is El => isEl(node) && (node.name === 'td' || node.name === 'th')));
    const cellCss = cellEls.map((cells) => cells.map(readCss));
    const own = 'border' in attrs || tableCss.borders !== undefined || tableCss.collapse !== undefined
      || rowCss.some((css) => css?.borders) || cellCss.some((row) => row.some((css) => css.borders));
    const explicit = own || this.tables.some(Boolean);
    // The border attribute: a frame of that many pixels and one-pixel lines round every cell.
    const attrBorder = 'border' in attrs ? Math.min(Math.max(Number.parseInt(attrs.border!, 10), 0), 12) : 0;
    const frameWidth = 'border' in attrs && Number.isNaN(Number.parseInt(attrs.border!, 10)) ? 1 : attrBorder;
    const borderColor = parseColor(attrs.bordercolor) ?? ATTRIBUTE_GREY;
    const textColor = tableCss.span.color ?? BLACK;
    const cellBase = (): BorderDrafts => (frameWidth > 0 ? Object.fromEntries(SIDES.map((side) => [side, { width: 0.75, style: 'solid', color: borderColor }])) : {});
    if (explicit) {
      const drafts: BorderDrafts = frameWidth > 0 ? Object.fromEntries(SIDES.map((side) => [side, { width: frameWidth * 0.75, style: 'solid', color: borderColor }])) : {};
      applyBorders(drafts, tableCss.borders ?? []);
      const spacingAttr = attrs.cellspacing !== undefined ? borderLength(attrs.cellspacing.trim().toLowerCase()) : undefined;
      const spacing = tableCss.spacing ?? (spacingAttr !== undefined ? [Math.min(spacingAttr, 30), Math.min(spacingAttr, 30)] as [number, number] : [1.5, 1.5] as [number, number]);
      block.frame = { borders: finishBorders(drafts, textColor), collapse: tableCss.collapse === true, spacing };
    }
    // Column widths from <col> elements (with span): in points when every column has one, else as given (points or percentages).
    const widths: number[] = [];
    const specs: (Length | undefined)[] = [];
    for (const node of table.children) {
      if (!isEl(node) || (node.name !== 'colgroup' && node.name !== 'col')) continue;
      for (const col of node.name === 'col' ? [node] : node.children.filter((child): child is El => isEl(child) && child.name === 'col')) {
        const span = Math.min(Math.max(Number.parseInt(col.attrs.span ?? '1', 10) || 1, 1), 1000);
        const css = readCss(col);
        for (let k = 0; k < span; k++) { widths.push(css.width ?? 0); specs.push(css.size); }
      }
    }
    if (widths.length && widths.every((width) => width > 0)) block.columnWidths = widths;
    if (specs.some((spec) => spec && 'pct' in spec) || (specs.some(Boolean) && !block.columnWidths)) block.columnSpecs = specs;
    if (tableCss.size) block.width = tableCss.size;
    if (tableCss.background) block.background = tableCss.background;
    // cellpadding: the same padding on every side of every cell, which a cell's own padding overrides side by side.
    const cellpadding = attrs.cellpadding !== undefined ? paddingLength(attrs.cellpadding.trim().toLowerCase()) : undefined;
    // Cells that span rows hold their columns in the rows below (with the shading and borders of the cell they continue).
    const held: number[] = [];
    const heldShade: (Rgb | undefined)[] = [];
    const heldBorders: (Borders | undefined)[] = [];
    this.tables.push(explicit);
    const keepTables = this.tables.length < MAX_NESTED_TABLES;
    for (const [index, row] of ordered.entries()) {
      const cells: TableCell[] = [];
      let column = 0;
      const fillHeld = () => {
        while ((held[column] ?? 0) > 0) {
          held[column]!--;
          const shade = heldShade[column];
          const borders = heldBorders[column];
          cells.push({ content: [], mergeUp: true, ...(shade ? { shade } : {}), ...(borders ? { borders } : {}) });
          column++;
        }
      };
      const rowDrafts: BorderDrafts = {};
      if (explicit && rowCss[index]?.borders) applyBorders(rowDrafts, rowCss[index]!.borders!);
      const rowBorders = finishBorders(rowDrafts, rowCss[index]?.span.color ?? textColor);
      const els = cellEls[index]!;
      els.forEach((cell, c) => {
        fillHeld();
        const span = Math.min(Math.max(Number.parseInt(cell.attrs.colspan ?? '1', 10) || 1, 1), 1000);
        const down = Math.min(Math.max(Number.parseInt(cell.attrs.rowspan ?? '1', 10) || 1, 1), 65534);
        const css = cellCss[index]![c]!;
        const content = cellContent(this.convert(cell.children), keepTables);
        const item: TableCell = { content, span, header: cell.name === 'th' };
        // A cell without a background of its own shows its row's.
        const shade = css.background ?? rowCss[index]?.background;
        if (shade) item.shade = shade;
        if (css.align === 'center' || css.align === 'right') item.align = css.align;
        const valign = css.valign ?? rowCss[index]?.valign;
        if (valign && valign !== 'top') item.valign = valign;
        if (cellpadding !== undefined || css.padding) {
          const base = cellpadding ?? CELL_PADDING;
          item.padding = [css.padding?.top ?? base, css.padding?.right ?? base, css.padding?.bottom ?? base, css.padding?.left ?? base];
        }
        if (css.size) item.width = css.size;
        if (down > 1) item.rowSpan = Math.min(down, ordered.length - index);
        let borders: Borders | undefined;
        if (explicit) {
          const drafts = cellBase();
          applyBorders(drafts, css.borders ?? []);
          borders = finishBorders(drafts, css.span.color ?? rowCss[index]?.span.color ?? textColor);
          // A row's borders reach its cells: top and bottom of each, left of the first and right of the last.
          for (const side of SIDES) {
            const border = rowBorders[side];
            if (!border) continue;
            if ((side === 'left' && c > 0) || (side === 'right' && c < els.length - 1)) continue;
            if (!borders[side]) borders[side] = border;
          }
          item.borders = borders;
        }
        cells.push(item);
        if (down > 1) {
          // A spanning cell is held as single columns below; the first carries the width.
          for (let k = 0; k < span; k++) {
            held[column + k] = down - 1;
            heldShade[column + k] = shade;
            heldBorders[column + k] = borders ? { ...borders, ...(k > 0 ? { left: undefined } : {}), ...(k < span - 1 ? { right: undefined } : {}) } : undefined;
          }
        }
        column += span;
      });
      fillHeld();
      const allHead = els.length > 0 && els.every((cell) => cell.name === 'th');
      if ((row.head || allHead) && block.headerRows === index) block.headerRows = index + 1;
      block.rows.push(cells);
    }
    this.tables.pop();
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
  run: (args, platform) => withWideFonts((attempt) => convertHtml(args, platform, attempt)),
};

/** Converts HTML; `attempt` says whether the wide fonts are embedded (see withWideFonts). */
async function convertHtml(args: Args, platform: Platform, attempt: 'first' | 'wide'): Promise<ToolResult> {
  checkPage(args);
  const size = pageSize(args.pageSize, args.orientation === 'landscape', args.margin);
  const name = String(args.name).replace(/^.*[\\/]/, '').replace(/\.pdf$/i, '').replace(/[\u0000-\u001f<>:"|?*]/g, '_').trim() || 'document';
  const source = String(args.input);
  if (source.trim() === '') throw new ToolError('"input" is empty; pass HTML source');
  const root = parseDocument(source);
  const converter = new Converter();
  const blocks = converter.convert(root.children);
  const doc = await newPdf();
  const style = await makeStyle(doc, args, platform, attempt);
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
    + `\nA document layout of the content; style sheets, classes and scripts are not applied, only a fixed set of inline styles (colour, size, font family, alignment, indent).${remarks.length ? `\n${remarks.join('; ')}` : ''}`;
  return pdfResult(doc, `${name}.pdf`, { ...c, ...images, title, replacedCharacters: style.guard.replaced }, note);
}

