import { pushAll } from '../extremes.ts';

// A small, tolerant HTML reader (no DOM needed) and two serialisers built on
// it: plain text and Markdown.

const LATIN1 = ('nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot '
  + 'cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave '
  + 'Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute '
  + 'acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml '
  + 'divide oslash ugrave uacute ucirc uuml yacute thorn yuml').split(' ');

/** Named character references this module decodes: the XML five, all of Latin-1 and common typography. */
const NAMED: Record<string, number> = {
  amp: 0x26, lt: 0x3c, gt: 0x3e, quot: 0x22, apos: 0x27,
  ensp: 0x2002, emsp: 0x2003, thinsp: 0x2009, zwnj: 0x200c, zwj: 0x200d, lrm: 0x200e, rlm: 0x200f,
  ndash: 0x2013, mdash: 0x2014, lsquo: 0x2018, rsquo: 0x2019, sbquo: 0x201a, ldquo: 0x201c, rdquo: 0x201d, bdquo: 0x201e,
  dagger: 0x2020, Dagger: 0x2021, bull: 0x2022, hellip: 0x2026, permil: 0x2030, prime: 0x2032, Prime: 0x2033,
  lsaquo: 0x2039, rsaquo: 0x203a, euro: 0x20ac, trade: 0x2122,
  larr: 0x2190, uarr: 0x2191, rarr: 0x2192, darr: 0x2193, harr: 0x2194,
  minus: 0x2212, infin: 0x221e, asymp: 0x2248, ne: 0x2260, le: 0x2264, ge: 0x2265,
};
LATIN1.forEach((name, i) => { NAMED[name] = 0xa0 + i; });

/** Numeric references to 0x80-0x9F mean these Windows-1252 characters (HTML standard). */
const C1: Record<number, number> = {
  0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021, 0x88: 0x02c6, 0x89: 0x2030,
  0x8a: 0x0160, 0x8b: 0x2039, 0x8c: 0x0152, 0x8e: 0x017d, 0x91: 0x2018, 0x92: 0x2019, 0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022,
  0x96: 0x2013, 0x97: 0x2014, 0x98: 0x02dc, 0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a, 0x9c: 0x0153, 0x9e: 0x017e, 0x9f: 0x0178,
};

export const ENTITY = /&(#\d+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);/g;

/** Decode the inside of `&...;`. Returns undefined for a name this module does not know. */
export function decodeEntity(body: string): string | undefined {
  if (body.startsWith('#')) {
    const hex = body[1] === 'x' || body[1] === 'X';
    let code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
    code = C1[code] ?? code;
    if (!(code > 0 && code <= 0x10ffff) || (code >= 0xd800 && code <= 0xdfff)) return '\ufffd';
    return String.fromCodePoint(code);
  }
  return Object.hasOwn(NAMED, body) ? String.fromCodePoint(NAMED[body]!) : undefined;
}

export const decodeEntities = (text: string) => text.replace(ENTITY, (whole, body: string) => decodeEntity(body) ?? whole);

export interface El { name: string; attrs: Record<string, string>; children: Node[] }
export type Node = El | string;

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style']);
/** Escapable raw text (RCDATA): the content is text, with entities, up to the closing tag. */
const RCDATA = new Set(['textarea', 'title']);
const DROP = new Set(['script', 'style', 'head', 'title', 'template', 'svg', 'iframe']);
const CLOSES_P = new Set(['address', 'article', 'aside', 'blockquote', 'details', 'div', 'dl', 'fieldset', 'figcaption', 'figure', 'footer', 'form',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul']);
/** Opening one of these ends an open element of the listed names, searching up to the given boundary. */
const IMPLIED_END: Record<string, { ends: string[]; within: string[] }> = {
  li: { ends: ['li'], within: ['ul', 'ol'] },
  dt: { ends: ['dt', 'dd'], within: ['dl'] },
  dd: { ends: ['dt', 'dd'], within: ['dl'] },
  tr: { ends: ['tr', 'td', 'th'], within: ['table', 'thead', 'tbody', 'tfoot'] },
  td: { ends: ['td', 'th'], within: ['tr', 'table'] },
  th: { ends: ['td', 'th'], within: ['tr', 'table'] },
};

const MAX_DEPTH = 200;
const ATTR = /\s*([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/y;
const TAG_END = /\s*(\/?)>/y;

export function parseHtml(source: string): El {
  const html = source.replace(/\r\n?/g, '\n');
  const lowered = html.toLowerCase();
  const root: El = { name: '#root', attrs: {}, children: [] };
  const stack: El[] = [root];
  const top = () => stack[stack.length - 1]!;
  const text = (value: string) => { if (value !== '') top().children.push(value); };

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
    if (html.startsWith('<!', pos) || html.startsWith('<?', pos)) {
      const end = html.indexOf('>', pos);
      pos = end === -1 ? html.length : end + 1;
      continue;
    }
    const close = /^<\/([A-Za-z][^\s\/>]*)[^>]*>/.exec(html.slice(pos, pos + 200));
    if (close) {
      const name = close[1]!.toLowerCase();
      const at = stack.findLastIndex((el) => el.name === name);
      if (at > 0) stack.length = at;
      pos += close[0].length;
      continue;
    }
    const open = /^<([A-Za-z][^\s\/>]*)/.exec(html.slice(pos, pos + 200));
    if (!open) { text('<'); pos++; continue; }
    const name = open[1]!.toLowerCase();
    const attrs: Record<string, string> = {};
    let cursor = pos + open[0].length;
    for (;;) {
      ATTR.lastIndex = cursor;
      const attr = ATTR.exec(html);
      if (!attr) break;
      const key = attr[1]!.toLowerCase();
      // Own keys only: an attribute named __proto__ or constructor is kept as data.
      if (!Object.hasOwn(attrs, key)) Object.defineProperty(attrs, key, { value: decodeEntities(attr[2] ?? attr[3] ?? attr[4] ?? ''), enumerable: true, writable: true, configurable: true });
      cursor = ATTR.lastIndex;
    }
    TAG_END.lastIndex = cursor;
    const end = TAG_END.exec(html);
    if (!end) { text('<'); pos++; continue; }
    pos = TAG_END.lastIndex;

    if (CLOSES_P.has(name) && top().name === 'p') stack.pop();
    const implied = Object.hasOwn(IMPLIED_END, name) ? IMPLIED_END[name] : undefined;
    if (implied) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (implied.within.includes(stack[i]!.name)) break;
        if (implied.ends.includes(stack[i]!.name)) { stack.length = i; break; }
      }
    }
    const el: El = { name, attrs, children: [] };
    top().children.push(el);
    if (RAW.has(name) || RCDATA.has(name)) {
      const stop = lowered.indexOf(`</${name}`, pos);
      if (RCDATA.has(name) && end[1] !== '/') { const inner = html.slice(pos, stop === -1 ? html.length : stop); if (inner) el.children.push(inner); }
      const after = stop === -1 ? -1 : html.indexOf('>', stop);
      pos = after === -1 ? html.length : after + 1;
    } else if (!VOID.has(name) && end[1] !== '/' && stack.length < MAX_DEPTH) {
      // Past the depth limit an element still holds its place but its content joins the parent.
      stack.push(el);
    }
  }
  return root;
}

const isEl = (node: Node): node is El => typeof node !== 'string';

/** Literal text inside an element, as a browser's textContent would give it (plus newlines for <br>). */
function textContent(node: Node): string {
  if (!isEl(node)) return decodeEntities(node);
  if (DROP.has(node.name)) return '';
  if (node.name === 'br') return '\n';
  return node.children.map(textContent).join('');
}

const preText = (el: El) => textContent(el).replace(/^\n/, '').replace(/\n$/, '');

const PARAGRAPH_LIKE = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'ul', 'ol', 'dl', 'table', 'hr', 'section', 'article',
  'header', 'footer', 'main', 'aside', 'nav', 'figure', 'form', 'fieldset', 'details', 'address']);
const LINE_LIKE = new Set(['div', 'li', 'tr', 'dt', 'dd', 'figcaption', 'summary', 'caption', 'thead', 'tbody', 'tfoot', 'body', 'html', 'center']);

/**
 * Text of an HTML document. Tags and comments go; script, style, head, title,
 * template, svg and iframe go with their content; block elements end the
 * line, paragraph-level ones leave a blank line; runs of whitespace collapse
 * (except in <pre>); character references are decoded.
 */
export function htmlToText(html: string): string {
  const lines: string[] = [];
  let buffer = '';
  const flush = () => {
    const line = buffer.replace(/ +/g, ' ').replace(/ ?\t ?/g, '\t').replace(/^ |[ \t]+$/g, '');
    if (line !== '') lines.push(line);
    buffer = '';
  };
  const gap = () => {
    flush();
    if (lines.length > 0 && lines[lines.length - 1] !== '') lines.push('');
  };
  const walk = (node: Node): void => {
    if (!isEl(node)) { buffer += decodeEntities(node.replace(/[ \t\n\f]+/g, ' ')); return; }
    const { name } = node;
    if (DROP.has(name)) return;
    if (name === 'br') {
      const empty = buffer.trim() === '';
      flush();
      if (empty && lines.length > 0 && lines[lines.length - 1] !== '') lines.push('');
    } else if (name === 'pre') {
      gap();
      pushAll(lines, preText(node).split('\n').map((line) => line.replace(/\s+$/, ''))).push('');
    } else if (name === 'img') {
      buffer += node.attrs.alt ?? '';
    } else if (PARAGRAPH_LIKE.has(name)) {
      gap();
      node.children.forEach(walk);
      gap();
    } else if (LINE_LIKE.has(name)) {
      flush();
      node.children.forEach(walk);
      flush();
    } else {
      node.children.forEach(walk);
      if (name === 'td' || name === 'th') buffer += '\t';
    }
  };
  walk(parseHtml(html));
  flush();
  while (lines.length > 0 && lines[0] === '') lines.shift();
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines.join('\n');
}

// ---------------------------------------------------------------- Markdown

const BLOCK = new Set([...PARAGRAPH_LIKE, ...LINE_LIKE, 'pre', 'td', 'th']);
const ENTITY_AHEAD = /^(?:#\d+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);/;

/** Backslash-escape everything in literal text that Markdown would read as markup. */
const escapeLiteral = (text: string) => text.replace(/[\\`*_[\]<>|~]/g, '\\$&');

/** Raw HTML text (with character references) to Markdown text. */
function inlineText(raw: string): string {
  return raw.replace(/&(#\d+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);|[^&]+|&/g, (whole: string, body: string | undefined, offset: number) => {
    let literal = whole;
    if (body !== undefined) {
      const decoded = decodeEntity(body);
      // A reference this module cannot decode stays as it is: Markdown passes it on to the browser.
      if (decoded === undefined) return whole;
      literal = decoded;
    }
    // A literal ampersand must not join up with what follows to form a reference.
    if (literal === '&') return ENTITY_AHEAD.test(raw.slice(offset + whole.length)) ? '&amp;' : '&';
    return escapeLiteral(literal);
  });
}

const escapeAmp = (text: string) => text.replace(/&(?=(?:#\d+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);)/g, '&amp;');

function destination(url: string): string {
  const clean = escapeAmp(url.trim().replace(/\n/g, ''));
  return clean !== '' && /^[^\s()<>\\]*$/.test(clean) ? clean : `<${clean.replace(/[<>\\]/g, '\\$&')}>`;
}

const titlePart = (title: string | undefined) => (title ? ` "${escapeAmp(title.replace(/\s+/g, ' ')).replace(/["\\]/g, '\\$&')}"` : '');

function codeSpan(text: string, inTable: boolean): string {
  let code = text.replace(/\n/g, ' ');
  if (code === '') return '';
  const longest = Math.max(0, ...(code.match(/`+/g) ?? []).map((run) => run.length));
  const pad = /^`|`$/.test(code) || (/^ .* $/.test(code) && code.trim() !== '') ? ' ' : '';
  if (inTable) code = code.replace(/\|/g, '\\|');
  const fence = '`'.repeat(longest + 1);
  return fence + pad + code + pad + fence;
}

interface Inline { strong: boolean; em: boolean; del: boolean; link: boolean; table: boolean }

/** Put emphasis markers tight against the content; Markdown ignores them next to spaces. */
function wrap(marker: string, inner: string): string {
  const parts = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner)!;
  return parts[2] === '' ? inner : `${parts[1]}${marker}${parts[2]}${marker}${parts[3]}`;
}

const STRONG = new Set(['strong', 'b']);
const EM = new Set(['em', 'i']);
const DEL = new Set(['del', 's', 'strike']);
const CODE = new Set(['code', 'kbd', 'samp', 'tt']);

/** Inline content as Markdown. A newline in the result is a hard line break. */
function inline(nodes: Node[], st: Inline): string {
  let out = '';
  for (const node of nodes) {
    const piece = inlineNode(node, st);
    // "!" directly before a link would turn it into an image.
    if (piece.startsWith('[') && out.endsWith('!') && isEl(node)) out = `${out.slice(0, -1)}\\!`;
    out += piece;
  }
  return out;
}

function inlineNode(node: Node, st: Inline): string {
  {
    if (!isEl(node)) return inlineText(node.replace(/[ \t\n\f]+/g, ' '));
    const { name, attrs, children } = node;
    if (DROP.has(name)) return '';
    if (name === 'br') return '\n';
    if (name === 'img') {
      const alt = escapeLiteral((attrs.alt ?? '').replace(/\s+/g, ' '));
      return attrs.src ? `![${alt}](${destination(attrs.src)}${titlePart(attrs.title)})` : alt;
    }
    if (CODE.has(name)) return codeSpan(textContent(node), st.table);
    if (STRONG.has(name)) return st.strong ? inline(children, st) : wrap('**', inline(children, { ...st, strong: true }));
    if (EM.has(name)) return st.em ? inline(children, st) : wrap('*', inline(children, { ...st, em: true }));
    if (DEL.has(name)) return st.del ? inline(children, st) : wrap('~~', inline(children, { ...st, del: true }));
    if (name === 'a' && attrs.href !== undefined && !st.link) {
      const parts = /^(\s*)([\s\S]*?)(\s*)$/.exec(inline(children, { ...st, link: true }))!;
      return parts[2] === '' ? '' : `${parts[1]}[${parts[2]}](${destination(attrs.href)}${titlePart(attrs.title)})${parts[3]}`;
    }
    const inner = inline(children, st);
    // A block element met in inline context still separates words.
    return BLOCK.has(name) ? ` ${inner} ` : inner;
  }
}

const tidy = (line: string) => line.replace(/ +/g, ' ').replace(/^ | $/g, '');

/** Escape a line start that Markdown would read as a heading, list item, rule or setext underline. */
function guardLineStart(line: string): string {
  if (/^#{1,6}(?: |$)/.test(line) || /^[-+](?: |$)/.test(line) || /^(?:=+|-+)$/.test(line)) return `\\${line}`;
  return line.replace(/^(\d{1,9})([.)])(?= |$)/, '$1\\$2');
}

/** Inline Markdown to one or more paragraphs (two line breaks in a row start a new one). */
function paragraphs(text: string): string[] {
  const out: string[] = [];
  let current: string[] = [];
  for (const line of [...text.split('\n').map(tidy), '']) {
    if (line !== '') current.push(guardLineStart(line));
    else if (current.length > 0) { out.push(current.join('\\\n')); current = []; }
  }
  return out;
}

const singleLine = (text: string) => tidy(text.replace(/\n/g, ' '));

interface Block { kind: 'para' | 'list' | 'other'; text: string; ordered?: boolean; start?: number }

const PLAIN: Inline = { strong: false, em: false, del: false, link: false, table: false };

function list(el: El, alternate: boolean): Block {
  const ordered = el.name === 'ol';
  const startAttr = Number.parseInt(el.attrs.start ?? '1', 10);
  const start = ordered && Number.isInteger(startAttr) && startAttr >= 0 ? startAttr : 1;
  const items = el.children
    .filter((child) => isEl(child) || child.trim() !== '')
    .map((child) => (isEl(child) && child.name === 'li' ? child : { name: 'li', attrs: {}, children: [child] }));
  const rendered = items.map((item) => blocks(item.children));
  // Tight only when every item is a single run of text, optionally followed by lists that can follow it directly.
  const tight = items.every((item, i) => {
    if (item.children.some((child) => isEl(child) && child.name === 'p')) return false;
    return rendered[i]!.every((block, j) => (j === 0 && block.kind === 'para') || (block.kind === 'list' && (!block.ordered || block.start === 1)));
  });
  const lines = rendered.map((itemBlocks, i) => {
    const marker = ordered ? `${start + i}${alternate ? ')' : '.'}` : alternate ? '*' : '-';
    const body = itemBlocks.map((block) => block.text).join(tight ? '\n' : '\n\n');
    if (body === '') return marker;
    const indent = ' '.repeat(marker.length + 1);
    return body.split('\n').map((line, n) => (n === 0 ? `${marker} ${line}` : line === '' ? '' : indent + line)).join('\n');
  });
  return { kind: 'list', text: lines.join(tight ? '\n' : '\n\n'), ordered, start };
}

/**
 * Table cells placed in their columns: a cell spanning columns (colspan) or rows (rowspan) leaves
 * undefined in the places it covers, so the cells after it keep their own columns.
 */
export function tableGrid(rows: El[][]): (El | undefined)[][] {
  const pending: number[] = [];
  return rows.map((cells) => {
    const out: (El | undefined)[] = [];
    let col = 0;
    const covered = () => { while ((pending[col] ?? 0) > 0) { pending[col]!--; out.push(undefined); col++; } };
    for (const cell of cells) {
      covered();
      const span = Math.min(Math.max(Math.trunc(Number(cell.attrs.colspan)) || 1, 1), 1000);
      const down = Math.min(Math.max(Math.trunc(Number(cell.attrs.rowspan)) || 1, 1), 65534);
      out.push(cell);
      for (let k = 1; k < span; k++) out.push(undefined);
      if (down > 1) for (let k = 0; k < span; k++) pending[col + k] = down - 1;
      col += span;
    }
    for (; col < pending.length; col++) {
      if ((pending[col] ?? 0) > 0) pending[col]!--;
      out.push(undefined);
    }
    while (out.length && out[out.length - 1] === undefined) out.pop();
    return out;
  });
}

function table(el: El): string {
  const rows: El[] = [];
  const collect = (node: El) => {
    for (const child of node.children) {
      if (!isEl(child) || child.name === 'table') continue;
      if (child.name === 'tr') rows.push(child);
      else collect(child);
    }
  };
  collect(el);
  const cells = tableGrid(rows.map((row) => row.children.filter((cell): cell is El => isEl(cell) && (cell.name === 'td' || cell.name === 'th'))));
  const width = cells.reduce((most, row) => Math.max(most, row.length), 0);
  if (width === 0) return '';
  const line = (row: (El | undefined)[]) => `| ${Array.from({ length: width }, (_, i) => (row[i] ? singleLine(inline(row[i]!.children, { ...PLAIN, table: true })) : '')).join(' | ')} |`;
  const rule = Array.from({ length: width }, (_, i) => {
    const align = cells[0]![i]?.attrs.align?.toLowerCase();
    return align === 'center' ? ':---:' : align === 'right' ? '---:' : align === 'left' ? ':---' : '---';
  });
  return [line(cells[0]!), `| ${rule.join(' | ')} |`, ...cells.slice(1).map(line)].join('\n');
}

function codeBlock(el: El): string {
  const code = el.children.find((child): child is El => isEl(child) && child.name === 'code');
  const language = /(?:^|\s)(?:language|lang)-([A-Za-z0-9_+#.-]+)/.exec(`${code?.attrs.class ?? ''} ${el.attrs.class ?? ''}`)?.[1] ?? '';
  const text = preText(el);
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}${language}\n${text === '' ? '' : `${text}\n`}${fence}`;
}

function blocks(nodes: Node[], before?: Block): Block[] {
  const out: Block[] = [];
  let run: Node[] = [];
  const flush = () => {
    for (const text of paragraphs(inline(run, PLAIN))) out.push({ kind: 'para', text });
    run = [];
  };
  const push = (text: string) => { if (text !== '') out.push({ kind: 'other', text }); };
  for (const node of nodes) {
    if (!isEl(node) || !BLOCK.has(node.name)) {
      if (!(isEl(node) && DROP.has(node.name))) run.push(node);
      continue;
    }
    flush();
    const { name } = node;
    const heading = /^h([1-6])$/.exec(name);
    if (heading) {
      const text = singleLine(inline(node.children, PLAIN)).replace(/(^| )(#+)$/, '$1\\$2');
      if (text !== '') push(`${'#'.repeat(Number(heading[1]))} ${text}`);
    } else if (name === 'ul' || name === 'ol') {
      // Two lists of one type in a row would merge, so the second one switches marker.
      const last = out[out.length - 1] ?? before;
      const previousAlternate = last?.kind === 'list' && last.ordered === (name === 'ol') && /^(?:\*|\d+\))/.test(last.text);
      const sameType = last?.kind === 'list' && last.ordered === (name === 'ol');
      const item = list(node, sameType && !previousAlternate);
      if (item.text !== '') out.push(item);
    } else if (name === 'blockquote') {
      const inner = blocks(node.children).map((block) => block.text).join('\n\n');
      if (inner !== '') push(inner.split('\n').map((line) => (line === '' ? '>' : `> ${line}`)).join('\n'));
    } else if (name === 'pre') {
      push(codeBlock(node));
    } else if (name === 'hr') {
      push('---');
    } else if (name === 'table') {
      push(table(node));
    } else {
      pushAll(out, blocks(node.children, out[out.length - 1] ?? before));
    }
  }
  flush();
  return out;
}

export function htmlToMarkdown(html: string): string {
  return blocks(parseHtml(html).children).map((block) => block.text).join('\n\n');
}
