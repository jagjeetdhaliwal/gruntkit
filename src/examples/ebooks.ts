import { strToU8, zipSync } from 'fflate';
import { addFixture } from './fixtures.ts';
import { rar4 } from './rar-samples.ts';
import type { Examples } from './types.ts';

// The fixtures are written by hand from the format specifications (EPUB 2 OPF
// and NCX, the Mobipocket and PalmDOC record layouts, FictionBook 2.0), not by
// this project's writers, so the readers are checked against a different
// author's layout. Outputs were opened with unzip and checked by eye.

const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const RED_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAGCAIAAABrW6giAAAAEElEQVR4nGM4oaEBRwyUcgAPShpBXFm0rAAAAABJRU5ErkJggg==';
const BLUE_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAYAAAAECAIAAAAiZtkUAAAAEUlEQVR4nGPQ0DiBhhjIFQIA1vkaQTHLHrIAAAAASUVORK5CYII=';
const at1980 = { mtime: new Date(1980, 0, 1) };

// ---- an EPUB 2 book, laid out the way older tools wrote them (OEBPS/Text, an NCX, a cover meta).
addFixture('epub', async () => {
  const page = (title: string, body: string) => strToU8(`<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd">\n<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body>${body}</body></html>`);
  return {
    name: 'lighthouse.epub', type: 'application/epub+zip',
    bytes: zipSync({
      mimetype: [strToU8('application/epub+zip'), { level: 0 }],
      'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
      'OEBPS/content.opf': strToU8(`<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="uid" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:title>The Lighthouse Keeper</dc:title>
    <dc:creator opf:role="aut">Mara Quill</dc:creator>
    <dc:language>en</dc:language>
    <dc:identifier id="uid">urn:uuid:0b7c8a52-3d1e-4f6a-9c2b-5e8d7a1f4c3b</dc:identifier>
    <dc:date>2019</dc:date>
    <meta name="cover" content="cover-img"/>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="c1" href="Text/chapter1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="Text/chapter2.xhtml" media-type="application/xhtml+xml"/>
    <item id="cover-img" href="Images/cover.png" media-type="image/png"/>
  </manifest>
  <spine toc="ncx"><itemref idref="c1"/><itemref idref="c2"/></spine>
</package>`),
      'OEBPS/toc.ncx': strToU8('<?xml version="1.0" encoding="utf-8"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap><navPoint id="n1" playOrder="1"><navLabel><text>1. The Storm</text></navLabel><content src="Text/chapter1.xhtml"/></navPoint><navPoint id="n2" playOrder="2"><navLabel><text>2. Morning</text></navLabel><content src="Text/chapter2.xhtml"/></navPoint></navMap></ncx>'),
      'OEBPS/Text/chapter1.xhtml': page('The Storm', '<h2>1. The Storm</h2><p>The wind rose at dusk.</p><p>Elsie lit the lamp&#8212;twice.</p>'),
      'OEBPS/Text/chapter2.xhtml': page('Morning', '<p>By morning the sea was glass.</p>'),
      'OEBPS/Images/cover.png': fromBase64(RED_PNG),
    }, at1980),
  };
});

// ---- Palm database files.
function pdb(name: string, type: string, records: Uint8Array[]): Uint8Array {
  const head = 78 + records.length * 8 + 2;
  const total = head + records.reduce((s, r) => s + r.length, 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  out.set(strToU8(name).subarray(0, 31), 0);
  out.set(strToU8(type), 60);
  view.setUint16(76, records.length);
  let at = head;
  records.forEach((r, i) => { view.setUint32(78 + i * 8, at); view.setUint32(82 + i * 8, i * 2); out.set(r, at); at += r.length; });
  return out;
}

// PalmDOC compression by hand: "the cat " in literals, then " t" as one byte (0xF4), then "he cat" as a
// back-reference 8 bytes back, 6 long (0x80 | 8 << 3 | 6 - 3 = 0x8043).
addFixture('palmdoc', async () => {
  const text = Uint8Array.of(...strToU8('the cat'), 0xf4, 0x80, 0x43, ...strToU8('.\n\nA second paragraph.'));
  const r0 = new Uint8Array(16);
  const v = new DataView(r0.buffer);
  v.setUint16(0, 2); v.setUint32(4, 37); v.setUint16(8, 1); v.setUint16(10, 4096);
  return { name: 'cat.pdb', type: 'application/vnd.palm', bytes: pdb('The_Cat_Story', 'TEXtREAd', [r0, text]) };
});

addFixture('mobi', async () => {
  // Text with a filepos link to the start of chapter two, written with ten digits so its length is fixed.
  const template = '<html><head><guide></guide></head><body><h1>Chapter One</h1><p>It was a <b>dark</b> night. <a filepos=XXXXXXXXXX>Skip ahead</a></p><mbp:pagebreak/><h1>Chapter Two</h1><p>A picture:</p><p><img recindex="00002"></p></body></html>';
  const target = template.indexOf('<h1>Chapter Two');
  const text = strToU8(template.replace('XXXXXXXXXX', String(target).padStart(10, '0')));
  const title = strToU8('The Dark Night');
  const exth: [number, Uint8Array][] = [[100, strToU8('Ada Writer')], [101, strToU8('Quill Press')], [524, strToU8('en')], [201, Uint8Array.of(0, 0, 0, 0)]];
  const exthLength = 12 + exth.reduce((s, [, d]) => s + 8 + d.length, 0);
  const r0 = new Uint8Array(16 + 232 + exthLength + title.length + 4);
  const v = new DataView(r0.buffer);
  v.setUint16(0, 1); v.setUint32(4, text.length); v.setUint16(8, 1); v.setUint16(10, 4096);
  r0.set(strToU8('MOBI'), 16);
  v.setUint32(20, 232); v.setUint32(24, 2); v.setUint32(28, 65001); v.setUint32(36, 6);
  v.setUint32(84, 16 + 232 + exthLength); v.setUint32(88, title.length);
  v.setUint32(108, 2); // first image record
  v.setUint32(128, 0x40); // has EXTH
  let p = 16 + 232;
  r0.set(strToU8('EXTH'), p); v.setUint32(p + 4, exthLength); v.setUint32(p + 8, exth.length);
  p += 12;
  for (const [kind, data] of exth) { v.setUint32(p, kind); v.setUint32(p + 4, 8 + data.length); r0.set(data, p + 8); p += 8 + data.length; }
  r0.set(title, p);
  const flis = strToU8('FLIS\0\0\0\x08');
  return { name: 'dark-night.mobi', type: 'application/x-mobipocket-ebook', bytes: pdb('The_Dark_Night', 'BOOKMOBI', [r0, text, fromBase64(BLUE_PNG), fromBase64(RED_PNG), flis]) };
});

addFixture('fb2', async () => ({
  name: 'tale.fb2', type: 'application/x-fictionbook+xml',
  bytes: strToU8(`<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
  <description>
    <title-info>
      <genre>fairy_tale</genre>
      <author><first-name>Ivan</first-name><last-name>Petrov</last-name></author>
      <book-title>The Clever Fox</book-title>
      <annotation><p>A short tale.</p></annotation>
      <lang>en</lang>
      <coverpage><image l:href="#cover.png"/></coverpage>
    </title-info>
  </description>
  <body>
    <section><title><p>The Den</p></title><p>The fox had a <emphasis>plan</emphasis>.<a l:href="#n1" type="note">1</a></p></section>
    <section><title><p>The Hen</p></title><p>The hen did not agree.</p><empty-line/><p>The end.</p></section>
  </body>
  <body name="notes"><section id="n1"><title><p>1</p></title><p>Foxes always do.</p></section></body>
  <binary id="cover.png" content-type="image/png">${RED_PNG}</binary>
</FictionBook>`),
}));

addFixture('cbz', async () => ({
  name: 'issue-1.cbz', type: 'application/vnd.comicbook+zip',
  bytes: zipSync({ 'issue-1/page10.png': fromBase64(BLUE_PNG), 'issue-1/page2.png': fromBase64(RED_PNG), 'issue-1/page1.png': fromBase64(RED_PNG), 'issue-1/ComicInfo.xml': strToU8('<ComicInfo/>') }, at1980),
}));

// A CBR is a RAR of pictures; this one is written in memory (stored, RAR 4), see rar-samples.ts.
addFixture('cbr', async () => ({
  name: 'issue-2.cbr', type: 'application/vnd.comicbook-rar',
  bytes: rar4([{ path: 'p10.png', bytes: fromBase64(BLUE_PNG) }, { path: 'p9.png', bytes: fromBase64(RED_PNG) }, { path: 'p1.png', bytes: fromBase64(RED_PNG) }, { path: 'credits.txt', bytes: strToU8('Thanks') }]),
}));

export const ebooksExamples: Examples = {
  'epub-to-text': [
    {
      title: 'an EPUB 2 book',
      args: { input: { fixture: 'epub' } },
      expect: { text: '"The Lighthouse Keeper" by Mara Quill: 2 chapters, 18 words\n\n1. The Storm\n\nThe wind rose at dusk.\n\nElsie lit the lamp—twice.\n\n\n2. Morning\n\nBy morning the sea was glass.', data: { title: 'The Lighthouse Keeper', authors: ['Mara Quill'], chapters: 2, words: 18 }, files: { count: 1, type: 'text/plain; charset=utf-8' } },
    },
    { title: 'not an EPUB', args: { input: { fixture: 'zip' } }, expect: { error: 'META-INF/container.xml is missing' } },
  ],
  'txt-to-epub': [
    {
      title: 'plain text with chapter lines',
      args: { input: 'Chapter 1\n\nIt began in spring.\n\nChapter 2\n\nIt ended in autumn.', title: 'Seasons', author: 'Jo Bloggs' },
      expect: { matches: '^Seasons\\.epub: "Seasons" by Jo Bloggs, 2 chapters, \\d+ bytes \\([\\d.]+ KiB\\)\\n1\\. Chapter 1\\n2\\. Chapter 2$', files: { count: 1, type: 'application/epub+zip' } },
    },
    { title: 'Markdown', args: { input: '# Notes on Tea\n\n## Green\n\nLight and grassy.\n\n## Black\n\n*Strong*.' }, expect: { contains: ['"Notes on Tea", 2 chapters', '1. Green\n2. Black'], data: { read: 'markdown' } } },
    { title: 'with a cover', args: { input: '<h1>Poems</h1><p>One<br>Two', cover: { fixture: 'png' } }, expect: { contains: ['"Poems", 1 chapter'], data: { read: 'html' } } },
  ],
  'epub-metadata-editor': [
    {
      title: 'show the details',
      args: { input: { fixture: 'epub' } },
      expect: { text: 'lighthouse.epub (no changes asked for):\ntitle: The Lighthouse Keeper\nauthor: Mara Quill\nlanguage: en\ndate: 2019\nidentifier: urn:uuid:0b7c8a52-3d1e-4f6a-9c2b-5e8d7a1f4c3b\nEPUB 2.0, 2 spine documents, 2 contents entries, cover OEBPS/Images/cover.png' },
    },
    {
      title: 'change the title and add a series',
      args: { input: { fixture: 'epub' }, title: 'The Lighthouse Keeper (2nd edition)', author: 'Mara Quill & Tom Reed', series: 'Coast Tales' },
      expect: { contains: ['updated title, author, series', 'title: The Lighthouse Keeper (2nd edition)', 'author: Mara Quill, Tom Reed', 'series: Coast Tales'], files: { count: 1, type: 'application/epub+zip' } },
    },
    { title: 'a new cover', args: { input: { fixture: 'epub' }, cover: { fixture: 'jpeg' } }, expect: { contains: ['updated cover', 'cover OEBPS/gk-cover.jpg'] } },
  ],
  'ebook-converter': [
    {
      title: 'MOBI',
      args: { input: { fixture: 'mobi' } },
      expect: { matches: '^dark-night\\.mobi \\(MOBI\\) -> dark-night\\.epub, ', contains: ['title: The Dark Night\nauthor: Ada Writer\n2 chapters, 2 pictures, with a cover'], files: { count: 1, type: 'application/epub+zip' } },
    },
    { title: 'PalmDOC with compressed text', args: { input: { fixture: 'palmdoc' } }, expect: { contains: ['cat.pdb (PalmDOC)', 'title: The Cat Story', '1 chapter, 0 pictures'] } },
    { title: 'FictionBook', args: { input: { fixture: 'fb2' } }, expect: { contains: ['tale.fb2 (FictionBook 2)', 'title: The Clever Fox\nauthor: Ivan Petrov\n3 chapters, 1 picture, with a cover'] } },
    { title: 'a text file', args: { input: { fixture: 'txt' } }, expect: { error: 'not a MOBI or FB2 e-book' } },
  ],
  'cbz-to-pdf': [
    { args: { input: { fixture: 'cbz' } }, expect: { matches: '^issue-1\\.cbz: 3 pages -> issue-1\\.pdf', data: { pages: 3, order: ['page1.png', 'page2.png', 'page10.png'] }, files: { count: 1, type: 'application/pdf' } } },
    { title: 'on A4 paper', args: { input: { fixture: 'cbz' }, pageSize: 'a4' }, expect: { data: { pages: 3 } } },
    { title: 'a CBR (RAR) comic', args: { input: { fixture: 'cbr' } }, expect: { matches: '^issue-2\\.cbr: 3 pages -> issue-2\\.pdf', data: { pages: 3, order: ['p1.png', 'p9.png', 'p10.png'] }, files: { count: 1, type: 'application/pdf', pdfPages: 3 } } },
    { title: 'not a comic', args: { input: { fixture: 'txt' } }, expect: { error: 'not a comic book archive' } },
  ],
};
