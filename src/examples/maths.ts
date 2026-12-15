import type { Examples } from './types.ts';

// Expected values were worked by hand or computed independently with Python 3
// (fractions, decimal at 60 digits, math, cmath, statistics.NormalDist).

const PY = 'Python 3';
const HAND = 'worked by hand';

export const mathsExamples: Examples = {
  // Numbers
  'summation-calculator': [
    { title: 'sum of the first ten squares', args: { expression: 'n^2', to: 10 }, expect: { text: 'Σ n^2 for n = 1 to 10 = 385\nterms: 10\nexpanded: 1 + 4 + 9 + 16 + 25 + ... + 100', data: { sum: '385', exact: true } }, source: 'n(n + 1)(2n + 1)/6' },
    { title: 'fractions stay exact', args: { expression: '1/k^2', to: 10 }, expect: { data: { sum: '1968329/1270080', decimal: 1.54976773117, variable: 'k' } }, source: 'Python fractions' },
    { title: 'a geometric series from 0', args: { expression: '(1/2)^n', from: 0, to: 9 }, expect: { data: { sum: '1023/512' } }, source: 'Python fractions' },
    { title: 'irrational terms fall back to floating point', args: { expression: 'sqrt(n)', to: 4 }, expect: { data: { exact: false, decimal: 6.14626436994 } }, source: PY },
    { title: 'the end must not come before the start', args: { expression: 'n', from: 5, to: 1 }, expect: { error: 'at least' } },
  ],
  'square-root-calculator': [
    {
      args: { value: '72' },
      expect: { text: '√72 = 6√2\n≈ 8.4852813742385702928\n\nsteps:\n1. Prime factors: 72 = 2^3 × 3^2\n2. Take pairs of equal factors outside the root: 6 outside, 2 left inside', data: { exact: '6√2', perfect: false } },
      source: 'Python decimal: sqrt(72) = 8.48528137423857029281...',
    },
    { title: 'a perfect square', args: { value: '144' }, expect: { text: '√144 = 12', data: { exact: '12', perfect: true } }, source: HAND },
    { title: 'a cube root', args: { value: '-54', index: 3 }, expect: { data: { exact: '-3∛2', decimal: '-3.7797631496846194943' } }, source: 'Python decimal: 54^(1/3) = 3.77976314968461949430...' },
    { title: 'a fraction is rationalised', args: { value: '1/2' }, expect: { data: { exact: '√2/2', decimal: '0.70710678118654752440' } }, source: HAND },
    { title: 'a negative number has an imaginary square root', args: { value: '-8' }, expect: { data: { exact: '2i√2', imaginary: true } }, source: HAND },
    { title: 'fifty digits of √2', args: { value: '2', digits: 50 }, expect: { data: { decimal: '1.4142135623730950488016887242096980785696718753769' } }, source: 'Python decimal at 60 digits' },
  ],
  'rounding-calculator': [
    { args: { value: '3.14159', places: 2 }, expect: { contains: ['3.14159 rounded to 2 decimal places = 3.14', 'the next digit is 1', 'It is less than 5, so round down: 3.14'], data: { result: '3.14' } }, source: HAND },
    { title: 'banker\'s rounding sends halves to the even digit', args: { value: '2.5', places: 0, method: 'half-even' }, expect: { data: { result: '2', allMethods: { 'half-up': '3', 'half-even': '2', ceiling: '3', floor: '2' } } }, source: 'IEEE 754 roundTiesToEven' },
    { title: 'to the nearest 0.05', args: { value: '3.12', nearest: '0.05' }, expect: { data: { result: '3.10' }, contains: ['3.12 ÷ 0.05 = 62.4'] }, source: HAND },
    { title: 'to the nearest hundred', args: { value: '1234.5678', places: -2 }, expect: { data: { result: '1200' } }, source: HAND },
    { title: 'exact, so 2.675 is really half way', args: { value: '-2.675', places: 2 }, expect: { data: { result: '-2.68', allMethods: { 'half-down': '-2.67' } } }, source: 'half-up rounds away from zero' },
  ],
  'significant-figures': [
    { args: { input: '0.004050' }, expect: { contains: ['0.004050 has 4 significant figures', 'scientific notation: 4.050 × 10^-3'], data: { figures: 4, decimals: 6 } }, source: 'standard sig-fig rules' },
    { title: 'trailing zeros of a whole number are ambiguous', args: { input: '1200' }, expect: { data: { figures: 2, ambiguous: true } }, source: HAND },
    { title: 'a decimal point makes them count', args: { input: '1200.' }, expect: { data: { figures: 4, ambiguous: false } }, source: HAND },
    { title: 'round to 3 significant figures', args: { input: '123456', round: 3 }, expect: { data: { rounded: '123000', roundedScientific: '1.23 × 10^5' } }, source: HAND },
    { title: 'a calculation by the rules', args: { input: '2.50 * 3.1 + 4.0' }, expect: { text: '2.50 * 3.1 + 4.0 = 11.8\nsignificant figures: 3\nunrounded: 11.75\n\nsteps:\n1. 2.50 × 3.1 = 7.75: multiplying keeps the fewest significant figures (2): 7.8\n2. 7.75 + 4.0 = 11.75: adding or subtracting keeps the fewest decimal places, so round to 1 decimal place: 11.8' }, source: HAND },
  ],
  'scientific-notation': [
    { args: { value: '602200000000000000000000' }, expect: { data: { scientific: '6.022 × 10^23', eNotation: '6.022e23', engineering: '602.2 × 10^21', exponent: 23, figures: 4 } }, source: HAND },
    { title: 'a small number, with its SI prefix', args: { value: '0.000123' }, expect: { data: { scientific: '1.23 × 10^-4', engineering: '123 × 10^-6', siPrefix: 'µ (micro)', decimal: '0.000123' } }, source: HAND },
    { title: 'rounded to 2 significant figures', args: { value: '6.022 × 10^23', figures: 2 }, expect: { data: { scientific: '6.0 × 10^23', decimal: '600000000000000000000000' } }, source: HAND },
  ],
  'percent-error': [
    { args: { measured: '9.6', accepted: '9.81' }, expect: { contains: ['percent error: 2.141% (to 4 significant figures; unrounded 2.14067278287%)', 'the measurement is below the accepted value'], data: { percentError: 2.14067278287, signedPercent: -2.14067278287, absoluteError: 0.21 } }, source: 'Python: abs(9.6 - 9.81) / 9.81 * 100' },
    { title: 'the accepted value cannot be 0', args: { measured: '1', accepted: '0' }, expect: { error: 'must not be 0' } },
  ],
  'prime-factorization': [
    {
      args: { n: '360' },
      expect: {
        text: '360 = 2^3 × 3^2 × 5\nexponent form: 2³ × 3² × 5\ndivisors: 24 (1, 2, 3, 4, 5, 6, 8, 9, 10, 12, 15, 18, 20, 24, 30, 36, 40, 45, 60, 72, 90, 120, 180, 360)\nsum of divisors: 1170\n\nsteps:\n1. 360 ÷ 2 = 180\n2. 180 ÷ 2 = 90\n3. 90 ÷ 2 = 45\n4. 45 ÷ 3 = 15\n5. 15 ÷ 3 = 5\n6. 5 is prime, so stop',
      },
      source: HAND,
    },
    { title: 'a prime', args: { n: '97' }, expect: { text: '97 is prime.', data: { prime: true } }, source: HAND },
    { title: 'nineteen digits', args: { n: '1234567890123456789' }, expect: { data: { factorisation: '3^2 × 101 × 3541 × 3607 × 3803 × 27961', complete: true, divisorCount: 96 } }, source: 'sympy.factorint' },
    { title: 'one is not factorised', args: { n: '1' }, expect: { error: '2 or more' } },
  ],
  'big-number-calculator': [
    { args: { input: '2^200' }, expect: { data: { result: '1606938044258990275541962092341162602522202993782792835301376', digits: 61 } }, source: 'Python 2**200' },
    { title: 'fractions, with the repeating digits', args: { input: '1/7 + 1/3' }, expect: { data: { result: '10/21', recurring: '0.(476190)' } }, source: 'Python fractions' },
    { title: 'factorials cancel exactly', args: { input: '100!/98!' }, expect: { text: '9900\ndigits: 4' }, source: HAND },
    { title: 'combinations', args: { input: 'ncr(52, 5)' }, expect: { data: { result: '2598960' } }, source: 'Python math.comb(52, 5)' },
    { title: 'irrational results are refused', args: { input: 'sqrt(2)' }, expect: { error: 'scientific-calculator' } },
  ],
  'binary-calculator': [
    { args: { a: '1011', b: '110' }, expect: { contains: ['1011 + 110 = 10001', 'decimal: 17'], data: { result: '10001', hex: '11' } }, source: '11 + 6 = 17' },
    { title: 'hex', args: { a: 'FF', b: '1', base: '16' }, expect: { data: { result: '100', decimal: '256', binary: '100000000' } }, source: HAND },
    { title: 'division leaves a remainder', args: { a: '1101', b: '11', operation: 'divide' }, expect: { data: { result: '100', remainder: '1' } }, source: '13 = 4 × 3 + 1' },
    { title: 'bitwise AND', args: { a: '0xF0', b: '0x3C', operation: 'and' }, expect: { data: { hex: '30' } }, source: HAND },
    { title: 'only binary digits in base 2', args: { a: '102', b: '1' }, expect: { error: 'is not a binary number' } },
  ],

  // Geometry
  'slope-calculator': [
    {
      args: { x1: '1', y1: '2', x2: '3', y2: '5' },
      expect: {
        contains: ['slope (gradient) m: 3/2 = 1.5\nequation: y = (3/2)x + 1/2\npoint-slope form: y - 2 = (3/2)(x - 1)\nstandard form: 3x - 2y = -1'],
        data: { slope: '3/2', yIntercept: '1/2', xIntercept: '-1/3', angleDegrees: 56.309932474, perpendicularSlope: '-2/3', midpoint: '(2, 7/2)' },
      },
      source: 'Python: math.atan(1.5) in degrees',
    },
    { title: 'a vertical line', args: { x1: '2', y1: '1', x2: '2', y2: '7' }, expect: { data: { slope: null, vertical: true, equation: 'x = 2' } }, source: HAND },
    { title: 'a point and a slope', args: { x1: '0', y1: '-3', slope: '-1' }, expect: { data: { equation: 'y = -x - 3', standardForm: 'x + y = -3', angleDegrees: 135 } }, source: HAND },
  ],
  'distance-midpoint': [
    { args: { a: '1, 2', b: '5, 8' }, expect: { contains: ['distance: 2√13 ≈ 7.21110255093\nmidpoint: (3, 5)'], data: { distance: { exact: '2√13' }, distanceSquared: '52' } }, source: 'Python math.dist' },
    { title: 'three dimensions', args: { a: '(0, 0, 0)', b: '(1, 2, 2)' }, expect: { data: { distance: { exact: '3', value: 3 }, midpoint: '(1/2, 1, 1)' } }, source: HAND },
  ],
  'pythagorean-calculator': [
    { args: { a: '3', b: '4' }, expect: { contains: ['c = 5\n', 'a Pythagorean triple'], data: { c: { exact: '5' }, area: { exact: '6' }, triple: true } }, source: HAND },
    { title: 'a missing leg', args: { a: '5', c: '13' }, expect: { data: { b: { exact: '12' } } }, source: HAND },
    { title: 'a surd hypotenuse', args: { a: '1', b: '1' }, expect: { data: { c: { exact: '√2', value: 1.41421356237 }, perimeter: { exact: '2 + √2' }, angleA: 45 } }, source: HAND },
    { title: 'the hypotenuse must be the longest side', args: { a: '5', c: '4' }, expect: { error: 'longer' } },
  ],
  'triangle-calculator': [
    { title: 'three sides', args: { a: 3, b: 4, c: 5 }, expect: { data: { case: 'SSS', A: 36.8698976458, C: 90, area: 6, type: 'scalene, right', inradius: 1, circumradius: 2.5 } }, source: HAND },
    { title: 'two sides and the angle between', args: { a: 7, b: 10, C: 60 }, expect: { data: { case: 'SAS', c: 8.88819441732, area: 30.3108891325 } }, source: 'Python: law of cosines' },
    { title: 'two angles and a side', args: { A: 40, B: 60, c: 10 }, expect: { data: { case: 'ASA', C: 80, a: 6.52703644666 } }, source: 'Python: law of sines' },
    { title: 'the ambiguous case gives two triangles', args: { a: 6, b: 8, A: 35 }, expect: { data: { case: 'SSA', count: 2 } }, source: 'b sin A < a < b' },
    { title: 'sides that cannot meet', args: { a: 1, b: 2, c: 5 }, expect: { error: 'triangle inequality' } },
  ],
  'area-calculator': [
    { title: 'a circle', args: { shape: 'circle', radius: 3 }, expect: { contains: ['area: 9π ≈ 28.2743338823\ncircumference: 6π ≈ 18.8495559215'], data: { area: { exact: '9π' } } }, source: 'Python: math.pi * 9' },
    { title: 'a circle from its circumference', args: { shape: 'circle', circumference: 10, units: 'cm' }, expect: { contains: ['area: 25/π ≈ 7.95774715459 cm²'], data: { radius: { exact: '5/π' } } }, source: HAND },
    { title: 'Heron\'s formula', args: { shape: 'triangle-sides', a: 5, b: 6, c: 7 }, expect: { data: { area: { exact: '6√6', value: 14.6969384567 }, perimeter: { exact: '18' } } }, source: 'Python: sqrt(9 · 4 · 3 · 2)' },
    { title: 'a trapezoid', args: { shape: 'trapezoid', a: 3, b: 5, height: 4 }, expect: { data: { area: { exact: '16' } } }, source: HAND },
    { title: 'a sector', args: { shape: 'sector', radius: 6, angle: 60 }, expect: { data: { area: { exact: '6π' }, perimeter: { exact: '2π + 12' } } }, source: HAND },
    { title: 'missing a measurement', args: { shape: 'rectangle', length: 2 }, expect: { error: 'needs "length", "width"' } },
  ],
  'volume-calculator': [
    { title: 'a cylinder', args: { shape: 'cylinder', radius: 3, height: 5 }, expect: { contains: ['volume: 45π ≈ 141.371669412\nsurface area: 48π ≈ 150.796447372'] }, source: 'Python: math.pi * 45' },
    { title: 'a cone', args: { shape: 'cone', radius: 3, height: 4, units: 'cm' }, expect: { contains: ['volume: 12π ≈ 37.6991118431 cm³'], data: { slantHeight: { exact: '5' }, surfaceArea: { exact: '24π' } } }, source: HAND },
    { title: 'a square pyramid', args: { shape: 'pyramid', length: 6, width: 6, height: 4 }, expect: { data: { volume: { exact: '48' }, surfaceArea: { exact: '96' } } }, source: HAND },
    { title: 'a frustum', args: { shape: 'frustum', radius: 4, topRadius: 2, height: 3 }, expect: { data: { volume: { exact: '28π' }, slantHeight: { exact: '√13' } } }, source: HAND },
  ],
  'surface-area-calculator': [
    { title: 'a sphere', args: { shape: 'sphere', radius: 2 }, expect: { contains: ['surface area: 16π ≈ 50.2654824574\nvolume: 32π/3 ≈ 33.5103216383'] }, source: 'Python: 4 * math.pi * 4' },
    { title: 'a triangular prism', args: { shape: 'triangular-prism', a: 3, b: 4, c: 5, length: 10 }, expect: { data: { surfaceArea: { exact: '132' }, volume: { exact: '60' } } }, source: HAND },
  ],

  // Algebra
  'cubic-solver': [
    {
      args: { input: 'x^3 - 6x^2 + 11x - 6 = 0' },
      expect: { contains: ['x = 1\nx = 2\nx = 3\nfactored: (x - 1)(x - 2)(x - 3)'], data: { discriminant: '4', nature: 'three different real roots' } },
      source: HAND,
    },
    { title: 'a fraction root', args: { input: '2x^3 - 3x^2 - 3x + 2' }, expect: { data: { factored: '(2x - 1)(x + 1)(x - 2)', realRoots: [0.5, -1, 2] } }, source: HAND },
    { title: 'coefficients, with repeated roots', args: { input: '1, 0, -2, 0, 1' }, expect: { contains: ['x = 1 (multiplicity 2)\nx = -1 (multiplicity 2)'] }, source: '(x² - 1)²' },
    { title: 'complex roots from a quadratic factor', args: { input: 'x^3 + x^2 + x + 1 = 0' }, expect: { data: { factored: '(x + 1)(x^2 + 1)', roots: [{ exact: '-1', value: -1 }, { exact: '-i', value: '-i' }, { exact: 'i', value: 'i' }] } }, source: HAND },
    { title: 'no fraction roots: found numerically', args: { input: 'x^5 - x - 1' }, expect: { data: { realRoots: [1.16730397826] } }, source: 'numpy.roots' },
    { title: 'not a polynomial', args: { input: '1/x = 2' }, expect: { error: 'not a polynomial' } },
  ],
  'matrix-calculator': [
    { title: 'a 2 × 2 determinant', args: { a: '1 2; 3 4' }, expect: { text: 'determinant: -2\n\nsteps:\n1. det = ad - bc = 1 × 4 - 2 × 3 = 4 - 6 = -2' }, source: HAND },
    { title: 'an inverse in fractions', args: { a: '1 2; 3 4', operation: 'inverse' }, expect: { data: { result: [['-2', '1'], ['3/2', '-1/2']] } }, source: HAND },
    { title: 'a 4 × 4 determinant by row reduction', args: { a: '1 2 3 4\n5 6 7 8\n2 6 4 8\n3 1 1 2' }, expect: { data: { determinant: '72' } }, source: 'Python cofactor expansion' },
    { title: 'multiply', args: { a: '1 2; 3 4', operation: 'multiply', b: '5 6; 7 8' }, expect: { text: '[ 19  22 ]\n[ 43  50 ]\n\nsteps:\n1. Each entry (i, j) is row i of A times column j of B, multiplied entry by entry and added: a 2 × 2 matrix times a 2 × 2 one gives 2 × 2' }, source: HAND },
    { title: 'eigenvalues', args: { a: '2 1; 1 2', operation: 'eigenvalues' }, expect: { data: { characteristicPolynomial: 'λ^2 - 4λ + 3', eigenvalues: ['1', '3'] } }, source: HAND },
    { title: 'a power gives Fibonacci numbers', args: { a: '1 1; 1 0', operation: 'power', k: '10' }, expect: { data: { result: [['89', '55'], ['55', '34']] } }, source: 'F(11), F(10), F(9)' },
    { title: 'a singular matrix has no inverse', args: { a: '1 2; 2 4', operation: 'inverse' }, expect: { error: 'singular' } },
  ],
  'complex-number-calculator': [
    {
      args: { input: '(3 + 4i)(1 - 2i)' },
      expect: { contains: ['(3 + 4i)(1 - 2i) = 11 - 2i', 'modulus |z|: 5√5 ≈ 11.1803398875', 'reciprocal 1/z: 11/125 + (2/125)i'], data: { re: '11', im: '-2', exact: true } },
      source: 'Python: (3+4j)*(1-2j)',
    },
    { title: 'division stays exact', args: { input: '(2 + i)/(1 - i)' }, expect: { data: { result: '1/2 + (3/2)i', modulus: '√10/2' } }, source: 'Python: (2+1j)/(1-1j)' },
    { title: 'a power', args: { input: '(1 + i)^8' }, expect: { data: { result: '16', argumentDegrees: 0 } }, source: HAND },
    { title: 'an exact complex square root', args: { input: 'sqrt(3 + 4i)' }, expect: { data: { result: '2 + i' } }, source: '(2 + i)² = 3 + 4i' },
    { title: 'Euler\'s identity', args: { input: 'exp(i pi)' }, expect: { data: { result: '-1', reDecimal: -1, imDecimal: 0 } }, source: HAND },
  ],
  'vector-calculator': [
    {
      args: { a: '1, 2, 3', b: '4, 5, 6' },
      expect: { contains: ['a · b = 32\n|a| = √14', 'a - b = (-3, -3, -3)\na × b = (-3, 6, -3)'], data: { magnitudeA: '√14', dot: '32', cross: ['-3', '6', '-3'], angleDegrees: 12.9331544916, projection: ['128/77', '160/77', '192/77'] } },
      source: 'Python: numpy.dot and numpy.cross',
    },
    { title: 'one vector', args: { a: '3, 4' }, expect: { data: { magnitudeA: '5', unitA: [0.6, 0.8] } }, source: HAND },
    { title: 'perpendicular vectors', args: { a: '1, 0', b: '0, 1' }, expect: { data: { dot: '0', orthogonal: true, angleDegrees: 90 } }, source: HAND },
  ],
  'sequence-calculator': [
    { title: 'arithmetic from its terms', args: { terms: '3, 7, 11' }, expect: { contains: ['type: arithmetic (d = 4)\nnth term: aₙ = 3 + (n - 1) × 4 = 4n - 1\nterm 10: 39\nsum of the first 10 terms: 210'] }, source: HAND },
    { title: 'geometric', args: { terms: '2, 6, 18', n: 5 }, expect: { data: { type: 'geometric', step: '3', nthTerm: '162', sum: '242' } }, source: HAND },
    { title: 'a sum to infinity', args: { terms: '1, 1/2, 1/4', n: 10 }, expect: { data: { nthTerm: '1/512', sum: '1023/512', sumToInfinity: '2' } }, source: 'Python fractions' },
    { title: 'neither kind', args: { terms: '1, 4, 9' }, expect: { error: 'neither a common difference nor a common ratio' } },
  ],

  // Practice sheets
  'multiplication-table': [
    { args: { tables: '7', to: 5 }, expect: { text: '7 times table\n7 × 1 = 7\n7 × 2 = 14\n7 × 3 = 21\n7 × 4 = 28\n7 × 5 = 35' }, source: HAND },
    { title: 'a chart', args: { tables: '1-3', to: 3, layout: 'grid' }, expect: { text: ' × | 1 2 3\n----------\n 1 | 1 2 3\n 2 | 2 4 6\n 3 | 3 6 9' }, source: HAND },
  ],
  'math-worksheet': [
    { title: 'the same seed gives the same sheet', args: { count: 6, seed: 'abc', columns: 3 }, expect: { contains: ['1. 11 + 14 = ____', 'Answers', '1. 11 + 14 = 25', 'Seed: abc'] } },
    { title: 'division has whole-number answers', args: { operation: 'divide', count: 4, max: 10, seed: 'x' }, expect: { contains: ['1. 27 ÷ 9 = 3'] } },
    { title: 'the range must make sense', args: { min: 10, max: 1 }, expect: { error: 'at least' } },
  ],

  // Probability
  'z-score-calculator': [
    { args: { x: 85, mean: 70, sd: 10 }, expect: { contains: ['z = 1.5 (1.5 standard deviations above the mean)'], data: { z: 1.5, below: 0.933192798731, above: 0.0668072012689 } }, source: 'Python statistics.NormalDist' },
    { title: 'from z back to a value', args: { z: -1.96, mean: 100, sd: 15 }, expect: { data: { x: 70.6, below: 0.0249978951482 } }, source: 'Python statistics.NormalDist' },
    { title: 'the spread must be positive', args: { x: 1, sd: 0 }, expect: { error: 'greater than 0' } },
  ],
  'normal-distribution': [
    { args: { upper: 1.96 }, expect: { contains: ['P(X < 1.96) = 0.975002104852'], data: { probability: 0.975002104852 } }, source: 'Python statistics.NormalDist().cdf(1.96)' },
    { title: 'within one standard deviation', args: { lower: -1, upper: 1 }, expect: { data: { probability: 0.682689492137 } }, source: 'erf(1 / √2)' },
    { title: 'far into the tail', args: { lower: 10 }, expect: { data: { probability: 7.61985302416e-24 } }, source: 'scipy.stats.norm.sf(10)' },
    { title: 'the inverse', args: { mean: 100, sd: 15, probability: 0.95 }, expect: { data: { x: 124.672804404, z: 1.64485362695 } }, source: 'Python statistics.NormalDist(100, 15).inv_cdf(0.95)' },
  ],
  'probability-calculator': [
    { title: 'independent events', args: { pA: '1/6', pB: '1/2' }, expect: { contains: ['P(A and B) = 1/12 ≈ 0.0833333333333333 (8.33333333333%)', 'P(A or B) = 7/12'], data: { both: { exact: '1/12' }, either: { exact: '7/12' }, neither: { exact: '5/12' }, independent: true } }, source: 'Python fractions' },
    { title: 'overlapping events', args: { pA: '0.3', pB: '0.5', relation: 'given', pAandB: '0.1' }, expect: { data: { either: { exact: '7/10' }, aGivenB: { exact: '1/5' }, bGivenA: { exact: '1/3' }, independent: false } }, source: HAND },
    { title: 'at least one six in four rolls', args: { pA: '1/6', trials: 4 }, expect: { contains: ['P(A at least once in 4 tries) = 671/1296'] }, source: 'Python: 1 - Fraction(5, 6)**4' },
    { title: 'probabilities stay between 0 and 1', args: { pA: '1.5' }, expect: { error: 'from 0 to 1' } },
    { title: 'P(A) is needed', args: { pA: ' ' }, expect: { error: '"pA" is empty' } },
  ],

  // Calculus and symbolic algebra: every expected answer below is a standard textbook result.
  'derivative-calculator': [
    {
      title: 'the product rule',
      args: { expression: 'x^3*sin(x)' },
      expect: { text: 'd/dx [x^3*sin(x)] = x^3*cos(x)+3x^2*sin(x)\nLaTeX: \\frac{d}{dx}\\left[x^{3} \\cdot \\sin\\left(x\\right)\\right] = x^{3} \\cdot \\cos\\left(x\\right)+3 \\cdot x^{2} \\cdot \\sin\\left(x\\right)\nExact, by nerdamer, and checked numerically at 10 points.' },
      source: HAND,
    },
    { title: 'a second derivative at a point', args: { expression: 'x^4', order: 2, at: '3' }, expect: { data: { result: '12x^2', value: '108' } }, source: HAND },
    { title: 'the slope of sin x at pi/3', args: { expression: 'sin(x)', at: 'pi/3' }, expect: { data: { result: 'cos(x)', value: '1/2' } }, source: 'cos(π/3) = 1/2' },
    { title: 'ln is the natural logarithm', args: { expression: 'e^(2x)*ln(x)' }, expect: { data: { result: '2e^(2x)*ln(x)+e^(2x)/x' } }, source: HAND },
    { title: 'other letters are constants', args: { expression: 'a*x^2+b*x' }, expect: { data: { result: 'b+2a*x', latex: 'b+2 \\cdot a \\cdot x' } }, source: HAND },
    { title: 'unknown functions are refused', args: { expression: 'foo(x)' }, expect: { error: '"foo" is not a function' } },
    { title: 'a malformed number is refused', args: { expression: 'x^2', at: '1..2' }, expect: { error: 'The point is not a well-formed expression: "1..2" is not a number' } },
    { title: 'two values with only a space between them', args: { expression: 'x 2' }, expect: { error: 'The expression is not a well-formed expression: "x 2" has two values with nothing between them; put an operator such as * between them' } },
    { title: 'sin^2(x) is not taken for a variable called sin', args: { expression: 'sin^2(x)' }, expect: { error: 'The expression is not a well-formed expression: "sin" is a function and needs a value in brackets after it, as in sin(x); write a power after the brackets, as in sin(x)^2' } },
    { title: '2e+x is twice e, plus x', args: { expression: '2e+x' }, expect: { data: { input: '2*e+x', result: '1' } }, source: HAND },
    { title: 'a number in scientific notation stays one', args: { expression: '2e+3*x' }, expect: { data: { result: '2000' } }, source: HAND },
    { title: 'no derivative where the formula divides by zero', args: { expression: '1/x', at: '0' }, expect: { error: 'The derivative, -1/x^2, is not defined at x = 0: it divides by zero there' } },
    { title: 'sinx is not taken for a variable called sinx', args: { expression: 'sinx' }, expect: { error: 'The expression is not a well-formed expression: "sinx" would be read as a single name, not as sin(x); write sin(x) if that is what it means, or use a different name' } },
    { title: 'x run into a function and its argument', args: { expression: 'xlnx' }, expect: { error: '"xlnx" would be read as a single name, not as x*ln(x); write x*ln(x) if that is what it means, or use a different name' } },
    { title: 'with t as the variable, cost is cos(t)', args: { expression: 'cost', variable: 't' }, expect: { error: '"cost" would be read as a single name, not as cos(t); write cos(t) if that is what it means, or use a different name' } },
    { title: 'with x as the variable, cost is a name, and so is tangent', args: { expression: 'cost*x^2+tangent*x' }, expect: { data: { result: 'tangent+2cost*x' } }, source: 'd/dx (c x² + k x) = 2 c x + k' },
    { title: 'a decimal to the power 0 is 1', args: { expression: '0.5^0*x^2' }, expect: { data: { input: '0.5^0*x^2', result: '2x' } }, source: '0.5^0 = 1, and d/dx x² = 2x' },
    { title: 'the slope of 0.5^x where it crosses 1', args: { expression: '0.5^x', at: '0' }, expect: { data: { value: '-ln(2)', decimal: -0.69314718056 } }, source: 'd/dx a^x = a^x ln a, so at 0 it is ln 0.5 = -ln 2' },
    {
      title: 'atanh inside a power',
      args: { expression: 'e^atanh(x)' },
      expect: { text: 'd/dx [e^atanh(x)] = e^atanh(x)/(-x^2+1)\nLaTeX: \\frac{d}{dx}\\left[e^{\\operatorname{artanh}\\left(x\\right)}\\right] = \\frac{e^{\\operatorname{artanh}\\left(x\\right)}}{-x^{2}+1}\nExact, by nerdamer, and checked numerically at 4 points.' },
      source: 'chain rule: d/dx atanh x = 1/(1 - x²)',
    },
    { title: 'a power with atanh in it and a base that is not e', args: { expression: '2^atanh(x)' }, expect: { data: { result: '2^atanh(x)*ln(2)/(-x^2+1)' } }, source: 'd/dx 2^u = 2^u ln 2 · u′, with u′ = 1/(1 - x²)' },
  ],
  'integral-calculator': [
    {
      title: 'integration by parts',
      args: { expression: 'x*e^x' },
      expect: { text: '∫ x*e^x dx = e^x*(x-1) + C\nLaTeX: \\int e^{x} \\cdot x\\, dx = e^{x} \\cdot \\left(x-1\\right) + C\nExact, by nerdamer, and checked numerically.' },
      source: HAND,
    },
    { title: 'partial fractions', args: { expression: '1/(x^2-1)' }, expect: { data: { found: true, result: 'ln|x-1|/2-ln|x+1|/2', latex: '\\frac{\\ln\\left|x-1\\right|}{2}-\\frac{\\ln\\left|x+1\\right|}{2}' } }, source: '1/(x^2-1) = 1/(2(x-1)) - 1/(2(x+1))' },
    { title: 'ln of an absolute value, as 1/x is real on both sides of 0', args: { expression: '1/x' }, expect: { data: { result: 'ln|x|', latex: '\\ln\\left|x\\right|' } }, source: 'd/dx ln|x| = 1/x for x ≠ 0' },
    { title: 'ln|sec(x)| for tan(x)', args: { expression: 'tan(x)' }, expect: { data: { result: 'ln|sec(x)|' } }, source: 'd/dx ln|sec x| = tan x' },
    { title: 'a definite integral', args: { expression: 'x^2', lower: '0', upper: '3' }, expect: { data: { result: '9', antiderivative: 'x^3/3' } }, source: '3^3/3 = 9' },
    { title: 'over the whole real line', args: { expression: '1/(1+x^2)', lower: '-infinity', upper: 'infinity' }, expect: { data: { result: 'pi', decimal: 3.14159265359 } }, source: 'arctan(∞) - arctan(-∞) = π' },
    { title: 'an improper integral at 0', args: { expression: 'ln(x)', lower: '0', upper: '1' }, expect: { data: { result: '-1' } }, source: 'lim x→0⁺ (x ln x - x) = 0' },
    { title: 'logarithms are combined', args: { expression: '1/(x^2-1)', lower: '2', upper: '3' }, expect: { data: { result: 'ln(3/2)/2' } }, source: HAND },
    { title: 'no elementary antiderivative: said plainly', args: { expression: 'e^(x^2)' }, expect: { data: { found: false }, contains: ['no closed form found'] }, source: 'Liouville: e^(x^2) has no elementary antiderivative' },
    { title: 'no closed form, so only a labelled numerical value', args: { expression: 'e^(-x^2)', lower: '0', upper: '1' }, expect: { data: { found: false, decimal: 0.7468241328 }, contains: ['no exact value found', '(numerical, by adaptive Gauss-Kronrod quadrature; not exact)'] }, source: '(√π/2)·erf(1) = 0.746824132812427' },
    { title: 'a divergent integral gets no value', args: { expression: '1/x', lower: '-1', upper: '1' }, expect: { error: 'probably diverges' } },
    { title: 'two operators together are refused', args: { expression: 'x+*2' }, expect: { error: 'The expression is not a well-formed expression: "+*" has two operators with no value between them' } },
    { title: 'a limit of integration that is not a value', args: { expression: 'x', lower: '0', upper: '(1' }, expect: { error: 'The upper limit is not a well-formed expression: a "(" is never closed' } },
    { title: 'cos2x is not taken for a variable called cos2x', args: { expression: 'cos2x' }, expect: { error: '"cos2x" would be read as a single name, not as cos(2x); write cos(2x) if that is what it means, or use a different name' } },
    { title: 'a decimal to the power 0 is 1, under an integral too', args: { expression: '2.5^0*x', lower: '0', upper: '2' }, expect: { data: { result: '2' } }, source: '2.5^0 = 1, and ∫₀² x dx = 2²/2 = 2' },
    {
      title: 'atanh in a power, written as the logarithm it is when the engine cannot integrate it as atanh',
      args: { expression: 'e^atanh(x)' },
      expect: { data: { found: false, input: 'e^(ln((1+x)/(1-x))/2)' }, contains: ['no closed form found', 'atanh(u) was written as ln((1+u)/(1-u))/2, which is the same function'] },
      source: 'atanh u = ln((1+u)/(1-u))/2 for -1 < u < 1',
    },
  ],
  'limit-calculator': [
    {
      args: { expression: 'sin(x)/x', approaches: '0' },
      expect: { text: 'lim (x → 0) sin(x)/x = 1\nLaTeX: \\lim_{x \\to 0} \\frac{\\sin\\left(x\\right)}{x} = 1\nExact, by nerdamer, and checked numerically.' },
      source: 'the standard limit',
    },
    { title: 'the definition of e', args: { expression: '(1+1/x)^x', approaches: 'infinity' }, expect: { data: { result: 'e', decimal: 2.71828182846 } }, source: 'the standard limit' },
    { title: 'a quotient that cancels', args: { expression: '(1-cos(x))/x^2', approaches: '0' }, expect: { data: { result: '1/2' } }, source: '1 - cos x ≈ x²/2' },
    { title: 'one-sided limits that differ', args: { expression: 'abs(x)/x', approaches: '0' }, expect: { data: { exists: false, left: '-1', right: '1' } }, source: HAND },
    { title: 'a one-sided infinite limit', args: { expression: '1/x', approaches: '0', direction: 'right' }, expect: { data: { result: 'Infinity' } }, source: HAND },
    { title: 'an oscillating function: no answer is guessed', args: { expression: 'sin(1/x)', approaches: '0' }, expect: { data: { found: false }, contains: ['no limit found'] }, source: 'sin(1/x) oscillates between -1 and 1 near 0' },
    { title: 'an unclosed bracket is refused', args: { expression: '(x', approaches: '0' }, expect: { error: 'The expression is not a well-formed expression: a "(" is never closed' } },
    { title: 'a word the algebra engine keeps for itself', args: { expression: 'x in y', approaches: '0' }, expect: { error: '"in" cannot be a name in the expression: the algebra engine reads it as an operator; use another name' } },
    { title: 'sin2x is not taken for a variable called sin2x', args: { expression: 'sin2x/x', approaches: '0' }, expect: { error: '"sin2x" would be read as a single name, not as sin(2x); write sin(2x) if that is what it means, or use a different name' } },
    { title: 'a decimal base whose power goes to 0', args: { expression: '(x+0.5)^x', approaches: '0' }, expect: { data: { result: '1' } }, source: '0.5^0 = 1, and the function is continuous at 0' },
    { title: 'atanh inside a power', args: { expression: 'e^atanh(x)', approaches: '0' }, expect: { data: { result: '1' } }, source: 'atanh 0 = 0 and e^0 = 1' },
  ],
  'simplify-expression': [
    {
      args: { expression: '(x^2-1)/(x-1)' },
      expect: { text: '(x^2-1)/(x-1) = x+1\nLaTeX: x+1\nThe two are equal wherever the original is defined.\nExact, by nerdamer, and checked numerically at 10 points.' },
      source: 'x^2 - 1 = (x - 1)(x + 1)',
    },
    { title: 'factor a quadratic', args: { expression: 'x^2-5x+6', operation: 'factor' }, expect: { contains: ['x^2-5x+6 = (x-2)(x-3)'] }, source: 'by hand: roots 2 and 3' },
    { title: 'a trigonometric identity', args: { expression: 'sin(x)^2+cos(x)^2' }, expect: { data: { result: '1' } }, source: 'Pythagorean identity' },
    { title: 'expand', args: { expression: '(x+1)^3', operation: 'expand' }, expect: { data: { result: 'x^3+3x^2+3x+1', latex: 'x^{3}+3 \\cdot x^{2}+3 \\cdot x+1' } }, source: 'binomial theorem' },
    { title: 'factor', args: { expression: 'x^2-5x+6', operation: 'factor' }, expect: { data: { result: '(x-2)(x-3)', latex: '\\left(x-2\\right) \\left(x-3\\right)' } }, source: HAND },
    { title: 'factor with two letters', args: { expression: 'x^2*y-y', operation: 'factor' }, expect: { data: { result: 'y(x-1)(x+1)' } }, source: HAND },
    { title: 'irreducible over the rationals', args: { expression: 'x^2-2', operation: 'factor' }, expect: { data: { unchanged: true }, contains: ['does not factor over the rationals'] }, source: '√2 is irrational' },
    { title: 'division by zero is undefined', args: { expression: '1/0' }, expect: { error: 'The expression is undefined: it divides by zero' } },
    { title: 'a function where it has no value', args: { expression: 'csc(0)+x' }, expect: { error: 'The expression is undefined: a function in it is used where it has no value, as tan is at pi/2 or a factorial at -1' } },
    { title: 'empty brackets', args: { expression: 'sin()', operation: 'expand' }, expect: { error: 'The expression is not a well-formed expression: the brackets "sin()" have nothing in them' } },
    { title: 'sinx and cosx are not taken for two variables', args: { expression: 'sinx^2+cosx^2' }, expect: { error: 'The expression is not a well-formed expression: "sinx" would be read as a single name, not as sin(x); write sin(x) if that is what it means, or use a different name' } },
    { title: 'words that only start like a function are names', args: { expression: 'sink*cost/sink+login-login' }, expect: { data: { result: 'cost' } }, source: 'k·c/k + l − l = c' },
    { title: 'a decimal to the power 0 is 1', args: { expression: '2.5^0+x' }, expect: { data: { result: 'x+1' } }, source: 'a^0 = 1 for any a that is not 0' },
    { title: 'a bracket with a decimal in it, to the power 0', args: { expression: '3*(0.5*x)^0' }, expect: { data: { result: '3' } }, source: 'u^0 = 1 wherever u is not 0' },
    { title: '0 to the power 0 stays undefined, however the 0 is written', args: { expression: '0.0^0' }, expect: { error: 'The expression is undefined: it raises 0 to the power 0' } },
    { title: 'a function of the engine that this tool does not offer', args: { expression: 'not x' }, expect: { error: '"not" cannot stand before a value in the expression: the algebra engine reads it as a function or operator of its own; write not*... to multiply, or use another name' } },
  ],
};
