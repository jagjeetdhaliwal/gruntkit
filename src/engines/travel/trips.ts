// Trips: arrival times and the distance between cities from a bundled table of
// city coordinates (GeoNames, CC BY 4.0). Nothing is looked up online.
import type { Engine } from '../../registry.ts';
import { clean, need, num, out, positive, nonNegative, roundTo } from '../calc/util.ts';
import { geodesicInverse } from '../geo/geodesic.ts';
import { parseTimeOfDay, utcMs } from '../convert/time-core.ts';
import { CITIES, COUNTRIES } from './geonames.ts';

const KM_PER_MI = 1.609344;
const two = (n: number) => String(n).padStart(2, '0');

// ---------------------------------------------------------------- ETA

export const speedEta: Engine = {
  id: 'trip-eta',
  params: {
    depart: { type: 'string', default: '09:00', description: 'Departure time as HH:MM or 9pm, or a date and time as YYYY-MM-DD HH:MM.' },
    distance: num('Distance to travel.'),
    unit: { type: 'enum', values: ['km', 'mi'], default: 'km', description: 'Unit of the distance; the speed is in km/h or mph to match.' },
    speed: num('Average moving speed, in km/h or mph.'),
    breaks: num('Minutes of stops along the way, all together.', 0),
  },
  run({ depart, distance, unit, speed, breaks }) {
    positive('distance', distance);
    positive('speed', speed);
    nonNegative('breaks', breaks);
    // An optional date, then a time as the time zone converter reads it: 21:00, 9pm, 9:30 p.m.
    const m = /^(?:(\d{4})-(\d{2})-(\d{2})[ T]\s*)?(.+)$/.exec(String(depart).trim());
    const time = m ? parseTimeOfDay(m[4]!) : undefined;
    need(m && time, `"${depart}" is not a time; write 21:00 or 9pm, or a date and time such as 2026-07-01 21:00`);
    const [, y, mo, d] = m;
    const day0 = { year: Number(y ?? 2000), month: Number(mo ?? 1), day: Number(d ?? 1) };
    const start = utcMs({ ...day0, hour: time.hour, minute: time.minute });
    if (y) need(new Date(start).toISOString().slice(0, 10) === `${y}-${mo}-${d}`, `"${y}-${mo}-${d}" is not a real date`);
    const driveMinutes = (distance / speed) * 60;
    const total = Math.round(driveMinutes + breaks);
    const arrive = new Date(start + total * 60_000);
    need(Number.isFinite(arrive.getTime()) && arrive.getUTCFullYear() <= 9999, 'The trip is too long to give an arrival time; check the distance, speed and breaks');
    const days = Math.floor((utcMs({ year: arrive.getUTCFullYear(), month: arrive.getUTCMonth() + 1, day: arrive.getUTCDate() }) - utcMs(day0)) / 86_400_000);
    const hm = (minutes: number) => `${Math.floor(minutes / 60)} h ${two(minutes % 60)} min`;
    const clock = `${two(arrive.getUTCHours())}:${two(arrive.getUTCMinutes())}`;
    return out({
      arrival: y ? `${arrive.toISOString().slice(0, 10)} ${clock}` : `${clock}${days > 0 ? ` (+${days} day${days === 1 ? '' : 's'})` : ''}`,
      drivingTime: hm(Math.round(driveMinutes)),
      totalTime: hm(total),
      distance: unit === 'km' ? `${clean(distance)} km (${roundTo(distance / KM_PER_MI, 1)} mi)` : `${clean(distance)} mi (${roundTo(distance * KM_PER_MI, 1)} km)`,
      note: 'Times are in the departure time zone; add or take away any zone change yourself.',
    });
  },
};

// ---------------------------------------------------------------- cities

export interface City { name: string; country: string; lat: number; lon: number; population: number }
export interface Country { iso2: string; iso3: string; name: string; capital: string; continent: string; population: number; area: number; currency: string; phone: string }

let cities: City[] | undefined;
let countries: Country[] | undefined;

export function allCities(): City[] {
  return cities ??= CITIES.split('\n').map((line) => {
    const [name, country, lat, lon, population] = line.split('|');
    return { name: name!, country: country!, lat: Number(lat), lon: Number(lon), population: Number(population) };
  });
}

export function allCountries(): Country[] {
  return countries ??= COUNTRIES.split('\n').map((line) => {
    const [iso2, iso3, name, capital, continent, population, area, currency, phone] = line.split('|');
    return { iso2: iso2!, iso3: iso3!, name: name!, capital: capital!, continent: continent!, population: Number(population), area: Number(area), currency: currency!, phone: phone! };
  });
}

// Letters that do not come apart into a base letter and an accent.
const LETTERS: Record<string, string> = { ł: 'l', đ: 'd', ð: 'd', ø: 'o', æ: 'ae', œ: 'oe', ß: 'ss', ı: 'i', þ: 'th' };
/** Lower case without accents, so "Köln", "Koln" and "KOLN" meet. */
const fold = (s: string) => s.toLowerCase().replace(/[łđðøæœßıþ]/g, (c) => LETTERS[c]!).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
/** The German way of typing umlauts without them: Zuerich, Koeln, Malmoe. */
const umlautsSpelled = (s: string) => fold(s.toLowerCase().replace(/[äöü]/g, (c) => ({ ä: 'ae', ö: 'oe', ü: 'ue' })[c]!));

// Other names people type for cities in the table: English names, local names and old names.
const OTHER_NAMES: Record<string, string> = {
  'new york': 'New York City', nyc: 'New York City', la: 'Los Angeles', sf: 'San Francisco', bombay: 'Mumbai', calcutta: 'Kolkata', madras: 'Chennai',
  bangalore: 'Bengaluru', peking: 'Beijing', saigon: 'Ho Chi Minh City', canton: 'Guangzhou', rangoon: 'Yangon', kiev: 'Kyiv', 'washington dc': 'Washington',
  'washington d c': 'Washington', munchen: 'Munich', muenchen: 'Munich', cologne: 'Köln', roma: 'Rome', milano: 'Milan', lisboa: 'Lisbon', praha: 'Prague', wien: 'Vienna',
  'mexico': 'Mexico City', 'rio': 'Rio de Janeiro', 'dc': 'Washington', 'st petersburg': 'Saint Petersburg', 'hongkong': 'Hong Kong',
  seville: 'Sevilla', ghent: 'Gent', arhus: 'Aarhus', cracow: 'Kraków', warszawa: 'Warsaw', moskva: 'Moscow', firenze: 'Florence', napoli: 'Naples', torino: 'Turin',
  genova: 'Genoa', bruxelles: 'Brussels', brussel: 'Brussels', kobenhavn: 'Copenhagen', goteborg: 'Gothenburg', athina: 'Athens', bucuresti: 'Bucharest',
  beograd: 'Belgrade', 'den haag': 'The Hague', antwerpen: 'Antwerp', geneve: 'Geneva', genf: 'Geneva', frankfurt: 'Frankfurt am Main',
  thessalonica: 'Thessaloníki', salonica: 'Thessaloníki', mecca: 'Makkah', fez: 'Fes', urumchi: 'Ürümqi',
};

const countryName = (iso: string) => allCountries().find((c) => c.iso2 === iso)?.name ?? iso;

/** Find a city by name, optionally followed by a country ("Valencia, VE" or "Valencia, Spain"). The largest match wins. */
export function findCity(query: string): City {
  const [rawName = '', rawCountry = ''] = String(query).split(',').map((s) => s.trim());
  need(rawName !== '', 'Give a city name, such as Paris or "Valencia, Spain"');
  const list = allCities();
  let key = fold(rawName);
  if (Object.hasOwn(OTHER_NAMES, key)) key = fold(OTHER_NAMES[key]!);
  let country: string | undefined;
  if (rawCountry) {
    const c = fold(rawCountry);
    country = allCountries().find((x) => fold(x.iso2) === c || fold(x.iso3) === c || fold(x.name) === c)?.iso2
      ?? (c === 'uk' ? 'GB' : c === 'usa' || c === 'us' ? 'US' : undefined);
    need(country, `"${rawCountry}" is not a country name or code this tool knows`);
  }
  const matches = list.filter((city) => (fold(city.name) === key || umlautsSpelled(city.name) === key) && (!country || city.country === country));
  if (matches.length > 0) return matches[0]!;
  const near = list.filter((city) => fold(city.name).startsWith(key.slice(0, 3))).slice(0, 5).map((city) => `${city.name}, ${countryName(city.country)}`);
  need(false, `"${query}" is not in the table of ${list.length} large cities and capitals${near.length ? `; did you mean ${near.join('; ')}?` : '; give coordinates to distance-between-coordinates instead'}`);
  throw new Error('unreachable');
}

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

export const cityDistance: Engine = {
  id: 'trip-city-distance',
  params: {
    from: { type: 'string', required: true, description: 'A city, such as London, or with a country to tell two apart: "Valencia, Venezuela".' },
    to: { type: 'string', required: true, description: 'The other city.' },
    speed: num('Average speed in km/h for the travel-time estimate (about 800 for a jet, 100 for a car on motorways).', 800),
  },
  run({ from, to, speed }) {
    positive('speed', speed);
    const a = findCity(from), b = findCity(to);
    const v = geodesicInverse(a, b);
    const metres = v.distance;
    const km = metres / 1000;
    const minutes = Math.round((km / speed) * 60);
    const bearing = v.initial;
    return out({
      from: `${a.name}, ${countryName(a.country)} (${a.lat}, ${a.lon})`,
      to: `${b.name}, ${countryName(b.country)} (${b.lat}, ${b.lon})`,
      distance: `${Math.round(km)} km`,
      miles: `${Math.round(km / KM_PER_MI)} mi`,
      nauticalMiles: `${Math.round(metres / 1852)} nmi`,
      initialBearing: `${Math.round(bearing)}° (${COMPASS[Math.round(bearing / 22.5) % 16]})`,
      travelTime: `${Math.floor(minutes / 60)} h ${two(minutes % 60)} min in a straight line at ${clean(speed)} km/h`,
      note: 'Straight-line (great-circle) distance between city centres on the WGS 84 ellipsoid; roads and flight paths are longer.',
    });
  },
};
