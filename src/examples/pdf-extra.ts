import { strToU8, zipSync } from 'fflate';
import { PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString, StandardFonts } from 'pdf-lib';
import { addFixture } from './fixtures.ts';
import type { Examples } from './types.ts';

// Fixtures and examples for the second batch of PDF tools. Expected values were worked out by hand from
// the fixtures below and checked against poppler (pdfinfo, pdftotext, pdftoppm) and Pillow run on the
// tools' output, as noted per example.

const save = (doc: PDFDocument) => doc.save({ useObjectStreams: false });
const pdfFixture = (name: string, build: (doc: PDFDocument) => Promise<void> | void) => async () => {
  const doc = await PDFDocument.create({ updateMetadata: false });
  await build(doc);
  return { name, type: 'application/pdf', bytes: await save(doc) };
};

/**
 * One Letter page reading "Highlight me please" (Helvetica 18 at 72, 700) with a highlight over "Highlight me"
 * (comment "Key point" by Ada), a sticky note "Check this", a web link, a JavaScript open action, an automatic
 * page action, a document-level script and an attached file.
 */
addFixture('pdf-annotated', pdfFixture('review.pdf', async (doc) => {
  const font = doc.embedStandardFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  page.drawText('Highlight me please', { x: 72, y: 700, size: 18, font });
  const right = 72 + font.widthOfTextAtSize('Highlight me', 18);
  const c = doc.context;
  const annot = (dict: Record<string, unknown>) => c.register(c.obj(dict as never));
  const highlight = annot({
    Type: 'Annot', Subtype: 'Highlight', Rect: [72, 695, right, 718], QuadPoints: [72, 718, right, 718, 72, 695, right, 695],
    Contents: PDFString.of('Key point'), T: PDFString.of('Ada'), M: PDFString.of('D:20260301120000Z'), C: [1, 1, 0],
  });
  const note = annot({ Type: 'Annot', Subtype: 'Text', Rect: [400, 700, 420, 720], Contents: PDFHexString.fromText('Check this'), T: PDFString.of('Alan') });
  const link = annot({ Type: 'Annot', Subtype: 'Link', Rect: [72, 600, 200, 620], Border: [0, 0, 0], A: { S: 'URI', URI: PDFString.of('https://example.com/') } });
  page.node.set(PDFName.of('Annots'), c.obj([highlight, note, link]));
  page.node.set(PDFName.of('AA'), c.obj({ O: { S: 'JavaScript', JS: PDFString.of('app.alert("opened page")') } }));
  doc.catalog.set(PDFName.of('OpenAction'), c.obj({ S: 'JavaScript', JS: PDFString.of('app.alert("hello")') }));
  const script = c.register(c.obj({ S: 'JavaScript', JS: PDFString.of('var x = 1;') }));
  doc.catalog.set(PDFName.of('Names'), c.obj({ JavaScript: c.obj({ Names: [PDFString.of('init'), script] }) }));
  await doc.attach(new TextEncoder().encode('hello\n'), 'notes.txt', { mimeType: 'text/plain' });
}));

/** Five Letter pages reading "Page 1" to "Page 5", with bookmarks Chapter One (page 2), its child Section 1.1 (page 3) and Chapter Two (page 4). */
addFixture('pdf-outlined', pdfFixture('book.pdf', (doc) => {
  const font = doc.embedStandardFont(StandardFonts.Helvetica);
  const pages = [1, 2, 3, 4, 5].map((n) => {
    const page = doc.addPage([612, 792]);
    page.drawText(`Page ${n}`, { x: 72, y: 700, size: 18, font });
    return page;
  });
  const c = doc.context;
  const root = c.register(c.obj({ Type: 'Outlines' }));
  const [one, section, two] = [c.nextRef(), c.nextRef(), c.nextRef()];
  const dest = (n: number) => c.obj([pages[n - 1]!.ref, PDFName.of('Fit')]);
  c.assign(one, c.obj({ Title: PDFString.of('Chapter One'), Parent: root, Next: two, First: section, Last: section, Count: PDFNumber.of(1), Dest: dest(2) }));
  c.assign(section, c.obj({ Title: PDFString.of('Section 1.1'), Parent: one, Dest: dest(3) }));
  c.assign(two, c.obj({ Title: PDFString.of('Chapter Two'), Parent: root, Prev: one, Dest: dest(4) }));
  const outlines = c.lookup(root) as unknown as { set(k: PDFName, v: unknown): void };
  outlines.set(PDFName.of('First'), one);
  outlines.set(PDFName.of('Last'), two);
  outlines.set(PDFName.of('Count'), PDFNumber.of(3));
  doc.catalog.set(PDFName.of('Outlines'), root);
}));

/**
 * A tagged one-page file titled "Tagged sample" in en-GB, shown with its title: a structure tree with a heading and
 * two figures, one of them with alternative text.
 */
addFixture('pdf-tagged', pdfFixture('tagged.pdf', (doc) => {
  const font = doc.embedStandardFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  page.drawText('Report', { x: 72, y: 700, size: 18, font });
  doc.setTitle('Tagged sample', { showInWindowTitleBar: true });
  doc.setLanguage('en-GB');
  const c = doc.context;
  const root = c.nextRef();
  const part = c.nextRef();
  const kids = [
    c.register(c.obj({ Type: 'StructElem', S: 'H1', P: part, Pg: page.ref })),
    c.register(c.obj({ Type: 'StructElem', S: 'Figure', P: part, Pg: page.ref })),
    c.register(c.obj({ Type: 'StructElem', S: 'Figure', P: part, Pg: page.ref, Alt: PDFString.of('A bar chart of sales') })),
  ];
  c.assign(part, c.obj({ Type: 'StructElem', S: 'Document', P: root, K: kids }));
  c.assign(root, c.obj({ Type: 'StructTreeRoot', K: part }));
  doc.catalog.set(PDFName.of('StructTreeRoot'), root);
  doc.catalog.set(PDFName.of('MarkInfo'), c.obj({ Marked: true }));
}));

/** One Letter page with text fields "name" and "course" and a checkbox "passed", all empty. */
addFixture('pdf-form-template', pdfFixture('certificate.pdf', (doc) => {
  const page = doc.addPage([612, 792]);
  const form = doc.getForm();
  form.createTextField('name').addToPage(page, { x: 72, y: 650, width: 300, height: 24 });
  form.createTextField('course').addToPage(page, { x: 72, y: 600, width: 300, height: 24 });
  form.createCheckBox('passed').addToPage(page, { x: 72, y: 550, width: 16, height: 16 });
}));

/** One Letter page: the line "Price list", then a three-column table (Item, Qty, Price) of two rows, in Helvetica 12. */
addFixture('pdf-table', pdfFixture('prices.pdf', (doc) => {
  const font = doc.embedStandardFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  page.drawText('Price list', { x: 72, y: 720, size: 12, font });
  [['Item', 'Qty', 'Price'], ['Apples', '3', '1.20'], ['Pears, ripe', '10', '0.85']].forEach((row, r) => {
    row.forEach((text, col) => page.drawText(text, { x: [72, 220, 320][col]!, y: 680 - r * 18, size: 12, font }));
  });
}));

/** One Letter page: a 24 pt heading, a 12 pt paragraph over two lines (the first ending in a hyphenated word), two bullets, a 16 pt subheading and a paragraph. */
addFixture('pdf-article', pdfFixture('article.pdf', (doc) => {
  const font = doc.embedStandardFont(StandardFonts.Helvetica);
  const bold = doc.embedStandardFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([612, 792]);
  const lines: [string, number, number, typeof font][] = [
    ['Annual Report', 24, 720, bold],
    ['Sales rose in every region this year, with the north lead-', 12, 690, font],
    ['ing the way.', 12, 675, font],
    ['• Revenue up 12%', 12, 645, font],
    ['• Costs down 3%', 12, 630, font],
    ['Outlook', 16, 600, bold],
    ['Next year looks steady.', 12, 580, font],
  ];
  for (const [text, size, y, f] of lines) page.drawText(text, { x: 72, y, size, font: f });
}));

// OpenDocument files, written by hand.
const ODF_NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink"';
const odf = (name: string, mime: string, content: string) => async () => ({
  name, type: mime,
  bytes: zipSync({ mimetype: [strToU8(mime), { level: 0 }], 'content.xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?><office:document-content ${ODF_NS}>${content}</office:document-content>`) }, { mtime: new Date(1980, 0, 1) }),
});
addFixture('odt', odf('letter.odt', 'application/vnd.oasis.opendocument.text',
  '<office:automatic-styles><style:style style:name="B" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style>'
  + '<text:list-style style:name="L1"><text:list-level-style-number text:level="1"/></text:list-style></office:automatic-styles>'
  + '<office:body><office:text><text:h text:outline-level="1">Meeting notes</text:h><text:p>We agreed on a <text:span text:style-name="B">new plan</text:span>.<text:note text:note-class="footnote"><text:note-citation>1</text:note-citation><text:note-body><text:p>See the minutes.</text:p></text:note-body></text:note></text:p>'
  + '<text:list text:style-name="L1"><text:list-item><text:p>Book the room</text:p></text:list-item><text:list-item><text:p>Send invites</text:p></text:list-item></text:list>'
  + '<table:table table:name="T"><table:table-row><table:table-cell><text:p>Owner</text:p></table:table-cell><table:table-cell><text:p>Ada</text:p></table:table-cell></table:table-row></table:table>'
  + '</office:text></office:body>'));
addFixture('ods', odf('budget.ods', 'application/vnd.oasis.opendocument.spreadsheet',
  '<office:body><office:spreadsheet><table:table table:name="Budget">'
  + '<table:table-row><table:table-cell office:value-type="string"><text:p>Item</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>Cost</text:p></table:table-cell></table:table-row>'
  + '<table:table-row><table:table-cell office:value-type="string"><text:p>Rent</text:p></table:table-cell><table:table-cell office:value-type="currency" office:value="1234.5"><text:p>£1,234.50</text:p></table:table-cell><table:table-cell table:number-columns-repeated="1020"/></table:table-row>'
  + '<table:table-row table:number-rows-repeated="1048574"><table:table-cell table:number-columns-repeated="1024"/></table:table-row>'
  + '</table:table><table:table table:name="Notes"><table:table-row><table:table-cell office:value-type="string"><text:p>Paid monthly</text:p></table:table-cell></table:table-row></table:table>'
  + '</office:spreadsheet></office:body>'));

// A one-page XPS document (816 x 1056 units of 1/96 inch, which is US Letter): a blue rectangle, a line of text,
// and a second line moved down 100 units by its canvas, with per-character advances.
const XPS = 'http://schemas.microsoft.com/xps/2005/06';
addFixture('xps', async () => ({
  name: 'printout.xps', type: 'application/vnd.ms-xpsdocument',
  bytes: zipSync({
    '_rels/.rels': strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="R0" Type="http://schemas.microsoft.com/xps/2005/06/fixedrepresentation" Target="/FixedDocSeq.fdseq"/></Relationships>`),
    'FixedDocSeq.fdseq': strToU8(`<FixedDocumentSequence xmlns="${XPS}"><DocumentReference Source="/Documents/1/FixedDoc.fdoc"/></FixedDocumentSequence>`),
    'Documents/1/FixedDoc.fdoc': strToU8(`<FixedDocument xmlns="${XPS}"><PageContent Source="Pages/1.fpage"/></FixedDocument>`),
    'Documents/1/Pages/1.fpage': strToU8(`<FixedPage xmlns="${XPS}" Width="816" Height="1056" xml:lang="en-GB">`
      + '<Path Data="F1 M 96,96 L 400,96 400,200 96,200 Z" Fill="#FF3366CC"/>'
      + '<Path Data="M 500,96 A 50,50 0 1 1 500,196 A 50,50 0 1 1 500,96 Z" Stroke="#FFCC0000" StrokeThickness="4"/>'
      + '<Glyphs OriginX="96" OriginY="300" FontRenderingEmSize="24" FontUri="/Resources/a.odttf" UnicodeString="Hello XPS" Fill="#FF000000"/>'
      + '<Canvas RenderTransform="1,0,0,1,0,100"><Glyphs OriginX="96" OriginY="300" FontRenderingEmSize="16" FontUri="/Resources/a.odttf" UnicodeString="Moved down" Indices=",83.3;,55.6;,50;,55.6;,55.6;,27.8;,55.6;,55.6;,72.2;,55.6" Fill="#FF333333"/></Canvas>'
      + '</FixedPage>'),
  }, { mtime: new Date(1980, 0, 1) }),
}));

const PDF = { fixture: 'pdf' };
const ONE_PDF = { count: 1, type: 'application/pdf' };

const ANNOTATED = { fixture: 'pdf-annotated' };

export const pdfExtraExamples: Examples = {
  // ---------------------------------------------------------------- organising pages
  'pdf-split-in-half': [
    { title: 'cut every page down the middle', args: { input: PDF }, expect: { data: { pages: 6, sourcePages: 3, cut: [1, 2, 3] }, files: { ...ONE_PDF, pdfPages: 6, pdfText: ['Page one'] } }, source: 'pdfinfo -box: crop boxes 0 0 306 792 and 306 0 612 792' },
    { title: 'keep a cover whole; a rotated page is cut as displayed', args: { input: { fixture: 'pdf-mixed' }, pages: '2' }, expect: { data: { pages: 3, cut: [2] }, files: { pdfPages: 3 } }, source: 'pdfinfo -box: page 2 crop 0 0 612 396, page 3 crop 0 396 612 792, both /Rotate 90' },
    { title: 'cut position out of range', args: { input: PDF, split: 99 }, expect: { error: '"split"' } },
  ],
  'pdf-split-by-bookmarks': [
    { args: { input: { fixture: 'pdf-outlined' } }, expect: {
      contains: ['Split 5 pages into 3 files:', '"Front matter", page 1', '"Chapter One", pages 2-3', '"Chapter Two", pages 4-5'],
      data: { sourcePages: 5, parts: [{ file: 'book-1-front-matter.pdf', from: 1, to: 1 }, { file: 'book-2-chapter-one.pdf', title: 'Chapter One', from: 2, to: 3 }, { file: 'book-3-chapter-two.pdf', title: 'Chapter Two', from: 4, to: 5 }] },
      files: { count: 3, type: 'application/pdf' } } },
    { title: 'level 2 splits at the section too', args: { input: { fixture: 'pdf-outlined' }, level: 2 }, expect: { data: { parts: [{ from: 1, to: 1 }, { title: 'Chapter One', from: 2, to: 2 }, { title: 'Section 1.1', from: 3, to: 3 }, { title: 'Chapter Two', from: 4, to: 5 }] }, files: { count: 4 } } },
    { title: 'a file without bookmarks', args: { input: PDF }, expect: { error: 'has no bookmarks' } },
  ],
  'pdf-add-blank-pages': [
    { title: 'before page 1, after page 2, then pad to a multiple of 4', args: { input: PDF, after: '0,2', padTo: 4 }, expect: { contains: ['sample-blanks.pdf (8 pages, ', 'Inserted 2 blank pages and 3 at the end to reach a multiple of 4; 3 pages became 8.'], data: { pages: 8, inserted: 2, padded: 3 }, files: { ...ONE_PDF, pdfPages: 8, pdfText: ['Page one', 'Page three'] } } },
    { title: 'two blanks after every page', args: { input: PDF, after: '1-', count: 2 }, expect: { data: { pages: 9, inserted: 6, padded: 0 } } },
    { title: 'nothing to insert', args: { input: PDF }, expect: { error: 'Nothing to insert' } },
  ],

  // ---------------------------------------------------------------- stamps and edits
  'pdf-overlay': [
    { title: 'letterhead under every page', args: { input: PDF, background: { fixture: 'pdf-b' } }, expect: { contains: ['Placed other.pdf under 3 pages (its page 1).'], data: { applied: [1, 2, 3], backgroundPagesUsed: [1] }, files: { ...ONE_PDF, pdfPages: 3, pdfText: ['Page two', 'Other page'] } }, source: 'pdftotext and pdftoppm on the output' },
    { title: 'its pages in turn, over two pages', args: { input: PDF, background: { fixture: 'pdf-mixed' }, use: 'cycle', layer: 'over', pages: '2-3' }, expect: { data: { applied: [2, 3], backgroundPagesUsed: [1, 2] }, files: { pdfText: ['A4 page', 'Turned page'] } } },
    { title: 'a continuation page is needed', args: { input: PDF, background: { fixture: 'pdf-b' }, use: 'first-then-second' }, expect: { error: 'needs two' } },
  ],
  'pdf-add-qr': [
    { args: { input: { fixture: 'pdf-mixed' }, text: 'https://example.com/doc?p={n}', caption: 'Page {n} of {total}' }, expect: { contains: ['QR code on 2 pages: "https://example.com/doc?p=1"'], data: { stamped: [1, 2], first: 'https://example.com/doc?p=1', versions: [3] }, files: { ...ONE_PDF, pdfPages: 2, pdfText: ['Page 2 of 2'] } }, source: 'rendered with pdftoppm at 150 DPI and read back with qr-scanner: "https://example.com/doc?p=1", version 3, level M' },
    { title: 'too big for the page', args: { input: PDF, text: 'x', size: 600 }, expect: { error: 'does not fit' } },
    { title: 'empty text', args: { input: PDF, text: '' }, expect: { error: '"text" is empty' } },
  ],
  'pdf-bookmarks': [
    { title: 'write bookmarks', args: { input: PDF, bookmarks: 'Introduction | 1\n  Background | 2\nResults | 3' }, expect: { contains: ['sample-bookmarks.pdf (3 pages, ', '3 bookmarks written:\nIntroduction | 1\n  Background | 2\nResults | 3'], data: { bookmarks: [{ title: 'Introduction', page: 1, level: 1 }, { title: 'Background', page: 2, level: 2 }, { title: 'Results', page: 3, level: 1 }], replaced: 0 }, files: { ...ONE_PDF, pdfPages: 3 } } },
    { title: 'list the bookmarks a file has', args: { input: { fixture: 'pdf-outlined' } }, expect: { text: 'Chapter One | 2\n  Section 1.1 | 3\nChapter Two | 4' } },
    { title: 'page outside the document', args: { input: PDF, bookmarks: 'End | 9' }, expect: { error: 'page 9 is outside' } },
  ],
  'pdf-metadata-editor': [
    { args: { input: PDF, title: 'Quarterly report', author: 'Ada', keywords: 'sales, 2026', language: 'en-GB', remove: 'producer,dates' }, expect: {
      contains: ['Set: title, author, keywords, language', 'Removed: producer, creationDate, modificationDate', '  title: Quarterly report'],
      data: { changed: ['title', 'author', 'keywords', 'language'], removed: ['producer', 'creationDate', 'modificationDate'], metadata: { title: 'Quarterly report', author: 'Ada', keywords: 'sales, 2026', language: 'en-GB' } },
      files: { ...ONE_PDF, pdfPages: 3 } }, source: 'pdfinfo: Title, Author, Keywords set; no Producer, CreationDate or ModDate' },
    { title: 'nothing to change', args: { input: PDF }, expect: { error: 'Nothing to change' } },
    { title: 'not a language tag', args: { input: PDF, language: 'English!' }, expect: { error: 'language tag' } },
  ],
  'pdf-mail-merge': [
    { title: 'one PDF, a page per row', args: { template: { fixture: 'pdf-form-template' }, data: 'name,course,passed,note\nAda Lovelace,Maths,yes,x\nAlan Turing,Logic,no,y\n' }, expect: {
      contains: ['Filled 3 fields (name, course, passed) for 2 rows', 'Columns with no matching field, ignored: note'],
      data: { pages: 2, rows: 2, fields: ['name', 'course', 'passed'], unusedColumns: ['note'] },
      files: { ...ONE_PDF, pdfPages: 2, pdfText: ['Ada Lovelace', 'Alan Turing', 'Logic'] } }, source: 'pdftotext on the output' },
    { title: 'a file per row, named from a column', args: { template: { fixture: 'pdf-form-template' }, data: 'name,course\nAda,Maths\nAlan,Logic\n', output: 'separate', fileName: 'certificate-{name}' }, expect: { data: { files: ['certificate-Ada.pdf', 'certificate-Alan.pdf'] }, files: { count: 2, type: 'application/pdf', pdfPages: 1 } } },
    { title: 'a checkbox needs yes or no', args: { template: { fixture: 'pdf-form-template' }, data: 'name,passed\nAda,maybe\n' }, expect: { error: 'Row 2, field "passed"' } },
    { title: 'no column matches a field', args: { template: { fixture: 'pdf-form-template' }, data: 'first,last\nAda,Lovelace\n' }, expect: { error: 'No CSV column matches' } },
  ],

  // ---------------------------------------------------------------- layout
  'pdf-poster-print': [
    { title: 'a Letter page at 200% over A4', args: { input: PDF, scale: 200 }, expect: { contains: ['Page 1: 2 x 3 sheets (6), printed 431.8 x 558.8 mm at 200%'], data: { pages: 6, posters: [{ page: 1, columns: 2, rows: 3, sheets: 6, widthMm: 431.8, heightMm: 558.8, scale: 200 }] }, files: { ...ONE_PDF, pdfPages: 6 } }, source: '215.9 x 279.4 mm x 2; landscape A4 printable 281 x 194 mm, 10 mm overlap: ceil(421.8/271) = 2, ceil(548.8/184) = 3' },
    { title: 'exactly three sheets wide', args: { input: PDF, across: 3, orientation: 'portrait', margin: 0, overlap: 0 }, expect: { data: { posters: [{ columns: 3, rows: 3, widthMm: 630, scale: 291.8 }] } }, source: '3 x 210 mm = 630 mm; 630/215.9 = 2.918' },
    { title: 'too many sheets', args: { input: PDF, scale: 2000 }, expect: { error: 'the limit is 400' } },
  ],
  'pdf-invert-colors': [
    { args: { input: PDF, pages: '1' }, expect: { contains: ['Inverted the colours of 1 page; text stays selectable.'], data: { inverted: [1] }, files: { ...ONE_PDF, pdfPages: 3, pdfText: ['Page one'] } }, source: 'pdftoppm and pdf.js both render page 1 black (0, 0, 0) with white text' },
  ],

  // ---------------------------------------------------------------- reading
  'pdf-reading-time': [
    { args: { input: PDF }, expect: { text: 'reading: 2 s (6 words at 200 wpm)\nspeaking: 3 s (at 130 wpm)\npages: 3', data: { words: 6, readingSeconds: 2, speakingSeconds: 3 } }, source: 'ceil(6/200 x 60) = 2, ceil(6/130 x 60) = 3' },
    { title: 'a slower reader', args: { input: PDF, wordsPerMinute: 3 }, expect: { contains: ['reading: 2 min 0 s (6 words at 3 wpm)'] } },
  ],
  'pdf-extract-annotations': [
    { title: 'Markdown notes', args: { input: ANNOTATED }, expect: {
      text: '# Annotations in review.pdf\n\n## Page 1\n\n- **Highlight** "Highlight me" - Key point (Ada, 2026-03-01T12:00:00Z)\n- **Text** Check this (Alan)',
      data: { file: 'review-annotations.md', count: 2, byType: { Highlight: 1, Text: 1 } }, files: { count: 1, type: 'text/markdown' } } },
    { title: 'CSV', args: { input: ANNOTATED, format: 'csv' }, expect: { text: 'page,type,text,comment,author,date,color\n1,Highlight,Highlight me,Key point,Ada,2026-03-01T12:00:00Z,#ffff00\n1,Text,,Check this,Alan,,', files: { count: 1, type: 'text/csv' } } },
  ],
  'pdf-form-data-export': [
    { title: 'two forms, one row each', args: { inputs: [{ fixture: 'pdf-form' }, { fixture: 'pdf-form-template' }] }, expect: { text: 'file,name,course,passed\nform.pdf,Ada,,\ncertificate.pdf,,,false', data: { files: 2, fields: [{ name: 'name', type: 'text' }, { name: 'course', type: 'text' }, { name: 'passed', type: 'checkbox' }] }, files: { count: 1, type: 'text/csv' } } },
    { title: 'JSON', args: { inputs: [{ fixture: 'pdf-form' }], format: 'json' }, expect: { data: { records: [{ file: 'form.pdf', fields: { name: 'Ada' } }] }, files: { count: 1, type: 'application/json', contains: ['"name": "Ada"'] } } },
    { title: 'no form fields', args: { inputs: [PDF] }, expect: { error: 'has no fillable form fields' } },
  ],
  'pdf-accessibility-check': [
    { args: { input: ANNOTATED }, expect: {
      contains: ['review.pdf: 3 failed, 4 warnings, 1 passed', 'FAIL Tagged PDF', 'FAIL Document language', 'PASS Real text', 'WARN Fonts embedded: not embedded: Helvetica', 'WARN Link descriptions: 1 of 1 link has no description'],
      data: { fail: 3, warn: 4, pass: 1, info: 2 } } },
    { title: 'a tagged file with a figure missing its alternative text', args: { input: { fixture: 'pdf-tagged' } }, expect: {
      contains: ['PASS Tagged PDF', 'PASS Document language: set to "en-GB"', 'PASS Document title: "Tagged sample"', 'FAIL Alternative text for figures: 1 of 2 figures has no alternative text (page 1)', 'PASS Headings: 1 heading tag'] } },
  ],

  // ---------------------------------------------------------------- page sanitising
  'pdf-remove-annotations': [
    { args: { input: ANNOTATED }, expect: { contains: ['Removed 1 highlight, 1 sticky note; kept 1 link.'], data: { removed: 2, byType: { Highlight: 1, Text: 1 }, kept: 1 }, files: { ...ONE_PDF, pdfPages: 1, pdfText: ['Highlight me please'] } } },
    { title: 'links too', args: { input: ANNOTATED, keepLinks: false }, expect: { data: { removed: 3, byType: { Highlight: 1, Link: 1, Text: 1 }, kept: 0 } } },
  ],
  'pdf-sanitize': [
    { args: { input: ANNOTATED }, expect: {
      contains: ['Removed 5 items:\n  attached files: 1 (notes.txt)\n  automatic action: 1\n  JavaScript: 2\n  web link: 1'],
      data: { removed: 5, items: { JavaScript: 2, 'web link': 1, 'automatic action': 1, 'attached files': 1 }, attachedFiles: ['notes.txt'] }, files: { ...ONE_PDF, pdfPages: 1, pdfText: ['Highlight me please'] } }, source: 'pdfdetach -list on the input: 1 embedded file, notes.txt (listed in both /EmbeddedFiles and /AF); on the output: 0 embedded files; pdfinfo: JavaScript no' },
    { title: 'keep web links and attachments', args: { input: ANNOTATED, removeLinks: false, removeAttachments: false }, expect: { data: { removed: 3, items: { JavaScript: 2, 'automatic action': 1 } } } },
    { title: 'a clean file is only re-saved', args: { input: PDF }, expect: { contains: ['Found no JavaScript'], data: { removed: 0 } } },
  ],

  // ---------------------------------------------------------------- rendering
  'pdf-to-cbz': [
    { args: { input: PDF, dpi: 36 }, expect: { contains: ['sample.cbz (', 'holds 3 pages of sample.pdf rendered at 36 DPI:', 'sample-p1.jpg (page 1, 306 x 396 pixels,'], data: { archive: 'sample.cbz', format: 'jpeg' }, files: { count: 1, type: 'application/vnd.comicbook+zip' } }, source: 'unzip -l: sample-p1.jpg, sample-p2.jpg, sample-p3.jpg' },
  ],
  'pdf-to-tiff': [
    { title: 'multi-page colour TIFF', args: { input: PDF, dpi: 50 }, expect: { contains: ['3 pages of sample.pdf as colour TIFF at 50 DPI (LZW):', '  sample.tif ('], data: { pages: [{ page: 1, width: 425, height: 550 }, { page: 2, width: 425, height: 550 }, { page: 3, width: 425, height: 550 }], color: 'rgb', compression: 'lzw' }, files: { count: 1, type: 'image/tiff' } }, source: 'tiffinfo: 3 directories, 425 x 550, LZW, 50 pixels/inch; Pillow decodes the same pixels as the uncompressed file' },
    { title: 'black and white, one file per page', args: { input: { fixture: 'pdf-mixed' }, dpi: 40, color: 'bw', multipage: false }, expect: { data: { pages: [{ page: 1, width: 331, height: 468 }, { page: 2, width: 440, height: 340 }], files: [{ name: 'mixed-p1.tif' }, { name: 'mixed-p2.tif' }] }, files: { count: 2, type: 'image/tiff' } } },
  ],
  'pdf-to-long-image': [
    { args: { input: { fixture: 'pdf-mixed' }, dpi: 36 }, expect: { contains: ['mixed-long.png: 2 pages stacked, 396 x 743 pixels'], data: { width: 396, height: 743 }, files: { count: 1, type: 'image/png', image: { width: 396, height: 743 } } }, source: 'A4 298 x 421 px and the turned Letter page 396 x 306 px at 36 DPI; 421 + 16 + 306 = 743' },
  ],
  'pdf-visual-compare': [
    { args: { inputs: [PDF, { fixture: 'pdf-b' }] }, expect: { contains: ['3 of 3 pages look different (3 in sample.pdf, 1 in other.pdf):', '  page 2: only in the original'], data: { identical: false, pagesBefore: 3, pagesAfter: 1, pages: [{ page: 1, status: 'changed', sizeChanged: false }, { page: 2, status: 'removed' }, { page: 3, status: 'removed' }] }, files: { count: 3, type: 'image/png', image: { width: 612, height: 792 } } } },
    { title: 'identical files', args: { inputs: [PDF, PDF] }, expect: { text: 'The pages look the same: all 3 pages match at 72 DPI (tolerance 48)', data: { identical: true }, files: { count: 0 } } },
  ],

  // ---------------------------------------------------------------- text structure
  'pdf-to-markdown': [
    { args: { input: { fixture: 'pdf-article' } }, expect: { text: '# Annual Report\n\nSales rose in every region this year, with the north leading the way.\n\n- Revenue up 12%\n- Costs down 3%\n\n## Outlook\n\nNext year looks steady.', data: { headings: 2, paragraphs: 2, listItems: 2 }, files: { count: 1, type: 'text/markdown' } } },
    { title: 'page breaks as rules', args: { input: PDF, pageBreaks: true }, expect: { text: 'Page one\n\n---\n\nPage two\n\n---\n\nPage three' } },
  ],
  'pdf-to-csv': [
    { args: { input: { fixture: 'pdf-table' } }, expect: { text: 'prices-p1-table1.csv (page 1, 3 rows x 3 columns):\nItem,Qty,Price\nApples,3,1.20\n"Pears, ripe",10,0.85', data: { tables: [{ page: 1, rows: 3, columns: 3 }] }, files: { count: 1, type: 'text/csv' } } },
    { title: 'tab-separated', args: { input: { fixture: 'pdf-table' }, delimiter: '\\t' }, expect: { contains: ['Pears, ripe\t10\t0.85'], files: { count: 1, type: 'text/tab-separated-values' } } },
    { title: 'no table in the text', args: { input: PDF }, expect: { error: 'No tables found' } },
  ],

  // ---------------------------------------------------------------- to PDF
  'csv-to-pdf': [
    { args: { input: 'name,amount\nAda,12.50\nAlan,7\n', title: 'Payments' }, expect: { contains: ['2 rows x 2 columns, with a header row'], data: { file: 'table.pdf', pages: 1, rows: 2, columns: 2 }, files: { ...ONE_PDF, pdfPages: 1, pdfText: ['Payments', 'Ada', '12.50', 'amount'] } } },
    { title: 'empty input', args: { input: '' }, expect: { error: 'The CSV is empty' } },
  ],
  'rtf-to-pdf': [
    { args: { input: { fixture: 'rtf-wordpad' } }, expect: { data: { pages: 1, replacedCharacters: 0 }, files: { ...ONE_PDF, pdfPages: 1, pdfText: ['Meeting notes', 'Budget approved', 'Book the room', 'See you Friday'] } }, source: 'a WordPad letter; pdftotext shows the heading, both lists and the last line' },
    { title: 'Polish letters drawn, an emoji printed as "?"', args: { input: { fixture: 'rtf' }, replaceUnsupported: true }, expect: { data: { pages: 1, replacedCharacters: 1 }, files: { ...ONE_PDF, pdfPages: 1, pdfText: ['Zażółć', '€', '?'] } } },
    { title: 'an emoji is refused unless replaced', args: { input: { fixture: 'rtf' } }, expect: { error: 'U+1F600' } },
    { title: 'not RTF', args: { input: { fixture: 'txt' } }, expect: { error: 'is not an RTF document' } },
  ],
  'odt-to-pdf': [
    { args: { input: { fixture: 'odt' } }, expect: { contains: ['letter.pdf (1 page, ', '1 heading', '1 table', '1 note as endnotes'], data: { headings: 1, lists: 1, tables: 1, notes: 1 }, files: { ...ONE_PDF, pdfPages: 1, pdfText: ['Meeting notes', 'new plan', 'Book the room', 'Owner', 'See the minutes.'] } }, source: 'pdftotext: numbered list "1. Book the room", table row "Owner Ada", endnote "1. See the minutes."' },
    { title: 'a spreadsheet is not a text document', args: { input: { fixture: 'ods' } }, expect: { error: 'is a spreadsheet (.ods), not a text document (.odt); use ODS to PDF' } },
  ],
  'ods-to-pdf': [
    { args: { input: { fixture: 'ods' } }, expect: { contains: ['2 sheets: Budget (2 x 2), Notes (1 x 1).'], data: { pages: 2, sheets: [{ name: 'Budget', rows: 2, columns: 2 }, { name: 'Notes', rows: 1, columns: 1 }] }, files: { ...ONE_PDF, pdfPages: 2, pdfText: ['Budget', '£1,234.50', 'Paid monthly'] } }, source: 'pdftotext; the million repeated empty rows and columns are trimmed' },
    { title: 'one sheet', args: { input: { fixture: 'ods' }, sheets: 'Notes' }, expect: { data: { pages: 1, sheets: [{ name: 'Notes' }] } } },
    { title: 'unknown sheet', args: { input: { fixture: 'ods' }, sheets: 'Totals' }, expect: { error: 'No sheet named "Totals"' } },
  ],
  'xps-to-pdf': [
    { args: { input: { fixture: 'xps' } }, expect: { contains: ['printout.pdf (1 page, ', '2 paths, 2 lines of text, 0 pictures'], data: { pages: 1, paths: 2, glyphRuns: 2 }, files: { ...ONE_PDF, pdfPages: 1, pdfText: ['Hello XPS', 'Moved down'] } }, source: 'pdftotext -bbox: "Hello" at x 72 pt with its baseline 225 pt from the top (96 and 300 units of 1/96 inch x 0.75); pdfinfo: 612 x 792 pt' },
    { title: 'not an XPS file', args: { input: { fixture: 'zip' } }, expect: { error: 'not an XPS document' } },
  ],
};
