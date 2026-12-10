import type { Engine } from '../../registry.ts';

// A conservative HTML minifier. It works on the token stream the HTML standard defines and only makes
// changes that cannot alter the parsed document: whitespace inside tags, and (optionally) comments and
// runs of whitespace in ordinary text. Anything unusual is copied through untouched.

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

export function minifyHtml(html: string, removeComments: boolean, collapseWhitespace: boolean): string {
  let out = '';
  let i = 0;
  let preDepth = 0;
  // ASCII-only lowercasing keeps every index aligned with the original.
  const lower = html.replace(/[A-Z]+/g, (run) => run.toLowerCase());
  // Length of `out` right after the last text chunk: if nothing was written since, a removed comment
  // was all that separated two pieces of text, and the spaces on either side of it are one run.
  let textEnd = -1;
  const text = (chunk: string) => {
    if (chunk === '') return;
    let piece = collapseWhitespace && preDepth === 0 ? chunk.replace(/[\t\n\f\r ]+/g, ' ') : chunk;
    if (collapseWhitespace && preDepth === 0 && textEnd === out.length && out.endsWith(' ') && piece.startsWith(' ')) piece = piece.slice(1);
    out += piece;
    textEnd = out.length;
  };
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) {
      text(html.slice(i));
      break;
    }
    text(html.slice(i, lt));
    i = lt;
    const next = html[i + 1] ?? '';
    if (html.startsWith('<!--', i)) {
      const end = commentEnd(html, i);
      const comment = html.slice(i, end);
      // Conditional comments are instructions to old Internet Explorer, not notes.
      if (!removeComments || /^<!--\[if\b|<!\[endif\]/i.test(comment)) out += comment;
      i = end;
    } else if (html.startsWith('<![CDATA[', i)) {
      const close = html.indexOf(']]>', i);
      const end = close < 0 ? html.length : close + 3;
      out += html.slice(i, end);
      i = end;
    } else if (next === '!' || next === '?' || (next === '/' && !/[a-zA-Z]/.test(html[i + 2] ?? 'a'))) {
      // Doctypes and "bogus comments" end at the first ">".
      const close = html.indexOf('>', i);
      const end = close < 0 ? html.length : close + 1;
      out += html.slice(i, end);
      i = end;
    } else if (/[a-zA-Z]/.test(next) || (next === '/' && /[a-zA-Z]/.test(html[i + 2] ?? ''))) {
      const tag = readTag(html, i);
      if (tag === null) {
        out += html.slice(i);
        break;
      }
      out += tag.text;
      i = tag.end;
      if (tag.name === 'pre' || tag.name === 'listing') preDepth = Math.max(0, preDepth + (tag.closing ? -1 : 1));
      if (tag.closing) continue;
      if (tag.name === 'plaintext') {
        out += html.slice(i);
        break;
      }
      if (RAW_TEXT.has(tag.name)) {
        const end = rawEnd(lower, i, tag.name);
        out += html.slice(i, end < 0 ? html.length : end);
        i = end < 0 ? html.length : end;
      }
    } else {
      text('<');
      i++;
    }
  }
  return out;
}

export const htmlMinify: Engine = {
  id: 'html-minify',
  params: {
    input: { type: 'text', description: 'HTML source.', required: true },
    removeComments: { type: 'boolean', description: 'Remove comments, except conditional comments. Turn off if scripts or a framework read comment nodes.', default: true },
    collapseWhitespace: {
      type: 'boolean', default: false,
      description: 'Also collapse each run of whitespace in text to one space (never to nothing), outside pre, textarea, script and style. Only safe when nothing else preserves whitespace: no CSS white-space of pre, pre-wrap, pre-line or break-spaces on other elements, and no xml:space="preserve".',
    },
  },
  run({ input, removeComments, collapseWhitespace }) {
    const text = minifyHtml(input, removeComments, collapseWhitespace);
    return { text, data: { bytesBefore: new TextEncoder().encode(input).length, bytesAfter: new TextEncoder().encode(text).length } };
  },
};
