// Sunrise, sunset, twilight and the photographers' golden and blue hours, from
// the NOAA solar position equations (the NOAA Solar Calculator, after Meeus,
// "Astronomical Algorithms"). Accurate to about a minute between latitudes
// 72° N and 72° S for years 1800 to 2100; nearer the poles the sun skims the
// horizon and the times are more sensitive.
import { ToolError, type Engine } from '../../registry.ts';
import { formatDate, instantFromWall, weekdayName, type CalendarDate } from '../convert/time-core.ts';
import { clockIn, offsetLabel, placeZone, readDay, readPlace } from './common.ts';

const RAD = Math.PI / 180;
const DAY = 86_400_000;
const sin = (deg: number) => Math.sin(deg * RAD);
const cos = (deg: number) => Math.cos(deg * RAD);

/** Julian Day (UT) of a Unix time in milliseconds. */
export const julianDay = (ms: number) => ms / DAY + 2440587.5;

/** The sun's apparent ecliptic longitude in degrees (0 at the March equinox) at an instant. */
export function sunLongitude(ms: number): number {
  const T = (julianDay(ms) - 2451545) / 36525;
  const L0 = 280.46646 + T * (36000.76983 + T * 0.0003032);
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const C = sin(M) * (1.914602 - T * (0.004817 + 0.000014 * T)) + sin(2 * M) * (0.019993 - 0.000101 * T) + sin(3 * M) * 0.000289;
  const longitude = L0 + C - 0.00569 - 0.00478 * sin(125.04 - 1934.136 * T);
  return ((longitude % 360) + 360) % 360;
}

/** The sun's declination (degrees) and the equation of time (minutes) at an instant. */
export function solarPosition(ms: number): { declination: number; equationOfTime: number } {
  const T = (julianDay(ms) - 2451545) / 36525;
  const L0 = (((280.46646 + T * (36000.76983 + T * 0.0003032)) % 360) + 360) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const C = sin(M) * (1.914602 - T * (0.004817 + 0.000014 * T)) + sin(2 * M) * (0.019993 - 0.000101 * T) + sin(3 * M) * 0.000289;
  const omega = 125.04 - 1934.136 * T;
  const apparentLongitude = L0 + C - 0.00569 - 0.00478 * sin(omega);
  const meanObliquity = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const obliquity = meanObliquity + 0.00256 * cos(omega);
  const declination = Math.asin(sin(obliquity) * sin(apparentLongitude)) / RAD;
  const y = Math.tan((obliquity / 2) * RAD) ** 2;
  const eq = y * sin(2 * L0) - 2 * e * sin(M) + 4 * e * y * sin(M) * cos(2 * L0) - 0.5 * y * y * sin(4 * L0) - 1.25 * e * e * sin(2 * M);
  return { declination, equationOfTime: (4 * eq) / RAD };
}

/** The sun's altitude above the horizon (degrees, no refraction) at an instant and place. */
export function solarAltitude(ms: number, latitude: number, longitude: number): number {
  const { declination, equationOfTime } = solarPosition(ms);
  const minutes = (((ms % DAY) + DAY) % DAY) / 60_000;
  const hourAngle = (minutes + equationOfTime + 4 * longitude) / 4 - 180;
  return Math.asin(sin(latitude) * sin(declination) + cos(latitude) * cos(declination) * cos(hourAngle)) / RAD;
}

/** Solar noon nearest to `guessMs`. */
function transit(guessMs: number, longitude: number): number {
  let ms = guessMs;
  for (let i = 0; i < 3; i++) {
    const midnight = Math.floor(ms / DAY) * DAY;
    const noon = midnight + (720 - 4 * longitude - solarPosition(ms).equationOfTime) * 60_000;
    ms = noon + Math.round((ms - noon) / DAY) * DAY;
  }
  return ms;
}

type Crossing = number | 'above' | 'below';

/** When the sun's centre crosses `altitude` before (`rising`) or after solar noon. */
function crossing(noonMs: number, latitude: number, longitude: number, altitude: number, rising: boolean): Crossing {
  let ms = noonMs;
  const eqNoon = solarPosition(noonMs).equationOfTime;
  for (let i = 0; i < 4; i++) {
    const { declination, equationOfTime } = solarPosition(ms);
    const cosH = (sin(altitude) - sin(latitude) * sin(declination)) / (cos(latitude) * cos(declination));
    if (cosH > 1) return 'below';
    if (cosH < -1) return 'above';
    const hourAngle = Math.acos(cosH) / RAD;
    ms = noonMs + ((rising ? -4 : 4) * hourAngle - (equationOfTime - eqNoon)) * 60_000;
  }
  return ms;
}

const RISE_SET = -0.833; // refraction (34') plus the sun's semi-diameter (16')

export interface SunDay {
  noon: number;
  sunrise: Crossing; sunset: Crossing;
  civilDawn: Crossing; civilDusk: Crossing;
  nauticalDawn: Crossing; nauticalDusk: Crossing;
  astronomicalDawn: Crossing; astronomicalDusk: Crossing;
  goldenMorningEnd: Crossing; goldenEveningStart: Crossing;
  blueMorningStart: Crossing; blueEveningEnd: Crossing;
  goldenMorningStart: Crossing; goldenEveningEnd: Crossing;
  noonAltitude: number;
}

/** The sun's events for the local calendar date `date` in `zone`. */
export function sunDay(date: CalendarDate, latitude: number, longitude: number, zone: string): SunDay {
  const localNoon = instantFromWall({ ...date, hour: 12, minute: 0, second: 0, ms: 0 }, zone).ms;
  const noon = transit(localNoon, longitude);
  const at = (altitude: number, rising: boolean) => crossing(noon, latitude, longitude, altitude, rising);
  return {
    noon,
    sunrise: at(RISE_SET, true), sunset: at(RISE_SET, false),
    civilDawn: at(-6, true), civilDusk: at(-6, false),
    nauticalDawn: at(-12, true), nauticalDusk: at(-12, false),
    astronomicalDawn: at(-18, true), astronomicalDusk: at(-18, false),
    blueMorningStart: at(-6, true), blueEveningEnd: at(-6, false),
    goldenMorningStart: at(-4, true), goldenEveningEnd: at(-4, false),
    goldenMorningEnd: at(6, true), goldenEveningStart: at(6, false),
    noonAltitude: solarAltitude(noon, latitude, longitude),
  };
}

const hm = (ms: number) => {
  const minutes = Math.round(ms / 60_000);
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
};

export const sunTimes: Engine = {
  id: 'sun-times',
  params: {
    place: { type: 'string', description: 'A city from the built-in list (such as London, New York, Delhi, Sydney) or coordinates "latitude, longitude" in decimal degrees, north and east positive.', required: true },
    date: { type: 'string', description: 'The date, YYYY-MM-DD, or "today" in the time zone used.', default: 'today' },
    timeZone: { type: 'string', description: 'IANA time zone for the times, such as Europe/London. Empty: the city\'s own zone, or this device\'s zone for coordinates.', default: '' },
    focus: { type: 'enum', values: ['sun', 'photo'], description: '"sun": sunrise, sunset and twilight first; "photo": golden and blue hours first.', default: 'sun' },
  },
  run({ place: placeText, date: dateText, timeZone, focus }) {
    const place = readPlace(placeText);
    const zone = placeZone(place, timeZone);
    const date = readDay(dateText, 'date', zone);
    if (date.year < 1800 || date.year > 2200) throw new ToolError('date must be between the years 1800 and 2200');
    const sun = sunDay(date, place.latitude, place.longitude, zone);
    const show = (value: Crossing) => (typeof value === 'number' ? clockIn(value, zone, date) : null);
    const span = (from: Crossing, to: Crossing) => {
      if (typeof from === 'number' && typeof to === 'number') return `${show(from)} to ${show(to)}`;
      // Near the poles in summer the sun can stay inside the band all night.
      if (from === 'above' && typeof to === 'number') return `until ${show(to)}`;
      if (typeof from === 'number' && to === 'above') return `from ${show(from)}`;
      return null;
    };

    let dayLength: string;
    let daylightMs: number | null = null;
    if (typeof sun.sunrise === 'number' && typeof sun.sunset === 'number') {
      daylightMs = sun.sunset - sun.sunrise;
      dayLength = hm(daylightMs);
    } else if (sun.sunrise === 'above') dayLength = 'the sun does not set (midnight sun)';
    else dayLength = 'the sun does not rise (polar night)';

    // When the sun never climbs to 6°, the golden hours of morning and evening are one stretch around noon
    // (and the blue hours likewise when it never climbs to 4° below).
    const allDay = (start: Crossing, end: Crossing, top: Crossing) => {
      if (top !== 'below') return null;
      if (start === 'above') return 'all day and night';
      return span(start, end);
    };
    const goldenAllDay = allDay(sun.goldenMorningStart, sun.goldenEveningEnd, sun.goldenMorningEnd);
    const blueAllDay = allDay(sun.blueMorningStart, sun.blueEveningEnd, sun.goldenMorningStart);
    const data = {
      place: place.name, latitude: place.latitude, longitude: place.longitude,
      date: formatDate(date), weekday: weekdayName(date), timeZone: zone, utcOffset: offsetLabel(sun.noon, zone),
      sunrise: show(sun.sunrise), sunset: show(sun.sunset), solarNoon: show(sun.noon),
      dayLength, daylightMinutes: daylightMs === null ? null : Math.round(daylightMs / 60_000),
      noonAltitude: Math.round(sun.noonAltitude * 10) / 10,
      civilTwilight: { dawn: show(sun.civilDawn), dusk: show(sun.civilDusk) },
      nauticalTwilight: { dawn: show(sun.nauticalDawn), dusk: show(sun.nauticalDusk) },
      astronomicalTwilight: { dawn: show(sun.astronomicalDawn), dusk: show(sun.astronomicalDusk) },
      goldenHour: { morning: span(sun.goldenMorningStart, sun.goldenMorningEnd), evening: span(sun.goldenEveningStart, sun.goldenEveningEnd), ...(goldenAllDay ? { allDay: goldenAllDay } : {}) },
      blueHour: { morning: span(sun.blueMorningStart, sun.goldenMorningStart), evening: span(sun.goldenEveningEnd, sun.blueEveningEnd), ...(blueAllDay ? { allDay: blueAllDay } : {}) },
    };
    const none = (value: string | null, why: string) => value ?? why;
    const below = sun.sunrise === 'below';
    const noRise = below ? 'none (polar night)' : 'none (midnight sun)';
    const sunLines = [
      `sunrise: ${none(data.sunrise, noRise)}`,
      `sunset: ${none(data.sunset, noRise)}`,
      `solar noon: ${data.solarNoon} (sun ${data.noonAltitude}° high)`,
      `day length: ${dayLength}`,
      `civil dawn and dusk: ${none(data.civilTwilight.dawn, 'none')}, ${none(data.civilTwilight.dusk, 'none')}`,
      `nautical dawn and dusk: ${none(data.nauticalTwilight.dawn, 'none')}, ${none(data.nauticalTwilight.dusk, 'none')}`,
      `astronomical dawn and dusk: ${none(data.astronomicalTwilight.dawn, 'none')}, ${none(data.astronomicalTwilight.dusk, 'none')}`,
    ];
    const peak = `the sun peaks at ${data.noonAltitude}°`;
    const photoLines = [
      goldenAllDay
        ? `golden hour: all day, one stretch ${goldenAllDay.replace(/^(\d)/, 'from $1')} (${peak}, below 6°)`
        : blueAllDay ? `golden hour: none (${peak}, never as high as 4° below the horizon)`
        : `golden hour: morning ${none(data.goldenHour.morning, 'none')}, evening ${none(data.goldenHour.evening, 'none')}`,
      blueAllDay
        ? `blue hour: all day, one stretch ${blueAllDay.replace(/^(\d)/, 'from $1')} (${peak}, never as high as 4° below the horizon)`
        : `blue hour: morning ${none(data.blueHour.morning, 'none')}, evening ${none(data.blueHour.evening, 'none')}`,
    ];
    const head = `${place.name}, ${data.weekday} ${data.date} (${zone}, ${data.utcOffset})`;
    const body = focus === 'photo' ? [...photoLines, ...sunLines] : [...sunLines, ...photoLines];
    return { text: [head, ...body, 'definitions: golden hour = sun from 4° below to 6° above the horizon; blue hour = sun from 6° to 4° below'].join('\n'), data };
  },
};
