// Reading image containers byte by byte: format sniffing, header dimensions,
// EXIF (TIFF) tags, and removing metadata blocks without touching image data.
// Nothing here needs a canvas.
import { unzlibSync } from 'fflate';
import { ToolError } from '../../registry.ts';

export type Kind = 'png' | 'jpeg' | 'webp' | 'avif' | 'heic' | 'gif' | 'bmp' | 'tiff' | 'ico' | 'svg' | 'unknown';

export const KIND_LABEL: Record<Kind, string> = {
  png: 'PNG', jpeg: 'JPEG', webp: 'WebP', avif: 'AVIF', heic: 'HEIC', gif: 'GIF', bmp: 'BMP', tiff: 'TIFF', ico: 'ICO', svg: 'SVG', unknown: 'unknown format',
};

const ascii = (bytes: Uint8Array, at: number, length: number): string => {
  let out = '';
  for (let i = at; i < Math.min(bytes.length, at + length); i++) out += String.fromCharCode(bytes[i]!);
  return out;
};
const startsWith = (bytes: Uint8Array, at: number, text: string): boolean => ascii(bytes, at, text.length) === text;
const u16be = (b: Uint8Array, at: number) => (b[at]! << 8) | b[at + 1]!;
const u32be = (b: Uint8Array, at: number) => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;
const u16le = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8);
const u24le = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16);
const u32le = (b: Uint8Array, at: number) => (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0;

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}
const bytesOf = (text: string) => Uint8Array.from(text, (ch) => ch.charCodeAt(0));

/** Identify an image format from its first bytes, never from the file name. */
export function sniff(bytes: Uint8Array): Kind {
  if (bytes.length >= 8 && u32be(bytes, 0) === 0x89504e47 && u32be(bytes, 4) === 0x0d0a1a0a) return 'png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes.length >= 12 && startsWith(bytes, 0, 'RIFF') && startsWith(bytes, 8, 'WEBP')) return 'webp';
  if (startsWith(bytes, 0, 'GIF87a') || startsWith(bytes, 0, 'GIF89a')) return 'gif';
  if (bytes.length >= 26 && startsWith(bytes, 0, 'BM')) return 'bmp';
  if (bytes.length >= 8 && (startsWith(bytes, 0, 'II*\0') || startsWith(bytes, 0, 'MM\0*'))) return 'tiff';
  if (bytes.length >= 12 && startsWith(bytes, 4, 'ftyp')) {
    const boxEnd = Math.min(bytes.length, u32be(bytes, 0));
    const brands = [ascii(bytes, 8, 4)];
    for (let at = 16; at + 4 <= boxEnd; at += 4) brands.push(ascii(bytes, at, 4));
    if (brands.some((brand) => brand === 'avif' || brand === 'avis')) return 'avif';
    if (brands.some((brand) => ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis'].includes(brand))) return 'heic';
    return 'unknown';
  }
  if (bytes.length >= 6 && u16le(bytes, 0) === 0 && u16le(bytes, 2) === 1 && u16le(bytes, 4) > 0) return 'ico';
  const head = new TextDecoder().decode(bytes.subarray(0, 4096)).replace(/^﻿/, '').trimStart();
  if (head.startsWith('<') && /<svg[\s>]/i.test(head)) return 'svg';
  return 'unknown';
}

const KIND_NOUN: Partial<Record<Kind, string>> = {
  png: 'a PNG image', jpeg: 'a JPEG image', webp: 'a WebP image', avif: 'an AVIF image', heic: 'a HEIC photo', gif: 'a GIF image',
  bmp: 'a BMP image', tiff: 'a TIFF image', ico: 'an ICO icon', svg: 'an SVG image',
};

/**
 * What a file is, from its first bytes, for telling someone they chose the wrong file ("a PNG image",
 * "a PDF document", "a text file"); undefined when it is not recognised. Call it once the expected
 * format has been refused: a few signatures here (ICO, text) are loose enough to match other formats.
 */
export function describeKind(bytes: Uint8Array): string | undefined {
  if (startsWith(bytes, 0, '%PDF-')) return 'a PDF document';
  if (startsWith(bytes, 0, '8BPS')) return 'a Photoshop document';
  if (startsWith(bytes, 0, 'DDS ')) return 'a DDS texture';
  if (startsWith(bytes, 0, 'PK\x03\x04')) return 'a ZIP archive';
  const noun = KIND_NOUN[sniff(bytes)];
  if (noun) return noun;
  if (bytes.length >= 3 && bytes[0] === 0x50 && bytes[1]! >= 0x31 && bytes[1]! <= 0x37 && /\s/.test(String.fromCharCode(bytes[2]!))) return 'a Netpbm image';
  // Text: no control bytes other than tabs and line breaks, and valid UTF-8, in the first 1024 bytes.
  const head = bytes.subarray(0, 1024);
  if (head.length > 0 && head.every((b) => b >= 0x20 || b === 9 || b === 10 || b === 13)) {
    // Streaming, so a character cut at the 1024th byte is not counted as invalid.
    try { new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: head.length < bytes.length }); return 'a text file'; } catch { /* binary */ }
  }
  return undefined;
}

// ---------------------------------------------------------------- EXIF / TIFF

export interface Gps { latitude: number; longitude: number; altitude?: number; timestamp?: string }

export interface Exif {
  /** 1-8 when the orientation tag is present and valid. */
  orientation?: number;
  /** Offset, inside the TIFF block, of the orientation value's two bytes. */
  orientationAt?: number;
  littleEndian: boolean;
  /** Tags that were read, by camelCase name. */
  tags: Record<string, string | number>;
  gps?: Gps;
  /** ImageWidth / ImageLength of IFD0, used for TIFF files. */
  width?: number;
  height?: number;
  /** IFD0 carries an XMP packet (tag 700) or an ICC profile (tag 34675); TIFF files store them there. */
  hasXmp: boolean;
  hasIccProfile: boolean;
}

interface Entry { type: number; count: number; at: number }
// Type 13 is IFD, a LONG offset some cameras use for the Exif and GPS pointers.
const TYPE_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];

const gcd = (a: number, b: number): number => (b === 0 ? Math.abs(a) : gcd(b, a % b));
const trim = (value: number, places: number) => Number(value.toFixed(places));

/** Parse a TIFF block (as found after "Exif\0\0") for the common tags. Returns undefined when it is not valid TIFF. */
export function parseTiff(tiff: Uint8Array): Exif | undefined {
  if (tiff.length < 8) return undefined;
  const order = ascii(tiff, 0, 2);
  if (order !== 'II' && order !== 'MM') return undefined;
  const le = order === 'II';
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  if (view.getUint16(2, le) !== 42) return undefined;

  const readIfd = (offset: number): Map<number, Entry> => {
    const entries = new Map<number, Entry>();
    if (offset < 8 || offset + 2 > tiff.length) return entries;
    const count = view.getUint16(offset, le);
    for (let i = 0; i < count; i++) {
      const at = offset + 2 + i * 12;
      if (at + 12 > tiff.length) break;
      const type = view.getUint16(at + 2, le);
      const n = view.getUint32(at + 4, le);
      const size = TYPE_SIZE[type];
      if (!size) continue;
      const total = size * n;
      const valueAt = total <= 4 ? at + 8 : view.getUint32(at + 8, le);
      if (valueAt + total > tiff.length) continue;
      entries.set(view.getUint16(at, le), { type, count: n, at: valueAt });
    }
    return entries;
  };
  const text = (entry: Entry | undefined): string | undefined => {
    if (!entry || (entry.type !== 2 && entry.type !== 7 && entry.type !== 1)) return undefined;
    let raw = tiff.subarray(entry.at, entry.at + entry.count);
    const nul = raw.indexOf(0);
    if (nul !== -1) raw = raw.subarray(0, nul);
    // eslint-disable-next-line no-control-regex
    const value = new TextDecoder().decode(raw).replace(/[\u0000-\u001f]/g, ' ').trim();
    return value === '' ? undefined : value;
  };
  const int = (entry: Entry | undefined, index = 0): number | undefined => {
    if (!entry || index >= entry.count) return undefined;
    const at = entry.at + index * TYPE_SIZE[entry.type]!;
    switch (entry.type) {
      case 1: case 7: return view.getUint8(at);
      case 3: return view.getUint16(at, le);
      case 4: case 13: return view.getUint32(at, le);
      case 6: return view.getInt8(at);
      case 8: return view.getInt16(at, le);
      case 9: return view.getInt32(at, le);
      default: return undefined;
    }
  };
  const ratio = (entry: Entry | undefined, index = 0): [number, number] | undefined => {
    if (!entry || index >= entry.count || (entry.type !== 5 && entry.type !== 10)) return undefined;
    const at = entry.at + index * 8;
    const pair: [number, number] = entry.type === 5
      ? [view.getUint32(at, le), view.getUint32(at + 4, le)]
      : [view.getInt32(at, le), view.getInt32(at + 4, le)];
    return pair[1] === 0 ? undefined : pair;
  };
  const real = (entry: Entry | undefined, index = 0): number | undefined => {
    const pair = ratio(entry, index);
    return pair ? pair[0] / pair[1] : undefined;
  };

  const exif: Exif = { littleEndian: le, tags: {}, hasXmp: false, hasIccProfile: false };
  const put = (name: string, value: string | number | undefined) => {
    if (value !== undefined && !(typeof value === 'number' && !Number.isFinite(value))) exif.tags[name] = value;
  };

  const ifd0 = readIfd(view.getUint32(4, le));
  put('description', text(ifd0.get(0x010e)));
  put('make', text(ifd0.get(0x010f)));
  put('model', text(ifd0.get(0x0110)));
  const orientation = ifd0.get(0x0112);
  const orientationValue = orientation?.type === 3 ? int(orientation) : undefined;
  if (orientationValue !== undefined && orientationValue >= 1 && orientationValue <= 8) {
    exif.orientation = orientationValue;
    exif.orientationAt = orientation!.at;
    put('orientation', orientationValue);
  }
  const unit = int(ifd0.get(0x0128));
  const unitName = unit === 3 ? 'cm' : unit === 2 ? 'inch' : undefined;
  const xRes = real(ifd0.get(0x011a));
  const yRes = real(ifd0.get(0x011b));
  if (xRes !== undefined && yRes !== undefined && unitName) put('resolution', `${trim(xRes, 2)} x ${trim(yRes, 2)} per ${unitName}`);
  put('software', text(ifd0.get(0x0131)));
  put('dateTime', text(ifd0.get(0x0132)));
  put('artist', text(ifd0.get(0x013b)));
  put('copyright', text(ifd0.get(0x8298)));
  exif.hasXmp = ifd0.has(0x02bc);
  exif.hasIccProfile = ifd0.has(0x8773);
  exif.width = int(ifd0.get(0x0100));
  exif.height = int(ifd0.get(0x0101));

  const exifPointer = int(ifd0.get(0x8769));
  if (exifPointer !== undefined) {
    const sub = readIfd(exifPointer);
    put('dateTimeOriginal', text(sub.get(0x9003)));
    put('dateTimeDigitized', text(sub.get(0x9004)));
    put('offsetTimeOriginal', text(sub.get(0x9011)));
    const exposure = ratio(sub.get(0x829a));
    if (exposure) {
      const divisor = gcd(exposure[0], exposure[1]) || 1;
      const [n, d] = [exposure[0] / divisor, exposure[1] / divisor];
      put('exposureTime', d === 1 ? `${n} s` : `${n}/${d} s`);
    }
    const fNumber = real(sub.get(0x829d));
    if (fNumber !== undefined) put('fNumber', trim(fNumber, 2));
    const iso = sub.get(0x8827);
    if (iso && (iso.type === 3 || iso.type === 4)) put('iso', int(iso));
    const bias = real(sub.get(0x9204));
    if (bias !== undefined) put('exposureBias', trim(bias, 2));
    const flash = sub.get(0x9209);
    if (flash?.type === 3) put('flash', (int(flash)! & 1) === 1 ? 'fired' : 'did not fire');
    const focal = real(sub.get(0x920a));
    if (focal !== undefined) put('focalLength', trim(focal, 2));
    const focal35 = sub.get(0xa405);
    if (focal35?.type === 3 && int(focal35)! > 0) put('focalLength35mm', int(focal35));
    const colorSpace = sub.get(0xa001);
    if (colorSpace?.type === 3) put('colorSpace', int(colorSpace) === 1 ? 'sRGB' : int(colorSpace) === 0xffff ? 'uncalibrated' : undefined);
    put('pixelWidth', int(sub.get(0xa002)));
    put('pixelHeight', int(sub.get(0xa003)));
    put('cameraOwner', text(sub.get(0xa430)));
    put('bodySerialNumber', text(sub.get(0xa431)));
    put('lensMake', text(sub.get(0xa433)));
    put('lensModel', text(sub.get(0xa434)));
  }

  const gpsPointer = int(ifd0.get(0x8825));
  if (gpsPointer !== undefined) {
    const gps = readIfd(gpsPointer);
    const degrees = (entry: Entry | undefined): number | undefined => {
      if (!entry || entry.count !== 3) return undefined;
      const [d, m, s] = [real(entry, 0), real(entry, 1), real(entry, 2)];
      return d === undefined || m === undefined || s === undefined ? undefined : d + m / 60 + s / 3600;
    };
    const lat = degrees(gps.get(0x0002));
    const lon = degrees(gps.get(0x0004));
    const latRef = text(gps.get(0x0001))?.toUpperCase();
    const lonRef = text(gps.get(0x0003))?.toUpperCase();
    if (lat !== undefined && lon !== undefined && (latRef === 'N' || latRef === 'S') && (lonRef === 'E' || lonRef === 'W')) {
      exif.gps = { latitude: trim(latRef === 'S' ? -lat : lat, 6), longitude: trim(lonRef === 'W' ? -lon : lon, 6) };
      const altitude = real(gps.get(0x0006));
      if (altitude !== undefined) exif.gps.altitude = trim(int(gps.get(0x0005)) === 1 ? -altitude : altitude, 2);
      const time = gps.get(0x0007);
      const date = text(gps.get(0x001d));
      if (time?.count === 3 && date && /^\d{4}:\d{2}:\d{2}$/.test(date)) {
        const [h, m, s] = [real(time, 0), real(time, 1), real(time, 2)];
        if (h !== undefined && m !== undefined && s !== undefined) {
          const two = (value: number) => String(Math.floor(value)).padStart(2, '0');
          exif.gps.timestamp = `${date.replaceAll(':', '-')}T${two(h)}:${two(m)}:${two(s)}Z`;
        }
      }
    }
  }
  return exif;
}

/** The smallest TIFF block that carries only an orientation tag (big-endian, one SHORT entry). */
export function orientationTiff(orientation: number): Uint8Array {
  return Uint8Array.from([
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // "MM", 42, IFD0 at 8
    0x00, 0x01, // one entry
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00, // Orientation, SHORT, count 1
    0x00, 0x00, 0x00, 0x00, // no next IFD
  ]);
}

// ----------------------------------------------------------------------- JPEG

export interface JpegSegment { marker: number; start: number; end: number }

/** Split a JPEG into marker segments (SOI and EOI excluded; an SOS segment includes its entropy-coded data). */
export function jpegSegments(bytes: Uint8Array): { segments: JpegSegment[]; end: number; hasEoi: boolean } {
  const segments: JpegSegment[] = [];
  let at = 2;
  while (at < bytes.length) {
    if (bytes[at] !== 0xff) throw new ToolError('This JPEG is damaged: expected a marker and found other data');
    while (bytes[at + 1] === 0xff) at++; // fill bytes
    const marker = bytes[at + 1];
    if (marker === undefined) break;
    if (marker === 0xd9) return { segments, end: at + 2, hasEoi: true };
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { segments.push({ marker, start: at, end: at + 2 }); at += 2; continue; }
    if (at + 4 > bytes.length) break;
    let end = at + 2 + u16be(bytes, at + 2);
    if (end > bytes.length) throw new ToolError('This JPEG is damaged: a segment runs past the end of the file');
    if (marker === 0xda) {
      // Entropy-coded data runs to the next marker that is not a stuffed zero or a restart marker.
      while (end < bytes.length) {
        if (bytes[end] === 0xff) {
          const next = bytes[end + 1];
          if (next !== undefined && next !== 0x00 && next !== 0xff && !(next >= 0xd0 && next <= 0xd7)) break;
        }
        end++;
      }
    }
    segments.push({ marker, start: at, end });
    at = end;
  }
  return { segments, end: bytes.length, hasEoi: false };
}

type JpegBlock = 'jfif' | 'jfxx' | 'exif' | 'xmp' | 'icc' | 'mpf' | 'photoshop' | 'adobe' | 'comment' | 'app' | 'image';

function jpegBlock(bytes: Uint8Array, segment: JpegSegment): { kind: JpegBlock; label: string } {
  const { marker, start } = segment;
  const at = start + 4;
  if (marker === 0xfe) return { kind: 'comment', label: 'comment' };
  if (marker < 0xe0 || marker > 0xef) return { kind: 'image', label: '' };
  const n = marker - 0xe0;
  if (n === 0 && startsWith(bytes, at, 'JFIF\0')) return { kind: 'jfif', label: 'JFIF header' };
  if (n === 0 && startsWith(bytes, at, 'JFXX\0')) return { kind: 'jfxx', label: 'JFXX thumbnail' };
  if (n === 1 && startsWith(bytes, at, 'Exif\0\0')) return { kind: 'exif', label: 'EXIF' };
  if (n === 1 && (startsWith(bytes, at, 'http://ns.adobe.com/xap/1.0/\0') || startsWith(bytes, at, 'http://ns.adobe.com/xmp/extension/\0'))) return { kind: 'xmp', label: 'XMP' };
  if (n === 2 && startsWith(bytes, at, 'ICC_PROFILE\0')) return { kind: 'icc', label: 'ICC colour profile' };
  if (n === 2 && startsWith(bytes, at, 'MPF\0')) return { kind: 'mpf', label: 'MPF index' };
  if (n === 13 && startsWith(bytes, at, 'Photoshop 3.0\0')) return { kind: 'photoshop', label: 'Photoshop/IPTC' };
  if (n === 14 && startsWith(bytes, at, 'Adobe')) return { kind: 'adobe', label: 'Adobe colour transform' };
  return { kind: 'app', label: `APP${n}` };
}

/** The TIFF block of a JPEG's first EXIF segment, with its position in the file. */
function jpegExifBlock(bytes: Uint8Array, segments: JpegSegment[]): { tiff: Uint8Array; at: number } | undefined {
  for (const segment of segments) {
    if (segment.marker === 0xda) break;
    if (jpegBlock(bytes, segment).kind === 'exif') return { tiff: bytes.subarray(segment.start + 10, segment.end), at: segment.start + 10 };
  }
  return undefined;
}

/**
 * The EXIF orientation of a JPEG, and a copy of the file with that tag set to 1
 * so that every decoder returns the stored pixels and the caller can apply the
 * orientation itself. Undefined when there is no orientation other than 1.
 */
export function jpegOrientation(bytes: Uint8Array): { orientation: number; neutral: Uint8Array } | undefined {
  let block: ReturnType<typeof jpegExifBlock>;
  try {
    block = jpegExifBlock(bytes, jpegSegments(bytes).segments);
  } catch {
    return undefined;
  }
  const exif = block && parseTiff(block.tiff);
  if (!block || !exif?.orientation || exif.orientation === 1 || exif.orientationAt === undefined) return undefined;
  const neutral = bytes.slice();
  const at = block.at + exif.orientationAt;
  neutral[at] = exif.littleEndian ? 1 : 0;
  neutral[at + 1] = exif.littleEndian ? 0 : 1;
  return { orientation: exif.orientation, neutral };
}

export interface StripOptions { keepColorProfile: boolean; keepOrientation: boolean }
export interface Removed { what: string; bytes: number }
export interface StripResult { bytes: Uint8Array; removed: Removed[]; kept: string[] }

/** Remove metadata segments from a JPEG. Scan data, tables and frame headers are copied byte for byte. */
export function stripJpeg(bytes: Uint8Array, options: StripOptions): StripResult {
  const { segments, end } = jpegSegments(bytes);
  const exifBlock = jpegExifBlock(bytes, segments);
  const orientation = (exifBlock && parseTiff(exifBlock.tiff)?.orientation) ?? 1;
  const parts: Uint8Array[] = [Uint8Array.from([0xff, 0xd8])];
  const removed: Removed[] = [];
  const kept: string[] = [];
  let orientationWritten = false;
  const writeOrientation = () => {
    if (orientationWritten || !options.keepOrientation || orientation === 1) return;
    orientationWritten = true;
    const payload = concat([bytesOf('Exif\0\0'), orientationTiff(orientation)]);
    parts.push(Uint8Array.from([0xff, 0xe1, (payload.length + 2) >> 8, (payload.length + 2) & 0xff]), payload);
    kept.push(`orientation tag (${orientation}) in a new minimal EXIF block`);
  };
  for (const segment of segments) {
    const { kind, label } = jpegBlock(bytes, segment);
    const raw = bytes.subarray(segment.start, segment.end);
    if (kind === 'jfif') {
      // A JFIF header may embed a thumbnail after its 14 fixed bytes; keep the header, drop the thumbnail.
      if (raw.length > 18) {
        const header = raw.slice(0, 18);
        header[2] = 0; header[3] = 16; header[16] = 0; header[17] = 0;
        parts.push(header);
        removed.push({ what: 'JFIF thumbnail', bytes: raw.length - 18 });
      } else parts.push(raw);
      writeOrientation();
      continue;
    }
    writeOrientation();
    if (kind === 'image' || kind === 'adobe' || (kind === 'icc' && options.keepColorProfile)) {
      if (kind === 'icc' && !kept.includes('ICC colour profile')) kept.push('ICC colour profile');
      parts.push(raw);
    } else removed.push({ what: label, bytes: raw.length });
  }
  parts.push(Uint8Array.from([0xff, 0xd9]));
  if (bytes.length > end) removed.push({ what: 'data after the end of the image', bytes: bytes.length - end });
  return { bytes: concat(parts), removed, kept };
}

// ------------------------------------------------------------------------ PNG

export interface PngChunk { type: string; start: number; dataStart: number; dataEnd: number; end: number }

export function pngChunks(bytes: Uint8Array): { chunks: PngChunk[]; end: number } {
  const chunks: PngChunk[] = [];
  let at = 8;
  while (at + 12 <= bytes.length) {
    const length = u32be(bytes, at);
    const end = at + 12 + length;
    if (end > bytes.length) throw new ToolError('This PNG is damaged: a chunk runs past the end of the file');
    const type = ascii(bytes, at + 4, 4);
    chunks.push({ type, start: at, dataStart: at + 8, dataEnd: at + 8 + length, end });
    at = end;
    if (type === 'IEND') break;
  }
  if (chunks.at(-1)?.type !== 'IEND') throw new ToolError('This PNG is damaged: it has no IEND chunk');
  return { chunks, end: at };
}

let crcTable: Uint32Array | undefined;
export function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(bytesOf(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

const PNG_METADATA: Record<string, string> = { tEXt: 'text', zTXt: 'compressed text', iTXt: 'international text (may hold XMP)', eXIf: 'EXIF', tIME: 'modification time' };
/**
 * Ancillary PNG chunks that describe the image itself (transparency, colour, resolution, APNG frames),
 * from the PNG 3rd edition. Any other ancillary chunk is unknown or private (caBX holds C2PA content
 * credentials, which can name the creator; editors write their own) and is removed, as JPEG APP11 is.
 */
const PNG_IMAGE_CHUNKS = new Set(['tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'cICP', 'mDCV', 'mDCv', 'cLLI', 'cLLi', 'bKGD', 'hIST', 'pHYs', 'sPLT', 'acTL', 'fcTL', 'fdAT']);

/**
 * The EXIF orientation of a PNG (eXIf chunk), and a copy without that chunk so every decoder returns the
 * stored pixels and the caller applies the orientation itself. Undefined when there is none other than 1.
 */
export function pngOrientation(bytes: Uint8Array): { orientation: number; neutral: Uint8Array } | undefined {
  let chunks: PngChunk[];
  try { chunks = pngChunks(bytes).chunks; } catch { return undefined; }
  const exif = chunks.find((chunk) => chunk.type === 'eXIf');
  const orientation = exif && parseTiff(bytes.subarray(exif.dataStart, exif.dataEnd))?.orientation;
  if (!exif || !orientation || orientation === 1) return undefined;
  return { orientation, neutral: concat([bytes.subarray(0, exif.start), bytes.subarray(exif.end)]) };
}

/** Remove text, EXIF, time and unknown or private chunks from a PNG. Image chunks are copied byte for byte. */
export function stripPng(bytes: Uint8Array, options: StripOptions): StripResult {
  const { chunks, end } = pngChunks(bytes);
  const exifChunk = chunks.find((chunk) => chunk.type === 'eXIf');
  const orientation = (exifChunk && parseTiff(bytes.subarray(exifChunk.dataStart, exifChunk.dataEnd))?.orientation) ?? 1;
  const parts: Uint8Array[] = [bytes.subarray(0, 8)];
  const removed: Removed[] = [];
  const kept: string[] = [];
  let orientationWritten = false;
  for (const chunk of chunks) {
    const raw = bytes.subarray(chunk.start, chunk.end);
    if (chunk.type === 'IDAT' && !orientationWritten && options.keepOrientation && orientation !== 1) {
      orientationWritten = true;
      parts.push(pngChunk('eXIf', orientationTiff(orientation)));
      kept.push(`orientation tag (${orientation}) in a new minimal eXIf chunk`);
    }
    const label = PNG_METADATA[chunk.type];
    // Bit 5 of the first letter clear: a critical chunk, which a decoder must understand, so it stays.
    const ancillary = (bytes[chunk.start + 4]! & 0x20) !== 0;
    if (label) removed.push({ what: `${chunk.type} (${label})`, bytes: raw.length });
    else if (ancillary && !PNG_IMAGE_CHUNKS.has(chunk.type)) {
      removed.push({ what: `${chunk.type} (${chunk.type === 'caBX' ? 'C2PA content credentials' : 'unknown or private chunk'})`, bytes: raw.length });
    }
    else if (chunk.type === 'iCCP' && !options.keepColorProfile) removed.push({ what: 'iCCP (ICC colour profile)', bytes: raw.length });
    else {
      if (chunk.type === 'iCCP') kept.push('ICC colour profile');
      parts.push(raw);
    }
  }
  if (bytes.length > end) removed.push({ what: 'data after the end of the image', bytes: bytes.length - end });
  return { bytes: concat(parts), removed, kept };
}

// ----------------------------------------------------------------------- WebP

export interface WebpChunk { type: string; start: number; dataStart: number; dataEnd: number; end: number }

export function webpChunks(bytes: Uint8Array): WebpChunk[] {
  const chunks: WebpChunk[] = [];
  const limit = Math.min(bytes.length, 8 + u32le(bytes, 4));
  let at = 12;
  while (at + 8 <= limit) {
    const length = u32le(bytes, at + 4);
    const dataEnd = at + 8 + length;
    if (dataEnd > bytes.length) throw new ToolError('This WebP is damaged: a chunk runs past the end of the file');
    const end = Math.min(bytes.length, dataEnd + (length & 1));
    chunks.push({ type: ascii(bytes, at, 4), start: at, dataStart: at + 8, dataEnd, end });
    at = end;
  }
  return chunks;
}

export function webpChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + data.length + (data.length & 1));
  out.set(bytesOf(type), 0);
  new DataView(out.buffer).setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
}

/** The TIFF block inside a WebP EXIF chunk (some writers prefix it with "Exif\0\0"). */
const webpTiff = (bytes: Uint8Array, chunk: WebpChunk): Uint8Array =>
  bytes.subarray(chunk.dataStart + (startsWith(bytes, chunk.dataStart, 'Exif\0\0') ? 6 : 0), chunk.dataEnd);

/** The WebP chunks that hold or describe the image; any other chunk is unknown or private and is removed. */
const WEBP_IMAGE_CHUNKS = new Set(['VP8X', 'VP8 ', 'VP8L', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);

/** Remove EXIF, XMP and unknown chunks from a WebP and clear their VP8X flags. Image chunks are copied byte for byte. */
export function stripWebp(bytes: Uint8Array, options: StripOptions): StripResult {
  const chunks = webpChunks(bytes);
  const exifChunk = chunks.find((chunk) => chunk.type === 'EXIF');
  const orientation = (exifChunk && parseTiff(webpTiff(bytes, exifChunk))?.orientation) ?? 1;
  const keepExif = options.keepOrientation && orientation !== 1;
  const parts: Uint8Array[] = [];
  const removed: Removed[] = [];
  const kept: string[] = [];
  for (const chunk of chunks) {
    const raw = bytes.subarray(chunk.start, chunk.end);
    if (chunk.type === 'VP8X') {
      const header = raw.slice();
      header[8] = header[8]! & ~0x04 & (keepExif ? 0xff : ~0x08) & (options.keepColorProfile ? 0xff : ~0x20);
      parts.push(header);
    } else if (chunk.type === 'EXIF') {
      removed.push({ what: 'EXIF', bytes: raw.length });
      if (keepExif) {
        parts.push(webpChunk('EXIF', orientationTiff(orientation)));
        kept.push(`orientation tag (${orientation}) in a new minimal EXIF chunk`);
      }
    } else if (chunk.type === 'XMP ') removed.push({ what: 'XMP', bytes: raw.length });
    else if (chunk.type === 'ICCP' && !options.keepColorProfile) removed.push({ what: 'ICC colour profile', bytes: raw.length });
    else if (!WEBP_IMAGE_CHUNKS.has(chunk.type)) removed.push({ what: `${chunk.type.trim() || 'unnamed'} (unknown or private chunk)`, bytes: raw.length });
    else {
      if (chunk.type === 'ICCP') kept.push('ICC colour profile');
      parts.push(raw);
    }
  }
  const body = concat(parts);
  const header = new Uint8Array(12);
  header.set(bytesOf('RIFF'), 0);
  new DataView(header.buffer).setUint32(4, 4 + body.length, true);
  header.set(bytesOf('WEBP'), 8);
  const tail = chunks.at(-1)?.end ?? 12;
  if (bytes.length > tail) removed.push({ what: 'data after the end of the image', bytes: bytes.length - tail });
  return { bytes: concat([header, body]), removed, kept };
}

// ------------------------------------------------------------------- inspect

export interface ImageInfo {
  format: Kind;
  bytes: number;
  /** Stored pixel size, from the file header; undefined when this format's header is not parsed here. */
  width?: number;
  height?: number;
  /** Format-specific facts, in reading order. */
  details: Record<string, string | number | boolean>;
  exif?: Exif;
  hasXmp: boolean;
  hasIccProfile: boolean;
  /** Free-text blocks: JPEG comments, PNG text chunks. */
  texts: { key: string; value: string }[];
}

const clip = (value: string, max = 500) => (value.length > max ? `${value.slice(0, max)}... (${value.length} characters)` : value);
const latin1 = (bytes: Uint8Array) => ascii(bytes, 0, bytes.length);

function inspectJpeg(bytes: Uint8Array, info: ImageInfo): void {
  const { segments } = jpegSegments(bytes);
  let scans = 0;
  for (const segment of segments) {
    const { marker, start, end } = segment;
    const { kind } = jpegBlock(bytes, segment);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc && info.width === undefined && end - start >= 10) {
      info.height = u16be(bytes, start + 5);
      info.width = u16be(bytes, start + 7);
      info.details.encoding = marker === 0xc0 ? 'baseline' : marker === 0xc1 ? 'extended sequential' : marker === 0xc2 ? 'progressive' : `SOF${marker - 0xc0}`;
      info.details.bitsPerSample = bytes[start + 4]!;
      info.details.components = bytes[start + 9]!;
    } else if (marker === 0xda) scans++;
    else if (kind === 'jfif' && end - start >= 18) {
      const units = bytes[start + 11];
      const [x, y] = [u16be(bytes, start + 12), u16be(bytes, start + 14)];
      if (units === 1 || units === 2) info.details.density = `${x} x ${y} per ${units === 1 ? 'inch' : 'cm'}`;
    } else if (kind === 'exif' && !info.exif) info.exif = parseTiff(bytes.subarray(start + 10, end));
    else if (kind === 'xmp') info.hasXmp = true;
    else if (kind === 'icc') info.hasIccProfile = true;
    else if (kind === 'photoshop') info.details.photoshopIptcBlock = true;
    else if (kind === 'comment') info.texts.push({ key: 'comment', value: clip(new TextDecoder().decode(bytes.subarray(start + 4, end))) });
  }
  if (scans > 0) info.details.scans = scans;
}

function inspectPng(bytes: Uint8Array, info: ImageInfo): void {
  const { chunks } = pngChunks(bytes);
  const COLOR: Record<number, string> = { 0: 'greyscale', 2: 'RGB', 3: 'palette', 4: 'greyscale with alpha', 6: 'RGB with alpha' };
  let frames = 0;
  for (const chunk of chunks) {
    const data = bytes.subarray(chunk.dataStart, chunk.dataEnd);
    if (chunk.type === 'IHDR' && data.length >= 13) {
      info.width = u32be(data, 0);
      info.height = u32be(data, 4);
      info.details.bitDepth = data[8]!;
      info.details.colorType = COLOR[data[9]!] ?? `type ${data[9]}`;
      info.details.interlaced = data[12] === 1;
    } else if (chunk.type === 'pHYs' && data.length >= 9 && data[8] === 1) {
      info.details.density = `${trim(u32be(data, 0) * 0.0254, 2)} x ${trim(u32be(data, 4) * 0.0254, 2)} per inch`;
    } else if (chunk.type === 'tRNS') info.details.transparency = true;
    else if (chunk.type === 'acTL') info.details.animated = true;
    else if (chunk.type === 'fcTL') frames++;
    else if (chunk.type === 'iCCP') info.hasIccProfile = true;
    else if (chunk.type === 'eXIf' && !info.exif) info.exif = parseTiff(data);
    else if (chunk.type === 'tIME' && data.length >= 7) {
      const two = (value: number) => String(value).padStart(2, '0');
      info.details.modified = `${u16be(data, 0)}-${two(data[2]!)}-${two(data[3]!)}T${two(data[4]!)}:${two(data[5]!)}:${two(data[6]!)}Z`;
    } else if (chunk.type === 'tEXt' || chunk.type === 'zTXt' || chunk.type === 'iTXt') {
      const nul = data.indexOf(0);
      if (nul <= 0) continue;
      const key = latin1(data.subarray(0, nul));
      let value: string | undefined;
      try {
        if (chunk.type === 'tEXt') value = latin1(data.subarray(nul + 1));
        else if (chunk.type === 'zTXt') value = latin1(unzlibSync(data.subarray(nul + 2)));
        else {
          const compressed = data[nul + 1] === 1;
          const languageEnd = data.indexOf(0, nul + 3);
          const translatedEnd = languageEnd === -1 ? -1 : data.indexOf(0, languageEnd + 1);
          if (translatedEnd !== -1) {
            const body = data.subarray(translatedEnd + 1);
            value = new TextDecoder().decode(compressed ? unzlibSync(body) : body);
          }
        }
      } catch {
        value = undefined;
      }
      if (key === 'XML:com.adobe.xmp') info.hasXmp = true;
      info.texts.push({ key, value: value === undefined ? '(could not be decoded)' : clip(value) });
    }
  }
  if (frames > 0) info.details.frames = frames;
}

function inspectWebp(bytes: Uint8Array, info: ImageInfo): void {
  for (const chunk of webpChunks(bytes)) {
    const at = chunk.dataStart;
    const length = chunk.dataEnd - chunk.dataStart;
    if (chunk.type === 'VP8X' && length >= 10) {
      const flags = bytes[at]!;
      info.width = u24le(bytes, at + 4) + 1;
      info.height = u24le(bytes, at + 7) + 1;
      info.details.alpha = (flags & 0x10) !== 0;
      info.details.animated = (flags & 0x02) !== 0;
    } else if (chunk.type === 'VP8 ' && length >= 10 && bytes[at + 3] === 0x9d && bytes[at + 4] === 0x01 && bytes[at + 5] === 0x2a) {
      info.width ??= u16le(bytes, at + 6) & 0x3fff;
      info.height ??= u16le(bytes, at + 8) & 0x3fff;
      info.details.compression ??= 'lossy (VP8)';
    } else if (chunk.type === 'VP8L' && length >= 5 && bytes[at] === 0x2f) {
      const bits = u32le(bytes, at + 1);
      info.width ??= (bits & 0x3fff) + 1;
      info.height ??= ((bits >>> 14) & 0x3fff) + 1;
      info.details.alpha ??= ((bits >>> 28) & 1) === 1;
      info.details.compression ??= 'lossless (VP8L)';
    } else if (chunk.type === 'ANMF') info.details.frames = Number(info.details.frames ?? 0) + 1;
    else if (chunk.type === 'EXIF' && !info.exif) info.exif = parseTiff(webpTiff(bytes, chunk));
    else if (chunk.type === 'XMP ') info.hasXmp = true;
    else if (chunk.type === 'ICCP') info.hasIccProfile = true;
  }
}

function inspectGif(bytes: Uint8Array, info: ImageInfo): void {
  info.width = u16le(bytes, 6);
  info.height = u16le(bytes, 8);
  info.details.version = ascii(bytes, 3, 3);
  const packed = bytes[10] ?? 0;
  let at = 13 + ((packed & 0x80) !== 0 ? 3 * (1 << ((packed & 7) + 1)) : 0);
  const skipBlocks = () => {
    while (at < bytes.length && bytes[at] !== 0) at += bytes[at]! + 1;
    at++;
  };
  let frames = 0;
  while (at < bytes.length) {
    const block = bytes[at];
    if (block === 0x2c) {
      if (at + 10 > bytes.length) break;
      const local = bytes[at + 9]!;
      at += 10 + ((local & 0x80) !== 0 ? 3 * (1 << ((local & 7) + 1)) : 0) + 1; // descriptor, local table, LZW code size
      skipBlocks();
      frames++;
    } else if (block === 0x21) {
      if (bytes[at + 1] === 0xfe) info.details.hasComment = true;
      at += 2;
      skipBlocks();
    } else break; // 0x3b trailer, or damage
  }
  info.details.frames = frames;
  info.details.animated = frames > 1;
}

function inspectBmp(bytes: Uint8Array, info: ImageInfo): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerSize = u32le(bytes, 14);
  if (headerSize === 12) {
    info.width = u16le(bytes, 18);
    info.height = u16le(bytes, 20);
    info.details.bitsPerPixel = u16le(bytes, 24);
  } else if (bytes.length >= 30) {
    info.width = Math.abs(view.getInt32(18, true));
    info.height = Math.abs(view.getInt32(22, true));
    info.details.bitsPerPixel = u16le(bytes, 28);
    info.details.rowOrder = view.getInt32(22, true) < 0 ? 'top-down' : 'bottom-up';
  }
}

function inspectIco(bytes: Uint8Array, info: ImageInfo): void {
  const count = u16le(bytes, 4);
  const sizes: string[] = [];
  for (let i = 0; i < count && 6 + (i + 1) * 16 <= bytes.length; i++) {
    const at = 6 + i * 16;
    const [w, h] = [bytes[at]! || 256, bytes[at + 1]! || 256];
    sizes.push(`${w}x${h}`);
    if (w * h > (info.width ?? 0) * (info.height ?? 0)) { info.width = w; info.height = h; }
  }
  info.details.images = sizes.length;
  info.details.sizes = sizes.join(', ');
}

/** Colour primaries codes of an 'nclx' colour box (ITU-T H.273) that photos use. */
const PRIMARIES: Record<number, string> = { 1: 'sRGB / Rec. 709', 9: 'Rec. 2020', 11: 'DCI-P3', 12: 'Display P3' };

/**
 * HEIC and AVIF (ISO/IEC 23008-12): the size of the primary item, from the image spatial extents
 * ('ispe') property that the item property association ('ipma') gives it, and its colour ('colr'):
 * an embedded ICC profile ('prof' or 'rICC') or coded colour primaries ('nclx').
 */
function inspectHeif(bytes: Uint8Array, info: ImageInfo): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  /** The boxes inside [start, end): type, where the content starts, and the end. */
  const boxes = (start: number, end: number) => {
    const out: { type: string; body: number; end: number }[] = [];
    for (let at = start; at + 8 <= end;) {
      let size = view.getUint32(at);
      let head = 8;
      if (size === 1 && at + 16 <= end) { size = Number(view.getBigUint64(at + 8)); head = 16; } else if (size === 0) size = end - at;
      if (size < head || at + size > end) break;
      out.push({ type: ascii(bytes, at + 4, 4), body: at + head, end: at + size });
      at += size;
    }
    return out;
  };
  const meta = boxes(0, bytes.length).find((box) => box.type === 'meta');
  if (!meta) return;
  const inMeta = boxes(meta.body + 4, meta.end);
  const pitm = inMeta.find((box) => box.type === 'pitm');
  const primary = pitm ? (bytes[pitm.body] === 0 ? view.getUint16(pitm.body + 4) : view.getUint32(pitm.body + 4)) : undefined;
  const iprp = inMeta.find((box) => box.type === 'iprp');
  if (!iprp || primary === undefined) return;
  const inIprp = boxes(iprp.body, iprp.end);
  const ipco = inIprp.find((box) => box.type === 'ipco');
  const ipma = inIprp.find((box) => box.type === 'ipma');
  if (!ipco || !ipma) return;
  const properties = boxes(ipco.body, ipco.end);
  const version = bytes[ipma.body]!;
  const wideIndex = (bytes[ipma.body + 3]! & 1) === 1;
  let at = ipma.body + 4;
  const entries = view.getUint32(at);
  at += 4;
  for (let n = 0; n < entries && at < ipma.end; n++) {
    const item = version < 1 ? view.getUint16(at) : view.getUint32(at);
    at += version < 1 ? 2 : 4;
    const count = bytes[at++]!;
    for (let k = 0; k < count && at < ipma.end; k++) {
      const index = wideIndex ? view.getUint16(at) & 0x7fff : bytes[at]! & 0x7f;
      at += wideIndex ? 2 : 1;
      const property = properties[index - 1];
      if (item !== primary || !property) continue;
      if (property.type === 'ispe' && property.body + 12 <= property.end) {
        info.width = view.getUint32(property.body + 4);
        info.height = view.getUint32(property.body + 8);
      } else if (property.type === 'colr' && property.body + 4 <= property.end) {
        const kind = ascii(bytes, property.body, 4);
        if (kind === 'prof' || kind === 'rICC') info.hasIccProfile = true;
        else if (kind === 'nclx' && property.body + 6 <= property.end) {
          const code = view.getUint16(property.body + 4);
          info.details.colourPrimaries = PRIMARIES[code] ?? `code ${code}`;
        }
      }
    }
  }
}

/** Read what an image file's own headers say, without decoding pixels. */
export function inspect(bytes: Uint8Array): ImageInfo {
  const info: ImageInfo = { format: sniff(bytes), bytes: bytes.length, details: {}, hasXmp: false, hasIccProfile: false, texts: [] };
  switch (info.format) {
    case 'jpeg': inspectJpeg(bytes, info); break;
    case 'png': inspectPng(bytes, info); break;
    case 'webp': inspectWebp(bytes, info); break;
    case 'gif': inspectGif(bytes, info); break;
    case 'bmp': inspectBmp(bytes, info); break;
    case 'ico': inspectIco(bytes, info); break;
    case 'heic': case 'avif': try { inspectHeif(bytes, info); } catch { /* A damaged box: the size stays unknown. */ } break;
    case 'tiff':
      info.exif = parseTiff(bytes);
      info.width = info.exif?.width;
      info.height = info.exif?.height;
      info.hasXmp = info.exif?.hasXmp ?? false;
      info.hasIccProfile = info.exif?.hasIccProfile ?? false;
      break;
    default: break;
  }
  return info;
}
