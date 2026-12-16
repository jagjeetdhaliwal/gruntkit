// Converting dates between the Gregorian calendar and the Islamic (Hijri),
// Hebrew, Persian (Solar Hijri) and Nepali (Bikram Sambat) calendars.
//
// The first three come from the runtime's Intl (ICU) calendars, which compute
// them by rule: Umm al-Qura from Saudi Arabia's published table (ICU holds it
// for 1300 to 1600 AH and falls back to the tabular calendar outside it), the
// tabular Islamic calendar, the arithmetic Hebrew calendar, and the Persian
// calendar by ICU's 33-year rule (which agrees with Iran's astronomical
// calendar for 1178 to 1634 AP). The Bikram Sambat calendar has no rule: its
// month lengths are fixed each year by Nepal's calendar committee, so they come
// from the table below.
import { ToolError, type Engine } from '../../registry.ts';
import { DAY_MS, dayNumber, formatDate, fromDayNumber, pad, weekdayName, type CalendarDate } from '../convert/time-core.ts';
import { MONTHS, readDay, resolveZone } from './common.ts';

export type CalendarId = 'islamic-umalqura' | 'islamic-civil' | 'hebrew' | 'persian' | 'nepali';

/** `example`: a date in the calendar written both ways, for hints and errors. */
interface CalendarInfo { name: string; era: string; intl?: string; example: string }

const INFO: Record<CalendarId, CalendarInfo> = {
  'islamic-umalqura': { name: 'Hijri (Umm al-Qura)', era: 'AH', intl: 'islamic-umalqura', example: '1448-09-01 or 1448-Ramadan-1' },
  'islamic-civil': { name: 'Hijri (tabular, civil)', era: 'AH', intl: 'islamic-civil', example: '1448-09-01 or 1448-Ramadan-1' },
  hebrew: { name: 'Hebrew', era: 'AM', intl: 'hebrew', example: '5786-07-15 or 5786-Nisan-15' },
  persian: { name: 'Persian (Solar Hijri)', era: 'AP', intl: 'persian', example: '1405-01-01 or 1405-Farvardin-1' },
  nepali: { name: 'Bikram Sambat', era: 'BS', example: '2082-01-01 or 2082-Baisakh-1' },
};

// ----- Bikram Sambat -----

// Days in each month of Bikram Sambat years 2000 to 2090 (Baisakh to Chaitra),
// written as the length minus 29, so 0 to 3 stand for 29 to 32 days.
// Source: the month lengths published in Nepal's official calendars (panchanga),
// as compiled in two independent open-source tables that agree on every year
// here: the "nepali-date-converter" package (MIT) and the "bikram-sambat"
// package (Apache-2.0). Years after the latest published calendar are the
// committee's projections and can change. Anchor: 1 Baisakh 2000 BS is 14 April 1943.
const BS_FIRST_YEAR = 2000;
const BS_TABLE = [
  '132321110102 223222101011 223321101011 232321110012 132321110102 223222101011 223321101011 232321110012 222322011002 223222101011',
  '223321101011 232321110012 222322011011 223222101011 223321101011 232321110012 222322011011 223222101011 232321101011 232321110102',
  '222322101011 223222101011 232321110011 232321110102 222322101011 223222101011 232321110012 132321110102 223222101011 223231101011',
  '232321110012 132321110102 223222101011 223321101011 232321110012 132322011002 223222101011 223321101011 232321110012 222322011011',
  '223222101011 223321101011 232321110012 222322011011 223222101011 232321101011 232321110012 222322101011 223222101011 232321110011',
  '232321110102 222322101011 223222101011 232321110011 232321110102 223222101011 223231101011 232321110012 132321110102 223222101011',
  '223321101011 232321110012 132322010102 223222101011 223321101011 232321110012 222322011002 223222101011 223321101011 232321110012',
  '222322011011 223222101011 232321101011 232321110012 222322101011 223222101011 232321110011 232321110102 222322101011 223222101011',
  '232321110011 232321110102 223222101011 223222101011 223221110111 232312110111 132321110111 223222110111 123312110111 132321110111',
  '132321110111',
].join(' ').split(' ').map((year) => [...year].map((digit) => 29 + Number(digit)));
const BS_LAST_YEAR = BS_FIRST_YEAR + BS_TABLE.length - 1;
const BS_EPOCH = dayNumber({ year: 1943, month: 4, day: 14 });
export const BS_MONTHS = ['Baisakh', 'Jestha', 'Asar', 'Shrawan', 'Bhadra', 'Ashwin', 'Kartik', 'Mangsir', 'Poush', 'Magh', 'Falgun', 'Chaitra'];

const bsYearStart: number[] = [];
{
  let day = BS_EPOCH;
  for (const months of BS_TABLE) {
    bsYearStart.push(day);
    day += months.reduce((sum, n) => sum + n, 0);
  }
  bsYearStart.push(day);
}

const BS_RANGE = `${BS_FIRST_YEAR} to ${BS_LAST_YEAR} BS (${formatDate(fromDayNumber(BS_EPOCH))} to ${formatDate(fromDayNumber(bsYearStart.at(-1)! - 1))})`;

function bsFromDay(day: number): CalDate {
  if (day < BS_EPOCH || day >= bsYearStart.at(-1)!) throw new ToolError(`The Bikram Sambat table covers ${BS_RANGE}`);
  let index = bsYearStart.findIndex((start) => start > day) - 1;
  if (index < 0) index = 0;
  let rest = day - bsYearStart[index]!;
  const months = BS_TABLE[index]!;
  let month = 0;
  while (rest >= months[month]!) rest -= months[month++]!;
  return { year: BS_FIRST_YEAR + index, month: month + 1, day: rest + 1, monthName: BS_MONTHS[month]!, monthLength: months[month]!, monthsInYear: 12 };
}

function bsToDay(year: number, month: number, day: number): number {
  if (year < BS_FIRST_YEAR || year > BS_LAST_YEAR) throw new ToolError(`The Bikram Sambat table covers ${BS_RANGE}`);
  const months = BS_TABLE[year - BS_FIRST_YEAR]!;
  if (month < 1 || month > 12) throw new ToolError(`Bikram Sambat has months 1 to 12 (Baisakh to Chaitra), not ${month}`);
  if (day < 1 || day > months[month - 1]!) throw new ToolError(`${BS_MONTHS[month - 1]} ${year} has ${months[month - 1]} days, not ${day}`);
  return bsYearStart[year - BS_FIRST_YEAR]! + months.slice(0, month - 1).reduce((sum, n) => sum + n, 0) + day - 1;
}

// ----- Intl calendars -----

export interface CalDate { year: number; month: number; day: number; monthName: string; monthLength: number; monthsInYear: number }

const formatters = new Map<string, Intl.DateTimeFormat>();
function intlParts(calendar: string, day: number): { year: number; monthName: string; day: number } {
  let format = formatters.get(calendar);
  if (!format) {
    format = new Intl.DateTimeFormat(`en-US-u-ca-${calendar}`, { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' });
    if (format.resolvedOptions().calendar !== calendar) throw new ToolError(`This runtime has no ${calendar} calendar`);
    formatters.set(calendar, format);
  }
  const parts: Record<string, string> = {};
  for (const part of format.formatToParts(new Date(day * DAY_MS))) parts[part.type] = part.value;
  return { year: Number(parts.year), monthName: parts.month!, day: Number(parts.day) };
}

interface MonthStart { name: string; first: number; length: number }

/** The months of one year of an Intl calendar, in order, with the day number each starts on. */
const yearCache = new Map<string, MonthStart[]>();
function monthsOfYear(calendar: string, year: number, near: number): MonthStart[] {
  const key = `${calendar}:${year}`;
  const cached = yearCache.get(key);
  if (cached) return cached;
  // Step back to the first day of the year, then walk month by month.
  let day = near;
  while (intlParts(calendar, day).year >= year) day -= 25;
  while (intlParts(calendar, day).year < year) day++;
  const months: MonthStart[] = [];
  for (;;) {
    const here = intlParts(calendar, day);
    if (here.year !== year) break;
    let length = 28;
    while (intlParts(calendar, day + length).day !== 1) length++;
    months.push({ name: here.monthName, first: day, length });
    day += length;
  }
  yearCache.set(key, months);
  return months;
}

function intlFromDay(calendar: string, day: number): CalDate {
  const here = intlParts(calendar, day);
  const months = monthsOfYear(calendar, here.year, day);
  const index = months.findIndex((m) => day >= m.first && day < m.first + m.length);
  const month = months[index]!;
  return { year: here.year, month: index + 1, day: here.day, monthName: month.name, monthLength: month.length, monthsInYear: months.length };
}

/** Rough day number of the start of a calendar year, to start the search near it. */
function approximateStart(calendar: string, year: number): number {
  const gregorianYear = calendar === 'hebrew' ? year - 3761 : calendar === 'persian' ? year + 621 : 622 + year * 0.970229;
  return Math.round((gregorianYear - 1970) * 365.2425) + 200;
}

function intlToDay(calendar: string, label: string, year: number, month: number | string, day: number): number {
  const months = monthsOfYear(calendar, year, approximateStart(calendar, year));
  if (months.length === 0) throw new ToolError(`Year ${year} could not be found in the ${label} calendar`);
  let index: number;
  if (typeof month === 'number') index = month - 1;
  else {
    const wanted = month.toLowerCase().replace(/[^a-z0-9]/g, '');
    index = months.findIndex((m) => m.name.toLowerCase().replace(/[^a-z0-9]/g, '') === wanted);
    if (index < 0) throw new ToolError(`${label} ${year} has no month "${month}"; its months are ${months.map((m) => m.name).join(', ')}`);
  }
  const chosen = months[index];
  if (!chosen) throw new ToolError(`${label} year ${year} has months 1 to ${months.length} (${months.map((m) => m.name).join(', ')}), not ${month}`);
  if (day < 1 || day > chosen.length) throw new ToolError(`${chosen.name} ${year} has ${chosen.length} days, not ${day}`);
  return chosen.first + day - 1;
}

// ----- the engine -----

export function fromGregorian(calendar: CalendarId, date: CalendarDate): CalDate {
  const day = dayNumber(date);
  return calendar === 'nepali' ? bsFromDay(day) : intlFromDay(INFO[calendar].intl!, day);
}

export function toGregorian(calendar: CalendarId, year: number, month: number | string, day: number): CalendarDate {
  if (calendar === 'nepali') {
    const index = typeof month === 'number' ? month : BS_MONTHS.findIndex((m) => m.toLowerCase() === month.toLowerCase()) + 1;
    if (index === 0) throw new ToolError(`Bikram Sambat has no month "${month}"; its months are ${BS_MONTHS.join(', ')}`);
    return fromDayNumber(bsToDay(year, index, day));
  }
  return fromDayNumber(intlToDay(INFO[calendar].intl!, INFO[calendar].name, year, month, day));
}

const CAL_DATE = /^\s*(\d{1,4})[-/ ](\d{1,2}|[A-Za-z][A-Za-z' ]*?)[-/ ](\d{1,2})\s*$/;

export const calendarConvert: Engine = {
  id: 'calendar-convert',
  params: {
    calendar: { type: 'enum', values: Object.keys(INFO), description: 'The other calendar: islamic-umalqura (Saudi Umm al-Qura Hijri), islamic-civil (tabular Hijri), hebrew, persian (Solar Hijri, Jalali) or nepali (Bikram Sambat).', default: 'islamic-umalqura' },
    direction: { type: 'enum', values: ['to', 'from'], description: '"to": the date is Gregorian and is converted to the calendar; "from": the date is in the calendar and is converted to Gregorian.', default: 'to', valueLabels: { to: 'From Gregorian', from: 'To Gregorian' } },
    date: { type: 'string', description: 'Gregorian YYYY-MM-DD or "today" for "to"; for "from", year-month-day in the calendar, with the month as its number in the year or its name (1448-09-01 or 1448-Ramadan-1).', default: 'today' },
    timeZone: { type: 'string', description: 'Time zone that decides what "today" is: "local" (this device), UTC, or an IANA name.', default: 'local' },
  },
  run({ calendar, direction, date: text, timeZone }) {
    const id = calendar as CalendarId;
    const info = INFO[id];
    let gregorian: CalendarDate;
    if (direction === 'to') gregorian = readDay(text, 'date', resolveZone(timeZone));
    else {
      const match = CAL_DATE.exec(String(text));
      if (!match) throw new ToolError(`date must be year-month-day in the ${info.name} calendar, such as ${info.example} (got "${text}")`);
      const month = /^\d+$/.test(match[2]!) ? Number(match[2]) : match[2]!.trim();
      gregorian = toGregorian(id, Number(match[1]), month, Number(match[3]));
    }
    if (gregorian.year < 1000 || gregorian.year > 2999) throw new ToolError('Dates between the Gregorian years 1000 and 2999 are supported');
    const other = fromGregorian(id, gregorian);
    const weekday = weekdayName(gregorian);
    const gregorianLong = `${gregorian.day} ${MONTHS[gregorian.month - 1]} ${gregorian.year}`;
    const otherLong = `${other.day} ${other.monthName} ${other.year} ${info.era}`;
    const data = {
      gregorian: formatDate(gregorian), weekday, calendar: id, calendarName: info.name,
      year: other.year, month: other.month, monthName: other.monthName, day: other.day,
      date: `${other.year}-${pad(other.month)}-${pad(other.day)}`,
      formatted: otherLong, daysInMonth: other.monthLength, monthsInYear: other.monthsInYear,
    };
    const [left, right] = direction === 'to' ? [`${weekday}, ${gregorianLong}`, otherLong] : [otherLong, `${weekday}, ${gregorianLong}`];
    return {
      text: [
        `${left} = ${right}`,
        `${info.name}: ${data.date} (month ${other.month} of ${other.monthsInYear}, ${other.monthName}, which has ${other.monthLength} days)`,
        `Gregorian: ${data.gregorian}`,
      ].join('\n'),
      data,
    };
  },
};
