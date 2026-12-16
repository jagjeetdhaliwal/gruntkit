// Everyday estimates: today's date in many forms, kitchen weights and cups, savings
// rates, a child's adult height, sleep cycles, the fertile window, shoe and ring sizes
// (one size converted, or the whole chart).
import { ToolError, type Engine, parseDecimal } from '../../registry.ts';
import {
  DAY_MS, canonicalZone, dayNumber, formatDate, fromDayNumber, isLeapYear, isoWeekday, pad, parseDate, wallInZone, weekdayName, type CalendarDate,
} from '../convert/time-core.ts';
import { table } from '../money/fixed.ts';
import { clean, need, num, optNum, out, positive, roundTo } from './util.ts';

// ----- today's date -----

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function isoWeekOf(date: CalendarDate): { weekYear: number; week: number; weekday: number } {
  const weekday = isoWeekday(date);
  const thursday = fromDayNumber(dayNumber(date) - weekday + 4);
  const ordinal = dayNumber(thursday) - dayNumber({ year: thursday.year, month: 1, day: 1 });
  return { weekYear: thursday.year, week: Math.floor(ordinal / 7) + 1, weekday };
}

const ordinalSuffix = (n: number) => (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');

export const todaysDate: Engine = {
  id: 'calc-todays-date',
  params: {
    date: { type: 'string', default: 'today', description: 'A date as YYYY-MM-DD, or "today".' },
    timeZone: { type: 'string', default: 'local', description: 'Time zone that decides what "today" is: "local" (this device), UTC, or an IANA name such as Asia/Kolkata.' },
  },
  run({ date, timeZone }) {
    let day: CalendarDate;
    let zone: string | undefined;
    if (String(date).trim().toLowerCase() === 'today') {
      zone = String(timeZone).trim().toLowerCase() === 'local' ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' : canonicalZone(String(timeZone));
      const { wall } = wallInZone(Date.now(), zone);
      day = { year: wall.year, month: wall.month, day: wall.day };
    } else {
      day = parseDate(String(date), 'date');
    }
    const { year, month, day: d } = day;
    const weekday = weekdayName(day);
    const monthName = MONTHS[month - 1]!;
    const dayOfYear = dayNumber(day) - dayNumber({ year, month: 1, day: 1 }) + 1;
    const daysInYear = isLeapYear(year) ? 366 : 365;
    const { weekYear, week, weekday: weekdayNumber } = isoWeekOf(day);
    const data = {
      iso: formatDate(day),
      weekday,
      long: `${weekday}, ${d} ${monthName} ${year}`,
      usLong: `${weekday}, ${monthName} ${d}, ${year}`,
      us: `${pad(month)}/${pad(d)}/${pad(year, 4)}`,
      dayMonthYear: `${pad(d)}/${pad(month)}/${pad(year, 4)}`,
      dotted: `${pad(d)}.${pad(month)}.${pad(year, 4)}`,
      compact: `${pad(year, 4)}${pad(month)}${pad(d)}`,
      ordinal: `the ${d}${ordinalSuffix(d)} of ${monthName} ${year}`,
      isoWeek: `${pad(weekYear, 4)}-W${pad(week)}-${weekdayNumber}`,
      week,
      dayOfYear,
      daysLeftInYear: daysInYear - dayOfYear,
      quarter: `Q${Math.ceil(month / 3)}`,
      unixMidnightUtc: (dayNumber(day) * DAY_MS) / 1000,
      timeZone: zone,
    };
    const text = [
      `${data.long}`,
      `ISO 8601: ${data.iso}`,
      `US: ${data.us} (${data.usLong})`,
      `day/month/year: ${data.dayMonthYear}, ${data.dotted}`,
      `compact: ${data.compact}`,
      `ISO week ${week} (${data.isoWeek}), ${data.quarter}`,
      `day ${dayOfYear} of ${daysInYear}, ${data.daysLeftInYear} left this year`,
      ...(zone ? [`today in ${zone}`] : []),
    ].join('\n');
    return { text, data: out(data).data };
  },
};

// ----- grams and cups -----

const US_CUP_ML = 236.5882365; // 8 US fluid ounces, exact by definition
const VOLUME_ML: Record<string, number> = { cup: US_CUP_ML, 'metric-cup': 250, tbsp: US_CUP_ML / 16, tsp: US_CUP_ML / 48, ml: 1, l: 1000, floz: US_CUP_ML / 8 };
// A US stick of butter is sold by weight: 4 oz (113.4 g), which is 1/2 cup or 8 tbsp.
const MASS_G: Record<string, number> = { g: 1, kg: 1000, oz: 28.349523125, lb: 453.59237, stick: 113.3980925 };

// Grams in one level US cup (236.6 mL), spooned and levelled; packed where the name says so.
// Typical kitchen figures: real ingredients vary with brand, grind, moisture and how they are scooped.
const GRAMS_PER_CUP: Record<string, number> = {
  water: 236.6,
  milk: 245,
  'all-purpose-flour': 120,
  'bread-flour': 127,
  'whole-wheat-flour': 120,
  'cake-flour': 114,
  'granulated-sugar': 200,
  'brown-sugar-packed': 213,
  'powdered-sugar': 120,
  butter: 227,
  'vegetable-oil': 218,
  honey: 340,
  'white-rice-uncooked': 185,
  'rolled-oats': 90,
  'cocoa-powder': 85,
  cornstarch: 128,
  'table-salt': 292,
  'chocolate-chips': 170,
  'chopped-nuts': 120,
  yogurt: 245,
};

const KITCHEN_UNITS = [...Object.keys(MASS_G), ...Object.keys(VOLUME_ML)];
const KITCHEN_UNIT_LABELS = { stick: 'Stick of butter', cup: 'Cup (US)', 'metric-cup': `Metric cup (${VOLUME_ML['metric-cup']} mL)` };

/** The nearest eighth as kitchen fractions: 1.25 -> "1 1/4". */
function eighths(value: number): string {
  const total = Math.round(value * 8);
  const whole = Math.floor(total / 8);
  const rest = total % 8;
  if (rest === 0) return String(whole);
  const g = rest % 4 === 0 ? 4 : rest % 2 === 0 ? 2 : 1;
  const fraction = `${rest / g}/${8 / g}`;
  return whole === 0 ? fraction : `${whole} ${fraction}`;
}

/**
 * The amount in the kitchen measure asked for, to the nearest eighth; when that rounds to nothing,
 * in the next smaller spoon (0.06 cup is about 1 tbsp, not "about 0 cups"), and below 1/8 tsp a pinch.
 */
function kitchenMeasure(ml: number, unit: string): string {
  const ladder = [unit, ...['tbsp', 'tsp'].filter((u) => VOLUME_ML[u]! < VOLUME_ML[unit]!)];
  for (const u of ladder) {
    const shown = eighths(ml / VOLUME_ML[u]!);
    // "1/2 cup" and "1 cup" are singular; "1 1/4 cups" and "2 cups" plural.
    const single = shown === '1' || (!shown.includes(' ') && shown.includes('/'));
    if (shown !== '0') return `about ${shown} ${single ? u.replace('metric-cup', 'metric cup') : ({ cup: 'cups', 'metric-cup': 'metric cups' } as Record<string, string>)[u] ?? u}`;
  }
  return 'a pinch (less than 1/8 tsp)';
}

export const kitchen: Engine = {
  id: 'calc-kitchen',
  formula: [
    {
      title: 'Grams to cups',
      when: { from: 'g', to: 'cup' },
      lines: ['cups = g ÷ d'],
      where: { cups: 'the amount in US cups', g: 'the weight in grams', d: 'the grams in one level US cup of the ingredient, which the result names' },
      assumes: [
        'A cup of all-purpose flour weighs about 120 g, of granulated sugar 200 g and of butter 227 g.',
        'The ingredient is spooned in and levelled; a packed or heaped cup weighs more.',
        'The result is rounded to three decimal places.',
      ],
      inputs: { g: 'amount', d: 'data:gramsPerCup' },
      results: { cups: 'result' },
      within: 0.0005,
      cases: [{ amount: 250 }, { amount: 100, ingredient: 'granulated-sugar' }, { amount: 340, ingredient: 'butter' }],
    },
    {
      title: 'Cups to grams',
      when: { from: 'cup', to: 'g' },
      lines: ['g = cups × d'],
      where: { g: 'the weight in grams', cups: 'the amount in US cups', d: 'the grams in one level US cup of the ingredient, which the result names' },
      assumes: [
        'A US cup is 236.588 mL: 16 tablespoons or 48 teaspoons.',
        'The result is rounded to three decimal places.',
      ],
      inputs: { cups: 'amount', d: 'data:gramsPerCup' },
      results: { g: 'result' },
      within: 0.0005,
      cases: [{ amount: 1, from: 'cup', to: 'g', ingredient: 'butter' }, { amount: 2.5, from: 'cup', to: 'g' }, { amount: 0.75, from: 'cup', to: 'g', ingredient: 'granulated-sugar' }],
    },
  ],
  params: {
    amount: num('How much you have, in "from" units.'),
    from: { type: 'enum', values: KITCHEN_UNITS, default: 'g', description: 'Unit of the amount: g, kg, oz, lb (weight), stick (a US stick of butter, 4 oz) or cup (US), metric-cup (250 mL), tbsp, tsp, ml, l, floz (volume).', valueLabels: KITCHEN_UNIT_LABELS },
    to: { type: 'enum', values: KITCHEN_UNITS, default: 'cup', description: 'Unit to convert to.', valueLabels: KITCHEN_UNIT_LABELS },
    ingredient: { type: 'enum', values: Object.keys(GRAMS_PER_CUP), default: 'all-purpose-flour', description: 'What is being measured; sets how many grams fill a cup.' },
  },
  /**
   * A page that fixes a measure and a weight (/cups-to-grams) lists one of the measure for every ingredient; a
   * page that fixes the ingredient (/butter-converter) lists one of every unit of it in grams.
   */
  tables(fixed) {
    const { from, to } = fixed;
    const ingredient = typeof fixed.ingredient === 'string' && fixed.ingredient in GRAMS_PER_CUP ? fixed.ingredient : undefined;
    const words = (name: string) => name.replace(/-/g, ' ');
    const answer = (data: unknown) => (data as { result: number }).result;
    if (ingredient && from === undefined && to === undefined) {
      const units = KITCHEN_UNITS.filter((unit) => unit !== 'g' && (unit !== 'stick' || ingredient === 'butter'));
      return [{
        runs: units.map((unit) => ({ amount: 1, from: unit, to: 'g', ingredient })),
        read: (data) => ({
          title: `One of each unit of ${words(ingredient)}, in grams`,
          head: ['Amount', 'Grams'],
          rows: units.map((unit, index) => [`1 ${unit}`, `${answer(data[index])} g`]),
          note: `Each figure is this converter’s own answer, at ${GRAMS_PER_CUP[ingredient]} g per level US cup of ${words(ingredient)}.`,
        }),
      }];
    }
    if (ingredient || typeof from !== 'string' || typeof to !== 'string' || from === 'stick' || to === 'stick' || !KITCHEN_UNITS.includes(from) || !KITCHEN_UNITS.includes(to) || (from in MASS_G) === (to in MASS_G)) return undefined;
    const ingredients = Object.keys(GRAMS_PER_CUP);
    return [{
      runs: ingredients.map((each) => ({ amount: 1, from, to, ingredient: each })),
      read: (data) => ({
        title: `1 ${from} of each ingredient, in ${to}`,
        head: ['Ingredient', `1 ${from} in ${to}`],
        rows: ingredients.map((each, index) => [words(each), `${answer(data[index])} ${to}`]),
        note: 'Each figure is this converter’s own answer, from the grams it counts in a level US cup of the ingredient; cup weights vary, so weigh it if it matters.',
      }),
    }];
  },
  run({ amount, from, to, ingredient }) {
    positive('amount', amount);
    need((from !== 'stick' && to !== 'stick') || ingredient === 'butter', 'A stick is a measure of butter: set "ingredient" to butter');
    const density = GRAMS_PER_CUP[ingredient]! / US_CUP_ML; // grams per mL
    const grams = from in MASS_G ? amount * MASS_G[from]! : amount * VOLUME_ML[from]! * density;
    const result = to in MASS_G ? grams / MASS_G[to]! : grams / density / VOLUME_ML[to]!;
    const crossing = (from in MASS_G) !== (to in MASS_G);
    const spoonish = to === 'cup' || to === 'metric-cup' || to === 'tbsp' || to === 'tsp';
    return out({
      result: roundTo(result, 3), unit: to,
      kitchenMeasure: spoonish ? kitchenMeasure(result * VOLUME_ML[to]!, to) : undefined,
      grams: roundTo(grams, 2),
      gramsPerCup: crossing ? GRAMS_PER_CUP[ingredient] : undefined,
      note: crossing ? `Uses ${GRAMS_PER_CUP[ingredient]} g per level US cup of ${ingredient.replace(/-/g, ' ')}; weigh it if it matters, as cup weights vary.` : undefined,
    });
  },
};

// ----- APR and APY -----

const COMPOUNDING: Record<string, number> = { annually: 1, semiannually: 2, quarterly: 4, monthly: 12, weekly: 52, daily: 365, continuously: Infinity };

const apyFrom = (apr: number, n: number) => (n === Infinity ? Math.expm1(apr) : Math.expm1(n * Math.log1p(apr / n)));
const aprFrom = (apy: number, n: number) => (n === Infinity ? Math.log1p(apy) : n * Math.expm1(Math.log1p(apy) / n));

export const apy: Engine = {
  id: 'calc-apy',
  formula: [
    {
      title: 'Interest added monthly',
      when: { direction: 'apr-to-apy', compounding: 'monthly' },
      lines: ['APY = ((1 + APR ÷ 100 ÷ 12)^12 − 1) × 100'],
      where: { APY: 'the annual percentage yield, in percent', APR: 'the nominal annual rate, in percent' },
      assumes: ['Interest is added 12 times a year, each time on the balance with the interest already added.'],
      inputs: { APR: 'ratePercent' },
      results: { APY: 'apyPercent' },
      cases: [{ ratePercent: 5 }, { ratePercent: 4.35 }],
    },
    {
      title: 'Interest added daily',
      when: { direction: 'apr-to-apy', compounding: 'daily' },
      lines: ['APY = ((1 + APR ÷ 100 ÷ 365)^365 − 1) × 100'],
      where: { APY: 'the annual percentage yield, in percent', APR: 'the nominal annual rate, in percent' },
      assumes: ['Interest is added 365 times a year; for another number of times, put it in place of both 365s.'],
      inputs: { APR: 'ratePercent' },
      results: { APY: 'apyPercent' },
      cases: [{ ratePercent: 5, compounding: 'daily' }, { ratePercent: 4.35, compounding: 'daily' }],
    },
    {
      title: 'Interest added continuously',
      when: { direction: 'apr-to-apy', compounding: 'continuously' },
      lines: ['APY = (exp(APR ÷ 100) − 1) × 100'],
      where: { APY: 'the annual percentage yield, in percent', APR: 'the nominal annual rate, in percent' },
      assumes: ['Here exp(x) is e to the power x: what adding interest ever more often tends to.'],
      inputs: { APR: 'ratePercent' },
      results: { APY: 'apyPercent' },
      cases: [{ ratePercent: 4, compounding: 'continuously' }, { ratePercent: 6.2, compounding: 'continuously' }],
    },
    {
      title: 'APR from an APY, interest added monthly',
      when: { direction: 'apy-to-apr', compounding: 'monthly' },
      lines: ['APR = ((1 + APY ÷ 100)^(1 ÷ 12) − 1) × 12 × 100'],
      where: { APR: 'the nominal annual rate, in percent', APY: 'the annual percentage yield, in percent' },
      assumes: ['Interest is added 12 times a year; for another number of times, put it in place of both 12s.'],
      inputs: { APY: 'ratePercent' },
      results: { APR: 'aprPercent' },
      cases: [{ ratePercent: 5, direction: 'apy-to-apr' }, { ratePercent: 4.35, direction: 'apy-to-apr' }],
    },
  ],
  params: {
    ratePercent: num('The rate you know, in percent: the APR (nominal annual rate) or, with direction apy-to-apr, the APY.'),
    compounding: { type: 'enum', values: Object.keys(COMPOUNDING), default: 'monthly', description: 'How often interest is added.' },
    direction: { type: 'enum', values: ['apr-to-apy', 'apy-to-apr'], default: 'apr-to-apy', description: 'Which way to convert.', valueLabels: { 'apr-to-apy': 'APR to APY', 'apy-to-apr': 'APY to APR' } },
    principal: { type: 'number', description: 'Optional balance, to show the interest earned in one year.' },
  },
  run({ ratePercent, compounding, direction, principal }) {
    need(ratePercent > -100 && ratePercent <= 1000, '"ratePercent" must be above -100 and at most 1000');
    const n = COMPOUNDING[compounding]!;
    const r = ratePercent / 100;
    const aprRate = direction === 'apr-to-apy' ? r : aprFrom(r, n);
    const apyRate = direction === 'apr-to-apy' ? apyFrom(r, n) : r;
    const byCompounding = Object.fromEntries(Object.entries(COMPOUNDING).map(([name, m]) => [name, clean(apyFrom(aprRate, m) * 100)]));
    const { data } = out({
      aprPercent: clean(aprRate * 100), apyPercent: clean(apyRate * 100), compounding,
      interestOneYear: principal === undefined ? undefined : roundTo(principal * apyRate, 2),
      formula: n === Infinity ? 'APY = e^APR - 1' : `APY = (1 + APR/${n})^${n} - 1`,
      apyByCompounding: byCompounding,
    }) as { data: Record<string, any> };
    // Rates read to 4 decimals (banks quote 2); the data keeps 12 significant digits.
    const pct = (value: number) => `${roundTo(value, 4)}%`;
    return {
      text: [
        `APY: ${pct(data.apyPercent)}`,
        `APR: ${pct(data.aprPercent)}, compounded ${compounding}`,
        ...(data.interestOneYear === undefined ? [] : [`interest in one year on ${principal}: ${data.interestOneYear}`]),
        `formula: ${data.formula}`,
        'APY by compounding:',
        ...Object.entries(byCompounding).map(([name, value]) => `  ${name}: ${pct(value)}`),
      ].join('\n'),
      data,
    };
  },
};

// ----- adult height -----

const CM_PER_IN = 2.54;

const feetInches = (cm: number): string => {
  const inches = cm / CM_PER_IN;
  let feet = Math.floor(inches / 12);
  let rest = Math.round((inches - feet * 12) * 10) / 10;
  if (rest >= 12) { feet++; rest -= 12; }
  return `${feet} ft ${rest} in`;
};

/**
 * A parent's height in cm: a number in `unit`, a number with its own unit ("163 cm", "64 in"), or feet and inches the
 * way Americans and Britons give their height ("5'4\"", "5 ft 4", "5′4″", "5 feet 4 inches").
 */
function heightCm(value: unknown, name: string, unit: string): number {
  if (typeof value === 'number') return value * (unit === 'in' ? CM_PER_IN : 1);
  const text = String(value).trim().toLowerCase().replace(/[’′]/g, "'").replace(/[”″]|''/g, '"');
  const plain = parseDecimal(text);
  if (plain !== undefined) return plain * (unit === 'in' ? CM_PER_IN : 1);
  const n = String.raw`(\d+(?:\.\d+)?)`;
  const feet = new RegExp(String.raw`^${n}\s*(?:'|ft\.?|feet|foot)\s*(?:${n}\s*(?:"|in\.?|inch|inches)?)?$`).exec(text);
  if (feet) return (Number(feet[1]) * 12 + Number(feet[2] ?? 0)) * CM_PER_IN;
  const own = new RegExp(String.raw`^${n}\s*(cm|in\.?|inch|inches|")$`).exec(text);
  if (own) return Number(own[1]) * (own[2] === 'cm' ? 1 : CM_PER_IN);
  throw new ToolError(text === ''
    ? `"${name}" is empty: give a height such as 163, 64 or 5'4"`
    : `"${name}" must be a height such as 163 (in the chosen unit), 163 cm, 64 in or 5'4" (got "${String(value).trim().slice(0, 20)}")`);
}

export const childHeight: Engine = {
  id: 'calc-child-height',
  formula: [
    {
      title: 'For a boy',
      when: { sex: 'boy', unit: 'cm' },
      lines: ['H = (m + f + 13) ÷ 2', 'low = H − 8.5', 'high = H + 8.5'],
      where: { H: 'the predicted adult height in cm', low: 'the lower end of the likely range', high: 'the upper end of the likely range', m: 'the mother’s height in cm', f: 'the father’s height in cm' },
      assumes: [
        'This is the mid-parental (Tanner) method: the parents’ average, moved up 6.5 cm for a boy.',
        'About 95% of children end within 8.5 cm either side; nutrition, health and the timing of puberty move it.',
        'A height in inches or in feet and inches is turned into centimetres first, at 2.54 cm to the inch.',
      ],
      inputs: { m: 'motherHeight', f: 'fatherHeight' },
      results: { H: 'predictedCm', low: 'rangeCm.0', high: 'rangeCm.1' },
      within: 0.05,
      cases: [{ motherHeight: '165', fatherHeight: '180', sex: 'boy' }, { motherHeight: '158', fatherHeight: '171', sex: 'boy' }],
    },
    {
      title: 'For a girl',
      when: { sex: 'girl', unit: 'cm' },
      lines: ['H = (m + f − 13) ÷ 2', 'low = H − 8.5', 'high = H + 8.5'],
      where: { H: 'the predicted adult height in cm', low: 'the lower end of the likely range', high: 'the upper end of the likely range', m: 'the mother’s height in cm', f: 'the father’s height in cm' },
      assumes: ['The parents’ average is moved down 6.5 cm for a girl.'],
      inputs: { m: 'motherHeight', f: 'fatherHeight' },
      results: { H: 'predictedCm', low: 'rangeCm.0', high: 'rangeCm.1' },
      within: 0.05,
      cases: [{ motherHeight: '165', fatherHeight: '180', sex: 'girl' }, { motherHeight: '158', fatherHeight: '171', sex: 'girl' }],
    },
  ],
  params: {
    motherHeight: { type: 'string', required: true, description: 'The mother\'s height in the chosen unit (163, or 64 for inches), or in feet and inches such as 5\'4" or 5 ft 4.' },
    fatherHeight: { type: 'string', required: true, description: 'The father\'s height in the chosen unit (178, or 70 for inches), or in feet and inches such as 5\'10" or 5 ft 10.' },
    sex: { type: 'enum', values: ['boy', 'girl'], required: true, description: 'The child\'s sex, which shifts the estimate by 6.5 cm.' },
    unit: { type: 'enum', values: ['cm', 'in'], default: 'cm', description: 'Unit of heights given as a plain number; feet and inches (5\'4") are read as such whatever this is.' },
  },
  run({ motherHeight, fatherHeight, sex, unit }) {
    const mother = heightCm(motherHeight, 'motherHeight', unit);
    const father = heightCm(fatherHeight, 'fatherHeight', unit);
    for (const [name, value] of [['motherHeight', mother], ['fatherHeight', father]] as const) {
      need(value >= 100 && value <= 250, `"${name}" must be an adult height between 100 and 250 cm (39 to 98 in)`);
    }
    const mid = (mother + father + (sex === 'boy' ? 13 : -13)) / 2;
    const spread = 8.5;
    return out({
      predictedCm: roundTo(mid, 1), predictedIn: roundTo(mid / CM_PER_IN, 1), predicted: feetInches(mid),
      rangeCm: [roundTo(mid - spread, 1), roundTo(mid + spread, 1)],
      rangeIn: [roundTo((mid - spread) / CM_PER_IN, 1), roundTo((mid + spread) / CM_PER_IN, 1)],
      method: `Mid-parental height (Tanner): the parents' average, ${sex === 'boy' ? 'plus' : 'minus'} 6.5 cm for a ${sex}. About 95% of children end within 8.5 cm (3.3 in) either side; nutrition, health and puberty timing move it, so treat it as a rough guide.`,
    });
  },
};

// ----- sleep cycles -----

function parseClock(text: string): number {
  const value = text.trim().toLowerCase().replace(/\s+/g, '');
  // 7:30, 7.30 (British) and 7h30 (French) all separate hours from minutes.
  const match = /^(\d{1,2})(?:[:.h](\d{2}))?(am|pm)?$/.exec(value);
  if (!match) throw new ToolError(`"time" must be a clock time such as 07:00, 7.30, 6:30am or 22:45, or "now" (got "${text.trim().slice(0, 20)}")`);
  let hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  const half = match[3];
  if (half) {
    need(hour >= 1 && hour <= 12, '"time": with am or pm, the hour must be 1 to 12');
    hour = (hour % 12) + (half === 'pm' ? 12 : 0);
  }
  need(hour <= 23 && minute <= 59, '"time" must be between 00:00 and 23:59');
  return hour * 60 + minute;
}

const clockText = (minutes: number): string => {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  const twelve = `${h % 12 === 0 ? 12 : h % 12}:${pad(m % 60)} ${h < 12 ? 'am' : 'pm'}`;
  return `${pad(h)}:${pad(m % 60)} (${twelve})`;
};
const span = (minutes: number) => `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;

export const sleep: Engine = {
  id: 'calc-sleep',
  params: {
    time: { type: 'string', required: true, description: 'The time you want to wake up (or, with mode bedtime, the time you go to bed), such as 07:00, 7.30 or 6:30am, or "now" for this device\'s clock.' },
    mode: { type: 'enum', values: ['wake-up', 'bedtime'], default: 'wake-up', description: 'wake-up: when to go to bed to wake at "time"; bedtime: when to wake if you go to bed at "time".' },
    fallAsleepMinutes: num('Minutes it takes you to fall asleep.', 15),
    cycleMinutes: num('Length of one sleep cycle in minutes; 90 is the usual average.', 90),
  },
  run({ time, mode, fallAsleepMinutes, cycleMinutes }) {
    // "now" reads the local clock of the device running the tool.
    const isNow = String(time).trim().toLowerCase() === 'now';
    const clock = new Date();
    const at = isNow ? clock.getHours() * 60 + clock.getMinutes() : parseClock(String(time));
    need(fallAsleepMinutes >= 0 && fallAsleepMinutes <= 120, '"fallAsleepMinutes" must be between 0 and 120');
    need(cycleMinutes >= 60 && cycleMinutes <= 120, '"cycleMinutes" must be between 60 and 120');
    const counts = mode === 'wake-up' ? [6, 5, 4, 3] : [3, 4, 5, 6];
    const options = counts.map((cycles) => {
      const sleepMinutes = cycles * cycleMinutes;
      const minutes = mode === 'wake-up' ? at - sleepMinutes - fallAsleepMinutes : at + fallAsleepMinutes + sleepMinutes;
      return { time: clockText(minutes).slice(0, 5), cycles, sleep: span(sleepMinutes), recommended: cycles >= 5, display: clockText(minutes) };
    });
    const head = mode === 'wake-up'
      ? `To wake at ${clockText(at)}${isNow ? ' (now)' : ''}, go to bed at one of these times:`
      : `Going to bed ${isNow ? 'now, ' : ''}at ${clockText(at)}, wake at one of these times:`;
    const lines = options.map((o) => `${o.display}: ${o.cycles} cycles, ${o.sleep} asleep${o.recommended ? ' (recommended)' : ''}`);
    const note = `Allows ${fallAsleepMinutes} minutes to fall asleep and ${cycleMinutes}-minute cycles. Real cycles run from about 70 to 120 minutes and change through the night, so this is a rule of thumb; most adults need 7 to 9 hours.`;
    return {
      text: [head, ...lines, note].join('\n'),
      data: { mode, options: options.map(({ display: _display, ...rest }) => rest), note },
    };
  },
};

// ----- fertile window -----

export const ovulation: Engine = {
  id: 'calc-ovulation',
  params: {
    lastPeriod: { type: 'string', required: true, description: 'First day of the last period, as YYYY-MM-DD.' },
    cycleLength: num('Usual days from the start of one period to the start of the next, 21 to 45.', 28),
    lutealDays: num('Days from ovulation to the next period, usually 12 to 16.', 14),
    cycles: num('How many cycles ahead to show, 1 to 12.', 3),
  },
  run({ lastPeriod, cycleLength, lutealDays, cycles }) {
    const start = parseDate(String(lastPeriod), 'lastPeriod');
    need(Number.isInteger(cycleLength) && cycleLength >= 21 && cycleLength <= 45, '"cycleLength" must be a whole number of days from 21 to 45');
    need(Number.isInteger(lutealDays) && lutealDays >= 9 && lutealDays <= 18, '"lutealDays" must be a whole number of days from 9 to 18');
    need(lutealDays < cycleLength - 4, '"lutealDays" must be well below "cycleLength"');
    need(Number.isInteger(cycles) && cycles >= 1 && cycles <= 12, '"cycles" must be a whole number from 1 to 12');
    const at = (offset: number) => formatDate(fromDayNumber(dayNumber(start) + offset));
    const list = Array.from({ length: cycles }, (_, i) => {
      const base = i * cycleLength;
      const ovulationDay = base + cycleLength - lutealDays;
      return {
        periodStart: at(base), fertileFrom: at(ovulationDay - 5), fertileTo: at(ovulationDay + 1),
        ovulation: at(ovulationDay), nextPeriod: at(base + cycleLength),
      };
    });
    const note = 'An estimate from the calendar method: ovulation is taken as the next period minus the luteal phase, and the fertile window as the 5 days before it, the day itself and the day after. Cycles vary, so it is not reliable as contraception and is not medical advice.';
    const lines = list.map((c, i) => `cycle ${i + 1}: fertile ${c.fertileFrom} to ${c.fertileTo}, ovulation about ${c.ovulation}, next period about ${c.nextPeriod}`);
    // A last period after today (a day's slack for time zones) is most likely a typo in the year.
    const today = dayNumber(parseDate(new Date().toISOString().slice(0, 10), 'today'));
    const future = dayNumber(start) > today + 1 ? `The last period you gave, ${at(0)}, is in the future; check the date, especially the year.` : undefined;
    return { text: [...lines, note].join('\n'), ...(future ? { note: future } : {}), data: { cycles: list, note, ...(future ? { warning: future } : {}) } };
  },
};

// ----- shoe sizes -----

// Every size is worked out from the length of the shoe last in centimetres:
// UK adult = 3 × last (in) - 25, UK child = 3 × last (in) - 12 (barleycorns of 1/3 inch),
// EU = 1.5 × last (cm) (Paris points of 2/3 cm), and the Japanese and Mondopoint size is
// the foot length in cm, taken as 1 cm shorter than the last. US sizes are the UK size
// plus 1 (men), 2 (women) or 1 (children).
const BARLEYCORN = 2.54 / 3;
const TOE_ROOM = 1;

type Fit = 'men' | 'women' | 'kids';

function lastFrom(size: number, system: string, fit: Fit): number {
  const ukOffset = fit === 'kids' ? 12 : 25;
  const usShift = fit === 'women' ? 2 : 1;
  switch (system) {
    case 'uk': return (size + ukOffset) * BARLEYCORN;
    case 'us': return (size - usShift + ukOffset) * BARLEYCORN;
    case 'eu': return size / 1.5;
    default: return size + TOE_ROOM; // jp and foot length in cm
  }
}

const half = (x: number) => Math.round(x * 2) / 2;

/** One length of last in every system: the sizes as they are shown (to the nearest half), and before rounding. */
function shoeSizes(last: number, fit: Fit) {
  const ukOffset = fit === 'kids' ? 12 : 25;
  const uk = last / BARLEYCORN - ukOffset;
  const us = uk + (fit === 'women' ? 2 : 1);
  const foot = last - TOE_ROOM;
  return { us, uk, foot, shown: { us: half(us), uk: half(uk), eu: half(last * 1.5), jp: half(foot) } };
}

const SHOE_NOTE = 'Sizes follow the standard last-length formulas and are rounded to the nearest half size; brands differ by up to a size, so check the maker\'s own chart.';
const FIT_WORDS: Record<Fit, string> = { men: 'Men\'s', women: 'Women\'s', kids: 'Children\'s' };
/** Children's sizes stop at 13½: the next half size is 1 on the adult scale, which the men's chart starts with. */
const LAST_KIDS_SIZE = 13.5;

/**
 * The chart of a fit: every US half size from UK 0 up, to the longest last the converter takes (40 cm) or, for
 * children, to 13½. Each row is worked out as the answer for that US size is, so the two cannot disagree. A size
 * that was asked about and is not among them (a child's size above 13½) gets its own row.
 */
function shoeChart(fit: Fit, given?: number): { us: number; uk: number; eu: number; jp: number }[] {
  const row = (us: number) => shoeSizes(lastFrom(us, 'us', fit), fit).shown;
  const rows: ReturnType<typeof row>[] = [];
  for (let us = fit === 'women' ? 2 : 1; lastFrom(us, 'us', fit) < 40 && (fit !== 'kids' || us <= LAST_KIDS_SIZE); us += 0.5) rows.push(row(us));
  if (given !== undefined && given > 0 && !rows.some((r) => r.us === given)) rows.push(row(given));
  return rows.sort((a, b) => a.us - b.us);
}

/** A chart as text: one row a size, the row nearest the size asked about ending in a star. */
function chartText(title: string, header: string[], rows: (string | number)[][], marked: number): string {
  const starred = marked >= 0;
  return `${title}${starred ? ' (* = nearest to the size given)' : ''}:\n${table(starred ? [...header, ''] : header, rows.map((cells, at) => (starred ? [...cells, at === marked ? '*' : ''] : cells)))}`;
}

export const shoeSize: Engine = {
  id: 'calc-shoe-size',
  formula: [
    {
      title: 'From a US men’s size',
      when: { from: 'us', fit: 'men' },
      lines: ['UK = US − 1', 'EU = L × 1.5', 'foot = L − 1', 'L = (US + 24) × 2.54 ÷ 3'],
      where: { UK: 'the UK size', EU: 'the EU size', foot: 'the foot length in cm, which is also the Japanese size', L: 'the length of the last the shoe is made on, in cm', US: 'the US men’s size' },
      assumes: [
        'A US or UK size is a third of an inch of last, and an EU size two thirds of a centimetre.',
        'The last is 1 cm longer than the foot, for toe room.',
        'Sizes are shown to the nearest half; brands differ by up to a size, so check the maker’s own chart.',
      ],
      inputs: { US: 'size' },
      results: { UK: 'exact.uk', EU: 'exact.eu', foot: 'footLengthCm', L: 'exact.lastCm' },
      within: { UK: 0.005, EU: 0.005, foot: 0.05, L: 0.005 },
      cases: [{ size: 9 }, { size: 11.5 }],
    },
    {
      title: 'From a US women’s size',
      when: { from: 'us', fit: 'women' },
      lines: ['UK = US − 2', 'EU = L × 1.5', 'foot = L − 1', 'L = (US + 23) × 2.54 ÷ 3'],
      where: { UK: 'the UK size', EU: 'the EU size', foot: 'the foot length in cm, which is also the Japanese size', L: 'the length of the last the shoe is made on, in cm', US: 'the US women’s size' },
      assumes: ['A US women’s size is one more than the US men’s size for the same last.'],
      inputs: { US: 'size' },
      results: { UK: 'exact.uk', EU: 'exact.eu', foot: 'footLengthCm', L: 'exact.lastCm' },
      within: { UK: 0.005, EU: 0.005, foot: 0.05, L: 0.005 },
      cases: [{ size: 7, fit: 'women' }, { size: 9.5, fit: 'women' }],
    },
    {
      title: 'From a US children’s size',
      when: { from: 'us', fit: 'kids' },
      lines: ['UK = US − 1', 'EU = L × 1.5', 'foot = L − 1', 'L = (US + 11) × 2.54 ÷ 3'],
      where: { UK: 'the UK size', EU: 'the EU size', foot: 'the foot length in cm, which is also the Japanese size', L: 'the length of the last the shoe is made on, in cm', US: 'the US children’s size' },
      assumes: ['Children’s sizes run to 13½; the next size up is 1 on the adult scale.'],
      inputs: { US: 'size' },
      results: { UK: 'exact.uk', EU: 'exact.eu', foot: 'footLengthCm', L: 'exact.lastCm' },
      within: { UK: 0.005, EU: 0.005, foot: 0.05, L: 0.005 },
      cases: [{ size: 13, fit: 'kids' }, { size: 8.5, fit: 'kids' }],
    },
  ],
  params: {
    size: optNum('The size you know. Leave it out for the whole chart of the fit.'),
    from: { type: 'enum', values: ['us', 'uk', 'eu', 'jp', 'foot-cm'], default: 'us', description: 'Sizing system of "size"; jp (and Mondopoint) is the foot length in cm, as is foot-cm.', valueLabels: { jp: 'Japan (foot length in cm)', 'foot-cm': 'Foot length in cm' } },
    fit: { type: 'enum', values: ['men', 'women', 'kids'], default: 'men', description: 'Which size chart: men\'s, women\'s or children\'s.', valueLabels: { men: "Men's", women: "Women's", kids: "Children's" } },
    chart: { type: 'boolean', default: false, description: 'After the answer for "size", also list the whole chart of the fit: every half size in US, UK, EU and Japanese, with the row nearest your size marked.' },
  },
  run({ size, from, fit, chart }) {
    const listed = (given?: number) => {
      const rows = shoeChart(fit as Fit, given);
      const text = chartText(`${FIT_WORDS[fit as Fit]} shoe sizes`, ['US', 'UK', 'EU', 'JP (cm)'], rows.map((r) => [r.us, r.uk, r.eu, r.jp]), given === undefined ? -1 : rows.findIndex((r) => r.us === given));
      return { rows, text };
    };
    if (size === undefined) {
      const { rows, text } = listed();
      return { text: `${text}\n\nnote: ${SHOE_NOTE}`, data: { fit, chart: rows, note: SHOE_NOTE } };
    }
    // UK sizes start at 0 (the first row of every chart); in the other systems a size is above 0.
    if (!(size === 0 && from === 'uk')) positive('size', size);
    const last = lastFrom(size, from, fit as Fit);
    const { us, uk, foot, shown } = shoeSizes(last, fit as Fit);
    need(last > 7 && last < 40, 'That size is outside the range these charts cover');
    if (fit !== 'kids') need(uk >= 0, 'That is below the adult range; use the kids chart');
    const { text, data } = out({ ...shown, footLengthCm: roundTo(foot, 1), footLengthIn: roundTo(foot / CM_PER_IN, 1), note: SHOE_NOTE });
    const answer = { ...(data as object), fit, exact: { us: roundTo(us, 2), uk: roundTo(uk, 2), eu: roundTo(last * 1.5, 2), lastCm: roundTo(last, 2) } };
    if (!chart) return { text, data: answer };
    const whole = listed(shown.us);
    return { text: `${text}\n\n${whole.text}`, data: { ...answer, chart: whole.rows } };
  },
};

// ----- ring sizes -----

// US: inner diameter = 11.63 mm + 0.8128 mm per size (0.458 in + 0.032 in per size).
// UK and Australia: letters from A = 37.5 mm inner circumference, 1.25 mm a letter.
// EU (ISO 8653): the inner circumference in mm. Japan: about 40 mm + 1 mm a size of circumference.
const US_BASE = 11.6332;
const US_STEP = 0.8128;
const UK_A = 37.5;
const UK_STEP = 1.25;

function ukLetter(circumference: number): string | undefined {
  const index = Math.round(((circumference - UK_A) / UK_STEP) * 2) / 2;
  if (index < 0 || index > 25) return undefined;
  const letter = String.fromCharCode(65 + Math.floor(index));
  return index % 1 ? `${letter}½` : letter;
}

function circumferenceFromUk(text: string): number {
  const match = /^([A-Za-z])\s*(½|1\/2|\.5)?$/.exec(text.trim());
  if (!match) throw new ToolError('A UK ring size is a letter A to Z, optionally with ½, such as "N" or "N½"');
  return UK_A + (match[1]!.toUpperCase().charCodeAt(0) - 65 + (match[2] ? 0.5 : 0)) * UK_STEP;
}

/** One inside circumference in every system, as the answer shows it: US to the nearest quarter, UK to the half letter. */
function ringSizes(circumference: number) {
  const diameter = circumference / Math.PI;
  return {
    us: Math.round(((diameter - US_BASE) / US_STEP) * 4) / 4, uk: ukLetter(circumference), eu: Math.round(circumference), jp: circumference - 40 >= 0.5 ? Math.round(circumference - 40) : undefined,
    diameterMm: roundTo(diameter, 2), circumferenceMm: roundTo(circumference, 2),
  };
}

const usCircumference = (us: number) => (US_BASE + US_STEP * us) * Math.PI;
const [MIN_RING_MM, MAX_RING_MM] = [11, 26];
const RING_NOTE = 'US to the nearest quarter, UK to the nearest half letter, EU and Japanese to the nearest whole size; jewellers\' gauges differ slightly, so measure a ring that fits when you can.';

/**
 * The ring size chart: every US half size from 0 to the widest ring the converter takes (26 mm across), each row
 * worked out as the answer for that US size is. A quarter size that was asked about gets its own row.
 */
function ringChart(given?: number): ReturnType<typeof ringSizes>[] {
  const rows: ReturnType<typeof ringSizes>[] = [];
  for (let us = 0; usCircumference(us) / Math.PI <= MAX_RING_MM; us += 0.5) rows.push(ringSizes(usCircumference(us)));
  if (given !== undefined && given >= 0 && !rows.some((r) => r.us === given)) rows.push(ringSizes(usCircumference(given)));
  return rows.sort((a, b) => a.us - b.us);
}

export const ringSize: Engine = {
  id: 'calc-ring-size',
  formula: {
    title: 'From a US size',
    when: { from: 'us' },
    lines: ['d = 11.6332 + 0.8128 × US', 'C = π × d', 'EU = round(C)'],
    where: { d: 'the inside diameter in mm', C: 'the inside circumference in mm', EU: 'the EU size', US: 'the US size' },
    assumes: [
      'A US size is 0.032 in (0.8128 mm) of inside diameter, and the EU size (ISO 8653) is the inside circumference in mm.',
      'A Japanese size is about the circumference less 40, and a UK letter is 1.25 mm of circumference, from A at 37.5 mm.',
      'The diameter and the circumference are rounded to two decimal places; jewellers’ gauges differ slightly.',
    ],
    inputs: { US: 'size' },
    results: { d: 'diameterMm', C: 'circumferenceMm', EU: 'eu' },
    within: { d: 0.005, C: 0.005 },
    cases: [{ size: '7' }, { size: '4.5' }, { size: '10.25' }],
  },
  params: {
    size: { type: 'string', description: 'The size or measurement you know, such as 7, N½, 54 or 17.3 (or 17,3). Leave it out for the whole chart.' },
    from: { type: 'enum', values: ['us', 'uk', 'eu', 'jp', 'diameter-mm', 'circumference-mm'], default: 'us', description: 'What "size" is: a US, UK (letter), EU or Japanese size, or the inside diameter or circumference in mm.', valueLabels: { uk: 'UK (letter)', jp: 'Japan', 'diameter-mm': 'Inside diameter in mm', 'circumference-mm': 'Inside circumference in mm' } },
    chart: { type: 'boolean', default: false, description: 'After the answer for "size", also list the whole chart: every US half size with its UK letter, EU and Japanese size, diameter and circumference, and the row nearest your size marked.' },
  },
  run({ size, from, chart }) {
    const listed = (given?: number) => {
      const rows = ringChart(given);
      // Beyond Z there is no UK letter, and below about US 1½ no Japanese size: the answer leaves those out, the chart shows a dash.
      const cells = rows.map((r) => [r.us, r.uk ?? '-', r.eu, r.jp ?? '-', r.diameterMm, r.circumferenceMm]);
      // In the data a row has only the sizes there are, as the answer does.
      return { rows: rows.map((r) => out(r).data), text: chartText('Ring sizes', ['US', 'UK', 'EU', 'JP', 'diameter mm', 'circumference mm'], cells, given === undefined ? -1 : rows.findIndex((r) => r.us === given)) };
    };
    const text = size === undefined ? '' : String(size).trim();
    if (text === '') {
      const whole = listed();
      return { text: `${whole.text}\n\nnote: ${RING_NOTE}`, data: { chart: whole.rows, note: RING_NOTE } };
    }
    let circumference: number;
    if (from === 'uk') circumference = circumferenceFromUk(text);
    else {
      // A single decimal comma (17,3 mm) is read as a point: ring sizes never need a thousands separator.
      const value = parseDecimal(text.replace(/^(\d+),(\d+)$/, '$1.$2').replace(/\s*½$/, '.5').replace(/^\.5$/, '0.5')) ?? NaN;
      need(Number.isFinite(value) && value >= 0, `"size" must be a number for ${from} (got "${text.slice(0, 20)}")`);
      circumference = from === 'us' ? usCircumference(value)
        : from === 'eu' || from === 'circumference-mm' ? value
          : from === 'jp' ? 40 + value
            : value * Math.PI;
    }
    const diameter = circumference / Math.PI;
    need(diameter >= MIN_RING_MM && diameter <= MAX_RING_MM, 'That is outside the range of ring sizes (an inside diameter of 11 to 26 mm)');
    const sizes = ringSizes(circumference);
    const answer = out({ ...sizes, note: RING_NOTE });
    if (!chart) return answer;
    const whole = listed(sizes.us);
    return { text: `${answer.text}\n\n${whole.text}`, data: { ...(answer.data as object), chart: whole.rows } };
  },
};
