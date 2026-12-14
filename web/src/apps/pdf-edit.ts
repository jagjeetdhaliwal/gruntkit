import { pdfEditorMeta, pdfAnnotateMeta, pdfStudioMeta } from './meta.ts';
// PDF editor: draw text, ink, marks, shapes and pictures on top of the pages of a PDF,
// then write them into the file with pdf-lib as real text and vector content.
//
// Every object is kept in "view points": PDF points measured from the top left corner of
// the page as pdf.js shows it (after the page's /Rotate and crop box). On saving, one
// matrix per page (the inverse of the pdf.js viewport transform) carries that space back
// into the page's own coordinates, so rotation and shifted page boxes need no special cases.
import type { RenderTask } from 'pdfjs-dist';
import type { PDFFont, PDFImage, PDFOperator } from 'pdf-lib';
import type { WebApp } from './types.ts';
import { Scope, button, check, field, h, note, numberInput, readNumber, saveBlob, select, setStatus, statusLine } from './dom.ts';
import { MAX_CANVAS_PIXELS, PdfOpenError, filesInput, isPdfFile, loadPdfLib, mountOrganizer, openPdf, outputStem, pdfOrganizer } from './pdf-organize.ts';
import type { HandOff, Mounted, OpenedPdf, PdfLib } from './pdf-organize.ts';
import './pdf-edit.css';

type FontId = 'helvetica' | 'helvetica-bold' | 'times' | 'courier';
type BoxKind = 'highlight' | 'rect' | 'ellipse' | 'whiteout' | 'image';
type LineKind = 'line' | 'arrow';
type Kind = 'text' | 'ink' | BoxKind | LineKind;
type Tool = 'select' | Exclude<Kind, 'image'>;

interface Common { id: number; page: number; color: string }
interface TextItem extends Common { kind: 'text'; x: number; y: number; text: string; size: number; font: FontId }
interface InkItem extends Common { kind: 'ink'; points: number[]; width: number }
interface BoxItem extends Common { kind: BoxKind; x: number; y: number; w: number; h: number; width: number; fill: boolean; image?: number }
interface LineItem extends Common { kind: LineKind; x1: number; y1: number; x2: number; y2: number; width: number }
type Item = TextItem | InkItem | BoxItem | LineItem;
const isLine = (item: Item): item is LineItem => item.kind === 'line' || item.kind === 'arrow';
interface Box { x: number; y: number; w: number; h: number }
interface Picture { bytes: Uint8Array; type: 'png' | 'jpg'; url: string; name: string }
type Matrix = [number, number, number, number, number, number];
type Measure = (font: FontId, text: string, size: number) => number;

const FONTS: Record<FontId, { label: string; standard: 'Helvetica' | 'HelveticaBold' | 'TimesRoman' | 'Courier'; css: string; weight: string }> = {
  helvetica: { label: 'Helvetica (sans serif)', standard: 'Helvetica', css: 'Helvetica, Arial, sans-serif', weight: '400' },
  'helvetica-bold': { label: 'Helvetica bold', standard: 'HelveticaBold', css: 'Helvetica, Arial, sans-serif', weight: '700' },
  times: { label: 'Times (serif)', standard: 'TimesRoman', css: 'Times, "Times New Roman", serif', weight: '400' },
  courier: { label: 'Courier (fixed width)', standard: 'Courier', css: 'Courier, "Courier New", monospace', weight: '400' },
};
const FONT_IDS = Object.keys(FONTS) as FontId[];
const KIND_NAMES: Record<Kind, string> = { text: 'Text', ink: 'Freehand line', highlight: 'Highlight', line: 'Line', arrow: 'Arrow', rect: 'Rectangle', ellipse: 'Ellipse', whiteout: 'Whiteout', image: 'Picture' };
const TOOL_NAMES: [Tool, string][] = [['select', 'Select'], ['text', 'Text'], ['ink', 'Draw'], ['highlight', 'Highlight'], ['line', 'Line'], ['arrow', 'Arrow'], ['rect', 'Rectangle'], ['ellipse', 'Ellipse'], ['whiteout', 'Whiteout']];

/** The first baseline sits this far below the top of a text box, and lines are this far apart, as multiples of the font size. */
const ASCENT = 0.9;
const LEADING = 1.2;
const HIGHLIGHT_ALPHA = 0.35;
const MIN_SIZE = 2;
const MAX_UNDO = 100;
const WHITEOUT_WARNING = 'Whiteout only covers what is under it. The covered text and pictures stay in the file and can still be copied or uncovered.';

// ----- geometry, shared by the screen and the file -----

const linesOf = (text: string): string[] => text.split('\n');

function bounds(item: Item, measure: Measure): Box {
  if (item.kind === 'text') {
    const lines = linesOf(item.text);
    const w = Math.max(item.size * 0.5, ...lines.map((line) => measure(item.font, line, item.size)));
    return { x: item.x, y: item.y, w, h: lines.length * LEADING * item.size };
  }
  if (item.kind === 'ink') {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (let i = 0; i + 1 < item.points.length; i += 2) {
      const x = item.points[i]!, y = item.points[i + 1]!;
      x1 = Math.min(x1, x); x2 = Math.max(x2, x); y1 = Math.min(y1, y); y2 = Math.max(y2, y);
    }
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  }
  if (isLine(item)) {
    return { x: Math.min(item.x1, item.x2), y: Math.min(item.y1, item.y2), w: Math.abs(item.x2 - item.x1), h: Math.abs(item.y2 - item.y1) };
  }
  return { x: item.x, y: item.y, w: item.w, h: item.h };
}

function shifted(item: Item, dx: number, dy: number): Item {
  if (item.kind === 'ink') return { ...item, points: item.points.map((v, i) => v + (i % 2 ? dy : dx)) };
  if (isLine(item)) return { ...item, x1: item.x1 + dx, y1: item.y1 + dy, x2: item.x2 + dx, y2: item.y2 + dy };
  return { ...item, x: item.x + dx, y: item.y + dy };
}

/** The same object stretched from one bounding box to another. */
function fitted(item: Item, from: Box, to: Box): Item {
  const sx = from.w > 1e-6 ? to.w / from.w : 1;
  const sy = from.h > 1e-6 ? to.h / from.h : 1;
  const mx = (x: number) => to.x + (x - from.x) * sx;
  const my = (y: number) => to.y + (y - from.y) * sy;
  if (item.kind === 'text') return { ...item, x: to.x, y: to.y, size: Math.min(400, Math.max(4, Math.round(item.size * sy * 100) / 100)) };
  if (item.kind === 'ink') return { ...item, points: item.points.map((v, i) => (i % 2 ? my(v) : mx(v))) };
  if (isLine(item)) return { ...item, x1: mx(item.x1), y1: my(item.y1), x2: mx(item.x2), y2: my(item.y2) };
  return { ...item, x: to.x, y: to.y, w: to.w, h: to.h };
}

/** Where an arrow's shaft stops and the three corners of its head. */
function arrowParts(item: LineItem): { stop: [number, number]; head: [number, number][] } {
  const dx = item.x2 - item.x1, dy = item.y2 - item.y1;
  const length = Math.hypot(dx, dy) || 1;
  const ux = dx / length, uy = dy / length;
  const long = Math.min(length, Math.max(8, item.width * 4.5));
  const half = long * 0.38;
  const bx = item.x2 - ux * long, by = item.y2 - uy * long;
  return { stop: [bx, by], head: [[item.x2, item.y2], [bx - uy * half, by + ux * half], [bx + uy * half, by - ux * half]] };
}

function invert(m: readonly number[]): Matrix {
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = m;
  const det = a * d - b * c;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) throw new Error('the page has no usable size');
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

function rgbOf(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  return m ? [parseInt(m[1]!, 16) / 255, parseInt(m[2]!, 16) / 255, parseInt(m[3]!, 16) / 255] : [0, 0, 0];
}

// ----- the standard fonts: their widths and the characters they can write -----

interface FontKit { measure: Measure; allowed: Set<number> }
let fontKit: Promise<FontKit> | undefined;

function loadFontKit(): Promise<FontKit> {
  fontKit ??= loadPdfLib().then(async (lib) => {
    const scratch = await lib.PDFDocument.create();
    const fonts = new Map<FontId, PDFFont>();
    let allowed: Set<number> | undefined;
    for (const id of FONT_IDS) {
      const font = scratch.embedStandardFont(lib.StandardFonts[FONTS[id].standard]);
      fonts.set(id, font);
      const set: Set<number> = new Set(font.getCharacterSet());
      // Only characters every offered font can write, so changing the font never breaks a text.
      allowed = allowed ? new Set([...allowed].filter((code) => set.has(code))) : set;
    }
    return {
      allowed: allowed ?? new Set<number>(),
      measure: (id, text, size) => (text ? fonts.get(id)!.widthOfTextAtSize(text, size) : 0),
    };
  });
  fontKit.catch(() => { fontKit = undefined; });
  return fontKit;
}

/** Drop what the built-in fonts cannot write. Returns the kept text and the distinct characters refused. */
function latinOnly(text: string, allowed: Set<number>): { text: string; refused: string[] } {
  const refused = new Set<string>();
  let kept = '';
  for (const char of text.replace(/\r\n?/g, '\n')) {
    if (char === '\n' || allowed.has(char.codePointAt(0)!)) kept += char;
    else refused.add(char);
  }
  return { text: kept, refused: [...refused] };
}

// ----- pictures -----

const isPng = (b: Uint8Array) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
const isJpeg = (b: Uint8Array) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

/** The EXIF orientation of a JPEG (1 = stored upright). Browsers apply it; a PDF does not. */
function jpegOrientation(b: Uint8Array): number {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let at = 2;
  while (at + 4 <= b.length && view.getUint8(at) === 0xff) {
    const marker = view.getUint8(at + 1);
    if (marker === 0xda || marker === 0xd9) break;
    const length = view.getUint16(at + 2);
    if (marker === 0xe1 && at + 18 <= b.length && view.getUint32(at + 4) === 0x45786966 && view.getUint16(at + 8) === 0) {
      const tiff = at + 10;
      const little = view.getUint16(tiff) === 0x4949;
      const dir = tiff + view.getUint32(tiff + 4, little);
      if (dir + 2 > b.length) return 1;
      const entries = view.getUint16(dir, little);
      for (let i = 0; i < entries; i++) {
        const entry = dir + 2 + i * 12;
        if (entry + 12 > b.length) return 1;
        if (view.getUint16(entry, little) === 0x0112) {
          const value = view.getUint16(entry + 8, little);
          return value >= 1 && value <= 8 ? value : 1;
        }
      }
      return 1;
    }
    at += 2 + length;
  }
  return 1;
}

// ----- writing the objects into the PDF -----

/**
 * Add `items` to the PDF in `bytes` and return the new file.
 * `matrixOf(page)` is the pdf.js viewport transform of that page at scale 1 (page space to view points).
 */
export async function writeItems(lib: PdfLib, bytes: Uint8Array, items: readonly Item[], pictures: ReadonlyMap<number, Picture>, matrixOf: (page: number) => Promise<readonly number[]>): Promise<Uint8Array> {
  const doc = await lib.PDFDocument.load(bytes, { updateMetadata: false });
  const fonts = new Map<FontId, PDFFont>();
  const embedded = new Map<number, PDFImage>();
  const byPage = new Map<number, Item[]>();
  for (const item of items) byPage.set(item.page, [...(byPage.get(item.page) ?? []), item]);
  const o = lib;

  for (const [number, list] of byPage) {
    const page = doc.getPage(number - 1);
    // Wraps what is already on the page in save/restore, so nothing it left set can bend the additions.
    page.node.normalize();
    const fontKeys = new Map<FontId, ReturnType<typeof page.node.newFontDictionary>>();
    let highlightState: ReturnType<typeof page.node.newExtGState> | undefined;
    const ops: PDFOperator[] = [o.pushGraphicsState(), o.concatTransformationMatrix(...invert(await matrixOf(number)))];
    // From here on the coordinates are view points with y running down the page.

    for (const item of list) {
      const [r, g, b] = rgbOf(item.color);
      ops.push(o.pushGraphicsState());
      if (item.kind === 'text') {
        let font = fonts.get(item.font);
        if (!font) fonts.set(item.font, font = doc.embedStandardFont(lib.StandardFonts[FONTS[item.font].standard]));
        let key = fontKeys.get(item.font);
        if (!key) fontKeys.set(item.font, key = page.node.newFontDictionary(font.name, font.ref));
        linesOf(item.text).forEach((line, i) => {
          if (!line.trim()) return;
          ops.push(
            o.beginText(), o.setFontAndSize(key, item.size), o.setFillingRgbColor(r, g, b),
            // The flip turns the letters upright again in a space whose y runs down.
            o.setTextMatrix(1, 0, 0, -1, item.x, item.y + (ASCENT + i * LEADING) * item.size),
            o.showText(font.encodeText(line)), o.endText(),
          );
        });
      } else if (item.kind === 'ink') {
        ops.push(o.setLineWidth(item.width), o.setLineCap(lib.LineCapStyle.Round), o.setLineJoin(lib.LineJoinStyle.Round), o.setStrokingRgbColor(r, g, b));
        for (let i = 0; i + 1 < item.points.length; i += 2) ops.push((i ? o.lineTo : o.moveTo)(item.points[i]!, item.points[i + 1]!));
        if (item.points.length === 2) ops.push(o.lineTo(item.points[0]!, item.points[1]!));
        ops.push(o.stroke());
      } else if (isLine(item)) {
        ops.push(o.setLineWidth(item.width), o.setLineCap(item.kind === 'line' ? lib.LineCapStyle.Round : lib.LineCapStyle.Butt), o.setStrokingRgbColor(r, g, b), o.moveTo(item.x1, item.y1));
        if (item.kind === 'line') ops.push(o.lineTo(item.x2, item.y2), o.stroke());
        else {
          const { stop, head } = arrowParts(item);
          ops.push(o.lineTo(stop[0], stop[1]), o.stroke(), o.setFillingRgbColor(r, g, b));
          head.forEach(([x, y], i) => ops.push((i ? o.lineTo : o.moveTo)(x, y)));
          ops.push(o.closePath(), o.fill());
        }
      } else if (item.kind === 'image') {
        const picture = pictures.get(item.image ?? -1);
        if (!picture) continue;
        let image = embedded.get(item.image!);
        if (!image) {
          try {
            image = picture.type === 'png' ? await doc.embedPng(picture.bytes) : await doc.embedJpg(picture.bytes);
          } catch (error) {
            throw new Error(`the picture ${picture.name} could not be put into the PDF (${(error as Error)?.message ?? error})`);
          }
          embedded.set(item.image!, image);
        }
        ops.push(o.concatTransformationMatrix(item.w, 0, 0, -item.h, item.x, item.y + item.h), o.drawObject(page.node.newXObject('Image', image.ref)));
      } else if (item.kind === 'highlight' || item.kind === 'whiteout') {
        if (item.kind === 'highlight') {
          highlightState ??= page.node.newExtGState('GS', doc.context.obj({ Type: 'ExtGState', ca: HIGHLIGHT_ALPHA, BM: 'Multiply' }));
          ops.push(o.setGraphicsState(highlightState));
        }
        ops.push(o.setFillingRgbColor(r, g, b), o.rectangle(item.x, item.y, item.w, item.h), o.fill());
      } else {
        ops.push(o.setLineWidth(item.width), o.setStrokingRgbColor(r, g, b));
        if (item.fill) ops.push(o.setFillingRgbColor(r, g, b));
        if (item.kind === 'rect') ops.push(o.rectangle(item.x, item.y, item.w, item.h));
        else {
          const rx = item.w / 2, ry = item.h / 2, cx = item.x + rx, cy = item.y + ry;
          const kx = rx * 0.5522847498, ky = ry * 0.5522847498;
          ops.push(
            o.moveTo(cx + rx, cy),
            o.appendBezierCurve(cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry),
            o.appendBezierCurve(cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy),
            o.appendBezierCurve(cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry),
            o.appendBezierCurve(cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy),
            o.closePath(),
          );
        }
        ops.push(item.fill ? o.fillAndStroke() : o.stroke());
      }
      ops.push(o.popGraphicsState());
    }
    ops.push(o.popGraphicsState());
    // In pieces: a long drawing can hold more operators than one call may take as arguments.
    for (let i = 0; i < ops.length; i += 4000) page.pushOperators(...ops.slice(i, i + 4000));
  }
  return doc.save();
}

// ----- the screen -----

const SVG = 'http://www.w3.org/2000/svg';
function s(tag: string, attrs: Record<string, string | number> = {}, ...children: (SVGElement | string)[]): SVGElement {
  const el = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  el.append(...children);
  return el;
}
const round = (n: number) => Math.round(n * 100) / 100;

interface Style { color: string; width: number; size: number; font: FontId; fill: boolean }
const startingStyles = (): Record<Kind, Style> => {
  const make = (color: string, width = 2): Style => ({ color, width, size: 14, font: 'helvetica', fill: false });
  return { text: make('#111111'), ink: make('#1f3fbf'), highlight: make('#ffe600'), line: make('#d92d20'), arrow: make('#d92d20'), rect: make('#d92d20'), ellipse: make('#d92d20'), whiteout: make('#ffffff'), image: make('#000000') };
};

interface EditorOptions { tool?: Tool; handOff?: HandOff }
type Gesture =
  | { type: 'move'; pointer: number; start: [number, number]; original: Item; before: Item[]; changed: boolean }
  | { type: 'resize'; pointer: number; handle: string; original: Item; box: Box; before: Item[]; changed: boolean }
  | { type: 'draw'; pointer: number; start: [number, number]; draft: Item };

export function mountEditor(root: HTMLElement, options: EditorOptions = {}): Mounted {
  const scope = new Scope();
  const styles = startingStyles();
  const pictures = new Map<number, Picture>();
  let doc: OpenedPdf | undefined;
  let kit: FontKit | undefined;
  let items: Item[] = [];
  let past: Item[][] = [];
  let future: Item[][] = [];
  let lastTag: string | undefined;
  let nextId = 1;
  let selectedId: number | undefined;
  let tool: Tool = options.tool ?? 'select';
  let pageNo = 1;
  let zoom = 1;
  let size = { w: 612, h: 792 };
  let drawing: RenderTask | undefined;
  let generation = 0;
  let gesture: Gesture | undefined;
  let busy = false;
  const measure: Measure = (font, text, fontSize) => kit?.measure(font, text, fontSize) ?? text.length * fontSize * 0.5;
  const pxPerPoint = () => zoom * (96 / 72);

  const status = statusLine('Choose a PDF or drop one here.');
  const say = (text: string, state: 'ok' | 'error' | '' = '') => setStatus(status, text, state);
  const canvas = h('canvas', { attrs: { 'aria-hidden': 'true' } });
  // Not a Tab stop itself: focus goes from the page straight to the objects in it.
  const layer = s('svg', { class: 'pe-layer', role: 'group', 'aria-label': 'Objects added to this page', tabindex: '-1' }) as SVGSVGElement;
  const sheet = h('div', { className: 'pe-sheet' }, canvas);
  sheet.append(layer);
  const narrow = matchMedia('(max-width: 700px)');
  const stage = h('div', { className: 'pe-stage', tabIndex: 0, hidden: true, attrs: { role: 'region', 'aria-label': 'Page' } }, sheet);
  root.classList.add('pe-root');
  scope.add(() => {
    root.classList.remove('pe-root');
    drawing?.cancel();
    if (doc) void doc.view.loadingTask.destroy();
    doc = undefined;
    for (const picture of pictures.values()) URL.revokeObjectURL(picture.url);
    pictures.clear();
  });

  // ----- state helpers -----
  const selected = (): Item | undefined => items.find((item) => item.id === selectedId);
  const snapshot = (): Item[] => items.map((item) => (item.kind === 'ink' ? { ...item, points: [...item.points] } : { ...item }));
  const remember = (before: Item[]) => {
    past.push(before);
    if (past.length > MAX_UNDO) past.shift();
    future = [];
  };
  /** Call before changing `items`. Changes that share a tag (typing, nudging) make one undo step. */
  const record = (tag?: string) => {
    if (tag && tag === lastTag) return;
    remember(snapshot());
    lastTag = tag;
  };
  const replace = (next: Item) => { items = items.map((item) => (item.id === next.id ? next : item)); };
  /** Keep at least a sliver of the object on the page, so it cannot be lost off the edge. */
  const onPage = (item: Item): Item => {
    const box = bounds(item, measure);
    const keep = 6;
    const dx = Math.min(size.w - keep - box.x, Math.max(keep - (box.x + box.w), 0));
    const dy = Math.min(size.h - keep - box.y, Math.max(keep - (box.y + box.h), 0));
    return dx || dy ? shifted(item, dx, dy) : item;
  };
  const describe = (item: Item): string => {
    if (item.kind === 'text') return `Text “${item.text.replace(/\s+/g, ' ').slice(0, 40)}”`;
    return KIND_NAMES[item.kind];
  };

  // ----- drawing the objects -----
  const shapeOf = (item: Item): SVGElement[] => {
    const hit = Math.max(14 / pxPerPoint(), 'width' in item ? item.width : 0);
    if (item.kind === 'text') {
      const box = bounds(item, measure);
      const font = FONTS[item.font];
      const text = s('text', { 'font-size': item.size, 'font-family': font.css, 'font-weight': font.weight, fill: item.color, style: 'white-space: pre' });
      linesOf(item.text).forEach((line, i) => {
        if (!line.trim()) return;
        // Stretched to the width the PDF font will give it, whatever font the browser found.
        text.append(s('tspan', { x: item.x, y: item.y + (ASCENT + i * LEADING) * item.size, textLength: measure(item.font, line, item.size), lengthAdjust: 'spacingAndGlyphs' }, line));
      });
      return [s('rect', { x: box.x, y: box.y, width: box.w, height: box.h, fill: 'transparent' }), text];
    }
    if (item.kind === 'ink') {
      let d = '';
      for (let i = 0; i + 1 < item.points.length; i += 2) d += `${i ? 'L' : 'M'}${round(item.points[i]!)} ${round(item.points[i + 1]!)}`;
      if (item.points.length === 2) d += `L${round(item.points[0]!)} ${round(item.points[1]!)}`;
      const common = { d, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
      return [s('path', { ...common, stroke: 'transparent', 'stroke-width': hit }), s('path', { ...common, stroke: item.color, 'stroke-width': item.width })];
    }
    if (isLine(item)) {
      const wide = s('line', { x1: item.x1, y1: item.y1, x2: item.x2, y2: item.y2, stroke: 'transparent', 'stroke-width': hit });
      if (item.kind === 'line') return [wide, s('line', { x1: item.x1, y1: item.y1, x2: item.x2, y2: item.y2, stroke: item.color, 'stroke-width': item.width, 'stroke-linecap': 'round' })];
      const { stop, head } = arrowParts(item);
      return [wide,
        s('line', { x1: item.x1, y1: item.y1, x2: stop[0], y2: stop[1], stroke: item.color, 'stroke-width': item.width }),
        s('polygon', { points: head.map((p) => p.join(',')).join(' '), fill: item.color })];
    }
    const box = { x: item.x, y: item.y, width: item.w, height: item.h };
    if (item.kind === 'image') return [s('image', { ...box, href: pictures.get(item.image ?? -1)?.url ?? '', preserveAspectRatio: 'none' })];
    if (item.kind === 'highlight') return [s('rect', { ...box, fill: item.color, class: 'pe-highlight' })];
    if (item.kind === 'whiteout') return [s('rect', { ...box, fill: item.color })];
    const oval = { cx: item.x + item.w / 2, cy: item.y + item.h / 2, rx: item.w / 2, ry: item.h / 2 };
    const paint = { fill: item.fill ? item.color : 'none', stroke: item.color, 'stroke-width': item.width };
    const grab = { fill: 'none', stroke: 'transparent', 'stroke-width': hit, 'pointer-events': 'stroke' };
    return item.kind === 'rect' ? [s('rect', { ...box, ...grab }), s('rect', { ...box, ...paint })] : [s('ellipse', { ...oval, ...grab }), s('ellipse', { ...oval, ...paint })];
  };
  const handlesOf = (item: Item): [string, number, number][] => {
    if (isLine(item)) return [['p1', item.x1, item.y1], ['p2', item.x2, item.y2]];
    const box = bounds(item, measure);
    if (item.kind === 'text') return [['se', box.x + box.w, box.y + box.h]];
    return [['nw', box.x, box.y], ['ne', box.x + box.w, box.y], ['sw', box.x, box.y + box.h], ['se', box.x + box.w, box.y + box.h]];
  };
  const focusSelected = () => {
    const el = selectedId === undefined ? null : layer.querySelector<SVGElement>(`[data-id="${selectedId}"]`);
    if (el) el.focus({ preventScroll: true });
    else stage.focus({ preventScroll: true });
  };
  const paintLayer = (keepFocus = layer.contains(document.activeElement)) => {
    const unit = 1 / pxPerPoint();
    const nodes: SVGElement[] = [];
    const here = items.filter((item) => item.page === pageNo);
    for (const item of gesture?.type === 'draw' ? [...here, gesture.draft] : here) {
      const chosen = item.id === selectedId;
      const group = s('g', { class: 'pe-item', 'data-id': item.id, tabindex: 0, role: 'button', 'aria-pressed': String(chosen), 'aria-label': `${describe(item)}${chosen ? ', selected' : ''}` }, ...shapeOf(item));
      nodes.push(group);
    }
    const item = selected();
    if (item && item.page === pageNo) {
      const box = bounds(item, measure);
      const pad = 3 * unit;
      nodes.push(s('rect', { class: 'pe-outline', x: box.x - pad, y: box.y - pad, width: box.w + 2 * pad, height: box.h + 2 * pad, 'stroke-width': unit, 'stroke-dasharray': `${4 * unit} ${3 * unit}` }));
      for (const [name, x, y] of handlesOf(item)) {
        nodes.push(s('g', { class: 'pe-handle', 'data-handle': name },
          s('circle', { cx: x, cy: y, r: 13 * unit, fill: 'transparent' }),
          s('rect', { x: x - 4.5 * unit, y: y - 4.5 * unit, width: 9 * unit, height: 9 * unit, 'stroke-width': 1.5 * unit })));
      }
    }
    layer.replaceChildren(...nodes);
    layer.dataset.tool = tool;
    if (keepFocus) focusSelected();
  };

  // ----- drawing the page -----
  const show = async () => {
    if (!doc) return;
    const mine = ++generation;
    drawing?.cancel();
    pageInput.value = String(pageNo);
    zoomText.textContent = `${Math.round(zoom * 100)}%`;
    try {
      const page = await doc.view.getPage(pageNo);
      if (mine !== generation || scope.done) return;
      const base = page.getViewport({ scale: 1 });
      size = { w: base.width, h: base.height };
      const css = pxPerPoint();
      sheet.style.width = `${Math.floor(base.width * css)}px`;
      sheet.style.height = `${Math.floor(base.height * css)}px`;
      layer.setAttribute('viewBox', `0 0 ${base.width} ${base.height}`);
      stage.setAttribute('aria-label', `Page ${pageNo} of ${doc.view.numPages}`);
      paintLayer();
      const ratio = Math.min(devicePixelRatio || 1, Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, base.width * css * base.height * css)));
      const viewport = page.getViewport({ scale: css * ratio });
      // Drawn off screen and copied over when finished, so zooming never flashes an empty page.
      const buffer = h('canvas', { width: Math.max(1, Math.floor(viewport.width)), height: Math.max(1, Math.floor(viewport.height)) });
      const task = page.render({ canvas: buffer, viewport });
      drawing = task;
      try {
        await task.promise;
      } finally {
        if (drawing === task) drawing = undefined;
      }
      if (mine !== generation || scope.done) return;
      canvas.width = buffer.width;
      canvas.height = buffer.height;
      canvas.getContext('2d')?.drawImage(buffer, 0, 0);
    } catch (error) {
      if ((error as Error)?.name !== 'RenderingCancelledException' && !scope.done) say(`Could not draw page ${pageNo}: ${(error as Error)?.message ?? error}`, 'error');
    }
  };
  const go = (next: number) => {
    const pages = doc?.view.numPages ?? 0;
    const target = Math.min(pages, Math.max(1, Math.round(next)));
    if (!pages || target === pageNo) return void (pageInput.value = String(pageNo));
    pageNo = target;
    if (selected()?.page !== pageNo) selectedId = undefined;
    lastTag = undefined;
    stage.scrollTop = 0;
    refresh();
    void show();
    const count = items.filter((item) => item.page === pageNo).length;
    say(`Page ${pageNo} of ${pages}${count ? `, ${count} added object${count === 1 ? '' : 's'}` : ''}.`);
  };
  const setZoom = (value: number) => {
    zoom = Math.min(5, Math.max(0.25, value));
    void show();
  };
  const fit = async () => {
    if (!doc) return;
    const page = await doc.view.getPage(pageNo);
    setZoom((stage.clientWidth - 24) / (page.getViewport({ scale: 1 }).width * (96 / 72)));
  };

  // ----- the panel for the chosen tool or object -----
  const colorInput = h('input', { type: 'color', value: '#000000' });
  const widthInput = numberInput(2, 0.25, 40, 0.25);
  const fontSelect = select(FONT_IDS.map((id) => [id, FONTS[id].label] as const));
  const sizeInput = numberInput(14, 4, 400, 1);
  const fillCheck = check('Fill the shape');
  const textInput = h('textarea', { rows: 2, className: 'pe-text', spellcheck: false });
  const xInput = numberInput(0, -10000, 10000, 0.5);
  const yInput = numberInput(0, -10000, 10000, 0.5);
  const wInput = numberInput(0, 1, 10000, 0.5);
  const hInput = numberInput(0, 1, 10000, 0.5);
  const colorField = field('Colour', colorInput);
  const widthField = field('Line width (pt)', widthInput);
  const fontField = field('Font', fontSelect);
  const sizeField = field('Font size (pt)', sizeInput);
  const textField = field('Text of the selected object (Latin letters only; Enter starts a new line)', textInput);
  const placeFields = [field('Left (pt)', xInput), field('Top (pt)', yInput), field('Width (pt)', wInput), field('Height (pt)', hInput)];
  const placeRow = h('div', { className: 'wa-row end' }, ...placeFields);
  const styleRow = h('div', { className: 'wa-row end' }, colorField, widthField, fontField, sizeField, fillCheck.el);
  const panel = h('div', { className: 'pe-panel', hidden: true, attrs: { role: 'group', 'aria-label': 'Properties' } }, styleRow, textField, placeRow);

  const refresh = () => {
    const item = selected();
    const kind: Kind | undefined = item?.kind ?? (tool === 'select' ? undefined : tool);
    const style = kind ? styles[kind] : undefined;
    const active = document.activeElement;
    const put = (input: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string) => { if (input !== active && input.value !== value) input.value = value; };
    const hasWidth = kind === 'ink' || kind === 'line' || kind === 'arrow' || kind === 'rect' || kind === 'ellipse';
    // Fields that do not apply are switched off rather than hidden: the panel keeps its height,
    // so the page never jumps under the pointer when the selection changes.
    colorInput.disabled = !kind || kind === 'image';
    widthInput.disabled = !hasWidth;
    fontSelect.disabled = sizeInput.disabled = kind !== 'text';
    fillCheck.input.disabled = kind !== 'rect' && kind !== 'ellipse';
    textInput.disabled = item?.kind !== 'text';
    xInput.disabled = yInput.disabled = !item;
    panel.setAttribute('aria-label', item ? `Properties of the selected ${KIND_NAMES[item.kind].toLowerCase()}` : kind ? `Settings for the next ${KIND_NAMES[kind].toLowerCase()}` : 'Properties (nothing selected)');
    if (item) {
      put(colorInput, item.color);
      if ('width' in item) put(widthInput, String(item.width));
      if (item.kind === 'text') {
        put(fontSelect, item.font);
        put(sizeInput, String(item.size));
        put(textInput, item.text);
      }
      if ('fill' in item) fillCheck.input.checked = item.fill;
      const box = bounds(item, measure);
      put(xInput, String(round(box.x)));
      put(yInput, String(round(box.y)));
      put(wInput, String(round(box.w)));
      put(hInput, String(round(box.h)));
      // A text box is as wide as its words; its height follows the font size.
      wInput.disabled = hInput.disabled = item.kind === 'text';
    } else {
      wInput.disabled = hInput.disabled = true;
      for (const input of [textInput, xInput, yInput, wInput, hInput]) put(input, '');
    }
    if (!item && style) {
      put(colorInput, style.color);
      put(widthInput, String(style.width));
      put(fontSelect, style.font);
      put(sizeInput, String(style.size));
      fillCheck.input.checked = style.fill;
    }
    for (const [id, el] of toolButtons) el.setAttribute('aria-pressed', String(id === tool));
    const any = selectedId !== undefined;
    deleteButton.disabled = frontButton.disabled = backButton.disabled = !any;
    undoButton.disabled = !past.length;
    redoButton.disabled = !future.length;
    placeButton.disabled = tool === 'select' || tool === 'ink';
    const n = items.length;
    counter.textContent = n ? `${n} object${n === 1 ? '' : 's'} added on ${new Set(items.map((i) => i.page)).size} page(s)` : 'Nothing added yet';
  };
  const redraw = () => {
    paintLayer();
    refresh();
  };
  /** Change a property of the selected object, and make it the default for the next one of its kind. */
  const setStyle = (name: keyof Style, value: Style[keyof Style]) => {
    const item = selected();
    const kind: Kind | undefined = item?.kind ?? (tool === 'select' ? undefined : tool);
    if (kind) (styles[kind] as unknown as Record<string, unknown>)[name] = value;
    if (!item) return;
    if (!(name in item)) return;
    record(`style:${item.id}:${name}`);
    replace(onPage({ ...item, [name]: value } as Item));
    redraw();
  };
  colorInput.addEventListener('input', () => setStyle('color', colorInput.value));
  widthInput.addEventListener('input', () => { if (widthInput.value.trim()) setStyle('width', readNumber(widthInput, 2, 0.25, 40)); });
  sizeInput.addEventListener('input', () => { if (sizeInput.value.trim()) setStyle('size', readNumber(sizeInput, 14, 4, 400)); });
  fontSelect.addEventListener('change', () => setStyle('font', fontSelect.value as FontId));
  fillCheck.input.addEventListener('change', () => setStyle('fill', fillCheck.input.checked));
  textInput.addEventListener('input', () => {
    const item = selected();
    if (!item || item.kind !== 'text' || !kit) return;
    const { text, refused } = latinOnly(textInput.value, kit.allowed);
    if (refused.length) {
      const caret = Math.max(0, (textInput.selectionStart ?? text.length) - (textInput.value.length - text.length));
      textInput.value = text;
      textInput.setSelectionRange(caret, caret);
      say(`Not added: ${refused.slice(0, 8).map((c) => (c === '\t' ? 'tab' : `“${c}”`)).join(' ')}${refused.length > 8 ? ' and others' : ''}. Only Latin text can be written, because the text uses the fonts built into every PDF reader.`, 'error');
    }
    if (text === item.text) return;
    record(`text:${item.id}`);
    replace({ ...item, text });
    redraw();
  });
  const placeFrom = (which: 'x' | 'y' | 'w' | 'h', input: HTMLInputElement) => input.addEventListener('input', () => {
    const item = selected();
    if (!item || !input.value.trim() || !Number.isFinite(Number(input.value))) return;
    const from = bounds(item, measure);
    const value = which === 'w' || which === 'h' ? Math.max(1, Number(input.value)) : Number(input.value);
    const to = { ...from, [which]: value };
    record(`place:${item.id}:${which}`);
    replace(which === 'x' || which === 'y' ? shifted(item, to.x - from.x, to.y - from.y) : fitted(item, from, to));
    redraw();
  });
  placeFrom('x', xInput);
  placeFrom('y', yInput);
  placeFrom('w', wInput);
  placeFrom('h', hInput);

  // ----- actions -----
  const choose = (id: number | undefined, focus = false) => {
    if (id !== selectedId) lastTag = undefined;
    selectedId = id;
    paintLayer(focus || undefined);
    refresh();
  };
  const add = (item: Item, message: string) => {
    record();
    items = [...items, item];
    selectedId = item.id;
    redraw();
    say(message);
  };
  const removeSelected = () => {
    const item = selected();
    if (!item) return say('Select an object first.', 'error');
    const hadFocus = layer.contains(document.activeElement);
    record();
    items = items.filter((other) => other !== item);
    selectedId = undefined;
    paintLayer(hadFocus);
    refresh();
    say(`${describe(item)} deleted.`);
  };
  const restack = (toFront: boolean) => {
    const item = selected();
    if (!item) return;
    record();
    const rest = items.filter((other) => other !== item);
    items = toFront ? [...rest, item] : [item, ...rest];
    redraw();
    say(`${describe(item)} moved to the ${toFront ? 'front' : 'back'}.`);
  };
  const travel = (from: Item[][], to: Item[][], word: string) => {
    const state = from.pop();
    if (!state) return say(`Nothing to ${word}.`);
    to.push(snapshot());
    items = state;
    lastTag = undefined;
    if (!selected() || selected()?.page !== pageNo) selectedId = undefined;
    redraw();
    say(word === 'undo' ? 'Undone.' : 'Redone.');
  };
  const undo = () => travel(past, future, 'undo');
  const redo = () => travel(future, past, 'redo');

  const fresh = (kind: Exclude<Kind, 'image' | 'ink'>, x: number, y: number): Item => {
    const style = styles[kind];
    const base = { id: nextId++, page: pageNo, color: style.color };
    if (kind === 'text') return { ...base, kind, x, y, text: 'Text', size: style.size, font: style.font };
    if (kind === 'line' || kind === 'arrow') return { ...base, kind, x1: x, y1: y, x2: x + 120, y2: y, width: style.width };
    const [w, hgt] = kind === 'highlight' ? [160, 16] : kind === 'whiteout' ? [160, 28] : [140, 80];
    return { ...base, kind, x, y, w, h: hgt, width: style.width, fill: style.fill };
  };
  const editText = () => {
    refresh();
    textInput.focus();
    textInput.select();
  };
  const addText = (x: number, y: number) => {
    const item = fresh('text', x, y) as TextItem;
    // The click marks the baseline's left end, which is where people aim.
    add(onPage({ ...item, y: y - ASCENT * item.size }), 'Text added. Type in the Text box below the tools; drag it or use the arrow keys to move it.');
    setTool('select', true);
    editText();
  };
  const placeAtCentre = () => {
    if (!doc || tool === 'select') return say('Choose a tool first.', 'error');
    if (tool === 'ink') return say('Freehand drawing needs a mouse, pen or finger. Lines, arrows and shapes can be placed and moved with the keyboard.', 'error');
    if (tool === 'text') return addText(size.w / 2 - 20, size.h / 2);
    const item = fresh(tool, 0, 0);
    const box = bounds(item, measure);
    add(shifted(item, size.w / 2 - box.w / 2, size.h / 2 - box.h / 2), `${KIND_NAMES[tool]} placed in the middle of page ${pageNo}. Arrow keys move it, Alt + arrow keys resize it.`);
    focusSelected();
  };
  const TOOL_HINTS: Record<Tool, string> = {
    select: 'Select: click an object to choose it, drag to move it, drag a corner to resize it.',
    text: 'Text: click where the text should start, or use “Place in the middle”.',
    ink: 'Draw: drag on the page with a mouse, pen or finger.',
    highlight: 'Highlight: drag across what you want to mark.',
    line: 'Line: drag from one end to the other.',
    arrow: 'Arrow: drag from the tail to the tip.',
    rect: 'Rectangle: drag from one corner to the opposite one.',
    ellipse: 'Ellipse: drag from one corner of its box to the opposite one.',
    whiteout: `Whiteout: drag over what you want to cover. ${WHITEOUT_WARNING}`,
  };
  function setTool(next: Tool, quiet = false) {
    tool = next;
    lastTag = undefined;
    layer.dataset.tool = tool;
    refresh();
    if (!quiet) say(TOOL_HINTS[next]);
  }

  // ----- pointer: mouse, pen and touch alike -----
  const pointOf = (event: PointerEvent): [number, number] => {
    const box = layer.getBoundingClientRect();
    return [((event.clientX - box.left) / Math.max(1, box.width)) * size.w, ((event.clientY - box.top) / Math.max(1, box.height)) * size.h];
  };
  const resized = (g: Extract<Gesture, { type: 'resize' }>, [px, py]: [number, number]): Item => {
    const item = g.original;
    if (isLine(item)) return g.handle === 'p1' ? { ...item, x1: px, y1: py } : { ...item, x2: px, y2: py };
    const from = g.box;
    const west = g.handle.includes('w'), north = g.handle.startsWith('n');
    const ax = west ? from.x + from.w : from.x, ay = north ? from.y + from.h : from.y; // the corner that stays put
    let w = Math.max(MIN_SIZE, west ? ax - px : px - ax);
    let hgt = Math.max(MIN_SIZE, north ? ay - py : py - ay);
    if ((item.kind === 'image' || item.kind === 'text') && from.w > 0 && from.h > 0) {
      const scale = Math.max(w / from.w, hgt / from.h);
      w = from.w * scale;
      hgt = from.h * scale;
    }
    return fitted(item, from, { x: west ? ax - w : ax, y: north ? ay - hgt : ay, w, h: hgt });
  };
  const drafted = (g: Extract<Gesture, { type: 'draw' }>, [px, py]: [number, number]): Item => {
    const draft = g.draft;
    if (draft.kind === 'ink') {
      const n = draft.points.length;
      if (Math.hypot(px - draft.points[n - 2]!, py - draft.points[n - 1]!) >= 0.75 / pxPerPoint()) draft.points.push(px, py);
      return draft;
    }
    if (isLine(draft)) return { ...draft, x2: px, y2: py };
    if (draft.kind === 'text') return draft;
    const [sx, sy] = g.start;
    return { ...draft, x: Math.min(sx, px), y: Math.min(sy, py), w: Math.abs(px - sx), h: Math.abs(py - sy) };
  };
  scope.on(layer, 'pointerdown', (event: PointerEvent) => {
    if (!doc || gesture || (event.pointerType === 'mouse' && event.button !== 0)) return;
    const point = pointOf(event);
    const target = event.target as Element;
    const handle = target.closest('[data-handle]')?.getAttribute('data-handle');
    const hitId = Number(target.closest('[data-id]')?.getAttribute('data-id') ?? NaN);
    const chosen = selected();
    if (handle && chosen) {
      gesture = { type: 'resize', pointer: event.pointerId, handle, original: chosen, box: bounds(chosen, measure), before: snapshot(), changed: false };
    } else if (tool === 'select') {
      const hit = items.find((item) => item.id === hitId);
      if (!hit) {
        // Empty page: let a finger scroll it, and drop the selection.
        if (selectedId !== undefined) choose(undefined);
        event.preventDefault();
        stage.focus({ preventScroll: true });
        return;
      }
      choose(hit.id, true);
      gesture = { type: 'move', pointer: event.pointerId, start: point, original: hit, before: snapshot(), changed: false };
    } else if (tool === 'text') {
      event.preventDefault();
      return addText(point[0], point[1]);
    } else {
      const style = styles[tool];
      const start = fresh(tool === 'ink' ? 'line' : tool, point[0], point[1]);
      const draft: Item = tool === 'ink'
        ? { id: start.id, page: pageNo, kind: 'ink', color: style.color, width: style.width, points: [point[0], point[1]] }
        : isLine(start) ? { ...start, x2: point[0], y2: point[1] }
        : start.kind === 'text' || start.kind === 'ink' ? start : { ...start, w: 0, h: 0 };
      gesture = { type: 'draw', pointer: event.pointerId, start: point, draft };
      selectedId = undefined;
    }
    event.preventDefault();
    try { layer.setPointerCapture(event.pointerId); } catch { /* the pointer is already gone */ }
    paintLayer(false);
  });
  scope.on(layer, 'pointermove', (event: PointerEvent) => {
    const g = gesture;
    if (!g || event.pointerId !== g.pointer) return;
    if (g.type === 'draw') {
      const samples = g.draft.kind === 'ink' && event.getCoalescedEvents ? event.getCoalescedEvents() : [];
      for (const sample of samples.length ? samples : [event]) g.draft = drafted(g, pointOf(sample));
    } else {
      const point = pointOf(event);
      if (g.type === 'move') {
        const dx = point[0] - g.start[0], dy = point[1] - g.start[1];
        if (!g.changed && Math.hypot(dx, dy) < 2 / pxPerPoint()) return;
        replace(onPage(shifted(g.original, dx, dy)));
      } else replace(resized(g, point));
      g.changed = true;
    }
    paintLayer(false);
    refresh();
  });
  const finish = (event: PointerEvent, cancelled: boolean) => {
    const g = gesture;
    if (!g || event.pointerId !== g.pointer) return;
    gesture = undefined;
    if (layer.hasPointerCapture(event.pointerId)) layer.releasePointerCapture(event.pointerId);
    if (g.type === 'draw') {
      if (cancelled) return redraw();
      let item = g.draft;
      const box = bounds(item, measure);
      // A click without a drag places one of the usual size at that spot.
      if (item.kind !== 'ink' && item.kind !== 'text' && Math.hypot(box.w, box.h) < 4) item = { ...fresh(item.kind as Exclude<Kind, 'image' | 'ink'>, g.start[0], g.start[1]), id: item.id };
      add(item, `${KIND_NAMES[item.kind]} added to page ${pageNo}.`);
      // Focus goes to the new object, so the arrow keys can adjust it straight away.
      focusSelected();
      return;
    }
    if (cancelled && g.changed) items = g.before;
    else if (g.changed) {
      remember(g.before);
      lastTag = undefined;
    }
    paintLayer(true);
    refresh();
  };
  scope.on(layer, 'pointerup', (event: PointerEvent) => finish(event, false));
  scope.on(layer, 'pointercancel', (event: PointerEvent) => finish(event, true));
  scope.on(layer, 'focusin', (event: FocusEvent) => {
    const id = Number((event.target as Element).closest('[data-id]')?.getAttribute('data-id') ?? NaN);
    if (!gesture && Number.isFinite(id) && id !== selectedId) choose(id, true);
  });

  // ----- keyboard -----
  scope.on(stage, 'keydown', (event: KeyboardEvent) => {
    if (!doc) return;
    const key = event.key;
    const command = event.ctrlKey || event.metaKey;
    const item = layer.contains(event.target as Node) ? selected() : undefined;
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const arrow = arrows[key];
    if (command && key.toLowerCase() === 'z') (event.shiftKey ? redo : undo)();
    else if (command && key.toLowerCase() === 'y') redo();
    else if (command) return;
    else if (key === 'Escape' && gesture) {
      if (gesture.type !== 'draw' && gesture.changed) items = gesture.before;
      gesture = undefined;
      redraw();
    }
    else if (item && arrow) {
      const stepBy = event.shiftKey ? 10 : 1;
      if (event.altKey) {
        const from = bounds(item, measure);
        const to = { ...from, w: Math.max(MIN_SIZE, from.w + arrow[0] * stepBy), h: Math.max(MIN_SIZE, from.h + arrow[1] * stepBy) };
        if (item.kind === 'text') {
          // For text, resizing means a larger or smaller font.
          const bigger = arrow[0] + arrow[1];
          record(`size:${item.id}`);
          replace(onPage({ ...item, size: Math.min(400, Math.max(4, item.size + bigger * (event.shiftKey ? 4 : 1))) }));
        } else {
          record(`resize:${item.id}`);
          replace(fitted(item, from, to));
        }
      } else {
        record(`nudge:${item.id}`);
        replace(onPage(shifted(item, arrow[0] * stepBy, arrow[1] * stepBy)));
      }
      redraw();
    }
    else if (item && (key === 'Delete' || key === 'Backspace')) removeSelected();
    else if (item && key === 'Escape') choose(undefined, true);
    else if (item && item.kind === 'text' && key === 'Enter') editText();
    else if (event.target === stage && key === 'PageDown') go(pageNo + 1);
    else if (event.target === stage && key === 'PageUp') go(pageNo - 1);
    else if (event.target === stage && key === 'Enter' && tool !== 'select') placeAtCentre();
    else return;
    event.preventDefault();
  });

  // ----- pictures -----
  const addPicture = async (file: File) => {
    if (!doc) return;
    let bytes = new Uint8Array(await file.arrayBuffer());
    let type: 'png' | 'jpg';
    if (isPng(bytes)) type = 'png';
    else if (isJpeg(bytes)) type = 'jpg';
    else return say(`${file.name} is neither a PNG nor a JPEG picture.`, 'error');
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(new Blob([bytes], { type: type === 'png' ? 'image/png' : 'image/jpeg' }));
    } catch {
      return say(`${file.name} could not be read as a picture.`, 'error');
    }
    const { width, height } = bitmap;
    let note = '';
    if (type === 'jpg' && jpegOrientation(bytes) !== 1) {
      // The camera stored it sideways with a note to turn it. A PDF ignores that note, so the picture is redrawn upright.
      const turned = h('canvas', { width, height });
      turned.getContext('2d')?.drawImage(bitmap, 0, 0);
      const blob = await new Promise<Blob | null>((resolve) => turned.toBlob(resolve, 'image/jpeg', 0.92));
      if (!blob) return say(`${file.name} could not be turned upright.`, 'error');
      bytes = new Uint8Array(await blob.arrayBuffer());
      note = ' It was stored sideways, so it was re-saved upright as a JPEG.';
    }
    bitmap.close();
    if (scope.done || !doc) return;
    const id = nextId++;
    pictures.set(id, { bytes, type, name: file.name, url: URL.createObjectURL(new Blob([bytes], { type: type === 'png' ? 'image/png' : 'image/jpeg' })) });
    const scale = Math.min(0.75, (size.w * 0.5) / width, (size.h * 0.5) / height);
    const w = width * scale, hgt = height * scale;
    add({ id: nextId++, page: pageNo, kind: 'image', color: '#000000', x: (size.w - w) / 2, y: (size.h - hgt) / 2, w, h: hgt, width: 0, fill: false, image: id },
      `Picture added in the middle of page ${pageNo}.${note} Drag it into place; corners resize it.`);
    setTool('select', true);
    focusSelected();
  };

  // ----- files -----
  const open = async (files: File[]) => {
    const file = files[0];
    if (!file || busy) return;
    busy = true;
    say(`Opening ${file.name}…`);
    try {
      const [opened, fonts] = await Promise.all([openPdf(file), loadFontKit()]);
      if (scope.done) return void opened.view.loadingTask.destroy();
      drawing?.cancel();
      if (doc) void doc.view.loadingTask.destroy();
      doc = opened;
      kit = fonts;
      items = [];
      past = [];
      future = [];
      selectedId = undefined;
      lastTag = undefined;
      pageNo = 1;
      pageInput.max = String(opened.view.numPages);
      total.textContent = `of ${opened.view.numPages}`;
      stage.hidden = toolRow.hidden = navRow.hidden = panel.hidden = saveRow.hidden = false;
      refresh();
      await fit();
      // On a phone the controls fill the screen: bring the status line and the tools up so the page follows soon after.
      if (narrow.matches) status.scrollIntoView({ block: 'start' });
      say(`${file.name}: ${opened.view.numPages} page${opened.view.numPages === 1 ? '' : 's'}. ${TOOL_HINTS[tool]}`, 'ok');
    } catch (error) {
      if (!scope.done) say(error instanceof PdfOpenError ? error.message : `Could not open ${file.name}: ${(error as Error)?.message ?? error}`, 'error');
    } finally {
      busy = false;
    }
  };
  const build = async (): Promise<Uint8Array | undefined> => {
    const current = doc;
    if (!current || busy) return undefined;
    busy = true;
    say('Writing the PDF…');
    try {
      const lib = await loadPdfLib();
      const bytes = await writeItems(lib, current.bytes, snapshot(), pictures, async (page) => (await current.view.getPage(page)).getViewport({ scale: 1 }).transform);
      return scope.done ? undefined : bytes;
    } catch (error) {
      if (!scope.done) say(`Could not write the PDF: ${(error as Error)?.message ?? error}`, 'error');
      return undefined;
    } finally {
      busy = false;
    }
  };
  const outputName = () => `${outputStem(doc?.name)}-edited.pdf`;
  const blobOf = (bytes: Uint8Array) => new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
  const summary = () => {
    const n = items.length;
    const covers = items.some((item) => item.kind === 'whiteout');
    return `${n} object${n === 1 ? '' : 's'} written into the pages.${covers ? ` ${WHITEOUT_WARNING}` : ''}`;
  };

  // ----- controls -----
  const toolButtons = new Map<Tool, HTMLButtonElement>(TOOL_NAMES.map(([id, label]) => [id, button(label, () => setTool(id))]));
  const picker = h('input', { type: 'file', accept: '.png,.jpg,.jpeg,image/png,image/jpeg', className: 'pe-hidden-file', tabIndex: -1, attrs: { 'aria-hidden': 'true' } });
  picker.addEventListener('change', () => {
    const file = picker.files?.[0];
    picker.value = '';
    if (file) void addPicture(file);
  });
  const pictureButton = button('Add picture…', () => picker.click());
  pictureButton.title = 'A PNG or JPEG, for example a signature';
  const placeButton = button('Place in the middle', placeAtCentre);
  const toolRow = h('div', { className: 'wa-row pe-tools', hidden: true, attrs: { role: 'toolbar', 'aria-label': 'Tools' } }, ...toolButtons.values(), pictureButton, picker, placeButton);
  const pageInput = numberInput(1, 1, 1);
  pageInput.setAttribute('aria-label', 'Page number');
  pageInput.classList.add('pe-page');
  pageInput.addEventListener('change', () => go(readNumber(pageInput, pageNo)));
  const total = h('span', { className: 'wa-note', textContent: 'of 0' });
  const zoomText = h('span', { className: 'wa-note' });
  const undoButton = button('Undo', undo);
  const redoButton = button('Redo', redo);
  const deleteButton = button('Delete', removeSelected);
  const frontButton = button('To front', () => restack(true));
  const backButton = button('To back', () => restack(false));
  const navRow = h('div', { className: 'wa-row', hidden: true },
    button('Previous page', () => go(pageNo - 1)), pageInput, total, button('Next page', () => go(pageNo + 1)),
    button('Zoom out', () => setZoom(zoom / 1.25)), button('Zoom in', () => setZoom(zoom * 1.25)), button('Fit width', () => void fit()), zoomText,
    undoButton, redoButton, deleteButton, frontButton, backButton);
  const counter = h('span', { className: 'wa-note' });
  const saveButton = button('Save as a new PDF', async () => {
    const bytes = await build();
    if (!bytes) return;
    saveBlob(blobOf(bytes), outputName());
    say(`Saved ${outputName()}. ${summary()}`, 'ok');
  }, 'primary');
  const handOff = options.handOff;
  const sendButton = handOff ? button(handOff.label, async () => {
    const bytes = await build();
    if (!bytes) return;
    handOff.take(new File([blobOf(bytes)], outputName(), { type: 'application/pdf' }));
    say(`Passed on. ${summary()}`, 'ok');
  }) : undefined;
  const saveRow = h('div', { className: 'wa-row', hidden: true }, saveButton, sendButton, counter);

  const opener = filesInput('PDF file', '.pdf,application/pdf', false, (files) => void open(files), 'Opened in this page and not uploaded. Opening another file discards what you added to this one.');
  scope.on(root, 'dragover', (event: DragEvent) => event.preventDefault());
  scope.on(root, 'drop', (event: DragEvent) => {
    const file = event.dataTransfer?.files[0];
    if (!file) return;
    event.preventDefault();
    if (isPdfFile(file)) void open([file]);
    else if (doc && /^image\/(png|jpeg)$/.test(file.type)) void addPicture(file);
    else say('Drop a PDF to open it, or a PNG or JPEG picture to add it to the page.', 'error');
  });

  // On a narrow screen the properties panel goes below the page, so the page is not two screens down.
  const placePanel = () => (narrow.matches ? stage.after(panel) : stage.before(panel));
  scope.on(narrow, 'change', placePanel);
  root.append(
    opener.el, status, toolRow, navRow, panel, stage, saveRow,
    h('p', { className: 'wa-note' },
      'This adds new things on top of each page. It does not change the words already in the PDF: existing text cannot be retyped, moved or deleted here. ',
      h('strong', { textContent: WHITEOUT_WARNING }),
      ' To remove content for good, use the ', h('a', { href: '/pdf-redact', textContent: 'pdf-redact' }), ' tool.'),
    note('Text is written with the fonts built into every PDF reader (Helvetica, Times, Courier), which cover Latin letters only: other scripts and emoji are refused rather than saved as blanks. What you add becomes part of the page content (real text, lines and pictures, not comments), so it prints and shows in every reader, and it cannot be edited again after saving.'),
    note('Keys: Tab reaches each added object. With one focused, the arrow keys move it by 1 pt (Shift: 10 pt), Alt + arrow keys resize it, Delete removes it, Enter edits a text, Escape lets go. With the page focused, Page Up and Page Down change page and Enter places the chosen tool’s object in the middle. Ctrl or ⌘ + Z undoes, with Shift it redoes. Left, Top, Width and Height are in points (1/72 inch) from the top left corner of the page as shown.'),
  );
  placePanel();
  layer.dataset.tool = tool;
  refresh();
  return { dispose: scope.dispose, open };
}


export const pdfEditor: WebApp = {
  ...pdfEditorMeta,
  mount: (root) => mountEditor(root).dispose,
};

export const pdfAnnotate: WebApp = {
  ...pdfAnnotateMeta,
  mount: (root) => mountEditor(root, { tool: 'highlight' }).dispose,
};

export const pdfStudio: WebApp = {
  ...pdfStudioMeta,
  mount(root) {
    const pagesPanel = h('div', { className: 'pe-pane' });
    const editPanel = h('div', { className: 'pe-pane', hidden: true });
    const tabButtons = { pages: button('1. Arrange pages', () => show('pages')), edit: button('2. Add to pages', () => show('edit')) };
    const show = (which: 'pages' | 'edit') => {
      pagesPanel.hidden = which !== 'pages';
      editPanel.hidden = which !== 'edit';
      tabButtons.pages.setAttribute('aria-pressed', String(which === 'pages'));
      tabButtons.edit.setAttribute('aria-pressed', String(which === 'edit'));
    };
    const editor = mountEditor(editPanel, { handOff: { label: 'Arrange the pages of this result', take: (file) => { show('pages'); void organiser.open([file]); tabButtons.pages.focus(); } } });
    const organiser = mountOrganizer(pagesPanel, { handOff: { label: 'Add text and marks to this result', take: (file) => { show('edit'); void editor.open([file]); tabButtons.edit.focus(); } } });
    show('pages');
    root.append(
      h('div', { className: 'wa-tabs', attrs: { role: 'group', 'aria-label': 'Step' } }, tabButtons.pages, tabButtons.edit),
      note('The two steps each hold their own copy of the document. Use the “…this result” button in one step to carry its result into the other; that replaces what the other step had open. Save from whichever step you finish in.'),
      pagesPanel, editPanel,
    );
    return () => {
      editor.dispose();
      organiser.dispose();
    };
  },
};

export { pdfOrganizer };
export const pdfEditApps: WebApp[] = [pdfOrganizer, pdfEditor, pdfAnnotate, pdfStudio];
