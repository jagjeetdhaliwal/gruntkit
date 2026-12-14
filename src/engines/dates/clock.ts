// Clock arithmetic: 12-hour, 24-hour and military time; hours and minutes to
// decimal hours and back; and a meeting planner that finds when working hours
// overlap across time zones.
import { ToolError, type Engine } from '../../registry.ts';
import { canonicalZone, formatDate, instantFromWall, pad, parseTimeOfDay, wallInZone, weekdayName } from '../convert/time-core.ts';
import { readDay, resolveZone } from './common.ts';

// ----- 12 and 24 hours -----

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty'];
const words = (n: number) => (n < 20 ? ONES[n]! : `${TENS[Math.floor(n / 10)]}${n % 10 ? `-${ONES[n % 10]}` : ''}`);
/** Two digits read the military way: 07 is "zero seven", 45 is "forty-five". */
const pair = (n: number) => (n < 10 ? `zero ${ONES[n]}` : words(n));

/** A time of day from 12- or 24-hour text, as minutes and seconds after midnight. */
export function parseClock(text: string): { hour: number; minute: number; second: number; nextDay: boolean } {
  const value = String(text).trim().toLowerCase().replace(/\s+/g, ' ');
  if (value === 'noon' || value === 'midday') return { hour: 12, minute: 0, second: 0, nextDay: false };
  if (value === 'midnight') return { hour: 0, minute: 0, second: 0, nextDay: false };
  const match = /^(\d{1,2})(?:[:.h ]?(\d{2}))?(?:[:.]?(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?(?:\s*(?:hours|hrs|h))?$/.exec(value);
  if (!match) throw new ToolError(`"${text}" is not a time of day; write it like 19:00, 1900, 7pm or 7:30 am`);
  let hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  const second = Number(match[3] ?? 0);
  const meridiem = match[4]?.[0];
  if (minute > 59 || second > 59) throw new ToolError(`"${text}": minutes and seconds go up to 59`);
  if (meridiem) {
    if (hour < 1 || hour > 12) throw new ToolError(`"${text}": with am or pm the hour must be 1 to 12`);
    hour = (hour % 12) + (meridiem === 'p' ? 12 : 0);
    return { hour, minute, second, nextDay: false };
  }
  if (hour === 24 && minute === 0 && second === 0) return { hour: 0, minute: 0, second: 0, nextDay: true };
  if (hour > 23) throw new ToolError(`"${text}": the hour must be 0 to 23 (or 24:00 for the end of the day)`);
  return { hour, minute, second, nextDay: false };
}

export const militaryTime: Engine = {
  id: 'military-time',
  params: {
    input: { type: 'string', description: 'A time in either form: 19:00, 1900, 1900 hours, 7pm, 7:30 am, noon or midnight.', required: true },
  },
  run({ input }) {
    const { hour, minute, second, nextDay } = parseClock(input);
    const seconds = second ? `:${pad(second)}` : '';
    const h12 = hour % 12 === 0 ? 12 : hour % 12;
    const meridiem = hour < 12 ? 'AM' : 'PM';
    const military = `${pad(hour)}${pad(minute)}${second ? pad(second) : ''}`;
    // Seconds are said after the hours, so the spoken form matches the six-digit figure.
    const spoken = `${minute === 0 ? `${hour === 0 ? 'zero' : pair(hour)} hundred hours` : `${pair(hour)} ${pair(minute)} hours`}${second ? ` and ${words(second)} second${second === 1 ? '' : 's'}` : ''}`;
    const twelve = `${h12}:${pad(minute)}${seconds} ${meridiem}`;
    const note = hour === 0 && minute === 0 && !second ? (nextDay ? '24:00 is the end of a day: 00:00 the next day' : '12:00 AM is midnight, the start of the day') : hour === 12 && minute === 0 && !second ? '12:00 PM is noon' : '';
    const data = { twentyFourHour: `${pad(hour)}:${pad(minute)}${seconds}`, military, spoken, twelveHour: twelve, nextDay };
    return {
      text: [`24-hour: ${data.twentyFourHour}`, `military: ${military} (${spoken})`, `12-hour: ${twelve}`, ...(note ? [note] : [])].join('\n'),
      data,
    };
  },
};

// ----- hours and minutes to decimal -----

const HMS = /^(-)?(\d+):(\d{1,2})(?::(\d{1,2}))?$/;
const UNITS = /^(-)?(?:(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?)?\s*(?:(\d+(?:\.\d+)?)\s*m(?:in(?:utes?|s)?)?)?\s*(?:(\d+(?:\.\d+)?)\s*s(?:ec(?:onds?|s)?)?)?$/i;

/** Seconds as H:MM, or H:MM:SS when there are seconds left over. */
const clockText = (totalSeconds: number) => {
  if (!Number.isSafeInteger(totalSeconds)) throw new ToolError('The time is too large to write as hours and minutes; use at most about 2.5 trillion hours');
  const sign = totalSeconds < 0 ? '-' : '';
  const s = Math.abs(totalSeconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  const rest = s % 60;
  return `${sign}${h}:${pad(m)}${rest ? `:${pad(rest)}` : ''}`;
};

const roundTo = (x: number, dp: number) => Number(`${Math.round(Number(`${Math.abs(x)}e${dp}`))}e-${dp}`) * Math.sign(x || 1);

export const hoursDecimal: Engine = {
  id: 'hours-decimal',
  params: {
    input: { type: 'text', description: 'One time per line: hours and minutes (7:45, 7:45:30 or 7h 45m) become decimal hours; a plain number (7.75) becomes hours and minutes.', required: true },
    decimals: { type: 'number', description: 'Decimal places for decimal hours, 0 to 6.', default: 2 },
  },
  run({ input, decimals }) {
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 6) throw new ToolError('decimals must be a whole number from 0 to 6');
    const lines = String(input).split('\n').map((line) => line.trim()).filter(Boolean);
    if (lines.length === 0) throw new ToolError('input is empty: give a time such as 7:45 or a number such as 7.75');
    if (lines.length > 1000) throw new ToolError('input has more than 1000 lines');
    let total = 0;
    const rows = lines.map((line) => {
      const number = /^-?\d+(?:[.,]\d+)?$/.test(line) ? Number(line.replace(',', '.')) : null;
      let seconds: number;
      let direction: 'to-decimal' | 'to-clock';
      if (number !== null) {
        seconds = Math.round(number * 3600);
        direction = 'to-clock';
      } else {
        const hms = HMS.exec(line);
        const units = hms ? null : UNITS.exec(line);
        if (hms) {
          if (Number(hms[3]) > 59 || Number(hms[4] ?? 0) > 59) throw new ToolError(`"${line}": minutes and seconds go up to 59`);
          seconds = (Number(hms[2]) * 3600 + Number(hms[3]) * 60 + Number(hms[4] ?? 0)) * (hms[1] ? -1 : 1);
        } else if (units && (units[2] || units[3] || units[4])) {
          seconds = Math.round((Number(units[2] ?? 0) * 3600 + Number(units[3] ?? 0) * 60 + Number(units[4] ?? 0)) * (units[1] ? -1 : 1));
        } else throw new ToolError(`"${line}" is not a time; write 7:45, 7h 45m or 7.75`);
        direction = 'to-decimal';
      }
      if (!Number.isSafeInteger(seconds)) throw new ToolError(`"${line.slice(0, 40)}" is too large a time; use at most about 2.5 trillion hours`);
      total += seconds;
      const hours = roundTo(seconds / 3600, decimals);
      return { input: line, direction, hours, clock: clockText(seconds), minutes: seconds / 60 };
    });
    const hoursWord = (n: number) => (Math.abs(n) === 1 ? 'hour' : 'hours');
    const text = rows.map((row) => (row.direction === 'to-decimal' ? `${row.input} = ${row.hours} ${hoursWord(row.hours)}` : `${row.input} ${hoursWord(Number(row.input.replace(',', '.')))} = ${row.clock}`));
    const totalHours = roundTo(total / 3600, decimals);
    if (rows.length > 1) text.push(`total: ${clockText(total)} = ${totalHours} ${hoursWord(totalHours)}`);
    return { text: text.join('\n'), data: { rows, totalHours, totalClock: clockText(total), totalMinutes: total / 60 } };
  },
};

// ----- meeting planner -----

function readZones(text: string): string[] {
  const zones = String(text).split(/[\n,]/).map((zone) => zone.trim()).filter(Boolean).map(canonicalZone);
  if (zones.length < 2) throw new ToolError('zones needs at least two IANA time zones, such as Europe/London and America/New_York');
  if (zones.length > 12) throw new ToolError('zones accepts at most 12 time zones');
  return zones;
}

/** Minutes after midnight: "09:00", "0930", "17", "24:00", or 12-hour "9am" and "5:30 pm" as the time zone converter reads them. */
const readHour = (text: string, label: string) => {
  const match = /^(\d{1,2}):?(\d{2})?$/.exec(String(text).trim());
  if (!match) {
    const twelve = /[ap]\.?\s*m\.?$/i.test(String(text).trim()) ? parseTimeOfDay(String(text)) : undefined;
    if (twelve) return twelve.hour * 60 + twelve.minute;
  }
  if (!match || Number(match[1]) > 24 || Number(match[2] ?? 0) > 59 || (Number(match[1]) === 24 && Number(match[2] ?? 0) > 0)) throw new ToolError(`${label} must be a time such as 09:00, 17:30, 9am or 5:30 pm`);
  return Number(match[1]) * 60 + Number(match[2] ?? 0);
};

export const meetingPlanner: Engine = {
  id: 'meeting-planner',
  params: {
    zones: { type: 'text', description: 'IANA time zones, one per line or comma-separated, such as Europe/London, America/New_York, Asia/Kolkata. The first is the reference.', required: true },
    date: { type: 'string', description: 'The day, YYYY-MM-DD, or "today", in the first zone; daylight saving that day is taken into account.', default: 'today' },
    start: { type: 'string', description: 'Start of working hours in every zone, HH:MM or 9am.', default: '09:00' },
    end: { type: 'string', description: 'End of working hours in every zone, HH:MM or 5pm.', default: '17:00' },
    weekends: { type: 'boolean', description: 'Count Saturday and Sunday as working days.', default: false },
  },
  run({ zones: zoneText, date: dateText, start, end, weekends }) {
    const zones = readZones(zoneText);
    const first = zones[0]!;
    const date = readDay(dateText, 'date', resolveZone(first));
    const from = readHour(start, 'start');
    const to = readHour(end, 'end');
    const hhmm = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
    if (to <= from) throw new ToolError('end must be later than start (working hours that cross midnight are not supported)');
    const STEP = 15;
    const dayStart = instantFromWall({ ...date, hour: 0, minute: 0, second: 0, ms: 0 }, first).ms;
    const dayEnd = instantFromWall({ ...date, hour: 23, minute: 59, second: 0, ms: 0 }, first).ms + 60_000;
    const working = (ms: number, zone: string) => {
      const { wall } = wallInZone(ms, zone);
      const minutes = wall.hour * 60 + wall.minute;
      const weekday = weekdayName(wall);
      return minutes >= from && minutes < to && (weekends || (weekday !== 'Saturday' && weekday !== 'Sunday'));
    };
    const local = (ms: number, zone: string, withDay = false) => {
      const { wall } = wallInZone(ms, zone);
      const base = `${pad(wall.hour)}:${pad(wall.minute)}`;
      return withDay ? `${base} ${weekdayName(wall).slice(0, 3)}` : base;
    };
    // Fifteen-minute slots across the day in the first zone, with who is at work in each.
    const slots: { ms: number; atWork: string[] }[] = [];
    for (let ms = dayStart; ms < dayEnd; ms += STEP * 60_000) slots.push({ ms, atWork: zones.filter((zone) => working(ms, zone)) });
    const best = Math.max(...slots.map((slot) => slot.atWork.length));
    // Runs of slots with the most zones at work, split where the set of zones changes.
    const windows: { from: number; to: number; atWork: string[] }[] = [];
    if (best >= 2) {
      for (const slot of slots) {
        if (slot.atWork.length !== best) continue;
        const last = windows.at(-1);
        if (last && last.to === slot.ms && last.atWork.join() === slot.atWork.join()) last.to = slot.ms + STEP * 60_000;
        else windows.push({ from: slot.ms, to: slot.ms + STEP * 60_000, atWork: slot.atWork });
      }
    }
    const all = best === zones.length;
    const data = {
      date: formatDate(date), zones, workingHours: `${hhmm(from)}-${hhmm(to)}`,
      everyoneOverlaps: all, mostAtWork: best,
      windows: windows.map((window) => ({
        utcStart: new Date(window.from).toISOString(), utcEnd: new Date(window.to).toISOString(), minutes: (window.to - window.from) / 60_000,
        atWork: window.atWork,
        local: Object.fromEntries(zones.map((zone) => [zone, `${local(window.from, zone)}-${local(window.to, zone)}`])),
      })),
      // Hourly steps from local midnight: 23 or 25 of them on a day the clocks change.
      hours: Array.from({ length: Math.round((dayEnd - dayStart) / 3_600_000) }, (_, i) => {
        const ms = dayStart + i * 3_600_000;
        return Object.fromEntries(zones.map((zone) => [zone, `${local(ms, zone, true)}${working(ms, zone) ? ' *' : ''}`]));
      }),
    };
    const day = `${weekdayName(date)} ${data.date}`;
    const head = all ? `Working hours (${hhmm(from)} to ${hhmm(to)}) overlap in all ${zones.length} zones on ${day}:`
      : best < 2 ? `Working hours (${hhmm(from)} to ${hhmm(to)}) do not overlap in any two of these zones on ${day}.`
        : `No time suits all ${zones.length} zones on ${day}; at most ${best} are at work together:`;
    const lines = [head];
    if (!weekends && ['Saturday', 'Sunday'].includes(weekdayName(date))) lines.push('Saturday and Sunday count as days off; turn on weekends to include them.');
    for (const window of windows) {
      lines.push(`${(window.to - window.from) / 60_000} minutes${all ? '' : ` (${window.atWork.join(', ')})`}:`);
      for (const zone of zones) lines.push(`  ${local(window.from, zone, true)} to ${local(window.to, zone)} ${zone}`);
    }
    lines.push('', `hour by hour in ${first} (* = within working hours):`);
    const widths = zones.map((zone) => Math.max(zone.length, 11));
    lines.push(zones.map((zone, i) => zone.padEnd(widths[i]!)).join('  ').trimEnd());
    for (const row of data.hours) lines.push(zones.map((zone, i) => (row[zone] ?? '').padEnd(widths[i]!)).join('  ').trimEnd());
    return { text: lines.join('\n'), data };
  },
};
