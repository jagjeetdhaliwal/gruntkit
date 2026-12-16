// iCalendar (.ics, RFC 5545): reading events into a table or a readable list, and writing events
// from a table or from a form. Times keep the zone the file gives them unless a zone is asked for.
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { assertRealDate } from '../iso-date.ts';
import { canonicalZone, instantFromWall, wallInZone, utcMs, pad, DAY_MS, WEEKDAYS } from '../convert/time-core.ts';
import { readTable, resolveDelimiter, stripBom, writeCsv } from './csv.ts';
import { ianaForWindowsZone } from './windows-zones.ts';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** A date or date-time as written in the file: a floating local time, UTC, or a local time in a named zone. */
export interface IcsTime { date: string; time?: string; utc: boolean; tzid?: string }
export interface IcsEvent {
  kind: 'event' | 'todo';
  uid: string; summary: string; description: string; location: string; status: string; url: string;
  start?: IcsTime; end?: IcsTime; duration?: string; allDay: boolean;
  organizer: string; attendees: string[]; rrule: string; categories: string[]; alarms: number;
  /** When each reminder goes off, in words ("15 minutes before"). */
  reminders: string[];
  /** Occurrences left out of the rule (EXDATE) and added to it (RDATE). */
  exdates: IcsTime[]; rdates: IcsTime[];
  /** For an event that changes one occurrence of a repeating event: which one. */
  recurrenceId?: IcsTime;
}
/** One STANDARD or DAYLIGHT part of a VTIMEZONE: from its onset, clocks run at `offsetTo` seconds from UTC. */
interface Observance { start: number; offsetFrom: number; offsetTo: number; rule?: { month: number; week?: number; weekday?: number; monthDays: number[]; until?: number }; extra: number[] }
export interface IcsCalendar { name: string; method: string; zone: string; events: IcsEvent[]; timezones: Record<string, Observance[]> }

interface Line { name: string; params: Record<string, string>; value: string }

/** Unfold continuation lines and split each into name, parameters and value. */
function contentLines(source: string): Line[] {
  const unfolded = stripBom(source).replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '');
  const lines: Line[] = [];
  for (const raw of unfolded.split('\n')) {
    if (!raw.trim()) continue;
    // The value starts at the first colon outside a quoted parameter value.
    let colon = -1;
    for (let i = 0, quoted = false; i < raw.length; i++) {
      if (raw[i] === '"') quoted = !quoted;
      else if (raw[i] === ':' && !quoted) { colon = i; break; }
    }
    if (colon < 0) continue;
    const [name, ...paramParts] = raw.slice(0, colon).match(/(?:[^;"]|"[^"]*")+/g) ?? [''];
    const params: Record<string, string> = {};
    for (const part of paramParts) {
      const eq = part.indexOf('=');
      if (eq > 0) params[part.slice(0, eq).toUpperCase()] = part.slice(eq + 1).replace(/^"|"$/g, '');
    }
    lines.push({ name: name!.toUpperCase(), params, value: raw.slice(colon + 1) });
  }
  return lines;
}

const unescapeText = (value: string) => value.replace(/\\([\\;,nN])/g, (_, ch: string) => (ch === 'n' || ch === 'N' ? '\n' : ch));

function readTime(line: Line): IcsTime | undefined {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(line.value.trim());
  if (!match) return undefined;
  const date = `${match[1]}-${match[2]}-${match[3]}`;
  if (!match[4]) return { date, utc: false };
  return { date, time: `${match[4]}:${match[5]}:${match[6] ?? '00'}`, utc: !!match[7], ...(line.params.TZID && !match[7] ? { tzid: line.params.TZID } : {}) };
}

const person = (line: Line) => {
  const email = line.value.replace(/^mailto:/i, '').trim();
  const name = line.params.CN?.trim();
  return name && name !== email ? `${name} <${email}>` : email;
};

export function parseIcs(source: string): IcsCalendar {
  const lines = contentLines(source);
  if (!lines.some((line) => line.name === 'BEGIN' && line.value.trim().toUpperCase() === 'VCALENDAR')) throw new ToolError('This is not an iCalendar file: it has no BEGIN:VCALENDAR line');
  const calendar: IcsCalendar = { name: '', method: '', zone: '', events: [], timezones: {} };
  const stack: string[] = [];
  let event: IcsEvent | undefined;
  let tzid = '';
  let observance: Partial<Observance> & { rrule?: string } = {};
  for (const line of lines) {
    const value = line.value;
    const inside = stack.at(-1);
    if (inside === 'VTIMEZONE' && line.name === 'TZID') { tzid = value.trim(); continue; }
    if ((inside === 'STANDARD' || inside === 'DAYLIGHT') && stack.at(-2) === 'VTIMEZONE') {
      if (line.name === 'END') {
        stack.pop();
        const o = observance;
        if (tzid && o.start !== undefined && o.offsetFrom !== undefined && o.offsetTo !== undefined) {
          (calendar.timezones[tzid] ??= []).push({ start: o.start, offsetFrom: o.offsetFrom, offsetTo: o.offsetTo, extra: o.extra ?? [], ...(o.rrule ? { rule: yearlyRule(o.rrule) } : {}) });
        }
        observance = {};
      } else if (line.name === 'DTSTART') { const t = readTime(line); if (t) observance.start = utcMs(wallOf(t)); }
      else if (line.name === 'TZOFFSETFROM') observance.offsetFrom = utcOffset(value);
      else if (line.name === 'TZOFFSETTO') observance.offsetTo = utcOffset(value);
      else if (line.name === 'RRULE') observance.rrule = value.trim();
      else if (line.name === 'RDATE') for (const v of value.split(',')) { const t = readTime({ ...line, value: v }); if (t) (observance.extra ??= []).push(utcMs(wallOf(t))); }
      continue;
    }
    if (line.name === 'BEGIN') {
      const what = value.trim().toUpperCase();
      stack.push(what);
      if (what === 'VTIMEZONE') tzid = '';
      if (what === 'STANDARD' || what === 'DAYLIGHT') observance = {};
      if ((what === 'VEVENT' || what === 'VTODO') && !event) {
        event = { kind: what === 'VTODO' ? 'todo' : 'event', uid: '', summary: '', description: '', location: '', status: '', url: '', allDay: false, organizer: '', attendees: [], rrule: '', categories: [], alarms: 0, reminders: [], exdates: [], rdates: [] };
      } else if (what === 'VALARM' && event) event.alarms++;
      continue;
    }
    if (line.name === 'END') {
      const what = stack.pop();
      if ((what === 'VEVENT' || what === 'VTODO') && event && !stack.includes('VEVENT') && !stack.includes('VTODO')) { calendar.events.push(event); event = undefined; }
      continue;
    }
    if (inside === 'VCALENDAR') {
      if (line.name === 'X-WR-CALNAME') calendar.name = unescapeText(value);
      else if (line.name === 'METHOD') calendar.method = value.trim().toUpperCase();
      else if (line.name === 'X-WR-TIMEZONE') calendar.zone = value.trim();
      continue;
    }
    if (event && inside === 'VALARM' && line.name === 'TRIGGER') { event.reminders.push(describeTrigger(line)); continue; }
    if (!event || (inside !== 'VEVENT' && inside !== 'VTODO')) continue;
    switch (line.name) {
      case 'UID': event.uid = value.trim(); break;
      case 'SUMMARY': event.summary = unescapeText(value); break;
      case 'DESCRIPTION': event.description = unescapeText(value); break;
      case 'LOCATION': event.location = unescapeText(value); break;
      case 'STATUS': event.status = value.trim().toUpperCase(); break;
      case 'URL': event.url = value.trim(); break;
      case 'DTSTART': event.start = readTime(line); event.allDay = !!event.start && !event.start.time; break;
      case 'DTEND': case 'DUE': event.end = readTime(line); break;
      case 'DURATION': event.duration = value.trim(); break;
      case 'ORGANIZER': event.organizer = person(line); break;
      case 'ATTENDEE': event.attendees.push(person(line)); break;
      case 'RRULE': event.rrule = value.trim(); break;
      case 'EXDATE': case 'RDATE': for (const v of value.split(',')) { const t = readTime({ ...line, value: v }); if (t) (line.name === 'EXDATE' ? event.exdates : event.rdates).push(t); } break;
      case 'RECURRENCE-ID': event.recurrenceId = readTime(line); break;
      case 'CATEGORIES': event.categories.push(...value.split(/(?<!\\),/).map((c) => unescapeText(c).trim()).filter(Boolean)); break;
    }
  }
  return calendar;
}

// ---------------------------------------------------------------- times

const wallOf = (t: IcsTime) => {
  const [y, m, d] = t.date.split('-').map(Number) as [number, number, number];
  const [hh, mm, ss] = (t.time ?? '00:00:00').split(':').map(Number) as [number, number, number];
  return { year: y, month: m, day: d, hour: hh, minute: mm, second: ss, ms: 0 };
};
const fromWall = (ms: number, extra: Partial<IcsTime>): IcsTime => {
  const d = new Date(ms);
  return { date: `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`, utc: false, ...extra };
};

/** A UTC offset as VTIMEZONE writes it (+0100, -0530, +013045), in seconds. */
function utcOffset(text: string): number | undefined {
  const m = /^([+-])(\d{2})(\d{2})(\d{2})?$/.exec(text.trim());
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4] ?? 0)) : undefined;
}

const WEEKDAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/** The yearly rule of a VTIMEZONE observance (FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU and the older BYMONTHDAY form). */
function yearlyRule(rrule: string): Observance['rule'] {
  const parts = Object.fromEntries(rrule.split(';').map((p) => p.split('=') as [string, string]).map(([k, v]) => [k.toUpperCase(), (v ?? '').toUpperCase()]));
  const month = Number(parts.BYMONTH);
  if (parts.FREQ !== 'YEARLY' || !(month >= 1 && month <= 12)) return undefined;
  const day = /^([+-]?\d)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(parts.BYDAY ?? '');
  const until = parts.UNTIL ? readTime({ name: 'UNTIL', params: {}, value: parts.UNTIL }) : undefined;
  return {
    month,
    ...(day ? { weekday: WEEKDAY_CODES.indexOf(day[2]!), ...(day[1] ? { week: Number(day[1]) } : {}) } : {}),
    monthDays: (parts.BYMONTHDAY ?? '').split(',').filter(Boolean).map(Number),
    ...(until ? { until: utcMs(wallOf(until)) } : {}),
  };
}

/** Local onset (as a wall-clock ms) of an observance's yearly rule in `year`. */
function onsetIn(rule: NonNullable<Observance['rule']>, year: number, timeOfDay: number): number | undefined {
  const days = new Date(Date.UTC(year, rule.month, 0)).getUTCDate();
  const weekdayOf = (d: number) => new Date(Date.UTC(year, rule.month - 1, d)).getUTCDay();
  let day: number | undefined;
  if (rule.weekday !== undefined && rule.week) {
    if (rule.week > 0) {
      day = 1 + ((rule.weekday - weekdayOf(1) + 7) % 7) + (rule.week - 1) * 7;
      if (rule.week === 5 && day > days) day -= 7; // "fifth" Sunday written for the last one
    }
    else day = days - ((weekdayOf(days) - rule.weekday + 7) % 7) + (rule.week + 1) * 7;
  } else if (rule.weekday !== undefined) day = rule.monthDays.find((d) => weekdayOf(d) === rule.weekday) ?? (rule.monthDays.length ? undefined : 1 + ((rule.weekday - weekdayOf(1) + 7) % 7));
  else day = rule.monthDays[0];
  if (day === undefined || day < 1 || day > days) return undefined;
  return Date.UTC(year, rule.month - 1, day) + timeOfDay;
}

/** Offset (seconds) a VTIMEZONE gives at an instant. */
function offsetAt(observances: Observance[], ms: number): number {
  const year = new Date(ms).getUTCFullYear();
  let best: { at: number; offset: number } | undefined;
  let earliest: { at: number; offset: number } | undefined;
  for (const o of observances) {
    const onsets = [o.start, ...o.extra];
    if (o.rule) {
      const timeOfDay = ((o.start % DAY_MS) + DAY_MS) % DAY_MS;
      for (const y of [year - 1, year, year + 1]) {
        const local = onsetIn(o.rule, y, timeOfDay);
        if (local !== undefined && local >= o.start && (o.rule.until === undefined || local - o.offsetFrom * 1000 <= o.rule.until)) onsets.push(local);
      }
    }
    for (const local of onsets) {
      const at = local - o.offsetFrom * 1000;
      if (at <= ms && (!best || at > best.at)) best = { at, offset: o.offsetTo };
      if (!earliest || at < earliest.at) earliest = { at, offset: o.offsetFrom };
    }
  }
  return (best ?? earliest)!.offset;
}

/** The instant a wall-clock time in a VTIMEZONE stands for (the earlier one when it happens twice; a skipped time uses the offset before the change). */
function instantInVtimezone(observances: Observance[], wall: number): number {
  const offsets = [...new Set(observances.flatMap((o) => [o.offsetFrom, o.offsetTo]))];
  const matches = offsets.map((off) => wall - off * 1000).filter((at) => offsetAt(observances, at) * 1000 === wall - at).sort((a, b) => a - b);
  if (matches.length) return matches[0]!;
  return wall - offsetAt(observances, wall - Math.max(...offsets) * 1000) * 1000;
}

/**
 * The instant a time stands for, or undefined for a floating time or a zone nothing defines. A TZID is
 * read as an IANA zone, then from the calendar's own VTIMEZONE, then as a Windows zone ID (Outlook).
 */
function instantOf(t: IcsTime, timezones: IcsCalendar['timezones']): number | undefined {
  if (!t.time) return undefined;
  if (t.utc) return utcMs(wallOf(t));
  if (!t.tzid) return undefined;
  const id = t.tzid.replace(/^\//, '');
  try { return instantFromWall(wallOf(t), id).ms; } catch { /* not an IANA zone (or a skipped time): try the others */ }
  const defined = timezones[t.tzid];
  if (defined?.length) return instantInVtimezone(defined, utcMs(wallOf(t)));
  const windows = ianaForWindowsZone(id);
  if (windows) {
    try { return instantFromWall(wallOf(t), windows).ms; } catch { return undefined; }
  }
  return undefined;
}

/** A time moved into `zone`; dates, floating times and zones nothing defines are left as they are. */
function inZone(t: IcsTime, zone: string, timezones: IcsCalendar['timezones']): IcsTime {
  if (!zone || !t.time || (!t.utc && !t.tzid)) return t;
  const ms = instantOf(t, timezones);
  if (ms === undefined) return t;
  if (zone.toUpperCase() === 'UTC') return { ...fromWall(ms, {}), utc: true };
  return fromWall(utcMs(wallInZone(ms, zone).wall), { tzid: zone });
}

/** Add an RFC 5545 duration (P1DT2H, PT30M, P1W) to a time, on the wall clock. */
function addDuration(t: IcsTime, duration: string): IcsTime | undefined {
  const match = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(duration);
  if (!match) return undefined;
  const sign = match[1] === '-' ? -1 : 1;
  const seconds = sign * ((Number(match[2] ?? 0) * 7 + Number(match[3] ?? 0)) * 86400 + Number(match[4] ?? 0) * 3600 + Number(match[5] ?? 0) * 60 + Number(match[6] ?? 0));
  const ms = utcMs(wallOf(t)) + seconds * 1000;
  const next = fromWall(ms, { utc: t.utc, ...(t.tzid ? { tzid: t.tzid } : {}) });
  return t.time ? next : { date: next.date, utc: false };
}

const dayBefore = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
const dayAfter = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);

/** Start and end of an event as shown: in `zone` when given, with an all-day event's end as its last day. */
function span(event: IcsEvent, zone: string, timezones: IcsCalendar['timezones']): { start?: IcsTime; end?: IcsTime } {
  if (!event.start) return {};
  let end = event.end ?? (event.duration ? addDuration(event.start, event.duration) : undefined);
  if (event.allDay) {
    // DTEND of an all-day event is the day after it ends.
    const last = end && !end.time && end.date > event.start.date ? dayBefore(end.date) : event.start.date;
    return { start: event.start, end: { date: last, utc: false } };
  }
  end ??= event.start;
  return { start: inZone(event.start, zone, timezones), end: inZone(end, zone, timezones) };
}

const zoneLabel = (t: IcsTime | undefined) => (!t?.time ? '' : t.utc ? 'UTC' : t.tzid ?? '');

// ---------------------------------------------------------------- recurrence and reminders in words

/** A VALARM TRIGGER in words: -PT15M is "15 minutes before", PT0S "at the start". */
function describeTrigger(line: Line): string {
  const value = line.value.trim();
  if (line.params.VALUE === 'DATE-TIME') {
    const t = readTime(line);
    return t ? `at ${t.date} ${shortTime(t.time)}${t.utc ? ' UTC' : ''}` : value;
  }
  const match = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value);
  if (!match) return value;
  const edge = line.params.RELATED === 'END' ? 'the end' : 'the start';
  const parts = ([[2, 'week'], [3, 'day'], [4, 'hour'], [5, 'minute'], [6, 'second']] as const)
    .filter(([i]) => Number(match[i] ?? 0) > 0).map(([i, unit]) => plural(Number(match[i]), unit));
  if (parts.length === 0) return `at ${edge}`;
  const amount = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]!;
  return `${amount} ${match[1] === '-' ? 'before' : 'after'}${edge === 'the end' ? ' the end' : ''}`;
}

const DAY_CODES: Record<string, string> = { MO: 'Monday', TU: 'Tuesday', WE: 'Wednesday', TH: 'Thursday', FR: 'Friday', SA: 'Saturday', SU: 'Sunday' };

export function describeRule(rule: string): string {
  if (!rule) return '';
  const parts = Object.fromEntries(rule.split(';').map((p) => p.split('=') as [string, string]).map(([k, v]) => [k.toUpperCase(), v ?? '']));
  const unit: Record<string, string> = { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year', HOURLY: 'hour', MINUTELY: 'minute', SECONDLY: 'second' };
  const freq = unit[parts.FREQ ?? ''];
  if (!freq) return rule;
  const every = Number(parts.INTERVAL ?? 1);
  let text = every > 1 ? `every ${every} ${freq}s` : `every ${freq}`;
  if (parts.BYDAY) {
    const days = parts.BYDAY.split(',').map((code) => {
      const m = /^([+-]?\d+)?([A-Z]{2})$/.exec(code);
      if (!m) return code;
      const name = DAY_CODES[m[2]!] ?? m[2]!;
      if (!m[1]) return name;
      const n = Number(m[1]);
      const nth = n === -1 ? 'last' : n === 1 ? 'first' : n === 2 ? 'second' : n === 3 ? 'third' : n === 4 ? 'fourth' : `${n}th`;
      return `the ${nth} ${name}`;
    });
    text += ` on ${days.length > 1 ? `${days.slice(0, -1).join(', ')} and ${days.at(-1)}` : days[0]}`;
  }
  if (parts.BYMONTHDAY) text += ` on day ${parts.BYMONTHDAY.replace(/,/g, ', ')}`;
  if (parts.BYMONTH) text += ` in ${parts.BYMONTH.split(',').map((m) => MONTHS[Number(m) - 1] ?? m).join(', ')}`;
  if (parts.COUNT) text += `, ${plural(Number(parts.COUNT), 'time')}`;
  if (parts.UNTIL) {
    const m = /^(\d{4})(\d{2})(\d{2})/.exec(parts.UNTIL);
    if (m) text += `, until ${m[1]}-${m[2]}-${m[3]}`;
  }
  return text;
}

/**
 * A repeating event's rule in words with its exceptions: dates left out (EXDATE, or an occurrence cancelled on its
 * own), occurrences changed on their own (RECURRENCE-ID) and extra dates (RDATE), each written with `dateText`.
 */
function repeatText(e: IcsEvent, all: IcsEvent[], dateText: (date: string) => string): string {
  if (!e.rrule) return '';
  const overrides = all.filter((o) => o !== e && o.recurrenceId && o.uid && o.uid === e.uid);
  const dates = (times: (IcsTime | undefined)[]) => [...new Set(times.filter((t): t is IcsTime => !!t).map((t) => t.date))].sort().map(dateText).join(', ');
  const cancelled = overrides.filter((o) => o.status === 'CANCELLED');
  const except = dates([...e.exdates, ...cancelled.map((o) => o.recurrenceId)]);
  const changed = dates(overrides.filter((o) => o.status !== 'CANCELLED').map((o) => o.recurrenceId));
  const also = dates(e.rdates);
  return [describeRule(e.rrule), except ? `except ${except}` : '', changed ? `changed on ${changed}` : '', also ? `also ${also}` : ''].filter(Boolean).join('; ');
}

// ---------------------------------------------------------------- ICS to CSV

const LAYOUTS = ['simple', 'google', 'outlook'] as const;

/** 2025-03-14 as 03/14/2025, and 14:30:00 as 2:30 PM, as Google Calendar and Outlook imports expect. */
const usDate = (date: string) => { const [y, m, d] = date.split('-'); return `${m}/${d}/${y}`; };
const usTime = (time: string | undefined) => {
  if (!time) return '';
  const [h, m] = time.split(':').map(Number) as [number, number];
  return `${h % 12 || 12}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`;
};
const shortTime = (time: string | undefined) => (time ? (time.endsWith(':00') ? time.slice(0, 5) : time) : '');

export const icsToCsv: Engine = {
  id: 'ics-to-csv',
  params: {
    input: { type: 'text', required: true, description: 'The iCalendar (.ics) text: an exported calendar or a single invitation.' },
    layout: { type: 'enum', values: LAYOUTS, default: 'simple', description: 'simple: every field, with ISO dates and 24-hour times. google and outlook: the columns and US date style their CSV import expects.' },
    timezone: { type: 'string', default: '', description: 'IANA zone (such as Europe/London) or UTC to show every timed event in; empty keeps the times as the file gives them, with their zone in a column.' },
    delimiter: { type: 'string', default: ',', description: 'Field separator, one character (use \\t for tab).' },
  },
  run({ input, layout, timezone, delimiter }) {
    const sep = resolveDelimiter(delimiter);
    const zone = String(timezone).trim() ? (String(timezone).trim().toUpperCase() === 'UTC' ? 'UTC' : canonicalZone(String(timezone))) : '';
    const calendar = parseIcs(String(input));
    const events = calendar.events.filter((e) => e.kind === 'event');
    if (events.length === 0) throw new ToolError('The calendar holds no events');
    let rows: string[][];
    if (layout === 'simple') {
      rows = [['Summary', 'Start Date', 'Start Time', 'End Date', 'End Time', 'All Day', 'Time Zone', 'Location', 'Description', 'Organizer', 'Attendees', 'Status', 'Repeats', 'Categories', 'URL', 'UID']];
      for (const e of events) {
        const { start, end } = span(e, zone, calendar.timezones);
        rows.push([e.summary, start?.date ?? '', shortTime(start?.time), end?.date ?? '', shortTime(end?.time), e.allDay ? 'TRUE' : 'FALSE', zoneLabel(start), e.location, e.description, e.organizer, e.attendees.join('; '), e.status, repeatText(e, events, (d) => d), e.categories.join(', '), e.url, e.uid]);
      }
    } else {
      const google = layout === 'google';
      rows = [google ? ['Subject', 'Start Date', 'Start Time', 'End Date', 'End Time', 'All Day Event', 'Description', 'Location', 'Private'] : ['Subject', 'Start Date', 'Start Time', 'End Date', 'End Time', 'All day event', 'Description', 'Location']];
      for (const e of events) {
        const { start, end } = span(e, zone, calendar.timezones);
        const row = [e.summary, start ? usDate(start.date) : '', usTime(start?.time), end ? usDate(end.date) : '', usTime(end?.time), e.allDay ? 'True' : 'False', e.description, e.location];
        rows.push(google ? [...row, 'False'] : row);
      }
    }
    const repeating = events.filter((e) => e.rrule).length;
    // Neither import can hold a repeat, so say plainly that only the first meeting goes in.
    const note = !repeating ? '' : layout === 'simple'
      ? `${repeating === 1 ? '1 repeating event is' : `${repeating} repeating events are`} listed once, at the first occurrence; the Repeats column describes the rule and its exceptions.`
      : `${repeating === 1 ? '1 repeating event was' : `${repeating} repeating events were`} written as the first occurrence only: ${layout === 'google' ? 'Google' : 'Outlook'} CSV import cannot hold repeats, so import the .ics file itself to keep every occurrence.`;
    return {
      text: writeCsv(rows, sep),
      data: { events: events.length, repeating, calendar: calendar.name, ...(note ? { note } : {}) },
      ...(note ? { note } : {}),
    };
  },
};

// ---------------------------------------------------------------- viewer

const prettyDate = (date: string) => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const weekday = WEEKDAYS[(new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7]!;
  return `${weekday.slice(0, 3)} ${d} ${MONTHS[m - 1]!.slice(0, 3)} ${y}`;
};

export const icsViewer: Engine = {
  id: 'ics-viewer',
  params: {
    input: { type: 'text', required: true, description: 'The iCalendar (.ics) text: an invitation or an exported calendar.' },
    timezone: { type: 'string', default: '', description: 'IANA zone (such as America/New_York) or UTC to show times in; empty shows them as the file gives them.' },
  },
  run({ input, timezone }) {
    const zone = String(timezone).trim() ? (String(timezone).trim().toUpperCase() === 'UTC' ? 'UTC' : canonicalZone(String(timezone))) : '';
    const calendar = parseIcs(String(input));
    if (calendar.events.length === 0) throw new ToolError('The calendar holds no events or tasks');
    const head = [
      calendar.name ? `Calendar: ${calendar.name}` : '',
      calendar.method === 'REQUEST' ? 'An invitation (METHOD:REQUEST)' : calendar.method === 'CANCEL' ? 'A cancellation (METHOD:CANCEL)' : calendar.method === 'REPLY' ? 'A reply to an invitation (METHOD:REPLY)' : '',
      `${plural(calendar.events.filter((e) => e.kind === 'event').length, 'event')}${calendar.events.some((e) => e.kind === 'todo') ? `, ${plural(calendar.events.filter((e) => e.kind === 'todo').length, 'task')}` : ''}`,
    ].filter(Boolean);
    const blocks = calendar.events.map((e) => {
      const { start, end } = span(e, zone, calendar.timezones);
      let when = '';
      if (start) {
        if (e.allDay) when = end && end.date !== start.date ? `${prettyDate(start.date)} to ${prettyDate(end.date)}, all day` : `${prettyDate(start.date)}, all day`;
        else {
          const z = zoneLabel(start);
          const endPart = end ? (end.date === start.date ? shortTime(end.time) : `${prettyDate(end.date)} ${shortTime(end.time)}`) : '';
          when = `${prettyDate(start.date)} ${shortTime(start.time)}${endPart ? `–${endPart}` : ''}${z ? ` (${z})` : ' (local time)'}`;
        }
      }
      const lines = [`${e.kind === 'todo' ? 'Task: ' : ''}${e.summary || '(no title)'}`,
        when ? `  When: ${when}` : '',
        e.rrule ? `  Repeats: ${repeatText(e, calendar.events, prettyDate)}` : '',
        e.recurrenceId ? `  ${e.status === 'CANCELLED' ? 'Cancels' : 'Changes'} the ${prettyDate(e.recurrenceId.date)} occurrence of a repeating event` : '',
        e.location ? `  Where: ${e.location.replace(/\n/g, ', ')}` : '',
        e.organizer ? `  Organiser: ${e.organizer}` : '',
        e.attendees.length ? `  Attendees: ${e.attendees.join('; ')}` : '',
        e.status ? `  Status: ${e.status.toLowerCase()}` : '',
        e.alarms ? `  ${e.alarms === 1 ? 'Reminder' : 'Reminders'}: ${e.reminders.length === e.alarms ? e.reminders.join(', ') : e.alarms}` : '',
        e.url ? `  Link: ${e.url}` : '',
        e.description ? `  Notes: ${e.description.replace(/\n/g, '\n         ')}` : ''];
      return lines.filter(Boolean).join('\n');
    });
    return {
      text: [...head, '', blocks.join('\n\n')].join('\n'),
      data: { calendar: calendar.name, method: calendar.method, events: calendar.events.map((e) => ({ ...span(e, zone, calendar.timezones), summary: e.summary, kind: e.kind, allDay: e.allDay, location: e.location, rrule: e.rrule, uid: e.uid })) },
    };
  },
};

// ---------------------------------------------------------------- writing

// Every kind of line break becomes \n, so no text can start a property line of its own.
const escapeText = (text: string) => text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|[\r\n\v\f\u0085\u2028\u2029]/g, '\\n').replace(/[\u0000-\u0008\u000e-\u001f\u007f]/g, '');

/** A value written unescaped (a link or address): refuse whitespace and control characters, which could start a new property line. */
function plainValue(value: string, what: string): string {
  if (/[\s\u0000-\u001f\u007f\u0085\u2028\u2029]/.test(value)) throw new ToolError(`The ${what} ("${value.slice(0, 40).replace(/[\s\u0000-\u001f]/g, ' ')}") contains a space, line break or control character; give a single link`);
  return value;
}

/** Fold a content line at 75 octets without splitting a UTF-8 character (RFC 5545 section 3.1). */
function fold(line: string): string {
  const out: string[] = [];
  let current = '';
  let size = 0;
  for (const ch of line) {
    const bytes = new TextEncoder().encode(ch).length;
    if (size + bytes > (out.length ? 74 : 75)) { out.push(current); current = ''; size = 0; }
    current += ch;
    size += bytes;
  }
  out.push(current);
  return out.join('\r\n ');
}

const stampOf = (iso: string): string => {
  if (iso) assertRealDate(iso, '"stamp"');
  const ms = iso ? Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`) : Date.now();
  if (Number.isNaN(ms)) throw new ToolError(`"stamp" is not a date and time: ${iso}`);
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
};

interface NewEvent { summary: string; start: IcsTime; end: IcsTime; allDay: boolean; location?: string; description?: string; url?: string; organizer?: string; uid: string; rrule?: string; alarm?: number }

const icsDate = (t: IcsTime, allDay: boolean) => (allDay ? `;VALUE=DATE:${t.date.replace(/-/g, '')}` : `${t.tzid ? `;TZID=${t.tzid}` : ''}:${t.date.replace(/-/g, '')}T${(t.time ?? '00:00:00').replace(/:/g, '')}${t.utc ? 'Z' : ''}`);

const offsetText = (seconds: number) => `${seconds < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(seconds) / 3600))}${pad(Math.floor(Math.abs(seconds) / 60) % 60)}`;
const localStamp = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, '');

/**
 * A VTIMEZONE for an IANA zone, from the runtime's own zone data: every change of offset between a
 * year before `from` and `years` years after it, each listed as a date (RDATE), so no rule is guessed.
 */
export function vtimezone(zone: string, from: number, years: number): string[] {
  const offsetAt = (ms: number) => wallInZone(ms, zone).offsetSeconds;
  const end = from + years * 366 * DAY_MS;
  let at = from - 366 * DAY_MS;
  let previous = offsetAt(at);
  const changes: { ms: number; from: number; to: number }[] = [];
  for (at += DAY_MS; at <= end; at += DAY_MS) {
    const now = offsetAt(at);
    if (now === previous) continue;
    // Narrow the change down to the minute.
    let lo = at - DAY_MS, hi = at;
    while (hi - lo > 60_000) {
      const mid = lo + Math.max(60_000, Math.floor((hi - lo) / 120_000) * 60_000);
      if (offsetAt(mid) === previous) lo = mid; else hi = mid;
    }
    changes.push({ ms: hi, from: previous, to: now });
    previous = now;
  }
  const lines = ['BEGIN:VTIMEZONE', `TZID:${zone}`];
  if (changes.length === 0) {
    lines.push('BEGIN:STANDARD', 'DTSTART:19700101T000000', `TZOFFSETFROM:${offsetText(previous)}`, `TZOFFSETTO:${offsetText(previous)}`, 'END:STANDARD');
  } else {
    const groups = new Map<string, typeof changes>();
    for (const change of changes) {
      const key = `${change.to > change.from ? 'DAYLIGHT' : 'STANDARD'} ${change.from} ${change.to}`;
      const list = groups.get(key);
      if (list) list.push(change); else groups.set(key, [change]);
    }
    for (const [key, list] of groups) {
      const kind = key.split(' ')[0]!;
      // DTSTART and RDATE are the local times just before each change, in the offset then in force.
      const local = list.map((c) => localStamp(c.ms + c.from * 1000));
      lines.push(`BEGIN:${kind}`, `DTSTART:${local[0]}`, `TZOFFSETFROM:${offsetText(list[0]!.from)}`, `TZOFFSETTO:${offsetText(list[0]!.to)}`);
      if (local.length > 1) lines.push(`RDATE:${local.slice(1).join(',')}`);
      lines.push(`END:${kind}`);
    }
  }
  lines.push('END:VTIMEZONE');
  return lines;
}

export function writeIcs(events: NewEvent[], stamp: string, name = '', zones: string[] = []): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Gruntkit//Calendar//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  if (name) lines.push(`X-WR-CALNAME:${escapeText(name)}`);
  lines.push(...zones);
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.uid}`, `DTSTAMP:${stamp}`, `DTSTART${icsDate(e.start, e.allDay)}`, `DTEND${icsDate(e.end, e.allDay)}`, `SUMMARY:${escapeText(e.summary)}`);
    if (e.location) lines.push(`LOCATION:${escapeText(e.location)}`);
    if (e.description) lines.push(`DESCRIPTION:${escapeText(e.description)}`);
    if (e.url) lines.push(`URL:${plainValue(e.url, 'event link')}`);
    if (e.organizer) lines.push(`ORGANIZER:mailto:${plainValue(e.organizer, 'organiser address')}`);
    if (e.rrule) lines.push(`RRULE:${e.rrule}`);
    if (e.alarm !== undefined) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeText(e.summary)}`, `TRIGGER:-PT${e.alarm}M`, 'END:VALARM');
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

/** A short stable id for an event, from its fields. */
function uidFor(...parts: string[]): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (const ch of parts.join('\u0000')) {
    const c = ch.codePointAt(0)!;
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}@gruntkit`;
}

/** A local wall time in `zone` written as UTC; with no zone it stays a floating local time. */
function placed(date: string, time: string, zone: string): IcsTime {
  if (!zone) return { date, time, utc: false };
  const wall = wallOf({ date, time, utc: false });
  const ms = zone === 'UTC' ? utcMs(wall) : instantFromWall(wall, zone).ms;
  return { ...fromWall(ms, {}), utc: true };
}

type DateOrder = 'ymd' | 'mdy' | 'dmy';

/** A date as YYYY-MM-DD. With order 'ymd' only that form is read (the event form has no date-order setting). */
function parseDateText(text: string, order: DateOrder, label: string): string {
  const t = text.trim();
  let y: number, m: number, d: number;
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t);
  const other = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(t);
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (order === 'ymd') throw new ToolError(`${label}: "${text}" is not in the form this needs; write it as YYYY-MM-DD HH:MM, for example 2025-03-14 10:00 (or just 2025-03-14 for an all-day event)`);
  else if (other) {
    const year = Number(other[3]) + (other[3]!.length === 2 ? 2000 : 0);
    [y, m, d] = order === 'dmy' ? [year, Number(other[2]), Number(other[1])] : [year, Number(other[1]), Number(other[2])];
  } else throw new ToolError(`${label}: "${text}" is not a date (use YYYY-MM-DD, or set dateFormat)`);
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) throw new ToolError(`${label}: "${text}" is not a real date`);
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}

function parseTimeText(text: string, label: string): string {
  const match = /^(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?\s*([ap]\.?m\.?)?$/i.exec(text.trim());
  if (!match || (!match[2] && !match[4])) throw new ToolError(`${label}: "${text}" is not a time (use HH:MM or h:mm AM)`);
  let h = Number(match[1]);
  const m = Number(match[2] ?? 0), s = Number(match[3] ?? 0);
  if (match[4]) {
    if (h < 1 || h > 12) throw new ToolError(`${label}: "${text}" is not a time`);
    h = (h % 12) + (/^p/i.test(match[4]) ? 12 : 0);
  }
  if (h > 23 || m > 59 || s > 59) throw new ToolError(`${label}: "${text}" is not a time`);
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

/** Split "2025-03-14 09:30" (or with a T) into a date and a time. */
function splitDateTime(text: string): [string, string] {
  const match = /^(.+?)(?:[T ]+(\d{1,2}:\d{2}(?::\d{2})?\s*(?:[ap]\.?m\.?)?))$/i.exec(text.trim());
  return match ? [match[1]!, match[2]!] : [text, ''];
}

function addMinutes(date: string, time: string, minutes: number): { date: string; time: string } {
  const ms = Date.parse(`${date}T${time}Z`) + minutes * 60_000;
  const iso = new Date(ms).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 19) };
}

const fileName = (title: string, fallback: string) => `${title.replace(/[\u0000-\u001f<>:"/\\|?*]+/g, '_').trim().slice(0, 60).trim() || fallback}.ics`;

export const csvToIcs: Engine = {
  id: 'csv-to-ics',
  outputsFiles: true,
  params: {
    input: { type: 'text', required: true, description: 'CSV of events with a header row. Recognised headings: Subject (or Title, Summary, Event), Start Date, Start Time, End Date, End Time, All Day, Description, Location, URL; a Start or End column may hold a date and time together.' },
    delimiter: { type: 'string', default: ',', description: 'Field separator, one character (use \\t for tab).' },
    dateFormat: { type: 'enum', values: ['auto', 'mdy', 'dmy'], default: 'auto', description: 'How to read dates written with slashes: auto takes YYYY-MM-DD as it is and works out the order of 03/14/2025 or 14/03/2025 from the dates themselves.', valueLabels: { auto: 'Work it out', mdy: 'Month/day/year (03/14/2025)', dmy: 'Day/month/year (14/03/2025)' } },
    timezone: { type: 'string', default: '', description: 'IANA zone (such as Europe/London) the times are in; they are written as UTC so every calendar places them right. Empty writes floating times, shown at the same clock time wherever the calendar is.' },
    duration: { type: 'number', default: 60, description: 'Length in minutes of a timed event that has no end time.' },
    name: { type: 'string', default: 'events', description: 'Name of the calendar and of the .ics file.' },
    stamp: { type: 'string', default: '', description: 'Creation time written in each event (DTSTAMP), as ISO 8601 UTC; empty uses the current time.' },
  },
  run({ input, delimiter, dateFormat, timezone, duration, name, stamp }) {
    const sep = resolveDelimiter(delimiter);
    const { header, rows } = readTable(String(input), sep);
    const zone = String(timezone).trim() ? (String(timezone).trim().toUpperCase() === 'UTC' ? 'UTC' : canonicalZone(String(timezone))) : '';
    const find = (...names: string[]) => {
      for (const n of names) {
        const at = header.findIndex((h) => h.trim().toLowerCase() === n);
        if (at >= 0) return at;
      }
      return -1;
    };
    const col = {
      title: find('subject', 'title', 'summary', 'event', 'event name', 'event title', 'name'),
      startDate: find('start date', 'date', 'start', 'starts', 'start datetime', 'start date/time', 'begin'),
      startTime: find('start time', 'time'),
      endDate: find('end date', 'end', 'ends', 'end datetime', 'end date/time', 'finish'),
      endTime: find('end time'),
      allDay: find('all day', 'all day event', 'all-day', 'allday', 'all day?'),
      description: find('description', 'notes', 'details', 'note'),
      location: find('location', 'place', 'venue', 'where'),
      url: find('url', 'link'),
    };
    if (col.title < 0) throw new ToolError(`No title column; name one Subject, Title or Summary (columns: ${header.join(', ')})`);
    if (col.startDate < 0) throw new ToolError(`No start column; name one Start Date or Start (columns: ${header.join(', ')})`);
    if (!Number.isInteger(duration) || duration < 1) throw new ToolError('"duration" must be a whole number of minutes, 1 or more');
    // Work out the date order from every slashed date: a first part above 12 means day first.
    let order: DateOrder = dateFormat === 'dmy' ? 'dmy' : 'mdy';
    let slashed = dateFormat !== 'auto';
    if (dateFormat === 'auto') {
      const firsts: number[] = [], seconds: number[] = [];
      for (const row of rows) for (const c of [col.startDate, col.endDate]) {
        if (c < 0) continue;
        const m = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/.exec(row[c]!.trim());
        if (m) { firsts.push(Number(m[1])); seconds.push(Number(m[2])); }
      }
      slashed = firsts.length > 0;
      if (firsts.some((n) => n > 12)) order = 'dmy';
      else if (seconds.some((n) => n > 12)) order = 'mdy';
      else if (firsts.length) throw new ToolError('The dates could be month-first or day-first (such as 03/04/2025); set dateFormat to mdy or dmy');
    }
    const events: NewEvent[] = [];
    let skipped = 0;
    rows.forEach((row, i) => {
      const label = `Row ${i + 2}`;
      const title = row[col.title]!.trim();
      const startRaw = row[col.startDate]!.trim();
      if (!title && !startRaw) { skipped++; return; }
      if (!startRaw) throw new ToolError(`${label}: the start date is empty`);
      const [sd, stFromDate] = splitDateTime(startRaw);
      const startDate = parseDateText(sd, order, label);
      const stRaw = (col.startTime >= 0 ? row[col.startTime]!.trim() : '') || stFromDate;
      const allDayFlag = col.allDay >= 0 && /^(true|yes|y|1|x)$/i.test(row[col.allDay]!.trim());
      const allDay = allDayFlag || !stRaw;
      const [ed, etFromDate] = col.endDate >= 0 && row[col.endDate]!.trim() ? splitDateTime(row[col.endDate]!.trim()) : ['', ''];
      const endDate = ed ? parseDateText(ed, order, label) : startDate;
      const etRaw = (col.endTime >= 0 ? row[col.endTime]!.trim() : '') || etFromDate;
      let start: IcsTime, end: IcsTime;
      if (allDay) {
        if (endDate < startDate) throw new ToolError(`${label}: the end date is before the start date`);
        start = { date: startDate, utc: false };
        end = { date: dayAfter(endDate), utc: false };
      } else {
        const startTime = parseTimeText(stRaw, label);
        const finish = etRaw ? { date: endDate, time: parseTimeText(etRaw, label) } : addMinutes(startDate, startTime, duration);
        if (`${finish.date}T${finish.time}` < `${startDate}T${startTime}`) throw new ToolError(`${label}: the event ends before it starts`);
        start = placed(startDate, startTime, zone);
        // A duration is elapsed time, also across a daylight-saving change.
        end = etRaw || !zone ? placed(finish.date, finish.time, zone) : { ...fromWall(utcMs(wallOf(start)) + duration * 60_000, {}), utc: true };
      }
      const text = (c: number) => (c >= 0 ? row[c]!.trim() : '');
      events.push({ summary: title, start, end, allDay, location: text(col.location), description: row[col.description]?.trim() ?? '', url: text(col.url), uid: uidFor(title, startRaw, String(i)) });
    });
    if (events.length === 0) throw new ToolError('No events: every row is empty');
    const ics = writeIcs(events, stampOf(String(stamp)), String(name));
    const file: FileData = { name: fileName(String(name), 'events'), type: 'text/calendar', bytes: new TextEncoder().encode(ics) };
    return { text: ics, data: { events: events.length, skippedRows: skipped, timezone: zone || 'floating', dateOrder: slashed ? order : 'ymd' }, files: [file] };
  },
};

const REPEATS = ['none', 'daily', 'weekly', 'monthly', 'yearly'] as const;

export const icsEvent: Engine = {
  id: 'ics-event',
  outputsFiles: true,
  params: {
    title: { type: 'string', required: true, description: 'What the event is called.' },
    start: { type: 'string', required: true, description: 'When it starts: "YYYY-MM-DD HH:MM", or just "YYYY-MM-DD" for an all-day event.' },
    end: { type: 'string', default: '', description: 'When it ends, written the same way ("HH:MM" alone means the same day); empty uses "duration", or one day for an all-day event.' },
    duration: { type: 'number', default: 60, description: 'Length in minutes when no end is given.' },
    timezone: { type: 'string', default: '', description: 'IANA zone the times are in, such as Europe/Paris, so every calendar places them right: a single event is written in UTC, a repeating one in this zone with its daylight-saving rules, so it keeps its local time. Empty writes floating times, kept at the same clock time anywhere.' },
    location: { type: 'string', default: '', description: 'Where it happens: an address or a meeting link.' },
    description: { type: 'text', default: '', description: 'Notes shown with the event.' },
    url: { type: 'string', default: '', description: 'A web link for the event.' },
    reminder: { type: 'number', default: -1, description: 'Minutes before the start to show a reminder; -1 adds none.' },
    repeat: { type: 'enum', values: REPEATS, default: 'none', description: 'Repeat the event every day, week, month or year.' },
    count: { type: 'number', default: 0, description: 'With repeat: how many times in all; 0 repeats without end.' },
    stamp: { type: 'string', default: '', description: 'Creation time written in the file (DTSTAMP), as ISO 8601 UTC; empty uses the current time.' },
  },
  run({ title, start, end, duration, timezone, location, description, url, reminder, repeat, count, stamp }) {
    const name = String(title).trim();
    if (!name) throw new ToolError('"title" is empty');
    const zone = String(timezone).trim() ? (String(timezone).trim().toUpperCase() === 'UTC' ? 'UTC' : canonicalZone(String(timezone))) : '';
    const [sd, st] = splitDateTime(String(start));
    const startDate = parseDateText(sd, 'ymd', 'start');
    const allDay = !st;
    let first: IcsTime, last: IcsTime;
    let when: string;
    if (allDay) {
      let endDate = startDate;
      if (String(end).trim()) endDate = parseDateText(splitDateTime(String(end))[0], 'ymd', 'end');
      if (endDate < startDate) throw new ToolError('"end" is before "start"');
      first = { date: startDate, utc: false };
      last = { date: dayAfter(endDate), utc: false };
      when = endDate === startDate ? `${prettyDate(startDate)}, all day` : `${prettyDate(startDate)} to ${prettyDate(endDate)}, all day`;
    } else {
      const startTime = parseTimeText(st, 'start');
      // Work in instants: a time skipped by a daylight-saving change is refused (repeating or not), and a
      // duration is exact elapsed time (RFC 5545 3.3.6), so 30 minutes from 01:30 on the night clocks go
      // back ends at 01:00 by the clock, not at 02:00.
      const zoned = !!zone && zone !== 'UTC';
      const instant = (date: string, time: string) => (zoned ? instantFromWall(wallOf({ date, time, utc: false }), zone).ms : utcMs(wallOf({ date, time, utc: false })));
      const startMs = instant(startDate, startTime);
      let endMs: number;
      const endText = String(end).trim();
      if (endText) {
        const onlyTime = /^\d{1,2}:\d{2}(:\d{2})?\s*([ap]\.?m\.?)?$/i.test(endText);
        const [ed, et] = onlyTime ? [startDate, endText] : splitDateTime(endText);
        endMs = instant(onlyTime ? startDate : parseDateText(ed, 'ymd', 'end'), et ? parseTimeText(et, 'end') : startTime);
      } else {
        if (!Number.isInteger(duration) || duration < 1) throw new ToolError('"duration" must be a whole number of minutes, 1 or more');
        endMs = startMs + duration * 60_000;
      }
      if (endMs <= startMs) throw new ToolError('The event must end after it starts');
      // A repeating event keeps its local time in its zone, so it stays at 19:00 across daylight-saving changes.
      const local = repeat !== 'none' && zoned;
      const wallAt = (ms: number) => fromWall(zoned ? utcMs(wallInZone(ms, zone).wall) : ms, {});
      first = local ? { date: startDate, time: startTime, utc: false, tzid: zone } : zone ? { ...fromWall(startMs, {}), utc: true } : { date: startDate, time: startTime, utc: false };
      last = local ? { ...wallAt(endMs), tzid: zone } : zone ? { ...fromWall(endMs, {}), utc: true } : wallAt(endMs);
      const endWall = wallAt(endMs);
      when = `${prettyDate(startDate)} ${shortTime(startTime)}–${endWall.date === startDate ? '' : `${prettyDate(endWall.date)} `}${shortTime(endWall.time)} (${zone || 'local time wherever the calendar is'})`;
    }
    if (!(Number.isInteger(reminder) && reminder >= -1)) throw new ToolError('"reminder" must be a whole number of minutes, or -1 for none');
    if (!(Number.isInteger(count) && count >= 0)) throw new ToolError('"count" must be a whole number, 0 or more');
    const rrule = repeat === 'none' ? undefined : `FREQ=${String(repeat).toUpperCase()}${count ? `;COUNT=${count}` : ''}`;
    const event: NewEvent = { summary: name, start: first, end: last, allDay, location: String(location), description: String(description), url: String(url).trim(), uid: uidFor(name, String(start)), ...(rrule ? { rrule } : {}), ...(reminder >= 0 ? { alarm: reminder } : {}) };
    let zones: string[] = [];
    if (first.tzid) {
      const span = { daily: 1, weekly: 7, monthly: 31, yearly: 366 }[repeat as 'daily'] ?? 1;
      const years = count ? Math.min(100, Math.ceil((count * span) / 365) + 1) : 30;
      zones = vtimezone(first.tzid, Date.parse(`${first.date}T00:00:00Z`), years);
    }
    const ics = writeIcs([event], stampOf(String(stamp)), '', zones);
    // What was made, in a line a person can check before importing the file.
    const summary = [`${name}: ${when}`, rrule ? describeRule(rrule) : '', reminder >= 0 ? `reminder ${reminder === 0 ? 'at the start' : `${plural(reminder, 'minute')} before`}` : '', String(location).trim() ? `at ${String(location).trim()}` : ''].filter(Boolean).join(', ');
    return { text: ics, note: summary, data: { summary, allDay, timezone: zone || 'floating', ...(rrule ? { repeats: describeRule(rrule) } : {}) }, files: [{ name: fileName(name, 'event'), type: 'text/calendar', bytes: new TextEncoder().encode(ics) }] };
  },
};

