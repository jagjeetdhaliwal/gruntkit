import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dayNumber, formatDate, fromDayNumber } from '../src/engines/convert/time-core.ts';
import { fromGregorian, toGregorian, type CalendarId } from '../src/engines/dates/calendars.ts';
import { easter } from '../src/engines/dates/days.ts';
import { phaseJDE, phasesFrom } from '../src/engines/dates/moon.ts';
import { chineseNewYear } from '../src/engines/dates/zodiac.ts';
import { getTool, runTool, ToolError } from '../src/index.ts';

const data = async (id: string, args: Record<string, unknown>) => (await runTool(getTool(id)!, args)).data as Record<string, any>;

test('every calendar converts each day there and back', () => {
  const ranges: [CalendarId, string, string][] = [
    ['islamic-umalqura', '1990-01-01', '2035-12-31'], ['islamic-civil', '1990-01-01', '2030-12-31'],
    ['hebrew', '1990-01-01', '2035-12-31'], ['persian', '1990-01-01', '2035-12-31'], ['nepali', '1943-04-14', '2034-04-13'],
  ];
  for (const [calendar, from, to] of ranges) {
    const start = dayNumber({ year: Number(from.slice(0, 4)), month: Number(from.slice(5, 7)), day: Number(from.slice(8)) });
    const end = dayNumber({ year: Number(to.slice(0, 4)), month: Number(to.slice(5, 7)), day: Number(to.slice(8)) });
    let previous: { year: number; month: number; day: number } | undefined;
    for (let day = start; day <= end; day += calendar === 'nepali' ? 1 : 3) {
      const date = fromDayNumber(day);
      const other = fromGregorian(calendar, date);
      assert.equal(formatDate(toGregorian(calendar, other.year, other.month, other.day)), formatDate(date), `${calendar} ${formatDate(date)}`);
      assert.ok(other.day >= 1 && other.day <= other.monthLength, `${calendar} ${formatDate(date)} day in month`);
      if (calendar === 'nepali' && previous) {
        // Days follow one another: same month and the next day, or day 1 of the next month.
        const next = other.day === previous.day + 1 || (other.day === 1 && (other.month === previous.month + 1 || (other.month === 1 && other.year === previous.year + 1)));
        assert.ok(next, `nepali ${formatDate(date)}`);
      }
      previous = other;
    }
  }
});

test('Bikram Sambat new years land in mid-April', () => {
  for (let year = 2000; year <= 2090; year++) {
    const date = toGregorian('nepali', year, 1, 1);
    assert.equal(date.month, 4, `${year} BS`);
    assert.ok(date.day >= 12 && date.day <= 15, `${year} BS starts ${formatDate(date)}`);
  }
  assert.equal(formatDate(toGregorian('nepali', 2081, 1, 1)), '2024-04-13');
  assert.throws(() => toGregorian('nepali', 2091, 1, 1), ToolError);
});

test('Meeus chapter 49 worked examples', () => {
  assert.equal(phaseJDE(-283).toFixed(5), '2443192.65118'); // new moon, February 1977
  assert.equal(phaseJDE(544.75).toFixed(5), '2467636.49186'); // last quarter, January 2044
});

test('moon phases match the USNO list to the minute', () => {
  const usno = ['2026-01-03T10:03', '2026-01-10T15:48', '2026-01-18T19:52', '2026-01-26T04:47', '2026-02-01T22:09', '2026-02-09T12:43', '2026-02-17T12:01'];
  const ours = phasesFrom(Date.parse('2026-01-01T00:00Z'), usno.length).map((event) => new Date(Math.round(event.ms / 60_000) * 60_000).toISOString().slice(0, 16));
  assert.deepEqual(ours, usno);
});

test('Chinese New Year follows the new moon in China time', () => {
  const published: Record<number, string> = {
    1954: '1954-02-03', 1985: '1985-02-20', 1990: '1990-01-27', 2000: '2000-02-05', 2020: '2020-01-25', 2021: '2021-02-12', 2023: '2023-01-22',
    2024: '2024-02-10', 2025: '2025-01-29', 2026: '2026-02-17', 2027: '2027-02-06', 2030: '2030-02-03', 2033: '2033-01-31', 2034: '2034-02-19',
  };
  for (const [year, date] of Object.entries(published)) assert.equal(formatDate(chineseNewYear(Number(year))), date, year);
});

test('Easter dates', () => {
  const known = ['2000-04-23', '2019-04-21', '2024-03-31', '2025-04-20', '2026-04-05', '2038-04-25', '2285-03-22'];
  for (const date of known) assert.equal(formatDate(easter(Number(date.slice(0, 4)))), date);
});

test('sun times at more USNO reference points', async () => {
  const delhi = await data('sunrise-sunset', { place: 'Delhi', date: '2026-03-20' });
  assert.deepEqual([delhi.sunrise, delhi.sunset, delhi.solarNoon], ['06:25', '18:32', '12:29']);
  const quito = await data('sunrise-sunset', { place: 'Quito', date: '2026-09-23', timeZone: 'Etc/GMT+5' });
  assert.deepEqual([quito.sunrise, quito.sunset, quito.civilTwilight.dawn], ['06:03', '18:09', '05:42']);
  const tokyo = await data('sunrise-sunset', { place: '35.6762 N, 139.6503 E', date: '2026-08-01', timeZone: 'Asia/Tokyo' });
  assert.deepEqual([tokyo.sunrise, tokyo.sunset, tokyo.civilTwilight.dusk], ['04:49', '18:46', '19:14']);
  await assert.rejects(runTool(getTool('sunrise-sunset')!, { place: '95, 10' }), /latitude 95/);
});

test('days-until handles named events and the year rolling over', async () => {
  assert.equal((await data('days-until', { target: 'christmas', from: '2026-12-25' })).days, 0);
  assert.equal((await data('days-until', { target: 'christmas', from: '2026-12-26' })).date, '2027-12-25');
  assert.equal((await data('days-until', { target: 'thanksgiving', from: '2026-01-01' })).date, '2026-11-26');
  assert.equal((await data('days-until', { target: 'ramadan', from: '2026-01-01' })).date, '2026-02-18');
  assert.equal((await data('days-until', { target: 'Rosh Hashanah', from: '2026-01-01' })).date, '2026-09-12');
});

test('military time and decimal hours reject nonsense', async () => {
  for (const input of ['25:00', '7:60', 'later', '0pm']) await assert.rejects(runTool(getTool('military-time')!, { input }), ToolError, input);
  assert.equal((await data('military-time', { input: 'noon' })).military, '1200');
  assert.equal((await data('hours-to-decimal', { input: '1:20', decimals: 4 })).totalHours, 1.3333);
  assert.equal((await data('hours-to-decimal', { input: '0.1' })).totalClock, '0:06');
});

test('meeting-planner copes with a day the clocks change', async () => {
  const result = await data('meeting-planner', { zones: 'Europe/London\nAmerica/New_York', date: '2026-03-29', weekends: true });
  assert.equal(result.hours.length, 23);
  assert.equal(result.everyoneOverlaps, true);
});
