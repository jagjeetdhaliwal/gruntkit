import { zipSync, type Zippable } from 'fflate';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { imagesToPdf } from '../pdf/create.ts';
import { readZipDirectory, readZipEntry } from '../files/zip.ts';
import { describeSize } from '../files/util.ts';
import { renderMarkdown } from '../text/markdown.ts';
import { decodeCsvBytes } from '../data/csv.ts';
import { htmlToText } from '../text/html.ts';
import { comicPages } from './comic.ts';
import { epubFile, readEpub, writeEpub, type BookSpec, type Epub } from './epub.ts';
import { readFb2 } from './fb2.ts';
import { readMobi } from './mobi.ts';
import { bodyOf, escapeAttr, escapeText, htmlToXhtml } from './xhtml.ts';

const stem = (name: string) => name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'book';
/** A title as a file name: only the characters file systems refuse are replaced. */
const titleFileName = (title: string) => title.replace(/[\u0000-\u001f\\/:*?"<>|]+/g, '_').replace(/[. ]+$/, '').slice(0, 80).trim() || 'book';

// Language names people type instead of a code.
const LANGUAGE_NAMES: Record<string, string> = {
  english: 'en', german: 'de', deutsch: 'de', french: 'fr', 'français': 'fr', francais: 'fr', spanish: 'es', 'español': 'es', espanol: 'es',
  italian: 'it', italiano: 'it', portuguese: 'pt', 'português': 'pt', dutch: 'nl', nederlands: 'nl', russian: 'ru', polish: 'pl', polski: 'pl',
  swedish: 'sv', danish: 'da', norwegian: 'nb', finnish: 'fi', czech: 'cs', greek: 'el', turkish: 'tr', japanese: 'ja', chinese: 'zh',
  korean: 'ko', arabic: 'ar', hebrew: 'he', hindi: 'hi', ukrainian: 'uk', hungarian: 'hu', romanian: 'ro', catalan: 'ca', latin: 'la',
};

/** A BCP 47 language tag (en, de, pt-BR, zh-Hant), or a refusal that suggests the code for a language name. */
export function languageCode(value: string): string {
  const v = value.trim();
  if (/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(v)) return v;
  const code = LANGUAGE_NAMES[v.toLowerCase()];
  throw new ToolError(`"${v}" is not a language code${code ? `; for ${v} use ${code}` : ''}. Use a code such as en, de or pt-BR`);
}

/** Pictures the book cannot hold: a local <img> whose file is not part of it. Each is replaced by its alt text. */
function dropMissingImages(html: string): { html: string; missing: string[] } {
  const missing: string[] = [];
  const out = html.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    const href = src?.[1] ?? src?.[2] ?? '';
    if (/^data:image\//i.test(href)) return tag;
    missing.push(href || '(no file named)');
    const alt = /\salt\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    const text = alt?.[1] ?? alt?.[2] ?? '';
    return text ? `<span class="missing-picture">[${text}]</span>` : '';
  });
  return { html: out, missing };
}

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
    // The contents page (the nav document, often in the spine) is not the book's text. Items outside the
    // reading order (linear="no", such as endnotes) come after the rest.
    const skipped: string[] = [];
    const ordered = [...epub.spine.filter((i) => !epub.nonLinear.has(i.path)), ...epub.spine.filter((i) => epub.nonLinear.has(i.path))];
    for (const item of ordered) {
      if (item.properties.split(/\s+/).includes('nav')) { skipped.push(item.path); continue; }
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
    const m = epub.metadata;
    const about = `${m.title ? `"${m.title}"` : file.name}${m.creators.length ? ` by ${m.creators.join(' & ')}` : ''}: ${parts.length} chapter${parts.length === 1 ? '' : 's'}, ${words.toLocaleString('en')} word${words === 1 ? '' : 's'}`
      + (skipped.length ? ' (the contents page is left out)' : '');
    return {
      text: `${about}\n\n${text}`,
      data: { title: m.title, authors: m.creators, chapters: parts.length, words, characters: text.length, skipped },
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
    title: { type: 'string', description: 'The book\'s title; empty takes the first heading (Markdown, HTML) or the file name.', default: '' },
    author: { type: 'string', description: 'Author, or several separated by " & ".', default: '' },
    language: { type: 'string', description: 'Language code, such as en, fr or pt-BR.', default: 'en' },
    cover: { type: 'file', description: 'Optional cover picture (JPEG or PNG).', accept: ['image/jpeg', 'image/png'] },
  },
  run({ input, file, format, title, author, language, cover }) {
    const source = file as FileData | undefined;
    const notes: string[] = [];
    let raw = String(input);
    if (source) {
      const decoded = decodeCsvBytes(source.bytes);
      raw = decoded.text.replace(/^\uFEFF/, '');
      if (decoded.encoding === 'windows-1252') notes.push(`${source.name} is not UTF-8, so it was read as Windows-1252 (Western European), as older Windows and Project Gutenberg texts are; check that accented letters look right.`);
    }
    if (raw.trim() === '') throw new ToolError('Give the book\'s text, or a file holding it');
    const lang = languageCode(String(language).trim() || 'en');
    const ext = source?.name.split('.').pop()?.toLowerCase() ?? '';
    const kind = format !== 'auto' ? format : ['html', 'htm', 'xhtml'].includes(ext) || /^\s*<(!doctype|html|body|h1|p|div)\b/i.test(raw) ? 'html' : ['md', 'markdown'].includes(ext) || /^#{1,3} \S/m.test(raw) ? 'markdown' : 'text';
    const rendered = dropMissingImages(kind === 'html' ? bodyOf(raw) : kind === 'markdown' ? renderMarkdown(raw, true).html : textToHtml(raw));
    const html = rendered.html;
    if (rendered.missing.length) notes.push(`${rendered.missing.length} picture${rendered.missing.length === 1 ? '' : 's'} left out (the file is not part of the book; its description is kept): ${rendered.missing.join(', ')}`);
    // In plain text every heading is a chapter line ("CHAPTER I"), never the book's title: use the file name.
    const firstHeading = kind === 'text' ? undefined : /<h[12]\b[^>]*>([\s\S]*?)<\/h[12]>/i.exec(html)?.[1];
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
    const bytes = writeEpub({ metadata: { title: bookTitle, creators, language: lang }, chapters, resources, coverPath });
    const name = `${titleFileName(bookTitle)}.epub`;
    return {
      text: [`${name}: "${bookTitle}"${creators.length ? ` by ${creators.join(' & ')}` : ''}, ${chapters.length} chapter${chapters.length === 1 ? '' : 's'}, ${describeSize(bytes.length)}`, ...chapters.map((c, i) => `${i + 1}. ${c.title}`), ...(notes.length ? ['', ...notes] : [])].join('\n'),
      data: { name, title: bookTitle, authors: creators, chapters: chapters.map((c) => c.title), read: kind, ...(rendered.missing.length ? { missingPictures: rendered.missing } : {}), ...(notes.length ? { notes } : {}) },
      files: [{ name, type: 'application/epub+zip', bytes }],
    };
  },
};

// ------------------------------------------------------------- EPUB metadata

function setDc(opf: string, name: string, values: string[]): string {
  const pattern = new RegExp(`\\s*<dc:${name}\\b[^>]*>[\\s\\S]*?</dc:${name}>|\\s*<dc:${name}\\b[^>]*/>`, 'gi');
  // EPUB 3 refines the removed elements by id (role, file-as, title-type): those entries go with them.
  const ids = [...opf.matchAll(pattern)].map((m) => /\sid\s*=\s*["']([^"']+)["']/.exec(m[0].replace(/>[\s\S]*$/, ''))?.[1]).filter((id): id is string => !!id);
  // The new elements go where the first old one was: mark that place, drop the rest.
  const MARK = '\u0000gk-dc\u0000';
  let count = 0;
  let stripped = opf.replace(pattern, () => (count++ === 0 ? MARK : ''));
  for (const id of ids) {
    const ref = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    stripped = stripped.replace(new RegExp(`\\s*<meta\\b[^>]*\\brefines\\s*=\\s*["']#${ref}["'][^>]*?(?:/>|>[\\s\\S]*?</meta>)`, 'gi'), '');
  }
  const elements = values.map((v) => `\n    <dc:${name}>${escapeText(v)}</dc:${name}>`).join('');
  if (count) return stripped.replace(MARK, () => elements);
  return elements ? stripped.replace(/(<metadata\b[^>]*>)/i, (tag) => tag + elements) : stripped;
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
    if (String(args.language).trim()) languageCode(String(args.language));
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
    input: { type: 'file', description: 'A DRM-free MOBI (.mobi, .prc, or .azw that holds MOBI) or FictionBook (.fb2, or zipped as .fb2.zip) e-book.', required: true, accept: ['.mobi', '.prc', '.azw', '.fb2', '.zip', '.pdb', 'application/x-mobipocket-ebook', 'application/x-fictionbook+xml', 'application/zip'] },
  },
  run({ input }) {
    let file = input as FileData;
    const original = file.name;
    // FictionBook is usually downloaded zipped (book.fb2.zip): read the .fb2 inside.
    if (file.bytes[0] === 0x50 && file.bytes[1] === 0x4b && file.bytes[2] === 0x03 && file.bytes[3] === 0x04) {
      let entries;
      try { entries = readZipDirectory(file.bytes); } catch { throw new ToolError(`${file.name} looks like a ZIP but is damaged or incomplete; download it again`); }
      const fb2 = entries.filter((e) => !e.directory && /\.fb2$/i.test(e.path) && !/(^|\/)(__MACOSX|\.)/.test(e.path));
      if (fb2.length === 0) throw new ToolError(entries.some((e) => e.path === 'mimetype' || e.path === 'META-INF/container.xml') ? 'This is an EPUB already; it needs no conversion' : `${file.name} is a ZIP that holds no .fb2 book`);
      if (fb2.length > 1) throw new ToolError(`${file.name} holds ${fb2.length} .fb2 books; unzip it and convert them one at a time`);
      file = { name: fb2[0]!.path.replace(/^.*\//, ''), type: 'application/x-fictionbook+xml', bytes: readZipEntry(file.bytes, fb2[0]!) };
    }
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
        `${original}${original !== file.name ? ` (${file.name} inside)` : ''} (${from}) -> ${name}, ${describeSize(bytes.length)}`,
        `title: ${m.title}`, `author: ${(m.creators ?? []).join(', ') || '(none)'}`,
        ...(m.series ? [`series: ${m.series}${m.seriesIndex ? `, book ${m.seriesIndex}` : ''}`] : []),
        `${book.chapters.length} chapter${book.chapters.length === 1 ? '' : 's'}, ${(book.resources ?? []).length} picture${(book.resources ?? []).length === 1 ? '' : 's'}${book.coverPath ? ', with a cover' : ''}`,
        ...(book.notes ?? []),
      ].join('\n'),
      data: { from, title: m.title, authors: m.creators, ...(m.series ? { series: m.series, seriesIndex: m.seriesIndex ?? '' } : {}), chapters: book.chapters.length, images: (book.resources ?? []).length, cover: !!book.coverPath },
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
    // images-to-pdf takes 0 as "automatic"; a comic always has a DPI.
    if (!(dpi >= 1 && dpi <= 4800)) throw new ToolError('"dpi" must be from 1 to 4800');
    const pages = await comicPages(file);
    const result = await imagesToPdf.run({ inputs: pages, pageSize, orientation: 'auto', margin: 0, dpi }, platform);
    const name = `${stem(file.name)}.pdf`;
    const pdf = result.files![0]!;
    // The order is worked out from the names: show it, so a misplaced page is seen before downloading.
    const paths = pages.map((p) => p.path);
    const listed = paths.length <= 12 ? paths.map((p, i) => `${i + 1}. ${p}`) : [...paths.slice(0, 5).map((p, i) => `${i + 1}. ${p}`), `... ${paths.length - 10} more ...`, ...paths.slice(-5).map((p, i) => `${paths.length - 4 + i}. ${p}`)];
    return {
      text: [`${file.name}: ${pages.length} page${pages.length === 1 ? '' : 's'} -> ${name} (${describeSize(pdf.bytes.length)})`, 'Page order:', ...listed].join('\n'),
      data: { pages: pages.length, name, order: pages.map((p) => p.name), paths },
      files: [{ ...pdf, name }],
    };
  },
};
