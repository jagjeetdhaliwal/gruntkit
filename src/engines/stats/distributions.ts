// The distributions the statistical tests need: Student's t, chi-square and F, through the
// regularised incomplete beta and gamma functions. Continued fractions by the modified Lentz
// method keep about 14 significant digits, also in the tails.
import { normalCdf, normalQuantile, normalSf } from '../calc/probability.ts';

export { normalCdf, normalQuantile, normalSf };

const LANCZOS = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];

/** ln Γ(x) for x > 0, by the Lanczos approximation (g = 7). */
export function lnGamma(x: number): number {
  if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lnGamma(1 - x);
  const z = x - 1;
  let a = LANCZOS[0]!;
  const t = z + 7.5;
  for (let i = 1; i < 9; i++) a += LANCZOS[i]! / (z + i);
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(a);
}

const TINY = 1e-300;
const EPS = 1e-16;

function betaFraction(a: number, b: number, x: number): number {
  const qab = a + b, qap = a + 1, qam = a - 1;
  let c = 1, d = 1 - (qab * x) / qap;
  d = Math.abs(d) < TINY ? TINY : d;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 10000; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d; d = Math.abs(d) < TINY ? TINY : d;
    c = 1 + aa / c; c = Math.abs(c) < TINY ? TINY : c;
    d = 1 / d; h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d; d = Math.abs(d) < TINY ? TINY : d;
    c = 1 + aa / c; c = Math.abs(c) < TINY ? TINY : c;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < EPS) break;
  }
  return h;
}

/** Stirling's series for ln Γ(x) - ((x - 0.5) ln x - x + ln √(2π)), for x >= 10. */
function stirlingCorrection(x: number): number {
  const r = 1 / (x * x);
  return (1 / 12 - r * (1 / 360 - r * (1 / 1260 - r * (1 / 1680 - r / 1188)))) / x;
}

/**
 * ln B(a, b). With a large argument, ln Γ(a + b) - ln Γ(a) cancels nearly all its digits (at a = 5e8 the
 * terms are about 1e10, so only some 6 digits survive); the large-argument parts are then combined
 * analytically (as R's lbeta does).
 */
export function lnBeta(a: number, b: number): number {
  const p = Math.max(a, b), q = Math.min(a, b);
  if (p < 10) return lnGamma(a) + lnGamma(b) - lnGamma(a + b);
  const share = q / (p + q);
  if (q >= 10) {
    const correction = stirlingCorrection(p) + stirlingCorrection(q) - stirlingCorrection(p + q);
    // ln(p / (p + q)) is log1p(-share), and ln(q / (p + q)) is ln(share).
    return -0.5 * Math.log(q) + 0.5 * Math.log(2 * Math.PI) + correction + (p - 0.5) * Math.log1p(-share) + q * Math.log(share);
  }
  const correction = stirlingCorrection(p) - stirlingCorrection(p + q);
  return lnGamma(q) + correction + q - q * Math.log(p + q) + (p - 0.5) * Math.log1p(-share);
}

/** The regularised incomplete beta function I_x(a, b); give y = 1 - x when it is known more exactly than 1 - x computes. */
export function betaInc(x: number, a: number, b: number, y?: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  // With y given, ln x is log1p(-y): when x is near 1, its own rounding times a large a would swamp the result.
  const front = Math.exp(-lnBeta(a, b) + a * (y === undefined ? Math.log(x) : Math.log1p(-y)) + b * (y === undefined ? Math.log1p(-x) : Math.log(y)));
  if (x < (a + 1) / (a + b + 2)) {
    // With x near 1 and a large (Student's t with many degrees of freedom), the fraction in x loses about
    // a * 1e-16 of its relative precision; the fraction in the exact complement y does not, and is used
    // when its result is not so small that 1 - (its complement) would cancel.
    if (y !== undefined && y < 0.5) {
      const viaComplement = 1 - (front * betaFraction(b, a, y)) / b;
      if (viaComplement >= 1e-3 && viaComplement <= 1) return viaComplement;
    }
    return (front * betaFraction(a, b, x)) / a;
  }
  return 1 - (front * betaFraction(b, a, y ?? 1 - x)) / b;
}

/** The upper regularised gamma function Q(a, x) = Γ(a, x) / Γ(a). */
export function gammaQ(a: number, x: number): number {
  if (x <= 0) return 1;
  const lead = -x + a * Math.log(x) - lnGamma(a);
  if (x < a + 1) {
    let sum = 1 / a, term = sum;
    for (let n = 1; n < 10000; n++) {
      term *= x / (a + n);
      sum += term;
      if (Math.abs(term) < Math.abs(sum) * EPS) break;
    }
    return 1 - sum * Math.exp(lead);
  }
  let b = x + 1 - a, c = 1 / TINY, d = 1 / b, h = d;
  for (let i = 1; i < 10000; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b; d = Math.abs(d) < TINY ? TINY : d;
    c = b + an / c; c = Math.abs(c) < TINY ? TINY : c;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < EPS) break;
  }
  return Math.exp(lead) * h;
}

/** P(T > t) for Student's t with df degrees of freedom. */
export function tSf(t: number, df: number): number {
  // t² / (df + t²) is passed as well: with many degrees of freedom, 1 - df / (df + t²) would lose its digits.
  const tail = 0.5 * betaInc(df / (df + t * t), df / 2, 0.5, (t * t) / (df + t * t));
  return t >= 0 ? tail : 1 - tail;
}

export const tCdf = (t: number, df: number): number => tSf(-t, df);

/** The t with P(T < t) = p. */
export function tQuantile(p: number, df: number): number {
  if (p === 0.5) return 0;
  if (p < 0.5) return -tQuantile(1 - p, df);
  // Bracket, then bisect on the upper tail, which keeps its digits.
  const target = 1 - p;
  let lo = 0, hi = 1;
  while (tSf(hi, df) > target) hi *= 2;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (tSf(mid, df) > target) lo = mid; else hi = mid;
    if (hi - lo <= 1e-15 * hi) break;
  }
  return (lo + hi) / 2;
}

/** P(X > x) for chi-square with k degrees of freedom. */
export const chiSquareSf = (x: number, k: number): number => (x <= 0 ? 1 : gammaQ(k / 2, x / 2));

/** P(X > x) for F with (d1, d2) degrees of freedom. */
export const fSf = (x: number, d1: number, d2: number): number => (x <= 0 ? 1 : betaInc(d2 / (d2 + d1 * x), d2 / 2, d1 / 2));

/** P(X < x) for F, accurate in the lower tail. */
export const fCdf = (x: number, d1: number, d2: number): number => (x <= 0 ? 0 : betaInc((d1 * x) / (d1 * x + d2), d1 / 2, d2 / 2));
