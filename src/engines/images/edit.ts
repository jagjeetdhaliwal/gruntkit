// Edits that change the canvas or the alpha channel: extend the canvas, trim
// empty edges, opacity, drop shadow, sticker outline, red-eye, an instant-film
// frame and a date stamp. Pixel work is done on straight-alpha rasters with
// explicit arithmetic; only text is drawn with the canvas.
import type { Surface } from '../../platform.ts';
import { ToolError, parseDecimal } from '../../registry.ts';
import { utcMs } from '../convert/time-core.ts';
import { parseColor } from '../design/util.ts';
import { inspect } from './formats.ts';
import { checkSize, imageEngine, inRange, rasterOf, surfaceOf, wholeNumber, withName, type Step } from './io.ts';
import { cropRaster, gaussianBlur, newRaster, to8, type Raster } from './pixels.ts';

const GRAVITY = ['center', 'top', 'bottom', 'left', 'right', 'top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;

/** A colour parameter that may also be "transparent", as 0-255 RGBA. */
export function colorOrClear(text: string, label: string): [number, number, number, number] {
  if (text.trim().toLowerCase() === 'transparent') return [0, 0, 0, 0];
  const { r, g, b, a } = parseColor(withName(text), label);
  return [Math.round(r), Math.round(g), Math.round(b), Math.round(a * 255)];
}

/** Fill a raster with one colour. */
function fill(raster: Raster, color: readonly number[]): void {
  for (let i = 0; i < raster.data.length; i += 4) raster.data.set(color, i);
}

/**
 * Draw `top` over `bottom` at (dx, dy) with the "source over" rule on straight
 * alpha: a = at + ab (1 - at), c = (ct at + cb ab (1 - at)) / a. `bottom` is changed.
 */
export function over(bottom: Raster, top: Raster, dx: number, dy: number): void {
  for (let y = 0; y < top.height; y++) {
    const by = y + dy;
    if (by < 0 || by >= bottom.height) continue;
    for (let x = 0; x < top.width; x++) {
      const bx = x + dx;
      if (bx < 0 || bx >= bottom.width) continue;
      const t = (y * top.width + x) * 4;
      const ta = top.data[t + 3]! / 255;
      if (ta === 0) continue;
      const b = (by * bottom.width + bx) * 4;
      if (ta === 1) { bottom.data.set(top.data.subarray(t, t + 4), b); continue; }
      const ba = bottom.data[b + 3]! / 255;
      const a = ta + ba * (1 - ta);
      for (let c = 0; c < 3; c++) bottom.data[b + c] = to8((top.data[t + c]! * ta + bottom.data[b + c]! * ba * (1 - ta)) / a);
      bottom.data[b + 3] = to8(a * 255);
    }
  }
}

/** Copy a raster into a larger transparent one at (dx, dy). */
function placed(source: Raster, width: number, height: number, dx: number, dy: number): Raster {
  const out = newRaster(width, height);
  for (let y = 0; y < source.height; y++) out.data.set(source.data.subarray(y * source.width * 4, (y + 1) * source.width * 4), ((y + dy) * width + dx) * 4);
  return out;
}

// ------------------------------------------------------------- canvas size

/** CSS-style padding: one value for all sides, two for vertical and horizontal, four for top, right, bottom, left. */
function parsePadding(text: string): [number, number, number, number] {
  const parts = text.split(/[\s,]+/).filter(Boolean).map((t) => parseDecimal(t) ?? NaN);
  if (parts.length < 1 || parts.length > 4 || parts.some((n) => !Number.isInteger(n) || n < 0)) {
    throw new ToolError(`Cannot read padding "${text}"; give whole pixels as in CSS: one value for every side, two for top-and-bottom and left-and-right, three for top, left-and-right and bottom, or four for top, right, bottom, left`);
  }
  // CSS shorthand: missing values repeat the opposite side (right from top, bottom from top, left from right).
  const [a, b = a, c = a, d = b] = parts;
  return [a!, b!, c!, d!];
}

function parseAspect(text: string): number {
  const match = /^\s*(\d+(?:\.\d+)?)\s*[:/x]\s*(\d+(?:\.\d+)?)\s*$/.exec(text);
  const ratio = match ? Number(match[1]) / Number(match[2]) : NaN;
  if (!(ratio > 0) || !Number.isFinite(ratio)) throw new ToolError(`Cannot read ratio "${text}"; use a form like 1:1, 4:5 or 16:9`);
  return ratio;
}

/** Where the picture sits on the new canvas: its top-left corner. */
function offsetFor(gravity: string, room: number, horizontal: boolean): number {
  const start = horizontal ? gravity.includes('left') : gravity.startsWith('top');
  const end = horizontal ? gravity.includes('right') : gravity.startsWith('bottom');
  return start ? 0 : end ? room : Math.floor(room / 2);
}

export const imageCanvasSize = imageEngine({
  id: 'image-canvas-size',
  suffix: 'canvas',
  params: {
    width: { type: 'number', description: 'New canvas width in pixels; omitted keeps the picture\'s width. Smaller than the picture crops it' },
    height: { type: 'number', description: 'New canvas height in pixels; omitted keeps the picture\'s height. Smaller than the picture crops it' },
    padding: { type: 'string', default: '', description: 'Space to add instead of a size, in pixels, as in CSS: "40" on every side, "20 40" top-and-bottom then left-and-right, "10 20 30" top, left-and-right, bottom, or "10 20 30 40" top, right, bottom, left' },
    ratio: { type: 'string', default: '', description: 'Grow the canvas to the smallest one of this aspect ratio (such as 1:1, 4:5 or 16:9) that holds the whole picture' },
    gravity: { type: 'enum', values: GRAVITY, default: 'center', description: 'Where the picture sits on the new canvas (with width, height or ratio)' },
    color: { type: 'string', default: 'transparent', description: 'Colour of the added space: "transparent", hex, rgb() or hsl(). JPEG output puts the background colour behind transparent space' },
  },
  run(image, args, graphics): Step {
    const source = rasterOf(image.surface);
    const { width: w, height: h } = source;
    const ways = [args.width !== undefined || args.height !== undefined, args.padding !== '', args.ratio !== ''].filter(Boolean).length;
    if (ways === 0) throw new ToolError('Give a new "width" and/or "height", a "padding", or a "ratio"');
    if (ways > 1) throw new ToolError('Give only one of: width/height, padding, ratio');
    let width = w;
    let height = h;
    let x: number;
    let y: number;
    if (args.padding !== '') {
      const [top, right, bottom, left] = parsePadding(args.padding);
      [width, height, x, y] = [w + left + right, h + top + bottom, left, top];
    } else {
      if (args.ratio !== '') {
        const ratio = parseAspect(args.ratio);
        if (w / h > ratio) height = Math.round(w / ratio); else width = Math.round(h * ratio);
        width = Math.max(width, w);
        height = Math.max(height, h);
      } else {
        if (args.width !== undefined) width = wholeNumber(args.width, 'width', 1, 100000);
        if (args.height !== undefined) height = wholeNumber(args.height, 'height', 1, 100000);
      }
      x = offsetFor(args.gravity, width - w, true);
      y = offsetFor(args.gravity, height - h, false);
    }
    checkSize(width, height);
    const out = newRaster(width, height);
    const color = colorOrClear(args.color, 'color');
    fill(out, color);
    // Copy the overlap of the picture and the canvas; where the canvas is smaller the picture is cropped.
    for (let row = 0; row < h; row++) {
      const oy = row + y;
      if (oy < 0 || oy >= height) continue;
      const from = Math.max(0, -x);
      const to = Math.min(w, width - x);
      if (to > from) out.data.set(source.data.subarray((row * w + from) * 4, (row * w + to) * 4), (oy * width + x + from) * 4);
    }
    const cropped = width < w || height < h;
    return {
      surface: surfaceOf(graphics, out),
      notes: [`Picture placed at (${x}, ${y}) on a ${width} x ${height} canvas`, ...(cropped ? ['The canvas is smaller than the picture on at least one side, so the picture was cropped'] : [])],
      data: { canvas: { width, height }, offset: { x, y }, cropped },
    };
  },
});

// ------------------------------------------------------------------- trim

export const trimEdges = imageEngine({
  id: 'image-trim',
  suffix: 'trimmed',
  params: {
    mode: { type: 'enum', values: ['transparent', 'white', 'corner'], default: 'transparent', description: 'What counts as empty: transparent pixels, white pixels (transparent ones too), or the colour of the top-left pixel' },
    tolerance: { type: 'number', default: 8, description: 'How far, 0-255, a pixel may be from empty and still be trimmed: the largest channel difference for a colour, or the alpha for transparent' },
    padding: { type: 'number', default: 0, description: 'Pixels of the trimmed margin to keep on every side, 0-1000' },
  },
  run(image, args, graphics): Step {
    const source = rasterOf(image.surface);
    const { data, width, height } = source;
    const tolerance = inRange(args.tolerance, 'tolerance', 0, 255);
    const padding = wholeNumber(args.padding, 'padding', 0, 1000);
    const corner = [data[0]!, data[1]!, data[2]!, data[3]!];
    const empty = (i: number): boolean => {
      const a = data[i + 3]!;
      if (a <= tolerance) return true;
      if (args.mode === 'white') return 255 - Math.min(data[i]!, data[i + 1]!, data[i + 2]!) <= tolerance;
      if (args.mode === 'corner') {
        if (corner[3]! <= tolerance) return false;
        return Math.max(Math.abs(data[i]! - corner[0]!), Math.abs(data[i + 1]! - corner[1]!), Math.abs(data[i + 2]! - corner[2]!), Math.abs(a - corner[3]!)) <= tolerance;
      }
      return false;
    };
    let [left, top, right, bottom] = [width, height, -1, -1];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (empty((y * width + x) * 4)) continue;
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
    if (right < 0) throw new ToolError(`Every pixel of the image counts as empty (${args.mode}, tolerance ${tolerance}), so there is nothing left to keep`);
    left = Math.max(0, left - padding);
    top = Math.max(0, top - padding);
    right = Math.min(width - 1, right + padding);
    bottom = Math.min(height - 1, bottom + padding);
    const rect = { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
    const trimmed = { top, right: width - 1 - right, bottom: height - 1 - bottom, left };
    const same = rect.width === width && rect.height === height;
    return {
      surface: same ? image.surface : surfaceOf(graphics, cropRaster(source, rect.x, rect.y, rect.width, rect.height)),
      notes: [same ? 'No empty edges were found; the picture is unchanged' : `Trimmed ${trimmed.top} px from the top, ${trimmed.right} from the right, ${trimmed.bottom} from the bottom and ${trimmed.left} from the left`],
      data: { kept: rect, trimmed },
    };
  },
});

// ---------------------------------------------------------------- opacity

export const imageOpacity = imageEngine({
  id: 'image-opacity',
  suffix: 'opacity',
  alpha: true,
  params: {
    opacity: { type: 'number', default: 50, description: 'Opacity in percent, 0-100: every pixel\'s alpha is multiplied by opacity / 100 and rounded, so already-transparent areas stay transparent' },
  },
  run(image, args, graphics): Step {
    const factor = inRange(args.opacity, 'opacity', 0, 100) / 100;
    const raster = rasterOf(image.surface);
    for (let i = 3; i < raster.data.length; i += 4) raster.data[i] = Math.round(raster.data[i]! * factor);
    return { surface: surfaceOf(graphics, raster), data: { opacity: args.opacity } };
  },
});

// ------------------------------------------------------------ drop shadow

/** The alpha channel of a raster as a 0-255 plane. */
const alphaPlane = (raster: Raster): Float32Array => {
  const plane = new Float32Array(raster.width * raster.height);
  for (let i = 0; i < plane.length; i++) plane[i] = raster.data[i * 4 + 3]!;
  return plane;
};

/** A raster of one colour whose alpha is `plane` x `opacity`, blurred by `sigma`. */
function shadowOf(plane: Float32Array, width: number, height: number, color: readonly number[], opacity: number, sigma: number): Raster {
  const shadow = newRaster(width, height);
  for (let i = 0; i < plane.length; i++) shadow.data.set([color[0]!, color[1]!, color[2]!, to8(plane[i]! * opacity)], i * 4);
  if (sigma > 0) gaussianBlur(shadow, sigma);
  return shadow;
}

export const imageDropShadow = imageEngine({
  id: 'image-drop-shadow',
  suffix: 'shadow',
  alpha: true,
  params: {
    offsetX: { type: 'number', default: 8, description: 'Horizontal shadow offset in pixels, -500 to 500 (positive is to the right)' },
    offsetY: { type: 'number', default: 8, description: 'Vertical shadow offset in pixels, -500 to 500 (positive is down)' },
    blur: { type: 'number', default: 10, description: 'Softness: the Gaussian sigma of the shadow in pixels, 0-100 (0 is a hard shadow)' },
    color: { type: 'string', default: '#000000', description: 'Shadow colour as hex, rgb() or hsl()' },
    opacity: { type: 'number', default: 50, description: 'Shadow opacity in percent, 0-100, multiplied by the picture\'s own alpha' },
  },
  run(image, args, graphics): Step {
    const dx = wholeNumber(args.offsetX, 'offsetX', -500, 500);
    const dy = wholeNumber(args.offsetY, 'offsetY', -500, 500);
    const sigma = inRange(args.blur, 'blur', 0, 100);
    const opacity = inRange(args.opacity, 'opacity', 0, 100) / 100;
    const [r, g, b] = colorOrClear(args.color, 'color');
    const source = rasterOf(image.surface);
    // The canvas grows so the blurred shadow (3 sigma either side) is never clipped.
    const reach = Math.ceil(3 * sigma);
    const pad = { left: Math.max(0, reach - dx), right: Math.max(0, reach + dx), top: Math.max(0, reach - dy), bottom: Math.max(0, reach + dy) };
    const width = source.width + pad.left + pad.right;
    const height = source.height + pad.top + pad.bottom;
    checkSize(width, height);
    const moved = placed(source, width, height, pad.left + dx, pad.top + dy);
    const out = shadowOf(alphaPlane(moved), width, height, [r, g, b], opacity, sigma);
    over(out, source, pad.left, pad.top);
    return {
      surface: surfaceOf(graphics, out),
      notes: [`Canvas grew by ${pad.top} px at the top, ${pad.right} right, ${pad.bottom} bottom and ${pad.left} left to hold the shadow`],
      data: { padding: pad, picture: { x: pad.left, y: pad.top } },
    };
  },
});

// ------------------------------------------------------------ sticker

/** Squared distance transform of one line (Felzenszwalb and Huttenlocher), in place on `f`. */
function edt1(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0;
  v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    while (s <= z[k]!) {
      k--;
      s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    }
    k++;
    v[k] = q; z[k] = s; z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1]! < q) k++;
    d[q] = (q - v[k]!) * (q - v[k]!) + f[v[k]!]!;
  }
  for (let q = 0; q < n; q++) f[q] = d[q]!;
}

/** Euclidean distance from every pixel to the nearest pixel where `inside` is true. */
export function distanceField(inside: Uint8Array, width: number, height: number): Float64Array {
  const big = 1e12;
  const grid = new Float64Array(width * height);
  for (let i = 0; i < grid.length; i++) grid[i] = inside[i] ? 0 : big;
  const n = Math.max(width, height);
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) f[y] = grid[y * width + x]!;
    edt1(f, height, d, v, z);
    for (let y = 0; y < height; y++) grid[y * width + x] = f[y]!;
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) f[x] = grid[y * width + x]!;
    edt1(f, width, d, v, z);
    for (let x = 0; x < width; x++) grid[y * width + x] = Math.sqrt(f[x]!);
  }
  return grid;
}

export const stickerMaker = imageEngine({
  id: 'image-sticker',
  suffix: 'sticker',
  alpha: true,
  params: {
    outline: { type: 'number', default: 12, description: 'Outline thickness in pixels, 1-200, measured from the edge of the cut-out (pixels at least half opaque)' },
    color: { type: 'string', default: '#ffffff', description: 'Outline colour as hex, rgb() or hsl()' },
    shadow: { type: 'boolean', default: true, description: 'Add a soft shadow below the outline (black at 35%, sigma one third of the outline, offset down by a quarter of it)' },
  },
  run(image, args, graphics): Step {
    const outline = wholeNumber(args.outline, 'outline', 1, 200);
    const [r, g, b, a] = colorOrClear(args.color, 'color');
    const source = rasterOf(image.surface);
    const sigma = args.shadow ? outline / 3 : 0;
    const drop = args.shadow ? Math.round(outline / 4) : 0;
    const margin = outline + 1 + (args.shadow ? Math.ceil(3 * sigma) + drop : 0);
    const width = source.width + 2 * margin;
    const height = source.height + 2 * margin;
    checkSize(width, height);
    const big = placed(source, width, height, margin, margin);
    const inside = new Uint8Array(width * height);
    let opaque = 0;
    let transparent = 0;
    for (let i = 0; i < inside.length; i++) {
      const alpha = big.data[i * 4 + 3]!;
      inside[i] = alpha >= 128 ? 1 : 0;
      if (alpha >= 128) opaque++;
    }
    for (let i = 3; i < source.data.length; i += 4) if (source.data[i]! < 255) transparent++;
    if (opaque === 0) throw new ToolError('The picture has no pixels that are at least half opaque, so there is no shape to outline');
    const distance = distanceField(inside, width, height);
    // Coverage of the outline shape, anti-aliased over one pixel at its edge.
    const shape = new Float32Array(width * height);
    for (let i = 0; i < shape.length; i++) shape[i] = Math.min(1, Math.max(0, outline + 0.5 - distance[i]!)) * 255;
    const out = newRaster(width, height);
    if (args.shadow) {
      const shadow = shadowOf(shape, width, height, [0, 0, 0], 0.35, sigma);
      over(out, shadow, 0, drop);
    }
    const band = newRaster(width, height);
    for (let i = 0; i < shape.length; i++) band.data.set([r, g, b, to8((shape[i]! * a) / 255)], i * 4);
    over(out, band, 0, 0);
    over(out, source, margin, margin);
    return {
      surface: surfaceOf(graphics, out),
      notes: transparent === 0 ? ['The picture has no transparent pixels, so the outline follows its rectangle; remove its background first for a shaped sticker'] : [],
      data: { outline, margin, picture: { x: margin, y: margin } },
    };
  },
});

// ---------------------------------------------------------------- red-eye

/** Regions as "x,y,width,height" in pixels or percent, separated by semicolons or new lines. */
export function parseBoxes(text: string, width: number, height: number): { x: number; y: number; width: number; height: number }[] {
  const boxes = text.split(/[;\n]/).map((part) => part.trim()).filter(Boolean).map((part) => {
    const values = part.split(/[\s,]+/).filter(Boolean);
    if (values.length !== 4) throw new ToolError(`Region "${part}" needs four values: x, y, width, height, in pixels (120,80,40,40) or percent (30%,20%,5%,5%)`);
    const read = (token: string, total: number, name: string) => {
      const percent = token.endsWith('%');
      const value = Number(percent ? token.slice(0, -1) : token);
      if (!Number.isFinite(value)) throw new ToolError(`Region "${part}": ${name} "${token}" is not a number`);
      return Math.round(percent ? (value / 100) * total : value);
    };
    const box = { x: read(values[0]!, width, 'x'), y: read(values[1]!, height, 'y'), width: read(values[2]!, width, 'width'), height: read(values[3]!, height, 'height') };
    const x0 = Math.max(0, box.x);
    const y0 = Math.max(0, box.y);
    const x1 = Math.min(width, box.x + box.width);
    const y1 = Math.min(height, box.y + box.height);
    if (x1 <= x0 || y1 <= y0) throw new ToolError(`Region "${part}" does not overlap the ${width} x ${height} image`);
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  });
  if (boxes.length === 0) throw new ToolError('Give at least one region round an eye, as x,y,width,height');
  return boxes;
}

export const redEye = imageEngine({
  id: 'image-red-eye',
  suffix: 'redeye',
  params: {
    regions: { type: 'text', required: true, description: 'Boxes round each red eye as x,y,width,height in pixels or percent of the image, separated by semicolons or new lines, for example "120,80,40,40; 200,82,40,40"' },
    strength: { type: 'number', default: 200, description: 'How red a pixel must be to count, as a percentage, 100-400: red has to exceed this share of the mean of green and blue (and be at least 50). The default, 200, leaves brown and hazel eyes alone; lower it for a pale pink glow' },
  },
  run(image, args, graphics): Step {
    const raster = rasterOf(image.surface);
    const boxes = parseBoxes(args.regions, raster.width, raster.height);
    const factor = inRange(args.strength, 'strength', 100, 400) / 100;
    const { data, width } = raster;
    const seen = new Uint8Array(raster.width * raster.height);
    let changed = 0;
    for (const box of boxes) {
      for (let y = box.y; y < box.y + box.height; y++) {
        for (let x = box.x; x < box.x + box.width; x++) {
          const p = y * width + x;
          if (seen[p]) continue;
          seen[p] = 1;
          const i = p * 4;
          const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
          const mean = (g + b) / 2;
          if (r >= 50 && r > factor * mean) {
            // Red takes the mean of green and blue, which leaves a dark, neutral pupil with its highlight intact.
            data[i] = Math.round(mean);
            changed++;
          }
        }
      }
    }
    return {
      surface: surfaceOf(graphics, raster),
      notes: [`${changed} red pixel${changed === 1 ? '' : 's'} corrected in ${boxes.length} region${boxes.length === 1 ? '' : 's'}`, ...(changed === 0 ? ['Nothing was red enough; lower "strength" or check the regions'] : [])],
      data: { changed, regions: boxes },
    };
  },
});

// ---------------------------------------------------------------- text helpers

const FONTS = ['sans-serif', 'serif', 'monospace', 'cursive'] as const;

function drawText(surface: Surface, text: string, x: number, y: number, options: { size: number; font: string; color: string; align: CanvasTextAlign; baseline: CanvasTextBaseline; weight?: string; glow?: string }): void {
  const context = surface.context;
  context.save();
  context.font = `${options.weight ?? 'normal'} ${options.size}px ${options.font}`;
  context.textAlign = options.align;
  context.textBaseline = options.baseline;
  context.fillStyle = options.color;
  if (options.glow) {
    context.shadowColor = options.glow;
    context.shadowBlur = Math.max(1, options.size / 6);
  }
  context.fillText(text, x, y);
  context.restore();
}

const cssOf = (color: readonly number[]) => `rgba(${color[0]}, ${color[1]}, ${color[2]}, ${color[3]! / 255})`;

// ------------------------------------------------------- instant-film frame

export const polaroidFrame = imageEngine({
  id: 'image-polaroid',
  suffix: 'polaroid',
  params: {
    caption: { type: 'string', default: '', description: 'Text written in the wide bottom border; empty leaves it blank' },
    crop: { type: 'enum', values: ['square', 'none'], default: 'square', description: 'square crops the largest centred square first, like instant film; none frames the whole picture' },
    color: { type: 'string', default: '#f7f5ef', description: 'Frame colour as hex, rgb() or hsl()' },
    textColor: { type: 'string', default: '#2b2b2b', description: 'Caption colour' },
    font: { type: 'enum', values: FONTS, default: 'cursive', description: 'Generic font family for the caption; the exact typeface depends on the machine' },
  },
  run(image, args, graphics): Step {
    let source = rasterOf(image.surface);
    if (args.crop === 'square') {
      const side = Math.min(source.width, source.height);
      source = cropRaster(source, Math.floor((source.width - side) / 2), Math.floor((source.height - side) / 2), side, side);
    }
    // Proportions of a classic instant print: narrow sides and top, a bottom border about 4.7 times as deep.
    const side = Math.max(1, Math.round(source.width * 0.06));
    const bottom = Math.max(1, Math.round(source.width * 0.28));
    const width = source.width + 2 * side;
    const height = source.height + side + bottom;
    checkSize(width, height);
    const frame = colorOrClear(args.color, 'color');
    const out = newRaster(width, height);
    fill(out, frame);
    over(out, source, side, side);
    const surface = surfaceOf(graphics, out);
    const caption = String(args.caption).trim().replace(/\s+/g, ' ');
    let fontSize = 0;
    const notes = [`Borders ${side} px at the top and sides and ${bottom} px at the bottom`];
    let lines: string[] = [];
    if (caption) {
      const ink = colorOrClear(args.textColor, 'textColor');
      const context = surface.context;
      const room = width - 3 * side;
      const largest = Math.max(8, Math.round(bottom * 0.32));
      // Below about an eighth of the border the caption would be hard to read on the print.
      const smallest = Math.min(largest, Math.max(8, Math.round(bottom * 0.12)));
      const measure = (text: string) => context.measureText(text).width;
      // Wrap onto up to three lines within the side margins before making the text smaller.
      const wrap = (size: number): string[] | undefined => {
        context.font = `${size}px ${args.font}`;
        const most = Math.min(3, Math.floor((bottom * 0.9) / (size * 1.2)));
        const out: string[] = [];
        for (const word of caption.split(' ')) {
          const joined = out.length ? `${out[out.length - 1]} ${word}` : word;
          if (out.length && measure(joined) <= room) out[out.length - 1] = joined;
          else out.push(word);
          if (out.length > most || measure(out[out.length - 1]!) > room) return undefined;
        }
        return out;
      };
      for (fontSize = largest; fontSize >= smallest; fontSize--) if ((lines = wrap(fontSize) ?? []).length) break;
      if (!lines.length) {
        // Still too long at the smallest size: keep what fits on the lines there is room for, and end with an ellipsis.
        fontSize = smallest;
        context.font = `${fontSize}px ${args.font}`;
        const most = Math.max(1, Math.min(3, Math.floor((bottom * 0.9) / (fontSize * 1.2))));
        lines = [''];
        for (const char of caption) {
          const line = lines[lines.length - 1]! + char;
          if (measure(`${line}…`) <= room) lines[lines.length - 1] = line;
          else if (lines.length < most) lines.push(char.trim());
          else break;
        }
        lines = lines.map((line) => line.trim());
        lines[lines.length - 1] = `${lines[lines.length - 1]}…`;
        notes.push(`The caption is too long for the border and was cut to ${lines.join(' ').length - 1} characters`);
      } else if (fontSize < largest) notes.push(`The caption was set smaller (${fontSize} px) to fit`);
      const lineHeight = fontSize * 1.2;
      const middle = side + source.height + bottom / 2;
      lines.forEach((line, n) => drawText(surface, line, width / 2, middle + (n - (lines.length - 1) / 2) * lineHeight, { size: fontSize, font: args.font, color: cssOf(ink), align: 'center', baseline: 'middle' }));
    }
    return {
      surface,
      notes,
      data: { border: { top: side, side, bottom }, photo: { width: source.width, height: source.height }, ...(caption ? { caption, fontSize, lines } : {}) },
    };
  },
});

// --------------------------------------------------------------- date stamp

const DATE_FORMATS = ['classic', 'yyyy-mm-dd', 'dd.mm.yyyy', 'mm/dd/yyyy', 'dd/mm/yyyy'] as const;

/** Read a date as year, month, day: "2024-05-17", "2024:05:17 10:30:00" or similar. */
export function parseDay(text: string): [number, number, number] | undefined {
  const match = /^\s*(\d{4})[-:/.](\d{1,2})[-:/.](\d{1,2})(?:[ T].*)?$/.exec(text);
  if (!match) return undefined;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const check = new Date(utcMs({ year, month, day }));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return undefined;
  return [year, month, day];
}

export function formatDay([year, month, day]: [number, number, number], format: string): string {
  const two = (n: number) => String(n).padStart(2, '0');
  switch (format) {
    case 'yyyy-mm-dd': return `${year}-${two(month)}-${two(day)}`;
    case 'dd.mm.yyyy': return `${two(day)}.${two(month)}.${year}`;
    case 'mm/dd/yyyy': return `${two(month)}/${two(day)}/${year}`;
    case 'dd/mm/yyyy': return `${two(day)}/${two(month)}/${year}`;
    // The film-camera imprint: two-digit year with an apostrophe, then month and day without leading zeros.
    default: return `'${two(year % 100)} ${month} ${day}`;
  }
}

export const photoDateStamp = imageEngine({
  id: 'image-date-stamp',
  suffix: 'dated',
  // A stamped holiday photo should still sort by the day it was taken in a photo library.
  keepExif: true,
  params: {
    date: { type: 'string', default: '', description: 'Date to print as YYYY-MM-DD; empty reads the date the photo was taken from its EXIF data (DateTimeOriginal, else DateTime)' },
    style: { type: 'enum', values: DATE_FORMATS, default: 'classic', description: 'How the date is written: classic is the film-camera imprint \'24 5 17; the others are 2024-05-17, 17.05.2024, 05/17/2024 and 17/05/2024', asWritten: true, valueLabels: { classic: "Classic ('24 5 17)" } },
    position: { type: 'enum', values: ['bottom-right', 'bottom-left', 'top-right', 'top-left'], default: 'bottom-right', description: 'Corner the date goes in' },
    size: { type: 'number', default: 0, description: 'Text height in pixels, 6-1000; 0 uses 4.5% of the shorter side (at least 10)' },
    color: { type: 'string', default: '#ff9a1f', description: 'Text colour; the default is the orange of a film-camera date imprint, drawn with a faint glow' },
  },
  run(image, args, graphics): Step {
    let source = 'given';
    let day = args.date ? parseDay(args.date) : undefined;
    if (args.date && !day) throw new ToolError(`Cannot read date "${args.date}"; write it as YYYY-MM-DD, for example 2024-05-17`);
    if (!day) {
      const tags = inspect(image.file.bytes).exif?.tags ?? {};
      const taken = (tags.dateTimeOriginal ?? tags.dateTime) as string | undefined;
      day = taken ? parseDay(taken) : undefined;
      source = tags.dateTimeOriginal ? 'EXIF DateTimeOriginal' : 'EXIF DateTime';
      if (!day) throw new ToolError(`${image.file.name} has no EXIF date; type the date to print in the Date box, for example 2024-05-17`);
    }
    const fixed = inRange(args.size, 'size', 0, 1000);
    if (fixed !== 0 && fixed < 6) throw new ToolError('"size" must be 0 (automatic) or from 6 to 1000');
    const { width, height } = image.surface;
    const size = fixed || Math.max(10, Math.round(Math.min(width, height) * 0.045));
    const text = formatDay(day, args.style);
    const ink = colorOrClear(args.color, 'color');
    const surface = graphics.create(width, height);
    surface.context.drawImage(image.surface.source, 0, 0);
    const margin = Math.round(size * 0.9);
    const right = args.position.endsWith('right');
    const top = args.position.startsWith('top');
    drawText(surface, text, right ? width - margin : margin, top ? margin : height - margin, {
      size, font: 'monospace', weight: 'bold', color: cssOf(ink), glow: cssOf([ink[0], ink[1], ink[2], Math.round(ink[3]! * 0.6)]),
      align: right ? 'right' : 'left', baseline: top ? 'top' : 'alphabetic',
    });
    const iso = formatDay(day, 'yyyy-mm-dd');
    return { surface, notes: [`Printed "${text}" (${iso}, from the ${source === 'given' ? 'date given' : source}) at ${size} px`], data: { text, date: iso, from: source, fontSize: size } };
  },
});
