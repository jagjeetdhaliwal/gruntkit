import { defineTool, type Tool } from '../registry.ts';
import { calendarConvert } from '../engines/dates/calendars.ts';
import { hoursDecimal, meetingPlanner, militaryTime } from '../engines/dates/clock.ts';
import { dayOfWeek, dayOfYear, daysUntil, fiscalQuarter, leapYear } from '../engines/dates/days.ts';
import { moonPhase } from '../engines/dates/moon.ts';
import { sunTimes } from '../engines/dates/sun.ts';
import { chineseZodiac, zodiacSign } from '../engines/dates/zodiac.ts';

export const datesTools: Tool[] = [
  // Counting days
  defineTool(daysUntil, { id: 'days-until', name: 'Days Until Calculator', category: 'utilities',
    description: 'Count the days, weeks and weekdays from today (or another day) to a date or to the next Christmas, Easter, New Year, Ramadan, Chinese New Year and other holidays.',
    keywords: ['how many days until', 'days to christmas', 'countdown', 'weeks until', 'days left', 'sleeps until'] }),
  defineTool(dayOfWeek, { id: 'day-of-week', name: 'Day of the Week Calculator', category: 'utilities',
    description: 'Find the weekday of any date, with the Doomsday rule worked step by step, and the next years in which the same day and month fall on that weekday again.',
    keywords: ['what day was i born', 'weekday', 'which day', 'doomsday rule', 'day of the week calculator'] }),
  defineTool(dayOfYear, { id: 'day-of-year', name: 'Day of the Year Calculator', category: 'utilities',
    description: 'Day number of a date in its year (or the date of a day number), days left, the ordinal date, the YYDDD "Julian" date, the Julian Day Number and the Modified Julian Date.',
    keywords: ['day number', 'julian date', 'ordinal date', 'yyddd', 'julian day', 'mjd', 'what day of the year'] }),
  defineTool(leapYear, { id: 'leap-year-checker', name: 'Leap Year Checker', category: 'utilities',
    description: 'Say whether a year is a leap year by the Gregorian rule (every 4th year, except centuries not divisible by 400) and why, with the previous and next leap years.',
    keywords: ['is it a leap year', 'leap year', 'february 29', '366 days', '2100 leap year'] }),
  defineTool(fiscalQuarter, { id: 'fiscal-quarter', name: 'Fiscal Year and Quarter', category: 'utilities',
    description: 'Which fiscal year and quarter a date is in for the US federal, UK, Indian, Canadian, Japanese or Australian year or your own start month, with the quarter\'s dates.',
    keywords: ['fiscal quarter', 'financial year', 'which quarter', 'fy', 'q1 q2 q3 q4', 'fiscal year calculator'] }),

  // Clock arithmetic
  defineTool(militaryTime, { id: 'military-time', name: 'Military Time Converter', category: 'utilities',
    description: 'Convert a time between the 12-hour clock and 24-hour military time, and say it aloud the military way: 7 pm is 1900, "nineteen hundred hours".',
    keywords: ['24 hour time', '24-hour clock', '12 hour to 24 hour', 'military time chart', '1900 hours', 'am pm'] }),
  defineTool(hoursDecimal, { id: 'hours-to-decimal', name: 'Hours and Minutes to Decimal', category: 'utilities',
    description: 'Turn hours and minutes into decimal hours for timesheets and pay (7:45 is 7.75) or decimal hours back into hours and minutes, one per line, with a total.',
    keywords: ['decimal hours', 'time to decimal', 'timesheet', 'minutes to decimal', 'decimal to hours', 'payroll hours'] }),
  defineTool(meetingPlanner, { id: 'meeting-planner', name: 'Meeting Planner', category: 'utilities',
    description: 'Find when working hours overlap across time zones on a given day, daylight saving included, with an hour-by-hour table of every zone\'s local time.',
    keywords: ['time zone meeting', 'best time to meet', 'overlap', 'working hours', 'world meeting planner', 'schedule across time zones'] }),

  // Sun and moon
  defineTool(sunTimes, { id: 'sunrise-sunset', name: 'Sunrise and Sunset Times', category: 'utilities',
    description: 'Sunrise, sunset, solar noon, day length, twilight and golden and blue hours for a city or coordinates on any date, computed with the NOAA solar equations.',
    keywords: ['sunrise', 'sunset', 'daylight', 'twilight', 'dawn', 'dusk', 'day length', 'golden hour', 'solar noon'] }),
  defineTool(moonPhase, { id: 'moon-phase', name: 'Moon Phase Calculator', category: 'utilities',
    description: 'The Moon\'s phase, lit fraction and age on a date, and the times of coming new, quarter and full moons or all of a year\'s, by Meeus\'s algorithms. Covers the years 1900 to 2100.',
    keywords: ['full moon', 'new moon', 'lunar phase', 'moon calendar', 'when is the next full moon', 'moon tonight'] }),

  // Signs
  defineTool(zodiacSign, { id: 'zodiac-sign', name: 'Zodiac Sign Finder', category: 'utilities',
    description: 'The Western star sign for a birthday, with its dates, element and modality; given the year, it checks the sun\'s real position too, for dates on a cusp.',
    keywords: ['star sign', 'horoscope sign', 'what is my sign', 'astrology', 'sun sign', 'birthday sign'] }),
  defineTool(chineseZodiac, { id: 'chinese-zodiac', name: 'Chinese Zodiac Calculator', category: 'utilities',
    description: 'The Chinese zodiac animal, element and yin or yang of a birth date or year, counting from Chinese New Year, with the lunar year\'s first and last days. Covers the years 1900 to 2100.',
    keywords: ['chinese zodiac', 'year of the', 'chinese new year', 'lunar year', 'animal sign', 'chinese horoscope'] }),

  // Other calendars
  defineTool(calendarConvert, { id: 'hijri-converter', name: 'Hijri Date Converter', category: 'utilities', preset: { calendar: 'islamic-umalqura' },
    description: 'Convert a date between the Gregorian and Islamic Hijri calendars (Saudi Umm al-Qura), either way; local moon sighting can put a month a day later. Gregorian years 1000 to 2999; the Umm al-Qura table covers 1300 to 1600 AH (1882 to 2174), and outside it the arithmetic (tabular) Islamic calendar is used.',
    keywords: ['hijri', 'islamic date', 'gregorian to hijri', 'hijri to gregorian', 'umm al-qura', 'ramadan date', 'ah'] }),
  defineTool(calendarConvert, { id: 'hebrew-date-converter', name: 'Hebrew Date Converter', category: 'utilities', preset: { calendar: 'hebrew' },
    paramDescriptions: { date: 'Gregorian YYYY-MM-DD or "today" for "to"; for "from", year-month-day in the calendar, with the month as its number in the year or its name (5786-07-15 or 5786-Nisan-15).' },
    description: 'Convert a date between the Gregorian and Hebrew (Jewish) calendars, either way, with month names and leap-year Adar I and Adar II. Gregorian years 1000 to 2999.',
    keywords: ['jewish calendar', 'hebrew date', 'gregorian to hebrew', 'hebrew to gregorian', 'bar mitzvah date', 'yahrzeit'] }),
  defineTool(calendarConvert, { id: 'persian-date-converter', name: 'Persian (Jalali) Date Converter', category: 'utilities', preset: { calendar: 'persian' },
    paramDescriptions: { date: 'Gregorian YYYY-MM-DD or "today" for "to"; for "from", year-month-day in the calendar, with the month as its number in the year or its name (1405-01-01 or 1405-Farvardin-1).' },
    description: 'Convert a date between the Gregorian and Persian Solar Hijri (Jalali, Shamsi) calendars, either way; 1 Farvardin is Nowruz. Gregorian years 1000 to 2999.',
    keywords: ['jalali', 'shamsi', 'solar hijri', 'iranian calendar', 'persian calendar', 'afghan calendar'] }),
  defineTool(calendarConvert, { id: 'nepali-date-converter', name: 'Nepali Date Converter (BS ⇄ AD)', category: 'utilities', preset: { calendar: 'nepali' },
    paramDescriptions: {
      direction: '"to": AD to BS, the date is Gregorian (AD); "from": BS to AD, the date is in Bikram Sambat (BS).',
      date: 'Gregorian YYYY-MM-DD or "today" for "to"; for "from", year-month-day in Bikram Sambat, with the month as its number in the year or its name (2082-01-01 or 2082-Baisakh-1).',
    },
    description: 'Convert dates between Bikram Sambat (BS) and Gregorian (AD) either way for 2000 to 2090 BS, from the month lengths in Nepal\'s published calendars.',
    keywords: ['bs to ad', 'ad to bs', 'bikram sambat', 'nepali calendar', 'nepali date', 'vikram samvat', 'patro'] }),
];
