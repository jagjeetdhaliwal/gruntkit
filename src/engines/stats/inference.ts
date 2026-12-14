// Statistics for surveys, experiments and homework: counting, the binomial distribution,
// sample sizes and margins of error, confidence intervals, t, chi-square and ANOVA tests,
// correlation and regression, p-values, expected value and A/B tests.
import type { Engine, ToolResult } from '../../registry.ts';
import { clean, integer, need, num, optNum, out, parseNumber, parseNumbers } from '../calc/util.ts';
import { ONE, ZERO, q, qAdd, qApprox, qDiv, qMul, qNumber, qParse, qSub, qText, type Q } from '../calc/exact.ts';
import { readQ } from '../calc/exact-expr.ts';
import { chiSquareSf, fSf, lnGamma, normalCdf, normalQuantile, normalSf, tCdf, tQuantile, tSf } from './distributions.ts';
import { displayWidth } from '../text/shared.ts';

const sum = (values: readonly number[]): number => {
  // Neumaier compensated sum.
  let total = 0, lost = 0;
  for (const value of values) {
    const next = total + value;
    lost += Math.abs(total) >= Math.abs(value) ? total - next + value : value - next + total;
    total = next;
  }
  return total + lost;
};
const mean = (values: readonly number[]): number => sum(values) / values.length;
/** Sum of squared deviations from the mean. */
const ss = (values: readonly number[]): number => { const m = mean(values); return sum(values.map((v) => (v - m) ** 2)); };
const sampleSd = (values: readonly number[]): number => Math.sqrt(ss(values) / (values.length - 1));

/** A confidence level given in percent, such as 95. */
function level(confidence: number): number {
  need(confidence > 0 && confidence < 100, '"confidence" must be a percentage between 0 and 100, such as 95');
  return confidence / 100;
}
/** The two-sided critical z for a confidence level in percent. */
const zCritical = (confidence: number): number => normalQuantile(1 - (1 - level(confidence)) / 2);

function percentInput(name: string, value: number): number {
  need(value > 0 && value < 100, `"${name}" must be a percentage between 0 and 100`);
  return value / 100;
}

const percent = (x: number) => `${clean(x * 100)}%`;

/** A note for a percentage parameter typed as a fraction (0.05 meant as 5%), or undefined. */
const fractionSlip = (name: string, value: number): string | undefined =>
  value < 1 ? `"${name}" is in percent: ${value} means ${value}%, not ${clean(value * 100)}%; for ${clean(value * 100)}%, enter ${clean(value * 100)}.` : undefined;

// ---------------------------------------------------------------- counting

function fallingFactorial(n: bigint, r: bigint): bigint {
  let result = 1n;
  for (let i = 0n; i < r; i++) result *= n - i;
  return result;
}
function choose(n: bigint, r: bigint): bigint {
  // No way to choose more than there are (C(2, 3) = 0: three from an empty set with repetition).
  if (r < 0n || r > n) return 0n;
  if (r > n - r) r = n - r;
  let result = 1n;
  for (let i = 1n; i <= r; i++) result = (result * (n - r + i)) / i;
  return result;
}
/** A BigInt as digits grouped in thousands (2,598,960), or as a rounded power of ten when it is very long. */
function bigText(x: bigint): string {
  const digits = x.toString();
  if (digits.length <= 60) return digits.replace(/\B(?=(\d{3})+$)/g, ',');
  // Twelve significant digits, rounded half up on the thirteenth (not cut off).
  let lead = BigInt(digits.slice(0, 12)) + (digits[12]! >= '5' ? 1n : 0n);
  let exponent = digits.length - 1;
  if (lead === 10n ** 12n) { lead = 10n ** 11n; exponent++; }
  const shown = lead.toString();
  return `${shown[0]}.${shown.slice(1)} × 10^${exponent} (${digits.length} digits)`;
}

export const permutationCombination: Engine = {
  id: 'stats-permutation-combination',
  params: {
    n: num('How many things there are to choose from.'),
    r: num('How many are chosen.'),
    repetition: { type: 'boolean', default: false, description: 'Allow the same thing to be chosen more than once (as with digits of a PIN).' },
  },
  run({ n, r, repetition }) {
    integer('n', n);
    integer('r', r);
    need(n >= 0 && r >= 0, '"n" and "r" must be 0 or more');
    need(n <= 1_000_000 && r <= 10_000, '"n" is limited to 1,000,000 and "r" to 10,000');
    if (!repetition) need(r <= n, `Without repetition you cannot choose ${r} from ${n}; "r" must be at most "n", or turn on repetition`);
    const N = BigInt(n), R = BigInt(r);
    const perms = repetition ? N ** R : fallingFactorial(N, R);
    const combs = repetition ? (n + r === 0 ? 1n : choose(N + R - 1n, R)) : choose(N, R);
    const lines = repetition
      ? [`permutations (order matters): n^r = ${n}^${r} = ${bigText(perms)}`, `combinations (order does not matter): C(n + r - 1, r) = C(${n + r - 1}, ${r}) = ${bigText(combs)}`]
      : [`permutations (order matters): nPr = n! / (n - r)! = ${n}! / ${n - r}! = ${bigText(perms)}`, `combinations (order does not matter): nCr = n! / (r! (n - r)!) = ${n}! / (${r}! × ${n - r}!) = ${bigText(combs)}`];
    lines.push(`chance of one particular combination: 1 in ${bigText(combs)}`);
    return {
      text: lines.join('\n'),
      data: { permutations: perms.toString(), combinations: combs.toString(), repetition, digits: { permutations: perms.toString().length, combinations: combs.toString().length } },
    };
  },
};

// ---------------------------------------------------------------- binomial

// Catherine Loader's saddle-point form of the binomial probability ("Fast and accurate computation
// of binomial probabilities", 2000; R's dbinom). Taking lnGamma(n + 1) - lnGamma(k + 1) - ...
// cancels huge logarithms and loses digits: at n = 1,000,000 only eight were right.

/** ln(n!) - ln(sqrt(2πn) (n/e)^n), the error of Stirling's formula. */
function stirlingError(n: number): number {
  if (n <= 15) {
    let lnFactorial = 0;
    for (let i = 2; i <= n; i++) lnFactorial += Math.log(i);
    return n === 0 ? 0 : lnFactorial - (n + 0.5) * Math.log(n) + n - 0.5 * Math.log(2 * Math.PI);
  }
  const nn = n * n;
  return (1 / 12 - (1 / 360 - (1 / 1260 - (1 / 1680 - 1 / 1188 / nn) / nn) / nn) / nn) / n;
}
/** x ln(x / np) + np - x, without cancellation when x is near np. */
function deviance(x: number, np: number): number {
  if (Math.abs(x - np) < 0.1 * (x + np)) {
    let v = (x - np) / (x + np);
    let total = (x - np) * v;
    let term = 2 * x * v;
    const v2 = v * v;
    for (let j = 1; j < 1000; j++) {
      term *= v2;
      const next = total + term / (2 * j + 1);
      if (next === total) return next;
      total = next;
    }
    return total;
  }
  return x * Math.log(x / np) + np - x;
}
function binomialPmf(k: number, n: number, p: number): number {
  if (p === 0) return k === 0 ? 1 : 0;
  if (p === 1) return k === n ? 1 : 0;
  if (k === 0) return Math.exp(n * Math.log1p(-p));
  if (k === n) return Math.exp(n * Math.log(p));
  const miss = 1 - p;
  const lc = stirlingError(n) - stirlingError(k) - stirlingError(n - k) - deviance(k, n * p) - deviance(n - k, n * miss);
  return Math.exp(lc) * Math.sqrt(n / (2 * Math.PI * k * (n - k)));
}
/** P(lo ≤ X ≤ hi), summed directly so small tails keep their digits. */
function binomialRange(lo: number, hi: number, n: number, p: number): number {
  lo = Math.max(lo, 0); hi = Math.min(hi, n);
  const terms: number[] = [];
  for (let k = lo; k <= hi; k++) terms.push(binomialPmf(k, n, p));
  return Math.min(1, sum(terms));
}

export const binomialProbability: Engine = {
  id: 'stats-binomial',
  params: {
    n: num('Number of trials, such as 10 coin tosses.'),
    p: num('Chance of success on one trial, from 0 to 1 (0.5 for a fair coin).'),
    k: num('Number of successes to ask about.'),
    kTo: optNum('Optional upper end: also give P(k ≤ X ≤ kTo).'),
  },
  run({ n, p, k, kTo }) {
    integer('n', n); integer('k', k);
    need(n >= 1 && n <= 1_000_000, '"n" must be a whole number from 1 to 1,000,000');
    need(p >= 0 && p <= 1, '"p" must be a probability from 0 to 1; write 30% as 0.3');
    need(k >= 0 && k <= n, '"k" must be from 0 to n');
    if (kTo !== undefined) { integer('kTo', kTo); need(kTo >= k && kTo <= n, '"kTo" must be from k to n'); }
    const record: Record<string, unknown> = {
      [`P(X = ${k})`]: clean(binomialPmf(k, n, p)),
      [`P(X < ${k})`]: clean(binomialRange(0, k - 1, n, p)),
      [`P(X ≤ ${k})`]: clean(binomialRange(0, k, n, p)),
      [`P(X > ${k})`]: clean(binomialRange(k + 1, n, n, p)),
      [`P(X ≥ ${k})`]: clean(binomialRange(k, n, n, p)),
    };
    if (kTo !== undefined) record[`P(${k} ≤ X ≤ ${kTo})`] = clean(binomialRange(k, kTo, n, p));
    record.mean = clean(n * p);
    record.variance = clean(n * p * (1 - p));
    record.standardDeviation = clean(Math.sqrt(n * p * (1 - p)));
    return out(record, { standardDeviation: 'standard deviation' });
  },
};

// ---------------------------------------------------------------- surveys

export const sampleSize: Engine = {
  id: 'stats-sample-size',
  params: {
    marginOfError: num('Margin of error you can accept, in percent (5 means ±5 percentage points).', 5),
    confidence: num('Confidence level in percent, usually 95 (or 90 or 99).', 95),
    proportion: num('Expected share answering one way, in percent; 50 is the safe choice when unknown.', 50),
    population: optNum('Population size, if it is small enough to matter; leave empty for a large or unknown population.'),
  },
  run({ marginOfError, confidence, proportion, population }) {
    const e = percentInput('marginOfError', marginOfError);
    const p = percentInput('proportion', proportion);
    const z = zCritical(confidence);
    const n0 = (z * z * p * (1 - p)) / (e * e);
    let n = n0;
    if (population !== undefined) {
      integer('population', population);
      need(population >= 1, '"population" must be 1 or more');
      n = n0 / (1 + (n0 - 1) / population);
    }
    return out({
      sampleSize: Math.ceil(n - 1e-9),
      exact: clean(n),
      infinitePopulation: Math.ceil(n0 - 1e-9),
      z: clean(z),
      formula: population === undefined ? 'n = z² p (1 - p) / e²' : 'n₀ = z² p (1 - p) / e², then n = n₀ / (1 + (n₀ - 1) / N)',
      warning: [fractionSlip('marginOfError', marginOfError), fractionSlip('proportion', proportion)].filter(Boolean).join(' ') || undefined,
    });
  },
};

export const marginOfError: Engine = {
  id: 'stats-margin-of-error',
  params: {
    sampleSize: num('How many people (or items) were sampled.'),
    confidence: num('Confidence level in percent, usually 95.', 95),
    proportion: num('Share that answered one way, in percent; 50 gives the widest (safest) margin.', 50),
    population: optNum('Population size, if the sample is a sizeable part of it; leave empty otherwise.'),
  },
  run({ sampleSize: n, confidence, proportion, population }) {
    integer('sampleSize', n);
    need(n >= 1, '"sampleSize" must be 1 or more');
    const p = percentInput('proportion', proportion);
    const z = zCritical(confidence);
    let e = z * Math.sqrt((p * (1 - p)) / n);
    if (population !== undefined) {
      integer('population', population);
      need(population >= n && population > 1, '"population" must be at least the sample size');
      e *= Math.sqrt((population - n) / (population - 1));
    }
    // A share cannot leave 0-100%, so the range is cut there; a small sample makes the normal approximation unreliable.
    const low = proportion - e * 100, high = proportion + e * 100;
    const small = Math.min(n * p, n * (1 - p)) < 10;
    return out({
      marginOfError: percent(e),
      range: `${clean(Math.max(0, low))}% to ${clean(Math.min(100, high))}%${low < 0 || high > 100 ? ' (cut at the 0% to 100% limits)' : ''}`,
      z: clean(z),
      standardError: clean(Math.sqrt((p * (1 - p)) / n)),
      formula: population === undefined ? 'e = z √(p (1 - p) / n)' : 'e = z √(p (1 - p) / n) × √((N - n) / (N - 1))',
      warning: [
        small ? `n × p or n × (1 - p) is below 10, so this normal-approximation margin is unreliable for so small a sample; the Wilson interval (confidence-interval with successes and n) holds up better.` : '',
        fractionSlip('proportion', proportion) ?? '',
      ].filter(Boolean).join(' ') || undefined,
    });
  },
};

// ---------------------------------------------------------------- confidence interval

export const confidenceInterval: Engine = {
  id: 'stats-confidence-interval',
  params: {
    data: { type: 'text', default: '', description: 'Optional raw numbers; the mean, standard deviation and count are worked out from them.' },
    mean: optNum('Sample mean (when no data is given).'),
    sd: optNum('Standard deviation (sample, or the known population value with method z).'),
    n: optNum('Sample size.'),
    successes: optNum('For a proportion: how many of the n were successes (leave mean and sd empty).'),
    confidence: num('Confidence level in percent.', 95),
    method: { type: 'enum', values: ['t', 'z'], default: 't', description: 't (the usual choice, with the sample standard deviation) or z (when the population standard deviation is known).' },
  },
  run({ data, mean: m, sd, n, successes, confidence, method }) {
    const c = level(confidence);
    if (successes !== undefined) {
      need(n !== undefined, 'Give "n", the sample size, with "successes"');
      integer('n', n!); integer('successes', successes);
      need(n! >= 1 && successes >= 0 && successes <= n!, '"successes" must be from 0 to n');
      const z = zCritical(confidence);
      const p = successes / n!;
      const se = Math.sqrt((p * (1 - p)) / n!);
      const denom = 1 + (z * z) / n!;
      const centre = (p + (z * z) / (2 * n!)) / denom;
      const half = (z / denom) * Math.sqrt((p * (1 - p)) / n! + (z * z) / (4 * n! * n!));
      // At p = 0 the centre equals the half-width, so the lower end is exactly 0 (and the upper exactly 1 at p = 1);
      // subtracting the two in floating point can leave a tiny residue such as 1e-17 instead.
      const low = successes === 0 ? 0 : Math.max(0, centre - half);
      const high = successes === n ? 1 : Math.min(1, centre + half);
      return out({
        proportion: clean(p),
        wilson: `${clean(low)} to ${clean(high)}`,
        wald: `${clean(Math.max(0, p - z * se))} to ${clean(Math.min(1, p + z * se))}`,
        marginOfError: clean(z * se),
        z: clean(z),
        note: 'Wilson is the better interval for small samples or proportions near 0 or 1; Wald is p ± z √(p (1 - p) / n).',
      });
    }
    let note: string | undefined;
    if (data.trim() !== '') {
      const values = parseNumbers(data);
      need(values.length >= 2, 'Give at least two numbers');
      const typed = ([['mean', m], ['sd', sd], ['n', n]] as const).filter(([, v]) => v !== undefined).map(([name]) => `"${name}"`);
      if (typed.length) note = `Worked out from the data; the ${typed.join(', ')} typed ${typed.length === 1 ? 'was' : 'were'} not used.`;
      m = mean(values); sd = sampleSd(values); n = values.length;
    }
    need(m !== undefined && sd !== undefined && n !== undefined, 'Give data, or "mean", "sd" and "n" (or "successes" and "n" for a proportion)');
    integer('n', n!);
    need(n! >= 2, '"n" must be 2 or more');
    need(sd! >= 0, '"sd" must be 0 or more');
    const critical = method === 'z' ? zCritical(confidence) : tQuantile(1 - (1 - c) / 2, n! - 1);
    const se = sd! / Math.sqrt(n!);
    const margin = critical * se;
    return out({
      interval: `${clean(m! - margin)} to ${clean(m! + margin)}`,
      lower: clean(m! - margin),
      upper: clean(m! + margin),
      mean: clean(m!),
      marginOfError: clean(margin),
      standardError: clean(se),
      [method === 'z' ? 'z' : 't']: clean(critical),
      degreesOfFreedom: method === 'z' ? undefined : n! - 1,
      n,
      note,
    });
  },
};

// ---------------------------------------------------------------- tests

const ALTERNATIVES = ['two-sided', 'greater', 'less'] as const;
function pFor(alternative: string, upper: number, lower: number): number {
  if (alternative === 'greater') return upper;
  if (alternative === 'less') return lower;
  return Math.min(1, 2 * Math.min(upper, lower));
}

export const tTest: Engine = {
  id: 'stats-t-test',
  params: {
    a: { type: 'text', required: true, description: 'The first sample: numbers separated by spaces, commas or new lines.' },
    b: { type: 'text', default: '', description: 'The second sample; leave empty for a one-sample test against "mu".' },
    type: { type: 'enum', values: ['welch', 'pooled', 'paired'], default: 'welch', description: 'welch (unequal variances, the safe default), pooled (Student\'s, equal variances) or paired (before and after on the same subjects).' },
    mu: num('The mean (or mean difference) under the null hypothesis.', 0),
    alternative: { type: 'enum', values: ALTERNATIVES, default: 'two-sided', description: 'two-sided, or greater / less for a one-tailed test (mean of a minus mean of b).' },
    confidence: num('Confidence level in percent, for the interval and the verdict.', 95),
  },
  run({ a, b, type, mu, alternative, confidence }) {
    const c = level(confidence);
    const xa = parseNumbers(a);
    const xb = b.trim() === '' ? [] : parseNumbers(b);
    let t: number, df: number, estimate: number, se: number, kind: string;
    const extra: Record<string, unknown> = {};
    if (xb.length === 0 || type === 'paired') {
      let values = xa;
      if (xb.length > 0) {
        need(xa.length === xb.length, `A paired test needs samples of the same length (a has ${xa.length}, b has ${xb.length})`);
        values = xa.map((x, i) => x - xb[i]!);
        kind = 'paired t-test';
      } else kind = 'one-sample t-test';
      need(values.length >= 2, 'Give at least two values');
      estimate = mean(values);
      const s = sampleSd(values);
      need(s > 0, 'Every value (or difference) is the same, so there is no spread to test against');
      se = s / Math.sqrt(values.length);
      df = values.length - 1;
      t = (estimate - mu) / se;
      Object.assign(extra, { n: values.length, sd: clean(s) });
    } else {
      need(xa.length >= 2 && xb.length >= 2, 'Each sample needs at least two values');
      const ma = mean(xa), mb = mean(xb), va = ss(xa) / (xa.length - 1), vb = ss(xb) / (xb.length - 1);
      estimate = ma - mb;
      if (type === 'pooled') {
        df = xa.length + xb.length - 2;
        const pooled = ((xa.length - 1) * va + (xb.length - 1) * vb) / df;
        se = Math.sqrt(pooled * (1 / xa.length + 1 / xb.length));
        kind = 'two-sample t-test (pooled variance)';
      } else {
        const ra = va / xa.length, rb = vb / xb.length;
        se = Math.sqrt(ra + rb);
        df = (ra + rb) ** 2 / (ra ** 2 / (xa.length - 1) + rb ** 2 / (xb.length - 1));
        kind = 'Welch two-sample t-test';
      }
      need(se > 0, 'Both samples have no spread, so there is nothing to test against');
      t = (estimate - mu) / se;
      const pooledSd = Math.sqrt(((xa.length - 1) * va + (xb.length - 1) * vb) / (xa.length + xb.length - 2));
      Object.assign(extra, { meanA: clean(ma), meanB: clean(mb), sdA: clean(Math.sqrt(va)), sdB: clean(Math.sqrt(vb)), nA: xa.length, nB: xb.length, cohensD: pooledSd > 0 ? clean(estimate / pooledSd) : undefined });
    }
    const p = pFor(alternative, tSf(t, df), tCdf(t, df));
    const crit = tQuantile(1 - (1 - c) / 2, df);
    return out({
      test: kind,
      t: clean(t),
      degreesOfFreedom: clean(df),
      p: clean(p),
      significant: `${p < 1 - c ? 'yes' : 'no'} at the ${clean((1 - c) * 100)}% level (${alternative})`,
      [kind === 'one-sample t-test' ? 'mean' : 'difference']: clean(estimate),
      [`${clean(confidence)}% interval${kind === 'one-sample t-test' ? ' for the mean' : ' for the difference'}`]: `${clean(estimate - crit * se)} to ${clean(estimate + crit * se)}`,
      standardError: clean(se),
      ...extra,
    });
  },
};

/** A table of counts: rows on lines, cells split by commas, tabs or spaces; a header row and label column are skipped. */
function readCounts(input: string): { rows: number[][]; rowLabels: string[]; colLabels: string[] } {
  const lines = input.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => line.split(line.includes('\t') ? /\t/ : line.includes(',') ? /\s*,\s*/ : /\s+/));
  need(lines.length > 0, 'Give a table of counts: one row per line, cells separated by commas, tabs or spaces');
  const isNum = (cell: string) => /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(cell.trim());
  let colLabels: string[] = [];
  if (lines[0]!.some((cell) => !isNum(cell)) && lines.length > 1) {
    colLabels = lines.shift()!;
  }
  const labelled = lines.every((row) => row.length > 1 && !isNum(row[0]!));
  const rowLabels = labelled ? lines.map((row) => row[0]!) : [];
  const rows = lines.map((row) => (labelled ? row.slice(1) : row).filter((cell) => cell !== '').map((cell) => parseNumber(cell, 'count')));
  if (colLabels.length > (rows[0]?.length ?? 0)) colLabels = colLabels.slice(colLabels.length - rows[0]!.length);
  const width = rows[0]!.length;
  need(rows.every((row) => row.length === width), 'Every row needs the same number of counts');
  need(rows.flat().every((x) => x >= 0), 'Counts cannot be negative');
  need(rows.flat().every((x) => Number.isInteger(x)), 'Counts must be whole numbers; the test needs how many fell in each cell, not percentages or averages');
  return { rows, rowLabels, colLabels };
}

export const chiSquare: Engine = {
  id: 'stats-chi-square',
  params: {
    table: { type: 'text', required: true, description: 'Observed counts. Several rows: a contingency table, tested for independence. One row: tested for goodness of fit against "expected". A header row and a label column are allowed.' },
    expected: { type: 'text', default: '', description: 'For one row only: expected counts or proportions (they are scaled to the observed total); empty means all equal.' },
    yates: { type: 'boolean', default: false, description: 'Apply Yates\' continuity correction (2 × 2 tables only).' },
  },
  run({ table, expected, yates }) {
    const { rows, rowLabels, colLabels } = readCounts(table);
    const single = rows.length === 1 || rows[0]!.length === 1;
    const observed = single ? rows.flat() : [];
    if (single) {
      need(observed.length >= 2, 'A goodness-of-fit test needs at least two categories');
      const total = sum(observed);
      need(total > 0, 'The counts add up to 0');
      // Proportions may be written as percentages ("50% 30% 20%"); they are scaled anyway.
      const weights = expected.trim() === '' ? observed.map(() => 1) : parseNumbers(expected.replace(/(\d)\s*%/g, '$1'));
      need(weights.length === observed.length, `"expected" has ${weights.length} values but there are ${observed.length} categories`);
      need(weights.every((w) => w > 0), 'Every expected value must be greater than 0');
      const wTotal = sum(weights);
      const exp = weights.map((w) => (w / wTotal) * total);
      const stat = sum(observed.map((o, i) => (o - exp[i]!) ** 2 / exp[i]!));
      const df = observed.length - 1;
      const p = chiSquareSf(stat, df);
      return out({
        test: 'chi-square goodness of fit',
        chiSquare: clean(stat),
        degreesOfFreedom: df,
        p: clean(p),
        significant: `${p < 0.05 ? 'yes' : 'no'} at the 5% level`,
        expected: exp.map(clean),
        warning: exp.some((e) => e < 5) ? 'Some expected counts are below 5, so the p-value is only approximate.' : undefined,
      });
    }
    const r = rows.length, c = rows[0]!.length;
    const rowSums = rows.map(sum);
    const colSums = rows[0]!.map((_, j) => sum(rows.map((row) => row[j]!)));
    const total = sum(rowSums);
    need(rowSums.every((s) => s > 0) && colSums.every((s) => s > 0), 'Every row and column needs at least one count');
    const exp = rows.map((_, i) => colSums.map((cs) => (rowSums[i]! * cs) / total));
    const useYates = yates && r === 2 && c === 2;
    need(!yates || useYates, 'Yates\' correction applies to 2 × 2 tables only');
    const stat = sum(rows.flatMap((row, i) => row.map((o, j) => {
      const e = exp[i]![j]!;
      const d = useYates ? Math.max(0, Math.abs(o - e) - 0.5) : o - e;
      return (d * d) / e;
    })));
    const df = (r - 1) * (c - 1);
    const p = chiSquareSf(stat, df);
    return expectedAsTable(out({
      test: `chi-square test of independence (${r} × ${c})${useYates ? ', Yates-corrected' : ''}`,
      chiSquare: clean(stat),
      degreesOfFreedom: df,
      p: clean(p),
      significant: `${p < 0.05 ? 'yes' : 'no'} at the 5% level`,
      cramersV: clean(Math.sqrt(stat / (total * (Math.min(r, c) - 1)))),
      expected: exp.map((row) => row.map(clean)),
      warning: exp.flat().some((e) => e < 5) ? 'Some expected counts are below 5, so the p-value is only approximate; consider Fisher\'s exact test.' : undefined,
    }), rowLabels, colLabels);
  },
};

/** The expected counts of a contingency table in the text as a table lined up under the row and column labels. */
function expectedAsTable(result: ToolResult, rowLabels: string[], colLabels: string[]): ToolResult {
  const exp = (result.data as { expected: number[][] }).expected;
  const heads = ['', ...exp[0]!.map((_, j) => colLabels[j] ?? `column ${j + 1}`)];
  const grid = [heads, ...exp.map((row, i) => [rowLabels[i] ?? `row ${i + 1}`, ...row.map(String)])];
  const widths = heads.map((_, j) => Math.max(...grid.map((row) => displayWidth(row[j]!))));
  const lines = grid.map((row) => `  ${row.map((cell, j) => (j === 0 ? cell + ' '.repeat(widths[j]! - displayWidth(cell)) : ' '.repeat(widths[j]! - displayWidth(cell)) + cell)).join('  ')}`.trimEnd());
  return { ...result, text: result.text.replace(/^expected: .*$/m, () => `expected:\n${lines.join('\n')}`) };
}

/** Two lists of the same length, or one list of "x, y" pairs on lines. */
function pairs(x: string, y: string): [number[], number[]] {
  if (y.trim() === '') {
    const lines = x.split(/\r?\n/).map((line, i) => ({ text: line.trim(), at: i + 1 })).filter((line) => line.text);
    let rows = lines.map((line) => ({ ...line, cells: line.text.split(/[\s,;]+/).filter(Boolean) }));
    // A first line with no number in it is a header, even one with digits in its names ("q1, q2").
    const isNumber = (field: string) => Number.isFinite(Number(field)) && /\d/.test(field);
    if (rows.length > 0 && !rows[0]!.cells.some(isNumber)) rows = rows.slice(1);
    need(rows.length > 0, 'Give x and y as two lists, or one "x, y" pair per line');
    // Name the first line that is not a pair, so a missing cell in a long paste can be found.
    const bad = rows.find((row) => row.cells.length !== 2);
    need(!bad, bad ? `Line ${bad.at} ("${bad.text.length > 40 ? `${bad.text.slice(0, 39)}…` : bad.text}") has ${bad.cells.length === 1 ? '1 value' : `${bad.cells.length} values`}; each line needs an x and a y` : '');
    return [rows.map((row) => parseNumber(row.cells[0]!, 'x value')), rows.map((row) => parseNumber(row.cells[1]!, 'y value'))];
  }
  const xs = parseNumbers(x), ys = parseNumbers(y);
  need(xs.length === ys.length, `x has ${xs.length} values but y has ${ys.length}; they must pair up`);
  return [xs, ys];
}

function pearson(xs: readonly number[], ys: readonly number[]): number {
  const mx = mean(xs), my = mean(ys);
  const sxy = sum(xs.map((x, i) => (x - mx) * (ys[i]! - my)));
  const sxx = ss(xs), syy = ss(ys);
  need(sxx > 0 && syy > 0, 'One of the lists has no spread (every value is the same), so the correlation is undefined');
  return Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)));
}

/** Ranks from 1, ties given their average rank. */
function ranks(values: readonly number[]): number[] {
  const order = values.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const result = new Array<number>(values.length);
  for (let i = 0; i < order.length;) {
    let j = i;
    while (j + 1 < order.length && order[j + 1]![0] === order[i]![0]) j++;
    for (let k = i; k <= j; k++) result[order[k]![1]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return result;
}

function strength(r: number): string {
  const a = Math.abs(r);
  const size = a < 0.1 ? 'negligible' : a < 0.3 ? 'weak' : a < 0.5 ? 'moderate' : 'strong';
  return r === 0 ? 'none' : `${size} ${r > 0 ? 'positive' : 'negative'}`;
}

export const correlation: Engine = {
  id: 'stats-correlation',
  params: {
    x: { type: 'text', required: true, description: 'The first column of numbers, or "x, y" pairs one per line (then leave y empty).' },
    y: { type: 'text', default: '', description: 'The second column, the same length as x.' },
  },
  run({ x, y }) {
    const [xs, ys] = pairs(x, y);
    need(xs.length >= 3, 'Give at least three pairs');
    const n = xs.length;
    const r = pearson(xs, ys);
    const rho = pearson(ranks(xs), ranks(ys));
    const t = Math.abs(r) === 1 ? Infinity : r * Math.sqrt((n - 2) / (1 - r * r));
    const p = Number.isFinite(t) ? 2 * tSf(Math.abs(t), n - 2) : 0;
    return out({
      pearsonR: clean(r),
      rSquared: clean(r * r),
      strength: `${strength(r)} (Cohen's rule of thumb)`,
      spearmanRho: clean(rho),
      t: Number.isFinite(t) ? clean(t) : undefined,
      p: clean(p),
      n,
    });
  },
};

const signed = (x: number) => (x < 0 ? `- ${clean(-x)}` : `+ ${clean(x)}`);

export const linearRegression: Engine = {
  id: 'stats-linear-regression',
  params: {
    x: { type: 'text', required: true, description: 'The x values, or "x, y" pairs one per line (then leave y empty).' },
    y: { type: 'text', default: '', description: 'The y values, the same length as x.' },
    predict: optNum('Optional x value to predict y for.'),
  },
  run({ x, y, predict }) {
    const [xs, ys] = pairs(x, y);
    need(xs.length >= 2, 'Give at least two points');
    const n = xs.length;
    const mx = mean(xs), my = mean(ys);
    const sxx = ss(xs);
    need(sxx > 0, 'Every x value is the same, so no line can be fitted');
    const sxy = sum(xs.map((v, i) => (v - mx) * (ys[i]! - my)));
    const slope = sxy / sxx;
    const intercept = my - slope * mx;
    const residuals = xs.map((v, i) => ys[i]! - (intercept + slope * v));
    const sse = sum(residuals.map((e) => e * e));
    const syy = ss(ys);
    const r2 = syy === 0 ? 1 : 1 - sse / syy;
    const record: Record<string, unknown> = {
      equation: `y = ${clean(slope)}x ${signed(intercept)}`,
      slope: clean(slope),
      intercept: clean(intercept),
      rSquared: clean(r2),
      r: clean(Math.sign(slope) * Math.sqrt(Math.max(0, r2))),
      n,
    };
    if (n > 2) {
      const s = Math.sqrt(sse / (n - 2));
      const seSlope = s / Math.sqrt(sxx);
      const seIntercept = s * Math.sqrt(1 / n + (mx * mx) / sxx);
      record.standardErrorSlope = clean(seSlope);
      record.standardErrorIntercept = clean(seIntercept);
      record.residualStandardError = clean(s);
      if (seSlope > 0) {
        const t = slope / seSlope;
        record.tSlope = clean(t);
        record.pSlope = clean(2 * tSf(Math.abs(t), n - 2));
      }
    }
    if (predict !== undefined) record[`y at x = ${predict}`] = clean(intercept + slope * predict);
    return out(record);
  },
};

export const pValue: Engine = {
  id: 'stats-p-value',
  params: {
    statistic: num('The test statistic: a z-score, t value, chi-square value or F ratio.'),
    distribution: { type: 'enum', values: ['z', 't', 'chi-square', 'f'], default: 'z', description: 'Which distribution the statistic follows.' },
    df: optNum('Degrees of freedom (t and chi-square), or the numerator degrees of freedom (F).'),
    df2: optNum('Denominator degrees of freedom (F only).'),
    tail: { type: 'enum', values: ['two-tailed', 'right', 'left'], default: 'two-tailed', description: 'two-tailed, right (P of a value at least this large) or left. Chi-square and F tests are right-tailed, so for them two-tailed gives the right tail.' },
  },
  run({ statistic: x, distribution, df, df2, tail: asked }) {
    // A chi-square or F test only looks at large values; doubling a tail of these skewed distributions means nothing.
    const oneSided = distribution === 'chi-square' || distribution === 'f';
    const tail = oneSided && asked === 'two-tailed' ? 'right' : asked;
    let upper: number, lower: number;
    if (distribution === 'z') {
      upper = normalSf(x); lower = normalCdf(x);
    } else {
      need(df !== undefined && df > 0, `"df" (degrees of freedom) is needed for the ${distribution} distribution and must be greater than 0`);
      if (distribution === 't') { upper = tSf(x, df!); lower = tCdf(x, df!); }
      else if (distribution === 'chi-square') {
        need(x >= 0, 'A chi-square value cannot be negative');
        upper = chiSquareSf(x, df!); lower = 1 - upper;
      } else {
        need(df2 !== undefined && df2 > 0, '"df2" (denominator degrees of freedom) is needed for F');
        need(x >= 0, 'An F ratio cannot be negative');
        upper = fSf(x, df!, df2!); lower = 1 - upper;
      }
    }
    const p = tail === 'right' ? upper : tail === 'left' ? lower : Math.min(1, 2 * Math.min(upper, lower));
    const notes = [
      tail !== asked ? `${distribution === 'f' ? 'F' : 'Chi-square'} tests are right-tailed, so this is the right-tail p (a two-tailed p does not apply).` : '',
      p === 0 ? 'p is smaller than about 1e-300, too small for a double to hold; it is not exactly 0.' : '',
    ].filter(Boolean);
    return out({
      p: clean(p),
      tail,
      significantAt5: p < 0.05 ? 'yes' : 'no',
      significantAt1: p < 0.01 ? 'yes' : 'no',
      note: notes.length ? notes.join(' ') : undefined,
    });
  },
};

export const anova: Engine = {
  id: 'stats-anova',
  params: {
    groups: { type: 'text', required: true, description: 'One group per line, its numbers separated by commas or spaces; a line may start with a label and a colon ("Diet A: 4, 5, 6"), or be a row pasted from a spreadsheet with the label in its first cell.' },
  },
  run({ groups }) {
    const isNumber = (cell: string) => /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(cell.trim());
    const parsed = (groups as string).split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line, i) => {
      const colon = line.indexOf(':');
      if (colon >= 0) return { label: line.slice(0, colon).trim(), values: parseNumbers(line.slice(colon + 1)) };
      // A spreadsheet row: tab-separated cells, the first one a label.
      const cells = line.split('\t');
      if (cells.length > 1 && !isNumber(cells[0]!)) return { label: cells[0]!.trim(), values: parseNumbers(cells.slice(1).join('\t')) };
      const first = line.split(/[\s,;]+/)[0]!;
      need(isNumber(first), `Line ${i + 1} starts with "${first.slice(0, 30)}", not a number; start a line with a label and a colon, as in "Diet A: 4, 5, 6"`);
      return { label: `group ${i + 1}`, values: parseNumbers(line) };
    });
    need(parsed.length >= 2, 'Give at least two groups, one per line');
    need(parsed.every((g) => g.values.length >= 1), 'Every group needs at least one value');
    const all = parsed.flatMap((g) => g.values);
    const N = all.length, k = parsed.length;
    need(N > k, 'There must be more values than groups');
    const grand = mean(all);
    const ssBetween = sum(parsed.map((g) => g.values.length * (mean(g.values) - grand) ** 2));
    const ssWithin = sum(parsed.map((g) => ss(g.values)));
    const dfB = k - 1, dfW = N - k;
    const msB = ssBetween / dfB, msW = ssWithin / dfW;
    need(msW > 0, 'There is no spread inside the groups, so F is undefined');
    const F = msB / msW;
    const p = fSf(F, dfB, dfW);
    return out({
      F: clean(F),
      p: clean(p),
      significant: `${p < 0.05 ? 'yes' : 'no'} at the 5% level`,
      between: `SS ${clean(ssBetween)}, df ${dfB}, MS ${clean(msB)}`,
      within: `SS ${clean(ssWithin)}, df ${dfW}, MS ${clean(msW)}`,
      total: `SS ${clean(ssBetween + ssWithin)}, df ${N - 1}`,
      etaSquared: clean(ssBetween / (ssBetween + ssWithin)),
      means: parsed.map((g) => `${g.label} ${clean(mean(g.values))} (n ${g.values.length})`),
    });
  },
};

// ---------------------------------------------------------------- expected value

/** The square root of a positive number written "1.5e+600", in the same form. */
function sqrtScientific(text: string): number | string {
  const [m, e] = text.split('e').map(Number) as [number, number];
  const [mantissa, exponent] = e % 2 === 0 ? [m, e] : [m * 10, e - 1];
  const root = Number(Math.sqrt(mantissa).toPrecision(12));
  const half = exponent / 2;
  return Math.abs(half) < 300 ? Number(`${root}e${half}`) : `${root}e${half < 0 ? '-' : '+'}${Math.abs(half)}`;
}

/** A probability as 0.25, 25% or 1/4, exactly. */
function readProbability(text: string): Q {
  const t = text.trim();
  const pct = /^(.*)%$/.exec(t);
  const frac = /^([^/]+)\/([^/]+)$/.exec(t);
  let value: Q | null = null;
  if (pct) { const v = qParse(pct[1]!); value = v && qDiv(v, q(100n)); }
  else if (frac) { const a = qParse(frac[1]!), b = qParse(frac[2]!); value = a && b && b.n !== 0n ? qDiv(a, b) : null; }
  else value = qParse(t);
  need(value, `"${text}" is not a probability; write 0.25, 25% or 1/4`);
  need(value!.n >= 0n && value!.n <= value!.d, `The probability ${text} is not between 0 and 1`);
  return value!;
}

export const expectedValue: Engine = {
  id: 'stats-expected-value',
  params: {
    outcomes: { type: 'text', required: true, description: 'One outcome per line: its value (a payoff or loss), then its probability as 0.25, 25% or 1/4. One line may leave the probability out to take whatever is left.' },
  },
  run({ outcomes }) {
    const lines = (outcomes as string).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    need(lines.length >= 1, 'Give at least one outcome: a value and its probability');
    const items = lines.map((line) => {
      // Value and probability are split by spaces, semicolons or commas, but a comma between thousands
      // groups stays in the number: "£1,000 1%" is 1000 with 1%, "35,1/38" is 35 with 1/38.
      const parts = line.split(/[\s;]+/).filter(Boolean)
        .flatMap((part) => (/^[+-]?[$£€¥₹]?[+-]?[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?,?$/.test(part) ? [part.replace(/,$/, '')] : part.split(',')))
        .filter(Boolean);
      need(parts.length <= 2, `"${line}" should be a value and a probability, such as "35, 1/38" or "£1,000 1%"${/\d,\d/.test(line) ? '; a comma inside a number must separate groups of three digits, as in 1,000' : ''}`);
      // A currency sign may lead, after a minus sign for a loss: $10, -$5, £-3.
      const value = readQ(parts[0]!.replace(/^([+-]?)[$£€¥₹]/, '$1'), parts[0]!);
      return { value, probability: parts[1] === undefined ? null : readProbability(parts[1]) };
    });
    const missing = items.filter((item) => item.probability === null);
    need(missing.length <= 1, 'Only one outcome may leave its probability out');
    let known = ZERO;
    for (const item of items) if (item.probability) known = qAdd(known, item.probability);
    if (missing.length === 1) {
      need(known.n <= known.d, `The probabilities given already add up to more than 1 (${qText(known)})`);
      missing[0]!.probability = qSub(ONE, known);
    } else {
      need(known.n === known.d, `The probabilities add up to ${qText(known)} (${qNumber(known)}), not 1`);
    }
    let ev = ZERO;
    for (const item of items) ev = qAdd(ev, qMul(item.value, item.probability!));
    let variance = ZERO;
    for (const item of items) { const d = qSub(item.value, ev); variance = qAdd(variance, qMul(qMul(d, d), item.probability!)); }
    // Beyond a double's range the decimals are scientific text worked out from the exact values.
    const evNumber = qApprox(ev);
    const varianceNumber = qApprox(variance);
    return out({
      expectedValue: qText(ev) === String(evNumber) ? evNumber : `${qText(ev)} ≈ ${evNumber}`,
      verdict: ev.n > 0n ? 'favourable: on average you gain this much per play' : ev.n < 0n ? 'unfavourable: on average you lose this much per play' : 'fair: on average you break even',
      variance: varianceNumber,
      standardDeviation: typeof varianceNumber === 'number' ? clean(Math.sqrt(varianceNumber)) : sqrtScientific(varianceNumber),
      outcomes: items.map((item) => `${qText(item.value)} × ${qText(item.probability!)} = ${qText(qMul(item.value, item.probability!))}`),
    }, { expectedValue: 'expected value', standardDeviation: 'standard deviation' });
  },
};

// ---------------------------------------------------------------- A/B test

export const abTest: Engine = {
  id: 'stats-ab-test',
  params: {
    visitorsA: num('Visitors (or trials) in A, the control.'),
    conversionsA: num('Conversions in A.'),
    visitorsB: num('Visitors in B, the variant.'),
    conversionsB: num('Conversions in B.'),
    confidence: num('Confidence level in percent.', 95),
    alternative: { type: 'enum', values: ALTERNATIVES, default: 'two-sided', description: 'two-sided (did B differ?), greater (did B do better?) or less.' },
  },
  run({ visitorsA: nA, conversionsA: cA, visitorsB: nB, conversionsB: cB, confidence, alternative }) {
    for (const [name, v] of [['visitorsA', nA], ['conversionsA', cA], ['visitorsB', nB], ['conversionsB', cB]] as const) integer(name, v);
    need(nA > 0 && nB > 0, 'Each group needs at least one visitor');
    need(cA >= 0 && cA <= nA && cB >= 0 && cB <= nB, 'Conversions must be from 0 to the number of visitors');
    const c = level(confidence);
    const pA = cA / nA, pB = cB / nB;
    const pooled = (cA + cB) / (nA + nB);
    const sePooled = Math.sqrt(pooled * (1 - pooled) * (1 / nA + 1 / nB));
    need(sePooled > 0, 'Both groups converted at 0% or at 100%, so there is nothing to compare');
    const z = (pB - pA) / sePooled;
    const p = pFor(alternative, normalSf(z), normalCdf(z));
    const se = Math.sqrt((pA * (1 - pA)) / nA + (pB * (1 - pB)) / nB);
    const zc = normalQuantile(1 - (1 - c) / 2);
    const diff = pB - pA;
    // The z-test needs about 5 expected conversions and non-conversions in each group; below that, use Fisher's exact test.
    const small = Math.min(nA, nB) * Math.min(pooled, 1 - pooled) < 5;
    const exact = small ? fisherExact(cA, nA, cB, nB, alternative) : undefined;
    const smallNote = 'Some expected counts are below 5, so the z-test p-value is only approximate';
    return out({
      rateA: percent(pA),
      rateB: percent(pB),
      uplift: pA > 0 ? `${clean((diff / pA) * 100)}% relative` : undefined,
      difference: `${clean(diff * 100)} percentage point${Math.abs(clean(diff * 100)) === 1 ? '' : 's'}`,
      [`${clean(confidence)}% interval`]: `${clean((diff - zc * se) * 100)} to ${clean((diff + zc * se) * 100)} percentage points`,
      z: clean(z),
      p: clean(p),
      significant: p < 1 - c ? `yes: B ${diff > 0 ? 'beat' : 'did worse than'} A at ${clean(confidence)}% confidence` : `no: not significant at ${clean(confidence)}% confidence`,
      test: `two-proportion z-test, ${alternative}`,
      fisherExactP: exact === undefined ? undefined : clean(exact),
      warning: !small ? undefined : exact === undefined ? `${smallNote}; use Fisher's exact test.` : `${smallNote}; Fisher's exact test gives p ${clean(Number(exact.toPrecision(4)))}, ${exact < 1 - c ? 'also' : 'not'} significant at ${clean(confidence)}% confidence.`,
    });
  },
};

/**
 * Fisher's exact test on the 2 × 2 table of conversions: the hypergeometric chance of A's count given the totals.
 * greater asks whether B converts better (A's count is low); two-sided adds every table no more likely than the one seen.
 */
function fisherExact(cA: number, nA: number, cB: number, nB: number, alternative: string): number | undefined {
  const k = cA + cB, total = nA + nB;
  const lnChoose = (n: number, r: number) => lnGamma(n + 1) - lnGamma(r + 1) - lnGamma(n - r + 1);
  const lnAll = lnChoose(total, k);
  const prob = (a: number) => Math.exp(lnChoose(nA, a) + lnChoose(nB, k - a) - lnAll);
  const lo = Math.max(0, k - nB), hi = Math.min(k, nA);
  if (hi - lo > 1e6) return undefined; // Too many tables to add up quickly; the warning then names no exact p.
  const seen = prob(cA);
  let p = 0;
  for (let a = lo; a <= hi; a++) {
    const pa = prob(a);
    if (alternative === 'greater' ? a <= cA : alternative === 'less' ? a >= cA : pa <= seen * (1 + 1e-7)) p += pa;
  }
  return Math.min(1, p);
}
