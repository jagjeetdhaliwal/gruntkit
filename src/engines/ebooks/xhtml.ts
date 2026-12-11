// Turns loose HTML (as old e-books and pasted pages contain) into well-formed
// XHTML that EPUB readers accept: tags are closed and nested properly, void
// elements self-close, attributes are quoted and named entities become
// characters. Scripts, styles and event handlers are dropped.

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const DROP = new Set(['script', 'style', 'iframe', 'object', 'frame', 'frameset', 'noscript', 'template', 'form', 'button', 'select', 'textarea', 'head', 'title']);
// Opening one of these closes an open <p> (HTML's implied end tags).
const CLOSES_P = new Set(['address', 'article', 'aside', 'blockquote', 'div', 'dl', 'fieldset', 'figure', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul', 'figcaption']);
const ALLOWED_ATTRS = new Set(['id', 'class', 'href', 'src', 'alt', 'title', 'lang', 'dir', 'colspan', 'rowspan', 'width', 'height', 'start', 'type', 'align', 'valign', 'border', 'cellpadding', 'cellspacing', 'style']);

const ENTITIES: Record<string, string> = {
  nbsp: ' ', copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»',
  bull: '•', middot: '·', deg: '°', euro: '€', pound: '£', yen: '¥', cent: '¢', sect: '§', para: '¶', times: '×', divide: '÷', frac12: '½', frac14: '¼', frac34: '¾',
  eacute: 'é', egrave: 'è', ecirc: 'ê', euml: 'ë', aacute: 'á', agrave: 'à', acirc: 'â', auml: 'ä', aring: 'å', atilde: 'ã', aelig: 'æ', ccedil: 'ç', iacute: 'í', igrave: 'ì',
  icirc: 'î', iuml: 'ï', ntilde: 'ñ', oacute: 'ó', ograve: 'ò', ocirc: 'ô', ouml: 'ö', otilde: 'õ', oslash: 'ø', uacute: 'ú', ugrave: 'ù', ucirc: 'û', uuml: 'ü', yacute: 'ý',
  yuml: 'ÿ', szlig: 'ß', Eacute: 'É', Egrave: 'È', Aacute: 'Á', Agrave: 'À', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', Ccedil: 'Ç', Ntilde: 'Ñ', shy: '­', thinsp: ' ',
  ensp: ' ', emsp: ' ', zwj: '‍', zwnj: '‌', iexcl: '¡', iquest: '¿', prime: '′', Prime: '″', larr: '←', rarr: '→', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);?/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '';
    }
    return ENTITIES[code] ?? whole;
  });
}

export const escapeText = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const escapeAttr = (text: string): string => escapeText(text).replace(/"/g, '&quot;');

interface El { name: string; attrs: [string, string][]; children: (El | string)[] }

/** Parse tag soup into a tree, the forgiving way browsers do (simplified). */
export function parseHtml(html: string): El {
  const root: El = { name: '#root', attrs: [], children: [] };
  const stack: El[] = [root];
  const top = () => stack[stack.length - 1]!;
  const tag = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[([\s\S]*?)\]\]>|<![^>]*>|<\?[\s\S]*?\?>|<\/?([a-zA-Z][\w:.-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/g;
  let at = 0;
  let skipUntil = '';
  for (let m = tag.exec(html); m; m = tag.exec(html)) {
    const text = html.slice(at, m.index);
    at = tag.lastIndex;
    if (skipUntil) {
      if (m[0].toLowerCase().startsWith(`</${skipUntil}`)) skipUntil = '';
      continue;
    }
    if (text) top().children.push(decodeEntities(text));
    if (m[1] !== undefined) { top().children.push(m[1]); continue; }
    const rawName = m[2];
    if (!rawName) continue; // comment, doctype, processing instruction
    const name = rawName.toLowerCase().replace(/^.*:/, (prefix) => (prefix === 'mbp:' ? 'mbp-' : ''));
    const closing = m[0][1] === '/';
    if (DROP.has(name)) { if (!closing && !m[4]) skipUntil = name; continue; }
    if (closing) {
      const index = stack.map((e) => e.name).lastIndexOf(name);
      if (index > 0) stack.length = index;
      continue;
    }
    if (CLOSES_P.has(name)) {
      const p = stack.map((e) => e.name).lastIndexOf('p');
      if (p > 0) stack.length = p;
    }
    if (name === 'li') { const li = stack.map((e) => e.name).lastIndexOf('li'); const list = Math.max(stack.map((e) => e.name).lastIndexOf('ul'), stack.map((e) => e.name).lastIndexOf('ol')); if (li > list && li > 0) stack.length = li; }
    const attrs: [string, string][] = [];
    for (const a of (m[3] ?? '').matchAll(/([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
      attrs.push([a[1]!.toLowerCase(), decodeEntities(a[2] ?? a[3] ?? a[4] ?? a[1]!)]);
    }
    const el: El = { name, attrs, children: [] };
    top().children.push(el);
    if (!VOID.has(name) && !m[4]) stack.push(el);
  }
  if (!skipUntil && at < html.length) top().children.push(decodeEntities(html.slice(at)));
  return root;
}

/** Serialise a parsed tree as XHTML. `rewrite` may change or drop attributes (return null to drop). */
export function toXhtml(node: El | string, rewrite?: (el: string, name: string, value: string) => string | null): string {
  if (typeof node === 'string') return escapeText(node);
  const inner = node.children.map((c) => toXhtml(c, rewrite)).join('');
  if (node.name === '#root' || node.name === 'html' || node.name === 'body' || node.name.startsWith('mbp-') || node.name === 'font') return inner;
  if (!/^[a-z][a-z0-9-]*$/.test(node.name)) return inner;
  const attrs = node.attrs.flatMap(([name, value]) => {
    if (name.startsWith('on')) return [];
    const kept = rewrite ? rewrite(node.name, name, value) : ALLOWED_ATTRS.has(name) ? value : null;
    if (kept === null) return [];
    if ((name === 'href' || name === 'src') && /^\s*javascript:/i.test(kept)) return [];
    return [` ${name}="${escapeAttr(kept)}"`];
  }).join('');
  if (VOID.has(node.name)) return `<${node.name}${attrs}/>`;
  return `<${node.name}${attrs}>${inner}</${node.name}>`;
}

export const htmlToXhtml = (html: string): string => toXhtml(parseHtml(html));

/** The text inside the <body> of a document, or the whole string when it has none. */
export function bodyOf(html: string): string {
  const match = /<body[^>]*>([\s\S]*?)(?:<\/body>|$)/i.exec(html);
  return match ? match[1]! : html;
}
