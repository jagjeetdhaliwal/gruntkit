import { ToolError, type Engine } from '../../registry.ts';
import { assertRealDate } from '../iso-date.ts';
import { wholeNumber } from './util.ts';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const FIELDS = [
  { name: 'minute', min: 0, max: 59 },
  { name: 'hour', min: 0, max: 23 },
  { name: 'day-of-month', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12, names: MONTHS, base: 1 },
  { name: 'day-of-week', min: 0, max: 7, names: DAYS, base: 0 },
] as const;

const MACROS: Record<string, string> = {
  '@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *', '@monthly': '0 0 1 * *', '@weekly': '0 0 * * 0', '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@hourly': '0 * * * *',
};

function parseField(text: string, field: (typeof FIELDS)[number]): number[] {
  const fail = (why: string): never => {
    throw new ToolError(`Cron ${field.name} field "${text}": ${why}`);
  };
  const value = (token: string): number => {
    const named = 'names' in field ? (field.names as readonly string[]).indexOf(token.toLowerCase()) : -1;
    if (named >= 0) return named + ('base' in field ? field.base : 0);
    if (!/^\d+$/.test(token)) fail(`"${token}" is not a number${'names' in field ? ' or a three-letter name' : ''}`);
    const n = Number(token);
    if (n < field.min || n > field.max) fail(`${n} is outside ${field.min}-${field.max}`);
    return n;
  };
  const out = new Set<number>();
  for (const part of text.split(',')) {
    if (part === '') fail('empty list item');
    const [range, stepText, extra] = part.split('/');
    if (extra !== undefined || stepText === '') fail('a step is written as range/number, such as */15');
    // Quartz extras: ? and # anywhere, and L or W after a number or a day name (L, 15W, FRIL, MON#2).
    const afterName = 'names' in field && (field.names as readonly string[]).includes(part.slice(0, 3).toLowerCase()) ? part.slice(3) : part;
    if (/[?#]/.test(part) || /^\d*[LW]+$/i.test(afterName)) fail('the Quartz characters ? L W # are not part of standard five-field cron');
    let from: number;
    let to: number;
    if (range === '*') [from, to] = [field.min, field.name === 'day-of-week' ? 6 : field.max];
    else if (range!.includes('-')) {
      const ends = range!.split('-');
      if (ends.length !== 2 || ends[0] === '' || ends[1] === '') fail(`"${range}" is not a range`);
      [from, to] = [value(ends[0]!), value(ends[1]!)];
      if (from > to) fail(`range ${range} runs backwards; write it as two ranges`);
    } else {
      from = to = value(range!);
      if (stepText !== undefined) fail(`a step needs a range; write ${range}-${field.max}/${stepText} instead of ${part}`);
    }
    const step = stepText === undefined ? 1 : /^\d+$/.test(stepText) ? Number(stepText) : fail(`step "${stepText}" is not a number`);
    if (step < 1) fail('step must be at least 1');
    for (let n = from; n <= to; n += step) out.add(field.name === 'day-of-week' ? n % 7 : n);
  }
  return [...out].sort((a, b) => a - b);
}

/** 1,2,3,7 -> "1-3, 7" */
function compact(values: number[], label: (n: number) => string = String): string {
  const runs: string[] = [];
  for (let i = 0; i < values.length; i++) {
    let j = i;
    while (j + 1 < values.length && values[j + 1] === values[j]! + 1) j++;
    runs.push(j === i ? label(values[i]!) : j === i + 1 ? `${label(values[i]!)}, ${label(values[j]!)}` : `${label(values[i]!)}-${label(values[j]!)}`);
    i = j;
  }
  return runs.join(', ');
}

const pad = (n: number) => String(n).padStart(2, '0');

export const cron: Engine = {
  id: 'cron',
  params: {
    input: { type: 'text', description: 'A five-field cron expression (minute hour day-of-month month day-of-week) or a macro such as @daily.', required: true },
    count: { type: 'number', description: 'How many upcoming run times to list (0-100).', default: 5 },
    from: { type: 'string', description: 'List runs strictly after this instant: an ISO 8601 date, or date-time with Z or an offset. Default: now.', default: '' },
  },
  run({ input, count, from }) {
    wholeNumber(count, 'count', 0, 100);
    const raw = (input as string).trim();
    if (raw === '') throw new ToolError('Enter a cron expression, such as 0 9 * * 1-5 (09:00 on weekdays)');
    if (raw.toLowerCase() === '@reboot') throw new ToolError('@reboot runs once at startup and has no schedule to describe');
    const expression = Object.hasOwn(MACROS, raw.toLowerCase()) ? MACROS[raw.toLowerCase()]! : raw;
    const parts = expression.split(/\s+/);
    if (parts.length !== 5) throw new ToolError(`A cron expression has 5 fields (minute hour day-of-month month day-of-week); got ${parts.length}. Six- and seven-field Quartz expressions are not supported`);
    const [minutes, hours, doms, months, dows] = FIELDS.map((field, i) => parseField(parts[i]!, field)) as [number[], number[], number[], number[], number[]];
    // Vixie cron: when both day fields are restricted, a day matching either one runs.
    const domStar = parts[2]!.startsWith('*');
    const dowStar = parts[4]!.startsWith('*');
    const either = !domStar && !dowStar;
    const dayMatches = (date: Date) => {
      const dom = doms.includes(date.getUTCDate());
      const dow = dows.includes(date.getUTCDay());
      return months.includes(date.getUTCMonth() + 1) && (either ? dom || dow : dom && dow);
    };

    const time = minutes.length === 1 && hours.length === 1
      ? `at ${pad(hours[0]!)}:${pad(minutes[0]!)}`
      : `${minutes.length === 60 ? 'every minute' : `at minute ${compact(minutes)}`} ${hours.length === 24 ? 'of every hour' : `of hour ${compact(hours)}`}`;
    const domText = `on day-of-month ${compact(doms)}`;
    const dowText = `on ${compact(dows, (n) => DAY_NAMES[n]!)}`;
    const allDom = doms.length === 31;
    const allDow = dows.length === 7;
    const day = either ? `${domText} or ${dowText} (either one matches)`
      : allDom && allDow ? 'every day'
      : [allDom ? '' : domText, allDow ? '' : dowText].filter(Boolean).join(' and ');
    const month = months.length === 12 ? '' : ` in ${compact(months, (n) => MONTH_NAMES[n - 1]!)}`;
    const description = `Runs ${time}, ${day}${month}. Times are in the scheduler's time zone.`;

    let start: number;
    // The ISO shape is checked first, so 14/12/2026 gets the format hint rather than "no month 14".
    const isoShape = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(from);
    if (from !== '' && isoShape) assertRealDate(from, 'from');
    if (from === '') start = Date.now();
    else if (isoShape && !Number.isNaN(Date.parse(from))) start = Date.parse(from);
    else throw new ToolError('from must be an ISO 8601 date (2025-01-31) or a date-time with Z or an offset (2025-01-31T09:00:00Z)');

    const nextRuns: string[] = [];
    const first = Math.floor(start / 60000) * 60000 + 60000;
    const day0 = Math.floor(first / 86400000) * 86400000;
    // Twelve years covers the longest possible gap (29 February across a non-leap century year).
    for (let d = 0, idle = 0; nextRuns.length < count && idle < 4400; d++, idle++) {
      const midnight = day0 + d * 86400000;
      if (!dayMatches(new Date(midnight))) continue;
      for (const hour of hours) {
        for (const minute of minutes) {
          const at = midnight + hour * 3600000 + minute * 60000;
          if (at < first || nextRuns.length >= count) continue;
          nextRuns.push(new Date(at).toISOString().replace('.000Z', 'Z'));
          idle = 0;
        }
      }
    }
    const never = count > 0 && nextRuns.length === 0;
    const data = { expression, description, fields: { minute: minutes, hour: hours, dayOfMonth: doms, month: months, dayOfWeek: dows }, nextRunsUtc: nextRuns, neverRuns: never };
    const fieldLines = [
      `minute: ${compact(minutes)}`, `hour: ${compact(hours)}`, `day-of-month: ${compact(doms)}`,
      `month: ${compact(months, (n) => MONTH_NAMES[n - 1]!)}`, `day-of-week: ${compact(dows, (n) => DAY_NAMES[n]!)}`,
    ];
    const runs = never ? ['This schedule never runs: no such calendar date exists.'] : nextRuns.length > 0 ? ['Next runs if the scheduler uses UTC:', ...nextRuns] : [];
    const text = [description, '', ...fieldLines, ...(runs.length ? ['', ...runs] : [])].join('\n');
    return { text, data };
  },
};
