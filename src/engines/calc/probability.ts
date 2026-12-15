// Probability for school and work: z-scores, the normal distribution (both ways, with
// a shaded picture), and the rules for two events. The normal curve uses a series and
// a continued fraction good to about 15 digits, so tail probabilities keep their digits.
import { ToolError, type Engine } from '../../registry.ts';
import { clean, need, optNum } from './util.ts';
import { ONE, q, qAdd, qDiv, qMul, qNumber, qSub, qText, type Q } from './exact.ts';
import { qDecimal, qPow, qShow, readOptQ } from './exact-expr.ts';
import { withSteps } from './numeric.ts';

const SQRT2PI = Math.sqrt(2 * Math.PI);
const pdf = (z: number) => Math.exp(-0.5 * z * z) / SQRT2PI;

/** P(Z > z) for z ≥ 0: the Taylor series near 0, a continued fraction in the tail. */
function upperTail(z: number): number {
  if (z < 2.5) {
    // Φ(z) - 1/2 = φ(z) Σ z^(2n+1) / (1·3·5···(2n+1))
    let term = z, sum = z;
    for (let n = 1; n < 500 && Math.abs(term) > 1e-18 * Math.abs(sum); n++) {
      term *= (z * z) / (2 * n + 1);
      sum += term;
    }
    return 0.5 - pdf(z) * sum;
  }
  if (z > 40) return 0;
  // Q(z) = φ(z) / (z + 1/(z + 2/(z + 3/(z + ...)))) by the modified Lentz method.
  const tiny = 1e-300;
  let f = z, C = z, D = 0;
  for (let n = 1; n < 5000; n++) {
    D = z + n * D;
    D = Math.abs(D) < tiny ? tiny : D;
    C = z + n / C;
    C = Math.abs(C) < tiny ? tiny : C;
    D = 1 / D;
    const delta = C * D;
    f *= delta;
    if (Math.abs(delta - 1) < 1e-16) break;
  }
  return pdf(z) / f;
}

/** Φ(z) = P(Z < z) for the standard normal. */
export function normalCdf(z: number): number {
  if (Number.isNaN(z)) return NaN;
  return z >= 0 ? 1 - upperTail(z) : upperTail(-z);
}

/** P(Z > z), accurate in the far right tail. */
export const normalSf = (z: number): number => (z >= 0 ? upperTail(z) : 1 - upperTail(-z));

/** The z with Φ(z) = p: Acklam's rational approximation, then Halley steps against normalCdf. */
export function normalQuantile(p: number): number {
  need(p > 0 && p < 1, 'A probability for the inverse must be between 0 and 1, not including them');
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const low = 0.02425;
  let x: number;
  if (p < low) {
    const r = Math.sqrt(-2 * Math.log(p));
    x = (((((c[0]! * r + c[1]!) * r + c[2]!) * r + c[3]!) * r + c[4]!) * r + c[5]!) / ((((d[0]! * r + d[1]!) * r + d[2]!) * r + d[3]!) * r + 1);
  } else if (p <= 1 - low) {
    const r = p - 0.5, s = r * r;
    x = ((((((a[0]! * s + a[1]!) * s + a[2]!) * s + a[3]!) * s + a[4]!) * s + a[5]!) * r) / (((((b[0]! * s + b[1]!) * s + b[2]!) * s + b[3]!) * s + b[4]!) * s + 1);
  } else {
    const r = Math.sqrt(-2 * Math.log(1 - p));
    x = -(((((c[0]! * r + c[1]!) * r + c[2]!) * r + c[3]!) * r + c[4]!) * r + c[5]!) / ((((d[0]! * r + d[1]!) * r + d[2]!) * r + d[3]!) * r + 1);
  }
  for (let i = 0; i < 3; i++) {
    // Work in the smaller tail, so the error stays relative.
    const e = p < 0.5 ? normalCdf(x) - p : (1 - p) - normalSf(x);
    const u = e / pdf(x);
    x -= u / (1 + (x * u) / 2);
  }
  return x;
}

const pct = (p: number) => `${clean(p * 100)}%`;
/** A number in brackets when negative, for writing sums. */
const b = (x: number) => (x < 0 ? `(${x})` : String(x));

export const zScore: Engine = {
  id: 'calc-z-score',
  formula: [
    {
      title: 'From a value to its z-score',
      lines: ['z = (x − μ) ÷ σ'],
      where: { z: 'the z-score: how many standard deviations the value is above the mean (below it, when negative)', x: 'the value', μ: 'the mean', σ: 'the standard deviation' },
      assumes: ['The shares below, above and between come from the normal distribution, so they hold for values spread that way.'],
      inputs: { x: 'x', μ: 'mean', σ: 'sd' },
      results: { z: 'z' },
      cases: [{ x: 85, mean: 70, sd: 10 }, { x: 61.5, mean: 68, sd: 4 }],
      covers: (args) => args.x !== undefined,
    },
    {
      title: 'From a z-score back to its value',
      lines: ['x = μ + z × σ'],
      where: { x: 'the value', z: 'the z-score', μ: 'the mean', σ: 'the standard deviation' },
      inputs: { z: 'z', μ: 'mean', σ: 'sd' },
      results: { x: 'x' },
      cases: [{ z: 1.5, mean: 70, sd: 10 }, { z: -0.8, mean: 100, sd: 15 }],
      covers: (args) => args.z !== undefined,
    },
  ],
  params: {
    x: optNum('The value to standardise; leave empty to turn z back into a value.'),
    mean: { type: 'number', default: 0, description: 'The mean μ of the population (or sample).' },
    sd: { type: 'number', default: 1, description: 'The standard deviation σ; greater than 0.' },
    z: optNum('A z-score, to find the value it stands for (when x is empty).'),
  },
  run({ x, mean, sd, z: zGiven }) {
    need(sd > 0, '"sd" must be greater than 0');
    need(x !== undefined || zGiven !== undefined, 'Give either x (to find its z-score) or z (to find the value it stands for); neither was given');
    need(x === undefined || zGiven === undefined, 'Give either x (to find its z-score) or z (to find its value), not both');
    const steps: string[] = [];
    let z: number;
    let value: number;
    let zText: string | undefined;
    if (x !== undefined) {
      value = x;
      z = (x - mean) / sd;
      // x - μ can pass the largest double even when z does not (x = 1e308, μ = -1e308, σ = 10).
      if (!Number.isFinite(z)) z = x / sd - mean / sd;
      if (!Number.isFinite(z)) {
        // z itself is past 1.8e308 (x = 1e308, μ = -1e308, σ = 1): halve, then double in the text.
        const half = x / (2 * sd) - mean / (2 * sd);
        const [m, e] = half.toExponential(11).split('e');
        let mantissa = Number(m) * 2, exponent = Number(e);
        if (Math.abs(mantissa) >= 10) { mantissa /= 10; exponent++; }
        zText = `${clean(mantissa)}e+${exponent}`;
        z = Math.sign(half) * Number.MAX_VALUE;
      }
      steps.push(`z = (x - μ) / σ = (${x} - ${b(mean)}) / ${sd} = ${zText ?? clean(z)}`);
    } else {
      z = zGiven!;
      value = mean + z * sd;
      need(Number.isFinite(value), 'x = μ + zσ is beyond the largest number this can hold (about 1.8e308); check z, the mean and the standard deviation');
      steps.push(`x = μ + zσ = ${mean} + ${b(zGiven!)} × ${sd} = ${clean(value)}`);
    }
    const below = normalCdf(z);
    const above = normalSf(z);
    const within = 1 - 2 * normalSf(Math.abs(z));
    const zShown = zText ?? String(clean(z));
    const zAbs = zText ? zText.replace(/^-/, '') : String(clean(Math.abs(z)));
    const side = z === 0 ? 'at the mean' : `${zAbs} standard deviation${Math.abs(z) === 1 ? '' : 's'} ${z > 0 ? 'above' : 'below'} the mean`;
    steps.push(`P(Z < ${zShown}) from the standard normal distribution = ${clean(below)}`);
    return {
      text: withSteps([
        `z = ${zShown} (${side})`,
        `x = ${clean(value)}`,
        `P(X < x) = ${clean(below)} (percentile ${clean(below * 100)})`,
        `P(X > x) = ${clean(above)}`,
        `P(|Z| < ${zAbs}) = ${clean(within)} (within that many standard deviations either side)`,
      ].join('\n'), steps),
      data: { z: zText ?? clean(z), x: clean(value), below: clean(below), above: clean(above), within: clean(within), percentile: clean(below * 100), steps },
    };
  },
};

/** The bell curve with the region of interest shaded, as an SVG document. */
function bellSvg(mean: number, sd: number, from: number, to: number, label: string): string {
  const W = 480, H = 220, P = 30;
  const lo = -4, hi = 4;
  const px = (z: number) => Math.round((P + ((z - lo) / (hi - lo)) * (W - 2 * P)) * 10) / 10;
  const top = pdf(0);
  const py = (y: number) => Math.round((H - P - (y / top) * (H - 2 * P - 10)) * 10) / 10;
  const curve = (a: number, b: number) => {
    const pts: string[] = [];
    const n = Math.max(2, Math.round((b - a) * 40));
    for (let i = 0; i <= n; i++) { const z = a + ((b - a) * i) / n; pts.push(`${px(z)} ${py(pdf(z))}`); }
    return pts;
  };
  const a = Math.max(lo, Math.min(hi, from)), b = Math.max(lo, Math.min(hi, to));
  const shade = b > a ? `<path d="M${px(a)} ${py(0)} L${curve(a, b).join(' L')} L${px(b)} ${py(0)} Z" fill="#93b4f5"/>` : '';
  // Where μ ± zσ passes the largest double, the tick says so in symbols instead of "Infinity".
  const tick = (z: number) => (Number.isFinite(mean + z * sd) ? String(clean(mean + z * sd)) : `μ${z < 0 ? '−' : '+'}${Math.abs(z)}σ`);
  const ticks = [-3, -2, -1, 0, 1, 2, 3].map((z) => `<line x1="${px(z)}" y1="${py(0)}" x2="${px(z)}" y2="${py(0) + 4}" stroke="#555"/><text x="${px(z)}" y="${py(0) + 16}" text-anchor="middle">${tick(z)}</text>`).join('');
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="sans-serif" font-size="11"><title>${esc(label)}</title><rect width="${W}" height="${H}" fill="#fff"/>${shade}<path d="M${curve(lo, hi).join(' L')}" fill="none" stroke="#1a56db" stroke-width="2"/><line x1="${P}" y1="${py(0)}" x2="${W - P}" y2="${py(0)}" stroke="#555"/>${ticks}<text x="${W / 2}" y="16" text-anchor="middle" font-size="13">${esc(label)}</text></svg>`;
}

export const normalDistribution: Engine = {
  id: 'calc-normal-distribution',
  formula: {
    title: 'From a probability back to a value',
    lines: ['x = μ + z × σ'],
    where: {
      x: 'the value with the given share of the distribution below it', μ: 'the mean', σ: 'the standard deviation',
      z: 'the z-score with that share of the standard normal distribution below it, which the result names',
    },
    assumes: ['Going the other way, a bound is first turned into a z-score, z = (x − μ) ÷ σ, and the share below it is read from the standard normal distribution.'],
    inputs: { μ: 'mean', σ: 'sd', z: 'data:z' },
    results: { x: 'x' },
    cases: [{ mean: 100, sd: 15, probability: 0.95 }, { mean: 70, sd: 8, probability: 0.25 }, { probability: 0.8 }],
    covers: (args) => args.probability !== undefined,
  },
  params: {
    mean: { type: 'number', default: 0, description: 'The mean μ.' },
    sd: { type: 'number', default: 1, description: 'The standard deviation σ; greater than 0.' },
    lower: optNum('Lower bound a: with no upper bound, gives P(X > a).'),
    upper: optNum('Upper bound b: with no lower bound, gives P(X < b); with both, P(a < X < b).'),
    probability: optNum('A probability p between 0 and 1, to find x with P(X < x) = p instead (the inverse).'),
  },
  run({ mean, sd, lower, upper, probability }) {
    need(sd > 0, '"sd" must be greater than 0');
    const steps: string[] = [];
    const z = (x: number) => (x - mean) / sd;
    if (probability !== undefined) {
      need(lower === undefined && upper === undefined, 'Give a probability on its own to find x, or bounds to find a probability');
      const zp = normalQuantile(probability);
      const x = mean + zp * sd;
      const half = normalQuantile(0.5 + probability / 2);
      need(Number.isFinite(x) && Number.isFinite(mean - half * sd) && Number.isFinite(mean + half * sd), 'x works out beyond the largest number (about 1.8e308); use a smaller mean or standard deviation');
      steps.push(`z with Φ(z) = ${probability}: ${clean(zp)}`, `x = μ + zσ = ${mean} + ${b(clean(zp))} × ${sd} = ${clean(x)}`);
      return {
        text: withSteps([
          `x = ${clean(x)} (P(X < x) = ${probability})`,
          `z = ${clean(zp)}`,
          `P(X > ${clean(x)}) = ${clean(1 - probability)}`,
          `central ${pct(probability)} of values: ${clean(mean - half * sd)} to ${clean(mean + half * sd)}`,
        ].join('\n'), steps),
        data: { x: clean(x), z: clean(zp), centralInterval: [clean(mean - half * sd), clean(mean + half * sd)], svg: bellSvg(mean, sd, -Infinity, zp, `P(X < ${clean(x)}) = ${probability}`), steps },
      };
    }
    need(lower !== undefined || upper !== undefined, 'Give a lower bound, an upper bound, both, or a probability');
    let p: number;
    let label: string;
    let from = -Infinity, to = Infinity;
    if (lower !== undefined && upper !== undefined) {
      need(upper > lower, '"upper" must be greater than "lower"');
      const za = z(lower), zb = z(upper);
      steps.push(`z for a: (${lower} - ${b(mean)}) / ${sd} = ${clean(za)}`, `z for b: (${upper} - ${b(mean)}) / ${sd} = ${clean(zb)}`);
      // Subtract the smaller tails, so a narrow interval far out keeps its digits.
      p = za >= 0 ? normalSf(za) - normalSf(zb) : zb <= 0 ? normalCdf(zb) - normalCdf(za) : 1 - normalCdf(za) - normalSf(zb);
      steps.push(`P(a < X < b) = Φ(${clean(zb)}) - Φ(${clean(za)}) = ${clean(p)}`);
      label = `P(${lower} < X < ${upper}) = ${clean(p)}`;
      [from, to] = [za, zb];
    } else if (upper !== undefined) {
      const zb = z(upper);
      p = normalCdf(zb);
      steps.push(`z = (${upper} - ${b(mean)}) / ${sd} = ${clean(zb)}`, `P(X < ${upper}) = Φ(${clean(zb)}) = ${clean(p)}`);
      label = `P(X < ${upper}) = ${clean(p)}`;
      to = zb;
    } else {
      const za = z(lower!);
      p = normalSf(za);
      steps.push(`z = (${lower} - ${b(mean)}) / ${sd} = ${clean(za)}`, `P(X > ${lower}) = 1 - Φ(${clean(za)}) = ${clean(p)}`);
      label = `P(X > ${lower}) = ${clean(p)}`;
      from = za;
    }
    return {
      text: withSteps(`${label}\nas a percentage: ${pct(p)}\ncomplement: ${clean(1 - p)}`, steps),
      data: { probability: clean(p), percent: clean(p * 100), complement: clean(1 - p), svg: bellSvg(mean, sd, from, to, label), steps },
    };
  },
};

// ----- two events -----

function probability(text: unknown, name: string): Q | undefined {
  const value = readOptQ(text, name);
  if (value === undefined) return undefined;
  need(value.n >= 0n && value.n <= value.d, `"${name}" must be a probability from 0 to 1 (or 0% to 100%)`);
  return value;
}

/** e^ln as a decimal, or as m × 10^e when it is too small for a double (1e-17609). */
function fromLn(ln: number): string {
  if (ln === -Infinity) return '0';
  if (ln > -700) return String(clean(Math.exp(ln)));
  const log10 = ln / Math.LN10;
  let exponent = Math.floor(log10);
  let mantissa = Number((10 ** (log10 - exponent)).toPrecision(12));
  if (mantissa >= 10) { mantissa /= 10; exponent++; }
  return `${mantissa} × 10^${exponent}`;
}

/** "1/6 ≈ 0.166666666667 (16.6666666667%)" */
const show = (p: Q) => {
  const decimal = qShow(p);
  const exact = p.d === 1n || qText(p) === decimal ? decimal : `${qText(p)} ${qDecimal(p, 15).exact ? '=' : '≈'} ${decimal}`;
  return `${exact} (${clean(qNumber(p) * 100)}%)`;
};

export const probabilityCalculator: Engine = {
  id: 'calc-probability',
  formula: [
    {
      title: 'Independent events',
      when: { relation: 'independent' },
      lines: ['both = A × B', 'either = A + B − both', 'neither = 1 − either'],
      where: { both: 'the chance that A and B both happen', either: 'the chance that A or B happens, or both', neither: 'the chance that neither happens', A: 'the chance of A, from 0 to 1', B: 'the chance of B, from 0 to 1' },
      assumes: ['Whether one of the events happens does not change the chance of the other.'],
      inputs: { A: 'pA', B: 'pB' },
      results: { both: 'both.value', either: 'either.value', neither: 'neither.value' },
      cases: [{ pA: '0.3', pB: '0.5' }, { pA: '0.125', pB: '0.72' }],
      covers: (args) => args.pB !== '',
    },
    {
      title: 'Mutually exclusive events',
      when: { relation: 'mutually-exclusive' },
      lines: ['either = A + B', 'neither = 1 − either'],
      where: { either: 'the chance that A or B happens', neither: 'the chance that neither happens', A: 'the chance of A, from 0 to 1', B: 'the chance of B, from 0 to 1' },
      assumes: ['The two events never happen together, so the chance of both is 0.'],
      inputs: { A: 'pA', B: 'pB' },
      results: { either: 'either.value', neither: 'neither.value' },
      cases: [{ pA: '0.3', pB: '0.5', relation: 'mutually-exclusive' }, { pA: '0.125', pB: '0.42', relation: 'mutually-exclusive' }],
      covers: (args) => args.pB !== '',
    },
    {
      title: 'When the chance of both is known',
      when: { relation: 'given' },
      lines: ['either = A + B − both', 'given = both ÷ B'],
      where: {
        either: 'the chance that A or B happens, or both', given: 'the chance of A once B is known to have happened',
        A: 'the chance of A, from 0 to 1', B: 'the chance of B, from 0 to 1', both: 'the chance that A and B both happen',
      },
      inputs: { A: 'pA', B: 'pB', both: 'pAandB' },
      results: { either: 'either.value', given: 'aGivenB.value' },
      cases: [{ pA: '0.3', pB: '0.5', relation: 'given', pAandB: '0.1' }, { pA: '0.6', pB: '0.45', relation: 'given', pAandB: '0.27' }],
      covers: (args) => args.pB !== '',
    },
    {
      title: 'At least once in several tries',
      lines: ['once = 1 − (1 − A)^n'],
      where: { once: 'the chance that A happens at least once', A: 'the chance of A on one try, from 0 to 1', n: 'the number of tries' },
      assumes: ['Every try has the same chance, and no try changes another.'],
      inputs: { A: 'pA', n: 'trials' },
      results: { once: 'atLeastOnce.value' },
      cases: [{ pA: '0.25', trials: 4 }, { pA: '0.02', trials: 50 }],
      covers: (args) => args.trials > 0,
    },
  ],
  params: {
    pA: { label: 'P(A)', type: 'string', required: true, description: 'P(A), as a fraction, decimal or percentage: 1/6, 0.5 or 30%.' },
    pB: { label: 'P(B)', type: 'string', default: '', description: 'P(B), written the same way.' },
    relation: { type: 'enum', values: ['independent', 'mutually-exclusive', 'given'], default: 'independent', description: 'How A and B relate: independent (P(A and B) = P(A)P(B)), mutually exclusive (they never happen together), or given (use pAandB).' },
    pAandB: { label: 'P(A and B)', type: 'string', default: '', description: 'P(A and B), when relation is given.' },
    trials: { type: 'number', default: 0, description: 'Repeat A this many independent times to get the chance it happens at least once (0 to skip).' },
  },
  run({ pA: aText, pB: bText, relation, pAandB, trials }) {
    const a = probability(aText, 'pA');
    if (a === undefined) throw new ToolError('"pA" is empty; give P(A) as a fraction, decimal or percentage, such as 1/6, 0.5 or 30%');
    const b = probability(bText, 'pB');
    const lines: string[] = [];
    const steps: string[] = [];
    const data: Record<string, unknown> = {};
    const put = (key: string, label: string, value: Q) => {
      lines.push(`${label} = ${show(value)}`);
      data[key] = { exact: qText(value), value: clean(qNumber(value)) };
    };
    put('notA', "P(not A)", qSub(ONE, a));
    if (b !== undefined) {
      let both: Q;
      if (relation === 'given') {
        const given = probability(pAandB, 'pAandB');
        need(given !== undefined, 'Give "pAandB" when relation is given');
        both = given!;
        need(qNumber(qSub(both, a)) <= 0 && qNumber(qSub(both, b)) <= 0, 'P(A and B) cannot be more than P(A) or P(B)');
        need(qNumber(qSub(qAdd(a, b), both)) <= 1, 'P(A) + P(B) - P(A and B) is more than 1, so these probabilities are inconsistent');
        steps.push(`P(A and B) is given: ${qText(both)}`);
      } else if (relation === 'mutually-exclusive') {
        need(qNumber(qAdd(a, b)) <= 1, 'Mutually exclusive events cannot have P(A) + P(B) above 1');
        both = q(0n);
        steps.push('A and B cannot both happen, so P(A and B) = 0');
      } else {
        both = qMul(a, b);
        steps.push(`A and B are independent, so P(A and B) = P(A) × P(B) = ${qText(a)} × ${qText(b)} = ${qText(both)}`);
      }
      const either = qSub(qAdd(a, b), both);
      steps.push(`P(A or B) = P(A) + P(B) - P(A and B) = ${qText(a)} + ${qText(b)} - ${qText(both)} = ${qText(either)}`);
      put('notB', 'P(not B)', qSub(ONE, b));
      put('both', 'P(A and B)', both);
      put('either', 'P(A or B)', either);
      put('onlyA', 'P(A but not B)', qSub(a, both));
      put('onlyB', 'P(B but not A)', qSub(b, both));
      put('exactlyOne', 'P(exactly one)', qSub(either, both));
      put('neither', 'P(neither)', qSub(ONE, either));
      if (b.n !== 0n) { put('aGivenB', 'P(A given B)', qDiv(both, b)); steps.push(`P(A given B) = P(A and B) / P(B) = ${qText(qDiv(both, b))}`); }
      if (a.n !== 0n) put('bGivenA', 'P(B given A)', qDiv(both, a));
      const independent = qNumber(qSub(both, qMul(a, b))) === 0;
      lines.push(`independent: ${independent ? 'yes' : 'no'}, mutually exclusive: ${both.n === 0n ? 'yes' : 'no'}`);
      Object.assign(data, { independent, mutuallyExclusive: both.n === 0n });
    }
    if (trials) {
      need(Number.isInteger(trials) && trials >= 1 && trials <= 100_000, '"trials" must be a whole number from 1 to 100000');
      // (1 - P(A))^trials exactly has about trials × (digits of P(A)) digits: 1/3 over 100,000 tries is
      // 47,712 digits and takes half a minute. Past a few thousand digits it is worked out in
      // logarithms instead, which keeps twelve significant digits.
      if (qText(a).length * trials <= 4000) {
        const none = qPow(qSub(ONE, a), q(BigInt(trials)));
        const atLeast = qSub(ONE, none);
        steps.push(`P(A at least once in ${trials}) = 1 - (1 - P(A))^${trials} = ${qShow(atLeast)}`);
        const big = qText(atLeast).length > 40;
        lines.push(`P(A at least once in ${trials} tries) = ${big ? `${qShow(atLeast)} (${clean(qNumber(atLeast) * 100)}%)` : show(atLeast)}`);
        lines.push(`P(A every time in ${trials} tries) = ${qText(qPow(a, q(BigInt(trials)))).length > 40 ? qShow(qPow(a, q(BigInt(trials)))) : show(qPow(a, q(BigInt(trials))))}`);
        data.atLeastOnce = { exact: big ? undefined : qText(atLeast), value: clean(qNumber(atLeast)) };
      } else {
        const lnNone = trials * Math.log1p(-qNumber(a));
        const atLeast = -Math.expm1(lnNone);
        steps.push(`P(A at least once in ${trials}) = 1 - (1 - P(A))^${trials} = 1 - e^(${trials} × ln(1 - P(A))) ≈ ${fromLn(Math.log1p(-Math.exp(lnNone)))}`);
        lines.push(`P(A at least once in ${trials} tries) ≈ ${fromLn(Math.log1p(-Math.exp(lnNone)))} (${clean(atLeast * 100)}%)`);
        lines.push(`P(A every time in ${trials} tries) ≈ ${fromLn(trials * Math.log(qNumber(a)))}`);
        data.atLeastOnce = { exact: undefined, value: clean(atLeast) };
      }
    }
    if (lines.length === 1 && !trials) lines.push('Give pB as well to combine two events, or trials to repeat A.');
    return { text: withSteps(lines.join('\n'), steps), data: { ...data, steps } };
  },
};

