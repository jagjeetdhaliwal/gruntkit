import { PDFDocument, PDFName, StandardFonts, degrees } from 'pdf-lib';
import { addFixture, grainyJpeg } from './fixtures.ts';
import type { Examples } from './types.ts';

// The shared "pdf" fixture is three US Letter pages (612 x 792 pt) reading "Page one", "Page two" and
// "Page three" in Helvetica, titled "Gruntkit sample"; "pdf-b" is one Letter page reading "Other page".
// Unless noted, expected values were worked out by hand from those inputs and checked against poppler
// (pdfinfo, pdftotext, pdffonts, pdfimages, pdfdetach) run on the tool's output.

const save = (doc: PDFDocument) => doc.save({ useObjectStreams: false });

/** Page 1: A4 portrait. Page 2: Letter with /Rotate 90, so it displays as 792 x 612 landscape. */
addFixture('pdf-mixed', async () => {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = doc.embedStandardFont(StandardFonts.Helvetica);
  doc.addPage([595.28, 841.89]).drawText('A4 page', { x: 72, y: 700, size: 18, font });
  const turned = doc.addPage([612, 792]);
  turned.drawText('Turned page', { x: 72, y: 700, size: 18, font });
  turned.setRotation(degrees(90));
  return { name: 'mixed.pdf', type: 'application/pdf', bytes: await save(doc) };
});

/** Four Letter pages: "Has text", nothing, a black 100 pt square (no text), and three 1 pt specks. */
addFixture('pdf-blanks', async () => {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = doc.embedStandardFont(StandardFonts.Helvetica);
  doc.addPage([612, 792]).drawText('Has text', { x: 72, y: 700, size: 18, font });
  doc.addPage([612, 792]);
  doc.addPage([612, 792]).drawRectangle({ x: 200, y: 300, width: 100, height: 100 });
  const specks = doc.addPage([612, 792]);
  for (const [x, y] of [[100, 100], [300, 500], [500, 700]]) specks.drawRectangle({ x: x!, y: y!, width: 1, height: 1 });
  return { name: 'blanks.pdf', type: 'application/pdf', bytes: await save(doc) };
});

/** One Letter page with a text field "name" holding "Ada". */
addFixture('pdf-form', async () => {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const page = doc.addPage([612, 792]);
  const field = doc.getForm().createTextField('name');
  field.setText('Ada');
  field.addToPage(page, { x: 72, y: 650, width: 200, height: 24 });
  return { name: 'form.pdf', type: 'application/pdf', bytes: await save(doc) };
});

/** One page with a document-level attachment notes.txt ("hello\n", text/plain, described "Notes"). */
addFixture('pdf-attach', async () => {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.addPage([612, 792]);
  await doc.attach(new TextEncoder().encode('hello\n'), 'notes.txt', { mimeType: 'text/plain', description: 'Notes' });
  return { name: 'attached.pdf', type: 'application/pdf', bytes: await save(doc) };
});

/** One page drawing two 2 x 1 Flate images: DeviceRGB (red, blue) and DeviceGray (black, white). */
addFixture('pdf-image', async () => {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const page = doc.addPage([200, 200]);
  const image = (space: string, samples: number[]) => doc.context.register(doc.context.flateStream(Uint8Array.from(samples), {
    Type: 'XObject', Subtype: 'Image', Width: 2, Height: 1, ColorSpace: space, BitsPerComponent: 8,
  }));
  const rgbImage = image('DeviceRGB', [255, 0, 0, 0, 0, 255]);
  const grayImage = image('DeviceGray', [0, 255]);
  page.node.setXObject(PDFName.of('Im1'), rgbImage);
  page.node.setXObject(PDFName.of('Im2'), grayImage);
  const content = doc.context.register(doc.context.flateStream(new TextEncoder().encode('q 100 0 0 50 0 0 cm /Im1 Do Q q 100 0 0 50 0 100 cm /Im2 Do Q')));
  page.node.set(PDFName.of('Contents'), content);
  return { name: 'pictures.pdf', type: 'application/pdf', bytes: await save(doc) };
});

// A one-page "scan": a 400 x 300 RGB Flate image of noise drawn 1 inch wide (72 x 54 pt) under a line of text.
addFixture('pdf-scan', async () => {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const pixels = new Uint8Array(400 * 300 * 3);
  let s = 1;
  for (let i = 0; i < pixels.length; i++) pixels[i] = (s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) >>> 23;
  const image = doc.context.register(doc.context.flateStream(pixels, { Type: 'XObject', Subtype: 'Image', Width: 400, Height: 300, ColorSpace: 'DeviceRGB', BitsPerComponent: 8 }));
  const page = doc.addPage([612, 792]);
  page.drawText('Scanned page', { x: 72, y: 700, size: 18, font: await doc.embedFont(StandardFonts.Helvetica) });
  page.node.setXObject(PDFName.of('Scan'), image);
  page.node.addContentStream(doc.context.register(doc.context.flateStream('q 72 0 0 54 72 600 cm /Scan Do Q')));
  return { name: 'scan.pdf', type: 'application/pdf', bytes: await doc.save({ useObjectStreams: false }) };
});

// Two A4 pages, each a photograph over the whole sheet at 150 pixels per inch (1240 x 1754 px), with a line of
// text: a scan of about 2 MB, so a target of 100 KB to 1 MB has work to do.
addFixture('pdf-scan-a4', async (platform) => {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const number of [1, 2]) {
    const page = doc.addPage([595.28, 841.89]);
    page.drawImage(await doc.embedJpg(await grainyJpeg(platform, 1240, 1754, number)), { x: 0, y: 0, width: 595.28, height: 841.89 });
    page.drawText(`Scanned page ${number}`, { x: 72, y: 780, size: 18, font });
  }
  return { name: 'scanned.pdf', type: 'application/pdf', bytes: await doc.save({ useObjectStreams: false }) };
});

const PDF = { fixture: 'pdf' };
const PDF_B = { fixture: 'pdf-b' };
const ONE_PDF = { count: 1, type: 'application/pdf' };

export const pdfExamples: Examples = {
  // ---------------------------------------------------------------- whole pages
  'pdf-merge': [
    { args: { inputs: [PDF, PDF_B] }, expect: { data: { file: 'sample-merged.pdf', pages: 4, sources: [{ file: 'sample.pdf', pages: 3 }, { file: 'other.pdf', pages: 1 }] }, files: { ...ONE_PDF, pdfPages: 4 } } },
    { title: 'one file is not enough', args: { inputs: [PDF] }, expect: { error: 'at least two' } },
  ],
  'pdf-split': [
    { title: 'one file per page', args: { input: PDF }, expect: { data: { sourcePages: 3, parts: [{ file: 'sample-p1.pdf', pages: [1] }, { file: 'sample-p2.pdf', pages: [2] }, { file: 'sample-p3.pdf', pages: [3] }] }, files: { count: 3, type: 'application/pdf', pdfPages: 1 } } },
    { title: 'explicit ranges', args: { input: PDF, ranges: '1-2;3' }, expect: { data: { parts: [{ file: 'sample-p1-2.pdf', pages: [1, 2] }, { file: 'sample-p3.pdf', pages: [3] }] }, files: { count: 2 } } },
    { title: 'every must be 1 or more', args: { input: PDF, every: 0 }, expect: { error: '"every"' } },
  ],
  'pdf-extract': [
    { args: { input: PDF, pages: '3,1' }, expect: { data: { file: 'sample-p3_1.pdf', pages: 2, selected: [3, 1], sourcePages: 3 }, files: { ...ONE_PDF, pdfPages: 2 } } },
    { title: 'page outside the document', args: { input: PDF, pages: '2-5' }, expect: { error: 'outside this document, which has 3 pages' } },
  ],
  'pdf-delete-pages': [
    { args: { input: PDF, pages: '2' }, expect: { contains: ['Removed 1 page: 2'], data: { pages: 2, removed: [2] }, files: { ...ONE_PDF, pdfPages: 2 } } },
    { title: 'deleting every page is refused', args: { input: PDF, pages: '1-' }, expect: { error: 'at least one page' } },
    { title: 'the first and the last page', args: { input: PDF, pages: '1,3' }, expect: { contains: ['Removed 2 pages: 1,3'], data: { pages: 1, removed: [1, 3] }, files: { ...ONE_PDF, pdfPages: 1 } } },
    { title: 'a range', args: { input: PDF, pages: '2-3' }, expect: { contains: ['Removed 2 pages: 2-3'], data: { pages: 1, removed: [2, 3] }, files: { ...ONE_PDF, pdfPages: 1 } } },
    { title: 'remove the blank pages: an empty page and one with three specks go, a drawn square stays', args: { input: { fixture: 'pdf-blanks' }, pages: 'blank' }, expect: { contains: ['Removed 2 blank pages: 2,4'], data: { pages: 2, removed: [2, 4] }, files: { ...ONE_PDF, pdfPages: 2, pdfText: ['Has text'] } }, source: 'pdftoppm at 36 dpi: pages 2 and 4 have 0 and 3 pixels darker than 200, page 3 has 2500' },
    { title: 'a document with no blank pages is left alone', args: { input: PDF, pages: 'blank' }, expect: { error: 'No blank pages found' } },
  ],
  'pdf-extract-odd-even': [
    { args: { input: PDF, keep: 'odd' }, expect: { data: { file: 'sample-odd.pdf', selected: [1, 3] }, files: { ...ONE_PDF, pdfPages: 2 } } },
    { title: 'a one-page file has no even pages', args: { input: PDF_B, keep: 'even' }, expect: { error: 'no even pages' } },
  ],
  'pdf-reorder': [
    { args: { input: PDF, order: '3,1,2' }, expect: { data: { order: [3, 1, 2], pages: 3 }, files: { ...ONE_PDF, pdfPages: 3 } } },
    { title: 'descending range', args: { input: PDF, order: '3-1' }, expect: { data: { order: [3, 2, 1] } } },
    { title: 'every page must be listed', args: { input: PDF, order: '2,1' }, expect: { error: 'leaves out page 3' } },
  ],
  'pdf-reverse': [{ args: { input: PDF }, expect: { contains: ['sample-reversed.pdf (3 pages, '], data: { file: 'sample-reversed.pdf', pages: 3 }, files: { ...ONE_PDF, pdfPages: 3 } } }],
  'pdf-duplicate': [
    { args: { input: PDF, pages: '2', copies: 3 }, expect: { data: { pages: 5, duplicated: [2], copies: 3, sourcePages: 3 }, files: { ...ONE_PDF, pdfPages: 5 } } },
    { title: 'copies below 2', args: { input: PDF, copies: 1 }, expect: { error: '"copies"' } },
  ],
  'pdf-rotate': [
    { args: { input: PDF, angle: '90', pages: '1,3' }, expect: { data: { file: 'sample-rotated.pdf', rotated: [1, 3], angle: 90, pages: 3 }, files: { ...ONE_PDF, pdfPages: 3 } } },
  ],
  'pdf-interleave': [
    { title: 'files of different length', args: { inputs: [PDF, PDF_B] }, expect: { contains: ['differ in length (3 and 1 pages)'], data: { pages: 4, fronts: 3, backs: 1, reverseBacks: false }, files: { ...ONE_PDF, pdfPages: 4 } } },
    { title: 'needs exactly two files', args: { inputs: [PDF] }, expect: { error: 'exactly two' } },
  ],

  // ---------------------------------------------------------------- page geometry
  'pdf-n-up': [
    { title: '2-up picks a landscape sheet', args: { input: PDF, perSheet: '2' }, expect: { data: { pages: 2, sourcePages: 3, perSheet: 2, columns: 2, rows: 1, sheetWidth: 792, sheetHeight: 612 }, files: { ...ONE_PDF, pdfPages: 2 } } },
    { title: '4-up picks a portrait sheet', args: { input: PDF, perSheet: '4' }, expect: { data: { pages: 1, columns: 2, rows: 2, sheetWidth: 612, sheetHeight: 792 } } },
    { title: 'margins too large', args: { input: PDF, perSheet: '16', margin: 200, gap: 200 }, expect: { error: 'no room' } },
  ],
  'pdf-booklet': [
    { args: { input: PDF }, expect: { contains: ['1 blank added'], data: { pages: 2, sourcePages: 3, blanksAdded: 1, sheetsOfPaper: 1, sides: [[null, 1], [2, 3]], sheetWidth: 1224, sheetHeight: 792 }, files: { ...ONE_PDF, pdfPages: 2 } } },
  ],
  'pdf-crop': [
    { args: { input: PDF, all: 36 }, expect: { data: { changed: [{ page: 1, width: 540, height: 720 }, { page: 2, width: 540, height: 720 }, { page: 3, width: 540, height: 720 }] }, files: { ...ONE_PDF, pdfPages: 3 } } },
    { title: 'one side, measured on the displayed page', args: { input: { fixture: 'pdf-mixed' }, top: 100, pages: '2' }, expect: { data: { changed: [{ page: 2, width: 792, height: 512 }] } } },
    { title: 'nothing to crop', args: { input: PDF }, expect: { error: 'Give "all"' } },
  ],
  'pdf-margins': [
    { args: { input: PDF, all: 18, pages: '1' }, expect: { data: { changed: [{ page: 1, width: 648, height: 828 }] }, files: { ...ONE_PDF, pdfPages: 3 } } },
  ],
  'pdf-resize': [
    { args: { input: PDF, size: 'a4' }, expect: { data: { resized: [1, 2, 3], size: 'a4', pages: 3 }, files: { ...ONE_PDF, pdfPages: 3 } } },
    { title: 'custom size, one page', args: { input: PDF, size: 'custom', width: 300, height: 400, pages: '1' }, expect: { data: { resized: [1], size: 'custom' } } },
  ],

  // ---------------------------------------------------------------- stamps
  'pdf-page-numbers': [
    { args: { input: PDF, format: 'Page {n} of {total}' }, expect: { contains: ['Stamped 3 pages: "Page 1 of 3" ... "Page 3 of 3"'], data: { stamped: [1, 2, 3], first: 'Page 1 of 3', last: 'Page 3 of 3' }, files: { ...ONE_PDF, pdfPages: 3 } } },
    { title: 'skip the cover, start at 1', args: { input: PDF, pages: '2-', start: 1, position: 'bottom-right' }, expect: { data: { stamped: [2, 3], first: '1', last: '2' } } },
    { title: 'characters the built-in fonts lack are refused', args: { input: PDF, format: '{n} →' }, expect: { error: 'cannot draw: they have English and Western European letters only' } },
  ],
  'pdf-header-footer': [
    { args: { input: PDF, headerLeft: 'Quarterly report', footerRight: '{n}/{total}' }, expect: { data: { stamped: [1, 2, 3], first: 'Quarterly report', last: '3/3' }, files: { ...ONE_PDF, pdfPages: 3 } } },
    { title: 'no text given', args: { input: PDF }, expect: { error: 'Give at least one' } },
  ],
  'pdf-add-date': [
    { args: { input: PDF, date: '2026-03-09', format: 'long', prefix: 'Received: ' }, expect: { data: { first: 'Received: 9 March 2026', stamped: [1, 2, 3] }, files: { ...ONE_PDF, pdfPages: 3 } } },
    { title: 'US style, first page only', args: { input: PDF, date: '2024-02-29', format: 'mdy', pages: '1' }, expect: { data: { first: '02/29/2024', stamped: [1] } } },
    { title: 'not a real date', args: { input: PDF, date: '2026-02-29' }, expect: { error: 'not a real calendar date' } },
  ],
  'pdf-bates': [
    { args: { input: PDF, prefix: 'ABC-', start: 41 }, expect: { contains: ['"ABC-000041" ... "ABC-000043"'], data: { stamped: [1, 2, 3], first: 'ABC-000041', last: 'ABC-000043' }, files: { ...ONE_PDF, pdfPages: 3 } } },
    { title: 'digits out of range', args: { input: PDF, digits: 0 }, expect: { error: '"digits"' } },
  ],
  'pdf-watermark': [
    { title: 'size 0 fits the text along the diagonal', args: { input: PDF, text: 'DRAFT' }, expect: { data: { stamped: [1, 2, 3], fontSizes: [178.82, 178.82, 178.82] }, files: { ...ONE_PDF, pdfPages: 3 } }, source: '0.7 x 612/cos 45 deg / 3.388 (Helvetica-Bold AFM widths D R A 722, F T 611)' },
    { title: 'fixed size, horizontal', args: { input: PDF, text: 'CONFIDENTIAL', angle: 0, size: 48, pages: '1' }, expect: { data: { stamped: [1], fontSizes: [48] } } },
    { title: 'empty text', args: { input: PDF, text: ' ' }, expect: { error: 'empty' } },
  ],
  'pdf-sign': [
    { args: { input: PDF, signature: { fixture: 'png' }, page: 0, x: 72, y: 72, width: 150 }, expect: { contains: ['page 3, 150 x 112.5 pt at x=72, y=72'], data: { page: 3, width: 150, height: 112.5 }, files: { ...ONE_PDF, pdfPages: 3 } }, source: '64 x 48 px image: 150 x 48/64 = 112.5' },
    { title: 'image off the page', args: { input: PDF, signature: { fixture: 'png' }, x: 500, width: 150 }, expect: { error: 'does not fit' } },
  ],

  // ---------------------------------------------------------------- reading text
  'pdf-to-text': [
    { args: { input: PDF }, expect: { text: 'Page one\n\nPage two\n\nPage three', data: { pagesWithoutText: [] } }, source: 'pdftotext (poppler)' },
    { title: 'with page markers', args: { input: PDF, pages: '2-3', pageMarkers: true }, expect: { text: '--- Page 2 ---\nPage two\n\n--- Page 3 ---\nPage three' } },
  ],
  'pdf-to-html': [
    { args: { input: PDF, pages: '1' }, expect: { data: { file: 'sample.html', pages: 1 }, files: { count: 1, type: 'text/html', contains: ['<title>Gruntkit sample</title>', '<section id="page-1" data-page="1">', '<p>Page one</p>'] } } },
  ],
  'pdf-word-counter': [
    { args: { input: PDF }, expect: { data: { words: 6, characters: 26, charactersNoSpaces: 23, lines: 3 }, contains: ['words: 6', '  page 3: 2'] }, source: 'pdftotext | wc' },
  ],
  'pdf-compare': [
    { args: { inputs: [PDF, PDF_B] }, expect: { contains: ['Page 1 (changed):\n  - Page one\n  + Other page', 'Page 3 (only in the first file):\n  - Page three'], data: { identical: false, pagesBefore: 3, pagesAfter: 1, pages: [{ page: 1, status: 'changed', added: 1, removed: 1 }, { page: 2, status: 'removed', added: 0, removed: 1 }, { page: 3, status: 'removed', added: 0, removed: 1 }] } } },
    { title: 'identical text', args: { inputs: [PDF, PDF] }, expect: { text: 'The extracted text is identical on all 3 pages', data: { identical: true } } },
  ],

  // ---------------------------------------------------------------- inspecting
  'pdf-inspector': [
    { args: { input: PDF }, expect: { contains: ['pages: 3', 'version: 1.7', 'title: Gruntkit sample', 'producer: pdf-lib (https://github.com/Hopding/pdf-lib)', 'XMP metadata: none'], data: { pages: 3, version: '1.7', info: { title: 'Gruntkit sample' }, xmpMetadataBytes: 0 } }, source: 'pdfinfo' },
    { title: 'a file with no information dictionary', args: { input: { fixture: 'pdf-mixed' } }, expect: { contains: ['(no document information entries)'], data: { pages: 2, info: {} } } },
  ],
  'pdf-structure': [
    { args: { input: PDF }, expect: { contains: ['page sizes (pt): 612 x 792', 'fonts: 1', 'outline (bookmarks): no'], data: { version: '1.7', pages: 3, pageSizes: ['612 x 792'], fonts: 1, images: 0, attachments: 0, annotations: 0, formFields: 0, tagged: false, javascript: false } }, source: 'pdfinfo, pdffonts' },
    { title: 'a form field counts as an annotation too', args: { input: { fixture: 'pdf-form' } }, expect: { data: { formFields: 1, annotations: 1 } } },
  ],
  'pdf-page-counter': [
    { args: { input: PDF }, expect: { text: '3' }, source: 'pdfinfo' },
    { title: 'not a PDF', args: { input: { fixture: 'txt' } }, expect: { error: 'is not a PDF' } },
  ],
  'pdf-page-dimensions': [
    { args: { input: PDF }, expect: { text: '3 pages, sizes as displayed\nall pages: 612 x 792 pt (215.9 x 279.4 mm, 8.5 x 11 in), portrait, Letter' }, source: 'pdfinfo; 612/72 x 25.4 = 215.9 mm' },
    { title: 'A4 and a rotated Letter page', args: { input: { fixture: 'pdf-mixed' } }, expect: { text: '2 pages, sizes as displayed\npage 1: 595.28 x 841.89 pt (210 x 297 mm, 8.27 x 11.69 in), portrait, A4\npage 2: 792 x 612 pt (279.4 x 215.9 mm, 11 x 8.5 in), landscape, Letter, rotated 90' }, source: 'pdfinfo -f 1 -l 2; ISO 216 A4 is 210 x 297 mm' },
  ],
  'pdf-version': [{ args: { input: PDF }, expect: { text: 'PDF 1.7\nheader: 1.7\ncatalog /Version: not set', data: { version: '1.7' } }, source: 'pdfinfo' }],
  'pdf-fonts': [
    { args: { input: PDF }, expect: { text: '1 font\nHelvetica: Type1, WinAnsiEncoding, not embedded' }, source: 'pdffonts' },
    { title: 'no fonts', args: { input: { fixture: 'pdf-image' } }, expect: { text: 'No fonts' } },
  ],
  'pdf-color-space': [
    { args: { input: { fixture: 'pdf-image' } }, expect: { contains: ['2 images (DeviceRGB: 1, DeviceGray: 1)'], data: { colorSpaces: { DeviceRGB: 1, DeviceGray: 1 }, images: [{ width: 2, height: 1, colorSpace: 'DeviceRGB', bitsPerComponent: 8, filter: 'FlateDecode' }, { width: 2, height: 1, colorSpace: 'DeviceGray', bitsPerComponent: 8, filter: 'FlateDecode' }] } }, source: 'pdfimages -list' },
    { title: 'no images', args: { input: PDF }, expect: { text: 'No image objects' } },
  ],
  'pdf-size-analyzer': [
    { args: { input: PDF }, expect: { contains: ['Stream data as stored (compressed), by kind:', 'page content: '], data: { pages: 3, breakdown: [{ kind: 'images', bytes: 0 }, { kind: 'fonts', bytes: 0 }, { kind: 'page content', count: 3 }, { kind: 'attachments', bytes: 0 }, { kind: 'metadata', bytes: 0 }, { kind: 'other streams', bytes: 0 }, {}] } } },
  ],
  'pdf-attachments': [
    { args: { input: { fixture: 'pdf-attach' } }, expect: { text: '1 attachment\nnotes.txt: 6 bytes, Notes', data: { attachments: [{ name: 'notes.txt', bytes: 6, type: 'text/plain', description: 'Notes', extracted: true }] }, files: { count: 1, type: 'text/plain', contains: ['hello\n'] } }, source: 'pdfdetach -list' },
    { title: 'no attachments', args: { input: PDF }, expect: { text: 'sample.pdf has no attachments', files: { count: 0 } } },
  ],
  'pdf-images': [
    { args: { input: { fixture: 'pdf-image' } }, expect: { contains: ['Extracted 2 of 2 images'], files: { count: 2, type: 'image/png', image: { width: 2, height: 1 } } }, source: 'pdfimages -list' },
    { title: 'no images', args: { input: PDF }, expect: { text: 'sample.pdf has no image objects' } },
  ],

  // ---------------------------------------------------------------- rewriting
  'pdf-remove-metadata': [
    { args: { input: PDF }, expect: { contains: ['Removed 5 document information entries'], data: { file: 'sample-clean.pdf', pages: 3, xmpStreamsRemoved: 0 }, files: { ...ONE_PDF, pdfPages: 3 } }, source: 'pdfinfo before (Title, Creator, Producer, CreationDate, ModDate) and after (none)' },
  ],
  'pdf-flatten': [
    { args: { input: { fixture: 'pdf-form' } }, expect: { contains: ['Flattened 1 form field into page content'], data: { fields: ['name'], pages: 1 }, files: { ...ONE_PDF, pdfPages: 1 } }, source: 'pdfinfo: Form AcroForm before, none after; pdftotext shows "Ada"' },
    { title: 'a PDF without a form', args: { input: PDF }, expect: { error: 'has no form' } },
  ],
  'pdf-repack': [
    { title: 'a file saved without object streams gets smaller', args: { input: PDF }, expect: { contains: ['% smaller)'], data: { file: 'sample-repacked.pdf', pages: 3, changed: true }, files: { ...ONE_PDF, pdfPages: 3 } } },
  ],
  'pdf-compress': [
    { title: 'a picture drawn 1 inch wide is cut to 150 pixels per inch and re-encoded as JPEG; the text stays text',
      args: { input: { fixture: 'pdf-scan' } },
      expect: { contains: ['Pictures: 1 of 1 re-encoded as JPEG quality 70 at up to 150 pixels per inch', 'not turned into pictures'], data: { file: 'scan-compressed.pdf', pages: 1, level: 'balanced', imagesFound: 1, imagesChanged: 1, changed: true, dpi: 150, quality: 70 }, files: { ...ONE_PDF, pdfPages: 1, pdfText: ['Scanned page'] } },
      source: '400 x 300 px drawn 72 x 54 pt is 400 ppi; at 150 ppi it needs 150 x 113 px (pdfimages -list); 360,000 bytes of noise as Flate cannot beat a JPEG of 17,000 pixels' },
    { title: 'lossless only re-packs the structure', args: { input: PDF, level: 'lossless' }, expect: { contains: ['Lossless: the file structure was re-packed'], data: { level: 'lossless', imagesFound: 0, changed: true }, files: { ...ONE_PDF, pdfPages: 3 } } },
    { title: 'strong: two scanned pages at up to 100 pixels per inch', args: { input: { fixture: 'pdf-scan-a4' }, level: 'strong' },
      expect: { contains: ['Pictures: 2 of 2 re-encoded as JPEG quality 50 at up to 100 pixels per inch'], data: { file: 'scanned-compressed.pdf', pages: 2, level: 'strong', imagesFound: 2, imagesChanged: 2, dpi: 100, quality: 50 }, files: { ...ONE_PDF, pdfPages: 2 } },
      source: 'each page\'s picture is 1240 px across 8.27 inches, 150 ppi; at 100 ppi it needs 827 px' },
    ...[1000, 200, 100].map((targetKb) => ({
      title: `two scanned pages brought under ${targetKb === 1000 ? '1 MB' : `${targetKb} KB`}`, args: { input: { fixture: 'pdf-scan-a4' }, targetKb },
      expect: { contains: [`Within the target of ${targetKb} KB (${targetKb * 1000} bytes).`, 'Pictures: 2 of 2 re-encoded as JPEG quality'], data: { pages: 2, imagesChanged: 2, fits: true, targetBytes: targetKb * 1000 }, files: { ...ONE_PDF, pdfPages: 2 } },
      source: 'two pages of noise are about 2 MB as JPEG at quality 92; the settings are stepped down until the file fits, and at the last step (quality 25, 50 ppi) two pictures of 413 x 585 px are a few tens of KB in every encoder',
    })),
    { title: 'a target needs pictures to change', args: { input: PDF, level: 'lossless', targetKb: 10 }, expect: { error: 'needs pictures to be recompressed' } },
  ],

  // ---------------------------------------------------------------- creating
  'images-to-pdf': [
    { title: 'page sized to the image at 72 DPI, one point per pixel', args: { inputs: [{ fixture: 'png' }], dpi: 72 }, expect: { data: { pages: 1, images: [{ image: 'sample.png', widthPx: 64, heightPx: 48, pageWidth: 64, pageHeight: 48, dpi: 72 }] }, files: { ...ONE_PDF, pdfPages: 1 } } },
    { title: 'by default an image that records no print resolution is placed at 300 DPI', args: { inputs: [{ fixture: 'png' }] }, expect: { contains: ['sample.png: 64 x 48 px at 300 DPI on a 15.36 x 11.52 pt page'], data: { images: [{ pageWidth: 15.36, pageHeight: 11.52, dpi: 300 }] } }, source: '64 x 72 / 300 = 15.36, 48 x 72 / 300 = 11.52' },
    { title: 'on A4, turned to match a landscape image', args: { inputs: [{ fixture: 'png' }, { fixture: 'jpeg' }], pageSize: 'a4', margin: 36 }, expect: { data: { pages: 2, images: [{ pageWidth: 841.89, pageHeight: 595.28 }, { image: 'sample.jpg', pageWidth: 841.89, pageHeight: 595.28 }] }, files: { ...ONE_PDF, pdfPages: 2 } } },
    { title: 'not an image', args: { inputs: [{ fixture: 'txt' }] }, expect: { error: 'not an image' } },
  ],
  'text-to-pdf': [
    { args: { input: 'Shopping list\n\n- eggs\n- milk', name: 'list' }, expect: { data: { file: 'list.pdf', pages: 1, lines: 4 }, files: { ...ONE_PDF, pdfPages: 1 } }, source: 'pdftotext shows the four lines' },
    { title: 'a form feed starts a new page', args: { input: 'first\fsecond' }, expect: { data: { file: 'document.pdf', pages: 2 } } },
    { title: 'non-Latin text is refused', args: { input: 'Ωmega' }, expect: { error: 'contains "Ω", which' } },
  ],
  'markdown-to-pdf': [
    { args: { input: '# Title\n\nSome **bold** text.\n\n- one\n- two\n\n```\ncode\n```\n' }, expect: { contains: ['document.pdf (1 page, ', '1 heading, 1 paragraph, 2 list items, 1 code block'], data: { headings: 1, paragraphs: 1, listItems: 2, codeBlocks: 1 } } },
  ],

  // ---------------------------------------------------------------- business documents
  'invoice-generator': [
    {
      args: { input: '[{"description": "Widget", "quantity": 2, "unitPrice": "19.99"}, {"description": "Setup", "unitPrice": "50"}]', from: 'Acme Ltd\n1 Main St', to: 'Ada Lovelace', number: 'INV-001', date: '2026-03-09', discountPercent: 10, taxPercent: 20, taxLabel: 'VAT', shipping: 5 },
      expect: { contains: ['Subtotal 89.98, Discount (10%) -9.00, VAT (20%) 16.20, Shipping 5.00, Total due (USD) 102.18'], data: { kind: 'invoice', number: 'INV-001', subtotal: '89.98', discount: '9.00', tax: '16.20', shipping: '5.00', total: '102.18' }, files: { count: 1, type: 'application/pdf' } },
      source: 'Python decimal, ROUND_HALF_UP',
    },
    { title: 'a line item without a price', args: { input: '[{"description": "Widget"}]' }, expect: { error: 'missing "unitPrice"' } },
    { title: 'JSON with a mistake in it is an error that says where', args: { input: '{"a": 1,}' }, expect: { error: '"input" is not valid JSON (expected a property name in double quotes at line 1, column 9, found "}"); write ' } },
  ],
  'invoice-hours': [
    { args: { input: '[{"description": "Design", "hours": 1.5, "rate": "80"}, {"description": "Review", "hours": "0.25", "rate": "120"}, {"description": "Call", "hours": "0.1", "rate": "95"}]', number: '7' }, expect: { data: { items: [{ hours: '1.5', rate: '80.00', amount: '120.00' }, { hours: '0.25', amount: '30.00' }, { hours: '0.1', amount: '9.50' }], total: '159.50' }, files: { count: 1, type: 'application/pdf' } }, source: 'Python decimal' },
  ],
  'bill-generator': [
    { title: 'half a cent rounds away from zero', args: { input: '[{"description": "Electricity", "unitPrice": "84.335"}, {"description": "Water", "unitPrice": "20"}]' }, expect: { data: { items: [{ amount: '84.34' }, { amount: '20.00' }], total: '104.34' } }, source: 'Python decimal, ROUND_HALF_UP' },
    {
      title: 'a cash memo for a shop sale',
      args: { input: '[{"description": "Notebook", "quantity": 3, "unitPrice": "2.50"}, {"description": "Ballpoint pen", "quantity": 10, "unitPrice": "0.80"}, {"description": "Stapler", "unitPrice": "6.95"}]', from: 'Corner Stationers\n14 Market Road', number: '0231', date: '2026-03-12', title: 'CASH MEMO' },
      expect: { contains: ['CASH MEMO: 3 lines, Total (USD) 22.45'], data: { items: [{ amount: '7.50' }, { amount: '8.00' }, { amount: '6.95' }], total: '22.45', file: 'cash-memo-0231.pdf' }, files: { count: 1, type: 'application/pdf', pdfText: ['CASH MEMO', 'Bill no.: 0231'] } },
      source: 'by hand: 7.50 + 8.00 + 6.95',
    },
  ],
  'proforma-invoice': [
    { args: { input: '[{"description": "Washer", "quantity": 3, "unitPrice": "0.335"}, {"description": "Bracket", "quantity": 10, "unitPrice": "12.5"}]', currency: 'EUR' }, expect: { contains: ['Total (EUR) 126.01'], data: { currency: 'EUR', items: [{ amount: '1.01' }, { amount: '125.00' }], total: '126.01' } }, source: 'Python decimal, ROUND_HALF_UP' },
  ],
  'quote-generator': [
    { args: { input: '[{"description": "Consulting day", "quantity": 4, "unitPrice": "250"}]', discountPercent: 12.5, taxPercent: 8.25, dueDate: '2026-04-30' }, expect: { data: { subtotal: '1000.00', discount: '125.00', tax: '72.19', total: '947.19' } }, source: 'Python decimal, ROUND_HALF_UP' },
  ],
  'purchase-order': [
    { args: { input: '[{"description": "Screws", "quantity": 100, "unitPrice": "0.07"}, {"description": "Hinges", "quantity": 12, "unitPrice": "3.49"}]', shipping: 15, number: 'PO 12/3' }, expect: { data: { subtotal: '48.88', shipping: '15.00', total: '63.88', number: 'PO 12/3', file: 'purchase-order-PO-12-3.pdf' } }, source: 'Python decimal' },
  ],
  'work-order': [
    { args: { input: '[{"description": "Labour", "quantity": 3, "unitPrice": "45"}, {"description": "Hinges", "quantity": 4, "unitPrice": "2.50"}]', number: 'WO-17', taxPercent: 20, taxLabel: 'VAT', dueDate: '2026-12-18' }, expect: { contains: ['WORK ORDER: 2 lines'], data: { kind: 'work', subtotal: '145.00', tax: '29.00', total: '174.00', file: 'work-order-WO-17.pdf' }, files: { count: 1, type: 'application/pdf', pdfText: ['WORK ORDER', 'Work order no.: WO-17', 'Complete by: 2026-12-18'] } }, source: 'by hand: 135 + 10, plus 20%' },
  ],
  'receipt-generator': [
    { args: { input: '[{"description": "Coffee", "unitPrice": "4.50"}, {"description": "Muffin", "quantity": 2, "unitPrice": "3.25"}]', taxPercent: 7 }, expect: { data: { subtotal: '11.00', tax: '0.77', total: '11.77' } }, source: 'Python decimal, ROUND_HALF_UP' },
    {
      title: 'a donation receipt: one gift, no tax',
      args: { input: '[{"description": "Donation to the food bank appeal", "unitPrice": "250.00"}]', from: 'Riverside Food Bank\n8 Mill Lane', to: 'Sam Patel', number: 'D-2026-014', date: '2026-03-12', notes: 'No goods or services were provided in return for this gift.', title: 'DONATION RECEIPT' },
      expect: { contains: ['DONATION RECEIPT: 1 line, Total paid (USD) 250.00'], data: { total: '250.00', file: 'donation-receipt-D-2026-014.pdf' }, files: { count: 1, type: 'application/pdf', pdfText: ['DONATION RECEIPT', 'RECEIVED FROM', 'Sam Patel', 'No goods or services were provided in return for this gift.'] } },
      source: 'by hand',
    },
  ],
  'credit-note': [
    { args: { input: '[{"description": "Returned widget", "unitPrice": "19.99"}]', taxPercent: 20, reference: 'INV-001' }, expect: { contains: ['CREDIT NOTE: 1 line,', 'Total credit (USD) 23.99'], data: { tax: '4.00', total: '23.99' } }, source: 'Python decimal, ROUND_HALF_UP' },
  ],
  'packing-slip': [
    { args: { input: '[{"description": "Widget", "quantity": 2, "sku": "W-1"}, {"description": "Cable", "quantity": "1.5"}]' }, expect: { contains: ['packing-slip.pdf (1 page, ', 'PACKING SLIP: 2 lines, total quantity 3.5'], data: { totalQuantity: '3.5', items: [{ sku: 'W-1', quantity: '2' }, { sku: '', quantity: '1.5' }] } } },
    { title: 'a heading of your own, such as DELIVERY NOTE', args: { input: '[{"description": "Widget", "quantity": 2}]', title: 'Delivery note' }, expect: { contains: ['Delivery note: 1 line, total quantity 2'] } },
    { title: 'a heading longer than 40 characters is refused', args: { input: '[{"description": "Widget", "quantity": 2}]', title: 'x'.repeat(41) }, expect: { error: '40 characters or fewer' } },
    { title: 'prices are not part of a packing slip', args: { input: '[{"description": "Widget", "quantity": 2, "unitPrice": "1"}]' }, expect: { error: 'unknown field "unitPrice"' } },
  ],
  'expense-report': [
    { args: { input: '[{"description": "Train", "amount": "42.50", "date": "2026-03-09", "category": "Travel"}, {"description": "Lunch", "amount": "12.30", "category": "Meals"}, {"description": "Taxi", "amount": "7.25", "category": "Travel"}]' }, expect: { data: { total: '62.05', byCategory: { Travel: '49.75', Meals: '12.30' } } }, source: 'by hand' },
  ],
  'label-maker': [
    {
      args: { input: 'Ada Lovelace\n12 St James Square\nLondon SW1Y 4JH\n\nCharles Babbage\n1 Dorset Street\nLondon W1U 4EG', skip: 2, boldFirstLine: true },
      expect: {
        contains: ['labels-avery-l7160.pdf (1 page, ', '2 labels on 1 sheet of Avery L7160 (A4, 21 per sheet, 63.5 x 38.1 mm)'],
        data: { template: 'avery-l7160', perSheet: 21, labels: 2, sheets: 1, smallestFontSize: 11 },
        files: { count: 1, type: 'application/pdf', pdfPages: 1, pdfText: ['Ada Lovelace', 'London W1U 4EG'] },
      },
    },
    {
      title: 'one label repeated to fill two US Letter sheets',
      args: { input: 'FRAGILE', template: 'avery-5160', copies: 31, align: 'center' },
      expect: { contains: ['31 labels on 2 sheets of Avery 5160'], data: { perSheet: 30, sheets: 2 }, files: { pdfPages: 2 } },
    },
    { title: 'skipping a whole sheet is refused', args: { input: 'A', skip: 21 }, expect: { error: 'skip must be a whole number from 0 to 20' } },
  ],
  'payslip-generator': [
    {
      args: {
        input: '[{"description": "Basic salary", "amount": "3000.00", "ytd": "9000"}, {"description": "Overtime", "hours": "5.5", "rate": "22.125"}]',
        deductions: '[{"description": "Income tax", "amount": "412.40"}, {"description": "Pension", "amount": 150}]',
        employer: 'Acme Ltd\n1 Main St', employee: 'Ada Lovelace', details: 'Employee no.: 42\nTax code: 1257L', payPeriod: 'March 2026', payDate: '2026-03-31', currency: 'GBP',
      },
      expect: {
        contains: ['payslip-ada-lovelace-March-2026.pdf (1 page, ', 'PAYSLIP: gross pay 3,121.69, deductions 562.40, net pay 2,559.29 GBP'],
        data: { earnings: [{ amount: '3000.00', ytd: '9000.00' }, { hours: '5.5', rate: '22.125', amount: '121.69' }], gross: '3121.69', totalDeductions: '562.40', net: '2559.29' },
        files: { count: 1, type: 'application/pdf', pdfPages: 1, pdfText: ['Ada Lovelace', 'Tax code: 1257L', '2,559.29 GBP'] },
      },
      source: 'Python decimal, ROUND_HALF_UP (5.5 x 22.125 = 121.6875)',
    },
    {
      title: 'an Indian salary slip: rupees, lakh grouping',
      args: {
        input: '[{"description": "Basic", "amount": "60000"}, {"description": "HRA", "amount": "30000"}, {"description": "Special allowance", "amount": "25500.50"}]',
        deductions: '[{"description": "Provident fund (PF)", "amount": "7200"}, {"description": "Professional tax", "amount": "200"}, {"description": "TDS", "amount": "11450"}]',
        employer: 'Kaveri Software Pvt Ltd\nBengaluru', employee: 'Priya Sharma', details: 'Employee no.: 1042\nPAN: ABCDE1234F', payPeriod: 'March 2026', payDate: '2026-03-31',
        currency: 'INR', numberFormat: '1,23,456.78', title: 'SALARY SLIP',
      },
      expect: {
        contains: ['salary-slip-priya-sharma-March-2026.pdf (1 page, ', 'SALARY SLIP: gross pay 1,15,500.50, deductions 18,850.00, net pay 96,650.50 INR'],
        data: { gross: '115500.50', totalDeductions: '18850.00', net: '96650.50' },
        files: { count: 1, type: 'application/pdf', pdfText: ['SALARY SLIP', 'Priya Sharma', '96,650.50 INR'] },
      },
      source: 'by hand: 60000 + 30000 + 25500.50; PF is 12% of basic',
    },
    {
      title: 'a US pay stub: hourly pay, federal and state tax, Social Security and Medicare, on Letter paper',
      args: {
        input: '[{"description": "Regular pay", "hours": 80, "rate": "25.00", "ytd": "10000.00"}, {"description": "Overtime", "hours": 4, "rate": "37.50", "ytd": "600.00"}]',
        deductions: '[{"description": "Federal income tax", "amount": "215.00", "ytd": "1075.00"}, {"description": "Social Security", "amount": "133.30", "ytd": "657.20"}, {"description": "Medicare", "amount": "31.18", "ytd": "153.70"}, {"description": "State income tax", "amount": "86.00", "ytd": "430.00"}]',
        employer: 'Hilltop Bakery LLC\n200 Main St, Springfield, IL 62701', employee: 'Jordan Lee', details: 'Employee ID: 0187\nPay frequency: Biweekly', payPeriod: '2026-03-01 to 2026-03-14', payDate: '2026-03-20',
        currency: 'USD', numberFormat: '1,234.56', pageSize: 'letter', title: 'PAY STUB',
      },
      expect: {
        contains: ['pay-stub-jordan-lee-2026-03-01-to-2026-03-14.pdf (1 page, ', 'PAY STUB: gross pay 2,150.00, deductions 465.48, net pay 1,684.52 USD'],
        data: { gross: '2150.00', totalDeductions: '465.48', net: '1684.52', grossYtd: '10600.00', totalDeductionsYtd: '2315.90', netYtd: '8284.10' },
        files: { count: 1, type: 'application/pdf', pdfPages: 1, pdfText: ['PAY STUB', 'Social Security', '1,684.52 USD'] },
      },
      source: 'Python decimal: 80 x 25.00 + 4 x 37.50; Social Security 6.2% and Medicare 1.45% of 2,150.00 (31.175 rounds half up); pdfinfo: 612 x 792 pt (Letter)',
    },
    {
      title: 'Indian digit grouping',
      args: { input: '[{"description": "Basic", "amount": "125000"}, {"description": "HRA", "amount": "50000.5"}]', deductions: '[{"description": "TDS", "amount": "18250"}]', currency: 'INR', numberFormat: '1,23,456.78' },
      expect: { contains: ['PAYSLIP: gross pay 1,75,000.50, deductions 18,250.00, net pay 1,56,750.50 INR'], data: { net: '156750.50' } },
      source: 'by hand',
    },
    {
      title: 'comma as the decimal mark',
      args: { input: '[{"description": "Grundgehalt", "amount": "4250.75"}]', deductions: '[{"description": "Lohnsteuer", "amount": "612.3"}]', currency: 'EUR', numberFormat: '1.234,56', title: 'Lohnabrechnung' },
      expect: { contains: ['Lohnabrechnung: gross pay 4.250,75, deductions 612,30, net pay 3.638,45 EUR'] },
      source: 'by hand',
    },
    { title: 'an amount that disagrees with hours x rate', args: { input: '[{"description": "Overtime", "hours": 2, "rate": "20", "amount": "45"}]' }, expect: { error: 'does not equal hours x rate' } },
    { title: 'JSON with a mistake in it is an error that says where', args: { input: '{"a": 1,}' }, expect: { error: '"earnings" is not valid JSON (expected a property name in double quotes at line 1, column 9, found "}"); write ' } },
  ],
};
