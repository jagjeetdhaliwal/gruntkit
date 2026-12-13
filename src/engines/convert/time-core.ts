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
    const instantMs = Date.now();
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

/** Check an IANA zone name and return it; throws ToolError for an unknown zone. */
export function canonicalZone(zone: string): string {
  const name = zone.trim();
  if (name === '') throw new ToolError('A time zone name is empty. Use an IANA name such as Europe/Paris');
  // Some runtimes resolve to legacy spellings (Asia/Calcutta); keep the caller's name and only fix its letter case.
  const resolved = formatterFor(name).resolvedOptions().timeZone;
  return resolved.toLowerCase() === name.toLowerCase() ? resolved : name;
}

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
