// Image checks and image makers: a JPEG quality estimate from its quantisation tables,
// error level analysis, perceptual hashes for near-duplicates, seamless tiles, emoji and
// initials avatars as SVG, identicons, and photo lithophanes as STL.
import { need, type Graphics } from '../../platform.ts';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { writeStl } from '../cad/mesh.ts';
import { graphemes } from '../text/shared.ts';
import { describeKind } from './formats.ts';
import { encode, loadImage, rasterOf, resample, surfaceOf, checkSize, withName } from './io.ts';
import { newRaster, type Raster } from './pixels.ts';
import { encodeComponent } from '../uri.ts';

const stemOf = (name: string) => name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'image';
const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const enc = (text: string) => new TextEncoder().encode(text);

const whole = (value: number, name: string, min: number, max: number) => {
  if (!Number.isInteger(value) || value < min || value > max) throw new ToolError(`"${name}" must be a whole number from ${min} to ${max}`);
  return value;
};
const within = (value: number, name: string, min: number, max: number) => {
  if (!(typeof value === 'number' && value >= min && value <= max)) throw new ToolError(`"${name}" must be from ${min} to ${max}`);
  return value;
};

/** Grey levels 0-255 of a raster, with transparency laid over white. */
function greyOf(raster: Raster): Float64Array {
  const out = new Float64Array(raster.width * raster.height);
  const d = raster.data;
  for (let i = 0; i < out.length; i++) {
    const a = d[i * 4 + 3]! / 255;
    const y = 0.299 * d[i * 4]! + 0.587 * d[i * 4 + 1]! + 0.114 * d[i * 4 + 2]!;
    out[i] = y * a + 255 * (1 - a);
  }
  return out;
}

/** Shrink (or stretch) a grey plane to w x h by averaging the exact area each new pixel covers. */
export function areaResize(plane: Float64Array, W: number, H: number, w: number, h: number): Float64Array {
  const weights = (from: number, to: number) => {
    // For each output cell, the source indices it covers and how much of each.
    const scale = from / to;
    return Array.from({ length: to }, (_, k) => {
      const start = k * scale;
      const end = start + scale;
      const cells: [number, number][] = [];
      for (let i = Math.floor(start); i < Math.min(from, Math.ceil(end)); i++) {
        const cover = Math.min(end, i + 1) - Math.max(start, i);
        if (cover > 1e-12) cells.push([i, cover / scale]);
      }
      return cells;
    });
  };
  const wx = weights(W, w);
  const wy = weights(H, h);
  const rows = new Float64Array(w * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < w; x++) { let s = 0; for (const [i, f] of wx[x]!) s += plane[y * W + i]! * f; rows[y * w + x] = s; }
  const out = new Float64Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (const [j, f] of wy[y]!) s += rows[j * w + x]! * f; out[y * w + x] = s; }
  return out;
}

// ---------------------------------------------------------------- JPEG quality

/** The example tables of the JPEG standard (ITU T.81, Annex K), row by row. */
const STD_LUMA = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const STD_CHROMA = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99,
  ...new Array<number>(32).fill(99)];
/** Row-by-row position of each entry in the zig-zag order JPEG files store. */
const ZIGZAG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];

/** libjpeg's table for a quality setting (jcparam.c: scale the standard table, round, keep within 1-255). */
export function ijgTable(standard: readonly number[], quality: number): number[] {
  const scale = quality < 50 ? Math.floor(5000 / quality) : 200 - quality * 2;
  return standard.map((v) => Math.min(255, Math.max(1, Math.floor((v * scale + 50) / 100))));
}

interface JpegInfo { tables: Map<number, number[]>; width: number; height: number; components: { id: number; h: number; v: number; table: number }[]; process: string }

function readJpegHeader(bytes: Uint8Array): JpegInfo {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new ToolError('This is not a JPEG file (it does not start with FF D8)');
  const info: JpegInfo = { tables: new Map(), width: 0, height: 0, components: [], process: '' };
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) { i++; continue; }
    const marker = bytes[i + 1]!;
    if (marker === 0xff) { i++; continue; }
    if (marker === 0xd9 || marker === 0xda) break; // end of image, or start of scan: the tables come before
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    const length = (bytes[i + 2]! << 8) | bytes[i + 3]!;
    if (length < 2 || i + 2 + length > bytes.length) throw new ToolError(`The JPEG is cut short or damaged: a segment at byte ${i} runs past the end of the file`);
    const body = bytes.subarray(i + 4, i + 2 + length);
    if (marker === 0xdb) {
      let k = 0;
      while (k < body.length) {
        const precision = body[k]! >> 4;
        const id = body[k]! & 15;
        k++;
        if (precision > 1 || id > 3 || k + (precision ? 128 : 64) > body.length) throw new ToolError('The JPEG\'s quantisation table (DQT) is damaged or cut short, so its quality cannot be estimated');
        const zig: number[] = [];
        for (let n = 0; n < 64; n++) { zig.push(precision ? (body[k]! << 8) | body[k + 1]! : body[k]!); k += precision ? 2 : 1; }
        const natural = new Array<number>(64);
        ZIGZAG.forEach((pos, n) => { natural[pos] = zig[n]!; });
        info.tables.set(id, natural);
      }
    } else if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      info.height = (body[1]! << 8) | body[2]!;
      info.width = (body[3]! << 8) | body[4]!;
      for (let c = 0; c < body[5]!; c++) {
        const at = 6 + c * 3;
        info.components.push({ id: body[at]!, h: body[at + 1]! >> 4, v: body[at + 1]! & 15, table: body[at + 2]! });
      }
      info.process = marker === 0xc2 ? 'progressive' : marker === 0xc0 ? 'baseline' : marker === 0xc1 ? 'extended sequential' : 'other';
    }
    i += 2 + length;
  }
  if (info.tables.size === 0) throw new ToolError('The JPEG has no quantisation tables before its image data, so its quality cannot be estimated');
  return info;
}

function subsampling(info: JpegInfo): string {
  if (info.components.length === 1) return 'greyscale';
  const [y, cb] = info.components;
  if (!y || !cb) return 'unknown';
  const key = `${y.h / cb.h}x${y.v / cb.v}`;
  return ({ '1x1': '4:4:4', '2x1': '4:2:2', '2x2': '4:2:0', '1x2': '4:4:0', '4x1': '4:1:1' } as Record<string, string>)[key] ?? `${y.h}x${y.v} luma to ${cb.h}x${cb.v} chroma`;
}

export const jpegQuality: Engine = {
  id: 'jpeg-quality',
  params: {
    input: { type: 'file', required: true, accept: ['image/jpeg', '.jpg', '.jpeg'], description: 'The JPEG photo' },
  },
  run(args) {
    const file = args.input as FileData;
    if (file.bytes.length === 0) throw new ToolError(`${file.name} is empty`);
    if (file.bytes[0] !== 0xff || file.bytes[1] !== 0xd8) {
      const actual = describeKind(file.bytes);
      throw new ToolError(`${file.name} is ${actual ? `${actual}, ` : ''}not a JPEG: this tool reads only JPEG compression settings`);
    }
    const info = readJpegHeader(file.bytes);
    const luma = info.tables.get(info.components[0]?.table ?? 0) ?? info.tables.values().next().value!;
    const chromaId = info.components[1]?.table;
    const chroma = chromaId !== undefined && chromaId !== (info.components[0]?.table ?? 0) ? info.tables.get(chromaId) : undefined;
    let best = { quality: 0, error: Infinity };
    for (let q = 1; q <= 100; q++) {
      const lumaDiff = ijgTable(STD_LUMA, q).reduce((sum, v, k) => sum + Math.abs(v - luma[k]!), 0);
      const chromaDiff = chroma ? ijgTable(STD_CHROMA, q).reduce((sum, v, k) => sum + Math.abs(v - chroma[k]!), 0) : 0;
      if (lumaDiff + chromaDiff < best.error) best = { quality: q, error: lumaDiff + chromaDiff };
    }
    const exact = best.error === 0;
    const meanLuma = Math.round((luma.reduce((a, b) => a + b, 0) / 64) * 100) / 100;
    const sub = subsampling(info);
    const verdict = exact
      ? `Quality ${best.quality}: the tables are exactly libjpeg's for quality ${best.quality} (the tables used by browsers, GIMP, ImageMagick and many apps).`
      : `About quality ${best.quality}: the tables are not libjpeg's standard ones (often a camera, Photoshop or another encoder), so this is the nearest libjpeg setting, off by ${Math.round((best.error / (chroma ? 128 : 64)) * 100) / 100} per entry on average.`;
    const lines = [
      verdict,
      `${info.width} x ${info.height}, ${info.process || 'unknown'} JPEG, ${info.components.length} component${info.components.length === 1 ? '' : 's'}, colour subsampling ${sub}.`,
      `Average luminance quantiser: ${meanLuma} (lower keeps more detail; 1 everywhere would be quality 100).`,
    ];
    return {
      text: lines.join('\n'),
      data: { quality: best.quality, exact, averageError: Math.round((best.error / (chroma ? 128 : 64)) * 100) / 100, width: info.width, height: info.height, process: info.process, subsampling: sub, tables: info.tables.size, averageLumaQuantiser: meanLuma },
    };
  },
};

// ---------------------------------------------------------------- error level analysis

export const errorLevelAnalysis: Engine = {
  id: 'error-level-analysis',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['image/*'], description: 'The photo to examine; a JPEG straight from the source works best' },
    quality: { type: 'number', default: 90, description: 'JPEG quality to save the copy at, 50-99' },
    scale: { type: 'number', default: 20, description: 'How much to brighten the differences, 1-100' },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const file = args.input as FileData;
    const quality = whole(args.quality, 'quality', 50, 99);
    const scale = within(args.scale, 'scale', 1, 100);
    const image = await loadImage(file, graphics);
    const original = rasterOf(image.surface);
    const resaved = await encode(graphics, image.surface, 'jpeg', quality, '#ffffff');
    const again = rasterOf(await graphics.decode(resaved));
    if (again.width !== original.width || again.height !== original.height) throw new ToolError('The re-saved copy came back at a different size');
    const out = newRaster(original.width, original.height);
    let max = 0;
    let sum = 0;
    const o = original.data;
    const a = again.data;
    for (let i = 0; i < o.length; i += 4) {
      const alpha = o[i + 3]! / 255;
      for (let c = 0; c < 3; c++) {
        // Compare against what the JPEG holds: transparent areas were saved over white.
        const before = o[i + c]! * alpha + 255 * (1 - alpha);
        const diff = Math.abs(before - a[i + c]!);
        max = Math.max(max, diff);
        sum += diff;
        out.data[i + c] = Math.min(255, Math.round(diff * scale));
      }
      out.data[i + 3] = 255;
    }
    const mean = Math.round((sum / (o.length / 4) / 3) * 100) / 100;
    const bytes = await graphics.encode(surfaceOf(graphics, out), 'png');
    const name = `${stemOf(file.name)}-ela.png`;
    return {
      text: `${name}: ${out.width} x ${out.height}. Each pixel shows how much the photo changed when saved again as JPEG at quality ${quality}, brightened ${scale} times; largest change ${Math.round(max)} of 255, average ${mean}.\n`
        + 'How to read it: areas saved the same number of times look alike. A patch much brighter or darker than similar surfaces nearby may have been pasted in or retouched, but edges, fine texture and saturated colours are bright anyway, and a photo resaved many times evens out. Treat it as a hint, not proof.',
      data: { name, width: out.width, height: out.height, quality, scale, maxDifference: Math.round(max), meanDifference: mean },
      files: [{ name, type: 'image/png', bytes }],
    };
  },
};

// ---------------------------------------------------------------- perceptual hashes

const hex = (bits: number[]) => bits.reduce((s, _, i) => (i % 4 === 0 ? s + parseInt(bits.slice(i, i + 4).join(''), 2).toString(16) : s), '');
const distance = (a: string, b: string) => {
  let d = 0;
  for (let i = 0; i < a.length; i++) { let x = parseInt(a[i]!, 16) ^ parseInt(b[i]!, 16); while (x) { d += x & 1; x >>= 1; } }
  return d;
};

/** pHash: the signs of the lowest 8 x 8 frequencies of a 32 x 32 greyscale copy, against their median. */
function pHash(grey: Float64Array, W: number, H: number): string {
  const small = areaResize(grey, W, H, 32, 32);
  const N = 32;
  const cos = Array.from({ length: 8 }, (_, u) => Array.from({ length: N }, (_, x) => Math.cos(((2 * x + 1) * u * Math.PI) / (2 * N))));
  const low: number[] = [];
  for (let v = 0; v < 8; v++) {
    for (let u = 0; u < 8; u++) {
      let s = 0;
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) s += small[y * N + x]! * cos[u]![x]! * cos[v]![y]!;
      low.push(s);
    }
  }
  // Coefficients that are zero but for rounding noise (a flat or symmetric image) count as zero.
  const scale = low.reduce((m, v) => Math.max(m, Math.abs(v)), 0) * 1e-9;
  for (let i = 0; i < low.length; i++) if (Math.abs(low[i]!) <= scale) low[i] = 0;
  const sorted = [...low].sort((a, b) => a - b);
  const median = (sorted[31]! + sorted[32]!) / 2;
  return hex(low.map((v) => (v > median ? 1 : 0)));
}

/** dHash: whether each pixel of a 9 x 8 greyscale copy is brighter than its right-hand neighbour. */
function dHash(grey: Float64Array, W: number, H: number): string {
  const small = areaResize(grey, W, H, 9, 8);
  const bits: number[] = [];
  // Brighter by more than rounding noise: equal neighbours (a flat image) give 0 bits.
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits.push(small[y * 9 + x]! > small[y * 9 + x + 1]! + 1e-9 ? 1 : 0);
  return hex(bits);
}

export const perceptualHash: Engine = {
  id: 'perceptual-hash',
  // A table of hashes: wrapped rows on a phone would no longer line up with their columns.
  display: { pre: true },
  params: {
    inputs: { type: 'file', multiple: true, required: true, accept: ['image/*'], description: 'One or more images (up to 500) to fingerprint and compare' },
    threshold: { type: 'number', default: 10, description: 'Most bits (of 64) two pHashes may differ by to count as near-duplicates, 0-32; 0 to 5 is nearly identical, about 10 still catches resized or recompressed copies' },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const files = args.inputs as FileData[];
    if (files.length > 500) throw new ToolError('At most 500 images at a time');
    const threshold = whole(args.threshold, 'threshold', 0, 32);
    const hashes: { name: string; width: number; height: number; phash: string; dhash: string }[] = [];
    for (const file of files) {
      const image = await loadImage(file, graphics);
      const raster = rasterOf(image.surface);
      const grey = greyOf(raster);
      hashes.push({ name: file.name, width: raster.width, height: raster.height, phash: pHash(grey, raster.width, raster.height), dhash: dHash(grey, raster.width, raster.height) });
    }
    const pairs: { a: string; b: string; distance: number }[] = [];
    // Group near-duplicates that are linked through any chain of close pairs, by position in the
    // list, since two files from different folders can share a name.
    const parent = hashes.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
    for (let i = 0; i < hashes.length; i++) {
      for (let j = i + 1; j < hashes.length; j++) {
        const d = distance(hashes[i]!.phash, hashes[j]!.phash);
        if (d > threshold) continue;
        pairs.push({ a: hashes[i]!.name, b: hashes[j]!.name, distance: d });
        parent[find(i)] = find(j);
      }
    }
    const groups = [...hashes.reduce((map, h, i) => map.set(find(i), [...(map.get(find(i)) ?? []), h.name]), new Map<number, string[]>()).values()].filter((g) => g.length > 1);
    const sizes = hashes.map((h) => `${h.width} x ${h.height}`);
    const sizeWidth = Math.max(4, ...sizes.map((size) => size.length));
    const table = hashes.map((h, i) => `${h.phash}  ${h.dhash}  ${sizes[i]!.padEnd(sizeWidth)}  ${h.name}`).join('\n');
    const close = pairs.map((p) => `  ${p.a} ~ ${p.b}: ${p.distance === 0 ? 'identical hashes' : `${p.distance} of 64 bits differ`}`).join('\n');
    const summary = hashes.length < 2 ? '\nAdd two or more images to look for near-duplicates.' : groups.length === 0
      ? `\nNo near-duplicates within ${threshold} bits.`
      : `\n${groups.length} group${groups.length === 1 ? '' : 's'} of near-duplicates (within ${threshold} of 64 bits):\n${groups.map((g) => `- ${g.join(', ')}`).join('\n')}\nClose pairs:\n${close}`;
    return {
      text: `pHash             dHash             ${'size'.padEnd(sizeWidth)}  file\n${table}${summary}`,
      data: { images: hashes, pairs, groups, threshold },
    };
  },
};

// ---------------------------------------------------------------- seamless tile

/** Longest side of the 3 x 3 preview, in pixels; tiles up to a third of it are shown at full size. */
const PREVIEW_SIDE = 4096;

export const seamlessTile: Engine = {
  id: 'seamless-tile',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['image/*'], description: 'A texture or photo to turn into a repeating tile' },
    method: { type: 'enum', values: ['blend', 'mirror'], default: 'blend', description: 'blend fades the edges into a copy shifted by half, keeping the size (best for organic textures); mirror flips the image into a 2 x 2 block that always joins perfectly, at twice the size' },
    preview: { type: 'boolean', default: true, description: 'Also save a 3 x 3 repeat of the tile to check the joins (shown smaller for tiles over 1365 pixels)' },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const file = args.input as FileData;
    const image = await loadImage(file, graphics);
    const src = rasterOf(image.surface);
    const { width: W, height: H } = src;
    let tile: Raster;
    if (args.method === 'mirror') {
      checkSize(W * 2, H * 2);
      tile = newRaster(W * 2, H * 2);
      for (let y = 0; y < H * 2; y++) {
        const sy = y < H ? y : H * 2 - 1 - y;
        for (let x = 0; x < W * 2; x++) {
          const sx = x < W ? x : W * 2 - 1 - x;
          tile.data.set(src.data.subarray((sy * W + sx) * 4, (sy * W + sx) * 4 + 4), (y * W * 2 + x) * 4);
        }
      }
    } else {
      if (W < 4 || H < 4) throw new ToolError('The image must be at least 4 x 4 pixels to blend');
      tile = newRaster(W, H);
      // A is the image, whose seams are at the tile edges; B is the image shifted by half, whose seams cross the middle.
      // Weighting A towards the middle and B towards the edges hides both.
      for (let y = 0; y < H; y++) {
        const ty = Math.min(y + 0.5, H - y - 0.5) / (H / 2);
        for (let x = 0; x < W; x++) {
          const tx = Math.min(x + 0.5, W - x - 0.5) / (W / 2);
          const wa = tx * ty + 1e-6;
          const wb = (1 - tx) * (1 - ty) + 1e-6;
          const ia = (y * W + x) * 4;
          const ib = (((y + (H >> 1)) % H) * W + ((x + (W >> 1)) % W)) * 4;
          for (let c = 0; c < 4; c++) tile.data[ia + c] = Math.round((src.data[ia + c]! * wa + src.data[ib + c]! * wb) / (wa + wb));
        }
      }
    }
    const name = `${stemOf(file.name)}-tile.png`;
    const files: FileData[] = [{ name, type: 'image/png', bytes: await graphics.encode(surfaceOf(graphics, tile), 'png') }];
    let previewNote = '';
    if (args.preview) {
      // The preview is only for looking at the joins: a large tile is shrunk for it, so the tile itself never fails.
      const scale = Math.min(1, PREVIEW_SIDE / (3 * Math.max(tile.width, tile.height)));
      const one = scale < 1 ? rasterOf(resample(graphics, surfaceOf(graphics, tile), Math.max(1, Math.round(tile.width * scale)), Math.max(1, Math.round(tile.height * scale)))) : tile;
      const grid = newRaster(one.width * 3, one.height * 3);
      for (let y = 0; y < grid.height; y++) {
        const row = one.data.subarray((y % one.height) * one.width * 4, ((y % one.height) + 1) * one.width * 4);
        for (let k = 0; k < 3; k++) grid.data.set(row, (y * grid.width + k * one.width) * 4);
      }
      files.push({ name: `${stemOf(file.name)}-tile-preview.png`, type: 'image/png', bytes: await graphics.encode(surfaceOf(graphics, grid), 'png') });
      previewNote = ` ${files[1]!.name} repeats it 3 x 3${scale < 1 ? `, each copy shrunk to ${one.width} x ${one.height} (${grid.width} x ${grid.height} in all) so the preview stays a manageable size` : ''}.`;
    }
    return {
      text: `${name}: ${tile.width} x ${tile.height}, ${args.method === 'mirror' ? 'mirrored into a 2 x 2 block, so every edge meets its own mirror image' : 'edges blended with a half-shifted copy so opposite sides match'}.${previewNote}\nUse it as a CSS background with background-repeat: repeat, or as a texture set to wrap.`,
      data: { name, width: tile.width, height: tile.height, method: args.method },
      files,
    };
  },
};

// ---------------------------------------------------------------- emoji to image

const EMOJI_FONTS = 'Apple Color Emoji,Segoe UI Emoji,Noto Color Emoji,Twemoji Mozilla,sans-serif';

function oneGrapheme(text: string): string {
  const trimmed = text.trim();
  const parts = graphemes(trimmed);
  if (parts.length !== 1) throw new ToolError(`Give exactly one emoji; "${trimmed}" is ${parts.length} characters`);
  if (!/\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣/u.test(trimmed)) throw new ToolError(`"${trimmed}" is not an emoji`);
  return trimmed;
}

export const emojiToImage: Engine = {
  id: 'emoji-to-image',
  outputsFiles: true,
  params: {
    emoji: { type: 'string', required: true, description: 'One emoji, such as 🎉 or 👍🏽 (flags and skin tones count as one)' },
    format: { type: 'enum', values: ['svg', 'png'], default: 'svg', description: 'svg is tiny, sharp at every size and drawn by the viewer\'s own emoji font (ideal as a favicon); png draws it now with this device\'s emoji font' },
    size: { type: 'number', default: 128, description: 'Width and height in pixels, 16-1024' },
    background: { type: 'string', default: 'transparent', description: 'Colour behind the emoji, or "transparent"' },
    shape: { type: 'enum', values: ['square', 'rounded', 'circle'], default: 'square', description: 'Shape of the background, when it has one' },
  },
  async run(args, platform) {
    const emoji = oneGrapheme(String(args.emoji));
    const size = whole(args.size, 'size', 16, 1024);
    const back = String(args.background).trim().toLowerCase();
    let fill = back === '' || back === 'transparent' || back === 'none' ? '' : back;
    // A colour name is checked against the CSS list and written as its hex value.
    if (fill && !/^#[0-9a-f]{3}([0-9a-f]{3})?$/.test(fill)) {
      if (/^[a-z][a-z ]*$/.test(fill) && withName(fill) !== fill) fill = withName(fill);
      else if (/^[a-z][a-z ]*$/.test(fill)) throw new ToolError(`"background": "${String(args.background).trim()}" is not a colour name; use a CSS name such as navy, a hex colour such as #ffd54f, or "transparent"`);
      else throw new ToolError('"background" must be a hex colour such as #ffd54f, a colour name, or "transparent"');
    }
    const codepoints = [...emoji].map((ch) => `U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`).join(' ');
    const shape = args.shape === 'circle' ? '<circle cx="50" cy="50" r="50"' : args.shape === 'rounded' ? '<rect width="100" height="100" rx="20"' : '<rect width="100" height="100"';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${size}" height="${size}">${fill ? `${shape} fill="${esc(fill)}"/>` : ''}`
      + `<text x="50" y="50" text-anchor="middle" dominant-baseline="central" font-size="${fill ? 70 : 88}" font-family="${EMOJI_FONTS}">${emoji}</text></svg>`;
    const link = `<link rel="icon" href="data:image/svg+xml,${encodeComponent(svg.replace(/ width="\d+" height="\d+"/, ''), 'emoji')}">`;
    if (args.format === 'svg') {
      const name = 'emoji.svg';
      return {
        text: `${codepoints}. The SVG names no picture: each viewer draws the emoji with their own emoji font, so it looks a little different on Apple, Windows and Android.\n\nAs a favicon, put this in your page's <head>:\n${link}\n\n${svg}`,
        data: { svg, faviconLink: link, codepoints, name },
        files: [{ name, type: 'image/svg+xml', bytes: enc(svg) }],
      };
    }
    const graphics = need(platform, 'graphics');
    const surface = graphics.create(size, size);
    const c = surface.context;
    if (fill) {
      c.fillStyle = fill;
      c.beginPath();
      if (args.shape === 'circle') c.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
      else if (args.shape === 'rounded') c.roundRect(0, 0, size, size, size * 0.2);
      else c.rect(0, 0, size, size);
      c.fill();
    }
    c.font = `${Math.round(size * (fill ? 0.7 : 0.88))}px ${EMOJI_FONTS}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(emoji, size / 2, size / 2 + size * 0.04);
    const pixels = rasterOf(surface).data;
    let inked = 0;
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i]! > 0) inked++;
    if (!fill && inked === 0) throw new ToolError('This device has no font that draws this emoji; choose svg instead');
    const name = 'emoji.png';
    return {
      text: `${name}: ${size} x ${size}, drawn with this device's emoji font (${codepoints}). The design follows the font (Apple, Microsoft, Google or another); for the same file everywhere, use svg.`,
      data: { name, width: size, height: size, codepoints },
      files: [{ name, type: 'image/png', bytes: await graphics.encode(surface, 'png') }],
    };
  },
};

// ---------------------------------------------------------------- letter avatar

/** Background colours for avatars, all dark enough for white letters (contrast 4.5:1 or more). */
const AVATAR_COLOURS = ['#b91c1c', '#c2410c', '#a16207', '#4d7c0f', '#15803d', '#0f766e', '#0e7490', '#1d4ed8', '#4338ca', '#6d28d9', '#a21caf', '#be185d'];

const fnv1a = (text: string) => {
  let h = 0x811c9dc5;
  for (const byte of enc(text)) h = Math.imul(h ^ byte, 0x01000193) >>> 0;
  return h;
};

export function initialsOf(name: string, count: number): string {
  // For an email address only the part before @ is a name: j.smith@example.com gives JS.
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(name.trim());
  const words = (email ? name.trim().split('@')[0]! : name.trim()).split(/[\s\-_.]+/).filter((w) => /\p{L}|\p{N}/u.test(w));
  const first = (w: string) => graphemes(w.replace(/^[^\p{L}\p{N}]+/u, ''))[0] ?? '';
  if (words.length === 0) return '';
  // One initial is the first name's; more add the last name's, then middle names' in between.
  const picked = count === 1 ? words.slice(0, 1) : words.length <= count ? words : [...words.slice(0, count - 1), words[words.length - 1]!];
  return picked.map(first).join('').toLocaleUpperCase();
}

export const letterAvatar: Engine = {
  id: 'letter-avatar',
  outputsFiles: true,
  params: {
    name: { type: 'string', required: true, description: 'The person\'s or team\'s name, such as "Ada Lovelace"' },
    letters: { type: 'number', default: 2, description: 'Most initials to show, 1-3 (first name, last name, and a middle one with 3)' },
    size: { type: 'number', default: 256, description: 'Width and height in pixels, 16-2048' },
    shape: { type: 'enum', values: ['circle', 'rounded', 'square'], default: 'circle', description: 'Shape of the avatar' },
    background: { type: 'string', default: 'auto', description: 'Background colour as hex, or "auto" to pick one of 12 colours from the name, so the same name always gets the same colour' },
    color: { type: 'string', default: '#ffffff', description: 'Colour of the letters' },
    format: { type: 'enum', values: ['svg', 'png'], default: 'svg', description: 'svg is tiny and sharp at every size; png is a picture most profile-photo uploads (Google, Slack, GitHub, Gravatar) accept, drawn with this device\'s sans-serif font' },
  },
  async run(args, platform) {
    const name = String(args.name).trim();
    const letters = whole(args.letters, 'letters', 1, 3);
    const size = whole(args.size, 'size', 16, 2048);
    const initials = initialsOf(name, letters);
    if (!initials) throw new ToolError('"name" has no letters or digits to take initials from');
    const auto = String(args.background).trim().toLowerCase() === 'auto';
    const background = auto ? AVATAR_COLOURS[fnv1a(name.toLowerCase()) % AVATAR_COLOURS.length]! : String(args.background).trim();
    const ink = String(args.color).trim();
    for (const [value, label] of [[background, 'background'], [ink, 'color']] as const) {
      if (!/^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(value)) throw new ToolError(`"${label}" must be a hex colour such as #1d4ed8`);
    }
    const shape = args.shape === 'circle' ? '<circle cx="50" cy="50" r="50"' : args.shape === 'rounded' ? '<rect width="100" height="100" rx="16"' : '<rect width="100" height="100"';
    const fontSize = [...initials].length >= 3 ? 34 : [...initials].length === 2 ? 42 : 52;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${size}" height="${size}" role="img" aria-label="${esc(name)}">${shape} fill="${background}"/>`
      + `<text x="50" y="50" text-anchor="middle" dominant-baseline="central" fill="${ink}" font-family="system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif" font-size="${fontSize}" font-weight="600">${esc(initials)}</text></svg>`;
    const stem = `avatar-${initials.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') || 'x'}`;
    const summary = `${initials} on ${background}${auto ? ' (picked from the name)' : ''}, ${size} x ${size}`;
    if (args.format === 'png') {
      // The same drawing on a canvas, in the 100-unit box of the SVG scaled to the size.
      const graphics = need(platform, 'graphics');
      const surface = graphics.create(size, size);
      const c = surface.context;
      const unit = size / 100;
      c.fillStyle = background;
      c.beginPath();
      if (args.shape === 'circle') c.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
      else if (args.shape === 'rounded') c.roundRect(0, 0, size, size, 16 * unit);
      else c.rect(0, 0, size, size);
      c.fill();
      c.fillStyle = ink;
      c.font = `600 ${Math.round(fontSize * unit)}px system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(initials, size / 2, size / 2);
      const fileName = `${stem}.png`;
      return {
        text: `${fileName}: ${summary}, drawn with this device's sans-serif font.`,
        data: { initials, background, color: ink, name: fileName, width: size, height: size },
        files: [{ name: fileName, type: 'image/png', bytes: await graphics.encode(surface, 'png') }],
      };
    }
    const fileName = `${stem}.svg`;
    return {
      text: `${summary}.\n\n${svg}`,
      data: { initials, background, color: ink, svg, name: fileName },
      files: [{ name: fileName, type: 'image/svg+xml', bytes: enc(svg) }],
    };
  },
};

// ---------------------------------------------------------------- identicon

export const identicon: Engine = {
  id: 'identicon',
  outputsFiles: true,
  params: {
    input: { type: 'string', required: true, description: 'Any text, such as a username or email address; the same text always gives the same picture (letter case and spaces count)' },
    grid: { type: 'number', default: 5, description: 'Cells across and down, 4-8' },
    size: { type: 'number', default: 240, description: 'Width and height in pixels, 16-2048' },
    background: { type: 'string', default: '#f0f0f0', description: 'Background colour as hex, or "transparent"' },
  },
  async run(args) {
    const text = String(args.input);
    if (text.trim() === '') throw new ToolError(text === '' ? '"input" is empty' : '"input" has only spaces');
    const grid = whole(args.grid, 'grid', 4, 8);
    const size = whole(args.size, 'size', 16, 2048);
    const back = String(args.background).trim();
    if (back.toLowerCase() !== 'transparent' && !/^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(back)) throw new ToolError('"background" must be a hex colour or "transparent"');
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', enc(text)));
    // Colour from the first two bytes; cells from the bits after them, mirrored left to right.
    const hue = ((hash[0]! << 8) | hash[1]!) % 360;
    const saturation = 45 + (hash[2]! % 30);
    const lightness = 40 + (hash[3]! % 20);
    const colour = `hsl(${hue}, ${saturation}%, ${lightness}%)`;
    const half = Math.ceil(grid / 2);
    const cells: boolean[][] = Array.from({ length: grid }, () => new Array<boolean>(grid).fill(false));
    let bit = 32;
    for (let x = 0; x < half; x++) {
      for (let y = 0; y < grid; y++) {
        const on = ((hash[bit >> 3]! >> (7 - (bit & 7))) & 1) === 1;
        bit++;
        cells[y]![x] = on;
        cells[y]![grid - 1 - x] = on;
      }
    }
    const unit = 100 / (grid + 1); // half a cell of margin on each side
    const rects: string[] = [];
    cells.forEach((row, y) => row.forEach((on, x) => {
      if (on) rects.push(`<rect x="${+(unit / 2 + x * unit).toFixed(3)}" y="${+(unit / 2 + y * unit).toFixed(3)}" width="${+unit.toFixed(3)}" height="${+unit.toFixed(3)}"/>`);
    }));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${size}" height="${size}" shape-rendering="crispEdges">${back.toLowerCase() === 'transparent' ? '' : `<rect width="100" height="100" fill="${back}"/>`}<g fill="${colour}">${rects.join('')}</g></svg>`;
    const pattern = cells.map((row) => row.map((on) => (on ? '#' : '.')).join('')).join('\n');
    return {
      text: `${grid} x ${grid} cells, colour ${colour}, from the SHA-256 of the text${text !== text.trim() ? ' (including its spaces at the start or end, which change the picture)' : ''}.\n\n${pattern}\n\n${svg}`,
      data: { svg, colour, pattern: pattern.split('\n'), filled: rects.length, name: 'identicon.svg' },
      files: [{ name: 'identicon.svg', type: 'image/svg+xml', bytes: enc(svg) }],
    };
  },
};

// ---------------------------------------------------------------- lithophane

export const lithophane: Engine = {
  id: 'lithophane',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['image/*'], description: 'The photo; it is turned to greyscale' },
    width: { type: 'number', default: 100, description: 'Width of the print in millimetres, 10-300; the height follows the photo' },
    minThickness: { type: 'number', default: 0.8, description: 'Thickness of the brightest parts in mm, 0.2-5 (where most light shines through)' },
    maxThickness: { type: 'number', default: 3, description: 'Thickness of the darkest parts in mm, 0.5-10' },
    columns: { type: 'number', default: 200, description: 'Points across the width, 10-600: more gives finer detail and a bigger file (about 0.5 mm apart is plenty for a 0.4 mm nozzle)' },
    invert: { type: 'boolean', default: false, description: 'Make bright parts thick instead: a negative, for front-lit prints' },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const file = args.input as FileData;
    const widthMm = within(args.width, 'width', 10, 300);
    const thin = within(args.minThickness, 'minThickness', 0.2, 5);
    const thick = within(args.maxThickness, 'maxThickness', 0.5, 10);
    if (thick <= thin) throw new ToolError('"maxThickness" must be more than "minThickness"');
    const image = await loadImage(file, graphics);
    const raster = rasterOf(image.surface);
    const nx = Math.min(whole(args.columns, 'columns', 10, 600), raster.width);
    const ny = Math.max(2, Math.round((nx * raster.height) / raster.width));
    if (ny > 1200) throw new ToolError('The photo is too tall and narrow; crop it first');
    const grey = areaResize(greyOf(raster), raster.width, raster.height, nx, ny);
    // The plate keeps the photo's shape; ny is rounded, so the row spacing differs slightly from the column spacing.
    const pitch = widthMm / (nx - 1);
    const heightMm = (widthMm * raster.height) / raster.width;
    const pitchY = heightMm / (ny - 1);
    const round = (v: number) => Math.round(v * 1000) / 1000;
    const positions: number[] = [];
    // Top surface, then the flat bottom; row 0 of the photo is at the far (+y) edge.
    for (const top of [true, false]) {
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const g = grey[j * nx + i]! / 255;
          const z = top ? thin + (thick - thin) * (args.invert ? g : 1 - g) : 0;
          positions.push(round(i * pitch), round((ny - 1 - j) * pitchY), round(z));
        }
      }
    }
    const T = (i: number, j: number) => j * nx + i;
    const B = (i: number, j: number) => nx * ny + j * nx + i;
    const triangles: number[] = [];
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        // Seen from above (+z), counter-clockwise; y runs downwards with j, so the order flips.
        triangles.push(T(i, j), T(i, j + 1), T(i + 1, j), T(i + 1, j), T(i, j + 1), T(i + 1, j + 1));
        triangles.push(B(i, j), B(i + 1, j), B(i, j + 1), B(i + 1, j), B(i + 1, j + 1), B(i, j + 1));
      }
    }
    const wall = (a: number, b: number, c: number, d: number) => triangles.push(a, c, b, b, c, d);
    for (let i = 0; i < nx - 1; i++) {
      wall(T(i + 1, 0), T(i, 0), B(i + 1, 0), B(i, 0)); // far edge, facing +y
      wall(T(i, ny - 1), T(i + 1, ny - 1), B(i, ny - 1), B(i + 1, ny - 1)); // near edge, facing -y
    }
    for (let j = 0; j < ny - 1; j++) {
      wall(T(0, j), T(0, j + 1), B(0, j), B(0, j + 1)); // left edge, facing -x
      wall(T(nx - 1, j + 1), T(nx - 1, j), B(nx - 1, j + 1), B(nx - 1, j)); // right edge, facing +x
    }
    const name = `${stemOf(file.name)}-lithophane.stl`;
    const bytes = writeStl({ positions, triangles, name });
    const count = triangles.length / 3;
    return {
      text: `${name}: ${round(widthMm)} x ${round(heightMm)} mm, ${thin} to ${thick} mm thick, ${nx} x ${ny} points, ${count} triangles, ${bytes.length} bytes, closed and ready to slice.\n`
        + 'Print it standing upright in white PLA at 100% infill with a small layer height, and hold it up to a light.',
      data: { name, widthMm: round(widthMm), heightMm: round(heightMm), columns: nx, rows: ny, triangles: count, bytes: bytes.length, minThickness: thin, maxThickness: thick, invert: args.invert === true },
      files: [{ name, type: 'model/stl', bytes }],
    };
  },
};
