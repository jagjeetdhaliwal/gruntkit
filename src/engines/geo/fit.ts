// Garmin FIT and TCX activity files to GPX (or GeoJSON), read here from the published FIT
// protocol and the TCX schema. Track points keep their time, elevation, heart rate, cadence,
// temperature and power; points recorded without a position (indoor rides) are left out.
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { need } from '../calc/util.ts';
import { parseXml, isEl, type XmlEl } from '../office/xml.ts';
import { decodeXml, gpxToGeoJson, writeGeoJson, writeGpx, type Gpx, type GpxPoint, type GpxTrack } from './formats.ts';
import { detect } from '../files/detect.ts';

const FIT_EPOCH = 631065600; // 1989-12-31T00:00:00Z in Unix seconds

const CRC_TABLE = [0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401, 0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400];

/** The FIT CRC-16 over some bytes. */
export function fitCrc(bytes: Uint8Array, crc = 0): number {
  for (const byte of bytes) {
    let tmp = CRC_TABLE[crc & 0xf]!;
    crc = (crc >> 4) & 0x0fff;
    crc = crc ^ tmp ^ CRC_TABLE[byte & 0xf]!;
    tmp = CRC_TABLE[crc & 0xf]!;
    crc = (crc >> 4) & 0x0fff;
    crc = crc ^ tmp ^ CRC_TABLE[(byte >> 4) & 0xf]!;
  }
  return crc;
}

interface FieldDef { num: number; size: number; base: number }
interface Definition { global: number; little: boolean; fields: FieldDef[]; devSize: number }

const SPORTS: Record<number, string> = { 0: 'generic', 1: 'running', 2: 'cycling', 3: 'transition', 4: 'fitness equipment', 5: 'swimming', 10: 'training', 11: 'walking', 13: 'alpine skiing', 15: 'rowing', 16: 'mountaineering', 17: 'hiking', 19: 'paddling', 37: 'stand-up paddleboarding' };

/** Read one value of a base type, or undefined when it holds the type's "invalid" marker. */
function readValue(view: DataView, at: number, base: number, size: number, little: boolean): number | undefined {
  const type = base & 0x1f;
  switch (type) {
    case 0: case 2: case 10: case 13: { const v = view.getUint8(at); return v === (type === 10 ? 0 : 0xff) ? undefined : v; }
    case 1: { const v = view.getInt8(at); return v === 0x7f ? undefined : v; }
    case 3: { if (size < 2) return undefined; const v = view.getInt16(at, little); return v === 0x7fff ? undefined : v; }
    case 4: case 11: { if (size < 2) return undefined; const v = view.getUint16(at, little); return v === (type === 11 ? 0 : 0xffff) ? undefined : v; }
    case 5: { if (size < 4) return undefined; const v = view.getInt32(at, little); return v === 0x7fffffff ? undefined : v; }
    case 6: case 12: { if (size < 4) return undefined; const v = view.getUint32(at, little); return v === (type === 12 ? 0 : 0xffffffff) ? undefined : v; }
    case 8: { if (size < 4) return undefined; const v = view.getFloat32(at, little); return Number.isFinite(v) ? v : undefined; }
    case 9: { if (size < 8) return undefined; const v = view.getFloat64(at, little); return Number.isFinite(v) ? v : undefined; }
    default: return undefined;
  }
}

/**
 * The track in a FIT file. A file cut short (a download or copy that stopped early) keeps every
 * record before the cut, and says it is `truncated`.
 */
export function readFit(bytes: Uint8Array): { gpx: Gpx; crcOk: boolean; truncated: boolean; skipped: number; sport?: string } {
  need(bytes.length >= 14, 'The file is too short to be a FIT file');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerSize = bytes[0]!;
  need((headerSize === 12 || headerSize === 14) && String.fromCharCode(...bytes.subarray(8, 12)) === '.FIT', 'This is not a FIT file (no ".FIT" signature in its header)');
  const dataSize = view.getUint32(4, true);
  const end = Math.min(bytes.length, headerSize + dataSize);
  const crcOk = headerSize + dataSize + 2 <= bytes.length && fitCrc(bytes.subarray(0, headerSize + dataSize)) === view.getUint16(headerSize + dataSize, true);
  const defs = new Map<number, Definition>();
  const points: GpxPoint[] = [];
  const laps: number[] = [];
  let lastTimestamp = 0, skipped = 0, sport: string | undefined;
  let truncated = bytes.length < headerSize + dataSize;
  let at = headerSize;
  while (at < end) {
    const header = bytes[at++]!;
    if (header & 0x80) {
      // Compressed timestamp header: a data message with a 5-bit time offset.
      const local = (header >> 5) & 0x3;
      const offset = header & 0x1f;
      let ts = (lastTimestamp & ~0x1f) + offset;
      if (offset < (lastTimestamp & 0x1f)) ts += 0x20;
      lastTimestamp = ts;
      const next = readData(local, ts);
      if (next < 0) break;
      at = next;
      continue;
    }
    const local = header & 0x0f;
    if (header & 0x40) {
      if (at + 5 > end) { truncated = true; break; }
      const little = bytes[at + 1] === 0;
      const global = little ? view.getUint16(at + 2, true) : view.getUint16(at + 2, false);
      const count = bytes[at + 4]!;
      at += 5;
      if (at + count * 3 > end) { truncated = true; break; }
      const fields: FieldDef[] = [];
      for (let i = 0; i < count; i++, at += 3) fields.push({ num: bytes[at]!, size: bytes[at + 1]!, base: bytes[at + 2]! });
      let devSize = 0;
      if (header & 0x20) {
        if (at + 1 > end) { truncated = true; break; }
        const devCount = bytes[at++]!;
        if (at + devCount * 3 > end) { truncated = true; break; }
        for (let i = 0; i < devCount; i++, at += 3) devSize += bytes[at + 1]!;
      }
      defs.set(local, { global, little, fields, devSize });
      continue;
    }
    const next = readData(local, undefined);
    if (next < 0) break;
    at = next;
  }

  /** Read the data message at `at`, returning where the next one starts, or -1 when the file ends inside it. */
  function readData(local: number, compressedTs: number | undefined): number {
    const def = defs.get(local);
    if (!def) throw new ToolError('The FIT file uses a message before defining it; it may be damaged');
    if (at + def.fields.reduce((sum, f) => sum + f.size, 0) + def.devSize > end) { truncated = true; return -1; }
    const values = new Map<number, number>();
    let p = at;
    for (const f of def.fields) {
      const v = readValue(view, p, f.base, f.size, def.little);
      if (v !== undefined) values.set(f.num, v);
      p += f.size;
    }
    p += def.devSize;
    if (values.has(253)) lastTimestamp = values.get(253)!;
    const ts = values.get(253) ?? compressedTs;
    if (def.global === 20) {
      const lat = values.get(0), lon = values.get(1);
      if (lat === undefined || lon === undefined) skipped++;
      else {
        // One semicircle is about 8 mm; 7 decimal places (about 1 cm) keep every real digit.
        const deg = (v: number) => Math.round(((v * 180) / 2 ** 31) * 1e7) / 1e7;
        const pt: GpxPoint = { lat: deg(lat), lon: deg(lon) };
        const alt = values.get(78) ?? values.get(2);
        if (alt !== undefined) pt.ele = Math.round((alt / 5 - 500) * 10) / 10;
        if (ts !== undefined) pt.time = new Date((ts + FIT_EPOCH) * 1000).toISOString().replace('.000Z', 'Z');
        if (values.has(3)) pt.hr = values.get(3);
        if (values.has(4)) pt.cad = values.get(4);
        if (values.has(13)) pt.temp = values.get(13);
        if (values.has(7)) pt.power = values.get(7);
        points.push(pt);
      }
    } else if (def.global === 19) laps.push(points.length);
    else if (def.global === 18 && values.has(5)) sport = SPORTS[values.get(5)!] ?? sport;
    else if (def.global === 12 && values.has(0) && !sport) sport = SPORTS[values.get(0)!];
    return p;
  }

  need(points.length > 0, truncated && skipped === 0
    ? 'The FIT file is cut short before its first position record; it may be damaged or incompletely copied'
    : `The FIT file has no positions${skipped ? ` (${skipped} records without GPS, as on an indoor ride or a treadmill)` : ''}`);
  const track: GpxTrack = { name: sport ? `${sport[0]!.toUpperCase()}${sport.slice(1)}` : 'Activity', type: sport, segments: [points] };
  return { gpx: { name: track.name, waypoints: [], routes: [], tracks: [track] }, crcOk, truncated, skipped, sport };
}

// ---------------------------------------------------------------- TCX

const local = (name: string) => name.slice(name.indexOf(':') + 1);
const kids = (el: XmlEl | undefined, name?: string): XmlEl[] => (el ? el.children.filter((c): c is XmlEl => isEl(c) && (name === undefined || local(c.name) === name)) : []);
const kid = (el: XmlEl | undefined, name: string) => kids(el, name)[0];
const text = (el: XmlEl | undefined): string => (el ? el.children.map((c) => (isEl(c) ? text(c) : c)).join('').trim() : '');
function all(el: XmlEl, name: string, found: XmlEl[] = []): XmlEl[] {
  for (const c of kids(el)) { if (local(c.name) === name) found.push(c); all(c, name, found); }
  return found;
}

export function readTcx(source: string): { gpx: Gpx; skipped: number; sport?: string } {
  let root: XmlEl;
  try { root = parseXml(source); } catch (error) { throw new ToolError(`The TCX file is not well-formed XML: ${(error as Error).message}`); }
  need(local(root.name) === 'TrainingCenterDatabase', 'This is not a TCX file (no <TrainingCenterDatabase>)');
  let skipped = 0;
  const num = (el: XmlEl | undefined) => { const v = Number(text(el)); return el && Number.isFinite(v) ? v : undefined; };
  const containers = [...all(root, 'Activity'), ...all(root, 'Course')];
  const tracks: GpxTrack[] = containers.map((c) => {
    const sport = c.attrs.Sport;
    const segments = all(c, 'Track').map((t) => kids(t, 'Trackpoint').flatMap((tp) => {
      const position = kid(tp, 'Position');
      const lat = num(kid(position, 'LatitudeDegrees')), lon = num(kid(position, 'LongitudeDegrees'));
      if (lat === undefined || lon === undefined) { skipped++; return []; }
      const p: GpxPoint = { lat, lon };
      const ele = num(kid(tp, 'AltitudeMeters')); if (ele !== undefined) p.ele = ele;
      const time = text(kid(tp, 'Time')); if (time) p.time = time;
      const hr = num(kid(kid(tp, 'HeartRateBpm'), 'Value')); if (hr !== undefined) p.hr = hr;
      const cad = num(kid(tp, 'Cadence')) ?? num(all(tp, 'RunCadence')[0]); if (cad !== undefined) p.cad = cad;
      const watts = num(all(tp, 'Watts')[0]); if (watts !== undefined) p.power = watts;
      return [p];
    })).filter((s) => s.length > 0);
    return { name: text(kid(c, 'Name')) || text(kid(c, 'Id')) || sport || 'Activity', type: sport?.toLowerCase(), segments };
  }).filter((t) => t.segments.length > 0);
  need(tracks.length > 0, `The TCX file has no positions${skipped ? ` (${skipped} track points without GPS)` : ''}`);
  return { gpx: { name: tracks[0]!.name, waypoints: [], routes: [], tracks }, skipped, sport: tracks[0]!.type };
}

const stem = (name: string) => name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'activity';

export const isFitFile = (bytes: Uint8Array) => bytes.length >= 12 && String.fromCharCode(...bytes.subarray(8, 12)) === '.FIT';

/** A FIT or TCX activity file's track; anything else is refused by what it is. */
export function readActivity(file: FileData): { from: 'FIT' | 'TCX'; gpx: Gpx; skipped: number; sport?: string; crcOk?: boolean; truncated?: boolean } {
  if (isFitFile(file.bytes)) return { from: 'FIT', ...readFit(file.bytes) };
  const source = decodeXml(file.bytes).replace(/^\uFEFF/, '').trimStart();
  if (!source.startsWith('<')) {
    const label = detect(file.bytes).detected?.label;
    const what = file.bytes.length === 0 ? ' (it is empty)' : label === 'Plain text' ? ' (it is plain text)' : label ? ` (it is a ${label})` : '';
    throw new ToolError(`${file.name} is not a FIT or TCX activity file${what}`);
  }
  need(!/^(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<([\w.-]+:)?gpx\b/.test(source), `${file.name} is a GPX file already; to turn it into KML or GeoJSON, use the GPX to KML Converter`);
  return { from: 'TCX', ...readTcx(source) };
}
const enc = new TextEncoder();

export const fitToGpx: Engine = {
  id: 'geo-fit-to-gpx',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['.fit', '.tcx'], description: 'A .fit activity file (Garmin, Wahoo, Coros, Zwift and others) or a .tcx file.' },
    to: { type: 'enum', values: ['gpx', 'geojson'], default: 'gpx', description: 'Write GPX (with heart rate, cadence and temperature as Garmin extensions) or GeoJSON.' },
  },
  run({ input, to }) {
    const file = input as FileData;
    const read = readActivity(file);
    const pts = read.gpx.tracks.flatMap((t) => t.segments.flat());
    // A damaged FIT keeps what could be read, and says so: in the note, and in the GPX itself as a comment.
    const without = read.skipped ? ` (${read.skipped} record${read.skipped === 1 ? '' : 's'} without a position left out)` : '';
    const warning = read.truncated
      ? `${file.name} is cut short: ${pts.length} track point${pts.length === 1 ? ' was' : 's were'} read${without}, and the rest of the activity may be missing.`
      : read.crcOk === false ? `${file.name} fails its checksum, so it is damaged: ${pts.length} track point${pts.length === 1 ? ' was' : 's were'} read${without}, and some may be missing or wrong.` : undefined;
    let body = to === 'geojson' ? writeGeoJson(gpxToGeoJson(read.gpx)) : writeGpx(read.gpx);
    if (warning && to !== 'geojson') body = body.replace(/^(<\?xml[^>]*\?>\n)/, (head) => `${head}<!-- Warning: ${warning.replace(/--/g, '-')} -->\n`);
    const times = pts.map((p) => p.time).filter(Boolean) as string[];
    const data = {
      from: read.from,
      trackPoints: pts.length,
      skippedWithoutPosition: read.skipped,
      sport: read.sport,
      start: times[0],
      end: times.at(-1),
      heartRate: pts.some((p) => p.hr !== undefined),
      power: pts.some((p) => p.power !== undefined),
      crcOk: read.crcOk,
      ...(read.truncated ? { truncated: true } : {}),
      ...(warning ? { warning } : {}),
    };
    return { text: body, data, ...(warning ? { note: warning } : {}), files: [{ name: `${stem(file.name)}.${to}`, type: to === 'gpx' ? 'application/gpx+xml' : 'application/geo+json', bytes: enc.encode(body) }] };
  },
};
