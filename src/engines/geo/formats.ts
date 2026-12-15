// Map data formats, read and written locally: GPX, KML and KMZ, GeoJSON, WKT and CSV with
// latitude and longitude columns. GeoJSON (RFC 7946) is the common model the others meet in.
import { unzipSync, zipSync } from 'fflate';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { clean, need } from '../calc/util.ts';
import { parseXml, isEl, type XmlEl } from '../office/xml.ts';
import { readTable, resolveDelimiter, writeCsv } from '../data/csv.ts';
import { describeJsonError } from '../data/json-tools.ts';

export type Position = number[];
export type Geometry =
  | { type: 'Point'; coordinates: Position }
  | { type: 'MultiPoint' | 'LineString'; coordinates: Position[] }
  | { type: 'MultiLineString' | 'Polygon'; coordinates: Position[][] }
  | { type: 'MultiPolygon'; coordinates: Position[][][] }
  | { type: 'GeometryCollection'; geometries: Geometry[] };
export interface Feature { type: 'Feature'; geometry: Geometry | null; properties: Record<string, unknown> | null; id?: string | number }
export interface FeatureCollection { type: 'FeatureCollection'; features: Feature[] }

export const feature = (geometry: Geometry | null, properties: Record<string, unknown> = {}): Feature => ({ type: 'Feature', geometry, properties });

const enc = new TextEncoder();
export const xmlEscape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Six decimal places is about 0.1 m; trailing zeros dropped. */
const coord = (x: number) => String(Number(x.toFixed(7)));

// ---------------------------------------------------------------- XML helpers

const local = (name: string) => name.slice(name.indexOf(':') + 1);
const kids = (el: XmlEl | undefined, name?: string): XmlEl[] => (el ? el.children.filter((c): c is XmlEl => isEl(c) && (name === undefined || local(c.name) === name)) : []);
const kid = (el: XmlEl | undefined, name: string) => kids(el, name)[0];
const text = (el: XmlEl | undefined): string => (el ? el.children.map((c) => (isEl(c) ? text(c) : c)).join('').trim() : '');
/**
 * XML bytes as text, in the encoding its declaration names: older GPS units and desktop apps write
 * windows-1252 or ISO-8859-1. Undeclared bytes that are not UTF-8 are read as windows-1252.
 */
export function decodeXml(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  const head = String.fromCharCode(...bytes.subarray(0, 300));
  const declared = /^(?:\xef\xbb\xbf)?\s*<\?xml[^>]*?\bencoding\s*=\s*["']([A-Za-z0-9._:-]+)["']/.exec(head)?.[1];
  if (declared && !/^utf-?(8|16)$/i.test(declared)) {
    try { return new TextDecoder(declared).decode(bytes); } catch { /* a label TextDecoder does not know: read as UTF-8 */ }
  }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}

function readXml(source: string, what: string): XmlEl {
  try {
    return parseXml(source);
  } catch (error) {
    throw new ToolError(`The ${what} is not well-formed XML: ${(error as Error).message}`);
  }
}
/** Every descendant with this local name, in document order. */
function all(el: XmlEl, name: string, found: XmlEl[] = []): XmlEl[] {
  for (const c of kids(el)) {
    if (local(c.name) === name) found.push(c);
    all(c, name, found);
  }
  return found;
}

// ---------------------------------------------------------------- GPX

export interface GpxPoint { lat: number; lon: number; ele?: number; time?: string; name?: string; desc?: string; sym?: string; type?: string; hr?: number; cad?: number; temp?: number; power?: number }
export interface GpxTrack { name?: string; desc?: string; type?: string; segments: GpxPoint[][] }
export interface Gpx { name?: string; waypoints: GpxPoint[]; routes: { name?: string; desc?: string; points: GpxPoint[] }[]; tracks: GpxTrack[]; /** Points left out for a missing or unreadable lat or lon. */ skipped?: number }

function gpxPoint(el: XmlEl): GpxPoint | null {
  const lat = Number(el.attrs.lat), lon = Number(el.attrs.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || el.attrs.lat === undefined || el.attrs.lon === undefined) return null;
  const p: GpxPoint = { lat, lon };
  const ele = Number(text(kid(el, 'ele')));
  if (kid(el, 'ele') && Number.isFinite(ele)) p.ele = ele;
  for (const key of ['time', 'name', 'desc', 'sym', 'type'] as const) { const t = text(kid(el, key)); if (t) p[key] = t; }
  const ext = kid(el, 'extensions');
  if (ext) {
    const num = (names: string[]) => { for (const n of names) { const found = all(ext, n)[0]; const v = Number(text(found)); if (found && Number.isFinite(v)) return v; } return undefined; };
    p.hr = num(['hr', 'HeartRate']); p.cad = num(['cad', 'Cadence']); p.temp = num(['atemp', 'Temperature']); p.power = num(['power', 'PowerInWatts', 'Watts']);
    for (const key of ['hr', 'cad', 'temp', 'power'] as const) if (p[key] === undefined) delete p[key];
  }
  return p;
}

export function readGpx(source: string): Gpx {
  const root = readXml(source, 'GPX file');
  need(local(root.name) === 'gpx', `This is not a GPX file (its root element is <${local(root.name)}>)`);
  let skipped = 0;
  const points = (parent: XmlEl, name: string) => kids(parent, name).map(gpxPoint).filter((p): p is GpxPoint => { if (p === null) skipped++; return p !== null; });
  const meta = kid(root, 'metadata');
  const gpx: Gpx = {
    name: text(kid(meta, 'name')) || undefined,
    waypoints: points(root, 'wpt'),
    routes: kids(root, 'rte').map((r) => ({ name: text(kid(r, 'name')) || undefined, desc: text(kid(r, 'desc')) || undefined, points: points(r, 'rtept') })),
    tracks: kids(root, 'trk').map((t) => ({ name: text(kid(t, 'name')) || undefined, desc: text(kid(t, 'desc')) || undefined, type: text(kid(t, 'type')) || undefined, segments: kids(t, 'trkseg').map((s) => points(s, 'trkpt')).filter((s) => s.length > 0) })),
  };
  if (skipped) gpx.skipped = skipped;
  return gpx;
}

function writePoint(tag: string, p: GpxPoint, indent: string): string {
  const inner: string[] = [];
  if (p.ele !== undefined) inner.push(`<ele>${clean(p.ele)}</ele>`);
  if (p.time) inner.push(`<time>${xmlEscape(p.time)}</time>`);
  if (p.name) inner.push(`<name>${xmlEscape(p.name)}</name>`);
  if (p.desc) inner.push(`<desc>${xmlEscape(p.desc)}</desc>`);
  if (p.sym) inner.push(`<sym>${xmlEscape(p.sym)}</sym>`);
  if (p.type) inner.push(`<type>${xmlEscape(p.type)}</type>`);
  const tpx = [p.temp !== undefined ? `<gpxtpx:atemp>${clean(p.temp)}</gpxtpx:atemp>` : '', p.hr !== undefined ? `<gpxtpx:hr>${Math.round(p.hr)}</gpxtpx:hr>` : '', p.cad !== undefined ? `<gpxtpx:cad>${Math.round(p.cad)}</gpxtpx:cad>` : ''].join('');
  const power = p.power !== undefined ? `<power>${Math.round(p.power)}</power>` : '';
  if (tpx || power) inner.push(`<extensions>${power}${tpx ? `<gpxtpx:TrackPointExtension>${tpx}</gpxtpx:TrackPointExtension>` : ''}</extensions>`);
  const attrs = `lat="${coord(p.lat)}" lon="${coord(p.lon)}"`;
  return inner.length ? `${indent}<${tag} ${attrs}>${inner.join('')}</${tag}>` : `${indent}<${tag} ${attrs}/>`;
}

export function writeGpx(gpx: Gpx): string {
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<gpx version="1.1" creator="Gruntkit" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">'];
  if (gpx.name) lines.push(`  <metadata><name>${xmlEscape(gpx.name)}</name></metadata>`);
  for (const w of gpx.waypoints) lines.push(writePoint('wpt', w, '  '));
  for (const r of gpx.routes) {
    lines.push('  <rte>');
    if (r.name) lines.push(`    <name>${xmlEscape(r.name)}</name>`);
    if (r.desc) lines.push(`    <desc>${xmlEscape(r.desc)}</desc>`);
    for (const p of r.points) lines.push(writePoint('rtept', p, '    '));
    lines.push('  </rte>');
  }
  for (const t of gpx.tracks) {
    lines.push('  <trk>');
    if (t.name) lines.push(`    <name>${xmlEscape(t.name)}</name>`);
    if (t.desc) lines.push(`    <desc>${xmlEscape(t.desc)}</desc>`);
    if (t.type) lines.push(`    <type>${xmlEscape(t.type)}</type>`);
    for (const seg of t.segments) {
      lines.push('    <trkseg>');
      for (const p of seg) lines.push(writePoint('trkpt', p, '      '));
      lines.push('    </trkseg>');
    }
    lines.push('  </trk>');
  }
  lines.push('</gpx>');
  return `${lines.join('\n')}\n`;
}

const pos = (p: GpxPoint): Position => (p.ele !== undefined ? [p.lon, p.lat, p.ele] : [p.lon, p.lat]);
const defined = (record: Record<string, unknown>) => Object.fromEntries(Object.entries(record).filter(([, v]) => v !== undefined));

export function gpxToGeoJson(gpx: Gpx): FeatureCollection {
  const features: Feature[] = [];
  for (const w of gpx.waypoints) features.push(feature({ type: 'Point', coordinates: pos(w) }, defined({ name: w.name, desc: w.desc, time: w.time, sym: w.sym, type: w.type })));
  for (const r of gpx.routes) features.push(feature({ type: 'LineString', coordinates: r.points.map(pos) }, defined({ name: r.name, desc: r.desc, kind: 'route' })));
  for (const t of gpx.tracks) {
    if (t.segments.length === 0) continue;
    const times = t.segments.map((s) => s.map((p) => p.time ?? ''));
    const hasTimes = times.flat().some(Boolean);
    const props = defined({ name: t.name, desc: t.desc, type: t.type, kind: 'track' });
    if (t.segments.length === 1) {
      features.push(feature({ type: 'LineString', coordinates: t.segments[0]!.map(pos) }, hasTimes ? { ...props, times: times[0] } : props));
    } else {
      features.push(feature({ type: 'MultiLineString', coordinates: t.segments.map((s) => s.map(pos)) }, hasTimes ? { ...props, times } : props));
    }
  }
  return { type: 'FeatureCollection', features };
}

const str = (v: unknown) => (typeof v === 'string' && v !== '' ? v : typeof v === 'number' ? String(v) : undefined);
function gpxPt(p: Position, props: Record<string, unknown> = {}, time?: unknown): GpxPoint {
  return defined({ lon: p[0]!, lat: p[1]!, ele: p[2], time: str(time), name: str(props.name), desc: str(props.desc ?? props.description), sym: str(props.sym), type: str(props.type) }) as unknown as GpxPoint;
}

export function geoJsonToGpx(fc: FeatureCollection, lineAs: 'track' | 'route' = 'track'): Gpx {
  const gpx: Gpx = { waypoints: [], routes: [], tracks: [] };
  const visit = (g: Geometry | null, props: Record<string, unknown>) => {
    if (!g) return;
    const name = str(props.name), desc = str(props.desc ?? props.description);
    const times = props.times;
    const timeAt = (i: number, seg?: number) => (Array.isArray(times) ? (seg === undefined ? times[i] : Array.isArray(times[seg]) ? (times[seg] as unknown[])[i] : undefined) : undefined);
    switch (g.type) {
      case 'Point': gpx.waypoints.push(gpxPt(g.coordinates, props, props.time)); break;
      case 'MultiPoint': for (const p of g.coordinates) gpx.waypoints.push(gpxPt(p, props)); break;
      case 'LineString':
        if (lineAs === 'route') gpx.routes.push(defined({ name, desc, points: g.coordinates.map((p) => gpxPt(p)) }) as Gpx['routes'][number]);
        else gpx.tracks.push(defined({ name, desc, segments: [g.coordinates.map((p, i) => gpxPt(p, {}, timeAt(i)))] }) as unknown as GpxTrack);
        break;
      case 'MultiLineString':
        gpx.tracks.push(defined({ name, desc, segments: g.coordinates.map((line, s) => line.map((p, i) => gpxPt(p, {}, timeAt(i, s)))) }) as unknown as GpxTrack);
        break;
      case 'Polygon':
        gpx.tracks.push(defined({ name, desc, segments: g.coordinates.map((ring) => ring.map((p) => gpxPt(p))) }) as unknown as GpxTrack);
        break;
      case 'MultiPolygon':
        gpx.tracks.push(defined({ name, desc, segments: g.coordinates.flat().map((ring) => ring.map((p) => gpxPt(p))) }) as unknown as GpxTrack);
        break;
      case 'GeometryCollection': for (const sub of g.geometries) visit(sub, props); break;
    }
  };
  for (const f of fc.features) visit(f.geometry, f.properties ?? {});
  return gpx;
}

// ---------------------------------------------------------------- KML

function kmlCoordinates(el: XmlEl | undefined): Position[] {
  return text(kid(el, 'coordinates')).split(/\s+/).filter(Boolean).map((tuple) => {
    const parts = tuple.split(',').map(Number);
    need(parts.length >= 2 && parts.every(Number.isFinite), `"${tuple}" in a KML <coordinates> is not lon,lat[,alt]`);
    return parts.length > 2 && parts[2] !== 0 ? parts.slice(0, 3) : parts.slice(0, 2);
  });
}

/** Times of a line, or of each part of a multi-part line (the shape `times` has in GeoJSON properties here). */
type Times = string[] | string[][];
type KmlGeometry = { geometry: Geometry; times?: Times };
/** Per-part times when any part has them; a part without gets an empty list. */
const partTimes = (parts: KmlGeometry[]): string[][] | undefined => (parts.some((p) => p.times) ? parts.map((p) => (p.times as string[] | undefined) ?? []) : undefined);

function kmlGeometry(el: XmlEl): KmlGeometry | null {
  switch (local(el.name)) {
    case 'Point': { const c = kmlCoordinates(el); return c.length ? { geometry: { type: 'Point', coordinates: c[0]! } } : null; }
    case 'LineString': return { geometry: { type: 'LineString', coordinates: kmlCoordinates(el) } };
    case 'LinearRing': return { geometry: { type: 'Polygon', coordinates: [kmlCoordinates(el)] } };
    case 'Polygon': {
      const outer = kmlCoordinates(kid(kid(el, 'outerBoundaryIs'), 'LinearRing'));
      const inner = kids(el, 'innerBoundaryIs').flatMap((b) => kids(b, 'LinearRing')).map((r) => kmlCoordinates(r));
      return { geometry: { type: 'Polygon', coordinates: [outer, ...inner] } };
    }
    case 'Track': {
      const when = kids(el, 'when').map(text);
      const coords = kids(el, 'coord').map((c) => { const p = text(c).split(/\s+/).map(Number); return p.length > 2 && p[2] !== 0 ? p.slice(0, 3) : p.slice(0, 2); });
      return { geometry: { type: 'LineString', coordinates: coords }, times: when.length === coords.length ? when : undefined };
    }
    case 'MultiTrack': {
      const parts = kids(el, 'Track').map(kmlGeometry).filter((g): g is NonNullable<typeof g> => g !== null);
      return { geometry: { type: 'MultiLineString', coordinates: parts.map((p) => (p.geometry as { coordinates: Position[] }).coordinates) }, times: partTimes(parts) };
    }
    case 'MultiGeometry': {
      const read = kids(el).map(kmlGeometry).filter((g): g is NonNullable<typeof g> => g !== null);
      const parts = read.map((g) => g.geometry);
      const types = new Set(parts.map((p) => p.type));
      if (parts.length > 0 && types.size === 1) {
        const only = parts[0]!.type;
        if (only === 'Point') return { geometry: { type: 'MultiPoint', coordinates: parts.map((p) => (p as { coordinates: Position }).coordinates) } };
        // A multi-segment track (gx:Track per segment) keeps each segment's times.
        if (only === 'LineString') return { geometry: { type: 'MultiLineString', coordinates: parts.map((p) => (p as { coordinates: Position[] }).coordinates) }, times: partTimes(read) };
        if (only === 'Polygon') return { geometry: { type: 'MultiPolygon', coordinates: parts.map((p) => (p as { coordinates: Position[][] }).coordinates) } };
      }
      return { geometry: { type: 'GeometryCollection', geometries: parts } };
    }
    default: return null;
  }
}

const GEOMETRY_TAGS = new Set(['Point', 'LineString', 'LinearRing', 'Polygon', 'MultiGeometry', 'Track', 'MultiTrack']);

export function readKml(source: string): FeatureCollection & { name?: string } {
  const root = readXml(source, 'KML file');
  need(local(root.name) === 'kml', `This is not a KML file (its root element is <${local(root.name)}>)`);
  const features: Feature[] = [];
  const walk = (el: XmlEl, folders: string[]) => {
    for (const c of kids(el)) {
      const tag = local(c.name);
      if (tag === 'Folder' || tag === 'Document') walk(c, tag === 'Folder' ? [...folders, text(kid(c, 'name'))] : folders);
      else if (tag === 'Placemark') {
        const geomEl = kids(c).find((g) => GEOMETRY_TAGS.has(local(g.name)));
        const parsed = geomEl ? kmlGeometry(geomEl) : null;
        const props: Record<string, unknown> = {};
        const name = text(kid(c, 'name')); if (name) props.name = name;
        const desc = text(kid(c, 'description')); if (desc) props.description = desc;
        const when = text(kid(kid(c, 'TimeStamp'), 'when')); if (when) props.time = when;
        for (const d of all(c, 'Data')) if (d.attrs.name) props[d.attrs.name] = text(kid(d, 'value'));
        for (const d of all(c, 'SimpleData')) if (d.attrs.name) props[d.attrs.name] = text(d);
        if (folders.filter(Boolean).length) props.folder = folders.filter(Boolean).join(' / ');
        if (parsed?.times) props.times = parsed.times;
        features.push(feature(parsed?.geometry ?? null, props));
      }
    }
  };
  walk(root, []);
  const doc = kid(root, 'Document');
  return { type: 'FeatureCollection', features, name: text(kid(doc, 'name')) || undefined };
}

const kmlCoords = (list: Position[]) => list.map((p) => p.map(coord).join(',')).join(' ');

function kmlGeom(g: Geometry, times?: unknown): string {
  switch (g.type) {
    case 'Point': return `<Point><coordinates>${kmlCoords([g.coordinates])}</coordinates></Point>`;
    case 'LineString':
      if (Array.isArray(times) && times.length === g.coordinates.length && times.every((t) => typeof t === 'string' && t)) {
        return `<gx:Track>${times.map((t) => `<when>${xmlEscape(t as string)}</when>`).join('')}${g.coordinates.map((p) => `<gx:coord>${p.map(coord).join(' ')}</gx:coord>`).join('')}</gx:Track>`;
      }
      return `<LineString><tessellate>1</tessellate><coordinates>${kmlCoords(g.coordinates)}</coordinates></LineString>`;
    case 'Polygon': {
      const [outer = [], ...holes] = g.coordinates;
      return `<Polygon><outerBoundaryIs><LinearRing><coordinates>${kmlCoords(outer)}</coordinates></LinearRing></outerBoundaryIs>${holes.map((h) => `<innerBoundaryIs><LinearRing><coordinates>${kmlCoords(h)}</coordinates></LinearRing></innerBoundaryIs>`).join('')}</Polygon>`;
    }
    case 'MultiPoint': return `<MultiGeometry>${g.coordinates.map((c) => kmlGeom({ type: 'Point', coordinates: c })).join('')}</MultiGeometry>`;
    case 'MultiLineString': return `<MultiGeometry>${g.coordinates.map((c, i) => kmlGeom({ type: 'LineString', coordinates: c }, Array.isArray(times) ? times[i] : undefined)).join('')}</MultiGeometry>`;
    case 'MultiPolygon': return `<MultiGeometry>${g.coordinates.map((c) => kmlGeom({ type: 'Polygon', coordinates: c })).join('')}</MultiGeometry>`;
    case 'GeometryCollection': return `<MultiGeometry>${g.geometries.map((c) => kmlGeom(c)).join('')}</MultiGeometry>`;
  }
}

export function writeKml(fc: FeatureCollection, name: string): string {
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">', '<Document>', `  <name>${xmlEscape(name)}</name>`];
  for (const f of fc.features) {
    const props = f.properties ?? {};
    const parts = ['  <Placemark>'];
    if (props.name !== undefined) parts.push(`    <name>${xmlEscape(String(props.name))}</name>`);
    const desc = props.description ?? props.desc;
    if (desc !== undefined) parts.push(`    <description>${xmlEscape(String(desc))}</description>`);
    if (typeof props.time === 'string') parts.push(`    <TimeStamp><when>${xmlEscape(props.time)}</when></TimeStamp>`);
    const extra = Object.entries(props).filter(([k, v]) => !['name', 'description', 'desc', 'time', 'times'].includes(k) && v !== null && v !== undefined);
    if (extra.length) parts.push(`    <ExtendedData>${extra.map(([k, v]) => `<Data name="${xmlEscape(k)}"><value>${xmlEscape(typeof v === 'object' ? JSON.stringify(v) : String(v))}</value></Data>`).join('')}</ExtendedData>`);
    if (f.geometry) parts.push(`    ${kmlGeom(f.geometry, props.times)}`);
    parts.push('  </Placemark>');
    lines.push(...parts);
  }
  lines.push('</Document>', '</kml>');
  return `${lines.join('\n')}\n`;
}

/** The KML inside a KMZ: doc.kml, or else the first .kml file. */
export function kmzText(bytes: Uint8Array): string {
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(bytes, { filter: (f) => f.name.toLowerCase().endsWith('.kml') }); } catch { throw new ToolError('This KMZ is not a readable ZIP archive'); }
  const names = Object.keys(files);
  const pick = names.find((n) => n.toLowerCase() === 'doc.kml') ?? names[0];
  need(pick, 'This KMZ has no .kml file inside');
  return decodeXml(files[pick!]!);
}

export const makeKmz = (kml: string): Uint8Array => zipSync({ 'doc.kml': enc.encode(kml) }, { mtime: new Date(1980, 0, 1) });

// ---------------------------------------------------------------- GeoJSON

export function readGeoJson(source: string): FeatureCollection {
  let value: unknown;
  try { value = JSON.parse(source); } catch (error) { throw new ToolError(`The GeoJSON is not valid JSON: ${describeJsonError(source) ?? (error as Error).message}`); }
  const v = value as { type?: string; features?: unknown; geometry?: unknown };
  need(v && typeof v === 'object' && typeof v.type === 'string', 'GeoJSON must be an object with a "type"');
  if (v.type === 'FeatureCollection') { need(Array.isArray(v.features), 'A FeatureCollection needs a "features" array'); return value as FeatureCollection; }
  if (v.type === 'Feature') return { type: 'FeatureCollection', features: [value as Feature] };
  need(['Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon', 'GeometryCollection'].includes(v.type!), `"${v.type}" is not a GeoJSON type`);
  return { type: 'FeatureCollection', features: [feature(value as Geometry)] };
}

/** Compact GeoJSON: one feature per line, so large files stay readable and diffable. */
export function writeGeoJson(fc: FeatureCollection): string {
  if (fc.features.length === 0) return '{"type":"FeatureCollection","features":[]}\n';
  return `{"type":"FeatureCollection","features":[\n${fc.features.map((f) => JSON.stringify(f)).join(',\n')}\n]}\n`;
}

/**
 * RFC 7946 section 5: a bbox is [west, south, east, north] (or with a minimum and maximum height); south
 * is not above north, as latitude does not wrap (west above east is a box across the antimeridian). A
 * box that leaves out some of its object's positions is reported as a warning.
 */
function checkBbox(o: Record<string, unknown>, where: string, errors: string[], warnings: string[]): void {
  if (!('bbox' in o)) return;
  const box = o.bbox;
  if (!Array.isArray(box) || (box.length !== 4 && box.length !== 6) || !box.every((n) => typeof n === 'number' && Number.isFinite(n))) {
    errors.push(`${where}"bbox" must be an array of 4 (or 6) numbers`);
    return;
  }
  const half = box.length / 2;
  const [west, south, east, north] = [box[0], box[1], box[half], box[half + 1]] as number[];
  if (south! > north!) errors.push(`${where}"bbox" has its south edge (${south}) above its north edge (${north}); it is [west, south, east, north]`);
  if (Math.abs(south!) > 90 || Math.abs(north!) > 90) errors.push(`${where}"bbox" has a latitude outside -90 to 90`);
  if (Math.abs(west!) > 180 || Math.abs(east!) > 180) errors.push(`${where}"bbox" has a longitude outside -180 to 180`);
  if (box.length === 6 && box[2]! > box[5]!) errors.push(`${where}"bbox" has its lowest height above its highest`);
  if (south! > north!) return;
  const inside = (p: unknown) => {
    if (!Array.isArray(p) || typeof p[0] !== 'number' || typeof p[1] !== 'number') return true;
    const [x, y] = p as number[];
    const inLon = west! <= east! ? x! >= west! && x! <= east! : x! >= west! || x! <= east!;
    return inLon && y! >= south! && y! <= north!;
  };
  const positions: unknown[] = [];
  const stack: unknown[] = [o.type === 'Feature' ? o.geometry : o];
  while (stack.length && positions.length < 1_000_000) {
    const v = stack.pop();
    if (!v || typeof v !== 'object') continue;
    const g = v as Record<string, unknown>;
    if (Array.isArray(g.features)) for (const f of g.features) stack.push((f as Record<string, unknown> | null)?.geometry);
    if (Array.isArray(g.geometries)) stack.push(...g.geometries);
    if (Array.isArray(g.coordinates)) {
      const walk: unknown[] = [g.coordinates];
      while (walk.length) {
        const c = walk.pop();
        if (Array.isArray(c) && typeof c[0] === 'number') positions.push(c);
        else if (Array.isArray(c)) for (const item of c) walk.push(item);
      }
    }
  }
  const outside = positions.filter((p) => !inside(p)).length;
  if (outside) warnings.push(`${where}"bbox" leaves out ${outside} of the ${positions.length} position${positions.length === 1 ? '' : 's'} it should contain`);
}

// ---------------------------------------------------------------- WKT

/** SRIDs of WGS 84 longitude/latitude, GeoJSON's own system, and of Web Mercator, which is turned into it. */
const WGS84_SRIDS = new Set([4326, 4979, 4269]);
const WEB_MERCATOR_SRIDS = new Set([3857, 900913, 3785, 102100, 102113]);
/** Deepest nesting of GEOMETRYCOLLECTIONs read. */
const MAX_WKT_DEPTH = 100;

/** The SRID of an EWKT text (SRID=3857;POINT ...), or undefined. */
export const ewktSrid = (input: string): number | undefined => {
  const m = /^\s*SRID=(\d+);/i.exec(input);
  return m ? Number(m[1]) : undefined;
};

/** Web Mercator metres (EPSG:3857) to WGS 84 longitude and latitude, rounded to 7 places (about 1 cm). */
export const fromWebMercator = (p: Position): Position => {
  const R = 6378137;
  const lon = (p[0]! / R) * (180 / Math.PI);
  const lat = (2 * Math.atan(Math.exp(p[1]! / R)) - Math.PI / 2) * (180 / Math.PI);
  return [Number(lon.toFixed(7)), Number(lat.toFixed(7)), ...p.slice(2)];
};

/**
 * WKT or EWKT as a GeoJSON geometry. An SRID other than WGS 84 longitude/latitude is reprojected when
 * it is Web Mercator (3857) and refused otherwise: GeoJSON coordinates are WGS 84 only (RFC 7946).
 */
export function parseWkt(input: string): Geometry {
  let t = input.trim();
  const srid = ewktSrid(t);
  if (srid !== undefined && !WGS84_SRIDS.has(srid) && !WEB_MERCATOR_SRIDS.has(srid)) {
    throw new ToolError(`SRID=${srid} is not WGS 84 longitude/latitude, the only coordinates GeoJSON holds (RFC 7946); this tool converts Web Mercator (SRID=3857) itself, so reproject the others to EPSG:4326 first, or remove "SRID=${srid};" if the numbers are already longitude and latitude`);
  }
  t = t.replace(/^SRID=\d+;\s*/i, '');
  if (srid !== undefined && WEB_MERCATOR_SRIDS.has(srid)) return mapPositions(parseWkt(t), fromWebMercator);
  let i = 0;
  let depth = 0;
  const peek = () => t[i];
  const skip = () => { while (i < t.length && /\s/.test(t[i]!)) i++; };
  need(!/^(00|01)[0-9a-f]{8,}$/i.test(t), 'This looks like hex WKB (how PostGIS shows a geometry column), not WKT; select it with ST_AsText(geom), or ST_AsEWKT(geom), and paste that');
  const word = () => { skip(); const m = /^[A-Za-z]+/.exec(t.slice(i)); need(m, `Expected a geometry name at character ${i + 1}`); i += m![0].length; return m![0].toUpperCase(); };
  const expect = (ch: string) => { skip(); need(t[i] === ch, `Expected "${ch}" at character ${i + 1} of the WKT`); i++; };
  const position = (): Position => {
    skip();
    const m = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?(\s+[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?){1,3}/.exec(t.slice(i));
    need(m, `Expected coordinates at character ${i + 1} of the WKT`);
    i += m![0].length;
    return m![0].trim().split(/\s+/).map(Number);
  };
  const list = <T>(item: () => T): T[] => {
    expect('(');
    const items = [item()];
    for (skip(); peek() === ','; skip()) { i++; items.push(item()); }
    expect(')');
    return items;
  };
  const empty = () => { skip(); if (/^EMPTY/i.test(t.slice(i))) { i += 5; return true; } return false; };
  const point = () => { skip(); if (peek() === '(') { expect('('); const p = position(); expect(')'); return p; } return position(); };
  let dims = 2;
  // GeoJSON (and the WKT standard) need each ring closed, with at least 4 positions.
  const closed = (rings: Position[][], what: string): Position[][] => {
    rings.forEach((ring, k) => {
      const a = ring[0]!, b = ring.at(-1)!;
      need(a.length === b.length && a.every((x, j) => x === b[j]), `Ring ${k + 1} of the ${what} does not end where it starts: it starts at ${a.join(' ')} and ends at ${b.join(' ')}; a ring repeats its first point at the end`);
      need(ring.length >= 4, `Ring ${k + 1} of the ${what} has ${ring.length} points; a closed ring needs at least 4 (3 corners and the first point again)`);
    });
    return rings;
  };
  const geometry = (): Geometry => {
    const name = word();
    skip();
    const mod = /^(ZM|Z|M)\b/i.exec(t.slice(i));
    if (mod) { i += mod[0].length; dims = mod[0].toUpperCase() === 'ZM' ? 4 : 3; }
    const isEmpty = empty();
    const trim = (p: Position) => (mod?.[0].toUpperCase() === 'M' ? p.slice(0, 2) : p.slice(0, 3));
    switch (name) {
      case 'POINT': need(!isEmpty, 'An empty POINT has no GeoJSON form'); return { type: 'Point', coordinates: trim(list(position)[0]!) };
      case 'LINESTRING': return { type: 'LineString', coordinates: isEmpty ? [] : list(position).map(trim) };
      case 'POLYGON': return { type: 'Polygon', coordinates: isEmpty ? [] : closed(list(() => list(position).map(trim)), 'POLYGON') };
      case 'MULTIPOINT': return { type: 'MultiPoint', coordinates: isEmpty ? [] : list(point).map(trim) };
      case 'MULTILINESTRING': return { type: 'MultiLineString', coordinates: isEmpty ? [] : list(() => list(position).map(trim)) };
      case 'MULTIPOLYGON': return { type: 'MultiPolygon', coordinates: isEmpty ? [] : list(() => list(() => list(position).map(trim))).map((p, n) => closed(p, `polygon ${n + 1} of the MULTIPOLYGON`)) };
      case 'GEOMETRYCOLLECTION': {
        if (++depth > MAX_WKT_DEPTH) throw new ToolError(`The GEOMETRYCOLLECTIONs are nested more than ${MAX_WKT_DEPTH} deep; this tool reads at most ${MAX_WKT_DEPTH} levels`);
        const geometries = isEmpty ? [] : list(geometry);
        depth--;
        return { type: 'GeometryCollection', geometries };
      }
      default: throw new ToolError(`"${name}" is not a WKT geometry type this tool reads (POINT, LINESTRING, POLYGON, their MULTI forms and GEOMETRYCOLLECTION)`);
    }
  };
  const g = geometry();
  skip();
  need(i === t.length, `Unexpected text after the geometry at character ${i + 1}`);
  void dims;
  return g;
}

/** A geometry with every position passed through `f`. */
export function mapPositions(g: Geometry, f: (p: Position) => Position): Geometry {
  switch (g.type) {
    case 'Point': return { ...g, coordinates: f(g.coordinates) };
    case 'MultiPoint': case 'LineString': return { ...g, coordinates: g.coordinates.map(f) } as Geometry;
    case 'MultiLineString': case 'Polygon': return { ...g, coordinates: g.coordinates.map((r) => r.map(f)) } as Geometry;
    case 'MultiPolygon': return { ...g, coordinates: g.coordinates.map((p) => p.map((r) => r.map(f))) };
    case 'GeometryCollection': return { ...g, geometries: g.geometries.map((c) => mapPositions(c, f)) };
  }
}

const wktPos = (p: Position) => p.map(coord).join(' ');
export function writeWkt(g: Geometry): string {
  const z = (list: Position[]) => (list.some((p) => p.length > 2) ? ' Z' : '');
  const ring = (r: Position[]) => `(${r.map(wktPos).join(', ')})`;
  switch (g.type) {
    case 'Point': return `POINT${z([g.coordinates])} (${wktPos(g.coordinates)})`;
    case 'MultiPoint': return g.coordinates.length ? `MULTIPOINT${z(g.coordinates)} (${g.coordinates.map((p) => `(${wktPos(p)})`).join(', ')})` : 'MULTIPOINT EMPTY';
    case 'LineString': return g.coordinates.length ? `LINESTRING${z(g.coordinates)} ${ring(g.coordinates)}` : 'LINESTRING EMPTY';
    case 'MultiLineString': return g.coordinates.length ? `MULTILINESTRING${z(g.coordinates.flat())} (${g.coordinates.map(ring).join(', ')})` : 'MULTILINESTRING EMPTY';
    case 'Polygon': return g.coordinates.length ? `POLYGON${z(g.coordinates.flat())} (${g.coordinates.map(ring).join(', ')})` : 'POLYGON EMPTY';
    case 'MultiPolygon': return g.coordinates.length ? `MULTIPOLYGON${z(g.coordinates.flat(2))} (${g.coordinates.map((p) => `(${p.map(ring).join(', ')})`).join(', ')})` : 'MULTIPOLYGON EMPTY';
    case 'GeometryCollection': return g.geometries.length ? `GEOMETRYCOLLECTION (${g.geometries.map(writeWkt).join(', ')})` : 'GEOMETRYCOLLECTION EMPTY';
  }
}

export const wktConvert: Engine = {
  id: 'geo-wkt',
  params: {
    input: { type: 'text', required: true, description: 'WKT or EWKT (POINT (30 10), SRID=4326;POLYGON ((...))), one geometry per line; or GeoJSON to turn into WKT.' },
  },
  run({ input }) {
    const t = (input as string).trim();
    need(t !== '', 'Give WKT, such as POINT (30 10), or GeoJSON');
    if (t.startsWith('{') || t.startsWith('[')) {
      const fc = readGeoJson(t);
      const lines = fc.features.filter((f) => f.geometry).map((f) => writeWkt(f.geometry!));
      need(lines.length > 0, 'The GeoJSON holds no geometry');
      return { text: lines.join('\n'), data: { direction: 'GeoJSON to WKT', geometries: lines.length } };
    }
    const lines = t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    // Web Mercator input is reprojected; the note says so, keeping the GeoJSON itself clean.
    const reprojected = lines.filter((l) => WEB_MERCATOR_SRIDS.has(ewktSrid(l) ?? 0)).length;
    const geometries = lines.map((l) => parseWkt(l));
    const result = geometries.length === 1 ? geometries[0]! : { type: 'FeatureCollection', features: geometries.map((g) => feature(g)) };
    const note = reprojected ? `Reprojected from Web Mercator metres (EPSG:3857) to WGS 84 longitude and latitude${lines.length > 1 ? ` (${reprojected} of ${lines.length} geometries)` : ''}.` : undefined;
    return { text: JSON.stringify(result, null, 2), data: { direction: 'WKT to GeoJSON', geometries: geometries.length, ...(reprojected ? { reprojected, note } : {}) }, ...(note ? { note } : {}) };
  },
};

// ---------------------------------------------------------------- CSV

const LAT_NAMES = ['lat', 'latitude', 'y', 'lat_dd', 'latitude_dd', 'decimallatitude', 'point_y'];
const LON_NAMES = ['lon', 'lng', 'long', 'longitude', 'x', 'lon_dd', 'longitude_dd', 'decimallongitude', 'point_x'];
const WKT_NAMES = ['wkt', 'geometry', 'geom', 'the_geom', 'shape'];

function cellValue(cell: string): unknown {
  const t = cell.trim();
  if (t === '') return null;
  if (/^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(t)) return Number(t);
  if (t === 'true' || t === 'false') return t === 'true';
  return cell;
}

export const csvGeoJson: Engine = {
  id: 'geo-csv',
  outputsFiles: true,
  params: {
    input: { type: 'text', required: true, description: 'CSV with a header row and latitude and longitude columns (or a WKT column), to turn into GeoJSON points; or GeoJSON to turn into CSV.' },
    latColumn: { type: 'string', default: '', description: 'Name of the latitude column; empty finds lat, latitude or y.' },
    lonColumn: { type: 'string', default: '', description: 'Name of the longitude column; empty finds lon, lng, long, longitude or x.' },
    delimiter: { type: 'string', default: ',', description: 'Field separator (use \\t for tab).' },
  },
  run({ input, latColumn, lonColumn, delimiter }) {
    const sep = resolveDelimiter(delimiter);
    const t = input.trim();
    if (t.startsWith('{')) {
      const fc = readGeoJson(t);
      const keys = [...new Set(fc.features.flatMap((f) => Object.keys(f.properties ?? {})))].filter((k) => k !== 'times');
      const allPoints = fc.features.every((f) => f.geometry?.type === 'Point');
      const header = allPoints ? ['latitude', 'longitude', ...keys] : ['wkt', ...keys];
      const rows = fc.features.map((f) => {
        const props = f.properties ?? {};
        const values = keys.map((k) => { const v = props[k]; return v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); });
        if (allPoints) { const c = (f.geometry as { coordinates: Position }).coordinates; return [coord(c[1]!), coord(c[0]!), ...values]; }
        return [f.geometry ? writeWkt(f.geometry) : '', ...values];
      });
      const csv = writeCsv([header, ...rows], sep);
      return { text: csv, data: { direction: 'GeoJSON to CSV', rows: rows.length, geometry: allPoints ? 'latitude and longitude columns' : 'a WKT column' }, files: [{ name: 'places.csv', type: 'text/csv', bytes: enc.encode(`${csv}\n`) }] };
    }
    const { header, rows } = readTable(input, sep);
    const find = (wanted: string, names: string[]) => {
      if (wanted.trim()) { const at = header.findIndex((h) => h.trim() === wanted.trim()); need(at >= 0, `No column named "${wanted}" (columns: ${header.join(', ')})`); return at; }
      return header.findIndex((h) => names.includes(h.trim().toLowerCase().replace(/[\s-]/g, '_')));
    };
    const latAt = find(latColumn, LAT_NAMES), lonAt = find(lonColumn, LON_NAMES);
    const wktAt = latAt < 0 || lonAt < 0 ? header.findIndex((h) => WKT_NAMES.includes(h.trim().toLowerCase())) : -1;
    need((latAt >= 0 && lonAt >= 0) || wktAt >= 0, `No latitude and longitude columns found (columns: ${header.join(', ')}); name them with latColumn and lonColumn`);
    const skipped: number[] = [];
    let firstProblem = '';
    const skip = (r: number, why: string) => { skipped.push(r + 2); firstProblem ||= `row ${r + 2}: ${why}`; };
    // With a separator other than the comma, a comma in a number is a decimal comma (51,5007), as European spreadsheets write.
    const number = (cell: string) => Number(sep !== ',' && /^[-+]?\d+,\d+$/.test(cell) ? cell.replace(',', '.') : cell);
    const features: Feature[] = [];
    rows.forEach((row, r) => {
      const props = Object.fromEntries(header.map((h, i) => [h, cellValue(row[i]!)]).filter((_, i) => i !== latAt && i !== lonAt && i !== wktAt));
      if (wktAt >= 0) {
        try { features.push(feature(parseWkt(row[wktAt]!), props)); } catch (error) { skip(r, error instanceof ToolError ? error.message : 'not WKT'); }
        return;
      }
      const latCell = row[latAt]!.trim(), lonCell = row[lonAt]!.trim();
      const lat = number(latCell), lon = number(lonCell);
      if (latCell === '' || lonCell === '') { skip(r, 'no latitude or longitude'); return; }
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) { skip(r, `"${latCell}", "${lonCell}" is not a pair of numbers`); return; }
      if (Math.abs(lat) > 90 || Math.abs(lon) > 180) { skip(r, `latitude ${lat}, longitude ${lon} is off the globe`); return; }
      features.push(feature({ type: 'Point', coordinates: [lon, lat] }, props));
    });
    need(features.length > 0 || rows.length === 0, `No row has a usable ${wktAt >= 0 ? 'WKT geometry' : 'latitude and longitude'}; the first problem, ${firstProblem}`);
    const geojson = writeGeoJson({ type: 'FeatureCollection', features });
    const note = firstProblem ? `${skipped.length} row${skipped.length === 1 ? '' : 's'} skipped; the first, ${firstProblem}` : undefined;
    return {
      text: geojson,
      data: { direction: 'CSV to GeoJSON', features: features.length, skippedRows: skipped, ...(note ? { note } : {}), columns: wktAt >= 0 ? { wkt: header[wktAt] } : { lat: header[latAt], lon: header[lonAt] } },
      files: [{ name: 'places.geojson', type: 'application/geo+json', bytes: enc.encode(geojson) }],
      ...(note ? { note } : {}),
    };
  },
};

// ---------------------------------------------------------------- converting files

export type GeoFormat = 'gpx' | 'kml' | 'kmz' | 'geojson';

const stem = (name: string) => name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'map';

/** Read GPX, KML, KMZ or GeoJSON, told apart by content. */
export function readGeoFile(file: FileData): { format: GeoFormat; fc: FeatureCollection; gpx?: Gpx; name?: string } {
  const b = file.bytes;
  if (b[0] === 0x50 && b[1] === 0x4b) {
    const kml = readKml(kmzText(b));
    return { format: 'kmz', fc: kml, name: kml.name };
  }
  const source = decodeXml(b).replace(/^﻿/, '').trim();
  if (source.startsWith('{')) return { format: 'geojson', fc: readGeoJson(source) };
  need(source.startsWith('<'), `${file.name} is not GPX, KML, KMZ or GeoJSON`);
  const root = /<([A-Za-z_][\w.-]*:)?(gpx|kml)\b/.exec(source);
  need(root, `${file.name} is XML but neither GPX nor KML`);
  if (root![2] === 'gpx') { const gpx = readGpx(source); return { format: 'gpx', fc: gpxToGeoJson(gpx), gpx, name: gpx.name }; }
  const kml = readKml(source);
  return { format: 'kml', fc: kml, name: kml.name };
}

const MIME: Record<GeoFormat, string> = { gpx: 'application/gpx+xml', kml: 'application/vnd.google-earth.kml+xml', kmz: 'application/vnd.google-earth.kmz', geojson: 'application/geo+json' };

function describe(fc: FeatureCollection): string {
  const counts = new Map<string, number>();
  for (const f of fc.features) counts.set(f.geometry?.type ?? 'no geometry', (counts.get(f.geometry?.type ?? 'no geometry') ?? 0) + 1);
  return [...counts].map(([k, n]) => `${n} ${k}`).join(', ') || 'nothing';
}

export function geoConverter(id: string, formats: readonly GeoFormat[]): Engine {
  return {
    id,
    outputsFiles: true,
    params: {
      input: { type: 'file', required: true, accept: ['.gpx', '.kml', '.kmz', '.geojson', '.json'], description: 'A GPX, KML, KMZ or GeoJSON file; the format is recognised from its content.' },
      to: { type: 'enum', values: formats, default: formats[0]!, description: `Format to write: ${formats.join(', ')}.` },
      lineAs: { type: 'enum', values: ['track', 'route'], default: 'track', description: 'For GPX output: write lines as tracks (trk, what most apps expect) or routes (rte, for navigation devices).' },
    },
    run({ input, to, lineAs }) {
      const file = input as FileData;
      const read = readGeoFile(file);
      const skipped = read.gpx?.skipped ?? 0;
      need(read.fc.features.some((f) => f.geometry), `No points, lines or shapes found in ${file.name}${skipped ? ` (${skipped} point${skipped === 1 ? ' has' : 's have'} a missing or unreadable latitude or longitude)` : ''}`);
      const name = read.name ?? stem(file.name);
      let body: string | Uint8Array;
      if (to === 'gpx') body = writeGpx(read.gpx && lineAs === 'track' ? read.gpx : { ...geoJsonToGpx(read.fc, lineAs as 'track' | 'route'), name: read.name });
      else if (to === 'kml' || to === 'kmz') { const kml = writeKml(read.fc, name); body = to === 'kmz' ? makeKmz(kml) : kml; }
      else body = writeGeoJson(read.fc);
      const outName = `${stem(file.name)}.${to}`;
      const summary = `${read.format.toUpperCase()} to ${String(to).toUpperCase()}: ${describe(read.fc)}`;
      const note = skipped ? `${skipped} point${skipped === 1 ? ' was' : 's were'} left out for a missing or unreadable latitude or longitude.` : undefined;
      return {
        text: typeof body === 'string' ? body : `${summary}\nSaved as ${outName} (${body.length} bytes).`,
        data: { from: read.format, to, features: read.fc.features.length, contents: describe(read.fc), ...(skipped ? { skippedPoints: skipped } : {}) },
        files: [{ name: outName, type: MIME[to as GeoFormat], bytes: typeof body === 'string' ? enc.encode(body) : body }],
        ...(note ? { note } : {}),
      };
    },
  };
}

// ---------------------------------------------------------------- merging and splitting GPX

const timeOf = (p: GpxPoint) => (p.time ? Date.parse(p.time) : NaN);

export const gpxMergeSplit: Engine = {
  id: 'geo-gpx-merge-split',
  outputsFiles: true,
  params: {
    input: { type: 'file', multiple: true, required: true, accept: ['.gpx'], description: 'GPX files: two or more to merge, or one to split.' },
    mode: { type: 'enum', values: ['merge', 'split'], default: 'merge', description: 'Merge the files into one, or split one file into several.' },
    join: { type: 'enum', values: ['one-track', 'keep-tracks'], default: 'one-track', description: 'When merging: join every track into one continuous track (sorted by time when every point has one), or keep each track separate.' },
    splitBy: { type: 'enum', values: ['track', 'segment', 'parts', 'day'], default: 'track', description: 'When splitting: a file per track, per track segment, into equal parts by point count, or per calendar day (UTC).' },
    parts: { type: 'number', default: 2, description: 'How many parts, when splitting into parts.' },
  },
  run({ input, mode, join, splitBy, parts }) {
    const files = input as FileData[];
    // A refusal names the file it is about, as several are given.
    const gpxs = files.map((f) => {
      try { return readGpx(decodeXml(f.bytes)); } catch (error) { throw error instanceof ToolError ? new ToolError(`${f.name}: ${error.message}`) : error; }
    });
    if (mode === 'merge') {
      need(files.length >= 2, 'Give two or more GPX files to merge');
      const tracks = gpxs.flatMap((g) => g.tracks);
      let sorted = false;
      // Named after the file that starts first when the points are put in time order, else the first given.
      let lead = 0;
      let mergedTracks: GpxTrack[];
      if (join === 'one-track' && tracks.length > 0) {
        let points = tracks.flatMap((t) => t.segments.flat());
        if (points.length > 0 && points.every((p) => Number.isFinite(timeOf(p)))) {
          points = [...points].sort((a, b) => timeOf(a) - timeOf(b));
          sorted = true;
          const starts = gpxs.map((g) => g.tracks.flatMap((t) => t.segments.flat()).reduce((least, p) => Math.min(least, timeOf(p)), Infinity));
          lead = starts.reduce((best, start, i) => (start < starts[best]! ? i : best), 0);
        }
        const first = gpxs[lead]!.tracks[0] ?? tracks[0]!;
        mergedTracks = [{ name: first.name ?? 'Merged track', type: first.type, segments: [points] }];
      } else mergedTracks = tracks;
      const merged: Gpx = { name: gpxs[lead]!.name, waypoints: gpxs.flatMap((g) => g.waypoints), routes: gpxs.flatMap((g) => g.routes), tracks: mergedTracks };
      const gpx = writeGpx(merged);
      const points = merged.tracks.reduce((n, t) => n + t.segments.flat().length, 0);
      return {
        text: gpx,
        data: { files: files.length, tracks: merged.tracks.length, trackPoints: points, waypoints: merged.waypoints.length, routes: merged.routes.length, sortedByTime: sorted },
        files: [{ name: `${stem(files[lead]!.name)}-merged.gpx`, type: MIME.gpx, bytes: enc.encode(gpx) }],
      };
    }
    need(files.length === 1, 'Give one GPX file to split');
    const g = gpxs[0]!;
    const base = stem(files[0]!.name);
    let pieces: { label: string; gpx: Gpx }[];
    const one = (label: string, tracks: GpxTrack[], withExtras: boolean): { label: string; gpx: Gpx } => ({ label, gpx: { name: g.name, waypoints: withExtras ? g.waypoints : [], routes: withExtras ? g.routes : [], tracks } });
    if (splitBy === 'track') {
      need(g.tracks.length > 0, 'This GPX has no tracks to split');
      pieces = g.tracks.map((t, i) => one(`track-${i + 1}`, [t], i === 0));
    } else if (splitBy === 'segment') {
      const segs = g.tracks.flatMap((t) => t.segments.map((s) => ({ ...t, segments: [s] })));
      need(segs.length > 0, 'This GPX has no track segments to split');
      pieces = segs.map((t, i) => one(`segment-${i + 1}`, [t], i === 0));
    } else if (splitBy === 'day') {
      const byDay = new Map<string, GpxPoint[]>();
      for (const p of g.tracks.flatMap((t) => t.segments.flat())) {
        need(p.time && Number.isFinite(timeOf(p)), 'Splitting by day needs a time on every track point');
        const day = new Date(timeOf(p)).toISOString().slice(0, 10);
        byDay.set(day, [...(byDay.get(day) ?? []), p]);
      }
      need(byDay.size > 0, 'This GPX has no track points');
      pieces = [...byDay].map(([day, pts], i) => one(day, [{ name: `${g.tracks[0]?.name ?? 'Track'} ${day}`, type: g.tracks[0]?.type, segments: [pts] }], i === 0));
    } else {
      need(Number.isInteger(parts) && parts >= 2 && parts <= 100, '"parts" must be a whole number from 2 to 100');
      const pts = g.tracks.flatMap((t) => t.segments.flat());
      need(pts.length >= parts, `The track has ${pts.length} points, too few for ${parts} parts`);
      pieces = [];
      for (let i = 0; i < parts; i++) {
        // Each part starts where the last ended, so the pieces join without a gap.
        const from = Math.max(0, Math.floor((i * (pts.length - 1)) / parts));
        const to = Math.floor(((i + 1) * (pts.length - 1)) / parts);
        pieces.push(one(`part-${i + 1}`, [{ name: `${g.tracks[0]?.name ?? 'Track'} (${i + 1} of ${parts})`, type: g.tracks[0]?.type, segments: [pts.slice(from, to + 1)] }], i === 0));
      }
    }
    const outFiles = pieces.map((p) => ({ name: `${base}-${p.label}.gpx`, type: MIME.gpx, bytes: enc.encode(writeGpx(p.gpx)) }));
    const lines = pieces.map((p, i) => { const n = p.gpx.tracks.reduce((sum, t) => sum + t.segments.flat().length, 0); return `${outFiles[i]!.name}: ${n} track point${n === 1 ? '' : 's'}`; });
    return { text: lines.join('\n'), data: { files: outFiles.length, splitBy }, files: outFiles };
  },
};

// ---------------------------------------------------------------- validating GeoJSON

/** Twice the signed area of a ring in degrees; positive means anticlockwise. */
export function ringArea(ring: Position[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) sum += ring[i]![0]! * ring[i + 1]![1]! - ring[i + 1]![0]! * ring[i]![1]!;
  return sum;
}

const GEOJSON_TYPES = ['FeatureCollection', 'Feature', 'Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon', 'GeometryCollection'];

/** The GeoJSON type name closest to a misspelt one (case ignored), when it is within 2 edits. */
function nearestType(name: string): string | undefined {
  const distance = (a: string, b: string) => {
    let row = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
      row = next;
    }
    return row[b.length]!;
  };
  const scored = GEOJSON_TYPES.map((t) => ({ t, d: distance(name.toLowerCase(), t.toLowerCase()) })).sort((a, b) => a.d - b.d);
  return scored[0]!.d <= 2 ? scored[0]!.t : undefined;
}

export const geojsonValidator: Engine = {
  id: 'geo-geojson-validate',
  outputsFiles: true,
  params: {
    input: { type: 'text', required: true, description: 'GeoJSON text: a FeatureCollection, Feature or bare geometry.' },
    fix: { type: 'boolean', default: true, description: 'Also return a repaired copy (fixed.geojson): rings closed and wound by the right-hand rule, repeated points removed, the obsolete "crs" member dropped.' },
  },
  run({ input, fix }) {
    let value: unknown;
    try { value = JSON.parse(input); } catch (error) { return { text: `invalid: not JSON (${describeJsonError(input) ?? (error as Error).message})`, data: { valid: false, errors: ['not valid JSON'], warnings: [] } }; }
    const errors: string[] = [], warnings: string[] = [];
    const fixes = new Set<string>();
    const isPos = (p: unknown): p is number[] => Array.isArray(p) && p.length >= 2 && p.every((x) => typeof x === 'number' && Number.isFinite(x));
    const checkPos = (p: unknown, where: string): number[] | null => {
      if (!isPos(p)) { errors.push(`${where}: a position must be an array of 2 or 3 numbers`); return null; }
      if (p.length > 3) warnings.push(`${where}: positions should have at most 3 numbers (longitude, latitude, height)`);
      if (Math.abs(p[0]!) > 180 || Math.abs(p[1]!) > 90) {
        const swapped = Math.abs(p[1]!) <= 180 && Math.abs(p[0]!) <= 90;
        errors.push(`${where}: [${p[0]}, ${p[1]}] is outside longitude ±180, latitude ±90${swapped ? '; latitude and longitude look swapped (GeoJSON is [longitude, latitude])' : ''}`);
      }
      return p;
    };
    const dedupe = (line: number[][]) => line.filter((p, i) => i === 0 || p.some((x, k) => x !== line[i - 1]![k]));
    const line = (c: unknown, where: string, min: number): number[][] | null => {
      if (!Array.isArray(c)) { errors.push(`${where}: coordinates must be an array of positions`); return null; }
      const pts = c.map((p, i) => checkPos(p, `${where}[${i}]`));
      if (pts.some((p) => p === null)) return null;
      let out = pts as number[][];
      const d = dedupe(out);
      if (d.length !== out.length) { warnings.push(`${where}: repeats a point straight after itself`); if (fix) { fixes.add('removed repeated consecutive points'); out = d; } }
      if (out.length < min) errors.push(`${where}: needs at least ${min} positions (has ${out.length})`);
      return out;
    };
    const polygon = (c: unknown, where: string): number[][][] | null => {
      if (!Array.isArray(c)) { errors.push(`${where}: a polygon must be an array of rings`); return null; }
      return c.map((ringValue, r) => {
        const w = `${where} ring ${r}`;
        let ring = line(ringValue, w, 0);
        if (!ring) return [];
        const first = ring[0], last = ring.at(-1);
        if (first && last && first.some((x, k) => x !== last[k])) {
          errors.push(`${w}: a linear ring must end where it starts`);
          if (fix) { ring = [...ring, [...first]]; fixes.add('closed unclosed rings'); }
        }
        if (ring.length < 4) errors.push(`${w}: a linear ring needs at least 4 positions (has ${ring.length})`);
        else {
          const area = ringArea(ring);
          const wantCcw = r === 0;
          if (area !== 0 && (area > 0) !== wantCcw) {
            if (fix) { ring = [...ring].reverse(); fixes.add('rewound rings by the right-hand rule (outer anticlockwise, holes clockwise)'); }
            warnings.push(`${w}: ${wantCcw ? 'the outer ring should run anticlockwise' : 'holes should run clockwise'} (RFC 7946 right-hand rule; many tools ignore this, some draw it inside out)`);
          }
        }
        return ring;
      });
    };
    const geometry = (g: unknown, where: string): unknown => {
      if (g === null) return null;
      if (typeof g !== 'object' || Array.isArray(g)) { errors.push(`${where}: a geometry must be an object or null`); return g; }
      const o = { ...(g as Record<string, unknown>) };
      const c = o.coordinates;
      switch (o.type) {
        case 'Point': { const p = checkPos(c, where); if (p) o.coordinates = p; break; }
        case 'MultiPoint': { const l = line(c, where, 0); if (l) o.coordinates = l; break; }
        case 'LineString': { const l = line(c, where, 2); if (l) o.coordinates = l; break; }
        case 'MultiLineString':
          if (!Array.isArray(c)) errors.push(`${where}: coordinates must be an array of lines`);
          else o.coordinates = c.map((l, i) => line(l, `${where} line ${i}`, 2) ?? l);
          break;
        case 'Polygon': { const p = polygon(c, where); if (p) o.coordinates = p; break; }
        case 'MultiPolygon':
          if (!Array.isArray(c)) errors.push(`${where}: coordinates must be an array of polygons`);
          else o.coordinates = c.map((p, i) => polygon(p, `${where} polygon ${i}`) ?? p);
          break;
        case 'GeometryCollection':
          if (!Array.isArray(o.geometries)) errors.push(`${where}: a GeometryCollection needs a "geometries" array`);
          else o.geometries = o.geometries.map((sub, i) => geometry(sub, `${where} geometry ${i}`));
          break;
        default: {
          // At the top a misspelt Feature or FeatureCollection lands here too, so name every type.
          const near = typeof o.type === 'string' ? nearestType(o.type) : undefined;
          errors.push(o.type === undefined ? `${where}: a geometry needs a "type" (Point, LineString, Polygon...)`
            : where === 'geometry' ? `${JSON.stringify(o.type)} is not a GeoJSON type (${GEOJSON_TYPES.join(', ')})${near ? `; did you mean "${near}"?` : ''}`
            : `${where}: ${JSON.stringify(o.type)} is not a geometry type${near ? `; did you mean "${near}"?` : ''}`);
          return o;
        }
      }
      if (o.type !== 'GeometryCollection' && !('coordinates' in o)) errors.push(`${where}: missing "coordinates"`);
      return o;
    };
    const featureOf = (f: unknown, where: string): unknown => {
      if (typeof f !== 'object' || f === null || Array.isArray(f)) { errors.push(`${where}: a feature must be an object`); return f; }
      const o = { ...(f as Record<string, unknown>) };
      if (o.type !== 'Feature') errors.push(`${where}: "type" must be "Feature"`);
      if (!('geometry' in o)) errors.push(`${where}: missing "geometry" (use null for none)`);
      else o.geometry = geometry(o.geometry, `${where} geometry`);
      if (!('properties' in o)) { errors.push(`${where}: missing "properties" (use null for none)`); if (fix) { o.properties = null; fixes.add('added missing "properties": null'); } }
      else if (o.properties !== null && (typeof o.properties !== 'object' || Array.isArray(o.properties))) errors.push(`${where}: "properties" must be an object or null`);
      if ('id' in o && typeof o.id !== 'string' && typeof o.id !== 'number') errors.push(`${where}: "id" must be a string or number`);
      checkBbox(o, `${where}: `, errors, warnings);
      return o;
    };
    let fixed: unknown = value;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) errors.push('GeoJSON must be a JSON object');
    else {
      const o = { ...(value as Record<string, unknown>) };
      if ('crs' in o) {
        warnings.push('"crs" is not part of RFC 7946; coordinates are always WGS 84 longitude, latitude');
        if (fix) { delete o.crs; fixes.add('dropped the "crs" member'); }
      }
      if (o.type === 'FeatureCollection') {
        if (!Array.isArray(o.features)) errors.push('A FeatureCollection needs a "features" array');
        else o.features = o.features.map((f, i) => featureOf(f, `feature ${i}`));
      } else if (o.type === 'Feature') Object.assign(o, featureOf(o, 'feature') as object);
      else Object.assign(o, geometry(o, 'geometry') as object);
      checkBbox(o, '', errors, warnings);
      fixed = o;
    }
    const valid = errors.length === 0;
    const lines = [valid ? `valid GeoJSON${warnings.length ? ` with ${warnings.length} warning${warnings.length === 1 ? '' : 's'}` : ''}` : `invalid: ${errors.length} error${errors.length === 1 ? '' : 's'}`];
    for (const e of errors.slice(0, 50)) lines.push(`error: ${e}`);
    for (const w of warnings.slice(0, 50)) lines.push(`warning: ${w}`);
    if (errors.length > 50 || warnings.length > 50) lines.push('(only the first 50 of each are listed)');
    // The repaired copy is a download of its own, so the report and the GeoJSON are never copied together.
    const repaired = fix && fixes.size > 0;
    if (repaired) lines.push(...[...fixes].map((f) => `fixed: ${f}`), 'The repaired GeoJSON is in fixed.geojson.');
    return {
      text: lines.join('\n'),
      data: { valid, errors, warnings, fixes: [...fixes], fixed: repaired ? fixed : undefined },
      ...(repaired ? { files: [{ name: 'fixed.geojson', type: 'application/geo+json', bytes: enc.encode(`${JSON.stringify(fixed)}\n`) }] } : {}),
    };
  },
};
