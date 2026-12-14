// HTML from a document (such as the HTML Outlook encapsulated in RTF) made safe to show in a page:
// only a stated set of formatting elements and attributes is kept. Scripts, frames, forms, embedded
// objects and styles go with their content; event handlers, ids, javascript: and other unsafe URLs
// and CSS that can run code or load things go; every other element is unwrapped (its content kept).
import { decodeEntities, parseHtml, type El, type Node } from '../text/html.ts';

/** Elements kept, with the attributes kept on them (besides the common ones). */
const KEEP: Record<string, string[]> = {
  a: ['href'], abbr: [], address: [], b: [], bdi: [], bdo: [], big: [], blockquote: [], br: [], caption: [], center: [], cite: [], code: [],
  col: ['span', 'width'], colgroup: ['span', 'width'], dd: [], del: [], dfn: [], div: [], dl: [], dt: [], em: [], figcaption: [], figure: [],
  font: ['color', 'face', 'size'], h1: [], h2: [], h3: [], h4: [], h5: [], h6: [], hr: ['size', 'width', 'noshade'], i: [],
  img: ['src', 'alt', 'width', 'height', 'border', 'hspace', 'vspace'], ins: [], kbd: [], li: ['value', 'type'], mark: [],
  ol: ['start', 'type', 'reversed'], p: [], pre: [], q: [], s: [], samp: [], small: [], span: [], strike: [], strong: [], sub: [], sup: [],
  table: ['border', 'cellpadding', 'cellspacing', 'width', 'bgcolor', 'summary'], tbody: [], td: ['colspan', 'rowspan', 'width', 'height', 'bgcolor', 'nowrap'],
  tfoot: [], th: ['colspan', 'rowspan', 'width', 'height', 'bgcolor', 'nowrap', 'scope'], thead: [], tr: ['bgcolor', 'height'], tt: [], u: [], ul: ['type'], var: [], wbr: [],
};
const COMMON = ['style', 'class', 'title', 'dir', 'lang', 'align', 'valign'];
/** Elements removed together with their content. */
const DROP = new Set(['script', 'style', 'head', 'title', 'template', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'noscript', 'noembed', 'noframes',
  'svg', 'math', 'form', 'input', 'button', 'select', 'textarea', 'option', 'audio', 'video', 'source', 'track', 'canvas', 'link', 'meta', 'base', 'param', 'xml', 'xmp', 'plaintext']);
const VOID = new Set(['br', 'col', 'hr', 'img', 'wbr']);

const escapeText = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (value: string) => escapeText(value).replace(/"/g, '&quot;');

/** A link target: http, https and mailto, or a fragment. */
function safeHref(value: string): string | undefined {
  const url = value.replace(/[\u0000- \u007f]+/g, '');
  return /^(?:https?:|mailto:)/i.test(url) || url.startsWith('#') ? value.trim() : undefined;
}
/** An image source: an embedded PNG, JPEG or GIF, a message part (cid:), or http(s). */
function safeSrc(value: string): string | undefined {
  const url = value.replace(/[\u0000- \u007f]+/g, '');
  return /^(?:data:image\/(?:png|jpe?g|gif|webp);base64,|cid:|https?:)/i.test(url) ? value.trim() : undefined;
}
/** Inline CSS, unless it can run code, load something or escape the attribute. */
function safeStyle(value: string): string | undefined {
  // CSS escapes and comments could hide a keyword, so a value holding either is dropped whole.
  if (/[\\<>]|\/\*|expression\s*\(|url\s*\(|image-set\s*\(|@import|behaviou?r\s*:|-moz-binding|javascript:|vbscript:/i.test(value)) return undefined;
  return value;
}

/**
 * Make HTML safe to show: the kept elements and attributes only. With `remoteImages: false`, pictures loaded from
 * the web (which can tell a sender that an email was opened) are replaced by their alt text and counted apart.
 */
export function safeHtml(html: string, options: { remoteImages?: boolean } = {}): { html: string; removed: number; remoteImages: number } {
  let removed = 0;
  let remoteImages = 0;
  const out: string[] = [];
  const walk = (node: Node) => {
    if (typeof node === 'string') { out.push(escapeText(decodeEntities(node))); return; }
    if (DROP.has(node.name)) { removed++; return; }
    if (options.remoteImages === false && node.name === 'img' && /^\s*(?:https?:)?\/\//i.test(node.attrs.src ?? '')) {
      remoteImages++;
      if (node.attrs.alt) out.push(escapeText(`[${node.attrs.alt}]`));
      return;
    }
    const keep = Object.hasOwn(KEEP, node.name) ? KEEP[node.name]! : undefined;
    if (!keep) { node.children.forEach(walk); return; }
    let attrs = '';
    for (const [name, raw] of Object.entries(node.attrs)) {
      if (!keep.includes(name) && !COMMON.includes(name)) { if (/^on/i.test(name)) removed++; continue; }
      const value = name === 'href' ? safeHref(raw) : name === 'src' ? safeSrc(raw) : name === 'style' ? safeStyle(raw) : raw;
      if (value === undefined) { removed++; continue; }
      attrs += ` ${name}="${escapeAttr(value)}"`;
    }
    out.push(`<${node.name}${attrs}>`);
    if (VOID.has(node.name)) return;
    node.children.forEach(walk);
    out.push(`</${node.name}>`);
  };
  (parseHtml(html) as El).children.forEach(walk);
  return { html: out.join('').trim(), removed, remoteImages };
}
