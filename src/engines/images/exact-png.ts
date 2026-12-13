// An exact decoder for the PNGs whose pixels a canvas would change: those with partial
// transparency. A canvas stores colour premultiplied by alpha in 8 bits, so a pixel such as
// rgba(200, 100, 50, 200) comes back as rgba(200, 99, 50, 200), and a fully transparent pixel
// loses its colour. Reading the file here keeps every value as written.
import { unzlibSync } from 'fflate';
import { checkImageBytes } from '../image-safety.ts';
import { pngChunks } from './formats.ts';
import { newRaster, type Raster } from './pixels.ts';

const ADAM7 = [
  [0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2],
] as const;

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/**
 * The RGBA pixels of an 8-bit grey-with-alpha or RGBA PNG, or of a palette PNG with a
 * transparency chunk, exactly as stored. Undefined for any other PNG (opaque, 16-bit, or with
 * gamma or colour-profile chunks a platform decoder may apply), and for a damaged one: the
 * caller then uses the platform decoder.
 */
export function decodeExactPng(bytes: Uint8Array): Raster | undefined {
  try {
    const { chunks } = pngChunks(bytes);
    const data = (c: { dataStart: number; dataEnd: number }) => bytes.subarray(c.dataStart, c.dataEnd);
    const ihdr = chunks[0]?.type === 'IHDR' ? data(chunks[0]) : undefined;
    if (!ihdr || ihdr.length !== 13) return undefined;
    const view = new DataView(ihdr.buffer, ihdr.byteOffset, 13);
    const width = view.getUint32(0), height = view.getUint32(4);
    const [depth, colour, , , interlace] = [ihdr[8]!, ihdr[9]!, ihdr[10]!, ihdr[11]!, ihdr[12]!];
    if (chunks.some((c) => c.type === 'gAMA' || c.type === 'cHRM' || c.type === 'iCCP' || c.type === 'acTL')) return undefined;
    const trns = chunks.find((c) => c.type === 'tRNS');
    const plte = chunks.find((c) => c.type === 'PLTE');
    const palette = colour === 3 && plte && trns && depth <= 8;
    if (!((colour === 6 || colour === 4) && depth === 8) && !palette) return undefined;
    checkImageBytes(bytes, 'This image');
    const idat = chunks.filter((c) => c.type === 'IDAT').map(data);
    const joined = new Uint8Array(idat.reduce((n, d) => n + d.length, 0));
    let o = 0;
    for (const d of idat) { joined.set(d, o); o += d.length; }
    const channels = colour === 6 ? 4 : colour === 4 ? 2 : 1;
    const bitsPerPixel = channels * depth;
    const bpp = Math.max(1, bitsPerPixel >> 3);
    const passes = interlace === 1 ? ADAM7 : [[0, 0, 1, 1]] as const;
    let expected = 0;
    for (const [x0, y0, dx, dy] of passes) {
      const w = Math.ceil((width - x0) / dx), h = Math.ceil((height - y0) / dy);
      if (w > 0 && h > 0) expected += h * (1 + Math.ceil((w * bitsPerPixel) / 8));
    }
    // Inflate into a buffer of exactly the size the header implies, so a compression bomb cannot grow it.
    const raw = unzlibSync(joined, { out: new Uint8Array(expected) });
    if (raw.length !== expected) return undefined;
    const out = newRaster(width, height);
    const pal = palette ? data(plte!) : undefined;
    const alpha = palette ? data(trns!) : undefined;
    let at = 0;
    for (const [x0, y0, dx, dy] of passes) {
      const w = Math.ceil((width - x0) / dx), h = Math.ceil((height - y0) / dy);
      if (w <= 0 || h <= 0) continue;
      const stride = Math.ceil((w * bitsPerPixel) / 8);
      let previous = new Uint8Array(stride);
      for (let row = 0; row < h; row++) {
        const filter = raw[at]!;
        const line = raw.slice(at + 1, at + 1 + stride);
        if (line.length !== stride) return undefined;
        at += 1 + stride;
        for (let i = 0; i < stride; i++) {
          const a = i >= bpp ? line[i - bpp]! : 0, b = previous[i]!, c = i >= bpp ? previous[i - bpp]! : 0;
          const p = filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : filter === 4 ? paeth(a, b, c) : -1;
          if (p < 0) return undefined;
          line[i] = (line[i]! + p) & 0xff;
        }
        previous = line;
        const y = y0 + row * dy;
        for (let col = 0; col < w; col++) {
          const to = (y * width + x0 + col * dx) * 4;
          if (colour === 6) out.data.set(line.subarray(col * 4, col * 4 + 4), to);
          else if (colour === 4) { const g = line[col * 2]!; out.data.set([g, g, g, line[col * 2 + 1]!], to); }
          else {
            const bit = col * depth;
            const index = (line[bit >> 3]! >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
            if (index * 3 + 2 >= pal!.length) return undefined;
            out.data.set([pal![index * 3]!, pal![index * 3 + 1]!, pal![index * 3 + 2]!, index < alpha!.length ? alpha![index]! : 255], to);
          }
        }
      }
    }
    return out;
  } catch {
    return undefined;
  }
}
