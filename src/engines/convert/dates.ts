import { ToolError, type Engine } from '../../registry.ts';
import { formatRational, parseDecimal } from './rational.ts';
import {
  addMonths, checkInstant, dayNumber, formatDate, formatTime, fromDayNumber, instantFromWall, isLeapYear, isoOffset,
  isoWeekday, localZone, pad, parseDate, parseDateTime, parseInstant, resolveZone, utcMs, wallFromMs, wallInZone, weekdayName, type CalendarDate,
} from './time-core.ts';

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
const listParts = (parts: [number, string][], fallback: string) =>
  parts.filter(([n]) => n !== 0).map(([n, unit]) => plural(n, unit)).join(', ') || fallback;

/** Whole months from `start` to `end` (start <= end), then the days left over. */
function calendarGap(start: CalendarDate, end: CalendarDate): { months: number; days: number } {
  let months = (end.year - start.year) * 12 + (end.month - start.month);
  if (dayNumber(addMonths(start, months)) > dayNumber(end)) months--;
  return { months, days: dayNumber(end) - dayNumber(addMonths(start, months)) };
}

export const dateDifference: Engine = {
  id: 'date-difference',
  params: {
    from: { type: 'string', description: 'Start date, YYYY-MM-DD, or "today" (UTC).', required: true },
    to: { type: 'string', description: 'End date, YYYY-MM-DD, or "today" (UTC).', required: true },
  },
  run({ from, to }) {
    const a = parseDate(from, 'from');
    const b = parseDate(to, 'to');
    const totalDays = dayNumber(b) - dayNumber(a);
    const [start, end] = totalDays >= 0 ? [a, b] : [b, a];
    const { months, days } = calendarGap(start, end);
    const abs = Math.abs(totalDays);
    const data = {
      from: formatDate(a), to: formatDate(b),
      direction: totalDays > 0 ? 'forward' : totalDays < 0 ? 'backward' : 'same',
      years: Math.floor(months / 12), months: months % 12, days,
      totalDays, totalWeeks: Math.floor(abs / 7), remainingDays: abs % 7,
    };
    const calendar = listParts([[data.years, 'year'], [data.months, 'month'], [days, 'day']], '0 days');
    const note = totalDays < 0 ? ' (the end date is before the start date)' : '';
    return {
      text: `${calendar}${note}\ntotal days: ${totalDays}\nweeks: ${plural(data.totalWeeks, 'week')}, ${plural(data.remainingDays, 'day')}`,
      data,
    };
  },
};

export const dateAdd: Engine = {
  id: 'date-add',
  params: {
    input: { type: 'string', description: 'Starting date, YYYY-MM-DD, or "today" (UTC).', required: true },
    amount: { type: 'number', description: 'Whole number of units to add; negative to subtract.', required: true },
    unit: { type: 'enum', values: ['days', 'weeks', 'months', 'years'], description: 'Unit of the amount.', default: 'days' },
  },
  run({ input, amount, unit }) {
    const start = parseDate(input, 'input');
    if (!Number.isInteger(amount) || Math.abs(amount) > 4_000_000) throw new ToolError('amount must be a whole number (at most 4,000,000 either way)');
    let result: CalendarDate;
    if (unit === 'months' || unit === 'years') result = addMonths(start, unit === 'years' ? amount * 12 : amount);
    else {
      result = fromDayNumber(dayNumber(start) + amount * (unit === 'weeks' ? 7 : 1));
      if (result.year < 1 || result.year > 9999) throw new ToolError('The result is outside the supported range (years 0001 to 9999)');
    }
    const date = formatDate(result);
    const weekday = weekdayName(result);
    return { text: `${date} (${weekday})`, data: { date, weekday, from: formatDate(start), amount, unit } };
  },
};

/** ISO 8601 week: weeks start on Monday and week 1 holds the year's first Thursday. */
function isoWeek(date: CalendarDate): { weekYear: number; week: number; weekday: number } {
  const weekday = isoWeekday(date);
  const thursday = fromDayNumber(dayNumber(date) - weekday + 4);
  const ordinal = dayNumber(thursday) - dayNumber({ year: thursday.year, month: 1, day: 1 });
  return { weekYear: thursday.year, week: Math.floor(ordinal / 7) + 1, weekday };
}

const dayOfYear = (date: CalendarDate) => dayNumber(date) - dayNumber({ year: date.year, month: 1, day: 1 }) + 1;

export const weekNumber: Engine = {
  id: 'week-number',
  params: {
    input: { type: 'string', description: 'A date, YYYY-MM-DD, or "today" (UTC).', default: 'today' },
  },
  run({ input }) {
    const date = parseDate(input, 'input');
    const { weekYear, week, weekday } = isoWeek(date);
    const weeksInYear = isoWeek({ year: weekYear, month: 12, day: 28 }).week;
    const data = {
      date: formatDate(date),
      week, weekYear, weeksInYear,
      isoWeekDate: `${pad(weekYear, 4)}-W${pad(week)}-${weekday}`,
      weekday: weekdayName(date),
      dayOfYear: dayOfYear(date),
      daysInYear: isLeapYear(date.year) ? 366 : 365,
      weekStart: formatDate(fromDayNumber(dayNumber(date) - weekday + 1)),
      weekEnd: formatDate(fromDayNumber(dayNumber(date) - weekday + 7)),
    };
    return {
      text: [
        `ISO week ${week} of ${weekYear} (${data.isoWeekDate})`,
        `week runs ${data.weekStart} (Monday) to ${data.weekEnd} (Sunday)`,
        `${data.weekday}, day ${data.dayOfYear} of ${data.daysInYear}`,
      ].join('\n'),
      data,
    };
  },
};

export const isoFormat: Engine = {
  id: 'iso-format',
  params: {
    input: { type: 'string', description: '"now", a Unix timestamp (seconds, or milliseconds from 12 digits up), or an ISO 8601 date-time; without an offset it is read as UTC.', default: 'now' },
    timeZone: { type: 'string', description: 'IANA time zone for the local forms, such as Asia/Tokyo, or UTC or an offset such as +05:30; common abbreviations (EST, BST, CET…) are read as the zone people mean, with a note.', default: 'UTC' },
  },
  run({ input, timeZone }) {
    const ms = parseInstant(input, 'input');
    const { zone, note } = resolveZone(timeZone);
    const utc = wallFromMs(ms);
    const { wall, offsetSeconds } = wallInZone(ms, zone);
    const offset = offsetSeconds === 0 ? 'Z' : isoOffset(offsetSeconds);
    const { weekYear, week, weekday } = isoWeek(wall);
    const utcText = `${formatDate(utc)}T${formatTime(utc)}Z`;
    const data = {
      utc: utcText,
      local: `${formatDate(wall)}T${formatTime(wall)}${offset}`,
      timeZone: zone,
      date: formatDate(wall),
      time: formatTime(wall),
      basic: `${formatDate(wall).replaceAll('-', '')}T${formatTime(wall).replaceAll(':', '')}${offset.replace(':', '')}`,
      weekDate: `${pad(weekYear, 4)}-W${pad(week)}-${weekday}`,
      ordinalDate: `${pad(wall.year, 4)}-${pad(dayOfYear(wall), 3)}`,
      unixSeconds: Math.floor(ms / 1000),
      unixMilliseconds: ms,
    };
    const text = Object.entries(data).map(([key, value]) => `${key}: ${value}`).join('\n');
    return note ? { text, note, data: { ...data, note } } : { text, data };
  },
};

interface Elapsed { sign: number; days: number; hours: number; minutes: number; seconds: number; ms: number; totalMs: number }

function elapsed(fromMs: number, toMs: number): Elapsed {
  const totalMs = toMs - fromMs;
  const abs = Math.abs(totalMs);
  return {
    sign: Math.sign(totalMs),
    days: Math.floor(abs / 86_400_000),
    hours: Math.floor(abs / 3_600_000) % 24,
    minutes: Math.floor(abs / 60_000) % 60,
    seconds: Math.floor(abs / 1000) % 60,
    ms: abs % 1000,
    totalMs,
  };
}

const ratio = (n: number, d: number) => formatRational({ n: BigInt(n), d: BigInt(d) }, 12).text;

export const duration: Engine = {
  id: 'duration',
  params: {
    start: { type: 'string', description: 'Start: "now", a Unix timestamp, or an ISO 8601 date-time; without an offset it is read in the zone below.', default: 'now' },
    end: { type: 'string', description: 'End, written the same way.', required: true },
    zone: { type: 'string', description: 'Time zone for a start or end written without an offset: UTC, an IANA name such as America/New_York, or "local" for this device\'s zone.', default: 'UTC' },
  },
  run({ start, end, zone }) {
    const local = zone.trim().toLowerCase() === 'local';
    const { zone: wallZone, note: zoneNote } = local ? { zone: localZone(), note: undefined } : resolveZone(zone);
    const readIn: string[] = [];
    // A date-time with no offset is wall-clock time in the zone; the result says which zone that was.
    const instant = (text: string, label: string) => {
      const parsed = parseDateTime(text, label);
      let ms: number;
      if (parsed.instantMs !== undefined) ms = parsed.instantMs;
      else if (parsed.offsetSeconds !== undefined) ms = utcMs(parsed.wall) - parsed.offsetSeconds * 1000;
      else {
        readIn.push(label);
        ms = wallZone === 'UTC' ? utcMs(parsed.wall) : instantFromWall(parsed.wall, wallZone).ms;
      }
      checkInstant(ms, label);
      return ms;
    };
    const fromMs = instant(start, 'start');
    const toMs = instant(end, 'end');
    const e = elapsed(fromMs, toMs);
    const seconds = e.ms ? `${e.seconds}.${pad(e.ms, 3)}`.replace(/0+$/, '') : String(e.seconds);
    const parts = listParts([[e.days, 'day'], [e.hours, 'hour'], [e.minutes, 'minute']], '');
    const secondsPart = e.seconds || e.ms || !parts ? `${seconds} second${seconds === '1' ? '' : 's'}` : '';
    const span = [parts, secondsPart].filter(Boolean).join(', ');
    const timePart = `${e.hours ? `${e.hours}H` : ''}${e.minutes ? `${e.minutes}M` : ''}${e.seconds || e.ms ? `${seconds}S` : ''}`;
    const iso = `${e.sign < 0 ? '-' : ''}P${e.days ? `${e.days}D` : ''}${timePart ? `T${timePart}` : ''}${e.days || timePart ? '' : 'T0S'}`;
    const data = {
      start: new Date(fromMs).toISOString(), end: new Date(toMs).toISOString(),
      direction: e.sign > 0 ? 'end is after start' : e.sign < 0 ? 'end is before start' : 'same instant',
      days: e.days, hours: e.hours, minutes: e.minutes, seconds: e.seconds, milliseconds: e.ms,
      iso8601: iso,
      totalSeconds: e.totalMs / 1000,
      totalMinutes: Number(ratio(e.totalMs, 60_000)),
      totalHours: Number(ratio(e.totalMs, 3_600_000)),
      totalDays: Number(ratio(e.totalMs, 86_400_000)),
      ...(readIn.length ? { zone: wallZone } : {}),
    };
    const which = readIn.join(' and ');
    const readAs = !readIn.length ? []
      : local ? [`${which} read in ${wallZone}, this device's time zone (no offset was given)`]
      : [`${which} read in ${wallZone} (no offset was given; set zone, or add an offset such as -05:00, for another zone)`, ...(zoneNote ? [`note: ${zoneNote}`] : [])];
    return {
      text: [
        `${span}${e.sign < 0 ? ' (end is before start)' : ''}`,
        `ISO 8601: ${iso}`,
        `total seconds: ${data.totalSeconds}`,
        `total minutes: ${data.totalMinutes}`,
        `total hours: ${data.totalHours}`,
        `total days: ${data.totalDays}`,
        ...readAs,
      ].join('\n'),
      data,
    };
  },
};

export const relativeTime: Engine = {
  id: 'relative-time',
  params: {
    input: { type: 'string', description: 'The moment to describe: a Unix timestamp or an ISO 8601 date-time; without an offset it is read as UTC.', required: true },
    now: { type: 'string', description: 'The moment to measure from, written the same way.', default: 'now' },
  },
  run({ input, now }) {
    const target = parseInstant(input, 'input');
    const base = parseInstant(now, 'now');
    const [earlier, later] = target >= base ? [base, target] : [target, base];
    const a = wallFromMs(earlier);
    const b = wallFromMs(later);
    // Whole calendar months first (UTC), then fixed-length units for what is left.
    let months = (b.year - a.year) * 12 + (b.month - a.month);
    const shifted = (count: number) => utcMs({ ...a, ...addMonths(a, count) });
    if (shifted(months) > later) months--;
    const rest = elapsed(shifted(months), later);
    const candidates: [number, string][] = [
      [Math.floor(months / 12), 'year'], [months, 'month'], [Math.floor(rest.days / 7), 'week'], [rest.days, 'day'],
      [rest.hours, 'hour'], [rest.minutes, 'minute'], [rest.seconds, 'second'],
    ];
    const first = candidates.find(([n]) => n > 0);
    const direction = target > base ? 'future' : target < base ? 'past' : 'present';
    const text = !first ? 'now' : direction === 'future' ? `in ${plural(first[0], first[1])}` : `${plural(first[0], first[1])} ago`;
    return {
      text,
      data: { text, direction, value: first?.[0] ?? 0, unit: first?.[1] ?? 'second', seconds: (target - base) / 1000, target: new Date(target).toISOString(), now: new Date(base).toISOString() },
    };
  },
};

const WEEKENDS: Record<string, number[]> = { 'sat-sun': [6, 7], 'fri-sat': [5, 6], 'sun': [7], 'none': [] };

export const workingDays: Engine = {
  id: 'working-days',
  params: {
    from: { type: 'string', description: 'First date, YYYY-MM-DD; it is counted.', required: true },
    to: { type: 'string', description: 'Last date, YYYY-MM-DD; it is counted.', required: true },
    weekend: { type: 'enum', values: Object.keys(WEEKENDS), description: 'Which weekdays are not worked.', default: 'sat-sun', valueLabels: { 'sat-sun': 'Saturday and Sunday', 'fri-sat': 'Friday and Saturday', sun: 'Sunday only', none: 'None' } },
    holidays: { type: 'text', description: 'Dates to leave out, YYYY-MM-DD, one per line or comma-separated. No holiday calendar is built in.', default: '' },
  },
  run({ from, to, weekend, holidays }) {
    const start = dayNumber(parseDate(from, 'from'));
    const end = dayNumber(parseDate(to, 'to'));
    if (end < start) throw new ToolError('"to" is before "from"; swap the two dates');
    const off = WEEKENDS[weekend as string]!;
    const isWeekend = (day: number) => off.includes(((day + 3) % 7 + 7) % 7 + 1);
    const holidayDays = new Set(
      String(holidays).split(/[\n,]/).map((line) => line.trim()).filter(Boolean).map((line) => dayNumber(parseDate(line, 'each holiday'))),
    );
    const calendarDays = end - start + 1;
    // Whole weeks contribute a fixed count; only the leftover days are walked.
    const leftover = calendarDays % 7;
    let weekendDays = Math.floor(calendarDays / 7) * off.length;
    for (let day = end - leftover + 1; day <= end; day++) if (isWeekend(day)) weekendDays++;
    const holidaysExcluded = [...holidayDays].filter((day) => day >= start && day <= end && !isWeekend(day)).sort((a, b) => a - b);
    const working = calendarDays - weekendDays - holidaysExcluded.length;
    const data = {
      workingDays: working, calendarDays, weekendDays,
      holidaysExcluded: holidaysExcluded.map((day) => formatDate(fromDayNumber(day))),
    };
    return {
      text: `working days: ${working}\ncalendar days: ${calendarDays}\nweekend days: ${weekendDays}\nholidays excluded: ${holidaysExcluded.length}`,
      data,
    };
  },
};

const UNIT_MS: Record<string, number> = {};
// Symbols, short forms and the words with their plurals ("1 hour 20 minutes", "2 hrs", "90 secs").
for (const [size, ...names] of [
  [604_800_000, 'w', 'wk', 'week'], [86_400_000, 'd', 'day'], [3_600_000, 'h', 'hr', 'hour'], [60_000, 'm', 'min', 'minute'],
  [1000, 's', 'sec', 'second'], [1, 'ms', 'msec', 'millisecond'],
] as [number, ...string[]][]) {
  for (const name of names) {
    UNIT_MS[name] = size;
    if (name.length > 1 && name !== 'ms') UNIT_MS[`${name}s`] = size;
  }
}

/** One duration, in milliseconds: "1:30", "1:30:15.5" or "1d 2h 30m 15s". */
function parseDurationTerm(term: string): number {
  const clock = /^(\d+):([0-5]\d)(?::([0-5]\d(?:\.\d{1,3})?))?$/.exec(term);
  if (clock) return Number(clock[1]) * 3_600_000 + Number(clock[2]) * 60_000 + Math.round(Number(clock[3] ?? 0) * 1000);
  const pieces = [...term.matchAll(/(\d+(?:\.\d+)?|\.\d+)\s*([a-z]+)\s*/gy)];
  if (pieces.length === 0 || pieces.reduce((length, piece) => length + piece[0].length, 0) !== term.length) {
    throw new ToolError(`Could not read "${term}" as a duration. Write H:MM, H:MM:SS, or units such as "1d 2h 30m 15s" or "1 hour 20 minutes"`);
  }
  let total = 0n;
  for (const [, amount, unit] of pieces) {
    const size = UNIT_MS[unit!];
    if (size === undefined) throw new ToolError(`Unknown duration unit "${unit}" in "${term}". Use w, d, h, m, s or ms, or the words (weeks, days, hours, minutes, seconds)`);
    const value = parseDecimal(amount!)!;
    const scaled = value.n * BigInt(size);
    total += (scaled * 2n + value.d) / (value.d * 2n);
  }
  if (total > 9_000_000_000_000_000n) throw new ToolError('That duration is too large');
  return Number(total);
}

export const timeCalc: Engine = {
  id: 'time-calc',
  params: {
    input: {
      type: 'text', required: true,
      description: 'Durations joined by + and -, or one per line (a line break adds), each written H:MM, H:MM:SS or with units (w, d, h, m, s, ms, or words such as hours and minutes), for example "1:45:00 + 2h 30m - 15m".',
    },
  },
  run({ input }) {
    const expression = input.trim().toLowerCase();
    if (expression === '') throw new ToolError('input is empty; give durations such as "1h 30m + 45m"');
    // A line break between durations adds them, so a timesheet column can be pasted as it is.
    const tokens = expression.split(/([+-]|\n)/).map((token: string) => (token === '\n' ? token : token.trim()));
    let total = 0;
    let sign = 1;
    let expectTerm = true;
    for (const token of tokens) {
      if (token === '') continue;
      if (token === '\n') {
        if (!expectTerm) { sign = 1; expectTerm = true; }
        continue;
      }
      if (token === '+' || token === '-') {
        if (expectTerm && token === '-') sign = -sign;
        else if (expectTerm) continue;
        else { sign = token === '-' ? -1 : 1; expectTerm = true; }
        continue;
      }
      if (!expectTerm) throw new ToolError(`Put + or - between durations (near "${token}")`);
      total += sign * parseDurationTerm(token);
      sign = 1;
      expectTerm = false;
    }
    if (expectTerm) throw new ToolError('The expression ends with an operator; add a duration after it');
    if (!Number.isSafeInteger(total)) throw new ToolError('The result is too large');
    const abs = Math.abs(total);
    const hours = Math.floor(abs / 3_600_000);
    const minutes = Math.floor(abs / 60_000) % 60;
    const seconds = Math.floor(abs / 1000) % 60;
    const ms = abs % 1000;
    const clock = `${total < 0 ? '-' : ''}${hours}:${pad(minutes)}:${pad(seconds)}${ms ? `.${pad(ms, 3)}` : ''}`;
    const data = {
      clock,
      negative: total < 0,
      days: Math.floor(hours / 24), hours: hours % 24, minutes, seconds, milliseconds: ms,
      totalSeconds: total / 1000,
      totalMinutes: Number(ratio(total, 60_000)),
      totalHours: Number(ratio(total, 3_600_000)),
    };
    return {
      text: `${clock} (hours:minutes:seconds)\ntotal seconds: ${data.totalSeconds}\ntotal minutes: ${data.totalMinutes}\ntotal hours: ${data.totalHours}`,
      data,
    };
  },
};
