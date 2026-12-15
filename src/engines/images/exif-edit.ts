// Changing metadata in place: EXIF tags (dates, author, GPS) and the print
// resolution (DPI). The compressed image data is never touched; only the
// metadata block is rewritten, so there is no loss of quality.
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { jpegSegments, parseTiff, pngChunk, pngChunks, sniff, type Exif } from './formats.ts';

// ------------------------------------------------------------- TIFF editing

const TYPE_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];

interface RawEntry { tag: number; type: number; count: number; field: Uint8Array; valueAt?: number; size: number }
interface Ifd { at: number; entries: RawEntry[]; next: number }

/** A new value for a tag: type, count and the value bytes in the block's byte order. */
interface Value { type: number; count: number; bytes: Uint8Array }

/** Per IFD: tag -> new value, or null to delete the tag. */
export interface TiffEdits { ifd0: Map<number, Value | null>; exif: Map<number, Value | null>; gps: Map<number, Value | null> | 'remove' }

const POINTER = { exif: 0x8769, gps: 0x8825 } as const;

function readIfd(tiff: Uint8Array, view: DataView, le: boolean, at: number): Ifd | undefined {
  if (at < 8 || at + 2 > tiff.length) return undefined;
  const count = view.getUint16(at, le);
  if (at + 2 + count * 12 + 4 > tiff.length) return undefined;
  const entries: RawEntry[] = [];
  for (let i = 0; i < count; i++) {
    const e = at + 2 + i * 12;
    const type = view.getUint16(e + 2, le);
    const n = view.getUint32(e + 4, le);
    const size = (TYPE_SIZE[type] ?? 1) * n;
    const valueAt = size > 4 ? view.getUint32(e + 8, le) : undefined;
    entries.push({ tag: view.getUint16(e, le), type, count: n, field: tiff.slice(e + 8, e + 12), size, ...(valueAt !== undefined ? { valueAt } : {}) });
  }
  return { at, entries, next: view.getUint32(at + 2 + count * 12, le) };
}

/** Value helpers, in the byte order of the block being edited. */
export const tiffValue = {
  ascii: (text: string): Value => { const bytes = new TextEncoder().encode(`${text}\0`); return { type: 2, count: bytes.length, bytes }; },
  short: (value: number, le: boolean): Value => { const bytes = new Uint8Array(2); new DataView(bytes.buffer).setUint16(0, value, le); return { type: 3, count: 1, bytes }; },
  rationals: (pairs: [number, number][], le: boolean): Value => {
    const bytes = new Uint8Array(pairs.length * 8);
    const view = new DataView(bytes.buffer);
    pairs.forEach(([n, d], i) => { view.setUint32(i * 8, n, le); view.setUint32(i * 8 + 4, d, le); });
    return { type: 5, count: pairs.length, bytes };
  },
  bytes: (list: number[]): Value => ({ type: 1, count: list.length, bytes: Uint8Array.from(list) }),
};

/** The smallest valid TIFF block: big-endian, one empty IFD. */
export const emptyTiff = (): Uint8Array => Uint8Array.from([0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);

/**
 * Apply edits to a TIFF block. Untouched data stays where it is (so maker notes,
 * whose internal offsets assume their position, keep working); every IFD that
 * changes is written anew at the end, and the bytes of replaced or deleted
 * values and of the old IFD tables are zeroed so no old value is left behind.
 */
export function editTiff(tiff: Uint8Array, edits: TiffEdits): Uint8Array {
  const order = String.fromCharCode(tiff[0]!, tiff[1]!);
  if (order !== 'II' && order !== 'MM') throw new ToolError('The EXIF block is damaged: it does not start with a TIFF byte-order mark');
  const le = order === 'II';
  const parts: Uint8Array[] = [tiff.slice()];
  let length = tiff.length;
  const base = parts[0]!;
  const baseView = new DataView(base.buffer);
  const ifd0 = readIfd(base, baseView, le, baseView.getUint32(4, le));
  if (!ifd0) throw new ToolError('The EXIF block is damaged: its first directory cannot be read');

  const zero = (at: number, size: number) => { if (at >= 8 && at + size <= base.length) base.fill(0, at, at + size); };
  const zeroTable = (ifd: Ifd) => zero(ifd.at, 2 + ifd.entries.length * 12 + 4);
  const append = (bytes: Uint8Array): number => {
    if (length % 2) { parts.push(new Uint8Array(1)); length++; }
    const at = length;
    parts.push(bytes);
    length += bytes.length;
    return at;
  };
  const fieldFor = (value: Value): { field: Uint8Array; valueAt?: number } => {
    if (value.bytes.length <= 4) { const field = new Uint8Array(4); field.set(value.bytes); return { field }; }
    const valueAt = append(value.bytes);
    const field = new Uint8Array(4);
    new DataView(field.buffer).setUint32(0, valueAt, le);
    return { field, valueAt };
  };
  const longValue = (value: number): Value => { const bytes = new Uint8Array(4); new DataView(bytes.buffer).setUint32(0, value, le); return { type: 4, count: 1, bytes }; };
  /** Write a directory with these changes; returns its new offset. */
  const rewrite = (ifd: Ifd | undefined, changes: Map<number, Value | null>): number => {
    const entries = new Map((ifd?.entries ?? []).map((entry) => [entry.tag, entry]));
    for (const [tag, value] of changes) {
      const old = entries.get(tag);
      if (old?.valueAt !== undefined) zero(old.valueAt, old.size);
      if (value === null) { entries.delete(tag); continue; }
      const placed = fieldFor(value);
      entries.set(tag, { tag, type: value.type, count: value.count, size: value.bytes.length, ...placed });
    }
    if (ifd) zeroTable(ifd);
    const sorted = [...entries.values()].sort((a, b) => a.tag - b.tag);
    const table = new Uint8Array(2 + sorted.length * 12 + 4);
    const view = new DataView(table.buffer);
    view.setUint16(0, sorted.length, le);
    sorted.forEach((entry, i) => {
      const at = 2 + i * 12;
      view.setUint16(at, entry.tag, le);
      view.setUint16(at + 2, entry.type, le);
      view.setUint32(at + 4, entry.count, le);
      table.set(entry.field, at + 8);
    });
    view.setUint32(2 + sorted.length * 12, ifd?.next ?? 0, le);
    return append(table);
  };
  const pointer = (ifd: Ifd, tag: number): number | undefined => {
    const entry = ifd.entries.find((item) => item.tag === tag);
    return entry && (entry.type === 4 || entry.type === 13) ? new DataView(entry.field.buffer).getUint32(0, le) : undefined;
  };

  const ifd0Changes = new Map(edits.ifd0);
  if (edits.exif.size > 0) {
    const at = pointer(ifd0, POINTER.exif);
    const exif = at !== undefined ? readIfd(base, baseView, le, at) : undefined;
    const changes = new Map(edits.exif);
    // A new EXIF directory states its version, as the standard requires.
    if (!exif && [...changes.values()].some(Boolean)) changes.set(0x9000, { type: 7, count: 4, bytes: new TextEncoder().encode('0232') });
    ifd0Changes.set(POINTER.exif, longValue(rewrite(exif, changes)));
  }
  const gpsAt = pointer(ifd0, POINTER.gps);
  const oldGps = gpsAt !== undefined ? readIfd(base, baseView, le, gpsAt) : undefined;
  if (edits.gps === 'remove' || (edits.gps.size > 0 && oldGps)) {
    // GPS is replaced as a whole: every old value and the old table are wiped.
    if (oldGps) {
      for (const entry of oldGps.entries) if (entry.valueAt !== undefined) zero(entry.valueAt, entry.size);
      zeroTable(oldGps);
    }
    if (edits.gps === 'remove') ifd0Changes.set(POINTER.gps, null);
  }
  if (edits.gps !== 'remove' && edits.gps.size > 0) {
    const fresh = new Map([...edits.gps].filter(([, value]) => value !== null));
    ifd0Changes.set(POINTER.gps, longValue(rewrite(undefined, fresh)));
  }
  if (ifd0Changes.size > 0) {
    const at = rewrite(ifd0, ifd0Changes);
    baseView.setUint32(4, at, le);
  }
  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

// ------------------------------------------------------- finding the block

interface Located { tiff: Uint8Array | undefined; replace(tiff: Uint8Array): Uint8Array }

/** The EXIF block of a JPEG or PNG and a way to put a new one in its place. */
function locateExif(file: FileData): Located {
  const bytes = file.bytes;
  const kind = sniff(bytes);
  if (kind === 'jpeg') {
    const { segments } = jpegSegments(bytes);
    const isExif = (s: { marker: number; start: number }) => s.marker === 0xe1 && String.fromCharCode(...bytes.subarray(s.start + 4, s.start + 10)) === 'Exif\0\0';
    const found = segments.find((s, i) => isExif(s) && !segments.slice(0, i).some((p) => p.marker === 0xda));
    const jfif = segments[0]?.marker === 0xe0 ? segments[0] : undefined;
    return {
      tiff: found ? bytes.subarray(found.start + 10, found.end) : undefined,
      replace(tiff) {
        if (tiff.length + 8 > 0xffff) throw new ToolError(`The new EXIF block is ${tiff.length} bytes, over the 65,527 a JPEG segment can hold`);
        const segment = new Uint8Array(10 + tiff.length);
        segment.set([0xff, 0xe1, (tiff.length + 8) >> 8, (tiff.length + 8) & 0xff, 0x45, 0x78, 0x69, 0x66, 0, 0]);
        segment.set(tiff, 10);
        const [cutFrom, cutTo] = found ? [found.start, found.end] : jfif ? [jfif.end, jfif.end] : [2, 2];
        return concat([bytes.subarray(0, cutFrom), segment, bytes.subarray(cutTo)]);
      },
    };
  }
  if (kind === 'png') {
    const { chunks } = pngChunks(bytes);
    const found = chunks.find((chunk) => chunk.type === 'eXIf');
    const ihdr = chunks[0]!;
    return {
      tiff: found ? bytes.subarray(found.dataStart, found.dataEnd) : undefined,
      replace(tiff) {
        const [cutFrom, cutTo] = found ? [found.start, found.end] : [ihdr.end, ihdr.end];
        return concat([bytes.subarray(0, cutFrom), pngChunk('eXIf', tiff), bytes.subarray(cutTo)]);
      },
    };
  }
  throw new ToolError(`${file.name}: EXIF can be edited in JPEG and PNG files${kind === 'unknown' ? '; this file was not recognised as an image' : `, not ${kind.toUpperCase()}`}`);
}

/**
 * The EXIF block of `source` (a JPEG or PNG), ready to go into a re-encoded copy: the Orientation tag is set to 1,
 * as the copy's pixels are already upright. Undefined when the source has none or it cannot be read.
 */
export function carriedExif(source: FileData): Uint8Array | undefined {
  const kind = sniff(source.bytes);
  if (kind !== 'jpeg' && kind !== 'png') return undefined;
  try {
    const tiff = locateExif(source).tiff;
    if (!tiff || tiff.length < 8) return undefined;
    const exif = parseTiff(tiff);
    if (!exif) return undefined;
    const copy = tiff.slice();
    // Orientation is a SHORT held in the entry itself: set it to 1 in place.
    if (exif.orientationAt !== undefined) new DataView(copy.buffer).setUint16(exif.orientationAt, 1, exif.littleEndian);
    return copy;
  } catch {
    // A damaged block is left behind rather than failing the whole tool.
    return undefined;
  }
}

/** Shot details for a new EXIF block (a photo developed from a camera raw file). */
export interface ShotExif { make?: string; model?: string; taken?: string; exposure?: string; fNumber?: number; iso?: number; focalLength?: number; lens?: string }

/** A new EXIF block holding the given details; Orientation 1. */
export function exifBlock(shot: ShotExif): Uint8Array {
  const le = false;
  const ifd0 = new Map<number, Value | null>([[0x0112, tiffValue.short(1, le)]]);
  const exif = new Map<number, Value | null>();
  if (shot.make) ifd0.set(0x010f, tiffValue.ascii(shot.make));
  if (shot.model) ifd0.set(0x0110, tiffValue.ascii(shot.model));
  const taken = shot.taken && /^\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}$/.test(shot.taken) ? shot.taken : undefined;
  if (taken) { exif.set(0x9003, tiffValue.ascii(taken)); exif.set(0x9004, tiffValue.ascii(taken)); }
  // "1/250 s" or "2 s" as a rational.
  const exposure = shot.exposure ? /^(\d+)(?:\/(\d+))?\s*s?$/.exec(shot.exposure.trim()) : null;
  if (exposure) exif.set(0x829a, tiffValue.rationals([[Number(exposure[1]), Number(exposure[2] ?? 1)]], le));
  const hundredths = (value: number): [number, number][] => [[Math.round(value * 100), 100]];
  if (shot.fNumber && shot.fNumber > 0) exif.set(0x829d, tiffValue.rationals(hundredths(shot.fNumber), le));
  if (shot.iso && shot.iso > 0 && shot.iso <= 0xffff) exif.set(0x8827, tiffValue.short(Math.round(shot.iso), le));
  if (shot.focalLength && shot.focalLength > 0) exif.set(0x920a, tiffValue.rationals(hundredths(shot.focalLength), le));
  if (shot.lens) exif.set(0xa434, tiffValue.ascii(shot.lens));
  return editTiff(emptyTiff(), { ifd0, exif, gps: new Map() });
}

/** `file` (a JPEG or PNG) with `tiff` as its EXIF block; other formats are returned as they are. */
export function withExif(file: FileData, tiff: Uint8Array): Uint8Array {
  const kind = sniff(file.bytes);
  return kind === 'jpeg' || kind === 'png' ? locateExif(file).replace(tiff) : file.bytes;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

// ------------------------------------------------------------ the editor

/** "YYYY-MM-DD HH:MM[:SS]" (or with colons or a T) as the EXIF form "YYYY:MM:DD HH:MM:SS". */
export function exifDate(text: string, label: string): string {
  const match = /^\s*(\d{4})[-:/](\d{2})[-:/](\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?\s*$/.exec(text);
  if (!match) throw new ToolError(`Cannot read ${label} "${text}"; write it as YYYY-MM-DD HH:MM:SS, for example 2024-05-17 14:30:00`);
  const [, y, mo, d, h = '00', mi = '00', s = '00'] = match;
  const date = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)));
  if (date.getUTCMonth() !== Number(mo) - 1 || date.getUTCDate() !== Number(d) || Number(h) > 23 || Number(mi) > 59 || Number(s) > 59) throw new ToolError(`${label} "${text}" is not a real date and time`);
  return `${y}:${mo}:${d} ${h}:${mi}:${s}`;
}

/** "+1h", "-2d 3h 30m", "+90m", "-45s" as seconds. */
export function parseShift(text: string): number {
  const match = /^\s*([+-])\s*((?:\d+\s*[dhms]\s*)+)$/i.exec(text);
  if (!match) throw new ToolError(`Cannot read shift "${text}"; write a sign then amounts in d, h, m and s, for example +1h, -2d 3h or +30m`);
  const unit: Record<string, number> = { d: 86400, h: 3600, m: 60, s: 1 };
  let seconds = 0;
  for (const part of match[2]!.matchAll(/(\d+)\s*([dhms])/gi)) seconds += Number(part[1]) * unit[part[2]!.toLowerCase()]!;
  return match[1] === '-' ? -seconds : seconds;
}

function shiftExifDate(value: string, seconds: number): string | undefined {
  const match = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(value);
  if (!match) return undefined;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6])) + seconds * 1000);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}:${two(date.getUTCMonth() + 1)}:${two(date.getUTCDate())} ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}:${two(date.getUTCSeconds())}`;
}

/** Degrees as three rationals: whole degrees, whole minutes, seconds to 1/10000. */
function dms(value: number): [number, number][] {
  const abs = Math.abs(value);
  const degrees = Math.floor(abs);
  const minutes = Math.floor((abs - degrees) * 60);
  const seconds = Math.round(((abs - degrees) * 60 - minutes) * 60 * 10000);
  return [[degrees, 1], [minutes, 1], [seconds, 10000]];
}

const REMOVABLE: Record<string, { ifd0?: number[]; exif?: number[] }> = {
  artist: { ifd0: [0x013b] },
  copyright: { ifd0: [0x8298] },
  description: { ifd0: [0x010e] },
  software: { ifd0: [0x0131] },
  camera: { ifd0: [0x010f, 0x0110], exif: [0xa430, 0xa431, 0xa433, 0xa434, 0xa435] },
  dates: { ifd0: [0x0132], exif: [0x9003, 0x9004, 0x9010, 0x9011, 0x9012] },
};

const SHOWN: [string, string][] = [
  ['dateTimeOriginal', 'Taken'], ['dateTimeDigitized', 'Digitized'], ['dateTime', 'Modified'], ['artist', 'Artist'], ['copyright', 'Copyright'],
  ['description', 'Description'], ['make', 'Camera make'], ['model', 'Camera model'], ['software', 'Software'],
];

function summary(exif: Exif | undefined): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [key] of SHOWN) if (exif?.tags[key] !== undefined) out[key] = exif.tags[key]!;
  if (exif?.gps) out.gps = `${exif.gps.latitude}, ${exif.gps.longitude}`;
  return out;
}

export const metadataEditor: Engine = {
  id: 'image-metadata-edit',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['image/jpeg', 'image/png'], description: 'JPEG or PNG photo whose EXIF data to change' },
    dateTaken: { type: 'string', default: '', description: 'Set the date taken (DateTimeOriginal and DateTimeDigitized) as YYYY-MM-DD HH:MM:SS, in the camera\'s local time' },
    shift: { type: 'string', default: '', description: 'Move every EXIF date (taken, digitized, modified) by an amount such as +1h, -2d 3h or +30m, for a camera clock that was wrong' },
    artist: { type: 'string', default: '', description: 'Set the Artist (author) tag' },
    copyright: { type: 'string', default: '', description: 'Set the Copyright tag' },
    description: { type: 'string', default: '', description: 'Set the ImageDescription tag' },
    gps: { type: 'string', default: '', description: 'Set the GPS position as "latitude, longitude" in decimal degrees (south and west negative), such as "51.5007, -0.1246"; replaces any position already there' },
    remove: { type: 'string', default: '', description: 'Tags to delete, joined by commas: gps, artist, copyright, description, software, camera (make, model, owner, serial and lens), dates. Their old bytes are zeroed, not just unlinked' },
  },
  run(args) {
    const file = args.input as FileData;
    if (file.bytes.length === 0) throw new ToolError(`${file.name} is empty`);
    const located = locateExif(file);
    const before = located.tiff ? parseTiff(located.tiff) : undefined;
    if (located.tiff && !before) throw new ToolError(`${file.name}: its EXIF block is damaged and cannot be edited safely`);
    const tiff = located.tiff ?? emptyTiff();
    const le = before?.littleEndian ?? false;
    const edits: TiffEdits = { ifd0: new Map(), exif: new Map(), gps: new Map() };
    const done: string[] = [];

    const removals = String(args.remove).split(/[,\s]+/).map((item) => item.trim().toLowerCase()).filter(Boolean);
    for (const item of removals) {
      if (item === 'gps') { edits.gps = 'remove'; continue; }
      const tags = REMOVABLE[item];
      if (!tags) throw new ToolError(`Cannot remove "${item}"; choose from gps, ${Object.keys(REMOVABLE).join(', ')}. To remove all metadata, use the Remove Metadata tool (remove-metadata)`);
      for (const tag of tags.ifd0 ?? []) edits.ifd0.set(tag, null);
      for (const tag of tags.exif ?? []) edits.exif.set(tag, null);
    }
    if (removals.length) done.push(`Removed ${removals.join(', ')}`);

    if (args.dateTaken && args.shift) throw new ToolError('Give either "dateTaken" or "shift", not both');
    if (args.dateTaken) {
      if (removals.includes('dates')) throw new ToolError('"dateTaken" sets a date that "remove: dates" would delete; use one or the other');
      const value = exifDate(args.dateTaken, 'dateTaken');
      edits.exif.set(0x9003, tiffValue.ascii(value));
      edits.exif.set(0x9004, tiffValue.ascii(value));
      done.push(`Date taken set to ${value}`);
    }
    if (args.shift) {
      const seconds = parseShift(args.shift);
      const tags = before?.tags ?? {};
      const shifted: string[] = [];
      for (const [key, tag, ifd] of [['dateTimeOriginal', 0x9003, 'exif'], ['dateTimeDigitized', 0x9004, 'exif'], ['dateTime', 0x0132, 'ifd0']] as const) {
        const old = tags[key];
        const next = typeof old === 'string' ? shiftExifDate(old, seconds) : undefined;
        if (!next) continue;
        edits[ifd].set(tag, tiffValue.ascii(next));
        shifted.push(key);
      }
      if (shifted.length === 0) throw new ToolError(`${file.name} has no EXIF dates to shift; set one with "dateTaken"`);
      done.push(`Shifted ${shifted.length} date${shifted.length === 1 ? '' : 's'} by ${args.shift.trim()}`);
    }
    for (const [key, tag] of [['artist', 0x013b], ['copyright', 0x8298], ['description', 0x010e]] as const) {
      const text = String(args[key]).trim();
      if (!text) continue;
      if (removals.includes(key)) throw new ToolError(`"${key}" is both set and removed; choose one`);
      edits.ifd0.set(tag, tiffValue.ascii(text));
      done.push(`${key[0]!.toUpperCase()}${key.slice(1)} set to "${text}"`);
    }
    if (args.gps) {
      if (edits.gps === 'remove') throw new ToolError('"gps" sets a position that "remove: gps" would delete; use one or the other');
      const match = /^\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(args.gps);
      const [lat, lon] = match ? [Number(match[1]), Number(match[2])] : [NaN, NaN];
      if (!(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) throw new ToolError(`Cannot read GPS position "${args.gps}"; give "latitude, longitude" in decimal degrees, latitude -90 to 90 and longitude -180 to 180`);
      const gps = edits.gps as Map<number, Value | null>;
      gps.set(0x0000, tiffValue.bytes([2, 3, 0, 0]));
      gps.set(0x0001, tiffValue.ascii(lat < 0 ? 'S' : 'N'));
      gps.set(0x0002, tiffValue.rationals(dms(lat), le));
      gps.set(0x0003, tiffValue.ascii(lon < 0 ? 'W' : 'E'));
      gps.set(0x0004, tiffValue.rationals(dms(lon), le));
      done.push(`GPS position set to ${lat}, ${lon}`);
    }
    if (done.length === 0) throw new ToolError('Nothing to change: fill in at least one of Date taken (dateTaken), Shift, Artist, Copyright, Description, GPS or Remove');

    const edited = editTiff(tiff, edits);
    const after = parseTiff(edited);
    const bytes = located.replace(edited);
    const dot = file.name.lastIndexOf('.');
    const name = `${dot > 0 ? file.name.slice(0, dot) : file.name}-edited${dot > 0 ? file.name.slice(dot) : ''}`;
    const was = summary(before);
    const now = summary(after);
    const rows = [...new Set([...Object.keys(was), ...Object.keys(now)])].map((key) => {
      const label = key === 'gps' ? 'GPS' : SHOWN.find(([k]) => k === key)![1];
      return `  ${label}: ${was[key] ?? '(none)'}${was[key] !== now[key] ? ` -> ${now[key] ?? '(removed)'}` : ''}`;
    });
    return {
      text: [`${name}: ${done.join('. ')}. The image data was copied unchanged.`, 'EXIF after the change:', ...rows].join('\n'),
      data: { name, format: sniff(bytes), before: was, after: now, bytes: bytes.length },
      files: [{ name, type: file.type || (sniff(bytes) === 'png' ? 'image/png' : 'image/jpeg'), bytes }],
    };
  },
};

// ------------------------------------------------------------------ DPI

/**
 * A JPEG with `dpi` recorded as its density in the JFIF header, which is added after the start marker when the
 * file has none (`added`). Only the header changes: the image data is copied as it is.
 */
export function jpegWithDpi(bytes: Uint8Array, dpi: number): { bytes: Uint8Array; added: boolean } {
  const { segments } = jpegSegments(bytes);
  const jfif = segments[0]?.marker === 0xe0 && String.fromCharCode(...bytes.subarray(segments[0].start + 4, segments[0].start + 9)) === 'JFIF\0' ? segments[0] : undefined;
  const density = [1, dpi >> 8, dpi & 0xff, dpi >> 8, dpi & 0xff];
  if (jfif) {
    const out = bytes.slice();
    out.set(density, jfif.start + 11);
    return { bytes: out, added: false };
  }
  const segment = Uint8Array.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, ...density, 0x00, 0x00]);
  return { bytes: concat([bytes.subarray(0, 2), segment, bytes.subarray(2)]), added: true };
}

export const changeDpi: Engine = {
  id: 'image-set-dpi',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['image/jpeg', 'image/png', 'image/bmp'], description: 'JPEG, PNG or BMP image' },
    dpi: { type: 'number', default: 300, description: 'Dots per inch to record, 1-65535 (whole number); the pixels are not changed, only the size the picture prints at' },
  },
  run(args) {
    const file = args.input as FileData;
    const dpi = args.dpi as number;
    if (!Number.isInteger(dpi) || dpi < 1 || dpi > 65535) throw new ToolError('"dpi" must be a whole number from 1 to 65535');
    const bytes = file.bytes;
    const kind = sniff(bytes);
    let out: Uint8Array;
    let width = 0;
    let height = 0;
    const notes: string[] = [];
    if (kind === 'png') {
      const { chunks } = pngChunks(bytes);
      const ihdr = chunks[0]!;
      const view = new DataView(bytes.buffer, bytes.byteOffset);
      width = view.getUint32(ihdr.dataStart);
      height = view.getUint32(ihdr.dataStart + 4);
      const perMetre = Math.round(dpi / 0.0254);
      const data = new Uint8Array(9);
      new DataView(data.buffer).setUint32(0, perMetre);
      new DataView(data.buffer).setUint32(4, perMetre);
      data[8] = 1;
      const found = chunks.find((chunk) => chunk.type === 'pHYs');
      const [from, to] = found ? [found.start, found.end] : [ihdr.end, ihdr.end];
      out = concat([bytes.subarray(0, from), pngChunk('pHYs', data), bytes.subarray(to)]);
      notes.push(`PNG stores pixels per metre: ${perMetre}, which reads back as ${Number((perMetre * 0.0254).toFixed(4))} DPI`);
    } else if (kind === 'jpeg') {
      const { segments } = jpegSegments(bytes);
      const sof = segments.find((s) => s.marker >= 0xc0 && s.marker <= 0xcf && s.marker !== 0xc4 && s.marker !== 0xc8 && s.marker !== 0xcc);
      if (sof) { height = (bytes[sof.start + 5]! << 8) | bytes[sof.start + 6]!; width = (bytes[sof.start + 7]! << 8) | bytes[sof.start + 8]!; }
      const set = jpegWithDpi(bytes, dpi);
      out = set.bytes;
      if (set.added) notes.push('Added a JFIF header to hold the density');
      // Keep the EXIF resolution, which some programs read first, in agreement.
      const located = locateExif({ ...file, bytes: out });
      const exif = located.tiff ? parseTiff(located.tiff) : undefined;
      if (located.tiff && exif && exif.tags.resolution !== undefined) {
        const le = exif.littleEndian;
        const edits: TiffEdits = { ifd0: new Map([[0x011a, tiffValue.rationals([[dpi, 1]], le)], [0x011b, tiffValue.rationals([[dpi, 1]], le)], [0x0128, tiffValue.short(2, le)]]), exif: new Map(), gps: new Map() };
        out = located.replace(editTiff(located.tiff, edits));
        notes.push('The EXIF resolution was updated to match');
      }
    } else if (kind === 'bmp') {
      const perMetre = Math.round(dpi / 0.0254);
      if (bytes.length < 26) throw new ToolError(`${file.name}: the BMP file is cut short`);
      const source = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const headerSize = source.getUint32(14, true);
      const pixelsAt = source.getUint32(10, true);
      if (headerSize === 12) {
        // OS/2 1.x (BITMAPCOREHEADER): 16-bit sizes and no resolution fields. Rewrite it as a
        // Windows BITMAPINFOHEADER, with its 3-byte palette entries widened to 4, and copy the pixels.
        width = source.getUint16(18, true);
        height = source.getUint16(20, true);
        const planes = source.getUint16(22, true);
        const bits = source.getUint16(24, true);
        if (pixelsAt < 26 || pixelsAt > bytes.length) throw new ToolError(`${file.name}: the BMP pixel data offset is outside the file`);
        const colours = bits <= 8 ? Math.min(1 << bits, Math.floor((pixelsAt - 26) / 3)) : 0;
        const header = new Uint8Array(14 + 40 + colours * 4);
        const view = new DataView(header.buffer);
        header[0] = 0x42; header[1] = 0x4d;
        view.setUint32(2, header.length + bytes.length - pixelsAt, true);
        view.setUint32(10, header.length, true);
        view.setUint32(14, 40, true);
        view.setInt32(18, width, true);
        view.setInt32(22, height, true);
        view.setUint16(26, planes, true);
        view.setUint16(28, bits, true);
        view.setInt32(38, perMetre, true);
        view.setInt32(42, perMetre, true);
        view.setUint32(46, colours, true);
        for (let i = 0; i < colours; i++) header.set(bytes.subarray(26 + i * 3, 29 + i * 3), 54 + i * 4);
        out = concat([header, bytes.subarray(pixelsAt)]);
        notes.push(`The OS/2 BMP header has no resolution fields, so it was rewritten as a Windows BMP header (the pixel data is copied unchanged). BMP stores pixels per metre: ${perMetre}`);
      } else {
        // Every Windows and OS/2 2.x header of 40 bytes or more has the resolution at bytes 38-45.
        if (![40, 52, 56, 64, 108, 124].includes(headerSize)) throw new ToolError(`${file.name}: unknown BMP header size ${headerSize}; DPI can be set in BMPs with a 12, 40, 52, 56, 64, 108 or 124-byte header`);
        if (14 + headerSize > bytes.length || (pixelsAt !== 0 && pixelsAt < 14 + headerSize)) throw new ToolError(`${file.name}: the BMP header is cut short or overlaps the pixel data`);
        out = bytes.slice();
        const view = new DataView(out.buffer);
        width = view.getInt32(18, true);
        height = Math.abs(view.getInt32(22, true));
        view.setInt32(38, perMetre, true);
        view.setInt32(42, perMetre, true);
        notes.push(`BMP stores pixels per metre: ${perMetre}`);
      }
    } else {
      throw new ToolError(kind === 'unknown'
        ? `${file.name} is not a JPEG, PNG or BMP image (its contents were not recognised as an image)`
        : `${file.name} is ${kind.toUpperCase()}: DPI can be set in JPEG, PNG and BMP files here${kind === 'webp' ? '; WebP has no standard field for it' : ''}`);
    }
    const inches = (pixels: number) => Number((pixels / dpi).toFixed(2));
    const cm = (pixels: number) => Number(((pixels / dpi) * 2.54).toFixed(2));
    const dot = file.name.lastIndexOf('.');
    const name = `${dot > 0 ? file.name.slice(0, dot) : file.name}-${dpi}dpi${dot > 0 ? file.name.slice(dot) : ''}`;
    const print = { inches: { width: inches(width), height: inches(height) }, cm: { width: cm(width), height: cm(height) } };
    return {
      text: `${name}: ${dpi} DPI recorded; ${width} x ${height} pixels print at ${print.inches.width} x ${print.inches.height} in (${print.cm.width} x ${print.cm.height} cm). The pixels were not changed.${notes.length ? ` ${notes.join('. ')}.` : ''}`,
      data: { name, dpi, width, height, print, bytes: out.length },
      files: [{ name, type: file.type || 'application/octet-stream', bytes: out }],
    };
  },
};
