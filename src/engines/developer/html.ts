import type { Engine } from '../../registry.ts';

// A careful HTML minifier. It works on the token stream the HTML standard defines: whitespace inside
// tags, comments, and whitespace between tags that the default CSS white-space rule never draws (and,
// optionally, runs of whitespace in text). Anything unusual is copied through untouched.

const SPACE = /[\t\n\f\r ]/;
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript']);

interface Tag { end: number; name: string; text: string; closing: boolean }

/** Read a start or end tag at position `at` (which holds "<"). Returns null if the input ends first. */
function readTag(html: string, at: number): Tag | null {
  const closing = html[at + 1] === '/';
  let i = at + (closing ? 2 : 1);
  const nameStart = i;
  while (i < html.length && !SPACE.test(html[i]!) && html[i] !== '/' && html[i] !== '>') i++;
  const name = html.slice(nameStart, i);
  const attributes: string[] = [];
  let odd = false;
  let selfClosing = false;
  let lastUnquoted = false;
  for (;;) {
    const before = i;
    while (i < html.length && SPACE.test(html[i]!)) i++;
    const ch = html[i];
    if (ch === undefined) return null;
    if (ch === '>') break;
    // An attribute glued to the previous one (a="1"b) is a parse error; leave such tags alone.
    if (i === before && ch !== '/' && attributes.length > 0) odd = true;
    if (ch === '/') {
      if (html[i + 1] === '>') {
        selfClosing = true;
        i++;
        break;
      }
      odd = true;
      i++;
      continue;
    }
    const start = i;
    if (ch === '=') {
      odd = true;
      i++;
    }
    while (i < html.length && !SPACE.test(html[i]!) && !'/>='.includes(html[i]!)) i++;
    let look = i;
    while (look < html.length && SPACE.test(html[look]!)) look++;
    if (html[look] !== '=') {
      attributes.push(html.slice(start, i));
      lastUnquoted = false;
      continue;
    }
    const attributeName = html.slice(start, i);
    i = look + 1;
    while (i < html.length && SPACE.test(html[i]!)) i++;
    const quote = html[i];
    if (quote === undefined) return null;
    const valueStart = i;
    if (quote === '"' || quote === "'") {
      const close = html.indexOf(quote, i + 1);
      if (close < 0) return null;
      i = close + 1;
      lastUnquoted = false;
    } else if (quote === '>') {
      odd = true;
      lastUnquoted = false;
    } else {
      while (i < html.length && !SPACE.test(html[i]!) && html[i] !== '>') i++;
      lastUnquoted = true;
    }
    attributes.push(`${attributeName}=${html.slice(valueStart, i)}`);
  }
  const end = i + 1;
  // Tags the parser would report as malformed are copied as written.
  const text = odd || closing && (attributes.length > 0 || selfClosing)
    ? html.slice(at, end)
    : `<${closing ? '/' : ''}${name}${attributes.map((attribute) => ` ${attribute}`).join('')}${selfClosing ? (lastUnquoted ? ' /' : '/') : ''}>`;
  return { end, name: name.toLowerCase(), text, closing };
}

/** Where a raw-text element's content ends: the index of its "</name" end tag, or -1. */
function rawEnd(lower: string, from: number, name: string): number {
  const endTag = (at: number, tag: string) => lower.startsWith(tag, at) && /[\t\n\f\r />]/.test(lower[at + tag.length] ?? '');
  if (name !== 'script') {
    for (let i = lower.indexOf(`</${name}`, from); i >= 0; i = lower.indexOf(`</${name}`, i + 1)) if (endTag(i, `</${name}`)) return i;
    return -1;
  }
  // Script data has "escaped" states: after "<!--", a nested "<script" hides the next "</script>".
  let state: 'data' | 'escaped' | 'double' = 'data';
  for (let i = from; i < lower.length; i++) {
    if (lower[i] === '<') {
      if (state === 'data' && lower.startsWith('<!--', i)) {
        state = 'escaped';
        i += 1;
      } else if (state === 'escaped' && endTag(i, '<script')) {
        state = 'double';
        i += 6;
      } else if (endTag(i, '</script')) {
        if (state !== 'double') return i;
        state = 'escaped';
        i += 7;
      }
    } else if (state !== 'data' && lower.startsWith('-->', i)) {
      state = 'data';
      i += 2;
    }
  }
  return -1;
}

function commentEnd(html: string, at: number): number {
  const body = at + 4;
  if (html[body] === '>') return body + 1;
  if (html.startsWith('->', body)) return body + 2;
  const [plain, bang] = [html.indexOf('-->', body), html.indexOf('--!>', body)];
  if (plain < 0 && bang < 0) return html.length;
  return bang < 0 || (plain >= 0 && plain < bang) ? plain + 3 : bang + 4;
}

// Elements that start their own line box. Whitespace-only text between two of these (or the start or end of
// the document) is never drawn under the default white-space rule, so it can go; next to anything else,
// including unknown and custom elements (inline by default), one space is kept.
const BLOCK = new Set([
  'html', 'head', 'body', 'meta', 'link', 'base', 'title', 'address', 'article', 'aside', 'blockquote', 'caption', 'center',
  'col', 'colgroup', 'dd', 'details', 'dialog', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form',
  'frame', 'frameset', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'legend', 'li', 'listing', 'main', 'menu',
  'nav', 'ol', 'optgroup', 'option', 'p', 'pre', 'search', 'section', 'summary', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul',
]);

type Side = 'block' | 'inline';

export function minifyHtml(html: string, removeComments: boolean, collapseWhitespace: boolean): string {
  let out = '';
  let i = 0;
  let preDepth = 0;
  let inHead = false;
  // ASCII-only lowercasing keeps every index aligned with the original.
  const lower = html.replace(/[A-Z]+/g, (run) => run.toLowerCase());
  // Text is held until the next thing that is kept, so a removed comment does not split it and the
  // whitespace on either side of it is judged as one run. `seams` are where removed comments were.
  let pending = '';
  let seams: number[] = [];
  let before: Side = 'block';
  const flush = (after: Side) => {
    let piece = pending;
    if (piece !== '' && preDepth === 0) {
      // A comment on a line of its own leaves no blank line: drop the line break and indent before it.
      for (const seam of seams.reverse()) {
        const run = /[\t\n\f\r ]*$/.exec(piece.slice(0, seam))![0];
        if (run.includes('\n') && /^[\t\f\r ]*\n/.test(piece.slice(seam))) piece = piece.slice(0, seam - run.length) + piece.slice(seam);
      }
      if (collapseWhitespace) piece = piece.replace(/[\t\n\f\r ]+/g, ' ');
      if (!/[^\t\n\f\r ]/.test(piece)) piece = before === 'block' && after === 'block' ? '' : ' ';
      else if (collapseWhitespace) {
        if (before === 'block') piece = piece.replace(/^ /, '');
        if (after === 'block') piece = piece.replace(/ $/, '');
      }
    }
    out += piece;
    pending = '';
    seams = [];
  };
  const emit = (token: string, side: Side) => {
    flush(side);
    out += token;
    before = side;
  };
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) {
      pending += html.slice(i);
      break;
    }
    pending += html.slice(i, lt);
    i = lt;
    const next = html[i + 1] ?? '';
    if (html.startsWith('<!--', i)) {
      const end = commentEnd(html, i);
      const comment = html.slice(i, end);
      // Conditional comments are instructions to old Internet Explorer, not notes.
      if (!removeComments || /^<!--\[if\b|<!\[endif\]/i.test(comment)) emit(comment, 'inline');
      else seams.push(pending.length);
      i = end;
    } else if (html.startsWith('<![CDATA[', i)) {
      const close = html.indexOf(']]>', i);
      const end = close < 0 ? html.length : close + 3;
      emit(html.slice(i, end), 'inline');
      i = end;
    } else if (next === '!' || next === '?' || (next === '/' && !/[a-zA-Z]/.test(html[i + 2] ?? 'a'))) {
      // Doctypes and "bogus comments" end at the first ">".
      const close = html.indexOf('>', i);
      const end = close < 0 ? html.length : close + 1;
      emit(html.slice(i, end), lower.startsWith('<!doctype', i) ? 'block' : 'inline');
      i = end;
    } else if (/[a-zA-Z]/.test(next) || (next === '/' && /[a-zA-Z]/.test(html[i + 2] ?? ''))) {
      const tag = readTag(html, i);
      if (tag === null) {
        emit(html.slice(i), 'inline');
        i = html.length;
        break;
      }
      if (tag.name === 'body' || (tag.name === 'head' && tag.closing)) inHead = false;
      // Nothing in head is drawn, so whitespace between its children never shows.
      emit(tag.text, inHead || BLOCK.has(tag.name) ? 'block' : 'inline');
      if (tag.name === 'head' && !tag.closing) inHead = true;
      i = tag.end;
      if (tag.name === 'pre' || tag.name === 'listing') preDepth = Math.max(0, preDepth + (tag.closing ? -1 : 1));
      if (tag.closing) continue;
      if (tag.name === 'plaintext') {
        out += html.slice(i);
        i = html.length;
        break;
      }
      if (RAW_TEXT.has(tag.name)) {
        const end = rawEnd(lower, i, tag.name);
        out += html.slice(i, end < 0 ? html.length : end);
        i = end < 0 ? html.length : end;
      }
    } else {
      pending += '<';
      i++;
    }
  }
  flush('block');
  return out;
}

export const htmlMinify: Engine = {
  id: 'html-minify',
  params: {
    input: { type: 'text', description: 'HTML source.', required: true },
    removeComments: { type: 'boolean', description: 'Remove comments, except conditional comments. Turn off if scripts or a framework read comment nodes.', default: true },
    collapseWhitespace: {
      type: 'boolean', default: false,
      description: 'Also collapse each run of whitespace inside text to one space, and drop the space at the start or end of text next to a block tag (such as <p> or <li>), outside pre, textarea, script and style. Without it, only whitespace-only gaps between tags change: removed between block tags, one space elsewhere. Either way it assumes no CSS white-space of pre, pre-wrap, pre-line or break-spaces, no display: inline-block on block tags, and no xml:space="preserve".',
    },
  },
  run({ input, removeComments, collapseWhitespace }) {
    const text = minifyHtml(input, removeComments, collapseWhitespace);
    return { text, data: { bytesBefore: new TextEncoder().encode(input).length, bytesAfter: new TextEncoder().encode(text).length } };
  },
};
