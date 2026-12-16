// Shared helpers for the compose group: loading and saving images, colours,
// regions, text layout and a few pixel routines.
import { ToolError, type FileData, type Param } from '../../registry.ts';
import { MAX_SURFACE_PIXELS, type Graphics, type ImageFormat, type Surface } from '../../platform.ts';
import { parseColor, round, type Rgba } from '../design/util.ts';
import { encode, imageDataOf, loadImage, surfaceOf, withName } from '../images/io.ts';

export type Ctx = Surface['context'];
export interface Rect { x: number; y: number; width: number; height: number }

export const IMAGE_ACCEPT = ['image/*'] as const;

export function checkSize(width: number, height: number, what = 'The output'): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new ToolError(`${what} would be ${width}x${height} pixels; both sides must be whole numbers of at least 1`);
  }
  if (width * height > MAX_SURFACE_PIXELS) {
    throw new ToolError(`${what} would be ${width}x${height} pixels, over the limit of ${MAX_SURFACE_PIXELS} pixels; use smaller sizes`);
  }
}

/** A new surface, transparent or filled with a CSS colour. */
export function blank(graphics: Graphics, width: number, height: number, fill?: string): Surface {
  checkSize(width, height);
  const surface = graphics.create(width, height);
  if (fill && fill !== 'transparent') {
    surface.context.fillStyle = fill;
    surface.context.fillRect(0, 0, width, height);
  }
  return surface;
}

export async function load(graphics: Graphics, file: FileData): Promise<Surface> {
  // Through the image tools' loader: semi-transparent PNGs are read exactly (a canvas would round their colours,
  // Firefox's by up to 9 levels at low alpha), and EXIF orientation is applied the same way on every platform.
  return (await loadImage(file, graphics)).surface;
}

// Channels are rounded with round(), which first drops floating-point noise: 85.49999999999999 from
// an hsl() colour is the exact 85.5, so it rounds up to 86 as CSS does.
export const cssColor = (c: Rgba): string => `rgba(${round(c.r)}, ${round(c.g)}, ${round(c.b)}, ${c.a})`;

/** A colour parameter as a canvas fill style; "transparent" and "" mean no fill. */
export function color(text: string, label: string): string {
  const value = text.trim().toLowerCase();
  if (value === '' || value === 'transparent' || value === 'none') return 'transparent';
  return cssColor(parseColor(withName(text), label));
}

/** A colour parameter as whole 0-255 channels (alpha ignored). */
export function rgb(text: string, label: string): [number, number, number] {
  const c = parseColor(withName(text), label);
  return [round(c.r), round(c.g), round(c.b)];
}

export const stem = (name: string): string => name.replace(/^.*[/\\]/, '').replace(/\.[^.]+$/, '') || 'image';

export const OUTPUT_PARAMS = {
  format: { type: 'enum', values: ['same', 'png', 'jpeg', 'webp'], description: 'Output format. "same" keeps JPEG and WebP inputs in their format and writes PNG for everything else. JPEG has no transparency: transparent areas become white.', default: 'same' },
  quality: { type: 'number', description: 'Quality for JPEG and WebP output, 1-100.', default: 90 },
} as const satisfies Record<string, Param>;

export const PNG_OUTPUT_PARAMS = {
  format: { type: 'enum', values: ['png', 'jpeg', 'webp'], description: 'Output format. JPEG has no transparency: transparent areas become white.', default: 'png' },
  quality: { type: 'number', description: 'Quality for JPEG and WebP output, 1-100.', default: 90 },
} as const satisfies Record<string, Param>;

function sniff(bytes: Uint8Array): ImageFormat {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpeg';
  if (bytes.length > 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP') return 'webp';
  return 'png';
}

export function pickFormat(format: string, source?: FileData): ImageFormat {
  if (format === 'same') return source ? sniff(source.bytes) : 'png';
  return format as ImageFormat;
}

const EXTENSION: Record<ImageFormat, string> = { png: 'png', jpeg: 'jpg', webp: 'webp', avif: 'avif' };

/** A file size in decimal units (1 kB = 1000 bytes), as the site writes sizes everywhere. */
export function kb(bytes: number): string {
  return bytes < 1000 ? `${bytes} B` : bytes < 1e6 ? `${(bytes / 1000).toFixed(1)} kB` : `${(bytes / 1e6).toFixed(2)} MB`;
}

export interface Produced { file: FileData; width: number; height: number; line: string; info: { name: string; width: number; height: number; bytes: number } }

/** Encode a surface as `<base>.<ext>`. */
export async function produce(graphics: Graphics, surface: Surface, base: string, format: ImageFormat, quality = 90): Promise<Produced> {
  if (!(quality >= 1 && quality <= 100)) throw new ToolError('quality must be a number from 1 to 100');
  // JPEG goes over white; a PNG keeps exact pixels where the canvas would have rounded them.
  const bytes = await encode(graphics, surface, format, quality, '#ffffff');
  const name = `${base}.${EXTENSION[format]}`;
  const file: FileData = { name, type: `image/${format}`, bytes };
  return {
    file, width: surface.width, height: surface.height,
    line: `${name} (${surface.width}x${surface.height}, ${kb(bytes.length)})`,
    info: { name, width: surface.width, height: surface.height, bytes: bytes.length },
  };
}

export const getPixels = (surface: Surface): ImageData => imageDataOf(surface);

/** A surface holding these pixels, which remembers them exactly (see images/io.ts). */
export function fromPixels(graphics: Graphics, image: ImageData): Surface {
  checkSize(image.width, image.height);
  return surfaceOf(graphics, { data: image.data, width: image.width, height: image.height });
}

/** A length in pixels: "40" is pixels, "25%" is a share of `total`. */
export function parseLength(token: string, total: number, label: string): number {
  const text = token.trim();
  const percent = text.endsWith('%');
  const value = Number(percent ? text.slice(0, -1) : text.replace(/px$/i, ''));
  if (text === '' || !Number.isFinite(value)) throw new ToolError(`${label}: "${token.trim()}" is not a length; use pixels (40) or a percentage (25%)`);
  return percent ? (value / 100) * total : value;
}

const REGION_HELP = 'write each region as x,y,width,height in pixels (10,20,200,50) or percent of the image (10%,20%,50%,25%)';

/**
 * One region. With `clip`, a box running past the edge is cut to the image (and marked `clipped`); only one that
 * misses the image entirely is refused. Without it, any box not wholly inside is refused.
 */
export function parseRegion(text: string, width: number, height: number, clip = false): Rect & { clipped?: boolean } {
  const parts = text.split(',').map((part) => part.trim());
  if (parts.length !== 4) throw new ToolError(`Region "${text.trim()}" needs four values; ${REGION_HELP}`);
  const x = Math.round(parseLength(parts[0]!, width, 'region x'));
  const y = Math.round(parseLength(parts[1]!, height, 'region y'));
  const w = Math.round(parseLength(parts[2]!, width, 'region width'));
  const h = Math.round(parseLength(parts[3]!, height, 'region height'));
  if (w < 1 || h < 1) throw new ToolError(`Region "${text.trim()}" has no area; width and height must be at least 1 pixel`);
  if (clip && (x < 0 || y < 0 || x + w > width || y + h > height)) {
    const [left, top, right, bottom] = [Math.max(0, x), Math.max(0, y), Math.min(width, x + w), Math.min(height, y + h)];
    if (right <= left || bottom <= top) throw new ToolError(`Region "${text.trim()}" (${x},${y} ${w}x${h}) lies wholly outside the ${width}x${height} image`);
    return { x: left, y: top, width: right - left, height: bottom - top, clipped: true };
  }
  if (x < 0 || y < 0 || x + w > width || y + h > height) {
    throw new ToolError(`Region "${text.trim()}" (${x},${y} ${w}x${h}) does not fit inside the ${width}x${height} image`);
  }
  return { x, y, width: w, height: h };
}

/** Regions one per line or separated by semicolons. */
export function parseRegions(text: string, width: number, height: number, clip = false): (Rect & { clipped?: boolean })[] {
  return text.split(/[\n;]+/).map((line) => line.trim()).filter(Boolean).map((line) => parseRegion(line, width, height, clip));
}

/** How cover, contain and stretch read in a drop-down: what each does to the picture. */
export const FIT_LABELS = { cover: 'Cover (fill, crop the edges)', contain: 'Contain (whole image, with bars)', stretch: 'Stretch (distort to fill)' } as const;

export const GRAVITIES = ['center', 'top', 'bottom', 'left', 'right', 'top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;

/** Where a gravity puts the free space: 0 = start, 0.5 = middle, 1 = end, per axis. */
export function anchor(gravity: string): [number, number] {
  const fx = gravity.includes('left') ? 0 : gravity.includes('right') ? 1 : 0.5;
  const fy = gravity.includes('top') ? 0 : gravity.includes('bottom') ? 1 : 0.5;
  return [fx, fy];
}

/** Draw `source` into `box`: cover crops, contain letterboxes, stretch ignores the aspect ratio. */
export function drawFit(context: Ctx, source: Surface, box: Rect, fit: string, gravity = 'center'): void {
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  if (fit === 'stretch') {
    context.drawImage(source.source, box.x, box.y, box.width, box.height);
    return;
  }
  const [fx, fy] = anchor(gravity);
  const scaleX = box.width / source.width;
  const scaleY = box.height / source.height;
  if (fit === 'cover') {
    const scale = Math.max(scaleX, scaleY);
    const sw = box.width / scale;
    const sh = box.height / scale;
    context.drawImage(source.source, (source.width - sw) * fx, (source.height - sh) * fy, sw, sh, box.x, box.y, box.width, box.height);
    return;
  }
  const scale = Math.min(scaleX, scaleY);
  const dw = source.width * scale;
  const dh = source.height * scale;
  context.drawImage(source.source, box.x + (box.width - dw) * fx, box.y + (box.height - dh) * fy, dw, dh);
}

/** Trace a rectangle with rounded corners as the current path. */
export function roundedRect(context: Ctx, x: number, y: number, width: number, height: number, radius: number | [number, number, number, number]): void {
  const limit = Math.min(width, height) / 2;
  const [tl, tr, br, bl] = (typeof radius === 'number' ? [radius, radius, radius, radius] : radius).map((r) => Math.max(0, Math.min(r, limit))) as [number, number, number, number];
  context.beginPath();
  context.moveTo(x + tl, y);
  context.lineTo(x + width - tr, y);
  context.arcTo(x + width, y, x + width, y + tr, tr);
  context.lineTo(x + width, y + height - br);
  context.arcTo(x + width, y + height, x + width - br, y + height, br);
  context.lineTo(x + bl, y + height);
  context.arcTo(x, y + height, x, y + height - bl, bl);
  context.lineTo(x, y + tl);
  context.arcTo(x, y, x + tl, y, tl);
  context.closePath();
}

/**
 * Break text into lines no wider than `maxWidth`, keeping explicit newlines; a single long word is split,
 * with a hyphen at the end of each broken piece when `hyphen` is set.
 */
export function wrapText(context: Ctx, text: string, maxWidth: number, hyphen = false): string[] {
  const lines: string[] = [];
  const mark = hyphen ? '-' : '';
  for (const paragraph of text.split(/\r?\n/)) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (context.measureText(candidate).width <= maxWidth) { line = candidate; continue; }
      const alone = !line;
      if (line) lines.push(line);
      line = word;
      if (alone || context.measureText(line).width > maxWidth) {
        // Split the word into the longest pieces that fit (at least one character each).
        const pieces = breakWord([...line], (piece) => context.measureText(piece + mark).width <= maxWidth);
        line = pieces.pop()!;
        for (const piece of pieces) lines.push(piece + mark);
      }
    }
    lines.push(line);
  }
  return lines;
}

/**
 * Split `chars` into consecutive pieces, each the longest run (at least one character) that `fits`.
 * Each piece is found by doubling then halving its length, so the work grows with the text length
 * times the log of a piece's length, not with the square of the text length.
 */
export function breakWord(chars: string[], fits: (piece: string) => boolean): string[] {
  const pieces: string[] = [];
  let start = 0;
  let last = 1;
  while (start < chars.length) {
    const left = chars.length - start;
    const take = (n: number) => chars.slice(start, start + n).join('');
    // Bracket the answer between `good` (fits, or 1) and `bad` (does not fit, or past the end),
    // starting from the previous piece's length, since pieces of one word tend to be alike.
    let good = 1;
    let bad = left + 1;
    const guess = Math.min(last, left);
    if (guess > 1 && !fits(take(guess))) {
      bad = guess;
    } else {
      good = guess;
      for (let step = 1; good < left; step *= 2) {
        const n = Math.min(left, good + step);
        if (!fits(take(n))) { bad = n; break; }
        good = n;
      }
    }
    while (bad - good > 1) {
      const mid = (good + bad) >> 1;
      if (fits(take(mid))) good = mid; else bad = mid;
    }
    pieces.push(take(good));
    start += good;
    last = good;
  }
  return pieces;
}

/**
 * Box blur of a region, repeated three times (close to a Gaussian). Works on
 * alpha-weighted colour so transparent pixels do not darken edges. Samples
 * outside the region repeat its edge, so nothing from outside leaks in. A radius
 * of 1 or more is rounded to whole pixels; one below 1 blurs by part of a pixel
 * (the two neighbours weighted by the radius).
 */
export function boxBlur(image: ImageData, region: Rect, radius: number): void {
  const r = Math.max(1, Math.round(radius));
  const part = radius > 0 && radius < 1 ? radius : 0;
  const { x: rx, y: ry, width: w, height: h } = region;
  const size = w * h;
  const channels = [new Float32Array(size), new Float32Array(size), new Float32Array(size), new Float32Array(size)] as const;
  const { data, width: stride } = image;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const at = ((ry + y) * stride + rx + x) * 4;
      const alpha = data[at + 3]! / 255;
      const to = y * w + x;
      channels[0][to] = data[at]! * alpha;
      channels[1][to] = data[at + 1]! * alpha;
      channels[2][to] = data[at + 2]! * alpha;
      channels[3][to] = data[at + 3]!;
    }
  }
  const scratch = new Float32Array(size);
  const pass = (from: Float32Array, to: Float32Array, count: number, step: number, lines: number, lineStep: number) => {
    const span = r * 2 + 1;
    for (let line = 0; line < lines; line++) {
      const base = line * lineStep;
      const at = (i: number) => from[base + Math.min(count - 1, Math.max(0, i)) * step]!;
      if (part) {
        // Kernel [part, 1, part] / (1 + 2 part).
        const row = Array.from({ length: count }, (_, i) => at(i));
        for (let i = 0; i < count; i++) to[base + i * step] = (row[i]! + part * (row[Math.max(0, i - 1)]! + row[Math.min(count - 1, i + 1)]!)) / (1 + 2 * part);
        continue;
      }
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += at(i);
      for (let i = 0; i < count; i++) {
        to[base + i * step] = sum / span;
        sum += at(i + r + 1) - at(i - r);
      }
    }
  };
  for (const channel of channels) {
    for (let n = 0; n < 3; n++) {
      pass(channel, scratch, w, 1, h, w);
      pass(scratch, channel, h, w, w, 1);
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const at = ((ry + y) * stride + rx + x) * 4;
      const from = y * w + x;
      const alpha = channels[3][from]!;
      const scale = alpha > 0 ? 255 / alpha : 0;
      data[at] = Math.round(channels[0][from]! * scale);
      data[at + 1] = Math.round(channels[1][from]! * scale);
      data[at + 2] = Math.round(channels[2][from]! * scale);
      data[at + 3] = Math.round(alpha);
    }
  }
}

export function wholeInRange(label: string, value: number, min: number, max: number): number {
  if (!Number.isInteger(value) || value < min || value > max) throw new ToolError(`${label} must be a whole number from ${min} to ${max}`);
  return value;
}

export function numberInRange(label: string, value: number, min: number, max: number): number {
  if (!(value >= min && value <= max)) throw new ToolError(`${label} must be a number from ${min} to ${max}`);
  return value;
}

/** The files, summary text and data of a result that produced images. */
export function result(headline: string, produced: Produced[], extra: Record<string, unknown> = {}) {
  return {
    text: [headline, ...produced.map((p) => p.line)].filter(Boolean).join('\n'),
    data: { ...extra, files: produced.map((p) => p.info) },
    files: produced.map((p) => p.file),
  };
}
