// Training numbers: heart-rate zones, VO2 max field tests, one-rep max, powerlifting scores,
// calories burned by MET, steps to distance, race-time prediction and cycling power.
import { capitalised, labelWith } from '../../value-labels.ts';
import { ToolError, type Engine } from '../../registry.ts';
import { assertFiniteResult, finite, need, num, optNum, out, positive, roundTo } from '../calc/util.ts';

const LB = 0.45359237;
const MILE_M = 1609.344;

/** "1:23:45" or "23:45" to seconds. */
function seconds(text: string, name: string): number {
  const parts = String(text).trim().split(':');
  const ok = parts.length >= 2 && parts.length <= 3 && parts.every((p, i) => (i === parts.length - 1 ? /^\d{1,2}(\.\d+)?$/ : /^\d+$/).test(p));
  if (!ok) throw new ToolError(`"${name}" must be written as h:mm:ss or mm:ss, such as 50:00 or 3:45:00`);
  const v = parts.map(Number);
  const [h, m, s] = v.length === 3 ? v as [number, number, number] : [0, v[0]!, v[1]!];
  need(s < 60 && (v.length === 2 || m < 60), `"${name}" has minutes or seconds of 60 or more`);
  return h * 3600 + m * 60 + s;
}

function clock(total: number): string {
  const s = Math.round(finite(total));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

// ----- heart-rate zones -----

const ZONES: [string, number, number][] = [
  ['zone 1 (recovery)', 50, 60], ['zone 2 (endurance)', 60, 70], ['zone 3 (tempo)', 70, 80], ['zone 4 (threshold)', 80, 90], ['zone 5 (maximum)', 90, 100],
];

export const heartRateZones: Engine = {
  id: 'health-heart-rate-zones',
  formula: [
    {
      title: 'Maximum heart rate by Tanaka (2001)',
      when: { formula: 'tanaka' },
      lines: ['HRmax = 208 − 0.7 × a'],
      where: { HRmax: 'the estimated maximum heart rate, in beats a minute', a: 'the age in years' },
      assumes: ['A measured maximum, when one is given, is used in place of the estimate.', 'The maximum is rounded to a whole beat.'],
      inputs: { a: 'age' },
      results: { HRmax: 'maxHr' },
      within: 0.5,
      cases: [{ age: 40 }, { age: 27 }, { age: 63 }],
      covers: (args) => args.maxHr === undefined,
    },
    {
      title: 'Maximum heart rate by Fox',
      when: { formula: 'fox' },
      lines: ['HRmax = 220 − a'],
      where: { HRmax: 'the estimated maximum heart rate, in beats a minute', a: 'the age in years' },
      assumes: ['A measured maximum, when one is given, is used in place of the estimate.', 'The maximum is rounded to a whole beat.'],
      inputs: { a: 'age' },
      results: { HRmax: 'maxHr' },
      within: 0.5,
      cases: [{ age: 40, formula: 'fox' }, { age: 27, formula: 'fox' }, { age: 63, formula: 'fox' }],
      covers: (args) => args.maxHr === undefined,
    },
    {
      title: 'Maximum heart rate by Gulati (2010), for women',
      when: { formula: 'gulati' },
      lines: ['HRmax = 206 − 0.88 × a'],
      where: { HRmax: 'the estimated maximum heart rate, in beats a minute', a: 'the age in years' },
      assumes: ['A measured maximum, when one is given, is used in place of the estimate.', 'The maximum is rounded to a whole beat.'],
      inputs: { a: 'age' },
      results: { HRmax: 'maxHr' },
      within: 0.5,
      cases: [{ age: 40, formula: 'gulati' }, { age: 27, formula: 'gulati' }, { age: 63, formula: 'gulati' }],
      covers: (args) => args.maxHr === undefined,
    },
  ],
  params: {
    age: optNum('Age in years, to estimate maximum heart rate.'),
    maxHr: optNum('Your measured maximum heart rate, if you know it (better than any formula).'),
    restingHr: optNum('Resting heart rate, taken on waking; switches to the Karvonen (heart-rate reserve) method.'),
    formula: { type: 'enum', values: ['tanaka', 'fox', 'gulati'], default: 'tanaka', description: 'Maximum from age: tanaka 208 − 0.7 × age (2001), fox 220 − age, gulati 206 − 0.88 × age (for women, 2010).', valueLabels: { tanaka: 'Tanaka (208 − 0.7 × age)', fox: 'Fox (220 − age)', gulati: 'Gulati (206 − 0.88 × age, women)' }, hint: 'How the maximum heart rate is worked out from age.' },
  },
  run({ age, maxHr, restingHr, formula }) {
    let max: number;
    let source: string;
    if (maxHr !== undefined) {
      need(maxHr >= 100 && maxHr <= 230, '"maxHr" must be from 100 to 230');
      max = maxHr; source = 'measured';
    } else {
      need(age !== undefined, 'Give "age" or "maxHr"');
      need(age >= 10 && age <= 100, '"age" must be from 10 to 100');
      max = formula === 'fox' ? 220 - age : formula === 'gulati' ? 206 - 0.88 * age : 208 - 0.7 * age;
      source = { fox: '220 − age', gulati: '206 − 0.88 × age (Gulati)', tanaka: '208 − 0.7 × age (Tanaka)' }[formula as 'fox'];
    }
    let rest = 0;
    if (restingHr !== undefined) {
      need(restingHr >= 25 && restingHr < max - 20, '"restingHr" must be from 25 to well below the maximum');
      rest = restingHr;
    }
    const at = (pct: number) => Math.round(rest + ((max - rest) * pct) / 100);
    const zones = ZONES.map(([name, lo, hi]) => ({ zone: name, percent: `${lo}–${hi}%`, bpm: `${at(lo)}–${at(hi)}` }));
    const text = [
      `maximum heart rate: ${Math.round(max)} bpm (${source})`,
      ...zones.map((z) => `${z.zone}: ${z.bpm} bpm (${z.percent} of ${rest ? 'heart-rate reserve' : 'maximum'})`),
      rest ? `Karvonen method: resting + % × (maximum − resting ${rest}).` : 'Percentages of maximum heart rate. Add your resting heart rate for the Karvonen method.',
      'Formulas for maximum heart rate can be 10 or more beats out either way; a field test is better. An estimate, not medical advice.',
    ];
    return { text: text.join('\n'), data: { maxHr: Math.round(max), method: rest ? 'karvonen' : 'percent-of-max', zones } };
  },
};

// ----- VO2 max -----

export const vo2Max: Engine = {
  id: 'health-vo2-max',
  formula: [
    {
      title: 'Cooper test',
      when: { test: 'cooper' },
      lines: ['VO2max = (d − 504.9) ÷ 44.73'],
      where: { VO2max: 'the VO2 max in mL of oxygen for each kilogram of body weight in a minute', d: 'the metres run in 12 minutes' },
      assumes: ['This is Cooper’s equation (1968).', 'The result is rounded to one decimal place.'],
      inputs: { d: 'distance' },
      results: { VO2max: 'vo2Max' },
      within: 0.05,
      cases: [{ distance: 2800 }, { distance: 2150 }, { distance: 3320 }],
    },
    {
      title: 'Heart-rate ratio',
      when: { test: 'heart-rate-ratio' },
      lines: ['VO2max = 15.3 × HRmax ÷ HRrest'],
      where: { VO2max: 'the VO2 max in mL of oxygen for each kilogram of body weight in a minute', HRmax: 'the maximum heart rate', HRrest: 'the resting heart rate' },
      assumes: ['This is the equation of Uth and others (2004).', 'The result is rounded to one decimal place.'],
      inputs: { HRmax: 'maxHr', HRrest: 'restingHr' },
      results: { VO2max: 'vo2Max' },
      within: 0.05,
      cases: [{ test: 'heart-rate-ratio', maxHr: 190, restingHr: 60 }, { test: 'heart-rate-ratio', maxHr: 176, restingHr: 52 }, { test: 'heart-rate-ratio', maxHr: 183, restingHr: 71 }],
    },
    {
      title: 'Rockport walk test, men',
      when: { test: 'rockport', sex: 'male' },
      lines: ['VO2max = 132.853 − 0.0769 × w − 0.3877 × a + 6.315 − 3.2649 × m − 0.1565 × HR', 'm = t ÷ 60'],
      where: { VO2max: 'the VO2 max in mL of oxygen for each kilogram of body weight in a minute', w: 'the body weight in pounds', a: 'the age in years', m: 'the time for the mile in minutes', t: 'the same time in seconds', HR: 'the heart rate at the end of the walk' },
      assumes: ['This is the equation of Kline and others (1987) for a brisk walk of one mile.', 'A weight in kilograms is turned into pounds first: a pound is 0.45359237 kg.', 'The result is rounded to one decimal place.'],
      inputs: { w: 'weight', a: 'age', t: 'clock:time', HR: 'heartRate' },
      results: { VO2max: 'vo2Max' },
      within: 0.05,
      cases: [{ test: 'rockport', time: '14:00', heartRate: 130, weight: 170, weightUnit: 'lb', age: 40 }, { test: 'rockport', time: '12:45', heartRate: 142, weight: 195, weightUnit: 'lb', age: 28 }, { test: 'rockport', time: '16:20', heartRate: 118, weight: 152, weightUnit: 'lb', age: 57 }],
      covers: (args) => args.weightUnit === 'lb',
    },
    {
      title: 'Rockport walk test, women',
      when: { test: 'rockport', sex: 'female' },
      lines: ['VO2max = 132.853 − 0.0769 × w − 0.3877 × a − 3.2649 × m − 0.1565 × HR', 'm = t ÷ 60'],
      where: { VO2max: 'the VO2 max in mL of oxygen for each kilogram of body weight in a minute', w: 'the body weight in pounds', a: 'the age in years', m: 'the time for the mile in minutes', t: 'the same time in seconds', HR: 'the heart rate at the end of the walk' },
      assumes: ['This is the equation of Kline and others (1987) for a brisk walk of one mile.', 'A weight in kilograms is turned into pounds first: a pound is 0.45359237 kg.', 'The result is rounded to one decimal place.'],
      inputs: { w: 'weight', a: 'age', t: 'clock:time', HR: 'heartRate' },
      results: { VO2max: 'vo2Max' },
      within: 0.05,
      cases: [{ test: 'rockport', sex: 'female', time: '15:10', heartRate: 136, weight: 140, weightUnit: 'lb', age: 35 }, { test: 'rockport', sex: 'female', time: '13:30', heartRate: 150, weight: 128, weightUnit: 'lb', age: 24 }, { test: 'rockport', sex: 'female', time: '17:05', heartRate: 121, weight: 165, weightUnit: 'lb', age: 61 }],
      covers: (args) => args.weightUnit === 'lb',
    },
  ],
  params: {
    test: { type: 'enum', values: ['cooper', 'rockport', 'heart-rate-ratio'], default: 'cooper', description: 'cooper: distance run in 12 minutes; rockport: time and heart rate after a brisk 1-mile walk; heart-rate-ratio: maximum and resting heart rate.' },
    distance: optNum('Cooper test: metres covered in 12 minutes.'),
    time: { type: 'string', description: 'Rockport test: time for the mile, as mm:ss.' },
    heartRate: optNum('Rockport test: heart rate at the end of the walk.'),
    weight: optNum('Rockport test: body weight.'),
    weightUnit: { type: 'enum', values: ['kg', 'lb'], default: 'kg', description: 'Unit of the weight.' },
    age: optNum('Rockport test: age in years.'),
    sex: { type: 'enum', values: ['male', 'female'], default: 'male', description: 'Rockport test: sex.' },
    maxHr: optNum('Heart-rate ratio: maximum heart rate.'),
    restingHr: optNum('Heart-rate ratio: resting heart rate.'),
  },
  run({ test, distance, time, heartRate, weight, weightUnit, age, sex, maxHr, restingHr }) {
    let vo2: number;
    let source: string;
    if (test === 'cooper') {
      need(distance !== undefined, 'The Cooper test needs "distance" (metres in 12 minutes)');
      // 4,800 m in 12 minutes is just past the pace of the men's 5,000 m world record (12:35).
      need(distance >= 600 && distance <= 4800, '"distance" must be from 600 to 4800 metres: 4800 m in 12 minutes is already faster than the 5000 m world-record pace');
      vo2 = (distance - 504.9) / 44.73;
      source = 'Cooper (1968): (metres − 504.9) / 44.73';
    } else if (test === 'rockport') {
      need(time !== undefined && heartRate !== undefined && weight !== undefined && age !== undefined, 'The Rockport test needs "time", "heartRate", "weight" and "age"');
      const minutes = seconds(time, 'time') / 60;
      need(minutes >= 8 && minutes <= 30, 'A one-mile walk takes 8 to 30 minutes');
      need(heartRate >= 60 && heartRate <= 220, '"heartRate" must be from 60 to 220');
      need(age >= 18 && age <= 90, '"age" must be from 18 to 90');
      positive('weight', weight);
      const lb = weightUnit === 'kg' ? weight / LB : weight;
      need(lb * LB >= 30 && lb * LB <= 300, '"weight" must be from 30 to 300 kg (66 to 660 lb)');
      vo2 = 132.853 - 0.0769 * lb - 0.3877 * age + 6.315 * (sex === 'male' ? 1 : 0) - 3.2649 * minutes - 0.1565 * heartRate;
      source = 'Kline et al. (1987) Rockport walking test';
    } else {
      need(maxHr !== undefined && restingHr !== undefined, 'The heart-rate ratio needs "maxHr" and "restingHr"');
      need(restingHr >= 25 && maxHr > restingHr && maxHr <= 230, 'Give a resting heart rate of 25 or more, below a maximum of up to 230');
      vo2 = 15.3 * (maxHr / restingHr);
      source = 'Uth et al. (2004): 15.3 × maximum / resting heart rate';
    }
    need(vo2 > 5, 'The inputs give an implausibly low VO2 max; check them');
    need(vo2 <= 100, `The inputs give a VO2 max of ${roundTo(vo2, 1)} mL/kg/min, above the highest ever measured (about 97, in elite endurance athletes); check them`);
    return out({
      vo2Max: roundTo(vo2, 1), unit: 'mL/kg/min', formula: source,
      note: 'A field estimate, usually within about 10% of a laboratory test. Not medical advice.',
    });
  },
};

// ----- one-rep max -----

const ONE_RM: [string, (w: number, r: number) => number][] = [
  ['epley', (w, r) => w * (1 + r / 30)],
  ['brzycki', (w, r) => (w * 36) / (37 - r)],
  ['lombardi', (w, r) => w * r ** 0.1],
  ['lander', (w, r) => (100 * w) / (101.3 - 2.67123 * r)],
  ['mayhew', (w, r) => (100 * w) / (52.2 + 41.9 * Math.exp(-0.055 * r))],
  ['oconner', (w, r) => w * (1 + 0.025 * r)],
  ['wathen', (w, r) => (100 * w) / (48.8 + 53.8 * Math.exp(-0.075 * r))],
];

export const oneRepMax: Engine = {
  id: 'health-one-rep-max',
  formula: {
    lines: ['Epley = w × (1 + r ÷ 30)', 'Brzycki = w × 36 ÷ (37 − r)'],
    where: { Epley: 'the one-rep max by Epley (1985)', Brzycki: 'the one-rep max by Brzycki (1993)', w: 'the weight lifted', r: 'the repetitions done with it' },
    assumes: [
      'These are two of the seven formulas the estimate is the average of; each is rounded to one decimal place.',
      'A single repetition is its own one-rep max, and past about 10 repetitions the formulas lose accuracy.',
    ],
    inputs: { w: 'weight', r: 'reps' },
    results: { Epley: 'formulas.epley', Brzycki: 'formulas.brzycki' },
    within: 0.05,
    cases: [{ weight: 100, reps: 5 }, { weight: 82.5, reps: 8 }, { weight: 140, reps: 3 }],
    covers: (args) => args.reps > 1,
  },
  params: {
    weight: num('Weight lifted, in any unit.'),
    reps: num('Clean repetitions done with it, 1 to 12.'),
  },
  run({ weight, reps }) {
    positive('weight', weight);
    need(Number.isInteger(reps) && reps >= 1 && reps <= 12, '"reps" must be a whole number from 1 to 12; the formulas lose accuracy beyond about 10');
    const by = Object.fromEntries(ONE_RM.map(([name, f]) => [name, reps === 1 ? weight : roundTo(f(weight, reps), 1)]));
    const values = Object.values(by) as number[];
    const average = values.reduce((a, b) => a + b, 0) / values.length;
    const table = [95, 90, 85, 80, 75, 70, 65, 60, 50].map((p) => ({ percent: p, weight: roundTo((average * p) / 100, 1) }));
    const text = [
      `estimated one-rep max: ${roundTo(average, 1)} (average of ${values.length} formulas)`,
      ...Object.entries(by).map(([name, v]) => `${name}: ${v}`),
      `training loads: ${table.map((t) => `${t.percent}% ${t.weight}`).join(', ')}`,
      'Epley (1985) is w × (1 + reps / 30) and Brzycki (1993) w × 36 / (37 − reps). Use a spotter and work up to heavy singles gradually.',
    ];
    assertFiniteResult({ text, by, table });
    return { text: text.join('\n'), data: { oneRepMax: roundTo(average, 1), formulas: by, percentages: table } };
  },
};

// ----- powerlifting scores -----

const poly = (c: number[], x: number) => c.reduce((sum, k, i) => sum + k * x ** i, 0);

const WILKS = {
  male: [-216.0475144, 16.2606339, -0.002388645, -0.00113732, 7.01863e-6, -1.291e-8],
  female: [594.31747775582, -27.23842536447, 0.82112226871, -0.00930733913, 4.731582e-5, -9.054e-8],
};
const DOTS = {
  male: [-307.75076, 24.0900756, -0.1918759221, 0.0007391293, -0.000001093],
  female: [-57.96288, 13.6175032, -0.1126655495, 0.0005158568, -0.0000010706],
};
// IPF GL points (2020): [A, B, C] by event and equipment.
const GL: Record<string, { male: [number, number, number]; female: [number, number, number] }> = {
  'full-raw': { male: [1199.72839, 1025.18162, 0.00921], female: [610.32796, 1045.59282, 0.03048] },
  'full-equipped': { male: [1236.25115, 1449.21864, 0.01644], female: [758.63878, 949.31382, 0.02435] },
  'bench-raw': { male: [320.98041, 281.40258, 0.01008], female: [142.40398, 442.52671, 0.04724] },
  'bench-equipped': { male: [381.22073, 733.79378, 0.02398], female: [221.82209, 357.00377, 0.02937] },
};

export const powerliftingScore: Engine = {
  id: 'health-powerlifting-score',
  formula: [
    {
      title: 'Men',
      when: { sex: 'male' },
      lines: [
        'Wilks = T × 500 ÷ a',
        'a = −216.0475144 + 16.2606339 × w − 0.002388645 × w² − 0.00113732 × w³ + 0.00000701863 × w^4 − 0.00000001291 × w^5',
        'DOTS = T × 500 ÷ b',
        'b = −307.75076 + 24.0900756 × w − 0.1918759221 × w² + 0.0007391293 × w³ − 0.000001093 × w^4',
        'GL = T × 100 ÷ (1199.72839 − 1025.18162 × exp(−0.00921 × w))',
      ],
      where: {
        Wilks: 'the Wilks points', DOTS: 'the DOTS points', GL: 'the IPF GL points for three lifts without equipment', T: 'the total lifted in kilograms',
        w: 'the bodyweight in kilograms', a: 'the Wilks divisor for the bodyweight', b: 'the DOTS divisor for the bodyweight',
      },
      assumes: [
        'Below 40 kg of bodyweight, and above 201.9 kg for Wilks or 210 kg for DOTS, the divisor is the one for that end of the range.',
        'Bench-only and equipped events use the other IPF GL coefficients (2020) in the same formula.',
        'Pounds are turned into kilograms first, and each score is rounded to two decimal places.',
      ],
      inputs: { T: 'total', w: 'bodyweight' },
      results: { Wilks: 'wilks', DOTS: 'dots', GL: 'ipfGlPoints' },
      within: 0.005,
      cases: [{ sex: 'male', bodyweight: 93, total: 700 }, { sex: 'male', bodyweight: 74.2, total: 512.5 }, { sex: 'male', bodyweight: 118.5, total: 845 }],
      covers: (args) => args.unit === 'kg' && args.event === 'full' && args.equipment === 'raw' && args.bodyweight >= 40 && args.bodyweight <= 201.9,
    },
    {
      title: 'Women',
      when: { sex: 'female' },
      lines: [
        'Wilks = T × 500 ÷ a',
        'a = 594.31747775582 − 27.23842536447 × w + 0.82112226871 × w² − 0.00930733913 × w³ + c',
        'c = 0.00004731582 × w^4 − 0.00000009054 × w^5',
        'DOTS = T × 500 ÷ b',
        'b = −57.96288 + 13.6175032 × w − 0.1126655495 × w² + 0.0005158568 × w³ − 0.0000010706 × w^4',
        'GL = T × 100 ÷ (610.32796 − 1045.59282 × exp(−0.03048 × w))',
      ],
      where: {
        Wilks: 'the Wilks points', DOTS: 'the DOTS points', GL: 'the IPF GL points for three lifts without equipment', T: 'the total lifted in kilograms',
        w: 'the bodyweight in kilograms', a: 'the Wilks divisor for the bodyweight', c: 'the part of the Wilks divisor from the fourth and fifth powers', b: 'the DOTS divisor for the bodyweight',
      },
      assumes: [
        'Below 26.51 kg of bodyweight for Wilks or 40 kg for DOTS, and above 154.53 kg or 150 kg, the divisor is the one for that end of the range.',
        'Bench-only and equipped events use the other IPF GL coefficients (2020) in the same formula.',
        'Pounds are turned into kilograms first, and each score is rounded to two decimal places.',
      ],
      inputs: { T: 'total', w: 'bodyweight' },
      results: { Wilks: 'wilks', DOTS: 'dots', GL: 'ipfGlPoints' },
      within: 0.005,
      cases: [{ sex: 'female', bodyweight: 63, total: 450 }, { sex: 'female', bodyweight: 57.4, total: 367.5 }, { sex: 'female', bodyweight: 84, total: 505 }],
      covers: (args) => args.unit === 'kg' && args.event === 'full' && args.equipment === 'raw' && args.bodyweight >= 40 && args.bodyweight <= 150,
    },
  ],
  params: {
    sex: { type: 'enum', values: ['male', 'female'], required: true, description: 'Competition category.' },
    bodyweight: num('Bodyweight.'),
    total: num('Total lifted (squat + bench + deadlift), or the bench press for a bench-only event.'),
    unit: { type: 'enum', values: ['kg', 'lb'], default: 'kg', description: 'Unit of bodyweight and total.' },
    event: { type: 'enum', values: ['full', 'bench'], default: 'full', description: 'full power (three lifts) or bench press only.' },
    equipment: { type: 'enum', values: ['raw', 'equipped'], default: 'raw', description: 'raw (classic) or equipped, for IPF GL points.' },
  },
  run({ sex, bodyweight, total, unit, event, equipment }) {
    positive('bodyweight', bodyweight); positive('total', total);
    const bw = unit === 'kg' ? bodyweight : bodyweight * LB;
    const lifted = unit === 'kg' ? total : total * LB;
    need(bw >= 30 && bw <= 250, 'Bodyweight must be between 30 and 250 kg');
    const s = sex as 'male' | 'female';
    const wilksBw = Math.min(Math.max(bw, s === 'male' ? 40 : 26.51), s === 'male' ? 201.9 : 154.53);
    const wilks = (lifted * 500) / poly(WILKS[s], wilksBw);
    const dotsBw = Math.min(Math.max(bw, 40), s === 'male' ? 210 : 150);
    const dots = (lifted * 500) / poly(DOTS[s], dotsBw);
    const [A, B, C] = GL[`${event}-${equipment}`]![s];
    const gl = (lifted * 100) / (A - B * Math.exp(-C * bw));
    return out({
      wilks: roundTo(wilks, 2), dots: roundTo(dots, 2), ipfGlPoints: roundTo(gl, 2),
      totalKg: roundTo(lifted, 2), bodyweightKg: roundTo(bw, 2),
      note: `Wilks (original coefficients), DOTS and IPF GL points (2020, ${event === 'bench' ? 'bench only' : 'three lifts'}, ${equipment}) put lifters of different bodyweights on one scale. Wilks and DOTS are meant for three-lift totals.`,
    });
  },
};

// ----- calories burned (MET) -----

// MET values from the Compendium of Physical Activities (Ainsworth et al., 2011).
const ACTIVITIES: Record<string, [number, string]> = {
  'walking-slow': [2.8, 'walking, 2 mph (3.2 km/h)'], walking: [3.5, 'walking, 3 mph (4.8 km/h)'], 'walking-brisk': [4.3, 'walking, 3.5 mph (5.6 km/h)'],
  hiking: [6.0, 'hiking, cross country'], 'running-5mph': [8.3, 'running, 5 mph (8 km/h)'], 'running-6mph': [9.8, 'running, 6 mph (9.7 km/h)'],
  'running-7mph': [11.0, 'running, 7 mph (11.3 km/h)'], 'running-8mph': [11.8, 'running, 8 mph (12.9 km/h)'],
  'cycling-leisure': [4.0, 'cycling, under 10 mph (16 km/h), leisure'], 'cycling-moderate': [8.0, 'cycling, 12 to 13.9 mph (19 to 22 km/h)'],
  'cycling-fast': [10.0, 'cycling, 14 to 15.9 mph (22.5 to 25.6 km/h)'], 'stationary-bike': [6.8, 'stationary cycling, moderate (90 to 100 W)'],
  'swimming-moderate': [5.8, 'swimming freestyle, light or moderate'], 'swimming-vigorous': [9.8, 'swimming freestyle, fast'],
  'rowing-machine': [7.0, 'rowing machine, moderate (100 W)'], elliptical: [5.0, 'elliptical trainer, moderate'],
  'weight-training': [3.5, 'weight training, light or moderate'], 'weight-training-vigorous': [6.0, 'weight training, vigorous'],
  'circuit-training': [8.0, 'circuit training, vigorous'], yoga: [2.5, 'yoga, hatha'], pilates: [3.0, 'pilates'],
  'aerobics-dance': [7.3, 'aerobic dance, high impact'], 'jumping-rope': [11.8, 'rope jumping, moderate'],
  tennis: [8.0, 'tennis, singles'], football: [7.0, 'football (soccer), casual'], basketball: [6.5, 'basketball, general'],
  golf: [4.8, 'golf, walking and carrying clubs'], gardening: [3.8, 'gardening, general'], housework: [3.3, 'cleaning, general'],
  'stair-climbing': [8.8, 'climbing stairs, fast'],
};

export const caloriesBurned: Engine = {
  id: 'health-calories-burned',
  formula: {
    lines: ['kcal = MET × w × t ÷ 60', 'kJ = kcal × 4.184', 'hour = MET × w'],
    where: {
      kcal: 'the calories burned', kJ: 'the same energy in kilojoules', hour: 'the calories burned in an hour',
      MET: 'the MET value of the activity, which the result names', w: 'the body weight in kilograms', t: 'the time in minutes',
    },
    assumes: [
      'One MET is 1 kcal for each kilogram of body weight in an hour: about what the body uses at rest, which the result includes.',
      'The MET of each activity is from the Compendium of Physical Activities (Ainsworth and others, 2011).',
      'A weight in pounds is turned into kilograms first: a pound is 0.45359237 kg.',
      'Each result is rounded to a whole number.',
    ],
    inputs: { MET: 'data:met', w: 'weight', t: 'minutes' },
    results: { kcal: 'calories', kJ: 'kilojoules', hour: 'perHour' },
    within: 0.5,
    cases: [{ activity: 'running-6mph', minutes: 30, weight: 70 }, { activity: 'cycling-moderate', minutes: 45, weight: 82.5 }, { minutes: 50, weight: 64, met: 4.6 }],
    covers: (args) => args.unit === 'kg',
  },
  params: {
    activity: { type: 'enum', values: Object.keys(ACTIVITIES), default: 'walking', description: 'The activity; each has a MET value from the Compendium of Physical Activities.', valueLabels: Object.fromEntries(Object.entries(ACTIVITIES).map(([key, [, name]]) => [key, capitalised(name)])) },
    minutes: num('How long, in minutes.'),
    weight: num('Body weight.'),
    unit: { type: 'enum', values: ['kg', 'lb'], default: 'kg', description: 'Unit of the weight.' },
    met: optNum('Your own MET value, instead of the activity\'s.'),
  },
  run({ activity, minutes, weight, unit, met }) {
    positive('minutes', minutes); positive('weight', weight);
    const kg = unit === 'kg' ? weight : weight * LB;
    need(kg >= 20 && kg <= 300, `The weight must be from 20 to 300 kg (44 to 660 lb); ${roundTo(weight, 1)} ${unit} is outside the range of people the MET values describe`);
    need(minutes <= 1440, '"minutes" must be at most 1440 (one day)');
    const [listed, label] = ACTIVITIES[activity]!;
    const m = met ?? listed;
    need(m >= 1 && m <= 25, '"met" must be from 1 to 25');
    const kcal = m * kg * (minutes / 60);
    return out({
      calories: roundTo(kcal, 0), kilojoules: roundTo(kcal * 4.184, 0), met: m, activity: met === undefined ? label : 'your own MET value',
      perHour: roundTo(m * kg, 0),
      note: 'Calories = MET × weight in kg × hours (1 MET is about 1 kcal per kg per hour), with METs from the Compendium of Physical Activities (Ainsworth et al., 2011). It includes the energy you would burn at rest; real figures vary with fitness and effort.',
    });
  },
};

// ----- steps to distance -----

const WALK: Record<string, [number, number]> = { slow: [3.2, 2.8], moderate: [4.8, 3.5], brisk: [5.6, 4.3] };

export const stepsToDistance: Engine = {
  id: 'health-steps',
  formula: [
    {
      title: 'From height, men',
      when: { sex: 'male' },
      lines: ['km = n × L ÷ 100000', 'L = 0.415 × h'],
      where: { km: 'the distance in kilometres', L: 'the length of one step in centimetres', n: 'the number of steps', h: 'the height in centimetres' },
      assumes: ['The step length is taken from the height: 0.415 of it for men and 0.413 for women.', 'The distance is rounded to two decimal places and the step length to one.'],
      inputs: { n: 'steps', h: 'height' },
      results: { km: 'kilometres', L: 'stepLengthCm' },
      within: { km: 0.005, L: 0.05 },
      cases: [{ steps: 10000, height: 175, sex: 'male' }, { steps: 6480, height: 182.5, sex: 'male' }],
      covers: (args) => args.height !== undefined && args.heightUnit === 'cm',
    },
    {
      title: 'From height, women',
      when: { sex: 'female' },
      lines: ['km = n × L ÷ 100000', 'L = 0.413 × h'],
      where: { km: 'the distance in kilometres', L: 'the length of one step in centimetres', n: 'the number of steps', h: 'the height in centimetres' },
      assumes: ['The step length is taken from the height: 0.415 of it for men and 0.413 for women.', 'The distance is rounded to two decimal places and the step length to one.'],
      inputs: { n: 'steps', h: 'height' },
      results: { km: 'kilometres', L: 'stepLengthCm' },
      within: { km: 0.005, L: 0.05 },
      cases: [{ steps: 10000, height: 170 }, { steps: 6480, height: 158.5 }],
      covers: (args) => args.height !== undefined && args.heightUnit === 'cm',
    },
    {
      title: 'From a measured step length',
      lines: ['km = n × L ÷ 100000', 'mi = km ÷ 1.609344'],
      where: { km: 'the distance in kilometres', mi: 'the distance in miles', n: 'the number of steps', L: 'the length of one step in centimetres' },
      assumes: ['A mile is 1.609344 km.', 'Both distances are rounded to two decimal places.'],
      inputs: { n: 'steps', L: 'stepLength' },
      results: { km: 'kilometres', mi: 'miles' },
      within: 0.005,
      cases: [{ steps: 10000, stepLength: 72 }, { steps: 8250, stepLength: 64.5 }],
      covers: (args) => args.stepLength !== undefined,
    },
  ],
  params: {
    steps: num('Number of steps.'),
    height: optNum('Your height, to estimate the step length.'),
    heightUnit: { type: 'enum', values: ['cm', 'in'], default: 'cm', description: 'Unit of the height.' },
    sex: { type: 'enum', values: ['male', 'female'], default: 'female', description: 'Step length is about 0.415 × height for men and 0.413 × height for women.' },
    stepLength: optNum('Or your measured step length in cm, instead of height.'),
    weight: optNum('Body weight in kg, for calories.'),
    pace: { type: 'enum', values: Object.keys(WALK), default: 'moderate', description: 'Walking pace: slow 3.2 km/h, moderate 4.8 km/h, brisk 5.6 km/h.', valueLabels: Object.fromEntries(Object.entries(WALK).map(([key, [kmh]]) => [key, labelWith(key, `${kmh} km/h`)])), hint: 'Walking pace.' },
  },
  run({ steps, height, heightUnit, sex, stepLength, weight, pace }) {
    need(Number.isInteger(steps) && steps >= 1 && steps <= 1e6, '"steps" must be a whole number from 1 to 1,000,000');
    let stride: number;
    if (stepLength !== undefined) {
      need(height === undefined, 'Give "height" or "stepLength", not both');
      need(stepLength >= 20 && stepLength <= 150, '"stepLength" must be from 20 to 150 cm');
      stride = stepLength;
    } else {
      need(height !== undefined, 'Give "height" (or a measured "stepLength")');
      const cm = heightUnit === 'in' ? height * 2.54 : height;
      need(cm >= 90 && cm <= 230, 'The height must be from 90 to 230 cm');
      stride = cm * (sex === 'male' ? 0.415 : 0.413);
    }
    const km = (steps * stride) / 100000;
    const [speed, met] = WALK[pace]!;
    const hours = km / speed;
    let calories: number | undefined;
    if (weight !== undefined) {
      need(weight >= 20 && weight <= 300, '"weight" must be from 20 to 300 kg');
      calories = roundTo(met * weight * hours, 0);
    }
    return out({
      kilometres: roundTo(km, 2), miles: roundTo((km * 1000) / MILE_M, 2), stepLengthCm: roundTo(stride, 1),
      minutes: roundTo(hours * 60, 0), calories,
      note: `Step length from height (0.415 × height for men, 0.413 for women), and calories as MET ${met} × kg × hours for walking at ${speed} km/h (Compendium of Physical Activities, 2011). Measure your step over 20 steps for a better figure.`,
    });
  },
};

// ----- race-time predictor -----

const RACES: [string, number][] = [['5K', 5000], ['10K', 10000], ['half marathon', 21097.5], ['marathon', 42195]];
// The races in words, for the formula: "5 km, 10 km, 21.0975 km and 42.195 km".
const RACE_SAYS = RACES.map(([, metres]) => `${metres / 1000} km`).join(', ').replace(/, ([^,]*)$/, ' and $1');

export const racePredictor: Engine = {
  id: 'health-race-predictor',
  formula: {
    lines: ['T₂ = T₁ × (D₂ ÷ D₁)^k'],
    where: {
      'T₂': 'the predicted time in seconds', 'T₁': 'your time for the race you have run, in seconds', 'D₂': 'the distance to predict',
      'D₁': 'the distance you have run, in the same unit', k: 'the fatigue exponent: 1.06 unless you give another',
    },
    assumes: [
      'This is Riegel’s formula (1977), which suits races from about 3 minutes to 4 hours and takes training for the longer distance as given.',
      `With no distance to predict, the same rule is worked for ${RACE_SAYS}.`,
      'The time is rounded to a whole second.',
    ],
    inputs: { 'T₁': 'clock:time', 'D₁': 'distance', 'D₂': 'target', k: 'exponent' },
    results: { 'T₂': 'seconds' },
    within: 0.5,
    cases: [{ distance: 10, time: '50:00', target: 42.195 }, { distance: 5, time: '24:30', target: 10 }, { distance: 13.1, time: '1:52:40', target: 26.2, unit: 'mi', exponent: 1.08 }],
  },
  params: {
    distance: num('Distance of a race you have run.'),
    time: { type: 'string', required: true, description: 'Your time for it, as h:mm:ss or mm:ss.' },
    unit: { type: 'enum', values: ['km', 'mi', 'm'], default: 'km', description: 'Unit of the distances.' },
    target: optNum('Distance to predict, in the same unit; leave out for 5K, 10K, half and full marathon.'),
    exponent: num('Fatigue exponent in Riegel\'s formula; 1.06 is his value, higher for less endurance-trained runners.', 1.06),
  },
  run({ distance, time, unit, target, exponent }) {
    positive('distance', distance);
    need(exponent >= 1 && exponent <= 1.2, '"exponent" must be from 1 to 1.2');
    const toM = unit === 'km' ? 1000 : unit === 'mi' ? MILE_M : 1;
    const d1 = distance * toM;
    const t1 = seconds(time, 'time');
    positive('time', t1);
    const predict = (d2: number) => t1 * (d2 / d1) ** exponent;
    const pace = (t: number, d: number) => `${clock(t / (d / 1000))}/km, ${clock(t / (d / MILE_M))}/mi`;
    if (target !== undefined) {
      positive('target', target);
      const d2 = target * toM;
      const t2 = predict(d2);
      return out({
        predicted: clock(t2), seconds: roundTo(t2, 0), pace: pace(t2, d2),
        note: 'Riegel\'s formula (1977): T2 = T1 × (D2 / D1)^1.06. It suits races from about 3 minutes to 4 hours and assumes training for the longer distance.',
      });
    }
    const rows = RACES.map(([name, d]) => ({ race: name, time: clock(predict(d)), pace: pace(predict(d), d) }));
    return {
      text: [...rows.map((r) => `${r.race}: ${r.time} (${r.pace})`), 'Riegel\'s formula (1977): T2 = T1 × (D2 / D1)^1.06; it assumes training for the longer distance.'].join('\n'),
      data: { predictions: rows },
    };
  },
};

// ----- cycling power and speed -----

const G = 9.80665;

export const cyclingPower: Engine = {
  id: 'health-cycling-power',
  formula: {
    title: 'The power to hold a speed',
    lines: [
      'P = (gravity + rolling + drag) ÷ (1 − loss ÷ 100)',
      'gravity = m × 9.80665 × sin(θ) × v',
      'rolling = m × 9.80665 × cos(θ) × Crr × v',
      'drag = ρ × CdA × (v + u) × |v + u| × v ÷ 2',
      'θ = atan(G ÷ 100)',
      'm = rider + bike',
      'v = S ÷ 3.6',
      'u = H ÷ 3.6',
    ],
    where: {
      P: 'the power at the pedals in watts', gravity: 'the power that goes into climbing, in watts', rolling: 'the power lost to rolling resistance, in watts',
      drag: 'the power lost to air resistance, in watts', loss: 'the power lost in the chain and gears, in percent', m: 'the weight of rider, bike and kit in kilograms',
      rider: 'the weight of the rider in kilograms', bike: 'the weight of the bike and kit in kilograms', θ: 'the angle of the road', G: 'the gradient in percent',
      Crr: 'the rolling resistance coefficient', ρ: 'the air density in kg/m³', CdA: 'the drag area in m²', v: 'the speed in metres a second',
      S: 'the speed in km/h', u: 'the headwind in metres a second', H: 'the headwind in km/h',
    },
    assumes: [
      'The speed is steady: nothing goes into speeding up or braking, and the wind does not change.',
      'Gravity is 9.80665 m/s², the standard value.',
      'When gravity gives more than drag and rolling take, the power is 0 and the rest is what the brakes take off.',
      'Going from a power to a speed has no closed form: speeds are tried until the power matches.',
      'The watts are rounded to one decimal place.',
    ],
    inputs: { rider: 'riderWeight', bike: 'bikeWeight', G: 'gradePercent', Crr: 'crr', ρ: 'airDensity', CdA: 'cda', S: 'speed', H: 'headwind', loss: 'drivetrainLossPercent' },
    results: { P: 'powerWatts', gravity: 'breakdownWatts.gravity', rolling: 'breakdownWatts.rolling', drag: 'breakdownWatts.drag' },
    within: 0.05,
    cases: [{ speed: 30, riderWeight: 75 }, { speed: 14.5, riderWeight: 68, gradePercent: 6, bikeWeight: 8.2 }, { speed: 36, riderWeight: 80, headwind: 12, cda: 0.28, crr: 0.004 }, { speed: 22, riderWeight: 71.5, gradePercent: 2.5, airDensity: 1.1 }],
    covers: (args) => args.speed !== undefined && args.gradePercent >= 0 && args.headwind >= 0,
  },
  params: {
    power: optNum('Power at the pedals in watts, to get the speed.'),
    speed: optNum('Or the speed in km/h, to get the power.'),
    riderWeight: num('Rider weight in kg.'),
    bikeWeight: num('Bike and kit weight in kg.', 9),
    gradePercent: num('Road gradient in percent (negative downhill).', 0),
    cda: num('Drag area CdA in m²: about 0.40 upright, 0.32 on the hoods, 0.25 in the drops or on a time-trial bike.', 0.32),
    crr: num('Rolling resistance coefficient: about 0.004 for good road tyres, 0.006 to 0.008 for gravel.', 0.005),
    airDensity: num('Air density in kg/m³: 1.225 at sea level and 15 °C, about 1.1 at 1,000 m.', 1.225),
    headwind: num('Headwind in km/h (negative for a tailwind).', 0),
    drivetrainLossPercent: num('Power lost in the chain and gears, in percent.', 2.5),
  },
  run({ power, speed, riderWeight, bikeWeight, gradePercent, cda, crr, airDensity, headwind, drivetrainLossPercent }) {
    need((power === undefined) !== (speed === undefined), 'Give either "power" or "speed"');
    positive('riderWeight', riderWeight);
    need(bikeWeight >= 0, '"bikeWeight" must be 0 or greater');
    need(Math.abs(gradePercent) <= 30, '"gradePercent" must be from -30 to 30');
    positive('cda', cda); positive('airDensity', airDensity);
    need(crr >= 0 && crr <= 0.05, '"crr" must be from 0 to 0.05');
    need(drivetrainLossPercent >= 0 && drivetrainLossPercent < 50, '"drivetrainLossPercent" must be from 0 to under 50');
    const m = riderWeight + bikeWeight;
    const theta = Math.atan(gradePercent / 100);
    const wind = headwind / 3.6;
    const eff = 1 - drivetrainLossPercent / 100;
    const parts = (v: number) => {
      const air = v + wind;
      return {
        gravity: m * G * Math.sin(theta) * v,
        rolling: m * G * Math.cos(theta) * crr * v,
        drag: 0.5 * airDensity * cda * air * Math.abs(air) * v,
      };
    };
    const wheel = (v: number) => { const p = parts(v); return p.gravity + p.rolling + p.drag; };
    let v: number;
    let watts: number;
    let braking = 0;
    if (speed !== undefined) {
      need(speed > 0 && speed <= 120, '"speed" must be above 0 and at most 120 km/h');
      v = speed / 3.6;
      // Downhill, gravity can supply more than drag and rolling take: no pedalling, and the
      // surplus is what the brakes must take off. The drivetrain loss applies only to pedal power.
      const atWheel = wheel(v);
      watts = atWheel > 0 ? atWheel / eff : 0;
      braking = atWheel < 0 ? -atWheel : 0;
    } else {
      need(power! >= 0 && power! <= 2500, '"power" must be from 0 to 2500 W');
      watts = power!;
      const goal = watts * eff;
      let lo = 0;
      let hi = 40; // m/s
      need(wheel(hi) > goal, 'That power gives more than 144 km/h; check the inputs');
      if (wheel(0.01) >= goal) {
        throw new ToolError('That power is not enough to move forward on this gradient');
      }
      for (let i = 0; i < 200; i += 1) {
        const mid = (lo + hi) / 2;
        if (wheel(mid) < goal) lo = mid; else hi = mid;
      }
      v = (lo + hi) / 2;
    }
    const p = parts(v);
    // Each part is the power at the wheel; the drivetrain line is what the chain and gears take
    // from the pedals, so the four add up to the pedal power (less any braking).
    const breakdown = { drag: roundTo(p.drag, 1), rolling: roundTo(p.rolling, 1), gravity: roundTo(p.gravity, 1), drivetrain: roundTo(watts * (1 - eff), 1) };
    const kmh = roundTo(v * 3.6, 2);
    const record = {
      speedKmh: kmh, speedMph: roundTo((v * 3600) / MILE_M, 2), powerWatts: roundTo(watts, 1),
      wattsPerKg: roundTo(watts / riderWeight, 2),
      brakingWatts: braking > 0 ? roundTo(braking, 1) : undefined,
      freewheeling: braking > 0 ? `no pedalling needed: gravity supplies ${roundTo(braking, 1)} W more than the drag and rolling losses, so you would have to brake to hold ${kmh} km/h` : undefined,
      breakdownWatts: breakdown,
      note: 'Steady-state physics: power = (m·g·sin θ + m·g·cos θ·Crr + ½·ρ·CdA·(v + wind)²) · v / (1 − drivetrain loss). Real rides add acceleration, braking and changing wind.',
    };
    const gravityText = breakdown.gravity >= 0 ? `climbing ${breakdown.gravity} W` : `gravity gives ${-breakdown.gravity} W`;
    const text = `drag ${breakdown.drag} W, rolling ${breakdown.rolling} W, ${gravityText}, drivetrain loss ${breakdown.drivetrain} W`;
    return { ...out(record), text: out({ ...record, breakdownWatts: text }).text };
  },
};
