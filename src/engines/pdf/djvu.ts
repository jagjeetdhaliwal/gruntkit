// DjVu to PDF: each page of a DjVu document is drawn by DjVu.js (loaded separately at
// run time; it is GPL-2.0-or-later and not part of Gruntkit) and placed in a PDF at
// the page's own resolution, so the paper size stays the same.
import { need } from '../../platform.ts';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { encode, surfaceOf } from '../images/io.ts';
import { checkNumber, newPdf, pageSet, pdfResult, plural, round2, stem } from './util.ts';

/** "AT&TFORM" then DJVU (one page) or DJVM (several). */
export function isDjvu(bytes: Uint8Array): boolean {
  const head = String.fromCharCode(...bytes.subarray(0, 16));
  return head.startsWith('AT&TFORM') && /^DJV[UM]$/.test(head.slice(12, 16));
}

export const djvuToPdf: Engine = {
  id: 'djvu-to-pdf',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['.djvu', '.djv', 'image/vnd.djvu', 'image/x-djvu'], description: 'DjVu document (one file, single or multi-page)' },
    pages: { type: 'string', default: '', description: 'Pages to convert, such as "1-10,12"; empty converts them all' },
    format: { type: 'enum', values: ['jpeg', 'png'], default: 'jpeg', description: 'How each page picture is stored in the PDF: jpeg for scans and photos, png to keep every pixel (larger)' },
    quality: { type: 'number', default: 85, description: 'JPEG quality 1-100' },
  },
  async run(args, platform) {
    const file = args.input as FileData;
    if (!isDjvu(file.bytes)) throw new ToolError(`${file.name} is not a DjVu document (it does not start with AT&TFORM and DJVU or DJVM)`);
    const quality = checkNumber(args.quality, 'quality', 1, 100);
    const graphics = need(platform, 'graphics');
    const djvu = await need(platform, 'libraries').djvu();
    let doc: InstanceType<typeof djvu.Document>;
    try {
      doc = new djvu.Document(file.bytes.slice().buffer);
    } catch {
      throw new ToolError(`${file.name} could not be read as a DjVu document; it is damaged or uses parts DjVu.js does not support (such as an indirect, multi-file document)`);
    }
    const count = doc.getPagesQuantity();
    const chosen = pageSet(args.pages, count);
    const out = await newPdf();
    const rows: { page: number; widthPx: number; heightPx: number; dpi: number; widthPt: number; heightPt: number }[] = [];
    for (const index of chosen) {
      let image: { width: number; height: number; data: Uint8ClampedArray };
      let dpi: number;
      try {
        const page = await doc.getPage(index + 1);
        image = page.getImageData();
        dpi = page.getDpi() || 300;
      } catch {
        throw new ToolError(`Page ${index + 1} of ${file.name} could not be drawn; the file is damaged or uses parts DjVu.js does not support`);
      }
      const surface = surfaceOf(graphics, { width: image.width, height: image.height, data: new Uint8ClampedArray(image.data) });
      const bytes = await encode(graphics, surface, args.format, quality, '#ffffff');
      const embedded = args.format === 'png' ? await out.embedPng(bytes) : await out.embedJpg(bytes);
      const [width, height] = [(image.width * 72) / dpi, (image.height * 72) / dpi];
      out.addPage([width, height]).drawImage(embedded, { x: 0, y: 0, width, height });
      rows.push({ page: index + 1, widthPx: image.width, heightPx: image.height, dpi, widthPt: round2(width), heightPt: round2(height) });
    }
    return pdfResult(out, `${stem(file.name)}.pdf`, { djvuPages: count, converted: rows },
      `${plural(rows.length, 'page')} of ${count} drawn by DjVu.js ${djvu.VERSION} and stored as ${args.format === 'png' ? 'PNG' : `JPEG (quality ${quality})`}; the hidden text layer is not copied:\n${rows.map((row) => `  page ${row.page}: ${row.widthPx} x ${row.heightPx} pixels at ${row.dpi} DPI, ${row.widthPt} x ${row.heightPt} pt`).join('\n')}`);
  },
};
