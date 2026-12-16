import { zipSync } from 'fflate';
import { MAX_SURFACE_PIXELS, need, type ImageFormat, type Platform, type Surface } from '../../platform.ts';
import { pdfjsError } from '../../errors.ts';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { checkNumber, inputPdf, lockedPdf, noPages, pageSet, plural, refuseEmpty, stem } from './util.ts';

// Page rendering with pdf.js: a page is drawn onto a platform Surface at a chosen scale. Fonts are always
// drawn as glyph outlines from the font data in the file, or from pdf.js's own copies of the 14 standard
// fonts when the file does not embed them, so the result does not depend on the fonts installed on the
// machine and is the same in Node and in browsers.

/** A rectangle on the displayed page in points, measured from its top-left corner with y pointing down. */
export interface PageRect { x: number; y: number; width: number; height: number }

export interface PageSize {
  /** Size as displayed, in points (1/72 inch): the crop box after /Rotate, times /UserUnit. */
  width: number;
  height: number;
  /** The page's /Rotate entry, normalised to 0, 90, 180 or 270. */
  rotation: number;
}

export interface TextRun {
  text: string;
  /** True when pdf.js saw a line end after this run. */
  endsLine: boolean;
  /** True for vertical writing, where `box` is not reliable. */
  vertical: boolean;
  /** Bounding box on the displayed page; it spans the full line height, descenders and accents included. */
  box: PageRect;
}

export interface RenderOptions {
  /** Pixels per point; 1 gives 72 pixels per inch. Takes precedence over `dpi`. */
  scale?: number;
  /** Pixels per inch; the default is 72. */
  dpi?: number;
  /** A CSS colour painted behind the page. `null` leaves the surface transparent where the page draws nothing. Default white. */
  background?: string | null;
}

export interface RenderedPage extends PageSize {
  surface: Surface;
  /** Pixels per point along each axis. They differ from the requested scale by less than one pixel over the page, because the surface has whole-pixel sides. */
  scaleX: number;
  scaleY: number;
  /**
   * Fonts met so far in this document whose glyph data could not be loaded (not embedded and not among the
   * platform's pdf.js font files, or damaged). Their text is drawn with whatever system font the canvas picks,
   * so it is readable but not faithful. Empty when everything was drawn from real font data.
   */
  missingFonts: string[];
}

/** A form field's widget on a page and the text it shows. */
export interface FieldText {
  name: string;
  /** The field's value, or the chosen options of a list, as shown; empty for check boxes and buttons. */
  text: string;
  /** The widget's rectangle on the displayed page, in points from the top-left. */
  box: PageRect;
}

export interface PdfRenderer {
  readonly pageCount: number;
  /** `index` is zero-based throughout. */
  size(index: number): Promise<PageSize>;
  render(index: number, options?: RenderOptions): Promise<RenderedPage>;
  /** The text runs of a page with their positions, in the order the file stores them. */
  text(index: number): Promise<TextRun[]>;
  /** The form field widgets of a page that show text (text fields and lists), which `text` does not include. */
  fields(index: number): Promise<FieldText[]>;
  close(): Promise<void>;
}

interface WidgetLike {
  subtype?: string; fieldType?: string; fieldName?: string; rect?: number[]; fieldValue?: unknown;
  options?: { exportValue?: unknown; displayValue?: unknown }[]; textContent?: unknown;
}

/** The text a field widget shows: its value, with list choices turned into their display names, and any text pdf.js read from its appearance. */
function widgetText(widget: WidgetLike): string {
  const values = (Array.isArray(widget.fieldValue) ? widget.fieldValue : [widget.fieldValue]).filter((v): v is string => typeof v === 'string');
  const shown = values.map((value) => {
    const option = widget.options?.find((o) => o.exportValue === value);
    return typeof option?.displayValue === 'string' ? option.displayValue : value;
  });
  const drawn = Array.isArray(widget.textContent) ? widget.textContent.filter((t): t is string => typeof t === 'string') : [];
  return [...new Set([...shown, ...drawn])].join('\n');
}

interface TextItemLike { str?: string; dir?: string; hasEOL?: boolean; transform?: number[]; width?: number; height?: number }

const pixelSize = (points: number, scale: number): number => Math.max(1, Math.round(points * scale));

/** Pixel size a page gets at a scale; throws when it would exceed the surface limit. */
export function renderSize(size: PageSize, scale: number, what = 'The page'): { width: number; height: number } {
  if (!(scale > 0) || !Number.isFinite(scale)) throw new ToolError('The render scale must be a positive number');
  const width = pixelSize(size.width, scale);
  const height = pixelSize(size.height, scale);
  if (width * height > MAX_SURFACE_PIXELS) {
    const most = Math.floor(72 * Math.sqrt(MAX_SURFACE_PIXELS / (size.width * size.height)));
    throw new ToolError(`${what} would be ${width} x ${height} pixels at ${Math.round(scale * 72)} DPI, over the limit of ${MAX_SURFACE_PIXELS / 1e6} megapixels; use ${most} DPI or less`);
  }
  return { width, height };
}

/** pdf.js keeps the fonts of a document in an internal table; a font it had no data for is flagged there. */
function missingFonts(page: unknown): string[] {
  const names = new Set<string>();
  try {
    const table = (page as { commonObjs?: Iterable<[string, { missingFile?: boolean; loadedName?: string } | null]> }).commonObjs;
    for (const [id, font] of table ?? []) {
      if (/_f\d+$/.test(id) && font?.missingFile === true) names.add(font.loadedName || id);
    }
  } catch {
    // The table is not part of the documented API; without it there is nothing to report.
  }
  return [...names].sort();
}

/**
 * Free a page's canvas now rather than at the next garbage collection: 250 pages of 25 megapixels each waiting to
 * be collected brought a Firefox tab down. Setting a canvas's size drops its pixels at once.
 */
function release(surface: Surface): void {
  const canvas = surface.source as { width?: number; height?: number };
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // A canvas whose size cannot be set is left for the garbage collector.
  }
}

/** Open a PDF for rendering. Call `close()` when done. */
export async function openPdfRenderer(file: FileData, platform: Platform): Promise<PdfRenderer> {
  refuseEmpty(file);
  const graphics = need(platform, 'graphics');
  const assets = need(platform, 'pdfAssets');
  const pdfjs = await need(platform, 'pdfReader')();
  const task = pdfjs.getDocument({
    data: file.bytes.slice(), // pdf.js takes ownership of the buffer it is given.
    verbosity: 0,
    ...assets,
    cMapPacked: true,
    disableFontFace: true, // Draw glyphs as paths instead of installing fonts in the page (and Node has no font loader).
    useSystemFonts: false,
  });
  let doc: Awaited<typeof task.promise>;
  try {
    doc = await task.promise;
  } catch (error) {
    await task.destroy();
    if ((error as Error)?.name === 'PasswordException') throw lockedPdf(file.name);
    throw new ToolError(`${file.name} could not be read as a PDF; the file is damaged or is not a PDF`);
  }
  if (doc.numPages === 0) {
    await task.destroy();
    throw noPages(file.name);
  }

  const getPage = async (index: number) => {
    if (!Number.isInteger(index) || index < 0 || index >= doc.numPages) throw new ToolError(`Page ${index + 1} is outside this document, which has ${plural(doc.numPages, 'page')}`);
    try {
      return await doc.getPage(index + 1);
    } catch (error) {
      throw pdfjsError(error, file.name) ?? error; // a damaged page tree (one that loops, say) shows up here
    }
  };
  const sizeOf = (page: Awaited<ReturnType<typeof getPage>>): PageSize => {
    const viewport = page.getViewport({ scale: 1 });
    return { width: viewport.width, height: viewport.height, rotation: ((page.rotate % 360) + 360) % 360 };
  };

  return {
    pageCount: doc.numPages,
    async size(index) {
      return sizeOf(await getPage(index));
    },
    async render(index, options = {}) {
      // A long document takes a while: the page shows which page is being drawn.
      if (doc.numPages > 1) platform.progress?.(`Rendering page ${index + 1} of ${doc.numPages}…`);
      const page = await getPage(index);
      const size = sizeOf(page);
      const scale = options.scale ?? (options.dpi ?? 72) / 72;
      const { width, height } = renderSize(size, scale, `Page ${index + 1}`);
      const viewport = page.getViewport({ scale });
      const scaleX = width / size.width;
      const scaleY = height / size.height;
      const surface = graphics.create(width, height);
      try {
        await page.render({
          canvas: null, // Draw through the surface's own context.
          canvasContext: surface.context as unknown as CanvasRenderingContext2D,
          viewport,
          // Stretch by the fraction of a pixel that makes the page fill the whole-pixel surface exactly.
          transform: [width / viewport.width, 0, 0, height / viewport.height, 0, 0],
          background: options.background === null ? 'rgba(0,0,0,0)' : options.background ?? '#ffffff',
        }).promise;
      } catch (error) {
        if (error instanceof ToolError) throw error;
        throw new ToolError(`Page ${index + 1} of ${file.name} could not be rendered: ${(error as Error)?.message ?? 'unknown error'}`);
      }
      const missing = missingFonts(page);
      page.cleanup();
      return { ...size, surface, scaleX, scaleY, missingFonts: missing };
    },
    async text(index) {
      const page = await getPage(index);
      const viewport = page.getViewport({ scale: 1 });
      let content: Awaited<ReturnType<typeof page.getTextContent>>;
      try {
        content = await page.getTextContent();
      } catch (error) {
        throw pdfjsError(error, file.name) ?? error;
      }
      const runs: TextRun[] = [];
      for (const item of content.items as TextItemLike[]) {
        if (typeof item.str !== 'string') continue; // Marked-content markers carry no text.
        const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = item.transform ?? [];
        const along = Math.hypot(a, b) || 1;
        const [ux, uy] = [a / along, b / along];
        const across = Math.hypot(c, d);
        // The direction "up" from the baseline; when the matrix has no usable second axis, turn the first by 90 degrees.
        const [vx, vy] = across > 1e-9 ? [c / across, d / across] : [-uy, ux];
        const height = item.height || across || along;
        const length = item.width ?? 0;
        // From 0.3 of the font size below the baseline (descenders) to 1.0 above it (ascenders and accents).
        const corners: [number, number][] = [[0, -0.3], [length, -0.3], [length, 1], [0, 1]].map(([s, t]) => {
          const point = viewport.convertToViewportPoint(e + ux * s! + vx * t! * height, f + uy * s! + vy * t! * height) as [number, number];
          return [point[0], point[1]];
        });
        const xs = corners.map((p) => p[0]);
        const ys = corners.map((p) => p[1]);
        const x = Math.min(...xs);
        const y = Math.min(...ys);
        runs.push({
          text: item.str, endsLine: item.hasEOL === true, vertical: item.dir === 'ttb',
          box: { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y },
        });
      }
      page.cleanup();
      return runs;
    },
    async fields(index) {
      const page = await getPage(index);
      const viewport = page.getViewport({ scale: 1 });
      let annotations: WidgetLike[];
      try {
        annotations = await page.getAnnotations({ intent: 'display' }) as WidgetLike[];
      } catch (error) {
        throw pdfjsError(error, file.name) ?? error;
      }
      const out: FieldText[] = [];
      for (const widget of annotations) {
        if (widget.subtype !== 'Widget' || (widget.fieldType !== 'Tx' && widget.fieldType !== 'Ch') || widget.rect?.length !== 4) continue;
        const text = widgetText(widget);
        if (text.trim() === '') continue;
        const [x1, y1] = viewport.convertToViewportPoint(widget.rect[0]!, widget.rect[1]!) as [number, number];
        const [x2, y2] = viewport.convertToViewportPoint(widget.rect[2]!, widget.rect[3]!) as [number, number];
        const x = Math.min(x1, x2);
        const y = Math.min(y1, y2);
        out.push({ name: widget.fieldName ?? '', text, box: { x, y, width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) } });
      }
      page.cleanup();
      return out;
    },
    async close() {
      await task.destroy();
    },
  };
}

/** Render one page (zero-based `index`) of a PDF to a surface. For several pages, use `openPdfRenderer` so the file is parsed once. */
export async function renderPdfPage(file: FileData, index: number, options: RenderOptions, platform: Platform): Promise<RenderedPage> {
  const renderer = await openPdfRenderer(file, platform);
  try {
    return await renderer.render(index, options);
  } finally {
    await renderer.close();
  }
}

// ---------------------------------------------------------------------------
// PDF pages to image files

const MIME: Record<string, string> = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' };
const EXTENSION: Record<string, string> = { png: 'png', jpeg: 'jpg', webp: 'webp' };

/** A hex colour as the CSS colour pdf.js and the canvas take. */
export function cssHex(value: string, label: string): string {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (!match) throw new ToolError(`"${label}" must be a hex colour such as #ffffff or #c00`);
  const hex = match[1]!;
  return `#${(hex.length === 3 ? hex.replace(/./g, '$&$&') : hex).toLowerCase()}`;
}

export const dpiParam = (fallback: number, what: string) =>
  ({ type: 'number' as const, description: `${what} in pixels per inch, 18 to 1200; a page of W x H points becomes round(W x DPI / 72) x round(H x DPI / 72) pixels.`, default: fallback });

export const checkDpi = (dpi: number): number => checkNumber(dpi, 'dpi', 18, 1200);

export const fontWarning = (missing: string[]): string[] => (missing.length
  ? [`WARNING: no glyph data for ${plural(missing.length, 'font')} (${missing.join(', ')}); that text was drawn with a substitute system font and may not look like the original.`]
  : []);

export const pdfToImages: Engine = {
  id: 'pdf-to-images',
  outputsFiles: true,
  params: {
    input: inputPdf,
    format: { type: 'enum', values: ['png', 'jpeg', 'webp'], description: 'Image format of the output files.', default: 'png' },
    pages: { type: 'string', description: 'Pages to render, 1-based, such as "1-3,5,8-"; empty means every page.', default: '' },
    dpi: dpiParam(150, 'Resolution'),
    quality: { type: 'number', description: 'Encoder quality 1-100 for JPEG and WebP; ignored for PNG, which is lossless.', default: 90 },
    background: { type: 'string', description: 'Hex colour painted behind the page, or "transparent" (PNG and WebP only) to keep areas the page does not paint see-through.', default: '#ffffff' },
    bundle: { type: 'enum', values: ['none', 'zip', 'cbz'], description: 'Return the images as separate files, or packed into one ZIP archive, or into a CBZ comic book archive (a ZIP that comic readers open as a book, pages in order).', default: 'none', valueLabels: { none: 'Separate files', zip: 'One ZIP', cbz: 'One CBZ (comic book)' } },
  },
  async run({ input, format, pages, dpi, quality, background, bundle }, platform) {
    const file = input as FileData;
    const graphics = need(platform, 'graphics');
    checkDpi(dpi);
    checkNumber(quality, 'quality', 1, 100);
    const transparent = String(background).trim().toLowerCase() === 'transparent';
    if (transparent && format === 'jpeg') throw new ToolError('JPEG has no transparency; give "background" a hex colour such as #ffffff, or use PNG or WebP');
    const fill = transparent ? null : cssHex(background, 'background');

    const renderer = await openPdfRenderer(file, platform);
    try {
      const indices = pageSet(pages, renderer.pageCount);
      // Check every size before rendering anything, so a page that is too large fails early.
      for (const index of indices) renderSize(await renderer.size(index), dpi / 72, `Page ${index + 1}`);
      const digits = String(renderer.pageCount).length;
      const files: FileData[] = [];
      const rows: { page: number; file: string; width: number; height: number; bytes: number }[] = [];
      let missing: string[] = [];
      for (const index of indices) {
        const rendered = await renderer.render(index, { dpi, background: fill });
        missing = rendered.missingFonts;
        const bytes = await graphics.encode(rendered.surface, format as ImageFormat, quality / 100);
        const name = `${stem(file.name)}-p${String(index + 1).padStart(digits, '0')}.${EXTENSION[format]}`;
        files.push({ name, type: MIME[format]!, bytes });
        rows.push({ page: index + 1, file: name, width: rendered.surface.width, height: rendered.surface.height, bytes: bytes.length });
        release(rendered.surface);
      }
      const head = `${plural(rows.length, 'page')} of ${file.name} rendered at ${dpi} DPI:`;
      const listing = rows.map((r) => `  ${r.file} (page ${r.page}, ${r.width} x ${r.height} pixels, ${r.bytes} bytes)`);
      if (bundle === 'zip' || bundle === 'cbz') {
        // Images are already compressed, so they are stored in the archive as they are.
        const archive = zipSync(Object.fromEntries(files.map((f) => [f.name, [f.bytes, { level: 0 }]])), { mtime: new Date(1980, 0, 1) });
        const name = `${stem(file.name)}.${bundle}`;
        return {
          text: [`${name} (${archive.length} bytes) holds ${head.charAt(0).toLowerCase()}${head.slice(1)}`, ...listing, ...fontWarning(missing)].join('\n'),
          data: { file: file.name, pageCount: renderer.pageCount, dpi, format, archive: name, bytes: archive.length, images: rows, missingFonts: missing },
          files: [{ name, type: bundle === 'cbz' ? 'application/vnd.comicbook+zip' : 'application/zip', bytes: archive }],
        };
      }
      return {
        text: [head, ...listing, ...fontWarning(missing)].join('\n'),
        data: { file: file.name, pageCount: renderer.pageCount, dpi, format, images: rows, missingFonts: missing },
        files,
      };
    } finally {
      await renderer.close();
    }
  },
};
