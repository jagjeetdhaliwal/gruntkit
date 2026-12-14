import { zipSync, type Zippable } from 'fflate';
import { ToolError } from '../../registry.ts';
import { readZipDirectory, readZipEntry, type ZipEntry } from '../files/zip.ts';
import { decodeEntities, escapeAttr, escapeText } from './xhtml.ts';

// Reading and writing EPUB 2 and 3: the container, the OPF package (metadata,
// manifest, spine), and the table of contents from nav.xhtml or toc.ncx.

export interface EpubMetadata {
  title: string;
  creators: string[];
  language: string;
  publisher: string;
  description: string;
  date: string;
  identifier: string;
  subjects: string[];
  series: string;
  /** The book's number in its series, such as "1" or "2.5". */
  seriesIndex?: string;
}

export interface ManifestItem { id: string; href: string; path: string; type: string; properties: string }

export interface Epub {
  version: string;
  opfPath: string;
  opf: string;
  metadata: EpubMetadata;
  manifest: Map<string, ManifestItem>;
  spine: ManifestItem[];
  /** Paths of spine documents marked linear="no" (covers, pop-up notes, a contents page): outside the reading order. */
  nonLinear: Set<string>;
  toc: { title: string; path: string; depth: number }[];
  coverPath?: string;
  entries: Map<string, ZipEntry>;
  bytes: Uint8Array;
}

// A CDATA section's text is literal: escape it so the tag stripping and entity decoding leave it as written.
const textOf = (xml: string) => decodeEntities(xml.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, text: string) => escapeText(text)).replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
const attr = (tag: string, name: string) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return m ? decodeEntities(m[2] ?? m[3] ?? '') : undefined;
};

/** Resolve an href against the folder of the file it appears in. */
export function resolvePath(base: string, href: string): string {
  const clean = href.split('#')[0]!.split('?')[0]!;
  let decoded = clean;
  try { decoded = decodeURIComponent(clean); } catch { /* keep as written */ }
  const parts = (base.includes('/') ? base.slice(0, base.lastIndexOf('/') + 1) : '').split('/').filter(Boolean);
  for (const part of decoded.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.' && part !== '') parts.push(part);
  }
  return parts.join('/');
}

function dcAll(opf: string, name: string): string[] {
  return [...opf.matchAll(new RegExp(`<dc:${name}\\b[^>]*>([\\s\\S]*?)</dc:${name}>`, 'gi'))].map((m) => textOf(m[1]!)).filter(Boolean);
}

export function readEpub(bytes: Uint8Array): Epub {
  let entryList: ZipEntry[];
  try { entryList = readZipDirectory(bytes); } catch { throw new ToolError('This is not an EPUB: it is not a ZIP archive'); }
  const entries = new Map(entryList.map((e) => [e.path, e]));
  const read = (path: string) => {
    const entry = entries.get(path);
    if (!entry) throw new ToolError(`The EPUB is missing ${path}`);
    return new TextDecoder().decode(readZipEntry(bytes, entry));
  };
  if (!entries.has('META-INF/container.xml')) throw new ToolError('This is not an EPUB: META-INF/container.xml is missing');
  const container = read('META-INF/container.xml');
  const rootTag = /<rootfile\b[^>]*>/i.exec(container)?.[0];
  const opfPath = rootTag ? attr(rootTag, 'full-path') : undefined;
  if (!opfPath) throw new ToolError('The EPUB\'s container.xml does not name its package file');
  const opf = read(opfPath);
  const version = attr(/<package\b[^>]*>/i.exec(opf)?.[0] ?? '', 'version') ?? '2.0';
  const manifest = new Map<string, ManifestItem>();
  for (const m of opf.matchAll(/<item\b[^>]*>/gi)) {
    const id = attr(m[0], 'id');
    const href = attr(m[0], 'href');
    if (!id || !href) continue;
    manifest.set(id, { id, href, path: resolvePath(opfPath, href), type: attr(m[0], 'media-type') ?? '', properties: attr(m[0], 'properties') ?? '' });
  }
  const itemrefs = [...opf.matchAll(/<itemref\b[^>]*>/gi)].map((m) => ({ item: manifest.get(attr(m[0], 'idref') ?? ''), linear: attr(m[0], 'linear') !== 'no' }));
  const spine = itemrefs.map((r) => r.item).filter((i): i is ManifestItem => !!i && /html|xml/.test(i.type));
  const nonLinear = new Set(itemrefs.filter((r) => r.item && !r.linear).map((r) => r.item!.path));
  const meta = (name: string) => [...opf.matchAll(/<meta\b[^>]*>/gi)].map((m) => m[0]).find((t) => attr(t, 'name') === name);
  const series = attr(meta('calibre:series') ?? '', 'content') ?? textOf(/<meta\b[^>]*property="belongs-to-collection"[^>]*>([\s\S]*?)<\/meta>/i.exec(opf)?.[1] ?? '');
  const seriesIndex = attr(meta('calibre:series_index') ?? '', 'content') ?? textOf(/<meta\b[^>]*property="group-position"[^>]*>([\s\S]*?)<\/meta>/i.exec(opf)?.[1] ?? '');
  const metadata: EpubMetadata = {
    title: dcAll(opf, 'title')[0] ?? '',
    creators: dcAll(opf, 'creator'),
    language: dcAll(opf, 'language')[0] ?? '',
    publisher: dcAll(opf, 'publisher')[0] ?? '',
    description: dcAll(opf, 'description')[0] ?? '',
    date: dcAll(opf, 'date')[0] ?? '',
    identifier: dcAll(opf, 'identifier')[0] ?? '',
    subjects: dcAll(opf, 'subject'),
    series,
    ...(seriesIndex ? { seriesIndex } : {}),
  };
  // Cover: EPUB 3 marks the image with properties="cover-image"; EPUB 2 with <meta name="cover" content="id">.
  const coverItem = [...manifest.values()].find((i) => i.properties.split(/\s+/).includes('cover-image'))
    ?? manifest.get(attr(meta('cover') ?? '', 'content') ?? '')
    ?? [...manifest.values()].find((i) => i.type.startsWith('image/') && /cover/i.test(i.id + i.href));
  const toc = readToc(manifest, read, opf);
  return { version, opfPath, opf, metadata, manifest, spine, nonLinear, toc, coverPath: coverItem?.path, entries, bytes };
}

function readToc(manifest: Map<string, ManifestItem>, read: (path: string) => string, opf: string): Epub['toc'] {
  const nav = [...manifest.values()].find((i) => i.properties.split(/\s+/).includes('nav'));
  if (nav) {
    try {
      const html = read(nav.path);
      const block = /<nav\b[^>]*epub:type\s*=\s*["'][^"']*\btoc\b[^"']*["'][^>]*>([\s\S]*?)<\/nav>/i.exec(html)?.[1] ?? /<nav\b[^>]*>([\s\S]*?)<\/nav>/i.exec(html)?.[1];
      if (block) {
        const out: Epub['toc'] = [];
        let depth = 0;
        for (const m of block.matchAll(/<(\/?)(ol)\b[^>]*>|<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
          if (m[2]) { depth += m[1] ? -1 : 1; continue; }
          const href = attr(`<a ${m[3]}>`, 'href');
          if (href) out.push({ title: textOf(m[4]!), path: resolvePath(nav.path, href) + (href.includes('#') ? href.slice(href.indexOf('#')) : ''), depth: Math.max(0, depth - 1) });
        }
        if (out.length) return out;
      }
    } catch { /* fall back to the NCX */ }
  }
  const ncxId = attr(/<spine\b[^>]*>/i.exec(opf)?.[0] ?? '', 'toc');
  const ncx = (ncxId && manifest.get(ncxId)) || [...manifest.values()].find((i) => i.type === 'application/x-dtbncx+xml');
  if (!ncx) return [];
  try {
    const xml = read(ncx.path);
    const out: Epub['toc'] = [];
    let depth = -1;
    for (const m of xml.matchAll(/<(\/?)navPoint\b[^>]*>|<navLabel>[\s\S]*?<text>([\s\S]*?)<\/text>[\s\S]*?<\/navLabel>\s*<content\b([^>]*)\/?>/gi)) {
      if (m[2] === undefined && m[3] === undefined) { depth += m[1] ? -1 : 1; continue; }
      const src = attr(`<c ${m[3]}>`, 'src');
      if (src) out.push({ title: textOf(m[2]!), path: resolvePath(ncx.path, src) + (src.includes('#') ? src.slice(src.indexOf('#')) : ''), depth: Math.max(0, depth) });
    }
    return out;
  } catch { return []; }
}

export function epubFile(epub: Epub, path: string): Uint8Array {
  const entry = epub.entries.get(path);
  if (!entry) throw new ToolError(`The EPUB is missing ${path}`);
  return readZipEntry(epub.bytes, entry);
}

// ------------------------------------------------------------------ writing

export interface Chapter { title: string; body: string }
export interface Resource { path: string; type: string; bytes: Uint8Array; id?: string }

export interface BookSpec {
  metadata: Partial<EpubMetadata> & { title: string };
  chapters: Chapter[];
  /** Images and other files, with paths relative to the OEBPS folder (such as "images/cover.jpg"). */
  resources?: Resource[];
  coverPath?: string;
  css?: string;
  /** Fixed modification time and identifier, so the same input gives the same file. */
  modified?: string;
}

const CSS = 'body { margin: 0 5%; line-height: 1.5; font-family: serif; }\nh1, h2, h3 { line-height: 1.2; text-align: left; }\np { margin: 0 0 0.6em; }\nimg { max-width: 100%; }\npre { white-space: pre-wrap; }\nblockquote { margin: 1em 2em; }\n.cover { text-align: center; }\n';

export function xhtmlPage(title: string, body: string, language: string): string {
  return `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${escapeAttr(language)}" xml:lang="${escapeAttr(language)}">\n<head>\n<meta charset="utf-8"/>\n<title>${escapeText(title)}</title>\n<link rel="stylesheet" type="text/css" href="../style.css"/>\n</head>\n<body>\n${body}\n</body>\n</html>\n`;
}

/** A simple, valid EPUB 3 (with an EPUB 2 NCX for older readers). */
export function writeEpub(spec: BookSpec): Uint8Array {
  const m = spec.metadata;
  const language = m.language || 'en';
  const id = m.identifier || `urn:uuid:${uuidFrom(`${m.title}|${(m.creators ?? []).join(',')}|${spec.chapters.length}`)}`;
  const modified = spec.modified ?? '2000-01-01T00:00:00Z';
  const files: Zippable = {};
  const at = { mtime: new Date(1980, 0, 1) };
  const enc = (text: string) => new TextEncoder().encode(text);
  files.mimetype = [enc('application/epub+zip'), { level: 0, ...at }];
  files['META-INF/container.xml'] = [enc('<?xml version="1.0" encoding="utf-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">\n<rootfiles>\n<rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>\n</rootfiles>\n</container>\n'), at];
  const manifest: string[] = [];
  const spine: string[] = [];
  const nav: string[] = [];
  const ncx: string[] = [];
  if (spec.coverPath) {
    const cover = xhtmlPage(m.title, `<div class="cover"><img src="../${escapeAttr(spec.coverPath)}" alt="${escapeAttr(m.title)}"/></div>`, language);
    files['OEBPS/text/cover.xhtml'] = [enc(cover), at];
    manifest.push('<item id="cover-page" href="text/cover.xhtml" media-type="application/xhtml+xml"/>');
    spine.push('<itemref idref="cover-page" linear="no"/>');
  }
  spec.chapters.forEach((chapter, i) => {
    const name = `ch${String(i + 1).padStart(3, '0')}.xhtml`;
    files[`OEBPS/text/${name}`] = [enc(xhtmlPage(chapter.title, chapter.body, language)), at];
    manifest.push(`<item id="ch${i + 1}" href="text/${name}" media-type="application/xhtml+xml"/>`);
    spine.push(`<itemref idref="ch${i + 1}"/>`);
    nav.push(`<li><a href="text/${name}">${escapeText(chapter.title)}</a></li>`);
    ncx.push(`<navPoint id="np${i + 1}" playOrder="${i + 1}"><navLabel><text>${escapeText(chapter.title)}</text></navLabel><content src="text/${name}"/></navPoint>`);
  });
  for (const [i, resource] of (spec.resources ?? []).entries()) {
    files[`OEBPS/${resource.path}`] = [resource.bytes, { level: resource.type.startsWith('image/') ? 0 : 6, ...at }];
    const props = resource.path === spec.coverPath ? ' properties="cover-image"' : '';
    manifest.push(`<item id="${resource.id ?? `res${i + 1}`}" href="${escapeAttr(resource.path)}" media-type="${resource.type}"${props}/>`);
  }
  files['OEBPS/style.css'] = [enc(spec.css ?? CSS), at];
  files['OEBPS/nav.xhtml'] = [enc(`<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${escapeAttr(language)}">\n<head><meta charset="utf-8"/><title>${escapeText(m.title)}</title></head>\n<body>\n<nav epub:type="toc" id="toc"><h1>Contents</h1>\n<ol>\n${nav.join('\n')}\n</ol>\n</nav>\n</body>\n</html>\n`), at];
  files['OEBPS/toc.ncx'] = [enc(`<?xml version="1.0" encoding="utf-8"?>\n<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">\n<head><meta name="dtb:uid" content="${escapeAttr(id)}"/></head>\n<docTitle><text>${escapeText(m.title)}</text></docTitle>\n<navMap>\n${ncx.join('\n')}\n</navMap>\n</ncx>\n`), at];
  const dc = [
    `<dc:identifier id="book-id">${escapeText(id)}</dc:identifier>`,
    `<dc:title>${escapeText(m.title)}</dc:title>`,
    `<dc:language>${escapeText(language)}</dc:language>`,
    ...(m.creators ?? []).map((c) => `<dc:creator>${escapeText(c)}</dc:creator>`),
    ...(m.publisher ? [`<dc:publisher>${escapeText(m.publisher)}</dc:publisher>`] : []),
    ...(m.description ? [`<dc:description>${escapeText(m.description)}</dc:description>`] : []),
    ...(m.date ? [`<dc:date>${escapeText(m.date)}</dc:date>`] : []),
    ...(m.subjects ?? []).map((s) => `<dc:subject>${escapeText(s)}</dc:subject>`),
    // The series for Calibre (most readers) and as EPUB 3 has it, with the book's number when known.
    ...(m.series ? [`<meta name="calibre:series" content="${escapeAttr(m.series)}"/>`, `<meta property="belongs-to-collection" id="series">${escapeText(m.series)}</meta>`, '<meta refines="#series" property="collection-type">series</meta>'] : []),
    ...(m.series && m.seriesIndex ? [`<meta name="calibre:series_index" content="${escapeAttr(m.seriesIndex)}"/>`, `<meta refines="#series" property="group-position">${escapeText(m.seriesIndex)}</meta>`] : []),
    `<meta property="dcterms:modified">${modified.replace(/\.\d+Z$/, 'Z')}</meta>`,
    ...(spec.coverPath ? [`<meta name="cover" content="${(spec.resources ?? []).find((r) => r.path === spec.coverPath)?.id ?? `res${(spec.resources ?? []).findIndex((r) => r.path === spec.coverPath) + 1}`}"/>`] : []),
  ];
  files['OEBPS/content.opf'] = [enc(`<?xml version="1.0" encoding="utf-8"?>\n<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id">\n<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">\n${dc.join('\n')}\n</metadata>\n<manifest>\n<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>\n<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>\n<item id="css" href="style.css" media-type="text/css"/>\n${manifest.join('\n')}\n</manifest>\n<spine toc="ncx">\n${spine.join('\n')}\n</spine>\n</package>\n`), at];
  return zipSync(files);
}

/** A stable, name-based UUID (version 5 style layout from a simple hash), so identical books get identical ids. */
function uuidFrom(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const out: number[] = [];
  for (let round = 0; round < 4; round++) {
    for (const ch of new TextEncoder().encode(`${round}:${text}`)) { h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0; h2 = Math.imul(h2 ^ ch, 0x5bd1e995) >>> 0; }
    out.push(h1, h2);
  }
  const hex = out.slice(0, 4).map((n) => n.toString(16).padStart(8, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${((parseInt(hex[16]!, 16) & 3) | 8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export const MEDIA_TYPES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', bmp: 'image/bmp' };
