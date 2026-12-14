// Finding and undoing the small tilt of a scanned page, shared by the image and PDF
// deskew tools. The tilt is the angle at which the page's lines of text (or rules,
// or table borders) are most nearly horizontal: dark pixels are projected onto the
// vertical axis at each trial angle, and at the right one the lines stack into tall,
// narrow peaks, which gives the largest sum of squared row counts.
import type { Graphics, Surface } from '../../platform.ts';
import { ToolError } from '../../registry.ts';
import { imageEngine, opaqueColor, rasterOf } from './io.ts';
import { luma10k, type Raster } from './pixels.ts';

/** Pixels across, at most, of the copy the angle is measured on. */
const WORK_SIZE = 1000;
/** Dark pixels used, at most; more are thinned evenly. */
const MAX_POINTS = 150_000;

export interface Skew {
  /** Degrees; positive when the content is turned clockwise, as lines that fall to the right. Rounded to 0.1°. */
  angle: number;
  /** False when the page has too few dark marks, or no lines, to measure. */
  found: boolean;
  /** The best fit was at the end of the search range: the page may be tilted more than maxAngle. */
  atLimit?: boolean;
}

/** Otsu's threshold for a histogram of 256 grey levels. */
function otsu(histogram: Uint32Array, total: number): number {
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * histogram[i]!;
  let below = 0, belowSum = 0, best = 0, threshold = 127;
  for (let t = 0; t < 256; t++) {
    below += histogram[t]!;
    if (below === 0) continue;
    const above = total - below;
    if (above === 0) break;
    belowSum += t * histogram[t]!;
    const between = below * above * (belowSum / below - (sum - belowSum) / above) ** 2;
    if (between > best) { best = between; threshold = t; }
  }
  return threshold;
}

/** Sums of `values` over every rectangle from (0, 0), one row and column larger than the image. */
function integral(values: Uint8Array, width: number, height: number): Uint32Array {
  const sums = new Uint32Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += values[y * width + x]!;
      sums[(y + 1) * (width + 1) + x + 1] = sums[y * (width + 1) + x + 1]! + row;
    }
  }
  return sums;
}

/** How many of the values in the square of half-side `r` around (x, y), clipped to the image, are set; and the square's area. */
function boxCount(sums: Uint32Array, width: number, height: number, x: number, y: number, r: number): [number, number] {
  const [x0, y0, x1, y1] = [Math.max(0, x - r), Math.max(0, y - r), Math.min(width, x + r + 1), Math.min(height, y + r + 1)];
  const w = width + 1;
  return [sums[y1 * w + x1]! - sums[y0 * w + x1]! - sums[y1 * w + x0]! + sums[y0 * w + x0]!, (x1 - x0) * (y1 - y0)];
}

/**
 * Pixels in or next to large solid areas of ink: photos, logos and filled boxes. Their thousands of dark pixels
 * would swamp the row counts of the text lines, so they are left out. A square about 3% of the page across that
 * is at least 75% ink is solid (text and ruled lines are far sparser at that scale); the mask is then widened by
 * the same square, so the area's edges go too.
 */
function solidAreas(ink: Uint8Array, width: number, height: number): Uint8Array {
  const r = Math.max(3, Math.round(Math.min(width, height) * 0.015));
  const sums = integral(ink, width, height);
  const centres = new Uint8Array(width * height);
  let any = false;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!ink[y * width + x]) continue;
      const [count, area] = boxCount(sums, width, height, x, y, r);
      if (count >= area * 0.75) { centres[y * width + x] = 1; any = true; }
    }
  }
  if (!any) return centres;
  const near = integral(centres, width, height);
  const solid = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (boxCount(near, width, height, x, y, r + 1)[0] > 0) solid[y * width + x] = 1;
  return solid;
}

export function measureSkew(raster: Raster, maxAngle: number): Skew {
  const step = Math.max(1, Math.ceil(Math.max(raster.width, raster.height) / WORK_SIZE));
  const width = Math.floor(raster.width / step);
  const height = Math.floor(raster.height / step);
  if (width < 16 || height < 16) return { angle: 0, found: false };
  // A grey copy, each pixel the mean of a step x step block; transparent counts as white.
  const grey = new Uint8Array(width * height);
  const histogram = new Uint32Array(256);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let total = 0;
      for (let dy = 0; dy < step; dy++) {
        for (let dx = 0; dx < step; dx++) {
          const i = ((y * step + dy) * raster.width + x * step + dx) * 4;
          const alpha = raster.data[i + 3]! / 255;
          total += (luma10k(raster.data[i]!, raster.data[i + 1]!, raster.data[i + 2]!) / 10000) * alpha + 255 * (1 - alpha);
        }
      }
      const value = Math.round(total / (step * step));
      grey[y * width + x] = value;
      histogram[value]!++;
    }
  }
  const threshold = otsu(histogram, width * height);
  // Ink is the darker side; ignore a margin where scanner edges and punch holes sit.
  const margin = Math.round(Math.min(width, height) * 0.02);
  const ink = new Uint8Array(width * height);
  for (let i = 0; i < ink.length; i++) ink[i] = grey[i]! <= threshold && grey[i]! < 200 ? 1 : 0;
  const solid = solidAreas(ink, width, height);
  const xs: number[] = [];
  const ys: number[] = [];
  for (let y = margin; y < height - margin; y++) {
    for (let x = margin; x < width - margin; x++) if (ink[y * width + x] && !solid[y * width + x]) { xs.push(x); ys.push(y); }
  }
  const inside = (width - 2 * margin) * (height - 2 * margin);
  if (xs.length < 50 || xs.length > inside * 0.6) return { angle: 0, found: false };
  const thin = Math.max(1, Math.ceil(xs.length / MAX_POINTS));
  const px = Float64Array.from(xs.filter((_, i) => i % thin === 0));
  const py = Float64Array.from(ys.filter((_, i) => i % thin === 0));
  const span = Math.ceil(Math.hypot(width, height)) + 2;
  const rows = new Uint32Array(span * 2);
  const score = (degrees: number): number => {
    const t = (degrees * Math.PI) / 180;
    const cos = Math.cos(t), sin = Math.sin(t);
    rows.fill(0);
    for (let i = 0; i < px.length; i++) rows[Math.round(py[i]! * cos - px[i]! * sin) + span]!++;
    let sum = 0;
    for (let i = 0; i < rows.length; i++) sum += rows[i]! * rows[i]!;
    return sum;
  };
  const search = (from: number, to: number, by: number): { angle: number; best: number; mean: number } => {
    let angle = 0, best = -1, total = 0, count = 0;
    for (let a = from; a <= to + 1e-9; a += by) {
      const rounded = Math.round(a * 100) / 100;
      const s = score(rounded);
      total += s;
      count++;
      if (s > best || (s === best && Math.abs(rounded) < Math.abs(angle))) { best = s; angle = rounded; }
    }
    return { angle, best, mean: total / count };
  };
  const coarse = search(-maxAngle, maxAngle, 0.5);
  // Text gives a clear peak; a photo or blank page does not.
  if (coarse.best < coarse.mean * 1.15) return { angle: 0, found: false };
  const fine = search(coarse.angle - 0.5, coarse.angle + 0.5, 0.05);
  // A parabola through the best fine step and its neighbours places the peak between steps.
  const [left, middle, right] = [score(fine.angle - 0.05), fine.best, score(fine.angle + 0.05)];
  const bend = left - 2 * middle + right;
  const offset = bend < 0 ? Math.max(-0.5, Math.min(0.5, (left - right) / (2 * bend))) * 0.05 : 0;
  const angle = Math.round((fine.angle + offset) * 10) / 10 + 0;
  return { angle, found: true, ...(Math.abs(coarse.angle) >= maxAngle ? { atLimit: true } : {}) };
}

/** The surface turned by -angle degrees about its centre, same size, with `background` filling the corners. */
export function rotateSurface(graphics: Graphics, surface: Surface, angle: number, background: string): Surface {
  const out = graphics.create(surface.width, surface.height);
  const c = out.context;
  c.fillStyle = background;
  c.fillRect(0, 0, out.width, out.height);
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = 'high';
  c.translate(out.width / 2, out.height / 2);
  c.rotate((-angle * Math.PI) / 180);
  c.drawImage(surface.source, -surface.width / 2, -surface.height / 2);
  c.setTransform(1, 0, 0, 1, 0, 0);
  return out;
}

export function checkMaxAngle(value: unknown): number {
  if (typeof value !== 'number' || !(value >= 1 && value <= 45)) throw new ToolError('"maxAngle" must be a number of degrees from 1 to 45');
  return value;
}

export const describeTurn = (angle: number): string => (angle === 0 ? 'level' : `turned ${Math.abs(angle)}° ${angle > 0 ? 'clockwise' : 'anticlockwise'}`);

export const imageDeskew = imageEngine({
  id: 'image-deskew',
  suffix: 'deskewed',
  params: {
    maxAngle: { type: 'number', default: 10, description: 'Largest tilt to look for, in degrees either way (1-45)' },
    fill: { type: 'string', default: '#ffffff', description: 'Colour for the corners uncovered by turning the picture' },
  },
  run(image, args, graphics) {
    const maxAngle = checkMaxAngle(args.maxAngle);
    const skew = measureSkew(rasterOf(image.surface), maxAngle);
    const fill = opaqueColor(String(args.fill), 'fill');
    // Nothing turned: the original file is handed back rather than a re-encoded copy.
    if (!skew.found) {
      const hint = maxAngle < 45 ? `. If the page is tilted more than ${maxAngle}°, raise Max angle` : '';
      return { surface: image.surface, unchanged: true, notes: [`No lines of text were found within ${maxAngle}° either way to measure the tilt by, so the picture is unchanged${hint}`], data: { angle: 0, found: false } };
    }
    if (skew.angle === 0) return { surface: image.surface, unchanged: true, notes: ['The text is already level, so the picture is unchanged'], data: { angle: 0, found: true } };
    const limit = skew.atLimit && maxAngle < 45 ? [`That is at the end of the ${maxAngle}° search, so the page may be tilted more: if it still looks tilted, raise Max angle`] : [];
    return { surface: rotateSurface(graphics, image.surface, skew.angle, fill), notes: [`The text was ${describeTurn(skew.angle)} and has been turned back`, ...limit], data: { angle: skew.angle, found: true, ...(skew.atLimit ? { atLimit: true } : {}) } };
  },
});
