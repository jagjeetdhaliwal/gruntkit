import { ToolError, type Engine, type ToolResult } from '../../registry.ts';
import {
  checkInstant, formatDate, formatTime, instantFromWall, isoOffset, parseDateTime, parseTimeOfDay, resolveZone, utcMs, wallInZone, weekdayName,
  type ParsedDateTime,
} from './time-core.ts';

/** Resolve a zone, keeping the note for an abbreviation (see resolveZone) once in `notes`. */
function zoneWithNote(text: string, notes: string[]): string {
  const { zone, note } = resolveZone(text);
  if (note && !notes.includes(`note: ${note}`)) notes.push(`note: ${note}`);
  return zone;
}

function zoneList(text: string, label: string, notes: string[]): string[] {
  const zones = String(text).split(/[\n,]/).map((zone) => zone.trim()).filter(Boolean).map((zone) => zoneWithNote(zone, notes));
  if (zones.length === 0) throw new ToolError(`${label} needs at least one IANA time zone, such as Europe/Paris`);
  if (zones.length > 100) throw new ToolError(`${label} accepts at most 100 time zones`);
  return zones;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * The zone's abbreviation at that instant (EST, EDT, IST, CET, AEDT), where English usage has one;
 * otherwise the GMT offset ICU gives (GMT+9). Each English locale knows only its own region's names.
 */
function abbreviation(ms: number, zone: string): string {
  let fallback = '';
  for (const locale of ['en-US', 'en-GB', 'en-IN', 'en-AU', 'en-NZ']) {
    try {
      const name = new Intl.DateTimeFormat(locale, { timeZone: zone, timeZoneName: 'short' }).formatToParts(ms).find((part) => part.type === 'timeZoneName')?.value ?? '';
      if (name && !/^(GMT|UTC)[+\-−]/.test(name)) return name;
      fallback ||= name;
    } catch {
      return '';
    }
  }
  return fallback;
}

function describe(ms: number, zone: string) {
  const { wall, offsetSeconds } = wallInZone(ms, zone);
  const zoneName = abbreviation(ms, zone);
  // Read the way people write a time: "Mon 14 Dec 2026, 9:33 pm IST".
  const readable = `${weekdayName(wall).slice(0, 3)} ${wall.day} ${MONTHS[wall.month - 1]} ${wall.year}, ${wall.hour % 12 || 12}:${String(wall.minute).padStart(2, '0')} ${wall.hour < 12 ? 'am' : 'pm'}${zoneName ? ` ${zoneName}` : ''}`;
  return {
    readable,
    abbreviation: zoneName,
    timeZone: zone,
    local: `${formatDate(wall)}T${formatTime(wall)}${isoOffset(offsetSeconds)}`,
    date: formatDate(wall),
    time: formatTime(wall),
    weekday: weekdayName(wall),
    utcOffset: isoOffset(offsetSeconds),
  };
}

function report(ms: number, zones: string[], extra: Record<string, unknown>, notes: string[]): ToolResult {
  const rows = zones.map((zone) => describe(ms, zone));
  const width = Math.max(...rows.map((row) => row.timeZone.length));
  const readableWidth = Math.max(...rows.map((row) => row.readable.length));
  return {
    text: [...rows.map((row) => `${row.timeZone.padEnd(width)}  ${row.readable.padEnd(readableWidth)}  ${row.local}`), ...notes].join('\n'),
    data: { utc: new Date(ms).toISOString(), ...extra, zones: rows },
  };
}

export const timezoneConvert: Engine = {
  id: 'timezone-convert',
  // The result is a table in columns: wrapping would break the timestamps mid-token.
  display: { pre: true },
  params: {
    input: { type: 'string', description: 'The time to convert: ISO 8601 such as 2026-03-08T14:30 (wall-clock time in the "from" zone), a time of day such as 9am, 9:30 pm or 21:30 (today in the "from" zone), or with Z / +HH:MM, a Unix timestamp or "now" (then "from" is ignored).', required: true },
    from: { type: 'string', description: 'IANA time zone the input is in, such as America/New_York, or UTC, GMT or an offset such as +05:30. Common abbreviations (EST, PST, BST, CET, AEST…) are read as the zone people mean, with daylight saving, and a note says so; ambiguous ones (IST, CST) are refused with the choices.', default: 'UTC' },
    to: { type: 'text', description: 'Time zones to convert to, one per line or comma-separated, written the same way.', required: true },
  },
  run({ input, from, to }) {
    const notes: string[] = [];
    const source = zoneWithNote(from, notes);
    const targets = zoneList(to, 'to', notes);
    let parsed: ParsedDateTime;
    const time = parseTimeOfDay(input);
    if (time) {
      // A bare time is today's date in the "from" zone, and the note says which day that was.
      const today = wallInZone(Date.now(), source).wall;
      parsed = { wall: { year: today.year, month: today.month, day: today.day, ...time, ms: 0 } };
      notes.push(`note: ${input.trim()} was read as today, ${formatDate(today)}, in ${source}`);
    } else {
      try {
        parsed = parseDateTime(input, 'input');
      } catch (error) {
        if (error instanceof ToolError && error.message.startsWith('input must be')) {
          throw new ToolError(`input must be "now", a time of day such as 9am, 9:30 pm or 21:30, a Unix timestamp, or ISO 8601 such as 2026-03-08T14:30 or 2026-03-08T14:30:00+02:00 (got "${input}")`);
        }
        throw error;
      }
    }
    let ms: number;
    if (parsed.instantMs !== undefined) ms = parsed.instantMs;
    else if (parsed.offsetSeconds !== undefined) ms = utcMs(parsed.wall) - parsed.offsetSeconds * 1000;
    else {
      const resolved = instantFromWall(parsed.wall, source);
      ms = resolved.ms;
      if (resolved.ambiguous) notes.push(`note: that time happens twice in ${source} (clocks go back); the first occurrence was used`);
    }
    checkInstant(ms, 'input');
    return report(ms, [source, ...targets.filter((zone) => zone !== source)], { from: source }, notes);
  },
};

export const worldClock: Engine = {
  id: 'world-clock',
  params: {
    zones: { type: 'text', description: 'IANA time zones, one per line or comma-separated, such as "Europe/London, Asia/Tokyo"; UTC, offsets and common abbreviations (EST, BST, CET…) are read as described for the time zone converter.', required: true },
    at: { type: 'string', description: 'The instant to show: "now", a Unix timestamp, or ISO 8601 (read as UTC unless it carries an offset).', default: 'now' },
  },
  run({ zones, at }) {
    const parsed = parseDateTime(at, 'at');
    const ms = parsed.instantMs ?? utcMs(parsed.wall) - (parsed.offsetSeconds ?? 0) * 1000;
    checkInstant(ms, 'at');
    const notes: string[] = [];
    return report(ms, zoneList(zones, 'zones', notes), {}, notes);
  },
};
