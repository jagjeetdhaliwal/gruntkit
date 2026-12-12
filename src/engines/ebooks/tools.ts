import { zipSync, type Zippable } from 'fflate';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { imagesToPdf } from '../pdf/create.ts';
import { readZipDirectory, readZipEntry } from '../files/zip.ts';
import { describeSize } from '../files/util.ts';
import { renderMarkdown } from '../text/markdown.ts';
import { htmlToText } from '../text/html.ts';
import { comicPages } from './comic.ts';
import { epubFile, readEpub, writeEpub, type BookSpec, type Epub } from './epub.ts';
import { readFb2 } from './fb2.ts';
import { readMobi } from './mobi.ts';
import { bodyOf, escapeAttr, escapeText, htmlToXhtml } from './xhtml.ts';

const stem = (name: string) => name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'book';

function describeBook(epub: Epub): string[] {
  const m = epub.metadata;
  return [
    `title: ${m.title || '(none)'}`,
    `author: ${m.creators.join(', ') || '(none)'}`,
    ...(m.language ? [`language: ${m.language}`] : []),
    ...(m.publisher ? [`publisher: ${m.publisher}`] : []),
    ...(m.date ? [`date: ${m.date}`] : []),
    ...(m.identifier ? [`identifier: ${m.identifier}`] : []),
    ...(m.series ? [`series: ${m.series}`] : []),
    ...(m.subjects.length ? [`subjects: ${m.subjects.join(', ')}`] : []),
    ...(m.description ? [`description: ${m.description.length > 300 ? `${m.description.slice(0, 300)}…` : m.description}`] : []),
    `EPUB ${epub.version}, ${epub.spine.length} spine documents, ${epub.toc.length} contents entries${epub.coverPath ? `, cover ${epub.coverPath}` : ', no cover'}`,
  ];
}

// --------------------------------------------------------------- EPUB to text

// Font obfuscation (IDPF's, and Adobe's older one) is listed in encryption.xml too, but it only
// scrambles embedded fonts against copying; the text is readable. Any other algorithm is DRM.
const FONT_OBFUSCATION = new Set(['http://www.idpf.org/2008/embedding', 'http://ns.adobe.com/pdf/enc#RC']);

/** True when encryption.xml lists content encrypted with anything but font obfuscation. */
function hasDrm(epub: Epub): boolean {
  if (!epub.entries.has('META-INF/encryption.xml')) return false;
  const xml = new TextDecoder().decode(epubFile(epub, 'META-INF/encryption.xml'));
  return [...xml.matchAll(/<(?:\w+:)?EncryptedData\b[\s\S]*?<\/(?:\w+:)?EncryptedData>/g)].some((block) => {
    const algorithm = /<(?:\w+:)?EncryptionMethod\b[^>]*\bAlgorithm\s*=\s*["']([^"']*)["']/.exec(block[0])?.[1]?.trim();
    return !algorithm || !FONT_OBFUSCATION.has(algorithm);
  });
}

export const epubToText: Engine = {
  id: 'epub-to-text',
  outputsFiles: true,
  params: {
    input: { type: 'file', description: 'An EPUB e-book without DRM.', required: true, accept: ['.epub', 'application/epub+zip'] },
    headings: { type: 'boolean', description: 'Put each chapter\'s title from the table of contents above its text.', default: true },
  },
  run({ input, headings }) {
    const file = input as FileData;
    const epub = readEpub(file.bytes);
    if (hasDrm(epub)) throw new ToolError('This EPUB is DRM-protected; only DRM-free books can be read');
    const titles = new Map(epub.toc.filter((t) => !t.path.includes('#')).map((t) => [t.path, t.title]));
    const parts: string[] = [];
    let words = 0;
    for (const item of epub.spine) {
      const html = new TextDecoder().decode(epubFile(epub, item.path));
      const text = htmlToText(bodyOf(html)).replace(/\n{3,}/g, '\n\n').trim();
      if (!text) continue;
      words += text.split(/\s+/).filter(Boolean).length;
      const title = titles.get(item.path);
      parts.push(headings && title && !text.startsWith(title) ? `${title}\n\n${text}` : text);
    }
    if (parts.length === 0) throw new ToolError('This EPUB has no readable text (it may be images only)');
    const text = parts.join('\n\n\n');
    const name = `${stem(file.name)}.txt`;
    return {
      text,
      data: { title: epub.metadata.title, authors: epub.metadata.creators, chapters: parts.length, words, characters: text.length },
      files: [{ name, type: 'text/plain; charset=utf-8', bytes: new TextEncoder().encode(`${text}\n`) }],
    };
  },
};

// --------------------------------------------------------------- text to EPUB

/** Split HTML at its h1 (or h2, when there is at most one h1) headings into chapters. */
function chaptersFromHtml(html: string, fallbackTitle: string): BookSpec['chapters'] {
  const h1 = (html.match(/<h1\b/gi) ?? []).length;
  const level = h1 >= 2 ? 1 : (html.match(/<h2\b/gi) ?? []).length >= 2 ? 2 : h1 === 1 ? 1 : 0;
  if (!level) return [{ title: fallbackTitle, body: html }];
  const pattern = new RegExp(`(?=<h${level}\\b)`, 'i');
  const pieces = html.split(pattern).filter((p) => p.trim());
  // A lone book title above the first chapter joins that chapter rather than making a page of its own.
  if (pieces.length > 1 && !new RegExp(`<h${level}\\b`, 'i').test(pieces[0]!) && htmlToText(pieces[0]!.replace(/<h1\b[^>]*>[\s\S]*?<\/h1>/i, '')).trim() === '') {
    pieces.splice(0, 2, pieces[0]! + pieces[1]!);
  }
  return pieces.map((piece, i) => {
    const heading = new RegExp(`<h${level}\\b[^>]*>([\\s\\S]*?)</h${level}>`, 'i').exec(piece)?.[1];
    return { title: heading ? htmlToText(heading).trim() : i === 0 ? fallbackTitle : `Part ${i + 1}`, body: piece };
  });
}

/** Plain text: chapters start at lines like "Chapter 3", "CHAPTER III" or "Part One". */
function textToHtml(text: string): string {
  const blocks = text.replace(/\r\n?/g, '\n').split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  return blocks.map((block) => {
    if (/^(chapter|part|book|prologue|epilogue|section)\b[^\n]{0,60}$/i.test(block)) return `<h1>${escapeText(block)}</h1>`;
    return `<p>${escapeText(block).replace(/\n/g, '<br/>')}</p>`;
  }).join('\n');
}

export const textToEpub: Engine = {
  id: 'text-to-epub',
  outputsFiles: true,
  params: {
    input: { type: 'text', description: 'The book\'s text: plain text (chapters start at lines such as "Chapter 1"), Markdown (# headings) or HTML (<h1> headings). Leave empty when giving a file.', default: '' },
    file: { type: 'file', description: 'Or a .txt, .md or .html file with the text.', accept: ['.txt', '.md', '.markdown', '.html', '.htm', 'text/*'] },
    format: { type: 'enum', values: ['auto', 'text', 'markdown', 'html'], description: 'How to read the input; auto looks at the file extension and content.', default: 'auto' },
    title: { type: 'string', description: 'The book\'s title; empty takes the first heading or the file name.', default: '' },
    author: { type: 'string', description: 'Author, or several separated by " & ".', default: '' },
    language: { type: 'string', description: 'Language code, such as en, fr or pt-BR.', default: 'en' },
    cover: { type: 'file', description: 'Optional cover picture (JPEG or PNG).', accept: ['image/jpeg', 'image/png'] },
  },
  run({ input, file, format, title, author, language, cover }) {
    const source = file as FileData | undefined;
    const raw = source ? new TextDecoder().decode(source.bytes).replace(/^﻿/, '') : String(input);
    if (raw.trim() === '') throw new ToolError('Give the book\'s text, or a file holding it');
    const ext = source?.name.split('.').pop()?.toLowerCase() ?? '';
    const kind = format !== 'auto' ? format : ['html', 'htm', 'xhtml'].includes(ext) || /^\s*<(!doctype|html|body|h1|p|div)\b/i.test(raw) ? 'html' : ['md', 'markdown'].includes(ext) || /^#{1,3} \S/m.test(raw) ? 'markdown' : 'text';
    const html = kind === 'html' ? bodyOf(raw) : kind === 'markdown' ? renderMarkdown(raw, true).html : textToHtml(raw);
    const firstHeading = /<h[12]\b[^>]*>([\s\S]*?)<\/h[12]>/i.exec(html)?.[1];
    const bookTitle = String(title).trim() || (firstHeading ? htmlToText(firstHeading).trim() : '') || (source ? stem(source.name) : 'Untitled');
    const chapters = chaptersFromHtml(html, bookTitle).map((c) => ({ title: c.title, body: htmlToXhtml(c.body) }));
    const resources = [];
    let coverPath: string | undefined;
    if (cover) {
      const image = cover as FileData;
      const type = image.bytes[0] === 0x89 ? 'image/png' : image.bytes[0] === 0xff ? 'image/jpeg' : '';
      if (!type) throw new ToolError('The cover must be a JPEG or PNG picture');
      coverPath = `images/cover.${type === 'image/png' ? 'png' : 'jpg'}`;
      resources.push({ path: coverPath, type, bytes: image.bytes, id: 'cover-image' });
    }
    const creators = String(author).split(/\s+&\s+|;/).map((a) => a.trim()).filter(Boolean);
    const bytes = writeEpub({ metadata: { title: bookTitle, creators, language: String(language).trim() || 'en' }, chapters, resources, coverPath });
    const name = `${stem(bookTitle).replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80) || 'book'}.epub`;
    return {
      text: [`${name}: "${bookTitle}"${creators.length ? ` by ${creators.join(' & ')}` : ''}, ${chapters.length} chapter${chapters.length === 1 ? '' : 's'}, ${describeSize(bytes.length)}`, ...chapters.map((c, i) => `${i + 1}. ${c.title}`)].join('\n'),
      data: { name, title: bookTitle, authors: creators, chapters: chapters.map((c) => c.title), read: kind },
      files: [{ name, type: 'application/epub+zip', bytes }],
    };
  },
};

// ------------------------------------------------------------- EPUB metadata

function setDc(opf: string, name: string, values: string[]): string {
  const pattern = new RegExp(`\\s*<dc:${name}\\b[^>]*>[\\s\\S]*?</dc:${name}>|\\s*<dc:${name}\\b[^>]*/>`, 'gi');
  const first = opf.search(pattern);
  const stripped = opf.replace(pattern, '');
  const elements = values.map((v) => `\n    <dc:${name}>${escapeText(v)}</dc:${name}>`).join('');
  if (!elements) return stripped;
  if (first >= 0) return stripped.slice(0, first) + elements + stripped.slice(first);
  return stripped.replace(/(<metadata\b[^>]*>)/i, `$1${elements}`);
}

export const epubMetadata: Engine = {
  id: 'epub-metadata',
  outputsFiles: true,
  params: {
    input: { type: 'file', description: 'An EPUB e-book.', required: true, accept: ['.epub', 'application/epub+zip'] },
    title: { type: 'string', description: 'New title; empty keeps the current one.', default: '' },
    author: { type: 'string', description: 'New author(s), separated by " & "; empty keeps them.', default: '' },
    language: { type: 'string', description: 'New language code; empty keeps it.', default: '' },
    publisher: { type: 'string', description: 'New publisher; empty keeps it.', default: '' },
    description: { type: 'text', description: 'New description (blurb); empty keeps it.', default: '' },
    date: { type: 'string', description: 'New publication date, such as 2024 or 2024-05-01; empty keeps it.', default: '' },
    series: { type: 'string', description: 'Series name (Calibre\'s field, which most readers show); empty keeps it.', default: '' },
    cover: { type: 'file', description: 'A new cover picture (JPEG or PNG), replacing the old one or adding one.', accept: ['image/jpeg', 'image/png'] },
  },
  run(args) {
    const file = args.input as FileData;
    const epub = readEpub(file.bytes);
    const changes: string[] = [];
    let opf = epub.opf;
    const set = (name: string, value: string, label: string, many = false) => {
      const v = String(value).trim();
      if (!v) return;
      const values = many ? v.split(/\s+&\s+|;/).map((s) => s.trim()).filter(Boolean) : [v];
      opf = setDc(opf, name, values);
      changes.push(`${label}: ${values.join(' & ')}`);
    };
    set('title', args.title, 'title');
    set('creator', args.author, 'author', true);
    set('language', args.language, 'language');
    set('publisher', args.publisher, 'publisher');
    set('description', args.description, 'description');
    set('date', args.date, 'date');
    if (String(args.series).trim()) {
      const series = String(args.series).trim();
      opf = opf.replace(/\s*<meta\b[^>]*name="calibre:series"[^>]*\/?>/gi, '').replace(/(<\/metadata>)/i, `    <meta name="calibre:series" content="${escapeAttr(series)}"/>\n  $1`);
      changes.push(`series: ${series}`);
    }
    const replaced = new Map<string, Uint8Array>();
    if (args.cover) {
      const image = args.cover as FileData;
      const type = image.bytes[0] === 0x89 ? 'image/png' : image.bytes[0] === 0xff ? 'image/jpeg' : '';
      if (!type) throw new ToolError('The cover must be a JPEG or PNG picture');
      const opfDir = epub.opfPath.includes('/') ? epub.opfPath.slice(0, epub.opfPath.lastIndexOf('/') + 1) : '';
      const old = [...epub.manifest.values()].find((i) => i.path === epub.coverPath);
      if (old && old.type === type) replaced.set(old.path, image.bytes);
      else {
        const href = `gk-cover.${type === 'image/png' ? 'png' : 'jpg'}`;
        replaced.set(opfDir + href, image.bytes);
        if (old) opf = opf.replace(new RegExp(`(<item\\b[^>]*id="${old.id}"[^>]*?)\\s*properties="[^"]*"`), '$1');
        opf = opf.replace(/\s*<meta\b[^>]*name="cover"[^>]*\/?>/gi, '')
          .replace(/(<\/manifest>)/i, `  <item id="gk-cover" href="${href}" media-type="${type}"${epub.version.startsWith('3') ? ' properties="cover-image"' : ''}/>\n  $1`)
          .replace(/(<\/metadata>)/i, `  <meta name="cover" content="gk-cover"/>\n  $1`);
      }
      changes.push(`cover: ${image.name}`);
    }
    if (changes.length === 0) return { text: [`${file.name} (no changes asked for):`, ...describeBook(epub)].join('\n'), data: { metadata: epub.metadata, changed: false } };
    // Rebuild the archive with the mimetype first and stored, as the EPUB specification requires.
    const at = { mtime: new Date(1980, 0, 1) };
    const out: Zippable = { mimetype: [new TextEncoder().encode('application/epub+zip'), { level: 0, ...at }] };
    for (const entry of readZipDirectory(file.bytes)) {
      if (entry.path === 'mimetype' || entry.directory) continue;
      const bytes = entry.path === epub.opfPath ? new TextEncoder().encode(opf) : replaced.get(entry.path) ?? readZipEntry(file.bytes, entry);
      replaced.delete(entry.path);
      out[entry.path] = [bytes, { level: /\.(jpe?g|png|gif|webp|mp3|mp4|woff2?)$/i.test(entry.path) ? 0 : 6, ...at }];
    }
    for (const [path, bytes] of replaced) out[path] = [bytes, { level: 0, ...at }];
    const bytes = zipSync(out);
    const updated = readEpub(bytes);
    return {
      text: [`${file.name}: updated ${changes.map((c) => c.split(':')[0]).join(', ')}`, ...describeBook(updated)].join('\n'),
      data: { metadata: updated.metadata, changed: true, changes },
      files: [{ name: file.name.replace(/\.epub$/i, '') + '.epub', type: 'application/epub+zip', bytes }],
    };
  },
};

// ------------------------------------------------------------ e-book converter

export const ebookConvert: Engine = {
  id: 'ebook-convert',
  outputsFiles: true,
  params: {
    input: { type: 'file', description: 'A DRM-free MOBI (.mobi, .prc, or .azw that holds MOBI) or FictionBook (.fb2) e-book.', required: true, accept: ['.mobi', '.prc', '.azw', '.fb2', '.pdb', 'application/x-mobipocket-ebook', 'application/x-fictionbook+xml'] },
  },
  run({ input }) {
    const file = input as FileData;
    const head = new TextDecoder('latin1').decode(file.bytes.subarray(0, 400));
    let book: BookSpec & { notes?: string[] };
    let from: string;
    if (/<FictionBook\b/.test(head) || /\.fb2$/i.test(file.name)) { book = readFb2(file.bytes); from = 'FictionBook 2'; }
    else if (head.slice(60, 68) === 'BOOKMOBI' || head.slice(60, 68) === 'TEXtREAd') { book = readMobi(file.bytes); from = head.slice(60, 68) === 'BOOKMOBI' ? 'MOBI' : 'PalmDOC'; }
    else if (/\.azw3$/i.test(file.name)) throw new ToolError('This .azw3 file has no MOBI header; it may be DRM-protected or KF8-only, which is not supported');
    else throw new ToolError('This is not a MOBI or FB2 e-book. EPUB files need no conversion; PDFs are not e-books in this sense');
    if (book.chapters.length === 0) throw new ToolError('The book has no text');
    const bytes = writeEpub(book);
    const name = `${stem(file.name)}.epub`;
    const m = book.metadata;
    return {
      text: [
        `${file.name} (${from}) -> ${name}, ${describeSize(bytes.length)}`,
        `title: ${m.title}`, `author: ${(m.creators ?? []).join(', ') || '(none)'}`,
        `${book.chapters.length} chapter${book.chapters.length === 1 ? '' : 's'}, ${(book.resources ?? []).length} picture${(book.resources ?? []).length === 1 ? '' : 's'}${book.coverPath ? ', with a cover' : ''}`,
        ...(book.notes ?? []),
      ].join('\n'),
      data: { from, title: m.title, authors: m.creators, chapters: book.chapters.length, images: (book.resources ?? []).length, cover: !!book.coverPath },
      files: [{ name, type: 'application/epub+zip', bytes }],
    };
  },
};

// -------------------------------------------------------------- comics to PDF

export const cbzToPdf: Engine = {
  id: 'cbz-to-pdf',
  outputsFiles: true,
  params: {
    input: { type: 'file', description: 'A comic book archive: CBZ (ZIP), CBR (RAR 4 or 5) or CB7 (7-Zip) of page pictures.', required: true, accept: ['.cbz', '.cbr', '.cb7', '.zip', '.rar', '.7z', 'application/vnd.comicbook+zip', 'application/vnd.comicbook-rar', 'application/x-cbz', 'application/x-cbr'] },
    pageSize: { type: 'enum', values: ['fit', 'a4', 'letter', 'a5'], description: 'fit makes each page the size of its picture; a paper size scales pictures onto it.', default: 'fit' },
    dpi: { type: 'number', description: 'For fit: pixels per inch of the pictures, which sets the page size in the PDF.', default: 150 },
  },
  async run({ input, pageSize, dpi }, platform) {
    const file = input as FileData;
    const pages = await comicPages(file);
    const result = await imagesToPdf.run({ inputs: pages, pageSize, orientation: 'auto', margin: 0, dpi }, platform);
    const name = `${stem(file.name)}.pdf`;
    const pdf = result.files![0]!;
    return {
      text: `${file.name}: ${pages.length} page${pages.length === 1 ? '' : 's'} -> ${name} (${describeSize(pdf.bytes.length)})`,
      data: { pages: pages.length, name, order: pages.map((p) => p.name) },
      files: [{ ...pdf, name }],
    };
  },
};
