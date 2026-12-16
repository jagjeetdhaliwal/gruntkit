import { MAX_SURFACE_PIXELS, need, type Graphics, type ImageFormat } from '../../platform.ts';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { encodeTiff, type TiffColor, type TiffCompression, type TiffPage } from '../images/tiff.ts';
import { checkDpi, cssHex, dpiParam, fontWarning, openPdfRenderer, renderSize, type PageSize, type PdfRenderer } from './render.ts';
import { checkNumber, inputPdf, pageSet, plural, round2, stem } from './util.ts';

// Tools that render PDF pages to pixels and then do something with the pictures: a TIFF, one tall
// image, or a picture of what changed between two versions.

const pagesParam = { type: 'string' as const, description: 'Pages to use, 1-based, such as "1-3,5,8-"; empty means every page.', default: '' };

export const pdfToTiff: Engine = {
  id: 'pdf-to-tiff',
  outputsFiles: true,
  params: {
    input: inputPdf,
    pages: pagesParam,
    dpi: dpiParam(200, 'Resolution'),
    color: { type: 'enum', values: ['rgb', 'gray', 'bw'], description: '"rgb" colour, "gray" 8-bit greyscale, or "bw" 1-bit black and white (the smallest, for fax and archive systems).', default: 'rgb', valueLabels: { rgb: 'Colour (RGB)', gray: 'Greyscale (8-bit)', bw: 'Black and white (1-bit)' } },
    compression: { type: 'enum', values: ['lzw', 'deflate', 'none'], description: 'LZW is read by every TIFF reader; Deflate is often smaller; "none" stores raw pixels. CCITT fax compression is not offered.', default: 'lzw' },
    multipage: { type: 'boolean', description: 'Put every page in one multi-page TIFF; off writes one file per page.', default: true },
    threshold: { type: 'number', description: 'For black and white: pixels darker than this (0-255) become black.', default: 160 },
  },
  async run({ input, pages, dpi, color, compression, multipage, threshold }, platform) {
    const file = input as FileData;
    checkDpi(dpi);
    checkNumber(threshold, 'threshold', 0, 255);
    const renderer = await openPdfRenderer(file, platform);
    try {
      const indices = pageSet(pages, renderer.pageCount);
      let pixels = 0;
      for (const index of indices) {
        const { width, height } = renderSize(await renderer.size(index), dpi / 72, `Page ${index + 1}`);
        pixels += width * height;
      }
      if (pixels > 4 * MAX_SURFACE_PIXELS) throw new ToolError(`These pages come to ${Math.round(pixels / 1e6)} megapixels at ${dpi} DPI; the limit is ${4 * MAX_SURFACE_PIXELS / 1e6}, so lower "dpi" or choose fewer pages`);
      const rendered: (TiffPage & { page: number })[] = [];
      let missing: string[] = [];
      for (const index of indices) {
        const page = await renderer.render(index, { dpi, background: '#ffffff' });
        missing = page.missingFonts;
        const { width, height } = page.surface;
        rendered.push({ page: index + 1, width, height, dpi, rgba: page.surface.context.getImageData(0, 0, width, height).data });
      }
      const digits = String(renderer.pageCount).length;
      const files: FileData[] = multipage
        ? [{ name: `${stem(file.name)}.tif`, type: 'image/tiff', bytes: encodeTiff(rendered, color as TiffColor, compression as TiffCompression, threshold) }]
        : rendered.map((page) => ({ name: `${stem(file.name)}-p${String(page.page).padStart(digits, '0')}.tif`, type: 'image/tiff', bytes: encodeTiff([page], color as TiffColor, compression as TiffCompression, threshold) }));
      const label = { rgb: 'colour', gray: 'greyscale', bw: 'black and white' }[color as TiffColor];
      return {
        text: [`${plural(rendered.length, 'page')} of ${file.name} as ${label} TIFF at ${dpi} DPI (${{ none: 'uncompressed', lzw: 'LZW', deflate: 'Deflate' }[compression as TiffCompression]}):`,
          ...files.map((f) => `  ${f.name} (${f.bytes.length} bytes)`), ...fontWarning(missing)].join('\n'),
        data: { pages: rendered.map((p) => ({ page: p.page, width: p.width, height: p.height })), dpi, color, compression, files: files.map((f) => ({ name: f.name, bytes: f.bytes.length })) },
        files,
      };
    } finally {
      await renderer.close();
    }
  },
};

const MIME: Record<string, string> = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' };
const EXTENSION: Record<string, string> = { png: 'png', jpeg: 'jpg', webp: 'webp' };

export const pdfToLongImage: Engine = {
  id: 'pdf-to-long-image',
  outputsFiles: true,
  params: {
    input: inputPdf,
    pages: pagesParam,
    format: { type: 'enum', values: ['png', 'jpeg', 'webp'], description: 'Image format.', default: 'png' },
    dpi: dpiParam(100, 'Resolution'),
    gap: { type: 'number', description: 'Space between pages in pixels.', default: 16 },
    gapColor: { type: 'string', description: 'Colour of the gaps and of the area beside narrower pages, as hex.', default: '#e5e5e5' },
    quality: { type: 'number', description: 'Encoder quality 1-100 for JPEG and WebP.', default: 90 },
  },
  async run({ input, pages, format, dpi, gap, gapColor, quality }, platform) {
    const file = input as FileData;
    const graphics = need(platform, 'graphics');
    checkDpi(dpi);
    checkNumber(quality, 'quality', 1, 100);
    if (!Number.isInteger(gap) || gap < 0 || gap > 500) throw new ToolError('"gap" must be a whole number of pixels from 0 to 500');
    const fill = cssHex(gapColor, 'gapColor');
    const renderer = await openPdfRenderer(file, platform);
    try {
      const indices = pageSet(pages, renderer.pageCount);
      const points: PageSize[] = [];
      for (const index of indices) points.push(await renderer.size(index));
      // The stacked image's size at a DPI for the first `count` pages: whole-pixel pages, as rendered, plus the gaps.
      const stacked = (at: number, count = points.length) => {
        const sizes = points.slice(0, count).map((size, n) => renderSize(size, at / 72, `Page ${indices[n]! + 1}`));
        return { width: Math.max(0, ...sizes.map((s) => s.width)), height: sizes.reduce((sum, s) => sum + s.height, 0) + gap * Math.max(0, count - 1) };
      };
      const limit = format === 'webp' ? 16383 : 65535;
      const fits = (size: { width: number; height: number }) => size.height <= limit && size.width * size.height <= MAX_SURFACE_PIXELS;
      const { width, height } = stacked(dpi);
      if (!fits({ width, height })) {
        // Both searches rely on the size only growing with the DPI and with the page count.
        const largest = (low: number, high: number, ok: (n: number) => boolean): number => {
          while (low < high) {
            const mid = Math.ceil((low + high) / 2);
            if (ok(mid)) low = mid;
            else high = mid - 1;
          }
          return low;
        };
        const most = fits(stacked(18)) ? largest(18, Math.ceil(dpi) - 1, (at) => fits(stacked(at))) : 0;
        const fitting = largest(0, points.length - 1, (count) => fits(stacked(dpi, count)));
        const over = height > limit
          ? `taller than ${limit.toLocaleString('en-US')} pixels, the most ${format === 'webp' ? 'a WebP' : 'a PNG or JPEG'} image can be here`
          : `${Math.round(width * height / 1e5) / 10} megapixels, over the limit of ${MAX_SURFACE_PIXELS / 1e6}`;
        const instead = most ? `use ${most} DPI or less, or fewer pages` : 'even 18 DPI is too much, so choose fewer pages';
        throw new ToolError(`The image would be ${width} x ${height} pixels, ${over}; ${instead} (${fitting} of the ${plural(points.length, 'page')} fit at ${dpi} DPI)`);
      }
      const canvas = graphics.create(width, height);
      const c = canvas.context;
      c.fillStyle = fill;
      c.fillRect(0, 0, width, height);
      let y = 0;
      let missing: string[] = [];
      for (const [n, index] of indices.entries()) {
        const page = await renderer.render(index, { dpi, background: '#ffffff' });
        missing = page.missingFonts;
        c.drawImage(page.surface.source, Math.floor((width - page.surface.width) / 2), y);
        y += page.surface.height + (n < indices.length - 1 ? gap : 0);
      }
      const bytes = await graphics.encode(canvas, format as ImageFormat, quality / 100);
      const name = `${stem(file.name)}-long.${EXTENSION[format]}`;
      return {
        text: [`${name}: ${plural(indices.length, 'page')} stacked, ${width} x ${height} pixels, ${bytes.length} bytes`, ...fontWarning(missing)].join('\n'),
        data: { file: name, pages: indices.map((i) => i + 1), width, height, bytes: bytes.length },
        files: [{ name, type: MIME[format]!, bytes }],
      };
    } finally {
      await renderer.close();
    }
  },
};

// ---------------------------------------------------------------------------
// Visual comparison

interface Region { x: number; y: number; width: number; height: number }

/** Changed areas as rectangles: changed cells of a coarse grid, joined where they touch. */
function regions(changed: Uint8Array, width: number, height: number, cell: number): Region[] {
  const cols = Math.ceil(width / cell);
  const rows = Math.ceil(height / cell);
  const grid = new Uint8Array(cols * rows);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (changed[y * width + x]) grid[Math.floor(y / cell) * cols + Math.floor(x / cell)] = 1;
  const out: Region[] = [];
  const seen = new Uint8Array(cols * rows);
  for (let start = 0; start < grid.length; start++) {
    if (!grid[start] || seen[start]) continue;
    let [minX, minY, maxX, maxY] = [cols, rows, -1, -1];
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const at = stack.pop()!;
      const cx = at % cols;
      const cy = Math.floor(at / cols);
      minX = Math.min(minX, cx); maxX = Math.max(maxX, cx); minY = Math.min(minY, cy); maxY = Math.max(maxY, cy);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const n = ny * cols + nx;
          if (grid[n] && !seen[n]) { seen[n] = 1; stack.push(n); }
        }
      }
    }
    // Tighten the box to the changed pixels inside it.
    let [x0, y0, x1, y1] = [width, height, -1, -1];
    for (let y = minY * cell; y < Math.min(height, (maxY + 1) * cell); y++) {
      for (let x = minX * cell; x < Math.min(width, (maxX + 1) * cell); x++) {
        if (changed[y * width + x]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      }
    }
    out.push({ x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 });
  }
  return out.sort((a, b) => a.y - b.y || a.x - b.x);
}

/** Where an area sits on a page, in words: "the top right, about 15% down the page". */
function placeOf(region: Region, pageWidth: number, pageHeight: number): string {
  const across = (region.x + region.width / 2) / pageWidth;
  const down = (region.y + region.height / 2) / pageHeight;
  const horizontal = across < 1 / 3 ? 'left' : across < 2 / 3 ? 'centre' : 'right';
  const vertical = down < 1 / 3 ? 'top' : down < 2 / 3 ? 'middle' : 'bottom';
  const part = vertical === 'middle' && horizontal === 'centre' ? 'the middle' : `the ${vertical === 'middle' ? 'middle ' : `${vertical} `}${horizontal}`;
  return `${part}, about ${Math.round((region.y / pageHeight) * 100)}% down the page`;
}

/** A page that is only in one version, drawn in that version's colour (green added, red removed) on white. */
async function wholePage(renderer: PdfRenderer, index: number, dpi: number, added: boolean, tolerance: number, graphics: Graphics): Promise<Uint8Array> {
  const page = await renderer.render(index, { dpi });
  const { width, height } = page.surface;
  const data = page.surface.context.getImageData(0, 0, width, height);
  const [r, g, b] = added ? [0, 160, 60] : [220, 30, 30];
  for (let o = 0; o < data.data.length; o += 4) {
    const light = 0.299 * data.data[o]! + 0.587 * data.data[o + 1]! + 0.114 * data.data[o + 2]!;
    const ink = light < 255 - tolerance;
    data.data[o] = ink ? r : 255; data.data[o + 1] = ink ? g : 255; data.data[o + 2] = ink ? b : 255; data.data[o + 3] = 255;
  }
  page.surface.context.putImageData(data, 0, 0);
  return graphics.encode(page.surface, 'png');
}

export const pdfVisualCompare: Engine = {
  id: 'pdf-visual-compare',
  outputsFiles: true,
  params: {
    inputs: { type: 'file', multiple: true, description: 'Exactly two PDF files: the original, then the new version.', required: true, accept: ['.pdf'] },
    dpi: dpiParam(72, 'Resolution of the comparison'),
    tolerance: { type: 'number', description: 'How much a pixel\'s colour may differ (0-255 on any channel) before it counts as changed; raise it to ignore slight anti-aliasing differences.', default: 48 },
  },
  async run({ inputs, dpi, tolerance }, platform) {
    const files = inputs as FileData[];
    if (files.length !== 2) throw new ToolError(`Give exactly two PDF files to compare; got ${files.length}`);
    checkDpi(dpi);
    checkNumber(tolerance, 'tolerance', 0, 255);
    const graphics = need(platform, 'graphics');
    const [a, b] = [await openPdfRenderer(files[0]!, platform), await openPdfRenderer(files[1]!, platform)];
    try {
      const count = Math.max(a.pageCount, b.pageCount);
      if (count > 500) throw new ToolError('Compare documents of at most 500 pages');
      const report: { page: number; status: 'same' | 'changed' | 'added' | 'removed'; changedPercent: number; sizeChanged: boolean; regions: (Region & { where: string })[] }[] = [];
      const out: FileData[] = [];
      const digits = String(count).length;
      for (let i = 0; i < count; i++) {
        if (i >= a.pageCount || i >= b.pageCount) {
          const added = i >= a.pageCount;
          report.push({ page: i + 1, status: added ? 'added' : 'removed', changedPercent: 100, sizeChanged: false, regions: [] });
          out.push({ name: `${stem(files[1]!.name)}-diff-p${String(i + 1).padStart(digits, '0')}.png`, type: 'image/png', bytes: await wholePage(added ? b : a, i, dpi, added, tolerance, graphics) });
          continue;
        }
        const [pa, pb] = [await a.render(i, { dpi }), await b.render(i, { dpi })];
        const width = Math.max(pa.surface.width, pb.surface.width);
        const height = Math.max(pa.surface.height, pb.surface.height);
        if (width * height > MAX_SURFACE_PIXELS) throw new ToolError(`Page ${i + 1} is too large to compare at ${dpi} DPI; lower "dpi"`);
        const da = pa.surface.context.getImageData(0, 0, pa.surface.width, pa.surface.height).data;
        const db = pb.surface.context.getImageData(0, 0, pb.surface.width, pb.surface.height).data;
        const at = (data: Uint8ClampedArray, w: number, h: number, x: number, y: number, c: number) => (x < w && y < h ? data[(y * w + x) * 4 + c]! : 255);
        const changed = new Uint8Array(width * height);
        const view = graphics.create(width, height);
        const image = view.context.createImageData(width, height);
        const px = image.data;
        let total = 0;
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const ra = at(da, pa.surface.width, pa.surface.height, x, y, 0); const ga = at(da, pa.surface.width, pa.surface.height, x, y, 1); const ba = at(da, pa.surface.width, pa.surface.height, x, y, 2);
            const rb = at(db, pb.surface.width, pb.surface.height, x, y, 0); const gb = at(db, pb.surface.width, pb.surface.height, x, y, 1); const bb = at(db, pb.surface.width, pb.surface.height, x, y, 2);
            const o = (y * width + x) * 4;
            const diff = Math.max(Math.abs(ra - rb), Math.abs(ga - gb), Math.abs(ba - bb));
            const la = 0.299 * ra + 0.587 * ga + 0.114 * ba;
            const lb = 0.299 * rb + 0.587 * gb + 0.114 * bb;
            if (diff > tolerance) {
              changed[y * width + x] = 1;
              total++;
              // Red: only in the original; green: only in the new version; orange: changed colour.
              const [r, g, bl] = lb < la - tolerance ? [0, 160, 60] : lb > la + tolerance ? [220, 30, 30] : [240, 140, 0];
              px[o] = r; px[o + 1] = g; px[o + 2] = bl; px[o + 3] = 255;
            } else {
              // Unchanged content is shown faded, so the changes stand out.
              const faded = 255 - (255 - lb) * 0.25;
              px[o] = faded; px[o + 1] = faded; px[o + 2] = faded; px[o + 3] = 255;
            }
          }
        }
        const sizeChanged = pa.surface.width !== pb.surface.width || pa.surface.height !== pb.surface.height;
        if (total === 0 && !sizeChanged) {
          report.push({ page: i + 1, status: 'same', changedPercent: 0, sizeChanged, regions: [] });
          continue;
        }
        view.context.putImageData(image, 0, 0);
        const scale = 72 / dpi;
        const found = regions(changed, width, height, Math.max(4, Math.round(dpi / 6)))
          .map((r) => ({ x: round2(r.x * scale), y: round2(r.y * scale), width: round2(r.width * scale), height: round2(r.height * scale), where: placeOf(r, width, height) }));
        report.push({ page: i + 1, status: 'changed', changedPercent: round2((total / (width * height)) * 100), sizeChanged, regions: found });
        out.push({ name: `${stem(files[1]!.name)}-diff-p${String(i + 1).padStart(digits, '0')}.png`, type: 'image/png', bytes: await graphics.encode(view, 'png') });
      }
      const differing = report.filter((r) => r.status !== 'same');
      const lines = differing.length === 0
        ? [`The pages look the same: all ${plural(count, 'page')} match at ${dpi} DPI (tolerance ${tolerance})`]
        : [`${differing.length} of ${plural(count, 'page')} look different (${a.pageCount} in ${files[0]!.name}, ${b.pageCount} in ${files[1]!.name}):`,
          ...differing.map((r) => r.status === 'added' ? `  page ${r.page}: only in the new version` : r.status === 'removed' ? `  page ${r.page}: only in the original`
            : `  page ${r.page}: ${r.changedPercent}% of pixels changed${r.sizeChanged ? ', page size changed' : ''}, ${plural(r.regions.length, 'area')}${r.regions.length ? ` (${r.regions.length === 1 ? 'in' : 'the first in'} ${r.regions[0]!.where})` : ''}`),
          'In the pictures, red is only in the original, green only in the new version, orange changed colour; the rest is faded. A page in only one version is drawn whole in its colour.'];
      return { text: lines.join('\n'), data: { identical: differing.length === 0, pagesBefore: a.pageCount, pagesAfter: b.pageCount, dpi, pages: report }, files: out };
    } finally {
      await a.close();
      await b.close();
    }
  },
};
