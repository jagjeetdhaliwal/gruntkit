// Helpers shared by the date, calendar, sun and moon engines: "today" in a
// chosen time zone, month names, and reading a place as a city or coordinates.
import { ToolError } from '../../registry.ts';
import { canonicalZone, formatDate, isoOffset, pad, parseDate, wallInZone, type CalendarDate } from '../convert/time-core.ts';
import { CITIES, type City } from './cities.ts';

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export const ordinal = (n: number): string => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

/** "local" (this device), UTC or an IANA name, checked. */
export function resolveZone(timeZone: string): string {
  const value = String(timeZone).trim();
  if (value === '' || value.toLowerCase() === 'local') return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  return canonicalZone(value);
}

/** Today's calendar date in a time zone. */
export function todayIn(zone: string): CalendarDate {
  const { wall } = wallInZone(Date.now(), zone);
  return { year: wall.year, month: wall.month, day: wall.day };
}

/** A date written YYYY-MM-DD, or "today" in the given zone. */
export function readDay(text: string, label: string, zone: string): CalendarDate {
  return String(text).trim().toLowerCase() === 'today' ? todayIn(zone) : parseDate(String(text), label);
}

/** "Friday, 25 December 2026". */
export const longDate = (date: CalendarDate, weekday: string) => `${weekday}, ${date.day} ${MONTHS[date.month - 1]} ${date.year}`;

/** "+05:30" style offset of a zone at an instant, or "UTC". */
export function offsetLabel(ms: number, zone: string): string {
  const { offsetSeconds } = wallInZone(ms, zone);
  return offsetSeconds === 0 ? 'UTC+00:00' : `UTC${isoOffset(offsetSeconds)}`;
}

/** "HH:MM" of an instant in a zone, rounded to the nearest minute, with the date when it differs. */
export function clockIn(ms: number, zone: string, onDate?: CalendarDate): string {
  const rounded = Math.round(ms / 60_000) * 60_000;
  const { wall } = wallInZone(rounded, zone);
  const time = `${pad(wall.hour)}:${pad(wall.minute)}`;
  if (onDate && (wall.year !== onDate.year || wall.month !== onDate.month || wall.day !== onDate.day)) return `${time} (${formatDate(wall)})`;
  return time;
}

export interface Place { name: string; latitude: number; longitude: number; timeZone?: string; city?: City }

const COORDS = /^\s*([+-]?\d+(?:\.\d+)?)\s*°?\s*([NS])?\s*[,;\s]\s*([+-]?\d+(?:\.\d+)?)\s*°?\s*([EW])?\s*$/i;

/** A city from the built-in list, or "latitude, longitude" in decimal degrees (north and east positive). */
export function readPlace(text: string): Place {
  const value = String(text).trim();
  if (value === '') throw new ToolError('place is empty: give a city such as London, or coordinates such as "51.5074, -0.1278"');
  const match = COORDS.exec(value);
  if (match) {
    let latitude = Number(match[1]);
    let longitude = Number(match[3]);
    if (match[2]?.toUpperCase() === 'S') latitude = -Math.abs(latitude);
    if (match[4]?.toUpperCase() === 'W') longitude = -Math.abs(longitude);
    if (Math.abs(latitude) > 90) throw new ToolError(`latitude ${latitude} is outside -90 to 90`);
    if (Math.abs(longitude) > 180) throw new ToolError(`longitude ${longitude} is outside -180 to 180`);
    return { name: `${latitude}, ${longitude}`, latitude, longitude };
  }
  const key = value.toLowerCase().replace(/\s+/g, ' ');
  const city = CITIES.find((c) => c.name.toLowerCase() === key || c.aliases?.includes(key));
  if (!city) {
    throw new ToolError(`"${value}" is not in the built-in city list. Give coordinates as "latitude, longitude" (such as "51.5074, -0.1278"), or one of: ${CITIES.map((c) => c.name).join(', ')}`);
  }
  return { name: city.name, latitude: city.latitude, longitude: city.longitude, timeZone: city.timeZone, city };
}

/** The zone to report times in: the one given, else the city's, else this device's. */
export function placeZone(place: Place, timeZone: string): string {
  const value = String(timeZone).trim();
  if (value === '') return place.timeZone ?? resolveZone('local');
  return resolveZone(value);
}
