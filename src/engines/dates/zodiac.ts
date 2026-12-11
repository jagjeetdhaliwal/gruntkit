// Western sun signs and the Chinese zodiac. Sun signs use the usual published
// date ranges and, for a full date, also the sun's actual ecliptic longitude
// (NOAA equations) at 12:00 UTC. The Chinese year starts at Chinese New Year:
// the month from the runtime's Intl Chinese calendar, the day from the new moon.
import { ToolError, type Engine } from '../../registry.ts';
import { DAY_MS, dayNumber, formatDate, fromDayNumber, utcMs, weekdayName, type CalendarDate } from '../convert/time-core.ts';
import { longDate, MONTHS } from './common.ts';
import { phasesFrom } from './moon.ts';
import { sunLongitude } from './sun.ts';

interface Sign { name: string; symbol: string; from: [number, number]; element: string; modality: string }

// Each sign starts on the given month and day (the usual ranges; the real change moves by a day between years).
const SIGNS: Sign[] = [
  { name: 'Aries', symbol: '♈', from: [3, 21], element: 'fire', modality: 'cardinal' },
  { name: 'Taurus', symbol: '♉', from: [4, 20], element: 'earth', modality: 'fixed' },
  { name: 'Gemini', symbol: '♊', from: [5, 21], element: 'air', modality: 'mutable' },
  { name: 'Cancer', symbol: '♋', from: [6, 21], element: 'water', modality: 'cardinal' },
  { name: 'Leo', symbol: '♌', from: [7, 23], element: 'fire', modality: 'fixed' },
  { name: 'Virgo', symbol: '♍', from: [8, 23], element: 'earth', modality: 'mutable' },
  { name: 'Libra', symbol: '♎', from: [9, 23], element: 'air', modality: 'cardinal' },
  { name: 'Scorpio', symbol: '♏', from: [10, 23], element: 'water', modality: 'fixed' },
  { name: 'Sagittarius', symbol: '♐', from: [11, 22], element: 'fire', modality: 'mutable' },
  { name: 'Capricorn', symbol: '♑', from: [12, 22], element: 'earth', modality: 'cardinal' },
  { name: 'Aquarius', symbol: '♒', from: [1, 20], element: 'air', modality: 'fixed' },
  { name: 'Pisces', symbol: '♓', from: [2, 19], element: 'water', modality: 'mutable' },
];

const key = (month: number, day: number) => month * 100 + day;

function signFor(month: number, day: number): { sign: Sign; next: Sign } {
  const k = key(month, day);
  // The sign whose start is the latest one not after the date, wrapping round the year.
  const sorted = [...SIGNS].sort((a, b) => key(...a.from) - key(...b.from));
  const index = sorted.reduce((found, sign, i) => (key(...sign.from) <= k ? i : found), sorted.length - 1);
  return { sign: sorted[index]!, next: sorted[(index + 1) % sorted.length]! };
}

const range = (sign: Sign, next: Sign) => {
  const end = fromDayNumber(dayNumber({ year: 2001, month: next.from[0], day: next.from[1] }) - 1);
  return `${sign.from[1]} ${MONTHS[sign.from[0] - 1]} to ${end.day} ${MONTHS[end.month - 1]}`;
};

export const zodiacSign: Engine = {
  id: 'zodiac-sign',
  params: {
    date: { type: 'string', description: 'A birthday as YYYY-MM-DD, or just MM-DD.', required: true },
  },
  run({ date: text }) {
    const value = String(text).trim();
    const full = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    const short = /^(\d{1,2})-(\d{1,2})$/.exec(value);
    if (!full && !short) throw new ToolError(`date must be YYYY-MM-DD or MM-DD (got "${text}")`);
    const month = Number((full ?? short)![full ? 2 : 1]);
    const day = Number((full ?? short)![full ? 3 : 2]);
    const maxDay = month === 2 ? 29 : [4, 6, 9, 11].includes(month) ? 30 : 31;
    if (month < 1 || month > 12 || day < 1 || day > maxDay) throw new ToolError(`"${value}" is not a real day of the year`);
    const { sign, next } = signFor(month, day);
    const data: Record<string, unknown> = {
      sign: sign.name, symbol: sign.symbol, element: sign.element, modality: sign.modality, dates: range(sign, next),
    };
    const lines = [`${sign.symbol} ${sign.name}: ${range(sign, next)}`, `element: ${sign.element}; modality: ${sign.modality}`];
    if (full) {
      const year = Number(full[1]);
      if (year < 1800 || year > 2200) throw new ToolError('the year must be between 1800 and 2200');
      const longitude = sunLongitude(utcMs({ year, month, day, hour: 12 }));
      const bySun = SIGNS[Math.floor(longitude / 30)]!;
      data.sunLongitude = Math.round(longitude * 100) / 100;
      data.signBySunPosition = bySun.name;
      lines.push(`the sun was at ${data.sunLongitude}° ecliptic longitude at 12:00 UTC that day: ${bySun.name}${bySun.name === sign.name ? '' : ' (the date is on the cusp; the birth time decides)'}`);
    }
    return { text: lines.join('\n'), data };
  },
};

// ----- Chinese zodiac -----

const ANIMALS = ['Rat', 'Ox', 'Tiger', 'Rabbit', 'Dragon', 'Snake', 'Horse', 'Goat', 'Monkey', 'Rooster', 'Dog', 'Pig'];
const ELEMENTS = ['Wood', 'Fire', 'Earth', 'Metal', 'Water'];
const STEMS = ['Jia', 'Yi', 'Bing', 'Ding', 'Wu', 'Ji', 'Geng', 'Xin', 'Ren', 'Gui'];
const BRANCHES = ['Zi', 'Chou', 'Yin', 'Mao', 'Chen', 'Si', 'Wu', 'Wei', 'Shen', 'You', 'Xu', 'Hai'];

let chinese: Intl.DateTimeFormat | undefined;
function chineseParts(day: number): { year: number; month: string; day: number } {
  chinese ??= new Intl.DateTimeFormat('en-US-u-ca-chinese', { timeZone: 'UTC', year: 'numeric', month: 'numeric', day: 'numeric' });
  const parts: Record<string, string> = {};
  for (const part of chinese.formatToParts(new Date(day * DAY_MS))) parts[part.type] = part.value;
  return { year: Number(parts.relatedYear ?? parts.year), month: parts.month!, day: Number(parts.day) };
}

/**
 * Chinese New Year (first day of the first lunar month) in a Gregorian year; always 21 January to 20 February.
 * The month numbering (leap months included) comes from Intl, but ICU's own new-moon times are approximate,
 * so the day is then set to the China-time (UTC+8) date of the nearest new moon by Meeus's algorithm:
 * ICU puts 2027's on 7 February, while the new moon is at 23:56 Beijing time on the 6th.
 */
export function chineseNewYear(year: number): CalendarDate {
  const start = dayNumber({ year, month: 1, day: 19 });
  for (let day = start; day < start + 35; day++) {
    const parts = chineseParts(day);
    if (parts.month !== '1' || parts.day !== 1) continue;
    const moons = phasesFrom((day - 20) * DAY_MS, 6).filter((event) => event.phase === 'New moon');
    const nearest = moons.reduce((a, b) => (Math.abs(a.ms - day * DAY_MS) <= Math.abs(b.ms - day * DAY_MS) ? a : b));
    // Before 1929 the calendar used Beijing's local mean time, 7 h 45 min 40 s ahead of Greenwich.
    const offset = year < 1929 ? (7 * 3600 + 45 * 60 + 40) * 1000 : 8 * 3_600_000;
    return fromDayNumber(Math.floor((nearest.ms + offset) / DAY_MS));
  }
  throw new ToolError(`Chinese New Year of ${year} could not be found`);
}

export const chineseZodiac: Engine = {
  id: 'chinese-zodiac',
  params: {
    date: { type: 'string', description: 'A birth date YYYY-MM-DD (exact, since the year changes at Chinese New Year), or a year YYYY.', required: true },
  },
  run({ date: text }) {
    const value = String(text).trim();
    let lunarYear: number;
    let born: CalendarDate | undefined;
    if (/^\d{4}$/.test(value)) lunarYear = Number(value);
    else {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
      if (!match) throw new ToolError(`date must be YYYY-MM-DD or a year YYYY (got "${text}")`);
      born = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
      if (formatDate(fromDayNumber(dayNumber(born))) !== value) throw new ToolError(`"${value}" is not a real date`);
      lunarYear = dayNumber(born) >= dayNumber(chineseNewYear(born.year)) ? born.year : born.year - 1;
    }
    if (lunarYear < 1900 || lunarYear > 2100) throw new ToolError('years 1900 to 2100 are supported');
    const cycle = (((lunarYear - 4) % 60) + 60) % 60;
    const animal = ANIMALS[cycle % 12]!;
    const element = ELEMENTS[Math.floor((cycle % 10) / 2)]!;
    const polarity = cycle % 2 === 0 ? 'yang' : 'yin';
    const starts = chineseNewYear(lunarYear);
    const ends = fromDayNumber(dayNumber(chineseNewYear(lunarYear + 1)) - 1);
    const data = {
      year: lunarYear, animal, element, polarity, sexagenary: `${STEMS[cycle % 10]}-${BRANCHES[cycle % 12]}`, cycleYear: cycle + 1,
      starts: formatDate(starts), ends: formatDate(ends), born: born ? formatDate(born) : undefined,
    };
    const lines = [
      `Year of the ${element} ${animal} (${polarity}), ${data.sexagenary}, year ${data.cycleYear} of the 60-year cycle`,
      `the ${lunarYear} lunar year runs ${longDate(starts, weekdayName(starts))} to ${longDate(ends, weekdayName(ends))}`,
    ];
    if (born && born.year !== lunarYear) lines.push(`born ${data.born}, before Chinese New Year ${born.year} (${formatDate(chineseNewYear(born.year))}), so the sign is that of ${lunarYear}`);
    lines.push('some Chinese astrology starts the year at Lichun (about 4 February) instead');
    return { text: lines.join('\n'), data };
  },
};
