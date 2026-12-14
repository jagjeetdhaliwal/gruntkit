import type { Examples } from './types.ts';

// p-values were checked by numerical integration of the t density in Python 3 and against
// the closed forms where they exist (chi-square with 4 df: e^(-x/2)(1 + x/2); F with 2 and
// d df: (1 + 2F/d)^(-d/2)). Critical values agree with printed t and z tables.

const HAND = 'worked by hand';
const PY = 'Python 3 (numerical integration)';

export const statsExamples: Examples = {
  'permutation-combination': [
    { args: { n: 10, r: 3 }, expect: { text: 'permutations (order matters): nPr = n! / (n - r)! = 10! / 7! = 720\ncombinations (order does not matter): nCr = n! / (r! (n - r)!) = 10! / (3! × 7!) = 120\nchance of one particular combination: 1 in 120' }, source: HAND },
    { title: 'lottery odds: 6 from 49', args: { n: 49, r: 6 }, expect: { data: { combinations: '13983816', permutations: '10068347520' } }, source: 'Python math.comb(49, 6)' },
    { title: 'with repetition, as for a 4-digit PIN', args: { n: 10, r: 4, repetition: true }, expect: { data: { permutations: '10000', combinations: '715' } }, source: 'C(13, 4) = 715' },
    { title: 'more picks than items needs repetition', args: { n: 3, r: 5 }, expect: { error: 'turn on repetition' } },
  ],
  'binomial-probability': [
    { title: '7 heads in 10 tosses', args: { n: 10, p: 0.5, k: 7 }, expect: { data: { 'P(X = 7)': 0.1171875, 'P(X ≤ 7)': 0.9453125, 'P(X ≥ 7)': 0.171875, mean: 5, variance: 2.5 } }, source: '120/1024, 968/1024 and 176/1024' },
    { title: 'a range', args: { n: 20, p: 0.3, k: 4, kTo: 8 }, expect: { contains: ['P(X = 4): 0.130420974374', 'P(4 ≤ X ≤ 8): 0.779581732619'] }, source: 'Python math.comb sums' },
    { title: 'p is a probability, not a percentage', args: { n: 10, p: 30, k: 2 }, expect: { error: 'write 30% as 0.3' } },
  ],
  'expected-value': [
    { title: 'a roulette bet on one number', args: { outcomes: '35, 1/38\n-1' }, expect: { contains: ['expected value: -1/19 ≈ -0.0526315789474', 'verdict: unfavourable', 'outcomes: 35 × 1/38 = 35/38, -1 × 37/38 = -37/38'] }, source: '(35 - 37) / 38 = -1/19' },
    { title: 'percentages', args: { outcomes: '100 10%\n20 30%\n0 60%' }, expect: { data: { expectedValue: 16, variance: 864 } }, source: HAND },
    { title: 'probabilities must add up to 1', args: { outcomes: '1 0.5\n2 0.4' }, expect: { error: 'add up to 9/10' } },
  ],
  'sample-size-calculator': [
    { title: '±5% at 95% confidence', args: {}, expect: { data: { sampleSize: 385, z: 1.95996398454 } }, source: '1.96² × 0.25 / 0.05² = 384.15' },
    { title: 'a population of 1000', args: { population: 1000 }, expect: { data: { sampleSize: 278, infinitePopulation: 385 } }, source: '384.15 / (1 + 383.15 / 1000) = 277.7' },
    { title: '±3% at 99%', args: { marginOfError: 3, confidence: 99 }, expect: { data: { sampleSize: 1844 } }, source: '2.5758² × 0.25 / 0.03² = 1843.03' },
  ],
  'margin-of-error': [
    { title: 'a poll of 1000', args: { sampleSize: 1000 }, expect: { contains: ['marginOfError: 3.09897516152%', 'range: 46.9010248385% to 53.0989751615%'] }, source: '1.96 × √(0.25 / 1000)' },
    { title: 'with the finite population correction', args: { sampleSize: 400, proportion: 30, population: 2000 }, expect: { data: { marginOfError: '4.01773544998%' } }, source: 'Python 3' },
  ],
  'confidence-interval': [
    { title: 'from the mean, standard deviation and count', args: { mean: 50, sd: 10, n: 25 }, expect: { data: { lower: 45.8722028767, upper: 54.1277971233, t: 2.06389856163, degreesOfFreedom: 24 } }, source: 't table: t(0.975, 24) = 2.0639' },
    { title: 'from raw data', args: { data: '12 15 11 14 13 16 12 15' }, expect: { data: { mean: 13.5, lower: 12.0178933145, upper: 14.9821066855, n: 8 } }, source: 't(0.975, 7) = 2.3646' },
    { title: 'a proportion', args: { successes: 45, n: 100 }, expect: { data: { wilson: '0.356145379795 to 0.547553970026', wald: '0.35249302291 to 0.54750697709' } }, source: 'Wilson (1927) score interval, worked in Python' },
    { title: 'no successes: the Wilson interval starts at exactly 0', args: { successes: 0, n: 20 }, expect: { data: { wilson: '0 to 0.161125158053' } }, source: 'Wilson: centre = half-width = (z²/2n) / (1 + z²/n) when p = 0' },
    { title: 'known population sd: z', args: { mean: 100, sd: 15, n: 36, method: 'z' }, expect: { data: { lower: 95.1000900386, upper: 104.899909961, z: 1.95996398454 } }, source: '100 ± 1.96 × 2.5' },
  ],
  't-test-calculator': [
    {
      title: 'Welch\'s test of two groups',
      args: { a: '20 22 19 24 25 21', b: '28 27 30 26 29 31' },
      expect: { data: { t: -5.48408497107, degreesOfFreedom: 9.57559681698, p: 0.000312068443338, difference: -6.66666666667, cohensD: -3.16623793431 } },
      source: PY,
    },
    { title: 'pooled (Student\'s)', args: { a: '20 22 19 24 25 21', b: '28 27 30 26 29 31', type: 'pooled' }, expect: { data: { degreesOfFreedom: 10, p: 0.000267702670517 } }, source: PY },
    { title: 'paired, before and after', args: { a: '200 190 210 205 195', b: '190 185 200 198 190', type: 'paired' }, expect: { data: { t: 6.59244396717, degreesOfFreedom: 4, p: 0.00274232260706, difference: 7.4 } }, source: PY },
    { title: 'one sample against a value', args: { a: '5.1 4.9 5.3 5.0 5.2', mu: 5 }, expect: { contains: ['test: one-sample t-test', 't: 1.41421356237', 'p: 0.23019964108', 'significant: no at the 5% level (two-sided)', 'mean: 5.1'] }, source: PY },
    { title: 'paired samples must be the same length', args: { a: '1 2 3', b: '1 2', type: 'paired' }, expect: { error: 'same length' } },
  ],
  'chi-square-calculator': [
    { title: 'a 2 × 2 table', args: { table: '20 30\n30 20' }, expect: { data: { chiSquare: 4, degreesOfFreedom: 1, p: 0.0455002638964, cramersV: 0.2, expected: [[25, 25], [25, 25]] } }, source: 'P(χ²₁ > 4) = P(|Z| > 2) = 0.0455' },
    { title: 'labels and Yates\' correction', args: { table: ',Yes,No\nMen,20,30\nWomen,30,20', yates: true }, expect: { data: { chiSquare: 3.24, p: 0.0718606382259 } }, source: '(|5| - 0.5)² / 25 × 4 = 3.24; P(|Z| > 1.8)' },
    { title: 'goodness of fit to equal shares', args: { table: '18 22 20 25 15' }, expect: { data: { chiSquare: 2.9, degreesOfFreedom: 4, p: 0.57469720583 } }, source: 'e^(-1.45) × 2.45' },
    { title: 'goodness of fit to given proportions', args: { table: '50 30 20', expected: '0.5 0.3 0.2' }, expect: { data: { chiSquare: 0, p: 1 } }, source: HAND },
  ],
  'correlation-calculator': [
    { args: { x: '1 2 3 4 5', y: '2 4 5 4 5' }, expect: { data: { pearsonR: 0.774596669241, rSquared: 0.6, spearmanRho: 0.737864787373, p: 0.124027062658, n: 5 } }, source: 'r = 6 / √(10 × 6); p by numerical integration' },
    { title: 'pairs on lines, with a header', args: { x: 'x,y\n1,2\n2,4\n3,5\n4,4\n5,5' }, expect: { data: { pearsonR: 0.774596669241 } }, source: HAND },
    { title: 'a header with digits in its names', args: { x: 'q1,q2\n1,2\n2,4\n3,5\n4,4\n5,5' }, expect: { data: { pearsonR: 0.774596669241, n: 5 } }, source: HAND },
    { title: 'the lists must pair up', args: { x: '1 2 3', y: '1 2' }, expect: { error: 'they must pair up' } },
  ],
  'linear-regression': [
    { args: { x: '1 2 3 4 5', y: '2 4 5 4 5', predict: 6 }, expect: { contains: ['equation: y = 0.6x + 2.2', 'rSquared: 0.6', 'pSlope: 0.124027062658', 'y at x = 6: 5.8'] }, source: 'Sxy = 6, Sxx = 10' },
    { title: 'a vertical line cannot be fitted', args: { x: '2 2 2', y: '1 2 3' }, expect: { error: 'Every x value is the same' } },
  ],
  'p-value-calculator': [
    { title: 'z = 1.96, two-tailed', args: { statistic: 1.96 }, expect: { data: { p: 0.0499957902964, significantAt5: 'yes' } }, source: 'Python statistics.NormalDist' },
    { title: 't = 2.228 with 10 df', args: { statistic: 2.228, distribution: 't', df: 10 }, expect: { data: { p: 0.0500117718171 } }, source: PY },
    { title: 'chi-square, right tail', args: { statistic: 3.841, distribution: 'chi-square', df: 1, tail: 'right' }, expect: { data: { p: 0.050013683764 } }, source: 'chi-square table: 3.841 at 0.05' },
    { title: 'F, right tail', args: { statistic: 3.354, distribution: 'f', df: 2, df2: 27, tail: 'right' }, expect: { data: { p: 0.0500052399158 } }, source: '(1 + 2 × 3.354 / 27)^(-13.5)' },
    { title: 't with a billion df is z plus a tiny correction', args: { statistic: 2, distribution: 't', df: 1e9 }, expect: { data: { p: 0.0455002641663 } }, source: 'P(|Z| > 2) + φ(2)(t³ + t) / (2 df) = 0.0455002638964 + 2.70e-10' },
    { title: 't needs degrees of freedom', args: { statistic: 2, distribution: 't' }, expect: { error: '"df"' } },
  ],
  'anova-calculator': [
    { args: { groups: 'A: 4, 5, 6, 5\nB: 7, 8, 9, 8\nC: 5, 6, 7, 6' }, expect: { contains: ['F: 14', 'p: 0.00172656739049', 'between: SS 18.6666666667, df 2, MS 9.33333333333', 'within: SS 6, df 9, MS 0.666666666667', 'means: A 5 (n 4), B 8 (n 4), C 6 (n 4)'] }, source: '(1 + 28/9)^(-4.5)' },
    { title: 'at least two groups', args: { groups: '1 2 3' }, expect: { error: 'at least two groups' } },
  ],
  'ab-test-significance': [
    { title: 'B won', args: { visitorsA: 1000, conversionsA: 100, visitorsB: 1000, conversionsB: 130 }, expect: { data: { rateA: '10%', rateB: '13%', uplift: '30% relative', z: 2.10274060562, p: 0.0354884504665, significant: 'yes: B beat A at 95% confidence' } }, source: 'pooled p = 0.115, z = 0.03 / √(0.115 × 0.885 × 0.002)' },
    { title: 'not enough evidence', args: { visitorsA: 500, conversionsA: 50, visitorsB: 500, conversionsB: 55 }, expect: { data: { difference: '1 percentage point', p: 0.606008620773, significant: 'no: not significant at 95% confidence' } }, source: 'Python statistics.NormalDist' },
    { title: 'more conversions than visitors is an error', args: { visitorsA: 10, conversionsA: 11, visitorsB: 10, conversionsB: 1 }, expect: { error: 'Conversions must be' } },
  ],
  'test-grade-calculator': [
    { args: { score: 17, total: 20 }, expect: { text: '17/20 = 85% = B\nmissed: 3', data: { percent: 85, grade: 'B' } }, source: HAND },
    { title: 'a grading chart on the simple scale', args: { score: 9, total: 10, scale: 'us', table: true }, expect: { contains: ['9/10 = 90% = A', 'score  percent  grade', '    8      80%  B', '    0       0%  F'], data: { table: [{ score: 10, percent: 100, grade: 'A' }, { score: 9, percent: 90, grade: 'A' }, { score: 8, percent: 80, grade: 'B' }, { score: 7, percent: 70, grade: 'C' }, { score: 6, percent: 60, grade: 'D' }, { score: 5, percent: 50, grade: 'F' }, { score: 4, percent: 40, grade: 'F' }, { score: 3, percent: 30, grade: 'F' }, { score: 2, percent: 20, grade: 'F' }, { score: 1, percent: 10, grade: 'F' }, { score: 0, percent: 0, grade: 'F' }] } }, source: HAND },
    { title: 'exactly on a boundary counts', args: { score: 9, total: 10 }, expect: { data: { grade: 'A-' } }, source: '90% is the A- cut' },
    { title: 'two thirds', args: { score: 2, total: 3 }, expect: { data: { percent: 66.6666666667, grade: 'D' } }, source: HAND },
  ],
  'name-splitter': [
    {
      args: { input: 'Dr. Jane Q. Public III\nSmith, John\nLudwig van Beethoven\nRobert "Bob" Jones Jr.\nMaria de la Cruz\nCher' },
      expect: { text: 'Full Name,Title,First Name,Middle Name,Last Name,Suffix,Nickname\nDr. Jane Q. Public III,Dr.,Jane,Q.,Public,III,\n"Smith, John",,John,,Smith,,\nLudwig van Beethoven,,Ludwig,,van Beethoven,,\n"Robert ""Bob"" Jones Jr.",,Robert,,Jones,Jr.,Bob\nMaria de la Cruz,,Maria,,de la Cruz,,\nCher,,Cher,,,,' },
      source: HAND,
    },
    { title: 'a column of a CSV', args: { input: 'id,full name\n1,Ada Lovelace\n2,"King, Martin Luther, Jr."', column: 'full name' }, expect: { text: 'id,full name,Title,First Name,Middle Name,Last Name,Suffix,Nickname\n1,Ada Lovelace,,Ada,,Lovelace,,\n2,"King, Martin Luther, Jr.",,Martin,Luther,King,Jr.,' }, source: HAND },
    { title: 'the column must exist', args: { input: 'a,b\n1,2', column: 'name' }, expect: { error: 'No column named "name"' } },
  ],
};
