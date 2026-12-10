import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PDFDocument, PDFName, PDFRawStream, StandardFonts, decodePDFRawStream, degrees, rgb } from 'pdf-lib';
import { openPdfRenderer, renderPdfPage } from '../src/engines/pdf/render.ts';
import { extractText } from '../src/engines/pdf/text.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { MAX_SURFACE_PIXELS, type Surface } from '../src/platform.ts';
import { ToolError, runTool, type FileData } from '../src/registry.ts';
import { pdfRenderTools } from '../src/tools/pdf-render.ts';

const platform = await nodePlatform();
const graphics = platform.graphics!;

const call = async (id: string, args: Record<string, unknown> = {}) => {
  const tool = pdfRenderTools.find((t) => t.id === id);
  assert.ok(tool, `tool ${id} is exported`);
  return runTool(tool, args, platform);
};
const rejects = (id: string, args: Record<string, unknown>, pattern?: RegExp) =>
  assert.rejects(call(id, args), (error: unknown) => error instanceof ToolError && (!pattern || pattern.test(error.message)));
const asFile = (name: string, bytes: Uint8Array): FileData => ({ name, type: 'application/pdf', bytes });

type Rgba = [number, number, number, number];
const pixel = (surface: Surface, x: number, y: number): Rgba => [...surface.context.getImageData(x, y, 1, 1).data] as Rgba;
const RED: Rgba = [255, 0, 0, 255];
const GREEN: Rgba = [0, 255, 0, 255];
const BLUE: Rgba = [0, 0, 255, 255];
const WHITE: Rgba = [255, 255, 255, 255];
const BLACK: Rgba = [0, 0, 0, 255];
/** Lossy formats move colours a little. */
const near = (actual: Rgba, expected: Rgba, tolerance = 12) =>
  assert.ok(actual.every((v, i) => Math.abs(v - expected[i]!) <= tolerance), `pixel ${actual} is not near ${expected}`);
/** Pixels in a rectangle that are darker than mid grey. */
const darkPixels = (surface: Surface, x: number, y: number, width: number, height: number): number => {
  const { data } = surface.context.getImageData(x, y, width, height);
  let count = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i]! + data[i + 1]! + data[i + 2]! < 384 && data[i + 3]! > 128) count++;
  return count;
};

/** A 400 x 200 pt page: red 100 x 50 at the bottom-left, green 40 x 40 at the top-right. */
async function corners(): Promise<FileData> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 200]);
  page.drawRectangle({ x: 0, y: 0, width: 100, height: 50, color: rgb(1, 0, 0) });
  page.drawRectangle({ x: 360, y: 160, width: 40, height: 40, color: rgb(0, 1, 0) });
  return asFile('corners.pdf', await doc.save());
}

const texts = async (file: FileData): Promise<string[]> => (await extractText(file, platform)).map((p) => p.text);

/** Every stream of a PDF, decoded, as one Latin-1 string: what a person digging through the file could read. */
async function rawContent(file: FileData): Promise<string> {
  const doc = await PDFDocument.load(file.bytes, { updateMetadata: false });
  let out = '';
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream)) continue;
    let bytes: Uint8Array;
    try { bytes = decodePDFRawStream(object).decode(); } catch { continue; }
    out += `${Buffer.from(bytes).toString('latin1')}\n`;
  }
  return out;
}
/** pdf-lib writes drawn text as a hex string of its character codes. */
const hexOf = (text: string): string => Buffer.from(text, 'latin1').toString('hex').toUpperCase();

/** Images stored in a PDF, as "width x height". */
async function storedImages(file: FileData): Promise<string[]> {
  const doc = await PDFDocument.load(file.bytes, { updateMetadata: false });
  const sizes: string[] = [];
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (object instanceof PDFRawStream && object.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) {
      sizes.push(`${object.dict.get(PDFName.of('Width'))}x${object.dict.get(PDFName.of('Height'))}`);
    }
  }
  return sizes.sort();
}

// ---------------------------------------------------------------------------
// The renderer

test('the Node platform can render', () => {
  assert.ok(platform.pdfAssets, 'pdfAssets is present');
  assert.match(platform.pdfAssets.standardFontDataUrl, /standard_fonts\/$/);
});

test('renders at 72 DPI with one pixel per point and the PDF origin at the bottom-left', async () => {
  const page = await renderPdfPage(await corners(), 0, {}, platform);
  assert.deepEqual([page.surface.width, page.surface.height], [400, 200]);
  assert.deepEqual([page.width, page.height, page.rotation], [400, 200, 0]);
  assert.deepEqual(pixel(page.surface, 10, 190), RED);
  assert.deepEqual(pixel(page.surface, 98, 152), RED);
  assert.deepEqual(pixel(page.surface, 102, 190), WHITE);
  assert.deepEqual(pixel(page.surface, 10, 147), WHITE);
  assert.deepEqual(pixel(page.surface, 390, 10), GREEN);
  assert.deepEqual(pixel(page.surface, 355, 10), WHITE);
  assert.deepEqual(pixel(page.surface, 200, 100), WHITE);
});

test('scale and dpi set the pixel size', async () => {
  const file = await corners();
  const byDpi = await renderPdfPage(file, 0, { dpi: 144 }, platform);
  assert.deepEqual([byDpi.surface.width, byDpi.surface.height, byDpi.scaleX, byDpi.scaleY], [800, 400, 2, 2]);
  assert.deepEqual(pixel(byDpi.surface, 190, 310), RED);
  assert.deepEqual(pixel(byDpi.surface, 210, 310), WHITE);
  const byScale = await renderPdfPage(file, 0, { scale: 0.5 }, platform);
  assert.deepEqual([byScale.surface.width, byScale.surface.height], [200, 100]);
  assert.deepEqual(pixel(byScale.surface, 20, 90), RED);
});

test('background colour and transparency', async () => {
  const file = await corners();
  const yellow = await renderPdfPage(file, 0, { background: '#ffff00' }, platform);
  assert.deepEqual(pixel(yellow.surface, 200, 100), [255, 255, 0, 255]);
  assert.deepEqual(pixel(yellow.surface, 10, 190), RED);
  const clear = await renderPdfPage(file, 0, { background: null }, platform);
  assert.equal(pixel(clear.surface, 200, 100)[3], 0);
  assert.deepEqual(pixel(clear.surface, 10, 190), RED);
});

test('/Rotate turns the rendered page clockwise', async () => {
  for (const [angle, size, at] of [
    [90, [500, 300], [10, 10]], // the page's bottom-left corner is shown at the top-left
    [180, [300, 500], [290, 10]], // ... at the top-right
    [270, [500, 300], [490, 290]], // ... at the bottom-right
  ] as const) {
    const doc = await PDFDocument.create();
    const page = doc.addPage([300, 500]);
    page.drawRectangle({ x: 0, y: 0, width: 60, height: 30, color: rgb(0, 0, 1) });
    page.setRotation(degrees(angle));
    const rendered = await renderPdfPage(asFile('r.pdf', await doc.save()), 0, {}, platform);
    assert.deepEqual([rendered.surface.width, rendered.surface.height], size, `size at ${angle}`);
    assert.equal(rendered.rotation, angle);
    assert.deepEqual(pixel(rendered.surface, at[0], at[1]), BLUE, `corner at ${angle}`);
    assert.deepEqual(pixel(rendered.surface, 250, 150), WHITE);
  }
  // At 90 degrees the 60 x 30 rectangle is shown 30 wide and 60 tall.
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 500]);
  page.drawRectangle({ x: 0, y: 0, width: 60, height: 30, color: rgb(0, 0, 1) });
  page.setRotation(degrees(90));
  const { surface } = await renderPdfPage(asFile('r.pdf', await doc.save()), 0, {}, platform);
  assert.deepEqual(pixel(surface, 25, 55), BLUE);
  assert.deepEqual(pixel(surface, 35, 10), WHITE);
  assert.deepEqual(pixel(surface, 10, 65), WHITE);
});

test('page sizes other than Letter, and sizes that are not whole points', async () => {
  const doc = await PDFDocument.create();
  const a5 = doc.addPage([419.53, 595.28]);
  a5.drawRectangle({ x: 0, y: 0, width: 419.53, height: 595.28, color: rgb(0, 0, 1) });
  doc.addPage([1224, 792]); // Tabloid, landscape
  const file = asFile('sizes.pdf', await doc.save());
  const renderer = await openPdfRenderer(file, platform);
  try {
    assert.equal(renderer.pageCount, 2);
    const at72 = await renderer.render(0);
    assert.deepEqual([at72.surface.width, at72.surface.height], [420, 595]);
    // The page fills the whole-pixel surface: no background shows at the far edges.
    assert.deepEqual(pixel(at72.surface, 419, 594), BLUE);
    assert.deepEqual(pixel(at72.surface, 0, 0), BLUE);
    const at150 = await renderer.render(0, { dpi: 150 });
    assert.deepEqual([at150.surface.width, at150.surface.height], [874, 1240]);
    const tabloid = await renderer.render(1, { dpi: 36 });
    assert.deepEqual([tabloid.surface.width, tabloid.surface.height], [612, 396]);
    assert.deepEqual(await renderer.size(1), { width: 1224, height: 792, rotation: 0 });
    await assert.rejects(renderer.render(2), ToolError);
  } finally {
    await renderer.close();
  }
});

test('the crop box is what gets rendered', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 400]);
  page.drawRectangle({ x: 100, y: 100, width: 50, height: 50, color: rgb(1, 0, 0) });
  page.setCropBox(100, 100, 200, 120);
  const { surface } = await renderPdfPage(asFile('crop.pdf', await doc.save()), 0, {}, platform);
  assert.deepEqual([surface.width, surface.height], [200, 120]);
  assert.deepEqual(pixel(surface, 5, 115), RED);
  assert.deepEqual(pixel(surface, 45, 75), RED);
  assert.deepEqual(pixel(surface, 55, 115), WHITE);
});

test('text in the standard fonts, which are not embedded, is drawn', async () => {
  const samples: [StandardFonts, string][] = [
    [StandardFonts.Helvetica, 'HEHE'], [StandardFonts.HelveticaBold, 'HEHE'], [StandardFonts.TimesRoman, 'HEHE'],
    [StandardFonts.TimesRomanItalic, 'HEHE'], [StandardFonts.Courier, 'HEHE'], [StandardFonts.CourierBoldOblique, 'HEHE'],
    [StandardFonts.Symbol, 'ΩΣΠ'], [StandardFonts.ZapfDingbats, '✔✖★'],
  ];
  const doc = await PDFDocument.create();
  for (const [name, text] of samples) {
    const page = doc.addPage([300, 100]);
    page.drawText(text, { x: 20, y: 20, size: 60, font: doc.embedStandardFont(name) });
  }
  const file = asFile('fonts.pdf', await doc.save());
  const renderer = await openPdfRenderer(file, platform);
  try {
    for (let i = 0; i < samples.length; i++) {
      const { surface, missingFonts } = await renderer.render(i);
      assert.deepEqual(missingFonts, [], `${samples[i]![0]}: drawn from pdf.js's font data, not a system substitute`);
      // Glyphs 60 pt tall cover thousands of pixels; a font that failed to load would leave the page white.
      const ink = darkPixels(surface, 0, 0, 300, 100);
      assert.ok(ink > 1200, `${samples[i]![0]}: ${ink} dark pixels`);
      assert.equal(darkPixels(surface, 0, 85, 300, 15), 0, `${samples[i]![0]}: nothing below the baseline area`);
    }
    // The upright stem of the first "H" in Helvetica: black inside the glyph, white beside it.
    const { surface } = await renderer.render(0);
    assert.ok(darkPixels(surface, 24, 40, 8, 30) > 100);
    assert.deepEqual(pixel(surface, 10, 50), WHITE);
  } finally {
    await renderer.close();
  }

  // Without the font files the same page is flagged, and the tool says so.
  const broken = { ...platform, pdfAssets: { ...platform.pdfAssets!, standardFontDataUrl: '/nonexistent-directory/' } };
  const flagged = await renderPdfPage(file, 0, {}, broken);
  assert.deepEqual(flagged.missingFonts, ['Helvetica']);
  const result = await runTool(pdfRenderTools.find((t) => t.id === 'pdf-to-png')!, { input: file, pages: '1', dpi: 72 }, broken);
  assert.match(result.text, /WARNING: no glyph data for 1 font \(Helvetica\)/);
  assert.doesNotMatch((await call('pdf-to-png', { input: file, dpi: 72 })).text, /WARNING/);
});

test('text runs are located on the displayed page', async () => {
  const doc = await PDFDocument.create();
  const font = doc.embedStandardFont(StandardFonts.Helvetica);
  const page = doc.addPage([400, 200]);
  page.drawText('Marker', { x: 50, y: 100, size: 20, font });
  const width = font.widthOfTextAtSize('Marker', 20);
  const renderer = await openPdfRenderer(asFile('t.pdf', await doc.save()), platform);
  try {
    const runs = (await renderer.text(0)).filter((run) => run.text.trim() !== '');
    assert.equal(runs.length, 1);
    const { box } = runs[0]!;
    assert.equal(runs[0]!.text, 'Marker');
    assert.ok(Math.abs(box.x - 50) < 0.01 && Math.abs(box.width - width) < 0.5, `x ${box.x} width ${box.width}`);
    // Baseline at 100 pt from the bottom = 100 from the top; the box runs from 1.0 size above to 0.3 below.
    assert.ok(Math.abs(box.y - 80) < 0.01 && Math.abs(box.height - 26) < 0.01, `y ${box.y} height ${box.height}`);
  } finally {
    await renderer.close();
  }
});

test('renderer errors', async () => {
  await assert.rejects(renderPdfPage(asFile('x.pdf', new TextEncoder().encode('not a pdf at all')), 0, {}, platform), /could not be read as a PDF/);
  const file = await corners();
  await assert.rejects(renderPdfPage(file, 3, {}, platform), /outside this document/);
  await assert.rejects(renderPdfPage(file, 0, { scale: 0 }, platform), ToolError);
  // 400 x 200 pt at scale 40 is 16000 x 8000 = 128 megapixels.
  assert.ok(16000 * 8000 > MAX_SURFACE_PIXELS);
  await assert.rejects(renderPdfPage(file, 0, { scale: 40 }, platform), /megapixels; use \d+ DPI or less/);
  await assert.rejects(openPdfRenderer(file, { pdfReader: platform.pdfReader }), /needs "graphics"/);
  await assert.rejects(openPdfRenderer(file, { pdfReader: platform.pdfReader, graphics }), /needs "pdfAssets"/);
});

// ---------------------------------------------------------------------------
// PDF to images

/** Three pages, 200 x 100 pt, each with a full-width band in its own colour along the top. */
async function bands(): Promise<FileData> {
  const doc = await PDFDocument.create();
  for (const colour of [rgb(1, 0, 0), rgb(0, 1, 0), rgb(0, 0, 1)]) {
    doc.addPage([200, 100]).drawRectangle({ x: 0, y: 60, width: 200, height: 40, color: colour });
  }
  return asFile('bands.pdf', await doc.save());
}

test('pdf-to-png: one image per page, named by page', async () => {
  const result = await call('pdf-to-png', { input: await bands(), dpi: 72 });
  assert.deepEqual(result.files!.map((f) => [f.name, f.type]), [['bands-p1.png', 'image/png'], ['bands-p2.png', 'image/png'], ['bands-p3.png', 'image/png']]);
  const expected = [RED, GREEN, BLUE];
  for (let i = 0; i < 3; i++) {
    const surface = await graphics.decode(result.files![i]!.bytes);
    assert.deepEqual([surface.width, surface.height], [200, 100]);
    assert.deepEqual(pixel(surface, 100, 20), expected[i]);
    assert.deepEqual(pixel(surface, 100, 80), WHITE);
  }
  const data = result.data as { pageCount: number; images: { page: number; width: number; height: number; bytes: number }[] };
  assert.equal(data.pageCount, 3);
  assert.deepEqual(data.images.map((i) => [i.page, i.width, i.height]), [[1, 200, 100], [2, 200, 100], [3, 200, 100]]);
  assert.equal(data.images[0]!.bytes, result.files![0]!.bytes.length);
  assert.match(result.text, /3 pages of bands\.pdf rendered at 72 DPI/);
});

test('pdf-to-images: page ranges, the default 150 DPI and each format', async () => {
  const input = await bands();
  const some = await call('pdf-to-images', { input, pages: '1,3-' });
  assert.deepEqual(some.files!.map((f) => f.name), ['bands-p1.png', 'bands-p3.png']);
  const first = await graphics.decode(some.files![0]!.bytes);
  assert.deepEqual([first.width, first.height], [417, 208]); // round(200 x 150 / 72), round(100 x 150 / 72)
  assert.deepEqual(pixel(await graphics.decode(some.files![1]!.bytes), 200, 40), BLUE);

  const jpeg = await call('pdf-to-images', { input, format: 'jpeg', pages: '2', dpi: 72 });
  assert.deepEqual([jpeg.files![0]!.name, jpeg.files![0]!.type], ['bands-p2.jpg', 'image/jpeg']);
  assert.deepEqual([...jpeg.files![0]!.bytes.subarray(0, 3)], [0xff, 0xd8, 0xff]);
  near(pixel(await graphics.decode(jpeg.files![0]!.bytes), 100, 20), GREEN);

  const webp = await call('pdf-to-images', { input, format: 'webp', pages: '3', dpi: 72 });
  assert.equal(webp.files![0]!.name, 'bands-p3.webp');
  assert.equal(Buffer.from(webp.files![0]!.bytes.subarray(8, 12)).toString('latin1'), 'WEBP');
  near(pixel(await graphics.decode(webp.files![0]!.bytes), 100, 20), BLUE);
});

test('pdf-to-jpg and pdf-to-webp presets, background and transparency', async () => {
  const input = await bands();
  const jpg = await call('pdf-to-jpg', { input, pages: '1', dpi: 72, background: '#00f' });
  assert.equal(jpg.files![0]!.name, 'bands-p1.jpg');
  const surface = await graphics.decode(jpg.files![0]!.bytes);
  near(pixel(surface, 100, 80), BLUE); // the empty part of the page shows the background
  near(pixel(surface, 100, 20), RED);

  const webp = await call('pdf-to-webp', { input, pages: '1', dpi: 72, background: 'transparent', quality: 100 });
  const clear = await graphics.decode(webp.files![0]!.bytes);
  assert.equal(pixel(clear, 100, 80)[3], 0);
  near(pixel(clear, 100, 20), RED);

  const png = await call('pdf-to-png', { input, pages: '2', dpi: 72, background: 'transparent' });
  const clearPng = await graphics.decode(png.files![0]!.bytes);
  assert.deepEqual(pixel(clearPng, 100, 80), [0, 0, 0, 0]);
  assert.deepEqual(pixel(clearPng, 100, 20), GREEN);

  await rejects('pdf-to-jpg', { input, background: 'transparent' }, /JPEG has no transparency/);
  await rejects('pdf-to-png', { input, format: 'jpeg' }, /unknown parameter "format"/);
});

test('pdf-to-images: file names sort in page order, and bad input is rejected', async () => {
  const doc = await PDFDocument.create();
  for (let i = 0; i < 12; i++) doc.addPage([40, 40]);
  const twelve = asFile('twelve.pdf', await doc.save());
  const result = await call('pdf-to-images', { input: twelve, pages: '2,11', dpi: 72 });
  assert.deepEqual(result.files!.map((f) => f.name), ['twelve-p02.png', 'twelve-p11.png']);

  const input = await bands();
  await rejects('pdf-to-images', { input, pages: '4' }, /outside this document/);
  await rejects('pdf-to-images', { input, dpi: 5 }, /"dpi" must be between 18 and 1200/);
  await rejects('pdf-to-images', { input, quality: 0 }, /"quality"/);
  await rejects('pdf-to-images', { input, background: 'blue' }, /hex colour/);
  await rejects('pdf-to-images', { input: asFile('x.pdf', new Uint8Array([1, 2, 3])) }, /could not be read as a PDF/);
  const big = await PDFDocument.create();
  big.addPage([14400, 14400]);
  await rejects('pdf-to-images', { input: asFile('big.pdf', await big.save()), dpi: 72 }, /over the limit of 64 megapixels; use 40 DPI or less/);
});

// ---------------------------------------------------------------------------
// Redaction

const SECRET = 'SSN 078-05-1120';

/**
 * Page 1 (400 x 300): a secret line, a harmless line and a red square. Page 2 (400 x 300): public text and a
 * link back to page 1. Page 3 (300 x 500, rotated 90): another secret line.
 */
async function sensitive(): Promise<FileData> {
  const doc = await PDFDocument.create();
  doc.setTitle('Quarterly report');
  const font = doc.embedStandardFont(StandardFonts.Helvetica);
  const one = doc.addPage([400, 300]);
  one.drawText(SECRET, { x: 40, y: 240, size: 18, font });
  one.drawText('Harmless first page line', { x: 40, y: 150, size: 18, font });
  one.drawRectangle({ x: 300, y: 0, width: 100, height: 100, color: rgb(1, 0, 0) });
  const two = doc.addPage([400, 300]);
  two.drawText('Public text on page two', { x: 40, y: 240, size: 18, font });
  const link = doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [40, 230, 200, 260], Border: [0, 0, 0], Dest: [one.ref, 'Fit'] });
  two.node.set(PDFName.of('Annots'), doc.context.obj([doc.context.register(link)]));
  const three = doc.addPage([300, 500]);
  three.setRotation(degrees(90));
  three.drawText('Code name BLUEBIRD here', { x: 40, y: 400, size: 18, font });
  return asFile('report.pdf', await doc.save());
}

test('pdf-redact by region: the text is gone from the file, other pages keep theirs', async () => {
  const input = await sensitive();
  assert.ok((await rawContent(input)).includes(hexOf(SECRET)), 'the fixture stores the secret as text');
  assert.equal((await texts(input))[0], `${SECRET}\nHarmless first page line`);

  // The secret's baseline is 240 pt up; cover from 232 to 262.
  const result = await call('pdf-redact', { input, regions: '1 30 232 220 30', dpi: 72 });
  const out = result.files![0]!;
  assert.equal(out.name, 'report-redacted.pdf');

  const after = await texts(out);
  assert.deepEqual(after, ['', 'Public text on page two', 'Code name BLUEBIRD here']);
  const raw = await rawContent(out);
  assert.ok(!raw.includes(hexOf(SECRET)) && !raw.includes(hexOf('Harmless')), 'no content stream of page 1 survives, even though page 2 links to it');
  assert.ok(raw.includes(hexOf('Public text on page two')));
  assert.ok(!Buffer.from(out.bytes).toString('latin1').includes(SECRET));

  const doc = await PDFDocument.load(out.bytes);
  assert.equal(doc.getPageCount(), 3);
  assert.deepEqual(doc.getPages().map((p) => [p.getWidth(), p.getHeight(), p.getRotation().angle]), [[400, 300, 0], [400, 300, 0], [300, 500, 90]]);
  assert.equal(doc.getTitle(), 'Quarterly report');
  assert.deepEqual(await storedImages(out), ['400x300']);

  const { surface } = await renderPdfPage(out, 0, {}, platform);
  near(pixel(surface, 100, 50), BLACK); // inside the region: 300 - 262 = 38 to 68 from the top
  near(pixel(surface, 35, 67), BLACK);
  near(pixel(surface, 245, 40), BLACK);
  near(pixel(surface, 100, 30), WHITE); // above it
  near(pixel(surface, 260, 50), WHITE); // right of it
  near(pixel(surface, 350, 250), RED); // the rest of the page is still there as a picture
  assert.ok(darkPixels(surface, 40, 130, 220, 30) > 200, 'the harmless line is still visible');

  const data = result.data as { redactedPages: number[]; regions: number; pages: number; boxes: { page: number; imagePixels: number[]; rectangles: object[] }[] };
  assert.deepEqual([data.redactedPages, data.regions, data.pages], [[1], 1, 3]);
  assert.deepEqual(data.boxes, [{ page: 1, imagePixels: [400, 300], rectangles: [{ x: 30, y: 38, width: 220, height: 30 }] }]);
  assert.match(result.text, /Redacted 1 page \(1\)/);
});

test('pdf-redact: top-left origin, JSON regions, colour, PNG pages and rotated pages', async () => {
  const input = await sensitive();
  // Page 3 is 300 x 500 rotated 90: displayed 500 wide, 300 high. Regions are given on the displayed page.
  const result = await call('pdf-redact', {
    input, origin: 'top-left', color: '#00ff00', imageFormat: 'png', dpi: 144,
    regions: JSON.stringify([{ page: 3, x: 0, y: 0, width: 50, height: 20 }, { page: 3, x: 450, y: 250, width: 100, height: 100 }]),
  });
  const out = result.files![0]!;
  const doc = await PDFDocument.load(out.bytes);
  assert.deepEqual(doc.getPages().map((p) => [p.getWidth(), p.getHeight(), p.getRotation().angle]), [[400, 300, 0], [400, 300, 0], [500, 300, 0]]);
  assert.deepEqual(await storedImages(out), ['1000x600']);
  assert.deepEqual(await texts(out), [`${SECRET}\nHarmless first page line`, 'Public text on page two', '']);
  const { surface } = await renderPdfPage(out, 2, {}, platform);
  assert.deepEqual([surface.width, surface.height], [500, 300]);
  assert.deepEqual(pixel(surface, 25, 10), GREEN);
  assert.deepEqual(pixel(surface, 48, 18), GREEN);
  assert.deepEqual(pixel(surface, 52, 10), WHITE);
  assert.deepEqual(pixel(surface, 25, 22), WHITE);
  assert.deepEqual(pixel(surface, 475, 275), GREEN); // the second region is clipped to the page
  assert.deepEqual(pixel(surface, 445, 275), WHITE);

  // The same first region from the bottom-left: y = 300 - 20.
  const bottom = await call('pdf-redact', { input, regions: '3, 0, 280, 50, 20  # comment', dpi: 72, imageFormat: 'png' });
  const again = await renderPdfPage(bottom.files![0]!, 2, {}, platform);
  assert.deepEqual(pixel(again.surface, 25, 10), BLACK);
  assert.deepEqual(pixel(again.surface, 25, 22), WHITE);
});

test('pdf-redact by search text: matched runs are covered and counted', async () => {
  const input = await sensitive();
  const result = await call('pdf-redact', { input, search: '078-05-1120\nbluebird\nnot in the file', dpi: 72, imageFormat: 'png' });
  const out = result.files![0]!;
  assert.deepEqual(await texts(out), ['', 'Public text on page two', '']);
  const data = result.data as { redactedPages: number[]; matches: number; textRunsCovered: number; search: { term: string; matches: number; pages: number[] }[] };
  assert.deepEqual(data.redactedPages, [1, 3]);
  assert.equal(data.matches, 2);
  assert.equal(data.textRunsCovered, 2);
  assert.deepEqual(data.search, [
    { term: '078-05-1120', matches: 1, pages: [1] },
    { term: 'bluebird', matches: 1, pages: [3] },
    { term: 'not in the file', matches: 0, pages: [] },
  ]);
  assert.match(result.text, /"078-05-1120": 1 match on page 1/);
  assert.match(result.text, /WARNING: no match for "not in the file"/);

  // Page 1: the whole secret run is black (baseline 240 pt up = 60 from the top, 18 pt text from x = 40).
  const one = await renderPdfPage(out, 0, {}, platform);
  assert.equal(darkPixels(one.surface, 40, 44, 120, 18), 120 * 18);
  assert.deepEqual(pixel(one.surface, 42, 62), BLACK); // descender space below the baseline is covered too
  assert.deepEqual(pixel(one.surface, 30, 50), WHITE);
  assert.ok(darkPixels(one.surface, 40, 130, 220, 30) > 200, 'the other line on the page is untouched');
  assert.ok(darkPixels(one.surface, 40, 130, 220, 30) < 220 * 30 / 2);
  // Page 3 is rotated: its line runs down the displayed page at x = 400 (page y) and from y = 40.
  const three = await renderPdfPage(out, 2, {}, platform);
  assert.deepEqual(pixel(three.surface, 405, 100), BLACK);
  assert.deepEqual(pixel(three.surface, 405, 30), WHITE);
  assert.deepEqual(pixel(three.surface, 380, 100), WHITE);
  assert.deepEqual(pixel(three.surface, 425, 100), WHITE);
});

test('pdf-redact search: case, whitespace, page limits and text split across runs', async () => {
  const input = await sensitive();
  await rejects('pdf-redact', { input, search: 'bluebird', matchCase: true }, /No occurrence of "bluebird" was found.*nothing was redacted/);
  await rejects('pdf-redact', { input, search: 'BLUEBIRD', pages: '1-2' }, /No occurrence/);
  const spaced = await call('pdf-redact', { input, search: '  code   NAME bluebird ', dpi: 72 });
  assert.deepEqual((spaced.data as { redactedPages: number[] }).redactedPages, [3]);

  // One phrase drawn as two separate runs on a line, and repeated on the next line.
  const doc = await PDFDocument.create();
  doc.setTitle('About Jane Roe');
  const font = doc.embedStandardFont(StandardFonts.Helvetica);
  const page = doc.addPage([400, 200]);
  page.drawText('Patient: Jane', { x: 20, y: 150, size: 14, font });
  page.drawText('Roe, aged 40', { x: 20 + font.widthOfTextAtSize('Patient: Jane ', 14), y: 150, size: 14, font });
  page.drawText('Signed by Jane Roe', { x: 20, y: 100, size: 14, font });
  page.drawText('Unrelated last line', { x: 20, y: 50, size: 14, font });
  const result = await call('pdf-redact', { input: asFile('split.pdf', await doc.save()), search: 'jane roe', dpi: 72, imageFormat: 'png' });
  const data = result.data as { matches: number; textRunsCovered: number; termsInDocumentInfo: string[] };
  assert.equal(data.matches, 2);
  assert.ok(data.textRunsCovered >= 2);
  assert.deepEqual(data.termsInDocumentInfo, ['jane roe']);
  assert.match(result.text, /WARNING: "jane roe" also appears in the document information/);
  const { surface } = await renderPdfPage(result.files![0]!, 0, {}, platform);
  assert.deepEqual(pixel(surface, 30, 45), BLACK); // first line, first run
  assert.deepEqual(pixel(surface, 150, 45), BLACK); // first line, second run
  assert.deepEqual(pixel(surface, 60, 95), BLACK); // second line
  assert.ok(darkPixels(surface, 20, 135, 200, 20) < 800, 'the unrelated line is not covered');
  assert.ok(darkPixels(surface, 20, 135, 200, 20) > 50, 'and is still drawn');
});

test('pdf-redact removes an image that a kept page only inherits from shared resources', async () => {
  const picture = graphics.create(7, 5);
  picture.context.fillStyle = '#123456';
  picture.context.fillRect(0, 0, 7, 5);
  const both = graphics.create(9, 4);
  both.context.fillStyle = '#00ff00';
  both.context.fillRect(0, 0, 9, 4);

  const doc = await PDFDocument.create();
  const secret = await doc.embedPng(await graphics.encode(picture, 'png'));
  const logo = await doc.embedPng(await graphics.encode(both, 'png'));
  const one = doc.addPage([200, 200]);
  one.drawImage(secret, { x: 20, y: 20, width: 70, height: 50 });
  one.drawImage(logo, { x: 100, y: 150, width: 90, height: 40 });
  const two = doc.addPage([200, 200]);
  two.drawImage(logo, { x: 100, y: 150, width: 90, height: 40 });
  // Page 2 lists page 1's picture in its resources without drawing it, as files with one shared resource dictionary do.
  two.node.setXObject(PDFName.of('Unused'), secret.ref);
  const input = asFile('shared.pdf', await doc.save());
  assert.deepEqual(await storedImages(input), ['7x5', '9x4']);

  const result = await call('pdf-redact', { input, regions: '1 0 0 10 10', dpi: 72, imageFormat: 'png' });
  const out = result.files![0]!;
  assert.deepEqual(await storedImages(out), ['200x200', '9x4']);
  const two2 = await renderPdfPage(out, 1, {}, platform);
  assert.deepEqual(pixel(two2.surface, 150, 30), GREEN); // page 2 still draws the image it does use
});

test('pdf-redact rejects input it cannot act on', async () => {
  const input = await sensitive();
  await rejects('pdf-redact', { input }, /Nothing to redact/);
  await rejects('pdf-redact', { input, regions: '1 10 10 50' }, /line 1 .* is not five numbers/);
  await rejects('pdf-redact', { input, regions: '4 10 10 50 50' }, /page 4 is outside this document/);
  await rejects('pdf-redact', { input, regions: '1 10 10 0 50' }, /greater than 0/);
  await rejects('pdf-redact', { input, regions: '1 500 10 20 20' }, /lies entirely outside page 1, which is 400 x 300 points/);
  await rejects('pdf-redact', { input, regions: '[{"page":1,"x":1}]' }, /needs numeric page, x, y, width and height/);
  await rejects('pdf-redact', { input, regions: '[oops' }, /not valid JSON/);
  await rejects('pdf-redact', { input, regions: '1 0 0 10 10', color: 'black' }, /hex colour/);
  await rejects('pdf-redact', { input, regions: '1 0 0 10 10', dpi: 5000 }, /"dpi"/);
  await rejects('pdf-redact', { input, regions: '1 0 0 10 10', padding: -1 }, /"padding"/);
  await rejects('pdf-redact', { input: asFile('x.pdf', new TextEncoder().encode('hello')), regions: '1 0 0 10 10' }, /not a PDF/);
});
