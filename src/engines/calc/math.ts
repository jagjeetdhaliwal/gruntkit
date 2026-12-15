import { ToolError, type Engine, type ToolResult } from '../../registry.ts';
import { qDecimal, qRecurring, readQ } from './exact-expr.ts';
import { ZERO, q, qAdd, qDiv, qEq, qFromNumber, qNumber, qParse, qSub, qText, type Q } from './exact.ts';
import { absBig, bigOut, clean, gcdBig, need, num, out, parseBigInt, parseNumber, parseNumbers, positive, refuseCommaNumbers, scaleDecimals } from './util.ts';
import { maxOf } from '../extremes.ts';

export const percentage: Engine = {
  id: 'calc-percentage',
  formula: [
    {
      title: 'What is x% of y',
      when: { operation: 'percent-of' },
      lines: ['result = x ÷ 100 × y'],
      where: { result: 'x percent of y', x: 'the percentage', y: 'the number the percentage is taken of' },
      inputs: { x: 'x', y: 'y' },
      results: { result: 'result' },
      cases: [{ operation: 'percent-of', x: 15, y: 80 }, { operation: 'percent-of', x: 7.5, y: 1240 }],
    },
    {
      title: 'x is what percent of y',
      when: { operation: 'what-percent' },
      lines: ['percent = x ÷ y × 100'],
      where: { percent: 'the percentage that x is of y', x: 'the part', y: 'the whole' },
      inputs: { x: 'x', y: 'y' },
      results: { percent: 'percent' },
      cases: [{ operation: 'what-percent', x: 45, y: 60 }, { operation: 'what-percent', x: 372, y: 480 }],
    },
    {
      title: 'y increased by x%',
      when: { operation: 'increase' },
      lines: ['result = y × (1 + x ÷ 100)', 'change = y × x ÷ 100'],
      where: { result: 'y after the increase', change: 'the amount added', x: 'the percentage', y: 'the starting number' },
      inputs: { x: 'x', y: 'y' },
      results: { result: 'result', change: 'change' },
      cases: [{ operation: 'increase', x: 20, y: 150 }, { operation: 'increase', x: 3.5, y: 42000 }],
    },
    {
      title: 'y decreased by x%',
      when: { operation: 'decrease' },
      lines: ['result = y × (1 − x ÷ 100)', 'change = −y × x ÷ 100'],
      where: { result: 'y after the decrease', change: 'the amount taken off, as a negative number', x: 'the percentage', y: 'the starting number' },
      inputs: { x: 'x', y: 'y' },
      results: { result: 'result', change: 'change' },
      cases: [{ operation: 'decrease', x: 20, y: 150 }, { operation: 'decrease', x: 12.5, y: 64 }],
    },
  ],
  params: {
    operation: {
      type: 'enum', values: ['percent-of', 'what-percent', 'increase', 'decrease'], required: true,
      description: 'percent-of: x% of y. what-percent: x is what percent of y. increase: y plus x%. decrease: y minus x%.',
    },
    x: num('The percentage (percent-of, increase, decrease) or the part (what-percent).'),
    y: num('The base value, or the whole for what-percent.'),
  },
  run({ operation, x, y }) {
    switch (operation) {
      case 'percent-of': return out({ result: clean((x / 100) * y) });
      case 'what-percent':
        need(y !== 0, '"y" (the whole) must not be 0');
        return out({ percent: clean((x / y) * 100) });
      case 'increase': return out({ result: clean(y * (1 + x / 100)), change: clean((y * x) / 100) });
      default: return out({ result: clean(y * (1 - x / 100)), change: clean((-y * x) / 100) });
    }
  },
};

export const percentageChange: Engine = {
  id: 'calc-percentage-change',
  formula: {
    lines: ['change = (new − old) ÷ |old| × 100', 'difference = new − old'],
    where: { change: 'the change in percent: above 0 for an increase, below 0 for a decrease', difference: 'the change as a number', new: 'the ending value', old: 'the starting value' },
    assumes: ['The change is measured against the size of the starting value, with its sign dropped, so the starting value must not be 0.'],
    inputs: { old: 'from', new: 'to' },
    results: { change: 'percentChange', difference: 'difference' },
    cases: [{ from: 80, to: 100 }, { from: 250, to: 180 }, { from: -40, to: -25 }],
  },
  params: { from: num('The starting value.'), to: num('The ending value.') },
  run({ from, to }) {
    need(from !== 0, '"from" must not be 0: percentage change from zero is undefined');
    const percent = clean(((to - from) / Math.abs(from)) * 100);
    return out({ percentChange: percent, difference: clean(to - from), direction: percent > 0 ? 'increase' : percent < 0 ? 'decrease' : 'no change' });
  },
};

export const ratio: Engine = {
  id: 'calc-ratio',
  params: { input: { type: 'text', description: 'Two or more positive numbers separated by colons, for example "1920:1080" or "1.5:4.5:6"; 16/9, 16x9 and 16∶9 work too.', required: true } },
  run({ input }) {
    // A colon, the ratio sign ∶, a slash or an x (16x9, 16×9) separates the parts.
    const parts: string[] = input.trim().split(/\s*[:∶/x×]\s*/i);
    need(parts.length >= 2 && parts.every((p) => p !== ''), 'Give a ratio such as "12:18" (two or more numbers separated by colons)');
    // Zero and negatives get the same plain reason.
    for (const part of parts) {
      need(/^(\d+\.?\d*|\.\d+)$/.test(part) && /[1-9]/.test(part),
        `"${part.slice(0, 40)}" is not a positive number such as 16, 2.5 or 0.75; every part of a ratio must be greater than 0`);
    }
    const scaled = scaleDecimals(parts);
    const divisor = scaled.reduce(gcdBig);
    const simplified = scaled.map((n) => n / divisor);
    const data: Record<string, unknown> = { simplified: simplified.map((n) => n.toString()).join(':'), parts: simplified.map(bigOut) };
    if (simplified.length === 2) data.decimal = clean(Number(simplified[0]) / Number(simplified[1]));
    return out(data);
  },
};

export const proportion: Engine = {
  id: 'calc-proportion',
  formula: {
    lines: ['x = b × c ÷ a'],
    where: { x: 'the missing term, which makes a:b the same ratio as c:x', a: 'the first term of the known ratio', b: 'its second term', c: 'the first term of the second ratio' },
    inputs: { a: 'a', b: 'b', c: 'c' },
    results: { x: 'x' },
    cases: [{ a: 2, b: 3, c: 10 }, { a: 4.5, b: 12, c: 7 }],
  },
  params: { a: num('First term of the known ratio a:b.'), b: num('Second term of the known ratio a:b.'), c: num('First term of the second ratio c:x.') },
  run({ a, b, c }) {
    need(a !== 0, '"a" must not be 0');
    return out({ x: clean((b * c) / a), proportion: `${a}:${b} = ${c}:${clean((b * c) / a)}` });
  },
};

/**
 * An exact value for display: its full decimal when that ends (any length, so 9007199254740994 and
 * 123456790.123456789 keep every digit), otherwise 12 significant figures. In the data, a number when
 * a double holds the value exactly, else the decimal as a string.
 */
function exactShow(a: Q): number | string {
  let d = a.d;
  let twos = 0;
  let fives = 0;
  while (d % 2n === 0n) { d /= 2n; twos++; }
  while (d % 5n === 0n) { d /= 5n; fives++; }
  if (d !== 1n) return clean(qNumber(a));
  const text = qDecimal(a, Math.max(twos, fives)).text;
  const value = Number(text);
  const back = Number.isFinite(value) ? qParse(String(value)) : null;
  return back && qEq(back, a) ? value + 0 : text;
}

export const average: Engine = {
  id: 'calc-average',
  formula: {
    lines: ['mean = Σ(x) ÷ n', 'n = count(x)', 'range = max(x) − min(x)'],
    where: { mean: 'the mean, which is what "the average" usually means', range: 'the gap between the largest and the smallest number', n: 'how many numbers there are', x: 'the numbers' },
    assumes: [
      'The median is the middle number once they are sorted, or the mean of the two in the middle when there is an even count.',
      'The mode is the number that comes up most often; when no number comes up twice there is none.',
    ],
    inputs: { x: 'input' },
    results: { mean: 'mean', n: 'count', range: 'range' },
    cases: [{ input: '4, 8, 15, 16, 23, 42' }, { input: '2.5 3.5 9' }, { input: '12, 7, 3, 7, 18, 1, 9' }, { input: '100, 250' }],
  },
  params: { input: { type: 'text', description: 'Numbers separated by newlines, spaces or commas.', required: true } },
  run({ input }) {
    // Each number is read exactly as written, so whole numbers beyond 2^53 and long decimals keep their digits.
    parseNumbers(input);
    const values = String(input).split(/[\s,;]+/).filter(Boolean).map((token) => qParse(token)!);
    const compare = (a: Q, b: Q) => { const diff = qSub(a, b).n; return diff < 0n ? -1 : diff > 0n ? 1 : 0; };
    const sorted = [...values].sort(compare);
    const sum = values.reduce(qAdd, ZERO);
    const middle = sorted.length >> 1;
    const median = sorted.length % 2 ? sorted[middle]! : qDiv(qAdd(sorted[middle - 1]!, sorted[middle]!), q(2n));
    const counts = new Map<string, { value: Q; n: number }>();
    for (const v of sorted) {
      const key = qText(v);
      counts.set(key, { value: v, n: (counts.get(key)?.n ?? 0) + 1 });
    }
    const top = maxOf([...counts.values()].map((c) => c.n));
    const mode = top > 1 ? [...counts.values()].filter((c) => c.n === top).map((c) => exactShow(c.value)) : [];
    return out({
      count: values.length, sum: exactShow(sum), mean: exactShow(qDiv(sum, q(BigInt(values.length)))), median: exactShow(median),
      mode: mode.length ? mode : 'none', min: exactShow(sorted[0]!), max: exactShow(sorted.at(-1)!), range: exactShow(qSub(sorted.at(-1)!, sorted[0]!)),
    });
  },
};

export const weightedAverage: Engine = {
  id: 'calc-weighted-average',
  formula: {
    lines: ['mean = Σ(x × w) ÷ Σ(w)'],
    where: { mean: 'the weighted average', x: 'the values', w: 'the weight of each value, in the same order' },
    assumes: [
      'Each value is multiplied by its own weight, the products are added up, and the total is divided by the sum of the weights.',
      'Only the sizes of the weights against each other count, so they need not add up to 1 or to 100%.',
    ],
    inputs: { x: 'data:values', w: 'data:weights' },
    results: { mean: 'weightedAverage' },
    cases: [{ input: '90, 0.3\n80, 0.7' }, { input: '4 3\n2 1' }, { input: '85, 40%\n70, 35%\n92, 25%' }, { input: '12.5 2\n9 5\n15.25 3' }],
  },
  params: { input: { type: 'text', description: 'One "value, weight" pair per line (comma, space or tab between them), for example "90, 0.3" or "90, 30%".', required: true } },
  run({ input }) {
    const lines: string[] = input.split(/\r\n|\r|\n/).map((line: string) => line.trim()).filter(Boolean);
    need(lines.length > 0, 'Give at least one line with a value and its weight, for example "90, 0.3"');
    let weighted = 0, total = 0;
    const values: number[] = [], weights: number[] = [];
    // Weights only count relative to each other, so "30%" is read as 30; mixing 30% with 0.7 would not add up.
    const percents = new Set<boolean>();
    for (const [i, line] of lines.entries()) {
      const fields = line.replace(/\s+%/g, '%').split(/[\s,;]+/).filter(Boolean);
      need(fields.length === 2, `Line ${i + 1} must have exactly two numbers, a value and a weight (got "${line.slice(0, 40)}")`);
      const value = parseNumber(fields[0]!, 'value');
      const percent = fields[1]!.endsWith('%');
      percents.add(percent);
      need(percents.size === 1, `Line ${i + 1}: write every weight as a percentage (30%) or none of them (0.3), not a mix`);
      const weight = parseNumber(percent ? fields[1]!.slice(0, -1) : fields[1]!, 'weight');
      need(weight >= 0, `Line ${i + 1}: the weight must be 0 or greater`);
      weighted += value * weight;
      total += weight;
      values.push(value);
      weights.push(weight);
    }
    need(total > 0, 'The weights must add up to more than 0');
    // The values and weights as they were read are in the data only: the text above them already is the input.
    return out({ weightedAverage: clean(weighted / total), totalWeight: clean(total), weightedSum: clean(weighted), count: lines.length, values, weights }, { values: null, weights: null });
  },
};

const MAX_EXACT_DIGITS = 5000;

/** base^n for a whole n, exactly, when its decimal ends (2^-3 is 0.125, 1.5^2 is 2.25); undefined otherwise. */
function exactPower(base: Q, n: number): number | string | undefined {
  const size = (base.n.toString().length + base.d.toString().length) * Math.abs(n);
  if (!(size <= MAX_EXACT_DIGITS) || base.n === 0n) return undefined;
  const k = BigInt(Math.abs(n));
  const result = n >= 0 ? q(base.n ** k, base.d ** k) : q(base.d ** k, base.n ** k);
  let d = result.d;
  while (d % 2n === 0n) d /= 2n;
  while (d % 5n === 0n) d /= 5n;
  return d === 1n ? exactShow(result) : undefined;
}

export const exponent: Engine = {
  id: 'calc-exponent',
  formula: [
    {
      title: 'A power',
      when: { operation: 'power' },
      lines: ['y = b^n'],
      where: { y: 'b raised to the power n', b: 'the base', n: 'the exponent' },
      assumes: [
        'A negative exponent gives 1 ÷ b^−n, and an exponent of one half gives the square root of b.',
        'A negative base with an exponent that is not a whole number has no real result.',
      ],
      inputs: { b: 'base', n: 'exponent' },
      results: { y: 'result' },
      cases: [{ base: 2, exponent: 10 }, { base: 1.5, exponent: 4 }, { base: 7, exponent: -2 }, { base: 9, exponent: 0.5 }],
    },
    {
      title: 'A root',
      when: { operation: 'root' },
      lines: ['y = b^(1 ÷ n)'],
      where: { y: 'the n-th root of b: the number that gives b when raised to the power n', b: 'the number to take the root of', n: 'the degree of the root: 2 for a square root, 3 for a cube root' },
      assumes: ['A negative number has a real root only when the degree is an odd whole number, and that root is negative.'],
      inputs: { b: 'base', n: 'exponent' },
      results: { y: 'result' },
      cases: [{ base: 15625, exponent: 3, operation: 'root' }, { base: 2, exponent: 2, operation: 'root' }, { base: 81, exponent: 4, operation: 'root' }],
      covers: (args) => args.base >= 0,
    },
  ],
  params: {
    base: num('The base (for a root, the number to take the root of).'),
    exponent: num('The exponent (for a root, the degree: 2 for square root, 3 for cube root).'),
    operation: { type: 'enum', values: ['power', 'root'], default: 'power', description: 'power: base^exponent. root: the exponent-th root of base.' },
  },
  run({ base, exponent: n, operation }) {
    if (operation === 'power') {
      need(!(base === 0 && n < 0), '0 cannot be raised to a negative power');
      const digits = base === 0 ? 1 : n * Math.log10(Math.abs(base));
      // Every whole double is an exact integer (2^53 and beyond too), so whole powers are exact.
      if (Number.isInteger(base) && Number.isInteger(n) && n >= 0 && digits <= MAX_EXACT_DIGITS) {
        const result = BigInt(base) ** BigInt(n);
        return out({ result: bigOut(result), exact: true });
      }
      const power = Number.isInteger(n) ? exactPower(qFromNumber(base), n) : undefined;
      if (power !== undefined) return out({ result: power, exact: true });
      const result = Math.pow(base, n);
      need(!Number.isNaN(result), 'A negative base with a fractional exponent has no real result');
      return out({ result: clean(result), exact: false });
    }
    need(n !== 0, 'The root degree ("exponent") must not be 0');
    const odd = Number.isInteger(n) && Math.abs(n % 2) === 1;
    need(base >= 0 || odd, 'A negative number only has a real root of odd whole degree');
    const result = base < 0 ? -Math.pow(-base, 1 / n) : Math.pow(base, 1 / n);
    const rounded = Math.round(result);
    if (Number.isSafeInteger(base) && Number.isSafeInteger(n) && n > 0 && Number.isSafeInteger(rounded) && n <= 1100
      && BigInt(rounded) ** BigInt(n) === BigInt(base)) {
      return out({ result: rounded + 0, exact: true });
    }
    return out({ result: clean(result), exact: false });
  },
};

const MAX_FACTORIAL = 10000;

export const factorial: Engine = {
  id: 'calc-factorial',
  formula: {
    lines: ['F = n × (n − 1)!'],
    where: { F: 'n!, the factorial of n: every whole number from 1 to n multiplied together', n: 'a whole number, 1 or more' },
    assumes: ['The factorial of 0 is 1.', 'Every digit of the result is given, however long it is.'],
    inputs: { n: 'n' },
    results: { F: 'factorial' },
    cases: [{ n: 5 }, { n: 12 }, { n: 20 }, { n: 25 }],
    covers: (args) => args.n >= 1,
  },
  params: { n: num(`A whole number from 0 to ${MAX_FACTORIAL}.`) },
  run({ n }) {
    need(Number.isInteger(n) && n >= 0 && n <= MAX_FACTORIAL, `"n" must be a whole number from 0 to ${MAX_FACTORIAL}`);
    let result = 1n;
    for (let i = 2n; i <= BigInt(n); i++) result *= i;
    const digits = result.toString();
    // The count first, so a long result (3000! has 9131 digits) says how long it is.
    const text = `${n}! has ${digits.length} digit${digits.length === 1 ? '' : 's'}\n${digits}`;
    return { text, data: { n, factorial: bigOut(result), digits: digits.length } };
  },
};

export const gcdLcm: Engine = {
  id: 'calc-gcd-lcm',
  params: { input: { type: 'text', description: 'Two or more whole numbers of any size, separated by newlines, spaces or commas.', required: true } },
  run({ input }) {
    // "1,000 2,000" would split into 1, 000, 2, 000; refuse it as average-calculator does.
    refuseCommaNumbers(input, { whole: true });
    const tokens: string[] = input.split(/[\s,;]+/).filter(Boolean);
    need(tokens.length >= 2, 'Give at least two whole numbers, separated by spaces, commas or newlines');
    need(tokens.length <= 1000, 'At most 1000 numbers are accepted');
    const values = tokens.map((token) => absBig(parseBigInt(token, 'input')));
    const gcd = values.reduce(gcdBig);
    const lcm = values.reduce((a, b) => (a === 0n || b === 0n ? 0n : (a / gcdBig(a, b)) * b));
    return out({ gcd: bigOut(gcd), lcm: bigOut(lcm) });
  },
};

// Miller-Rabin with the first 13 primes as bases is a proof of primality for
// every n below 3,317,044,064,679,887,385,961,981 (OEIS A014233).
const WITNESSES = [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n, 41n];
const PRIME_LIMIT = 3317044064679887385961981n;
const TRIAL_LIMIT = 1_000_000n;

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  base %= mod;
  while (exp > 0n) {
    if (exp & 1n) result = (result * base) % mod;
    base = (base * base) % mod;
    exp >>= 1n;
  }
  return result;
}

export function isPrime(n: bigint): boolean {
  if (n < 2n) return false;
  for (const p of WITNESSES) {
    if (n === p) return true;
    if (n % p === 0n) return false;
  }
  let d = n - 1n;
  let s = 0;
  while ((d & 1n) === 0n) { d >>= 1n; s++; }
  witness: for (const a of WITNESSES) {
    let x = modPow(a, d, n);
    if (x === 1n || x === n - 1n) continue;
    for (let r = 1; r < s; r++) {
      x = (x * x) % n;
      if (x === n - 1n) continue witness;
    }
    return false;
  }
  return true;
}

/** Smallest prime factor by trial division, if it is at most TRIAL_LIMIT. */
function smallFactor(n: bigint): bigint | undefined {
  if (n % 2n === 0n) return 2n;
  if (n <= BigInt(Number.MAX_SAFE_INTEGER)) {
    const value = Number(n);
    for (let i = 3; i <= Number(TRIAL_LIMIT) && i * i <= value; i += 2) if (value % i === 0) return BigInt(i);
    return undefined;
  }
  for (let i = 3n; i <= TRIAL_LIMIT; i += 2n) if (n % i === 0n) return i;
  return undefined;
}

export const prime: Engine = {
  id: 'calc-prime',
  params: { input: { type: 'text', description: 'A whole number below 3317044064679887385961981 (about 3.3e24).', required: true } },
  run({ input }) {
    const n = parseBigInt(input, 'input');
    need(n < PRIME_LIMIT, 'The number is too large for a proven answer; the limit is 3317044064679887385961981 (about 3.3e24)');
    const result = isPrime(n);
    const factor = !result && n >= 2n ? smallFactor(n) : undefined;
    const verdict = result ? 'is prime' : n < 2n ? 'is not prime (primes are whole numbers greater than 1)' : 'is not prime';
    const text = `${n} ${verdict}${factor !== undefined ? `; smallest prime factor: ${factor}` : ''}`;
    return { text, data: { n: bigOut(n), isPrime: result, ...(factor !== undefined ? { smallestFactor: bigOut(factor) } : {}) } };
  },
};

/** A plain decimal such as "-7.25" as a scaled integer (value = n / 10^places). */
function scaledDecimal(text: string, name: string): { n: bigint; places: number } {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(text.trim())!;
  const fraction = match[3] ?? '';
  const n = parseBigInt(`${match[1]}${match[2] || '0'}${fraction}`, name);
  return { n, places: fraction.length };
}

/** A scaled integer back to a number: exact when whole (a string beyond 2^53), else the double nearest the exact decimal. */
function unscale(n: bigint, places: number): number | string {
  if (places === 0 || n % 10n ** BigInt(places) === 0n) return bigOut(n / 10n ** BigInt(places));
  const digits = absBig(n).toString().padStart(places + 1, '0');
  return Number(`${n < 0n ? '-' : ''}${digits.slice(0, -places)}.${digits.slice(-places)}`);
}

export const modulo: Engine = {
  id: 'calc-modulo',
  formula: {
    lines: ['r = a − b × q', 'q = trunc(a ÷ b)', 'floored = a − b × floor(a ÷ b)', 'euclid = a − |b| × floor(a ÷ |b|)'],
    where: {
      r: 'the remainder with the sign of a, as C, Java and JavaScript give it', q: 'the quotient: a ÷ b with its fraction dropped',
      floored: 'the remainder with the sign of b, as Python gives it', euclid: 'the remainder that is never negative',
      a: 'the dividend', b: 'the divisor, which must not be 0',
    },
    assumes: [
      'When a and b are both positive, all three remainders are the same.',
      'Here trunc drops the fraction, so trunc(−2.3) is −2, and floor rounds down to a whole number, so floor(−2.3) is −3.',
    ],
    inputs: { a: 'a', b: 'b' },
    results: { r: 'remainder', q: 'quotient', floored: 'flooredRemainder', euclid: 'euclideanRemainder' },
    cases: [{ a: '17', b: '5' }, { a: '-7', b: '3' }, { a: '7', b: '-3' }, { a: '-22', b: '-6' }, { a: '0.3', b: '0.1' }, { a: '-7.5', b: '2' }],
  },
  params: {
    a: { type: 'string', description: 'The dividend. Whole and decimal numbers written in digits (such as 17 or 0.3) are computed exactly; exponent notation uses floating point.', required: true },
    b: { type: 'string', description: 'The divisor (modulus); must not be 0.', required: true },
  },
  run({ a, b }) {
    const plain = /^\s*[+-]?(\d+\.?\d*|\.\d+)\s*$/;
    if (plain.test(a) && plain.test(b)) {
      // Scale both to whole numbers with the same power of ten, so 0.3 mod 0.1 is exactly 0.
      const x0 = scaledDecimal(a, 'a');
      const y0 = scaledDecimal(b, 'b');
      const places = Math.max(x0.places, y0.places);
      const x = x0.n * 10n ** BigInt(places - x0.places);
      const y = y0.n * 10n ** BigInt(places - y0.places);
      need(y !== 0n, '"b" must not be 0');
      const truncated = x % y;
      const floored = truncated !== 0n && (truncated < 0n) !== (y < 0n) ? truncated + y : truncated;
      const euclidean = truncated < 0n ? truncated + absBig(y) : truncated;
      return out({
        remainder: unscale(truncated, places), flooredRemainder: unscale(floored, places), euclideanRemainder: unscale(euclidean, places),
        quotient: bigOut(x / y), exact: true,
      });
    }
    const x = parseNumber(a.trim(), 'number for "a"');
    const y = parseNumber(b.trim(), 'number for "b"');
    need(y !== 0, '"b" must not be 0');
    const truncated = x % y;
    const floored = truncated !== 0 && (truncated < 0) !== (y < 0) ? truncated + y : truncated;
    const euclidean = truncated < 0 ? truncated + Math.abs(y) : truncated;
    return out({ remainder: clean(truncated), flooredRemainder: clean(floored), euclideanRemainder: clean(euclidean), quotient: Math.trunc(x / y) + 0, exact: false });
  },
};

export const logarithm: Engine = {
  id: 'calc-logarithm',
  formula: {
    lines: ['y = ln(x) ÷ ln(b)'],
    where: { y: 'the logarithm of x to the base b: the power b is raised to, to give x', x: 'the number', b: 'the base' },
    assumes: ['Here ln is the natural logarithm, the one to the base e.'],
    inputs: { x: 'value', b: 'base' },
    results: { y: 'result' },
    cases: [{ value: 1000 }, { value: 64, base: 2 }, { value: 50, base: 7 }],
  },
  params: { value: num('The number to take the logarithm of; must be greater than 0.'), base: num('The base; greater than 0 and not 1.', 10) },
  run({ value, base }) {
    positive('value', value);
    need(base > 0 && base !== 1, '"base" must be greater than 0 and not equal to 1');
    const result = base === 10 ? Math.log10(value) : base === 2 ? Math.log2(value) : Math.log(value) / Math.log(base);
    return out({ result: clean(result), base, ln: clean(Math.log(value)), log10: clean(Math.log10(value)), log2: clean(Math.log2(value)) });
  },
};

export const quadratic: Engine = {
  id: 'calc-quadratic',
  formula: [
    {
      title: 'The roots of a × x² + b × x + c = 0',
      lines: ['x₁ = (−b − √(D)) ÷ (2 × a)', 'x₂ = (−b + √(D)) ÷ (2 × a)', 'D = b² − 4 × a × c'],
      where: { 'x₁': 'one root', 'x₂': 'the other root', D: 'the discriminant', a: 'the number in front of x²', b: 'the number in front of x', c: 'the number on its own' },
      assumes: [
        'With D above 0 there are two real roots, with D equal to 0 the two are the same number, and with D below 0 they are complex.',
        'The roots are listed smallest first.',
      ],
      inputs: { a: 'a', b: 'b', c: 'c' },
      results: { 'x₁': 'roots.0', 'x₂': 'roots.1', D: 'discriminant' },
      cases: [{ a: 1, b: -5, c: 6 }, { a: 2, b: 3, c: -9 }, { a: 0.5, b: -4, c: 1.5 }],
      covers: (args) => args.a > 0 && args.b * args.b - 4 * args.a * args.c > 0,
    },
    {
      title: 'The vertex of the parabola',
      lines: ['h = −b ÷ (2 × a)', 'k = c − b² ÷ (4 × a)'],
      where: { h: 'x at the turning point', k: 'y at the turning point', a: 'the number in front of x²', b: 'the number in front of x', c: 'the number on its own' },
      inputs: { a: 'a', b: 'b', c: 'c' },
      results: { h: 'vertex.x', k: 'vertex.y' },
      cases: [{ a: 1, b: -5, c: 6 }, { a: -2, b: 3, c: 4 }],
    },
  ],
  params: { a: num('Coefficient of x^2; must not be 0.'), b: num('Coefficient of x.'), c: num('Constant term.') },
  run({ a, b, c }) {
    need(a !== 0, '"a" must not be 0; with a = 0 the equation is linear (x = -c / b)');
    const discriminant = b * b - 4 * a * c;
    const vertex = { x: clean(-b / (2 * a)), y: clean(c - (b * b) / (4 * a)) };
    // The vertex in words, "(2.5, -0.25)", rather than as JSON; the data keeps x and y.
    const answer = (record: Record<string, unknown>): ToolResult => {
      const result = out(record);
      return { ...result, text: result.text.replace(/^vertex: .*$/m, `vertex: (${vertex.x}, ${vertex.y})`) };
    };
    if (discriminant > 0) {
      // Avoid cancellation: compute the larger-magnitude root first.
      const q = -0.5 * (b + (b < 0 ? -1 : 1) * Math.sqrt(discriminant));
      const roots = [clean(q / a), clean(c / q)].sort((m, n) => m - n);
      return answer({ roots, rootType: 'two real roots', discriminant: clean(discriminant), vertex });
    }
    if (discriminant === 0) return answer({ roots: [clean(-b / (2 * a))], rootType: 'one repeated real root', discriminant: 0, vertex });
    const real = clean(-b / (2 * a));
    const imaginary = clean(Math.sqrt(-discriminant) / (2 * Math.abs(a)));
    return answer({
      roots: [`${real} - ${imaginary}i`, `${real} + ${imaginary}i`], rootType: 'two complex conjugate roots',
      discriminant: clean(discriminant), real, imaginary, vertex,
    });
  },
};

type Fraction = { n: bigint; d: bigint };

function reduce(n: bigint, d: bigint): Fraction {
  if (d === 0n) throw new ToolError('A fraction cannot have a denominator of 0');
  if (d < 0n) { n = -n; d = -d; }
  const g = gcdBig(n, d) || 1n;
  return { n: n / g, d: d / g };
}

function parseFraction(text: string, name: string): Fraction {
  const input = text.trim();
  need(input.length <= 2000, `"${name}" is too long`);
  // A percentage ("37.5%") or a repeating decimal ("0.1(6)") is read exactly too.
  if (/%$|\(\d+\)$/.test(input)) {
    const value = readQ(input, name);
    return { n: value.n, d: value.d };
  }
  let match = /^([+-]?)\s*(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)$/.exec(input);
  if (match) {
    const whole = BigInt(match[2] ?? '0');
    const d = BigInt(match[4]!);
    need(d !== 0n, `"${name}" has a denominator of 0`);
    const n = whole * d + BigInt(match[3]!);
    return reduce(match[1] === '-' ? -n : n, d);
  }
  match = /^([+-]?)(\d*)(?:\.(\d+))?$/.exec(input);
  if (match && (match[2] || match[3])) {
    const fraction = match[3] ?? '';
    const n = BigInt((match[2] || '0') + fraction);
    return reduce(match[1] === '-' ? -n : n, 10n ** BigInt(fraction.length));
  }
  throw new ToolError(`"${name}" must be a fraction such as "3/4", a mixed number such as "1 1/2", a whole number or a decimal (got "${input.slice(0, 40)}")`);
}

function showFraction({ n, d }: Fraction) {
  const fraction = d === 1n ? n.toString() : `${n}/${d}`;
  const whole = absBig(n) / d;
  const rest = absBig(n) % d;
  const mixed = d === 1n || whole === 0n ? fraction : `${n < 0n ? '-' : ''}${whole} ${rest}/${d}`;
  const decimal = Number(n) / Number(d);
  const value = { n, d };
  const exact = qDecimal(value, 20);
  const percent = qDecimal({ n: n * 100n, d }, 20);
  return {
    fraction, mixed, numerator: bigOut(n), denominator: bigOut(d), ...(Number.isFinite(decimal) ? { decimal: clean(decimal) } : {}),
    ...(exact.exact ? {} : { recurring: qRecurring(value) }),
    // Cut short like the recurring line: a repeating part in brackets, or "..." when it is too long to show.
    percent: `${percent.exact ? percent.text : qRecurring({ n: n * 100n, d })}%`,
  };
}

export const fraction: Engine = {
  id: 'calc-fraction',
  params: {
    a: { type: 'string', description: 'First fraction: "3/4", mixed "1 1/2", whole "5", decimal "0.75", percentage "37.5%" or repeating decimal "0.(3)".', required: true },
    operation: { type: 'enum', values: ['add', 'subtract', 'multiply', 'divide', 'simplify'], required: true, description: 'What to do with a and b; simplify uses only a.' },
    b: { type: 'string', description: 'Second fraction, in the same formats; not used by simplify.' },
  },
  run({ a, operation, b }) {
    const x = parseFraction(a, 'a');
    if (operation === 'simplify') return out(showFraction(x));
    need(typeof b === 'string' && b.trim() !== '', `"b" is required for ${operation}`);
    const y = parseFraction(b, 'b');
    let result: Fraction;
    switch (operation) {
      case 'add': result = reduce(x.n * y.d + y.n * x.d, x.d * y.d); break;
      case 'subtract': result = reduce(x.n * y.d - y.n * x.d, x.d * y.d); break;
      case 'multiply': result = reduce(x.n * y.n, x.d * y.d); break;
      default:
        need(y.n !== 0n, 'Cannot divide by a fraction equal to 0');
        result = reduce(x.n * y.d, x.d * y.n);
    }
    return out(showFraction(result));
  },
};

export const ruleOf72: Engine = {
  id: 'calc-rule-of-72',
  formula: {
    lines: ['t = 72 ÷ R', 'exact = ln(2) ÷ ln(1 + R ÷ 100)'],
    where: { t: 'the periods it takes to double, by the rule of 72', exact: 'the periods it takes to double, worked out exactly', R: 'the growth or interest rate for one period, in percent' },
    assumes: [
      'Growth is compounded once a period, at the same rate every period.',
      'The rule of 72 is a shortcut: it is closest near 8% and drifts off as the rate moves away from that.',
      'Here ln is the natural logarithm, the one to the base e.',
    ],
    inputs: { R: 'ratePercent' },
    results: { t: 'periodsRuleOf72', exact: 'periodsExact' },
    cases: [{ ratePercent: 6 }, { ratePercent: 9.5 }],
  },
  params: { ratePercent: num('Growth or interest rate per period, in percent (for example 6).') },
  run({ ratePercent }) {
    positive('ratePercent', ratePercent);
    return out({ periodsRuleOf72: clean(72 / ratePercent), periodsExact: clean(Math.LN2 / Math.log1p(ratePercent / 100)) });
  },
};

// Layout arithmetic (design category).

const PHI = (1 + Math.sqrt(5)) / 2;

export const goldenRatio: Engine = {
  id: 'calc-golden-ratio',
  formula: {
    lines: ['larger = x × φ', 'smaller = x ÷ φ', 'rest = x − smaller', 'φ = (1 + √(5)) ÷ 2'],
    where: {
      larger: 'the longer length that is in the golden ratio to x', smaller: 'the shorter length that x is in the golden ratio to',
      rest: 'what is left of x when the smaller length is taken off it', φ: 'the golden ratio, about 1.618', x: 'the length or size',
    },
    assumes: ['Splitting x into the smaller length and the rest divides it in the golden ratio.'],
    inputs: { x: 'value' },
    results: { larger: 'larger', smaller: 'smaller', rest: 'remainder', φ: 'phi' },
    cases: [{ value: 100 }, { value: 16 }, { value: 960 }],
  },
  params: { value: num('A length or size; must be greater than 0.') },
  run({ value }) {
    positive('value', value);
    return out({ value, larger: clean(value * PHI), smaller: clean(value / PHI), remainder: clean(value - value / PHI), phi: clean(PHI) });
  },
};

export const grid: Engine = {
  id: 'calc-grid',
  formula: {
    lines: ['down = floor(x ÷ b) × b', 'up = ceil(x ÷ b) × b', 'nearest = floor(x ÷ b + 0.5) × b'],
    where: { down: 'the grid line at or below x', up: 'the grid line at or above x', nearest: 'the closest grid line', x: 'the size in pixels', b: 'the grid step in pixels' },
    assumes: ['Half way between two grid lines, the nearest is taken to be the upper one.', 'Here floor rounds down to a whole number and ceil rounds up.'],
    inputs: { x: 'value', b: 'base' },
    results: { down: 'down', up: 'up', nearest: 'nearest' },
    cases: [{ value: 13 }, { value: 30, base: 4 }, { value: 45, base: 12 }],
  },
  params: { value: num('A size in pixels.'), base: num('Grid step in pixels.', 8) },
  run({ value, base }) {
    positive('base', base);
    need(Math.abs(value) <= 1e15, '"value" must be between -1e15 and 1e15: beyond that the grid positions cannot be written exactly');
    // Exact decimal arithmetic on the numbers as written, so 0.3 on a 0.1 grid is on it and 1e20 on a 3 grid is not.
    const [v, b] = [decimalOf(value), decimalOf(base)];
    const exp = Math.min(v.exp, b.exp);
    const [whole, step] = [v.digits * 10n ** BigInt(v.exp - exp), b.digits * 10n ** BigInt(b.exp - exp)];
    let below = whole / step;
    if (below * step > whole) below -= 1n;
    const rest = whole - below * step;
    const above = rest === 0n ? below : below + 1n;
    // Ties go up.
    const steps = 2n * rest < step ? below : above;
    need(above <= BigInt(Number.MAX_SAFE_INTEGER) && below >= -BigInt(Number.MAX_SAFE_INTEGER), 'The value is too many grid steps away from 0 to count exactly; use a larger base');
    const back = (count: bigint) => Number(`${count * step}e${exp}`) + 0;
    return out({ nearest: back(steps), down: back(below), up: back(above), onGrid: rest === 0n, steps: Number(steps), base });
  },
};

/** A finite number as digits x 10^exp, from its shortest decimal form. */
function decimalOf(value: number): { digits: bigint; exp: number } {
  const [mantissa, power = '0'] = String(value).split('e');
  const [whole, fraction = ''] = mantissa!.split('.');
  return { digits: BigInt(`${whole}${fraction}`), exp: Number(power) - fraction.length };
}

export const pxRem: Engine = {
  id: 'calc-px-rem',
  formula: [
    {
      title: 'From pixels to rem',
      when: { from: 'px' },
      lines: ['rem = px ÷ base'],
      where: { rem: 'the size in rem', px: 'the size in pixels', base: 'the font size in pixels that 1rem stands for' },
      assumes: ['The base is 16 pixels, the default in every browser, unless another is given.', 'An em is worked out the same way, against the same base.'],
      inputs: { px: 'value', base: 'base' },
      results: { rem: 'rem' },
      cases: [{ value: 24 }, { value: 18, base: 10 }],
    },
    {
      title: 'From rem to pixels',
      when: { from: 'rem' },
      lines: ['px = rem × base'],
      where: { px: 'the size in pixels', rem: 'the size in rem', base: 'the font size in pixels that 1rem stands for' },
      assumes: ['The base is 16 pixels, the default in every browser, unless another is given.', 'An em is worked out the same way, against the same base.'],
      inputs: { rem: 'value', base: 'base' },
      results: { px: 'px' },
      cases: [{ value: 1.5, from: 'rem' }, { value: 2.25, from: 'rem', base: 10 }],
    },
  ],
  params: {
    value: num('The size to convert.'),
    from: { type: 'enum', values: ['px', 'rem', 'em'], default: 'px', description: 'Unit of value. rem and em are both taken relative to base.' },
    base: num('Font size in pixels that 1rem (or 1em) equals.', 16),
  },
  run({ value, from, base }) {
    positive('base', base);
    const px = from === 'px' ? value : clean(value * base);
    const rem = from === 'px' ? clean(value / base) : value;
    return out({ px, rem, em: rem, base });
  },
};

export const viewport: Engine = {
  id: 'calc-viewport',
  formula: [
    {
      title: 'From pixels to viewport units',
      when: { from: 'px' },
      lines: ['vw = px ÷ W × 100', 'vh = px ÷ H × 100', 'vmin = px ÷ min(W, H) × 100', 'vmax = px ÷ max(W, H) × 100'],
      where: {
        vw: 'the size in vw: hundredths of the viewport’s width', vh: 'the size in vh: hundredths of the viewport’s height',
        vmin: 'the size in vmin: hundredths of the shorter side', vmax: 'the size in vmax: hundredths of the longer side',
        px: 'the size in pixels', W: 'the width of the viewport in pixels', H: 'the height of the viewport in pixels',
      },
      inputs: { px: 'value', W: 'viewportWidth', H: 'viewportHeight' },
      results: { vw: 'vw', vh: 'vh', vmin: 'vmin', vmax: 'vmax' },
      cases: [{ value: 375, viewportWidth: 375, viewportHeight: 812 }, { value: 96 }],
    },
    {
      title: 'From vw to pixels',
      when: { from: 'vw' },
      lines: ['px = vw × W ÷ 100'],
      where: { px: 'the size in pixels', vw: 'the size in vw: hundredths of the viewport’s width', W: 'the width of the viewport in pixels' },
      assumes: ['From vmin or vmax, the shorter or the longer side of the viewport takes the place of the width.'],
      inputs: { vw: 'value', W: 'viewportWidth' },
      results: { px: 'px' },
      cases: [{ value: 50, from: 'vw' }, { value: 12.5, from: 'vw', viewportWidth: 1440 }],
    },
    {
      title: 'From vh to pixels',
      when: { from: 'vh' },
      lines: ['px = vh × H ÷ 100'],
      where: { px: 'the size in pixels', vh: 'the size in vh: hundredths of the viewport’s height', H: 'the height of the viewport in pixels' },
      inputs: { vh: 'value', H: 'viewportHeight' },
      results: { px: 'px' },
      cases: [{ value: 50, from: 'vh' }, { value: 12.5, from: 'vh', viewportHeight: 900 }],
    },
  ],
  params: {
    value: num('The size to convert.'),
    from: { type: 'enum', values: ['px', 'vw', 'vh', 'vmin', 'vmax'], default: 'px', description: 'Unit of value.' },
    viewportWidth: num('Viewport width in pixels.', 1920),
    viewportHeight: num('Viewport height in pixels.', 1080),
  },
  run({ value, from, viewportWidth, viewportHeight }) {
    positive('viewportWidth', viewportWidth);
    positive('viewportHeight', viewportHeight);
    const sizes: Record<string, number> = {
      px: 100, vw: viewportWidth, vh: viewportHeight,
      vmin: Math.min(viewportWidth, viewportHeight), vmax: Math.max(viewportWidth, viewportHeight),
    };
    const px = (value * sizes[from]!) / 100;
    return out({
      px: clean(px), vw: clean((px / viewportWidth) * 100), vh: clean((px / viewportHeight) * 100),
      vmin: clean((px / sizes.vmin!) * 100), vmax: clean((px / sizes.vmax!) * 100),
    });
  },
};
