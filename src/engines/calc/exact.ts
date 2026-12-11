// Exact fractions of BigInts, always in lowest terms with a positive denominator,
// for the equation solver and the long-division working.
import { ToolError } from '../../registry.ts';
import { gcdBig } from './util.ts';

export interface Q {
  n: bigint;
  d: bigint;
}

export function q(n: bigint, d = 1n): Q {
  if (d === 0n) throw new ToolError('Division by zero');
  if (d < 0n) { n = -n; d = -d; }
  const g = gcdBig(n, d);
  return g > 1n ? { n: n / g, d: d / g } : { n, d };
}

export const ZERO: Q = { n: 0n, d: 1n };
export const ONE: Q = { n: 1n, d: 1n };
export const qAdd = (a: Q, b: Q): Q => q(a.n * b.d + b.n * a.d, a.d * b.d);
export const qSub = (a: Q, b: Q): Q => q(a.n * b.d - b.n * a.d, a.d * b.d);
export const qMul = (a: Q, b: Q): Q => q(a.n * b.n, a.d * b.d);
export const qDiv = (a: Q, b: Q): Q => q(a.n * b.d, a.d * b.n);
export const qNeg = (a: Q): Q => ({ n: -a.n, d: a.d });
export const qIsZero = (a: Q): boolean => a.n === 0n;
export const qEq = (a: Q, b: Q): boolean => a.n === b.n && a.d === b.d;
export const qAbs = (a: Q): Q => (a.n < 0n ? qNeg(a) : a);

/** "3", "-7/2". */
export const qText = (a: Q): string => (a.d === 1n ? a.n.toString() : `${a.n}/${a.d}`);

/** The nearest double, to 12 significant digits. */
export function qNumber(a: Q): number {
  const value = Number(a.n) / Number(a.d);
  if (Number.isFinite(value)) return Number(value.toPrecision(12)) + 0;
  // Very large parts: scale down before dividing.
  const shift = BigInt(Math.max(a.n.toString().length, a.d.toString().length) - 300);
  const scale = 10n ** (shift > 0n ? shift : 0n);
  return Number((Number(a.n / scale) / Number(a.d / scale)).toPrecision(12)) + 0;
}

/** Read "12", "-3.25", ".5" or "1e3" exactly. */
export function qParse(text: string): Q | null {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d{1,3}))?$/.exec(text.trim());
  if (!match) return null;
  const [, sign, whole = '', fraction = '', exponent] = match;
  if (whole === '' && fraction === '') return null;
  let n = BigInt(whole + fraction);
  let d = 10n ** BigInt(fraction.length);
  const exp = exponent ? Number(exponent) : 0;
  if (exp >= 0) n *= 10n ** BigInt(exp);
  else d *= 10n ** BigInt(-exp);
  return q(sign === '-' ? -n : n, d);
}

/** A double as an exact fraction of its shortest decimal form (0.1 is 1/10, not the binary value). */
export function qFromNumber(x: number): Q {
  const parsed = qParse(String(x));
  if (!parsed) throw new ToolError(`${x} is not a finite number`);
  return parsed;
}

/** Largest k with k^2 dividing n, found by trial division up to `limit`; returns [k, n / k^2]. */
export function squareFactor(n: bigint, limit = 100_000n): [bigint, bigint] {
  let outside = 1n;
  let inside = n;
  for (let p = 2n; p <= limit && p * p <= inside; p += p === 2n ? 1n : 2n) {
    while (inside % (p * p) === 0n) {
      inside /= p * p;
      outside *= p;
    }
  }
  // What is left may itself be a perfect square of a prime above the limit.
  const root = bigSqrt(inside);
  if (root * root === inside && inside > 1n) return [outside * root, 1n];
  return [outside, inside];
}

/** Floor of the square root of a non-negative BigInt. */
export function bigSqrt(n: bigint): bigint {
  if (n < 2n) return n;
  // Start at or above the root, so Newton's steps fall straight to it: the float guess is
  // only safe below 2^53, where it is within one of the true root.
  let x = n <= BigInt(Number.MAX_SAFE_INTEGER) ? BigInt(Math.floor(Math.sqrt(Number(n)))) + 1n : 1n << BigInt(Math.ceil(n.toString(2).length / 2));
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) break;
    x = y;
  }
  while (x * x > n) x--;
  while ((x + 1n) * (x + 1n) <= n) x++;
  return x;
}

export const lcmBig = (a: bigint, b: bigint): bigint => (a / gcdBig(a, b)) * b;
