// Readers and writers for image formats that browsers and canvas libraries do
// not handle: TGA, Netpbm (PBM, PGM, PPM, PAM), ICO and CUR, DDS textures,
// and writers for BMP. Everything works on straight-alpha RGBA rasters.
import { MAX_SURFACE_PIXELS } from '../../platform.ts';
import { ToolError } from '../../registry.ts';
import { newRaster, type Raster } from './pixels.ts';
import { charCodes } from '../extremes.ts';

const fail = (what: string, why: string): never => { throw new ToolError(`This ${what} file cannot be read: ${why}`); };

/** A decoded image, a plain-words description of how it was stored, and the same facts as fields. */
export interface Decoded { raster: Raster; summary: string; details: Record<string, unknown> }

// ------------------------------------------------------------------- TGA

const TGA_TYPES = new Set([1, 2, 3, 9, 10, 11]);
const TGA_FOOTER = 'TRUEVISION-XFILE.\0';

/** A TGA header that makes sense (TGA has no signature at the start; version 2 files have one at the end). */
export function looksLikeTga(bytes: Uint8Array): boolean {
  if (bytes.length < 18) return false;
  const footer = bytes.length >= 26 && String.fromCharCode(...bytes.subarray(bytes.length - 18)) === TGA_FOOTER;
  const [mapType, type, depth] = [bytes[1]!, bytes[2]!, bytes[16]!];
  const width = bytes[12]! | (bytes[13]! << 8);
  const height = bytes[14]! | (bytes[15]! << 8);
  const plausible = mapType <= 1 && TGA_TYPES.has(type) && [8, 15, 16, 24, 32].includes(depth) && width > 0 && height > 0;
  return plausible && (footer || ((type === 1 || type === 9) === (mapType === 1)));
}

/** Decode a TGA: colour-mapped, true-colour or greyscale, raw or run-length encoded, any origin corner. */
export function decodeTga(bytes: Uint8Array): Decoded {
  if (!looksLikeTga(bytes)) fail('TGA', 'its header does not describe a TGA image');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const idLength = bytes[0]!;
  const mapType = bytes[1]!;
  const type = bytes[2]!;
  const mapFirst = view.getUint16(3, true);
  const mapLength = view.getUint16(5, true);
  const mapDepth = bytes[7]!;
  const width = view.getUint16(12, true);
  const height = view.getUint16(14, true);
  const depth = bytes[16]!;
  const descriptor = bytes[17]!;
  const alphaBits = descriptor & 0x0f;
  const rightToLeft = (descriptor & 0x10) !== 0;
  const topDown = (descriptor & 0x20) !== 0;
  let at = 18 + idLength;

  /** One pixel of `bits` bits at `p` as RGBA. */
  const color = (src: Uint8Array, p: number, bits: number, out: number[]) => {
    if (bits === 8) { out[0] = out[1] = out[2] = src[p]!; out[3] = 255; return; }
    if (bits === 15 || bits === 16) {
      const v = src[p]! | (src[p + 1]! << 8);
      const five = (n: number) => (n << 3) | (n >> 2);
      out[0] = five((v >> 10) & 31); out[1] = five((v >> 5) & 31); out[2] = five(v & 31);
      out[3] = bits === 16 && alphaBits > 0 ? (v & 0x8000 ? 255 : 0) : 255;
      return;
    }
    out[0] = src[p + 2]!; out[1] = src[p + 1]!; out[2] = src[p]!;
    out[3] = bits === 32 ? src[p + 3]! : 255;
  };

  let palette: number[][] = [];
  if (mapType === 1) {
    const entry = Math.ceil(mapDepth / 8);
    if (at + mapLength * entry > bytes.length) fail('TGA', 'its colour map runs past the end of the file');
    palette = Array.from({ length: mapFirst + mapLength }, () => [0, 0, 0, 255]);
    for (let n = 0; n < mapLength; n++) { const px = [0, 0, 0, 0]; color(bytes, at + n * entry, mapDepth, px); palette[mapFirst + n] = px; }
    at += mapLength * entry;
  }
  const size = Math.ceil(depth / 8);
  const count = width * height;
  if (count > MAX_SURFACE_PIXELS) fail('TGA', `it claims ${width} x ${height} pixels, over the ${MAX_SURFACE_PIXELS / 1e6} megapixel limit`);
  const pixels = new Uint8Array(count * size);
  if (type >= 9) {
    let n = 0;
    while (n < count) {
      if (at >= bytes.length) fail('TGA', 'its run-length data ends early');
      const head = bytes[at++]!;
      const length = (head & 0x7f) + 1;
      if (n + length > count) fail('TGA', 'a run-length packet runs past the last pixel');
      if (head & 0x80) {
        const one = bytes.subarray(at, at + size);
        for (let k = 0; k < length; k++) pixels.set(one, (n + k) * size);
        at += size;
      } else {
        pixels.set(bytes.subarray(at, at + length * size), n * size);
        at += length * size;
      }
      n += length;
    }
  } else {
    if (at + count * size > bytes.length) fail('TGA', 'its pixel data ends early');
    pixels.set(bytes.subarray(at, at + count * size));
  }
  const raster = newRaster(width, height);
  const px = [0, 0, 0, 255];
  let anyAlpha = false;
  for (let n = 0; n < count; n++) {
    const row = Math.floor(n / width);
    const col = n % width;
    const y = topDown ? row : height - 1 - row;
    const x = rightToLeft ? width - 1 - col : col;
    if (type === 1 || type === 9) {
      const index = size === 2 ? pixels[n * 2]! | (pixels[n * 2 + 1]! << 8) : pixels[n]!;
      const entry = palette[index] ?? [0, 0, 0, 255];
      raster.data.set(entry, (y * width + x) * 4);
    } else {
      color(pixels, n * size, depth, px);
      raster.data.set(px, (y * width + x) * 4);
    }
    if (raster.data[(y * width + x) * 4 + 3] !== 255) anyAlpha = true;
  }
  // Many 32-bit files leave the alpha byte at 0 and say so by declaring no alpha bits: show them opaque.
  if (depth === 32 && anyAlpha) {
    let allZero = true;
    for (let i = 3; i < raster.data.length; i += 4) if (raster.data[i] !== 0) { allZero = false; break; }
    if (allZero || alphaBits === 0) for (let i = 3; i < raster.data.length; i += 4) raster.data[i] = 255;
  }
  const kind = type === 1 || type === 9 ? 'colour-mapped' : type === 3 || type === 11 ? 'greyscale' : 'true colour';
  let alpha = false;
  for (let i = 3; i < raster.data.length; i += 4) if (raster.data[i] !== 255) { alpha = true; break; }
  const summary = `${depth}-bit ${kind}${alpha ? ' with alpha' : ''}, ${type >= 9 ? 'run-length encoded' : 'uncompressed'}, stored ${topDown ? 'top-down' : 'bottom-up'}${rightToLeft ? ', right to left' : ''}`;
  return { raster, summary, details: { type: kind, rle: type >= 9, bitsPerPixel: depth, origin: `${topDown ? 'top' : 'bottom'}-${rightToLeft ? 'right' : 'left'}` } };
}

/** Encode a 32-bit BGRA TGA (version 2, top-left origin), optionally run-length encoded. */
export function encodeTga(raster: Raster, rle: boolean): Uint8Array {
  const { data, width, height } = raster;
  if (width > 65535 || height > 65535) throw new ToolError('TGA images can be at most 65535 pixels on a side');
  const body: number[] = [];
  const pixel = (n: number) => [data[n * 4 + 2]!, data[n * 4 + 1]!, data[n * 4]!, data[n * 4 + 3]!];
  const same = (a: number, b: number) => data[a * 4] === data[b * 4] && data[a * 4 + 1] === data[b * 4 + 1] && data[a * 4 + 2] === data[b * 4 + 2] && data[a * 4 + 3] === data[b * 4 + 3];
  const count = width * height;
  if (!rle) for (let n = 0; n < count; n++) body.push(...pixel(n));
  else {
    // Packets never cross a row, as the specification recommends.
    for (let y = 0; y < height; y++) {
      let x = 0;
      while (x < width) {
        const n = y * width + x;
        let run = 1;
        while (x + run < width && run < 128 && same(n, n + run)) run++;
        if (run > 1) { body.push(0x80 | (run - 1), ...pixel(n)); x += run; continue; }
        let raw = 1;
        while (x + raw < width && raw < 128 && !(x + raw + 1 < width && same(n + raw, n + raw + 1))) raw++;
        body.push(raw - 1);
        for (let k = 0; k < raw; k++) body.push(...pixel(n + k));
        x += raw;
      }
    }
  }
  const header = new Uint8Array(18);
  const view = new DataView(header.buffer);
  header[2] = rle ? 10 : 2;
  view.setUint16(12, width, true);
  view.setUint16(14, height, true);
  header[16] = 32;
  header[17] = 0x28; // 8 alpha bits, top-left origin
  const footer = new Uint8Array(26);
  footer.set(Array.from(TGA_FOOTER, (ch) => ch.charCodeAt(0)), 8);
  const out = new Uint8Array(18 + body.length + 26);
  out.set(header);
  out.set(body, 18);
  out.set(footer, 18 + body.length);
  return out;
}

// ------------------------------------------------------------------- BMP

/** Encode a BMP: 24-bit when every pixel is opaque, otherwise 32-bit with an alpha mask (BITMAPV4HEADER). */
export function encodeBmp(raster: Raster, mode: 'auto' | '24' | '32'): { bytes: Uint8Array; bits: number; flattened: boolean } {
  const { data, width, height } = raster;
  let opaque = true;
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) { opaque = false; break; }
  const bits = mode === '24' || (mode === 'auto' && opaque) ? 24 : 32;
  const flattened = bits === 24 && !opaque;
  const headerSize = bits === 24 ? 40 : 108;
  const stride = bits === 24 ? Math.ceil((width * 3) / 4) * 4 : width * 4;
  const offset = 14 + headerSize;
  const out = new Uint8Array(offset + stride * height);
  const view = new DataView(out.buffer);
  out[0] = 0x42; out[1] = 0x4d;
  view.setUint32(2, out.length, true);
  view.setUint32(10, offset, true);
  view.setUint32(14, headerSize, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true); // positive: rows bottom to top, the form every reader accepts
  view.setUint16(26, 1, true);
  view.setUint16(28, bits, true);
  view.setUint32(30, bits === 32 ? 3 : 0, true); // BI_BITFIELDS for the 32-bit form
  view.setUint32(34, stride * height, true);
  view.setInt32(38, 2835, true); // 72 DPI
  view.setInt32(42, 2835, true);
  if (bits === 32) {
    view.setUint32(54, 0x00ff0000, true);
    view.setUint32(58, 0x0000ff00, true);
    view.setUint32(62, 0x000000ff, true);
    view.setUint32(66, 0xff000000, true);
    view.setUint32(70, 0x73524742, true); // 'sRGB'
  }
  for (let y = 0; y < height; y++) {
    const row = offset + (height - 1 - y) * stride;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const o = row + x * (bits / 8);
      if (bits === 32) { out[o] = data[i + 2]!; out[o + 1] = data[i + 1]!; out[o + 2] = data[i]!; out[o + 3] = data[i + 3]!; }
      else {
        // 24-bit has no alpha: transparent pixels are placed on white, as image-to-jpg does.
        const a = data[i + 3]! / 255;
        const on = (v: number) => Math.round(v * a + 255 * (1 - a));
        out[o] = on(data[i + 2]!); out[o + 1] = on(data[i + 1]!); out[o + 2] = on(data[i]!);
      }
    }
  }
  return { bytes: out, bits, flattened };
}

/** Decode a DIB (a BMP without its 14-byte file header), as stored inside ICO files, with its AND mask. */
function decodeIcoDib(bytes: Uint8Array): Raster {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 40) fail('ICO', 'an icon image is too short');
  const headerSize = view.getUint32(0, true);
  const width = view.getInt32(4, true);
  const fullHeight = view.getInt32(8, true);
  const bits = view.getUint16(14, true);
  const compression = view.getUint32(16, true);
  if (compression !== 0 && compression !== 3) fail('ICO', `an icon image uses BMP compression ${compression}`);
  const height = Math.abs(fullHeight) / 2;
  if (!(width > 0) || !(height > 0) || !Number.isInteger(height)) fail('ICO', 'an icon image has an impossible size');
  let colors = view.getUint32(32, true);
  if (bits <= 8 && colors === 0) colors = 1 << bits;
  const paletteAt = headerSize + (compression === 3 ? 12 : 0);
  const palette: number[][] = [];
  for (let n = 0; n < (bits <= 8 ? colors : 0); n++) { const p = paletteAt + n * 4; palette.push([bytes[p + 2]!, bytes[p + 1]!, bytes[p]!, 255]); }
  const pixelsAt = paletteAt + (bits <= 8 ? colors * 4 : 0);
  const stride = Math.ceil((width * bits) / 32) * 4;
  const maskAt = pixelsAt + stride * height;
  const maskStride = Math.ceil(width / 32) * 4;
  const raster = newRaster(width, height);
  let anyAlpha = false;
  for (let row = 0; row < height; row++) {
    const y = height - 1 - row; // stored bottom to top
    const base = pixelsAt + row * stride;
    for (let x = 0; x < width; x++) {
      let px: number[];
      if (bits === 32) { const p = base + x * 4; px = [bytes[p + 2]!, bytes[p + 1]!, bytes[p]!, bytes[p + 3]!]; if (px[3]) anyAlpha = true; }
      else if (bits === 24) { const p = base + x * 3; px = [bytes[p + 2]!, bytes[p + 1]!, bytes[p]!, 255]; }
      else if (bits === 16) { const v = bytes[base + x * 2]! | (bytes[base + x * 2 + 1]! << 8); const five = (n: number) => (n << 3) | (n >> 2); px = [five((v >> 10) & 31), five((v >> 5) & 31), five(v & 31), 255]; }
      else {
        const bit = x * bits;
        const byte = bytes[base + (bit >> 3)] ?? 0;
        const index = (byte >> (8 - bits - (bit & 7))) & ((1 << bits) - 1);
        px = [...(palette[index] ?? [0, 0, 0, 255])];
      }
      raster.data.set(px, (y * width + x) * 4);
    }
  }
  // Without real alpha, the AND mask marks transparent pixels with a 1 bit.
  if (!(bits === 32 && anyAlpha) && maskAt + maskStride * height <= bytes.length) {
    for (let row = 0; row < height; row++) {
      const y = height - 1 - row;
      for (let x = 0; x < width; x++) {
        if ((bytes[maskAt + row * maskStride + (x >> 3)]! >> (7 - (x & 7))) & 1) raster.data[(y * width + x) * 4 + 3] = 0;
      }
    }
  }
  return raster;
}

// ------------------------------------------------------------------- ICO

export interface IcoEntry { index: number; width: number; height: number; bits: number; format: 'png' | 'bmp'; data: Uint8Array; hotspot?: { x: number; y: number } }

/** List the images of an ICO or CUR file. */
export function readIco(bytes: Uint8Array): { kind: 'ico' | 'cur'; entries: IcoEntry[] } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 6 || view.getUint16(0, true) !== 0 || ![1, 2].includes(view.getUint16(2, true))) throw new ToolError('This file is not an icon or cursor (.ico or .cur): it does not start with an icon header.');
  const kind = view.getUint16(2, true) === 2 ? 'cur' : 'ico';
  const label = kind === 'cur' ? 'CUR' : 'ICO';
  const count = view.getUint16(4, true);
  if (count === 0) fail(label, 'it holds no images');
  const entries: IcoEntry[] = [];
  for (let n = 0; n < count; n++) {
    const e = 6 + n * 16;
    if (e + 16 > bytes.length) fail(label, 'its directory runs past the end of the file');
    const size = view.getUint32(e + 8, true);
    const offset = view.getUint32(e + 12, true);
    if (offset + size > bytes.length) fail(label, `image ${n + 1} runs past the end of the file`);
    const data = bytes.subarray(offset, offset + size);
    const png = data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47;
    let width = bytes[e] || 256;
    let height = bytes[e + 1] || 256;
    let bits = kind === 'ico' ? view.getUint16(e + 6, true) : 0;
    if (png && data.length >= 26) { width = (data[16]! << 24 | data[17]! << 16 | data[18]! << 8 | data[19]!) >>> 0; height = (data[20]! << 24 | data[21]! << 16 | data[22]! << 8 | data[23]!) >>> 0; }
    else if (!png && data.length >= 16) { width = new DataView(data.buffer, data.byteOffset).getInt32(4, true); height = Math.abs(new DataView(data.buffer, data.byteOffset).getInt32(8, true)) / 2; bits = new DataView(data.buffer, data.byteOffset).getUint16(14, true); }
    entries.push({ index: n + 1, width, height, bits, format: png ? 'png' : 'bmp', data, ...(kind === 'cur' ? { hotspot: { x: view.getUint16(e + 4, true), y: view.getUint16(e + 6, true) } } : {}) });
  }
  return { kind, entries };
}

export const decodeIcoBitmap = decodeIcoDib;

// ---------------------------------------------------------------- Netpbm

/** Decode PBM, PGM or PPM (plain or raw, P1-P6) or PAM (P7), scaling samples to 8 bits. */
export function decodeNetpbm(bytes: Uint8Array): Decoded {
  if (bytes[0] !== 0x50 || !(bytes[1]! >= 0x31 && bytes[1]! <= 0x37)) fail('Netpbm', 'it does not start with P1 to P7');
  const magic = bytes[1]! - 0x30;
  let at = 2;
  const isSpace = (c: number) => c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d || c === 0x0b || c === 0x0c;
  /** The next whitespace-separated token, skipping # comments. */
  const token = (): string => {
    for (;;) {
      while (at < bytes.length && isSpace(bytes[at]!)) at++;
      if (bytes[at] === 0x23) { while (at < bytes.length && bytes[at] !== 0x0a && bytes[at] !== 0x0d) at++; continue; }
      break;
    }
    const start = at;
    while (at < bytes.length && !isSpace(bytes[at]!) && bytes[at] !== 0x23) at++;
    if (start === at) fail('Netpbm', 'its header ends early');
    return charCodes(bytes.subarray(start, at));
  };
  const number = (what: string) => { const value = Number(token()); if (!Number.isInteger(value) || value < 0) fail('Netpbm', `its ${what} is not a whole number`); return value; };
  let width: number;
  let height: number;
  let depth: number;
  let maxval = 1;
  let tupleType = '';
  if (magic === 7) {
    const fields: Record<string, string> = {};
    for (;;) {
      while (at < bytes.length && bytes[at] !== 0x0a) at++;
      at++;
      const end = bytes.indexOf(0x0a, at);
      const line = charCodes(bytes.subarray(at, end === -1 ? bytes.length : end)).trim();
      if (line === 'ENDHDR') { at = end + 1; break; }
      if (end === -1) fail('PAM', 'its header has no ENDHDR line');
      if (line && !line.startsWith('#')) { const [key, ...rest] = line.split(/\s+/); fields[key!] = fields[key!] ? `${fields[key!]} ${rest.join(' ')}` : rest.join(' '); }
      at = end;
    }
    [width, height, depth, maxval] = ['WIDTH', 'HEIGHT', 'DEPTH', 'MAXVAL'].map((key) => Number(fields[key])) as [number, number, number, number];
    tupleType = fields.TUPLTYPE ?? '';
    if (![width, height, depth, maxval].every((v) => Number.isInteger(v) && v > 0) || depth > 4) fail('PAM', 'WIDTH, HEIGHT, DEPTH (1-4) and MAXVAL must be positive whole numbers');
  } else {
    width = number('width');
    height = number('height');
    if (magic !== 1 && magic !== 4) maxval = number('maximum value');
    depth = magic === 3 || magic === 6 ? 3 : 1;
    if (magic >= 4) at++; // exactly one whitespace byte before raw data
  }
  if (!(width > 0 && height > 0)) fail('Netpbm', 'its width or height is 0');
  if (maxval < 1 || maxval > 65535) fail('Netpbm', `its maximum value ${maxval} is outside 1-65535`);
  const raster = newRaster(width, height);
  const count = width * height;
  const samples = new Uint16Array(count * depth);
  if (magic === 1 || magic === 2 || magic === 3) {
    for (let n = 0; n < samples.length; n++) {
      if (magic === 1) {
        // Plain PBM digits may be written without spaces between them.
        while (at < bytes.length && (isSpace(bytes[at]!) || bytes[at] === 0x23)) { if (bytes[at] === 0x23) while (at < bytes.length && bytes[at] !== 0x0a) at++; else at++; }
        if (at >= bytes.length) fail('PBM', 'its pixel data ends early');
        samples[n] = bytes[at++] === 0x31 ? 1 : 0;
      } else samples[n] = number('sample');
    }
  } else if (magic === 4) {
    const stride = Math.ceil(width / 8);
    if (at + stride * height > bytes.length) fail('PBM', 'its pixel data ends early');
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) samples[y * width + x] = (bytes[at + y * stride + (x >> 3)]! >> (7 - (x & 7))) & 1;
  } else {
    const wide = maxval > 255;
    if (at + samples.length * (wide ? 2 : 1) > bytes.length) fail('Netpbm', 'its pixel data ends early');
    for (let n = 0; n < samples.length; n++) samples[n] = wide ? (bytes[at + n * 2]! << 8) | bytes[at + n * 2 + 1]! : bytes[at + n]!;
  }
  const scale = (v: number) => Math.round((Math.min(v, maxval) * 255) / maxval);
  for (let n = 0; n < count; n++) {
    let px: number[];
    if (magic === 1 || magic === 4) { const v = samples[n] ? 0 : 255; px = [v, v, v, 255]; } // 1 is black in PBM
    else if (depth === 1) { const v = scale(samples[n]!); px = [v, v, v, 255]; }
    else if (depth === 2) { const v = scale(samples[n * 2]!); px = [v, v, v, scale(samples[n * 2 + 1]!)]; }
    else if (depth === 3) px = [scale(samples[n * 3]!), scale(samples[n * 3 + 1]!), scale(samples[n * 3 + 2]!), 255];
    else px = [scale(samples[n * 4]!), scale(samples[n * 4 + 1]!), scale(samples[n * 4 + 2]!), scale(samples[n * 4 + 3]!)];
    raster.data.set(px, n * 4);
  }
  const names = ['', 'PBM (plain)', 'PGM (plain)', 'PPM (plain)', 'PBM', 'PGM', 'PPM', 'PAM'];
  const colours = magic === 1 || magic === 4 ? 'black and white' : ['', 'greyscale', 'greyscale with alpha', 'colour', 'colour with alpha'][depth];
  const sampleSize = magic === 1 || magic === 4 ? '' : maxval === 255 ? ', 8 bits per sample' : maxval === 65535 ? ', 16 bits per sample' : `, sample values up to ${maxval}`;
  const summary = `${names[magic]}, ${colours}${sampleSize}`;
  return { raster, summary, details: { format: names[magic], maxval, channels: depth, ...(tupleType ? { tupleType } : {}) } };
}

// ------------------------------------------------------------------- DDS

const rgb565 = (v: number): [number, number, number] => {
  const r = (v >> 11) & 31;
  const g = (v >> 5) & 63;
  const b = v & 31;
  return [(r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2)];
};

/** The four colours of a BC1 block; `punchThrough` allows the transparent third mode. */
function bc1Colors(block: Uint8Array, at: number, punchThrough: boolean): number[][] {
  const c0 = block[at]! | (block[at + 1]! << 8);
  const c1 = block[at + 2]! | (block[at + 3]! << 8);
  const a = rgb565(c0);
  const b = rgb565(c1);
  const mix = (p: number, q: number, d: number) => a.map((v, i) => Math.round((v * p + b[i]! * q) / d));
  if (c0 > c1 || !punchThrough) return [[...a, 255], [...b, 255], [...mix(2, 1, 3), 255], [...mix(1, 2, 3), 255]];
  return [[...a, 255], [...b, 255], [...mix(1, 1, 2), 255], [0, 0, 0, 0]];
}

/** The eight values of a BC3 alpha (or BC4/BC5 channel) block. */
function bc4Values(block: Uint8Array, at: number): number[] {
  const a0 = block[at]!;
  const a1 = block[at + 1]!;
  if (a0 > a1) return [a0, a1, ...[1, 2, 3, 4, 5, 6].map((i) => Math.round(((7 - i) * a0 + i * a1) / 7))];
  return [a0, a1, ...[1, 2, 3, 4].map((i) => Math.round(((5 - i) * a0 + i * a1) / 5)), 0, 255];
}

/** The 3-bit index of texel `n` (0-15) in a BC4 block's 48 index bits. */
const bc4Index = (block: Uint8Array, at: number, n: number): number => {
  const bit = n * 3;
  const byte = at + 2 + (bit >> 3);
  const word = block[byte]! | ((block[byte + 1] ?? 0) << 8);
  return (word >> (bit & 7)) & 7;
};

type BlockFormat = 'BC1' | 'BC2' | 'BC3' | 'BC4' | 'BC5';
const BLOCK_BYTES: Record<BlockFormat, number> = { BC1: 8, BC2: 16, BC3: 16, BC4: 8, BC5: 16 };

function decodeBlocks(data: Uint8Array, width: number, height: number, format: BlockFormat): Raster {
  const raster = newRaster(width, height);
  const across = Math.ceil(width / 4);
  const down = Math.ceil(height / 4);
  const size = BLOCK_BYTES[format];
  if (data.length < across * down * size) fail('DDS', 'its pixel data ends early');
  for (let by = 0; by < down; by++) {
    for (let bx = 0; bx < across; bx++) {
      const at = (by * across + bx) * size;
      const texel: number[][] = [];
      if (format === 'BC4' || format === 'BC5') {
        const red = bc4Values(data, at);
        const green = format === 'BC5' ? bc4Values(data, at + 8) : undefined;
        for (let n = 0; n < 16; n++) {
          const r = red[bc4Index(data, at, n)]!;
          if (!green) { texel.push([r, r, r, 255]); continue; }
          const g = green[bc4Index(data, at + 8, n)]!;
          // BC5 usually holds a normal map's X and Y; Z is rebuilt so the result looks like a normal map.
          const nx = r / 127.5 - 1;
          const ny = g / 127.5 - 1;
          const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
          texel.push([r, g, Math.round((nz + 1) * 127.5), 255]);
        }
      } else {
        const colorAt = format === 'BC1' ? at : at + 8;
        const colors = bc1Colors(data, colorAt, format === 'BC1');
        const bits = (data[colorAt + 4]! | (data[colorAt + 5]! << 8) | (data[colorAt + 6]! << 16) | (data[colorAt + 7]! << 24)) >>> 0;
        const alpha = format === 'BC3' ? bc4Values(data, at) : undefined;
        for (let n = 0; n < 16; n++) {
          const px = [...colors[(bits >>> (n * 2)) & 3]!];
          if (format === 'BC2') { const nibble = (data[at + (n >> 1)]! >> ((n & 1) * 4)) & 15; px[3] = nibble * 17; }
          else if (alpha) px[3] = alpha[bc4Index(data, at, n)]!;
          texel.push(px);
        }
      }
      for (let n = 0; n < 16; n++) {
        const x = bx * 4 + (n & 3);
        const y = by * 4 + (n >> 2);
        if (x < width && y < height) raster.data.set(texel[n]!, (y * width + x) * 4);
      }
    }
  }
  return raster;
}

/** Uncompressed pixels described by bit masks. */
function decodeMasked(data: Uint8Array, width: number, height: number, bits: number, masks: [number, number, number, number], luminance: boolean): Raster {
  const bytesPer = bits / 8;
  if (![1, 2, 3, 4].includes(bytesPer)) fail('DDS', `${bits}-bit uncompressed pixels are not supported`);
  // Rows are tightly packed (pitches are rounded up to whole bytes, which for these sizes is the same).
  if (data.length < width * height * bytesPer) fail('DDS', 'its pixel data ends early');
  const channel = (value: number, mask: number) => {
    if (!mask) return undefined;
    let shift = 0;
    while (((mask >>> shift) & 1) === 0) shift++;
    const max = mask >>> shift;
    return Math.round((((value & mask) >>> shift) * 255) / max);
  };
  const raster = newRaster(width, height);
  for (let n = 0; n < width * height; n++) {
    let v = 0;
    for (let k = 0; k < bytesPer; k++) v |= data[n * bytesPer + k]! << (8 * k);
    v >>>= 0;
    const r = channel(v, masks[0]) ?? 0;
    const g = luminance ? r : channel(v, masks[1]) ?? 0;
    const b = luminance ? r : channel(v, masks[2]) ?? 0;
    raster.data.set([r, g, b, channel(v, masks[3]) ?? 255], n * 4);
  }
  return raster;
}

const DXGI: Record<number, { format: BlockFormat | 'RGBA8' | 'BGRA8' | 'BGRX8'; name: string }> = {
  28: { format: 'RGBA8', name: 'R8G8B8A8_UNORM' }, 29: { format: 'RGBA8', name: 'R8G8B8A8_UNORM_SRGB' },
  71: { format: 'BC1', name: 'BC1_UNORM' }, 72: { format: 'BC1', name: 'BC1_UNORM_SRGB' },
  74: { format: 'BC2', name: 'BC2_UNORM' }, 75: { format: 'BC2', name: 'BC2_UNORM_SRGB' },
  77: { format: 'BC3', name: 'BC3_UNORM' }, 78: { format: 'BC3', name: 'BC3_UNORM_SRGB' },
  80: { format: 'BC4', name: 'BC4_UNORM' }, 83: { format: 'BC5', name: 'BC5_UNORM' },
  87: { format: 'BGRA8', name: 'B8G8R8A8_UNORM' }, 88: { format: 'BGRX8', name: 'B8G8R8X8_UNORM' }, 91: { format: 'BGRA8', name: 'B8G8R8A8_UNORM_SRGB' },
  // TYPELESS formats leave the reading to the program; tools that write them (texconv, game engines) mean UNORM.
  27: { format: 'RGBA8', name: 'R8G8B8A8_TYPELESS' }, 70: { format: 'BC1', name: 'BC1_TYPELESS' }, 73: { format: 'BC2', name: 'BC2_TYPELESS' },
  76: { format: 'BC3', name: 'BC3_TYPELESS' }, 79: { format: 'BC4', name: 'BC4_TYPELESS' }, 82: { format: 'BC5', name: 'BC5_TYPELESS' },
  90: { format: 'BGRA8', name: 'B8G8R8A8_TYPELESS' }, 92: { format: 'BGRX8', name: 'B8G8R8X8_TYPELESS' },
};

/** Decode the first (largest) image of a DDS texture. */
export function decodeDds(bytes: Uint8Array): Decoded {
  if (String.fromCharCode(...bytes.subarray(0, 4)) !== 'DDS ') fail('DDS', 'it does not start with "DDS "');
  if (bytes.length < 128) fail('DDS', 'its header is cut short');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const height = view.getUint32(12, true);
  const width = view.getUint32(16, true);
  const mipmaps = Math.max(1, view.getUint32(28, true));
  const pfFlags = view.getUint32(80, true);
  const fourCC = String.fromCharCode(...bytes.subarray(84, 88));
  const bits = view.getUint32(88, true);
  const masks: [number, number, number, number] = [view.getUint32(92, true), view.getUint32(96, true), view.getUint32(100, true), view.getUint32(104, true)];
  const caps2 = view.getUint32(112, true);
  if (!(width > 0 && height > 0)) fail('DDS', 'its width or height is 0');
  let at = 128;
  let format: string;
  let raster: Raster;
  const legacy: Record<string, BlockFormat> = { DXT1: 'BC1', DXT2: 'BC2', DXT3: 'BC2', DXT4: 'BC3', DXT5: 'BC3', ATI1: 'BC4', BC4U: 'BC4', ATI2: 'BC5', BC5U: 'BC5' };
  if (pfFlags & 0x4) {
    if (fourCC === 'DX10') {
      const dxgi = view.getUint32(128, true);
      at = 148;
      const known = DXGI[dxgi];
      if (!known) fail('DDS', `its DXGI format ${dxgi}${dxgi === 98 || dxgi === 99 ? ' (BC7)' : dxgi === 95 || dxgi === 96 ? ' (BC6H, HDR)' : ''} is not supported; BC1 to BC5 and 8-bit RGBA are`);
      format = known!.name;
      const data = bytes.subarray(at);
      if (known!.format === 'RGBA8') raster = decodeMasked(data, width, height, 32, [0xff, 0xff00, 0xff0000, 0xff000000], false);
      else if (known!.format === 'BGRA8' || known!.format === 'BGRX8') raster = decodeMasked(data, width, height, 32, [0xff0000, 0xff00, 0xff, known!.format === 'BGRA8' ? 0xff000000 : 0], false);
      else raster = decodeBlocks(data, width, height, known!.format);
    } else {
      const block = legacy[fourCC];
      if (!block) fail('DDS', `its compression "${fourCC.replace(/\0/g, '')}" is not supported; DXT1 to DXT5, ATI1 and ATI2 are`);
      format = `${fourCC} (${block})`;
      raster = decodeBlocks(bytes.subarray(at), width, height, block!);
    }
  } else if (pfFlags & 0x40 || pfFlags & 0x20000 || pfFlags & 0x2) {
    const luminance = (pfFlags & 0x20000) !== 0;
    const alphaOnly = (pfFlags & 0x2) !== 0 && !(pfFlags & 0x40) && !luminance;
    const useAlpha = (pfFlags & 0x1) !== 0 || alphaOnly;
    format = `uncompressed ${bits}-bit ${luminance ? 'luminance' : alphaOnly ? 'alpha' : 'RGB'}${useAlpha && !alphaOnly ? ' with alpha' : ''}`;
    raster = alphaOnly
      ? decodeMasked(bytes.subarray(at), width, height, bits, [0, 0, 0, masks[3]], false)
      : decodeMasked(bytes.subarray(at), width, height, bits, [masks[0], masks[1], masks[2], useAlpha ? masks[3] : 0], luminance);
  } else {
    return fail('DDS', 'its pixel format flags name no known layout');
  }
  const cubemap = (caps2 & 0x200) !== 0;
  const levels = mipmaps > 1 ? `${mipmaps} mipmap levels; only the full-size image was converted` : 'no mipmaps';
  const summary = `${format!}, ${levels}${cubemap ? '; a cube map, of which only the first face was converted' : ''}`;
  return { raster: raster!, summary, details: { format: format!, mipmaps, cubemap, ...(cubemap ? { note: 'only the first face is shown' } : {}) } };
}
