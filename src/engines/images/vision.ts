// Geometry that needs computer vision, with OpenCV.js (Apache-2.0) loaded when one of
// these tools first runs: straightening a photographed page or sign (four corners,
// picked or found), and stitching overlapping photos into a panorama.
import { need, type OpenCv, type Pixels, type Platform } from '../../platform.ts';
import { ToolError, type Engine, type FileData, type Param } from '../../registry.ts';
import { checkSize, encode, FORMAT_LABEL, inRange, loadImage, outputName, rasterOf, surfaceOf, wholeNumber } from './io.ts';
import type { ImageFormat } from '../../platform.ts';

const MIME: Record<ImageFormat, string> = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif' };

const outputParams: Record<string, Param> = {
  format: { type: 'enum', values: ['png', 'jpeg', 'webp'], default: 'jpeg', description: 'Output format: jpeg for photos, png to keep every pixel and transparency, webp for smaller files' },
  quality: { type: 'number', default: 90, description: 'Encoder quality 1-100 for JPEG and WebP; ignored for PNG' },
};

type Point = [number, number];

/** Mats and vectors are memory inside OpenCV's WebAssembly: everything made is deleted at the end. */
class Scope {
  private items: { delete(): void }[] = [];
  keep<T extends { delete(): void }>(item: T): T { this.items.push(item); return item; }
  free() { for (const item of this.items.splice(0).reverse()) item.delete(); }
}

const toMat = (cv: OpenCv, scope: Scope, pixels: Pixels) => scope.keep(cv.matFromImageData({ data: pixels.data, width: pixels.width, height: pixels.height }));

function pixelsOf(mat: { cols: number; rows: number; data: Uint8Array }): Pixels {
  return { width: mat.cols, height: mat.rows, data: new Uint8ClampedArray(mat.data) };
}

async function write(platform: Platform, pixels: Pixels, source: string, suffix: string, format: ImageFormat, quality: number): Promise<FileData> {
  const graphics = need(platform, 'graphics');
  const data = pixels.data instanceof Uint8ClampedArray ? pixels.data : new Uint8ClampedArray(pixels.data);
  const bytes = await encode(graphics, surfaceOf(graphics, { width: pixels.width, height: pixels.height, data }), format, quality, '#ffffff');
  return { name: outputName(source, suffix, format), type: MIME[format], bytes };
}

async function readPixels(file: FileData, platform: Platform): Promise<Pixels> {
  const image = await loadImage(file, need(platform, 'graphics'));
  return rasterOf(image.surface);
}

// ------------------------------------------------------------------ perspective

/** Top-left, top-right, bottom-right, bottom-left, whatever order the points came in. */
export function orderCorners(points: Point[]): Point[] {
  const bySum = [...points].sort((a, b) => a[0] + a[1] - (b[0] + b[1]));
  const byDiff = [...points].sort((a, b) => a[1] - a[0] - (b[1] - b[0]));
  const ordered = [bySum[0]!, byDiff[0]!, bySum[3]!, byDiff[3]!];
  if (new Set(ordered.map((p) => p.join())).size !== 4) throw new ToolError('The four corners must be four different points around the shape');
  return ordered;
}

export function parseCorners(text: string, width: number, height: number): Point[] {
  const numbers = (text.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  if (numbers.length !== 8) throw new ToolError(`"corners" needs four x,y points (8 numbers), such as "40,30 600,20 620,450 30,470"; got ${numbers.length} number${numbers.length === 1 ? '' : 's'}`);
  const points: Point[] = [0, 2, 4, 6].map((i) => [numbers[i]!, numbers[i + 1]!]);
  for (const [x, y] of points) if (x < 0 || y < 0 || x > width || y > height) throw new ToolError(`The corner (${x}, ${y}) is outside the ${width} x ${height} picture`);
  return orderCorners(points);
}

/** The largest convex four-sided outline in the picture, such as a page on a desk. */
function findQuad(cv: OpenCv, scope: Scope, rgba: unknown, width: number, height: number): Point[] | undefined {
  const grey = scope.keep(new cv.Mat());
  cv.cvtColor(rgba, grey, cv.COLOR_RGBA2GRAY);
  // Work at no more than 1000 pixels across; corners are scaled back afterwards.
  const scale = Math.min(1, 1000 / Math.max(width, height));
  const small = scope.keep(new cv.Mat());
  cv.resize(grey, small, new cv.Size(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))), 0, 0, cv.INTER_AREA);
  cv.GaussianBlur(small, small, new cv.Size(5, 5), 0);
  const edges = scope.keep(new cv.Mat());
  cv.Canny(small, edges, 50, 150);
  const kernel = scope.keep(cv.Mat.ones(3, 3, cv.CV_8U));
  cv.dilate(edges, edges, kernel);
  const contours = scope.keep(new cv.MatVector());
  const hierarchy = scope.keep(new cv.Mat());
  cv.findContours(edges, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
  let best: Point[] | undefined;
  let bestArea = 0.05 * small.cols * small.rows;
  for (let i = 0; i < contours.size(); i++) {
    const contour = contours.get(i);
    const approx = new cv.Mat();
    try {
      cv.approxPolyDP(contour, approx, 0.02 * cv.arcLength(contour, true), true);
      const area = Math.abs(cv.contourArea(approx));
      if (approx.rows === 4 && area > bestArea && cv.isContourConvex(approx)) {
        bestArea = area;
        best = [0, 1, 2, 3].map((k) => [approx.data32S[k * 2] / scale, approx.data32S[k * 2 + 1] / scale] as Point);
      }
    } finally {
      approx.delete();
      contour.delete();
    }
  }
  return best && orderCorners(best.map(([x, y]) => [Math.round(x), Math.round(y)] as Point));
}

const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** A result side: 0 (handled by the caller) works it out, else 1 to 20000 pixels. */
function sizeOrAuto(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 20000) throw new ToolError(`"${name}" must be 0 (work it out from the corners) or a whole number from 1 to 20000`);
  return value;
}

export const perspectiveCorrect: Engine = {
  id: 'perspective-correct',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['image/*'], description: 'Photo of a page, whiteboard, sign or screen taken at an angle' },
    corners: { type: 'string', default: '', description: 'The four corners in pixels as "x,y x,y x,y x,y", in any order; empty finds the largest four-sided shape in the picture' },
    width: { type: 'number', default: 0, description: 'Width of the result in pixels; 0 works it out from the corners' },
    height: { type: 'number', default: 0, description: 'Height of the result in pixels; 0 works it out from the corners' },
    ...outputParams,
  },
  async run(args, platform) {
    const file = args.input as FileData;
    const pixels = await readPixels(file, platform);
    const cv = await need(platform, 'libraries').opencv();
    const scope = new Scope();
    try {
      const source = toMat(cv, scope, pixels);
      const given = String(args.corners).trim();
      const corners = given ? parseCorners(given, pixels.width, pixels.height) : findQuad(cv, scope, source, pixels.width, pixels.height);
      if (!corners) throw new ToolError(`No four-sided shape was found in ${file.name}; give its corners as "x,y x,y x,y x,y"`);
      const [tl, tr, br, bl] = corners as [Point, Point, Point, Point];
      const width = args.width ? sizeOrAuto(args.width, 'width') : Math.max(1, Math.round(Math.max(distance(tl, tr), distance(bl, br))));
      const height = args.height ? sizeOrAuto(args.height, 'height') : Math.max(1, Math.round(Math.max(distance(tl, bl), distance(tr, br))));
      checkSize(width, height);
      const from = scope.keep(cv.matFromArray(4, 1, cv.CV_32FC2, corners.flat()));
      const to = scope.keep(cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, width, 0, width, height, 0, height]));
      const transform = scope.keep(cv.getPerspectiveTransform(from, to));
      const out = scope.keep(new cv.Mat());
      cv.warpPerspective(source, out, transform, new cv.Size(width, height), cv.INTER_CUBIC, cv.BORDER_REPLICATE);
      const quality = inRange(args.quality, 'quality', 1, 100);
      const saved = await write(platform, pixelsOf(out), file.name, 'straightened', args.format, quality);
      return {
        text: `${saved.name}: ${width} x ${height} ${FORMAT_LABEL[args.format as ImageFormat]}, ${saved.bytes.length} bytes, straightened from the corners ${corners.map(([x, y]) => `(${x}, ${y})`).join(', ')} (top left, top right, bottom right, bottom left)${given ? '' : ', found in the picture'}`,
        data: { name: saved.name, width, height, corners, found: !given, bytes: saved.bytes.length },
        files: [saved],
      };
    } finally {
      scope.free();
    }
  },
};

// ------------------------------------------------------------------ panorama

/** Features are found on copies no larger than this across, for speed; transforms are scaled back. */
const FEATURE_SIZE = 1200;
const MIN_FEATURE_SIZE = 800;
/** A pair is accepted only with this many consistent matches, making up at least this share of all matches. */
const MIN_INLIERS = 12;
const MIN_INLIER_SHARE = 0.25;

interface Placed { pixels: Pixels; transform: number[] }

/** A 3 x 3 matrix product, row-major. */
const multiply = (a: number[], b: number[]): number[] => [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => a[r * 3]! * b[c]! + a[r * 3 + 1]! * b[3 + c]! + a[r * 3 + 2]! * b[6 + c]!));

function invert(m: number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m as [number, number, number, number, number, number, number, number, number];
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) throw new ToolError('Two of the photos could not be lined up');
  return [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((v) => v / det);
}

const apply = (m: number[], [x, y]: Point): Point => {
  const w = m[6]! * x + m[7]! * y + m[8]!;
  return [(m[0]! * x + m[1]! * y + m[2]!) / w, (m[3]! * x + m[4]! * y + m[5]!) / w];
};

/** The transform taking points of `next` onto `previous`, from matched ORB features. */
function pairTransform(cv: OpenCv, previous: Pixels, next: Pixels, model: 'perspective' | 'affine', n: number): { transform: number[]; matches: number; inliers: number } {
  const scope = new Scope();
  try {
    const prepare = (pixels: Pixels) => {
      const rgba = toMat(cv, scope, pixels);
      const grey = scope.keep(new cv.Mat());
      cv.cvtColor(rgba, grey, cv.COLOR_RGBA2GRAY);
      // Large photos are shrunk for speed; small ones enlarged, since ORB finds no features within
      // about 31 px of an edge, which is much of a narrow overlap.
      const longest = Math.max(pixels.width, pixels.height);
      const scale = longest > FEATURE_SIZE ? FEATURE_SIZE / longest : longest < MIN_FEATURE_SIZE ? MIN_FEATURE_SIZE / longest : 1;
      if (scale !== 1) cv.resize(grey, grey, new cv.Size(Math.round(pixels.width * scale), Math.round(pixels.height * scale)), 0, 0, scale < 1 ? cv.INTER_AREA : cv.INTER_CUBIC);
      const keypoints = scope.keep(new cv.KeyPointVector());
      const descriptors = scope.keep(new cv.Mat());
      const orb = scope.keep(new cv.ORB(3000));
      orb.detectAndCompute(grey, scope.keep(new cv.Mat()), keypoints, descriptors);
      return { keypoints, descriptors, scale };
    };
    const a = prepare(previous);
    const b = prepare(next);
    // Name the photo that is too plain, so a detailed one is not blamed.
    const plain = [[n, a.descriptors.rows], [n + 1, b.descriptors.rows]].filter(([, rows]) => rows! < 8);
    if (plain.length) {
      const which = plain.length === 2 ? `photos ${n} and ${n + 1} have` : `photo ${plain[0]![0]} has`;
      throw new ToolError(`Photos ${n} and ${n + 1} cannot be lined up: ${which} too little detail to match (plain sky, walls or smooth colour have no corners to find). Check the photos are in order and share about a third of the same scene`);
    }
    const matcher = scope.keep(new cv.BFMatcher(cv.NORM_HAMMING, false));
    const knn = scope.keep(new cv.DMatchVectorVector());
    matcher.knnMatch(b.descriptors, a.descriptors, knn, 2);
    const from: number[] = [];
    const to: number[] = [];
    for (let i = 0; i < knn.size(); i++) {
      const pair = knn.get(i);
      if (pair.size() >= 2) {
        const first = pair.get(0);
        const second = pair.get(1);
        // Lowe's ratio test: keep a match only when it is clearly better than the next best.
        if (first.distance < 0.75 * second.distance) {
          const p = b.keypoints.get(first.queryIdx).pt;
          const q = a.keypoints.get(first.trainIdx).pt;
          from.push(p.x / b.scale, p.y / b.scale);
          to.push(q.x / a.scale, q.y / a.scale);
        }
      }
      pair.delete();
    }
    const matches = from.length / 2;
    if (matches < 8) throw new ToolError(`Photos ${n} and ${n + 1} do not seem to overlap (${matches} matching points; at least 8 are needed): check they are in order and share about a third of the scene, and that the overlap is not plain sky or wall`);
    const src = scope.keep(cv.matFromArray(matches, 1, cv.CV_32FC2, from));
    const dst = scope.keep(cv.matFromArray(matches, 1, cv.CV_32FC2, to));
    const mask = scope.keep(new cv.Mat());
    let transform: number[];
    if (model === 'perspective') {
      const h = scope.keep(cv.findHomography(src, dst, cv.RANSAC, 3, mask));
      if (h.empty()) throw new ToolError(`Photos ${n} and ${n + 1} could not be lined up`);
      transform = Array.from(h.data64F as Float64Array);
    } else {
      const h = scope.keep(cv.estimateAffine2D(src, dst, mask, cv.RANSAC, 3));
      if (h.empty()) throw new ToolError(`Photos ${n} and ${n + 1} could not be lined up`);
      transform = [...Array.from(h.data64F as Float64Array), 0, 0, 1];
    }
    let inliers = 0;
    for (let i = 0; i < mask.rows; i++) if (mask.data[i]) inliers++;
    const weak = `Photos ${n} and ${n + 1} do not seem to overlap (${inliers} of ${matches} matching points agree; at least ${MIN_INLIERS}, and a quarter of them, are needed). Check they are in order and share about a third of the scene, and that the overlap is not plain sky or wall`;
    if (inliers < MIN_INLIERS || inliers < MIN_INLIER_SHARE * matches) throw new ToolError(weak);
    // A plausible overlap: the photo is not shrunk, stretched or folded much, and its corners stay in front of the camera.
    const [a0, a1, , a3, a4] = transform as [number, number, number, number, number];
    const det = a0 * a4 - a1 * a3;
    const corners: Point[] = [[0, 0], [next.width, 0], [next.width, next.height], [0, next.height]];
    const inFront = corners.every(([x, y]) => transform[6]! * x + transform[7]! * y + transform[8]! > 0.2);
    if (!(det > 0.25 && det < 4) || !inFront) throw new ToolError(`${weak.replace(/\. Check.*$/, '')}: the matches imply an implausible distortion. Check they are in order and share about a third of the scene`);
    return { transform, matches, inliers };
  } finally {
    scope.free();
  }
}

export const panoramaStitch: Engine = {
  id: 'panorama-stitch',
  outputsFiles: true,
  params: {
    inputs: { type: 'file', multiple: true, required: true, accept: ['image/*'], description: 'Two or more overlapping photos, in order from left to right (or top to bottom), each overlapping the next by about a third' },
    model: { type: 'enum', values: ['perspective', 'affine'], default: 'perspective', description: 'perspective for photos taken by turning on the spot; affine (shift, turn, scale and slant, no perspective) for flat things such as scans, maps and screenshots' },
    crop: { type: 'boolean', default: true, description: 'Crop to the largest rectangle the photos fill, leaving no empty corners' },
    ...outputParams,
  },
  async run(args, platform) {
    const files = args.inputs as FileData[];
    if (files.length < 2) throw new ToolError('Give at least two overlapping photos');
    if (files.length > 12) throw new ToolError('Give at most 12 photos at a time');
    const quality = inRange(args.quality, 'quality', 1, 100);
    const images: Pixels[] = [];
    for (const file of files) images.push(await readPixels(file, platform));
    const cv = await need(platform, 'libraries').opencv();
    // Each photo's transform into the frame of the middle one, which keeps the stretching at the ends even.
    const pairs = images.slice(1).map((image, i) => pairTransform(cv, images[i]!, image, args.model, i + 1));
    const toFirst: number[][] = [[1, 0, 0, 0, 1, 0, 0, 0, 1]];
    for (const pair of pairs) toFirst.push(multiply(toFirst.at(-1)!, pair.transform));
    const middle = Math.floor((images.length - 1) / 2);
    const fromFirstToMiddle = invert(toFirst[middle]!);
    const placed: Placed[] = images.map((pixels, i) => ({ pixels, transform: multiply(fromFirstToMiddle, toFirst[i]!) }));
    // The canvas that holds every warped photo.
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const { pixels, transform } of placed) {
      for (const corner of [[0, 0], [pixels.width, 0], [pixels.width, pixels.height], [0, pixels.height]] as Point[]) {
        const [x, y] = apply(transform, corner);
        minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
      }
    }
    const width = Math.round(maxX - minX);
    const height = Math.round(maxY - minY);
    const largest = Math.max(...images.map((image) => image.width * image.height));
    if (!(width > 0 && height > 0) || width * height > largest * images.length * 4) throw new ToolError('The photos line up into a shape that is too stretched to show; try the affine model, or photos taken by turning on the spot');
    checkSize(width, height);
    const shift = [1, 0, -minX, 0, 1, -minY, 0, 0, 1];
    // Blend: each photo weighs most at its middle and fades to nothing at its edges, so seams do not show.
    const sum = new Float32Array(width * height * 3);
    const weights = new Float32Array(width * height);
    const scope = new Scope();
    try {
      for (const { pixels, transform } of placed) {
        const matrix = scope.keep(cv.matFromArray(3, 3, cv.CV_64F, multiply(shift, transform)));
        const size = new cv.Size(width, height);
        const warped = scope.keep(new cv.Mat());
        cv.warpPerspective(toMat(cv, scope, pixels), warped, matrix, size, cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(0, 0, 0, 0));
        const inside = scope.keep(new cv.Mat(pixels.height, pixels.width, cv.CV_8U, new cv.Scalar(255)));
        const padded = scope.keep(new cv.Mat());
        cv.copyMakeBorder(inside, padded, 1, 1, 1, 1, cv.BORDER_CONSTANT, new cv.Scalar(0));
        const fade = scope.keep(new cv.Mat());
        cv.distanceTransform(padded, fade, cv.DIST_L2, 3);
        const fadeCore = scope.keep(fade.roi(new cv.Rect(1, 1, pixels.width, pixels.height)).clone());
        const fadeWarped = scope.keep(new cv.Mat());
        cv.warpPerspective(fadeCore, fadeWarped, matrix, size, cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(0));
        const rgba = warped.data as Uint8Array;
        const weight = fadeWarped.data32F as Float32Array;
        for (let p = 0; p < width * height; p++) {
          const w = rgba[p * 4 + 3] === 255 ? weight[p]! : 0;
          if (w <= 0) continue;
          sum[p * 3]! += w * rgba[p * 4]!;
          sum[p * 3 + 1]! += w * rgba[p * 4 + 1]!;
          sum[p * 3 + 2]! += w * rgba[p * 4 + 2]!;
          weights[p]! += w;
        }
      }
    } finally {
      scope.free();
    }
    const data = new Uint8ClampedArray(width * height * 4);
    for (let p = 0; p < width * height; p++) {
      const w = weights[p]!;
      if (w <= 0) continue;
      data[p * 4] = sum[p * 3]! / w;
      data[p * 4 + 1] = sum[p * 3 + 1]! / w;
      data[p * 4 + 2] = sum[p * 3 + 2]! / w;
      data[p * 4 + 3] = 255;
    }
    let result: Pixels = { width, height, data };
    let cropped: { x: number; y: number; width: number; height: number } | undefined;
    if (args.crop) {
      cropped = largestFilledRectangle(data, width, height);
      if (cropped.width < 1 || cropped.height < 1) throw new ToolError('The photos leave no rectangle without gaps; set "crop" to false');
      const out = new Uint8ClampedArray(cropped.width * cropped.height * 4);
      for (let y = 0; y < cropped.height; y++) out.set(data.subarray(((cropped.y + y) * width + cropped.x) * 4, ((cropped.y + y) * width + cropped.x + cropped.width) * 4), y * cropped.width * 4);
      result = { width: cropped.width, height: cropped.height, data: out };
    }
    const saved = await write(platform, result, files[0]!.name, 'panorama', args.format, quality);
    return {
      text: [`${saved.name}: ${result.width} x ${result.height} ${FORMAT_LABEL[args.format as ImageFormat]}, ${saved.bytes.length} bytes, from ${files.length} photos (${args.model} model${cropped ? `, cropped from ${width} x ${height}` : ', uncropped, gaps transparent'})`,
        ...pairs.map((pair, i) => `  photos ${i + 1} and ${i + 2}: ${pair.inliers} of ${pair.matches} matching points agree`)].join('\n'),
      data: { name: saved.name, width: result.width, height: result.height, canvas: { width, height }, photos: files.length, model: args.model, pairs: pairs.map((pair) => ({ matches: pair.matches, inliers: pair.inliers })), bytes: saved.bytes.length },
      files: [saved],
    };
  },
};

/**
 * The largest axis-aligned rectangle of fully covered pixels, found row by row with the classic
 * largest-rectangle-in-a-histogram method.
 */
export function largestFilledRectangle(rgba: Uint8ClampedArray, width: number, height: number): { x: number; y: number; width: number; height: number } {
  const heights = new Int32Array(width);
  let best = { x: 0, y: 0, width: 0, height: 0 };
  const stack: number[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) heights[x] = rgba[(y * width + x) * 4 + 3] === 255 ? heights[x]! + 1 : 0;
    stack.length = 0;
    for (let x = 0; x <= width; x++) {
      const h = x < width ? heights[x]! : 0;
      while (stack.length && heights[stack.at(-1)!]! >= h) {
        const top = stack.pop()!;
        const tall = heights[top]!;
        const left = stack.length ? stack.at(-1)! + 1 : 0;
        const wide = x - left;
        if (tall * wide > best.width * best.height) best = { x: left, y: y - tall + 1, width: wide, height: tall };
      }
      stack.push(x);
    }
  }
  return best;
}
