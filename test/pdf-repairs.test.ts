// PDFs built object by object to reach the corners the probe found: check boxes without appearances,
// field and page trees that loop, Type 3 fonts, phone photos with an EXIF orientation.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pdfjsError } from '../src/errors.ts';
import { getTool, runTool, ToolError, type FileData } from '../src/index.ts';
import { nodePlatform } from '../src/node/platform.ts';

const platform = await nodePlatform();
const call = (id: string, args: Record<string, unknown>) => runTool(getTool(id)!, args, platform);
const refuses = (id: string, args: Record<string, unknown>, pattern: RegExp) =>
  assert.rejects(call(id, args), (error: unknown) => error instanceof ToolError && pattern.test(error.message));

/** A PDF from numbered object bodies (object 1 first), with a correct cross-reference table. */
function rawPdf(name: string, objects: string[], root: number): FileData {
  let body = '%PDF-1.6\n';
  const offsets: number[] = [];
  objects.forEach((object, i) => {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root ${root} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return { name, type: 'application/pdf', bytes: new TextEncoder().encode(body) };
}

/** A one-page form whose fields are objects 4 on, listed in /Fields as given. */
function form(name: string, fields: string[], listed = fields.map((_, i) => i + 4)): FileData {
  const annots = fields.map((_, i) => `${i + 4} 0 R`).join(' ');
  return rawPdf(name, [
    `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [${listed.map((n) => `${n} 0 R`).join(' ')}] >> >>`,
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [${annots}] >>`,
    ...fields,
  ], 1);
}

const checkbox = (title: string, extra: string) => `<< /Type /Annot /Subtype /Widget /FT /Btn /T (${title}) /Rect [10 10 30 30] /P 3 0 R ${extra} >>`;

test('pdf-form-data-export reads a check box from /V, and from /AS only when there is no /V', async () => {
  const file = form('boxes.pdf', [
    checkbox('v-yes-no-ap', '/V /Yes /AS /Yes'),
    checkbox('v-off-as-yes', '/V /Off /AS /Yes'),
    checkbox('no-v-as-yes', '/AS /Yes'),
    checkbox('no-v-as-off', '/AS /Off'),
    checkbox('v-on-with-ap', '/V /On /AS /On /AP << /N << /On 10 0 R /Off 10 0 R >> >>'),
    '<< /Length 0 >>\nstream\n\nendstream',
  ], [4, 5, 6, 7, 8]);
  const { data } = await call('pdf-form-data-export', { inputs: [file], format: 'json' });
  assert.deepEqual((data as { records: { fields: Record<string, boolean> }[] }).records[0]!.fields,
    { 'v-yes-no-ap': true, 'v-off-as-yes': false, 'no-v-as-yes': true, 'no-v-as-off': false, 'v-on-with-ap': true });
});

test('a form field tree that loops is refused, not a stack overflow', async () => {
  const kidsLoop = form('kids.pdf', ['<< /FT /Tx /T (a) /Kids [4 0 R] /Rect [0 0 1 1] /P 3 0 R >>']);
  await refuses('pdf-form-data-export', { inputs: [kidsLoop] }, /^The form in kids\.pdf could not be read; its field tree loops back on itself/);
  const deeper = form('deeper.pdf', ['<< /FT /Tx /T (a) /Kids [5 0 R] >>', '<< /T (b) /Parent 4 0 R /Kids [4 0 R] >>'], [4]);
  await refuses('pdf-form-data-export', { inputs: [deeper] }, /field tree loops/);
  const parents = form('parents.pdf', ['<< /FT /Tx /T (a) /Parent 5 0 R /Rect [0 0 1 1] /P 3 0 R >>', '<< /T (b) /Parent 4 0 R >>'], [4]);
  await refuses('pdf-form-data-export', { inputs: [parents] }, /field tree loops/);
  await refuses('pdf-mail-merge', { template: kidsLoop, data: 'a\n1' }, /field tree loops/);
  // A field shared by two parents is not a loop.
  const shared = form('shared.pdf', ['<< /T (p) /Kids [6 0 R] >>', '<< /T (q) /Kids [6 0 R] >>', '<< /FT /Tx /T (c) /V (x) /Rect [0 0 1 1] /P 3 0 R >>'], [4, 5]);
  assert.ok(await call('pdf-form-data-export', { inputs: [shared] }));
});

const cyclic = (): FileData => rawPdf('cyclic.pdf', [
  '<< /Type /Pages /Kids [2 0 R] /Count 2 /MediaBox [0 0 200 200] >>',
  '<< /Type /Pages /Parent 1 0 R /Kids [4 0 R 1 0 R] /Count 2 >>',
  '<< /Length 20 >>\nstream\n0 g 10 10 20 20 re f\nendstream',
  '<< /Type /Page /Parent 2 0 R /Contents 3 0 R >>',
  '<< /Type /Catalog /Pages 1 0 R >>',
], 5);

test('a page tree that loops is a ToolError in the tools that read pages with pdf.js', async () => {
  for (const id of ['pdf-to-images', 'pdf-to-markdown', 'pdf-to-html', 'pdf-to-text', 'pdf-to-tiff', 'pdf-to-csv']) {
    await refuses(id, { input: cyclic() }, /^cyclic\.pdf could not be read as a PDF/);
  }
});

test('pdf.js file errors become ToolErrors; other errors are left alone', () => {
  const failure = Object.assign(new Error('Pages tree contains circular reference.'), { name: 'UnknownErrorException' });
  assert.equal(pdfjsError(failure, 'a.pdf')?.message, 'a.pdf could not be read as a PDF (Pages tree contains circular reference); the file is damaged or is not a PDF');
  assert.match(pdfjsError(Object.assign(new Error('x'), { name: 'PasswordException' }))!.message, /^The PDF is password-protected/);
  assert.equal(pdfjsError(new TypeError('x is undefined')), undefined);
  assert.equal(pdfjsError(new ToolError('already clear')), undefined);
});

test('pdf-size-analyzer counts Type 3 glyph procedures as fonts', async () => {
  const file = rawPdf('type3.pdf', [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type3 /FontBBox [0 0 1000 1000] /FontMatrix [0.001 0 0 0.001 0 0] /CharProcs 7 0 R /Encoding << /Differences [65 /a] >> /FirstChar 65 /LastChar 65 /Widths [1000] >>',
    '<< /Length 31 >>\nstream\n1000 0 0 0 1000 1000 d1 0 0 m f\nendstream',
    '<< /Length 28 >>\nstream\nBT /F1 12 Tf 10 10 Td (A) Tj ET\nendstream',
    '<< /a 5 0 R >>',
  ], 1);
  const { data } = await call('pdf-size-analyzer', { input: file });
  const kinds = Object.fromEntries((data as { breakdown: { kind: string; count?: number }[] }).breakdown.map((row) => [row.kind, row.count]));
  assert.equal(kinds.fonts, 1);
  assert.equal(kinds['other streams'], 0);
});

/** A JPEG `width` x `height`, red on its left half, white on its right, with an EXIF orientation tag. */
async function jpegWithOrientation(width: number, height: number, orientation: number): Promise<FileData> {
  const graphics = platform.graphics!;
  const surface = graphics.create(width, height);
  const ctx = surface.context as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#ff0000';
  ctx.fillRect(0, 0, width / 2, height);
  const jpeg = await graphics.encode(surface, 'jpeg', 0.95);
  // APP1 "Exif": a big-endian TIFF block holding one IFD entry, Orientation (0x0112), SHORT.
  const tiff = [0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
  const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const app1 = [0xff, 0xe1, (exif.length + 2) >> 8, (exif.length + 2) & 255, ...exif];
  return { name: 'phone.jpg', type: 'image/jpeg', bytes: new Uint8Array([0xff, 0xd8, ...app1, ...jpeg.slice(2)]) };
}

test('images-to-pdf places a phone photo upright by its EXIF orientation, page size included', async () => {
  const result = await call('images-to-pdf', { inputs: [await jpegWithOrientation(80, 40, 6)], dpi: 72 });
  assert.deepEqual((result.data as { images: unknown[] }).images, [{ image: 'phone.jpg', widthPx: 40, heightPx: 80, pageWidth: 40, pageHeight: 80, dpi: 72 }]);
  // Orientation 6 turns the stored picture a quarter turn clockwise: its red left half ends up on top.
  const png = (await call('pdf-to-images', { input: result.files![0]!, dpi: 72, format: 'png' })).files![0]!;
  const page = await platform.graphics!.decode(png.bytes);
  assert.deepEqual([page.width, page.height], [40, 80]);
  const pixel = (x: number, y: number) => [...page.context.getImageData(x, y, 1, 1).data.slice(0, 3)];
  const red = ([r, g, b]: number[]) => r! > 200 && g! < 60 && b! < 60;
  assert.ok(red(pixel(20, 10)), `top is red: ${pixel(20, 10)}`);
  assert.ok(!red(pixel(20, 70)), `bottom is white: ${pixel(20, 70)}`);
  // On paper, "auto" turns the page to match the upright picture.
  const a4 = await call('images-to-pdf', { inputs: [await jpegWithOrientation(80, 40, 6)], pageSize: 'a4' });
  assert.equal((a4.data as { images: { pageWidth: number }[] }).images[0]!.pageWidth, 595.28);
});

test('pdf-to-html makes one paragraph per block of lines, as pdf-to-markdown finds them', async () => {
  const lines = [[700, 'First paragraph, line one'], [686, 'and its second line.'], [646, 'Second paragraph after a gap.']] as const;
  const content = lines.map(([y, text]) => `BT /F1 11 Tf 72 ${y} Td (${text}) Tj ET`).join('\n');
  const file = rawPdf('blocks.pdf', [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ], 1);
  const html = new TextDecoder().decode((await call('pdf-to-html', { input: file })).files![0]!.bytes);
  assert.match(html, /<p>First paragraph, line one<br>\n\s+and its second line\.<\/p>\n\s+<p>Second paragraph after a gap\.<\/p>/);
});

const onePage = (name: string, content?: string): FileData => rawPdf(name, [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100]${content ? ' /Contents 4 0 R' : ''} >>`,
  ...(content ? [`<< /Length ${content.length} >>\nstream\n${content}\nendstream`] : []),
], 1);

test('pdf-visual-compare takes tolerance 255 and pdf-to-tiff threshold 0, the ends of their documented ranges', async () => {
  const box = onePage('box.pdf', '1 0 0 rg 10 10 50 50 re f');
  const compared = await call('pdf-visual-compare', { inputs: [box, onePage('blank.pdf')], tolerance: 255, dpi: 36 });
  assert.equal((compared.data as { identical: boolean }).identical, true);
  assert.equal((await call('pdf-to-tiff', { input: box, color: 'bw', threshold: 0, dpi: 36 })).files?.length, 1);
});
