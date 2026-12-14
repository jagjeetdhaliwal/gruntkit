import { ToolError } from '../../registry.ts';
import { readXml, type XmlElement, type XmlNode } from '../data/xml.ts';
import type { BookSpec, Resource } from './epub.ts';
import { decodeEntities, escapeAttr, escapeText } from './xhtml.ts';

// FictionBook 2 (.fb2): one XML file with the book's description, its body
// as nested sections, and pictures as Base64 <binary> elements.

const local = (name: string) => name.replace(/^.*:/, '');
const kids = (el: XmlElement) => el.children.filter((c): c is XmlElement => c.type === 'element');
const child = (el: XmlElement | undefined, name: string) => (el ? kids(el).find((c) => local(c.name) === name) : undefined);
const attrOf = (el: XmlElement, name: string) => el.attributes.find((a) => local(a.name) === name)?.value;
const plain = (node: XmlNode): string => (node.type === 'element' ? node.children.map(plain).join('') : node.type === 'text' ? decodeEntities(node.raw) : node.type === 'cdata' ? node.raw.slice(9, -3) : '');
const textIn = (el: XmlElement | undefined) => (el ? plain(el).replace(/\s+/g, ' ').trim() : '');

const INLINE: Record<string, string> = { emphasis: 'em', strong: 'strong', strikethrough: 's', sub: 'sub', sup: 'sup', code: 'code' };

export function readFb2(bytes: Uint8Array): BookSpec {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 200));
  const charset = /encoding\s*=\s*["']([\w-]+)["']/i.exec(head)?.[1] ?? 'utf-8';
  let source: string;
  try { source = new TextDecoder(charset).decode(bytes); } catch { source = new TextDecoder().decode(bytes); }
  const { root } = readXml(source);
  if (!root || local(root.name) !== 'FictionBook') throw new ToolError('This is not a FictionBook (.fb2) file');
  const description = child(root, 'description');
  const info = child(description, 'title-info');
  const publish = child(description, 'publish-info');
  const images = new Map<string, Resource>();
  for (const bin of kids(root).filter((c) => local(c.name) === 'binary')) {
    const id = attrOf(bin, 'id');
    const type = attrOf(bin, 'content-type') ?? 'image/jpeg';
    if (!id || !type.startsWith('image/')) continue;
    let decoded: string;
    try { decoded = atob(plain(bin).replace(/\s+/g, '')); } catch { throw new ToolError(`The FictionBook picture "${id}" (a <binary> element) is not valid Base64, so the book is damaged`); }
    const data = Uint8Array.from(decoded, (c) => c.charCodeAt(0));
    images.set(id, { path: `images/${id.replace(/[^\w.-]/g, '_')}`, type, bytes: data, id: `img-${id.replace(/[^\w-]/g, '_')}` });
  }
  const imageSrc = (el: XmlElement) => {
    const href = attrOf(el, 'href') ?? '';
    return images.get(href.replace(/^#/, ''))?.path;
  };

  const render = (node: XmlNode, depth: number): string => {
    if (node.type === 'text') return escapeText(decodeEntities(node.raw));
    if (node.type === 'cdata') return escapeText(node.raw.slice(9, -3));
    if (node.type !== 'element') return '';
    const name = local(node.name);
    const inner = () => node.children.map((c) => render(c, depth)).join('');
    const id = attrOf(node, 'id');
    const idAttr = id ? ` id="${escapeAttr(id)}"` : '';
    switch (name) {
      case 'p': return `<p${idAttr}>${inner()}</p>\n`;
      case 'empty-line': return '<p>&#160;</p>\n';
      case 'subtitle': return `<h${Math.min(6, depth + 2)} class="subtitle"${idAttr}>${inner()}</h${Math.min(6, depth + 2)}>\n`;
      case 'title': return `<h${Math.min(6, depth + 1)}${idAttr}>${kids(node).map((p) => p.children.map((c) => render(c, depth)).join('')).join('<br/>')}</h${Math.min(6, depth + 1)}>\n`;
      case 'epigraph': case 'cite': case 'annotation': return `<blockquote${idAttr}>${inner()}</blockquote>\n`;
      case 'text-author': return `<p class="author">${inner()}</p>\n`;
      case 'poem': return `<div class="poem"${idAttr}>${inner()}</div>\n`;
      case 'stanza': return `<p class="stanza">${kids(node).filter((v) => local(v.name) === 'v').map((v) => v.children.map((c) => render(c, depth)).join('')).join('<br/>')}</p>\n`;
      case 'section': return `<section${idAttr}>${node.children.map((c) => render(c, depth + 1)).join('')}</section>\n`;
      case 'image': { const src = imageSrc(node); return src ? `<img src="../${escapeAttr(src)}" alt="${escapeAttr(attrOf(node, 'alt') ?? '')}"/>` : ''; }
      case 'a': {
        const href = attrOf(node, 'href') ?? '';
        return href.startsWith('#') ? `<a href="${escapeAttr(href)}">${inner()}</a>` : /^https?:/.test(href) ? `<a href="${escapeAttr(href)}">${inner()}</a>` : inner();
      }
      case 'table': return `<table>${inner()}</table>\n`;
      case 'tr': return `<tr>${inner()}</tr>`;
      case 'td': case 'th': return `<${name}>${inner()}</${name}>`;
      default: return INLINE[name] ? `<${INLINE[name]}>${inner()}</${INLINE[name]}>` : inner();
    }
  };

  const bodies = kids(root).filter((c) => local(c.name) === 'body');
  const main = bodies.find((b) => !attrOf(b, 'name')) ?? bodies[0];
  if (!main) throw new ToolError('The FictionBook has no <body>');
  const chapters: BookSpec['chapters'] = [];
  const sections = kids(main).filter((c) => local(c.name) === 'section');
  const intro = main.children.filter((c) => !(c.type === 'element' && local(c.name) === 'section')).map((c) => render(c, 0)).join('').trim();
  if (intro) chapters.push({ title: textIn(child(main, 'title')) || textIn(child(info, 'book-title')) || 'Title', body: intro });
  for (const [i, section] of sections.entries()) {
    chapters.push({ title: textIn(child(section, 'title')) || `Chapter ${i + 1}`, body: section.children.map((c) => render(c, 1)).join('') });
  }
  // Notes bodies (footnotes) become a last chapter so their anchors resolve.
  for (const notes of bodies.filter((b) => b !== main)) {
    chapters.push({ title: textIn(child(notes, 'title')) || 'Notes', body: notes.children.map((c) => render(c, 1)).join('') });
  }
  // Links like #note1 must name the chapter file that holds the anchor.
  const anchorFile = new Map<string, string>();
  chapters.forEach((c, i) => { for (const m of c.body.matchAll(/\sid="([^"]+)"/g)) anchorFile.set(m[1]!, `ch${String(i + 1).padStart(3, '0')}.xhtml`); });
  for (const c of chapters) c.body = c.body.replace(/href="#([^"]+)"/g, (whole, id: string) => (anchorFile.has(id) ? `href="${anchorFile.get(id)}#${id}"` : whole));

  const authors = (info ? kids(info).filter((c) => local(c.name) === 'author') : []).map((a) => ['first-name', 'middle-name', 'last-name'].map((n) => textIn(child(a, n))).filter(Boolean).join(' ') || textIn(child(a, 'nickname'))).filter(Boolean);
  const sequence = info ? kids(info).find((c) => local(c.name) === 'sequence') : undefined;
  const coverImage = child(child(info, 'coverpage'), 'image');
  const coverPath = coverImage ? imageSrc(coverImage) : undefined;
  return {
    metadata: {
      title: textIn(child(info, 'book-title')) || 'Untitled',
      creators: authors,
      language: textIn(child(info, 'lang')),
      description: textIn(child(info, 'annotation')),
      date: textIn(child(info, 'date')) || textIn(child(publish, 'year')),
      publisher: textIn(child(publish, 'publisher')),
      subjects: info ? kids(info).filter((c) => local(c.name) === 'genre').map(textIn) : [],
      identifier: textIn(child(publish, 'isbn')) ? `urn:isbn:${textIn(child(publish, 'isbn'))}` : '',
      series: sequence ? attrOf(sequence, 'name') ?? '' : '',
      seriesIndex: sequence ? attrOf(sequence, 'number')?.trim() ?? '' : '',
    },
    chapters,
    resources: [...images.values()],
    coverPath,
  };
}
