// Small calendar questions: days until a date or holiday, the weekday of a date
// (with the Doomsday rule's working), the day of the year and Julian Day,
// leap years, and fiscal years and quarters.
import { ToolError, type Engine } from '../../registry.ts';
import {
  addMonths, dayNumber, formatDate, fromDayNumber, isLeapYear, isoWeekday, pad, parseDate, weekdayName, type CalendarDate,
} from '../convert/time-core.ts';
import { toGregorian } from './calendars.ts';
import { longDate, MONTHS, ordinal, readDay, resolveZone } from './common.ts';
import { chineseNewYear } from './zodiac.ts';

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;

// ----- days until -----

/** Easter Sunday in the Gregorian calendar (the anonymous "Meeus/Jones/Butcher" computus). */
export function easter(year: number): CalendarDate {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  return { year, month, day: ((h + l - 7 * m + 114) % 31) + 1 };
}

/** The nth given weekday (1 = Monday) of a month. */
const nthWeekday = (year: number, month: number, weekday: number, n: number): CalendarDate => {
  const first = isoWeekday({ year, month, day: 1 });
  return { year, month, day: 1 + ((weekday - first + 7) % 7) + (n - 1) * 7 };
};

interface Holiday { name: string; on: (year: number) => CalendarDate; note?: string }

const HOLIDAYS: Record<string, Holiday> = {
  christmas: { name: 'Christmas Day', on: (year) => ({ year, month: 12, day: 25 }) },
  'christmas-eve': { name: 'Christmas Eve', on: (year) => ({ year, month: 12, day: 24 }) },
  'new-year': { name: 'New Year\'s Day', on: (year) => ({ year, month: 1, day: 1 }) },
  'valentines-day': { name: 'Valentine\'s Day', on: (year) => ({ year, month: 2, day: 14 }) },
  easter: { name: 'Easter Sunday', on: easter, note: 'Western (Gregorian) Easter' },
  halloween: { name: 'Halloween', on: (year) => ({ year, month: 10, day: 31 }) },
  thanksgiving: { name: 'Thanksgiving (US)', on: (year) => nthWeekday(year, 11, 4, 4), note: 'fourth Thursday of November' },
  'mothers-day': { name: 'Mother\'s Day (US)', on: (year) => nthWeekday(year, 5, 7, 2), note: 'second Sunday of May' },
  'fathers-day': { name: 'Father\'s Day (US, UK)', on: (year) => nthWeekday(year, 6, 7, 3), note: 'third Sunday of June' },
  'independence-day': { name: 'Independence Day (US)', on: (year) => ({ year, month: 7, day: 4 }) },
  'chinese-new-year': { name: 'Chinese New Year', on: chineseNewYear },
  ramadan: { name: 'First day of Ramadan', on: (year) => islamicIn(year, 9, 1), note: 'Umm al-Qura calendar; local moon sighting can differ by a day' },
  'eid-al-fitr': { name: 'Eid al-Fitr', on: (year) => islamicIn(year, 10, 1), note: 'Umm al-Qura calendar; local moon sighting can differ by a day' },
  'rosh-hashanah': { name: 'Rosh Hashanah', on: (year) => toGregorian('hebrew', year + 3761, 1, 1), note: 'begins at sunset the evening before' },
  nowruz: { name: 'Nowruz', on: (year) => toGregorian('persian', year - 621, 1, 1) },
};

/** The first day of an Islamic month that falls in a Gregorian year (the first, if there are two). */
function islamicIn(year: number, month: number, day: number): CalendarDate {
  const guess = Math.floor((year - 622) / 0.970229);
  for (const hijri of [guess - 1, guess, guess + 1, guess + 2]) {
    const date = toGregorian('islamic-umalqura', hijri, month, day);
    if (date.year === year) return date;
  }
  throw new ToolError(`No Islamic month ${month} starts in ${year}`);
}

export const HOLIDAY_IDS = Object.keys(HOLIDAYS);

// Other ways people write a holiday's name, after apostrophes are dropped and spaces become hyphens.
const HOLIDAY_ALIASES: Record<string, string> = {
  valentine: 'valentines-day', valentines: 'valentines-day', 'valentine-day': 'valentines-day',
  'new-years': 'new-year', 'new-years-day': 'new-year', 'new-year-day': 'new-year', 'christmas-day': 'christmas', 'easter-sunday': 'easter',
};

/** The holiday ids for a hint, with where a holiday is kept when it is not everywhere: "mothers-day (US)". */
const holidayList = () => HOLIDAY_IDS.map((id) => {
  const where = /\(US[^)]*\)$/.exec(HOLIDAYS[id]!.name)?.[0];
  return where ? `${id} ${where}` : id;
}).join(', ');

export const daysUntil: Engine = {
  id: 'days-until',
  params: {
    target: { type: 'string', description: `A date YYYY-MM-DD, or an event (its next date): ${holidayList()}. Names may be typed as words, such as "Mother's Day".`, required: true },
    from: { type: 'string', description: 'The day to count from, YYYY-MM-DD, or "today".', default: 'today' },
    timeZone: { type: 'string', description: 'Time zone that decides what "today" is: "local" (this device), UTC, or an IANA name.', default: 'local' },
  },
  run({ target, from, timeZone }) {
    const start = readDay(from, 'from', resolveZone(timeZone));
    // "Mother's Day" or "Mother’s Day" (a phone's curly apostrophe) is mothers-day.
    const typed = String(target).trim().toLowerCase().replace(/['’‘`]/g, '').replace(/[\s_]+/g, '-');
    const key = HOLIDAY_ALIASES[typed] ?? typed;
    const holiday = Object.hasOwn(HOLIDAYS, key) ? HOLIDAYS[key] : undefined;
    let end: CalendarDate;
    if (holiday) {
      end = holiday.on(start.year);
      if (dayNumber(end) < dayNumber(start)) end = holiday.on(start.year + 1);
    } else {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(target).trim())) throw new ToolError(`target must be a date YYYY-MM-DD or one of: ${holidayList()}`);
      end = parseDate(String(target), 'target');
    }
    const days = dayNumber(end) - dayNumber(start);
    const abs = Math.abs(days);
    // Monday-to-Friday days after the start, up to and including the target.
    const [lo, hi] = days >= 0 ? [dayNumber(start), dayNumber(end)] : [dayNumber(end), dayNumber(start)];
    let weekdays = Math.floor((hi - lo) / 7) * 5;
    for (let day = lo + 1 + Math.floor((hi - lo) / 7) * 7; day <= hi; day++) if (isoWeekday(fromDayNumber(day)) <= 5) weekdays++;
    const name = holiday?.name ?? formatDate(end);
    const data = {
      target: holiday ? key : formatDate(end), name, date: formatDate(end), weekday: weekdayName(end), from: formatDate(start),
      days, weeks: Math.floor(abs / 7), remainingDays: abs % 7, weekdays, note: holiday?.note,
    };
    const when = days > 0 ? `${plural(days, 'day')} away` : days < 0 ? `${plural(abs, 'day')} ago` : 'today';
    const lines = [
      `${holiday ? `${name}: ` : ''}${longDate(end, data.weekday)}`,
      `${when}, counting from ${longDate(start, weekdayName(start))}`,
      ...(abs >= 7 ? [`${plural(data.weeks, 'week')}${data.remainingDays ? ` and ${plural(data.remainingDays, 'day')}` : ''}`] : []),
      ...(days !== 0 ? [`${plural(weekdays, 'weekday')} (Monday to Friday) ${days > 0 ? 'after the start, up to and including the day' : 'between them, the start included'}`] : []),
      ...(holiday?.note ? [holiday.note] : []),
    ];
    return { text: lines.join('\n'), data };
  },
};

// ----- day of the week -----

// Doomsdays of each month: dates that share the year's doomsday weekday.
const DOOMSDAYS = [3, 28, 14, 4, 9, 6, 11, 8, 5, 10, 7, 12];
const SUNDAY_FIRST = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** The weekday of a date read in the Julian calendar, from its Julian Day Number. */
function julianWeekday({ year, month, day }: CalendarDate): string {
  const a = Math.floor((14 - month) / 12);
  const y = year + 4800 - a;
  const m = month + 12 * a - 3;
  const jdn = day + Math.floor((153 * m + 2) / 5) + 365 * y + Math.floor(y / 4) - 32083;
  return SUNDAY_FIRST[(jdn + 1) % 7]!;
}

export const dayOfWeek: Engine = {
  id: 'day-of-week',
  params: {
    date: { type: 'string', description: 'A date, YYYY-MM-DD, or "today" (UTC).', required: true },
    years: { type: 'number', description: 'How many later years to list in which the same day and month fall on the same weekday (0 to 10).', default: 3 },
  },
  run({ date: text, years }) {
    if (!Number.isInteger(years) || years < 0 || years > 10) throw new ToolError('years must be a whole number from 0 to 10');
    const date = parseDate(String(text), 'date');
    const weekday = weekdayName(date);
    const leap = isLeapYear(date.year);
    // Conway's Doomsday rule, as worked by hand.
    const century = Math.floor(date.year / 100);
    const anchor = (5 * (century % 4) + 2) % 7;
    const yy = date.year % 100;
    const a = Math.floor(yy / 12);
    const b = yy % 12;
    const c = Math.floor(b / 4);
    const doomsday = (anchor + a + b + c) % 7;
    const monthDoomsday = date.month <= 2 && leap ? DOOMSDAYS[date.month - 1]! + 1 : DOOMSDAYS[date.month - 1]!;
    const offset = date.day - monthDoomsday;
    const steps = [
      `${century ? `the ${century}00s anchor day` : 'the anchor day of years 1 to 99'} is ${SUNDAY_FIRST[anchor]}`,
      `${pad(yy)}: ${yy} ÷ 12 = ${a} remainder ${b}, ${b} ÷ 4 = ${c}; ${SUNDAY_FIRST[anchor]} + ${a} + ${b} + ${c} = ${SUNDAY_FIRST[doomsday]}, the doomsday of ${date.year}`,
      `${monthDoomsday} ${MONTHS[date.month - 1]} is a doomsday${date.month <= 2 ? (leap ? ' (leap year)' : ' (common year)') : ''}; ${date.day} ${MONTHS[date.month - 1]} is ${Math.abs(offset)} day${Math.abs(offset) === 1 ? '' : 's'} ${offset >= 0 ? 'later' : 'earlier'}, so it is a ${weekday}`,
    ];
    const same: string[] = [];
    for (let year = date.year + 1; same.length < years && year <= 9999; year++) {
      if (date.month === 2 && date.day === 29 && !isLeapYear(year)) continue;
      const again = { year, month: date.month, day: date.day };
      if (weekdayName(again) === weekday) same.push(formatDate(again));
    }
    // Before the Gregorian reform (15 October 1582) the Julian calendar was in use, so an old record's date can name another weekday.
    const beforeReform = dayNumber(date) < dayNumber({ year: 1582, month: 10, day: 15 });
    const julian = beforeReform ? julianWeekday(date) : undefined;
    const data = {
      date: formatDate(date), weekday, isoWeekday: isoWeekday(date), long: longDate(date, weekday), doomsday: SUNDAY_FIRST[doomsday], sameWeekdayLater: same,
      ...(julian ? { julianCalendarWeekday: julian } : {}),
    };
    return {
      text: [
        `${data.long}`,
        `ISO weekday ${data.isoWeekday} (Monday = 1)`,
        'Doomsday rule:',
        ...steps.map((step, i) => `${i + 1}. ${step}`),
        ...(same.length ? [`${date.day} ${MONTHS[date.month - 1]} is a ${weekday} again in: ${same.map((d) => String(Number(d.slice(0, 4)))).join(', ')}`] : []),
        ...(julian ? [`before 15 October 1582 this uses the Gregorian calendar extended backwards; in the Julian calendar then in use, ${date.day} ${MONTHS[date.month - 1]} ${date.year} was a ${julian} (Britain and its colonies kept the Julian calendar until 1752)`] : []),
      ].join('\n'),
      data,
    };
  },
};

// ----- day of the year and Julian Day -----

// Julian Day Numbers of 1 January 0001 and 31 December 9999, the dates this tool reads.
const JDN_FIRST = 1721426;
const JDN_LAST = 5373484;
const JDN_UNIX = 2440588;

/** The UT date (and, with `withTime`, the time) of a Julian Day; JD 2451545.0 is noon on 1 January 2000. */
function fromJulianDay(jd: number, typed: string, withTime: boolean): { date: CalendarDate; time?: string } {
  const jdn = Math.floor(jd + 0.5);
  if (jdn < JDN_FIRST || jdn > JDN_LAST) throw new ToolError(`${typed} is outside the dates this tool reads: Julian Day ${JDN_FIRST} (1 January 1) to ${JDN_LAST} (31 December 9999)`);
  const date = fromDayNumber(jdn - JDN_UNIX);
  if (!withTime) return { date };
  const minutes = Math.round((jd + 0.5 - jdn) * 1440);
  // A fraction that rounds up to 24:00 is midnight of the next day.
  if (minutes === 1440) return { date: fromDayNumber(jdn + 1 - JDN_UNIX), time: '00:00' };
  return { date, time: `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}` };
}

export const dayOfYear: Engine = {
  id: 'day-of-year',
  params: {
    input: { type: 'string', description: 'A date YYYY-MM-DD, an ordinal date YYYY-DDD or YYYYDDD (such as 2026-345), a YYDDD "Julian" date (26345; 00-68 are 2000-2068, 69-99 are 1969-1999), a Julian Day such as JD 2461386, 2461385.5 or MJD 61385, or "today". A bare 7-digit number is read as YYYYDDD up to year 2199 and as a Julian Day Number above that.', default: 'today' },
    timeZone: { type: 'string', description: 'Time zone that decides what "today" is: "local" (this device), UTC, or an IANA name.', default: 'local' },
  },
  run({ input, timeZone }) {
    const text = String(input).trim();
    let date: CalendarDate | undefined;
    let readAs: string | undefined;
    let timeUT: string | undefined;
    // "JD 2461386", "JDN 2461386", "MJD 61385", or a number with a decimal point (a JD such as 2461385.5).
    const jdMatch = /^(m?jdn?)\s*:?\s*(\d+(?:\.\d+)?)$/i.exec(text) ?? /^()(\d{5,}\.\d+)$/.exec(text);
    // A bare 7-digit number: YYYYDDD or a Julian Day Number.
    const seven = /^(\d{4})(\d{3})$/.exec(text);
    const ordinalOk = (year: number, n: number) => year >= 1 && n >= 1 && n <= (isLeapYear(year) ? 366 : 365);
    if (jdMatch) {
      const mjd = jdMatch[1]!.toLowerCase() === 'mjd';
      const value = Number(jdMatch[2]);
      // MJD = JD - 2400000.5, so MJD 0 is midnight starting 17 November 1858.
      // A whole JD names a day (its noon); a fraction or an MJD names a moment, so its UT time is shown.
      ({ date, time: timeUT } = fromJulianDay(mjd ? value + 2400000.5 : value, text, mjd || jdMatch[2]!.includes('.')));
      readAs = `read ${text} as ${mjd ? 'a Modified Julian Date' : 'a Julian Day'}${timeUT ? `: ${timeUT} UT on ${formatDate(date)}` : ''}`;
    } else if (seven) {
      const year = Number(seven[1]);
      const n = Number(seven[2]);
      const jdn = Number(text);
      const asJdn = jdn >= JDN_FIRST && jdn <= JDN_LAST ? fromDayNumber(jdn - JDN_UNIX) : undefined;
      // Up to year 2199 with a day of 366 or less it is YYYYDDD; JDNs of the last two centuries start with 24.
      if (asJdn && (year >= 2200 || n > 366)) {
        date = asJdn;
        readAs = `read ${text} as a Julian Day Number${ordinalOk(year, n) ? `; as YYYYDDD it would be day ${n} of ${year} (type ${seven[1]}-${seven[2]} for that)` : ''}`;
      } else {
        const length = isLeapYear(year) ? 366 : 365;
        if (!ordinalOk(year, n)) {
          throw new ToolError(asJdn
            ? `read ${text} as YYYYDDD, but ${year} has days 1 to ${length}, not ${n}; for a Julian Day Number type JD ${text}`
            : `${text} is neither a YYYYDDD date (${year} has days 1 to ${length}, not ${n}) nor a Julian Day Number from ${JDN_FIRST} (1 January 1)`);
        }
        date = fromDayNumber(dayNumber({ year, month: 1, day: 1 }) + n - 1);
        readAs = `read ${text} as YYYYDDD: day ${n} of ${year}${asJdn ? `; as a Julian Day Number it is ${longDate(asJdn, weekdayName(asJdn))} (type JD ${text} for that)` : ''}`;
      }
    }
    const ordinalMatch = /^(\d{4})-(\d{3})$/.exec(text) ?? /^(\d{2})(\d{3})$/.exec(text);
    if (date) {
      // already read as a Julian Day or a 7-digit number
    } else if (ordinalMatch) {
      // YYDDD: a two-digit year is placed in 1969-2068, as POSIX strptime's %y does.
      const yy = ordinalMatch[1]!.length === 2 ? Number(ordinalMatch[1]) : undefined;
      const year = yy === undefined ? Number(ordinalMatch[1]) : yy + (yy < 69 ? 2000 : 1900);
      if (yy !== undefined) readAs = `read ${text} as YYDDD: year ${year} (00-68 are 2000-2068, 69-99 are 1969-1999), day ${Number(ordinalMatch[2])}`;
      const n = Number(ordinalMatch[2]);
      const length = isLeapYear(year) ? 366 : 365;
      if (year < 1) throw new ToolError('the year must be 0001 or later');
      if (n < 1 || n > length) throw new ToolError(`${year} has days 1 to ${length}, not ${n}`);
      date = fromDayNumber(dayNumber({ year, month: 1, day: 1 }) + n - 1);
    } else {
      if (text.toLowerCase() !== 'today' && !/^\d{4}-\d{2}-\d{2}$/.test(text)) {
        throw new ToolError(`input must be a date: YYYY-MM-DD (2026-12-11), an ordinal date YYYY-DDD or YYYYDDD (2026-345), a YYDDD "Julian" date (26345), a Julian Day (JD 2461386 or 2461385.5), or "today" (got "${text.slice(0, 40)}")`);
      }
      date = readDay(text, 'input', resolveZone(timeZone));
    }
    const day = dayNumber(date) - dayNumber({ year: date.year, month: 1, day: 1 }) + 1;
    const length = isLeapYear(date.year) ? 366 : 365;
    const jdn = dayNumber(date) + 2440588;
    const data = {
      date: formatDate(date), weekday: weekdayName(date), dayOfYear: day, daysInYear: length, daysLeft: length - day,
      percentOfYear: Math.round((day / length) * 1000) / 10,
      ordinalDate: `${pad(date.year, 4)}-${pad(day, 3)}`,
      julianDateYYDDD: `${pad(date.year % 100)}${pad(day, 3)}`,
      julianDateYYYYDDD: `${pad(date.year, 4)}${pad(day, 3)}`,
      julianDayNumber: jdn, julianDateMidnight: jdn - 0.5, modifiedJulianDate: jdn - 2400001,
      ...(timeUT ? { timeUT } : {}),
    };
    return {
      text: [
        `${longDate(date, data.weekday)} is the ${ordinal(day)} day of ${date.year} (of ${length})`,
        `${plural(data.daysLeft, 'day')} left in the year; ${data.percentOfYear}% of it done by the end of the day`,
        `ordinal date (ISO 8601): ${data.ordinalDate}`,
        `"Julian" date as used in logistics and mainframes: ${data.julianDateYYDDD} (YYDDD) or ${data.julianDateYYYYDDD} (YYYYDDD)`,
        `Julian Day Number: ${jdn} (noon UT); JD ${data.julianDateMidnight} at 00:00 UT; Modified Julian Date ${data.modifiedJulianDate}`,
        ...(readAs ? [readAs] : []),
      ].join('\n'),
      data,
    };
  },
};

// ----- leap years -----

export const leapYear: Engine = {
  id: 'leap-year',
  params: {
    year: { type: 'number', description: 'A year, 1 to 9999, in the Gregorian calendar (extended back before 1582).', required: true },
  },
  run({ year }) {
    if (!Number.isInteger(year) || year < 1 || year > 9999) throw new ToolError('year must be a whole number from 1 to 9999');
    const leap = isLeapYear(year);
    const reason = year % 400 === 0 ? `${year} is divisible by 400`
      : year % 100 === 0 ? `${year} is divisible by 100 but not by 400`
        : year % 4 === 0 ? `${year} is divisible by 4 and not by 100` : `${year} is not divisible by 4`;
    let previous = year - 1;
    while (previous > 0 && !isLeapYear(previous)) previous--;
    let next = year + 1;
    while (!isLeapYear(next)) next++;
    const data = { year, leap, daysInYear: leap ? 366 : 365, februaryDays: leap ? 29 : 28, reason, previousLeapYear: previous > 0 ? previous : null, nextLeapYear: next };
    return {
      text: [
        `${year} is ${leap ? 'a leap year' : 'not a leap year'}: ${reason}`,
        `${data.daysInYear} days; February has ${data.februaryDays}`,
        `previous leap year: ${data.previousLeapYear ?? 'none'}; next: ${next}`,
        ...(year < 1582 ? ['before 1582 this uses the Gregorian rule extended backwards; the Julian calendar then in use made every fourth year a leap year'] : []),
      ].join('\n'),
      data,
    };
  },
};

// ----- fiscal years and quarters -----

interface FiscalSystem { label: string; month: number; naming: 'end' | 'start' | 'span' }

const FISCAL: Record<string, FiscalSystem> = {
  calendar: { label: 'calendar year', month: 1, naming: 'start' },
  'us-federal': { label: 'US federal fiscal year', month: 10, naming: 'end' },
  'uk-government': { label: 'UK government financial year', month: 4, naming: 'span' },
  india: { label: 'Indian financial year', month: 4, naming: 'span' },
  australia: { label: 'Australian financial year', month: 7, naming: 'span' },
  canada: { label: 'Canadian federal fiscal year', month: 4, naming: 'span' },
  japan: { label: 'Japanese fiscal year', month: 4, naming: 'start' },
  custom: { label: 'fiscal year', month: 1, naming: 'end' },
};

export const fiscalQuarter: Engine = {
  id: 'fiscal-quarter',
  params: {
    date: { type: 'string', description: 'A date, YYYY-MM-DD, or "today".', default: 'today' },
    system: { type: 'enum', values: Object.keys(FISCAL), description: 'Whose fiscal year: calendar (January), us-federal (October), uk-government, india, canada, japan (April), australia (July), or custom (startMonth and naming).', default: 'us-federal' },
    startMonth: { type: 'number', description: 'For custom: the month the fiscal year starts, 1 to 12.', default: 1 },
    naming: { type: 'enum', values: ['end', 'start', 'span'], description: 'For custom: name the year by the year it ends in (FY2027), starts in, or both (FY2026-27).', default: 'end' },
    timeZone: { type: 'string', description: 'Time zone that decides what "today" is: "local" (this device), UTC, or an IANA name.', default: 'local' },
  },
  run({ date: text, system, startMonth, naming, timeZone }) {
    const base = FISCAL[system as string]!;
    const fiscal: FiscalSystem = system === 'custom' ? { ...base, month: startMonth, naming: naming as FiscalSystem['naming'] } : base;
    if (!Number.isInteger(fiscal.month) || fiscal.month < 1 || fiscal.month > 12) throw new ToolError('startMonth must be a whole number from 1 to 12');
    const date = readDay(text, 'date', resolveZone(timeZone));
    const startYear = date.month >= fiscal.month ? date.year : date.year - 1;
    const yearStart: CalendarDate = { year: startYear, month: fiscal.month, day: 1 };
    const yearEnd = fromDayNumber(dayNumber(addMonths(yearStart, 12)) - 1);
    const monthIndex = (date.month - fiscal.month + 12) % 12;
    const quarter = Math.floor(monthIndex / 3) + 1;
    const quarterStart = addMonths(yearStart, (quarter - 1) * 3);
    const quarterEnd = fromDayNumber(dayNumber(addMonths(quarterStart, 3)) - 1);
    const spansTwo = fiscal.month !== 1;
    const name = fiscal.naming === 'start' || !spansTwo ? `FY${startYear}` : fiscal.naming === 'end' ? `FY${startYear + 1}` : `FY${startYear}-${pad((startYear + 1) % 100)}`;
    const dayOfFiscal = dayNumber(date) - dayNumber(yearStart) + 1;
    const data = {
      date: formatDate(date), system, fiscalYear: name, quarter: `Q${quarter}`, fiscalMonth: monthIndex + 1,
      yearStart: formatDate(yearStart), yearEnd: formatDate(yearEnd),
      quarterStart: formatDate(quarterStart), quarterEnd: formatDate(quarterEnd),
      dayOfFiscalYear: dayOfFiscal, daysInFiscalYear: dayNumber(yearEnd) - dayNumber(yearStart) + 1,
      daysLeftInQuarter: dayNumber(quarterEnd) - dayNumber(date),
      calendarQuarter: `Q${Math.ceil(date.month / 3)}`,
    };
    return {
      text: [
        `${data.date} is in ${data.quarter} of ${name} (${fiscal.label} starting ${MONTHS[fiscal.month - 1]})`,
        `${name} runs ${data.yearStart} to ${data.yearEnd}`,
        `${data.quarter} runs ${data.quarterStart} to ${data.quarterEnd}; ${plural(data.daysLeftInQuarter, 'day')} left after this one`,
        `fiscal month ${data.fiscalMonth}, day ${dayOfFiscal} of ${data.daysInFiscalYear}; calendar quarter ${data.calendarQuarter}`,
      ].join('\n'),
      data,
    };
  },
};

