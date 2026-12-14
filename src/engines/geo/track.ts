// Distance, climb, duration and bounds of the tracks in a GPX, KML, KMZ or GeoJSON file, and an
// elevation profile. Shared by the gpx-track-stats tool and the gpx-viewer app; all local.
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { LIGHT_THEME, niceTicks, tidy, type ChartTheme } from '../data/chart.ts';
import { geodesicInverse } from './geodesic.ts';
import { gpxToGeoJson, readGeoFile, xmlEscape, type FeatureCollection, type Geometry, type Position } from './formats.ts';
import { isFitFile, readActivity } from './fit.ts';
import { maxOf, minOf } from '../extremes.ts';

export interface Bounds { south: number; west: number; north: number; east: number }

export interface TrackLine {
  name: string;
  /** A GPX route (a planned way) or track (a recording), when the file says which. */
  kind?: 'route' | 'track';
  /** Each part (a segment) as [lon, lat, ele?] positions. */
  parts: Position[][];
  /** ISO times per part, where the file has them. */
  times?: (string | undefined)[][];
}

export interface TrackStats {
  lines: { name: string; points: number; metres: number; gain: number; loss: number; seconds?: number }[];
  /** Planned routes in a file that also has tracks: listed, but left out of the totals. */
  routes: { name: string; points: number; metres: number }[];
  metres: number;
  points: number;
  /** Total climb and descent in metres, from consecutive elevations (none when the file has no elevations). */
  gain: number;
  loss: number;
  minEle?: number;
  maxEle?: number;
  seconds?: number;
  /** Time spent moving: steps within a segment at walking pace or faster (stops and gaps between segments left out). */
  movingSeconds?: number;
  start?: string;
  end?: string;
  bounds?: Bounds;
  waypoints: number;
  /** Distance along the way (m) and elevation (m) at each point that has one, for a profile. */
  profile: { metres: number; ele: number }[];
}

/** Metres between two [lon, lat] positions on WGS 84 (the geodesic). */
export const stepMetres = (a: Position, b: Position): number => {
  const p = { lat: a[1]!, lon: a[0]! }, q = { lat: b[1]!, lon: b[0]! };
  return geodesicInverse(p, q).distance;
};

/** Lines (tracks, routes, LineStrings) and point count of a feature collection. */
export function trackLines(fc: FeatureCollection): { lines: TrackLine[]; waypoints: number } {
  const lines: TrackLine[] = [];
  let waypoints = 0;
  const visit = (geometry: Geometry | null, name: string, times: unknown, kind: TrackLine['kind']) => {
    if (!geometry) return;
    const tag = kind ? { kind } : {};
    if (geometry.type === 'Point') waypoints++;
    else if (geometry.type === 'MultiPoint') waypoints += geometry.coordinates.length;
    else if (geometry.type === 'LineString') lines.push({ name, ...tag, parts: [geometry.coordinates], times: Array.isArray(times) && !Array.isArray(times[0]) ? [times as string[]] : undefined });
    else if (geometry.type === 'MultiLineString') lines.push({ name, ...tag, parts: geometry.coordinates, times: Array.isArray(times) && Array.isArray(times[0]) ? times as string[][] : undefined });
    else if (geometry.type === 'GeometryCollection') geometry.geometries.forEach((g) => visit(g, name, undefined, kind));
  };
  fc.features.forEach((f, i) => {
    const props = f.properties ?? {};
    const kind = props.kind === 'route' || props.kind === 'track' ? props.kind : undefined;
    visit(f.geometry, typeof props.name === 'string' && props.name ? props.name : `Line ${i + 1}`, props.times, kind);
  });
  return { lines: lines.filter((line) => line.parts.some((part) => part.length > 0)), waypoints };
}

/** Metres per second below which a step between two timed points counts as stopped (about 1 km/h). */
const MOVING_SPEED = 0.3;

export function trackStats(fc: FeatureCollection): TrackStats {
  const all = trackLines(fc);
  // A GPX with both a planned route and a recorded track (Garmin and Komoot exports): the track is what was done.
  const recorded = all.lines.some((line) => line.kind !== 'route');
  const lines = recorded ? all.lines.filter((line) => line.kind !== 'route') : all.lines;
  const routes = recorded ? all.lines.filter((line) => line.kind === 'route') : [];
  const stats: TrackStats = { lines: [], routes: [], metres: 0, points: 0, gain: 0, loss: 0, waypoints: all.waypoints, profile: [] };
  let south = Infinity, west = Infinity, north = -Infinity, east = -Infinity;
  const allTimes: number[] = [];
  let moving = 0, movingTimed = false;
  const widen = (p: Position) => {
    if (!(Math.abs(p[1]!) <= 90) || !(Math.abs(p[0]!) <= 180)) throw new ToolError(`A point at latitude ${p[1]}, longitude ${p[0]} is off the globe: latitude must be from -90 to 90 and longitude from -180 to 180`);
    south = Math.min(south, p[1]!); north = Math.max(north, p[1]!); west = Math.min(west, p[0]!); east = Math.max(east, p[0]!); };
  for (const point of fc.features.filter((f) => f.geometry?.type === 'Point')) widen((point.geometry as { coordinates: Position }).coordinates);
  for (const line of lines) {
    let metres = 0, gain = 0, loss = 0, points = 0, seconds = 0, timed = false;
    line.parts.forEach((part, k) => {
      let lastEle: number | undefined;
      let lastTime: number | undefined;
      part.forEach((p, i) => {
        widen(p);
        points++;
        const step = i > 0 ? stepMetres(part[i - 1]!, p) : 0;
        metres += step;
        const ele = p[2];
        if (typeof ele === 'number' && Number.isFinite(ele)) {
          if (lastEle !== undefined) { if (ele > lastEle) gain += ele - lastEle; else loss += lastEle - ele; }
          lastEle = ele;
          stats.minEle = Math.min(stats.minEle ?? ele, ele);
          stats.maxEle = Math.max(stats.maxEle ?? ele, ele);
          stats.profile.push({ metres: stats.metres + metres, ele });
        }
        const t = Date.parse(line.times?.[k]?.[i] ?? '');
        if (Number.isFinite(t)) {
          allTimes.push(t);
          // Moving between segments (a pause) is not counted; within a segment it is.
          if (lastTime !== undefined && t > lastTime) {
            const dt = (t - lastTime) / 1000;
            seconds += dt;
            timed = true;
            // A step slower than about 1 km/h is a stop, not moving time.
            if (step / dt >= MOVING_SPEED) moving += dt;
            movingTimed = true;
          }
          lastTime = t;
        }
      });
    });
    stats.lines.push({ name: line.name, points, metres, gain, loss, ...(timed ? { seconds } : {}) });
    stats.metres += metres;
    stats.points += points;
    stats.gain += gain;
    stats.loss += loss;
  }
  for (const route of routes) {
    let metres = 0, points = 0;
    for (const part of route.parts) part.forEach((p, i) => { points++; if (i > 0) metres += stepMetres(part[i - 1]!, p); });
    stats.routes.push({ name: route.name, points, metres });
  }
  // The profile starts at 0 at the first point with an elevation.
  const offset = stats.profile[0]?.metres ?? 0;
  if (offset) stats.profile = stats.profile.map((p) => ({ metres: p.metres - offset, ele: p.ele }));
  if (allTimes.length > 1) {
    const first = minOf(allTimes), last = maxOf(allTimes);
    stats.start = new Date(first).toISOString().replace('.000Z', 'Z');
    stats.end = new Date(last).toISOString().replace('.000Z', 'Z');
    stats.seconds = (last - first) / 1000;
  }
  if (movingTimed) stats.movingSeconds = moving;
  if (Number.isFinite(south)) stats.bounds = { south, west, north, east };
  return stats;
}

const round = (n: number, places: number) => Number(n.toFixed(places));
export const distanceText = (metres: number, units: 'metric' | 'imperial') => (units === 'imperial' ? `${(metres / 1609.344).toFixed(2)} mi` : `${(metres / 1000).toFixed(2)} km`);
export const heightText = (metres: number, units: 'metric' | 'imperial') => (units === 'imperial' ? `${Math.round(metres / 0.3048)} ft` : `${Math.round(metres)} m`);
export function durationText(seconds: number): string {
  if (!Number.isFinite(seconds)) throw new ToolError('A duration works out too large (or not a number); check the track\'s times');
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : m ? `${m} min ${String(r).padStart(2, '0')} s` : `${r} s`;
}

/** The elevation profile as an SVG area chart, at most `max` points (evenly picked, keeping the ends). */
export function profileSvg(stats: TrackStats, units: 'metric' | 'imperial', max = 400, theme: ChartTheme = LIGHT_THEME): string | undefined {
  const all = stats.profile;
  if (all.length < 2) return undefined;
  const step = Math.max(1, (all.length - 1) / (max - 1));
  const picked = all.length <= max ? all : Array.from({ length: max }, (_, i) => all[Math.round(i * step)]!);
  const imperial = units === 'imperial';
  const xs = picked.map((p) => (imperial ? p.metres / 1609.344 : p.metres / 1000));
  const ys = picked.map((p) => (imperial ? p.ele / 0.3048 : p.ele));
  // Drawn small (640 x 300) with large type, so the labels stay readable when the picture is shrunk to a phone.
  const W = 640, H = 300, left = 66, right = 22, top = 40, bottom = 52;
  const plotW = W - left - right, plotH = H - top - bottom;
  const xTicks = niceTicks(0, Math.max(...xs.slice(-1), 1e-9), 5);
  const yTicks = niceTicks(Math.min(...ys), Math.max(...ys), 4);
  const x1 = xTicks.at(-1)!, y0 = yTicks[0]!, y1 = yTicks.at(-1)!;
  const x = (v: number) => (left + (v / x1) * plotW).toFixed(1);
  const y = (v: number) => (top + plotH - ((v - y0) / (y1 - y0)) * plotH).toFixed(1);
  const unitX = imperial ? 'mi' : 'km', unitY = imperial ? 'ft' : 'm';
  const line = xs.map((v, i) => `${x(v)},${y(ys[i]!)}`).join(' ');
  const base = (top + plotH).toFixed(1);
  const label = (attrs: string, body: string) => `<text ${attrs}>${xmlEscape(body)}</text>`;
  const parts = [
    `<title>${xmlEscape(`Elevation profile: ${Math.round(Math.min(...ys))} to ${Math.round(Math.max(...ys))} ${unitY} over ${tidy(+xs.at(-1)!.toFixed(2))} ${unitX}`)}</title>`,
    `<rect width="${W}" height="${H}" fill="${theme.panel}"/>`,
    label(`x="${left}" y="26" fill="${theme.ink}" font-size="17" font-weight="700"`, 'Elevation profile'),
    ...yTicks.map((t) => `<line x1="${left}" x2="${W - right}" y1="${y(t)}" y2="${y(t)}" stroke="${theme.line}"/>${label(`x="${left - 8}" y="${(Number(y(t)) + 5).toFixed(1)}" text-anchor="end" fill="${theme.dim}"`, tidy(t))}`),
    ...xTicks.map((t) => label(`x="${x(t)}" y="${(top + plotH + 22).toFixed(1)}" text-anchor="middle" fill="${theme.dim}"`, tidy(t))),
    `<polygon points="${x(xs[0]!)},${base} ${line} ${x(xs.at(-1)!)},${base}" fill="${theme.accent}" fill-opacity="0.16"/>`,
    `<polyline points="${line}" fill="none" stroke="${theme.accent}" stroke-width="2.5" stroke-linejoin="round"/>`,
    `<line x1="${left}" x2="${W - right}" y1="${base}" y2="${base}" stroke="${theme.dim}"/>`,
    label(`x="${(left + plotW / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="${theme.ink}"`, `Distance (${unitX})`),
    label(`x="18" y="${(top + plotH / 2).toFixed(1)}" text-anchor="middle" fill="${theme.ink}" transform="rotate(-90 18 ${(top + plotH / 2).toFixed(1)})"`, `Elevation (${unitY})`),
  ];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" font-family="system-ui, -apple-system, 'Segoe UI', sans-serif" font-size="15">${parts.join('')}</svg>`;
}

export function statsText(stats: TrackStats, units: 'metric' | 'imperial'): string {
  const lines = [`Distance: ${distanceText(stats.metres, units)} over ${stats.points} point${stats.points === 1 ? '' : 's'} in ${stats.lines.length} line${stats.lines.length === 1 ? '' : 's'}`];
  if (stats.minEle !== undefined) {
    lines.push(`Climb: ${heightText(stats.gain, units)} up, ${heightText(stats.loss, units)} down`);
    lines.push(`Elevation: ${heightText(stats.minEle, units)} to ${heightText(stats.maxEle!, units)}`);
  } else lines.push('Elevation: none in the file');
  if (stats.seconds !== undefined) lines.push(`Time: ${durationText(stats.seconds)}, ${stats.start} to ${stats.end}`);
  if (stats.movingSeconds !== undefined) lines.push(`Moving time: ${durationText(stats.movingSeconds)}`);
  if (stats.bounds) {
    const b = stats.bounds;
    lines.push(`Bounds: ${b.south.toFixed(5)}, ${b.west.toFixed(5)} to ${b.north.toFixed(5)}, ${b.east.toFixed(5)} (south-west to north-east)`);
  }
  if (stats.waypoints) lines.push(`Waypoints: ${stats.waypoints}`);
  if (stats.lines.length > 1) {
    lines.push('', 'By line:');
    for (const line of stats.lines) lines.push(`  ${line.name}: ${distanceText(line.metres, units)}${line.gain || line.loss ? `, ${heightText(line.gain, units)} up` : ''}${line.seconds !== undefined ? `, ${durationText(line.seconds)}` : ''}`);
  }
  if (stats.routes.length) {
    lines.push('', `Planned route${stats.routes.length === 1 ? '' : 's'} in the file (not counted above):`);
    for (const route of stats.routes) lines.push(`  ${route.name}: ${distanceText(route.metres, units)} over ${route.points} point${route.points === 1 ? '' : 's'}`);
  }
  return lines.join('\n');
}

export const gpxTrackStats: Engine = {
  id: 'geo-track-stats',
  params: {
    input: { type: 'file', required: true, accept: ['.gpx', '.kml', '.kmz', '.geojson', '.json', '.fit', '.tcx'], description: 'A GPX, KML, KMZ, GeoJSON, FIT or TCX file with one or more tracks or lines. When a GPX holds both a recorded track and a planned route, only the track is counted.' },
    units: { type: 'enum', values: ['metric', 'imperial'], default: 'metric', description: 'Kilometres and metres, or miles and feet.' },
  },
  run({ input, units }) {
    const file = input as FileData;
    // FIT and TCX activity files are read as fit-to-gpx reads them.
    const activity = isFitFile(file.bytes) || /^(?:\xEF\xBB\xBF)?\s*(?:<\?xml[^>]*>\s*)?<([\w.-]+:)?TrainingCenterDatabase\b/.test(String.fromCharCode(...file.bytes.subarray(0, 400)));
    const read = activity ? (() => { const a = readActivity(file); return { format: a.from.toLowerCase(), fc: gpxToGeoJson(a.gpx) }; })() : readGeoFile(file);
    const stats = trackStats(read.fc);
    if (stats.lines.length === 0) throw new ToolError(`${(input as FileData).name} has no tracks or lines, only ${stats.waypoints} point${stats.waypoints === 1 ? '' : 's'}`);
    const u = units as 'metric' | 'imperial';
    const svg = profileSvg(stats, u);
    return {
      text: statsText(stats, u),
      data: {
        format: read.format, lines: stats.lines.length, points: stats.points, ...(stats.routes.length ? { routes: stats.routes.map((r) => ({ name: r.name, points: r.points, metres: round(r.metres, 1) })) } : {}), metres: round(stats.metres, 1), gainMetres: round(stats.gain, 1), lossMetres: round(stats.loss, 1),
        ...(stats.minEle !== undefined ? { minElevation: stats.minEle, maxElevation: stats.maxEle } : {}),
        ...(stats.seconds !== undefined ? { seconds: stats.seconds, start: stats.start, end: stats.end } : {}),
        ...(stats.movingSeconds !== undefined ? { movingSeconds: stats.movingSeconds } : {}),
        bounds: stats.bounds, waypoints: stats.waypoints, ...(svg ? { svg } : {}),
      },
    };
  },
};
