import type { Examples } from './types.ts';

// Sun times were checked against the US Naval Observatory's one-day table
// (aa.usno.navy.mil, rounded to the minute, same refraction convention), moon
// phases against the USNO phase list and the worked examples in Meeus,
// "Astronomical Algorithms", chapter 49. Calendar dates were checked against
// published dates of the holidays they mark.

const HAND = 'worked by hand';
const PY = 'Python datetime';
const USNO = 'USNO one-day sun table for these coordinates and offset';

export const datesExamples: Examples = {
  'days-until': [
    {
      title: 'days to Christmas',
      args: { target: 'christmas', from: '2026-12-11' },
      expect: { text: 'Christmas Day: Friday, 25 December 2026\n14 days away, counting from Friday, 11 December 2026\n2 weeks\n10 weekdays (Monday to Friday) after the start, up to and including the day', data: { days: 14, weekdays: 10 } },
      source: PY,
    },
    { title: 'Easter is the next one once this year\'s has gone', args: { target: 'easter', from: '2026-12-11' }, expect: { data: { date: '2027-03-28', days: 107, weeks: 15, remainingDays: 2 } }, source: 'Easter 2027 is 28 March; Python datetime for the count' },
    { title: 'Chinese New Year 2027 is 6 February (new moon at 23:56 Beijing time)', args: { target: 'chinese-new-year', from: '2026-12-11' }, expect: { data: { date: '2027-02-06', days: 57 } }, source: 'Hong Kong Observatory: Lunar New Year 2027 is 6 February' },
    { title: 'a date in the past', args: { target: '2026-01-01', from: '2026-12-11' }, expect: { contains: ['344 days ago'], data: { days: -344 } }, source: PY },
    { args: { target: 'someday' }, expect: { error: 'target must be a date' } },
  ],
  'day-of-week': [
    {
      title: 'the day someone was born',
      args: { date: '1990-07-15' },
      expect: {
        text: 'Sunday, 15 July 1990\nISO weekday 7 (Monday = 1)\nDoomsday rule:\n1. the 1900s anchor day is Wednesday\n2. 90: 90 ÷ 12 = 7 remainder 6, 6 ÷ 4 = 1; Wednesday + 7 + 6 + 1 = Wednesday, the doomsday of 1990\n3. 11 July is a doomsday; 15 July is 4 days later, so it is a Sunday\n15 July is a Sunday again in: 2001, 2007, 2012',
        data: { weekday: 'Sunday', sameWeekdayLater: ['2001-07-15', '2007-07-15', '2012-07-15'] },
      },
      source: PY,
    },
    { title: '29 February only comes back in leap years', args: { date: '2000-02-29', years: 2 }, expect: { data: { weekday: 'Tuesday', sameWeekdayLater: ['2028-02-29', '2056-02-29'] } }, source: PY },
    { args: { date: '2026-02-30' }, expect: { error: 'has no day 30' } },
  ],
  'day-of-year': [
    {
      args: { input: '2026-12-11' },
      expect: {
        text: 'Friday, 11 December 2026 is the 345th day of 2026 (of 365)\n20 days left in the year; 94.5% of it done by the end of the day\nordinal date (ISO 8601): 2026-345\n"Julian" date as used in logistics and mainframes: 26345 (YYDDD) or 2026345 (YYYYDDD)\nJulian Day Number: 2461386 (noon UT); JD 2461385.5 at 00:00 UT; Modified Julian Date 61385',
        data: { dayOfYear: 345, julianDayNumber: 2461386, modifiedJulianDate: 61385 },
      },
      source: 'Python date.toordinal() + 1721425 for the Julian Day Number',
    },
    { title: 'a day number back to a date', args: { input: '2024-060' }, expect: { data: { date: '2024-02-29', dayOfYear: 60, daysInYear: 366 } }, source: PY },
    { title: 'J2000.0 falls on Julian Day 2451545', args: { input: '2000-01-01' }, expect: { data: { julianDayNumber: 2451545, modifiedJulianDate: 51544 } }, source: 'IAU: J2000.0 = JD 2451545.0' },
    { title: 'a Julian Day back to a date and time', args: { input: '2461120.75' }, expect: { data: { date: '2026-03-21', julianDayNumber: 2461121, timeUT: '06:00' } }, source: 'Python date.fromordinal(2461121 - 1721425); JD .5 is midnight UT' },
    { args: { input: '2026-366' }, expect: { error: 'has days 1 to 365' } },
  ],
  'leap-year-checker': [
    { args: { year: 2100 }, expect: { text: '2100 is not a leap year: 2100 is divisible by 100 but not by 400\n365 days; February has 28\nprevious leap year: 2096; next: 2104', data: { leap: false } }, source: 'Gregorian rule' },
    { args: { year: 2000 }, expect: { data: { leap: true, daysInYear: 366, previousLeapYear: 1996, nextLeapYear: 2004 } }, source: 'Gregorian rule' },
    { args: { year: 2026 }, expect: { data: { leap: false, reason: '2026 is not divisible by 4', nextLeapYear: 2028 } }, source: 'Gregorian rule' },
  ],
  'fiscal-quarter': [
    {
      title: 'US federal: the year starts in October and is named by the year it ends',
      args: { date: '2026-12-11' },
      expect: { text: '2026-12-11 is in Q1 of FY2027 (US federal fiscal year starting October)\nFY2027 runs 2026-10-01 to 2027-09-30\nQ1 runs 2026-10-01 to 2026-12-31; 20 days left after this one\nfiscal month 3, day 72 of 365; calendar quarter Q4' },
      source: HAND,
    },
    { title: 'India: April to March', args: { date: '2026-12-11', system: 'india' }, expect: { data: { fiscalYear: 'FY2026-27', quarter: 'Q3', quarterStart: '2026-10-01' } }, source: HAND },
    { title: 'Australia: July to June', args: { date: '2027-03-01', system: 'australia' }, expect: { data: { fiscalYear: 'FY2026-27', quarter: 'Q3', yearEnd: '2027-06-30' } }, source: HAND },
    { title: 'your own start month', args: { date: '2026-12-11', system: 'custom', startMonth: 2, naming: 'span' }, expect: { data: { fiscalYear: 'FY2026-27', quarter: 'Q4', quarterEnd: '2027-01-31' } }, source: HAND },
  ],
  'military-time': [
    { args: { input: '7pm' }, expect: { text: '24-hour: 19:00\nmilitary: 1900 (nineteen hundred hours)\n12-hour: 7:00 PM', data: { military: '1900' } }, source: HAND },
    { title: 'back to the 12-hour clock', args: { input: '0730' }, expect: { data: { twelveHour: '7:30 AM', spoken: 'zero seven thirty hours' } }, source: HAND },
    { title: 'midnight', args: { input: '12:00 am' }, expect: { contains: ['military: 0000 (zero hundred hours)', '12:00 AM is midnight'] }, source: HAND },
    { args: { input: '13pm' }, expect: { error: 'with am or pm the hour must be 1 to 12' } },
  ],
  'hours-to-decimal': [
    { args: { input: '7:45' }, expect: { text: '7:45 = 7.75 hours', data: { totalHours: 7.75 } }, source: HAND },
    {
      title: 'a timesheet, both ways, with a total',
      args: { input: '7:45\n8h 20m\n6.5\n0:50:30' },
      expect: { text: '7:45 = 7.75 hours\n8h 20m = 8.33 hours\n6.5 hours = 6:30\n0:50:30 = 0.84 hours\ntotal: 23:25:30 = 23.43 hours' },
      source: HAND,
    },
    { args: { input: '7:75' }, expect: { error: 'minutes and seconds go up to 59' } },
  ],
  'meeting-planner': [
    {
      title: 'London, New York and India when US clocks have changed and UK clocks have not',
      args: { zones: 'Europe/London, America/New_York, Asia/Kolkata', date: '2026-03-10' },
      expect: {
        contains: ['No time suits all 3 zones on Tuesday 2026-03-10; at most 2 are at work together:\n150 minutes (Europe/London, Asia/Kolkata):\n  09:00 Tue to 11:30 Europe/London\n  05:00 Tue to 07:30 America/New_York\n  14:30 Tue to 17:00 Asia/Kolkata\n240 minutes (Europe/London, America/New_York):\n  13:00 Tue to 17:00 Europe/London\n  09:00 Tue to 13:00 America/New_York\n  18:30 Tue to 22:30 Asia/Kolkata'],
        data: { everyoneOverlaps: false, mostAtWork: 2 },
      },
      source: 'US daylight saving began 8 March 2026, the UK\'s on 29 March',
    },
    { title: 'a longer day gives everyone an overlap', args: { zones: 'Europe/Berlin\nAmerica/New_York', date: '2026-06-10', start: '08:00', end: '18:00' }, expect: { data: { everyoneOverlaps: true, windows: [{ minutes: 240, local: { 'Europe/Berlin': '14:00-18:00', 'America/New_York': '08:00-12:00' } }] } }, source: HAND },
    { args: { zones: 'Europe/London' }, expect: { error: 'at least two' } },
  ],
  'sunrise-sunset': [
    {
      title: 'London at the June solstice',
      args: { place: 'London', date: '2026-06-21' },
      expect: {
        text: 'London, Sunday 2026-06-21 (Europe/London, UTC+01:00)\nsunrise: 04:43\nsunset: 21:22\nsolar noon: 13:02 (sun 61.9° high)\nday length: 16 h 38 min\ncivil dawn and dusk: 03:55, 22:09\nnautical dawn and dusk: 02:41, 23:24\nastronomical dawn and dusk: none, none\ngolden hour: morning 04:15 to 05:37, evening 20:27 to 21:50\nblue hour: morning 03:55 to 04:15, evening 21:50 to 22:09\ndefinitions: golden hour = sun from 4° below to 6° above the horizon; blue hour = sun from 6° to 4° below',
      },
      source: 'USNO for 51.5074 N, 0.1278 W, UTC+1: rise 04:43, set 21:22, transit 13:02, civil twilight 03:55 and 22:09',
    },
    { title: 'coordinates, with the zone given', args: { place: '40.7128, -74.006', date: '2026-12-21', timeZone: 'America/New_York' }, expect: { data: { sunrise: '07:17', sunset: '16:32', solarNoon: '11:54', civilTwilight: { dawn: '06:46', dusk: '17:03' } } }, source: USNO },
    { title: 'Sydney in summer', args: { place: 'Sydney', date: '2026-01-15' }, expect: { data: { sunrise: '05:59', sunset: '20:09', solarNoon: '13:04', civilTwilight: { dawn: '05:31', dusk: '20:37' } } }, source: USNO },
    { title: 'Tromsø at midwinter: no sunrise, but civil twilight', args: { place: 'Tromso', date: '2026-12-21' }, expect: { data: { sunrise: null, dayLength: 'the sun does not rise (polar night)', civilTwilight: { dawn: '09:31', dusk: '13:53' } } }, source: 'USNO: sun continuously below the horizon; civil twilight 09:31 to 13:53' },
    { title: 'Tromsø at midsummer: midnight sun', args: { place: 'Tromso', date: '2026-06-21' }, expect: { data: { sunrise: null, dayLength: 'the sun does not set (midnight sun)', solarNoon: '12:46' } }, source: 'USNO: sun continuously above the horizon; transit 12:46' },
    { title: 'golden hour first', args: { place: 'Delhi', date: '2026-03-20', focus: 'photo' }, expect: { matches: '^Delhi, Friday 2026-03-20 \\(Asia/Kolkata, UTC\\+05:30\\)\\ngolden hour: morning 06:11 to 06:57, evening 18:01 to 18:47\\n', data: { sunrise: '06:25', sunset: '18:32' } }, source: 'USNO for sunrise and sunset' },
    { args: { place: 'Atlantis' }, expect: { error: 'not in the built-in city list' } },
  ],
  'moon-phase': [
    {
      title: 'the next phases',
      args: { date: '2026-01-01', timeZone: 'UTC' },
      expect: { contains: ['next phases:\n2026-01-03 10:03  Full moon\n2026-01-10 15:48  Last quarter\n2026-01-18 19:52  New moon\n2026-01-26 04:47  First quarter\n2026-02-01 22:09  Full moon\n2026-02-09 12:43  Last quarter\n2026-02-17 12:01  New moon'], data: { phase: 'Waxing gibbous', waxing: true, illuminationPercent: 94.7 } },
      source: 'USNO phases of the Moon, 2026 (UT)',
    },
    {
      title: 'every full moon of a year',
      args: { date: '2026-06-01', timeZone: 'UTC', list: 'full-moons' },
      expect: { data: { phases: [
        { time: '2026-01-03 10:03' }, { time: '2026-02-01 22:09' }, { time: '2026-03-03 11:38' }, { time: '2026-04-02 02:12' },
        { time: '2026-05-01 17:23' }, { time: '2026-05-31 08:45' }, { time: '2026-06-29 23:57' }, { time: '2026-07-29 14:36' },
        { time: '2026-08-28 04:18' }, { time: '2026-09-26 16:49' }, { time: '2026-10-26 04:12' }, { time: '2026-11-24 14:53' }, { time: '2026-12-24 01:28' },
      ] } },
      source: 'USNO phases of the Moon, 2026 (UT): 13 full moons, two in May',
    },
    { title: 'the day of a full moon is named for it', args: { date: '1999-12-22', timeZone: 'UTC' }, expect: { data: { phase: 'Full moon', illuminationPercent: 99.9 } }, source: 'USNO: full moon 1999-12-22 17:31 UT' },
    { title: 'a waxing crescent', args: { date: '2026-12-11', timeZone: 'UTC' }, expect: { data: { phase: 'Waxing crescent', illuminationPercent: 5.3, ageDays: 2.5, nextFullMoon: '2026-12-24 01:28' } }, source: 'new moon 2026-12-09 00:52 UT (Meeus); lit fraction by Meeus 48.4' },
  ],
  'zodiac-sign': [
    { args: { date: '1990-07-15' }, expect: { text: '♋ Cancer: 21 June to 22 July\nelement: water; modality: cardinal\nthe sun was at 112.75° ecliptic longitude at 12:00 UTC that day: Cancer', data: { sign: 'Cancer' } }, source: 'sign dates by convention; sun longitude by the NOAA equations' },
    { title: 'month and day only', args: { date: '03-20' }, expect: { data: { sign: 'Pisces', dates: '19 February to 20 March' } }, source: HAND },
    { title: 'Capricorn wraps round the new year', args: { date: '01-05' }, expect: { data: { sign: 'Capricorn', dates: '22 December to 19 January' } }, source: HAND },
    { args: { date: '02-30' }, expect: { error: 'not a real day' } },
  ],
  'chinese-zodiac': [
    { args: { date: '2026' }, expect: { contains: ['Year of the Fire Horse (yang), Bing-Wu, year 43 of the 60-year cycle\nthe 2026 lunar year runs Tuesday, 17 February 2026 to Friday, 5 February 2027'], data: { animal: 'Horse', element: 'Fire' } }, source: 'Hong Kong Observatory: Lunar New Year 2026 is 17 February, 2027 is 6 February' },
    { title: 'born in January, before Chinese New Year', args: { date: '1990-01-20' }, expect: { data: { year: 1989, animal: 'Snake', element: 'Earth', polarity: 'yin', starts: '1989-02-06' } }, source: 'Lunar New Year 1990 was 27 January' },
    { title: '1954 began on 3 February', args: { date: '1954-02-03' }, expect: { data: { year: 1954, animal: 'Horse', element: 'Wood' } }, source: 'Hong Kong Observatory: Lunar New Year 1954 was 3 February' },
  ],
  'hijri-converter': [
    { args: { date: '2026-12-11' }, expect: { text: 'Friday, 11 December 2026 = 2 Rajab 1448 AH\nHijri (Umm al-Qura): 1448-07-02 (month 7 of 12, Rajab, which has 30 days)\nGregorian: 2026-12-11' }, source: 'Umm al-Qura calendar' },
    { title: 'the start of Ramadan 1447', args: { date: '1447-Ramadan-1', direction: 'from' }, expect: { data: { gregorian: '2026-02-18', weekday: 'Wednesday' } }, source: 'Umm al-Qura: 1 Ramadan 1447 = 18 February 2026' },
    { title: 'month by number', args: { date: '1447-10-01', direction: 'from' }, expect: { data: { gregorian: '2026-03-20', monthName: 'Shawwal' } }, source: 'Umm al-Qura: Eid al-Fitr 1447 = 20 March 2026' },
    { args: { date: '1447-13-01', direction: 'from' }, expect: { error: 'has months 1 to 12' } },
  ],
  'hebrew-date-converter': [
    { title: 'Rosh Hashanah 5787', args: { date: '2026-09-12' }, expect: { text: 'Saturday, 12 September 2026 = 1 Tishri 5787 AM\nHebrew: 5787-01-01 (month 1 of 13, Tishri, which has 30 days)\nGregorian: 2026-09-12' }, source: 'Rosh Hashanah 5787 begins at sunset on 11 September 2026' },
    { title: 'Purim in a leap year is in Adar II', args: { date: '5784-Adar II-14', direction: 'from' }, expect: { data: { gregorian: '2024-03-24', monthsInYear: 13 } }, source: 'Purim 2024 was 24 March' },
  ],
  'persian-date-converter': [
    { title: 'Nowruz', args: { date: '2026-03-21' }, expect: { text: 'Saturday, 21 March 2026 = 1 Farvardin 1405 AP\nPersian (Solar Hijri): 1405-01-01 (month 1 of 12, Farvardin, which has 31 days)\nGregorian: 2026-03-21' }, source: 'Nowruz 1405 is 21 March 2026' },
    { title: 'Jalali to Gregorian', args: { date: '1404-10-01', direction: 'from' }, expect: { data: { gregorian: '2025-12-22', monthName: 'Dey' } }, source: '1 Dey is the day after the December solstice (Yalda night)' },
  ],
  'nepali-date-converter': [
    { title: 'AD to BS: Nepali New Year 2081', args: { date: '2024-04-13' }, expect: { text: 'Saturday, 13 April 2024 = 1 Baisakh 2081 BS\nBikram Sambat: 2081-01-01 (month 1 of 12, Baisakh, which has 31 days)\nGregorian: 2024-04-13' }, source: 'Nepal: 1 Baisakh 2081 = 13 April 2024' },
    { title: 'BS to AD', args: { date: '2082-01-01', direction: 'from' }, expect: { data: { gregorian: '2025-04-14', weekday: 'Monday' } }, source: 'Nepal: 1 Baisakh 2082 = 14 April 2025' },
    { title: 'the first day of the table', args: { date: '2000-Baisakh-1', direction: 'from' }, expect: { data: { gregorian: '1943-04-14' } }, source: 'published BS tables: 1 Baisakh 2000 = 14 April 1943' },
    { title: 'outside the table', args: { date: '1940-01-01' }, expect: { error: 'covers 2000 to 2090 BS' } },
  ],
};
