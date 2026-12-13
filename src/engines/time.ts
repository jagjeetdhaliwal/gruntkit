import { ToolError, type Engine } from '../registry.ts';
import { impossibleDate } from './iso-date.ts';

export const timestamp: Engine = {
  id: 'timestamp',
  params: {
    input: {
      type: 'string',
      description: 'Unix seconds, Unix milliseconds, an ISO 8601 date, or "now".',
      default: 'now',
    },
  },
  run({ input }) {
    const value = input.trim();
    let date: Date;
    if (value === '' || value.toLowerCase() === 'now') date = new Date();
    else if (/^-?\d+(\.\d+)?$/.test(value)) {
      // Twelve or more digits can only sensibly be milliseconds.
      const n = Number(value);
      date = new Date(Math.abs(n) >= 1e11 ? n : n * 1000);
    } else {
      // Date rolls 2024-02-30 over to 1 March without a word; a date that does not exist is refused.
      const problem = impossibleDate(value);
      if (problem) throw new ToolError(`Could not read "${input}" as a date: ${problem}`);
      date = new Date(value);
    }
    if (Number.isNaN(date.getTime())) throw new ToolError(`Could not read "${input}" as a date or timestamp`);
    const data = {
      iso: date.toISOString(),
      unixSeconds: Math.floor(date.getTime() / 1000),
      unixMilliseconds: date.getTime(),
      weekday: date.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' }),
    };
    return { text: Object.entries(data).map(([key, v]) => `${key}: ${v}`).join('\n'), data };
  },
};
