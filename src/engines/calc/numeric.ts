// Working with numbers themselves: sums of series, roots in surd form, rounding,
// significant figures, scientific notation, percent error, prime factors, exact big
// numbers and binary or hex arithmetic. Everything is exact unless it says otherwise.
import { ToolError, type Engine, type ToolResult } from '../../registry.ts';
import { compile } from './expression.ts';
import { isPrime } from './math.ts';
import { clean, gcdBig, need, out } from './util.ts';
import { readNumber } from '../convert/numbers.ts';
import { ONE, ZERO, q, qAbs, qAdd, qApprox, qDiv, qEq, qMul, qNeg, qNumber, qParse, qSub, qText, type Q } from './exact.ts';
import {
  Inexact, RATIONAL, bigRoot, exactRoot, parseWith, qDecimal, qFixed, qMagnitude, qRecurring, qRound, qShow, qSigText, readQ,
} from './exact-expr.ts';

/** Number the steps of some working, as the equation solver does. */
export function withSteps(head: string, steps: string[]): string {
  return steps.length ? `${head}\n\nsteps:\n${steps.map((step, i) => `${i + 1}. ${step}`).join('\n')}` : head;
}

// ----- prime factors -----

const SMALL_PRIMES: number[] = (() => {
  const sieve = new Uint8Array(1001);
  const primes: number[] = [];
  for (let i = 2; i <= 1000; i++) {
    if (sieve[i]) continue;
    primes.push(i);
    for (let j = i * i; j <= 1000; j += i) sieve[j] = 1;
  }
  return primes;
})();

const TRIAL_TO = 100_000n;

/** A factor of composite n by Pollard's rho (Brent's variant), or undefined if the budget runs out. */
function pollard(n: bigint, budget: { steps: number }): bigint | undefined {
  if (n % 2n === 0n) return 2n;
  for (let c = 1n; c < 50n; c++) {
    let y = 2n, r = 1, g = 1n, x = 2n, ys = 2n, product = 1n;
    const f = (v: bigint) => (v * v + c) % n;
    const m = 128;
    while (g === 1n) {
      x = y;
      for (let i = 0; i < r; i++) y = f(y);
      let k = 0;
      while (k < r && g === 1n) {
        ys = y;
        for (let i = 0; i < Math.min(m, r - k); i++) {
          y = f(y);
          product = (product * (x > y ? x - y : y - x)) % n;
        }
        g = gcdBig(product, n);
        k += m;
        budget.steps -= m;
        if (budget.steps < 0) return undefined;
      }
      r *= 2;
    }
    if (g === n) {
      do { ys = f(ys); g = gcdBig(x > ys ? x - ys : ys - x, n); } while (g === 1n);
    }
    if (g !== n) return g;
  }
  return undefined;
}

export interface Factorisation {
  /** Prime factors with their powers, smallest first. */
  factors: { prime: bigint; power: number }[];
  /** A composite part that could not be split in the time allowed (1 if none). */
  unfactored: bigint;
}

/** Factorise |n| for n ≥ 2: trial division, then Pollard's rho with a step budget. */
export function factorise(n: bigint, stepBudget = 2_000_000): Factorisation {
  const counts = new Map<bigint, number>();
  const add = (p: bigint, k = 1) => counts.set(p, (counts.get(p) ?? 0) + k);
  let rest = n < 0n ? -n : n;
  for (const small of SMALL_PRIMES) {
    const p = BigInt(small);
    while (rest % p === 0n) { add(p); rest /= p; }
  }
  for (let p = 1001n; p <= TRIAL_TO && p * p <= rest; p += 2n) {
    while (rest % p === 0n) { add(p); rest /= p; }
  }
  let unfactored = 1n;
  const budget = { steps: stepBudget };
  const stack = rest > 1n ? [rest] : [];
  while (stack.length) {
    const m = stack.pop()!;
    if (m < TRIAL_TO * TRIAL_TO || isPrime(m)) {
      if (m > 1n) {
        // Below 10^10 after trial division to 10^5, m is prime.
        add(m);
      }
      continue;
    }
    // A perfect power splits at once.
    let split = false;
    for (let k = 2n; k <= 64n; k++) {
      const root = bigRoot(m, k);
      if (root > 1n && root ** k === m) { for (let i = 0n; i < k; i++) stack.push(root); split = true; break; }
      if (root < 2n) break;
    }
    if (split) continue;
    const factor = pollard(m, budget);
    if (factor === undefined) { unfactored *= m; continue; }
    stack.push(factor, m / factor);
  }
  const factors = [...counts.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([prime, power]) => ({ prime, power }));
  return { factors, unfactored };
}

const SUPERSCRIPT: Record<string, string> = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '-': '⁻' };
export const superscript = (n: number | bigint | string): string => String(n).split('').map((ch) => SUPERSCRIPT[ch] ?? ch).join('');

export const factorText = (factors: { prime: bigint; power: number }[], style: 'caret' | 'super' = 'caret'): string =>
  factors.map(({ prime, power }) => (power === 1 ? `${prime}` : style === 'caret' ? `${prime}^${power}` : `${prime}${superscript(power)}`)).join(' × ');

const MAX_FACTOR_DIGITS = 40;

export const primeFactorization: Engine = {
  id: 'calc-prime-factorization',
  params: {
    n: { type: 'string', required: true, description: `A whole number from 2 up to ${MAX_FACTOR_DIGITS} digits, such as 360 or 1234567890.` },
  },
  run({ n: input }) {
    const text = String(input).trim().replace(/[,_\s]/g, '');
    need(/^\d+$/.test(text), '"n" must be a whole number written in digits, such as 360');
    need(text.length <= MAX_FACTOR_DIGITS, `"n" is limited to ${MAX_FACTOR_DIGITS} digits`);
    const n = BigInt(text);
    need(n >= 2n, '"n" must be 2 or more; 0 and 1 have no prime factorisation');
    const { factors, unfactored } = factorise(n);
    const complete = unfactored === 1n;
    const prime = complete && factors.length === 1 && factors[0]!.power === 1;
    // The factor tree, as repeated division by the smallest prime.
    const steps: string[] = [];
    let rest = n;
    const flat = factors.flatMap(({ prime: p, power }) => Array.from({ length: power }, () => p));
    for (const p of flat) {
      if (rest === p) break;
      if (steps.length >= 40) { steps.push('... and so on'); break; }
      steps.push(`${rest} ÷ ${p} = ${rest / p}`);
      rest /= p;
    }
    if (complete && steps.length && steps.at(-1) !== '... and so on') steps.push(`${rest} is prime, so stop`);
    let divisorCount: bigint | undefined, divisorSum: bigint | undefined, divisors: string[] | undefined;
    if (complete) {
      divisorCount = factors.reduce((acc, f) => acc * BigInt(f.power + 1), 1n);
      divisorSum = factors.reduce((acc, f) => acc * ((f.prime ** BigInt(f.power + 1) - 1n) / (f.prime - 1n)), 1n);
      if (divisorCount <= 100n) {
        let list = [1n];
        for (const f of factors) {
          const next: bigint[] = [];
          for (const d of list) for (let k = 0, pk = 1n; k <= f.power; k++, pk *= f.prime) next.push(d * pk);
          list = next;
        }
        divisors = list.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).map(String);
      }
    }
    const product = factorText(factors) + (complete ? '' : `${factors.length ? ' × ' : ''}${unfactored}`);
    const lines = prime ? [`${n} is prime.`]
      : complete ? [`${n} = ${product}`, `exponent form: ${factorText(factors, 'super')}`]
        : factors.length ? [`${n} = ${product}`, `${unfactored} is composite, but its prime factors are too large to find quickly.`]
          : [`${n} is composite, but its prime factors are too large to find quickly.`];
    if (divisorCount !== undefined && !prime) lines.push(`divisors: ${divisorCount}${divisors ? ` (${divisors.join(', ')})` : ''}`);
    if (divisorSum !== undefined && !prime) lines.push(`sum of divisors: ${divisorSum}`);
    return {
      text: withSteps(lines.join('\n'), prime ? [] : steps),
      data: {
        n: text, factorisation: product, prime, complete,
        factors: factors.map((f) => ({ prime: f.prime.toString(), power: f.power })),
        ...(complete ? {} : { unfactored: unfactored.toString() }),
        ...(divisorCount !== undefined ? { divisorCount: Number(divisorCount), divisorSum: divisorSum!.toString() } : {}),
        ...(divisors ? { divisors } : {}),
        steps,
      },
    };
  },
};

// ----- square, cube and n-th roots in simplest radical form -----

/** floor(√[k](value) × 10^places) / 10^places for value ≥ 0, exactly. */
function rootDigits(value: Q, k: bigint, places: number): Q {
  // √[k](n/d) = √[k](n·d^(k-1)) / d
  const scale = 10n ** BigInt(places);
  const radicand = value.n * value.d ** (k - 1n) * scale ** k;
  return q(bigRoot(radicand, k), value.d * scale);
}

const ROOT_NAME: Record<string, string> = { 2: 'square root', 3: 'cube root' };
const rootSign = (k: bigint) => (k === 2n ? '√' : k === 3n ? '∛' : k === 4n ? '∜' : `${superscript(k)}√`);

export const squareRoot: Engine = {
  id: 'calc-square-root',
  formula: {
    lines: ['r = x^(1 ÷ n)'],
    where: { r: 'the root: the number that gives x when raised to the power n', x: 'the number under the root', n: 'which root: 2 for a square root, 3 for a cube root' },
    assumes: [
      'The exact form takes every factor that appears n times out from under the root: √72 = √(6² × 2) = 6√2.',
      'An odd root of a negative number is negative, and an even root of one is imaginary.',
    ],
    inputs: { x: 'value', n: 'index' },
    results: { r: 'decimal' },
    cases: [{ value: '72' }, { value: '2', index: 3 }, { value: '0.5' }, { value: '1000', index: 4 }],
    // The test compares to 9 digits, so it leaves out a decimal asked for with fewer.
    covers: (args) => Number(args.value) >= 0 && args.digits >= 12,
  },
  params: {
    value: { type: 'string', required: true, description: 'The number under the root: a whole number, decimal or fraction, such as 72, 0.5 or 8/27.' },
    index: { type: 'number', default: 2, description: 'Which root: 2 for a square root, 3 for a cube root, up to 100.' },
    digits: { type: 'number', default: 20, description: 'Significant digits in the decimal value, 1 to 1000.' },
  },
  run({ value: input, index, digits }) {
    need(Number.isInteger(index) && index >= 2 && index <= 100, '"index" must be a whole number from 2 to 100');
    need(Number.isInteger(digits) && digits >= 1 && digits <= 1000, '"digits" must be a whole number from 1 to 1000');
    const value = readQ(String(input), 'value');
    const k = BigInt(index);
    const negative = value.n < 0n;
    const imaginary = negative && k % 2n === 0n;
    const a = qAbs(value);
    const sign = rootSign(k);
    const label = `${sign}${value.d === 1n && value.n >= 0n ? qText(value) : `(${qText(value)})`}`;
    const steps: string[] = [];
    const rational = exactRoot(a, k);
    if (rational && a.d !== 1n) steps.push(`${sign}${a.n} = ${rational.n} and ${sign}${a.d} = ${rational.d}, so ${sign}(${qText(a)}) = ${qText(rational)}`);
    // Make the radicand whole: √[k](n/d) = √[k](n·d^(k-1)) / d.
    const whole = a.n * a.d ** (k - 1n);
    if (a.d !== 1n && !rational) steps.push(`Make the denominator a perfect ${k === 2n ? 'square' : 'power'}: ${sign}(${qText(a)}) = ${sign}(${whole}) / ${a.d}`);
    need(whole.toString().length <= 60, 'The number is too large to simplify; use at most about 60 digits');
    let outside = 1n;
    let inside = 1n;
    if (rational) {
      outside = rational.n * a.d / rational.d;
    } else if (whole > 1n) {
      const { factors, unfactored } = factorise(whole);
      if (factors.length) steps.push(`Prime factors: ${whole} = ${factorText(factors)}${unfactored > 1n ? ` × ${unfactored}` : ''}`);
      for (const { prime, power } of factors) {
        outside *= prime ** BigInt(Math.floor(power / index));
        inside *= prime ** BigInt(power % index);
      }
      inside *= unfactored;
      if (outside > 1n) {
        const groups = index === 2 ? 'pairs' : `groups of ${index}`;
        steps.push(`Take ${groups} of equal factors outside the root: ${outside} outside, ${inside} left inside`);
      } else steps.push(`No factor appears ${index} times, so ${sign}${whole} does not simplify`);
    } else inside = whole;
    const coefficient = q(outside, a.d);
    const perfect = inside === 1n || whole === 0n;
    const cText = qText(coefficient);
    let exact = perfect ? cText
      : coefficient.n === 1n ? `${sign}${inside}${coefficient.d === 1n ? '' : `/${coefficient.d}`}`
        : `${coefficient.d === 1n ? cText : coefficient.n.toString()}${sign}${inside}${coefficient.d === 1n ? '' : `/${coefficient.d}`}`;
    if (whole === 0n) exact = '0';
    if (imaginary) {
      // 2i√2, i√2/2, 3i/2
      const at = exact.search(/[√∛∜/]|\d+√/);
      const lead = /^\d+/.exec(exact)?.[0] ?? '';
      exact = lead === '1' && exact === '1' ? 'i' : lead ? `${lead}i${exact.slice(lead.length)}` : at === 0 || at < 0 ? `i${exact}` : `${exact}i`;
    }
    else if (negative) exact = `-${exact}`;
    if (imaginary) steps.push(`A negative number has no real ${ROOT_NAME[index] ?? `${index}th root`}: ${label} = ${exact}`);
    else if (negative) steps.push(`An odd root of a negative number is negative: ${label} = ${exact}`);

    // The decimal, exactly truncated and then rounded to the requested significant digits.
    let decimal = '0';
    let decimalExact = true;
    if (whole !== 0n) {
      const guess = Math.abs(qNumber(a)) ** (1 / index);
      const magnitude = Number.isFinite(guess) && guess > 0 ? Math.floor(Math.log10(guess)) : Math.floor(a.n.toString().length / index);
      const places = Math.max(0, digits - magnitude + 3);
      const approx = rootDigits(a, k, places);
      decimalExact = perfect && qDecimal(coefficient, places).exact;
      decimal = decimalExact ? qDecimal(coefficient, places).text : qSigText(approx, digits);
      if (imaginary) decimal = `${decimal}i`;
      else if (negative) decimal = `-${decimal}`;
    }
    const head = `${label} = ${exact}${decimalExact ? '' : `\n≈ ${decimal}`}`;
    return {
      text: withSteps(head, perfect && !imaginary && !negative && a.d === 1n ? [] : steps),
      data: {
        exact, decimal, perfect, imaginary,
        coefficient: qText(coefficient), radicand: inside.toString(), index, steps,
      },
    };
  },
};

// ----- rounding -----

const METHODS = ['half-up', 'half-even', 'half-down', 'up', 'down', 'ceiling', 'floor'] as const;
type Method = (typeof METHODS)[number];

const floorBig = (a: Q): bigint => (a.n >= 0n ? a.n / a.d : -((-a.n + a.d - 1n) / a.d));

/** Round x (in units of the step) to a whole number by a method. */
function roundUnits(x: Q, method: Method): bigint {
  const low = floorBig(x);
  const frac = qSub(x, q(low));
  if (frac.n === 0n) return low;
  const high = low + 1n;
  const awayFromZero = x.n > 0n ? high : low;
  const towardsZero = x.n > 0n ? low : high;
  const half = qSub(frac, q(1n, 2n)).n; // < 0 below a half, 0 at a half, > 0 above
  switch (method) {
    case 'ceiling': return high;
    case 'floor': return low;
    case 'up': return awayFromZero;
    case 'down': return towardsZero;
    default:
      if (half < 0n) return low;
      if (half > 0n) return high;
      return method === 'half-up' ? awayFromZero : method === 'half-down' ? towardsZero : low % 2n === 0n ? low : high;
  }
}

/** Decimal places a fraction needs to be written exactly, or -1 if it never terminates. */
const decimalsIn = (a: Q): number => {
  let d = a.d;
  let twos = 0, fives = 0;
  while (d % 2n === 0n) { d /= 2n; twos++; }
  while (d % 5n === 0n) { d /= 5n; fives++; }
  return d === 1n ? Math.max(twos, fives) : -1;
};

const ordinal = (n: number) => (n === 1 ? 'first' : n === 2 ? 'second' : n === 3 ? 'third' : `${n}th`);

export const rounding: Engine = {
  id: 'calc-rounding',
  formula: [
    {
      title: 'Halves away from zero (half-up)',
      when: { method: 'half-up' },
      lines: ['y = floor(x × 10^p + 0.5) ÷ 10^p'],
      where: { y: 'the rounded number', x: 'the number to round, 0 or more', p: 'the decimal places to keep: 0 for a whole number, −1 for the nearest 10' },
      assumes: [
        'A negative number is rounded as if it were positive and keeps its sign, so −2.5 becomes −3.',
        'To round to the nearest multiple of a step instead, x is divided by the step, rounded to a whole number and multiplied back.',
        'Here floor rounds down to a whole number.',
      ],
      inputs: { x: 'value', p: 'places' },
      results: { y: 'resultNumber' },
      cases: [{ value: '3.14159', places: 2 }, { value: '1234.5678', places: 1 }, { value: '0.04567', places: 3 }, { value: '1234.5678', places: -2 }, { value: '2.675', places: 2 }, { value: '0.5', places: 0 }],
      covers: (args) => args.nearest === '' && Number(args.value) >= 0,
    },
    {
      title: 'Always up (ceiling)',
      when: { method: 'ceiling' },
      lines: ['y = ceil(x × 10^p) ÷ 10^p'],
      where: { y: 'the rounded number: the next step at or above x', x: 'the number to round', p: 'the decimal places to keep: 0 for a whole number, −1 for the nearest 10' },
      assumes: ['Here ceil rounds up to a whole number, so ceil(−2.5) is −2.'],
      inputs: { x: 'value', p: 'places' },
      results: { y: 'resultNumber' },
      cases: [{ value: '3.14159', places: 2, method: 'ceiling' }, { value: '1234.5678', places: 1, method: 'ceiling' }, { value: '-0.04567', places: 3, method: 'ceiling' }],
      covers: (args) => args.nearest === '',
    },
    {
      title: 'Always down (floor)',
      when: { method: 'floor' },
      lines: ['y = floor(x × 10^p) ÷ 10^p'],
      where: { y: 'the rounded number: the next step at or below x', x: 'the number to round', p: 'the decimal places to keep: 0 for a whole number, −1 for the nearest 10' },
      assumes: ['Here floor rounds down to a whole number, so floor(−2.5) is −3.'],
      inputs: { x: 'value', p: 'places' },
      results: { y: 'resultNumber' },
      cases: [{ value: '3.14159', places: 2, method: 'floor' }, { value: '1234.5678', places: 1, method: 'floor' }, { value: '-0.04567', places: 3, method: 'floor' }],
      covers: (args) => args.nearest === '',
    },
  ],
  params: {
    value: { type: 'string', required: true, description: 'The number to round, such as 3.14159, -2.5 or 1234.5678.' },
    places: { type: 'number', default: 2, description: 'Decimal places to keep; 0 rounds to a whole number and -1, -2 to the nearest 10, 100.' },
    nearest: { type: 'string', default: '', description: 'Round to the nearest multiple of this instead, such as 0.05, 5, 0.25 or 1/8; overrides places.' },
    method: {
      type: 'enum', values: METHODS, default: 'half-up',
      description: 'half-up: halves away from zero (the school rule); half-even: halves to the even digit (banker\'s rounding); half-down: halves towards zero; up: away from zero; down: towards zero (truncate); ceiling; floor.',
    },
  },
  run({ value: input, places, nearest, method }) {
    const value = readQ(String(input), 'value');
    let step: Q;
    let what: string;
    let shownPlaces: number;
    if (String(nearest).trim() !== '') {
      step = qAbs(readQ(String(nearest), 'nearest'));
      need(step.n !== 0n, '"nearest" must not be 0');
      what = `the nearest ${String(nearest).trim()}`;
      shownPlaces = decimalsIn(step);
    } else {
      need(Number.isInteger(places) && places >= -30 && places <= 100, '"places" must be a whole number from -30 to 100');
      step = places >= 0 ? q(1n, 10n ** BigInt(places)) : q(10n ** BigInt(-places));
      what = places > 0 ? `${places} decimal place${places === 1 ? '' : 's'}` : places === 0 ? 'the nearest whole number' : `the nearest ${10n ** BigInt(-places)}`;
      shownPlaces = Math.max(0, places);
    }
    const show = (x: Q) => (decimalsIn(x) < 0 ? qText(x) : qFixed(x, Math.max(shownPlaces, decimalsIn(x))));
    const units = qDiv(value, step);
    const resultOf = (m: Method) => qMul(q(roundUnits(units, m)), step);
    const result = resultOf(method as Method);
    const steps: string[] = [];
    const valueText = String(input).trim();
    const byPlaces = String(nearest).trim() === '';
    if (byPlaces && !qEq(result, value)) {
      // The digit after the last kept one decides.
      const scaled = qAbs(units);
      const kept = floorBig(scaled);
      const rest = qSub(scaled, q(kept));
      const decider = Number(floorBig(qMul(rest, q(10n))));
      const position = places > 0 ? `${ordinal(places)} decimal place` : places === 0 ? 'ones place' : `${10n ** BigInt(-places)}s place`;
      steps.push(`Keep the digits up to the ${position}; the next digit is ${decider}`);
      const half = qEq(rest, q(1n, 2n));
      const reason = method === 'half-up' || method === 'half-down' || method === 'half-even'
        ? half ? `the rest is exactly half way, so ${method === 'half-up' ? 'round away from zero' : method === 'half-down' ? 'round towards zero' : 'round to the even digit'}`
          : decider >= 5 ? 'it is 5 or more, so round up' : 'it is less than 5, so round down'
        : { up: 'rounding up always moves away from zero', down: 'rounding down always drops the extra digits', ceiling: 'the ceiling is the next value up', floor: 'the floor is the next value down' }[method as 'up'];
      steps.push(`${reason[0]!.toUpperCase()}${reason.slice(1)}: ${show(result)}`);
    } else if (!byPlaces) {
      const stepText = String(nearest).trim();
      steps.push(`Divide by ${stepText}: ${valueText} ÷ ${stepText} = ${qShow(units)}`);
      steps.push(`Round that to a whole number (${method}): ${roundUnits(units, method as Method)}`);
      steps.push(`Multiply back by ${stepText}: ${show(result)}`);
    }
    const all = Object.fromEntries(METHODS.map((m) => [m, show(resultOf(m))]));
    const head = `${valueText} rounded to ${what} = ${show(result)}`;
    return {
      text: withSteps(`${head}\n\nby method: ${METHODS.map((m) => `${m} ${all[m]}`).join(', ')}`, steps),
      data: { result: show(result), resultNumber: qNumber(result), method, roundedTo: what, allMethods: all, changed: !qEq(result, value) },
    };
  },
};

// ----- significant figures -----

export interface Measured {
  value: Q;
  /** Power of ten of the last significant digit. */
  last: number;
  /** Significant figures, or 0 for a value of zero. */
  figures: number;
  /** Trailing zeros of a whole number without a decimal point make the count ambiguous. */
  ambiguous: boolean;
  /** The digits as written, with their role. */
  digits: string;
  /** How a comma was read (thousands or decimal), when the number had one. */
  note?: string;
}

/**
 * Read a number as a measurement: "0.00450", "1200", "1200.", "6.020e23", "6.02 × 10^23". A comma is read as
 * readNumber reads it: between thousands groups (12,500) or as a decimal comma (0,004050), keeping every typed
 * digit, since trailing zeros count.
 */
export function measure(text: string): Measured {
  let input = String(text).trim().replace(/(?<=\d)_(?=\d)/g, '').replace(/−/g, '-');
  let note: string | undefined;
  const parts = /^(.*?)(\s*(?:[eE]|[x×*]\s*10\s*\^)\s*[+-]?\d+)?$/.exec(input)!;
  const head = parts[1]!;
  if (head.includes(',')) {
    const reading = readNumber(head, 'The value');
    const point = reading.fraction !== '' || head.endsWith('.') ? '.' : '';
    input = `${reading.negative ? '-' : ''}${reading.whole}${point}${reading.fraction}${parts[2] ?? ''}`;
    note = reading.note;
  }
  const match = /^([+-]?)(\d*)(\.?)(\d*)(?:\s*(?:[eE]|[x×*]\s*10\s*\^)\s*([+-]?\d+))?$/.exec(input);
  need(match && (match[2] || match[4]), `"${input.slice(0, 40)}" is not a number such as 0.00450, 1200, 6.02e23 or 6.02 × 10^23`);
  const [, sign, intPart = '', point, fracPart = '', exp] = match!;
  const exponent = exp ? Number(exp) : 0;
  need(Math.abs(exponent) <= 1000, 'The exponent is limited to ±1000');
  const all = intPart + fracPart;
  const value = qParse(`${sign}${intPart || '0'}.${fracPart || '0'}e${exponent}`)!;
  const firstNonZero = all.search(/[1-9]/);
  if (firstNonZero < 0) {
    // Zero: only the zeros after the decimal point count, and at least one.
    return { value: ZERO, last: -(fracPart.length) + exponent, figures: Math.max(1, fracPart.length), ambiguous: false, digits: all, note };
  }
  let lastIndex: number; // index in `all` of the last significant digit
  let ambiguous = false;
  if (point || fracPart) lastIndex = all.length - 1;
  else {
    const trimmed = intPart.replace(/0+$/, '');
    lastIndex = trimmed.length - 1;
    ambiguous = trimmed.length < intPart.length;
  }
  const figures = lastIndex - firstNonZero + 1;
  // Position of digit i: 10^(intPart.length - 1 - i + exponent)
  const last = intPart.length - 1 - lastIndex + exponent;
  return { value, last, figures, ambiguous, digits: all, note };
}

const figuresOf = (value: Q, last: number): number => (value.n === 0n ? 0 : qMagnitude(value) - last + 1);

/** Write a value to its significant figures in plain decimal, or in scientific form when that is needed to show them. */
function sigForm(value: Q, last: number): string {
  if (value.n === 0n) return last < 0 ? qFixed(ZERO, -last) : '0';
  const figures = figuresOf(value, last);
  if (figures <= 0) return '0';
  const rounded = qRound(value, -last);
  if (last <= 0) return qFixed(rounded, -last);
  // 1200 with 2 significant figures is fine as written; 1250 to 2 figures needs 1.3 × 10^3 to be unambiguous.
  const plain = qFixed(rounded, 0);
  const trailing = plain.length - plain.replace(/0+$/, '').length;
  return trailing === last ? plain : `${plain} (${scientific(rounded, figures)})`;
}

/** a × 10^n with `figures` significant figures. */
export function scientific(value: Q, figures: number): string {
  if (value.n === 0n) return '0';
  const { mantissa, exponent } = mantissaOf(value, figures);
  return `${mantissa} × 10^${exponent}`;
}

/**
 * The place of the last significant figure when `value` is rounded to `figures` figures: one place
 * further left when the rounding carries into a new digit (9.996 to 3 figures is 10.0, not 10.00).
 */
function lastPlace(value: Q, figures: number): number {
  const magnitude = qMagnitude(value);
  const last = magnitude - figures + 1;
  const rounded = qRound(value, -last);
  return rounded.n !== 0n && qMagnitude(rounded) > magnitude ? last + 1 : last;
}

function mantissaOf(value: Q, figures: number): { mantissa: string; exponent: number } {
  let rounded = qRound(value, figures - 1 - qMagnitude(value));
  let exponent = qMagnitude(rounded);
  const scaled = exponent >= 0 ? qDiv(rounded, q(10n ** BigInt(exponent))) : qMul(rounded, q(10n ** BigInt(-exponent)));
  return { mantissa: qFixed(scaled, Math.max(0, figures - 1)), exponent };
}

interface Node { value: Q; last: number; text: string }

/** Parse "2.50 * 3.1 + 4.0" into measured numbers, applying the significant-figure rules at each step. */
function sigExpression(source: string, steps: string[]): Node {
  const tokens = source.match(/\d*\.?\d+(?:[eE][+-]?\d+)?\.?|[-+*/()×÷]/g) ?? [];
  need(tokens.join('') === source.replace(/\s+/g, ''), 'Use numbers with + - * / and brackets only, such as 2.50 * 3.1 + 4.0');
  let i = 0;
  const peek = () => tokens[i];
  function expr(): Node {
    let left = term();
    while (peek() === '+' || peek() === '-') {
      const op = tokens[i++]!;
      const right = term();
      const value = op === '+' ? qAdd(left.value, right.value) : qSub(left.value, right.value);
      const last = Math.max(left.last, right.last);
      const place = last < 0 ? `${-last} decimal place${last === -1 ? '' : 's'}` : last === 0 ? 'the ones place' : `the ${10n ** BigInt(last)}s place`;
      const node = { value, last, text: qShow(value) };
      steps.push(`${left.text} ${op} ${right.text} = ${qShow(value)}: adding or subtracting keeps the fewest decimal places, so round to ${place}: ${sigForm(value, last)}`);
      left = node;
    }
    return left;
  }
  function term(): Node {
    let left = factor();
    while (peek() === '*' || peek() === '/' || peek() === '×' || peek() === '÷') {
      const op = tokens[i++]!;
      const right = factor();
      const divide = op === '/' || op === '÷';
      if (divide) need(right.value.n !== 0n, 'Division by zero');
      const value = divide ? qDiv(left.value, right.value) : qMul(left.value, right.value);
      const figures = Math.min(figuresOf(left.value, left.last), figuresOf(right.value, right.last));
      const last = value.n === 0n ? 0 : lastPlace(value, figures);
      steps.push(`${left.text} ${divide ? '÷' : '×'} ${right.text} = ${qShow(value)}: ${divide ? 'dividing' : 'multiplying'} keeps the fewest significant figures (${figures}): ${sigForm(value, last)}`);
      left = { value, last, text: qShow(value) };
    }
    return left;
  }
  function factor(): Node {
    const t = tokens[i++];
    need(t !== undefined, 'The expression ends too early');
    if (t === '(') {
      const inner = expr();
      need(tokens[i++] === ')', 'A bracket is not closed');
      return inner;
    }
    if (t === '-') { const inner = factor(); return { ...inner, value: qNeg(inner.value), text: `-${inner.text}` }; }
    const m = measure(t!);
    return { value: m.value, last: m.last, text: t! };
  }
  const result = expr();
  need(i === tokens.length, `Unexpected "${tokens[i]}"`);
  return result;
}

export const significantFigures: Engine = {
  id: 'calc-significant-figures',
  params: {
    input: { type: 'string', required: true, description: 'A number such as 0.004050, 1200 or 6.02e23 to count its significant figures, or a sum such as 2.50 * 3.1 + 4.0 to work it out by the significant-figure rules.' },
    round: { type: 'number', default: 0, description: 'Round the number to this many significant figures (1 to 100); 0 leaves it as it is.' },
  },
  run({ input, round }) {
    const source = String(input).trim();
    need(source !== '', '"input" is empty');
    need(Number.isInteger(round) && round >= 0 && round <= 100, '"round" must be a whole number from 0 to 100');
    const isExpression = /\d\s*[-+*/×÷(]|[)]/.test(source.replace(/^[+-]/, '').replace(/[eE][+-]/g, 'e').replace(/\s*[x×*]\s*10\s*\^/g, 'e'));
    if (isExpression) {
      const steps: string[] = [];
      const result = sigExpression(source, steps);
      const figures = figuresOf(result.value, result.last);
      const answer = sigForm(result.value, result.last);
      return {
        text: withSteps(`${source} = ${answer}\nsignificant figures: ${figures}\nunrounded: ${qShow(result.value)}`, steps),
        data: { result: answer.split(' ')[0], figures, unrounded: qShow(result.value), steps },
      };
    }
    const m = measure(source);
    const lines = [`${source} has ${m.figures} significant figure${m.figures === 1 ? '' : 's'}`];
    const rules: string[] = [];
    const first = m.digits.search(/[1-9]/);
    const lastNonZero = m.digits.length - 1 - [...m.digits].reverse().findIndex((ch) => ch !== '0');
    if (first > 0 && /[1-9]/.test(m.digits)) rules.push('Leading zeros only place the decimal point, so they do not count.');
    if (first >= 0 && m.digits.slice(first, lastNonZero + 1).includes('0')) rules.push('Zeros between non-zero digits always count.');
    if (first >= 0 && lastNonZero < m.digits.length - 1 && !m.ambiguous) rules.push('Trailing zeros count when the number has a decimal point.');
    if (m.ambiguous) rules.push(`Trailing zeros in a whole number without a decimal point are ambiguous; they are not counted here (write ${source}. or use scientific notation to show they are measured).`);
    if (m.value.n === 0n) rules.push('A zero value has as many significant figures as zeros after its decimal point.');
    const decimals = Math.max(0, -m.last);
    const sci = m.value.n === 0n ? '0' : scientific(m.value, m.figures);
    lines.push(`scientific notation: ${sci}`, `decimal places: ${decimals}`);
    let rounded: string | undefined;
    if (round > 0) {
      need(m.value.n !== 0n, 'Zero cannot be rounded to significant figures');
      rounded = sigForm(m.value, lastPlace(m.value, round));
      lines.push(`rounded to ${round} significant figure${round === 1 ? '' : 's'}: ${rounded}`);
    }
    if (m.ambiguous) lines.push(`range: ${m.figures} to ${m.figures + (m.digits.length - m.digits.replace(/0+$/, '').length)} significant figures, depending on whether the trailing zeros were measured`);
    return {
      text: `${lines.join('\n')}${rules.length ? `\n\nrules:\n${rules.map((r) => `- ${r}`).join('\n')}` : ''}`,
      ...(m.note ? { note: m.note } : {}),
      data: { figures: m.figures, decimals, scientific: sci, ambiguous: m.ambiguous, ...(rounded ? { rounded: rounded.split(' ')[0], roundedScientific: scientific(qRound(m.value, -(qMagnitude(m.value) - round + 1)), round) } : {}), rules, ...(m.note ? { note: m.note } : {}) },
    };
  },
};

// ----- scientific notation -----

/** The SI prefix for each power of a thousand; none for 10^0. */
const SI_PREFIXES: Record<number, string> = {
  [-30]: 'q (quecto)', [-27]: 'r (ronto)', [-24]: 'y (yocto)', [-21]: 'z (zepto)', [-18]: 'a (atto)', [-15]: 'f (femto)',
  [-12]: 'p (pico)', [-9]: 'n (nano)', [-6]: 'µ (micro)', [-3]: 'm (milli)', 3: 'k (kilo)', 6: 'M (mega)', 9: 'G (giga)',
  12: 'T (tera)', 15: 'P (peta)', 18: 'E (exa)', 21: 'Z (zetta)', 24: 'Y (yotta)', 27: 'R (ronna)', 30: 'Q (quetta)',
};

export const scientificNotation: Engine = {
  id: 'calc-scientific-notation',
  formula: {
    lines: ['n = floor(log10(|x|))'],
    where: { n: 'the power of ten in x = m × 10^n', x: 'the number, which is not 0' },
    assumes: [
      'The number in front, m, is x ÷ 10^n, which is at least 1 and under 10 once its sign is dropped.',
      'When rounding to fewer figures carries into a new digit, as 9.996 to three figures gives 10.0, n is one more.',
      'Engineering notation lowers n to a multiple of 3, which leaves the number in front at least 1 and under 1000.',
      'Here log10 is the logarithm to the base 10 and floor rounds down to a whole number.',
    ],
    inputs: { x: 'value' },
    results: { n: 'exponent' },
    cases: [{ value: '602200000000000000000000' }, { value: '0.000123' }, { value: '45600' }, { value: '-0.0789' }],
    covers: (args) => args.figures === 0 && Number(args.value) !== 0,
  },
  params: {
    value: { type: 'string', required: true, description: 'A number in any form: 602200000000000000000000, 0.000123, 6.022e23 or 6.022 × 10^23.' },
    figures: { type: 'number', default: 0, description: 'Significant figures to round to (1 to 100); 0 keeps the significant figures of the number as written.' },
  },
  run({ value: input, figures }) {
    need(Number.isInteger(figures) && figures >= 0 && figures <= 100, '"figures" must be a whole number from 0 to 100');
    const m = measure(String(input));
    if (m.value.n === 0n) return out({ scientific: '0', eNotation: '0', engineering: '0', decimal: '0', exponent: 0, figures: m.figures });
    const keep = figures || m.figures;
    const { mantissa, exponent } = mantissaOf(m.value, keep);
    const rounded = qRound(m.value, keep - 1 - qMagnitude(m.value));
    // Engineering notation: the exponent is a multiple of 3.
    const engExponent = Math.floor(exponent / 3) * 3;
    const engMantissa = qMul(qDiv(rounded, exponent >= 0 ? q(10n ** BigInt(exponent)) : q(1n, 10n ** BigInt(-exponent))), q(10n ** BigInt(exponent - engExponent)));
    const engPlaces = Math.max(0, keep - 1 - (exponent - engExponent));
    const engineering = `${qFixed(engMantissa, engPlaces)} × 10^${engExponent}`;
    const lastPlace = qMagnitude(rounded) - keep + 1;
    const decimal = lastPlace < 0 ? qFixed(rounded, -lastPlace) : qFixed(rounded, 0);
    const siPrefix = Math.abs(engExponent) > 30 ? 'none (SI prefixes run from quecto, 10^-30, to quetta, 10^30)' : SI_PREFIXES[engExponent];
    const result = {
      scientific: `${mantissa} × 10^${exponent}`,
      superscript: `${mantissa} × 10${superscript(exponent)}`,
      eNotation: `${mantissa}e${exponent}`,
      engineering,
      ...(siPrefix ? { siPrefix } : {}),
      decimal,
      exponent,
      figures: keep,
    };
    return m.note ? { ...out({ ...result, note: m.note }), note: m.note } : out(result);
  },
};

// ----- percent error -----

export const percentError: Engine = {
  id: 'calc-percent-error',
  formula: {
    lines: ['error = |m − a| ÷ |a| × 100'],
    where: { error: 'the percent error', m: 'the measured value', a: 'the accepted value' },
    assumes: ['The sign is dropped: the error says how far off the measurement is, not which way. The result also gives it signed.'],
    inputs: { m: 'measured', a: 'accepted' },
    results: { error: 'percentError' },
    cases: [{ measured: '9.6', accepted: '9.81' }, { measured: '102.4', accepted: '100' }, { measured: '0.0821', accepted: '0.08206' }, { measured: '-4.1', accepted: '-4.2' }],
  },
  params: {
    measured: { type: 'string', required: true, description: 'The experimental or measured value, such as 9.6.' },
    accepted: { type: 'string', required: true, description: 'The accepted, true or theoretical value, such as 9.81; not 0.' },
  },
  run({ measured: m, accepted: a }) {
    const measured = readQ(String(m), 'measured');
    const accepted = readQ(String(a), 'accepted');
    need(accepted.n !== 0n, '"accepted" must not be 0: percent error divides by it');
    const difference = qSub(measured, accepted);
    const relative = qDiv(difference, qAbs(accepted));
    const percent = qMul(relative, q(100n));
    const absPercent = qAbs(percent);
    const show = (x: Q) => (qDecimal(x, 12).exact ? qDecimal(x, 12).text : String(qApprox(x)));
    // Lead with 4 significant figures (whole digits are kept), as a lab report would quote it; the long figure follows.
    const figuresFor = (x: Q) => Math.max(4, qMagnitude(x) + 1);
    const short = (x: Q) => (x.n === 0n ? '0' : qMagnitude(x) >= 12 ? show(x)
      : qSigText(x, figuresFor(x)).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, ''));
    const rounded = short(absPercent) !== show(absPercent);
    const bracket = (text: string) => (text.startsWith('-') ? `(${text})` : text);
    const steps = [
      `Difference: measured - accepted = ${qShow(measured)} - ${bracket(qShow(accepted))} = ${show(difference)}`,
      `Divide by the accepted value's size: ${show(difference)} ÷ ${qShow(qAbs(accepted))} = ${show(relative)}`,
      `Multiply by 100 and drop the sign: |${show(percent)}|% = ${show(absPercent)}%`,
    ];
    const direction = difference.n > 0n ? 'above' : difference.n < 0n ? 'below' : 'equal to';
    return {
      text: withSteps(`percent error: ${short(absPercent)}%${rounded ? ` (to ${figuresFor(absPercent)} significant figures; unrounded ${show(absPercent)}%)` : ''}\nsigned: ${short(percent)}% (the measurement is ${direction} the accepted value)\nabsolute error: ${show(qAbs(difference))}`, steps),
      data: {
        percentError: qApprox(absPercent), percentErrorRounded: short(absPercent), signedPercent: qApprox(percent),
        absoluteError: qApprox(qAbs(difference)), relativeError: qApprox(qAbs(relative)), steps,
      },
    };
  },
};

// ----- sums of series -----

const MAX_TERMS = 1_000_000;
const MAX_EXACT_TERMS = 20_000;
/** Whole-number terms past MAX_EXACT_TERMS are added exactly while each stays under 2^4096. */
const HUGE_TERM = 1n << 4096n;

/** The single-letter variable an expression uses, from the usual index names. */
function indexVariable(expression: string, given: string): string {
  if (given.trim()) {
    need(/^[a-z]$/i.test(given.trim()), '"variable" must be a single letter such as n, k or i');
    return given.trim().toLowerCase();
  }
  const names = new Set((expression.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []).map((n) => n.toLowerCase()));
  for (const candidate of ['n', 'k', 'i', 'j', 'x', 'r', 'm', 't']) if (names.has(candidate)) return candidate;
  return 'n';
}

export const summation: Engine = {
  id: 'calc-summation',
  params: {
    expression: { type: 'string', required: true, description: 'The term to add up, in terms of the index: "n^2", "1/k^2", "2i + 1", "(1/2)^n". 2n and 3(n + 1) are read as products.' },
    from: { type: 'number', default: 1, description: 'First value of the index (a whole number).' },
    to: { type: 'number', required: true, description: `Last value of the index (a whole number); at most ${MAX_TERMS.toLocaleString('en')} terms.` },
    variable: { type: 'string', default: '', description: 'The index letter; found from the expression when empty (n, k, i, j or x).' },
  },
  run({ expression, from, to, variable }) {
    need(Number.isSafeInteger(from) && Number.isSafeInteger(to), '"from" and "to" must be whole numbers');
    need(to >= from, '"to" must be at least "from"');
    const count = to - from + 1;
    need(count <= MAX_TERMS, `At most ${MAX_TERMS.toLocaleString('en')} terms`);
    const name = indexVariable(String(expression), String(variable));
    const source = String(expression).trim();
    let exact: Q | undefined;
    const termsShown: string[] = [];
    {
      // Exact fractions for up to MAX_EXACT_TERMS terms; a longer sum is exact when every term is a
      // whole number (those add quickly however many there are: Σ n^3 to 1,000,000).
      try {
        const parsed = parseWith(source, RATIONAL, { variables: [name], implicit: true });
        // A term that cannot be worked out (1/(n - 3) at n = 3) is named, so the range can be changed.
        const f = (scope: Record<string, Q>) => {
          try {
            return parsed(scope);
          } catch (error) {
            if (error instanceof Inexact || !(error instanceof ToolError)) throw error;
            const k = qText(scope[name]!);
            const what = error.message === 'Division by zero' ? 'divides by zero' : `fails: ${error.message}`;
            throw new ToolError(`The term for ${name} = ${k} ${what}; start after it, stop before it or change the term`);
          }
        };
        let sum = ZERO;
        let whole = 0n;
        let k = from;
        for (; k <= to && count <= MAX_EXACT_TERMS; k++) {
          const term = f({ [name]: q(BigInt(k)) });
          if (termsShown.length < 6 || k === to) termsShown.push(qText(term));
          sum = qAdd(sum, term);
          if (sum.d.toString().length > 3000) throw new Inexact('denominators too large');
        }
        for (; k <= to; k++) {
          const term = f({ [name]: q(BigInt(k)) });
          if (term.d !== 1n) throw new Inexact('a term is a fraction');
          if (term.n > HUGE_TERM || term.n < -HUGE_TERM) throw new Inexact('a term is too large');
          if (termsShown.length < 6 || k === to) termsShown.push(qText(term));
          whole += term.n;
        }
        if (whole !== 0n) sum = qAdd(sum, q(whole));
        exact = sum;
      } catch (error) {
        if (!(error instanceof Inexact)) throw error;
        termsShown.length = 0;
      }
    }
    let value: number;
    if (exact) value = qNumber(exact);
    else {
      const f = compile(source, { variables: [name], implicit: true });
      // Kahan summation keeps the rounding error of a long sum small.
      let sum = 0, carry = 0;
      for (let k = from; k <= to; k++) {
        let term: number;
        try {
          term = f({ [name]: k });
        } catch (error) {
          if (!(error instanceof ToolError) || !/division by zero/i.test(error.message)) throw error;
          throw new ToolError(`The term for ${name} = ${k} divides by zero; start after it, stop before it or change the term`);
        }
        need(Number.isFinite(term), `The term is not a finite number at ${name} = ${k}`);
        if (termsShown.length < 6 || k === to) termsShown.push(String(clean(term)));
        const y = term - carry;
        const t = sum + y;
        carry = (t - sum) - y;
        sum = t;
      }
      value = clean(sum);
    }
    const expansion = count <= 7 ? termsShown.join(' + ') : `${termsShown.slice(0, 5).join(' + ')} + ... + ${termsShown.at(-1)}`;
    const sumText = exact ? qText(exact) : String(value);
    const decimal = exact && exact.d !== 1n ? qShow(exact) : undefined;
    const lines = [
      `Σ ${source} for ${name} = ${from} to ${to} = ${sumText}${decimal ? ` ≈ ${decimal}` : ''}`,
      `terms: ${count}`,
      `expanded: ${expansion.replace(/\+ -/g, '- ')}`,
    ];
    if (!exact) lines.push(`computed in floating point (${count > MAX_EXACT_TERMS ? `over ${MAX_EXACT_TERMS.toLocaleString('en')} terms that are not all whole numbers` : 'the terms are not all exact fractions'})`);
    return {
      text: lines.join('\n'),
      data: { sum: exact ? qText(exact) : value, decimal: value, terms: count, exact: !!exact, variable: name },
    };
  },
};

// ----- exact big-number arithmetic -----

export const bigNumber: Engine = {
  id: 'calc-big-number',
  params: {
    input: { type: 'text', required: true, description: 'An expression with whole numbers, decimals and fractions of any length: + - * / ^ ! and brackets, with abs, mod, gcd, lcm, ncr, npr, floor, ceil, min, max and exact roots such as sqrt(144). "17 mod 5", "17 % 5" and mod(17, 5) are the remainder (with the sign of the divisor, as in Python); % is never percent here. Commas between thousands (1,000,000) are read outside brackets.' },
    decimals: { type: 'number', default: 50, description: 'Decimal places to show when the result is not a whole number, 0 to 10000.' },
  },
  run({ input, decimals }) {
    need(Number.isInteger(decimals) && decimals >= 0 && decimals <= 10_000, '"decimals" must be a whole number from 0 to 10000');
    let value: Q;
    // Outside brackets a comma can only separate thousands, so 1,000,000 is read as 1000000 (and said so);
    // inside them it separates arguments, as in gcd(12, 18).
    let depth = 0;
    let note: string | undefined;
    const source = String(input).replace(/[()]|(?<![\d.])[1-9]\d{0,2}(?:,\d{3})+(?!\d)/g, (part) => {
      if (part === '(' || part === ')') { depth += part === '(' ? 1 : -1; return part; }
      if (depth > 0) throw new ToolError(`"${part}" inside brackets is ambiguous: write ${part.replaceAll(',', '')} for one number, or put a space after each comma that separates arguments (${part.replaceAll(',', ', ')})`);
      note ??= `Read ${part} as ${part.replaceAll(',', '')}, the commas separating thousands.`;
      return part.replaceAll(',', '');
    });
    try {
      value = parseWith(source, RATIONAL, { implicit: false, modOperator: true })();
    } catch (error) {
      if (error instanceof Inexact) throw new ToolError(`${error.message}; this calculator works only with exact values, so use scientific-calculator for that`);
      if (error instanceof ToolError && /\d,\d/.test(source)) throw new ToolError(`${error.message}; use a point for decimals (1.5), and commas only between groups of three digits (1,000,000)`);
      throw error;
    }
    const whole = value.d === 1n;
    const digits = (value.n < 0n ? -value.n : value.n).toString().length;
    if (whole) {
      const text = value.n.toString();
      const grouped = text.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
      return {
        text: `${text}\ndigits: ${digits}${digits > 4 ? `\ngrouped: ${grouped}` : ''}`,
        ...(note ? { note } : {}),
        data: { result: text, digits, whole: true, ...(digits > 15 ? { scientific: scientific(value, 15) } : {}), ...(note ? { note } : {}) },
      };
    }
    const { text: decimal, exact } = qDecimal(value, decimals);
    const recurring = qRecurring(value, Math.min(decimals, 200));
    const whole_ = (value.n < 0n ? -value.n : value.n) / value.d;
    const mixed = whole_ === 0n ? qText(value) : `${value.n < 0n ? '-' : ''}${whole_} ${((value.n < 0n ? -value.n : value.n) % value.d)}/${value.d}`;
    const lines = [`${qText(value)}`, `decimal: ${decimal}${exact ? '' : '...'}`];
    if (!exact && !recurring.endsWith('...')) lines.push(`recurring: ${recurring}`);
    if (whole_ !== 0n) lines.push(`mixed number: ${mixed}`);
    return {
      text: lines.join('\n'),
      ...(note ? { note } : {}),
      data: { result: qText(value), decimal, decimalExact: exact, ...(recurring.endsWith('...') ? {} : { recurring }), numerator: value.n.toString(), denominator: value.d.toString(), whole: false, ...(note ? { note } : {}) },
    };
  },
};

// ----- binary, octal and hex arithmetic -----

const BASES = { 2: 'binary', 8: 'octal', 10: 'decimal', 16: 'hex' } as const;
const PREFIX: Record<string, number> = { '0b': 2, '0o': 8, '0x': 16 };
const BIN_OPS = ['add', 'subtract', 'multiply', 'divide', 'modulo', 'and', 'or', 'xor', 'shift-left', 'shift-right', 'not'] as const;
const SYMBOL: Record<string, string> = { add: '+', subtract: '-', multiply: '×', divide: '÷', modulo: 'mod', and: 'AND', or: 'OR', xor: 'XOR', 'shift-left': '<<', 'shift-right': '>>' };

function readInBase(text: string, base: number, name: string): bigint {
  let t = String(text).trim().replace(/[\s_]/g, '').toLowerCase();
  let negative = false;
  if (t.startsWith('-')) { negative = true; t = t.slice(1); }
  const prefix = PREFIX[t.slice(0, 2)];
  if (prefix) { base = prefix; t = t.slice(2); }
  const digits = '0123456789abcdef'.slice(0, base);
  need(t.length > 0 && [...t].every((ch) => digits.includes(ch)), `"${name}" is not a ${BASES[base as keyof typeof BASES]} number (digits ${digits.split('').join(' ')}): "${String(text).trim().slice(0, 40)}"`);
  need(t.length <= 4096, `"${name}" is limited to 4096 digits`);
  let value = 0n;
  const b = BigInt(base);
  for (const ch of t) value = value * b + BigInt(parseInt(ch, 16));
  return negative ? -value : value;
}

const inBase = (n: bigint, base: number) => (n < 0n ? `-${(-n).toString(base)}` : n.toString(base)).toUpperCase();

export const binaryCalculator: Engine = {
  id: 'calc-binary',
  params: {
    a: { type: 'string', required: true, description: 'First number, in the chosen base; a 0b, 0o or 0x prefix overrides it.' },
    operation: { type: 'enum', values: BIN_OPS, default: 'add', description: 'Arithmetic (add, subtract, multiply, divide with remainder, modulo) or bitwise (and, or, xor, shift-left, shift-right, not).', valueLabels: { and: 'AND', or: 'OR', xor: 'XOR', not: 'NOT', 'shift-left': 'Shift left (<<)', 'shift-right': 'Shift right (>>)' } },
    b: { type: 'string', default: '', description: 'Second number (for shifts, the number of places, in decimal); not used by not.' },
    base: { type: 'enum', values: ['2', '8', '10', '16'], default: '2', description: 'Base the numbers are written in: 2 (binary), 8 (octal), 10 or 16 (hex).', valueLabels: { 2: '2 (binary)', 8: '8 (octal)', 10: '10 (decimal)', 16: '16 (hex)' } },
    bits: { type: 'number', default: 8, description: 'Width for not, in bits (1 to 4096): not flips this many bits.' },
  },
  run({ a: aText, operation, b: bText, base: baseText, bits }) {
    const base = Number(baseText);
    const a = readInBase(aText, base, 'a');
    const op = operation as (typeof BIN_OPS)[number];
    let b = 0n;
    if (op === 'shift-left' || op === 'shift-right') {
      need(/^\d+$/.test(String(bText).trim()), 'For a shift, "b" is the number of places, a whole number in decimal');
      b = BigInt(String(bText).trim());
      need(b <= 4096n, 'Shifts are limited to 4096 places');
    } else if (op !== 'not') {
      need(String(bText).trim() !== '', `"b" is needed for ${op}`);
      b = readInBase(bText, base, 'b');
    }
    if (['and', 'or', 'xor', 'not'].includes(op)) need(a >= 0n && b >= 0n, 'Bitwise operations take numbers 0 or greater');
    let result: bigint;
    let remainder: bigint | undefined;
    switch (op) {
      case 'add': result = a + b; break;
      case 'subtract': result = a - b; break;
      case 'multiply': result = a * b; break;
      case 'divide':
        need(b !== 0n, 'Division by zero');
        result = a / b; remainder = a % b; break;
      case 'modulo':
        need(b !== 0n, 'Division by zero');
        result = ((a % b) + b) % b; break;
      case 'and': result = a & b; break;
      case 'or': result = a | b; break;
      case 'xor': result = a ^ b; break;
      case 'shift-left': result = a << b; break;
      case 'shift-right': result = a >> b; break;
      default: {
        need(Number.isInteger(bits) && bits >= 1 && bits <= 4096, '"bits" must be a whole number from 1 to 4096');
        need(a < 1n << BigInt(bits), `"a" does not fit in ${bits} bits`);
        result = ~a & ((1n << BigInt(bits)) - 1n);
      }
    }
    const show = (n: bigint) => inBase(n, base);
    const expression = op === 'not' ? `NOT ${show(a)}` : op.startsWith('shift') ? `${show(a)} ${SYMBOL[op]} ${b}` : `${show(a)} ${SYMBOL[op]} ${show(b)}`;
    const lines = [`${expression} = ${show(result)}${remainder !== undefined ? ` remainder ${show(remainder)}` : ''}`];
    lines.push(`binary: ${inBase(result, 2)}`, `octal: ${inBase(result, 8)}`, `decimal: ${result}`, `hex: ${inBase(result, 16)}`);
    // Column working for addition of non-negative numbers, with the carries above.
    let working: string | undefined;
    if (op === 'add' && a >= 0n && b >= 0n && result.toString(base).length <= 64) {
      const width = result.toString(base).length;
      const sa = a.toString(base).toUpperCase().padStart(width);
      const sb = b.toString(base).toUpperCase().padStart(width);
      let carry = 0;
      const carries: string[] = [];
      for (let i = width - 1; i >= 0; i--) {
        const da = sa[i] === ' ' ? 0 : parseInt(sa[i]!, base);
        const db = sb[i] === ' ' ? 0 : parseInt(sb[i]!, base);
        const sum = da + db + carry;
        carry = sum >= base ? 1 : 0;
        carries.unshift(i > 0 && carry ? '1' : ' ');
      }
      const carryRow = carries.slice(1).concat(' ').join('');
      working = [`  ${carryRow.trimEnd() ? carryRow : ''}`.trimEnd(), `  ${sa}`, `+ ${sb}`, `  ${'-'.repeat(width)}`, `  ${result.toString(base).toUpperCase()}`].filter((line, i) => i > 0 || line.trim()).join('\n');
    }
    return {
      text: working ? `${lines.join('\n')}\n\ncolumn addition (carries on top):\n${working}` : lines.join('\n'),
      data: {
        result: show(result), ...(remainder !== undefined ? { remainder: show(remainder) } : {}),
        binary: inBase(result, 2), octal: inBase(result, 8), decimal: result.toString(), hex: inBase(result, 16),
      },
    };
  },
};

