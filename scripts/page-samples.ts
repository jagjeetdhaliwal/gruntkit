// The sample files a page named for a format is shown with, and the check that a sample is that format.
//
// A page under another name says what goes in: /webp-to-jpg takes a WebP. The tool behind it (image-to-jpg) has
// examples of its own, written with whatever sample came to hand (a PNG), and a WebP page must not show a PNG
// turned into a JPG. So the build keeps one sample for each format a page is named for, and runs the tool's
// example with that sample in place of its own (scripts/prerender.ts). A sample comes from one of three places:
//
//   FIXTURES     a sample the examples already have (src/examples/fixtures.ts)
//   MADE         made here on every build by an encoder of the project's that runs inside Node, from such a sample:
//                the same source and the same packages give the same bytes
//   CHECKED_IN   a file in scripts/page-samples/, made once by scripts/make-page-samples.ts with the project's
//                converters and its media runner (FFmpeg), for the formats only FFmpeg writes: made at build
//                time, its bytes would follow the FFmpeg that happens to be installed
//
// Whatever its name and wherever it came from, a sample is shown on a page only if sampleIs() says its bytes are
// the format: by the file inspector's own reading of the first bytes (src/engines/files/detect.ts), and, for what
// the inspector takes for a wider family or does not know, by the signatures below.
import { readFileSync } from 'node:fs';
import { detect } from '../src/engines/files/detect.ts';
import { fixtures } from '../src/examples/fixtures.ts';
import type { FixtureRef } from '../src/examples/types.ts';
import type { Platform } from '../src/platform.ts';
import { runTool, type Args, type FileData } from '../src/registry.ts';
import { tools } from '../src/tools.ts';

export const SAMPLES_DIR = new URL('./page-samples/', import.meta.url);

/** File endings and words that name one format. */
const SAME_FORMAT: Record<string, string> = { jpeg: 'jpg', tif: 'tiff', htm: 'html', yml: 'yaml', markdown: 'md', text: 'txt', word: 'docx', excel: 'xlsx', powerpoint: 'pptx', midi: 'mid', vcard: 'vcf', aif: 'aiff', igs: 'iges', stp: 'step', m2ts: 'mts' };
/** One word for a format, whichever of its names is given. */
export const format = (word: string): string => SAME_FORMAT[word.toLowerCase()] ?? word.toLowerCase();

// ----- where a sample of a format comes from -----

/** Formats a sample of the examples already is: the fixture's name. */
export const FIXTURES: Record<string, string> = { png: 'png', jpg: 'jpeg', webp: 'webp', svg: 'svg', gif: 'gif-animated', mp3: 'media-mp3', csv: 'csv', otf: 'font-otf', iges: 'iges-box' };

const tool = (id: string) => {
  const found = tools.find((each) => each.id === id);
  if (!found) throw new Error(`page samples: no tool "${id}"`);
  return found;
};
const fixture = async (name: string, platform: Platform): Promise<FileData> => {
  const make = fixtures[name];
  if (!make) throw new Error(`page samples: no fixture "${name}"`);
  return make(platform);
};
/** The one file a tool of the project's makes from a sample. */
const converted = async (id: string, from: string, args: Args, platform: Platform): Promise<FileData> => {
  const result = await runTool(tool(id), { input: await fixture(from, platform), ...args }, platform);
  const file = result.files?.[0];
  if (!file) throw new Error(`page samples: ${id} wrote no file`);
  return file;
};

/** Formats made on each build, inside Node, from a sample of the examples. */
export const MADE: Record<string, { how: string; make(platform: Platform): Promise<FileData> }> = {
  avif: { how: 'image-convert, from the PNG sample', make: (platform) => converted('image-convert', 'png', { format: 'avif' }, platform) },
  bmp: { how: 'image-to-bmp, from the PNG sample', make: (platform) => converted('image-to-bmp', 'png', {}, platform) },
  cur: {
    // A cursor file is an icon file whose header says 2 where an icon's says 1, and whose two fields for colour
    // planes and bits a pixel hold the pixel the pointer points with instead. Nothing else differs.
    how: 'the icon sample (image-to-ico\'s format), with the header fields that make an icon a cursor: type 2, and the pointing pixel at 0,0',
    make: async (platform) => {
      const bytes = (await fixture('ico', platform)).bytes.slice();
      bytes[2] = 2;
      const images = bytes[4]! | (bytes[5]! << 8);
      for (let entry = 6; entry < 6 + images * 16; entry += 16) bytes.fill(0, entry + 4, entry + 8);
      return { name: 'pointer.cur', type: 'application/octet-stream', bytes };
    },
  },
  amr: {
    // An AMR file is "#!AMR" and a line feed, then a frame for every 20 ms: one byte that says which of the eight
    // bit rates the frame is coded at (and that it is a good one), then its bits. Nothing here writes the format
    // (FFmpeg only reads it), so the sample is the plainest file there is: fifty frames at 4.75 kbit/s, 12 bytes
    // each, with every bit 0, which a decoder plays as a second of near silence.
    how: 'written here byte by byte: the header and fifty frames of the 4.75 kbit/s mode with every bit 0, one second of near silence',
    make: async () => {
      const header = new TextEncoder().encode('#!AMR\n');
      const bytes = new Uint8Array(header.length + 50 * 13);
      bytes.set(header);
      for (let frame = 0; frame < 50; frame++) bytes[header.length + frame * 13] = 0x04;
      return { name: 'silence.amr', type: 'audio/amr', bytes };
    },
  },
};

/**
 * Formats kept as files in scripts/page-samples/: the name a page shows the file under. On disk each has ".bin"
 * after it, so that no program takes clip.mts for TypeScript. scripts/make-page-samples.ts says how each was made.
 */
export const CHECKED_IN: Record<string, string> = {
  m4a: 'tone.m4a', flac: 'tone.flac', ogg: 'tone.ogg', opus: 'tone.opus', aac: 'tone.aac', wma: 'tone.wma', aiff: 'tone.aiff',
  mov: 'clip.mov', webm: 'clip.webm', mkv: 'clip.mkv', avi: 'clip.avi', wmv: 'clip.wmv', flv: 'clip.flv', '3gp': 'clip.3gp', mts: 'clip.mts',
};

/** The start of the name an example's arguments call a made or checked-in sample by, in place of a fixture's. */
const OWN = 'page-sample:';

/** What stands for a sample of a format in an example's arguments, or undefined when the build has none. */
export function sampleOf(word: string): FixtureRef | undefined {
  const wanted = format(word);
  if (wanted in FIXTURES) return { fixture: FIXTURES[wanted]! };
  return wanted in MADE || wanted in CHECKED_IN ? { fixture: `${OWN}${wanted}` } : undefined;
}

/** A sample file by the name an example's arguments call it: a fixture, or one of this file's own. */
export async function sampleFile(name: string, platform: Platform): Promise<FileData> {
  if (!name.startsWith(OWN)) return fixture(name, platform);
  const wanted = name.slice(OWN.length);
  if (wanted in MADE) return MADE[wanted]!.make(platform);
  const file = CHECKED_IN[wanted];
  if (!file) throw new Error(`page samples: no sample of "${wanted}"`);
  return { name: file, type: 'application/octet-stream', bytes: new Uint8Array(readFileSync(new URL(`${file}.bin`, SAMPLES_DIR))) };
}

// ----- is a sample the format a page names? -----

const text = (bytes: Uint8Array, at: number, length: number): string => String.fromCharCode(...bytes.subarray(at, at + length));
const starts = (bytes: Uint8Array, ...first: number[]): boolean => first.every((byte, at) => bytes[at] === byte);
const holds = (bytes: Uint8Array, wanted: number[], within: number): boolean => {
  const end = Math.min(bytes.length, within) - wanted.length;
  for (let at = 0; at <= end; at++) if (wanted.every((byte, i) => bytes[at + i] === byte)) return true;
  return false;
};
/** The 16 bytes every Windows Media (ASF) file starts with, and the 16 that mark a stream of pictures in one. */
const ASF = [0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11, 0xa6, 0xd9, 0x00, 0xaa, 0x00, 0x62, 0xce, 0x6c];
const ASF_VIDEO = [0xc0, 0xef, 0x19, 0xbc, 0x4d, 0x5b, 0xcf, 0x11, 0xa8, 0xfd, 0x00, 0x80, 0x5f, 0x5c, 0x44, 0x2b];
/** True for a TIFF whose first directory holds a tag. */
function tiffTag(bytes: Uint8Array, wanted: number): boolean {
  const little = starts(bytes, 0x49, 0x49, 0x2a, 0x00);
  if (!little && !starts(bytes, 0x4d, 0x4d, 0x00, 0x2a)) return false;
  const u16 = (at: number) => (little ? bytes[at]! | (bytes[at + 1]! << 8) : (bytes[at]! << 8) | bytes[at + 1]!);
  const u32 = (at: number) => (little ? u16(at) + u16(at + 2) * 65536 : u16(at) * 65536 + u16(at + 2));
  const directory = u32(4);
  if (directory + 2 > bytes.length) return false;
  for (let entry = directory + 2, left = u16(directory); left > 0 && entry + 12 <= bytes.length; entry += 12, left -= 1) if (u16(entry) === wanted) return true;
  return false;
}

/**
 * Formats the file inspector reads as a wider family (a cursor as nothing, Opus as any Ogg file, a camera's DNG as
 * TIFF) or has no signature for: the first bytes that make a file one of them.
 */
const SIGNED: Record<string, (bytes: Uint8Array) => boolean> = {
  // An icon file's header with 2 for its type, and at least one image.
  cur: (bytes) => starts(bytes, 0, 0, 2, 0) && (bytes[4]! | (bytes[5]! << 8)) > 0,
  // An ADTS frame: twelve set bits, then a layer of 0 (an MP3 frame has another).
  aac: (bytes) => bytes[0] === 0xff && (bytes[1]! & 0xf6) === 0xf0,
  wma: (bytes) => starts(bytes, ...ASF) && !holds(bytes, ASF_VIDEO, 8192),
  wmv: (bytes) => starts(bytes, ...ASF) && holds(bytes, ASF_VIDEO, 8192),
  amr: (bytes) => text(bytes, 0, 5) === '#!AMR',
  // A transport stream: 0x47 opens every 188-byte packet, or every 192-byte one of a camcorder's file after its 4-byte time code.
  mts: (bytes) => [0, 188, 376].every((at) => bytes[at] === 0x47) || [4, 196, 388].every((at) => bytes[at] === 0x47),
  opus: (bytes) => text(bytes, 0, 4) === 'OggS' && text(bytes, 28, 8) === 'OpusHead',
  // DNGVersion, in the first directory of a TIFF.
  dng: (bytes) => tiffTag(bytes, 0xc612),
  // Truevision TGA has no signature: its header must hold values the format allows.
  tga: (bytes) => bytes.length >= 18 && bytes[1]! <= 1 && [1, 2, 3, 9, 10, 11].includes(bytes[2]!) && [8, 15, 16, 24, 32].includes(bytes[16]!) && (bytes[12]! | bytes[13]!) > 0 && (bytes[14]! | bytes[15]!) > 0,
  ppm: (bytes) => /^P[1-6]\s/.test(text(bytes, 0, 3)),
  jxl: (bytes) => starts(bytes, 0xff, 0x0a) || (starts(bytes, 0, 0, 0, 0x0c) && text(bytes, 4, 4) === 'JXL '),
  mobi: (bytes) => text(bytes, 60, 8) === 'BOOKMOBI',
};

/**
 * Formats that are another format with an ending of their own (a comic book is a RAR or a ZIP) or plain text with
 * no signature (CSV): what the file inspector must find, and, where such a file opens in a fixed way, how.
 */
const CARRIED: Record<string, { inside: string; opens?: RegExp }> = {
  cbr: { inside: 'rar' }, cbz: { inside: 'zip' }, kmz: { inside: 'zip' },
  gpx: { inside: 'xml', opens: /<gpx[\s>]/ }, fb2: { inside: 'xml', opens: /<FictionBook[\s>]/ },
  csv: { inside: 'txt' }, md: { inside: 'txt' }, obj: { inside: 'txt', opens: /^(#.*\n|\s)*(v|vn|vt|o|g|mtllib|f) /m },
  step: { inside: 'txt', opens: /^ISO-10303-21;/ }, vcf: { inside: 'txt', opens: /^BEGIN:VCARD/i },
  // The first line of an IGES file: 72 columns of text, S for the start section, and 1 at the end of the 80.
  iges: { inside: 'txt', opens: /^.{72}S {6}1\r?\n/ },
};

/**
 * True when a file's bytes are the format a page names, whatever the file is called. Told from its first bytes:
 * by a signature above, else by the file inspector naming the format, else (a format carried inside another) by
 * the inspector naming that one while the file has the format's own ending and opening.
 */
export function sampleIs(word: string, file: { name: string; bytes: Uint8Array }): boolean {
  const wanted = format(word);
  const signed = SIGNED[wanted];
  if (signed) return signed(file.bytes);
  const named = new Set((detect(file.bytes).detected?.extensions ?? []).map(format));
  if (named.has(wanted)) return true;
  const carried = CARRIED[wanted];
  if (!carried || !named.has(carried.inside)) return false;
  const ending = format(file.name.slice(file.name.lastIndexOf('.') + 1));
  return ending === wanted && (!carried.opens || carried.opens.test(new TextDecoder().decode(file.bytes.subarray(0, 4096))));
}
