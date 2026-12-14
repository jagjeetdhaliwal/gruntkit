// Esri shapefiles to GeoJSON and back, read and written here from the published format:
// the .shp geometry, the .dbf attribute table, the .prj projection and the .cpg encoding.
// A projected shapefile in UTM or Web Mercator is turned into longitude and latitude; other
// projected systems are copied as they are, with a warning.
import { unzipSync, zipSync } from 'fflate';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { need } from '../calc/util.ts';
import { feature, fromWebMercator, mapPositions, readGeoJson, ringArea, writeGeoJson, type Feature, type FeatureCollection, type Geometry, type Position } from './formats.ts';
import { fromUtm } from './coords.ts';
import { detect } from '../files/detect.ts';
import { maxOf, minOf } from '../extremes.ts';

const enc = new TextEncoder();

// ---------------------------------------------------------------- reading

function readShp(bytes: Uint8Array): (Geometry | null)[] {
  need(bytes.length >= 100, 'The .shp file is too short to be a shapefile');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  need(view.getInt32(0, false) === 9994, 'This is not a .shp file (its file code is not 9994)');
  const declared = view.getInt32(24, false) * 2;
  need(bytes.length >= declared, `The .shp file is cut short: its header gives ${declared.toLocaleString('en-US')} bytes, but it has ${bytes.length.toLocaleString('en-US')}`);
  const end = declared;
  const shapes: (Geometry | null)[] = [];
  let at = 100;
  while (at + 8 <= end) {
    const length = view.getInt32(at + 4, false) * 2;
    const start = at + 8;
    at = start + length;
    need(length >= 4 && at <= end, `The .shp file is damaged: shape ${shapes.length + 1} runs past the end of the file`);
    const type = view.getInt32(start, true);
    const pt = (o: number): Position => [view.getFloat64(o, true), view.getFloat64(o + 8, true)];
    const hasZ = type === 11 || type === 13 || type === 15 || type === 18;
    if (type === 0) { shapes.push(null); continue; }
    if (type === 1 || type === 11 || type === 21) {
      const p = pt(start + 4);
      if (type === 11) p.push(view.getFloat64(start + 20, true));
      shapes.push({ type: 'Point', coordinates: p });
      continue;
    }
    if (type === 8 || type === 18 || type === 28) {
      const n = view.getInt32(start + 36, true);
      need(n >= 0 && start + 40 + n * 16 + (hasZ ? 16 + n * 8 : 0) <= at, `The .shp file is damaged: shape ${shapes.length + 1} holds fewer points than it says`);
      const points = Array.from({ length: n }, (_, i) => pt(start + 40 + i * 16));
      if (hasZ) { const z = start + 40 + n * 16 + 16; points.forEach((p, i) => p.push(view.getFloat64(z + i * 8, true))); }
      shapes.push({ type: 'MultiPoint', coordinates: points });
      continue;
    }
    if ([3, 5, 13, 15, 23, 25].includes(type)) {
      const nParts = view.getInt32(start + 36, true), nPoints = view.getInt32(start + 40, true);
      const partsAt = start + 44, pointsAt = partsAt + nParts * 4;
      need(nParts >= 0 && nPoints >= 0 && pointsAt + nPoints * 16 + (hasZ ? 16 + nPoints * 8 : 0) <= at, `The .shp file is damaged: shape ${shapes.length + 1} holds fewer points than it says`);
      const points = Array.from({ length: nPoints }, (_, i) => pt(pointsAt + i * 16));
      if (hasZ) { const z = pointsAt + nPoints * 16 + 16; points.forEach((p, i) => p.push(view.getFloat64(z + i * 8, true))); }
      const parts = Array.from({ length: nParts }, (_, i) => view.getInt32(partsAt + i * 4, true));
      const lines = parts.map((from, i) => points.slice(from, parts[i + 1] ?? nPoints));
      if (type === 3 || type === 13 || type === 23) {
        shapes.push(lines.length === 1 ? { type: 'LineString', coordinates: lines[0]! } : { type: 'MultiLineString', coordinates: lines });
        continue;
      }
      shapes.push(polygonFromRings(lines));
      continue;
    }
    throw new ToolError(`Shape type ${type} (such as MultiPatch) is not supported`);
  }
  return shapes;
}

function insideRing(p: Position, ring: Position[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!, [xj, yj] = ring[j]!;
    if ((yi! > p[1]!) !== (yj! > p[1]!) && p[0]! < ((xj! - xi!) * (p[1]! - yi!)) / (yj! - yi!) + xi!) inside = !inside;
  }
  return inside;
}

/** Shapefile rings: outer rings clockwise, holes anticlockwise. GeoJSON wants the opposite winding. */
function polygonFromRings(rings: Position[][]): Geometry {
  const outers: Position[][][] = [];
  const holes: Position[][] = [];
  for (const ring of rings) {
    if (ring.length < 4) continue;
    if (ringArea(ring) < 0) outers.push([[...ring].reverse()]);
    else holes.push([...ring].reverse());
  }
  for (const hole of holes) {
    const owner = outers.find((poly) => insideRing(hole[0]!, poly[0]!)) ?? outers[0];
    if (owner) owner.push(hole);
    else outers.push([[...hole].reverse()]);
  }
  return outers.length === 1 ? { type: 'Polygon', coordinates: outers[0]! } : { type: 'MultiPolygon', coordinates: outers };
}

function decoder(cpg: string | undefined): (bytes: Uint8Array) => string {
  const label = (cpg ?? '').trim().toLowerCase();
  const name = label === '' ? 'utf-8' : /^\d+$/.test(label) ? (label === '65001' ? 'utf-8' : `windows-${label}`) : label.replace(/^ansi_/, 'windows-');
  let strict: TextDecoder;
  try { strict = new TextDecoder(name, { fatal: true }); } catch { strict = new TextDecoder('utf-8', { fatal: true }); }
  const fallback = new TextDecoder('windows-1252');
  return (bytes) => { try { return strict.decode(bytes); } catch { return fallback.decode(bytes); } };
}

function readDbf(bytes: Uint8Array, cpg?: string): Record<string, unknown>[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(4, true), headerLength = view.getUint16(8, true), recordLength = view.getUint16(10, true);
  const decode = decoder(cpg);
  const fields: { name: string; type: string; length: number }[] = [];
  for (let at = 32; at + 32 <= headerLength && bytes[at] !== 0x0d; at += 32) {
    const raw = bytes.subarray(at, at + 11);
    const zero = raw.indexOf(0);
    fields.push({ name: decode(raw.subarray(0, zero < 0 ? 11 : zero)).trim(), type: String.fromCharCode(bytes[at + 11]!), length: bytes[at + 16]! });
  }
  const rows: Record<string, unknown>[] = [];
  for (let r = 0; r < count; r++) {
    const start = headerLength + r * recordLength;
    if (start + recordLength > bytes.length) break;
    let at = start + 1;
    const row: Record<string, unknown> = {};
    for (const f of fields) {
      const raw = decode(bytes.subarray(at, at + f.length)).replace(/\0+$/, '');
      at += f.length;
      const t = raw.trim();
      if (f.type === 'N' || f.type === 'F') row[f.name] = t === '' || /^\*+$/.test(t) ? null : Number(t);
      else if (f.type === 'L') row[f.name] = /^[TtYy]$/.test(t) ? true : /^[FfNn]$/.test(t) ? false : null;
      // An empty date is written as blanks or as 00000000.
      else if (f.type === 'D') row[f.name] = /^0*$/.test(t) ? null : /^\d{8}$/.test(t) ? `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}` : t;
      else row[f.name] = raw.trimEnd();
    }
    rows.push(row);
  }
  return rows;
}

const isGeographic = (prj: string) => !/^\s*PROJCS/i.test(prj);

/**
 * The way back to longitude and latitude for the projected systems this tool reads: UTM on WGS 84,
 * ETRS89 or NAD83 (GRS 80, within a metre or two of WGS 84 for mapping), and Web Mercator.
 */
function unprojection(prj: string): { label: string; to: (p: Position) => Position } | undefined {
  const name = /PROJCS\["([^"]+)"/i.exec(prj)?.[1] ?? '';
  const projection = /PROJECTION\["([^"]+)"/i.exec(prj)?.[1] ?? '';
  const param = (key: string) => { const m = new RegExp(`PARAMETER\\["${key}",\\s*([-+0-9.eE]+)`, 'i').exec(prj); return m ? Number(m[1]) : undefined; };
  // The last UNIT is the projected one: metres only.
  const units = [...prj.matchAll(/UNIT\["[^"]*",\s*([-+0-9.eE]+)/gi)];
  if (Number(units.at(-1)?.[1]) !== 1) return undefined;
  const spheroid = /SPHEROID\["[^"]*",\s*([0-9.]+),\s*([0-9.]+)/i.exec(prj);
  const wgsLike = spheroid !== null && Number(spheroid[1]) === 6378137 && Math.abs(Number(spheroid[2]) - 298.2572) < 0.0001;
  const round = (p: Position): Position => [Number(p[0]!.toFixed(7)), Number(p[1]!.toFixed(7)), ...p.slice(2)];
  if (/Mercator_Auxiliary_Sphere|Pseudo.?Mercator|Web.?Mercator|Popular.?Visuali[sz]ation/i.test(`${projection} ${name}`)) {
    return { label: `${name || 'Web Mercator'} (Web Mercator)`, to: fromWebMercator };
  }
  if (!/^Transverse_Mercator$/i.test(projection) || !wgsLike) return undefined;
  const meridian = param('Central_Meridian'), northing = param('False_Northing');
  const zone = meridian === undefined ? NaN : (meridian + 183) / 6;
  if (param('Scale_Factor') !== 0.9996 || param('False_Easting') !== 500000 || (param('Latitude_Of_Origin') ?? 0) !== 0 || !Number.isInteger(zone) || zone < 1 || zone > 60 || (northing !== 0 && northing !== 10000000)) return undefined;
  const hemisphere = northing === 10000000 ? 'S' : 'N';
  return {
    label: `${name || 'UTM'} (UTM zone ${zone}${hemisphere === 'N' ? ', northern hemisphere' : ', southern hemisphere'})`,
    to: (p) => { const ll = fromUtm(zone, hemisphere, p[0]!, p[1]!); return round([ll.lon, ll.lat, ...p.slice(2)]); },
  };
}

interface Layer { name: string; shp?: Uint8Array; dbf?: Uint8Array; prj?: string; cpg?: string }

function layersOf(files: FileData[]): Layer[] {
  const layers = new Map<string, Layer>();
  const add = (path: string, bytes: Uint8Array) => {
    const m = /^(?:.*[\\/])?([^\\/]+)\.(shp|dbf|prj|cpg)$/i.exec(path);
    if (!m || /^__MACOSX/.test(path)) return;
    const key = m[1]!;
    const layer = layers.get(key.toLowerCase()) ?? { name: key };
    const ext = m[2]!.toLowerCase();
    if (ext === 'shp') layer.shp = bytes;
    if (ext === 'dbf') layer.dbf = bytes;
    if (ext === 'prj') layer.prj = new TextDecoder().decode(bytes);
    if (ext === 'cpg') layer.cpg = new TextDecoder().decode(bytes);
    layers.set(key.toLowerCase(), layer);
  };
  for (const f of files) {
    if (/\.zip$/i.test(f.name) && !(f.bytes[0] === 0x50 && f.bytes[1] === 0x4b)) {
      const label = detect(f.bytes).detected?.label;
      const what = f.bytes.length === 0 ? ' (it is empty)' : label === 'Plain text' ? ' (it is plain text)' : label ? ` (it is a ${label})` : '';
      throw new ToolError(`${f.name} is not a ZIP archive${what}; give a zipped shapefile, or its .shp and .dbf files`);
    }
    if (f.bytes[0] === 0x50 && f.bytes[1] === 0x4b) {
      let entries: Record<string, Uint8Array>;
      try { entries = unzipSync(f.bytes); } catch { throw new ToolError(`${f.name} is not a readable ZIP archive`); }
      for (const [path, bytes] of Object.entries(entries)) add(path, bytes);
    } else add(f.name, f.bytes);
  }
  return [...layers.values()].filter((l) => l.shp || l.dbf);
}

// ---------------------------------------------------------------- writing

type Kind = 'point' | 'multipoint' | 'line' | 'polygon';
const SHAPE_TYPE: Record<Kind, number> = { point: 1, multipoint: 8, line: 3, polygon: 5 };

function kindOf(g: Geometry): Kind | null {
  switch (g.type) {
    case 'Point': return 'point';
    case 'MultiPoint': return 'multipoint';
    case 'LineString': case 'MultiLineString': return 'line';
    case 'Polygon': case 'MultiPolygon': return 'polygon';
    default: return null;
  }
}

/** Parts of a geometry as shapefile rings or lines, outer rings clockwise. */
function partsOf(g: Geometry): Position[][] {
  const wind = (ring: Position[], clockwise: boolean) => ((ringArea(ring) < 0) === clockwise ? ring : [...ring].reverse());
  switch (g.type) {
    case 'LineString': return [g.coordinates];
    case 'MultiLineString': return g.coordinates;
    case 'Polygon': return g.coordinates.map((r, i) => wind(r, i === 0));
    case 'MultiPolygon': return g.coordinates.flatMap((p) => p.map((r, i) => wind(r, i === 0)));
    case 'MultiPoint': return [g.coordinates];
    case 'Point': return [[g.coordinates]];
    default: return [];
  }
}

function writeShp(kind: Kind, geometries: Geometry[]): { shp: Uint8Array; shx: Uint8Array } {
  const records = geometries.map((g) => {
    const parts = partsOf(g);
    const pts = parts.flat();
    const xs = pts.map((p) => p[0]!), ys = pts.map((p) => p[1]!);
    const box = [minOf(xs), minOf(ys), maxOf(xs), maxOf(ys)];
    let body: DataView;
    if (kind === 'point') {
      body = new DataView(new ArrayBuffer(20));
      body.setInt32(0, 1, true); body.setFloat64(4, pts[0]![0]!, true); body.setFloat64(12, pts[0]![1]!, true);
    } else if (kind === 'multipoint') {
      body = new DataView(new ArrayBuffer(40 + pts.length * 16));
      body.setInt32(0, 8, true); box.forEach((v, i) => body.setFloat64(4 + i * 8, v, true));
      body.setInt32(36, pts.length, true);
      pts.forEach((p, i) => { body.setFloat64(40 + i * 16, p[0]!, true); body.setFloat64(48 + i * 16, p[1]!, true); });
    } else {
      body = new DataView(new ArrayBuffer(44 + parts.length * 4 + pts.length * 16));
      body.setInt32(0, SHAPE_TYPE[kind], true); box.forEach((v, i) => body.setFloat64(4 + i * 8, v, true));
      body.setInt32(36, parts.length, true); body.setInt32(40, pts.length, true);
      let index = 0;
      parts.forEach((part, i) => { body.setInt32(44 + i * 4, index, true); index += part.length; });
      const at = 44 + parts.length * 4;
      pts.forEach((p, i) => { body.setFloat64(at + i * 16, p[0]!, true); body.setFloat64(at + 8 + i * 16, p[1]!, true); });
    }
    return { bytes: new Uint8Array(body.buffer), box };
  });
  const total = 100 + records.reduce((n, r) => n + 8 + r.bytes.length, 0);
  const shp = new Uint8Array(total), shx = new Uint8Array(100 + records.length * 8);
  const sv = new DataView(shp.buffer), xv = new DataView(shx.buffer);
  const boxes = records.map((r) => r.box);
  const all = [minOf(boxes.map((b) => b[0]!)), minOf(boxes.map((b) => b[1]!)), maxOf(boxes.map((b) => b[2]!)), maxOf(boxes.map((b) => b[3]!))];
  for (const [view, length] of [[sv, total], [xv, shx.length]] as const) {
    view.setInt32(0, 9994, false); view.setInt32(24, length / 2, false); view.setInt32(28, 1000, true); view.setInt32(32, SHAPE_TYPE[kind], true);
    all.forEach((v, i) => view.setFloat64(36 + i * 8, v, true));
  }
  let at = 100;
  records.forEach((r, i) => {
    sv.setInt32(at, i + 1, false); sv.setInt32(at + 4, r.bytes.length / 2, false);
    shp.set(r.bytes, at + 8);
    xv.setInt32(100 + i * 8, at / 2, false); xv.setInt32(104 + i * 8, r.bytes.length / 2, false);
    at += 8 + r.bytes.length;
  });
  return { shp, shx };
}

function writeDbf(rows: Record<string, unknown>[]): { dbf: Uint8Array; renamed: Record<string, string> } {
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const used = new Set<string>();
  const renamed: Record<string, string> = {};
  const fields = keys.map((key) => {
    // Field names: at most 10 ASCII characters, unique.
    let name = key.normalize('NFKD').replace(/[^\x21-\x7e]/g, '_').slice(0, 10) || 'FIELD';
    for (let n = 1; used.has(name.toUpperCase()); n++) name = `${name.slice(0, 10 - String(n).length - 1)}_${n}`;
    used.add(name.toUpperCase());
    if (name !== key) renamed[key] = name;
    const values = rows.map((r) => r[key]).filter((v) => v !== null && v !== undefined);
    if (values.length && values.every((v) => typeof v === 'boolean')) return { key, name, type: 'L', length: 1, decimals: 0 };
    if (values.length && values.every((v) => typeof v === 'number' && Number.isFinite(v))) {
      const texts = values.map((v) => String(v));
      if (texts.every((t) => !/e/i.test(t))) {
        const decimals = Math.min(15, maxOf(texts.map((t) => (t.split('.')[1] ?? '').length), 0));
        const length = Math.min(20, maxOf(texts.map((t) => t.split('.')[0]!.length)) + (decimals ? decimals + 1 : 0));
        return { key, name, type: 'N', length: Math.max(1, length), decimals };
      }
    }
    const length = Math.min(254, maxOf(values.map((v) => enc.encode(typeof v === 'object' ? JSON.stringify(v) : String(v)).length), 1));
    return { key, name, type: 'C', length, decimals: 0 };
  });
  const headerLength = 32 + fields.length * 32 + 1;
  const recordLength = 1 + fields.reduce((n, f) => n + f.length, 0);
  const out = new Uint8Array(headerLength + rows.length * recordLength + 1);
  const view = new DataView(out.buffer);
  out[0] = 0x03; out[1] = 95; out[2] = 7; out[3] = 26; // dBASE III, last update 1995-07-26 (fixed, so output is repeatable)
  view.setUint32(4, rows.length, true); view.setUint16(8, headerLength, true); view.setUint16(10, recordLength, true);
  out[29] = 0x57; // ANSI; the .cpg says UTF-8
  fields.forEach((f, i) => {
    const at = 32 + i * 32;
    out.set(enc.encode(f.name), at);
    out[at + 11] = f.type.charCodeAt(0); out[at + 16] = f.length; out[at + 17] = f.decimals;
  });
  out[headerLength - 1] = 0x0d;
  rows.forEach((row, r) => {
    let at = headerLength + r * recordLength;
    out[at++] = 0x20;
    for (const f of fields) {
      const v = row[f.key];
      let cell: Uint8Array;
      if (v === null || v === undefined) cell = enc.encode(f.type === 'L' ? '?' : '');
      else if (f.type === 'N') cell = enc.encode((v as number).toFixed(f.decimals).padStart(f.length, ' ').slice(-f.length));
      else if (f.type === 'L') cell = enc.encode(v ? 'T' : 'F');
      else {
        // Cut at the field width without splitting a UTF-8 character.
        let bytes = enc.encode(typeof v === 'object' ? JSON.stringify(v) : String(v));
        if (bytes.length > f.length) { let cut = f.length; while (cut > 0 && (bytes[cut]! & 0xc0) === 0x80) cut--; bytes = bytes.subarray(0, cut); }
        cell = bytes;
      }
      out.fill(0x20, at, at + f.length);
      out.set(cell.subarray(0, f.length), at);
      at += f.length;
    }
  });
  out[out.length - 1] = 0x1a;
  return { dbf: out, renamed };
}

const WGS84_PRJ = 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';

const stem = (name: string) => name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'layer';

export const shapefileConvert: Engine = {
  id: 'geo-shapefile',
  outputsFiles: true,
  params: {
    input: { type: 'file', multiple: true, required: true, accept: ['.zip', '.shp', '.dbf', '.prj', '.cpg', '.shx', '.geojson', '.json'], description: 'A zipped shapefile, or its .shp and .dbf files (with .prj and .cpg if you have them); or a GeoJSON file to turn into a zipped shapefile.' },
  },
  run({ input }) {
    const files = input as FileData[];
    const first = files[0]!;
    const isGeoJson = files.length === 1 && (/\.(geo)?json$/i.test(first.name) || first.bytes[0] === 0x7b);
    if (isGeoJson) {
      const fc = readGeoJson(new TextDecoder().decode(first.bytes));
      const groups = new Map<Kind, Feature[]>();
      let skipped = 0;
      for (const f of fc.features) {
        const kind = f.geometry ? kindOf(f.geometry) : null;
        if (!kind || partsOf(f.geometry!).flat().length === 0) { skipped++; continue; }
        groups.set(kind, [...(groups.get(kind) ?? []), f]);
      }
      need(groups.size > 0, 'The GeoJSON has no points, lines or polygons to write');
      const base = stem(first.name);
      const entries: Record<string, Uint8Array> = {};
      const renamed: Record<string, string> = {};
      const summary: string[] = [];
      for (const [kind, features] of groups) {
        const name = groups.size === 1 ? base : `${base}_${kind}s`;
        const { shp, shx } = writeShp(kind, features.map((f) => f.geometry!));
        const dbf = writeDbf(features.map((f) => f.properties ?? {}));
        Object.assign(renamed, dbf.renamed);
        Object.assign(entries, { [`${name}.shp`]: shp, [`${name}.shx`]: shx, [`${name}.dbf`]: dbf.dbf, [`${name}.prj`]: enc.encode(WGS84_PRJ), [`${name}.cpg`]: enc.encode('UTF-8') });
        summary.push(`${name}.shp: ${features.length} ${kind === 'line' ? 'line' : kind}${features.length === 1 ? '' : 's'}`);
      }
      const zip = zipSync(entries, { mtime: new Date(1980, 0, 1) });
      const notes = [skipped ? `${skipped} feature(s) without a point, line or polygon were left out` : '', Object.keys(renamed).length ? `field names shortened to 10 characters: ${Object.entries(renamed).map(([a, b]) => `${a} → ${b}`).join(', ')}` : '', fc.features.some((f) => JSON.stringify(f.geometry ?? '').match(/\[[^[\]]*,[^[\]]*,[^[\]]*\]/)) ? 'heights (z) were dropped; the shapefile is 2D' : ''].filter(Boolean);
      return {
        text: [...summary, ...notes.map((n) => `note: ${n}`)].join('\n'),
        data: { direction: 'GeoJSON to shapefile', layers: summary, renamed, skipped },
        files: [{ name: `${base}-shapefile.zip`, type: 'application/zip', bytes: zip }],
      };
    }
    const layers = layersOf(files);
    need(layers.length > 0, 'No .shp or .dbf file found; give a zipped shapefile or its .shp and .dbf files');
    const features: Feature[] = [];
    const notes: string[] = [];
    const reprojected: string[] = [];
    let unconverted = false;
    for (const layer of layers) {
      need(layer.shp, `${layer.name}.shp is missing; it holds the shapes`);
      let shapes = readShp(layer.shp!);
      const rows = layer.dbf ? readDbf(layer.dbf, layer.cpg) : [];
      if (!layer.dbf) notes.push(`${layer.name}.dbf is missing, so the features have no attributes`);
      if (layer.prj && !isGeographic(layer.prj)) {
        const back = unprojection(layer.prj);
        if (back) {
          shapes = shapes.map((g) => (g ? mapPositions(g, back.to) : g));
          reprojected.push(layer.name);
          notes.push(`${layer.name} was reprojected from ${back.label} metres to WGS 84 longitude and latitude`);
        } else {
          unconverted = true;
          notes.push(`Warning: ${layer.name}.prj is a projected system (${/PROJCS\["([^"]+)"/.exec(layer.prj)?.[1] ?? 'unknown'}) this tool cannot convert, so the coordinates are its metres, not longitude and latitude, and web maps will put the shapes in the wrong place; reproject the shapefile to WGS 84 (EPSG:4326) first, for example with QGIS's Export, Save Features As`);
        }
      }
      shapes.forEach((g, i) => features.push(feature(g, { ...(layers.length > 1 ? { layer: layer.name } : {}), ...(rows[i] ?? {}) })));
    }
    const fc: FeatureCollection = { type: 'FeatureCollection', features };
    const geojson = writeGeoJson(fc);
    const name = layers.length === 1 ? layers[0]!.name : stem(first.name);
    // The text stays pure GeoJSON, so a copy pastes into a map tool; the page shows the notes above it.
    const note = notes.length ? `${notes.map((n) => `${n}.`).join(' ')}` : undefined;
    return {
      text: geojson,
      data: { direction: 'shapefile to GeoJSON', features: features.length, layers: layers.map((l) => l.name), notes, ...(reprojected.length ? { reprojected } : {}), ...(unconverted ? { projected: true } : {}) },
      files: [{ name: `${name}.geojson`, type: 'application/geo+json', bytes: enc.encode(geojson) }],
      ...(note ? { note } : {}),
    };
  },
};
