import type { Examples } from './types.ts';

// Each formula is the published one named in the engine; expected values were worked by hand
// or checked against the published tables noted in "source".
const HAND = 'worked by hand';

export const healthExamples: Examples = {
  // Body and nutrition
  'macro-calculator': [
    { title: '2000 kcal, balanced', args: { calories: 2000 }, expect: { data: { proteinGrams: 100, carbGrams: 250, fatGrams: 66.7, split: '20/50/30' } }, source: '400/4, 1000/4, 600/9' },
    { title: 'a custom split must add up', args: { calories: 2000, split: 'custom', proteinPercent: 30, carbPercent: 30, fatPercent: 30 }, expect: { error: 'add up to 100' } },
  ],
  'protein-calculator': [
    { title: '70 kg, building muscle', args: { weight: 70, goal: 'muscle-gain' }, expect: { data: { gramsPerDay: '112 to 154 g', perMeal: '37 to 51 g' } }, source: '70 × 1.6 and 70 × 2.2' },
    { args: { weight: 70 }, expect: { data: { gramsPerDay: '56 g' } }, source: '70 × 0.8' },
  ],
  'ideal-weight': [
    { title: 'a man of 180 cm', args: { sex: 'male', height: 180 }, expect: { data: { devine: 75, robinson: 72.6, miller: 71.5, hamwi: 77.3, healthyBmiRangeKg: [59.9, 80.7] } }, source: '10.87 in over 5 ft: 50 + 2.3 × 10.87' },
  ],
  'lean-body-mass': [
    { title: 'a man, 80 kg and 180 cm', args: { sex: 'male', weight: 80, height: 180 }, expect: { data: { boer: 61.4, james: 62.7, hume: 57.8 } }, source: 'Boer: 0.407 × 80 + 0.267 × 180 - 19.2' },
    { title: 'from a body fat percentage', args: { sex: 'female', weight: 60, height: 165, bodyFatPercent: 25 }, expect: { data: { fromBodyFat: 45 } }, source: '60 × 0.75' },
  ],
  'waist-hip-ratio': [
    { title: 'a woman, waist 82, hips 100, 165 cm tall', args: { sex: 'female', waist: 82, hip: 100, height: 165 }, expect: { data: { waistToHip: 0.82, waistToHipRisk: 'not increased', waistRisk: 'increased', waistToHeight: 0.5, waistToHeightBand: '0.5 to 0.59: increased health risk' } }, source: 'WHO 2008 cut-offs; 82 / 165 = 0.497 shows as 0.5 and is banded as 0.5 (NICE)' },
    { title: 'a ratio needs hips or height', args: { sex: 'male', waist: 90 }, expect: { error: 'to work out a ratio' } },
  ],
  'water-intake': [
    { title: 'a 65 kg woman who exercises 30 minutes', args: { sex: 'female', weight: 65, exerciseMinutes: 30 }, expect: { data: { litresFromDrinks: 1.9, glasses250ml: 8, byWeightTotalLitres: 2.3 } }, source: '2.0 × 0.8 + 0.3' },
  ],
  'blood-sugar-converter': [
    { args: { value: 5.5 }, expect: { data: { mgPerDl: 99.1 } }, source: '5.5 × 18.0156' },
    { args: { value: 100, from: 'mg/dL' }, expect: { data: { mmolPerL: 5.55 } }, source: '100 / 18.0156' },
  ],
  'a1c-converter': [
    { title: 'an A1C of 7%', args: { value: 7 }, expect: { data: { mmolPerMol: 53, averageGlucoseMgDl: 154, averageGlucoseMmolL: 8.6 } }, source: 'ADA eAG table: 7% = 154 mg/dL (8.6 mmol/L), 53 mmol/mol' },
    { title: '48 mmol/mol', args: { value: 48, from: 'mmol/mol' }, expect: { data: { percent: 6.54, adaRange: '48 mmol/mol (6.5%) or more: the diabetes range' } }, source: 'IFCC 48 = NGSP 0.09148 × 48 + 2.152 = 6.54%' },
  ],
  'quit-smoking-savings': [
    { title: '15 a day at 15 a pack', args: { perDay: 15, packPrice: 15, quitDate: '2026-01-01', asOf: '2026-12-11' }, expect: { data: { daysSmokeFree: 344, cigarettesNotSmoked: 5160, moneySaved: 3870 } }, source: '344 days × 15 × 0.75' },
    { title: 'the quit date must come first', args: { perDay: 10, packPrice: 10, quitDate: '2026-02-01', asOf: '2026-01-01' }, expect: { error: 'after the date counted to' } },
  ],

  // Fitness
  'heart-rate-zones': [
    { title: 'age 40 by 220 − age', args: { age: 40, formula: 'fox' }, expect: { contains: ['maximum heart rate: 180 bpm', 'zone 2 (endurance): 108–126 bpm'] }, source: '180 × 0.6 and 0.7' },
    { title: 'Karvonen with a resting rate of 60', args: { age: 40, formula: 'fox', restingHr: 60 }, expect: { contains: ['zone 2 (endurance): 132–144 bpm'] }, source: '60 + 120 × 0.6' },
  ],
  'vo2-max': [
    { title: 'Cooper test, 2800 m', args: { distance: 2800 }, expect: { data: { vo2Max: 51.3 } }, source: '(2800 - 504.9) / 44.73' },
    { title: 'Rockport walk', args: { test: 'rockport', time: '14:00', heartRate: 130, weight: 170, weightUnit: 'lb', age: 40 }, expect: { data: { vo2Max: 44.5 } }, source: HAND },
    { title: 'heart-rate ratio', args: { test: 'heart-rate-ratio', maxHr: 190, restingHr: 60 }, expect: { data: { vo2Max: 48.5 } }, source: '15.3 × 190 / 60' },
  ],
  'one-rep-max': [
    { title: '100 kg for 5', args: { weight: 100, reps: 5 }, expect: { data: { oneRepMax: 115.5, formulas: { epley: 116.7, brzycki: 112.5 } } }, source: 'Epley 100 × (1 + 5/30); Brzycki 100 × 36 / 32' },
    { title: 'a single is the max', args: { weight: 140, reps: 1 }, expect: { data: { oneRepMax: 140 } }, source: HAND },
  ],
  'powerlifting-score': [
    { title: 'a 93 kg man totalling 700 kg', args: { sex: 'male', bodyweight: 93, total: 700 }, expect: { data: { wilks: 439.73, dots: 445.38, ipfGlPoints: 91.57 } }, source: 'GL: 70000 / (1199.72839 - 1025.18162 e^(-0.00921 × 93))' },
    { title: 'a 63 kg woman totalling 450 kg', args: { sex: 'female', bodyweight: 63, total: 450 }, expect: { data: { dots: 483.98, ipfGlPoints: 98.45 } }, source: HAND },
  ],
  'calories-burned': [
    { title: '30 minutes running at 6 mph, 70 kg', args: { activity: 'running-6mph', minutes: 30, weight: 70 }, expect: { data: { calories: 343, met: 9.8 } }, source: '9.8 × 70 × 0.5' },
  ],
  'steps-to-distance': [
    { title: '10,000 steps, a 175 cm man', args: { steps: 10000, height: 175, sex: 'male', weight: 70 }, expect: { data: { kilometres: 7.26, miles: 4.51, calories: 371 } }, source: '0.415 × 175 cm a step; 3.5 × 70 × 7.2625 / 4.8' },
  ],
  'race-time-predictor': [
    { title: 'a 50-minute 10K', args: { distance: 10, time: '50:00' }, expect: { contains: ['5K: 23:59', 'half marathon: 1:50:19', 'marathon: 3:50:01'] }, source: '3000 × 4.2195^1.06' },
    { title: 'one target distance', args: { distance: 10, time: '50:00', target: 42.195 }, expect: { data: { predicted: '3:50:01', seconds: 13801 } }, source: HAND },
  ],
  'cycling-power': [
    { title: 'speed at 200 W on the flat', args: { power: 200, riderWeight: 75 }, expect: { data: { speedKmh: 33.42 } }, source: 'solved by bisection; the speed example below runs it back' },
    { title: 'power for 30 km/h', args: { speed: 30, riderWeight: 75 }, expect: { data: { powerWatts: 151.5 } }, source: '(84 × 9.80665 × 0.005 + ½ × 1.225 × 0.32 × 8.33²) × 8.33 / 0.975' },
    { title: 'an 8% climb at 250 W', args: { power: 250, riderWeight: 70, gradePercent: 8 }, expect: { data: { speedKmh: 12.88 } }, source: HAND },
  ],

  // Pregnancy and children
  'due-date-calculator': [
    { title: 'last period 1 March', args: { date: '2026-03-01', asOf: '2026-06-15' }, expect: { contains: ['due date: 2026-12-06', 'on 2026-06-15: 15 weeks 1 day (week 16), second trimester; 174 days to the due date', 'likely conception: 2026-03-15'] }, source: '1 March + 280 days' },
    { title: 'a day-5 IVF transfer', args: { from: 'ivf-day-5', date: '2026-03-15', asOf: '2026-06-15' }, expect: { data: { dueDate: '2026-12-01' } }, source: 'transfer + 261 days' },
    { title: 'a 32-day cycle', args: { date: '2026-03-01', cycleLength: 32, asOf: '2026-03-02' }, expect: { data: { dueDate: '2026-12-10' } }, source: '+ 280 + 4 days' },
    { title: 'back from a due date of 6 December to conception', args: { from: 'due-date', date: '2026-12-06', asOf: '2026-06-15' }, expect: { data: { conception: '2026-03-15', lastPeriod: '2026-03-01', weeks: 15, days: 1 } }, source: 'Python: due date - 266 days (conception) and - 280 days (last period)' },
  ],
  'baby-growth-percentile': [
    { title: 'BMI for a 10-year-old girl', args: { sex: 'female', ageYears: 10, weight: 40, height: 140 }, expect: { data: { bmi: 20.4, bmiForAge: { percentile: 87.5 }, bmiCategory: 'overweight (85th to under 95th)' } }, source: 'CDC bmiagerev.csv LMS at 120 months' },
    { title: 'the CDC 95th percentile weight at 12.5 months', args: { sex: 'male', ageMonths: 12.5, weight: 12.57340193 }, expect: { data: { weightForAge: { percentile: 95, z: 1.64, median: 10.46 } } }, source: 'CDC wtageinf.csv, boys 12.5 months, P95' },
    { title: 'the CDC 5th percentile head at birth', args: { sex: 'female', ageMonths: 0, head: 32.25089861 }, expect: { data: { headForAge: { percentile: 5 } } }, source: 'CDC hcageinf.csv, girls at birth, P5' },
    { title: 'between table rows', args: { sex: 'male', ageMonths: 121.5, height: 139.2309592 }, expect: { data: { heightForAge: { percentile: 50, z: 0, median: 139.23 } } }, source: 'CDC statage.csv, boys 121.5 months, M' },
  ],
};
