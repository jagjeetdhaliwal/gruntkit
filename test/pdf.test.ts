import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { zlibSync } from 'fflate';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, type PDFRawStream, StandardFonts, decodePDFRawStream, degrees } from 'pdf-lib';
import { getTool, runTool, tools, ToolError, type FileData } from '../src/index.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { LABEL_TEMPLATES } from '../src/engines/pdf/labels.ts';

const platform = await nodePlatform();
const call = async (id: string, args: Record<string, unknown> = {}) => {
  const tool = getTool(id);
  assert.ok(tool, `tool ${id} is registered`);
  return runTool(tool, args, platform);
};
const data = async (id: string, args: Record<string, unknown> = {}) => (await call(id, args)).data as Record<string, any>;
const fileOf = async (id: string, args: Record<string, unknown> = {}): Promise<FileData> => {
  const result = await call(id, args);
  assert.equal(result.files?.length, 1, `${id} returns one file`);
  return result.files![0]!;
};
const rejects = (id: string, args: Record<string, unknown>, pattern?: RegExp) =>
  assert.rejects(call(id, args), (error: unknown) => error instanceof ToolError && (!pattern || pattern.test(error.message)));

const asFile = (name: string, bytes: Uint8Array, type = 'application/pdf'): FileData => ({ name, type, bytes });

/** A PDF whose page N carries the text "<label>N". */
async function fixture(pages: number, options: { size?: [number, number]; label?: string; name?: string; rotate?: number[] } = {}): Promise<FileData> {
  const doc = await PDFDocument.create();
  const font = doc.embedStandardFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage(options.size ?? [300, 400]);
    page.drawText(`${options.label ?? 'P'}${i + 1}`, { x: 50, y: 200, size: 24, font });
    if (options.rotate?.[i]) page.setRotation(degrees(options.rotate[i]!));
  }
  return asFile(options.name ?? 'doc.pdf', await doc.save());
}

/** The text of each page, through the pdf-to-text tool. */
const pageTexts = async (file: FileData): Promise<string[]> => ((await data('pdf-to-text', { input: file })).pages as { text: string }[]).map((p) => p.text);
const load = (file: FileData) => PDFDocument.load(file.bytes, { updateMetadata: false });
const sizes = async (file: FileData) => (await load(file)).getPages().map((p) => [Math.round(p.getWidth() * 100) / 100, Math.round(p.getHeight() * 100) / 100]);

/** Text items with their position, read with pdf.js directly. */
async function textItems(file: FileData, pageNumber = 1): Promise<{ str: string; transform: number[] }[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: file.bytes.slice(), verbosity: 0 });
  const doc = await task.promise;
  const content = await (await doc.getPage(pageNumber)).getTextContent();
  const items = (content.items as { str: string; transform: number[] }[]).filter((item) => item.str?.trim());
  await task.destroy();
  return items;
}

async function png(width: number, height: number, paint: (ctx: OffscreenCanvasRenderingContext2D) => void, format: 'png' | 'jpeg' | 'webp' = 'png'): Promise<Uint8Array> {
  const surface = platform.graphics!.create(width, height);
  paint(surface.context);
  return platform.graphics!.encode(surface, format);
}

test('registry: every pdf tool is well formed and parity covers the whole spec', () => {
  const parity = JSON.parse(readFileSync(new URL('../parity/pdf.json', import.meta.url), 'utf8')) as { ref: string; status: string; tool?: string; reason?: string }[];
  assert.equal(parity.length, 68);
  assert.equal(new Set(parity.map((entry) => entry.ref)).size, 68);
  for (const entry of parity) {
    if (entry.status === 'skipped') assert.ok(entry.reason, `${entry.ref} has a reason`);
    else if ((entry as { web?: boolean }).web) assert.ok(['done', 'covered'].includes(entry.status), `${entry.ref} is a browser app`);
    else {
      assert.ok(['done', 'covered'].includes(entry.status));
      const tool = getTool(entry.tool!);
      assert.ok(tool, `${entry.ref} -> ${entry.tool} exists`);
      assert.ok(['pdf', 'business'].includes(tool.category));
    }
  }
  for (const tool of tools.filter((t) => t.engine.id.startsWith('pdf-') || t.engine.id === 'document-generator')) {
    assert.match(tool.id, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(!('outputDir' in tool.params));
  }
});

test('page selections: extract, delete, odd/even', async () => {
  const input = await fixture(5);
  assert.deepEqual(await pageTexts(await fileOf('pdf-extract', { input, pages: '3,1' })), ['P3', 'P1']);
  assert.deepEqual(await pageTexts(await fileOf('pdf-extract', { input, pages: '4-, -2, 2' })), ['P4', 'P5', 'P1', 'P2', 'P2']);
  assert.deepEqual(await pageTexts(await fileOf('pdf-extract', { input, pages: '3-1' })), ['P3', 'P2', 'P1']);
  assert.equal((await fileOf('pdf-extract', { input, pages: '1-3,5' })).name, 'doc-p1-3_5.pdf');
  assert.deepEqual(await pageTexts(await fileOf('pdf-delete-pages', { input, pages: '2-3,5' })), ['P1', 'P4']);
  assert.deepEqual(await pageTexts(await fileOf('pdf-extract-odd-even', { input, keep: 'odd' })), ['P1', 'P3', 'P5']);
  assert.deepEqual(await pageTexts(await fileOf('pdf-extract-odd-even', { input, keep: 'even' })), ['P2', 'P4']);

  await rejects('pdf-extract', { input, pages: '6' }, /page 6 .* has 5 pages/);
  await rejects('pdf-extract', { input, pages: '0' });
  await rejects('pdf-extract', { input, pages: '1,,2' });
  await rejects('pdf-extract', { input, pages: 'one' }, /cannot read "one"/);
  await rejects('pdf-extract', { input, pages: ' ' });
  await rejects('pdf-delete-pages', { input, pages: '1-' }, /at least one page/);
  await rejects('pdf-extract-odd-even', { input: await fixture(1), keep: 'even' });
  await rejects('pdf-extract', { input: asFile('notes.txt', new TextEncoder().encode('just text')), pages: '1' }, /not a PDF/);
  await rejects('pdf-extract', { input: asFile('broken.pdf', new TextEncoder().encode('%PDF-1.7\ngarbage')), pages: '1' }, /could not be parsed/);
});

test('reorder, reverse, duplicate, rotate', async () => {
  const input = await fixture(4);
  assert.deepEqual(await pageTexts(await fileOf('pdf-reorder', { input, order: '3,1,4,2' })), ['P3', 'P1', 'P4', 'P2']);
  assert.deepEqual(await pageTexts(await fileOf('pdf-reorder', { input, order: '4-1' })), ['P4', 'P3', 'P2', 'P1']);
  await rejects('pdf-reorder', { input, order: '1,2,3' }, /leaves out pages? 4/);
  await rejects('pdf-reorder', { input, order: '1,2,3,4,1' }, /page 1 more than once/);
  assert.deepEqual(await pageTexts(await fileOf('pdf-reverse', { input })), ['P4', 'P3', 'P2', 'P1']);
  assert.deepEqual(await pageTexts(await fileOf('pdf-duplicate', { input, pages: '2', copies: 3 })), ['P1', 'P2', 'P2', 'P2', 'P3', 'P4']);
  assert.deepEqual(await pageTexts(await fileOf('pdf-duplicate', { input: await fixture(2) })), ['P1', 'P1', 'P2', 'P2']);
  await rejects('pdf-duplicate', { input, copies: 1 });

  const rotated = await load(await fileOf('pdf-rotate', { input: await fixture(3, { rotate: [0, 270, 0] }), angle: '180', pages: '2-3' }));
  assert.deepEqual(rotated.getPages().map((p) => p.getRotation().angle), [0, 90, 180]);
  const all = await load(await fileOf('pdf-rotate', { input }));
  assert.deepEqual(all.getPages().map((p) => p.getRotation().angle), [90, 90, 90, 90]);
});

test('merge, split, interleave', async () => {
  const a = await fixture(2, { label: 'A', name: 'a.pdf' });
  const b = await fixture(3, { label: 'B', name: 'b.pdf' });
  const merged = await call('pdf-merge', { inputs: [a, b] });
  assert.equal(merged.files![0]!.name, 'a-merged.pdf');
  assert.deepEqual(await pageTexts(merged.files![0]!), ['A1', 'A2', 'B1', 'B2', 'B3']);
  assert.deepEqual((merged.data as any).sources, [{ file: 'a.pdf', pages: 2 }, { file: 'b.pdf', pages: 3 }]);
  await rejects('pdf-merge', { inputs: [a] }, /at least two/);

  const each = await call('pdf-split', { input: b });
  assert.deepEqual(each.files!.map((f) => f.name), ['b-p1.pdf', 'b-p2.pdf', 'b-p3.pdf']);
  assert.deepEqual(await pageTexts(each.files![2]!), ['B3']);
  const pairs = await call('pdf-split', { input: b, every: 2 });
  assert.deepEqual(pairs.files!.map((f) => f.name), ['b-p1-2.pdf', 'b-p3.pdf']);
  assert.deepEqual(await pageTexts(pairs.files![0]!), ['B1', 'B2']);
  const ranges = await call('pdf-split', { input: b, ranges: '3;1-2' });
  assert.deepEqual(await Promise.all(ranges.files!.map(pageTexts)), [['B3'], ['B1', 'B2']]);
  await rejects('pdf-split', { input: b, every: 0 });
  await rejects('pdf-split', { input: b, ranges: '1;9' });

  assert.deepEqual(await pageTexts(await fileOf('pdf-interleave', { inputs: [a, b] })), ['A1', 'B1', 'A2', 'B2', 'B3']);
  assert.deepEqual(await pageTexts(await fileOf('pdf-interleave', { inputs: [b, await fixture(3, { label: 'K' })], reverseBacks: true })), ['B1', 'K3', 'B2', 'K2', 'B3', 'K1']);
  await rejects('pdf-interleave', { inputs: [a, b, a] }, /exactly two/);
});

test('copies keep the document information', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([100, 100]);
  doc.addPage([100, 100]);
  doc.setTitle('Annual report');
  const out = await load(await fileOf('pdf-reverse', { input: asFile('r.pdf', await doc.save()) }));
  assert.equal(out.getTitle(), 'Annual report');
});

test('n-up, booklet and resize redraw pages on new sheets', async () => {
  const input = await fixture(5, { size: [300, 400] });
  const twoUp = await call('pdf-n-up', { input, sheet: 'a4', margin: 0, gap: 0 });
  assert.deepEqual(await sizes(twoUp.files![0]!), [[841.89, 595.28], [841.89, 595.28], [841.89, 595.28]]);
  assert.deepEqual(await pageTexts(twoUp.files![0]!), ['P1 P2', 'P3 P4', 'P5'].map((t) => t));
  assert.equal((twoUp.data as any).columns, 2);
  // Each 300 x 400 page fits a 420.945 x 595.28 cell at scale 1.4032 and is centred; its text origin (50, 200) moves with it.
  const [first, second] = await textItems(twoUp.files![0]!);
  const scale = 420.945 / 300;
  assert.ok(Math.abs(first!.transform[4]! - 50 * scale) < 0.01 && Math.abs(first!.transform[5]! - ((595.28 - 400 * scale) / 2 + 200 * scale)) < 0.01);
  assert.ok(Math.abs(second!.transform[4]! - (420.945 + 50 * scale)) < 0.01);
  assert.ok(Math.abs(first!.transform[0]! - 24 * scale) < 0.01);

  // The source page objects copied for embedding are not left behind in the output.
  const sheets = await load(twoUp.files![0]!);
  const pageObjects = sheets.context.enumerateIndirectObjects().filter(([, object]) => object instanceof PDFDict && object.get(PDFName.of('Type')) === PDFName.of('Page'));
  assert.equal(pageObjects.length, 3);

  const nine = await call('pdf-n-up', { input, perSheet: '9' });
  assert.deepEqual(await sizes(nine.files![0]!), [[300, 400]]);
  assert.deepEqual([(nine.data as any).columns, (nine.data as any).rows], [3, 3]);
  await rejects('pdf-n-up', { input, margin: 200, sheet: 'a5', perSheet: '16', gap: 200 });

  // A page rotated 90 degrees is drawn the way it is displayed: 400 x 300, turned clockwise.
  const turned = await fileOf('pdf-resize', { input: await fixture(1, { rotate: [90] }), size: 'custom', width: 400, height: 300 });
  assert.deepEqual(await sizes(turned), [[400, 300]]);
  const [item] = await textItems(turned);
  // Unrotated (50, 200) is displayed at x = 200, y = 300 - 50.
  assert.ok(Math.abs(item!.transform[4]! - 200) < 0.01 && Math.abs(item!.transform[5]! - 250) < 0.01, JSON.stringify(item));
  assert.ok(Math.abs(item!.transform[1]! + 24) < 0.01, 'text runs downwards');

  const booklet = await call('pdf-booklet', { input: await fixture(6) });
  assert.deepEqual((booklet.data as any).sides, [[null, 1], [2, null], [6, 3], [4, 5]]);
  assert.equal((booklet.data as any).blanksAdded, 2);
  assert.deepEqual(await sizes(booklet.files![0]!), Array(4).fill([600, 400]));
  assert.deepEqual(await pageTexts(booklet.files![0]!), ['P1', 'P2', 'P6 P3', 'P4 P5']);

  const resized = await fileOf('pdf-resize', { input: await fixture(2, { size: [400, 300] }), size: 'a4', pages: '1' });
  assert.deepEqual(await sizes(resized), [[841.89, 595.28], [400, 300]]);
  assert.deepEqual(await sizes(await fileOf('pdf-resize', { input, size: 'letter', orientation: 'landscape', pages: '1' })), [[792, 612], ...Array(4).fill([300, 400])]);
  await rejects('pdf-resize', { input, size: 'custom', width: 0 });
});

test('crop and margins change the page boxes as displayed', async () => {
  const input = await fixture(2, { rotate: [0, 90] });
  const cropped = await load(await fileOf('pdf-crop', { input, top: 100, left: 20 }));
  assert.deepEqual(cropped.getPage(0).getMediaBox(), { x: 20, y: 0, width: 280, height: 300 });
  assert.deepEqual(cropped.getPage(0).getCropBox(), { x: 20, y: 0, width: 280, height: 300 });
  // On the page rotated 90 degrees clockwise the displayed top is the unrotated left edge and the displayed left the unrotated bottom.
  assert.deepEqual(cropped.getPage(1).getMediaBox(), { x: 100, y: 20, width: 200, height: 380 });
  const padded = await call('pdf-margins', { input, all: 10, bottom: 50, pages: '1' });
  const paddedDoc = await load(padded.files![0]!);
  assert.deepEqual(paddedDoc.getPage(0).getMediaBox(), { x: -10, y: -50, width: 320, height: 460 });
  assert.deepEqual(paddedDoc.getPage(1).getMediaBox(), { x: 0, y: 0, width: 300, height: 400 });
  assert.deepEqual((padded.data as any).changed, [{ page: 1, width: 320, height: 460 }]);
  assert.deepEqual(await pageTexts(padded.files![0]!), ['P1', 'P2']);
  await rejects('pdf-crop', { input, all: 150 }, /leaves nothing/);
  await rejects('pdf-crop', { input });
  await rejects('pdf-margins', { input, left: -5 });
});

test('stamps: page numbers, header and footer, date, Bates, watermark', async () => {
  const input = await fixture(3);
  const numbered = await fileOf('pdf-page-numbers', { input, format: 'Page {n} of {total}' });
  assert.deepEqual(await pageTexts(numbered), ['P1\nPage 1 of 3', 'P2\nPage 2 of 3', 'P3\nPage 3 of 3']);
  assert.deepEqual(await pageTexts(await fileOf('pdf-page-numbers', { input, pages: '2-', start: 10 })), ['P1', 'P2\n10', 'P3\n11']);
  // Bottom centre of a 300 pt wide page: Helvetica 10 pt "1" is 5.56 pt wide.
  const [, stamp] = await textItems(await fileOf('pdf-page-numbers', { input }));
  assert.ok(Math.abs(stamp!.transform[4]! - (300 - 5.56) / 2) < 0.01 && stamp!.transform[5] === 36);

  // Top-left of a page rotated 90 degrees: displayed (36, 300 - 36 - 7.18) is page (300 - 256.82, 36), drawn turned.
  const turned = await textItems(await fileOf('pdf-header-footer', { input: await fixture(1, { rotate: [90] }), headerLeft: 'HEAD' }));
  const head = turned.find((item) => item.str === 'HEAD')!;
  assert.ok(Math.abs(head.transform[4]! - 43.18) < 0.01 && Math.abs(head.transform[5]! - 36) < 0.01, JSON.stringify(head));
  assert.ok(Math.abs(head.transform[1]! - 10) < 0.01 && Math.abs(head.transform[0]!) < 0.01);

  const framed = await pageTexts(await fileOf('pdf-header-footer', { input, headerCenter: 'Report', footerRight: '{n}/{total}' }));
  assert.ok(framed[1]!.includes('Report') && framed[1]!.includes('2/3'));
  await rejects('pdf-header-footer', { input }, /at least one/);

  assert.ok((await pageTexts(await fileOf('pdf-add-date', { input, date: '2024-02-29', format: 'long', prefix: 'Received: ' })))[0]!.includes('Received: 29 February 2024'));
  assert.equal((await data('pdf-add-date', { input, date: '2026-03-09', format: 'long-us' })).first, 'March 9, 2026');
  assert.equal((await data('pdf-add-date', { input, date: '2026-03-09', format: 'dmy' })).first, '09/03/2026');
  assert.equal((await data('pdf-add-date', { input, date: '2026-03-09', format: 'mdy' })).first, '03/09/2026');
  assert.equal((await data('pdf-add-date', { input, date: '2026-03-09' })).first, '2026-03-09');
  await rejects('pdf-add-date', { input, date: '2023-02-29' }, /not a real calendar date/);
  await rejects('pdf-add-date', { input, date: '9 March 2026' }, /YYYY-MM-DD/);

  const bates = await call('pdf-bates', { input, prefix: 'ABC-', start: 7 });
  assert.deepEqual([(bates.data as any).first, (bates.data as any).last], ['ABC-000007', 'ABC-000009']);
  assert.ok((await pageTexts(bates.files![0]!))[2]!.includes('ABC-000009'));
  assert.equal((await data('pdf-bates', { input, digits: 3, start: 1234, suffix: '/X' })).first, '1234/X');
  await rejects('pdf-bates', { input, digits: 0 });

  const marked = await call('pdf-watermark', { input, text: 'DRAFT', pages: '1' });
  assert.deepEqual((await pageTexts(marked.files![0]!)).map((t) => t.includes('DRAFT')), [true, false, false]);
  // Auto size: 70% of min(300 / cos 45, 400 / sin 45) = 296.98 pt, divided by the width of the text at 1 pt.
  const bold = (await PDFDocument.create()).embedStandardFont(StandardFonts.HelveticaBold);
  assert.ok(Math.abs((marked.data as any).fontSizes[0] - (0.7 * 300 * Math.SQRT2) / bold.widthOfTextAtSize('DRAFT', 1)) < 0.006);
  await rejects('pdf-watermark', { input, text: '草稿' }, /contains "草", which .*English and Western European letters only/);
  await rejects('pdf-watermark', { input, text: 'x', opacity: 2 });
  await rejects('pdf-page-numbers', { input, color: 'red' }, /hex colour/);
});

test('sign places an image and images-to-pdf builds pages from images', async () => {
  const red = await png(40, 20, (ctx) => { ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, 40, 20); });
  const signed = await call('pdf-sign', { input: await fixture(2), signature: asFile('sig.png', red, 'image/png'), width: 100 });
  assert.deepEqual([(signed.data as any).page, (signed.data as any).height], [2, 50]);
  assert.equal((await data('pdf-structure', { input: signed.files![0]! })).images, 1);
  await rejects('pdf-sign', { input: await fixture(1), signature: asFile('sig.png', red, 'image/png'), x: 250, width: 100 }, /does not fit/);
  await rejects('pdf-sign', { input: await fixture(1), signature: asFile('sig.png', red, 'image/png'), page: 3 });
  await rejects('pdf-sign', { input: await fixture(1), signature: asFile('sig.png', new Uint8Array([1, 2, 3]), 'image/png') });

  const jpeg = await png(30, 60, (ctx) => { ctx.fillStyle = '#0000ff'; ctx.fillRect(0, 0, 30, 60); }, 'jpeg');
  const webp = await png(8, 8, (ctx) => { ctx.fillStyle = '#00ff00'; ctx.fillRect(0, 0, 8, 8); }, 'webp');
  const images = [asFile('one.png', red, 'image/png'), asFile('two.jpg', jpeg, 'image/jpeg'), asFile('three.webp', webp, 'image/webp')];
  const fitted = await call('images-to-pdf', { inputs: images, dpi: 72 });
  assert.equal(fitted.files![0]!.name, 'one.pdf');
  assert.deepEqual(await sizes(fitted.files![0]!), [[40, 20], [30, 60], [8, 8]]);
  assert.deepEqual(await sizes(await fileOf('images-to-pdf', { inputs: images.slice(0, 1), dpi: 144, margin: 5 })), [[30, 20]]);
  assert.deepEqual(await sizes(await fileOf('images-to-pdf', { inputs: images.slice(0, 2), pageSize: 'a4' })), [[841.89, 595.28], [595.28, 841.89]]);
  await rejects('images-to-pdf', { inputs: [asFile('x.png', new Uint8Array([0, 1, 2, 3]), 'image/png')] });

  // The JPEG comes back byte for byte; the PNG decodes to the same pixels.
  const extracted = await call('pdf-images', { input: fitted.files![0]! });
  assert.equal(extracted.files!.length, 3);
  const jpg = extracted.files!.find((f) => f.name.endsWith('.jpg'))!;
  assert.deepEqual(jpg.bytes, jpeg);
  const back = await platform.graphics!.decode(extracted.files!.find((f) => f.name.endsWith('.png'))!.bytes);
  assert.deepEqual([back.width, back.height], [40, 20]);
  assert.deepEqual([...back.context.getImageData(10, 10, 1, 1).data], [255, 0, 0, 255]);
  const spaces = await data('pdf-color-space', { input: fitted.files![0]! });
  const pictures = spaces.images.filter((m: any) => !m.usedAsMask);
  assert.deepEqual(pictures.map((m: any) => `${m.width}x${m.height} ${m.colorSpace} ${m.filter}`).sort(), ['30x60 DeviceRGB DCTDecode', '40x20 DeviceRGB FlateDecode', '8x8 DeviceRGB FlateDecode']);
  assert.deepEqual(spaces.colorSpaces, { DeviceRGB: 3 });
  assert.ok(spaces.images.every((m: any) => m.bitsPerComponent === 8));
});

test('pdf-images folds a soft mask into alpha', async () => {
  const half = await png(4, 2, (ctx) => { ctx.fillStyle = 'rgba(0, 0, 255, 1)'; ctx.fillRect(0, 0, 2, 2); });
  const pdf = await fileOf('images-to-pdf', { inputs: [asFile('half.png', half, 'image/png')] });
  const result = await call('pdf-images', { input: pdf });
  assert.equal(result.files!.length, 1);
  assert.equal((result.data as any).images[0].alpha, 'soft mask applied');
  const back = await platform.graphics!.decode(result.files![0]!.bytes);
  assert.deepEqual([...back.context.getImageData(0, 0, 1, 1).data], [0, 0, 255, 255]);
  assert.equal(back.context.getImageData(3, 1, 1, 1).data[3], 0);
  assert.match((await call('pdf-images', { input: await fixture(1) })).text, /no image objects/);
});

test('pdf-images undoes PNG predictors, writes palettes and reports what it cannot extract', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([10, 10]);
  // 4 x 2 palette indices [0 1 2 1] and [2 2 0 0], stored with the Sub filter on row one and Up on row two.
  const indexed = doc.context.stream(zlibSync(Uint8Array.of(1, 0, 1, 1, 255, 2, 2, 1, 254, 255)), {
    Type: 'XObject', Subtype: 'Image', Width: 4, Height: 2, BitsPerComponent: 8,
    ColorSpace: ['Indexed', 'DeviceRGB', 2, PDFHexString.of('ff000000ff000000ff')],
    Filter: 'FlateDecode', DecodeParms: { Predictor: 15, Colors: 1, BitsPerComponent: 8, Columns: 4 },
  });
  page.node.newXObject('Im', doc.context.register(indexed));
  const cmyk = doc.context.stream(zlibSync(new Uint8Array(4)), { Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, BitsPerComponent: 8, ColorSpace: 'DeviceCMYK', Filter: 'FlateDecode' });
  page.node.newXObject('Im', doc.context.register(cmyk));
  // 3 x 1 one-bit grey: white, black, white, packed into the top bits of one byte.
  const bits = doc.context.stream(Uint8Array.of(0b10100000), { Type: 'XObject', Subtype: 'Image', Width: 3, Height: 1, BitsPerComponent: 1, ColorSpace: 'DeviceGray' });
  page.node.newXObject('Im', doc.context.register(bits));

  const result = await call('pdf-images', { input: asFile('raw.pdf', await doc.save()) });
  const rows = (result.data as any).images;
  assert.deepEqual(rows.map((row: any) => row.extracted), [true, false, true]);
  assert.match(rows[1].reason, /DeviceCMYK/);
  const palette = await platform.graphics!.decode(result.files![0]!.bytes);
  const pixel = (surface: typeof palette, x: number, y: number) => [...surface.context.getImageData(x, y, 1, 1).data].slice(0, 3).join(',');
  assert.deepEqual([0, 1, 2, 3].map((x) => pixel(palette, x, 0)), ['255,0,0', '0,255,0', '0,0,255', '0,255,0']);
  assert.deepEqual([0, 1, 2, 3].map((x) => pixel(palette, x, 1)), ['0,0,255', '0,0,255', '255,0,0', '255,0,0']);
  const grey = await platform.graphics!.decode(result.files![1]!.bytes);
  assert.deepEqual([0, 1, 2].map((x) => pixel(grey, x, 0)), ['255,255,255', '0,0,0', '255,255,255']);
});

test('inspect: metadata, version, pages, fonts, size, attachments', async () => {
  const doc = await PDFDocument.create();
  const font = doc.embedStandardFont(StandardFonts.TimesRoman);
  doc.addPage([595.28, 841.89]).drawText('Hello', { font, size: 12, x: 20, y: 700 });
  const wide = doc.addPage([792, 612]);
  wide.setRotation(degrees(90));
  doc.setTitle('Quarterly report');
  doc.setAuthor('A. Writer');
  doc.setCreationDate(new Date(Date.UTC(2020, 0, 2, 3, 4, 5)));
  await doc.attach(new TextEncoder().encode('hello attachment'), 'note.txt', { mimeType: 'text/plain', description: 'A note' });
  const input = asFile('report.pdf', await doc.save());

  const meta = await data('pdf-inspector', { input });
  assert.equal(meta.info.title, 'Quarterly report');
  assert.equal(meta.info.author, 'A. Writer');
  assert.equal(meta.info.creationDate, '2020-01-02T03:04:05Z');
  assert.deepEqual([meta.pages, meta.version, meta.bytes], [2, '1.7', input.bytes.length]);

  assert.equal((await call('pdf-page-counter', { input })).text, '2');
  assert.deepEqual(await data('pdf-version', { input }), { file: 'report.pdf', version: '1.7', headerVersion: '1.7', catalogVersion: undefined });

  const dims = (await data('pdf-page-dimensions', { input })).pages;
  assert.deepEqual(dims[0], { page: 1, width: 595.28, height: 841.89, widthMm: 210, heightMm: 297, widthIn: 8.27, heightIn: 11.69, rotation: 0, orientation: 'portrait', size: 'A4' });
  assert.deepEqual([dims[1].width, dims[1].height, dims[1].rotation, dims[1].orientation, dims[1].size], [612, 792, 90, 'portrait', 'Letter']);

  const fonts = (await data('pdf-fonts', { input })).fonts;
  assert.deepEqual(fonts.map((f: any) => [f.name, f.type, f.encoding, f.embedded, f.subset]), [['Times-Roman', 'Type1', 'WinAnsiEncoding', false, false]]);

  const overview = await data('pdf-structure', { input });
  assert.deepEqual([overview.pages, overview.fonts, overview.images, overview.attachments, overview.formFields, overview.outline], [2, 1, 0, 1, 0, false]);

  const size = await data('pdf-size-analyzer', { input });
  assert.equal(size.breakdown.reduce((sum: number, row: any) => sum + row.bytes, 0), input.bytes.length);
  assert.equal(size.breakdown.find((row: any) => row.kind === 'attachments').count, 1);

  const attachments = await call('pdf-attachments', { input });
  assert.equal(attachments.files!.length, 1);
  assert.equal(attachments.files![0]!.name, 'note.txt');
  assert.equal(new TextDecoder().decode(attachments.files![0]!.bytes), 'hello attachment');
  assert.equal((attachments.data as any).attachments[0].description, 'A note');
  assert.match((await call('pdf-attachments', { input: await fixture(1) })).text, /no attachments/);
});

test('remove metadata, flatten, re-pack', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 200]);
  doc.setTitle('Secret title');
  doc.setAuthor('Secret author');
  const field = doc.getForm().createTextField('customer.name');
  field.setText('Ada Lovelace');
  field.addToPage(page, { x: 20, y: 100, width: 200, height: 24 });
  const input = asFile('form.pdf', await doc.save({ useObjectStreams: false }));

  const cleaned = await call('pdf-remove-metadata', { input });
  assert.ok((cleaned.data as any).removedInfo.includes('title'));
  const cleanDoc = await load(cleaned.files![0]!);
  assert.equal(cleanDoc.context.trailerInfo.Info, undefined);
  assert.equal(cleanDoc.getPageCount(), 1);
  const meta = await data('pdf-inspector', { input: cleaned.files![0]! });
  assert.deepEqual(meta.info, {});

  assert.equal((await data('pdf-structure', { input })).formFields, 1);
  const flat = await call('pdf-flatten', { input });
  assert.deepEqual((flat.data as any).fields, ['customer.name']);
  assert.equal((await data('pdf-structure', { input: flat.files![0]! })).formFields, 0);
  // The widget leaves /Annots with the field: no reference to a deleted object remains (pdf-lib leaves one).
  const flatDoc = await load(flat.files![0]!);
  for (const flatPage of flatDoc.getPages()) {
    const annots = flatPage.node.Annots();
    for (let i = 0; i < (annots?.size() ?? 0); i++) assert.notEqual(flatDoc.context.lookup(annots!.get(i)), undefined);
  }
  assert.equal((await data('pdf-structure', { input: flat.files![0]! })).annotations, 0);
  assert.ok((await pageTexts(flat.files![0]!))[0]!.includes('Ada Lovelace'));
  await rejects('pdf-flatten', { input: await fixture(1) }, /no form/);

  const packed = await call('pdf-repack', { input });
  const info = packed.data as any;
  assert.equal(info.originalBytes, input.bytes.length);
  assert.ok(info.bytes < info.originalBytes && info.changed);
  assert.equal((await load(packed.files![0]!)).getTitle(), 'Secret title');
  // A file that is already packed comes back unchanged.
  const again = await call('pdf-repack', { input: asFile('p.pdf', packed.files![0]!.bytes) });
  // pdf-compress at its lossless level does the same.
  assert.deepEqual((await call('pdf-compress', { input, level: 'lossless' })).files![0]!.bytes, packed.files![0]!.bytes);
  assert.equal((again.data as any).changed, false);
  assert.deepEqual(again.files![0]!.bytes, packed.files![0]!.bytes);
});

test('text: extract, count, html, compare', async () => {
  const input = await fileOf('text-to-pdf', { input: 'Hello brave new world\nTom & Jerry <2>\n\nSecond block\fLast page', name: 'story' });
  assert.equal(input.name, 'story.pdf');
  assert.deepEqual(await pageTexts(input), ['Hello brave new world\nTom & Jerry <2>\nSecond block', 'Last page']);
  assert.equal((await call('pdf-to-text', { input, pages: '2', pageMarkers: true })).text, '--- Page 2 ---\nLast page');
  assert.equal((await call('pdf-to-text', { input })).text, 'Hello brave new world\nTom & Jerry <2>\nSecond block\n\nLast page');
  await rejects('pdf-to-text', { input, pages: '3' });
  await rejects('pdf-to-text', { input: asFile('x.pdf', new TextEncoder().encode('not a pdf at all')) });

  const counts = await data('pdf-word-counter', { input });
  // "&" has no letter or digit, so it is not a word; "<2>" is.
  assert.deepEqual([counts.words, counts.lines, counts.pages.map((p: any) => p.words)], [11, 4, [9, 2]]);
  assert.equal((await data('pdf-word-counter', { input, pages: '2' })).characters, 9);
  assert.equal((await data('pdf-word-counter', { input, pages: '2' })).charactersNoSpaces, 8);

  const html = await fileOf('pdf-to-html', { input });
  const markup = new TextDecoder().decode(html.bytes);
  assert.equal(html.name, 'story.html');
  assert.ok(markup.includes('<section id="page-2" data-page="2">\n    <p>Last page</p>'));
  assert.ok(markup.includes('Tom &amp; Jerry &lt;2&gt;'));

  const same = await data('pdf-compare', { inputs: [input, input] });
  assert.equal(same.identical, true);
  const other = await fileOf('text-to-pdf', { input: 'Hello brave new world\nTom & Jerry <3>\n\nSecond block\fLast page\fExtra' });
  const diff = await call('pdf-compare', { inputs: [input, other] });
  assert.equal((diff.data as any).identical, false);
  assert.deepEqual((diff.data as any).pages.map((p: any) => p.status), ['changed', 'same', 'added']);
  assert.ok(diff.text.includes('- Tom & Jerry <2>') && diff.text.includes('+ Tom & Jerry <3>') && diff.text.includes('+ Extra'));
  await rejects('pdf-compare', { inputs: [input] });
});

test('text-to-pdf and markdown-to-pdf lay text out and reject non-Latin text', async () => {
  const long = Array(400).fill('word').join(' ');
  const wrapped = await fileOf('text-to-pdf', { input: long, pageSize: 'a5', fontSize: 14 });
  const doc = await load(wrapped);
  assert.ok(doc.getPageCount() > 1);
  assert.deepEqual(await sizes(wrapped).then((s) => s[0]), [419.53, 595.28]);
  assert.equal((await pageTexts(wrapped)).join(' ').split(/\s+/).length, 400);
  // Every wrapped line stays inside the 54 pt margins.
  const items = await textItems(wrapped);
  assert.ok(items.every((item) => item.transform[4]! >= 54 - 0.01));
  assert.deepEqual(await sizes(await fileOf('text-to-pdf', { input: 'x', pageSize: 'letter', orientation: 'landscape' })), [[792, 612]]);
  // One unbreakable word wider than the column is split between characters, none lost.
  const chunk = 'x'.repeat(300);
  assert.equal((await pageTexts(await fileOf('text-to-pdf', { input: chunk }))).join('').replace(/\s/g, ''), chunk);

  await rejects('text-to-pdf', { input: 'café 中文' }, /contains "中", which/);
  await rejects('text-to-pdf', { input: 'ok\nbad \u{1f600}' }, /line 2/);
  await rejects('text-to-pdf', { input: 'x', margin: 400 });
  assert.equal((await pageTexts(await fileOf('text-to-pdf', { input: 'café €5 – “quoted”' })))[0], 'café €5 – “quoted”');

  const markdown = [
    '# Title', '', 'Some **bold**, *italic* and `code` with a [link](https://example.com).', 'snake_case_name and 2 * 3 * 4 stay as written.', '',
    '- first', '- second', '  - nested', '', '1. one', '2. two', '', '> quoted', '', '```', 'let  x = 1;', '```', '', '---', '', '## Second', '', 'End \\*not italic\\*.',
  ].join('\n');
  const result = await call('markdown-to-pdf', { input: markdown, name: 'notes.pdf' });
  assert.equal(result.files![0]!.name, 'notes.pdf');
  assert.deepEqual(result.data, { file: 'notes.pdf', pages: 1, bytes: result.files![0]!.bytes.length, headings: 2, paragraphs: 2, listItems: 5, codeBlocks: 1, quotes: 1, rules: 1, tables: 0 });
  const [text] = await pageTexts(result.files![0]!);
  assert.ok(text!.replace(/\s+/g, ' ').startsWith('Title Some bold, italic and code with a link (https://example.com). snake_case_name and 2 * 3 * 4 stay as written.'), text);
  for (const expected of ['• first', '• nested', '1. one', '2. two', 'quoted', 'Second', 'End *not italic*.']) assert.ok(text!.includes(expected), `${expected} in ${text}`);
  // The heading is bold at twice the body size; emphasis switches font.
  const drawn = await textItems(result.files![0]!);
  assert.equal(drawn.find((item) => item.str === 'Title')!.transform[0], 22);
  const fonts = (await data('pdf-fonts', { input: result.files![0]! })).fonts.map((f: any) => f.name);
  for (const name of ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Courier']) assert.ok(fonts.includes(name), name);
  await rejects('markdown-to-pdf', { input: '# 日本語' }, /cannot draw: they have English and Western European letters only/);
});

test('created PDFs are reproducible', async () => {
  const args = { input: '# Same\n\ntext' };
  assert.deepEqual((await fileOf('markdown-to-pdf', args)).bytes, (await fileOf('markdown-to-pdf', args)).bytes);
  const items = { input: '[{"description":"A","unitPrice":"1.00"}]', number: '7' };
  assert.deepEqual((await fileOf('invoice-generator', items)).bytes, (await fileOf('invoice-generator', items)).bytes);
});

test('document generators compute exact totals', async () => {
  const input = JSON.stringify([
    { description: 'Widget', quantity: 3, unitPrice: '19.99' },
    { description: 'Consulting', quantity: 1.5, unitPrice: 80 },
  ]);
  const invoice = await call('invoice-generator', { input, from: 'Acme Ltd\n1 Road', to: 'Client Co', number: 'INV-001', date: '2026-12-10', discountPercent: 10, taxPercent: 8.25, taxLabel: 'VAT' });
  const figures = invoice.data as any;
  // 59.97 + 120.00 = 179.97; 10% = 17.997 -> 18.00; 8.25% of 161.97 = 13.362525 -> 13.36.
  assert.deepEqual([figures.subtotal, figures.discount, figures.tax, figures.shipping, figures.total], ['179.97', '18.00', '13.36', '0.00', '175.33']);
  assert.deepEqual(figures.items, [
    { description: 'Widget', quantity: '3', unitPrice: '19.99', amount: '59.97' },
    { description: 'Consulting', quantity: '1.5', unitPrice: '80.00', amount: '120.00' },
  ]);
  assert.equal(invoice.files![0]!.name, 'invoice-INV-001.pdf');
  const [text] = await pageTexts(invoice.files![0]!);
  for (const expected of ['INVOICE', 'Invoice no.: INV-001', 'Acme Ltd', 'BILL TO', 'Widget', '59.97', 'Discount (10%)', '-18.00', 'VAT (8.25%)', '13.36', 'Total due (USD)', '175.33']) {
    assert.ok(text!.includes(expected), `${expected} in ${text}`);
  }
  assert.equal((await load(invoice.files![0]!)).getTitle(), 'Invoice INV-001');

  // Half a cent rounds away from zero, in both directions; 0.1 + 0.2 is exactly 0.30; thousands are grouped in the PDF only.
  const total = async (items: unknown[], extra: Record<string, unknown> = {}) => (await data('bill-generator', { input: JSON.stringify(items), ...extra })).total;
  assert.equal(await total([{ description: 'a', unitPrice: '0.125' }]), '0.13');
  assert.equal(await total([{ description: 'a', unitPrice: '-0.125' }]), '-0.13');
  assert.equal(await total([{ description: 'a', unitPrice: '0.124' }]), '0.12');
  assert.equal(await total([{ description: 'a', unitPrice: 0.1 }, { description: 'b', unitPrice: 0.2 }]), '0.30');
  assert.equal(await total([{ description: 'a', quantity: '3', unitPrice: '0.333333' }]), '1.00');
  assert.equal(await total([{ description: 'a', unitPrice: '10.01' }], { taxPercent: 7.5 }), '10.76');
  assert.equal(await total([{ description: 'a', unitPrice: '100' }], { taxPercent: 20, shipping: 4.5 }), '124.50');
  assert.equal(await total([{ description: 'a', quantity: 1000, unitPrice: '1234567.89' }]), '1234567890.00');
  const big = await call('quote-generator', { input: '[{"description":"a","quantity":1000,"unitPrice":"1234567.89"}]', currency: 'EUR' });
  assert.ok((await pageTexts(big.files![0]!))[0]!.includes('Total (EUR) 1,234,567,890.00'));
  assert.ok(big.files![0]!.name === 'quote.pdf');

  const hours = await data('invoice-hours', { input: '[{"description":"Design","hours":"7.25","rate":"95.50"}]' });
  assert.deepEqual(hours.items, [{ description: 'Design', hours: '7.25', rate: '95.50', amount: '692.38' }]); // 692.375 rounds up.

  const slip = await call('packing-slip', { input: '[{"description":"Bolts","quantity":2.5,"sku":"B-1"},{"description":"Nuts","quantity":"1"}]', number: 'SO 9/1' });
  assert.equal((slip.data as any).totalQuantity, '3.5');
  assert.equal(slip.files![0]!.name, 'packing-slip-SO-9-1.pdf');
  const slipText = (await pageTexts(slip.files![0]!))[0]!;
  assert.ok(slipText.includes('PACKING SLIP') && slipText.includes('Total quantity 3.5') && !slipText.includes('Amount'));
  assert.ok(!('taxPercent' in getTool('packing-slip')!.params) && !('currency' in getTool('packing-slip')!.params));

  const expenses = await data('expense-report', { input: JSON.stringify([
    { description: 'Train', amount: '42.50', date: '2026-03-09', category: 'Travel' },
    { description: 'Taxi', amount: 18.2, category: 'Travel' },
    { description: 'Lunch', amount: '12.30', category: 'Meals' },
  ]) });
  assert.deepEqual([expenses.total, expenses.byCategory], ['73.00', { Travel: '60.70', Meals: '12.30' }]);

  for (const id of ['proforma-invoice', 'purchase-order', 'receipt-generator', 'credit-note']) {
    const out = await call(id, { input: '[{"description":"Item","quantity":2,"unitPrice":"5.05"}]' });
    assert.equal((out.data as any).total, '10.10', id);
  }
  assert.ok((await pageTexts(await fileOf('credit-note', { input: '[{"description":"Item","unitPrice":"5"}]' })))[0]!.includes('CREDIT NOTE'));

  // Tabs and line breaks in one-line fields become spaces; in multi-line fields they break the line.
  const odd = await call('invoice-generator', {
    input: '[{"description":"Widget\\tblue\\r\\nsecond line","unitPrice":"2"}]',
    number: 'INV\t7\n8', date: '\n\n\r\n', dueDate: '   \t  ', reference: 'A‑B', taxLabel: 'V\nAT', taxPercent: 10, from: 'Acme\r\nStreet\t1', notes: 'pay\fnow',
  });
  assert.equal((odd.data as any).number, 'INV 7 8');
  const oddText = (await pageTexts(odd.files![0]!))[0]!;
  for (const part of ['Invoice no.: INV 7 8', 'Reference: A-B', 'Street 1', 'Widget blue', 'second line', 'V AT (10%)', 'pay\nnow']) assert.ok(oddText.includes(part), part);
  assert.ok(!oddText.includes('Date:') && !oddText.includes('Due date'));
  const oddSlip = await call('payslip-generator', { input: '[{"description":"Basic","amount":"10"}]', payPeriod: 'Mar\t2026\n', payDate: '\n\n\r\n', employer: 'Co\r\nRoad' });
  const oddSlipText = (await pageTexts(oddSlip.files![0]!))[0]!;
  assert.ok(oddSlipText.includes('Pay period: Mar 2026') && !oddSlipText.includes('Pay date') && oddSlipText.includes('Road'));

  // A long item list runs onto more pages, with every line present.
  const many = Array.from({ length: 120 }, (_, i) => ({ description: `Line ${i + 1}`, unitPrice: '1.00' }));
  const longInvoice = await call('invoice-generator', { input: JSON.stringify(many) });
  assert.ok((longInvoice.data as any).pages >= 3);
  assert.equal((longInvoice.data as any).total, '120.00');
  const allText = (await pageTexts(longInvoice.files![0]!)).join('\n');
  assert.ok(allText.includes('Line 1\n') || allText.includes('Line 1 '));
  assert.ok(allText.includes('Line 120'));

  await rejects('invoice-generator', { input: 'not json' }, /Line 1 of "input" \("not json"\) is not a line item/);
  await rejects('invoice-generator', { input: '[{"description":"a",' }, /not valid JSON/);
  await rejects('invoice-generator', { input: '[]' }, /non-empty JSON array/);
  await rejects('invoice-generator', { input: '{"description":"a"}' });
  await rejects('invoice-generator', { input: '[{"description":"a"}]' }, /missing "unitPrice"/);
  await rejects('invoice-generator', { input: '[{"description":"a","unitPrice":1,"price":2}]' }, /unknown field "price"/);
  await rejects('invoice-generator', { input: '[{"description":"a","unitPrice":"1,000"}]' }, /plain decimal/);
  await rejects('invoice-generator', { input: '[{"description":"a","unitPrice":1e21}]' }, /plain decimal/);
  await rejects('invoice-generator', { input: '[{"description":"a","unitPrice":1,"quantity":-1}]' }, /must not be negative/);
  await rejects('invoice-generator', { input: '[{"description":"商品","unitPrice":1}]' }, /"description" of item 1 contains "商", which the PDF's built-in fonts cannot draw: they have English and Western European letters only/);
  await rejects('invoice-generator', { input: '[{"description":"a","unitPrice":1}]', number: 'INV\u0001' }, /"number" field contains a control character \(U\+0001\), which/);
  await rejects('payslip-generator', { input: '[{"description":"Pay","amount":1}]', payDate: '1 May ☃' }, /"payDate" field contains "☃"/);
  await rejects('invoice-generator', { input: '[{"description":"a","unitPrice":1}]', discountPercent: 101 });
  await rejects('expense-report', { input: '[{"description":"a","amount":"1.005"}]' }, /more than 2 decimal places/);
  await rejects('quote-generator', { input: 'a @ 1', date: '2026-02-29' }, /"date": "2026-02-29" is not a real date/);
  await rejects('quote-generator', { input: 'a @ 1', date: '2026-02-28', dueDate: '1 January 2026' }, /before the issue date/);
  await rejects('invoice-hours', { input: 'Call, 0:00, 50' }, /"hours" must be more than 0/);
});

test('document generators read one item per line, use each currency\'s decimals and number loose pages', async () => {
  // A header row is skipped; "@", commas, tabs and | all work; thousands commas in a price are dropped.
  const lines = await data('invoice-generator', { input: 'Item, Qty, Price\n2 x Design work @ 450\nWidget, 2, 19.99\nHosting\t1\t1,250.00\nSetup | 75' });
  assert.deepEqual(lines.items.map((item: any) => [item.description, item.quantity, item.amount]),
    [['Design work', '2', '900.00'], ['Widget', '2', '39.98'], ['Hosting', '1', '1250.00'], ['Setup', '1', '75.00']]);
  assert.equal(lines.total, '2264.98');
  // h:mm hours; 20 minutes stay exact sixtieths (20/60 x 90 = 30).
  const hours = await data('invoice-hours', { input: '1:30 x Design @ 80\nCall, 0:20, 90' });
  assert.deepEqual(hours.items.map((item: any) => [item.hours, item.amount]), [['1.5', '120.00'], ['0:20', '30.00']]);
  // JPY has no decimals and BHD has three.
  assert.equal((await data('invoice-generator', { input: '3 x Box @ 1000', currency: 'jpy' })).total, '3000');
  assert.equal((await data('invoice-generator', { input: '3 x Service @ 12.345', currency: 'BHD' })).total, '37.035');
  // The rupee sign, which the fonts lack, is printed as INR or Rs with a note.
  const rupee = await call('invoice-generator', { input: 'Work @ 2450', currency: '₹', notes: 'UPI ₹2450' });
  assert.equal((rupee.data as any).currency, 'INR');
  assert.match(rupee.note!, /no "₹" sign, so it is printed as (INR|Rs)/);
  const rupeeText = (await pageTexts(rupee.files![0]!))[0]!;
  for (const part of ['Total due (INR) 2,450.00', 'Work 1 2,450.00 2,450.00', 'UPI Rs 2450']) assert.ok(rupeeText.includes(part), part);
  // Every page of a long document names it and counts the pages.
  const long = await call('quote-generator', { input: Array.from({ length: 60 }, (_, i) => `Line ${i + 1}, 1, 10`).join('\n'), number: 'Q-7' });
  const pages = await pageTexts(long.files![0]!);
  pages.forEach((text, i) => assert.ok(text.includes(`QUOTE Q-7 \u00B7 Page ${i + 1} of ${pages.length}`), `page ${i + 1}`));
  assert.ok(pages.length > 1);
  // A zero total is made, with a note.
  assert.match((await call('invoice-generator', { input: 'Free sample @ 0' })).note!, /total is 0.00/);
});

/** Noise that no image codec can shrink much: width x height x channels bytes. */
function noise(width: number, height: number, channels: number, seed = 3): Uint8Array {
  const out = new Uint8Array(width * height * channels);
  let s = seed;
  for (let i = 0; i < out.length; i++) out[i] = (s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) >>> 23;
  return out;
}

test('pdf-compress shrinks pictures to the size they are drawn at, and leaves text alone', async () => {
  const doc = await PDFDocument.create();
  const font = doc.embedStandardFont(StandardFonts.Helvetica);
  // An RGB Flate image of 400 x 300 drawn 1 inch wide (72 x 54 pt): at 150 ppi it needs 150 x 113 pixels.
  const rgb = doc.context.register(doc.context.flateStream(noise(400, 300, 3), { Type: 'XObject', Subtype: 'Image', Width: 400, Height: 300, ColorSpace: 'DeviceRGB', BitsPerComponent: 8 }));
  // A grey Flate image of 300 x 300 drawn 2 inches square inside a form XObject scaled by one half: 1 inch, 150 x 150 pixels.
  const grey = doc.context.register(doc.context.flateStream(noise(300, 300, 1, 9), { Type: 'XObject', Subtype: 'Image', Width: 300, Height: 300, ColorSpace: 'DeviceGray', BitsPerComponent: 8 }));
  const formContent = doc.context.flateStream('q 144 0 0 144 0 0 cm /G Do Q', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 144, 144], Matrix: [0.5, 0, 0, 0.5, 0, 0], Resources: { XObject: { G: grey } } });
  const form = doc.context.register(formContent);
  // An image drawn nowhere is capped at 11 inches: 3000 px would become 1650 px at 150 ppi.
  const page = doc.addPage([612, 792]);
  page.drawText('Keep this text (and these) [brackets] <here>', { x: 72, y: 700, size: 14, font });
  page.node.setXObject(PDFName.of('Im1'), rgb);
  page.node.setXObject(PDFName.of('Fm1'), form);
  page.node.addContentStream(doc.context.register(doc.context.flateStream('q 72 0 0 54 100 500 cm /Im1 Do Q\nq 1 0 0 1 300 300 cm /Fm1 Do Q\nBT /F 12 Tf (not a Do: /Im1 Do) Tj ET')));
  const input = asFile('scan.pdf', await doc.save());
  const textBefore = await pageTexts(input);

  const result = await call('pdf-compress', { input });
  const info = result.data as any;
  assert.equal(info.imagesFound, 2);
  assert.equal(info.imagesChanged, 2);
  assert.ok(info.bytes < info.originalBytes);
  assert.equal(info.dpi, 150);
  const out = await load(result.files![0]!);
  const dims = (ref: any) => {
    const dict = (out.context.lookup(ref) as any).dict as PDFDict;
    return [dict.get(PDFName.of('Width'))!.toString(), dict.get(PDFName.of('Height'))!.toString(), dict.get(PDFName.of('Filter'))!.toString(), dict.get(PDFName.of('ColorSpace'))!.toString()];
  };
  assert.deepEqual(dims(rgb), ['150', '113', '/DCTDecode', '/DeviceRGB']);
  assert.deepEqual(dims(grey), ['150', '150', '/DCTDecode', '/DeviceRGB']);
  assert.deepEqual(await pageTexts(result.files![0]!), textBefore);

  // Strong: 100 ppi, quality 50.
  const strong = (await call('pdf-compress', { input, level: 'strong' })).data as any;
  assert.equal(strong.dpi, 100);
  assert.ok(strong.bytes < info.bytes);

  // A target steps down until it fits; an impossible one says how close it got.
  const fit = (await call('pdf-compress', { input, targetKb: Math.ceil(strong.bytes / 1000) })).data as any;
  assert.equal(fit.fits, true);
  assert.ok(fit.bytes <= fit.targetBytes);
  const tiny = await call('pdf-compress', { input, targetKb: 0.5 });
  assert.equal((tiny.data as any).fits, false);
  assert.match(tiny.text, /Could not reach the target of 0.5 KB/);
  await rejects('pdf-compress', { input, level: 'lossless', targetKb: 100 }, /needs pictures to be recompressed/);
});

test('pdf-compress leaves alone what it cannot safely re-encode, and a text-only PDF stays text', async () => {
  const doc = await PDFDocument.create();
  const masked = doc.context.register(doc.context.flateStream(noise(200, 200, 3), { Type: 'XObject', Subtype: 'Image', Width: 200, Height: 200, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Mask: [0, 10, 0, 10, 0, 10] }));
  const cmyk = doc.context.register(doc.context.flateStream(noise(200, 200, 4), { Type: 'XObject', Subtype: 'Image', Width: 200, Height: 200, ColorSpace: 'DeviceCMYK', BitsPerComponent: 8 }));
  const page = doc.addPage([300, 300]);
  page.node.setXObject(PDFName.of('A'), masked);
  page.node.setXObject(PDFName.of('B'), cmyk);
  page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream('q 10 0 0 10 0 0 cm /A Do Q q 10 0 0 10 50 50 cm /B Do Q')));
  const result = await call('pdf-compress', { input: asFile('odd.pdf', await doc.save()) });
  const info = result.data as any;
  assert.equal(info.imagesFound, 2);
  assert.equal(info.imagesChanged, 0);
  assert.match(result.text, /colour-key masking/);
  assert.match(result.text, /colour space DeviceCMYK is not re-encoded/);

  const plain = await fixture(2, { label: 'Text page ' });
  const text = await call('pdf-compress', { input: plain });
  assert.equal((text.data as any).imagesFound, 0);
  assert.deepEqual(await pageTexts(text.files![0]!), await pageTexts(plain));
});

test('label-maker puts each label where the sheet maker says it goes', async () => {
  // Avery L7160: first label 7.21 mm from the left and 15.15 mm from the top, 66.04 mm across, 38.1 mm down.
  const pt = (mm: number) => (mm * 72) / 25.4;
  const file = await fileOf('label-maker', { input: 'A\n\nB\n\nC\n\nD', skip: 1, fontSize: 10 });
  assert.deepEqual(await sizes(file), [[595.28, 841.89]]);
  const items = await textItems(file);
  const at = (str: string) => items.find((item) => item.str === str)!.transform;
  const padX = Math.min(pt(63.5) * 0.06, 9);
  assert.ok(Math.abs(at('A')[4]! - (pt(7.21 + 66.04) + padX)) < 0.01);
  assert.ok(Math.abs(at('C')[4]! - (pt(7.21) + padX)) < 0.01);
  assert.ok(at('C')[5]! < at('A')[5]! - pt(38.1) + 0.01 && at('C')[5]! > at('A')[5]! - pt(38.1) - 0.01);
  // 5160 on Letter: 30 per sheet, so 31 copies need two pages.
  const letter = await data('label-maker', { input: 'X', template: 'avery-5160', copies: 31 });
  assert.equal(letter.sheets, 2);
  await rejects('label-maker', { input: '\n\n' }, /no labels/);
  await rejects('label-maker', { input: 'A'.repeat(400), template: 'avery-5167' }, /too much text/);
});

test('label-maker sheet templates match the published Avery geometry and fit the page', () => {
  // [columns, rows, width, height, top, left, stepX, stepY], in mm for A4 and inches for Letter.
  // Sources are listed beside each template in src/engines/pdf/labels.ts.
  const verified: Record<string, number[]> = {
    'avery-l7160': [3, 7, 63.5, 38.1, 15.15, 7.21, 66.04, 38.1],
    'avery-l7159': [3, 8, 63.5, 33.86, 13.06, 7.21, 66.04, 33.86],
    'avery-l7161': [3, 6, 63.5, 46.56, 8.82, 7.21, 66.04, 46.56],
    'avery-l7162': [2, 8, 99.06, 33.87, 13.02, 4.67, 101.6, 33.87],
    'avery-l7163': [2, 7, 99.06, 38.1, 15.15, 4.67, 101.6, 38.1],
    'avery-l7165': [2, 4, 99.06, 67.73, 13.04, 4.67, 101.6, 67.73],
    'avery-l7173': [2, 5, 99.06, 57, 6, 4.67, 101.6, 57],
    'avery-l7651': [5, 13, 38.1, 21.17, 10.9, 4.67, 40.64, 21.17],
    'avery-5160': [3, 10, 2.625, 1, 0.5, 0.1875, 2.75, 1],
    'avery-5161': [2, 10, 4, 1, 0.5, 1 / 6, 4.1875, 1],
    'avery-5162': [2, 7, 4, 4 / 3, 5 / 6, 0.15625, 4.1875, 4 / 3],
    'avery-5163': [2, 5, 4, 2, 0.5, 0.15625, 4.1875, 2],
    'avery-5164': [2, 3, 4, 10 / 3, 0.5, 0.15625, 4.1875, 10 / 3],
    'avery-5167': [4, 20, 1.75, 0.5, 0.5, 0.3, 2.05, 0.5],
  };
  assert.deepEqual(Object.keys(LABEL_TEMPLATES).sort(), Object.keys(verified).sort());
  for (const [id, t] of Object.entries(LABEL_TEMPLATES)) {
    assert.deepEqual([t.columns, t.rows, t.width, t.height, t.top, t.left, t.stepX, t.stepY], verified[id], id);
    assert.equal(t.paper, id.startsWith('avery-l') ? 'a4' : 'letter', id);
    const [pageW, pageH] = t.unit === 'mm' ? [210, 297] : [8.5, 11];
    assert.ok(t.stepX >= t.width && t.stepY >= t.height, `${id}: pitch smaller than the label`);
    const right = pageW - (t.left + (t.columns - 1) * t.stepX + t.width);
    const bottom = pageH - (t.top + (t.rows - 1) * t.stepY + t.height);
    assert.ok(t.left >= 0 && t.top >= 0 && right >= 0 && bottom >= 0, `${id}: labels run off the page`);
    // The sheets are laid out centred on the page, except that Avery's own 5161 template puts the
    // labels 1/6 in from the left edge, leaving 0.146 in on the right.
    const tolerance = t.unit === 'mm' ? 0.05 : id === 'avery-5161' ? 0.025 : 0.001;
    assert.ok(Math.abs(right - t.left) <= tolerance && Math.abs(bottom - t.top) <= tolerance, `${id}: not centred (${right} vs ${t.left}, ${bottom} vs ${t.top})`);
  }
});

test('label-maker outlines land where the L7160 and 5160 specs put them', async () => {
  const rectangles = async (template: string) => {
    const file = await fileOf('label-maker', { input: 'A', template, outline: true });
    const doc = await load(file);
    const contents = doc.getPage(0).node.Contents()!;
    const streams = contents instanceof PDFArray ? contents.asArray().map((ref) => doc.context.lookup(ref)) : [contents];
    const text = streams.map((stream) => new TextDecoder('latin1').decode(decodePDFRawStream(stream as PDFRawStream).decode())).join('\n');
    // Each outline is a translate to the label's bottom-left corner, then a closed path round the label, stroked.
    const num = '(-?[\\d.]+)';
    const outline = new RegExp(`1 0 0 1 ${num} ${num} cm\\n(?:1 0 0 1 0 0 cm\\n)*0 0 m\\n0 ${num} l\\n${num} ${num} l\\n${num} 0 l\\nh\\nS`, 'g');
    return [...text.matchAll(outline)].map((m) => ({ x: Number(m[1]), y: Number(m[2]), width: Number(m[4]), height: Number(m[3]) }));
  };
  const mmPt = (mm: number) => (mm * 72) / 25.4;
  const a4 = await rectangles('avery-l7160');
  assert.equal(a4.length, 21);
  for (let i = 0; i < 21; i++) {
    const column = i % 3, row = Math.floor(i / 3);
    assert.ok(Math.abs(a4[i]!.x - mmPt(7.21 + column * 66.04)) < 0.01, `L7160 label ${i} x`);
    assert.ok(Math.abs(a4[i]!.y - (841.89 - mmPt(15.15 + row * 38.1 + 38.1))) < 0.01, `L7160 label ${i} y`);
    assert.ok(Math.abs(a4[i]!.width - mmPt(63.5)) < 0.01 && Math.abs(a4[i]!.height - mmPt(38.1)) < 0.01, `L7160 label ${i} size`);
  }
  // The last row ends 15.15 mm above the bottom edge, the last column 7.21 mm from the right edge.
  assert.ok(Math.abs(a4[20]!.y - mmPt(15.15)) < 0.01 && Math.abs(595.28 - (a4[20]!.x + a4[20]!.width) - mmPt(7.21)) < 0.01);
  const letter = await rectangles('avery-5160');
  assert.equal(letter.length, 30);
  for (let i = 0; i < 30; i++) {
    const column = i % 3, row = Math.floor(i / 3);
    assert.ok(Math.abs(letter[i]!.x - (13.5 + column * 198)) < 0.01, `5160 label ${i} x`);
    assert.ok(Math.abs(letter[i]!.y - (792 - 36 - (row + 1) * 72)) < 0.01, `5160 label ${i} y`);
    assert.ok(Math.abs(letter[i]!.width - 189) < 0.01 && Math.abs(letter[i]!.height - 72) < 0.01, `5160 label ${i} size`);
  }
});

test('payslip-generator adds up exactly and keeps the figures it was given', async () => {
  const slip = await data('payslip-generator', {
    input: '[{"description": "Hours", "hours": "37.5", "rate": "12.21"}, {"description": "Bonus", "amount": 0.1}, {"description": "Bonus 2", "amount": 0.2}]',
    deductions: '[{"description": "Tax", "amount": "0.3"}]',
  });
  assert.equal(slip.gross, '458.18');
  assert.equal(slip.net, '457.88');
  await rejects('payslip-generator', { input: '[]' }, /non-empty/);
  await rejects('payslip-generator', { input: '[{"description": "Pay", "amount": "1.234"}]' }, /decimal places/);
  await rejects('payslip-generator', { input: '[{"description": "Pay", "amount": "1", "bonus": 2}]' }, /unknown field "bonus"/);
});
