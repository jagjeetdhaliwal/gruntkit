// A small OpenEXR reader for the common case: scan-line images with R, G, B (and A) channels, stored
// uncompressed or with RLE, ZIPS or ZIP compression, as half, float or uint samples. It keeps the
// samples as floats until they are converted to sRGB, so dark tones keep their 8-bit levels (an 8-bit
// decoder rounds linear 0.001 to 0 before the transfer function, which should give 3). Anything else
// (tiled or deep files, PIZ, PXR24, B44 and DWA compression, luminance-chroma images) returns
// undefined and is left to ImageMagick.
import { unzlibSync } from 'fflate';
import { checkSize } from './io.ts';

interface Channel { name: string; type: number; xSampling: number; ySampling: number }

const SAMPLE_BYTES = [4, 2, 4]; // uint (not read here: it holds ids, not light), half, float
const LINES_PER_BLOCK: Record<number, number> = { 0: 1, 1: 1, 2: 1, 3: 16 };

function half(bits: number): number {
  const exponent = (bits >> 10) & 0x1f;
  const fraction = bits & 0x3ff;
  const sign = bits & 0x8000 ? -1 : 1;
  if (exponent === 0) return sign * fraction * 2 ** -24;
  if (exponent === 31) return fraction ? Number.NaN : sign * Number.POSITIVE_INFINITY;
  return sign * (1 + fraction / 1024) * 2 ** (exponent - 15);
}

/** Linear light 0-1 to an 8-bit sRGB level (IEC 61966-2-1); NaN and negatives are black, over 1 white. */
export function linearToSrgb8(value: number): number {
  if (!(value > 0)) return 0;
  if (value >= 1) return 255;
  return Math.round(255 * (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055));
}

/** Undo the ZIP and RLE predictor and byte interleaving of OpenEXR. */
function unpredict(data: Uint8Array): Uint8Array {
  for (let i = 1; i < data.length; i++) data[i] = (data[i - 1]! + data[i]! - 128) & 0xff;
  const out = new Uint8Array(data.length);
  const half = (data.length + 1) >> 1;
  for (let i = 0, a = 0, b = half; i < data.length; i++) out[i] = i % 2 === 0 ? data[a++]! : data[b++]!;
  return out;
}

function unRle(data: Uint8Array, size: number): Uint8Array | undefined {
  const out = new Uint8Array(size);
  let at = 0;
  for (let i = 0; i < data.length;) {
    const count = (data[i++]! << 24) >> 24;
    if (count < 0) { if (at - count > size || i - count > data.length) return undefined; out.set(data.subarray(i, i - count), at); at -= count; i -= count; }
    else { if (at + count + 1 > size || i >= data.length) return undefined; out.fill(data[i++]!, at, at + count + 1); at += count + 1; }
  }
  return at === size ? out : undefined;
}

/** Decode an OpenEXR file to 8-bit sRGB RGBA, or undefined when it uses a feature not read here. */
export function decodeExr(bytes: Uint8Array): { width: number; height: number; data: Uint8ClampedArray; depth: number } | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 8 || view.getUint32(0, true) !== 20000630) return undefined;
  const flags = view.getUint32(4, true);
  if (flags & 0x1a00) return undefined; // tiled, deep or multi-part
  const longNames = (flags & 0x400) !== 0;
  let at = 8;
  const cstring = () => {
    const end = bytes.indexOf(0, at);
    if (end < 0 || end - at > (longNames ? 255 : 31) + 1) throw new RangeError('name');
    const text = String.fromCharCode(...bytes.subarray(at, end));
    at = end + 1;
    return text;
  };
  let channels: Channel[] = [];
  let compression = -1;
  let box: number[] | undefined;
  try {
    for (;;) {
      const name = cstring();
      if (name === '') break;
      const type = cstring();
      const size = view.getInt32(at, true);
      const start = at + 4;
      if (size < 0 || start + size > bytes.length) return undefined;
      if (name === 'channels' && type === 'chlist') {
        at = start;
        while (at < start + size && bytes[at] !== 0) {
          const channel = cstring();
          channels.push({ name: channel, type: view.getInt32(at, true), xSampling: view.getInt32(at + 8, true), ySampling: view.getInt32(at + 12, true) });
          at += 16;
        }
      } else if (name === 'compression') compression = bytes[start]!;
      else if (name === 'dataWindow') box = [0, 4, 8, 12].map((offset) => view.getInt32(start + offset, true));
      at = start + size;
    }
  } catch {
    return undefined;
  }
  const lines = LINES_PER_BLOCK[compression];
  if (!box || lines === undefined || channels.length === 0) return undefined;
  if (channels.some((c) => c.xSampling !== 1 || c.ySampling !== 1 || (c.type !== 1 && c.type !== 2))) return undefined;
  const names = new Set(channels.map((c) => c.name));
  if (!['R', 'G', 'B'].every((n) => names.has(n)) || channels.some((c) => !['R', 'G', 'B', 'A'].includes(c.name))) return undefined;
  channels = channels.sort((a, b) => (a.name < b.name ? -1 : 1)); // Stored in name order.
  const [xMin, yMin, xMax, yMax] = box as [number, number, number, number];
  const width = xMax - xMin + 1;
  const height = yMax - yMin + 1;
  if (!(width >= 1 && height >= 1)) return undefined;
  checkSize(width, height);
  const lineBytes = channels.reduce((sum, c) => sum + SAMPLE_BYTES[c.type]! * width, 0);
  const blocks = Math.ceil(height / lines);
  const data = new Uint8ClampedArray(width * height * 4);
  if (!names.has('A')) for (let i = 3; i < data.length; i += 4) data[i] = 255;
  const offsets = at;
  if (offsets + blocks * 8 > bytes.length) return undefined;
  for (let block = 0; block < blocks; block++) {
    const offset = Number(view.getBigUint64(offsets + block * 8, true));
    if (offset + 8 > bytes.length) return undefined;
    const y0 = view.getInt32(offset, true) - yMin;
    const size = view.getInt32(offset + 4, true);
    if (y0 < 0 || y0 >= height || size < 0 || offset + 8 + size > bytes.length) return undefined;
    const count = Math.min(lines, height - y0);
    const expected = lineBytes * count;
    let raw: Uint8Array | undefined = bytes.subarray(offset + 8, offset + 8 + size);
    if (size < expected) {
      try {
        raw = compression === 1 ? unRle(raw, expected) : compression >= 2 ? unzlibSync(raw) : undefined;
      } catch {
        return undefined;
      }
      if (!raw || raw.length !== expected) return undefined;
      raw = unpredict(raw.slice());
    } else if (size !== expected) return undefined;
    const rv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    let p = 0;
    for (let line = 0; line < count; line++) {
      const row = (y0 + line) * width * 4;
      for (const channel of channels) {
        const slot = 'RGBA'.indexOf(channel.name);
        for (let x = 0; x < width; x++) {
          const value = channel.type === 1 ? half(rv.getUint16(p, true)) : channel.type === 2 ? rv.getFloat32(p, true) : rv.getUint32(p, true);
          p += SAMPLE_BYTES[channel.type]!;
          data[row + x * 4 + slot] = slot === 3 ? Math.round(Math.min(Math.max(value, 0), 1) * 255) : linearToSrgb8(value);
        }
      }
    }
  }
  return { width, height, data, depth: channels.some((c) => c.type !== 1) ? 32 : 16 };
}
