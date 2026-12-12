// Checks on image bytes before any decoder sees them. A decoder trusts the size in the header and
// allocates for it, so a small file claiming 60000 x 60000 pixels can exhaust memory; and some
// decoders (pdf-lib's PNG reader among them) wait forever on a PNG cut short. Every platform's
// image decoder and every place that hands user images to pdf-lib calls `checkImageBytes` first.
import { ToolError } from '../errors.ts';
import { MAX_SURFACE_PIXELS } from '../platform.ts';

const has = (bytes: Uint8Array, offset: number, signature: readonly number[]): boolean =>
  bytes.length >= offset + signature.length && signature.every((byte, i) => bytes[offset + i] === byte);

const hasText = (bytes: Uint8Array, offset: number, text: string): boolean => {
  if (bytes.length < offset + text.length) return false;
  for (let i = 0; i < text.length; i++) if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  return true;
};

const u16le = (bytes: Uint8Array, at: number) => bytes[at]! | (bytes[at + 1]! << 8);
const u16be = (bytes: Uint8Array, at: number) => (bytes[at]! << 8) | bytes[at + 1]!;
const u32le = (bytes: Uint8Array, at: number) => (bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16) | (bytes[at + 3]! << 24)) >>> 0;
const u32be = (bytes: Uint8Array, at: number) => ((bytes[at]! << 24) | (bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!) >>> 0;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

export const isPng = (bytes: Uint8Array): boolean => has(bytes, 0, PNG_SIGNATURE);

/** Pixel size read from the header of the common raster formats, or null. */
export function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (isPng(bytes) && hasText(bytes, 12, 'IHDR') && bytes.length >= 24) {
    return { width: u32be(bytes, 16), height: u32be(bytes, 20) };
  }
  if ((hasText(bytes, 0, 'GIF87a') || hasText(bytes, 0, 'GIF89a')) && bytes.length >= 10) return { width: u16le(bytes, 6), height: u16le(bytes, 8) };
  if (hasText(bytes, 0, 'BM') && bytes.length >= 26 && u32le(bytes, 6) === 0) {
    const header = u32le(bytes, 14);
    if (header === 12) return { width: u16le(bytes, 18), height: u16le(bytes, 20) };
    if ([40, 52, 56, 64, 108, 124].includes(header)) return { width: Math.abs(u32le(bytes, 18) | 0), height: Math.abs(u32le(bytes, 22) | 0) };
    return null;
  }
  if (hasText(bytes, 0, 'RIFF') && hasText(bytes, 8, 'WEBP') && bytes.length >= 30) {
    if (hasText(bytes, 12, 'VP8X')) return { width: 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16)), height: 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16)) };
    if (hasText(bytes, 12, 'VP8 ') && has(bytes, 23, [0x9d, 0x01, 0x2a])) return { width: u16le(bytes, 26) & 0x3fff, height: u16le(bytes, 28) & 0x3fff };
    if (hasText(bytes, 12, 'VP8L') && bytes[20] === 0x2f) {
      const bits = u32le(bytes, 21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    return null;
  }
  if (has(bytes, 0, [0xff, 0xd8, 0xff])) {
    // Walk the marker segments to the frame header (SOF0-SOF15, except DHT, JPG and DAC).
    let at = 2;
    while (at + 4 <= bytes.length) {
      if (bytes[at] !== 0xff) return null;
      const marker = bytes[at + 1]!;
      if (marker === 0xff) { at++; continue; }
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { at += 2; continue; }
      if (marker === 0xd9 || marker === 0xda) return null;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return at + 9 <= bytes.length ? { width: u16be(bytes, at + 7), height: u16be(bytes, at + 5) } : null;
      }
      at += 2 + u16be(bytes, at + 2);
    }
  }
  return null;
}

/** Where a PNG's chunks stop making sense, or null when they run whole from the signature to IEND. */
function pngDamage(bytes: Uint8Array): string | null {
  let at = 8;
  let sawData = false;
  while (at + 8 <= bytes.length) {
    const length = u32be(bytes, at);
    if (length > 0x7fffffff) return 'a chunk has an impossible length';
    if (at + 12 + length > bytes.length) return 'it is cut short';
    const type = String.fromCharCode(bytes[at + 4]!, bytes[at + 5]!, bytes[at + 6]!, bytes[at + 7]!);
    if (!/^[A-Za-z]{4}$/.test(type)) return 'a chunk has an unreadable name';
    if (type === 'IDAT') sawData = true;
    if (type === 'IEND') return sawData ? null : 'it has no image data';
    at += 12 + length;
  }
  return 'it is cut short';
}

/**
 * Refuse image bytes a decoder should not be given: a header claiming no pixels or more than
 * MAX_SURFACE_PIXELS, or a PNG whose chunks are cut short or broken. Formats it does not know
 * pass through, for the decoder to judge.
 */
export function checkImageBytes(bytes: Uint8Array, name = 'The image'): void {
  const size = imageSize(bytes);
  if (size) {
    if (size.width === 0 || size.height === 0) throw new ToolError(`${name} is damaged: its header gives a size of ${size.width} x ${size.height} pixels`);
    if (size.width * size.height > MAX_SURFACE_PIXELS) {
      throw new ToolError(`${name} is ${size.width} x ${size.height} pixels by its header, over the limit of ${MAX_SURFACE_PIXELS.toLocaleString('en-US')} pixels`);
    }
  }
  if (isPng(bytes)) {
    const damage = pngDamage(bytes);
    if (damage) throw new ToolError(`${name} is a damaged PNG: ${damage}`);
  }
}
