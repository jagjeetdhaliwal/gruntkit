// Straightening the crooked pages of a scanned PDF: each chosen page is drawn with
// pdf.js, its tilt measured (see images/deskew.ts), and a page that is off by more
// than the threshold is replaced by its picture turned level. Level pages and pages
// not chosen are copied unchanged, text and all.
import { need } from '../../platform.ts';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { checkMaxAngle, measureSkew, rotateSurface } from '../images/deskew.ts';
import { encode, rasterOf } from '../images/io.ts';
import { openPdfRenderer } from './render.ts';
import { checkNumber, inputPdf, loadPdf, newPdf, copyInfo, pageSet, pdfResult, plural, stem } from './util.ts';

export const pdfDeskew: Engine = {
  id: 'pdf-deskew',
  outputsFiles: true,
  params: {
    input: inputPdf,
    pages: { type: 'string', default: '', description: 'Pages to check, such as "1-3,5"; empty checks every page' },
    maxAngle: { type: 'number', default: 10, description: 'Largest tilt to look for, in degrees either way (1-45)' },
    threshold: { type: 'number', default: 0.2, description: 'Pages tilted by less than this many degrees are left as they are' },
    dpi: { type: 'number', default: 150, description: 'Resolution the straightened pages are drawn at, 72-600 pixels per inch' },
    quality: { type: 'number', default: 85, description: 'JPEG quality 1-100 of the straightened pages' },
  },
  async run(args, platform) {
    const file = args.input as FileData;
    const maxAngle = checkMaxAngle(args.maxAngle);
    const threshold = checkNumber(args.threshold, 'threshold', 0, maxAngle);
    const dpi = checkNumber(args.dpi, 'dpi', 72, 600);
    const quality = checkNumber(args.quality, 'quality', 1, 100);
    const graphics = need(platform, 'graphics');
    const source = await loadPdf(file);
    const chosen = pageSet(args.pages, source.getPageCount());
    const renderer = await openPdfRenderer(file, platform);
    const rows: { page: number; angle: number; found: boolean; straightened: boolean }[] = [];
    const replacements = new Map<number, { jpeg: Uint8Array; width: number; height: number }>();
    try {
      for (const index of chosen) {
        const page = await renderer.render(index, { dpi });
        const skew = measureSkew(rasterOf(page.surface), maxAngle);
        const straighten = skew.found && Math.abs(skew.angle) >= threshold && skew.angle !== 0;
        rows.push({ page: index + 1, angle: skew.angle, found: skew.found, straightened: straighten });
        if (!straighten) continue;
        const level = rotateSurface(graphics, page.surface, skew.angle, '#ffffff');
        replacements.set(index, { jpeg: await encode(graphics, level, 'jpeg', quality, '#ffffff'), width: page.width, height: page.height });
      }
    } finally {
      await renderer.close();
    }
    const out = await newPdf();
    copyInfo(source, out);
    const copied = await out.copyPages(source, source.getPageIndices());
    for (const [index, page] of copied.entries()) {
      const replacement = replacements.get(index);
      if (!replacement) { out.addPage(page); continue; }
      const fresh = out.addPage([replacement.width, replacement.height]);
      const image = await out.embedJpg(replacement.jpeg);
      fresh.drawImage(image, { x: 0, y: 0, width: replacement.width, height: replacement.height });
    }
    if (!rows.length) throw new ToolError('No pages were chosen');
    // Say which way the page leans, then which way it was turned to undo that.
    const describe = (row: (typeof rows)[number]) => {
      if (!row.found) return 'could not measure the tilt (no clear lines of text)';
      if (row.angle === 0) return 'level';
      const [leans, back] = row.angle > 0 ? ['clockwise', 'anticlockwise'] : ['anticlockwise', 'clockwise'];
      const size = `${Math.abs(row.angle)}°`;
      return row.straightened ? `tilted ${size} ${leans}; turned ${size} ${back} to straighten it` : `tilted ${size} ${leans}, under the threshold, left as it is`;
    };
    const lines = rows.map((row) => `  page ${row.page}: ${describe(row)}`);
    const count = replacements.size;
    return pdfResult(out, `${stem(file.name)}-deskewed.pdf`, { straightened: count, checked: rows },
      `${plural(count, 'page')} straightened of ${rows.length} checked${count ? ` (redrawn at ${dpi} DPI as JPEG; any text layer on those pages is not kept)` : ''}:\n${lines.join('\n')}`);
  },
};
