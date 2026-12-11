import { zlibSync } from 'fflate';

// A baseline TIFF writer: one or more pages (IFDs) of 8-bit RGB, 8-bit grey or 1-bit black-and-white
// pixels, stored uncompressed or with LZW or Deflate compression, one strip per page.

export type TiffColor = 'rgb' | 'gray' | 'bw';
export type TiffCompression = 'lzw' | 'deflate' | 'none';

export interface TiffPage {
  width: number;
  height: number;
  /** RGBA pixels, 4 bytes per pixel, as a canvas gives them. Alpha is composited over white. */
  rgba: Uint8ClampedArray | Uint8Array;
  /** Pixels per inch, written as the resolution tags. */
  dpi: number;
}

/** TIFF LZW (MSB-first codes, with the format's "early change" to wider codes). */
export function lzwEncode(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  let buffer = 0;
  let bits = 0;
  const write = (code: number, width: number) => {
    buffer = (buffer << width) | code;
    bits += width;
    while (bits >= 8) {
      out.push((buffer >>> (bits - 8)) & 255);
      bits -= 8;
    }
    buffer &= (1 << bits) - 1;
  };
  let table = new Map<number, number>();
  let next = 258;
  let width = 9;
  write(256, width);
  let prefix = -1;
  for (const byte of data) {
    if (prefix < 0) { prefix = byte; continue; }
    const key = prefix * 256 + byte;
    const found = table.get(key);
    if (found !== undefined) { prefix = found; continue; }
    write(prefix, width);
    table.set(key, next++);
    if (next === 512) width = 10;
    else if (next === 1024) width = 11;
    else if (next === 2048) width = 12;
    else if (next === 4094) {
      write(256, width);
      table = new Map();
      next = 258;
      width = 9;
    }
    prefix = byte;
  }
  if (prefix >= 0) {
    write(prefix, width);
    next++;
    if (next === 512) width = 10;
    else if (next === 1024) width = 11;
    else if (next === 2048) width = 12;
  }
  write(257, width);
  if (bits > 0) out.push((buffer << (8 - bits)) & 255);
  return Uint8Array.from(out);
}

/** Pixels in the layout the TIFF stores: RGB, grey, or 1-bit rows (0 is white) padded to whole bytes. */
function samples(page: TiffPage, color: TiffColor, threshold: number): Uint8Array {
  const { width, height, rgba } = page;
  const count = width * height;
  const over = (i: number, c: number) => {
    const alpha = rgba[i * 4 + 3]! / 255;
    return rgba[i * 4 + c]! * alpha + 255 * (1 - alpha);
  };
  const luma = (i: number) => 0.299 * over(i, 0) + 0.587 * over(i, 1) + 0.114 * over(i, 2);
  if (color === 'rgb') {
    const out = new Uint8Array(count * 3);
    for (let i = 0; i < count; i++) for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.round(over(i, c));
    return out;
  }
  if (color === 'gray') {
    const out = new Uint8Array(count);
    for (let i = 0; i < count; i++) out[i] = Math.round(luma(i));
    return out;
  }
  const rowBytes = Math.ceil(width / 8);
  const out = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) if (luma(y * width + x) < threshold) out[y * rowBytes + (x >> 3)]! |= 0x80 >> (x & 7);
  }
  return out;
}

const COMPRESSION_CODE: Record<TiffCompression, number> = { none: 1, lzw: 5, deflate: 8 };

/** Encode pages as one TIFF file (little-endian). */
export function encodeTiff(pages: TiffPage[], color: TiffColor, compression: TiffCompression, threshold = 128): Uint8Array {
  const chunks: Uint8Array[] = [];
  let size = 8;
  const header = new Uint8Array(8);
  const view = new DataView(header.buffer);
  header.set([0x49, 0x49, 42, 0]);
  chunks.push(header);
  // Each IFD ends with the offset of the next one; the header holds the first.
  let lastIfd: Uint8Array | undefined;
  const pad = () => { if (size % 2) { chunks.push(new Uint8Array(1)); size++; } };
  for (const [number, page] of pages.entries()) {
    const raw = samples(page, color, threshold);
    const data = compression === 'lzw' ? lzwEncode(raw) : compression === 'deflate' ? zlibSync(raw, { level: 6 }) : raw;
    pad();
    const dataOffset = size;
    chunks.push(data);
    size += data.length;
    pad();
    // Extra values that do not fit in an entry: bits per sample (RGB) and the two resolutions.
    const extraOffset = size;
    const extra = new Uint8Array(color === 'rgb' ? 6 + 16 : 16);
    const ev = new DataView(extra.buffer);
    let at = 0;
    let bitsOffset = 0;
    if (color === 'rgb') { bitsOffset = extraOffset; ev.setUint16(0, 8, true); ev.setUint16(2, 8, true); ev.setUint16(4, 8, true); at = 6; }
    const xResOffset = extraOffset + at;
    ev.setUint32(at, Math.round(page.dpi * 100), true); ev.setUint32(at + 4, 100, true);
    const yResOffset = extraOffset + at + 8;
    ev.setUint32(at + 8, Math.round(page.dpi * 100), true); ev.setUint32(at + 12, 100, true);
    chunks.push(extra);
    size += extra.length;
    pad();
    const entries: [number, number, number, number][] = [ // tag, type (3 SHORT, 4 LONG, 5 RATIONAL), count, value
      [256, 4, 1, page.width],
      [257, 4, 1, page.height],
      [258, 3, color === 'rgb' ? 3 : 1, color === 'rgb' ? bitsOffset : color === 'gray' ? 8 : 1],
      [259, 3, 1, COMPRESSION_CODE[compression]],
      [262, 3, 1, color === 'rgb' ? 2 : color === 'gray' ? 1 : 0],
      [273, 4, 1, dataOffset],
      [277, 3, 1, color === 'rgb' ? 3 : 1],
      [278, 4, 1, page.height],
      [279, 4, 1, data.length],
      [282, 5, 1, xResOffset],
      [283, 5, 1, yResOffset],
      [284, 3, 1, 1],
      [296, 3, 1, 2],
    ];
    if (pages.length > 1) entries.push([297, 3, 2, 0]); // PageNumber, filled below.
    entries.sort((a, b) => a[0] - b[0]);
    const ifd = new Uint8Array(2 + entries.length * 12 + 4);
    const iv = new DataView(ifd.buffer);
    iv.setUint16(0, entries.length, true);
    entries.forEach(([tag, type, count, value], i) => {
      const o = 2 + i * 12;
      iv.setUint16(o, tag, true);
      iv.setUint16(o + 2, type, true);
      iv.setUint32(o + 4, count, true);
      if (tag === 297) { iv.setUint16(o + 8, number, true); iv.setUint16(o + 10, pages.length, true); }
      else if (type === 3 && count === 1) iv.setUint16(o + 8, value, true);
      else iv.setUint32(o + 8, value, true);
    });
    const ifdOffset = size;
    if (lastIfd) new DataView(lastIfd.buffer).setUint32(lastIfd.length - 4, ifdOffset, true);
    else view.setUint32(4, ifdOffset, true);
    chunks.push(ifd);
    size += ifd.length;
    lastIfd = ifd;
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.length; }
  return out;
}
