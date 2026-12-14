// Coordinates on the WGS 84 ellipsoid: reading and writing decimal degrees, degrees-minutes-
// seconds, UTM and MGRS; great-circle and ellipsoidal distances; geohashes; and Google's
// encoded polylines. Everything is worked out locally from the numbers typed.
import type { Engine } from '../../registry.ts';
import { clean, need, num, out } from '../calc/util.ts';
import { geodesicInverse } from './geodesic.ts';

const A = 6378137;
const F = 1 / 298.257223563;
const E2 = F * (2 - F);
const E = Math.sqrt(E2);
const K0 = 0.9996;
const RAD = Math.PI / 180;

export interface LatLon { lat: number; lon: number }

// ---------------------------------------------------------------- UTM (Krüger series to n^6)

const N = F / (2 - F);
const AA = (A / (1 + N)) * (1 + N ** 2 / 4 + N ** 4 / 64 + N ** 6 / 256);
const ALPHA = [
  N / 2 - (2 / 3) * N ** 2 + (5 / 16) * N ** 3 + (41 / 180) * N ** 4 - (127 / 288) * N ** 5 + (7891 / 37800) * N ** 6,
  (13 / 48) * N ** 2 - (3 / 5) * N ** 3 + (557 / 1440) * N ** 4 + (281 / 630) * N ** 5 - (1983433 / 1935360) * N ** 6,
  (61 / 240) * N ** 3 - (103 / 140) * N ** 4 + (15061 / 26880) * N ** 5 + (167603 / 181440) * N ** 6,
  (49561 / 161280) * N ** 4 - (179 / 168) * N ** 5 + (6601661 / 7257600) * N ** 6,
  (34729 / 80640) * N ** 5 - (3418889 / 1995840) * N ** 6,
  (212378941 / 319334400) * N ** 6,
];
const BETA = [
  N / 2 - (2 / 3) * N ** 2 + (37 / 96) * N ** 3 - (1 / 360) * N ** 4 - (81 / 512) * N ** 5 + (96199 / 604800) * N ** 6,
  (1 / 48) * N ** 2 + (1 / 15) * N ** 3 - (437 / 1440) * N ** 4 + (46 / 105) * N ** 5 - (1118711 / 3870720) * N ** 6,
  (17 / 480) * N ** 3 - (37 / 840) * N ** 4 - (209 / 4480) * N ** 5 + (5569 / 90720) * N ** 6,
  (4397 / 161280) * N ** 4 - (11 / 504) * N ** 5 - (830251 / 7257600) * N ** 6,
  (4583 / 161280) * N ** 5 - (108847 / 3991680) * N ** 6,
  (20648693 / 638668800) * N ** 6,
];

const BANDS = 'CDEFGHJKLMNPQRSTUVWX';

export interface Utm { zone: number; band: string; hemisphere: 'N' | 'S'; easting: number; northing: number }

/** The UTM zone for a point, with the Norway and Svalbard exceptions. */
function zoneOf(lat: number, lon: number): number {
  let zone = Math.floor((lon + 180) / 6) + 1;
  if (zone > 60) zone = 60;
  if (lat >= 56 && lat < 64 && lon >= 3 && lon < 12) zone = 32;
  if (lat >= 72 && lat <= 84 && lon >= 0 && lon < 42) zone = lon < 9 ? 31 : lon < 21 ? 33 : lon < 33 ? 35 : 37;
  return zone;
}

const bandOf = (lat: number) => BANDS[Math.min(19, Math.floor((lat + 80) / 8))]!;

/** Project a point into a given zone (or its own). */
export function toUtm(point: LatLon, forceZone?: number): Utm {
  const { lat, lon } = point;
  need(lat >= -80 && lat <= 84, 'UTM covers latitudes from 80°S to 84°N; the poles use UPS, which this tool does not write');
  const zone = forceZone ?? zoneOf(lat, lon);
  const lon0 = (zone - 1) * 6 - 180 + 3;
  let dl = lon - lon0;
  if (dl > 180) dl -= 360;
  if (dl < -180) dl += 360;
  const phi = lat * RAD, lambda = dl * RAD;
  const tau = Math.tan(phi);
  const sigma = Math.sinh(E * Math.atanh((E * tau) / Math.sqrt(1 + tau * tau)));
  const tauP = tau * Math.sqrt(1 + sigma * sigma) - sigma * Math.sqrt(1 + tau * tau);
  const xiP = Math.atan2(tauP, Math.cos(lambda));
  const etaP = Math.asinh(Math.sin(lambda) / Math.sqrt(tauP * tauP + Math.cos(lambda) ** 2));
  let xi = xiP, eta = etaP;
  for (let j = 1; j <= 6; j++) {
    xi += ALPHA[j - 1]! * Math.sin(2 * j * xiP) * Math.cosh(2 * j * etaP);
    eta += ALPHA[j - 1]! * Math.cos(2 * j * xiP) * Math.sinh(2 * j * etaP);
  }
  const easting = K0 * AA * eta + 500000;
  let northing = K0 * AA * xi;
  if (lat < 0) northing += 10000000;
  return { zone, band: bandOf(lat), hemisphere: lat < 0 ? 'S' : 'N', easting, northing };
}

export function fromUtm(zone: number, hemisphere: 'N' | 'S', easting: number, northing: number): LatLon {
  need(zone >= 1 && zone <= 60, 'A UTM zone is from 1 to 60');
  const x = easting - 500000;
  const y = hemisphere === 'S' ? northing - 10000000 : northing;
  const xi = y / (K0 * AA), eta = x / (K0 * AA);
  let xiP = xi, etaP = eta;
  for (let j = 1; j <= 6; j++) {
    xiP -= BETA[j - 1]! * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    etaP -= BETA[j - 1]! * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  const sinhEtaP = Math.sinh(etaP), cosXiP = Math.cos(xiP);
  const tauP = Math.sin(xiP) / Math.sqrt(sinhEtaP * sinhEtaP + cosXiP * cosXiP);
  let tau = tauP;
  for (let i = 0; i < 20; i++) {
    const sigma = Math.sinh(E * Math.atanh((E * tau) / Math.sqrt(1 + tau * tau)));
    const tauI = tau * Math.sqrt(1 + sigma * sigma) - sigma * Math.sqrt(1 + tau * tau);
    const delta = ((tauP - tauI) / Math.sqrt(1 + tauI * tauI)) * ((1 + (1 - E2) * tau * tau) / ((1 - E2) * Math.sqrt(1 + tau * tau)));
    tau += delta;
    if (Math.abs(delta) < 1e-13) break;
  }
  const lat = Math.atan(tau) / RAD;
  let lon = Math.atan2(sinhEtaP, cosXiP) / RAD + (zone - 1) * 6 - 180 + 3;
  if (lon > 180) lon -= 360;
  if (lon < -180) lon += 360;
  return { lat, lon };
}

// ---------------------------------------------------------------- MGRS

const COLUMN_SETS = ['STUVWXYZ', 'ABCDEFGH', 'JKLMNPQR'];
const ROWS = 'ABCDEFGHJKLMNPQRSTUV';

/** UTM easting and northing rounded to the millimetre, so whole-metre input truncates to the same metre (not 448251.9999 to 448251). */
const utmMm = (point: LatLon) => {
  const u = toUtm(point);
  return { ...u, easting: Math.round(u.easting * 1000) / 1000, northing: Math.round(u.northing * 1000) / 1000 };
};

export function toMgrs(point: LatLon, digits = 5): string {
  const u = utmMm(point);
  const col = COLUMN_SETS[u.zone % 3]![Math.floor(u.easting / 100000) - 1]!;
  const row = ROWS[(Math.floor(u.northing / 100000) + (u.zone % 2 === 0 ? 5 : 0)) % 20]!;
  const scale = 10 ** (5 - digits);
  const e = Math.floor((u.easting % 100000) / scale), n = Math.floor((u.northing % 100000) / scale);
  return `${u.zone}${u.band} ${col}${row}${digits ? ` ${String(e).padStart(digits, '0')} ${String(n).padStart(digits, '0')}` : ''}`;
}

export function fromMgrs(text: string): LatLon & { precision: number } {
  const m = /^(\d{1,2})([C-HJ-NP-X])\s*([A-HJ-NP-Z])([A-HJ-NP-V])\s*(\d*)\s*(\d*)$/i.exec(text.trim().replace(/\s+/g, ' '));
  need(m, `"${text}" is not an MGRS reference such as 18S UJ 23487 06483`);
  const zone = Number(m![1]), band = m![2]!.toUpperCase(), col = m![3]!.toUpperCase(), row = m![4]!.toUpperCase();
  let digits = m![5]! + m![6]!;
  need(digits.length % 2 === 0 && digits.length <= 10, 'An MGRS reference has the same number of easting and northing digits, up to 5 each');
  const half = digits.length / 2;
  const e100 = COLUMN_SETS[zone % 3]!.indexOf(col);
  need(e100 >= 0, `"${col}" is not a valid 100 km column letter in zone ${zone}`);
  const rowIndex = (ROWS.indexOf(row) - (zone % 2 === 0 ? 5 : 0) + 20) % 20;
  const scale = 10 ** (5 - half);
  // The centre of the square at the given precision.
  const within = (s: string) => (s === '' ? 50000 : Number(s) * scale + scale / 2);
  const easting = (e100 + 1) * 100000 + within(digits.slice(0, half));
  const base = rowIndex * 100000 + within(digits.slice(half));
  const hemisphere: 'N' | 'S' = band < 'N' ? 'S' : 'N';
  // Row letters repeat every 2,000 km; take the repeat that lands nearest the latitude band.
  const bandMid = -80 + BANDS.indexOf(band) * 8 + (band === 'X' ? 6 : 4);
  let best: LatLon | undefined;
  for (let northing = base; northing < 10000000; northing += 2000000) {
    const p = fromUtm(zone, hemisphere, easting, northing);
    if (!best || Math.abs(p.lat - bandMid) < Math.abs(best.lat - bandMid)) best = p;
  }
  return { ...best!, precision: scale };
}

// ---------------------------------------------------------------- reading coordinates

function dmsPart(text: string): { value: number; axis?: 'lat' | 'lon'; numbers: number } {
  let t = text.trim().toUpperCase();
  let sign = 1;
  let axis: 'lat' | 'lon' | undefined;
  const hemi = /^([NSEW])\s*|\s*([NSEW])$/.exec(t);
  if (hemi) {
    const h = hemi[1] ?? hemi[2]!;
    axis = h === 'N' || h === 'S' ? 'lat' : 'lon';
    if (h === 'S' || h === 'W') sign = -1;
    t = t.replace(hemi[0], '').trim();
  }
  // A minus sign and a hemisphere letter say the same thing; the letter wins.
  if (t.startsWith('-')) { if (!hemi) sign = -1; t = t.slice(1); } else if (t.startsWith('+')) t = t.slice(1);
  const numbers = t.replace(/[°º˚d′’'´m″”"s]+/gi, ' ').trim().split(/\s+/).filter(Boolean);
  need(numbers.length >= 1 && numbers.length <= 3 && numbers.every((n) => /^\d+(\.\d+)?$/.test(n)), `"${text.trim()}" is not a coordinate`);
  const [d, m = '0', s = '0'] = numbers;
  need(Number(m) < 60 && Number(s) < 60, `Minutes and seconds must be below 60 in "${text.trim()}"`);
  return { value: sign * (Number(d) + Number(m) / 60 + Number(s) / 3600), axis, numbers: numbers.length };
}

/** Read latitude and longitude in decimal degrees, DMS, DDM, UTM or MGRS (and, with allowGeohash, a geohash's centre). */
export function parsePoint(input: string, allowGeohash = false): LatLon & { format: string } {
  // "UTM 30U ..." and "MGRS 30U XC ..." name their form; the rest is read the same way without the label.
  const label = /^(UTM|MGRS)[\s:]+/i.exec(input.trim());
  const text = input.trim().slice(label?.[0].length ?? 0).replace(/[′’]/g, "'").replace(/[″”]|''/g, '"');
  need(text !== '', 'Give a coordinate, such as 51.5074, -0.1278');
  if (/^\d{1,2}[C-HJ-NP-X]\s*[A-HJ-NP-Z]{2}(\s*\d+){0,2}$/i.test(text)) return { ...fromMgrs(text), format: 'MGRS' };
  need(label?.[1]!.toUpperCase() !== 'MGRS', `"${input.trim()}" is not an MGRS reference such as 30U XC 99316 10164`);
  // A geohash: one word of its 32 letters and digits, with at least one letter (a bare number is not a position).
  if (allowGeohash && !label && /^[0-9b-hjkmnp-z]{1,12}$/i.test(text) && /[a-z]/i.test(text)) {
    const b = geohashBounds(text);
    return { lat: (b.south + b.north) / 2, lon: (b.west + b.east) / 2, format: 'geohash' };
  }
  const utm = /^(\d{1,2})\s*([C-HJ-NP-X]|north|south)?\s+(\d+(?:\.\d+)?)\s*(?:m\s*)?E?\s*,?\s+(\d+(?:\.\d+)?)\s*(?:m\s*)?N?$/i.exec(text);
  if (utm) {
    const zone = Number(utm[1]);
    const letter = (utm[2] ?? '').toUpperCase();
    const easting = Number(utm[3]), northing = Number(utm[4]);
    let hemisphere: 'N' | 'S' = letter === 'SOUTH' || (letter.length === 1 && letter < 'N') ? 'S' : 'N';
    if (letter === 'S') {
      // "S" is both a latitude band (32-40°N) and a common way to write "south": take the reading that fits.
      const asBand = fromUtm(zone, 'N', easting, northing);
      if (!(asBand.lat >= 32 && asBand.lat < 40)) hemisphere = 'S';
    }
    need(easting > 100000 && easting < 900000, 'A UTM easting is between 100,000 and 900,000 metres');
    return { ...fromUtm(zone, hemisphere, easting, northing), format: 'UTM' };
  }
  let parts: string[];
  // "51,5074; -0,1278": a semicolon between the two, so a comma is a decimal comma, as most of Europe writes.
  if (text.includes(';')) parts = text.split(';').map((part) => part.replace(/(\d),(\d)/g, '$1.$2'));
  else if (text.includes(',')) {
    parts = text.split(',');
    need(parts.length === 2 || !/^\s*-?\d+,\d+\s*,\s*-?\d+,\d+\s*$/.test(text), `"${input.trim()}" looks like decimal commas; use a point for decimals (51.5074, -0.1278), or separate the two with a semicolon (51,5074; -0,1278)`);
  }
  else {
    const split = /^(.*?[NS])\s*(.+[EW]|[EW].+)$/i.exec(text) ?? /^([NS].*?)\s+([EW].*)$/i.exec(text);
    if (split) parts = [split[1]!, split[2]!];
    else {
      const tokens = text.split(/\s+/);
      need(tokens.length % 2 === 0, `"${input.trim()}" could not be read; separate latitude and longitude with a comma`);
      parts = [tokens.slice(0, tokens.length / 2).join(' '), tokens.slice(tokens.length / 2).join(' ')];
    }
  }
  need(parts.length === 2, parts.length > 2 && parts.every((part) => /^\s*[-+]?\d+(\.\d+)?\s*$/.test(part))
    ? `"${input.trim()}" has ${parts.length} numbers; a position is a latitude and a longitude`
    : `"${input.trim()}" should hold a latitude and a longitude, separated by a comma`);
  let [a, b] = parts.map(dmsPart) as [ReturnType<typeof dmsPart>, ReturnType<typeof dmsPart>];
  if (a.axis === 'lon' || b.axis === 'lat') [a, b] = [b, a];
  need(Math.abs(a.value) <= 90, `Latitude ${clean(a.value)} is outside -90 to 90${Math.abs(b.value) <= 90 ? '; are latitude and longitude the wrong way round?' : ''}`);
  need(Math.abs(b.value) <= 180, `Longitude ${clean(b.value)} is outside -180 to 180`);
  const most = Math.max(a.numbers, b.numbers);
  const format = most === 3 ? 'degrees, minutes and seconds' : most === 2 ? 'degrees and decimal minutes' : 'decimal degrees';
  return { lat: a.value, lon: b.value, format };
}

// ---------------------------------------------------------------- writing coordinates

function dms(value: number, pos: string, neg: string, withSeconds: boolean): string {
  const h = value < 0 ? neg : pos;
  const abs = Math.abs(value);
  if (withSeconds) {
    let d = Math.floor(abs), m = Math.floor((abs - d) * 60), s = Number(((abs - d - m / 60) * 3600).toFixed(2));
    if (s >= 60) { s = 0; m++; }
    if (m >= 60) { m = 0; d++; }
    return `${d}°${String(m).padStart(2, '0')}′${s.toFixed(2).padStart(5, '0')}″${h}`;
  }
  let d = Math.floor(abs), m = Number(((abs - d) * 60).toFixed(4));
  if (m >= 60) { m = 0; d++; }
  return `${d}°${m.toFixed(4).padStart(7, '0')}′${h}`;
}

export const decimal = (p: LatLon, places = 6) => `${p.lat.toFixed(places)}, ${p.lon.toFixed(places)}`;

export const coordinateConverter: Engine = {
  id: 'geo-coordinates',
  params: {
    input: { type: 'string', required: true, description: 'A position in any common form: 51.5074, -0.1278 (or 51,5074; -0,1278); 51°30′26.6″N 0°07′40″W; 51 30.44 N 0 7.67 W; UTM 30U 699316 5710163; MGRS 30U XC 99316 10163; or a geohash such as gcpvj0duq (read as its centre).' },
  },
  run({ input }) {
    const p = parsePoint(input, true);
    const record: Record<string, unknown> = {
      read: `${p.format}`,
      decimal: decimal(p),
      dms: `${dms(p.lat, 'N', 'S', true)} ${dms(p.lon, 'E', 'W', true)}`,
      ddm: `${dms(p.lat, 'N', 'S', false)} ${dms(p.lon, 'E', 'W', false)}`,
    };
    if (p.lat >= -80 && p.lat <= 84) {
      const u = utmMm(p);
      record.utm = `${u.zone}${u.band} ${Math.floor(u.easting)} ${Math.floor(u.northing)}`;
      // "zone 56S" would read as latitude band S (northern), so the hemisphere is written out.
      record.utmPrecise = `zone ${u.zone}, ${u.hemisphere === 'N' ? 'northern' : 'southern'} hemisphere, easting ${u.easting.toFixed(3)} m, northing ${u.northing.toFixed(3)} m`;
      record.mgrs = toMgrs(p);
    } else record.utm = 'outside UTM (polar regions use UPS)';
    record.geohash = geohashEncode(p.lat, p.lon, 9);
    record.lat = clean(p.lat);
    record.lon = clean(p.lon);
    return out(record);
  },
};

// ---------------------------------------------------------------- distance

const R_MEAN = 6371008.8;

export function haversine(p1: LatLon, p2: LatLon): number {
  const dLat = (p2.lat - p1.lat) * RAD, dLon = (p2.lon - p1.lon) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(p1.lat * RAD) * Math.cos(p2.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * R_MEAN * Math.asin(Math.min(1, Math.sqrt(h)));
}

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const compass = (deg: number) => COMPASS[Math.round(deg / 22.5) % 16]!;

export const distanceBetween: Engine = {
  id: 'geo-distance',
  params: {
    from: { type: 'string', required: true, description: 'The first point, in decimal degrees, DMS, UTM or MGRS (such as 51.5074, -0.1278).' },
    to: { type: 'string', required: true, description: 'The second point, in the same or any other form.' },
  },
  run({ from, to }) {
    const p1 = parsePoint(from), p2 = parsePoint(to);
    const v = geodesicInverse(p1, p2);
    const g = haversine(p1, p2);
    const metres = v.distance;
    // The midpoint on the sphere.
    const φ1 = p1.lat * RAD, φ2 = p2.lat * RAD, Δλ = (p2.lon - p1.lon) * RAD;
    const bearing = v.initial;
    const Bx = Math.cos(φ2) * Math.cos(Δλ), By = Math.cos(φ2) * Math.sin(Δλ);
    const midLat = Math.atan2(Math.sin(φ1) + Math.sin(φ2), Math.hypot(Math.cos(φ1) + Bx, By)) / RAD;
    const midLon = ((p1.lon * RAD + Math.atan2(By, Math.cos(φ1) + Bx)) / RAD + 540) % 360 - 180;
    return out({
      distance: `${clean(metres / 1000)} km`,
      miles: `${clean(metres / 1609.344)} mi`,
      nauticalMiles: `${clean(metres / 1852)} nmi`,
      metres: Number(metres.toFixed(3)),
      method: 'geodesic on the WGS 84 ellipsoid (Karney 2013; accurate to well under a millimetre for any two points)',
      greatCircle: `${clean(g / 1000)} km on a sphere of radius 6371.0088 km (haversine)`,
      initialBearing: `${clean(bearing)}° (${compass(bearing)})`,
      finalBearing: `${clean(v.final)}° (${compass(v.final)})`,
      midpoint: decimal({ lat: midLat, lon: midLon }),
    });
  },
};

// ---------------------------------------------------------------- geohash

const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';

export function geohashEncode(lat: number, lon: number, precision: number): string {
  let latLo = -90, latHi = 90, lonLo = -180, lonHi = 180;
  let hash = '', bits = 0, value = 0, even = true;
  while (hash.length < precision) {
    if (even) {
      const mid = (lonLo + lonHi) / 2;
      if (lon >= mid) { value = value * 2 + 1; lonLo = mid; } else { value *= 2; lonHi = mid; }
    } else {
      const mid = (latLo + latHi) / 2;
      if (lat >= mid) { value = value * 2 + 1; latLo = mid; } else { value *= 2; latHi = mid; }
    }
    even = !even;
    if (++bits === 5) { hash += BASE32[value]; bits = 0; value = 0; }
  }
  return hash;
}

export function geohashBounds(hash: string): { south: number; west: number; north: number; east: number } {
  let latLo = -90, latHi = 90, lonLo = -180, lonHi = 180, even = true;
  for (const ch of hash.toLowerCase()) {
    const v = BASE32.indexOf(ch);
    need(v >= 0, `"${ch}" cannot appear in a geohash (it uses 0-9 and b-z without a, i, l and o)`);
    for (let bit = 4; bit >= 0; bit--) {
      const on = (v >> bit) & 1;
      if (even) { const mid = (lonLo + lonHi) / 2; if (on) lonLo = mid; else lonHi = mid; }
      else { const mid = (latLo + latHi) / 2; if (on) latLo = mid; else latHi = mid; }
      even = !even;
    }
  }
  return { south: latLo, west: lonLo, north: latHi, east: lonHi };
}

/** A length in metres to 3 significant figures, in km, m, cm or mm. */
function size(metres: number): string {
  const sig = (n: number) => String(Number(n.toPrecision(3)));
  if (metres >= 1000) return `${sig(metres / 1000)} km`;
  if (metres >= 1) return `${sig(metres)} m`;
  if (metres >= 0.01) return `${sig(metres * 100)} cm`;
  return `${sig(metres * 1000)} mm`;
}
/** An angle in plain decimals (no exponent), to 3 significant figures. */
const degrees = (deg: number) => (deg === 0 ? '0' : deg.toFixed(Math.max(0, 2 - Math.floor(Math.log10(Math.abs(deg))))).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, ''));
/** A geohash cell's width (west to east, along its southern edge) and height. */
const cellSize = (b: { south: number; west: number; north: number; east: number }) => {
  const mid = (b.west + b.east) / 2;
  return `${size(haversine({ lat: b.south, lon: b.west }, { lat: b.south, lon: b.east }))} wide × ${size(haversine({ lat: b.south, lon: mid }, { lat: b.north, lon: mid }))} tall`;
};

export const geohash: Engine = {
  id: 'geo-geohash',
  params: {
    input: { type: 'string', required: true, description: 'A geohash to decode (such as u4pruydqqvj), or a position to encode (such as 57.64911, 10.40744).' },
    precision: num('Characters in the geohash when encoding, 1 to 12 (9 is about 5 m).', 9),
  },
  run({ input, precision }) {
    const text = input.trim();
    // One word of geohash characters is a geohash, also when it is all digits ("0000"): a position needs two numbers.
    if (/^[0-9b-hjkmnp-z]{1,22}$/i.test(text)) {
      const b = geohashBounds(text);
      const lat = (b.south + b.north) / 2, lon = (b.west + b.east) / 2;
      const hash = text.toLowerCase();
      const neighbour = (dLat: number, dLon: number) => geohashEncode(lat + dLat * (b.north - b.south), ((lon + dLon * (b.east - b.west) + 540) % 360) - 180, hash.length);
      return out({
        centre: decimal({ lat, lon }, Math.min(12, Math.max(1, hash.length))),
        latError: `±${degrees((b.north - b.south) / 2)}°`,
        lonError: `±${degrees((b.east - b.west) / 2)}°`,
        bounds: `${clean(b.south)}, ${clean(b.west)} to ${clean(b.north)}, ${clean(b.east)}`,
        cellSize: cellSize(b),
        neighbours: `n ${neighbour(1, 0)}, ne ${neighbour(1, 1)}, e ${neighbour(0, 1)}, se ${neighbour(-1, 1)}, s ${neighbour(-1, 0)}, sw ${neighbour(-1, -1)}, w ${neighbour(0, -1)}, nw ${neighbour(1, -1)}`,
      });
    }
    // One word with letters is a mistyped geohash, not a position: name the letters a geohash does not use.
    const bad = [...new Set(text.toLowerCase().replace(/[0-9b-hjkmnp-z]/g, ''))];
    if (/^[0-9a-z]{1,22}$/i.test(text) && /[a-z]/i.test(text) && bad.length > 0) {
      need(false, `"${text}" is not a geohash: a geohash uses 0-9 and b-z without a, i, l and o, and ${bad.map((ch) => `"${ch}"`).join(' and ')} ${bad.length === 1 ? 'is' : 'are'} not allowed`);
    }
    need(Number.isInteger(precision) && precision >= 1 && precision <= 12, '"precision" must be a whole number from 1 to 12');
    const p = parsePoint(text);
    const hash = geohashEncode(p.lat, p.lon, precision);
    const b = geohashBounds(hash);
    return out({ geohash: hash, centre: decimal({ lat: (b.south + b.north) / 2, lon: (b.west + b.east) / 2 }, 7), cellSize: cellSize(b) });
  },
};

// ---------------------------------------------------------------- encoded polylines

export function polylineEncode(points: [number, number][], precision: number): string {
  const factor = 10 ** precision;
  let prevLat = 0, prevLon = 0, result = '';
  // Arithmetic rather than 32-bit shifts, so 7 decimal places do not overflow.
  const encode = (delta: number) => {
    let v = delta < 0 ? -2 * delta - 1 : 2 * delta;
    while (v >= 0x20) { result += String.fromCharCode((0x20 + (v % 32)) + 63); v = Math.floor(v / 32); }
    result += String.fromCharCode(v + 63);
  };
  for (const [lat, lon] of points) {
    const la = Math.round(lat * factor), lo = Math.round(lon * factor);
    encode(la - prevLat); encode(lo - prevLon);
    prevLat = la; prevLon = lo;
  }
  return result;
}

export function polylineDecode(text: string, precision: number): [number, number][] {
  const factor = 10 ** precision;
  const points: [number, number][] = [];
  let i = 0, lat = 0, lon = 0;
  const next = () => {
    let scale = 1, result = 0, byte: number;
    do {
      need(i < text.length, 'The polyline ends in the middle of a number; it may be cut short or have lost a backslash');
      byte = text.charCodeAt(i++) - 63;
      need(byte >= 0 && byte < 64, `Character ${i} of the polyline is not valid`);
      result += (byte % 32) * scale;
      scale *= 32;
    } while (byte >= 0x20);
    return result % 2 ? -(result + 1) / 2 : result / 2;
  };
  while (i < text.length) {
    lat += next(); lon += next();
    points.push([lat / factor, lon / factor]);
  }
  return points;
}

/** The points of a GeoJSON LineString or MultiPoint (or a Feature holding one), as [lat, lon]: GeoJSON is [lon, lat]. */
function geoJsonPoints(text: string): [number, number][] {
  let value: unknown;
  try { value = JSON.parse(text); } catch { need(false, 'The input starts with "{" but is not valid JSON; give GeoJSON, "lat, lon" lines or an encoded polyline'); }
  const g = (value as { type?: string; geometry?: unknown })?.type === 'Feature' ? (value as { geometry?: unknown }).geometry : value;
  const geometry = g as { type?: string; coordinates?: unknown } | null;
  need(geometry && (geometry.type === 'LineString' || geometry.type === 'MultiPoint') && Array.isArray(geometry.coordinates), 'Give a GeoJSON LineString or MultiPoint (or a Feature holding one) to encode');
  const coords = geometry!.coordinates as unknown[];
  need(coords.every((c) => Array.isArray(c) && c.length >= 2 && typeof c[0] === 'number' && typeof c[1] === 'number'), 'Each GeoJSON position must be [longitude, latitude]');
  return (coords as number[][]).map((c) => [c[1]!, c[0]!]);
}

export const polylineCodec: Engine = {
  id: 'geo-polyline',
  params: {
    input: { type: 'text', required: true, description: 'An encoded polyline to decode (with or without its JSON quotes), or points to encode: "lat, lon" one per line, a JSON array of [lat, lon] pairs, or a GeoJSON LineString.' },
    precision: num('Decimal places: 5 for Google Maps, 6 for OSRM and Valhalla.', 5),
    direction: { type: 'enum', values: ['auto', 'encode', 'decode'], default: 'auto', description: 'auto decides from the input.' },
  },
  run({ input, precision, direction }) {
    need(Number.isInteger(precision) && precision >= 1 && precision <= 7, '"precision" must be a whole number from 1 to 7');
    let text = (input as string).trim();
    need(text !== '', 'Give an encoded polyline or a list of points');
    // A polyline copied from an API response keeps its JSON quotes and escaped backslashes.
    if (/^"[\s\S]*"$/.test(text)) {
      try { text = String(JSON.parse(text)); } catch { text = text.slice(1, -1); }
    }
    // Polyline characters run from "?" to "~", so text starting with a digit, sign, "[" or "{" is points.
    const looksLikePoints = /^[-+\d.[{]/.test(text);
    const mode = direction === 'auto' ? (looksLikePoints ? 'encode' : 'decode') : direction;
    if (mode === 'encode') {
      let points: [number, number][];
      if (text.startsWith('{')) {
        points = geoJsonPoints(text);
      } else if (text.startsWith('[')) {
        let parsed: unknown;
        try { parsed = JSON.parse(text); } catch { need(false, 'The JSON array of points is not valid JSON'); }
        need(Array.isArray(parsed) && parsed.every((p) => Array.isArray(p) && p.length >= 2 && p.every((x: unknown) => typeof x === 'number')), 'Give a JSON array of [lat, lon] pairs');
        points = (parsed as number[][]).map((p) => [p[0]!, p[1]!]);
      } else {
        points = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line, i, all) => {
          const numbers = line.split(/\s*[,;]\s*|\s+/);
          need(!(numbers.length === 3 && !line.includes(';') && numbers.every((n) => /^[-+]?\d+(\.\d+)?$/.test(n))), `${all.length > 1 ? `Line ${i + 1}, ` : ''}"${line}" has 3 numbers; each point needs a latitude and a longitude ("lat, lon", one point per line)`);
          const p = parsePoint(line);
          return [p.lat, p.lon] as [number, number];
        });
      }
      for (const [lat, lon] of points) need(Math.abs(lat) <= 90 && Math.abs(lon) <= 180, `${lat}, ${lon} is not a valid latitude and longitude (they go lat, lon)`);
      const encoded = polylineEncode(points, precision);
      return { text: encoded, data: { encoded, points: points.length, precision } };
    }
    const points = polylineDecode(text.replace(/\\\\/g, '\\'), precision);
    const bad = points.find(([lat, lon]) => Math.abs(lat) > 90 || Math.abs(lon) > 180);
    return {
      text: points.map(([lat, lon]) => `${clean(lat)}, ${clean(lon)}`).join('\n'),
      data: { points: points.map(([lat, lon]) => [clean(lat), clean(lon)]), count: points.length, precision, warning: bad ? 'Some points are outside valid latitude and longitude; the precision may be wrong (try 6 or 5).' : undefined },
    };
  },
};
