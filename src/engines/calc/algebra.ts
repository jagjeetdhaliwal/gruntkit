// Algebra beyond one equation: roots of polynomials up to degree 10, matrices,
// complex numbers, vectors and arithmetic or geometric sequences. Fractions stay
// exact throughout; only irrational roots and angles fall back to decimals.
import { ToolError, type Engine } from '../../registry.ts';
import { clean, need } from './util.ts';
import {
  ONE, ZERO, lcmBig, q, qAbs, qAdd, qDiv, qEq, qIsZero, qMul, qNeg, qNumber, qSub, qText, type Q,
} from './exact.ts';
import { Inexact, MAX_RESULT_DIGITS, RATIONAL, exactRoot, parseWith, qDecimal, qPow, qShow, readQ, readSuperscripts, sqrtExact, surd, type NumberKind } from './exact-expr.ts';
import { factorise, withSteps } from './numeric.ts';
import { gcdBig } from './util.ts';

const br = (x: Q) => (x.n < 0n || x.d !== 1n ? `(${qText(x)})` : qText(x));

// ----- polynomials -----

/** Coefficients, constant first. */
type Poly = Q[];

const MAX_DEGREE = 10;

function trim(p: Poly): Poly {
  const out = [...p];
  while (out.length > 1 && qIsZero(out.at(-1)!)) out.pop();
  return out;
}

function polyEval(p: Poly, x: Q): Q {
  let acc = ZERO;
  for (let i = p.length - 1; i >= 0; i--) acc = qAdd(qMul(acc, x), p[i]!);
  return acc;
}

/** Divide by (x - r); the remainder is assumed zero. */
function deflate(p: Poly, r: Q): Poly {
  const n = p.length - 1;
  const out: Q[] = new Array(n);
  let carry = ZERO;
  for (let i = n; i >= 1; i--) {
    carry = qAdd(p[i]!, qMul(carry, r));
    out[i - 1] = carry;
  }
  return out;
}

/** "2x^3 - x + 1/2" */
export function polyText(p: Poly, name = 'x'): string {
  const parts: string[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const c = p[i]!;
    if (qIsZero(c)) continue;
    const size = qAbs(c);
    const power = i === 0 ? '' : i === 1 ? name : `${name}^${i}`;
    const body = i === 0 ? qText(size) : qEq(size, ONE) ? power : size.d === 1n ? `${qText(size)}${power}` : `(${qText(size)})${power}`;
    parts.push(parts.length === 0 ? (c.n < 0n ? `-${body}` : body) : `${c.n < 0n ? ' - ' : ' + '}${body}`);
  }
  return parts.join('') || '0';
}

/** Read "x^3 - 6x^2 + 11x - 6 = 0" (any one letter) or coefficients "1, -6, 11, -6", highest power first. */
function readPolynomial(input: string): { poly: Poly; name: string } {
  const text = readSuperscripts(String(input).trim());
  need(text !== '', 'Give a polynomial such as x^3 - 6x^2 + 11x - 6 or its coefficients 1, -6, 11, -6');
  if (/^[-+\d\s./,;]+$/.test(text) && /[,;]|\d\s+[-+]?\d/.test(text)) {
    const coefficients = text.split(/[\s,;]+/).filter(Boolean).map((part, i) => readQ(part, `coefficient ${i + 1}`));
    need(coefficients.length >= 2 && coefficients.length <= MAX_DEGREE + 1, `Give 2 to ${MAX_DEGREE + 1} coefficients`);
    return { poly: trim(coefficients.reverse()), name: 'x' };
  }
  const sides = text.split('=');
  need(sides.length <= 2, 'Use at most one "="');
  const letters = new Set((text.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []).map((w) => w.toLowerCase()).filter((w) => w.length === 1));
  need(letters.size <= 1, `Use one unknown only (found ${[...letters].join(', ')})`);
  const name = [...letters][0] ?? 'x';
  const parse = (side: string) => parseWith(side, RATIONAL, { variables: [name], implicit: true });
  const left = parse(sides[0]!);
  const right = sides[1] !== undefined ? parse(sides[1]) : () => ZERO;
  const f = (x: Q) => {
    try {
      return qSub(left({ [name]: x }), right({ [name]: x }));
    } catch (error) {
      if (error instanceof Inexact || /Division by zero/.test((error as Error).message)) throw new ToolError(`This is not a polynomial in ${name} with rational coefficients`);
      throw error;
    }
  };
  // Interpolate through 11 points (enough for degree 10), then check at others.
  const xs = Array.from({ length: MAX_DEGREE + 1 }, (_, i) => q(BigInt(i + 1)));
  const ys = xs.map(f);
  const coef = [...ys];
  for (let j = 1; j < xs.length; j++) {
    for (let i = xs.length - 1; i >= j; i--) coef[i] = qDiv(qSub(coef[i]!, coef[i - 1]!), qSub(xs[i]!, xs[i - j]!));
  }
  let poly: Poly = [coef[xs.length - 1]!];
  for (let k = xs.length - 2; k >= 0; k--) {
    // poly = poly·(x - x_k) + coef_k
    const next: Q[] = new Array(poly.length + 1).fill(ZERO);
    poly.forEach((c, i) => {
      next[i + 1] = qAdd(next[i + 1]!, c);
      next[i] = qSub(next[i]!, qMul(c, xs[k]!));
    });
    next[0] = qAdd(next[0]!, coef[k]!);
    poly = next;
  }
  poly = trim(poly);
  for (const x of [q(-1n), q(-7n, 3n), q(1n, 2n), q(17n)]) {
    need(qEq(polyEval(poly, x), f(x)), `This is not a polynomial of degree ${MAX_DEGREE} or less in ${name}`);
  }
  return { poly, name };
}

function divisors(n: bigint): bigint[] | undefined {
  n = n < 0n ? -n : n;
  if (n === 0n) return undefined;
  if (n.toString().length > 30) return undefined;
  const { factors, unfactored } = factorise(n, 200_000);
  if (unfactored !== 1n) return undefined;
  let list = [1n];
  for (const { prime, power } of factors) {
    const next: bigint[] = [];
    for (const d of list) for (let k = 0, pk = 1n; k <= power; k++, pk *= prime) next.push(d * pk);
    list = next;
    if (list.length > 5000) return undefined;
  }
  return list;
}

/** "(x - 2)", "(2x + 1)", "x" */
const linearFactor = (r: Q, name: string): string =>
  r.n === 0n ? name : `(${r.d === 1n ? '' : r.d}${name} ${r.n < 0n ? '+' : '-'} ${r.n < 0n ? -r.n : r.n})`;

interface Complex { re: number; im: number }

/** Every root of a polynomial with float coefficients, by the Durand-Kerner iteration with Newton polishing. */
function numericRoots(coefficients: number[]): Complex[] {
  const n = coefficients.length - 1;
  const lead = coefficients[n]!;
  const a = coefficients.map((c) => c / lead);
  const evalAt = (z: Complex, poly = a): Complex => {
    let re = 0, im = 0;
    for (let i = poly.length - 1; i >= 0; i--) {
      const r = re * z.re - im * z.im + poly[i]!;
      im = re * z.im + im * z.re;
      re = r;
    }
    return { re, im };
  };
  const div = (x: Complex, y: Complex): Complex => {
    const d = y.re * y.re + y.im * y.im;
    return { re: (x.re * y.re + x.im * y.im) / d, im: (x.im * y.re - x.re * y.im) / d };
  };
  const radius = 1 + Math.max(...a.slice(0, n).map(Math.abs));
  let roots: Complex[] = Array.from({ length: n }, (_, k) => {
    const angle = (2 * Math.PI * k) / n + 0.4;
    return { re: radius * 0.5 * Math.cos(angle), im: radius * 0.5 * Math.sin(angle) };
  });
  for (let iter = 0; iter < 2000; iter++) {
    let moved = 0;
    roots = roots.map((z, i) => {
      let denom: Complex = { re: 1, im: 0 };
      roots.forEach((w, j) => {
        if (j === i) return;
        const d = { re: z.re - w.re, im: z.im - w.im };
        denom = { re: denom.re * d.re - denom.im * d.im, im: denom.re * d.im + denom.im * d.re };
      });
      const step = div(evalAt(z), denom);
      moved = Math.max(moved, Math.hypot(step.re, step.im) / Math.max(1, Math.hypot(z.re, z.im)));
      return { re: z.re - step.re, im: z.im - step.im };
    });
    if (moved < 1e-15) break;
  }
  // A few Newton steps on each root.
  const derivative = a.slice(1).map((c, i) => c * (i + 1));
  return roots.map((z) => {
    for (let k = 0; k < 5; k++) {
      const d = evalAt(z, derivative);
      if (d.re === 0 && d.im === 0) break;
      const step = div(evalAt(z), d);
      if (!Number.isFinite(step.re) || !Number.isFinite(step.im)) break;
      z = { re: z.re - step.re, im: z.im - step.im };
    }
    return z;
  });
}

const fmtComplex = ({ re, im }: Complex): string => {
  const r = clean(re), i = clean(Math.abs(im));
  if (i === 0) return String(r);
  const imag = `${i === 1 ? '' : i}i`;
  return r === 0 ? `${im < 0 ? '-' : ''}${imag}` : `${r} ${im < 0 ? '-' : '+'} ${imag}`;
};

interface Root { exact?: string; value: number | string; real: boolean; multiplicity: number }

export interface PolySolution { roots: Root[]; steps: string[]; factored: string }

/** p = d × quotient + remainder, for polynomials with coefficients from the constant up. */
function polyDivide(p: Poly, d: Poly): { quotient: Poly; remainder: Poly } {
  const rest = [...p];
  const quotient: Q[] = new Array(Math.max(1, p.length - d.length + 1)).fill(ZERO);
  for (let k = p.length - d.length; k >= 0; k--) {
    const factor = qDiv(rest[k + d.length - 1]!, d.at(-1)!);
    quotient[k] = factor;
    d.forEach((c, i) => { rest[k + i] = qSub(rest[k + i]!, qMul(factor, c)); });
  }
  return { quotient, remainder: trim(rest.slice(0, d.length - 1)) };
}

/**
 * A factor A x² + B x + C (whole numbers, A > 0, no common factor) of a whole-number polynomial,
 * from a pair of its numerical roots: x² - (r1 + r2)x + r1 r2 scaled by a divisor A of the leading
 * coefficient and rounded, then kept only when it divides p exactly.
 */
function quadraticFactor(p: Poly): Poly | undefined {
  if (p.length > 11) return undefined;
  const leads = divisors(p.at(-1)!.n);
  if (!leads || leads.length > 64) return undefined;
  const found = numericRoots(p.map(qNumber));
  for (let i = 0; i < found.length; i++) {
    for (let j = i + 1; j < found.length; j++) {
      const [z, w] = [found[i]!, found[j]!];
      const sum = { re: z.re + w.re, im: z.im + w.im };
      const product = { re: z.re * w.re - z.im * w.im, im: z.re * w.im + z.im * w.re };
      if (Math.abs(sum.im) > 1e-6 * Math.max(1, Math.abs(sum.re)) || Math.abs(product.im) > 1e-6 * Math.max(1, Math.abs(product.re))) continue;
      for (const lead of leads) {
        const a = Number(lead);
        const [b, c] = [Math.round(-a * sum.re), Math.round(a * product.re)];
        if (!Number.isSafeInteger(b) || !Number.isSafeInteger(c)) continue;
        if (Math.abs(-a * sum.re - b) > 1e-6 * Math.max(1, Math.abs(b)) || Math.abs(a * product.re - c) > 1e-6 * Math.max(1, Math.abs(c))) continue;
        const g = gcdBig(gcdBig(lead, BigInt(b < 0 ? -b : b)), BigInt(c < 0 ? -c : c)) || 1n;
        const quad = [q(BigInt(c) / g), q(BigInt(b) / g), q(lead / g)];
        if (polyDivide(p, quad).remainder.every(qIsZero)) return quad;
      }
    }
  }
  return undefined;
}

/** Solve p(x) = 0: rational roots by the rational root theorem, quadratics in surds, the rest numerically. */
export function solvePolynomial(original: Poly, name: string): PolySolution {
  const steps: string[] = [];
  const roots: Root[] = [];
  let p = trim(original);
  const degree = p.length - 1;
  // Whole-number coefficients with no common factor.
  const l = p.reduce((acc, c) => lcmBig(acc, c.d), 1n);
  let ints = p.map((c) => (c.n * l) / c.d);
  const g = ints.reduce((acc, c) => gcdBig(acc, c), 0n) || 1n;
  ints = ints.map((c) => c / g);
  p = ints.map((c) => q(c));
  const factors: string[] = [];
  const addRoot = (r: Q) => {
    const existing = roots.find((root) => root.exact === qText(r));
    if (existing) existing.multiplicity++;
    else roots.push({ exact: qText(r), value: qNumber(r), real: true, multiplicity: 1 });
    factors.push(linearFactor(r, name));
  };
  let zeroCount = 0;
  while (p.length > 1 && qIsZero(p[0]!)) { p = p.slice(1); addRoot(ZERO); zeroCount++; }
  if (zeroCount) steps.push(`The constant term is 0, so ${name} = 0 is a root${zeroCount > 1 ? ` (${zeroCount} times)` : ''}; factor out ${name}${zeroCount > 1 ? `^${zeroCount}` : ''}`);
  if (p.length > 2) {
    const tops = divisors(p[0]!.n);
    const bottoms = divisors(p.at(-1)!.n);
    if (tops && bottoms && tops.length * bottoms.length <= 20_000) {
      steps.push(`Rational root theorem: any fraction root is ±(a factor of ${p[0]!.n < 0n ? -p[0]!.n : p[0]!.n}) / (a factor of ${p.at(-1)!.n < 0n ? -p.at(-1)!.n : p.at(-1)!.n})`);
      const seen = new Set<string>();
      const candidates: Q[] = [];
      for (const top of tops) for (const bottom of bottoms) {
        for (const sign of [1n, -1n]) {
          const c = q(sign * top, bottom);
          if (!seen.has(qText(c))) { seen.add(qText(c)); candidates.push(c); }
        }
      }
      candidates.sort((x, y) => qNumber(qAbs(x)) - qNumber(qAbs(y)) || qNumber(y) - qNumber(x));
      for (const c of candidates) {
        while (p.length > 1 && qIsZero(polyEval(p, c))) {
          const quotient = deflate(p, c).map((x) => qDiv(x, q(c.d)));
          steps.push(`p(${qText(c)}) = 0, so ${name} = ${qText(c)} is a root; divide by ${linearFactor(c, name)} to get ${polyText(quotient, name)}`);
          p = quotient;
          addRoot(c);
        }
        if (p.length <= 2) break;
      }
    }
  }
  if (p.length === 2) {
    const r = qDiv(qNeg(p[0]!), p[1]!);
    steps.push(`${polyText(p, name)} = 0 gives ${name} = ${qText(r)}`);
    p = [qDiv(p[1]!, q(r.d))];
    addRoot(r);
  }
  const solveQuadratic = (quad: Poly) => {
    const [c, b, a] = quad as [Q, Q, Q];
    const disc = qSub(qMul(b, b), qMul(q(4n), qMul(a, c)));
    steps.push(`Quadratic formula on ${polyText(quad, name)}: discriminant b² - 4ac = ${qText(disc)}`);
    const center = qDiv(qNeg(b), qMul(q(2n), a));
    const spread = surd(qDiv(qAbs(disc), qMul(q(4n), qMul(a, a))));
    const den = lcmBig(center.d, spread.coefficient.d);
    const A = (center.n * den) / center.d;
    const B = (spread.coefficient.n * den) / spread.coefficient.d;
    const imaginary = disc.n < 0n;
    const unit = imaginary ? 'i' : '';
    const rootPart = spread.radicand === 1n ? '' : `√${spread.radicand}`;
    const bText = `${B === 1n && (unit || rootPart) ? '' : B}${unit}${rootPart}`;
    const make = (sign: '+' | '-') => {
      const body = A === 0n ? `${sign === '-' ? '-' : ''}${bText}` : `${A} ${sign} ${bText}`;
      return den === 1n ? body : A === 0n ? `${body}/${den}` : `(${body})/${den}`;
    };
    const cv = qNumber(center), sv = qNumber(spread.coefficient) * Math.sqrt(Number(spread.radicand));
    for (const sign of ['-', '+'] as const) {
      roots.push(imaginary
        ? { exact: make(sign), value: fmtComplex({ re: cv, im: sign === '-' ? -sv : sv }), real: false, multiplicity: 1 }
        : { exact: make(sign), value: clean(cv + (sign === '-' ? -sv : sv)), real: true, multiplicity: 1 });
    }
  };
  // With no fraction roots left, look for factors x² + bx + c with whole-number coefficients (found
  // from pairs of numerical roots, then checked by exact division), so x^4 - 5x^2 + 6 splits into
  // (x^2 - 2)(x^2 - 3) and its roots come out in surds.
  const quadratics: Poly[] = [];
  while (p.length > 3) {
    const quad = quadraticFactor(p);
    if (!quad) break;
    const { quotient } = polyDivide(p, quad);
    steps.push(`${polyText(p, name)} = (${polyText(quad, name)})(${polyText(quotient, name)})`);
    quadratics.push(quad);
    p = quotient;
  }
  if (quadratics.length && p.length === 3) {
    const content = p.reduce((acc, c) => gcdBig(acc, c.n), 0n) * (p.at(-1)!.n < 0n ? -1n : 1n);
    const last = p.map((c) => qDiv(c, q(content)));
    quadratics.push(last);
    p = [q(content)];
  }
  quadratics.sort((x, y) => (polyText(x, name) < polyText(y, name) ? -1 : 1));
  for (const quad of quadratics) {
    solveQuadratic(quad);
    factors.push(`(${polyText(quad, name)})`);
  }
  if (p.length === 3) {
    solveQuadratic(p);
  } else if (p.length > 3) {
    steps.push(`${polyText(p, name)} has no fraction roots${quadratics.length ? ' or further quadratic factors' : ''}, so its roots are found numerically`);
    const found = numericRoots(p.map(qNumber));
    const scaleOf = Math.max(1, ...found.map((z) => Math.hypot(z.re, z.im)));
    for (const z of found.sort((x, y) => Number(Math.abs(x.im) >= 1e-9 * scaleOf) - Number(Math.abs(y.im) >= 1e-9 * scaleOf) || x.re - y.re || x.im - y.im)) {
      const real = Math.abs(z.im) < 1e-9 * scaleOf;
      roots.push(real ? { value: clean(z.re), real: true, multiplicity: 1 } : { value: fmtComplex(z), real: false, multiplicity: 1 });
    }
  }
  // original = (g / l) × Π(factors) × p, where p has whole-number coefficients.
  let constant = qDiv(q(g), q(l));
  let restText = '';
  if (p.length === 1) constant = qMul(constant, p[0]!);
  else {
    const content = p.reduce((acc, c) => gcdBig(acc, c.n), 0n) * (p.at(-1)!.n < 0n ? -1n : 1n);
    constant = qMul(constant, q(content));
    restText = `(${polyText(p.map((c) => qDiv(c, q(content))), name)})`;
  }
  const grouped = new Map<string, number>();
  for (const f of factors) grouped.set(f, (grouped.get(f) ?? 0) + 1);
  const body = [...grouped].map(([f, k]) => (k === 1 ? f : `${f}^${k}`)).join('') + restText;
  const constantText = qEq(constant, ONE) ? '' : qEq(constant, q(-1n)) ? '-' : br(constant);
  const factored = degree === 0 ? qText(original[0]!) : `${constantText}${body}`;
  return { roots, steps, factored };
}

export const polynomialRoots: Engine = {
  id: 'calc-polynomial-roots',
  params: {
    input: { type: 'string', required: true, description: `A polynomial or equation in one letter, such as "x^3 - 6x^2 + 11x - 6 = 0" or "2x^3 = x + 1", or its coefficients from the highest power down, such as "1, -6, 11, -6"; degree 1 to ${MAX_DEGREE}.` },
  },
  run({ input }) {
    const { poly, name } = readPolynomial(String(input));
    const degree = poly.length - 1;
    need(degree >= 1, 'The polynomial is a constant, so it has no roots to find');
    const standard = `${polyText(poly, name)} = 0`;
    const solution = solvePolynomial(poly, name);
    const steps = [`Standard form: ${standard}`, ...solution.steps];
    const extra: Record<string, unknown> = {};
    if (degree === 3) {
      const [d, c, b, a] = poly as [Q, Q, Q, Q];
      const disc = qSub(qAdd(qSub(qMul(q(18n), qMul(qMul(a, b), qMul(c, d))), qMul(q(4n), qMul(qMul(b, b), qMul(b, d)))), qMul(qMul(b, b), qMul(c, c))),
        qAdd(qMul(q(4n), qMul(a, qMul(qMul(c, c), c))), qMul(q(27n), qMul(qMul(a, a), qMul(d, d)))));
      const nature = disc.n > 0n ? 'three different real roots' : disc.n === 0n ? 'a repeated root, all roots real' : 'one real root and two complex conjugate roots';
      steps.splice(1, 0, `Cubic discriminant Δ = 18abcd - 4b³d + b²c² - 4ac³ - 27a²d² = ${qText(disc)}, so there ${disc.n > 0n ? 'are' : 'is'} ${nature}`);
      extra.discriminant = qText(disc);
      extra.nature = nature;
    }
    const lines = [standard, `degree: ${degree}`];
    for (const root of solution.roots) {
      const exact = root.exact && root.exact !== String(root.value) ? `${root.exact}${root.real ? ` ≈ ${root.value}` : ` ≈ ${root.value}`}` : String(root.value);
      lines.push(`${name} = ${exact}${root.multiplicity > 1 ? ` (multiplicity ${root.multiplicity})` : ''}`);
    }
    lines.push(`factored: ${solution.factored}`);
    return {
      text: withSteps(lines.join('\n'), steps),
      data: {
        standardForm: standard, degree, coefficients: [...poly].reverse().map(qText),
        roots: solution.roots.map((r) => ({ ...(r.exact ? { exact: r.exact } : {}), value: r.value, real: r.real, multiplicity: r.multiplicity })),
        realRoots: solution.roots.filter((r) => r.real).map((r) => r.value),
        factored: solution.factored, ...extra, steps,
      },
    };
  },
};

// ----- matrices -----

type Matrix = Q[][];
const MAX_SIZE = 10;

function readMatrix(text: string, name: string): Matrix {
  const source = String(text).trim().replace(/\]\s*,\s*\[/g, ';').replace(/[[\]]/g, '');
  need(source !== '', `"${name}" is empty; give rows on separate lines or separated by ";", such as "1 2; 3 4"`);
  const rows = source.split(/\s*[;\n]\s*/).filter(Boolean).map((row, i) =>
    row.split(/[\s,]+/).filter(Boolean).map((cell, j) => readQ(cell, `${name} row ${i + 1}, column ${j + 1}`)));
  need(rows.length <= MAX_SIZE && rows.every((row) => row.length <= MAX_SIZE), `Matrices are limited to ${MAX_SIZE} × ${MAX_SIZE}`);
  need(rows.every((row) => row.length === rows[0]!.length), `Every row of "${name}" needs the same number of entries`);
  return rows;
}

export function matrixText(m: Matrix): string {
  const cells = m.map((row) => row.map(qText));
  const widths = cells[0]!.map((_, j) => Math.max(...cells.map((row) => row[j]!.length)));
  return cells.map((row) => `[ ${row.map((cell, j) => cell.padStart(widths[j]!)).join('  ')} ]`).join('\n');
}

const identity = (n: number): Matrix => Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? ONE : ZERO)));
const transpose = (m: Matrix): Matrix => m[0]!.map((_, j) => m.map((row) => row[j]!));
function multiply(a: Matrix, b: Matrix): Matrix {
  need(a[0]!.length === b.length, `Cannot multiply a ${a.length} × ${a[0]!.length} matrix by a ${b.length} × ${b[0]!.length} one: the columns of A must match the rows of B`);
  return a.map((row) => b[0]!.map((_, j) => row.reduce((acc, value, k) => qAdd(acc, qMul(value, b[k]![j]!)), ZERO)));
}

/** Row-reduce to reduced row echelon form, recording each row operation. */
function rref(m: Matrix, steps?: string[], limit = 40): { matrix: Matrix; rank: number; det: Q; swaps: number } {
  const a = m.map((row) => [...row]);
  const rows = a.length, cols = a[0]!.length;
  let r = 0;
  let det = ONE;
  let swaps = 0;
  const log = (text: string) => { if (steps && steps.length < limit) steps.push(text); else if (steps && steps.length === limit) steps.push('... further row operations omitted'); };
  for (let c = 0; c < cols && r < rows; c++) {
    const pivot = a.findIndex((row, i) => i >= r && !qIsZero(row[c]!));
    if (pivot < 0) { if (c < rows) det = ZERO; continue; }
    if (pivot !== r) { [a[r], a[pivot]] = [a[pivot]!, a[r]!]; swaps++; log(`Swap R${r + 1} and R${pivot + 1}`); }
    const p = a[r]![c]!;
    det = qMul(det, p);
    if (!qEq(p, ONE)) { a[r] = a[r]!.map((x) => qDiv(x, p)); log(`R${r + 1} ÷ ${br(p)}`); }
    for (let i = 0; i < rows; i++) {
      if (i === r || qIsZero(a[i]![c]!)) continue;
      const f = a[i]![c]!;
      a[i] = a[i]!.map((x, j) => qSub(x, qMul(f, a[r]![j]!)));
      log(`R${i + 1} ${f.n < 0n ? '+' : '-'} ${qEq(qAbs(f), ONE) ? '' : `${qText(qAbs(f))} × `}R${r + 1}`);
    }
    r++;
  }
  if (r < Math.min(rows, cols)) det = ZERO;
  return { matrix: a, rank: r, det: swaps % 2 ? qNeg(det) : det, swaps };
}

function determinant(m: Matrix, steps: string[]): Q {
  const n = m.length;
  if (n === 1) return m[0]![0]!;
  if (n === 2) {
    const [[a, b], [c, d]] = m as [[Q, Q], [Q, Q]];
    const det = qSub(qMul(a, d), qMul(b, c));
    steps.push(`det = ad - bc = ${br(a)} × ${br(d)} - ${br(b)} × ${br(c)} = ${qText(qMul(a, d))} - ${br(qMul(b, c))} = ${qText(det)}`);
    return det;
  }
  if (n === 3) {
    const minors = [0, 1, 2].map((j) => {
      const rest = m.slice(1).map((row) => row.filter((_, k) => k !== j));
      return qSub(qMul(rest[0]![0]!, rest[1]![1]!), qMul(rest[0]![1]!, rest[1]![0]!));
    });
    const terms = minors.map((minor, j) => qMul(qMul(m[0]![j]!, minor), j === 1 ? q(-1n) : ONE));
    steps.push('Expand along the first row: det = a₁₁·M₁₁ - a₁₂·M₁₂ + a₁₃·M₁₃, where each M is the 2 × 2 determinant left after deleting that row and column');
    minors.forEach((minor, j) => steps.push(`M₁${'₁₂₃'[j]} = ${qText(minor)}, so the term is ${j === 1 ? `-(${br(m[0]![j]!)} × ${br(minor)})` : `${br(m[0]![j]!)} × ${br(minor)}`} = ${qText(terms[j]!)}`));
    const det = terms.reduce(qAdd, ZERO);
    steps.push(`det = ${terms.map(qText).join(' + ').replace(/\+ -/g, '- ')} = ${qText(det)}`);
    return det;
  }
  steps.push('Row-reduce; the determinant is the product of the pivots (the numbers each row is divided by), with the sign flipped for each row swap');
  const { det } = rref(m, steps);
  steps.push(`det = ${qText(det)}`);
  return det;
}

function inverse(m: Matrix, steps?: string[]): Matrix {
  const n = m.length;
  need(m.every((row) => row.length === n), 'Only a square matrix has an inverse');
  const augmented = m.map((row, i) => [...row, ...identity(n)[i]!]);
  steps?.push('Row-reduce [A | I]; when the left half becomes I, the right half is A⁻¹');
  const { matrix, rank } = rref(augmented, steps);
  need(rank === n && matrix.every((row, i) => qEq(row[i]!, ONE)), 'The matrix is singular (its determinant is 0), so it has no inverse');
  return matrix.map((row) => row.slice(n));
}

/** Characteristic polynomial det(λI - A), constant first, by the Faddeev-LeVerrier recurrence. */
function characteristic(m: Matrix): Poly {
  const n = m.length;
  const coefficients: Q[] = new Array(n + 1).fill(ZERO);
  coefficients[n] = ONE;
  let M = identity(n).map((row) => row.map(() => ZERO));
  for (let k = 1; k <= n; k++) {
    const AM = multiply(m, M);
    M = AM.map((row, i) => row.map((x, j) => (i === j ? qAdd(x, coefficients[n - k + 1]!) : x)));
    const trace = multiply(m, M).reduce((acc, row, i) => qAdd(acc, row[i]!), ZERO);
    coefficients[n - k] = qDiv(qNeg(trace), q(BigInt(k)));
  }
  return coefficients;
}

const MATRIX_OPS = ['determinant', 'inverse', 'transpose', 'rank', 'rref', 'trace', 'eigenvalues', 'multiply', 'add', 'subtract', 'power', 'scale'] as const;

export const matrixCalculator: Engine = {
  id: 'calc-matrix',
  params: {
    a: { type: 'text', required: true, description: 'Matrix A, one row per line or rows separated by ";", entries by spaces or commas: "1 2; 3 4". Fractions and decimals are fine; at most 10 × 10.' },
    operation: { type: 'enum', values: MATRIX_OPS, default: 'determinant', description: 'What to work out: determinant, inverse, transpose, rank, rref (reduced row echelon form), trace, eigenvalues, A × B (multiply), A + B, A - B, A to a whole power, or A times a number (scale).', valueLabels: { rref: 'RREF (reduced row echelon form)', multiply: 'A × B', add: 'A + B', subtract: 'A − B', power: 'A to a whole power', scale: 'A times a number' } },
    b: { type: 'text', default: '', description: 'Matrix B, for multiply, add and subtract.' },
    k: { type: 'string', default: '2', description: 'The power for power (a whole number; negative uses the inverse) or the number for scale.' },
  },
  run({ a: aText, operation, b: bText, k }) {
    const A = readMatrix(aText, 'a');
    const rows = A.length, cols = A[0]!.length;
    const square = rows === cols;
    const op = operation as (typeof MATRIX_OPS)[number];
    const needSquare = () => need(square, `${op} needs a square matrix; A is ${rows} × ${cols}`);
    const steps: string[] = [];
    let result: Matrix | undefined;
    let value: string | undefined;
    const data: Record<string, unknown> = {};
    switch (op) {
      case 'determinant': {
        needSquare();
        const det = determinant(A, steps);
        value = qText(det);
        data.determinant = qText(det);
        break;
      }
      case 'inverse': {
        needSquare();
        const det = rref(A).det;
        need(!qIsZero(det), 'The determinant is 0, so the matrix is singular and has no inverse');
        if (rows === 2) {
          const [[p, r], [s, t]] = A as [[Q, Q], [Q, Q]];
          steps.push(`det = ${qText(det)}`, `For a 2 × 2 matrix, A⁻¹ = (1/det) × [ d  -b ; -c  a ]`);
          result = [[qDiv(t, det), qDiv(qNeg(r), det)], [qDiv(qNeg(s), det), qDiv(p, det)]];
        } else result = inverse(A, steps);
        data.determinant = qText(det);
        break;
      }
      case 'transpose': result = transpose(A); break;
      case 'rank': case 'rref': {
        const reduced = rref(A, steps);
        if (op === 'rref') result = reduced.matrix;
        value = op === 'rank' ? String(reduced.rank) : undefined;
        data.rank = reduced.rank;
        break;
      }
      case 'trace': {
        needSquare();
        const trace = A.reduce((acc, row, i) => qAdd(acc, row[i]!), ZERO);
        steps.push(`trace = ${A.map((row, i) => br(row[i]!)).join(' + ')} = ${qText(trace)}`);
        value = qText(trace);
        data.trace = value;
        break;
      }
      case 'eigenvalues': {
        needSquare();
        const poly = characteristic(A);
        steps.push(`Characteristic polynomial det(λI - A) = ${polyText(poly, 'λ')}`);
        const solved = solvePolynomial(poly, 'λ');
        steps.push(...solved.steps);
        const list = solved.roots.flatMap((r) => Array.from({ length: r.multiplicity }, () => (r.exact && r.exact !== String(r.value) ? `${r.exact} ≈ ${r.value}` : String(r.value))));
        value = list.join(', ');
        data.characteristicPolynomial = polyText(poly, 'λ');
        data.eigenvalues = solved.roots.flatMap((r) => Array.from({ length: r.multiplicity }, () => r.exact ?? r.value));
        break;
      }
      case 'multiply': case 'add': case 'subtract': {
        need(String(bText).trim() !== '', `"b" is needed for ${op}`);
        const B = readMatrix(bText, 'b');
        if (op === 'multiply') {
          result = multiply(A, B);
          steps.push(`Each entry (i, j) is row i of A times column j of B, multiplied entry by entry and added: a ${rows} × ${cols} matrix times a ${B.length} × ${B[0]!.length} one gives ${rows} × ${B[0]!.length}`);
        } else {
          need(B.length === rows && B[0]!.length === cols, `A and B must be the same size to ${op} them (A is ${rows} × ${cols}, B is ${B.length} × ${B[0]!.length})`);
          result = A.map((row, i) => row.map((x, j) => (op === 'add' ? qAdd(x, B[i]![j]!) : qSub(x, B[i]![j]!))));
        }
        break;
      }
      case 'power': {
        needSquare();
        need(/^-?\d+$/.test(String(k).trim()), '"k" must be a whole number for power');
        let e = BigInt(String(k).trim());
        need(e >= -1000n && e <= 1000n, 'Powers are limited to -1000 to 1000');
        let base = A;
        if (e < 0n) { base = inverse(A); e = -e; steps.push('A negative power is a power of the inverse'); }
        let acc = identity(rows);
        while (e > 0n) {
          if (e & 1n) acc = multiply(acc, base);
          base = multiply(base, base);
          e >>= 1n;
        }
        result = acc;
        break;
      }
      case 'scale': {
        const factor = readQ(String(k), 'k');
        result = A.map((row) => row.map((x) => qMul(x, factor)));
        break;
      }
    }
    const head = result ? matrixText(result) : `${op}: ${value}`;
    if (result) data.result = result.map((row) => row.map(qText));
    if (value !== undefined && data[op] === undefined) data[op] = value;
    return { text: withSteps(head, steps), data: { ...data, steps } };
  },
};

// ----- complex numbers -----

type C = { exact: true; re: Q; im: Q } | { exact: false; re: number; im: number };

const cx = (re: Q, im: Q = ZERO): C => ({ exact: true, re, im });
const fx = (re: number, im: number): C => ({ exact: false, re, im });
const toF = (z: C): [number, number] => (z.exact ? [qNumber(z.re), qNumber(z.im)] : [z.re, z.im]);

function cMul(a: C, b: C): C {
  if (a.exact && b.exact) return cx(qSub(qMul(a.re, b.re), qMul(a.im, b.im)), qAdd(qMul(a.re, b.im), qMul(a.im, b.re)));
  const [p, r] = toF(a), [s, t] = toF(b);
  return fx(p * s - r * t, p * t + r * s);
}

function cDiv(a: C, b: C): C {
  const [s, t] = toF(b);
  if (s === 0 && t === 0 && (!b.exact || (qIsZero(b.re) && qIsZero(b.im)))) throw new ToolError('Division by zero');
  if (a.exact && b.exact) {
    const d = qAdd(qMul(b.re, b.re), qMul(b.im, b.im));
    return cx(qDiv(qAdd(qMul(a.re, b.re), qMul(a.im, b.im)), d), qDiv(qSub(qMul(a.im, b.re), qMul(a.re, b.im)), d));
  }
  const [p, r] = toF(a);
  const d = s * s + t * t;
  return fx((p * s + r * t) / d, (r * s - p * t) / d);
}

const cExp = (z: C): C => { const [a, b] = toF(z); return fx(Math.exp(a) * Math.cos(b), Math.exp(a) * Math.sin(b)); };
const cLn = (z: C): C => { const [a, b] = toF(z); need(a !== 0 || b !== 0, 'ln(0) is undefined'); return fx(Math.log(Math.hypot(a, b)), Math.atan2(b, a)); };

function cSqrt(z: C): C {
  if (z.exact) {
    // √(a + bi) = √((|z| + a)/2) ± i√((|z| - a)/2), exact when |z| and both halves are perfect squares.
    const modSq = qAdd(qMul(z.re, z.re), qMul(z.im, z.im));
    const mod = exactRoot(modSq, 2n);
    if (mod) {
      const x = exactRoot(qDiv(qAdd(mod, z.re), q(2n)), 2n);
      const y = exactRoot(qDiv(qSub(mod, z.re), q(2n)), 2n);
      if (x && y) return cx(x, z.im.n < 0n ? qNeg(y) : y);
    }
  }
  const [a, b] = toF(z);
  const r = Math.hypot(a, b);
  const re = Math.sqrt((r + a) / 2);
  const im = Math.sqrt((r - a) / 2);
  return fx(re, b < 0 ? -im : im);
}

function cPow(a: C, b: C): C {
  if (b.exact && qIsZero(b.im) && b.re.d === 1n && b.re.n >= -1000n && b.re.n <= 1000n && a.exact) {
    let e = b.re.n < 0n ? -b.re.n : b.re.n;
    let base: C = a;
    let acc: C = cx(ONE);
    while (e > 0n) {
      if (e & 1n) acc = cMul(acc, base);
      base = cMul(base, base);
      e >>= 1n;
    }
    return b.re.n < 0n ? cDiv(cx(ONE), acc) : acc;
  }
  const [p, r] = toF(a);
  if (p === 0 && r === 0) return cx(ZERO);
  return cExp(cMul(b, cLn(a)));
}

const COMPLEX: NumberKind<C> = {
  literal: (value) => cx(value),
  add: (a, b) => (a.exact && b.exact ? cx(qAdd(a.re, b.re), qAdd(a.im, b.im)) : fx(toF(a)[0] + toF(b)[0], toF(a)[1] + toF(b)[1])),
  sub: (a, b) => (a.exact && b.exact ? cx(qSub(a.re, b.re), qSub(a.im, b.im)) : fx(toF(a)[0] - toF(b)[0], toF(a)[1] - toF(b)[1])),
  mul: cMul,
  div: cDiv,
  neg: (a) => (a.exact ? cx(qNeg(a.re), qNeg(a.im)) : fx(-a.re, -a.im)),
  pow: cPow,
  factorial: () => { throw new ToolError('Factorials are not defined here for complex numbers'); },
  constant: (name) => (name === 'i' || name === 'j' ? cx(ZERO, ONE) : name === 'pi' ? fx(Math.PI, 0) : name === 'e' ? fx(Math.E, 0) : undefined),
  functions: ['sqrt', 'exp', 'ln', 'log', 'sin', 'cos', 'tan', 'abs', 'arg', 'conj', 're', 'im', 'polar'],
  call(name, args) {
    need(args.length === (name === 'polar' ? 2 : 1), `${name}() takes ${name === 'polar' ? 2 : 1} argument(s)`);
    const z = args[0]!;
    const [a, b] = toF(z);
    switch (name) {
      case 'sqrt': return cSqrt(z);
      case 'exp': return cExp(z);
      case 'ln': case 'log': return cLn(z);
      case 'sin': return fx(Math.sin(a) * Math.cosh(b), Math.cos(a) * Math.sinh(b));
      case 'cos': return fx(Math.cos(a) * Math.cosh(b), -Math.sin(a) * Math.sinh(b));
      case 'tan': return cDiv(fx(Math.sin(a) * Math.cosh(b), Math.cos(a) * Math.sinh(b)), fx(Math.cos(a) * Math.cosh(b), -Math.sin(a) * Math.sinh(b)));
      case 'abs': {
        if (z.exact) { const r = exactRoot(qAdd(qMul(z.re, z.re), qMul(z.im, z.im)), 2n); if (r) return cx(r); }
        return fx(Math.hypot(a, b), 0);
      }
      case 'arg': return fx(Math.atan2(b, a), 0);
      case 'conj': return z.exact ? cx(z.re, qNeg(z.im)) : fx(a, -b);
      case 're': return z.exact ? cx(z.re) : fx(a, 0);
      case 'im': return z.exact ? cx(z.im) : fx(b, 0);
      case 'polar': {
        // polar(r, θ in degrees)
        const [theta] = toF(args[1]!);
        const quarter = ((theta % 360) + 360) % 360;
        if (z.exact && quarter % 90 === 0) return cMul(z, cx(...([[ONE, ZERO], [ZERO, ONE], [q(-1n), ZERO], [ZERO, q(-1n)]] as [Q, Q][])[quarter / 90]!));
        return fx(a * Math.cos((theta * Math.PI) / 180), a * Math.sin((theta * Math.PI) / 180));
      }
      default: return undefined;
    }
  },
};

function complexText(z: C): string {
  if (z.exact) {
    const { re, im } = z;
    if (qIsZero(im)) return qText(re);
    const size = qAbs(im);
    const imag = qEq(size, ONE) ? 'i' : size.d === 1n ? `${qText(size)}i` : `(${qText(size)})i`;
    if (qIsZero(re)) return `${im.n < 0n ? '-' : ''}${imag}`;
    return `${qText(re)} ${im.n < 0n ? '-' : '+'} ${imag}`;
  }
  return fmtComplex({ re: z.re, im: Math.abs(z.im) < 1e-14 * Math.max(1, Math.abs(z.re)) ? 0 : z.im });
}

export const complexCalculator: Engine = {
  id: 'calc-complex',
  formula: {
    title: 'The modulus of the answer',
    lines: ['r = √(a² + b²)'],
    where: { r: 'the modulus |z|: how far the answer z = a + bi is from 0', a: 'the real part of the answer', b: 'the imaginary part of the answer' },
    assumes: [
      'The argument is the angle from the positive real axis round to z, from −180° to 180°.',
      'The conjugate of a + bi is a − bi.',
    ],
    inputs: { a: 'data:reDecimal', b: 'data:imDecimal' },
    results: { r: 'modulusDecimal' },
    cases: [{ input: '(3 + 4i)(1 - 2i)' }, { input: '(2 + i)/(1 - i)' }, { input: '(1 + i)^8' }, { input: '5 - 12i' }, { input: 'sqrt(3 + 4i)' }],
  },
  params: {
    input: { type: 'string', required: true, description: 'An expression with i (or j): "(3 + 4i)(1 - 2i)", "(2 + i)/(1 - i)", "(1 + i)^8", "sqrt(-4)", "exp(i pi)". Functions: sqrt, exp, ln, sin, cos, tan, abs, arg, conj, re, im and polar(r, degrees).' },
  },
  run({ input }) {
    const raw = parseWith(String(input), COMPLEX, { implicit: true })();
    // Floating-point dust such as the 1.2e-16 in e^(iπ) is shown as 0.
    const snap = (x: number, y: number) => (Math.abs(x) < 1e-14 * Math.max(1, Math.abs(y)) ? 0 : x);
    const z: C = raw.exact ? raw : fx(snap(raw.re, raw.im), snap(raw.im, raw.re));
    const [a, b] = toF(z);
    need(Number.isFinite(a) && Number.isFinite(b), 'The result is not a finite number');
    const rectangular = complexText(z);
    let modulus: { text: string; value: number };
    if (z.exact) {
      const m = sqrtExact(qAdd(qMul(z.re, z.re), qMul(z.im, z.im)));
      modulus = { text: m.rational ? m.text : `${m.text} ≈ ${m.value}`, value: m.value };
    } else modulus = { text: String(clean(Math.hypot(a, b))), value: clean(Math.hypot(a, b)) };
    const argument = a === 0 && b === 0 ? 0 : Math.atan2(b, a);
    const degrees = clean((argument * 180) / Math.PI);
    const radians = clean(argument);
    const conjugate = complexText(z.exact ? cx(z.re, qNeg(z.im)) : fx(a, -b));
    const r = String(modulus.value);
    const lines = [
      `${String(input).trim()} = ${rectangular}`,
      `real part: ${z.exact ? qText(z.re) : clean(a)}`,
      `imaginary part: ${z.exact ? qText(z.im) : clean(b)}`,
      `modulus |z|: ${modulus.text}`,
      `argument: ${radians} rad = ${degrees}°`,
      `polar form: ${r}(cos ${degrees < 0 ? `(${degrees}°)` : `${degrees}°`} + i sin ${degrees < 0 ? `(${degrees}°)` : `${degrees}°`})`,
      `exponential form: ${r}e^(${radians}i)`,
      `conjugate: ${conjugate}`,
    ];
    if (z.exact && !(qIsZero(z.re) && qIsZero(z.im))) lines.push(`reciprocal 1/z: ${complexText(cDiv(cx(ONE), z))}`);
    return {
      text: lines.join('\n'),
      data: {
        result: rectangular, exact: z.exact, re: z.exact ? qText(z.re) : clean(a), im: z.exact ? qText(z.im) : clean(b),
        reDecimal: clean(a), imDecimal: clean(b), modulus: modulus.text.split(' ≈ ')[0], modulusDecimal: modulus.value,
        argumentRadians: radians, argumentDegrees: degrees, conjugate,
      },
    };
  },
};

// ----- vectors -----

function readVector(text: string, name: string): Q[] {
  const parts = String(text).trim().replace(/^[([<]|[)\]>]$/g, '').split(/[\s,;]+/).filter(Boolean);
  need(parts.length >= 2 && parts.length <= 10, `"${name}" must be a vector of 2 to 10 numbers, such as "3, 4" or "1, 2, 3"`);
  return parts.map((part, i) => readQ(part, `${name} component ${i + 1}`));
}

const vText = (v: Q[]) => `(${v.map(qText).join(', ')})`;
const dot = (a: Q[], b: Q[]) => a.reduce((acc, x, i) => qAdd(acc, qMul(x, b[i]!)), ZERO);

/** True when every component of a vector as typed is a whole number, so the tool's exact results are plain numbers too. */
const wholeVector = (text: unknown): boolean => /^\s*-?\d+(?:[\s,;]+-?\d+)+\s*$/.test(String(text));

export const vectorCalculator: Engine = {
  id: 'calc-vector',
  formula: [
    {
      title: 'The length of a vector',
      lines: ['size = √(Σ(a²))'],
      where: { size: 'the length (magnitude) of the vector, |a|', a: 'the components of the vector' },
      assumes: ['Each component is squared and the squares are added up.', 'The unit vector is a with every component divided by this length.'],
      inputs: { a: 'a' },
      results: { size: 'magnitudeADecimal' },
      cases: [{ a: '3, 4' }, { a: '1, 2, 3' }, { a: '2, -6, 9' }, { a: '0.5, 1.2' }],
    },
    {
      title: 'The dot product and the angle between two vectors',
      lines: ['dot = Σ(a × b)', 'θ = acos(dot ÷ (√(Σ(a²)) × √(Σ(b²)))) × 180 ÷ π'],
      where: { dot: 'the dot product a · b', θ: 'the angle between a and b, in degrees', a: 'the components of the first vector', b: 'the components of the second vector, in the same order' },
      assumes: [
        'Matching components are multiplied together and the products are added up.',
        'The vectors are orthogonal (at right angles) when the dot product is 0.',
        'Here acos gives an angle in radians, which × 180 ÷ π turns into degrees.',
      ],
      inputs: { a: 'a', b: 'b' },
      results: { dot: 'dot', θ: 'angleDegrees' },
      cases: [{ a: '1, 2, 3', b: '4, 5, 6' }, { a: '3, 4', b: '-2, 5' }, { a: '2, -1, 0', b: '1, 1, 7' }, { a: '6, 2', b: '1, 9' }],
      // The tool gives a dot product that is not whole as a fraction ("7/2"), which the test does not read.
      covers: (args) => wholeVector(args.a) && wholeVector(args.b),
    },
  ],
  params: {
    a: { type: 'string', required: true, description: 'Vector a, such as "3, 4" or "(1, 2, 3)"; fractions and decimals are fine.' },
    b: { type: 'string', default: '', description: 'Vector b, the same length as a, for sums, the dot and cross products and the angle between them.' },
    scalar: { type: 'string', default: '', description: 'A number k, to work out k·a.' },
  },
  run({ a: aText, b: bText, scalar }) {
    const a = readVector(aText, 'a');
    const steps: string[] = [];
    const lines: string[] = [];
    const data: Record<string, unknown> = {};
    const norm = (v: Q[], name: string) => {
      const sq = dot(v, v);
      const n = sqrtExact(sq);
      steps.push(`|${name}| = √(${v.map((x) => `${br(x)}²`).join(' + ')}) = √${br(sq)}${n.text === `√${qText(sq)}` ? '' : ` = ${n.text}`}`);
      return { sq, n };
    };
    const na = norm(a, 'a');
    lines.push(`|a| = ${na.n.rational ? na.n.text : `${na.n.text} ≈ ${na.n.value}`}`);
    data.magnitudeA = na.n.text;
    data.magnitudeADecimal = na.n.value;
    if (!qIsZero(na.sq)) {
      const unit = a.map((x) => clean(qNumber(x) / na.n.value));
      lines.push(`unit vector of a: (${unit.join(', ')})`);
      data.unitA = unit;
    }
    if (String(scalar).trim()) {
      const k = readQ(String(scalar), 'scalar');
      const ka = a.map((x) => qMul(x, k));
      lines.push(`k·a = ${vText(ka)}`);
      data.scaledA = ka.map(qText);
    }
    if (String(bText).trim()) {
      const b = readVector(bText, 'b');
      need(b.length === a.length, `a and b must have the same number of components (${a.length} and ${b.length})`);
      const nb = norm(b, 'b');
      const sum = a.map((x, i) => qAdd(x, b[i]!));
      const diff = a.map((x, i) => qSub(x, b[i]!));
      const d = dot(a, b);
      steps.push(`a · b = ${a.map((x, i) => `${br(x)} × ${br(b[i]!)}`).join(' + ')} = ${qText(d)}`);
      // The dot product, what two vectors are most often given for, comes first.
      lines.unshift(`a · b = ${qText(d)}`);
      lines.push(`|b| = ${nb.n.rational ? nb.n.text : `${nb.n.text} ≈ ${nb.n.value}`}`, `a + b = ${vText(sum)}`, `a - b = ${vText(diff)}`);
      Object.assign(data, { magnitudeB: nb.n.text, sum: sum.map(qText), difference: diff.map(qText), dot: qText(d) });
      if (a.length === 3 || a.length === 2) {
        const [a1, a2, a3 = ZERO] = a as [Q, Q, Q?];
        const [b1, b2, b3 = ZERO] = b as [Q, Q, Q?];
        const cross = [qSub(qMul(a2, b3), qMul(a3, b2)), qSub(qMul(a3, b1), qMul(a1, b3)), qSub(qMul(a1, b2), qMul(a2, b1))];
        if (a.length === 3) {
          steps.push(`a × b = (a₂b₃ - a₃b₂, a₃b₁ - a₁b₃, a₁b₂ - a₂b₁) = ${vText(cross)}`);
          lines.push(`a × b = ${vText(cross)}`);
          data.cross = cross.map(qText);
          const area = sqrtExact(dot(cross, cross));
          lines.push(`area of the parallelogram on a and b: ${area.rational ? area.text : `${area.text} ≈ ${area.value}`}`);
        } else {
          lines.push(`a × b (z component, as 3D vectors in the plane): ${qText(cross[2]!)}`);
          data.cross = qText(cross[2]!);
        }
      }
      if (!qIsZero(na.sq) && !qIsZero(nb.sq)) {
        const cos = qNumber(d) / (na.n.value * nb.n.value);
        // θ = atan(|a × b| / (a · b)), with |a × b|² = |a|²|b|² - (a · b)² worked out exactly: 0° for
        // parallel vectors and 90° for orthogonal ones exactly, and small angles keep their digits
        // (acos of a rounded cosine near 1 does not).
        const crossSq = qSub(qMul(na.sq, nb.sq), qMul(d, d));
        const acute = qIsZero(d) ? 90 : (Math.atan(Math.sqrt(qNumber(qDiv(crossSq, qMul(d, d))))) * 180) / Math.PI;
        const angle = clean(d.n < 0n ? 180 - acute : acute);
        steps.push(`cos θ = (a · b) / (|a||b|) = ${clean(cos)}, so θ = ${angle}°`);
        const projection = b.map((x) => qMul(x, qDiv(d, nb.sq)));
        lines.push(`angle between a and b: ${angle}°`, `projection of a onto b: ${vText(projection)}`);
        const parallel = a.every((x, i) => qEq(qMul(x, b[0]!), qMul(b[i]!, a[0]!))) && a.every((x, i) => qEq(qMul(x, b[1]!), qMul(b[i]!, a[1]!)));
        lines.push(`orthogonal: ${qIsZero(d) ? 'yes' : 'no'}, parallel: ${parallel ? 'yes' : 'no'}`);
        Object.assign(data, { angleDegrees: angle, projection: projection.map(qText), orthogonal: qIsZero(d), parallel });
      }
    }
    return { text: withSteps(lines.join('\n'), steps), data: { ...data, steps } };
  },
};

// ----- sequences -----

/** A fraction as written when it is short, otherwise its decimal value. */
const short = (x: Q) => (qText(x).length <= 40 ? qText(x) : `≈ ${qShow(x)}`);

/** log10 of a positive BigInt, accurate to about 15 digits however long it is. */
function log10Big(b: bigint): number {
  const s = b.toString();
  return s.length <= 17 ? Math.log10(Number(s)) : Math.log10(Number(s.slice(0, 17))) + (s.length - 17);
}
/** log10 |x| for a non-zero fraction. */
const log10Q = (x: Q) => log10Big(x.n < 0n ? -x.n : x.n) - log10Big(x.d);
/** "≈ -1.234567890123 × 10^47712" from a sign and a base-10 logarithm, for values too long to write out. */
function fromLog(negative: boolean, log: number): string {
  // A double carries about 15.9 significant digits of the logarithm; its integer part uses some, and the multiplication
  // that built it loses about one more, so only the rest are true digits of the mantissa.
  const digits = Math.max(3, Math.floor(14.5 - Math.log10(Math.abs(log) + 1)));
  let e = Math.floor(log), m = Number((10 ** (log - e)).toPrecision(digits));
  if (m >= 10) { m = 1; e += 1; }
  return `≈ ${negative ? '-' : ''}${m} × 10^${e}`;
}

/** True for a first term and a step typed as whole numbers, with no list of terms: the tool's exact results are then plain numbers. */
const wholeSequence = (args: Record<string, unknown>): boolean => String(args.terms).trim() === '' && /^\s*-?\d+\s*$/.test(String(args.first)) && /^\s*-?\d+\s*$/.test(String(args.step));

export const sequenceCalculator: Engine = {
  id: 'calc-sequence',
  formula: [
    {
      title: 'Arithmetic sequence',
      when: { type: 'arithmetic' },
      lines: ['aₙ = a₁ + (n − 1) × d', 'Sₙ = n × (a₁ + aₙ) ÷ 2'],
      where: {
        'aₙ': 'the n-th term', 'Sₙ': 'the sum of the first n terms', 'a₁': 'the first term',
        d: 'the common difference: what is added to each term to get the next', n: 'which term to find, and how many terms to add up',
      },
      inputs: { 'a₁': 'first', d: 'step', n: 'n' },
      results: { 'aₙ': 'nthTerm', 'Sₙ': 'sum' },
      cases: [{ type: 'arithmetic', first: '3', step: '4', n: 10 }, { type: 'arithmetic', first: '100', step: '-7', n: 12 }],
      // The tool gives a term that is not whole as a fraction ("21/2"), which the test does not read.
      covers: wholeSequence,
    },
    {
      title: 'Geometric sequence',
      when: { type: 'geometric' },
      lines: ['aₙ = a₁ × r^(n − 1)', 'Sₙ = a₁ × (1 − r^n) ÷ (1 − r)'],
      where: {
        'aₙ': 'the n-th term', 'Sₙ': 'the sum of the first n terms', 'a₁': 'the first term',
        r: 'the common ratio: what each term is multiplied by to get the next', n: 'which term to find, and how many terms to add up',
      },
      assumes: [
        'With a ratio of 1 every term is the same, and the sum is n × a₁.',
        'When the ratio is between −1 and 1, the sum of all the terms, without end, is a₁ ÷ (1 − r).',
      ],
      inputs: { 'a₁': 'first', r: 'step', n: 'n' },
      results: { 'aₙ': 'nthTerm', 'Sₙ': 'sum' },
      cases: [{ type: 'geometric', first: '2', step: '3', n: 5 }, { type: 'geometric', first: '5', step: '-2', n: 8 }],
      covers: (args) => wholeSequence(args) && Number(args.step) !== 1,
    },
  ],
  params: {
    terms: { type: 'string', default: '', description: 'The first few terms, such as "3, 7, 11" or "2, 6, 18"; the kind and step are worked out from them.' },
    type: { type: 'enum', values: ['auto', 'arithmetic', 'geometric'], default: 'auto', description: 'arithmetic adds the same difference each time; geometric multiplies by the same ratio; auto decides from the terms.' },
    first: { type: 'string', default: '', description: 'The first term a₁, if you are not giving terms.' },
    step: { type: 'string', default: '', description: 'The common difference d (arithmetic) or ratio r (geometric), if you are not giving terms.' },
    n: { type: 'number', default: 10, description: 'Which term to find, and how many terms to add up (1 to 100000).' },
  },
  run({ terms: termsText, type, first: firstText, step: stepText, n }) {
    need(Number.isInteger(n) && n >= 1 && n <= 100_000, '"n" must be a whole number from 1 to 100000');
    let kind = type as 'auto' | 'arithmetic' | 'geometric';
    let a1: Q;
    let step: Q;
    const steps: string[] = [];
    // Typed as decimals (a ratio of 1.05), the text shows decimals; the data keeps the exact fractions.
    const decimal = /\./.test(String(termsText).trim() ? String(termsText) : `${firstText} ${stepText}`);
    const show = (x: Q) => (decimal ? qShow(x) : qText(x));
    const value = (x: Q) => (!decimal ? short(x) : qDecimal(x, 15).exact ? qDecimal(x, 15).text : `≈ ${qShow(x)}`);
    // "= 12.5", or "≈ 12.348" alone when the value is rounded.
    const equals = (x: Q) => { const text = value(x); return text.startsWith('≈') ? ` ${text}` : ` = ${text}`; };
    const bracket = (x: Q) => (x.n < 0n || (!decimal && x.d !== 1n) ? `(${show(x)})` : show(x));
    if (String(termsText).trim()) {
      const terms = String(termsText).split(/[\s,;]+/).filter(Boolean).map((t, i) => readQ(t, `term ${i + 1}`));
      need(terms.length >= 2, 'Give at least two terms');
      a1 = terms[0]!;
      const diffs = terms.slice(1).map((t, i) => qSub(t, terms[i]!));
      const arithmetic = diffs.every((d) => qEq(d, diffs[0]!));
      const ratios = terms.every((t) => !qIsZero(t)) ? terms.slice(1).map((t, i) => qDiv(t, terms[i]!)) : undefined;
      const geometric = ratios !== undefined && ratios.every((r) => qEq(r, ratios[0]!));
      if (kind === 'auto') {
        need(arithmetic || geometric, `${terms.map(qText).join(', ')} has neither a common difference nor a common ratio`);
        kind = arithmetic && !(geometric && terms.length === 2 && false) ? 'arithmetic' : 'geometric';
      }
      if (kind === 'arithmetic') {
        need(arithmetic, 'The terms do not have a common difference');
        step = diffs[0]!;
        steps.push(`Each term is the one before plus ${show(step)}, so it is arithmetic with d = ${show(step)}`);
      } else {
        need(geometric, 'The terms do not have a common ratio');
        step = ratios![0]!;
        steps.push(`Each term is the one before times ${show(step)}, so it is geometric with r = ${show(step)}`);
      }
    } else {
      need(String(firstText).trim() !== '' && String(stepText).trim() !== '', 'Give the first few terms, or "first" and "step"');
      need(kind !== 'auto', 'Say whether the sequence is arithmetic or geometric when giving first and step');
      a1 = readQ(String(firstText), 'first');
      step = readQ(String(stepText), 'step');
    }
    const N = q(BigInt(n));
    let nth: Q, sum: Q, formula: string, sumFormula: string;
    const list: Q[] = [];
    if (kind === 'arithmetic') {
      nth = qAdd(a1, qMul(qSub(N, ONE), step));
      sum = qDiv(qMul(N, qAdd(a1, nth)), q(2n));
      const constant = qSub(a1, step);
      formula = `aₙ = ${show(a1)} + (n - 1) × ${bracket(step)}${qIsZero(step) ? '' : ` = ${qEq(step, ONE) ? '' : qEq(step, q(-1n)) ? '-' : step.d === 1n || decimal ? show(step) : br(step)}n${qIsZero(constant) ? '' : constant.n < 0n ? ` - ${show(qNeg(constant))}` : ` + ${show(constant)}`}`}`;
      sumFormula = 'Sₙ = n(a₁ + aₙ) / 2';
      steps.push(`a${n} = ${show(a1)} + (${n} - 1) × ${bracket(step)}${equals(nth)}`, `S${n} = ${n} × (${show(a1)} + ${bracket(nth)}) / 2${equals(sum)}`);
      for (let i = 0; i < Math.min(n, 20); i++) list.push(qAdd(a1, qMul(q(BigInt(i)), step)));
    } else {
      need(!qIsZero(step), 'A geometric sequence needs a ratio other than 0');
      // rⁿ written out exactly would pass the digit limit: give the term and the sum from logarithms instead.
      const rLog = log10Q(step);
      if (!qIsZero(a1) && !qEq(qAbs(step), ONE) && Math.abs(rLog) * n + Math.abs(log10Q(a1)) > MAX_RESULT_DIGITS) {
        const nthNegative = (a1.n < 0n) !== (step.n < 0n && (n - 1) % 2 === 1);
        const nthText = fromLog(nthNegative, log10Q(a1) + (n - 1) * rLog);
        // |r| > 1: Sₙ = a₁(rⁿ - 1)/(r - 1), and the 1 is far below the digits shown. |r| < 1: rⁿ is below 10^-20000, so Sₙ = a₁/(1 - r).
        const big = Math.abs(rLog) > 0 && rLog > 0;
        const sumText = big
          ? fromLog((a1.n < 0n) !== (step.n < 0n && n % 2 === 1) !== (qNumber(step) < 1), log10Q(a1) + n * rLog - log10Q(qSub(step, ONE)))
          : `${value(qDiv(a1, qSub(ONE, step)))} (rⁿ is below 10^-${MAX_RESULT_DIGITS}, so the sum equals a₁ / (1 - r) to every digit shown)`;
        const firstTerms: Q[] = [];
        for (let i = 0, t = a1; i < 20; i++, t = qMul(t, step)) firstTerms.push(t);
        const formulaText = `aₙ = ${show(a1)} × ${bracket(step)}^(n - 1)`;
        const lines = [
          `type: geometric (r = ${show(step)})`,
          `nth term: ${formulaText}`,
          `term ${n}: ${nthText} (more than ${MAX_RESULT_DIGITS.toLocaleString('en')} digits, so shown from logarithms)`,
          `sum of the first ${n} terms: ${sumText}`,
          `first terms: ${firstTerms.map(value).join(', ')}, ...`,
        ];
        return { text: lines.join('\n'), data: { type: kind, first: qText(a1), step: qText(step), formula: formulaText, sumFormula: 'Sₙ = a₁(1 - rⁿ) / (1 - r)', nthTerm: nthText, sum: sumText, terms: firstTerms.map(qText), exact: false } };
      }
      nth = qMul(a1, qPow(step, q(BigInt(n - 1))));
      sum = qEq(step, ONE) ? qMul(a1, N) : qDiv(qMul(a1, qSub(ONE, qPow(step, N))), qSub(ONE, step));
      formula = `aₙ = ${show(a1)} × ${bracket(step)}^(n - 1)`;
      sumFormula = qEq(step, ONE) ? 'Sₙ = n × a₁' : 'Sₙ = a₁(1 - rⁿ) / (1 - r)';
      steps.push(`a${n} = ${show(a1)} × ${bracket(step)}^${n - 1}${equals(nth)}`, `S${n} = ${qEq(step, ONE) ? `${n} × ${show(a1)}` : `${show(a1)} × (1 - ${bracket(step)}^${n}) / (1 - ${bracket(step)})`}${equals(sum)}`);
      for (let i = 0, t = a1; i < Math.min(n, 20); i++, t = qMul(t, step)) list.push(t);
    }
    const lines = [
      `type: ${kind} (${kind === 'arithmetic' ? `d = ${show(step)}` : `r = ${show(step)}`})`,
      `nth term: ${formula}`,
      `term ${n}: ${value(nth)}`,
      `sum of the first ${n} terms: ${value(sum)}`,
      `first terms: ${list.map(value).join(', ')}${n > 20 ? ', ...' : ''}`,
    ];
    const data: Record<string, unknown> = {
      type: kind, first: qText(a1), step: qText(step), formula, sumFormula,
      nthTerm: qText(nth).length > 200 ? qShow(nth) : qText(nth), sum: qText(sum).length > 200 ? qShow(sum) : qText(sum), terms: list.map(qText),
    };
    if (kind === 'geometric' && qNumber(qAbs(step)) < 1) {
      const infinite = qDiv(a1, qSub(ONE, step));
      lines.push(`sum to infinity: ${value(infinite)} (|r| < 1, so S∞ = a₁ / (1 - r))`);
      data.sumToInfinity = qText(infinite);
    }
    return { text: withSteps(lines.join('\n'), steps), data: { ...data, steps } };
  },
};
