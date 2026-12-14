import { ToolError } from '../../registry.ts';

// Calendar helpers shared by the date and time-zone engines. Everything uses
// the proleptic Gregorian calendar, years 0001 to 9999.

export const DAY_MS = 86_400_000;
export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

export interface CalendarDate { year: number; month: number; day: number }
export interface WallTime extends CalendarDate { hour: number; minute: number; second: number; ms: number }

export const pad = (n: number, width = 2) => String(n).padStart(width, '0');

export const isLeapYear = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
export const daysInMonth = (year: number, month: number) =>
  month === 2 ? (isLeapYear(year) ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;

/** Milliseconds since the Unix epoch for a UTC wall time. Unlike Date.UTC, years below 100 are taken literally. */
export function utcMs(t: CalendarDate & Partial<WallTime>): number {
  const date = new Date(0);
  date.setUTCFullYear(t.year, t.month - 1, t.day);
  date.setUTCHours(t.hour ?? 0, t.minute ?? 0, t.second ?? 0, t.ms ?? 0);
  return date.getTime();
}

/** Whole days since 1970-01-01. */
export const dayNumber = (date: CalendarDate) => Math.round(utcMs({ year: date.year, month: date.month, day: date.day }) / DAY_MS);

export function wallFromMs(ms: number): WallTime {
  const d = new Date(ms);
  return {
    year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(),
    hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: d.getUTCSeconds(), ms: d.getUTCMilliseconds(),
  };
}

export const fromDayNumber = (days: number): CalendarDate => {
  const { year, month, day } = wallFromMs(days * DAY_MS);
  return { year, month, day };
};

export const formatDate = (d: CalendarDate) => `${pad(d.year, 4)}-${pad(d.month)}-${pad(d.day)}`;
export const formatTime = (t: WallTime) => `${pad(t.hour)}:${pad(t.minute)}:${pad(t.second)}${t.ms ? `.${pad(t.ms, 3)}` : ''}`;

/** 1 = Monday ... 7 = Sunday (ISO 8601). */
export const isoWeekday = (date: CalendarDate) => ((((dayNumber(date) + 3) % 7) + 7) % 7) + 1;
export const weekdayName = (date: CalendarDate) => WEEKDAYS[isoWeekday(date) - 1]!;

function checkDate(year: number, month: number, day: number, source: string): CalendarDate {
  if (year < 1) throw new ToolError(`"${source}": the year must be 0001 or later`);
  if (month < 1 || month > 12) throw new ToolError(`"${source}": month ${month} does not exist`);
  if (day < 1 || day > daysInMonth(year, month)) throw new ToolError(`"${source}": ${pad(year, 4)}-${pad(month)} has no day ${day}`);
  return { year, month, day };
}

/** A calendar date written YYYY-MM-DD, or "today" (the current UTC date). */
export function parseDate(text: string, label: string): CalendarDate {
  const value = text.trim();
  if (value.toLowerCase() === 'today') {
    const { year, month, day } = wallFromMs(Date.now());
    return { year, month, day };
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new ToolError(`${label} must be a date written YYYY-MM-DD (got "${text}")`);
  return checkDate(Number(match[1]), Number(match[2]), Number(match[3]), value);
}

export interface ParsedDateTime {
  wall: WallTime;
  /** Offset from UTC in seconds when the text carried one (Z counts as 0). */
  offsetSeconds?: number;
  /** Set when the text was a Unix timestamp or "now" rather than a wall time. */
  instantMs?: number;
}

const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i;

/**
 * Read "now", a Unix timestamp (seconds, or milliseconds from 12 digits up),
 * or an ISO 8601 date / date-time with an optional Z or +HH:MM offset.
 */
export function parseDateTime(text: string, label: string): ParsedDateTime {
  const value = text.trim();
  if (value === '' || value.toLowerCase() === 'now') {
    // The current second: milliseconds from the clock are noise in a time or a countdown.
    const instantMs = Math.floor(Date.now() / 1000) * 1000;
    return { wall: wallFromMs(instantMs), offsetSeconds: 0, instantMs };
  }
  if (/^-?\d{1,16}$/.test(value) && !/^\d{4}$/.test(value)) {
    const n = Number(value);
    const instantMs = Math.abs(n) >= 1e11 ? n : n * 1000;
    return { wall: wallFromMs(instantMs), offsetSeconds: 0, instantMs };
  }
  const match = DATE_TIME.exec(value);
  if (!match) {
    throw new ToolError(`${label} must be "now", a Unix timestamp, or ISO 8601 such as 2026-03-08, 2026-03-08T14:30 or 2026-03-08T14:30:00+02:00 (got "${text}")`);
  }
  const date = checkDate(Number(match[1]), Number(match[2]), Number(match[3]), value);
  const hour = Number(match[4] ?? 0);
  const minute = Number(match[5] ?? 0);
  const second = Number(match[6] ?? 0);
  if (hour > 23 || minute > 59 || second > 59) throw new ToolError(`"${value}": the time of day must be between 00:00:00 and 23:59:59`);
  if (match[8] && match[4] === undefined) throw new ToolError(`"${value}": an offset needs a time of day before it`);
  const ms = match[7] ? Number(match[7].padEnd(3, '0').slice(0, 3)) : 0;
  const parsed: ParsedDateTime = { wall: { ...date, hour, minute, second, ms } };
  const zone = match[8];
  if (zone) {
    if (zone.toUpperCase() === 'Z') parsed.offsetSeconds = 0;
    else {
      const digits = zone.slice(1).replace(':', '');
      const hours = Number(digits.slice(0, 2));
      const minutes = Number(digits.slice(2) || 0);
      if (hours > 23 || minutes > 59) throw new ToolError(`"${value}": the offset ${zone} is out of range`);
      parsed.offsetSeconds = (zone.startsWith('-') ? -1 : 1) * (hours * 3600 + minutes * 60);
    }
  }
  return parsed;
}

/**
 * A time of day with no date: "9am", "9:30 pm", "12 a.m.", "09:30" or "21:30:15". Undefined for anything else.
 * 12am is midnight and 12pm is noon.
 */
export function parseTimeOfDay(text: string): { hour: number; minute: number; second: number } | undefined {
  const value = text.trim().toLowerCase();
  const twelve = /^(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?\s*([ap])\.?\s*m\.?$/.exec(value);
  const match = twelve ?? /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!match) return undefined;
  let hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  const second = Number(match[3] ?? 0);
  if (minute > 59 || second > 59) throw new ToolError(`"${text.trim()}": minutes and seconds must be 00 to 59`);
  if (twelve) {
    if (hour < 1 || hour > 12) throw new ToolError(`"${text.trim()}": with am or pm the hour must be 1 to 12`);
    hour = (hour % 12) + (match[4] === 'p' ? 12 : 0);
  } else if (hour > 23) throw new ToolError(`"${text.trim()}": the hour must be 00 to 23`);
  return { hour, minute, second };
}

/** The time zone of the machine (in a browser, the visitor's), as an IANA name. */
export const localZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/** An instant in Unix milliseconds; a wall time without an offset is read as UTC. */
export function parseInstant(text: string, label: string): number {
  const parsed = parseDateTime(text, label);
  const ms = parsed.instantMs ?? utcMs(parsed.wall) - (parsed.offsetSeconds ?? 0) * 1000;
  checkInstant(ms, label);
  return ms;
}

export function checkInstant(ms: number, label: string): void {
  if (!(ms >= -62_135_596_800_000 && ms <= 253_402_300_799_999)) {
    throw new ToolError(`${label} is outside the supported range (years 0001 to 9999)`);
  }
}

/** Add calendar months; a day past the end of the target month becomes its last day. */
export function addMonths(date: CalendarDate, months: number): CalendarDate {
  const index = date.year * 12 + (date.month - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12 + 12) % 12 + 1;
  if (year < 1 || year > 9999) throw new ToolError('The result is outside the supported range (years 0001 to 9999)');
  return { year, month, day: Math.min(date.day, daysInMonth(year, month)) };
}

export function isoOffset(seconds: number): string {
  const abs = Math.abs(seconds);
  const extra = abs % 60 ? `:${pad(abs % 60)}` : '';
  return `${seconds < 0 ? '-' : '+'}${pad(Math.floor(abs / 3600))}:${pad(Math.floor(abs / 60) % 60)}${extra}`;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(zone: string): Intl.DateTimeFormat {
  const cached = formatters.get(zone);
  if (cached) return cached;
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hourCycle: 'h23', era: 'short',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
  } catch {
    throw new ToolError(`Unknown time zone "${zone}". Use an IANA name such as Europe/Paris, America/New_York or UTC`);
  }
  formatters.set(zone, formatter);
  return formatter;
}

interface Abbreviation {
  zone: string;
  /** What the letters stand for, such as "US Eastern time". */
  name: string;
  /** Standard and daylight-saving forms, such as ['EST', '-05:00']. */
  standard: [string, string];
  daylight?: [string, string];
  /** A region on the same standard time that keeps it all year. */
  allYear?: string;
}

const zoneTable = (rows: [string[], Abbreviation][]) => new Map(rows.flatMap(([keys, entry]) => keys.map((key) => [key, entry] as const)));

/**
 * Abbreviations people write for a zone, read as the IANA zone they mean, never as the runtime's legacy aliases
 * (ICU reads BST as Bangladesh, AST as Alaska, and EST as a fixed -05:00 that New York keeps only in winter).
 * A zone with daylight saving shows whichever half applies on the date; the note says so.
 */
const ABBREVIATIONS = zoneTable([
  [['EST', 'EDT', 'ET'], { zone: 'America/New_York', name: 'US Eastern time', standard: ['EST', '-05:00'], daylight: ['EDT', '-04:00'] }],
  [['CDT', 'CT'], { zone: 'America/Chicago', name: 'US Central time', standard: ['CST', '-06:00'], daylight: ['CDT', '-05:00'] }],
  [['MST', 'MDT', 'MT'], { zone: 'America/Denver', name: 'US Mountain time', standard: ['MST', '-07:00'], daylight: ['MDT', '-06:00'], allYear: 'Arizona (America/Phoenix)' }],
  [['PST', 'PDT', 'PT'], { zone: 'America/Los_Angeles', name: 'US Pacific time', standard: ['PST', '-08:00'], daylight: ['PDT', '-07:00'] }],
  [['AKST', 'AKDT'], { zone: 'America/Anchorage', name: 'Alaska time', standard: ['AKST', '-09:00'], daylight: ['AKDT', '-08:00'] }],
  [['HST'], { zone: 'Pacific/Honolulu', name: 'Hawaii time', standard: ['HST', '-10:00'] }],
  [['NST', 'NDT'], { zone: 'America/St_Johns', name: 'Newfoundland time', standard: ['NST', '-03:30'], daylight: ['NDT', '-02:30'] }],
  [['BST'], { zone: 'Europe/London', name: 'British Summer Time, the UK\'s summer clock', standard: ['GMT', '+00:00'], daylight: ['BST', '+01:00'] }],
  [['WET', 'WEST'], { zone: 'Europe/Lisbon', name: 'Western European time', standard: ['WET', '+00:00'], daylight: ['WEST', '+01:00'] }],
  [['CET', 'CEST', 'MET', 'MEST'], { zone: 'Europe/Berlin', name: 'Central European time', standard: ['CET', '+01:00'], daylight: ['CEST', '+02:00'] }],
  [['EET', 'EEST'], { zone: 'Europe/Athens', name: 'Eastern European time', standard: ['EET', '+02:00'], daylight: ['EEST', '+03:00'] }],
  [['MSK'], { zone: 'Europe/Moscow', name: 'Moscow time', standard: ['MSK', '+03:00'] }],
  [['PKT'], { zone: 'Asia/Karachi', name: 'Pakistan time', standard: ['PKT', '+05:00'] }],
  [['ICT'], { zone: 'Asia/Bangkok', name: 'Indochina time', standard: ['ICT', '+07:00'] }],
  [['WIB'], { zone: 'Asia/Jakarta', name: 'Western Indonesia time', standard: ['WIB', '+07:00'] }],
  [['HKT'], { zone: 'Asia/Hong_Kong', name: 'Hong Kong time', standard: ['HKT', '+08:00'] }],
  [['SGT'], { zone: 'Asia/Singapore', name: 'Singapore time', standard: ['SGT', '+08:00'] }],
  [['AWST'], { zone: 'Australia/Perth', name: 'Australian Western time', standard: ['AWST', '+08:00'] }],
  [['JST'], { zone: 'Asia/Tokyo', name: 'Japan time', standard: ['JST', '+09:00'] }],
  [['KST'], { zone: 'Asia/Seoul', name: 'Korea time', standard: ['KST', '+09:00'] }],
  [['ACST', 'ACDT'], { zone: 'Australia/Adelaide', name: 'Australian Central time', standard: ['ACST', '+09:30'], daylight: ['ACDT', '+10:30'], allYear: 'the Northern Territory (Australia/Darwin)' }],
  [['AEST', 'AEDT', 'AET'], { zone: 'Australia/Sydney', name: 'Australian Eastern time', standard: ['AEST', '+10:00'], daylight: ['AEDT', '+11:00'], allYear: 'Queensland (Australia/Brisbane)' }],
  [['NZST', 'NZDT'], { zone: 'Pacific/Auckland', name: 'New Zealand time', standard: ['NZST', '+12:00'], daylight: ['NZDT', '+13:00'] }],
  [['WAT'], { zone: 'Africa/Lagos', name: 'West Africa time', standard: ['WAT', '+01:00'] }],
  [['CAT'], { zone: 'Africa/Maputo', name: 'Central Africa time', standard: ['CAT', '+02:00'] }],
  [['SAST'], { zone: 'Africa/Johannesburg', name: 'South Africa time', standard: ['SAST', '+02:00'] }],
  [['EAT'], { zone: 'Africa/Nairobi', name: 'East Africa time', standard: ['EAT', '+03:00'] }],
  [['BRT'], { zone: 'America/Sao_Paulo', name: 'Brasília time', standard: ['BRT', '-03:00'] }],
]);

// Letters that name more than one zone in common use: refused with the choices.
const AMBIGUOUS: Record<string, string> = {
  IST: 'India (Asia/Kolkata, +05:30), Israel (Asia/Jerusalem) or Ireland (Europe/Dublin, where IST is the summer clock)',
  CST: 'US Central time (America/Chicago), China (Asia/Shanghai) or Cuba (America/Havana)',
  AST: 'Atlantic time (America/Halifax, or America/Puerto_Rico without daylight saving) or Arabia (Asia/Riyadh)',
  SST: 'Singapore (Asia/Singapore) or Samoa (Pacific/Pago_Pago)',
  ART: 'Argentina (America/Argentina/Buenos_Aires)',
  GST: 'Gulf time (Asia/Dubai) or South Georgia (Atlantic/South_Georgia)',
};

const ZONE_NAMES = new Map(Intl.supportedValuesOf('timeZone').map((zone) => [zone.toLowerCase(), zone]));
const UNIVERSAL = new Map([['utc', 'UTC'], ['gmt', 'GMT'], ['uct', 'UTC'], ['zulu', 'UTC'], ['universal', 'UTC'], ['greenwich', 'GMT'], ['z', 'UTC']]);

const describeAbbreviation = (typed: string, entry: Abbreviation) => {
  const [std, stdOffset] = entry.standard;
  if (!entry.daylight) return `${typed} was read as ${entry.zone} (${entry.name}, ${stdOffset} all year).`;
  const [dst, dstOffset] = entry.daylight;
  const half = typed === std || typed === dst ? ` ${typed} names only half the year:` : '';
  const allYear = entry.allYear ? ` ${entry.allYear} keeps ${std} all year.` : '';
  return `${typed} was read as ${entry.zone} (${entry.name}).${half} the zone is on ${std} (${stdOffset}) in standard time and ${dst} (${dstOffset}) during daylight saving, and the time shown is whichever applies on the date; for a fixed offset all year, write it as ${typed === dst ? dstOffset : stdOffset}.${allYear}`;
};

/**
 * Check a time zone and return its IANA name with a note when it was given as an abbreviation. Accepted: IANA
 * Area/Location names (any letter case), UTC and GMT, Etc/ names, offsets such as +05:30, and the common
 * abbreviations in ABBREVIATIONS. Other short names (old aliases such as Japan or EST5EDT) are refused with the
 * zone they stand for, since the runtime's reading of them is often not what people mean.
 */
export function resolveZone(zone: string): { zone: string; note?: string } {
  const name = zone.trim();
  if (name === '') throw new ToolError('A time zone name is empty. Use an IANA name such as Europe/Paris');
  const upper = name.toUpperCase();
  const universal = UNIVERSAL.get(name.toLowerCase());
  if (universal) return { zone: universal };
  const abbreviation = ABBREVIATIONS.get(upper);
  if (abbreviation) return { zone: abbreviation.zone, note: describeAbbreviation(upper, abbreviation) };
  if (AMBIGUOUS[upper]) throw new ToolError(`"${name}" is an abbreviation used for more than one zone: ${AMBIGUOUS[upper]}. Write the IANA name of the one you mean`);
  const resolved = formatterFor(name).resolvedOptions().timeZone;
  if (/^[+-]\d/.test(name)) return { zone: resolved };
  if (!name.includes('/')) {
    throw new ToolError(`"${name}" is an abbreviation or old alias, not an Area/Location time zone name, so it is not guessed at (some systems read such letters as another zone). It stands for ${resolved} here: if that is the zone you mean, write ${resolved}`);
  }
  // Fix the letter case: from the runtime's list, or for a newer name it lists under an older one
  // (Asia/Kolkata as Asia/Calcutta), word by word.
  const etc = /^etc\/(gmt|utc)([+-]\d+)?$/i.exec(name);
  if (etc) return { zone: `Etc/${etc[1]!.toUpperCase()}${etc[2] ?? ''}` };
  const known = ZONE_NAMES.get(name.toLowerCase()) ?? (resolved.toLowerCase() === name.toLowerCase() ? resolved : undefined);
  return { zone: known ?? name.replace(/(^|[/_-])([a-z])/g, (_, sep: string, letter: string) => sep + letter.toUpperCase()) };
}

/** Check a time zone (see resolveZone) and return its IANA name; throws ToolError for an unknown zone. */
export const canonicalZone = (zone: string): string => resolveZone(zone).zone;

/** The wall-clock time an instant has in a zone, and that zone's offset from UTC then. */
export function wallInZone(ms: number, zone: string): { wall: WallTime; offsetSeconds: number } {
  const fields: Record<string, string> = {};
  for (const part of formatterFor(zone.trim()).formatToParts(new Date(ms))) fields[part.type] = part.value;
  if (fields.era !== 'AD') throw new ToolError('Dates before year 0001 are not supported');
  const wall: WallTime = {
    year: Number(fields.year), month: Number(fields.month), day: Number(fields.day),
    hour: Number(fields.hour), minute: Number(fields.minute), second: Number(fields.second),
    ms: ((ms % 1000) + 1000) % 1000,
  };
  return { wall, offsetSeconds: Math.round((utcMs(wall) - ms) / 1000) };
}

/**
 * The instant at which a zone's clocks show the given wall time. A time that
 * is skipped when clocks go forward is an error; a time that happens twice when
 * clocks go back resolves to the first occurrence, with `ambiguous` set.
 */
export function instantFromWall(wall: WallTime, zone: string): { ms: number; ambiguous: boolean } {
  const naive = utcMs(wall);
  const offsets = new Set([wallInZone(naive - DAY_MS, zone).offsetSeconds, wallInZone(naive + DAY_MS, zone).offsetSeconds]);
  const matches = [...offsets]
    .map((offset) => naive - offset * 1000)
    .filter((candidate) => utcMs(wallInZone(candidate, zone).wall) === naive)
    .sort((a, b) => a - b);
  if (matches.length === 0) {
    // A jump of a few hours or less is daylight saving; a bigger one is the zone changing its UTC
    // offset outright, such as Samoa moving across the date line and skipping 30 December 2011.
    const jump = Math.abs(Math.max(...offsets) - Math.min(...offsets));
    const why = jump > 2 * 3600 ? `, when the zone moved its UTC offset by ${jump / 3600} hours` : ' at a daylight-saving change';
    throw new ToolError(`${formatDate(wall)} ${formatTime(wall)} does not exist in ${zone}: clocks skip over it${why}`);
  }
  return { ms: matches[0]!, ambiguous: matches.length > 1 };
}
