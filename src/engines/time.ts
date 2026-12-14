import { ToolError, type Engine } from '../registry.ts';
import { impossibleDate } from './iso-date.ts';

// Numbers from here up are read as milliseconds: 12 digits as seconds would be past the year 5138.
const MS_FROM = 1e11;

// A time zone written after a time (Z, +05:30, -0800) or as a name Date knows (UTC, GMT, EST ...).
const ZONE = /\d:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:[ap]\.?m\.?\s*)?(?:Z|[+-]\d{2}(?::?\d{2})?)(?![\d:])|\b(?:UTC|GMT|UT|[ECMP][SD]T)\b/i;
const ISO_DATE_ONLY = /^[+-]?\d{4,6}-\d{2}(?:-\d{2})?$/;

/** A date written as text, read the same on every machine: with no time zone it is UTC. */
function readDate(value: string, input: string): { date: Date; readAs: string } {
  // Date rolls 2024-02-30 over to 1 March without a word; a date that does not exist is refused.
  const problem = impossibleDate(value);
  if (problem) throw new ToolError(`Could not read "${input}" as a date: ${problem}`);
  if (ZONE.test(value)) return { date: new Date(value), readAs: 'a date and time with its own time zone' };
  // Date reads a zone-less date-time (and a date such as "June 1, 2024") in the machine's own zone; pin it to UTC.
  const date = ISO_DATE_ONLY.test(value) ? new Date(value) : new Date(/^[+-]?\d{4,6}-\d{2}-\d{2}T/i.test(value) ? `${value}Z` : `${value} UTC`);
  const timeOfDay = /\d:\d{2}/.test(value);
  return {
    date,
    readAs: `${timeOfDay ? 'a date and time' : 'a date at midnight'} in UTC (no time zone was given; add Z or an offset such as +02:00 for another zone)`,
  };
}

export const timestamp: Engine = {
  id: 'timestamp',
  params: {
    input: {
      type: 'string',
      description: 'Unix seconds, Unix milliseconds (12 or more digits), an ISO 8601 date, or "now". A date or time with no time zone is read as UTC.',
      default: 'now',
    },
  },
  run({ input }) {
    const value = input.trim();
    let date: Date;
    let readAs: string;
    if (value === '' || value.toLowerCase() === 'now') {
      date = new Date();
      readAs = 'the current time';
    } else if (/^-?\d+(\.\d+)?$/.test(value)) {
      // Twelve or more digits can only sensibly be milliseconds.
      const n = Number(value);
      const ms = Math.abs(n) >= MS_FROM;
      date = new Date(ms ? n : n * 1000);
      // Say what the other reading would have been, so 253402300800 (year 10000 in seconds) is not silently 1978.
      const other = new Date(ms ? n * 1000 : n);
      const otherText = Number.isNaN(other.getTime()) ? 'outside the range of dates' : other.toISOString();
      readAs = ms
        ? `Unix milliseconds (numbers of 12 or more digits are read as milliseconds; as seconds this would be ${otherText})`
        : `Unix seconds (numbers below 100000000000 are read as seconds; as milliseconds this would be ${otherText})`;
    } else {
      ({ date, readAs } = readDate(value, input));
    }
    if (Number.isNaN(date.getTime())) throw new ToolError(`Could not read "${input}" as a date or timestamp`);
    const data = {
      iso: date.toISOString(),
      unixSeconds: Math.floor(date.getTime() / 1000),
      unixMilliseconds: date.getTime(),
      weekday: date.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' }),
      readAs,
    };
    return { text: Object.entries(data).map(([key, v]) => `${key}: ${v}`).join('\n'), data };
  },
};
