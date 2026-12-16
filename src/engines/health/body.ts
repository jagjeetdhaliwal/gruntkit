// Body and nutrition: blood glucose units, HbA1c, macros, protein, ideal weight, lean body
// mass, waist measures, water and the money saved by quitting smoking. Each result names
// its published formula; all are estimates for information, not medical advice.
import { labelWith } from '../../value-labels.ts';
import { ToolError, type Engine } from '../../registry.ts';
import { dayNumber } from '../convert/time-core.ts';
import { readDay } from '../dates/common.ts';
import { need, num, optNum, out, positive, roundTo } from '../calc/util.ts';
import { div, fx, fxInt, moneyOut, mul, toCents, type Fx } from '../money/fixed.ts';

const LB = 0.45359237;
const NOT_ADVICE = 'An estimate for information, not medical advice.';

const sexParam = { type: 'enum' as const, values: ['male', 'female'], required: true, description: 'Sex used by the equations.' };

/** Height in cm from a value in cm or inches. */
const cmOf = (value: number, unit: string) => (unit === 'in' ? value * 2.54 : value);
const kgOf = (value: number, unit: string) => (unit === 'lb' ? value * LB : value);

// ----- blood glucose -----

// Glucose has a molar mass of 180.156 g/mol, so 1 mmol/L = 18.0156 mg/dL.
const GLUCOSE = 18.0156;

export const bloodSugar: Engine = {
  id: 'health-blood-sugar',
  formula: [
    {
      title: 'From mmol/L to mg/dL',
      when: { from: 'mmol/L' },
      lines: ['mg = mmol × 18.0156'],
      where: { mg: 'the reading in mg/dL, rounded to one decimal place', mmol: 'the reading in mmol/L' },
      assumes: ['A mole of glucose weighs 180.156 g, which makes 1 mmol/L equal to 18.0156 mg/dL.'],
      inputs: { mmol: 'value' },
      results: { mg: 'mgPerDl' },
      within: 0.05,
      cases: [{ value: 5.5 }, { value: 7.8 }, { value: 11.1 }],
    },
    {
      title: 'From mg/dL to mmol/L',
      when: { from: 'mg/dL' },
      lines: ['mmol = mg ÷ 18.0156'],
      where: { mmol: 'the reading in mmol/L, rounded to two decimal places', mg: 'the reading in mg/dL' },
      assumes: ['A mole of glucose weighs 180.156 g, which makes 1 mmol/L equal to 18.0156 mg/dL.'],
      inputs: { mg: 'value' },
      results: { mmol: 'mmolPerL' },
      within: 0.005,
      cases: [{ value: 100, from: 'mg/dL' }, { value: 126, from: 'mg/dL' }, { value: 200, from: 'mg/dL' }],
    },
  ],
  params: {
    value: num('The blood glucose reading.'),
    from: { type: 'enum', values: ['mmol/L', 'mg/dL'], default: 'mmol/L', description: 'Unit of the reading: mmol/L (UK, Europe, Canada, Australia) or mg/dL (US).' },
  },
  run({ value, from }) {
    positive('value', value);
    const mgdl = from === 'mg/dL' ? value : value * GLUCOSE;
    need(mgdl <= 2000, 'That reading is beyond any meter\'s range; check the unit');
    return out({
      mmolPerL: roundTo(mgdl / GLUCOSE, 2), mgPerDl: roundTo(mgdl, 1),
      note: `1 mmol/L of glucose = 18.0156 mg/dL (molar mass 180.156 g/mol). For reference, the ADA counts a fasting level under 5.6 mmol/L (100 mg/dL) as normal. ${NOT_ADVICE}`,
    });
  },
};

// ----- HbA1c and average glucose -----

export const a1c: Engine = {
  id: 'health-a1c',
  formula: {
    title: 'From an HbA1c in percent',
    when: { from: 'percent' },
    lines: ['eAG = 28.7 × A1C − 46.7', 'IFCC = (A1C − 2.152) ÷ 0.09148'],
    where: { eAG: 'the estimated average glucose in mg/dL', IFCC: 'the HbA1c in mmol/mol', A1C: 'the HbA1c in percent' },
    assumes: [
      'The average glucose is the estimate of the ADAG study (2008), and mmol/mol comes from the NGSP–IFCC master equation.',
      'Both results are rounded to a whole number.',
    ],
    inputs: { A1C: 'value' },
    results: { eAG: 'averageGlucoseMgDl', IFCC: 'mmolPerMol' },
    within: 0.5,
    cases: [{ value: 7 }, { value: 5.4 }, { value: 9.2 }],
  },
  params: {
    value: num('The figure you have.'),
    from: { type: 'enum', values: ['percent', 'mmol/mol', 'eag-mg/dL', 'eag-mmol/L'], default: 'percent', description: 'What "value" is: HbA1c in % (NGSP/DCCT) or mmol/mol (IFCC), or an estimated average glucose in mg/dL or mmol/L.', valueLabels: { percent: 'HbA1c in %', 'mmol/mol': 'HbA1c in mmol/mol', 'eag-mg/dL': 'Average glucose in mg/dL', 'eag-mmol/L': 'Average glucose in mmol/L' } },
  },
  run({ value, from }) {
    positive('value', value);
    // ADAG study (Nathan et al., Diabetes Care 2008): eAG (mg/dL) = 28.7 × A1C − 46.7.
    // NGSP–IFCC master equation: NGSP (%) = 0.09148 × IFCC (mmol/mol) + 2.152.
    const pct = from === 'percent' ? value
      : from === 'mmol/mol' ? 0.09148 * value + 2.152
        : from === 'eag-mg/dL' ? (value + 46.7) / 28.7 : (value * GLUCOSE + 46.7) / 28.7;
    need(pct >= 3 && pct <= 20, 'That works out to an HbA1c outside 3 to 20%; check the unit');
    const eag = 28.7 * pct - 46.7;
    // The range is read from the figure as shown, so a result never reads "6.5" next to "5.7 to
    // 6.4%". A reading in mmol/mol is banded on that scale's own cut-offs (39 and 48 mmol/mol, the
    // IFCC equivalents of 5.7 and 6.5%), with the percent to 2 places so the two agree.
    const ifcc = from === 'mmol/mol';
    const mmol = roundTo(ifcc ? value : (pct - 2.152) / 0.09148, 0);
    const shownPct = roundTo(pct, ifcc ? 2 : 1);
    const range = ifcc
      ? (mmol < 39 ? 'below 39 mmol/mol (5.7%): the normal range' : mmol < 48 ? '39 to 47 mmol/mol (5.7 to 6.4%): the prediabetes range' : '48 mmol/mol (6.5%) or more: the diabetes range')
      : (shownPct < 5.7 ? 'below 5.7%: the normal range' : shownPct < 6.5 ? '5.7 to 6.4%: the prediabetes range' : '6.5% or more: the diabetes range');
    return out({
      percent: shownPct, mmolPerMol: mmol,
      averageGlucoseMgDl: roundTo(eag, 0), averageGlucoseMmolL: roundTo(eag / GLUCOSE, 1), adaRange: range,
      note: `eAG = 28.7 × A1C − 46.7 mg/dL (ADAG study, 2008); mmol/mol from the NGSP–IFCC master equation. Ranges are the ADA's diagnostic cut-offs (5.7 and 6.5%, or 39 and 48 mmol/mol), applied to the figure as shown, for reference only. ${NOT_ADVICE}`,
    });
  },
};

// ----- macros -----

// Protein, carbohydrate and fat as percentages of calories.
const SPLITS: Record<string, [number, number, number]> = {
  balanced: [20, 50, 30], 'high-protein': [35, 35, 30], 'low-carb': [35, 25, 40], keto: [20, 5, 75], 'low-fat': [20, 60, 20],
};

export const macros: Engine = {
  id: 'health-macros',
  formula: {
    lines: ['protein = kcal × p ÷ 100 ÷ 4', 'carbs = kcal × c ÷ 100 ÷ 4', 'fat = kcal × f ÷ 100 ÷ 9'],
    where: {
      protein: 'the protein for a day in grams', carbs: 'the carbohydrate for a day in grams', fat: 'the fat for a day in grams', kcal: 'the calories for a day',
      p: 'the share of the calories from protein, in percent', c: 'the share from carbohydrate, in percent', f: 'the share from fat, in percent',
    },
    assumes: [
      'A gram of protein or of carbohydrate gives 4 kcal and a gram of fat 9 kcal (the Atwater factors).',
      `A named split sets p, c and f: ${Object.entries(SPLITS).map(([name, parts]) => `${name} ${parts.join('/')}`).join(', ')}.`,
      'Each result is rounded to one decimal place.',
    ],
    inputs: { kcal: 'calories', p: 'proteinPercent', c: 'carbPercent', f: 'fatPercent' },
    results: { protein: 'proteinGrams', carbs: 'carbGrams', fat: 'fatGrams' },
    within: 0.05,
    cases: [{ calories: 2000, split: 'custom', proteinPercent: 30, carbPercent: 40, fatPercent: 30 }, { calories: 2650, split: 'custom', proteinPercent: 25, carbPercent: 47.5, fatPercent: 27.5 }],
    covers: (args) => args.split === 'custom',
  },
  params: {
    calories: num('Daily calories to split (the calorie calculator gives your TDEE).'),
    split: { type: 'enum', values: [...Object.keys(SPLITS), 'custom'], default: 'balanced', description: 'Protein / carbs / fat as % of calories: balanced 20/50/30, high-protein 35/35/30, low-carb 35/25/40, keto 20/5/75, low-fat 20/60/20, or custom.', valueLabels: Object.fromEntries(Object.entries(SPLITS).map(([key, [protein, carbs, fat]]) => [key, labelWith(key, `${protein}/${carbs}/${fat}`)])), hint: 'Protein / carbs / fat as % of calories, or custom to set your own.' },
    proteinPercent: optNum('Custom protein, % of calories.'),
    carbPercent: optNum('Custom carbohydrate, % of calories.'),
    fatPercent: optNum('Custom fat, % of calories.'),
    meals: num('Meals a day, to share the grams across.', 3),
  },
  run({ calories, split, proteinPercent, carbPercent, fatPercent, meals }) {
    need(calories >= 500 && calories <= 10000, '"calories" must be from 500 to 10000');
    need(Number.isInteger(meals) && meals >= 1 && meals <= 10, '"meals" must be a whole number from 1 to 10');
    let parts: [number, number, number];
    if (split === 'custom') {
      need(proteinPercent !== undefined && carbPercent !== undefined && fatPercent !== undefined, 'A custom split needs "proteinPercent", "carbPercent" and "fatPercent"');
      parts = [proteinPercent, carbPercent, fatPercent];
      need(parts.every((p) => p >= 0), 'The percentages cannot be negative');
      const sum = parts[0] + parts[1] + parts[2];
      need(Math.abs(sum - 100) < 1e-9, `The three percentages must add up to 100 (they add up to ${roundTo(sum, 4)})`);
    } else {
      need(proteinPercent === undefined && carbPercent === undefined && fatPercent === undefined, 'Percentages are only for split "custom"');
      parts = SPLITS[split]!;
    }
    const [p, c, f] = parts;
    const grams = { protein: (calories * p) / 100 / 4, carbs: (calories * c) / 100 / 4, fat: (calories * f) / 100 / 9 };
    const outside = [p < 10 || p > 35 ? 'protein' : '', c < 45 || c > 65 ? 'carbohydrate' : '', f < 20 || f > 35 ? 'fat' : ''].filter(Boolean);
    return out({
      proteinGrams: roundTo(grams.protein, 1), carbGrams: roundTo(grams.carbs, 1), fatGrams: roundTo(grams.fat, 1),
      perMeal: `${roundTo(grams.protein / meals, 1)} g protein, ${roundTo(grams.carbs / meals, 1)} g carbs, ${roundTo(grams.fat / meals, 1)} g fat`,
      split: `${p}/${c}/${f}`,
      note: `Grams from 4 kcal per gram of protein and carbohydrate and 9 per gram of fat (Atwater factors). ${outside.length ? `The ${outside.length === 1 ? `${outside[0]} share is` : `${outside.slice(0, -1).join(', ')} and ${outside.at(-1)} shares are`} outside the US Acceptable Macronutrient Distribution Ranges (protein 10–35%, carbs 45–65%, fat 20–35%). ` : ''}${NOT_ADVICE}`,
    });
  },
};

// ----- protein -----

const PROTEIN: Record<string, [number, number, string]> = {
  rda: [0.8, 0.8, 'the adult Recommended Dietary Allowance (US Institute of Medicine, 2005)'],
  'older-adult': [1.0, 1.2, 'the PROT-AGE study group advice for adults over 65 (2013)'],
  athlete: [1.2, 2.0, 'the ACSM, Academy of Nutrition and Dietetics and Dietitians of Canada position for athletes (2016)'],
  'muscle-gain': [1.6, 2.2, 'Morton et al.\'s meta-analysis of resistance training (Br J Sports Med, 2018)'],
};

export const protein: Engine = {
  id: 'health-protein',
  formula: {
    title: 'The recommended dietary allowance',
    when: { goal: 'rda' },
    lines: ['protein = w × 0.8', 'meal = protein ÷ n'],
    where: { protein: 'the protein for a day in grams', meal: 'the protein for one meal in grams', w: 'the body weight in kilograms', n: 'the number of meals in a day' },
    assumes: [
      'The allowance for healthy adults is 0.8 g of protein for each kilogram of body weight (US Institute of Medicine, 2005).',
      `The other goals multiply the weight by both ends of a range: ${Object.entries(PROTEIN).filter(([, [lo, hi]]) => lo !== hi).map(([name, [lo, hi]]) => `${name} ${lo} to ${hi}`).join(', ')}.`,
      'A weight in pounds is turned into kilograms first: a pound is 0.45359237 kg.',
      'Both figures are rounded to a whole gram.',
    ],
    inputs: { w: 'weight', n: 'meals' },
    results: { protein: 'gramsPerDay', meal: 'perMeal' },
    within: 0.5,
    cases: [{ weight: 70 }, { weight: 82.5, meals: 4 }, { weight: 58, meals: 5 }],
    covers: (args) => args.unit === 'kg',
  },
  params: {
    weight: num('Body weight.'),
    unit: { type: 'enum', values: ['kg', 'lb'], default: 'kg', description: 'Unit of the weight.' },
    goal: { type: 'enum', values: Object.keys(PROTEIN), default: 'rda', description: 'rda 0.8 g/kg (healthy adults), older-adult 1.0 to 1.2, athlete 1.2 to 2.0, muscle-gain 1.6 to 2.2.', valueLabels: Object.fromEntries(Object.entries(PROTEIN).map(([key, [low, high]]) => [key, labelWith(key, low === high ? `${low} g/kg` : `${low} to ${high} g/kg`)])), hint: 'Grams of protein a day for each kilogram of body weight.' },
    meals: num('Meals a day, to share it across.', 3),
  },
  run({ weight, unit, goal, meals }) {
    positive('weight', weight);
    need(Number.isInteger(meals) && meals >= 1 && meals <= 10, '"meals" must be a whole number from 1 to 10');
    const kg = kgOf(weight, unit);
    need(kg >= 20 && kg <= 300, 'The weight must be between 20 and 300 kg');
    const [lo, hi, source] = PROTEIN[goal]!;
    const range = lo === hi ? `${roundTo(kg * lo, 0)} g` : `${roundTo(kg * lo, 0)} to ${roundTo(kg * hi, 0)} g`;
    return out({
      gramsPerDay: range, gramsPerKg: lo === hi ? lo : `${lo} to ${hi}`,
      perMeal: lo === hi ? `${roundTo((kg * lo) / meals, 0)} g` : `${roundTo((kg * lo) / meals, 0)} to ${roundTo((kg * hi) / meals, 0)} g`,
      note: `Grams per kg of body weight from ${source}. People with kidney disease should ask their doctor first. ${NOT_ADVICE}`,
    });
  },
};

// ----- ideal weight -----

// Kilograms at 5 ft plus kilograms per inch above 5 ft.
const IBW: Record<string, { male: [number, number]; female: [number, number]; source: string }> = {
  devine: { male: [50, 2.3], female: [45.5, 2.3], source: 'Devine (1974)' },
  robinson: { male: [52, 1.9], female: [49, 1.7], source: 'Robinson (1983)' },
  miller: { male: [56.2, 1.41], female: [53.1, 1.36], source: 'Miller (1983)' },
  hamwi: { male: [48, 2.7], female: [45.5, 2.2], source: 'Hamwi (1964)' },
};

export const idealWeight: Engine = {
  id: 'health-ideal-weight',
  formula: [
    {
      title: 'Men',
      when: { sex: 'male' },
      lines: ['Devine = 50 + 2.3 × i', 'Robinson = 52 + 1.9 × i', 'Miller = 56.2 + 1.41 × i', 'Hamwi = 48 + 2.7 × i', 'i = h ÷ 2.54 − 60'],
      where: {
        Devine: 'the ideal weight in kilograms by Devine (1974)', Robinson: 'by Robinson (1983)', Miller: 'by Miller (1983)', Hamwi: 'by Hamwi (1964)',
        i: 'the inches of height over 5 feet', h: 'the height in centimetres',
      },
      assumes: ['Each formula adds a fixed weight for every inch over 5 feet, so all four are for adults and say nothing of build.', 'Each result is rounded to one decimal place.'],
      inputs: { h: 'height' },
      results: { Devine: 'devine', Robinson: 'robinson', Miller: 'miller', Hamwi: 'hamwi' },
      within: 0.05,
      cases: [{ sex: 'male', height: 180 }, { sex: 'male', height: 165.5 }, { sex: 'male', height: 172 }],
      covers: (args) => args.unit === 'cm',
    },
    {
      title: 'Women',
      when: { sex: 'female' },
      lines: ['Devine = 45.5 + 2.3 × i', 'Robinson = 49 + 1.7 × i', 'Miller = 53.1 + 1.36 × i', 'Hamwi = 45.5 + 2.2 × i', 'i = h ÷ 2.54 − 60'],
      where: {
        Devine: 'the ideal weight in kilograms by Devine (1974)', Robinson: 'by Robinson (1983)', Miller: 'by Miller (1983)', Hamwi: 'by Hamwi (1964)',
        i: 'the inches of height over 5 feet', h: 'the height in centimetres',
      },
      assumes: ['Each formula adds a fixed weight for every inch over 5 feet, so all four are for adults and say nothing of build.', 'Each result is rounded to one decimal place.'],
      inputs: { h: 'height' },
      results: { Devine: 'devine', Robinson: 'robinson', Miller: 'miller', Hamwi: 'hamwi' },
      within: 0.05,
      cases: [{ sex: 'female', height: 180 }, { sex: 'female', height: 165.5 }, { sex: 'female', height: 172 }],
      covers: (args) => args.unit === 'cm',
    },
  ],
  params: {
    sex: sexParam,
    height: num('Height.'),
    unit: { type: 'enum', values: ['cm', 'in'], default: 'cm', description: 'Unit of the height.' },
  },
  run({ sex, height, unit }) {
    const cm = cmOf(height, unit);
    need(cm >= 137 && cm <= 230, 'The formulas are for adults from 137 to 230 cm (4 ft 6 in to 7 ft 6 in)');
    const over = cm / 2.54 - 60;
    const results = Object.fromEntries(Object.entries(IBW).map(([name, f]) => {
      const [base, perInch] = f[sex as 'male'];
      return [name, roundTo(base + perInch * over, 1)];
    }));
    const m = cm / 100;
    return out({
      ...results, unit: 'kg', healthyBmiRangeKg: [roundTo(18.5 * m * m, 1), roundTo(24.9 * m * m, 1)],
      note: `Devine (1974), Robinson (1983), Miller (1983) and Hamwi (1964) each add a fixed amount per inch over 5 feet; below 5 feet they subtract it, which is less reliable. The BMI range is 18.5 to 24.9. ${NOT_ADVICE}`,
    });
  },
};

// ----- lean body mass -----

export const leanBodyMass: Engine = {
  id: 'health-lean-body-mass',
  formula: [
    {
      title: 'Men',
      when: { sex: 'male' },
      lines: ['Boer = 0.407 × w + 0.267 × h − 19.2', 'James = 1.1 × w − 128 × (w ÷ h)²', 'Hume = 0.3281 × w + 0.33929 × h − 29.5336'],
      where: { Boer: 'the lean body mass in kilograms by Boer (1984)', James: 'by James (1976)', Hume: 'by Hume (1966)', w: 'the weight in kilograms', h: 'the height in centimetres' },
      assumes: ['With imperial units the weight and height are turned into kilograms and centimetres first, and the results into pounds.', 'James’s formula is left out above a BMI of 35, where it turns over and gives too little.', 'Each result is rounded to one decimal place.'],
      inputs: { w: 'weight', h: 'height' },
      results: { Boer: 'boer', James: 'james', Hume: 'hume' },
      within: 0.05,
      cases: [{ sex: 'male', weight: 80, height: 180 }, { sex: 'male', weight: 68.5, height: 171 }, { sex: 'male', weight: 95, height: 188 }],
      covers: (args) => args.units === 'metric',
    },
    {
      title: 'Women',
      when: { sex: 'female' },
      lines: ['Boer = 0.252 × w + 0.473 × h − 48.3', 'James = 1.07 × w − 148 × (w ÷ h)²', 'Hume = 0.29569 × w + 0.41813 × h − 43.2933'],
      where: { Boer: 'the lean body mass in kilograms by Boer (1984)', James: 'by James (1976)', Hume: 'by Hume (1966)', w: 'the weight in kilograms', h: 'the height in centimetres' },
      assumes: ['With imperial units the weight and height are turned into kilograms and centimetres first, and the results into pounds.', 'James’s formula is left out above a BMI of 35, where it turns over and gives too little.', 'Each result is rounded to one decimal place.'],
      inputs: { w: 'weight', h: 'height' },
      results: { Boer: 'boer', James: 'james', Hume: 'hume' },
      within: 0.05,
      cases: [{ sex: 'female', weight: 60, height: 165 }, { sex: 'female', weight: 72.5, height: 158 }, { sex: 'female', weight: 54, height: 170 }],
      covers: (args) => args.units === 'metric',
    },
    {
      title: 'From a measured body fat percentage',
      lines: ['LBM = w × (1 − F ÷ 100)'],
      where: { LBM: 'the lean body mass, in the unit of the weight', w: 'the body weight', F: 'the body fat in percent' },
      assumes: ['The result is rounded to one decimal place.'],
      inputs: { w: 'weight', F: 'bodyFatPercent' },
      results: { LBM: 'fromBodyFat' },
      within: 0.05,
      cases: [{ sex: 'female', weight: 60, height: 165, bodyFatPercent: 25 }, { sex: 'male', weight: 84.5, height: 179, bodyFatPercent: 17.5 }],
      covers: (args) => args.bodyFatPercent !== undefined,
    },
  ],
  params: {
    sex: sexParam,
    weight: num('Body weight.'),
    height: num('Height.'),
    units: { type: 'enum', values: ['metric', 'imperial'], default: 'metric', description: 'metric: kg and cm; imperial: lb and inches.' },
    bodyFatPercent: optNum('Body fat percentage, if you know it (from a scan or callipers); gives the exact lean mass.'),
  },
  run({ sex, weight, height, units, bodyFatPercent }) {
    const kg = units === 'imperial' ? weight * LB : weight;
    const cm = units === 'imperial' ? height * 2.54 : height;
    need(kg >= 25 && kg <= 300, 'The weight must be between 25 and 300 kg');
    need(cm >= 120 && cm <= 230, 'The height must be between 120 and 230 cm');
    const bmi = kg / (cm / 100) ** 2;
    // The weight and height ranges allow builds no living adult has; below a BMI of 10 the
    // equations have nothing to describe.
    need(bmi >= 10, `${roundTo(kg, 1)} kg at ${roundTo(cm, 1)} cm is a BMI of ${roundTo(bmi, 1)}, below any adult's (about 10 at the lowest); check the weight, height and units`);
    const male = sex === 'male';
    const boer = male ? 0.407 * kg + 0.267 * cm - 19.2 : 0.252 * kg + 0.473 * cm - 48.3;
    // James's formula peaks at a BMI of about 43 (men) or 36 (women) and then falls, to below zero at
    // a BMI of about 86 (men) or 72 (women); it is left out above a BMI of 35.
    const james = bmi <= 35 ? (male ? 1.1 * kg - 128 * (kg / cm) ** 2 : 1.07 * kg - 148 * (kg / cm) ** 2) : undefined;
    const hume = male ? 0.3281 * kg + 0.33929 * cm - 29.5336 : 0.29569 * kg + 0.41813 * cm - 43.2933;
    const show = (lbm: number | undefined) => (lbm === undefined ? undefined : units === 'imperial' ? roundTo(lbm / LB, 1) : roundTo(lbm, 1));
    const fat = (lbm: number | undefined) => (lbm === undefined ? undefined : roundTo((1 - lbm / kg) * 100, 1));
    let measured: Record<string, number | undefined> = {};
    if (bodyFatPercent !== undefined) {
      need(bodyFatPercent > 0 && bodyFatPercent < 70, '"bodyFatPercent" must be above 0 and below 70');
      measured = { fromBodyFat: show(kg * (1 - bodyFatPercent / 100)) };
    }
    const implied = Object.fromEntries(Object.entries({ boer: fat(boer), james: fat(james), hume: fat(hume) }).filter(([, v]) => v !== undefined));
    const record = {
      boer: show(boer), james: show(james), hume: show(hume), ...measured, unit: units === 'imperial' ? 'lb' : 'kg',
      impliedBodyFatPercent: implied,
      bmi: roundTo(bmi, 1),
      note: `Estimates from height and weight by Boer (1984), James (1976) and Hume (1966). They assume an average build, so they miss muscular or very lean people${james === undefined ? `; James's formula is left out above a BMI of 35 (this is ${roundTo(bmi, 1)}), where it turns over and gives far too little lean mass` : ''}${bmi > 60 ? '. At a BMI over 60 all three are well outside the people they were fitted to, so treat them as rough' : ''}. ${NOT_ADVICE}`,
    };
    // The text reads "Boer 23.2%, James 21.6%, Hume 27.8%"; the data keeps the object.
    const names: Record<string, string> = { boer: 'Boer', james: 'James', hume: 'Hume' };
    const impliedText = Object.entries(implied).map(([k, v]) => `${names[k]} ${v}%`).join(', ');
    return { ...out(record), text: out({ ...record, impliedBodyFatPercent: impliedText }).text };
  },
};

// ----- waist-to-hip and waist-to-height -----

export const waistRatios: Engine = {
  id: 'health-waist-ratios',
  formula: [
    {
      title: 'Waist-to-hip ratio',
      lines: ['WHR = waist ÷ hip'],
      where: { WHR: 'the waist-to-hip ratio', waist: 'the waist measurement', hip: 'the hip measurement, in the same unit' },
      assumes: [
        'The ratio is rounded to two decimal places.',
        'The World Health Organization (2008) counts 0.90 or more for men, and 0.85 or more for women, as a substantially increased risk.',
      ],
      inputs: { waist: 'waist', hip: 'hip' },
      results: { WHR: 'waistToHip' },
      within: 0.005,
      cases: [{ sex: 'female', waist: 82, hip: 100 }, { sex: 'male', waist: 96.5, hip: 104 }],
      covers: (args) => args.hip !== undefined,
    },
    {
      title: 'Waist-to-height ratio',
      lines: ['WHtR = waist ÷ height'],
      where: { WHtR: 'the waist-to-height ratio', waist: 'the waist measurement', height: 'the height, in the same unit' },
      assumes: [
        'The ratio is rounded to two decimal places.',
        'NICE (2022) calls 0.4 to 0.49 healthy, 0.5 to 0.59 an increased health risk and 0.6 or more a high health risk.',
      ],
      inputs: { waist: 'waist', height: 'height' },
      results: { WHtR: 'waistToHeight' },
      within: 0.005,
      cases: [{ sex: 'female', waist: 82, height: 165 }, { sex: 'male', waist: 96.5, height: 181 }],
      covers: (args) => args.height !== undefined,
    },
  ],
  params: {
    sex: sexParam,
    waist: num('Waist, measured midway between the lowest rib and the top of the hip bone.'),
    hip: optNum('Hips, round the widest part of the buttocks.'),
    height: optNum('Height, for the waist-to-height ratio.'),
    unit: { type: 'enum', values: ['cm', 'in'], default: 'cm', description: 'Unit of every measurement.' },
  },
  run({ sex, waist, hip, height, unit }) {
    positive('waist', waist);
    const male = sex === 'male';
    const waistCm = cmOf(waist, unit);
    // Generous adult ranges: anything outside is a typo or the wrong unit, not a body to rate.
    const inRange = (name: string, value: number, low: number, high: number) => need(value >= low && value <= high,
      `"${name}" of ${roundTo(value, 1)} cm is outside the range of adult measurements (${low} to ${high} cm, or ${roundTo(low / 2.54, 0)} to ${roundTo(high / 2.54, 0)} in); check the value and the unit`);
    inRange('waist', waistCm, 40, 250);
    if (hip !== undefined && hip > 0) inRange('hip', cmOf(hip, unit), 50, 250);
    if (height !== undefined && height > 0) inRange('height', cmOf(height, unit), 100, 250);
    const result: Record<string, unknown> = {};
    const waistLimits = male ? [94, 102] : [80, 88];
    result.waistRisk = waistCm >= waistLimits[1]! ? 'substantially increased' : waistCm >= waistLimits[0]! ? 'increased' : 'not increased';
    if (hip !== undefined) {
      positive('hip', hip);
      const whr = waist / hip;
      need(whr >= 0.5 && whr <= 2, `A waist of ${waist} ${unit} with hips of ${hip} ${unit} is a waist-to-hip ratio of ${roundTo(whr, 2)}; adults range from about 0.6 to 1.3 (0.5 to 2 is allowed), so check the two measurements`);
      // Bands are read from the ratio as shown (2 places, as the cut-offs are written), so 0.897
      // shows as 0.9 and rates as 0.90.
      const shown = roundTo(whr, 2);
      result.waistToHip = shown;
      result.waistToHipRisk = shown >= (male ? 0.9 : 0.85) ? 'substantially increased' : 'not increased';
    }
    if (height !== undefined) {
      positive('height', height);
      const whtr = waist / height;
      need(whtr >= 0.25 && whtr <= 1.5, `A waist of ${waist} ${unit} at a height of ${height} ${unit} is a waist-to-height ratio of ${roundTo(whtr, 2)}; adults range from about 0.35 to 1.2 (0.25 to 1.5 is allowed), so check the two measurements`);
      const shown = roundTo(whtr, 2);
      result.waistToHeight = shown;
      result.waistToHeightBand = shown < 0.4 ? 'under 0.4: ask whether you are underweight' : shown < 0.5 ? '0.4 to 0.49: healthy' : shown < 0.6 ? '0.5 to 0.59: increased health risk' : '0.6 or more: high health risk';
    }
    need(hip !== undefined || height !== undefined, 'Give "hip", "height" or both, to work out a ratio');
    return out({
      ...result,
      note: `Waist and waist-to-hip cut-offs are the World Health Organization's (2008 expert consultation: waist ${waistLimits[0]} and ${waistLimits[1]} cm, ratio ${male ? '0.90' : '0.85'} for ${male ? 'men' : 'women'}); waist-to-height bands are NICE's (2022). They flag risk from fat around the middle; they do not diagnose. ${NOT_ADVICE}`,
    });
  },
};

// ----- water intake -----

export const waterIntake: Engine = {
  id: 'health-water-intake',
  formula: {
    lines: ['drinks = total × 0.8 + m ÷ 60 × 0.6', 'rule = w × 35 ÷ 1000'],
    where: {
      drinks: 'the water to drink in a day, in litres', rule: 'the total water in a day by the 35 mL per kilogram rule, in litres, for comparison',
      total: 'the adequate intake of water from all food and drink, in litres: 2.5 for men and 2.0 for women', m: 'the minutes of exercise in a day', w: 'the body weight in kilograms',
    },
    assumes: [
      'The adequate intake is the European Food Safety Authority’s (2010), and drinks supply about 80% of it.',
      'An hour of exercise adds 0.6 L, and hot or humid weather another 0.5 L.',
      'A weight in pounds is turned into kilograms first: a pound is 0.45359237 kg.',
      'Both results are rounded to one decimal place.',
    ],
    inputs: { total: 'data:totalWaterEfsaLitres', m: 'exerciseMinutes', w: 'weight' },
    results: { drinks: 'litresFromDrinks', rule: 'byWeightTotalLitres' },
    within: 0.05,
    cases: [{ sex: 'female', weight: 65, exerciseMinutes: 30 }, { sex: 'male', weight: 82, exerciseMinutes: 45 }, { sex: 'male', weight: 74.5 }, { sex: 'female', weight: 58, exerciseMinutes: 90 }],
    covers: (args) => args.unit === 'kg' && !args.hotWeather,
  },
  params: {
    sex: sexParam,
    weight: num('Body weight.'),
    unit: { type: 'enum', values: ['kg', 'lb'], default: 'kg', description: 'Unit of the weight.' },
    exerciseMinutes: num('Minutes of exercise a day.', 0),
    hotWeather: { type: 'boolean', default: false, description: 'Hot or humid weather, which adds about half a litre.' },
  },
  run({ sex, weight, unit, exerciseMinutes, hotWeather }) {
    positive('weight', weight);
    need(exerciseMinutes >= 0 && exerciseMinutes <= 600, '"exerciseMinutes" must be from 0 to 600');
    const kg = kgOf(weight, unit);
    need(kg >= 20 && kg <= 300, 'The weight must be between 20 and 300 kg');
    const efsa = sex === 'male' ? 2.5 : 2.0; // litres a day from all food and drink
    const byWeight = (kg * 35) / 1000; // a common rule of thumb for total water
    const extra = (exerciseMinutes / 60) * 0.6 + (hotWeather ? 0.5 : 0);
    const drinks = efsa * 0.8 + extra; // drinks supply about 80% of the total; food the rest
    return out({
      litresFromDrinks: roundTo(drinks, 1), glasses250ml: Math.round(drinks / 0.25), usFluidOunces: roundTo(drinks / 0.0295735295625, 0),
      totalWaterEfsaLitres: efsa, byWeightTotalLitres: roundTo(byWeight, 1), exerciseAndHeatLitres: roundTo(extra, 1),
      note: `From the EFSA adequate intake of total water (2.0 L a day for women, 2.5 L for men, 2010), about 80% of it from drinks, plus about 0.6 L per hour of exercise and 0.5 L in hot weather. The 35 mL per kg rule gives a total for comparison. Thirst and pale urine are good guides; people with heart or kidney conditions may be told to drink less. ${NOT_ADVICE}`,
    });
  },
};

// ----- quit-smoking savings -----

export const quitSmoking: Engine = {
  id: 'health-quit-smoking',
  formula: {
    lines: ['saved = c ÷ s × p × d', 'year = c ÷ s × p × 365.25'],
    where: {
      saved: 'the money saved since the quit date', year: 'the money saved in a year', c: 'the cigarettes smoked in a day', s: 'the cigarettes in a pack',
      p: 'the price of a pack', d: 'the days from the quit date to the date counted to',
    },
    assumes: ['The price of a pack stays the same, and the money earns no interest.', 'A year is 365.25 days.', 'Amounts are rounded to the cent.'],
    inputs: { c: 'perDay', s: 'packSize', p: 'packPrice', d: 'data:daysSmokeFree' },
    results: { saved: 'moneySaved', year: 'perYear' },
    within: 0.005,
    cases: [{ perDay: 15, packPrice: 15, quitDate: '2026-01-01', asOf: '2026-12-11' }, { perDay: 8, packPrice: 11.4, packSize: 25, quitDate: '2025-03-15', asOf: '2026-06-30' }],
  },
  params: {
    perDay: num('Cigarettes you smoked a day.'),
    packPrice: num('Price of a pack.'),
    packSize: num('Cigarettes in a pack.', 20),
    quitDate: { type: 'string', required: true, description: 'The day you stopped (or will stop), as YYYY-MM-DD.' },
    asOf: { type: 'string', default: 'today', description: 'Count up to this date, as YYYY-MM-DD, or "today".' },
  },
  run({ perDay, packPrice, packSize, quitDate, asOf }) {
    positive('perDay', perDay); positive('packPrice', packPrice);
    need(Number.isInteger(packSize) && packSize >= 1 && packSize <= 100, '"packSize" must be a whole number from 1 to 100');
    need(perDay <= 200, '"perDay" must be 200 or fewer');
    const quit = readDay(String(quitDate), 'quitDate', 'UTC');
    const now = readDay(String(asOf), 'asOf', 'UTC');
    const days = dayNumber(now) - dayNumber(quit);
    if (days < 0) throw new ToolError('The quit date is after the date counted to; savings start from the quit date');
    // Exact decimals, so the money reads 3,870.00 in the text and rounds half away from zero.
    const daily = div(mul(fx(perDay), fx(packPrice)), fxInt(packSize));
    const saved = (dayCount: Fx) => toCents(mul(daily, dayCount));
    return moneyOut({
      daysSmokeFree: days, cigarettesNotSmoked: Math.round(perDay * days), moneySaved: saved(fxInt(days)),
      perWeek: saved(fxInt(7)), perMonth: toCents(div(mul(daily, fx(365.25)), fxInt(12))), perYear: saved(fx(365.25)), perTenYears: saved(fx(3652.5)),
      note: 'Savings at today\'s price, with no price rises or interest. For help to stop, ask a doctor or pharmacist or call your national quitline.',
    });
  },
};
