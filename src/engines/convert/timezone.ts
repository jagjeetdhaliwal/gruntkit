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

/**
 * The two days a pair's page tabulates: one in the northern winter and one in its summer, so a zone that changes
 * its clocks is shown on both. They are stated in the table, which never reads the clock.
 */
export const TABLE_DAYS = ['2026-01-15', '2026-07-15'];

export const timezoneConvert: Engine = {
  id: 'timezone-convert',
  // The result is a table in columns: wrapping would break the timestamps mid-token.
  display: { pre: true },
  /**
   * A page for one zone and another: every hour of the day in the first as the second has it, on each of
   * TABLE_DAYS. The difference between two zones changes when either changes its clocks, so each column is headed
   * by its date and the note says how long it holds.
   */
  tables(fixed) {
    const { from, to } = fixed;
    if (typeof from !== 'string' || !from.trim() || typeof to !== 'string' || !to.trim() || /[,\n]/.test(to.trim())) return undefined;
    const hours = Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, '0'));
    return [{
      runs: TABLE_DAYS.flatMap((day) => hours.map((hour) => ({ input: `${day}T${hour}:00`, from, to }))),
      read(data) {
        type Zone = { readable: string; abbreviation: string; date: string };
        const runs = (data as { zones: [Zone, Zone] }[]).map((run) => run.zones);
        // "Thu 15 Jan 2026, 1:30 pm IST": the day, and the time of day without the zone's letters.
        const day = (zone: Zone) => zone.readable.slice(zone.readable.indexOf(' ') + 1, zone.readable.indexOf(', '));
        const clock = (zone: Zone) => {
          const time = zone.readable.slice(zone.readable.indexOf(', ') + 2);
          return time.endsWith(` ${zone.abbreviation}`) ? time.slice(0, -zone.abbreviation.length - 1) : time;
        };
        const there = ([here, other]: [Zone, Zone]) => `${clock(other)}${other.date > here.date ? ' (next day)' : other.date < here.date ? ' (previous day)' : ''}`;
        const days = TABLE_DAYS.map((_, index) => runs.slice(index * hours.length, (index + 1) * hours.length));
        const pair = (list: [Zone, Zone][]) => `${list[0]![0].abbreviation} to ${list[0]![1].abbreviation}`;
        const same = days.every((list) => pair(list) === pair(days[0]!) && list.every((run, row) => there(run) === there(days[0]![row]!)));
        const dates = days.map((list) => day(list[0]![0]));
        return {
          title: `${pair(days[0]!)}, hour by hour`,
          head: same ? [days[0]![0]![0].abbreviation, days[0]![0]![1].abbreviation] : ['Time', ...days.map((list, index) => `${pair(list)}, ${dates[index]}`)],
          rows: days[0]!.map((run, row) => [clock(run[0]), ...(same ? [there(run)] : days.map((list) => there(list[row]!)))]),
          note: same
            ? `Each row is this converter’s own answer, the same for ${dates.join(' and for ')}.`
            : `Each row is this converter’s own answer for ${dates.join(' and for ')}. A column holds for as long as both zones keep the clocks they had on its date.`,
        };
      },
    }];
  },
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
