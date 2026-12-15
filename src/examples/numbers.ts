import type { Examples } from './types.ts';

// Expected values were worked by hand or computed independently with Python 3
// (math, fractions, datetime; '%.12g' to match the tools' 12 significant digits).

const PY = 'Python 3';
const HAND = 'worked by hand';

export const numbersExamples: Examples = {
  // Maths and school
  'equation-solver': [
    {
      title: 'one linear equation', args: { input: '2x + 3 = 7' },
      expect: { text: 'x = 2\n\nsteps:\n1. Move every term to the left: 2x - 4 = 0\n2. Add 4 to both sides: 2x = 4\n3. Divide both sides by 2: x = 2', data: { kind: 'linear', solutions: { x: '2' } } },
      source: HAND,
    },
    { title: 'brackets and fractions stay exact', args: { input: 'x/2 + 1/3 = 1' }, expect: { data: { solutions: { x: '4/3' }, decimals: { x: 1.33333333333 } } }, source: 'Python fractions' },
    { title: 'a quadratic with whole roots', args: { input: 'x^2 - 5x + 6 = 0' }, expect: { contains: ['x = 2\nx = 3'], data: { kind: 'quadratic', discriminant: '1', roots: ['2', '3'] } }, source: HAND },
    { title: 'irrational roots in surd form', args: { input: '2x^2 + 3x - 1 = 0' }, expect: { data: { roots: ['(-3 - √17)/4', '(-3 + √17)/4'], decimals: [-1.7807764064, 0.280776406404] } }, source: PY },
    { title: 'complex roots', args: { input: 'x^2 + 2x + 5 = 0' }, expect: { data: { roots: ['-1 - 2i', '-1 + 2i'], complex: true } }, source: HAND },
    { title: 'two equations, two unknowns', args: { input: '2x + y = 5, x - y = 1' }, expect: { contains: ['x = 2\ny = 1\n'], data: { kind: 'system', unique: true, solutions: { x: '2', y: '1' } } }, source: HAND },
    { title: 'three equations', args: { input: 'x + y + z = 6\n2y + 5z = -4\n2x + 5y - z = 27' }, expect: { data: { solutions: { x: '5', y: '3', z: '-2' } } }, source: 'substituted back by hand' },
    { title: 'parallel lines have no solution', args: { input: 'x + y = 1; x + y = 2' }, expect: { contains: ['no solution'], data: { consistent: false } }, source: HAND },
    { title: 'brackets on both sides', args: { input: '3(x - 2) = 2(x + 1)' }, expect: { text: 'x = 8\n\nsteps:\n1. Move every term to the left: x - 8 = 0\n2. Add 8 to both sides: x = 8', data: { kind: 'linear', solutions: { x: '8' } } }, source: 'by hand: 3x - 6 = 2x + 2' },
    { title: 'one equation cannot fix two unknowns', args: { input: 'x + y = 3' }, expect: { error: 'give 2 equations' } },
  ],
  'long-division': [
    {
      args: { dividend: '1235', divisor: '4' },
      expect: { contains: ['1235 ÷ 4 = 308 R 3\ndecimal: 308.75\nfraction: 1235/4', 'Bring down 5 to make 35: 35 ÷ 4 = 8; 8 × 4 = 32; 35 - 32 = 3'], data: { quotient: '308', remainder: '3', decimal: '308.75', terminates: true } },
      source: 'Python divmod(1235, 4)',
    },
    { title: 'repeating digits in brackets', args: { dividend: '22', divisor: '7' }, expect: { data: { quotient: '3', remainder: '1', decimal: '3.(142857)', repeating: '142857', fraction: '22/7' } }, source: 'Python 22/7 = 3.142857142857...' },
    { title: 'decimals are cleared first', args: { dividend: '12.5', divisor: '0.4' }, expect: { contains: ['Multiply both numbers by 10'], data: { quotient: '31', remainder: '0.1', decimal: '31.25' } }, source: 'by hand: 31 × 0.4 + 0.1 = 12.5' },
    { title: 'divisor 0 is an error', args: { dividend: '5', divisor: '0' }, expect: { error: 'must not be 0' } },
  ],
  'function-table': [
    {
      args: { expression: 'x^2 - 2x - 3', from: -2, to: 4 },
      expect: { text: 'y = x^2 - 2x - 3\n x  y\n-2  5\n-1  0\n 0  -3\n 1  -4\n 2  -3\n 3  0\n 4  5\nzeros between -2 and 4: x ≈ -1, x ≈ 3', data: { roots: [-1, 3] } },
      source: 'by hand: (x + 1)(x - 3)',
    },
    { title: 'gaps where it is undefined', args: { expression: 'y = 1/x', from: -1, to: 1, step: 0.5 }, expect: { data: { points: [{ x: -1, y: -1 }, { x: -0.5, y: -2 }, { x: 0, y: null }, { x: 0.5, y: 2 }, { x: 1, y: 1 }], roots: [] } }, source: HAND },
    { title: 'degrees', args: { expression: 'sin(x)', from: 0, to: 360, step: 90, angle: 'deg' }, expect: { data: { roots: [0, 180, 360] }, contains: ['270  -1'] }, source: HAND },
    { title: 'only one function of x', args: { expression: 'x + y' }, expect: { error: 'Unknown name "y"' } },
  ],
  'unit-circle': [
    {
      title: '30 degrees',
      args: { angle: '30' },
      expect: {
        contains: ['angle: 30° (π/6)\npoint on the circle: (√3/2, 1/2)\nsin = 1/2 = 0.5\ncos = √3/2 ≈ 0.866025403784\ntan = √3/3 ≈ 0.57735026919'],
        data: { radiansInPi: 'π/6', exact: { sin: '1/2', cos: '√3/2', tan: '√3/3', csc: '2', sec: '2√3/3', cot: '√3' }, quadrant: 'I' },
      },
      source: 'standard exact values',
    },
    { title: 'a multiple of pi', args: { angle: '3pi/4' }, expect: { data: { degrees: 135, exact: { sin: '√2/2', cos: '-√2/2', tan: '-1' }, quadrant: 'II', referenceAngle: 45 } }, source: HAND },
    { title: '165 degrees, from the 15-degree values', args: { angle: '165' }, expect: { data: { sin: 0.258819045103, sec: -1.03527618041, exact: { sin: '(√6 - √2)/4', cos: '-(√6 + √2)/4', tan: '-(2 - √3)' } } }, source: PY },
    { title: 'tan 90 is undefined', args: { angle: '90' }, expect: { contains: ['tan = undefined'], data: { sin: 1, cos: 0, tan: null } }, source: HAND },
    { title: 'any angle in radians', args: { angle: '1', unit: 'rad' }, expect: { data: { sin: 0.841470984808, cos: 0.540302305868, degrees: 57.2957795131 } }, source: PY },
  ],
  'cgpa-to-percentage': [
    { title: 'CBSE', args: { value: 8.6 }, expect: { text: 'percentage: 81.7\ncgpa: 8.6\nrule: percentage = CGPA × 9.5 (CBSE, 10-point scale)' }, source: 'by hand: 8.6 × 9.5' },
    { title: 'AICTE', args: { value: 8.6, rule: 'aicte' }, expect: { data: { percentage: 78.5 } }, source: 'by hand: (8.6 - 0.75) × 10' },
    { title: 'University of Mumbai', args: { value: 8, rule: 'mumbai' }, expect: { data: { percentage: 67.8 } }, source: 'by hand: 7.1 × 8 + 11' },
    { title: 'percentage back to CGPA', args: { value: 76, direction: 'to-cgpa' }, expect: { data: { cgpa: 8 } }, source: 'by hand: 76 / 9.5' },
    { title: 'out of range', args: { value: 11 }, expect: { error: 'between 0 and 10' } },
  ],
  'attendance-calculator': [
    { title: 'below 75%', args: { attended: 30, total: 45 }, expect: { data: { percent: 66.6666666667, meetsTarget: false, classesNeeded: 15, percentAfterAttending: 75 } }, source: 'by hand: 45 / 60 = 75%' },
    { title: 'above 75%', args: { attended: 45, total: 50 }, expect: { data: { percent: 90, meetsTarget: true, canSkip: 10, percentAfterSkipping: 75 } }, source: 'by hand: 45 / 60 = 75%' },
    { title: 'a different target', args: { attended: 60, total: 80, targetPercent: 80 }, expect: { data: { classesNeeded: 20 } }, source: 'by hand: 80 / 100 = 80%' },
    { title: 'attended cannot exceed held', args: { attended: 5, total: 4 }, expect: { error: 'cannot be more than' } },
  ],
  'final-grade-calculator': [
    { args: { currentPercent: 82, targetPercent: 85, finalWeightPercent: 30 }, expect: { data: { neededOnFinal: 92, overallWith100: 87.4, overallWith0: 57.4 } }, source: 'by hand: (85 - 0.7 × 82) / 0.3' },
    { title: 'out of reach', args: { currentPercent: 60, targetPercent: 90, finalWeightPercent: 20 }, expect: { data: { neededOnFinal: 210 }, contains: ['not reachable'] }, source: 'by hand: (90 - 48) / 0.2' },
  ],

  // Dates and everyday
  'todays-date': [
    {
      title: 'a given date',
      args: { date: '2026-12-11' },
      expect: {
        text: 'Friday, 11 December 2026\nISO 8601: 2026-12-11\nUS: 12/11/2026 (Friday, December 11, 2026)\nday/month/year: 11/12/2026, 11.12.2026\ncompact: 20261211\nISO week 50 (2026-W50-5), Q4\nday 345 of 365, 20 left this year',
        data: { weekday: 'Friday', week: 50, dayOfYear: 345, quarter: 'Q4' },
      },
      source: 'Python datetime.date(2026, 12, 11).isocalendar()',
    },
    { title: 'ISO week belongs to the next year', args: { date: '2024-12-30' }, expect: { data: { isoWeek: '2025-W01-1', dayOfYear: 365, daysLeftInYear: 1 } }, source: 'Python datetime.date(2024, 12, 30).isocalendar()' },
    { title: 'today in a named zone', args: { timeZone: 'UTC' }, expect: { matches: '^\\w+day, \\d{1,2} \\w+ \\d{4}\\nISO 8601: \\d{4}-\\d{2}-\\d{2}\\n[\\s\\S]*today in UTC$' } },
  ],
  'sleep-calculator': [
    {
      title: 'bedtimes for a 7:00 alarm',
      args: { time: '07:00' },
      expect: { contains: ['To wake at 07:00 (7:00 am), go to bed at one of these times:\n21:45 (9:45 pm): 6 cycles, 9 h asleep (recommended)\n23:15 (11:15 pm): 5 cycles, 7 h 30 min asleep (recommended)\n00:45 (12:45 am): 4 cycles, 6 h asleep\n02:15 (2:15 am): 3 cycles, 4 h 30 min asleep'] },
      source: 'by hand: 7:00 - n × 90 min - 15 min',
    },
    { title: 'wake-up times for a bedtime', args: { time: '10:30pm', mode: 'bedtime' }, expect: { data: { options: [{ time: '03:15' }, { time: '04:45' }, { time: '06:15' }, { time: '07:45' }] } }, source: 'by hand: 22:30 + 15 min + n × 90 min' },
  ],
  'ovulation-calculator': [
    {
      args: { lastPeriod: '2026-01-05', cycles: 1 },
      expect: { contains: ['cycle 1: fertile 2026-01-14 to 2026-01-20, ovulation about 2026-01-19, next period about 2026-02-02', 'not medical advice'] },
      source: 'Python datetime: 5 Jan + 14 days and + 28 days',
    },
    { title: 'a longer cycle', args: { lastPeriod: '2026-01-05', cycleLength: 32, cycles: 2 }, expect: { data: { cycles: [{ ovulation: '2026-01-23', nextPeriod: '2026-02-06' }, { ovulation: '2026-02-24', nextPeriod: '2026-03-10' }] } }, source: 'Python datetime' },
  ],
  'child-height-predictor': [
    { title: 'a boy, in cm', args: { motherHeight: 165, fatherHeight: 180, sex: 'boy' }, expect: { data: { predictedCm: 179, predicted: '5 ft 10.5 in', rangeCm: [170.5, 187.5] } }, source: 'by hand: (165 + 180 + 13) / 2' },
    { title: 'a girl, in inches', args: { motherHeight: 64, fatherHeight: 70, sex: 'girl', unit: 'in' }, expect: { data: { predictedIn: 64.4, predictedCm: 163.7 } }, source: 'Python (64 × 2.54 + 70 × 2.54 - 13) / 2' },
  ],

  // Kitchen, money and sizes
  'grams-to-cups': [
    { title: '250 g of flour', args: { amount: 250 }, expect: { data: { result: 2.083, kitchenMeasure: 'about 2 1/8 cups', gramsPerCup: 120 } }, source: 'by hand: 250 / 120' },
    { title: 'a cup of butter in grams', args: { amount: 1, from: 'cup', to: 'g', ingredient: 'butter' }, expect: { data: { result: 227 } }, source: HAND },
    { title: 'sugar in tablespoons', args: { amount: 100, ingredient: 'granulated-sugar', to: 'tbsp' }, expect: { data: { result: 8 } }, source: 'by hand: 100 / 200 × 16' },
    { title: 'weight to weight needs no density', args: { amount: 1, from: 'lb', to: 'g' }, expect: { data: { result: 453.592 } }, source: '1 lb = 453.59237 g' },
    { title: 'two sticks of butter in grams', args: { amount: 2, from: 'stick', to: 'g', ingredient: 'butter' }, expect: { data: { result: 226.796 } }, source: 'a US stick is 4 oz: 2 × 4 × 28.349523125 g' },
  ],
  'apy-calculator': [
    { title: '5% compounded monthly', args: { ratePercent: 5 }, expect: { contains: ['APY: 5.1162%', '  monthly: 5.1162%'], data: { apyPercent: 5.11618978817, apyByCompounding: { annually: 5, semiannually: 5.0625 } } }, source: 'Python (1 + 0.05/12)**12 - 1' },
    { title: 'APY back to APR', args: { ratePercent: 5, direction: 'apy-to-apr', compounding: 'daily' }, expect: { data: { aprPercent: 4.87934252464 } }, source: 'Python 365 × (1.05**(1/365) - 1)' },
    { title: 'continuous, with a balance', args: { ratePercent: 4, compounding: 'continuously', principal: 10000 }, expect: { data: { apyPercent: 4.08107741924, interestOneYear: 408.11 } }, source: 'Python math.exp(0.04) - 1' },
  ],
  'shoe-size': [
    { title: 'US men\'s 9', args: { size: 9 }, expect: { data: { us: 9, uk: 8, eu: 42, jp: 27 } }, source: 'by hand: last = (8 + 25) / 3 in' },
    { title: 'US women\'s 7', args: { size: 7, fit: 'women' }, expect: { data: { uk: 5, eu: 38 } }, source: 'by hand: last = (5 + 25) / 3 in' },
    { title: 'from EU', args: { size: 42, from: 'eu' }, expect: { data: { us: 9, uk: 8 } }, source: HAND },
    { title: 'children\'s sizes', args: { size: 13, fit: 'kids' }, expect: { data: { uk: 12, eu: 30.5 } }, source: 'by hand: last = (12 + 12) / 3 in' },
    {
      title: 'the men\'s chart, with your size marked', args: { size: 9, chart: true }, wholeOnPage: true,
      expect: {
        contains: ['us: 9\nuk: 8\neu: 42\njp: 27', 'Men\'s shoe sizes (* = nearest to the size given):\nUS      UK    EU  JP (cm)\n1        0    32       20\n', '\n9        8    42       27  *\n', '\n13      12    47     30.5\n', '\n23      22  59.5       39'],
        data: { us: 9, uk: 8, eu: 42, jp: 27 },
      },
      source: 'by hand: UK 0 is a last of 25/3 in = 21.17 cm (EU 31.75, foot 20.17), UK 12 of 37/3 in = 31.33 cm (EU 46.99, foot 30.33), UK 22 of 47/3 in = 39.79 cm (EU 59.69, foot 38.79)',
    },
    {
      title: 'the whole children\'s chart', args: { fit: 'kids', chart: true },
      expect: {
        contains: ['Children\'s shoe sizes:\nUS      UK    EU  JP (cm)\n1        0    15        9\n', '\n13      12  30.5     19.5\n13.5  12.5    31     19.5\n\nnote: '],
        data: { fit: 'kids' },
      },
      source: 'by hand: UK 0 is a last of 12/3 in = 10.16 cm (EU 15.24, foot 9.16), UK 12 of 24/3 in = 20.32 cm (EU 30.48, foot 19.32)',
    },
  ],
  'ring-size': [
    { title: 'US 7', args: { size: '7' }, expect: { data: { uk: 'N½', eu: 54, jp: 14, diameterMm: 17.32, circumferenceMm: 54.42 } }, source: 'Python (11.6332 + 0.8128 × 7) × pi' },
    { title: 'from a UK letter', args: { size: 'N½', from: 'uk' }, expect: { data: { us: 7 } }, source: HAND },
    { title: 'from an inside diameter', args: { size: '16.5', from: 'diameter-mm' }, expect: { data: { us: 6, eu: 52 } }, source: 'by hand: (16.5 - 11.6332) / 0.8128' },
    {
      title: 'the chart, with your size marked', args: { size: '7', chart: true }, wholeOnPage: true,
      expect: {
        contains: ['us: 7\nuk: N½\neu: 54\njp: 14', 'Ring sizes (* = nearest to the size given):\nUS    UK  EU  JP  diameter mm  circumference mm\n0      -  37   -        11.63             36.55\n', '\n6     L½  52  12        16.51             51.87\n', '\n7     N½  54  14        17.32             54.42  *\n', '\n17.5   -  81  41        25.86             81.23'],
        data: { us: 7, uk: 'N½' },
      },
      source: 'Python (11.6332 + 0.8128 × us) × pi for us = 0, 6, 7 and 17.5; the UK letter is (circumference - 37.5) / 1.25 letters after A',
    },
    {
      title: 'a quarter size gets a row of its own', args: { size: '60', from: 'eu', chart: true },
      expect: { contains: ['us: 9.25\nuk: S\neu: 60', '\n9     R½  60  20        18.95             59.53\n9.25   S  60  20        19.15             60.17  *\n9.5   S½  61  21        19.35              60.8\n'], data: { us: 9.25 } },
      source: 'Python (60 / pi - 11.6332) / 0.8128 = 9.18, to the nearest quarter',
    },
    {
      title: 'the whole chart', args: {},
      expect: { contains: ['Ring sizes:\nUS    UK  EU  JP  diameter mm  circumference mm\n0      -  37   -        11.63             36.55\n0.5   A½  38   -        12.04             37.82\n', '\n12.5   Z  68  28        21.79             68.47\n13     -  70  30         22.2             69.74\n'] },
      source: 'Python (11.6332 + 0.8128 × us) × pi; UK letters stop at Z, and a Japanese size is the circumference less 40 mm, from size 1',
    },
  ],

  // Home and shipping
  'concrete-calculator': [
    {
      title: 'a 4 × 3 m slab, 10 cm thick',
      args: { length: 4, width: 3, thickness: 10 },
      expect: { contains: ['concrete: 1.32 m³ (1.726 yd³, 46.62 ft³), including 10% extra'], data: { withoutWasteCubicMetres: 1.2, bags: { '25kg': 113 } } },
      source: 'by hand: 4 × 3 × 0.1 × 1.1',
    },
    { title: 'imperial, 80 lb bags', args: { units: 'imperial', length: 10, width: 10, thickness: 4, wastePercent: 0 }, expect: { data: { cubicFeet: 33.33, cubicYards: 1.235, bags: { '80lb': 56 } } }, source: 'by hand: 33.3 ft³ / 0.6 ft³ a bag' },
    { title: 'round columns', args: { shape: 'round-column', diameter: 0.3, height: 1, quantity: 4 }, expect: { data: { withoutWasteCubicMetres: 0.283 } }, source: 'Python 4 × pi × 0.15**2' },
    { title: 'a slab needs its sizes', args: { length: 4 }, expect: { error: 'needs "length", "width" and "thickness"' } },
  ],
  'paint-calculator': [
    { title: 'a 4 × 3 m room, two coats', args: { roomLength: 4, roomWidth: 3, wallHeight: 2.5 }, expect: { data: { paint: 6.32, unit: 'litres', tins: 3, paintableArea: 31.6 } }, source: 'by hand: (35 - 1.9 - 1.5) × 2 / 10' },
    { title: 'a wall area in square feet', args: { units: 'imperial', wallArea: 400, doors: 0, windows: 0 }, expect: { data: { paint: 2.29, unit: 'gallons', tins: 3 } }, source: 'by hand: 800 / 350' },
  ],
  'tile-calculator': [
    { title: '30 cm tiles on 6 m²', args: { areaLength: 3, areaWidth: 2, tileLength: 30, tileWidth: 30, tilesPerBox: 10 }, expect: { data: { tiles: 72, tilesWithoutWaste: 66, boxes: 8, groutKg: 1.54 } }, source: 'Python 6 / 0.303**2 × 1.1' },
    { title: 'imperial, no joints', args: { units: 'imperial', areaLength: 10, areaWidth: 12, tileLength: 12, tileWidth: 12, jointMm: 0 }, expect: { data: { tiles: 132, tilesWithoutWaste: 120 } }, source: HAND },
  ],
  'dimensional-weight': [
    { title: 'a 50 × 40 × 30 cm box', args: { length: 50, width: 40, height: 30, actualWeight: 8 }, expect: { data: { volumetricWeight: 12, chargeableWeight: 12, chargedBy: 'volumetric weight', byDivisor: { 4000: 15, 6000: 10 } } }, source: 'by hand: 60000 / 5000' },
    { title: 'inches and pounds', args: { length: 12, width: 12, height: 12, unit: 'in', actualWeight: 15 }, expect: { data: { volumetricWeight: 12.432, chargedBy: 'actual weight', billedAs: 15 } }, source: 'Python 1728 / 139' },
  ],
  'cbm-calculator': [
    {
      args: { length: 60, width: 40, height: 50, cartons: 100, cartonWeightKg: 15 },
      expect: { contains: ['per carton: 0.12 m³\ntotal: 12 m³ (423.78 ft³) for 100 cartons'], data: { totalWeightKg: 1500, chargeableUnitsLcl: 12, containers: { '20ft': { fillPercent: 36.1, cartonsPerContainer: 235 } } } },
      source: 'Python 12 / 0.3048**3; 33.2 × 0.85 / 0.12',
    },
  ],
};
