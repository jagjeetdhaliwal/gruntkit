// Coordinates on the WGS 84 ellipsoid: reading and writing decimal degrees, degrees-minutes-
// seconds, UTM and MGRS; great-circle and ellipsoidal distances; geohashes; and Google's
// encoded polylines. Everything is worked out locally from the numbers typed.
import type { Engine } from '../../registry.ts';
import { clean, need, num, out } from '../calc/util.ts';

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

function dmsPart(text: string): { value: number; axis?: 'lat' | 'lon' } {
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
  return { value: sign * (Number(d) + Number(m) / 60 + Number(s) / 3600), axis };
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
  if (text.includes(',')) parts = text.split(',');
  else {
    const split = /^(.*?[NS])\s*(.+[EW]|[EW].+)$/i.exec(text) ?? /^([NS].*?)\s+([EW].*)$/i.exec(text);
    if (split) parts = [split[1]!, split[2]!];
    else {
      const tokens = text.split(/\s+/);
      need(tokens.length % 2 === 0, `"${input.trim()}" could not be read; separate latitude and longitude with a comma`);
      parts = [tokens.slice(0, tokens.length / 2).join(' '), tokens.slice(tokens.length / 2).join(' ')];
    }
  }
  need(parts.length === 2, `"${input.trim()}" should hold a latitude and a longitude, separated by a comma`);
  let [a, b] = parts.map(dmsPart) as [ReturnType<typeof dmsPart>, ReturnType<typeof dmsPart>];
  if (a.axis === 'lon' || b.axis === 'lat') [a, b] = [b, a];
  need(Math.abs(a.value) <= 90, `Latitude ${clean(a.value)} is outside -90 to 90${Math.abs(b.value) <= 90 ? '; are latitude and longitude the wrong way round?' : ''}`);
  need(Math.abs(b.value) <= 180, `Longitude ${clean(b.value)} is outside -180 to 180`);
  const format = /[°º'"]/.test(text) || (text.match(/\d+(\.\d+)?/g) ?? []).length > 2 ? 'degrees, minutes and seconds' : 'decimal degrees';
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
    input: { type: 'string', required: true, description: 'A position in any common form: 51.5074, -0.1278; 51°30′26.6″N 0°07′40″W; 51 30.44 N 0 7.67 W; UTM 30U 699316 5710164; MGRS 30U XC 99316 10164; or a geohash such as gcpvj0duq (read as its centre).' },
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
      record.utmPrecise = `zone ${u.zone}${u.hemisphere}, easting ${u.easting.toFixed(3)} m, northing ${u.northing.toFixed(3)} m`;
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

/** Vincenty's inverse formula on WGS 84: distance in metres and the two azimuths, or null if it does not converge. */
export function vincenty(p1: LatLon, p2: LatLon): { distance: number; initial: number; final: number } | null {
  const b = A * (1 - F);
  const L = (p2.lon - p1.lon) * RAD;
  const U1 = Math.atan((1 - F) * Math.tan(p1.lat * RAD)), U2 = Math.atan((1 - F) * Math.tan(p2.lat * RAD));
  const sinU1 = Math.sin(U1), cosU1 = Math.cos(U1), sinU2 = Math.sin(U2), cosU2 = Math.cos(U2);
  let lambda = L, sinSigma = 0, cosSigma = 1, sigma = 0, cos2Alpha = 1, cos2SigmaM = 0, sinLambda = 0, cosLambda = 1;
  for (let i = 0; i < 1000; i++) {
    sinLambda = Math.sin(lambda); cosLambda = Math.cos(lambda);
    sinSigma = Math.hypot(cosU2 * sinLambda, cosU1 * sinU2 - sinU1 * cosU2 * cosLambda);
    if (sinSigma === 0) return { distance: 0, initial: 0, final: 0 };
    cosSigma = sinU1 * sinU2 + cosU1 * cosU2 * cosLambda;
    sigma = Math.atan2(sinSigma, cosSigma);
    const sinAlpha = (cosU1 * cosU2 * sinLambda) / sinSigma;
    cos2Alpha = 1 - sinAlpha * sinAlpha;
    cos2SigmaM = cos2Alpha === 0 ? 0 : cosSigma - (2 * sinU1 * sinU2) / cos2Alpha;
    const C = (F / 16) * cos2Alpha * (4 + F * (4 - 3 * cos2Alpha));
    const prev = lambda;
    lambda = L + (1 - C) * F * sinAlpha * (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM)));
    if (Math.abs(lambda - prev) < 1e-13) {
      const u2 = (cos2Alpha * (A * A - b * b)) / (b * b);
      const AAv = 1 + (u2 / 16384) * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
      const BB = (u2 / 1024) * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
      const dSigma = BB * sinSigma * (cos2SigmaM + (BB / 4) * (cosSigma * (-1 + 2 * cos2SigmaM ** 2) - (BB / 6) * cos2SigmaM * (-3 + 4 * sinSigma ** 2) * (-3 + 4 * cos2SigmaM ** 2)));
      const distance = b * AAv * (sigma - dSigma);
      const a1 = Math.atan2(cosU2 * sinLambda, cosU1 * sinU2 - sinU1 * cosU2 * cosLambda);
      const a2 = Math.atan2(cosU1 * sinLambda, -sinU1 * cosU2 + cosU1 * sinU2 * cosLambda);
      return { distance, initial: ((a1 / RAD) + 360) % 360, final: ((a2 / RAD) + 360) % 360 };
    }
  }
  return null;
}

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
    const v = vincenty(p1, p2);
    const g = haversine(p1, p2);
    const metres = v?.distance ?? g;
    // Great-circle initial bearing and midpoint on the sphere.
    const φ1 = p1.lat * RAD, φ2 = p2.lat * RAD, Δλ = (p2.lon - p1.lon) * RAD;
    const bearing = v ? v.initial : ((Math.atan2(Math.sin(Δλ) * Math.cos(φ2), Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ)) / RAD) + 360) % 360;
    const Bx = Math.cos(φ2) * Math.cos(Δλ), By = Math.cos(φ2) * Math.sin(Δλ);
    const midLat = Math.atan2(Math.sin(φ1) + Math.sin(φ2), Math.hypot(Math.cos(φ1) + Bx, By)) / RAD;
    const midLon = ((p1.lon * RAD + Math.atan2(By, Math.cos(φ1) + Bx)) / RAD + 540) % 360 - 180;
    return out({
      distance: `${clean(metres / 1000)} km`,
      miles: `${clean(metres / 1609.344)} mi`,
      nauticalMiles: `${clean(metres / 1852)} nmi`,
      metres: Number(metres.toFixed(3)),
      method: v ? 'Vincenty on the WGS 84 ellipsoid (accurate to well under a millimetre)' : 'haversine (Vincenty did not converge for these nearly opposite points)',
      greatCircle: `${clean(g / 1000)} km on a sphere of radius 6371.0088 km (haversine)`,
      initialBearing: `${clean(bearing)}° (${compass(bearing)})`,
      finalBearing: v ? `${clean(v.final)}° (${compass(v.final)})` : undefined,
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
        latError: `±${clean((b.north - b.south) / 2)}°`,
        lonError: `±${clean((b.east - b.west) / 2)}°`,
        bounds: `${clean(b.south)}, ${clean(b.west)} to ${clean(b.north)}, ${clean(b.east)}`,
        cellSize: `${clean(haversine({ lat: b.south, lon: b.west }, { lat: b.south, lon: b.east }))} m × ${clean(haversine({ lat: b.south, lon }, { lat: b.north, lon }))} m`,
        neighbours: `n ${neighbour(1, 0)}, ne ${neighbour(1, 1)}, e ${neighbour(0, 1)}, se ${neighbour(-1, 1)}, s ${neighbour(-1, 0)}, sw ${neighbour(-1, -1)}, w ${neighbour(0, -1)}, nw ${neighbour(1, -1)}`,
      });
    }
    need(Number.isInteger(precision) && precision >= 1 && precision <= 12, '"precision" must be a whole number from 1 to 12');
    const p = parsePoint(text);
    const hash = geohashEncode(p.lat, p.lon, precision);
    const b = geohashBounds(hash);
    return out({ geohash: hash, centre: decimal({ lat: (b.south + b.north) / 2, lon: (b.west + b.east) / 2 }, 7), cellSize: `${clean(haversine({ lat: b.south, lon: b.west }, { lat: b.south, lon: b.east }))} m × ${clean(haversine({ lat: b.south, lon: b.west }, { lat: b.north, lon: b.west }))} m` });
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

export const polylineCodec: Engine = {
  id: 'geo-polyline',
  params: {
    input: { type: 'text', required: true, description: 'An encoded polyline to decode, or points to encode: "lat, lon" one per line, or a JSON array of [lat, lon] pairs.' },
    precision: num('Decimal places: 5 for Google Maps, 6 for OSRM and Valhalla.', 5),
    direction: { type: 'enum', values: ['auto', 'encode', 'decode'], default: 'auto', description: 'auto decides from the input.' },
  },
  run({ input, precision, direction }) {
    need(Number.isInteger(precision) && precision >= 1 && precision <= 7, '"precision" must be a whole number from 1 to 7');
    const text = (input as string).trim();
    need(text !== '', 'Give an encoded polyline or a list of points');
    const looksLikePoints = /^\[/.test(text) || /^-?\d+(\.\d+)?\s*[, ]\s*-?\d+(\.\d+)?(\s*\n|$)/.test(text);
    const mode = direction === 'auto' ? (looksLikePoints ? 'encode' : 'decode') : direction;
    if (mode === 'encode') {
      let points: [number, number][];
      if (text.startsWith('[')) {
        let parsed: unknown;
        try { parsed = JSON.parse(text); } catch { need(false, 'The JSON array of points is not valid JSON'); }
        need(Array.isArray(parsed) && parsed.every((p) => Array.isArray(p) && p.length >= 2 && p.every((x: unknown) => typeof x === 'number')), 'Give a JSON array of [lat, lon] pairs');
        points = (parsed as number[][]).map((p) => [p[0]!, p[1]!]);
      } else {
        points = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => { const p = parsePoint(line); return [p.lat, p.lon] as [number, number]; });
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
