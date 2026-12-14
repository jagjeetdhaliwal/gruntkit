// Pregnancy dates: due date, how far along, trimesters and the likely conception date, from
// the last period, conception, an IVF transfer or a known due date.
import type { Engine } from '../../registry.ts';
import { dayNumber, formatDate, fromDayNumber } from '../convert/time-core.ts';
import { readDay } from '../dates/common.ts';
import { need, num } from '../calc/util.ts';

export const dueDate: Engine = {
  id: 'health-due-date',
  params: {
    from: { type: 'enum', values: ['last-period', 'conception', 'ivf-day-3', 'ivf-day-5', 'due-date'], default: 'last-period', description: 'What "date" is: the first day of the last period, the conception date, an IVF transfer of a day-3 or day-5 embryo, or a due date you were given.' },
    date: { type: 'string', required: true, description: 'That date, as YYYY-MM-DD.' },
    cycleLength: num('Usual cycle length in days (for the last-period method), 21 to 45.', 28),
    asOf: { type: 'string', default: 'today', description: 'Date to report the week of pregnancy for, as YYYY-MM-DD, or "today".' },
  },
  run({ from, date, cycleLength, asOf }) {
    need(Number.isInteger(cycleLength) && cycleLength >= 21 && cycleLength <= 45, '"cycleLength" must be a whole number of days from 21 to 45');
    const given = dayNumber(readDay(String(date), 'date', 'UTC'));
    // Everything is counted from a 28-day-cycle last menstrual period (LMP), 280 days before the due date.
    const lmp = from === 'last-period' ? given + (cycleLength - 28)
      : from === 'conception' ? given - 14
        : from === 'ivf-day-3' ? given - 17
          : from === 'ivf-day-5' ? given - 19 : given - 280;
    const day = (offset: number) => formatDate(fromDayNumber(lmp + offset));
    const now = dayNumber(readDay(String(asOf), 'asOf', 'UTC'));
    // A last period, conception or transfer after the day asked about has not happened yet, so there
    // is no pregnancy to date; nor is there one when a due date is more than 40 weeks away.
    const event = from === 'due-date' ? lmp : given;
    const what = from === 'last-period' ? 'last period' : from === 'conception' ? 'conception date' : from === 'due-date' ? 'due date' : 'transfer date';
    need(event <= now, from === 'due-date'
      ? `A due date of ${formatDate(fromDayNumber(given))} is more than 40 weeks after ${formatDate(fromDayNumber(now))}, so the pregnancy has not begun; check the date, or set "asOf" to a later day to plan ahead`
      : `The ${what} ${formatDate(fromDayNumber(given))} is after ${formatDate(fromDayNumber(now))}; it must be a day that has passed (set "asOf" to a later day to plan ahead)`);
    const age = now - lmp;
    const weeks = Math.floor(age / 7);
    const trimester = age < 98 ? 'first' : age < 196 ? 'second' : 'third';
    const progress = age < 0 ? undefined : age > 301 ? 'past 43 weeks' : `${weeks} weeks ${age % 7} day${age % 7 === 1 ? '' : 's'} (week ${weeks + 1}), ${trimester} trimester`;
    const lines = [
      `due date: ${day(280)}`,
      ...(progress ? [`on ${formatDate(fromDayNumber(now))}: ${progress}; ${280 - age >= 0 ? `${280 - age} days to the due date` : `${age - 280} days past the due date`}`] : []),
      // Only a last period leaves conception to guess; a transfer's embryo age fixes it.
      from === 'last-period' || from === 'due-date' ? `likely conception: ${day(14)} (fertile window ${day(9)} to ${day(15)})`
        : from === 'conception' ? `conception: ${day(14)}`
          : `equivalent conception date: ${day(14)} (transfer date − ${from === 'ivf-day-3' ? 3 : 5} days)`,
      `second trimester from ${day(98)}, third trimester from ${day(196)}`,
      `full term (39 weeks) from ${day(273)}; early term from ${day(259)}; late term from ${day(287)}`,
      'Naegele\'s rule: due date = last period + 280 days, moved by cycle length − 28; term definitions are ACOG\'s. Only about 1 baby in 25 arrives on the due date. An estimate, not medical advice: an early scan dates a pregnancy best.',
    ];
    return {
      text: lines.join('\n'),
      data: {
        dueDate: day(280), lastPeriod: day(0), conception: day(14), weeks: age >= 0 ? weeks : undefined, days: age >= 0 ? age % 7 : undefined,
        trimester: age >= 0 ? trimester : undefined, daysToGo: 280 - age, secondTrimester: day(98), thirdTrimester: day(196), fullTerm: day(273),
      },
    };
  },
};
