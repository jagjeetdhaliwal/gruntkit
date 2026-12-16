import { labelWith } from '../../value-labels.ts';
import { ToolError, type Engine } from '../../registry.ts';
import { impossibleDate } from '../iso-date.ts';
import { bigOut, clean, gcdBig, money, need, nonNegative, num, optNum, out, parseNumber, plainDecimal, positive, rounded, scaleDecimals, sharesText, splitCents } from './util.ts';
import { utcMs } from '../convert/time-core.ts';
import { moneyOut } from '../money/fixed.ts';
import { resolveZone, todayIn } from '../dates/common.ts';

// Dates are calendar dates in UTC, held as [year, month (1-12), day].
type Ymd = [number, number, number];

// utcMs sets the year with setUTCFullYear: Date.UTC would read years 0 to 99 as 1900 to 1999.
const daysInMonth = (year: number, month: number): number => new Date(utcMs({ year, month: month + 1, day: 0 })).getUTCDate();
const toMs = ([y, m, d]: Ymd): number => utcMs({ year: y, month: m, day: d });
const iso = ([y, m, d]: Ymd): string => `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

function parseDate(text: string, name: string): Ymd {
  const input = text.trim();
  const fail = (): never => {
    throw new ToolError(`"${name}" must be an ISO date such as 1990-05-15 or 1990-05-15T08:30:00Z (got "${input.slice(0, 40)}")`);
  };
  let match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input);
  if (!match) {
    // A full timestamp: use the calendar date it falls on in UTC.
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(input)) fail();
    const ms = Date.parse(input);
    if (Number.isNaN(ms) || impossibleDate(input)) fail();
    match = /^(\d{4})-(\d{2})-(\d{2})/.exec(new Date(ms).toISOString());
    if (!match) return fail();
  }
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) fail();
  return [year, month, day];
}

/** Add whole months, clamping the day to the end of a shorter month. */
function addMonths([y, m, d]: Ymd, months: number): Ymd {
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return [year, month, Math.min(d, daysInMonth(year, month))];
}

const DAY = 86_400_000;

export const age: Engine = {
  id: 'calc-age',
  params: {
    birthDate: { type: 'string', description: 'Date of birth as an ISO date, for example 1990-05-15.', required: true },
    asOf: { type: 'string', description: 'Date to measure the age on, as an ISO date. Left blank (or "today"), it is today\'s date in timeZone.' },
    timeZone: { type: 'string', description: 'Time zone that decides what "today" is when asOf is blank: "local" (this device), UTC, or an IANA name such as Pacific/Auckland.', default: 'local' },
    lead: { type: 'enum', values: ['age', 'countdown'], default: 'age', description: 'What the first line gives: the age, or the days left until the next birthday.' },
  },
  run({ birthDate, asOf, timeZone, lead }) {
    const birth = parseDate(birthDate, 'birthDate');
    // A blank asOf is the person's own today, not UTC's: on their birthday the age must turn over.
    const today = asOf === undefined || ['', 'today'].includes(asOf.trim().toLowerCase());
    const zone = today ? resolveZone(timeZone) : undefined;
    const now = zone ? todayIn(zone) : undefined;
    const end: Ymd = now ? [now.year, now.month, now.day] : parseDate(asOf, 'asOf');
    if (toMs(end) < toMs(birth)) {
      throw new ToolError(zone ? `The birth date ${iso(birth)} is in the future (today is ${iso(end)} in ${zone})` : '"asOf" must not be before "birthDate"');
    }
    let totalMonths = (end[0] - birth[0]) * 12 + (end[1] - birth[1]);
    if (toMs(addMonths(birth, totalMonths)) > toMs(end)) totalMonths--;
    const days = Math.round((toMs(end) - toMs(addMonths(birth, totalMonths))) / DAY);
    const years = Math.floor(totalMonths / 12);
    const months = totalMonths % 12;
    const nextBirthday = addMonths(birth, (years + 1) * 12);
    const data = {
      years, months, days, totalMonths, totalDays: Math.round((toMs(end) - toMs(birth)) / DAY),
      asOf: iso(end), nextBirthday: iso(nextBirthday), daysUntilNextBirthday: Math.round((toMs(nextBirthday) - toMs(end)) / DAY),
    };
    // Say which date "today" was, and where.
    const { text } = out({ ...data, asOf: zone ? `${data.asOf} (today in ${zone})` : data.asOf });
    const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
    const lines = [`${unit(years, 'year')}, ${unit(months, 'month')}, ${unit(days, 'day')}`, text];
    // On the birthday itself the next one is a year away; say first that today is the day.
    const birthdayToday = years > 0 && months === 0 && days === 0;
    const weekday = new Date(toMs(nextBirthday)).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });
    if (birthdayToday) lines.unshift(`Today is the birthday: ${unit(years, 'year')} old.`);
    else if (lead === 'countdown') lines.unshift(`${unit(data.daysUntilNextBirthday, 'day')} until the next birthday, ${weekday} ${data.nextBirthday} (turning ${years + 1}).`);
    const result = { ...data, birthdayToday };
    return { text: lines.join('\n'), data: zone ? { ...result, timeZone: zone } : result };
  },
};

const LB = 0.45359237; // kilograms per pound, exact by definition
const INCH = 0.0254; // metres per inch, exact by definition

/**
 * Refuse a weight or height no person has: the tallest and shortest adults measured were about
 * 272 and 55 cm, the heaviest about 635 kg. A height under 3 typed as centimetres (or under 9 as
 * inches) is almost certainly metres (or feet), and the refusal says so.
 */
function bodyInRange(units: 'metric' | 'imperial', weightName: string, heightName: string, kg: number, cm: number, typedHeight: number): void {
  const imperial = units === 'imperial';
  if (!(cm >= 50 && cm <= 280)) {
    const hint = !imperial && typedHeight < 3 ? `; that looks like metres: ${typedHeight} m is ${roundTo(typedHeight * 100, 1)} cm`
      : imperial && typedHeight < 9 ? `; that looks like feet: give inches (5 ft 9 in is 69 in)` : '';
    throw new ToolError(`"${heightName}" of ${typedHeight} ${imperial ? 'in' : 'cm'} is outside the range of human heights (50 to 280 cm, or 20 to 110 in)${hint}`);
  }
  if (!(kg >= 2 && kg <= 650)) {
    throw new ToolError(`"${weightName}" of ${roundTo(imperial ? kg / LB : kg, 1)} ${imperial ? 'lb' : 'kg'} is outside the range of human weights (2 to 650 kg, or 4.4 to 1430 lb); check the value and the unit`);
  }
}

const roundTo = (x: number, digits: number) => Number(x.toFixed(digits));

export const bmi: Engine = {
  id: 'calc-bmi',
  formula: [
    {
      title: 'Metric units',
      when: { units: 'metric' },
      lines: ['BMI = w ÷ (h ÷ 100)²', 'low = 18.5 × (h ÷ 100)²', 'high = 25 × (h ÷ 100)²'],
      where: { BMI: 'the body mass index', low: 'the lightest weight in the normal range, in kilograms', high: 'the weight at which the normal range ends, in kilograms', w: 'the weight in kilograms', h: 'the height in centimetres' },
      assumes: ['Under 18.5 is called underweight, 18.5 to under 25 normal weight, 25 to under 30 overweight, and 30 or more obese.'],
      inputs: { w: 'weight', h: 'height' },
      results: { BMI: 'bmi', low: 'healthyWeightRangeKg.0', high: 'healthyWeightRangeKg.1' },
      cases: [{ weight: 70, height: 175 }, { weight: 92.5, height: 168 }],
    },
    {
      title: 'Pounds and inches',
      when: { units: 'imperial' },
      lines: ['BMI = (w × 0.45359237) ÷ (h × 0.0254)²', 'low = 18.5 × (h × 0.0254)² ÷ 0.45359237', 'high = 25 × (h × 0.0254)² ÷ 0.45359237'],
      where: { BMI: 'the body mass index', low: 'the lightest weight in the normal range, in pounds', high: 'the weight at which the normal range ends, in pounds', w: 'the weight in pounds', h: 'the height in inches' },
      assumes: ['Pounds and inches are turned into kilograms and metres first: a pound is 0.45359237 kg and an inch is 0.0254 m.', 'Under 18.5 is called underweight, 18.5 to under 25 normal weight, 25 to under 30 overweight, and 30 or more obese.'],
      inputs: { w: 'weight', h: 'height' },
      results: { BMI: 'bmi', low: 'healthyWeightRangeLb.0', high: 'healthyWeightRangeLb.1' },
      cases: [{ weight: 154, height: 69, units: 'imperial' }, { weight: 201.5, height: 64, units: 'imperial' }],
    },
  ],
  params: {
    weight: num('Body weight, in kilograms (metric) or pounds (imperial).'),
    height: num('Height, in centimetres (metric) or inches (imperial).'),
    units: { type: 'enum', values: ['metric', 'imperial'], default: 'metric', description: 'Unit system of weight and height.' },
  },
  run({ weight, height, units }) {
    positive('weight', weight);
    positive('height', height);
    const kg = units === 'imperial' ? weight * LB : weight;
    const m = units === 'imperial' ? height * INCH : height / 100;
    bodyInRange(units === 'imperial' ? 'imperial' : 'metric', 'weight', 'height', kg, m * 100, height);
    const value = kg / (m * m);
    const category = value < 18.5 ? 'underweight' : value < 25 ? 'normal weight' : value < 30 ? 'overweight' : 'obese';
    const rangeKg = [18.5 * m * m, 25 * m * m];
    const imperial = units === 'imperial';
    const { data } = out({
      bmi: clean(value), category,
      healthyWeightRangeKg: rangeKg.map(clean), healthyWeightRangeLb: imperial ? rangeKg.map((x) => clean(x / LB)) : undefined,
    });
    // The text gives BMI to 1 decimal, as it is usually quoted, and the healthy range in the unit typed.
    const { text } = out({
      bmi: roundTo(value, 1), category,
      [imperial ? 'healthyWeightRangeLb' : 'healthyWeightRangeKg']: rangeKg.map((x) => roundTo(imperial ? x / LB : x, 1)),
    });
    return { text, data };
  },
};

const ACTIVITY = { sedentary: 1.2, light: 1.375, moderate: 1.55, active: 1.725, 'very-active': 1.9 } as const;

export const calories: Engine = {
  id: 'calc-calories',
  formula: [
    {
      title: 'Men',
      when: { sex: 'male' },
      lines: ['BMR = 10 × w + 6.25 × h − 5 × a + 5', 'TDEE = BMR × f'],
      where: { BMR: 'the calories the body uses at rest in a day', TDEE: 'the calories used in a day with activity', w: 'the weight in kilograms', h: 'the height in centimetres', a: 'the age in years', f: 'the factor for the activity level chosen, which the result names' },
      assumes: ['This is the Mifflin-St Jeor equation, which is for adults.', 'Both figures are rounded to a whole calorie.'],
      inputs: { w: 'weightKg', h: 'heightCm', a: 'age', f: 'data:activityFactor' },
      results: { BMR: 'bmr', TDEE: 'tdee' },
      within: 0.5,
      cases: [{ sex: 'male', weightKg: 80, heightCm: 180, age: 35 }, { sex: 'male', weightKg: 68.5, heightCm: 171, age: 52, activity: 'moderate' }],
    },
    {
      title: 'Women',
      when: { sex: 'female' },
      lines: ['BMR = 10 × w + 6.25 × h − 5 × a − 161', 'TDEE = BMR × f'],
      where: { BMR: 'the calories the body uses at rest in a day', TDEE: 'the calories used in a day with activity', w: 'the weight in kilograms', h: 'the height in centimetres', a: 'the age in years', f: 'the factor for the activity level chosen, which the result names' },
      assumes: ['This is the Mifflin-St Jeor equation, which is for adults.', 'Both figures are rounded to a whole calorie.'],
      inputs: { w: 'weightKg', h: 'heightCm', a: 'age', f: 'data:activityFactor' },
      results: { BMR: 'bmr', TDEE: 'tdee' },
      within: 0.5,
      cases: [{ sex: 'female', weightKg: 62, heightCm: 165, age: 30 }, { sex: 'female', weightKg: 74.5, heightCm: 158, age: 47, activity: 'active' }],
    },
    {
      title: 'With a weekly weight goal',
      lines: ['change = g × 7700 ÷ 7'],
      where: { change: 'the calories to add to each day, or to take off it when negative', g: 'the weight change aimed for in a week, in kilograms' },
      assumes: ['A kilogram of body weight is taken as 7,700 kcal.'],
      inputs: { g: 'goalKgPerWeek' },
      results: { change: 'dailyChange' },
      within: 0.5,
      cases: [{ sex: 'male', weightKg: 80, heightCm: 180, age: 35, goalKgPerWeek: -0.5 }, { sex: 'female', weightKg: 62, heightCm: 165, age: 30, goalKgPerWeek: 0.3 }],
      covers: (args) => args.goalKgPerWeek !== undefined,
    },
  ],
  params: {
    sex: { type: 'enum', values: ['male', 'female'], required: true, description: 'Sex used by the equation.' },
    weightKg: num('Body weight in kilograms.'),
    heightCm: num('Height in centimetres.'),
    age: num('Age in years.'),
    activity: {
      type: 'enum', values: Object.keys(ACTIVITY), default: 'sedentary',
      description: 'Activity level: sedentary 1.2, light 1.375, moderate 1.55, active 1.725, very-active 1.9.', valueLabels: Object.fromEntries(Object.entries(ACTIVITY).map(([key, factor]) => [key, labelWith(key, `× ${factor}`)])), hint: 'How active you are; the number is what the resting energy is multiplied by.' },
    goalKgPerWeek: { type: 'number', description: 'Weight change you aim for, in kg a week: negative to lose (-0.5 is a common pace), positive to gain. Gives a daily calorie target at about 7,700 kcal per kg.' },
  },
  run({ sex, weightKg, heightCm, age: years, activity, goalKgPerWeek }) {
    positive('weightKg', weightKg);
    positive('heightCm', heightCm);
    positive('age', years);
    // Mifflin-St Jeor was fitted to adults of about 19 to 78; far outside human bodies it goes
    // below zero (1 kg, 1 cm and 100 years is -645 kcal).
    need(years >= 18, `"age" must be 18 or more: this equation is for adults, and children and teenagers need extra energy for growth that it leaves out`);
    bodyInRange('metric', 'weightKg', 'heightCm', weightKg, heightCm, heightCm);
    need(years <= 120, `"age" of ${years} is beyond any recorded human age (the oldest was 122); give the age in years`);
    const bmr = 10 * weightKg + 6.25 * heightCm - 5 * years + (sex === 'male' ? 5 : -161);
    need(bmr > 0, `${weightKg} kg, ${heightCm} cm at ${years} years gives a resting energy of ${clean(bmr)} kcal a day, which no living body has; the equation is for adults, so check the weight, height and age`);
    const factor = ACTIVITY[activity as keyof typeof ACTIVITY];
    const tdee = bmr * factor;
    // Whole kcal: the equation is an estimate, and decimals of a calorie mean nothing.
    if (goalKgPerWeek === undefined) return out({ bmr: Math.round(bmr), tdee: Math.round(tdee), activityFactor: factor });
    if (Math.abs(goalKgPerWeek) > 1) throw new ToolError('"goalKgPerWeek" must be from -1 to 1; faster changes are not advised without medical supervision');
    const change = (goalKgPerWeek * 7700) / 7;
    const floor = sex === 'male' ? 1500 : 1200;
    const target = tdee + change;
    return out({
      bmr: Math.round(bmr), tdee: Math.round(tdee), activityFactor: factor,
      dailyTarget: Math.round(Math.max(target, floor)), dailyChange: Math.round(change),
      note: `${change < 0 ? 'A deficit' : 'A surplus'} of ${Math.abs(Math.round(change))} kcal a day, taking about 7,700 kcal per kg of body weight${target < floor ? `; the target is held at ${floor} kcal, a common minimum without medical supervision` : ''}. Weight change slows over time as the body adapts. An estimate, not medical advice.`,
    });
  },
};

const MILE_KM = 1.609344; // exact by definition

function parseDuration(text: string): number {
  const parts = text.trim().split(':');
  const fail = (): never => {
    throw new ToolError(`"time" must be written as h:mm:ss or mm:ss, for example 0:25:30 or 25:30 (got "${text.trim().slice(0, 40)}")`);
  };
  if (parts.length < 2 || parts.length > 3) fail();
  const last = parts.length - 1;
  if (!parts.every((part, i) => (i === last ? /^\d{1,2}(\.\d+)?$/ : /^\d+$/).test(part))) fail();
  const values = parts.map(Number);
  const [hours, minutes, seconds] = values.length === 3 ? (values as [number, number, number]) : [0, values[0]!, values[1]!];
  if (seconds >= 60 || (values.length === 3 && minutes >= 60)) fail();
  return hours * 3600 + minutes * 60 + seconds;
}

function clock(totalSeconds: number): string {
  const s = Math.round(totalSeconds);
  const pad = (n: number) => String(n).padStart(2, '0');
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(s % 60)}` : `${minutes}:${pad(s % 60)}`;
}

export const pace: Engine = {
  id: 'calc-pace',
  formula: [
    {
      title: 'Distance in kilometres',
      when: { unit: 'km' },
      lines: ['pace = t ÷ d', 'speed = d ÷ t × 3600'],
      where: { pace: 'the pace, in seconds for one kilometre', speed: 'the speed in kilometres an hour', t: 'the time in seconds', d: 'the distance in kilometres' },
      assumes: ['The pace is the average over the whole distance.'],
      inputs: { d: 'distance', t: 'data:totalSeconds' },
      results: { pace: 'secondsPerKm', speed: 'speedKmh' },
      cases: [{ distance: 10, time: '50:00' }, { distance: 21.0975, time: '1:52:30' }],
    },
    {
      title: 'Distance in miles',
      when: { unit: 'mi' },
      lines: ['pace = t ÷ d', 'speed = d ÷ t × 3600'],
      where: { pace: 'the pace, in seconds for one mile', speed: 'the speed in miles an hour', t: 'the time in seconds', d: 'the distance in miles' },
      assumes: ['The pace is the average over the whole distance.'],
      inputs: { d: 'distance', t: 'data:totalSeconds' },
      results: { pace: 'secondsPerMile', speed: 'speedMph' },
      cases: [{ distance: 6.2, time: '50:00', unit: 'mi' }, { distance: 26.2, time: '3:58:10', unit: 'mi' }],
    },
  ],
  params: {
    distance: num('Distance covered.'),
    time: { type: 'string', description: 'Elapsed time as h:mm:ss or mm:ss, for example 0:50:00 or 50:00.', required: true },
    unit: { type: 'enum', values: ['km', 'mi'], default: 'km', description: 'Unit of distance.' },
  },
  run({ distance, time, unit }) {
    positive('distance', distance);
    const seconds = parseDuration(time);
    need(seconds > 0, '"time" must be longer than zero');
    const km = unit === 'mi' ? distance * MILE_KM : distance;
    const secPerKm = seconds / km;
    need(Number.isFinite(secPerKm) && secPerKm < 360000, 'The pace is out of range; check distance and time');
    // The text rounds speeds to 2 decimals and seconds to 1; the data keeps 12 digits.
    return rounded({
      pacePerKm: clock(secPerKm), pacePerMile: clock(secPerKm * MILE_KM),
      speedKmh: clean((km / seconds) * 3600), speedMph: clean((km / MILE_KM / seconds) * 3600),
      secondsPerKm: clean(secPerKm), secondsPerMile: clean(secPerKm * MILE_KM), totalSeconds: clean(seconds),
    }, { speedKmh: 2, speedMph: 2, secondsPerKm: 1, secondsPerMile: 1, totalSeconds: 1 });
  },
};

// Litres in a gallon, exact by definition.
const GALLON_LITRES = { us: 3.785411784, uk: 4.54609 } as const;

export const fuelCost: Engine = {
  id: 'calc-fuel-cost',
  formula: [
    {
      title: 'From litres per 100 km',
      when: { efficiencyUnit: 'l-per-100km', priceUnit: 'auto' },
      lines: ['cost = fuel × p', 'fuel = d × e ÷ 100'],
      where: { cost: 'the cost of the fuel', fuel: 'the fuel used, in litres', d: 'the distance in kilometres', e: 'the litres the vehicle uses for 100 km', p: 'the price of a litre of fuel' },
      assumes: ['The vehicle uses fuel at the same rate for the whole trip.'],
      inputs: { d: 'distance', e: 'efficiency', p: 'fuelPrice' },
      results: { cost: 'cost', fuel: 'fuelUsed' },
      within: { cost: 0.005 },
      cases: [{ distance: 450, efficiency: 6.5, fuelPrice: 1.8 }, { distance: 1280, efficiency: 4.9, fuelPrice: 1.659 }],
    },
    {
      title: 'From kilometres per litre',
      when: { efficiencyUnit: 'km-per-l', priceUnit: 'auto' },
      lines: ['cost = fuel × p', 'fuel = d ÷ e'],
      where: { cost: 'the cost of the fuel', fuel: 'the fuel used, in litres', d: 'the distance in kilometres', e: 'the kilometres the vehicle goes on a litre', p: 'the price of a litre of fuel' },
      inputs: { d: 'distance', e: 'efficiency', p: 'fuelPrice' },
      results: { cost: 'cost', fuel: 'fuelUsed' },
      within: { cost: 0.005 },
      cases: [{ distance: 450, efficiency: 15, fuelPrice: 1.8, efficiencyUnit: 'km-per-l' }, { distance: 1280, efficiency: 18.5, fuelPrice: 104.5, efficiencyUnit: 'km-per-l' }],
    },
    {
      title: 'From miles per US gallon',
      when: { efficiencyUnit: 'mpg-us', priceUnit: 'auto' },
      lines: ['cost = fuel × p', 'fuel = d ÷ e'],
      where: { cost: 'the cost of the fuel', fuel: 'the fuel used, in US gallons', d: 'the distance in miles', e: 'the miles the vehicle goes on a US gallon', p: 'the price of a US gallon of fuel' },
      assumes: ['Plain mpg is worked out the same way, in whichever gallon the price is for.'],
      inputs: { d: 'distance', e: 'efficiency', p: 'fuelPrice' },
      results: { cost: 'cost', fuel: 'fuelUsed' },
      within: { cost: 0.005 },
      cases: [{ distance: 300, efficiency: 30, fuelPrice: 3.5, efficiencyUnit: 'mpg-us' }, { distance: 1150, efficiency: 24.5, fuelPrice: 3.199, efficiencyUnit: 'mpg-us' }],
    },
    {
      title: 'From miles per imperial gallon, with a price per litre',
      when: { efficiencyUnit: 'mpg-uk', priceUnit: 'auto' },
      lines: ['cost = fuel × 4.54609 × p', 'fuel = d ÷ e'],
      where: { cost: 'the cost of the fuel', fuel: 'the fuel used, in imperial gallons', d: 'the distance in miles', e: 'the miles the vehicle goes on an imperial gallon', p: 'the price of a litre of fuel' },
      assumes: ['An imperial gallon is 4.54609 litres.'],
      inputs: { d: 'distance', e: 'efficiency', p: 'fuelPrice' },
      results: { cost: 'cost', fuel: 'fuelUsed' },
      within: { cost: 0.005 },
      cases: [{ distance: 300, efficiency: 45, fuelPrice: 1.45, efficiencyUnit: 'mpg-uk' }, { distance: 186, efficiency: 52.3, fuelPrice: 1.529, efficiencyUnit: 'mpg-uk' }],
    },
    {
      title: 'Shared between people',
      lines: ['each = (cost + other) ÷ n'],
      where: { each: 'what each person pays', cost: 'the cost of the fuel', other: 'the other costs of the trip, such as tolls and parking', n: 'the number of people sharing' },
      assumes: ['When the total does not divide evenly, some shares are a cent more so that they add up to it.'],
      inputs: { cost: 'data:cost', other: 'otherCosts', n: 'people' },
      results: { each: 'perPerson' },
      within: 0.005,
      cases: [{ distance: 600, efficiency: 6.5, fuelPrice: 1.8, otherCosts: 40, people: 4 }, { distance: 300, efficiency: 6, fuelPrice: 1.5, people: 3 }, { distance: 800, efficiency: 5, fuelPrice: 2, otherCosts: 20, people: 5 }, { distance: 250, efficiency: 8, fuelPrice: 1.6, people: 2 }],
      covers: (args) => args.people > 1,
    },
  ],
  params: {
    distance: num('Trip distance: kilometres, or miles when efficiencyUnit is an mpg.'),
    efficiency: num('Fuel efficiency of the vehicle, in efficiencyUnit.'),
    fuelPrice: num('Price of fuel, per litre or per gallon as priceUnit says.'),
    efficiencyUnit: {
      type: 'enum', values: ['l-per-100km', 'km-per-l', 'mpg-us', 'mpg-uk', 'mpg'], default: 'l-per-100km',
      description: 'l-per-100km and km-per-l use kilometres and litres; mpg-us (US gallon, 3.785 L) and mpg-uk (imperial gallon, 4.546 L) use miles; plain mpg uses whatever gallon the price is quoted in.',
    },
    priceUnit: {
      type: 'enum', values: ['auto', 'litre', 'us-gallon', 'uk-gallon'], default: 'auto',
      description: 'What fuelPrice is per. "auto" is per litre, except per US gallon with mpg-us and per the same gallon as the efficiency with plain mpg. UK drivers: mpg-uk with a price per litre.',
    },
    otherCosts: num('Other trip costs to share, such as tolls and parking.', 0),
    people: num('People sharing the cost.', 1),
  },
  run({ distance, efficiency, fuelPrice, efficiencyUnit, priceUnit, otherCosts, people }) {
    nonNegative('distance', distance);
    positive('efficiency', efficiency);
    nonNegative('fuelPrice', fuelPrice);
    nonNegative('otherCosts', otherCosts);
    need(Number.isInteger(people) && people >= 1, '"people" must be a whole number, 1 or more');
    const fuel = efficiencyUnit === 'l-per-100km' ? (distance * efficiency) / 100 : distance / efficiency;
    // Fuel in litres, when its unit is known: plain mpg leaves the gallon unnamed.
    const gallon = efficiencyUnit === 'mpg-us' ? 'us' : efficiencyUnit === 'mpg-uk' ? 'uk' : undefined;
    const litres = gallon ? fuel * GALLON_LITRES[gallon] : efficiencyUnit === 'mpg' ? undefined : fuel;
    const per = priceUnit !== 'auto' ? priceUnit : efficiencyUnit === 'mpg-us' ? 'us-gallon' : efficiencyUnit === 'mpg' ? 'same' : 'litre';
    need(litres !== undefined || per === 'same', 'Plain "mpg" does not say which gallon, so the fuel cannot be priced per litre or per a named gallon; choose mpg-us or mpg-uk');
    const priced = per === 'same' ? fuel : per === 'litre' ? litres! : litres! / GALLON_LITRES[per === 'us-gallon' ? 'us' : 'uk'];
    const cost = priced * fuelPrice;
    const total = money(cost + otherCosts);
    // Shares to the cent that add up to the total, as the tip calculator splits a bill.
    const shares = splitCents(total, people, 'fuelPrice');
    const perPerson = people > 1 && shares.length === 1 ? shares[0]!.amount : undefined;
    // Amounts of money as cents, so the text shows two decimals (35.10) as the pay tools do.
    const cents = (amount: number) => BigInt(Math.round(money(amount) * 100));
    const record = {
      cost: cents(cost), fuelUsed: clean(fuel),
      fuelUnit: gallon ? `${gallon.toUpperCase()} gallons` : efficiencyUnit === 'mpg' ? 'gallons' : 'litres',
      fuelUsedLitres: gallon ? clean(litres!) : undefined,
      costPerDistanceUnit: distance > 0 ? clean(cost / distance) : undefined,
      totalCost: otherCosts > 0 ? cents(total) : undefined,
      perPerson: perPerson === undefined ? undefined : cents(perPerson), shares: people > 1 ? shares : undefined,
    };
    // The text gives an uneven split in words; the data keeps the shares array.
    const { text } = moneyOut({ ...record, shares: undefined });
    return { text: people > 1 && perPerson === undefined ? `${text}\nsplit: ${sharesText(shares)}` : text, data: moneyOut(record).data };
  },
};

export const electricityCost: Engine = {
  id: 'calc-electricity-cost',
  formula: {
    lines: ['E = P × h × d ÷ 1000', 'cost = E × price', 'year = P × h × 365 ÷ 1000 × price'],
    where: { E: 'the energy used, in kilowatt-hours', cost: 'the cost for the days given', year: 'the cost for a year', P: 'the power of the device in watts', h: 'the hours it is used in a day', d: 'the number of days', price: 'the price of one kilowatt-hour' },
    assumes: ['The device draws the same power for all the time it is on.', 'A year is 365 days.'],
    inputs: { P: 'powerWatts', h: 'hoursPerDay', d: 'days', price: 'pricePerKwh' },
    results: { E: 'energyKwh', cost: 'cost', year: 'costPerYear' },
    within: 0.005,
    cases: [{ powerWatts: 1500, hoursPerDay: 2, pricePerKwh: 0.3 }, { powerWatts: 60, hoursPerDay: 7.5, pricePerKwh: 0.142, days: 90 }],
  },
  params: {
    powerWatts: num('Power draw of the device in watts.'),
    hoursPerDay: num('Hours of use per day, 0 to 24.'),
    pricePerKwh: num('Electricity price per kilowatt-hour.'),
    days: num('Number of days.', 30),
  },
  run({ powerWatts, hoursPerDay, pricePerKwh, days }) {
    nonNegative('powerWatts', powerWatts);
    need(hoursPerDay >= 0 && hoursPerDay <= 24, '"hoursPerDay" must be between 0 and 24');
    nonNegative('pricePerKwh', pricePerKwh);
    nonNegative('days', days);
    const kwhPerDay = (powerWatts * hoursPerDay) / 1000;
    return out({
      cost: money(kwhPerDay * days * pricePerKwh), energyKwh: clean(kwhPerDay * days),
      costPerDay: clean(kwhPerDay * pricePerKwh), costPerYear: money(kwhPerDay * 365 * pricePerKwh),
    });
  },
};

export const unitPrice: Engine = {
  id: 'calc-unit-price',
  formula: {
    lines: ['unit = P ÷ Q'],
    where: { unit: 'the price of one unit of the item', P: 'the price of the pack', Q: 'the quantity in the pack: its weight, volume or count' },
    assumes: ['Every item is measured in the same unit, and the item with the lowest unit price is the cheapest.'],
    inputs: { P: 'data:items.0.price', Q: 'data:items.0.quantity' },
    results: { unit: 'items.0.unitPrice' },
    cases: [{ input: 'Large box, 4.99, 750\nSmall box, 2.79, 400' }, { input: '3.20, 6\n1.15, 2' }, { input: 'Olive oil 1 L; 8,49; 1000\nOlive oil 500 ml; 4,99; 500' }, { input: 'Family pack, 12, 48' }],
  },
  params: {
    input: {
      type: 'text', required: true,
      description: 'One item per line as "name, price, quantity" (or just "price, quantity"), for example "Large box, 4.99, 750". Use the same quantity unit on every line. For a decimal comma (4,99), separate the fields with ";" or a tab: "Large box; 4,99; 750".',
    },
  },
  run({ input }) {
    const lines: string[] = input.split(/\r\n|\r|\n/).map((line: string) => line.trim()).filter(Boolean);
    need(lines.length > 0, 'Give at least one line such as "Large box, 4.99, 750"');
    const items = lines.map((line, i) => {
      // With ";" or tabs between fields, a comma can only be a decimal comma (4,99).
      const decimalComma = /[;\t]/.test(line);
      const fields = line.split(decimalComma ? /\s*[;\t]\s*/ : /\s*,\s*/);
      if (!decimalComma && fields.length === 4 && /^\d+$/.test(fields[1]!) && /^\d{1,2}$/.test(fields[2]!) && line.includes(`${fields[1]},${fields[2]}`)) {
        throw new ToolError(`Line ${i + 1} looks like it has a decimal comma ("${fields[1]},${fields[2]}"), which clashes with the commas between fields: write ${fields[1]}.${fields[2]}, or separate the fields with ";" or a tab ("${fields[0]}; ${fields[1]},${fields[2]}; ${fields[3]}")`);
      }
      need(fields.length === 2 || fields.length === 3, `Line ${i + 1} must be "name, price, quantity" or "price, quantity" (got "${line.slice(0, 40)}")`);
      const name = fields.length === 3 ? fields[0]! : `item ${i + 1}`;
      // A decimal comma has 1 or 2 digits after it (4,99); "1,250" could be a thousands separator, so it is refused.
      const number = (field: string, what: string) => parseNumber(decimalComma && /^\d+,\d{1,2}$/.test(field) ? field.replace(',', '.') : field, what);
      const price = number(fields.at(-2)!, `price on line ${i + 1}`);
      const quantity = number(fields.at(-1)!, `quantity on line ${i + 1}`);
      need(price >= 0, `Line ${i + 1}: the price must be 0 or greater`);
      need(quantity > 0, `Line ${i + 1}: the quantity must be greater than 0`);
      return { name, price, quantity, unitPrice: clean(price / quantity) };
    });
    const lowest = Math.min(...items.map((item) => item.unitPrice));
    const cheapest = items.filter((item) => item.unitPrice === lowest).map((item) => item.name);
    // Prices per gram or millilitre are tiny; the text also gives them per 100 or per 1000 units, to 4 significant digits.
    const smallest = Math.min(...items.map((item) => item.unitPrice).filter((p) => p > 0));
    const per = smallest < 0.1 ? (smallest * 100 >= 1 ? 100 : 1000) : 1;
    const show = (x: number) => String(Number(x.toPrecision(4)));
    const line = (item: { name: string; unitPrice: number }) =>
      `${item.name}: ${show(item.unitPrice)} per unit${per > 1 ? ` (${show(item.unitPrice * per)} per ${per})` : ''}`;
    const text = [...items.map(line), `cheapest: ${cheapest.join(', ')}`].join('\n');
    return { text, data: { items, cheapest } };
  },
};

// Screen and print dimensions.

export const printSize: Engine = {
  id: 'calc-print-size',
  formula: {
    lines: ['W = w ÷ dpi', 'H = h ÷ dpi', 'MP = w × h ÷ 1000000'],
    where: { W: 'the printed width in inches', H: 'the printed height in inches', MP: 'the size of the picture in megapixels', w: 'the width of the picture in pixels', h: 'its height in pixels', dpi: 'the print density, in dots (pixels) for each inch' },
    assumes: ['An inch is 2.54 cm, which gives the size in centimetres and millimetres.'],
    inputs: { w: 'widthPx', h: 'heightPx', dpi: 'dpi' },
    results: { W: 'widthIn', H: 'heightIn', MP: 'megapixels' },
    cases: [{ widthPx: 3000, heightPx: 2000 }, { widthPx: 4032, heightPx: 3024, dpi: 240 }],
  },
  params: { widthPx: num('Image width in pixels.'), heightPx: num('Image height in pixels.'), dpi: num('Print density in dots (pixels) per inch.', 300) },
  run({ widthPx, heightPx, dpi }) {
    positive('widthPx', widthPx);
    positive('heightPx', heightPx);
    positive('dpi', dpi);
    const [w, h] = [widthPx / dpi, heightPx / dpi];
    return out({
      widthIn: clean(w), heightIn: clean(h), widthCm: clean(w * 2.54), heightCm: clean(h * 2.54),
      widthMm: clean(w * 25.4), heightMm: clean(h * 25.4), megapixels: clean((widthPx * heightPx) / 1e6),
    });
  },
};

const PER_INCH = { in: 1, cm: 2.54, mm: 25.4 } as const;

export const resolution: Engine = {
  id: 'calc-resolution',
  formula: [
    {
      title: 'From a size in inches',
      when: { unit: 'in' },
      lines: ['W = w × dpi', 'H = h × dpi', 'MP = round(W) × round(H) ÷ 1000000'],
      where: { W: 'the width needed in pixels', H: 'the height needed in pixels', MP: 'the size of the picture in megapixels', w: 'the printed width in inches', h: 'the printed height in inches', dpi: 'the print density, in dots (pixels) for each inch' },
      assumes: ['A picture has whole pixels, so each side is rounded to the nearest pixel.'],
      inputs: { w: 'width', h: 'height', dpi: 'dpi' },
      results: { W: 'exactWidthPx', H: 'exactHeightPx', MP: 'megapixels' },
      cases: [{ width: 8, height: 10, dpi: 300 }, { width: 11.7, height: 16.5, dpi: 240 }],
    },
    {
      title: 'From a size in centimetres',
      when: { unit: 'cm' },
      lines: ['W = w ÷ 2.54 × dpi', 'H = h ÷ 2.54 × dpi', 'MP = round(W) × round(H) ÷ 1000000'],
      where: { W: 'the width needed in pixels', H: 'the height needed in pixels', MP: 'the size of the picture in megapixels', w: 'the printed width in centimetres', h: 'the printed height in centimetres', dpi: 'the print density, in dots (pixels) for each inch' },
      assumes: ['An inch is 2.54 cm; a size in millimetres is divided by 25.4 instead.'],
      inputs: { w: 'width', h: 'height', dpi: 'dpi' },
      results: { W: 'exactWidthPx', H: 'exactHeightPx', MP: 'megapixels' },
      cases: [{ width: 10, height: 15, unit: 'cm', dpi: 300 }, { width: 29.7, height: 42, unit: 'cm', dpi: 150 }],
    },
  ],
  params: {
    width: num('Print width, in unit.'),
    height: num('Print height, in unit.'),
    unit: { type: 'enum', values: ['in', 'cm', 'mm'], default: 'in', description: 'Unit of width and height.' },
    dpi: num('Print density in dots (pixels) per inch.', 300),
  },
  run({ width, height, unit, dpi }) {
    positive('width', width);
    positive('height', height);
    positive('dpi', dpi);
    const perInch = PER_INCH[unit as keyof typeof PER_INCH];
    const [w, h] = [clean((width / perInch) * dpi), clean((height / perInch) * dpi)];
    const [widthPx, heightPx] = [Math.round(w), Math.round(h)];
    const tiny = widthPx === 0 || heightPx === 0;
    return out({
      widthPx, heightPx, exactWidthPx: w, exactHeightPx: h, megapixels: clean((widthPx * heightPx) / 1e6),
      warning: tiny ? `At ${dpi} dpi this print is less than half a pixel ${widthPx === 0 ? 'wide' : 'high'}, so it rounds to 0 pixels; make it larger or raise the dpi` : undefined,
    });
  },
};

export const aspectRatio: Engine = {
  id: 'calc-aspect-ratio',
  formula: [
    {
      lines: ['r = w ÷ h'],
      where: { r: 'the aspect ratio as one number: the width for a height of 1', w: 'the width', h: 'the height, in the same unit' },
      assumes: ['The ratio in whole numbers, such as 16:9, is the width and the height each divided by their greatest common divisor.'],
      inputs: { w: 'width', h: 'height' },
      results: { r: 'decimal' },
      cases: [{ width: 1920, height: 1080 }, { width: 1080, height: 1350 }],
    },
    {
      title: 'The height for a new width',
      lines: ['H = W × h ÷ w'],
      where: { H: 'the new height', W: 'the new width', w: 'the width now', h: 'the height now' },
      inputs: { W: 'targetWidth', w: 'width', h: 'height' },
      results: { H: 'heightForTargetWidth' },
      cases: [{ width: 1920, height: 1080, targetWidth: 1280 }, { width: 1080, height: 1350, targetWidth: 640 }],
      covers: (args) => args.targetWidth !== undefined,
    },
    {
      title: 'The width for a new height',
      lines: ['W = H × w ÷ h'],
      where: { W: 'the new width', H: 'the new height', w: 'the width now', h: 'the height now' },
      inputs: { H: 'targetHeight', w: 'width', h: 'height' },
      results: { W: 'widthForTargetHeight' },
      cases: [{ width: 1920, height: 1080, targetHeight: 720 }, { width: 1080, height: 1350, targetHeight: 500 }],
      covers: (args) => args.targetHeight !== undefined,
    },
  ],
  params: {
    width: num('Width, in any unit.'),
    height: num('Height, in the same unit.'),
    targetWidth: optNum('A new width; the matching height is returned.'),
    targetHeight: optNum('A new height; the matching width is returned.'),
  },
  run({ width, height, targetWidth, targetHeight }) {
    positive('width', width);
    positive('height', height);
    const [w, h] = scaleDecimals([plainDecimal('width', width), plainDecimal('height', height)]) as [bigint, bigint];
    const divisor = gcdBig(w, h);
    const ratio = `${w / divisor}:${h / divisor}`;
    const result: Record<string, unknown> = {
      ratio, ratioWidth: bigOut(w / divisor), ratioHeight: bigOut(h / divisor), decimal: clean(width / height),
    };
    const shown: Record<string, unknown> = {};
    const near = closestCommon(width, height);
    if (near && near.name !== ratio) {
      result.closestCommonRatio = near.name;
      result.closestCommonDifferencePercent = clean(near.percent);
      const off = Math.abs(near.percent);
      shown.closestCommonRatio = `${near.name} (${off < 0.005 ? 'the same ratio' : `${ratio} is ${roundTo(off, 2)}% ${near.percent > 0 ? 'wider' : 'narrower'}`})`;
      shown.closestCommonDifferencePercent = undefined;
    }
    // A scaled size is usually pixels: give the whole number next to the exact one.
    const scaled = (key: string, value: number) => {
      result[key] = clean(value);
      if (!Number.isInteger(result[key])) shown[key] = `${result[key]} (${Math.round(value)} rounded)`;
    };
    if (targetWidth !== undefined) {
      positive('targetWidth', targetWidth);
      scaled('heightForTargetWidth', (targetWidth * height) / width);
    }
    if (targetHeight !== undefined) {
      positive('targetHeight', targetHeight);
      scaled('widthForTargetHeight', (targetHeight * width) / height);
    }
    const { data } = out(result);
    return { text: out({ ...result, ...shown }).text, data };
  },
};

// Ratios screens, photos and video are sold by; 16:10 and 21:9 are named as marketed, not reduced.
const COMMON_RATIOS: [number, number][] = [[1, 1], [5, 4], [4, 3], [3, 2], [16, 10], [5, 3], [16, 9], [2, 1], [21, 9], [32, 9]];

/** The common ratio nearest to width:height (turned for portrait), when within 5%, and how much wider or narrower the given one is. */
function closestCommon(width: number, height: number): { name: string; percent: number } | undefined {
  const portrait = height > width;
  const r = portrait ? height / width : width / height;
  const [a, b] = COMMON_RATIOS.reduce((best, pair) =>
    Math.abs(Math.log(r / (pair[0] / pair[1]))) < Math.abs(Math.log(r / (best[0] / best[1]))) ? pair : best);
  const [cw, ch] = portrait ? [b, a] : [a, b];
  // Above 0 when the given shape is wider than the common one.
  const percent = ((width / height) / (cw / ch) - 1) * 100;
  if (Math.abs(percent) > 5) return undefined;
  return { name: `${cw}:${ch}`, percent };
}
