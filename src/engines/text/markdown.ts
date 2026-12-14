// Markdown to HTML for a stated subset of CommonMark plus GFM tables and
// strikethrough. Raw HTML in the source is never passed through: it is
// escaped, so the output is safe to insert into a page.
import { ToolError, type Engine } from '../../registry.ts';
import { decodeEntities, decodeEntity, htmlToMarkdown } from './html.ts';
import { wholeNumber } from './shared.ts';

export interface LinkRecord { kind: 'link' | 'image' | 'autolink'; text: string; url: string; title?: string }
interface Heading { level: number; text: string }
interface Reference { url: string; title?: string }
interface Ctx {
  refs: Map<string, Reference>;
  links: LinkRecord[];
  headings: Heading[];
  /** Structure only: skip inline rendering and record nothing but link references. */
  probe: boolean;
  gfm: boolean;
  /** Lines the block parser may still visit; guards against input built to be slow. */
  budget: { left: number; depth: number };
}

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (ch) => HTML_ESCAPES[ch]!);
const ENTITY_AT = /^&(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/;
/** Escape for an attribute or text, leaving well-formed character references alone. */
const escapeKeepingEntities = (text: string) =>
  text.replace(/&(?!(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});)|[<>"]/g, (ch) => HTML_ESCAPES[ch]!);
const unescapeMarkdown = (text: string) => text.replace(/\\([!-/:-@[-`{-~])/g, '$1');
const normalizeLabel = (label: string) => label.trim().replace(/\s+/g, ' ').toLowerCase();

const SAFE_SCHEMES = new Set(['http', 'https', 'mailto', 'tel', 'ftp']);

/** Relative URLs and a short list of schemes are allowed; javascript:, data: and the rest are not. */
function safeUrl(url: string): boolean {
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(url.replace(/[\u0000- \u007f-\u009f]/g, ''));
  return !scheme || SAFE_SCHEMES.has(scheme[1]!.toLowerCase());
}

function encodeUrl(url: string): string {
  return url.replace(/%[0-9A-Fa-f]{2}|[^A-Za-z0-9;/?:@&=+$,\-_.!~*'()#]/gu, (part) => {
    if (part.length === 3 && part.startsWith('%')) return part;
    try { return encodeURIComponent(part); } catch { return '%EF%BF%BD'; }
  });
}

/** In URLs only numeric references and the XML five are decoded; any other ampersand stays literal. */
const decodeUrlEntities = (url: string) =>
  url.replace(/&(#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|amp|lt|gt|quot|apos);/g, (whole, body: string) => decodeEntity(body) ?? whole);

const href = (url: string) => (safeUrl(url) ? escapeHtml(encodeUrl(url)) : '');

// ------------------------------------------------------------------ inlines

interface INode { text: string; html?: string; plain?: string; before: string; after: string; fixed: boolean }
interface Delim { node: INode; ch: string; count: number; orig: number; canOpen: boolean; canClose: boolean; prev?: Delim; next?: Delim }
interface Bracket { nodeIndex: number; image: boolean; active: boolean; delimBottom: Delim | undefined; textStart: number }

const nodeHtml = (node: INode) => node.before + (node.html ?? escapeHtml(node.text)) + node.after;
const nodePlain = (node: INode) => node.plain ?? (node.html !== undefined ? '' : escapeHtml(node.text));

const AUTOLINK = /^<([A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*)>/;
const EMAIL_AUTOLINK = /^<([a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*)>/;
const ASCII_PUNCT = /[!-/:-@[-`{-~]/;

function parseInlineLink(s: string, at: number): (Reference & { end: number }) | undefined {
  if (s[at] !== '(') return undefined;
  let i = at + 1;
  const skipSpace = () => { while (i < s.length && /[ \t\n]/.test(s[i]!)) i++; };
  skipSpace();
  let url: string;
  if (s[i] === '<') {
    let j = i + 1;
    for (;; j++) {
      const c = s[j];
      if (c === undefined || c === '\n' || c === '<') return undefined;
      if (c === '\\' && j + 1 < s.length) { j++; continue; }
      if (c === '>') break;
    }
    url = s.slice(i + 1, j);
    i = j + 1;
  } else {
    let depth = 0;
    let j = i;
    for (; j < s.length; j++) {
      const c = s[j]!;
      if (c === '\\' && j + 1 < s.length && ASCII_PUNCT.test(s[j + 1]!)) { j++; continue; }
      if (c === '(') { if (++depth > 32) return undefined; }
      else if (c === ')') { if (depth === 0) break; depth--; }
      else if (/[\s\u0000-\u001f\u007f]/.test(c)) break;
    }
    if (depth !== 0) return undefined;
    url = s.slice(i, j);
    i = j;
  }
  const beforeTitle = i;
  skipSpace();
  let title: string | undefined;
  const quote = s[i];
  if (i > beforeTitle && (quote === '"' || quote === "'" || quote === '(')) {
    const close = quote === '(' ? ')' : quote;
    let j = i + 1;
    for (;; j++) {
      const c = s[j];
      if (c === undefined) return undefined;
      if (c === '\\' && j + 1 < s.length) { j++; continue; }
      if (c === close) break;
      if (quote === '(' && c === '(') return undefined;
    }
    title = unescapeMarkdown(s.slice(i + 1, j));
    i = j + 1;
    skipSpace();
  }
  if (s[i] !== ')') return undefined;
  return { url: decodeUrlEntities(unescapeMarkdown(url)), title, end: i + 1 };
}

const isSpace = (ch: string) => /\s/u.test(ch);
const isPunct = (ch: string) => /[\p{P}\p{S}]/u.test(ch);

function charBefore(s: string, at: number): string {
  if (at === 0) return '\n';
  const low = s.charCodeAt(at - 1);
  return at >= 2 && low >= 0xdc00 && low <= 0xdfff ? s.slice(at - 2, at) : s[at - 1]!;
}
const charAt = (s: string, at: number) => (at >= s.length ? '\n' : String.fromCodePoint(s.codePointAt(at)!));

function renderInline(source: string, ctx: Ctx): { html: string; plain: string } {
  if (ctx.probe) return { html: '', plain: '' };
  const s = source;
  const nodes: INode[] = [];
  let lastDelim: Delim | undefined;
  const brackets: Bracket[] = [];

  const push = (node: Partial<INode>): INode => {
    const full: INode = { text: '', before: '', after: '', fixed: true, ...node };
    nodes.push(full);
    return full;
  };
  const text = (value: string) => {
    const last = nodes[nodes.length - 1];
    if (last && !last.fixed) last.text += value;
    else push({ text: value, fixed: false });
  };

  const unlink = (delim: Delim) => {
    if (delim.prev) delim.prev.next = delim.next;
    if (delim.next) delim.next.prev = delim.prev;
    else lastDelim = delim.prev;
  };

  /** Match emphasis runs above `bottom` on the delimiter stack, then clear that part of the stack. */
  const processEmphasis = (bottom: Delim | undefined) => {
    // For each kind of closer, the delimiter below which no opener is left to find.
    const floors = new Map<string, Delim | undefined>();
    let closer = lastDelim;
    while (closer && closer.prev !== bottom) closer = closer.prev;
    if (closer === bottom) closer = undefined;
    while (closer) {
      const current: Delim = closer;
      if (!current.canClose) { closer = current.next; continue; }
      const key = `${current.ch}${current.canOpen ? 1 : 0}${current.orig % 3}`;
      const floor = floors.has(key) ? floors.get(key) : bottom;
      let opener = current.prev;
      for (; opener && opener !== bottom && opener !== floor; opener = opener.prev) {
        if (opener.ch !== current.ch || !opener.canOpen) continue;
        if (current.ch === '~') { if (opener.count === current.count) break; continue; }
        // The "multiple of 3" rule for runs that can both open and close.
        const odd = (current.canOpen || opener.canClose) && current.orig % 3 !== 0 && (opener.orig + current.orig) % 3 === 0;
        if (!odd) break;
      }
      if (!opener || opener === bottom || opener === floor) {
        // No opener: this run can never close anything, and stays only if it may still open.
        floors.set(key, current.prev);
        closer = current.next;
        if (!current.canOpen) unlink(current);
        continue;
      }
      const use = current.ch === '~' ? current.count : current.count >= 2 && opener.count >= 2 ? 2 : 1;
      const tag = current.ch === '~' ? 'del' : use === 2 ? 'strong' : 'em';
      opener.count -= use;
      current.count -= use;
      opener.node.text = opener.node.text.slice(use);
      current.node.text = current.node.text.slice(use);
      opener.node.after = `<${tag}>${opener.node.after}`;
      current.node.before += `</${tag}>`;
      // Runs between the pair can no longer match anything.
      opener.next = current;
      current.prev = opener;
      if (opener.count === 0) unlink(opener);
      if (current.count === 0) { closer = current.next; unlink(current); }
    }
    lastDelim = bottom;
    if (bottom) bottom.next = undefined;
  };

  const record = (link: LinkRecord) => { ctx.links.push(link); };
  // Positions of every backtick run by length, so finding a closing run never rescans the text.
  let ticks: Map<number, number[]> | undefined;
  const closingTicks = (length: number, from: number): number => {
    if (!ticks) {
      ticks = new Map();
      for (const run of s.matchAll(/`+/g)) {
        const list = ticks.get(run[0].length);
        if (list) list.push(run.index);
        else ticks.set(run[0].length, [run.index]);
      }
    }
    const list = ticks.get(length) ?? [];
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid]! < from) lo = mid + 1;
      else hi = mid;
    }
    return list[lo] ?? -1;
  };
  const SPECIAL = /[\\`<&\n*_[\]!~]/g;
  let p = 0;
  while (p < s.length) {
    SPECIAL.lastIndex = p;
    const found = SPECIAL.exec(s);
    const next = found ? found.index : s.length;
    if (next > p) text(s.slice(p, next));
    p = next;
    if (p >= s.length) break;
    const ch = s[p]!;

    if (ch === '\\') {
      const following = s[p + 1];
      if (following === '\n') {
        push({ html: '<br />\n', plain: '\n' });
        p += 2;
        while (s[p] === ' ') p++;
      } else if (following !== undefined && ASCII_PUNCT.test(following)) {
        text(following);
        p += 2;
      } else {
        text('\\');
        p++;
      }
    } else if (ch === '`') {
      let n = 1;
      while (s[p + n] === '`') n++;
      const close = closingTicks(n, p + n);
      if (close === -1) {
        text('`'.repeat(n));
        p += n;
      } else {
        let code = s.slice(p + n, close).replace(/\n/g, ' ');
        if (code.startsWith(' ') && code.endsWith(' ') && code.trim() !== '') code = code.slice(1, -1);
        push({ html: `<code>${escapeHtml(code)}</code>`, plain: escapeHtml(code) });
        p = close + n;
      }
    } else if (ch === '<') {
      const rest = s.slice(p, p + 2100);
      const auto = AUTOLINK.exec(rest);
      const email = auto ? null : EMAIL_AUTOLINK.exec(rest);
      const target = auto?.[1] ?? email?.[1];
      const url = email ? `mailto:${target}` : target;
      if (target !== undefined && url !== undefined && safeUrl(url)) {
        const label = escapeHtml(target);
        push({ html: `<a href="${href(url)}">${label}</a>`, plain: label });
        record({ kind: 'autolink', text: target, url });
        p += (auto ?? email)![0].length;
      } else {
        text('<');
        p++;
      }
    } else if (ch === '&') {
      const entity = ENTITY_AT.exec(s.slice(p, p + 40));
      if (entity) {
        push({ html: entity[0], plain: entity[0] });
        p += entity[0].length;
      } else {
        text('&');
        p++;
      }
    } else if (ch === '\n') {
      const last = nodes[nodes.length - 1];
      let hard = false;
      if (last && !last.fixed) {
        const trimmed = last.text.replace(/ +$/, '');
        hard = last.text.length - trimmed.length >= 2;
        last.text = trimmed;
      }
      push(hard ? { html: '<br />\n', plain: '\n' } : { html: '\n', plain: '\n' });
      p++;
      while (s[p] === ' ') p++;
    } else if (ch === '*' || ch === '_' || ch === '~') {
      let n = 1;
      while (s[p + n] === ch) n++;
      if (ch === '~' && (!ctx.gfm || n > 2)) {
        text(ch.repeat(n));
        p += n;
        continue;
      }
      const before = charBefore(s, p);
      const after = charAt(s, p + n);
      const left = !isSpace(after) && (!isPunct(after) || isSpace(before) || isPunct(before));
      const right = !isSpace(before) && (!isPunct(before) || isSpace(after) || isPunct(after));
      const canOpen = ch === '_' ? left && (!right || isPunct(before)) : left;
      const canClose = ch === '_' ? right && (!left || isPunct(after)) : right;
      const node = push({ text: ch.repeat(n) });
      if (canOpen || canClose) {
        const delim: Delim = { node, ch, count: n, orig: n, canOpen, canClose, prev: lastDelim };
        if (lastDelim) lastDelim.next = delim;
        lastDelim = delim;
      }
      p += n;
    } else if (ch === '[') {
      push({ text: '[' });
      brackets.push({ nodeIndex: nodes.length - 1, image: false, active: true, delimBottom: lastDelim, textStart: p + 1 });
      p++;
    } else if (ch === '!') {
      if (s[p + 1] === '[') {
        push({ text: '![' });
        brackets.push({ nodeIndex: nodes.length - 1, image: true, active: true, delimBottom: lastDelim, textStart: p + 2 });
        p += 2;
      } else {
        text('!');
        p++;
      }
    } else {
      // A closing bracket: a link or image if an opener is waiting and a destination follows.
      const opener = brackets.pop();
      if (!opener || !opener.active) {
        text(']');
        p++;
        continue;
      }
      let link = parseInlineLink(s, p + 1);
      if (!link) {
        const label = /^\[((?:[^[\]\\]|\\[\s\S])*)\]/.exec(s.slice(p + 1, p + 1002));
        if (label && label[1]!.trim() !== '') {
          const ref = ctx.refs.get(normalizeLabel(label[1]!));
          if (ref) link = { ...ref, end: p + 1 + label[0].length };
        } else {
          const own = s.slice(opener.textStart, p);
          const ref = /[[\]]/.test(own.replace(/\\[\s\S]/g, '')) ? undefined : ctx.refs.get(normalizeLabel(own));
          if (ref) link = { ...ref, end: p + 1 + (label ? label[0].length : 0) };
        }
      }
      if (!link) {
        text(']');
        p++;
        continue;
      }
      processEmphasis(opener.delimBottom);
      const inner = nodes.slice(opener.nodeIndex + 1);
      const html = inner.map(nodeHtml).join('');
      const plain = inner.map(nodePlain).join('');
      nodes.length = opener.nodeIndex;
      const title = link.title !== undefined ? ` title="${escapeKeepingEntities(link.title)}"` : '';
      if (opener.image) {
        push({ html: `<img src="${href(link.url)}" alt="${plain}"${title} />`, plain });
      } else {
        push({ html: `<a href="${href(link.url)}"${title}>${html}</a>`, plain });
        for (const bracket of brackets) if (!bracket.image) bracket.active = false;
      }
      record({ kind: opener.image ? 'image' : 'link', text: decodeEntities(plain), url: link.url, ...(link.title !== undefined ? { title: decodeEntities(link.title) } : {}) });
      p = link.end;
    }
  }
  processEmphasis(undefined);
  return { html: nodes.map(nodeHtml).join(''), plain: nodes.map(nodePlain).join('') };
}

// ------------------------------------------------------------------- blocks

interface Piece { html: string; /** Set for a paragraph: its content without the <p> wrapper. */ para?: string }
interface Parsed { pieces: Piece[]; /** A blank line separated two of the blocks. */ loose: boolean; /** Ends in a paragraph that a following line could continue. */ open: boolean }

const RE_ATX = /^ {0,3}(#{1,6})(?:[ \t]+|$)(.*)$/;
const RE_HR = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const RE_QUOTE = /^ {0,3}>/;
const RE_FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const RE_SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
const RE_MARKER = /^( {0,3})(?:([-+*])|(\d{1,9})([.)]))( +|$)/;
const RE_TABLE_RULE = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const RE_REFERENCE = /^ {0,3}\[((?:[^[\]\\]|\\.)+)\]:[ \t]*(<[^<>]*>|[^\s<]\S*)(?:[ \t]+("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\((?:[^()\\]|\\.)*\)))?[ \t]*$/;

const indentOf = (line: string) => line.length - line.trimStart().length;
const isBlank = (line: string) => line.trim() === '';
const fenceStart = (line: string) => {
  const m = RE_FENCE.exec(line);
  return m && !(m[2]!.startsWith('`') && m[3]!.includes('`')) ? m : null;
};

/** Heading text without an optional closing run of #, which counts only after a space. */
function atxContent(raw: string): string {
  const text = raw.trim();
  let end = text.length;
  while (end > 0 && text[end - 1] === '#') end--;
  if (end === text.length) return text;
  return end === 0 || /[ \t]/.test(text[end - 1]!) ? text.slice(0, end).trim() : text;
}

interface Marker { ordered: boolean; type: string; start: number; contentIndent: number; empty: boolean }

function listMarker(line: string): Marker | undefined {
  if (RE_HR.test(line)) return undefined;
  const m = RE_MARKER.exec(line);
  if (!m) return undefined;
  const width = m[1]!.length + (m[2] ? 1 : m[3]!.length + 1);
  const empty = line.slice(m[0].length) === '';
  const spaces = m[5]!.length;
  return {
    ordered: !m[2],
    type: m[2] ?? m[4]!,
    start: m[3] ? Number(m[3]) : 1,
    contentIndent: empty || spaces > 4 ? width + 1 : width + spaces,
    empty,
  };
}

/** Can this line end a paragraph that is in progress? */
function interrupts(line: string): boolean {
  if (indentOf(line) >= 4) return false;
  if (RE_ATX.test(line) || RE_HR.test(line) || RE_QUOTE.test(line) || fenceStart(line)) return true;
  const marker = listMarker(line);
  return marker !== undefined && !marker.empty && (!marker.ordered || marker.start === 1);
}

function splitRow(line: string): string[] {
  let row = line.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
  const cells: string[] = [];
  let cell = '';
  for (let i = 0; i < row.length; i++) {
    if (row[i] === '\\' && row[i + 1] === '|') { cell += '|'; i++; }
    else if (row[i] === '|') { cells.push(cell); cell = ''; }
    else cell += row[i];
  }
  cells.push(cell);
  return cells.map((value) => value.trim());
}

function tableStart(lines: string[], i: number, ctx: Ctx): boolean {
  const head = lines[i]!;
  const rule = lines[i + 1];
  return ctx.gfm && rule !== undefined && head.includes('|') && indentOf(head) < 4
    && rule.includes('-') && RE_TABLE_RULE.test(rule) && (rule.includes('|') || splitRow(head).length === 1)
    && splitRow(head).length === splitRow(rule).length;
}

const probeOf = (ctx: Ctx): Ctx => ({ refs: new Map(), links: [], headings: [], probe: true, gfm: ctx.gfm, budget: ctx.budget });
const endsInParagraph = (lines: string[], ctx: Ctx) => parseBlocks(lines, probeOf(ctx)).open;
/** A lazy continuation line is paragraph text even when it looks like a setext underline. */
const lazy = (line: string) => (/^ {0,3}=+[ \t]*$/.test(line) ? `\\${line.trim()}` : line);

function parseBlocks(lines: string[], ctx: Ctx): Parsed {
  const pieces: Piece[] = [];
  const n = lines.length;
  ctx.budget.left -= n + 1;
  if (ctx.budget.left < 0 || ctx.budget.depth >= 100) throw new ToolError('The document is too large or nests quotes and lists too deeply to render; simplify or split it');
  ctx.budget.depth++;
  let loose = false;
  let blankSeen = false;
  let open = false;
  let i = 0;
  const emit = (piece: Piece) => {
    if (blankSeen && pieces.length > 0) loose = true;
    blankSeen = false;
    pieces.push(piece);
  };
  const heading = (level: number, content: string) => {
    const inline = renderInline(content, ctx);
    if (!ctx.probe) ctx.headings.push({ level, text: decodeEntities(inline.plain).replace(/\s+/g, ' ').trim() });
    emit({ html: `<h${level}>${inline.html}</h${level}>` });
  };

  while (i < n) {
    const line = lines[i]!;
    open = false;
    if (isBlank(line)) { blankSeen = true; i++; continue; }

    if (indentOf(line) >= 4) {
      const code: string[] = [];
      while (i < n && (indentOf(lines[i]!) >= 4 || isBlank(lines[i]!))) code.push(lines[i++]!.replace(/^ {1,4}/, ''));
      while (isBlank(code[code.length - 1] ?? 'x')) { code.pop(); i--; }
      emit({ html: `<pre><code>${code.map((row) => `${escapeHtml(row)}\n`).join('')}</code></pre>` });
      continue;
    }

    const fence = fenceStart(line);
    if (fence) {
      const [, pad, ticks, info] = fence as unknown as [string, string, string, string];
      const closing = new RegExp(`^ {0,3}${ticks[0] === '`' ? '`' : '~'}{${ticks.length},}[ \\t]*$`);
      const strip = new RegExp(`^ {0,${pad.length}}`);
      const code: string[] = [];
      i++;
      while (i < n && !closing.test(lines[i]!)) code.push(lines[i++]!.replace(strip, ''));
      i++;
      const language = unescapeMarkdown(info.trim().split(/\s+/)[0] ?? '');
      const attr = language ? ` class="language-${escapeKeepingEntities(language)}"` : '';
      emit({ html: `<pre><code${attr}>${code.map((row) => `${escapeHtml(row)}\n`).join('')}</code></pre>` });
      continue;
    }

    const atx = RE_ATX.exec(line);
    if (atx) {
      heading(atx[1]!.length, atxContent(atx[2]!));
      i++;
      continue;
    }

    if (RE_HR.test(line)) { emit({ html: '<hr />' }); i++; continue; }

    if (RE_QUOTE.test(line)) {
      const inner: string[] = [];
      // Once a lazy line is taken the paragraph is still open, so the next one needs no new check.
      let lazyOpen = false;
      for (; i < n; i++) {
        const row = lines[i]!;
        if (RE_QUOTE.test(row)) { inner.push(row.replace(/^ {0,3}> ?/, '')); lazyOpen = false; }
        else if (!isBlank(row) && !interrupts(row) && (lazyOpen || endsInParagraph(inner, ctx))) { inner.push(lazy(row)); lazyOpen = true; }
        else break;
      }
      const parsed = parseBlocks(inner, ctx);
      emit({ html: `<blockquote>\n${parsed.pieces.map((piece) => `${piece.html}\n`).join('')}</blockquote>` });
      open = i >= n && parsed.open;
      continue;
    }

    const first = listMarker(line);
    if (first) {
      const items: Parsed[] = [];
      let spaced = false;
      let reachedEnd = false;
      for (;;) {
        const marker = listMarker(lines[i]!)!;
        const item: string[] = [marker.empty ? '' : lines[i]!.slice(marker.contentIndent)];
        i++;
        let lazyOpen = false;
        // An item may begin with at most one blank line.
        while (i < n && !(marker.empty && item.length === 1 && isBlank(lines[i]!))) {
          const row = lines[i]!;
          if (isBlank(row)) {
            let j = i;
            while (j < n && isBlank(lines[j]!)) j++;
            if (j >= n || indentOf(lines[j]!) < marker.contentIndent) break;
            while (i < j) { item.push(''); i++; }
            lazyOpen = false;
          } else if (indentOf(row) >= marker.contentIndent) {
            item.push(row.slice(marker.contentIndent));
            lazyOpen = false;
            i++;
          } else if (!listMarker(row) && !interrupts(row) && (lazyOpen || endsInParagraph(item, ctx))) {
            item.push(lazy(row));
            lazyOpen = true;
            i++;
          } else {
            break;
          }
        }
        const parsed = parseBlocks(item, ctx);
        items.push(parsed);
        reachedEnd = i >= n && parsed.open;
        let j = i;
        while (j < n && isBlank(lines[j]!)) j++;
        const following = j < n && indentOf(lines[j]!) < 4 ? listMarker(lines[j]!) : undefined;
        if (!following || following.ordered !== first.ordered || following.type !== first.type) break;
        if (j > i) spaced = true;
        i = j;
      }
      const tight = !spaced && !items.some((item) => item.loose);
      const body = items.map((item) => {
        let out = '<li>';
        // A GFM task list item: "[ ]" or "[x]" then a space at the start of its first paragraph becomes a checkbox.
        const task = ctx.gfm && item.pieces[0]?.para !== undefined ? /^\[([ xX])\](?=[ \t\n])/.exec(item.pieces[0].para) : null;
        if (task) {
          const box = `<input${task[1] === ' ' ? '' : ' checked=""'} disabled="" type="checkbox">`;
          const para = box + item.pieces[0]!.para!.slice(3);
          item = { ...item, pieces: [{ html: `<p>${para}</p>`, para }, ...item.pieces.slice(1)] };
        }
        for (const piece of item.pieces) {
          if (tight && piece.para !== undefined) out += piece.para;
          else out += `${out.endsWith('\n') ? '' : '\n'}${piece.html}\n`;
        }
        return `${out}</li>\n`;
      }).join('');
      const tag = first.ordered ? 'ol' : 'ul';
      emit({ html: `<${tag}${first.ordered && first.start !== 1 ? ` start="${first.start}"` : ''}>\n${body}</${tag}>` });
      open = reachedEnd;
      continue;
    }

    const reference = RE_REFERENCE.exec(line);
    if (reference) {
      const label = normalizeLabel(reference[1]!);
      const raw = reference[2]!;
      const url = decodeUrlEntities(unescapeMarkdown(raw.startsWith('<') ? raw.slice(1, -1) : raw));
      const title = reference[3] === undefined ? undefined : unescapeMarkdown(reference[3].slice(1, -1));
      if (label !== '' && !ctx.refs.has(label)) ctx.refs.set(label, { url, ...(title !== undefined ? { title } : {}) });
      i++;
      continue;
    }

    if (tableStart(lines, i, ctx)) {
      const head = splitRow(line);
      const aligns = splitRow(lines[i + 1]!).map((cell) => {
        const left = cell.startsWith(':');
        const right = cell.endsWith(':');
        return left && right ? 'center' : right ? 'right' : left ? 'left' : '';
      });
      const cellHtml = (tag: string, value: string, column: number) =>
        `<${tag}${aligns[column] ? ` align="${aligns[column]}"` : ''}>${renderInline(value, ctx).html}</${tag}>\n`;
      let html = `<table>\n<thead>\n<tr>\n${head.map((cell, column) => cellHtml('th', cell, column)).join('')}</tr>\n</thead>\n`;
      i += 2;
      const rows: string[] = [];
      while (i < n && !isBlank(lines[i]!) && !interrupts(lines[i]!)) {
        const cells = splitRow(lines[i++]!);
        rows.push(`<tr>\n${head.map((_, column) => cellHtml('td', cells[column] ?? '', column)).join('')}</tr>\n`);
      }
      if (rows.length > 0) html += `<tbody>\n${rows.join('')}</tbody>\n`;
      emit({ html: `${html}</table>` });
      continue;
    }

    // A paragraph, which may turn out to be a setext heading.
    const para: string[] = [line.trimStart()];
    let setext = 0;
    i++;
    while (i < n) {
      const row = lines[i]!;
      if (isBlank(row)) break;
      const underline = RE_SETEXT.exec(row);
      if (underline) { setext = underline[1]!.startsWith('=') ? 1 : 2; i++; break; }
      if (interrupts(row) || tableStart(lines, i, ctx)) break;
      para.push(row.trimStart());
      i++;
    }
    const content = para.join('\n').trimEnd();
    if (setext) {
      heading(setext, content);
    } else {
      const inner = renderInline(content, ctx).html;
      emit({ html: `<p>${inner}</p>`, para: inner });
      open = i >= n;
    }
  }
  ctx.budget.depth--;
  return { pieces, loose, open };
}

/** Leading tabs (and one after a list or quote marker) become spaces up to 4-column tab stops. */
function expandTabs(line: string): string {
  if (!line.includes('\t')) return line;
  let out = '';
  let i = 0;
  for (; i < line.length; i++) {
    if (line[i] === ' ') out += ' ';
    else if (line[i] === '\t') out += ' '.repeat(4 - (out.length % 4));
    else break;
  }
  out += line.slice(i);
  const marker = /^( *(?:[-+*>]|\d{1,9}[.)]))\t/.exec(out);
  return marker ? marker[1] + ' '.repeat(4 - (marker[1]!.length % 4)) + out.slice(marker[0].length) : out;
}

const MAX_INPUT = 1_000_000;

export function renderMarkdown(input: string, gfm: boolean) {
  if (input.length > MAX_INPUT) throw new ToolError(`Input is too large (over ${MAX_INPUT} characters); split the document`);
  const lines = input.replace(/\r\n?/g, '\n').replace(/\u0000/g, '�').split('\n').map(expandTabs);
  // First pass collects link reference definitions, which may come after their uses.
  const refs = new Map<string, Reference>();
  const budget = { left: 4_000_000 + 40 * lines.length, depth: 0 };
  parseBlocks(lines, { refs, links: [], headings: [], probe: true, gfm, budget });
  const ctx: Ctx = { refs, links: [], headings: [], probe: false, gfm, budget };
  const html = parseBlocks(lines, ctx).pieces.map((piece) => piece.html).join('\n');
  return { html, links: ctx.links, headings: ctx.headings, references: refs };
}

export const markdownToHtml: Engine = {
  id: 'markdown-to-html',
  params: {
    input: { type: 'text', description: 'Markdown source.', required: true },
    gfm: { type: 'boolean', description: 'Also read GitHub-style pipe tables, ~~strikethrough~~ and task lists (- [ ] to do, - [x] done, shown as ticked or empty checkboxes).', default: true },
  },
  run({ input, gfm }) {
    return { text: renderMarkdown(input, gfm).html };
  },
};

export const htmlToMarkdownEngine: Engine = {
  id: 'html-to-markdown',
  params: { input: { type: 'text', description: 'HTML markup: a fragment or a whole page.', required: true } },
  run({ input }) {
    return { text: htmlToMarkdown(input) };
  },
};

/** GitHub-style heading anchor: lower case, punctuation removed, each space a hyphen. */
export const anchorOf = (text: string) => text.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '').replace(/ /g, '-');

export const markdownToc: Engine = {
  id: 'markdown-toc',
  params: {
    input: { type: 'text', description: 'Markdown source.', required: true },
    minLevel: { type: 'number', description: 'Shallowest heading level to include (1 is #).', default: 1 },
    maxLevel: { type: 'number', description: 'Deepest heading level to include.', default: 6 },
    links: { type: 'boolean', description: 'Link each entry to its heading anchor.', default: true },
  },
  run({ input, minLevel, maxLevel, links }) {
    wholeNumber(minLevel, 'minLevel', 1, 6);
    wholeNumber(maxLevel, 'maxLevel', 1, 6);
    if (maxLevel < minLevel) throw new ToolError('"maxLevel" must be at least "minLevel"');
    // Anchors are numbered over every heading, as a renderer would, before filtering by level. As in
    // GitHub's slugger, a numbered anchor is itself taken: "Intro", "Intro", "Intro-1" give intro,
    // intro-1 and intro-1-1.
    const used = new Map<string, number>();
    const all = renderMarkdown(input, true).headings.map((heading) => {
      const base = anchorOf(heading.text);
      let anchor = base;
      while (used.has(anchor)) {
        const next = used.get(base)! + 1;
        used.set(base, next);
        anchor = `${base}-${next}`;
      }
      used.set(anchor, 0);
      return { ...heading, anchor };
    });
    const headings = all.filter((heading) => heading.level >= minLevel && heading.level <= maxLevel);
    // Each entry is nested one step under the nearest shallower heading before it, so the list stays a
    // list: a deep first heading, or a skipped level, never indents by 4 spaces (which is a code block).
    const open: number[] = [];
    const text = headings.map((heading) => {
      while (open.length && open[open.length - 1]! >= heading.level) open.pop();
      const depth = open.length;
      open.push(heading.level);
      const label = heading.text.replace(/[\\`*_[\]<>~]/g, '\\$&');
      return `${'  '.repeat(depth)}- ${links ? `[${label}](#${heading.anchor})` : label}`;
    }).join('\n');
    return { text, data: { count: headings.length, headings }, ...(headings.length === 0 && input.trim() ? { note: all.length ? `No headings between levels ${minLevel} and ${maxLevel}.` : 'No headings found: a heading is a line starting with # (or underlined with === or ---).' } : {}) };
  },
};

export const markdownLinks: Engine = {
  id: 'markdown-links',
  params: {
    input: { type: 'text', description: 'Markdown source.', required: true },
    kind: { type: 'enum', values: ['all', 'links', 'images'], description: 'all: links, autolinks and images; links: links and autolinks; images: images only.', default: 'all' },
    unique: { type: 'boolean', description: 'List each URL once.', default: false },
  },
  run({ input, kind, unique }) {
    let found = renderMarkdown(input, true).links.filter((link) => kind === 'all' || (kind === 'images') === (link.kind === 'image'));
    if (unique) {
      const seen = new Set<string>();
      found = found.filter((link) => !seen.has(link.url) && seen.add(link.url));
    }
    const none = kind === 'images' ? 'No images found.' : 'No links found.';
    return { text: found.map((link) => `${link.kind}\t${link.url}\t${link.text.replace(/\s+/g, ' ')}`).join('\n'), data: { count: found.length, links: found }, ...(found.length === 0 && input.trim() ? { note: none } : {}) };
  },
};
