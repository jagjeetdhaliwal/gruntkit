import { ToolError, type Engine } from '../../registry.ts';
import { impossibleDate } from '../iso-date.ts';
import { bigOut, clean, gcdBig, money, need, nonNegative, num, optNum, out, parseNumber, plainDecimal, positive, scaleDecimals } from './util.ts';
import { utcMs } from '../convert/time-core.ts';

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
    asOf: { type: 'string', description: 'Date to measure the age on, as an ISO date. Defaults to today in UTC.' },
  },
  run({ birthDate, asOf }) {
    const birth = parseDate(birthDate, 'birthDate');
    const now = new Date();
    const end: Ymd = asOf === undefined || asOf.trim() === ''
      ? [now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate()]
      : parseDate(asOf, 'asOf');
    need(toMs(end) >= toMs(birth), '"asOf" must not be before "birthDate"');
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
    const { text } = out(data);
    const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
    return { text: `${unit(years, 'year')}, ${unit(months, 'month')}, ${unit(days, 'day')}\n${text}`, data };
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
    return out({
      bmi: clean(value), category,
      healthyWeightRangeKg: [clean(18.5 * m * m), clean(25 * m * m)],
    });
  },
};

const ACTIVITY = { sedentary: 1.2, light: 1.375, moderate: 1.55, active: 1.725, 'very-active': 1.9 } as const;

export const calories: Engine = {
  id: 'calc-calories',
  params: {
    sex: { type: 'enum', values: ['male', 'female'], required: true, description: 'Sex used by the equation.' },
    weightKg: num('Body weight in kilograms.'),
    heightCm: num('Height in centimetres.'),
    age: num('Age in years.'),
    activity: {
      type: 'enum', values: Object.keys(ACTIVITY), default: 'sedentary',
      description: 'Activity level: sedentary 1.2, light 1.375, moderate 1.55, active 1.725, very-active 1.9.',
    },
    goalKgPerWeek: { type: 'number', description: 'Weight change you aim for, in kg a week: negative to lose (-0.5 is a common pace), positive to gain. Gives a daily calorie target at about 7,700 kcal per kg.' },
  },
  run({ sex, weightKg, heightCm, age: years, activity, goalKgPerWeek }) {
    positive('weightKg', weightKg);
    positive('heightCm', heightCm);
    positive('age', years);
    // Mifflin-St Jeor was fitted to adults of about 19 to 78; far outside human bodies it goes
    // below zero (1 kg, 1 cm and 100 years is -645 kcal).
    bodyInRange('metric', 'weightKg', 'heightCm', weightKg, heightCm, heightCm);
    need(years <= 120, `"age" of ${years} is beyond any recorded human age (the oldest was 122); give the age in years`);
    const bmr = 10 * weightKg + 6.25 * heightCm - 5 * years + (sex === 'male' ? 5 : -161);
    need(bmr > 0, `${weightKg} kg, ${heightCm} cm at ${years} years gives a resting energy of ${clean(bmr)} kcal a day, which no living body has; the equation is for adults, so check the weight, height and age`);
    const factor = ACTIVITY[activity as keyof typeof ACTIVITY];
    const tdee = bmr * factor;
    if (goalKgPerWeek === undefined) return out({ bmr: clean(bmr), tdee: clean(tdee), activityFactor: factor });
    if (Math.abs(goalKgPerWeek) > 1) throw new ToolError('"goalKgPerWeek" must be from -1 to 1; faster changes are not advised without medical supervision');
    const change = (goalKgPerWeek * 7700) / 7;
    const floor = sex === 'male' ? 1500 : 1200;
    const target = tdee + change;
    return out({
      bmr: clean(bmr), tdee: clean(tdee), activityFactor: factor,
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
    return out({
      pacePerKm: clock(secPerKm), pacePerMile: clock(secPerKm * MILE_KM),
      speedKmh: clean((km / seconds) * 3600), speedMph: clean((km / MILE_KM / seconds) * 3600),
      secondsPerKm: clean(secPerKm), secondsPerMile: clean(secPerKm * MILE_KM), totalSeconds: clean(seconds),
    });
  },
};

export const fuelCost: Engine = {
  id: 'calc-fuel-cost',
  params: {
    distance: num('Trip distance: kilometres, or miles when efficiencyUnit is mpg.'),
    efficiency: num('Fuel efficiency of the vehicle, in efficiencyUnit.'),
    fuelPrice: num('Price per litre, or per gallon when efficiencyUnit is mpg.'),
    efficiencyUnit: {
      type: 'enum', values: ['l-per-100km', 'km-per-l', 'mpg'], default: 'l-per-100km',
      description: 'l-per-100km and km-per-l use kilometres and litres; mpg uses miles and gallons.',
    },
    otherCosts: num('Other trip costs to share, such as tolls and parking.', 0),
    people: num('People sharing the cost.', 1),
  },
  run({ distance, efficiency, fuelPrice, efficiencyUnit, otherCosts, people }) {
    nonNegative('distance', distance);
    positive('efficiency', efficiency);
    nonNegative('fuelPrice', fuelPrice);
    nonNegative('otherCosts', otherCosts);
    need(Number.isInteger(people) && people >= 1, '"people" must be a whole number, 1 or more');
    const fuel = efficiencyUnit === 'l-per-100km' ? (distance * efficiency) / 100 : distance / efficiency;
    const total = fuel * fuelPrice + otherCosts;
    return out({
      cost: money(fuel * fuelPrice), fuelUsed: clean(fuel), fuelUnit: efficiencyUnit === 'mpg' ? 'gallons' : 'litres',
      costPerDistanceUnit: distance > 0 ? clean((fuel * fuelPrice) / distance) : undefined,
      totalCost: otherCosts > 0 ? money(total) : undefined,
      perPerson: people > 1 ? money(total / people) : undefined,
    });
  },
};

export const electricityCost: Engine = {
  id: 'calc-electricity-cost',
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
  params: {
    input: {
      type: 'text', required: true,
      description: 'One item per line as "name, price, quantity" (or just "price, quantity"), for example "Large box, 4.99, 750". Use the same quantity unit on every line.',
    },
  },
  run({ input }) {
    const lines: string[] = input.split(/\r\n|\r|\n/).map((line: string) => line.trim()).filter(Boolean);
    need(lines.length > 0, 'Give at least one line such as "Large box, 4.99, 750"');
    const items = lines.map((line, i) => {
      const fields = line.split(/\s*[,;\t]\s*/);
      need(fields.length === 2 || fields.length === 3, `Line ${i + 1} must be "name, price, quantity" or "price, quantity" (got "${line.slice(0, 40)}")`);
      const name = fields.length === 3 ? fields[0]! : `item ${i + 1}`;
      const price = parseNumber(fields.at(-2)!, `price on line ${i + 1}`);
      const quantity = parseNumber(fields.at(-1)!, `quantity on line ${i + 1}`);
      need(price >= 0, `Line ${i + 1}: the price must be 0 or greater`);
      need(quantity > 0, `Line ${i + 1}: the quantity must be greater than 0`);
      return { name, price, quantity, unitPrice: clean(price / quantity) };
    });
    const lowest = Math.min(...items.map((item) => item.unitPrice));
    const cheapest = items.filter((item) => item.unitPrice === lowest).map((item) => item.name);
    const text = [...items.map((item) => `${item.name}: ${item.unitPrice} per unit`), `cheapest: ${cheapest.join(', ')}`].join('\n');
    return { text, data: { items, cheapest } };
  },
};

// Screen and print dimensions.

export const printSize: Engine = {
  id: 'calc-print-size',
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
    const result: Record<string, unknown> = {
      ratio: `${w / divisor}:${h / divisor}`, ratioWidth: bigOut(w / divisor), ratioHeight: bigOut(h / divisor), decimal: clean(width / height),
    };
    if (targetWidth !== undefined) {
      positive('targetWidth', targetWidth);
      result.heightForTargetWidth = clean((targetWidth * height) / width);
    }
    if (targetHeight !== undefined) {
      positive('targetHeight', targetHeight);
      result.widthForTargetHeight = clean((targetHeight * width) / height);
    }
    return out(result);
  },
};
