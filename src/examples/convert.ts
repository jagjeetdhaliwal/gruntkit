import type { Examples } from './types.ts';

// RFC 6238 appendix B: the SHA-1 seed is the ASCII "12345678901234567890" (Base32 below);
// the SHA-256 seed is "12345678901234567890123456789012" (hex below).
const RFC6238_SHA1 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const RFC6238_SHA256_HEX = '3132333435363738393031323334353637383930313233343536373839303132';

// "Meet at noon" encrypted with password "correct horse" by Node's own crypto, not by encrypt-text:
// PBKDF2-HMAC-SHA256 1000 rounds, salt 00..0f, IV 10..1b, AES-256-GCM with additional data "gkenc1.1000".
const SEALED = 'gkenc1.1000.AAECAwQFBgcICQoLDA0ODw.EBESExQVFhcYGRob.s3q2G7BCpvv9jETPSquMoz5rWQeekk9HR2RhPw';

const B64 = '[A-Za-z0-9+/]';

export const convertExamples: Examples = {
  'unit-converter': [
    { args: { value: 5, from: 'mi', to: 'km' }, expect: { text: '5 mi (mile) = 8.04672 km (kilometre)', data: { category: 'length', result: '8.04672', exact: true } }, source: 'mile = 1609.344 m exactly' },
    { title: 'English unit names work too', args: { value: 100, from: 'celsius', to: 'fahrenheit' }, expect: { text: '100 C (degree Celsius) = 212 F (degree Fahrenheit)' }, source: 'F = C x 9/5 + 32' },
    { title: 'units of different kinds are an error', args: { value: 1, from: 'kg', to: 'm' }, expect: { error: 'measure different things' } },
    { title: 'a lower-case b is bits: 100 Mb broadband in megabytes', args: { value: 100, from: 'Mb', to: 'MB' }, expect: { text: '100 Mbit (megabit) = 12.5 MB (megabyte)' }, source: '100 million bits / 8 = 12.5 million bytes' },
  ],
  'length-converter': [
    { args: { value: 12, from: 'in', to: 'cm' }, expect: { text: '12 in (inch) = 30.48 cm (centimetre)' }, source: 'inch = 2.54 cm exactly' },
    { title: 'a mass unit is not a length', args: { value: 1, from: 'kg', to: 'm' }, expect: { error: 'Unknown length unit "kg"' } },
  ],
  'feet-inches-to-cm': [
    { args: { feet: 5, inches: 10 }, expect: { text: '5 ft 10 in = 177.8 cm\n= 1.778 m\n= 70 in' }, source: '70 × 2.54 = 177.8' },
    { title: 'half an inch', args: { feet: 6, inches: 0.5 }, expect: { data: { cm: '184.15', m: '1.8415', totalInches: '72.5' } }, source: '72.5 × 2.54 = 184.15' },
    { title: 'centimetres back to feet and inches', args: { cm: 180 }, expect: { text: '180 cm = 5 ft 10.9 in\n= 5 ft 10.8661417323 in\n= 70.8661417323 in' }, source: '180 / 2.54 = 70.866141732...' },
    { title: 'rounding carries into the next foot', args: { cm: 182.8 }, expect: { data: { rounded: '6 ft 0 in', feet: 5, inches: '11.968503937' } }, source: '182.8 / 2.54 = 71.9685...' },
    { title: 'a height is needed', args: {}, expect: { error: 'Give a height' } },
  ],
  'weight-converter': [
    { title: 'kilograms to pounds', args: { value: 70, from: 'kg', to: 'lb' }, expect: { text: '70 kg (kilogram) = 154.323583529 lb (pound)' }, source: 'Python Fraction 70 / 0.45359237 = 154.3235835294...' },
    { title: 'pounds to kilograms', args: { value: 150, from: 'lb', to: 'kg' }, expect: { text: '150 lb (pound) = 68.0388555 kg (kilogram)' }, source: '150 x 0.45359237 exactly' },
    { args: { value: 1, from: 'lb', to: 'g' }, expect: { text: '1 lb (pound) = 453.59237 g (gram)' }, source: 'pound = 0.45359237 kg exactly' },
    { args: { value: 1, from: 'stone', to: 'kg' }, expect: { data: { result: '6.35029318', exact: true } }, source: '14 x 0.45359237 (Python Fraction)' },
  ],
  'area-converter': [
    { args: { value: 1, from: 'ac', to: 'm2' }, expect: { text: '1 ac (acre) = 4046.8564224 m2 (square metre)' }, source: '43560 ft2 x 0.3048^2 (Python Fraction)' },
  ],
  'volume-converter': [
    { title: 'millilitres to US fluid ounces', args: { value: 500, from: 'mL', to: 'floz' }, expect: { text: '500 mL (millilitre) = 16.9070113509 floz (US fluid ounce)' }, source: 'Python Fraction 500 / 29.5735295625 = 16.90701135...' },
    { args: { value: 1, from: 'gal', to: 'L' }, expect: { text: '1 gal (US gallon) = 3.785411784 L (litre)' }, source: '231 in3 x 0.254^3 dm3 (Python Fraction)' },
    { title: 'plurals work too', args: { value: 2, from: 'cups', to: 'mL' }, expect: { text: '2 cup (US cup) = 473.176473 mL (millilitre)' }, source: '2 x 231 in3 / 16 x 0.254^3 dm3 (Python Fraction)' },
  ],
  'speed-converter': [
    { args: { value: 100, from: 'km/h', to: 'mph' }, expect: { data: { result: '62.1371192237', exact: false } }, source: 'Python Decimal 100000/1609.344 = 62.13711922373339...' },
  ],
  'temperature-converter': [
    { args: { value: 98.6, from: 'F', to: 'C' }, expect: { text: '98.6 F (degree Fahrenheit) = 37 C (degree Celsius)' }, source: '(98.6 - 32) x 5/9' },
    { args: { value: -40, from: 'C', to: 'F' }, expect: { data: { result: '-40' } }, source: 'the scales cross at -40' },
    { title: 'below absolute zero is an error', args: { value: -300, from: 'C', to: 'K' }, expect: { error: 'below absolute zero' } },
  ],
  'angle-converter': [
    { args: { value: '180', from: 'deg', to: 'rad' }, expect: { text: '180 deg (degree) = 3.14159265359 rad (radian)\n= π rad exactly' }, source: 'π to 12 digits' },
    { title: 'radians typed as a multiple of π', args: { value: 'π/3', from: 'rad', to: 'deg' }, expect: { text: 'π/3 rad (radian) = 60 deg (degree)' }, source: '180 / 3' },
    { title: 'degrees to radians, also as a multiple of π', args: { value: '45', from: 'deg', to: 'rad' }, expect: { text: '45 deg (degree) = 0.785398163397 rad (radian)\n= π/4 rad exactly' }, source: '45 / 180 = 1/4' },
    { title: 'a radian in degrees', args: { value: '1', from: 'rad', to: 'deg' }, expect: { data: { result: '57.2957795131' } }, source: 'Python math.degrees(1)' },
    { title: 'gradians', args: { value: '90', from: 'degrees', to: 'grad' }, expect: { data: { result: '100', exact: true } }, source: 'by hand: 100 gradians to a right angle' },
    { title: 'the degree sign and the prime for arcminutes', args: { value: '1.5', from: '°', to: '′' }, expect: { text: '1.5 deg (degree) = 90 arcmin (minute of arc)' }, source: 'by hand: 60 arcminutes to a degree' },
  ],
  'bytes-converter': [
    { args: { value: 1, from: 'GiB', to: 'MB' }, expect: { text: '1 GiB (gibibyte) = 1073.741824 MB (megabyte)' }, source: '2^30 / 10^6' },
    { args: { value: 8, from: 'Mbit', to: 'kB' }, expect: { data: { result: '1000' } }, source: '8,000,000 bits / 8 / 1000' },
    { title: 'past petabytes', args: { value: 1, from: 'EiB', to: 'PB' }, expect: { data: { result: '1152.92150461' } }, source: 'Python 2**60 / 10**15 = 1152.921504606847' },
  ],
  'time-calculator': [
    {
      args: { input: '1h 30m + 45m - 20s' },
      expect: { text: '2:14:40 (hours:minutes:seconds)\ntotal seconds: 8080\ntotal minutes: 134.666666667\ntotal hours: 2.24444444444' },
      source: 'by hand: 5400 + 2700 - 20 = 8080 s',
    },
    { title: 'clock notation, going negative', args: { input: '0:30 - 1:15:30' }, expect: { data: { clock: '-0:45:30', negative: true, totalSeconds: -2730 } }, source: 'by hand' },
    { title: 'a timesheet, one duration per line', args: { input: '8:45\n7:30\n9:15' }, expect: { data: { clock: '25:30:00', totalHours: 25.5 } }, source: 'by hand: 525 + 450 + 555 = 1530 minutes' },
    { title: 'unit words', args: { input: '1 hour 20 minutes + 2 hours' }, expect: { data: { clock: '3:20:00' } }, source: 'by hand' },
    { title: 'a dangling operator is an error', args: { input: '1h +' }, expect: { error: 'ends with an operator' } },
  ],
  'date-difference': [
    {
      args: { from: '2000-01-01', to: '2024-03-15' },
      expect: { text: '24 years, 2 months, 14 days\ntotal days: 8840\nweeks: 1262 weeks, 6 days' },
      source: 'Python date subtraction (8840 days)',
    },
    { title: 'end before start', args: { from: '2024-03-01', to: '2024-01-31' }, expect: { data: { direction: 'backward', totalDays: -30, months: 1, days: 1 } }, source: 'by hand: Jan 31 + 1 month = Feb 29, + 1 day' },
    { title: 'a date that does not exist is an error', args: { from: '2023-02-29', to: '2024-01-01' }, expect: { error: 'has no day 29' } },
  ],
  'add-days': [
    { args: { input: '2026-12-10', amount: 30 }, expect: { text: '2027-01-09 (Saturday)' }, source: 'Python date + timedelta(30)' },
    { title: 'month steps clamp to the month end', args: { input: '2024-01-31', amount: 1, unit: 'months' }, expect: { text: '2024-02-29 (Thursday)' }, source: 'Python date(2024, 2, 29).strftime("%A")' },
    { args: { input: '2026-03-01', amount: -2, unit: 'weeks' }, expect: { data: { date: '2026-02-15', weekday: 'Sunday' } }, source: 'by hand' },
    ...([[30, '2026-02-14 (Saturday)'], [45, '2026-03-01 (Sunday)'], [60, '2026-03-16 (Monday)'], [90, '2026-04-15 (Wednesday)'], [180, '2026-07-14 (Tuesday)']] as const).map(([amount, text]) => (
      { title: `${amount} days from 15 January 2026`, args: { input: '2026-01-15', amount }, expect: { text }, source: 'Python date(2026, 1, 15) + timedelta(days)' })),
  ],
  'duration-calculator': [
    {
      args: { start: '2026-01-01T00:00:00Z', end: '2026-01-02T01:02:03.5Z' },
      expect: { contains: ['1 day, 1 hour, 2 minutes, 3.5 seconds', 'ISO 8601: P1DT1H2M3.5S', 'total seconds: 90123.5'], data: { days: 1, hours: 1, minutes: 2, seconds: 3, milliseconds: 500 } },
      source: 'by hand: 86400 + 3600 + 120 + 3.5',
    },
    { title: 'offsets are honoured', args: { start: '2026-06-01T09:00+02:00', end: '2026-06-01T09:00Z' }, expect: { data: { iso8601: 'PT2H', totalHours: 2 } }, source: 'by hand' },
    {
      title: 'a time with no offset is read in the zone given',
      args: { start: '2026-12-31T23:00:00Z', end: '2027-01-01T00:00', zone: 'America/New_York' },
      expect: { text: '6 hours\nISO 8601: PT6H\ntotal seconds: 21600\ntotal minutes: 360\ntotal hours: 6\ntotal days: 0.25\nend read in America/New_York (no offset was given; set zone, or add an offset such as -05:00, for another zone)', data: { end: '2027-01-01T05:00:00.000Z', zone: 'America/New_York' } },
      source: 'Python zoneinfo: midnight in New York on 1 January is 05:00 UTC (EST, -05:00)',
    },
  ],
  'relative-time': [
    { args: { input: '2026-03-01T00:00:00Z', now: '2026-01-15T00:00:00Z' }, expect: { text: 'in 1 month' }, source: 'by hand: Jan 15 + 2 months is after Mar 1, so one whole month' },
    { args: { input: '2026-12-10T10:00:00Z', now: '2026-12-10T12:59:59Z' }, expect: { text: '2 hours ago', data: { direction: 'past', seconds: -10799 } }, source: 'by hand' },
  ],
  'week-number': [
    { args: { input: '2026-12-10' }, expect: { data: { week: 50, weekYear: 2026, isoWeekDate: '2026-W50-4', weekday: 'Thursday', dayOfYear: 344, weekStart: '2026-12-07', weekEnd: '2026-12-13' } }, source: 'Python date.isocalendar()' },
    { title: 'early January can belong to the previous ISO year', args: { input: '2021-01-03' }, expect: { contains: ['ISO week 53 of 2020 (2020-W53-7)'] }, source: 'Python date.isocalendar()' },
  ],
  'iso-8601-formatter': [
    {
      args: { input: '1700000000', timeZone: 'Asia/Tokyo' },
      expect: { data: { utc: '2023-11-14T22:13:20Z', local: '2023-11-15T07:13:20+09:00', basic: '20231115T071320+0900', weekDate: '2023-W46-3', ordinalDate: '2023-319', unixMilliseconds: 1700000000000 } },
      source: 'Python datetime.fromtimestamp(1700000000, ZoneInfo("Asia/Tokyo"))',
    },
    { title: 'an unknown zone is an error', args: { input: '2026-01-01T00:00Z', timeZone: 'Mars/Olympus' }, expect: { error: 'Unknown time zone' } },
  ],
  'working-days': [
    { args: { from: '2026-12-01', to: '2026-12-31', holidays: '2026-12-25' }, expect: { text: 'working days: 22\ncalendar days: 31\nweekend days: 8\nholidays excluded: 1' }, source: 'Python loop over the dates' },
    { title: 'dates the wrong way round are an error', args: { from: '2026-12-31', to: '2026-12-01' }, expect: { error: 'before "from"' } },
  ],
  'timezone-converter': [
    {
      args: { input: '2026-07-01T09:00', from: 'America/New_York', to: 'Europe/London, Asia/Tokyo' },
      expect: { matches: '^America/New_York  Wed 1 Jul 2026, 9:00 am EDT +2026-07-01T09:00:00-04:00\\nEurope/London     Wed 1 Jul 2026, 2:00 pm BST +2026-07-01T14:00:00\\+01:00\\nAsia/Tokyo        Wed 1 Jul 2026, 10:00 pm \\S+ +2026-07-01T22:00:00\\+09:00$', data: { utc: '2026-07-01T13:00:00.000Z', zones: [{ readable: 'Wed 1 Jul 2026, 9:00 am EDT', local: '2026-07-01T09:00:00-04:00', weekday: 'Wednesday' }, { abbreviation: 'BST' }, { local: '2026-07-01T22:00:00+09:00' }] } },
      source: 'Python zoneinfo',
    },
    { title: 'a time skipped by a DST change is an error', args: { input: '2026-03-08T02:30', from: 'America/New_York', to: 'UTC' }, expect: { error: 'does not exist' }, source: 'US clocks jump 02:00 -> 03:00 on 2026-03-08' },
    {
      title: 'abbreviations are read as the zones people mean, with daylight saving',
      args: { input: '2026-07-01T09:00', from: 'Europe/London', to: 'BST, EST' },
      expect: { contains: ['America/New_York  Wed 1 Jul 2026, 4:00 am EDT  2026-07-01T04:00:00-04:00', 'note: BST was read as Europe/London', 'EST names only half the year'], data: { zones: [{ timeZone: 'Europe/London', utcOffset: '+01:00' }, { timeZone: 'America/New_York', utcOffset: '-04:00' }] } },
      source: 'Python zoneinfo',
    },
    { title: 'an ambiguous abbreviation is refused with the choices', args: { input: '2026-07-01T09:00', from: 'IST', to: 'UTC' }, expect: { error: 'India (Asia/Kolkata' } },
    {
      title: 'a time of day alone is today in the from zone',
      args: { input: '9:30 pm', from: 'America/Los_Angeles', to: 'America/New_York' },
      expect: { matches: '^America/Los_Angeles  \\w{3} \\d+ \\w{3} \\d{4}, 9:30 pm P[DS]T  +\\d{4}-\\d{2}-\\d{2}T21:30:00-0[78]:00\\nAmerica/New_York     \\w{3} \\d+ \\w{3} \\d{4}, 12:30 am E[DS]T  +\\d{4}-\\d{2}-\\d{2}T00:30:00-0[45]:00\\nnote: 9:30 pm was read as today, \\d{4}-\\d{2}-\\d{2}, in America/Los_Angeles$' },
      source: 'by hand: New York is 3 hours ahead of Los Angeles all year, so 21:30 there is 00:30 the next day',
    },
    // One or two for each pair of zones an alias page opens on (pst-to-est and the rest), at a stated time: those
    // pages open on the current time, which no worked example can show.
    {
      title: 'Los Angeles to New York in winter, when both are on standard time (PST to EST)',
      args: { input: '2026-01-15T09:00', from: 'America/Los_Angeles', to: 'America/New_York' },
      expect: { matches: '^America/Los_Angeles +Thu 15 Jan 2026, 9:00 am PST +2026-01-15T09:00:00-08:00\\nAmerica/New_York +Thu 15 Jan 2026, 12:00 pm EST +2026-01-15T12:00:00-05:00$', data: { utc: '2026-01-15T17:00:00.000Z', zones: [{ local: '2026-01-15T09:00:00-08:00' }, { local: '2026-01-15T12:00:00-05:00' }] } },
      source: 'Python zoneinfo',
    },
    {
      title: 'Los Angeles to New York in summer, when both are on daylight time (PDT to EDT)',
      args: { input: '2026-07-15T09:00', from: 'America/Los_Angeles', to: 'America/New_York' },
      expect: { matches: '^America/Los_Angeles +Wed 15 Jul 2026, 9:00 am PDT +2026-07-15T09:00:00-07:00\\nAmerica/New_York +Wed 15 Jul 2026, 12:00 pm EDT +2026-07-15T12:00:00-04:00$', data: { utc: '2026-07-15T16:00:00.000Z', zones: [{ local: '2026-07-15T09:00:00-07:00' }, { local: '2026-07-15T12:00:00-04:00' }] } },
      source: 'Python zoneinfo',
    },
    {
      title: 'New York to India in winter: 10 hours 30 minutes ahead of EST',
      args: { input: '2026-01-15T09:00', from: 'America/New_York', to: 'Asia/Kolkata' },
      expect: { matches: '^America/New_York +Thu 15 Jan 2026, 9:00 am EST +2026-01-15T09:00:00-05:00\\nAsia/Kolkata +Thu 15 Jan 2026, 7:30 pm \\S+ +2026-01-15T19:30:00\\+05:30$', data: { utc: '2026-01-15T14:00:00.000Z', zones: [{ local: '2026-01-15T09:00:00-05:00' }, { local: '2026-01-15T19:30:00+05:30' }] } },
      source: 'Python zoneinfo',
    },
    {
      title: 'New York to India in summer: 9 hours 30 minutes ahead of EDT',
      args: { input: '2026-07-15T09:00', from: 'America/New_York', to: 'Asia/Kolkata' },
      expect: { matches: '^America/New_York +Wed 15 Jul 2026, 9:00 am EDT +2026-07-15T09:00:00-04:00\\nAsia/Kolkata +Wed 15 Jul 2026, 6:30 pm \\S+ +2026-07-15T18:30:00\\+05:30$', data: { utc: '2026-07-15T13:00:00.000Z', zones: [{ local: '2026-07-15T09:00:00-04:00' }, { local: '2026-07-15T18:30:00+05:30' }] } },
      source: 'Python zoneinfo',
    },
    {
      title: 'Los Angeles to India in winter: 13 hours 30 minutes ahead of PST',
      args: { input: '2026-01-15T09:00', from: 'America/Los_Angeles', to: 'Asia/Kolkata' },
      expect: { matches: '^America/Los_Angeles +Thu 15 Jan 2026, 9:00 am PST +2026-01-15T09:00:00-08:00\\nAsia/Kolkata +Thu 15 Jan 2026, 10:30 pm \\S+ +2026-01-15T22:30:00\\+05:30$', data: { utc: '2026-01-15T17:00:00.000Z', zones: [{ local: '2026-01-15T09:00:00-08:00' }, { local: '2026-01-15T22:30:00+05:30' }] } },
      source: 'Python zoneinfo',
    },
    {
      title: 'Los Angeles to India in summer: 12 hours 30 minutes ahead of PDT',
      args: { input: '2026-07-15T09:00', from: 'America/Los_Angeles', to: 'Asia/Kolkata' },
      expect: { matches: '^America/Los_Angeles +Wed 15 Jul 2026, 9:00 am PDT +2026-07-15T09:00:00-07:00\\nAsia/Kolkata +Wed 15 Jul 2026, 9:30 pm \\S+ +2026-07-15T21:30:00\\+05:30$', data: { utc: '2026-07-15T16:00:00.000Z', zones: [{ local: '2026-07-15T09:00:00-07:00' }, { local: '2026-07-15T21:30:00+05:30' }] } },
      source: 'Python zoneinfo',
    },
    {
      title: 'Chicago to New York: one hour ahead all year',
      args: { input: '2026-01-15T09:00', from: 'America/Chicago', to: 'America/New_York' },
      expect: { matches: '^America/Chicago +Thu 15 Jan 2026, 9:00 am CST +2026-01-15T09:00:00-06:00\\nAmerica/New_York +Thu 15 Jan 2026, 10:00 am EST +2026-01-15T10:00:00-05:00$', data: { utc: '2026-01-15T15:00:00.000Z', zones: [{ local: '2026-01-15T09:00:00-06:00' }, { local: '2026-01-15T10:00:00-05:00' }] } },
      source: 'Python zoneinfo',
    },
    {
      title: 'UTC to New York in winter: EST is 5 hours behind',
      args: { input: '2026-01-15T14:00', from: 'UTC', to: 'America/New_York' },
      expect: { matches: '^UTC +Thu 15 Jan 2026, 2:00 pm \\S+ +2026-01-15T14:00:00\\+00:00\\nAmerica/New_York +Thu 15 Jan 2026, 9:00 am EST +2026-01-15T09:00:00-05:00$', data: { utc: '2026-01-15T14:00:00.000Z', zones: [{ local: '2026-01-15T14:00:00+00:00' }, { local: '2026-01-15T09:00:00-05:00' }] } },
      source: 'Python zoneinfo',
    },
    {
      title: 'UTC to New York in summer: EDT is 4 hours behind',
      args: { input: '2026-07-15T14:00', from: 'UTC', to: 'America/New_York' },
      expect: { matches: '^UTC +Wed 15 Jul 2026, 2:00 pm \\S+ +2026-07-15T14:00:00\\+00:00\\nAmerica/New_York +Wed 15 Jul 2026, 10:00 am EDT +2026-07-15T10:00:00-04:00$', data: { utc: '2026-07-15T14:00:00.000Z', zones: [{ local: '2026-07-15T14:00:00+00:00' }, { local: '2026-07-15T10:00:00-04:00' }] } },
      source: 'Python zoneinfo',
    },
    {
      title: 'GMT to India: 5 hours 30 minutes ahead all year',
      args: { input: '2026-01-15T09:00', from: 'GMT', to: 'Asia/Kolkata' },
      expect: { matches: '^GMT +Thu 15 Jan 2026, 9:00 am \\S+ +2026-01-15T09:00:00\\+00:00\\nAsia/Kolkata +Thu 15 Jan 2026, 2:30 pm \\S+ +2026-01-15T14:30:00\\+05:30$', data: { utc: '2026-01-15T09:00:00.000Z', zones: [{ local: '2026-01-15T09:00:00+00:00' }, { local: '2026-01-15T14:30:00+05:30' }] } },
      source: 'Python zoneinfo',
    },
  ],
  'world-clock': [
    {
      args: { zones: 'Europe/Paris, Asia/Kolkata', at: '2026-01-01T12:00:00Z' },
      expect: { data: { zones: [{ timeZone: 'Europe/Paris', local: '2026-01-01T13:00:00+01:00', weekday: 'Thursday' }, { timeZone: 'Asia/Kolkata', local: '2026-01-01T17:30:00+05:30', utcOffset: '+05:30' }] } },
      source: 'Python zoneinfo',
    },
  ],
  'random-number': [
    { title: 'random: checks shape only', args: { min: 1, max: 6, count: 3 }, expect: { matches: '^[1-6]\\n[1-6]\\n[1-6]$' } },
    { title: 'a range of one value', args: { min: 7, max: 7 }, expect: { text: '7' } },
    { title: 'too few values for unique draws is an error', args: { min: 1, max: 3, count: 4, unique: true }, expect: { error: 'Only 3 different numbers' } },
  ],
  'random-color': [
    { title: 'random: checks shape only', args: { count: 2 }, expect: { matches: '^#[0-9a-f]{6}\\n#[0-9a-f]{6}$' } },
    { args: { format: 'hsl' }, expect: { matches: '^hsl\\(\\d{1,3}, \\d{1,3}%, \\d{1,3}%\\)$' } },
  ],
  'random-name': [
    { title: 'random: checks shape only', args: { count: 2 }, expect: { matches: '^[A-Z][a-z]+ [A-Z][a-z]+\\n[A-Z][a-z]+ [A-Z][a-z]+$' } },
  ],
  'random-picker': [
    { title: 'random: checks shape only', args: { input: 'Ada\nAlan\nGrace', count: 2 }, expect: { matches: '^(Ada|Alan|Grace)\\n(Ada|Alan|Grace)$' } },
    { title: 'three raffle winners from eight names', args: { input: 'Amara\nBen\nChloé\nDev\nElif\nFinn\nGrace\nHiro', count: 3 }, expect: { matches: '^(Amara|Ben|Chloé|Dev|Elif|Finn|Grace|Hiro)\\n(Amara|Ben|Chloé|Dev|Elif|Finn|Grace|Hiro)\\n(Amara|Ben|Chloé|Dev|Elif|Finn|Grace|Hiro)$', data: { options: 8 } } },
    { title: 'more unique picks than options is an error', args: { input: 'a\nb', count: 3 }, expect: { error: 'Cannot pick 3' } },
  ],
  'dice-roller': [
    { title: 'random: checks shape only', args: { input: '2d6+3' }, expect: { matches: '^2d6 \\[[1-6], [1-6]\\] \\+ 3 = ([5-9]|1[0-5])$' } },
    { title: 'constants only', args: { input: '10 - 4' }, expect: { text: '10 - 4 = 6' } },
    { title: 'bad notation is an error', args: { input: '2x6' }, expect: { error: 'dice notation' } },
  ],
  'coin-flip': [
    { title: 'random: checks shape only', args: { count: 3 }, expect: { matches: '^(heads|tails)\\n(heads|tails)\\n(heads|tails)\\nheads: [0-3], tails: [0-3]$' } },
  ],
  'number-base-converter': [
    { args: { input: '255' }, expect: { text: 'binary: 11111111\noctal: 377\ndecimal: 255\nhex: ff' }, source: 'Python bin/oct/hex' },
    { title: 'binary to decimal', args: { input: '101101', from: 2, to: 10 }, expect: { text: '45' }, source: 'Python int("101101", 2)' },
    { title: 'prefix read automatically, big number', args: { input: '0xFFFFFFFFFFFFFFFFFF', to: 10 }, expect: { text: '4722366482869645213695' }, source: 'Python int("FF"*9, 16)' },
    { title: 'octal to binary: a file mode', args: { input: '755', from: 8, to: 2 }, expect: { text: '111101101' }, source: 'each octal digit is three bits: 7 is 111, 5 is 101' },
    { title: 'a digit outside the base is an error', args: { input: '19', from: 8 }, expect: { error: '"9" is not a digit in base 8' } },
    { title: 'a fraction is an error', args: { input: '12.5' }, expect: { error: 'Only whole numbers can be converted' } },
  ],
  'roman-numerals': [
    { args: { input: '1994' }, expect: { text: 'MCMXCIV' } },
    { args: { input: 'mmxxvi' }, expect: { text: '2026' } },
    { title: 'non-standard numerals are rejected', args: { input: 'IIII' }, expect: { error: 'standard form' } },
  ],
  'number-to-words': [
    { args: { input: '1234' }, expect: { text: 'one thousand two hundred thirty-four' } },
    { args: { input: '-1,000,000.05' }, expect: { text: 'minus one million point zero five' } },
    { title: 'a decimal comma', args: { input: '1.234,56' }, expect: { text: 'one thousand two hundred thirty-four point five six', data: { note: 'Read "1.234,56" as 1234.56, with a decimal comma.' } } },
    { title: 'a comma that is neither a thousands separator nor a decimal comma is an error', args: { input: '1,234,5' }, expect: { error: 'does not read as one number' } },
  ],
  'amount-in-words': [
    { args: { input: '1234.56' }, expect: { text: 'One thousand two hundred thirty-four and 56/100 dollars' } },
    { args: { input: '70.5', currency: 'euros' }, expect: { text: 'Seventy and 50/100 euros' } },
    { title: 'a decimal comma is not read as a thousands separator', args: { input: '12,50', currency: 'euros' }, expect: { text: 'Twelve and 50/100 euros' } },
    { title: 'a currency sign', args: { input: '$1,234.56' }, expect: { text: 'One thousand two hundred thirty-four and 56/100 dollars' } },
    { title: 'rupees in lakh and crore', args: { input: '2500000.05', currency: 'rupees' }, expect: { text: 'Twenty-five lakh and 05/100 rupees', data: { numbering: 'indian' } }, source: 'by hand: 25,00,000 is 25 lakh' },
    { title: 'more than two decimals is an error', args: { input: '1.005' }, expect: { error: 'at most two decimal places' } },
  ],
  'password-strength-checker': [
    { title: 'a famous common password is very weak', args: { password: 'P@ssw0rd' }, expect: { data: { score: 0, verdict: 'very weak', estimate: true }, contains: ['the common password "P@ssw0rd" (with look-alike swaps)', 'This is an estimate.'] }, source: 'zxcvbn-ts 4.3 with the common and English word lists' },
    { title: 'a birthday is guessed early', args: { password: '14031995' }, expect: { data: { score: 1, patterns: [{ type: 'date', text: 'the date "14031995"' }] } } },
    { title: 'five random words are very strong', args: { password: 'river-candle-orbit-maple-violet' }, expect: { data: { score: 4, verdict: 'very strong', length: 31 } } },
    { title: 'entropy in bits is log2 of the guesses', args: { password: 'Tr0ub4dor&3' }, expect: { contains: ['Guesses needed: about 10^11.0, which is 36.5 bits of entropy', 'but weak if a fast-hashed database leaks (cracked in 10 seconds)'], data: { weakOffline: true } }, source: '10^11 guesses at 10^10 a second (zxcvbn fast-hash rate)' },
    { title: 'an empty password is an error', args: { password: '' }, expect: { error: 'password is empty' } },
  ],
  'passphrase-generator': [
    { title: 'random: checks shape only', args: { words: 6 }, expect: { matches: '^[a-z]+(-[a-z]+){5}$', data: { wordlistSize: 1024, entropyBits: 60 } }, source: 'log2(1024) x 6' },
    { args: { words: 3, separator: ' ', capitalize: true }, expect: { matches: '^[A-Z][a-z]* [A-Z][a-z]* [A-Z][a-z]*$', data: { warnings: ['3 words is weak for a password: use at least 5 (6 is the default).'] } } },
  ],
  'random-string': [
    { title: 'random: checks shape only', args: { length: 20, alphabet: 'base58' }, expect: { matches: '^[1-9A-HJ-NP-Za-km-z]{20}$', data: { alphabetSize: 58 } } },
    { args: { length: 8, alphabet: 'custom', characters: 'ab' }, expect: { matches: '^[ab]{8}$', data: { entropyBits: 8 } } },
    { title: 'a custom alphabet is split into characters as seen', args: { length: 5, alphabet: 'custom', characters: '👩‍👩‍👧é' }, expect: { matches: '^(?:👩‍👩‍👧|é){5}$', data: { alphabetSize: 2, entropyBits: 5 } } },
    { title: 'a one-character custom alphabet is an error', args: { alphabet: 'custom', characters: 'aaa' }, expect: { error: 'at least two different characters' } },
  ],
  'random-hex': [{ title: 'random: checks shape only', args: { length: 16 }, expect: { matches: '^[0-9a-f]{16}$', data: { entropyBits: 64 } } }],
  'pin-generator': [{ title: 'random: checks shape only', args: { length: 4, count: 2 }, expect: { matches: '^\\d{4}\\n\\d{4}$' } }],
  'secret-generator': [
    { title: 'random: checks shape only', args: { bytes: 32 }, expect: { matches: '^[0-9a-f]{64}$', data: { bits: 256 } } },
    { title: 'fewer than 16 bytes is flagged as too short', args: { bytes: 8 }, expect: { matches: '^[0-9a-f]{16}$', data: { bits: 64, tooShort: true } } },
    { args: { bytes: 32, encoding: 'base64url' }, expect: { matches: '^[A-Za-z0-9_-]{43}$' }, source: '32 bytes = 43 unpadded Base64 characters' },
  ],
  'random-base64': [
    { title: 'random: checks shape only', args: { bytes: 16 }, expect: { matches: `^${B64}{22}==$` }, source: '16 bytes = 22 Base64 characters + "=="' },
  ],
  'encrypt-text': [
    { title: 'random salt and IV: checks shape only', args: { input: 'hello', password: 'maple-orbit-candle-violet' }, expect: { matches: '^gkenc1\\.600000\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]{16}\\.[A-Za-z0-9_-]{28}$' }, source: '16-byte salt, 12-byte IV, 5 bytes + 16-byte tag' },
    { title: 'a short password is warned about', args: { input: 'hello', password: 'pw' }, expect: { data: { weakPassword: true } } },
    { title: 'an empty password is an error', args: { input: 'hello', password: '' }, expect: { error: 'password must not be empty' } },
  ],
  'decrypt-text': [
    { args: { input: SEALED, password: 'correct horse' }, expect: { text: 'Meet at noon' }, source: 'message made with Node crypto (PBKDF2 + AES-256-GCM), not with encrypt-text' },
    { title: 'a wrong password is an error', args: { input: SEALED, password: 'wrong' }, expect: { error: 'Decryption failed' } },
    { title: 'a message wrapped over lines still decrypts', args: { input: SEALED.slice(0, 40) + '\n' + SEALED.slice(40), password: 'correct horse' }, expect: { text: 'Meet at noon' } },
  ],
  'totp-generator': [
    { args: { secret: RFC6238_SHA1, time: 59, digits: 8 }, expect: { text: '94287082', data: { counter: 1, validUntil: 60 } }, source: 'RFC 6238 appendix B' },
    { args: { secret: RFC6238_SHA1, time: 1111111109, digits: 8 }, expect: { text: '07081804' }, source: 'RFC 6238 appendix B' },
    { args: { secret: RFC6238_SHA256_HEX, secretFormat: 'hex', algorithm: 'SHA-256', time: 59, digits: 8 }, expect: { text: '46119246' }, source: 'RFC 6238 appendix B' },
    { title: 'an otpauth:// link brings its own settings', args: { secret: 'otpauth://totp/Example:ada?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA&algorithm=SHA256&digits=8', time: 59 }, expect: { text: '46119246' }, source: 'RFC 6238 appendix B; secret in Base32 by Python base64.b32encode' },
  ],
  'key-pair-generator': [
    {
      title: 'random key: checks the RFC 8410 Ed25519 key layouts',
      args: {},
      expect: {
        matches: `^Private key \\(keep it secret; also in the file private\\.pem\\):\\n-----BEGIN PRIVATE KEY-----\\nMC4CAQAwBQYDK2VwBCIEI${B64}{43}\\n-----END PRIVATE KEY-----\\n\\nPublic key \\(safe to share; also in the file public\\.pem\\):\\n-----BEGIN PUBLIC KEY-----\\nMCowBQYDK2VwAyEA${B64}{43}=\\n-----END PUBLIC KEY-----$`,
        data: { algorithm: 'Ed25519' },
      },
      source: 'RFC 8410 fixed DER prefixes; output loaded by openssl pkey',
    },
    { args: { type: 'ecdsa', curve: 'P-256' }, expect: { contains: ['-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE'], data: { algorithm: 'ECDSA P-256' } }, source: 'SPKI prefix for id-ecPublicKey + prime256v1' },
  ],
  'rsa-key-generator': [
    { title: 'random key: checks the layout', args: { bits: 2048 }, expect: { contains: ['-----BEGIN PRIVATE KEY-----\n', '-----BEGIN PUBLIC KEY-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA'], data: { algorithm: 'RSA 2048' } }, source: 'SPKI prefix for a 2048-bit rsaEncryption key; output loaded by openssl pkey' },
    { title: 'an unsupported size is an error', args: { bits: 1024 }, expect: { error: 'bits must be 2048, 3072 or 4096' } },
  ],
  'ssh-key-generator': [
    {
      title: 'random key: checks the OpenSSH layouts',
      args: { comment: 'ada@laptop' },
      expect: {
        matches: `^Private key \\(keep it secret; also in the file id_ed25519\\):\\n-----BEGIN OPENSSH PRIVATE KEY-----\\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQ[\\s\\S]+-----END OPENSSH PRIVATE KEY-----\\n\\nPublic key \\(for authorized_keys, safe to share; also in the file id_ed25519\\.pub\\):\\nssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${B64}{43} ada@laptop\\nfingerprint: SHA256:${B64}{43}$`,
        data: { algorithm: 'Ed25519', privateKeyFormat: 'OpenSSH private key' },
      },
      source: 'OpenSSH PROTOCOL.key; output checked with ssh-keygen -y -f and ssh-keygen -l',
    },
    { args: { type: 'ecdsa', curve: 'P-384' }, expect: { matches: '\\necdsa-sha2-nistp384 AAAAE2VjZHNhLXNoYTItbmlzdHAzODQAAAAIbmlzdHAzODQAAABh' } },
  ],
};
