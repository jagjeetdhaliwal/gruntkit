import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { describeSize, extensionOf, sha256, toHex } from './util.ts';
import { readZipDirectory } from './zip.ts';

// File type detection by content. Every signature here is a published magic
// number; a file that matches none of them is reported as unknown, not guessed
// from its name.

export interface Detected {
  /** Human-readable type, for example "PNG image". */
  label: string;
  mime: string;
  /** Usual extensions, lower case, without the dot; the first is the most common. */
  extensions: string[];
}

const type = (label: string, mime: string, ...extensions: string[]): Detected => ({ label, mime, extensions });

const has = (bytes: Uint8Array, offset: number, signature: readonly number[]): boolean =>
  bytes.length >= offset + signature.length && signature.every((byte, i) => bytes[offset + i] === byte);

const hasText = (bytes: Uint8Array, offset: number, text: string): boolean => {
  if (bytes.length < offset + text.length) return false;
  for (let i = 0; i < text.length; i++) if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  return true;
};

const latin1 = (bytes: Uint8Array, start: number, end: number): string => String.fromCharCode(...bytes.subarray(start, Math.min(end, bytes.length)));

const u16le = (bytes: Uint8Array, at: number) => bytes[at]! | (bytes[at + 1]! << 8);
const u16be = (bytes: Uint8Array, at: number) => (bytes[at]! << 8) | bytes[at + 1]!;
const u32le = (bytes: Uint8Array, at: number) => (bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16) | (bytes[at + 3]! << 24)) >>> 0;
const u32be = (bytes: Uint8Array, at: number) => ((bytes[at]! << 24) | (bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!) >>> 0;

const ZIP = type('ZIP archive', 'application/zip', 'zip');

const OPEN_DOCUMENT: Record<string, Detected> = {
  'application/epub+zip': type('EPUB e-book', 'application/epub+zip', 'epub'),
  'application/vnd.oasis.opendocument.text': type('OpenDocument text', 'application/vnd.oasis.opendocument.text', 'odt'),
  'application/vnd.oasis.opendocument.spreadsheet': type('OpenDocument spreadsheet', 'application/vnd.oasis.opendocument.spreadsheet', 'ods'),
  'application/vnd.oasis.opendocument.presentation': type('OpenDocument presentation', 'application/vnd.oasis.opendocument.presentation', 'odp'),
};

/** A ZIP is often a container for another format; the entry names say which. */
function zipFlavour(bytes: Uint8Array): Detected {
  // EPUB and OpenDocument store their MIME type, uncompressed, as the first entry.
  if (hasText(bytes, 30, 'mimetype') && u16le(bytes, 8) === 0 && u16le(bytes, 26) === 8) {
    const declared = OPEN_DOCUMENT[latin1(bytes, 38 + u16le(bytes, 28), 38 + u16le(bytes, 28) + u32le(bytes, 18)).trim()];
    if (declared) return declared;
  }
  let paths: string[];
  try {
    paths = readZipDirectory(bytes).map((entry) => entry.path);
  } catch {
    return ZIP;
  }
  const names = new Set(paths);
  if (names.has('[Content_Types].xml')) {
    if (paths.some((path) => path.startsWith('word/'))) return type('Word document (OOXML)', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx');
    if (paths.some((path) => path.startsWith('xl/'))) return type('Excel workbook (OOXML)', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx');
    if (paths.some((path) => path.startsWith('ppt/'))) return type('PowerPoint presentation (OOXML)', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'pptx');
  }
  if (names.has('AndroidManifest.xml') && names.has('classes.dex')) return type('Android package', 'application/vnd.android.package-archive', 'apk');
  if (names.has('META-INF/MANIFEST.MF')) return type('Java archive', 'application/java-archive', 'jar');
  return ZIP;
}

const ISO_BRANDS: Record<string, Detected> = {
  avif: type('AVIF image', 'image/avif', 'avif'),
  avis: type('AVIF image sequence', 'image/avif', 'avif'),
  heic: type('HEIC image', 'image/heic', 'heic'),
  heix: type('HEIC image', 'image/heic', 'heic'),
  mif1: type('HEIF image', 'image/heif', 'heif', 'heic'),
  msf1: type('HEIF image sequence', 'image/heif-sequence', 'heifs', 'heif'),
  'qt  ': type('QuickTime movie', 'video/quicktime', 'mov'),
  'M4A ': type('MPEG-4 audio', 'audio/mp4', 'm4a'),
  'M4B ': type('MPEG-4 audiobook', 'audio/mp4', 'm4b'),
  'M4V ': type('MPEG-4 video', 'video/x-m4v', 'm4v'),
  isom: type('MPEG-4 video', 'video/mp4', 'mp4'),
  iso2: type('MPEG-4 video', 'video/mp4', 'mp4'),
  mp41: type('MPEG-4 video', 'video/mp4', 'mp4'),
  mp42: type('MPEG-4 video', 'video/mp4', 'mp4'),
  avc1: type('MPEG-4 video', 'video/mp4', 'mp4'),
  dash: type('MPEG-4 video (DASH segment)', 'video/mp4', 'm4s', 'mp4'),
  'crx ': type('Canon CR3 raw image', 'image/x-canon-cr3', 'cr3'),
};

function isoMedia(bytes: Uint8Array): Detected {
  const brand = latin1(bytes, 8, 12);
  if (ISO_BRANDS[brand]) return ISO_BRANDS[brand];
  if (brand.startsWith('3gp')) return type('3GPP media', 'video/3gpp', '3gp');
  if (brand.startsWith('3g2')) return type('3GPP2 media', 'video/3gpp2', '3g2');
  return type(`ISO base media file (brand "${brand.trim()}")`, 'application/octet-stream');
}

/** Matroska and WebM share the EBML header; the DocType element (ID 0x4282) tells them apart. */
function ebml(bytes: Uint8Array): Detected {
  for (let i = 4; i < Math.min(bytes.length - 3, 64); i++) {
    if (bytes[i] !== 0x42 || bytes[i + 1] !== 0x82 || (bytes[i + 2]! & 0x80) === 0) continue;
    const docType = latin1(bytes, i + 3, i + 3 + (bytes[i + 2]! & 0x7f));
    if (docType === 'webm') return type('WebM video', 'video/webm', 'webm');
    if (docType === 'matroska') return type('Matroska video', 'video/x-matroska', 'mkv', 'mka');
  }
  return type('EBML document', 'application/octet-stream');
}

function binaryType(bytes: Uint8Array): Detected | null {
  if (has(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return type('PNG image', 'image/png', 'png');
  if (has(bytes, 0, [0xff, 0xd8, 0xff])) return type('JPEG image', 'image/jpeg', 'jpg', 'jpeg');
  if (hasText(bytes, 0, 'GIF87a') || hasText(bytes, 0, 'GIF89a')) return type('GIF image', 'image/gif', 'gif');
  if (hasText(bytes, 0, 'RIFF') && bytes.length >= 12) {
    if (hasText(bytes, 8, 'WEBP')) return type('WebP image', 'image/webp', 'webp');
    if (hasText(bytes, 8, 'WAVE')) return type('WAV audio', 'audio/wav', 'wav');
    if (hasText(bytes, 8, 'AVI ')) return type('AVI video', 'video/x-msvideo', 'avi');
    return type(`RIFF container (form "${latin1(bytes, 8, 12).trim()}")`, 'application/octet-stream');
  }
  if (has(bytes, 0, [0x49, 0x49, 0x2a, 0x00]) || has(bytes, 0, [0x4d, 0x4d, 0x00, 0x2a])) return type('TIFF image', 'image/tiff', 'tif', 'tiff');
  if (hasText(bytes, 0, '8BPS')) return type('Photoshop document', 'image/vnd.adobe.photoshop', 'psd');
  if (has(bytes, 0, [0x00, 0x00, 0x00, 0x0c, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a])) return type('JPEG XL image', 'image/jxl', 'jxl');
  if (has(bytes, 0, [0x00, 0x00, 0x00, 0x0c, 0x6a, 0x50, 0x20, 0x20, 0x0d, 0x0a, 0x87, 0x0a])) return type('JPEG 2000 image', 'image/jp2', 'jp2');
  if (has(bytes, 0, [0x76, 0x2f, 0x31, 0x01])) return type('OpenEXR image', 'image/x-exr', 'exr');
  if (hasText(bytes, 0, 'icns')) return type('Apple icon image', 'image/icns', 'icns');
  if (hasText(bytes, 4, 'ftyp') && bytes.length >= 12) return isoMedia(bytes);

  if (hasText(bytes, 0, '%PDF-')) return type('PDF document', 'application/pdf', 'pdf');
  if (hasText(bytes, 0, '%!PS')) return type('PostScript document', 'application/postscript', 'ps', 'eps');
  if (hasText(bytes, 0, '{\\rtf')) return type('Rich Text Format document', 'application/rtf', 'rtf');
  if (has(bytes, 0, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return type('Microsoft compound file (legacy Office document or installer)', 'application/x-ole-storage', 'doc', 'xls', 'ppt', 'msi', 'msg');

  if (has(bytes, 0, [0x50, 0x4b, 0x03, 0x04])) return zipFlavour(bytes);
  if (has(bytes, 0, [0x50, 0x4b, 0x05, 0x06])) return ZIP; // an archive with no entries
  if (has(bytes, 0, [0x1f, 0x8b, 0x08])) return type('gzip compressed data', 'application/gzip', 'gz', 'tgz');
  if (hasText(bytes, 0, 'BZh') && bytes[3]! >= 0x31 && bytes[3]! <= 0x39) return type('bzip2 compressed data', 'application/x-bzip2', 'bz2');
  if (has(bytes, 0, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00])) return type('XZ compressed data', 'application/x-xz', 'xz');
  if (has(bytes, 0, [0x28, 0xb5, 0x2f, 0xfd])) return type('Zstandard compressed data', 'application/zstd', 'zst');
  if (has(bytes, 0, [0x04, 0x22, 0x4d, 0x18])) return type('LZ4 frame', 'application/x-lz4', 'lz4');
  if (has(bytes, 0, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return type('7-Zip archive', 'application/x-7z-compressed', '7z');
  if (has(bytes, 0, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00]) || has(bytes, 0, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00])) return type('RAR archive', 'application/vnd.rar', 'rar');
  if (hasText(bytes, 0, 'MSCF')) return type('Microsoft Cabinet archive', 'application/vnd.ms-cab-compressed', 'cab');
  if (hasText(bytes, 0, '!<arch>\n')) {
    return hasText(bytes, 8, 'debian-binary') ? type('Debian package', 'application/vnd.debian.binary-package', 'deb') : type('ar archive', 'application/x-archive', 'a', 'ar');
  }
  if (hasText(bytes, 257, 'ustar')) return type('tar archive', 'application/x-tar', 'tar');
  if (hasText(bytes, 0x8001, 'CD001')) return type('ISO 9660 disc image', 'application/x-iso9660-image', 'iso');

  if (hasText(bytes, 0, 'OggS')) return type('Ogg media', 'application/ogg', 'ogg', 'oga', 'ogv', 'opus');
  if (hasText(bytes, 0, 'fLaC')) return type('FLAC audio', 'audio/flac', 'flac');
  if (hasText(bytes, 0, 'ID3')) return type('MP3 audio (ID3v2 tag)', 'audio/mpeg', 'mp3');
  if (hasText(bytes, 0, 'MThd')) return type('MIDI audio', 'audio/midi', 'mid', 'midi');
  if (hasText(bytes, 0, 'FORM') && (hasText(bytes, 8, 'AIFF') || hasText(bytes, 8, 'AIFC'))) return type('AIFF audio', 'audio/aiff', 'aiff', 'aif');
  if (has(bytes, 0, [0x1a, 0x45, 0xdf, 0xa3])) return ebml(bytes);
  if (hasText(bytes, 0, 'FLV\x01')) return type('Flash video', 'video/x-flv', 'flv');

  if (hasText(bytes, 0, 'wOFF')) return type('WOFF font', 'font/woff', 'woff');
  if (hasText(bytes, 0, 'wOF2')) return type('WOFF2 font', 'font/woff2', 'woff2');
  if (hasText(bytes, 0, 'OTTO')) return type('OpenType font (CFF outlines)', 'font/otf', 'otf');
  if (hasText(bytes, 0, 'ttcf')) return type('OpenType font collection', 'font/collection', 'ttc', 'otc');
  // TrueType starts with version 1.0, which is too short to trust alone: also require a plausible table count.
  if ((has(bytes, 0, [0x00, 0x01, 0x00, 0x00]) || hasText(bytes, 0, 'true')) && bytes.length >= 12) {
    const tables = u16be(bytes, 4);
    if (tables > 0 && tables <= 128 && bytes.length >= 12 + tables * 16) return type('TrueType font', 'font/ttf', 'ttf');
  }

  if (has(bytes, 0, [0x7f, 0x45, 0x4c, 0x46])) return type('ELF executable or library', 'application/x-elf');
  if (hasText(bytes, 0, 'MZ') && bytes.length >= 0x40) {
    const header = u32le(bytes, 0x3c);
    return hasText(bytes, header, 'PE\0\0')
      ? type('Windows PE executable or library', 'application/vnd.microsoft.portable-executable', 'exe', 'dll', 'sys')
      : type('DOS MZ executable', 'application/x-msdos-program', 'exe');
  }
  for (const signature of [[0xfe, 0xed, 0xfa, 0xce], [0xfe, 0xed, 0xfa, 0xcf], [0xce, 0xfa, 0xed, 0xfe], [0xcf, 0xfa, 0xed, 0xfe]]) {
    if (has(bytes, 0, signature)) return type('Mach-O executable or library', 'application/x-mach-binary');
  }
  // 0xCAFEBABE opens both Java classes and Mach-O universal binaries. The next word is the class-file
  // version (45 or more) for Java, and the number of architectures (a handful) for Mach-O.
  if (has(bytes, 0, [0xca, 0xfe, 0xba, 0xbe]) && bytes.length >= 8) {
    return u32be(bytes, 4) >= 45
      ? type('Java class file', 'application/java-vm', 'class')
      : type('Mach-O universal binary', 'application/x-mach-binary');
  }
  if (has(bytes, 0, [0x00, 0x61, 0x73, 0x6d])) return type('WebAssembly module', 'application/wasm', 'wasm');
  if (hasText(bytes, 0, 'dex\n') && bytes[7] === 0) return type('Android Dalvik executable', 'application/vnd.android.dex', 'dex');
  if (has(bytes, 0, [0x4c, 0x00, 0x00, 0x00, 0x01, 0x14, 0x02, 0x00])) return type('Windows shortcut', 'application/x-ms-shortcut', 'lnk');

  if (hasText(bytes, 0, 'SQLite format 3\0')) return type('SQLite database', 'application/vnd.sqlite3', 'sqlite', 'db', 'sqlite3');
  if (hasText(bytes, 0, 'PAR1')) return type('Apache Parquet file', 'application/vnd.apache.parquet', 'parquet');
  if (hasText(bytes, 0, 'bplist00')) return type('Apple binary property list', 'application/x-bplist', 'plist');
  if (has(bytes, 0, [0xd4, 0xc3, 0xb2, 0xa1]) || has(bytes, 0, [0xa1, 0xb2, 0xc3, 0xd4])) return type('pcap packet capture', 'application/vnd.tcpdump.pcap', 'pcap');
  if (hasText(bytes, 0, 'GKENCF1\0')) return type('Gruntkit encrypted file', 'application/octet-stream', 'gkenc');

  // Two-byte and reserved-zero signatures: only accepted with supporting header fields.
  if (hasText(bytes, 0, 'BM') && bytes.length >= 26 && u32le(bytes, 6) === 0 && [12, 40, 52, 56, 64, 108, 124].includes(u32le(bytes, 14))) return type('BMP image', 'image/bmp', 'bmp');
  if (has(bytes, 0, [0x00, 0x00, 0x01, 0x00]) && bytes.length >= 22 && u16le(bytes, 4) > 0 && u16le(bytes, 4) <= 256 && bytes[9] === 0 && u32le(bytes, 18) >= 6 + 16 * u16le(bytes, 4)) {
    return type('Windows icon', 'image/x-icon', 'ico');
  }
  if ((has(bytes, 0, [0xff, 0xfb]) || has(bytes, 0, [0xff, 0xfa]) || has(bytes, 0, [0xff, 0xf3]) || has(bytes, 0, [0xff, 0xf2])) && bytes.length >= 4 && (bytes[2]! & 0xf0) !== 0xf0 && (bytes[2]! & 0x0c) !== 0x0c) {
    return type('MP3 audio', 'audio/mpeg', 'mp3');
  }
  return null;
}

export interface TextInfo {
  encoding: 'ASCII' | 'UTF-8' | 'UTF-8 with BOM' | 'UTF-16LE' | 'UTF-16BE';
  text: string;
}

const SNIFF_LIMIT = 8 * 1024 * 1024;

/** Decide whether the bytes are text: a Unicode BOM, or valid UTF-8 without control characters other than tab, newline, form feed, carriage return and escape. */
export function readText(bytes: Uint8Array): TextInfo | null {
  if (bytes.length === 0) return null;
  const sample = bytes.length > SNIFF_LIMIT ? bytes.subarray(0, SNIFF_LIMIT) : bytes;
  const utf16 = has(bytes, 0, [0xff, 0xfe]) ? 'UTF-16LE' : has(bytes, 0, [0xfe, 0xff]) ? 'UTF-16BE' : null;
  if (utf16 && bytes.length % 2 === 0) {
    try {
      const text = new TextDecoder(utf16.toLowerCase(), { fatal: true }).decode(sample.subarray(0, sample.length - (sample.length % 2)), { stream: true });
      if (!text.includes('\0')) return { encoding: utf16, text };
    } catch { /* not UTF-16 after all */ }
    return null;
  }
  let ascii = true;
  for (let i = 0; i < sample.length; i++) {
    const byte = sample[i]!;
    if (byte >= 0x80) ascii = false;
    else if ((byte < 0x20 && byte !== 9 && byte !== 10 && byte !== 12 && byte !== 13 && byte !== 27) || byte === 0x7f) return null;
  }
  const bom = has(bytes, 0, [0xef, 0xbb, 0xbf]);
  if (ascii) return { encoding: 'ASCII', text: latin1Text(sample) };
  try {
    // `stream` tolerates a multi-byte character cut by the sample limit; a complete file must decode fully.
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });
    const text = decoder.decode(sample, { stream: sample !== bytes });
    return { encoding: bom ? 'UTF-8 with BOM' : 'UTF-8', text };
  } catch {
    return null;
  }
}

function latin1Text(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return out;
}

const PLAIN_TEXT = type('Plain text', 'text/plain', 'txt');

function textType(info: TextInfo, complete: boolean): Detected {
  const head = info.text.slice(0, 2048).trimStart();
  const lower = head.toLowerCase();
  if (head.startsWith('<?xml') || lower.startsWith('<svg')) {
    return /<svg[\s>]/i.test(head) ? type('SVG image', 'image/svg+xml', 'svg') : type('XML document', 'application/xml', 'xml');
  }
  if (lower.startsWith('<!doctype html') || lower.startsWith('<html')) return type('HTML document', 'text/html', 'html', 'htm');
  if (head.startsWith('-----BEGIN ')) return type('PEM-encoded data', 'application/x-pem-file', 'pem', 'crt', 'key');
  if (head.startsWith('#!')) return type('Script with a "#!" interpreter line', 'text/plain');
  if (complete && (head.startsWith('{') || head.startsWith('['))) {
    try {
      JSON.parse(info.text);
      return type('JSON document', 'application/json', 'json');
    } catch { /* not JSON */ }
  }
  return PLAIN_TEXT;
}

export interface Detection {
  /** Null when no signature matched and the content is not text. */
  detected: Detected | null;
  text: TextInfo | null;
}

export function detect(bytes: Uint8Array): Detection {
  const binary = binaryType(bytes);
  if (binary) return { detected: binary, text: null };
  const text = readText(bytes);
  return { detected: text ? textType(text, bytes.length <= SNIFF_LIMIT) : null, text };
}

/** Pixel size read from the header of the common raster formats, or null. */
export function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (has(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) && hasText(bytes, 12, 'IHDR') && bytes.length >= 24) {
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

/** Shannon entropy of the byte values, in bits per byte (0 = one repeated value, 8 = uniformly random). */
export function entropy(bytes: Uint8Array): number {
  if (bytes.length === 0) return 0;
  const counts = new Uint32Array(256);
  for (let i = 0; i < bytes.length; i++) counts[bytes[i]!]!++;
  let bits = 0;
  for (const count of counts) {
    if (count === 0) continue;
    const p = count / bytes.length;
    bits -= p * Math.log2(p);
  }
  return bits;
}

function lineInfo(text: string): { lines: number; lineEndings: string } {
  const crlf = text.match(/\r\n/g)?.length ?? 0;
  const lf = (text.match(/\n/g)?.length ?? 0) - crlf;
  const cr = (text.match(/\r/g)?.length ?? 0) - crlf;
  const kinds = [crlf && 'CRLF', lf && 'LF', cr && 'CR'].filter(Boolean) as string[];
  const breaks = crlf + lf + cr;
  // A final line without a terminator still counts as a line.
  const lines = text === '' ? 0 : breaks + (/[\r\n]$/.test(text) ? 0 : 1);
  return { lines, lineEndings: kinds.length === 0 ? 'none' : kinds.length === 1 ? kinds[0]! : `mixed (${kinds.join(', ')})` };
}

export const fileInspect: Engine = {
  id: 'file-inspect',
  params: {
    inputs: { type: 'file', multiple: true, description: 'One or more files to examine.', required: true },
    focus: { type: 'enum', values: ['full', 'type'], description: 'full: type, text or binary details, entropy, checksum and first bytes. type: the detected type only.', default: 'full' },
  },
  async run({ inputs, focus }) {
    const reports: Record<string, unknown>[] = [];
    const blocks: string[] = [];
    for (const file of inputs as FileData[]) {
      const { bytes } = file;
      const { detected, text } = detect(bytes);
      const extension = extensionOf(file.name);
      const empty = bytes.length === 0;
      // A text file is free to carry another extension (.md, .csv, .geojson), so text types never report a mismatch.
      const agrees = detected && extension !== '' && detected !== PLAIN_TEXT && detected.extensions.length > 0 ? detected.extensions.includes(extension) : null;
      const extensionMatches = agrees === false && text ? null : agrees;
      const report: Record<string, unknown> = {
        name: file.name,
        size: bytes.length,
        type: empty ? 'empty file' : detected?.label ?? 'unknown',
        mime: detected?.mime ?? null,
        extensions: detected?.extensions ?? [],
        extension: extension || null,
        extensionMatches,
      };
      const lines = [
        `name: ${file.name}`,
        `size: ${describeSize(bytes.length)}`,
        `type: ${report.type}`,
        `mime: ${detected?.mime ?? 'unknown'}`,
        `usual extensions: ${detected?.extensions.length ? detected.extensions.map((item) => `.${item}`).join(', ') : 'n/a'}`,
        `extension matches content: ${extensionMatches === null ? 'n/a' : extensionMatches ? 'yes' : `no (named .${extension})`}`,
      ];
      if (focus === 'full') {
        report.content = empty ? 'empty' : text ? 'text' : 'binary';
        lines.push(`content: ${report.content}`);
        if (text) {
          const truncated = bytes.length > SNIFF_LIMIT;
          const info = lineInfo(text.text.replace(/^﻿/, ''));
          report.encoding = text.encoding;
          lines.push(`encoding: ${text.encoding}`);
          if (!truncated) {
            Object.assign(report, info);
            lines.push(`lines: ${info.lines}`, `line endings: ${info.lineEndings}`);
          }
        }
        const size = imageSize(bytes);
        if (size) {
          report.width = size.width;
          report.height = size.height;
          lines.push(`image size: ${size.width} x ${size.height} px`);
        }
        report.entropy = Number(entropy(bytes).toFixed(4));
        report.sha256 = await sha256(bytes);
        report.firstBytes = toHex(bytes.subarray(0, 16));
        lines.push(`entropy: ${(report.entropy as number).toFixed(4)} bits per byte`, `sha256: ${report.sha256}`, `first bytes: ${(report.firstBytes as string).match(/../g)?.join(' ') ?? '(none)'}`);
      }
      reports.push(report);
      blocks.push(lines.join('\n'));
    }
    if (reports.length === 0) throw new ToolError('Give at least one file');
    return { text: blocks.join('\n\n'), data: { files: reports } };
  },
};
