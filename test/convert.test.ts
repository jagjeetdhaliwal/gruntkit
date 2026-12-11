import assert from 'node:assert/strict';
import { createDecipheriv, createPrivateKey, createPublicKey, pbkdf2Sync, sign, verify } from 'node:crypto';
import { test } from 'node:test';
import { getTool, runTool, ToolError } from '../src/index.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => {
  const tool = getTool(id);
  assert.ok(tool, `tool ${id} is registered`);
  return runTool(tool, args);
};
const data = async (id: string, args: Record<string, unknown> = {}) => (await call(id, args)).data as Record<string, any>;
const convert = async (value: number, from: string, to: string, id = 'unit-converter') => (await data(id, { value, from, to })).result as string;

test('unit conversions reproduce the exact definitions', async () => {
  assert.equal(await convert(1, 'in', 'mm'), '25.4');
  assert.equal(await convert(1, 'ft', 'm'), '0.3048');
  assert.equal(await convert(1, 'yd', 'm'), '0.9144');
  assert.equal(await convert(1, 'mi', 'km'), '1.609344');
  assert.equal(await convert(1, 'nmi', 'm'), '1852');
  assert.equal(await convert(1, 'mile', 'inches'), '63360');
  assert.equal(await convert(1, 'lb', 'kg'), '0.45359237');
  assert.equal(await convert(1, 'oz', 'g'), '28.349523125');
  assert.equal(await convert(1, 'st', 'lb'), '14');
  assert.equal(await convert(1, 'acre', 'm2'), '4046.8564224');
  assert.equal(await convert(1, 'acre', 'sq ft'), '43560');
  assert.equal(await convert(1, 'ha', 'm²'), '10000');
  assert.equal(await convert(1, 'gal', 'L'), '3.785411784');
  assert.equal(await convert(1, 'gal', 'in3'), '231');
  assert.equal(await convert(1, 'gal', 'floz'), '128');
  assert.equal(await convert(1, 'impgal', 'L'), '4.54609');
  assert.equal(await convert(1, 'imppt', 'impfloz'), '20');
  assert.equal(await convert(1, 'kn', 'km/h'), '1.852');
  assert.equal(await convert(1, 'mph', 'km/h'), '1.609344');
  assert.equal(await convert(3.6, 'km/h', 'm/s'), '1');
  assert.equal(await convert(1, 'GiB', 'B'), '1073741824');
  assert.equal(await convert(1, 'MB', 'kB'), '1000');
  assert.equal(await convert(1, 'B', 'bit'), '8');
  assert.equal(await convert(1, 'atm', 'Pa'), '101325');
  assert.equal(await convert(1, 'kWh', 'J'), '3600000');
  assert.equal(await convert(1, 'wk', 'h'), '168');
});

test('unit conversion avoids floating-point error and rounds only the output', async () => {
  // 0.3 * 100 is 30.000000000000004 in binary floating point.
  assert.equal(await convert(0.3, 'm', 'cm'), '30');
  assert.equal(await convert(0.1, 'kg', 'g'), '100');
  const third = await data('unit-converter', { value: 1, from: 'in', to: 'ft', digits: 5 });
  assert.equal(third.result, '0.083333');
  assert.equal(third.exact, false);
  assert.equal((await data('unit-converter', { value: 1, from: 'in', to: 'mm' })).exact, true);
  assert.equal(await convert(1e-30, 'km', 'nm'), '1e-18');
});

test('temperature scales', async () => {
  assert.equal(await convert(212, 'F', 'C'), '100');
  assert.equal(await convert(-40, 'C', 'F'), '-40');
  assert.equal(await convert(0, 'K', 'C'), '-273.15');
  assert.equal(await convert(98.6, 'fahrenheit', 'celsius'), '37');
  assert.equal(await convert(0, 'C', 'R', 'temperature-converter'), '491.67');
  await assert.rejects(call('temperature-converter', { value: -300, from: 'C', to: 'K' }), /absolute zero/);
});

test('category tools only accept their own units', async () => {
  assert.equal(await convert(5, 'km', 'm', 'length-converter'), '5000');
  assert.equal(await convert(2, 'kg', 'g', 'weight-converter'), '2000');
  assert.equal(await convert(1, 'km2', 'ha', 'area-converter'), '100');
  assert.equal(await convert(1, 'm3', 'L', 'volume-converter'), '1000');
  assert.equal(await convert(1, 'm/s', 'km/h', 'speed-converter'), '3.6');
  assert.equal(await convert(1, 'KiB', 'bit', 'bytes-converter'), '8192');
  await assert.rejects(call('length-converter', { value: 1, from: 'kg', to: 'm' }), ToolError);
  await assert.rejects(call('unit-converter', { value: 1, from: 'in', to: 'kg' }), /different things/);
  await assert.rejects(call('unit-converter', { value: 1, from: 'furlongs', to: 'm' }), /Unknown/);
  await assert.rejects(call('bytes-converter', { value: 1, from: 'b', to: 'B' }), /ambiguous/);
  await assert.rejects(call('unit-converter', { value: 1, from: 'm', to: 'km', digits: 0 }), ToolError);
});

test('time-calculator adds and subtracts durations', async () => {
  const sum = await data('time-calculator', { input: '1:45:00 + 2h 30m - 15m' });
  assert.equal(sum.clock, '4:00:00');
  assert.equal(sum.totalSeconds, 14400);
  assert.equal((await data('time-calculator', { input: '1.5h - 2h' })).clock, '-0:30:00');
  assert.equal((await data('time-calculator', { input: '1d 1s' })).clock, '24:00:01');
  assert.equal((await data('time-calculator', { input: '0:00:01.5 + 500ms' })).totalSeconds, 2);
  for (const input of ['90', '1h +', '1h 2x', '']) await assert.rejects(call('time-calculator', { input }), ToolError);
});

test('date-difference counts calendar and total days', async () => {
  const gap = await data('date-difference', { from: '2024-01-31', to: '2024-03-01' });
  assert.deepEqual([gap.years, gap.months, gap.days, gap.totalDays], [0, 1, 1, 30]);
  assert.equal((await data('date-difference', { from: '2000-01-01', to: '2001-01-01' })).totalDays, 366);
  assert.equal((await data('date-difference', { from: '1900-01-01', to: '1901-01-01' })).totalDays, 365);
  const age = await data('date-difference', { from: '1990-06-15', to: '2026-06-14' });
  assert.deepEqual([age.years, age.months, age.days], [35, 11, 30]);
  const back = await data('date-difference', { from: '2026-03-10', to: '2026-03-01' });
  assert.deepEqual([back.totalDays, back.days, back.direction], [-9, 9, 'backward']);
  await assert.rejects(call('date-difference', { from: '2023-02-29', to: '2024-01-01' }), /no day 29/);
  await assert.rejects(call('date-difference', { from: '01/02/2024', to: '2024-01-01' }), ToolError);
});

test('add-days steps by days, weeks, months and years', async () => {
  assert.equal((await data('add-days', { input: '2024-02-28', amount: 2 })).date, '2024-03-01');
  assert.equal((await data('add-days', { input: '2023-02-28', amount: 2 })).date, '2023-03-02');
  assert.equal((await data('add-days', { input: '2024-01-01', amount: -1 })).date, '2023-12-31');
  assert.equal((await data('add-days', { input: '2024-01-01', amount: 2, unit: 'weeks' })).date, '2024-01-15');
  assert.equal((await data('add-days', { input: '2024-01-31', amount: 1, unit: 'months' })).date, '2024-02-29');
  assert.equal((await data('add-days', { input: '2024-02-29', amount: 1, unit: 'years' })).date, '2025-02-28');
  assert.equal((await data('add-days', { input: '2024-03-15', amount: -3, unit: 'months' })).date, '2023-12-15');
  assert.equal((await data('add-days', { input: '1970-01-01', amount: 0 })).weekday, 'Thursday');
  await assert.rejects(call('add-days', { input: '2024-01-01', amount: 1.5 }), ToolError);
});

test('week-number follows ISO 8601', async () => {
  assert.equal((await data('week-number', { input: '2021-01-03' })).isoWeekDate, '2020-W53-7');
  assert.equal((await data('week-number', { input: '2024-12-30' })).isoWeekDate, '2025-W01-1');
  assert.equal((await data('week-number', { input: '2026-01-01' })).isoWeekDate, '2026-W01-4');
  const day = await data('week-number', { input: '2024-12-31' });
  assert.deepEqual([day.dayOfYear, day.daysInYear, day.weekday], [366, 366, 'Tuesday']);
  assert.equal((await data('week-number', { input: '2020-06-01' })).weeksInYear, 53);
  assert.equal((await data('week-number', { input: '2021-06-01' })).weeksInYear, 52);
  await assert.rejects(call('week-number', { input: '2024-13-01' }), ToolError);
});

test('iso-8601-formatter writes every form', async () => {
  const utc = await data('iso-8601-formatter', { input: '1700000000' });
  assert.equal(utc.utc, '2023-11-14T22:13:20Z');
  assert.equal(utc.local, '2023-11-14T22:13:20Z');
  const local = await data('iso-8601-formatter', { input: '2023-11-14T22:13:20Z', timeZone: 'Asia/Kolkata' });
  assert.equal(local.local, '2023-11-15T03:43:20+05:30');
  assert.equal(local.basic, '20231115T034320+0530');
  assert.equal(local.weekDate, '2023-W46-3');
  assert.equal(local.ordinalDate, '2023-319');
  assert.equal(local.unixSeconds, 1700000000);
  assert.equal((await data('iso-8601-formatter', { input: '2023-11-15 03:43:20+05:30' })).utc, '2023-11-14T22:13:20Z');
  await assert.rejects(call('iso-8601-formatter', { input: 'next tuesday' }), ToolError);
  await assert.rejects(call('iso-8601-formatter', { input: '2023-11-14T25:00' }), ToolError);
});

test('duration-calculator and relative-time', async () => {
  const span = await data('duration-calculator', { start: '2026-01-01T00:00:00Z', end: '2026-01-03T04:05:06+01:00' });
  assert.deepEqual([span.days, span.hours, span.minutes, span.seconds], [2, 3, 5, 6]);
  assert.equal(span.iso8601, 'P2DT3H5M6S');
  assert.equal(span.totalSeconds, 183906);
  const back = await data('duration-calculator', { start: '2026-01-02', end: '2026-01-01' });
  assert.deepEqual([back.iso8601, back.totalHours], ['-P1D', -24]);
  assert.ok((await data('duration-calculator', { end: '9000-01-01' })).totalSeconds > 0);

  const now = '2026-12-10T12:00:00Z';
  const phrase = async (input: string) => (await call('relative-time', { input, now })).text;
  assert.equal(await phrase('2026-12-13T12:00:00Z'), 'in 3 days');
  assert.equal(await phrase('2026-12-10T09:59:59Z'), '2 hours ago');
  assert.equal(await phrase('2026-12-10T12:00:30Z'), 'in 30 seconds');
  assert.equal(await phrase('2026-12-24T12:00:00Z'), 'in 2 weeks');
  assert.equal(await phrase('2026-11-10T12:00:00Z'), '1 month ago');
  assert.equal(await phrase('2025-01-31T00:00:00Z'), '1 year ago');
  assert.equal(await phrase(now), 'now');
  await assert.rejects(call('relative-time', { input: 'soon' }), ToolError);
});

test('working-days leaves out weekends and listed holidays', async () => {
  const december = await data('working-days', { from: '2026-12-01', to: '2026-12-31', holidays: '2026-12-25\n2026-12-26' });
  assert.deepEqual(december, { workingDays: 22, calendarDays: 31, weekendDays: 8, holidaysExcluded: ['2026-12-25'] });
  assert.equal((await data('working-days', { from: '2026-12-07', to: '2026-12-13' })).workingDays, 5);
  assert.equal((await data('working-days', { from: '2026-12-12', to: '2026-12-13' })).workingDays, 0);
  assert.equal((await data('working-days', { from: '2026-12-11', to: '2026-12-13', weekend: 'fri-sat' })).workingDays, 1);
  assert.equal((await data('working-days', { from: '2024-01-01', to: '2024-12-31' })).workingDays, 262);
  await assert.rejects(call('working-days', { from: '2026-12-31', to: '2026-12-01' }), ToolError);
  await assert.rejects(call('working-days', { from: '2026-12-01', to: '2026-12-31', holidays: 'Christmas' }), ToolError);
});

test('timezone-converter handles offsets and daylight saving', async () => {
  const summer = await data('timezone-converter', { input: '2026-07-01T12:00', from: 'America/New_York', to: 'Europe/London, Asia/Tokyo\nAsia/Kathmandu' });
  assert.equal(summer.utc, '2026-07-01T16:00:00.000Z');
  assert.deepEqual(summer.zones.map((zone: any) => zone.local), [
    '2026-07-01T12:00:00-04:00', '2026-07-01T17:00:00+01:00', '2026-07-02T01:00:00+09:00', '2026-07-01T21:45:00+05:45',
  ]);
  assert.deepEqual(summer.zones.map((zone: any) => zone.weekday), ['Wednesday', 'Wednesday', 'Thursday', 'Wednesday']);
  assert.equal((await data('timezone-converter', { input: '2026-01-15T12:00', from: 'America/New_York', to: 'UTC' })).utc, '2026-01-15T17:00:00.000Z');
  // An explicit offset in the input wins over "from".
  assert.equal((await data('timezone-converter', { input: '2026-01-15T12:00+09:00', from: 'America/New_York', to: 'UTC' })).utc, '2026-01-15T03:00:00.000Z');
  // 02:30 on the US spring-forward day does not exist; 01:30 on the fall-back day happens twice.
  await assert.rejects(call('timezone-converter', { input: '2026-03-08T02:30', from: 'America/New_York', to: 'UTC' }), /does not exist/);
  const twice = await call('timezone-converter', { input: '2026-11-01T01:30', from: 'America/New_York', to: 'UTC' });
  assert.equal((twice.data as any).utc, '2026-11-01T05:30:00.000Z');
  assert.match(twice.text, /happens twice/);
  await assert.rejects(call('timezone-converter', { input: '2026-01-01T00:00', from: 'Mars/Phobos', to: 'UTC' }), /Unknown time zone/);
  await assert.rejects(call('timezone-converter', { input: '2026-01-01T00:00', to: ' ' }), ToolError);
});

test('world-clock shows one instant in several zones', async () => {
  const clock = await data('world-clock', { zones: 'Europe/Paris\nAmerica/Los_Angeles, Australia/Sydney', at: '2026-01-01T00:00:00Z' });
  assert.deepEqual(clock.zones.map((zone: any) => zone.local), ['2026-01-01T01:00:00+01:00', '2025-12-31T16:00:00-08:00', '2026-01-01T11:00:00+11:00']);
  const live = await data('world-clock', { zones: 'UTC' });
  assert.ok(Math.abs(Date.parse(live.utc) - Date.now()) < 5000);
  await assert.rejects(call('world-clock', { zones: 'Nowhere/Land' }), ToolError);
});

test('number-base-converter', async () => {
  assert.deepEqual(await data('number-base-converter', { input: '255' }), { fromBase: 10, binary: '11111111', octal: '377', decimal: '255', hex: 'ff' });
  assert.equal((await call('number-base-converter', { input: '0xFF', to: 2 })).text, '11111111');
  assert.equal((await call('number-base-converter', { input: 'zz', from: 36, to: 10 })).text, '1295');
  assert.equal((await call('number-base-converter', { input: '-1010', from: 2, to: 10 })).text, '-10');
  assert.equal((await call('number-base-converter', { input: '1111_0000', from: 2, to: 16 })).text, 'f0');
  assert.equal((await call('number-base-converter', { input: '18446744073709551616', to: 16 })).text, '10000000000000000');
  await assert.rejects(call('number-base-converter', { input: '12', from: 2 }), ToolError);
  await assert.rejects(call('number-base-converter', { input: '1', to: 37 }), ToolError);
  await assert.rejects(call('number-base-converter', { input: '1.5' }), ToolError);
});

test('roman-numerals converts both ways and rejects malformed numerals', async () => {
  for (const [n, numeral] of [[1, 'I'], [4, 'IV'], [9, 'IX'], [14, 'XIV'], [40, 'XL'], [90, 'XC'], [400, 'CD'], [1994, 'MCMXCIV'], [2026, 'MMXXVI'], [3999, 'MMMCMXCIX']] as const) {
    assert.equal((await call('roman-numerals', { input: String(n) })).text, numeral);
    assert.equal((await call('roman-numerals', { input: numeral.toLowerCase() })).text, String(n));
  }
  for (const input of ['0', '4000', 'IIII', 'VX', 'IC', 'MMMM', 'hello', '']) await assert.rejects(call('roman-numerals', { input }), ToolError);
});

test('number-to-words and amount-in-words', async () => {
  const words = async (input: string) => (await call('number-to-words', { input })).text;
  assert.equal(await words('0'), 'zero');
  assert.equal(await words('13'), 'thirteen');
  assert.equal(await words('21'), 'twenty-one');
  assert.equal(await words('100'), 'one hundred');
  assert.equal(await words('1,234'), 'one thousand two hundred thirty-four');
  assert.equal(await words('1000001'), 'one million one');
  assert.equal(await words('-45.07'), 'minus forty-five point zero seven');
  assert.equal(await words('1000000000000'), 'one trillion');
  await assert.rejects(call('number-to-words', { input: 'twelve' }), ToolError);
  await assert.rejects(call('number-to-words', { input: '1'.padEnd(37, '0') }), ToolError);

  assert.equal((await call('amount-in-words', { input: '1234.56' })).text, 'One thousand two hundred thirty-four and 56/100 dollars');
  assert.equal((await call('amount-in-words', { input: '80.5', currency: 'euros' })).text, 'Eighty and 50/100 euros');
  assert.equal((await call('amount-in-words', { input: '7', currency: '' })).text, 'Seven and 00/100');
  await assert.rejects(call('amount-in-words', { input: '1.234' }), ToolError);
  await assert.rejects(call('amount-in-words', { input: '-5' }), ToolError);
});

test('random number, colour, name, picker, dice and coin stay in bounds', async () => {
  const rolls = (await data('random-number', { min: 1, max: 6, count: 1000 })).numbers as number[];
  assert.equal(rolls.length, 1000);
  assert.deepEqual([...new Set(rolls)].sort(), [1, 2, 3, 4, 5, 6]);
  const all = (await data('random-number', { min: -2, max: 2, count: 5, unique: true })).numbers as number[];
  assert.deepEqual([...all].sort((a, b) => a - b), [-2, -1, 0, 1, 2]);
  const wide = (await data('random-number', { min: 0, max: Number.MAX_SAFE_INTEGER, count: 50, unique: true })).numbers as number[];
  assert.ok(wide.every((n) => Number.isSafeInteger(n) && n >= 0) && new Set(wide).size === 50);
  assert.ok(wide.some((n) => n > 2 ** 32));
  await assert.rejects(call('random-number', { min: 5, max: 1 }), ToolError);
  await assert.rejects(call('random-number', { min: 1, max: 3, count: 4, unique: true }), ToolError);
  await assert.rejects(call('random-number', { min: 0.5, max: 3 }), ToolError);

  for (const line of (await call('random-color', { count: 20 })).text.split('\n')) assert.match(line, /^#[0-9a-f]{6}$/);
  assert.match((await call('random-color', { format: 'rgb' })).text, /^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/);
  assert.match((await call('random-color', { format: 'hsl' })).text, /^hsl\(\d{1,3}, \d{1,3}%, \d{1,3}%\)$/);
  await assert.rejects(call('random-color', { count: 0 }), ToolError);

  for (const name of (await call('random-name', { count: 10 })).text.split('\n')) assert.match(name, /^[A-Z][a-z]+ [A-Z][a-z]+$/);
  assert.match((await call('random-name', { part: 'first' })).text, /^[A-Z][a-z]+$/);

  const shuffled = (await data('random-picker', { input: 'a\nb\n\nc\nd', count: 4 })).picked as string[];
  assert.deepEqual([...shuffled].sort(), ['a', 'b', 'c', 'd']);
  assert.ok(['a', 'b'].includes((await call('random-picker', { input: 'a\nb' })).text));
  assert.equal(((await data('random-picker', { input: 'x', count: 3, unique: false })).picked as string[]).join(''), 'xxx');
  await assert.rejects(call('random-picker', { input: 'a\nb', count: 3 }), ToolError);
  await assert.rejects(call('random-picker', { input: '\n\n' }), ToolError);

  const roll = await data('dice-roller', { input: '3d6 + 4 - d4' });
  const [d6, four, d4] = roll.terms;
  assert.equal(d6.rolls.length, 3);
  assert.ok(d6.rolls.every((n: number) => n >= 1 && n <= 6) && d4.rolls[0] >= 1 && d4.rolls[0] <= 4);
  assert.equal(roll.total, d6.rolls.reduce((a: number, b: number) => a + b, 0) + 4 - d4.rolls[0]);
  assert.equal(four.subtotal, 4);
  assert.equal((await data('dice-roller', { input: '5' })).total, 5);
  const d6s = (await data('dice-roller', { input: '600d6' })).terms[0].rolls as number[];
  assert.deepEqual([...new Set(d6s)].sort(), [1, 2, 3, 4, 5, 6]);
  for (const input of ['2x6', 'd1', '2000d6', '2d6 3', '']) await assert.rejects(call('dice-roller', { input }), ToolError);

  const flips = await data('coin-flip', { count: 200 });
  assert.equal(flips.heads + flips.tails, 200);
  assert.ok(flips.heads > 0 && flips.tails > 0);
});

test('string, PIN, secret and passphrase generators', async () => {
  assert.match((await call('random-string', {})).text, /^[A-Za-z0-9]{24}$/);
  assert.match((await call('random-string', { length: 40, alphabet: 'base32' })).text, /^[A-Z2-7]{40}$/);
  const custom = await data('random-string', { length: 64, alphabet: 'custom', characters: 'aabbc' });
  assert.match(custom.strings[0], /^[abc]{64}$/);
  assert.equal(custom.alphabetSize, 3);
  assert.equal((await data('random-string', { length: 10, alphabet: 'hex' })).entropyBits, 40);
  await assert.rejects(call('random-string', { alphabet: 'custom', characters: 'a' }), ToolError);
  await assert.rejects(call('random-string', { length: 0 }), ToolError);

  assert.match((await call('random-hex', {})).text, /^[0-9a-f]{32}$/);
  assert.equal((await call('random-hex', { length: 7, count: 3 })).text.split('\n').length, 3);
  assert.match((await call('pin-generator', {})).text, /^\d{6}$/);
  assert.match((await call('pin-generator', { length: 4 })).text, /^\d{4}$/);

  assert.match((await call('secret-generator', {})).text, /^[0-9a-f]{64}$/);
  assert.match((await call('secret-generator', { bytes: 32, encoding: 'base64url' })).text, /^[A-Za-z0-9_-]{43}$/);
  assert.match((await call('random-base64', { bytes: 16 })).text, /^[A-Za-z0-9+/]{22}==$/);
  await assert.rejects(call('secret-generator', { bytes: 0 }), ToolError);

  const phrase = await data('passphrase-generator', {});
  assert.match(phrase.passphrases[0], /^[a-z]{3,8}(-[a-z]{3,8}){5}$/);
  assert.deepEqual([phrase.wordlistSize, phrase.entropyBits], [1024, 60]);
  assert.match((await call('passphrase-generator', { words: 4, separator: ' ', capitalize: true })).text, /^([A-Z][a-z]+ ){3}[A-Z][a-z]+$/);
  // 2400 draws from 1024 words: far more than a handful of distinct words must appear.
  const many = (await call('passphrase-generator', { words: 24, count: 100 })).text.split(/[-\n]/);
  assert.ok(new Set(many).size > 700);
  await assert.rejects(call('passphrase-generator', { words: 2 }), ToolError);
});

test('totp-generator matches the RFC 6238 test vectors', async () => {
  const seed = (length: number) => Buffer.from('12345678901234567890123456789012345678901234567890123456789012345'.slice(0, length)).toString('hex');
  const vectors: [number, string, string, string][] = [
    [59, '94287082', '46119246', '90693936'],
    [1111111109, '07081804', '68084774', '25091201'],
    [1111111111, '14050471', '67062674', '99943326'],
    [1234567890, '89005924', '91819424', '93441116'],
    [2000000000, '69279037', '90698825', '38618901'],
    [20000000000, '65353130', '77737706', '47863826'],
  ];
  for (const [time, sha1, sha256, sha512] of vectors) {
    const code = async (algorithm: string, length: number) =>
      (await call('totp-generator', { secret: seed(length), secretFormat: 'hex', algorithm, digits: 8, time })).text;
    assert.equal(await code('SHA-1', 20), sha1);
    assert.equal(await code('SHA-256', 32), sha256);
    assert.equal(await code('SHA-512', 64), sha512);
  }
  // The same SHA-1 seed in Base32, as authenticator apps show it; six digits are the last six of the eight.
  const base32 = await data('totp-generator', { secret: 'gezd gnbv gy3t qojq gezd gnbv gy3t qojq', time: 59 });
  assert.deepEqual([base32.code, base32.counter, base32.validUntil, base32.secondsRemaining], ['287082', 1, 60, 1]);
  assert.match((await call('totp-generator', { secret: 'GEZDGNBVGY3TQOJQ' })).text, /^\d{6}$/);
  await assert.rejects(call('totp-generator', { secret: 'not base32!' }), ToolError);
  await assert.rejects(call('totp-generator', { secret: '' }), ToolError);
  await assert.rejects(call('totp-generator', { secret: 'GEZDGNBV', digits: 9 }), ToolError);
});

test('encrypt-text and decrypt-text round-trip and fail cleanly', async () => {
  const plain = 'héllo ✓\nsecond line';
  const message = (await call('encrypt-text', { input: plain, password: 'correct horse' })).text;
  assert.match(message, /^gkenc1\.600000\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$/);
  assert.notEqual(message, (await call('encrypt-text', { input: plain, password: 'correct horse' })).text);
  assert.equal((await call('decrypt-text', { input: message, password: 'correct horse' })).text, plain);
  assert.equal((await call('decrypt-text', { input: (await call('encrypt-text', { input: '', password: 'p' })).text, password: 'p' })).text, '');

  // The documented format, opened with an independent implementation.
  const [tag, rounds, salt, iv, sealed] = message.split('.') as [string, string, string, string, string];
  const body = Buffer.from(sealed, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', pbkdf2Sync('correct horse', Buffer.from(salt, 'base64url'), Number(rounds), 32, 'sha256'), Buffer.from(iv, 'base64url'));
  decipher.setAAD(Buffer.from(`${tag}.${rounds}`));
  decipher.setAuthTag(body.subarray(body.length - 16));
  assert.equal(Buffer.concat([decipher.update(body.subarray(0, body.length - 16)), decipher.final()]).toString('utf8'), plain);

  // A message from an earlier run must stay readable.
  const fixed = 'gkenc1.600000.YmaBAsDWHSLILC_GW9nVpw.gLL5UOPACUypYOyE.IqyORlBqW2t8Z5IqFqnlGU-A_34cxsDqVnk';
  assert.equal((await call('decrypt-text', { input: fixed, password: 'pw' })).text, 'héllo ✓');

  await assert.rejects(call('decrypt-text', { input: message, password: 'wrong' }), /password is wrong/);
  // Change the first character of the sealed part. (The last character can carry unused
  // padding bits, so changing it does not always change the bytes.)
  const at = message.lastIndexOf('.') + 1;
  const tampered = message.slice(0, at) + (message[at] === 'A' ? 'B' : 'A') + message.slice(at + 1);
  await assert.rejects(call('decrypt-text', { input: tampered, password: 'correct horse' }), ToolError);
  await assert.rejects(call('decrypt-text', { input: message.replace('.600000.', '.600001.'), password: 'correct horse' }), ToolError);
  for (const input of ['hello', 'gkenc1.600000.a.b', 'gkenc1.99999999999.AAAA.AAAA.AAAA', 'other.1.AAAA.AAAA.AAAA']) {
    await assert.rejects(call('decrypt-text', { input, password: 'x' }), ToolError);
  }
  await assert.rejects(call('encrypt-text', { input: 'x', password: '' }), ToolError);
});

/** Split an SSH wire-format buffer into its length-prefixed strings. */
function sshFields(blob: Buffer): Buffer[] {
  const fields: Buffer[] = [];
  for (let offset = 0; offset < blob.length;) {
    const length = blob.readUInt32BE(offset);
    fields.push(blob.subarray(offset + 4, offset + 4 + length));
    offset += 4 + length;
  }
  return fields;
}

test('key generators export working PEM keys', async () => {
  for (const args of [{}, { type: 'ecdsa' }, { type: 'ecdsa', curve: 'P-384' }, { type: 'rsa', bits: 2048 }]) {
    const pair = await data('key-pair-generator', args);
    assert.match(pair.privateKey, /^-----BEGIN PRIVATE KEY-----\n[A-Za-z0-9+/=\n]+\n-----END PRIVATE KEY-----$/);
    assert.ok(pair.privateKey.split('\n').every((line: string) => line.length <= 64));
    const privateKey = createPrivateKey(pair.privateKey);
    const publicKey = createPublicKey(pair.publicKey);
    assert.equal(createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }), publicKey.export({ type: 'spki', format: 'pem' }));
    const message = Buffer.from('signed by a generated key');
    const digest = privateKey.asymmetricKeyType === 'ed25519' ? null : 'sha256';
    assert.ok(verify(digest, message, publicKey, sign(digest, message, privateKey)));
  }
  const rsa = createPublicKey((await data('rsa-key-generator', { bits: 2048 })).publicKey);
  assert.deepEqual([rsa.asymmetricKeyType, rsa.asymmetricKeyDetails?.modulusLength, rsa.asymmetricKeyDetails?.publicExponent], ['rsa', 2048, 65537n]);
  await assert.rejects(call('rsa-key-generator', { bits: 1024 }), ToolError);
});

test('ssh-key-generator writes OpenSSH public keys and an OpenSSH Ed25519 private key', async () => {
  const ed = await data('ssh-key-generator', { comment: 'me@host' });
  const [kind, encoded, comment] = ed.publicKey.split(' ');
  assert.deepEqual([kind, comment], ['ssh-ed25519', 'me@host']);
  const blob = Buffer.from(encoded, 'base64');
  const [name, point] = sshFields(blob);
  assert.equal(name!.toString(), 'ssh-ed25519');
  assert.equal(point!.length, 32);
  assert.equal(blob.length, 4 + 11 + 4 + 32);
  assert.match(ed.fingerprint, /^SHA256:[A-Za-z0-9+/]{43}$/);

  // openssh-key-v1: magic, cipher "none", kdf "none", no kdf options, one key, public blob, private section.
  const lines = ed.privateKey.split('\n');
  assert.equal(lines[0], '-----BEGIN OPENSSH PRIVATE KEY-----');
  assert.equal(lines.at(-1), '-----END OPENSSH PRIVATE KEY-----');
  const container = Buffer.from(lines.slice(1, -1).join(''), 'base64');
  assert.equal(container.subarray(0, 15).toString('latin1'), 'openssh-key-v1\0');
  const cipher = sshFields(container.subarray(15, 15 + 8 + 8 + 4));
  assert.deepEqual(cipher.map(String), ['none', 'none', '']);
  assert.equal(container.readUInt32BE(35), 1);
  const [publicBlob, section] = sshFields(container.subarray(39));
  assert.deepEqual(publicBlob, blob);
  assert.equal(section!.length % 8, 0);
  assert.equal(section!.readUInt32BE(0), section!.readUInt32BE(4));
  const [type, pub, secretKey, note, ...rest] = sshFields(section!.subarray(8, 8 + 4 + 11 + 4 + 32 + 4 + 64 + 4 + 7));
  assert.deepEqual([type!.toString(), note!.toString(), rest.length], ['ssh-ed25519', 'me@host', 0]);
  assert.deepEqual(pub, point);
  assert.deepEqual(secretKey!.subarray(32), point);
  const padding = section!.subarray(8 + 4 + 11 + 4 + 32 + 4 + 64 + 4 + 7);
  assert.deepEqual([...padding], Array.from({ length: padding.length }, (_, i) => i + 1));
  // The seed in the container must be the private key of the advertised public key.
  const seedKey = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), secretKey!.subarray(0, 32)]), format: 'der', type: 'pkcs8' });
  assert.deepEqual(createPublicKey(seedKey).export({ type: 'spki', format: 'der' }).subarray(12), point);

  const rsa = await data('ssh-key-generator', { type: 'rsa', bits: 2048 });
  const [rsaName, e, n] = sshFields(Buffer.from(rsa.publicKey.split(' ')[1], 'base64'));
  assert.equal(rsaName!.toString(), 'ssh-rsa');
  assert.deepEqual([...e!], [1, 0, 1]);
  // A 2048-bit modulus has its top bit set, so the mpint carries a leading zero byte.
  assert.deepEqual([n!.length, n![0], n![1]! >= 0x80], [257, 0, true]);
  const jwk = createPrivateKey(rsa.privateKey).export({ format: 'jwk' });
  assert.deepEqual(n!.subarray(1), Buffer.from(jwk.n!, 'base64url'));

  const ec = await data('ssh-key-generator', { type: 'ecdsa' });
  assert.equal(ec.publicKey.split(' ').length, 2);
  const [ecName, curve, q] = sshFields(Buffer.from(ec.publicKey.split(' ')[1], 'base64'));
  assert.deepEqual([ecName!.toString(), curve!.toString(), q!.length, q![0]], ['ecdsa-sha2-nistp256', 'nistp256', 65, 4]);
  const ecJwk = createPrivateKey(ec.privateKey).export({ format: 'jwk' });
  assert.deepEqual(q!.subarray(1), Buffer.concat([Buffer.from(ecJwk.x!, 'base64url'), Buffer.from(ecJwk.y!, 'base64url')]));
  await assert.rejects(call('ssh-key-generator', { comment: 'a\nb' }), ToolError);
});

test('password-strength-checker checks known breaches only when asked, sending just the first 5 characters of the SHA-1', async () => {
  const { createHash } = await import('node:crypto');
  const { countInRange, sha1Hex, fetchPwnedRange } = await import('../src/engines/convert/pwned.ts');
  const tool = getTool('password-strength-checker')!;
  const hash = createHash('sha1').update('P@ssw0rd', 'utf8').digest('hex').toUpperCase();
  assert.equal(await sha1Hex('P@ssw0rd'), hash);
  assert.equal(await sha1Hex('pässwörd'), createHash('sha1').update('pässwörd', 'utf8').digest('hex').toUpperCase());

  const asked: string[] = [];
  const range = (lines: string) => ({ pwnedRange: async (prefix: string) => { asked.push(prefix); return lines; } });
  // A padded answer: the real line, a fake with count 0, and a neighbour.
  const found = range(`${hash.slice(5)}:52\r\n${'0'.repeat(35)}:0\r\n${'1'.repeat(35)}:7`);

  // Off by default: no request at all, and no breaches key.
  const plain = await runTool(tool, { password: 'P@ssw0rd' }, found);
  assert.equal(asked.length, 0);
  assert.equal((plain.data as Record<string, unknown>).breaches, undefined);

  const leaked = await runTool(tool, { password: 'P@ssw0rd', checkBreaches: true }, found);
  assert.deepEqual(asked, [hash.slice(0, 5)]);
  assert.equal((leaked.data as Record<string, unknown>).breaches, 52);
  assert.match(leaked.text, /^Known breaches: Found 52 times in known breaches: don't use it\. \(checked with Have I Been Pwned’s Pwned Passwords; only the first 5 characters of its SHA-1 were sent\)$/m);
  assert.match(leaked.text, /It has leaked/);

  // Only padding (count 0) under the prefix: not found.
  const clean = await runTool(tool, { password: 'P@ssw0rd', checkBreaches: true }, range(`${hash.slice(5)}:0\n${'1'.repeat(35)}:7`));
  assert.equal((clean.data as Record<string, unknown>).breaches, 0);
  assert.match(clean.text, /Not found in known breaches\. That does not make it safe/);
  assert.equal(countInRange(`${hash.slice(5).toLowerCase()}:3`, hash.slice(5)), 3);

  // A failing service, or none at all, is reported as such.
  await assert.rejects(runTool(tool, { password: 'x', checkBreaches: true }, { pwnedRange: async () => { throw new Error('offline'); } }), /Could not check known breaches: offline/);
  await assert.rejects(runTool(tool, { password: 'x', checkBreaches: true }, {}), (error: Error) => error instanceof ToolError && /needs "pwnedRange" support/.test(error.message));

  // The direct request the CLI makes: the prefix only, padded, with a User-Agent naming the site and nobody else.
  let request: { url: string; headers: Headers } | undefined;
  const fake = (async (url: string, init: RequestInit) => { request = { url, headers: new Headers(init.headers) }; return new Response('ABC:1'); }) as unknown as typeof fetch;
  assert.equal(await fetchPwnedRange('5BAA6', fake), 'ABC:1');
  assert.equal(request?.url, 'https://api.pwnedpasswords.com/range/5BAA6');
  assert.equal(request?.headers.get('Add-Padding'), 'true');
  assert.equal(request?.headers.get('User-Agent'), 'Gruntkit password checker (+https://gruntkit.com)');
  await assert.rejects(fetchPwnedRange('5baa6', fake), /5 hex characters/);
});
