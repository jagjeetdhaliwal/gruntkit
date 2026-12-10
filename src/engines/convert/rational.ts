// Exact arithmetic on fractions of BigInts, so that conversions built from
// exact definitions (1 in = 25.4 mm) never pick up binary floating-point error.

export interface Rational {
  n: bigint;
  /** Always positive. */
  d: bigint;
}

/** Read a decimal literal such as "-12.5", ".5" or "1.6e-19". */
export function parseDecimal(text: string): Rational | null {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(text.trim());
  if (!match) return null;
  const [, sign, whole = '', fraction = '', exponent] = match;
  if (whole === '' && fraction === '') return null;
  let n = BigInt(whole + fraction);
  let d = 10n ** BigInt(fraction.length);
  const exp = exponent ? Number(exponent) : 0;
  if (Math.abs(exp) > 400) return null;
  if (exp >= 0) n *= 10n ** BigInt(exp);
  else d *= 10n ** BigInt(-exp);
  return { n: sign === '-' ? -n : n, d };
}

/** Evaluate a product such as "0.45359237*2000" or "1852/3600". */
export function parseFactor(expression: string): Rational {
  let result: Rational = { n: 1n, d: 1n };
  for (const [, op, literal] of expression.matchAll(/([*/]?)([^*/]+)/g)) {
    const value = parseDecimal(literal!);
    if (!value || value.n === 0n) throw new Error(`Bad factor: ${expression}`);
    result = op === '/' ? div(result, value) : mul(result, value);
  }
  return result;
}

export const add = (a: Rational, b: Rational): Rational => ({ n: a.n * b.d + b.n * a.d, d: a.d * b.d });
export const sub = (a: Rational, b: Rational): Rational => ({ n: a.n * b.d - b.n * a.d, d: a.d * b.d });
export const mul = (a: Rational, b: Rational): Rational => ({ n: a.n * b.n, d: a.d * b.d });
export const div = (a: Rational, b: Rational): Rational =>
  b.n < 0n ? { n: -a.n * b.d, d: a.d * -b.n } : { n: a.n * b.d, d: a.d * b.n };

/**
 * Write a fraction as a decimal with at most `digits` significant digits,
 * rounding half away from zero. `exact` says whether any rounding happened.
 */
export function formatRational(value: Rational, digits: number): { text: string; exact: boolean } {
  if (value.n === 0n) return { text: '0', exact: true };
  const negative = value.n < 0n;
  const n = negative ? -value.n : value.n;
  const d = value.d;
  const pow = (e: number) => 10n ** BigInt(e);

  // Largest e with 10^e <= n/d.
  let e = n.toString().length - d.toString().length;
  const atLeast = (exp: number) => (exp >= 0 ? n >= d * pow(exp) : n * pow(-exp) >= d);
  if (!atLeast(e)) e--;

  const scale = digits - 1 - e;
  const top = scale >= 0 ? n * pow(scale) : n;
  const bottom = scale >= 0 ? d : d * pow(-scale);
  let q = top / bottom;
  const rem = top % bottom;
  if (rem * 2n >= bottom) q++;
  if (q === pow(digits)) { q /= 10n; e++; }

  const all = q.toString();
  const sign = negative ? '-' : '';
  const strip = (whole: string, fraction: string) => {
    const kept = fraction.replace(/0+$/, '');
    return kept ? `${whole}.${kept}` : whole;
  };
  let text: string;
  if (e >= 21 || e < -9) text = `${strip(all.slice(0, 1), all.slice(1))}e${e}`;
  else if (e >= digits - 1) text = all + '0'.repeat(e - digits + 1);
  else if (e >= 0) text = strip(all.slice(0, e + 1), all.slice(e + 1));
  else text = strip('0', '0'.repeat(-e - 1) + all);
  return { text: sign + text, exact: rem === 0n };
}
