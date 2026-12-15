// Geometry for school: lines through two points, distance and midpoint, Pythagoras,
// any triangle from three facts, and areas, volumes and surface areas of the usual
// shapes. Lengths given as decimals or fractions stay exact, so answers come out as
// 6√2 or 9π as well as decimals.
import { ToolError, type Engine } from '../../registry.ts';
import { clean, need, optNum } from './util.ts';
import { ONE, ZERO, approxSum, lcmBig, qApprox, q, qAbs, qAdd, qDiv, qEq, qFromNumber, qMul, qNeg, qNumber, qSub, qText, type Q } from './exact.ts';
import { qShow, readOptQ, readQ, surd } from './exact-expr.ts';
import { withSteps } from './numeric.ts';
import { gcdBig } from './util.ts';

// ----- exact sums of c·√r·π^k -----

interface Term { c: Q; root: bigint; pi: number }
type Exact = Term[];

const t = (c: Q, root = 1n, pi = 0): Exact => (c.n === 0n ? [] : [{ c, root, pi }]);

function plus(...parts: Exact[]): Exact {
  const result: Term[] = [];
  for (const term of parts.flat()) {
    const same = result.find((r) => r.root === term.root && r.pi === term.pi);
    if (same) same.c = qAdd(same.c, term.c);
    else result.push({ ...term });
  }
  return result.filter((r) => r.c.n !== 0n).sort((a, b) => b.pi - a.pi || (a.root < b.root ? -1 : 1));
}

function times(x: Exact, y: Exact): Exact {
  const out: Exact[] = [];
  for (const a of x) {
    for (const b of y) {
      // √a·√b = √(ab), pulled back into simplest form.
      const s = surd(q(a.root * b.root));
      out.push(t(qMul(qMul(a.c, b.c), s.coefficient), s.radicand, a.pi + b.pi));
    }
  }
  return plus(...out);
}

const scale = (x: Exact, k: Q): Exact => plus(x.map((term) => ({ ...term, c: qMul(term.c, k) })));

/** √ of an exact rational value, as a single surd term. */
function root(value: Q): Exact {
  const s = surd(value);
  return t(s.coefficient, s.radicand);
}

const valueOf = (x: Exact): number =>
  clean(x.reduce((sum, term) => sum + (Number(term.c.n) / Number(term.c.d)) * Math.sqrt(Number(term.root)) * Math.PI ** term.pi, 0));

/** The decimal to show: a number, or scientific text worked out from the exact value when it is beyond a double's range. */
const approxOf = (x: Exact): number | string => approxSum(x.map((term) => ({ c: term.c, factor: Math.sqrt(Number(term.root)) * Math.PI ** term.pi })));

function termText(term: Term, first: boolean): string {
  const n = term.c.n < 0n ? -term.c.n : term.c.n;
  const d = term.c.d;
  const symbols = `${term.root > 1n ? `√${term.root}` : ''}${term.pi === 1 ? 'π' : term.pi > 1 ? `π^${term.pi}` : ''}`;
  let body = `${n === 1n && symbols ? '' : n}${symbols}`;
  const below = `${d === 1n ? '' : d}${term.pi === -1 ? 'π' : ''}`;
  if (below) body = `${body}/${d !== 1n && term.pi === -1 ? `(${below})` : below}`;
  const sign = term.c.n < 0n ? (first ? '-' : ' - ') : first ? '' : ' + ';
  return sign + body;
}

const exactText = (x: Exact): string => (x.length === 0 ? '0' : x.map((term, i) => termText(term, i === 0)).join(''));

/** "6√2 ≈ 8.48528137424", or just "12" when it is a plain number. */
function both(x: Exact): string {
  const text = exactText(x);
  const value = approxOf(x);
  return x.length <= 1 && (x[0]?.root ?? 1n) === 1n && (x[0]?.pi ?? 0) === 0 && qShow(x[0]?.c ?? ZERO) === text ? text : `${text} ≈ ${value}`;
}

const isRational = (x: Exact) => x.every((term) => term.root === 1n && term.pi === 0);

/** Report an exact value: its exact form and its decimal. */
const report = (x: Exact) => ({ exact: exactText(x), value: approxOf(x) });

// ----- lines through two points -----

/** A value in brackets when it is negative or a fraction, for writing products. */
const br = (x: Q) => (x.n < 0n || x.d !== 1n ? `(${qText(x)})` : qText(x));

/** "y = (3/2)x - 1", "y = -x", "y = 4" */
function lineText(m: Q, b: Q): string {
  const mx = m.n === 0n ? '' : qEq(m, ONE) ? 'x' : qEq(m, q(-1n)) ? '-x' : m.d === 1n ? `${m.n}x` : `${m.n < 0n ? '-' : ''}(${qText(qAbs(m))})x`;
  if (!mx) return `y = ${qText(b)}`;
  return `y = ${mx}${b.n === 0n ? '' : b.n < 0n ? ` - ${qText(qNeg(b))}` : ` + ${qText(b)}`}`;
}

const signed = (value: Q, name: string, lead: boolean) => {
  if (value.n === 0n) return '';
  const size = qAbs(value);
  const body = qEq(size, ONE) && name ? name : `${qText(size)}${name}`;
  return value.n < 0n ? (lead ? `-${body}` : ` - ${body}`) : lead ? body : ` + ${body}`;
};

/** Ax + By = C with whole numbers, A ≥ 0. */
function standardForm(a: Q, b: Q, c: Q): string {
  const l = lcmBig(lcmBig(a.d, b.d), c.d);
  let [A, B, C] = [a, b, c].map((v) => (v.n * l) / v.d) as [bigint, bigint, bigint];
  const g = gcdBig(gcdBig(A, B), C) || 1n;
  [A, B, C] = [A / g, B / g, C / g];
  if (A < 0n || (A === 0n && B < 0n)) [A, B, C] = [-A, -B, -C];
  const left = `${signed(q(A), 'x', true)}${signed(q(B), 'y', A === 0n)}`;
  return `${left} = ${C}`;
}

/** "(x - 2)", "(x + 3)", "x" */
const shifted = (name: string, value: Q) => (value.n === 0n ? name : `(${name} ${value.n < 0n ? '+' : '-'} ${qText(qAbs(value))})`);

export const slope: Engine = {
  id: 'calc-slope',
  formula: {
    lines: ['m = (y₂ − y₁) ÷ (x₂ − x₁)', 'd = √((x₂ − x₁)² + (y₂ − y₁)²)'],
    where: { m: 'the slope (gradient) of the line through the two points', d: 'the distance between the two points', 'x₁': 'x of the first point', 'y₁': 'y of the first point', 'x₂': 'x of the second point', 'y₂': 'y of the second point' },
    assumes: ['A vertical line (x₂ = x₁) has no slope.'],
    inputs: { 'x₁': 'x1', 'y₁': 'y1', 'x₂': 'x2', 'y₂': 'y2' },
    results: { m: 'slopeDecimal', d: 'distance.value' },
    cases: [{ x1: '1', y1: '2', x2: '4', y2: '11' }, { x1: '-2', y1: '5', x2: '6', y2: '1' }, { x1: '0.5', y1: '1.5', x2: '3', y2: '-2' }, { x1: '0', y1: '0', x2: '7', y2: '24' }],
    covers: (args) => args.x2 !== '' && args.y2 !== '' && Number(args.x2) !== Number(args.x1),
  },
  params: {
    x1: { type: 'string', required: true, description: 'x of the first point, such as 1, -2.5 or 1/2.' },
    y1: { type: 'string', required: true, description: 'y of the first point.' },
    x2: { type: 'string', default: '', description: 'x of the second point (leave empty to give the slope instead).' },
    y2: { type: 'string', default: '', description: 'y of the second point.' },
    slope: { type: 'string', default: '', description: 'The slope, when you know it and one point rather than two points.' },
  },
  run(args) {
    const x1 = readQ(args.x1, 'x1');
    const y1 = readQ(args.y1, 'y1');
    const x2 = readOptQ(args.x2, 'x2');
    const y2 = readOptQ(args.y2, 'y2');
    const given = readOptQ(args.slope, 'slope');
    const steps: string[] = [];
    let m: Q;
    if (x2 !== undefined || y2 !== undefined) {
      need(x2 !== undefined && y2 !== undefined, 'Give both x2 and y2, or the slope instead');
      need(given === undefined, 'Give either a second point or a slope, not both');
      need(!(qEq(x1, x2) && qEq(y1, y2)), 'The two points are the same, so they do not fix a line');
      const rise = qSub(y2, y1);
      const run = qSub(x2, x1);
      if (run.n === 0n) {
        steps.push(`run = x2 - x1 = ${qText(x2)} - ${qText(x1)} = 0, so the line is vertical and its slope is undefined`);
        const distance = root(qMul(rise, rise));
        return {
          text: withSteps(`slope (gradient): undefined (vertical line)\nequation: x = ${qText(x1)}`, steps),
          data: { slope: null, vertical: true, equation: `x = ${qText(x1)}`, standardForm: standardForm(ONE, ZERO, x1), angleDegrees: 90, distance: report(distance) },
        };
      }
      m = qDiv(rise, run);
      steps.push(`rise = y2 - y1 = ${qText(y2)} - ${br(y1)} = ${qText(rise)}`);
      steps.push(`run = x2 - x1 = ${qText(x2)} - ${br(x1)} = ${qText(run)}`);
      steps.push(`slope m = rise / run = ${qText(rise)} / ${qText(run)} = ${qText(m)}`);
    } else {
      need(given !== undefined, 'Give a second point (x2, y2) or the slope');
      m = given;
    }
    const b = qSub(y1, qMul(m, x1));
    // c in y = mx + c (UK), b in y = mx + b (US).
    steps.push(`y-intercept (c in y = mx + c, b in y = mx + b) = y1 - m·x1 = ${qText(y1)} - ${br(m)} × ${br(x1)} = ${qText(b)}`);
    const equation = lineText(m, b);
    steps.push(`So the line is ${equation}`);
    const xIntercept = m.n === 0n ? undefined : qDiv(qNeg(b), m);
    const angle = clean(((Math.atan(qNumber(m)) * 180) / Math.PI + 180) % 180);
    const mText = qEq(m, ONE) ? '' : qEq(m, q(-1n)) ? '-' : m.d === 1n ? qText(m) : `(${qText(m)})`;
    const left = y1.n === 0n ? 'y' : `y ${y1.n < 0n ? '+' : '-'} ${qText(qAbs(y1))}`;
    const pointSlope = m.n === 0n ? `${left} = 0` : `${left} = ${mText}${shifted('x', x1)}`;
    const lines = [
      `slope (gradient) m: ${qText(m)}${m.d === 1n ? '' : ` = ${qShow(m)}`}`,
      `equation: ${equation}`,
      `point-slope form: ${pointSlope}`,
      `standard form: ${standardForm(qNeg(m), ONE, b)}`,
      `y-intercept: (0, ${qText(b)})`,
      `x-intercept: ${xIntercept === undefined ? 'none (horizontal line)' : `(${qText(xIntercept)}, 0)`}`,
      `angle of inclination: ${angle}°`,
      `perpendicular slope: ${m.n === 0n ? 'undefined (vertical)' : qText(qDiv(q(-1n), m))}`,
    ];
    const data: Record<string, unknown> = {
      slope: qText(m), slopeDecimal: qApprox(m), yIntercept: qText(b), xIntercept: xIntercept ? qText(xIntercept) : null,
      equation, pointSlope, standardForm: standardForm(qNeg(m), ONE, b), angleDegrees: angle,
      perpendicularSlope: m.n === 0n ? null : qText(qDiv(q(-1n), m)),
    };
    if (x2 !== undefined && y2 !== undefined) {
      const distance = root(qAdd(qMul(qSub(x2, x1), qSub(x2, x1)), qMul(qSub(y2, y1), qSub(y2, y1))));
      const mid = `(${qText(qDiv(qAdd(x1, x2), q(2n)))}, ${qText(qDiv(qAdd(y1, y2), q(2n)))})`;
      lines.push(`distance between the points: ${both(distance)}`, `midpoint: ${mid}`);
      Object.assign(data, { distance: report(distance), midpoint: mid });
    }
    return { text: withSteps(lines.join('\n'), steps), data: { ...data, steps } };
  },
};

// ----- distance and midpoint -----

/** A hint when a point looks written with a decimal comma (1,5 with no space after the comma). */
const decimalCommaHint = (...texts: string[]) => (texts.some((text) => /\d,\d/.test(String(text)))
  ? '; use a point (.) for decimals, as commas separate the coordinates' : '');

function readPoint(text: string, name: string): Q[] {
  const parts = String(text).replace(/^\s*\(|\)\s*$/g, '').split(/\s*[,;]\s*|\s+/).filter(Boolean);
  need(parts.length >= 2 && parts.length <= 3, `"${name}" must be a point such as "1, 2" or "1, 2, 3"${decimalCommaHint(text)}`);
  return parts.map((part, i) => readQ(part, `${name} ${'xyz'[i]}`));
}

export const distanceMidpoint: Engine = {
  id: 'calc-distance-midpoint',
  formula: {
    lines: ['d = √(Σ((b − a)²))'],
    where: { d: 'the distance between the two points', a: 'the coordinates of the first point', b: 'the coordinates of the second point, in the same order' },
    assumes: [
      'Each coordinate of the first point is taken from the same coordinate of the second, the differences are squared, and the squares are added up.',
      'For two points on a plane that is d = √((x₂ − x₁)² + (y₂ − y₁)²).',
      'The midpoint is half the sum of the two points, one coordinate at a time.',
    ],
    inputs: { a: 'a', b: 'b' },
    results: { d: 'distance.value' },
    cases: [{ a: '1, 2', b: '5, 8' }, { a: '0, 0', b: '3, 4' }, { a: '-2, 5', b: '6, 1' }, { a: '1, 2, 3', b: '4, 6, 8' }, { a: '0.5, 1.5', b: '3, -2' }],
  },
  params: {
    a: { type: 'string', required: true, description: 'First point as "x, y" or "x, y, z", such as "1, 2" or "(-3, 4.5)".' },
    b: { type: 'string', required: true, description: 'Second point, written the same way.' },
  },
  run({ a: aText, b: bText }) {
    const a = readPoint(aText, 'a');
    const b = readPoint(bText, 'b');
    need(a.length === b.length, `Both points need the same number of coordinates${decimalCommaHint(aText, bText)}`);
    const names = ['x', 'y', 'z'].slice(0, a.length);
    const deltas = a.map((value, i) => qSub(b[i]!, value));
    const squares = deltas.map((d) => qMul(d, d));
    const total = squares.reduce(qAdd, ZERO);
    const distance = root(total);
    const mid = a.map((value, i) => qDiv(qAdd(value, b[i]!), q(2n)));
    const point = (p: Q[]) => `(${p.map(qText).join(', ')})`;
    const steps = [
      ...deltas.map((d, i) => `Δ${names[i]} = ${qText(b[i]!)} - ${br(a[i]!)} = ${qText(d)}`),
      `distance = √(${deltas.map((d) => (d.n < 0n || d.d !== 1n ? `(${qText(d)})²` : `${qText(d)}²`)).join(' + ')}) = √(${squares.map(qText).join(' + ')}) = √${total.d === 1n ? qText(total) : `(${qText(total)})`} = ${exactText(distance)}`,
      `midpoint = average of each coordinate = (${a.map((value, i) => `(${qText(value)} + ${qText(b[i]!)})/2`).join(', ')}) = ${point(mid)}`,
    ];
    const data: Record<string, unknown> = { distance: report(distance), distanceSquared: qText(total), midpoint: point(mid), deltas: deltas.map(qText) };
    const lines = [`distance: ${both(distance)}`, `midpoint: ${point(mid)}`];
    if (a.length === 2 && deltas[0]!.n !== 0n) {
      const m = qDiv(deltas[1]!, deltas[0]!);
      lines.push(`slope: ${qText(m)}`);
      data.slope = qText(m);
    }
    return { text: withSteps(lines.join('\n'), steps), data: { ...data, steps } };
  },
};

// ----- Pythagoras -----

export const pythagorean: Engine = {
  id: 'calc-pythagorean',
  formula: [
    {
      title: 'The hypotenuse',
      lines: ['c = √(a² + b²)'],
      where: { c: 'the hypotenuse: the longest side, opposite the right angle', a: 'one of the two shorter sides', b: 'the other shorter side' },
      assumes: ['The triangle has a right angle (90°); the rule holds for no other triangle.'],
      inputs: { a: 'a', b: 'b' },
      results: { c: 'c.value' },
      cases: [{ a: '3', b: '4' }, { a: '5', b: '12' }, { a: '2.5', b: '6' }, { a: '1', b: '1' }],
      covers: (args) => args.c === '',
    },
    {
      title: 'A shorter side',
      lines: ['b = √(c² − a²)'],
      where: { b: 'the shorter side to find', c: 'the hypotenuse', a: 'the shorter side that is known' },
      inputs: { a: 'a', c: 'c' },
      results: { b: 'b.value' },
      cases: [{ a: '5', c: '13' }, { a: '8', c: '17' }, { a: '2', c: '7.5' }, { a: '1', c: '2' }],
      covers: (args) => args.b === '',
    },
  ],
  params: {
    a: { type: 'string', default: '', description: 'One shorter side (leg); leave empty to find it.' },
    b: { type: 'string', default: '', description: 'The other leg; leave empty to find it.' },
    c: { type: 'string', default: '', description: 'The hypotenuse, the side opposite the right angle; leave empty to find it.' },
  },
  run(args) {
    const values = { a: readOptQ(args.a, 'a'), b: readOptQ(args.b, 'b'), c: readOptQ(args.c, 'c') };
    const missing = (Object.keys(values) as ('a' | 'b' | 'c')[]).filter((key) => values[key] === undefined);
    need(missing.length === 1, 'Give exactly two of a, b and c, and leave the side to find empty');
    for (const [key, value] of Object.entries(values)) if (value) need(value.n > 0n, `"${key}" must be greater than 0`);
    const sq = (x: Q) => qMul(x, x);
    const steps: string[] = [];
    let sides: Record<'a' | 'b' | 'c', Exact>;
    const { a, b, c } = values;
    if (!c) {
      const total = qAdd(sq(a!), sq(b!));
      sides = { a: t(a!), b: t(b!), c: root(total) };
      steps.push('c² = a² + b²', `c² = ${br(a!)}² + ${br(b!)}² = ${qText(sq(a!))} + ${qText(sq(b!))} = ${qText(total)}`, `c = √${br(total)}${exactText(sides.c) === `√${qText(total)}` ? '' : ` = ${exactText(sides.c)}`}`);
    } else {
      const leg = a ?? b!;
      const known = a ? 'a' : 'b';
      const unknown = a ? 'b' : 'a';
      need(qSub(c, leg).n > 0n, 'The hypotenuse c must be longer than the other side');
      const rest = qSub(sq(c), sq(leg));
      const found = root(rest);
      sides = known === 'a' ? { a: t(leg), b: found, c: t(c) } : { a: found, b: t(leg), c: t(c) };
      steps.push(`${unknown}² = c² - ${known}²`, `${unknown}² = ${br(c)}² - ${br(leg)}² = ${qText(sq(c))} - ${qText(sq(leg))} = ${qText(rest)}`, `${unknown} = √${br(rest)}${exactText(found) === `√${qText(rest)}` ? '' : ` = ${exactText(found)}`}`);
    }
    const area = scale(times(sides.a, sides.b), q(1n, 2n));
    const perimeter = plus(sides.a, sides.b, sides.c);
    const av = valueOf(sides.a), bv = valueOf(sides.b);
    const angleA = clean((Math.atan2(av, bv) * 180) / Math.PI);
    const triple = isRational(perimeter) && [sides.a, sides.b, sides.c].every((s) => s.length === 1 && s[0]!.c.d === 1n && s[0]!.root === 1n);
    const lines = [
      `${missing[0]} = ${both(sides[missing[0]!])}`,
      `sides: a = ${exactText(sides.a)}, b = ${exactText(sides.b)}, c = ${exactText(sides.c)}`,
      `angles: A = ${angleA}°, B = ${clean(90 - angleA)}°, C = 90°`,
      `area: ${both(area)}`,
      `perimeter: ${both(perimeter)}`,
    ];
    if (triple) lines.push('a, b and c are whole numbers: a Pythagorean triple');
    return {
      text: withSteps(lines.join('\n'), steps),
      data: {
        [missing[0]!]: report(sides[missing[0]!]), a: report(sides.a), b: report(sides.b), c: report(sides.c),
        angleA, angleB: clean(90 - angleA), area: report(area), perimeter: report(perimeter), triple, steps,
      },
    };
  },
};

// ----- any triangle -----

const RAD = Math.PI / 180;
interface Solved { a: number; b: number; c: number; A: number; B: number; C: number }

function triangleFacts(s: Solved) {
  const area = 0.5 * s.b * s.c * Math.sin(s.A * RAD);
  const half = (s.a + s.b + s.c) / 2;
  const sides = [s.a, s.b, s.c].map((x) => clean(x));
  const angles = [s.A, s.B, s.C];
  const near = (x: number, y: number) => Math.abs(x - y) < 1e-9 * Math.max(1, Math.abs(x), Math.abs(y));
  const kind = near(s.a, s.b) && near(s.b, s.c) ? 'equilateral' : near(s.a, s.b) || near(s.b, s.c) || near(s.a, s.c) ? 'isosceles' : 'scalene';
  const largest = Math.max(...angles);
  const corner = Math.abs(largest - 90) < 1e-9 ? 'right' : largest > 90 ? 'obtuse' : 'acute';
  return {
    a: sides[0], b: sides[1], c: sides[2], A: clean(s.A), B: clean(s.B), C: clean(s.C),
    area: clean(area), perimeter: clean(2 * half),
    type: `${kind}, ${corner}`,
    heights: { ha: clean((2 * area) / s.a), hb: clean((2 * area) / s.b), hc: clean((2 * area) / s.c) },
    inradius: clean(area / half), circumradius: clean(s.a / (2 * Math.sin(s.A * RAD))),
  };
}

function triangleSvg(s: Solved, caption = ''): string {
  // A at the origin, B along the x axis, C above.
  const pts = [[0, 0], [s.c, 0], [s.b * Math.cos(s.A * RAD), s.b * Math.sin(s.A * RAD)]] as [number, number][];
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const W = 360, H = 260, P = 30;
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) || 1;
  const k = Math.min((W - 2 * P) / (Math.max(...xs) - Math.min(...xs) || span), (H - 2 * P) / (Math.max(...ys) - Math.min(...ys) || span));
  const px = (x: number) => Math.round((P + (x - Math.min(...xs)) * k) * 10) / 10;
  const py = (y: number) => Math.round((H - P - (y - Math.min(...ys)) * k) * 10) / 10;
  const [A, B, C] = pts.map(([x, y]) => [px(x), py(y)] as const) as [readonly [number, number], readonly [number, number], readonly [number, number]];
  const label = (x: number, y: number, text: string, anchor = 'middle') => `<text x="${x}" y="${y}" text-anchor="${anchor}">${text}</text>`;
  const cx = (A[0] + B[0] + C[0]) / 3, cy = (A[1] + B[1] + C[1]) / 3;
  const away = (p: readonly [number, number], d: number): [number, number] => {
    const dx = p[0] - cx, dy = p[1] - cy, len = Math.hypot(dx, dy) || 1;
    return [Math.round((p[0] + (dx / len) * d) * 10) / 10, Math.round((p[1] + (dy / len) * d + 4) * 10) / 10];
  };
  // A side's label sits outside its edge, square to it, and anchored so the text runs away from the line.
  const sideLabel = (p: readonly [number, number], r: readonly [number, number], text: string) => {
    const mx = (p[0] + r[0]) / 2, my = (p[1] + r[1]) / 2;
    const len = Math.hypot(r[0] - p[0], r[1] - p[1]) || 1;
    let nx = -(r[1] - p[1]) / len, ny = (r[0] - p[0]) / len;
    if (nx * (mx - cx) + ny * (my - cy) < 0) { nx = -nx; ny = -ny; }
    const anchor = nx > 0.4 ? 'start' : nx < -0.4 ? 'end' : 'middle';
    const x = Math.round((mx + nx * 8) * 10) / 10, y = Math.round((my + ny * 8 + (ny > 0.4 ? 10 : ny < -0.4 ? -2 : 4)) * 10) / 10;
    return label(x, y, text, anchor);
  };
  const show = (x: number) => String(Number(x.toPrecision(4)));
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="sans-serif" font-size="12">`,
    '<title>Triangle diagram</title>',
    `<rect width="${W}" height="${H}" fill="#fff"/>`,
    caption ? label(8, 16, caption, 'start') : '',
    `<polygon points="${A.join(',')} ${B.join(',')} ${C.join(',')}" fill="#e8f0fe" stroke="#1a56db" stroke-width="2"/>`,
    label(...away(A, 14), 'A'), label(...away(B, 14), 'B'), label(...away(C, 14), 'C'),
    sideLabel(B, C, `a = ${show(s.a)}`), sideLabel(A, C, `b = ${show(s.b)}`), sideLabel(A, B, `c = ${show(s.c)}`),
    '</svg>',
  ].join('');
}

/** True when exactly the measurements named in `keys` ("abC") are given. */
const givenOnly = (args: Record<string, unknown>, keys: string): boolean => ['a', 'b', 'c', 'A', 'B', 'C'].every((key) => (args[key] !== undefined) === keys.includes(key));

export const triangle: Engine = {
  id: 'calc-triangle',
  formula: [
    {
      title: 'From three sides (the law of cosines)',
      lines: ['A = acos((b² + c² − a²) ÷ (2 × b × c)) × 180 ÷ π', 'B = acos((a² + c² − b²) ÷ (2 × a × c)) × 180 ÷ π', 'C = 180 − A − B'],
      where: { A: 'the angle opposite side a, in degrees', B: 'the angle opposite side b, in degrees', C: 'the angle opposite side c, in degrees', a: 'one side', b: 'another side', c: 'the third side' },
      assumes: ['Each side must be shorter than the other two together, or the three make no triangle.', 'Here acos gives an angle in radians, which × 180 ÷ π turns into degrees.'],
      inputs: { a: 'a', b: 'b', c: 'c' },
      results: { A: 'A', B: 'B', C: 'C' },
      cases: [{ a: 3, b: 4, c: 5 }, { a: 7, b: 10, c: 12.5 }],
      covers: (args) => givenOnly(args, 'abc'),
    },
    {
      title: 'From two sides and the angle between them (the law of cosines)',
      lines: ['c = √(a² + b² − 2 × a × b × cos(C × π ÷ 180))', 'A = acos((b² + c² − a²) ÷ (2 × b × c)) × 180 ÷ π', 'B = 180 − A − C'],
      where: { c: 'the side opposite the known angle', A: 'the angle opposite side a, in degrees', B: 'the angle opposite side b, in degrees', a: 'one known side', b: 'the other known side', C: 'the angle between them, in degrees' },
      assumes: ['The same rule holds whichever two sides and the angle between them are known.', 'Here cos takes an angle in radians, which is why degrees are first multiplied by π ÷ 180.'],
      inputs: { a: 'a', b: 'b', C: 'C' },
      results: { c: 'c', A: 'A', B: 'B' },
      cases: [{ a: 7, b: 10, C: 60 }, { a: 4.5, b: 3, C: 112 }],
      covers: (args) => givenOnly(args, 'abC'),
    },
    {
      title: 'From two angles and a side (the law of sines)',
      lines: ['C = 180 − A − B', 'a = c × sin(A × π ÷ 180) ÷ sin(C × π ÷ 180)', 'b = c × sin(B × π ÷ 180) ÷ sin(C × π ÷ 180)'],
      where: { C: 'the third angle, in degrees', a: 'the side opposite angle A', b: 'the side opposite angle B', A: 'one known angle, in degrees', B: 'the other known angle, in degrees', c: 'the known side, here the one opposite angle C' },
      assumes: ['The angles of a triangle add up to 180°.', 'Whichever side is known, each side divided by the sine of the angle opposite it gives the same number.'],
      inputs: { A: 'A', B: 'B', c: 'c' },
      results: { C: 'C', a: 'a', b: 'b' },
      cases: [{ A: 40, B: 60, c: 10 }, { A: 25, B: 110, c: 6.4 }],
      covers: (args) => givenOnly(args, 'ABc'),
    },
    {
      title: 'From two sides and an angle opposite one of them (the law of sines)',
      lines: ['B = asin(b × sin(A × π ÷ 180) ÷ a) × 180 ÷ π', 'C = 180 − A − B', 'c = a × sin(C × π ÷ 180) ÷ sin(A × π ÷ 180)'],
      where: { B: 'the angle opposite side b, in degrees', C: 'the third angle, in degrees', c: 'the third side', a: 'the side opposite the known angle', b: 'the other known side', A: 'the known angle, in degrees' },
      assumes: ['Two triangles can fit these measurements: the second has 180° − B in place of B, and both are given when it does.', 'When b × sin A is more than a, no triangle fits.'],
      inputs: { a: 'a', b: 'b', A: 'A' },
      results: { B: 'B', C: 'C', c: 'c' },
      cases: [{ a: 6, b: 8, A: 35 }, { a: 12, b: 7, A: 50 }],
      covers: (args) => givenOnly(args, 'abA'),
    },
    {
      title: 'Area, perimeter and circles of the solved triangle',
      lines: ['area = b × c × sin(A × π ÷ 180) ÷ 2', 'perimeter = a + b + c', 'r = 2 × area ÷ perimeter', 'R = a ÷ (2 × sin(A × π ÷ 180))'],
      where: {
        area: 'the area', perimeter: 'the perimeter', r: 'the radius of the circle that fits inside the triangle', R: 'the radius of the circle through its three corners',
        a: 'the side opposite angle A', b: 'a second side', c: 'the third side', A: 'the angle between sides b and c, in degrees',
      },
      assumes: ['The height onto a side is twice the area divided by that side.'],
      inputs: { a: 'data:a', b: 'data:b', c: 'data:c', A: 'data:A' },
      results: { area: 'area', perimeter: 'perimeter', r: 'inradius', R: 'circumradius' },
      cases: [{ a: 3, b: 4, c: 5 }, { a: 7, b: 10, C: 60 }, { A: 40, B: 60, c: 10 }, { a: 6, b: 8, A: 35 }],
    },
  ],
  params: {
    a: { ...optNum('Side a, opposite angle A.'), label: 'Side a' },
    b: { ...optNum('Side b, opposite angle B.'), label: 'Side b' },
    c: { ...optNum('Side c, opposite angle C.'), label: 'Side c' },
    A: { ...optNum('Angle A in degrees.'), label: 'Angle A' },
    B: { ...optNum('Angle B in degrees.'), label: 'Angle B' },
    C: { ...optNum('Angle C in degrees.'), label: 'Angle C' },
  },
  run(args) {
    const sideKeys = ['a', 'b', 'c'] as const;
    const angleKeys = ['A', 'B', 'C'] as const;
    const sides = sideKeys.map((key) => args[key] as number | undefined);
    const angles = angleKeys.map((key) => args[key] as number | undefined);
    const known = [...sides, ...angles].filter((x) => x !== undefined).length;
    need(known === 3, `Give exactly three of a, b, c, A, B and C (got ${known})`);
    need(sides.some((x) => x !== undefined), 'Give at least one side: three angles fix the shape but not the size');
    sides.forEach((x, i) => x === undefined || need(x > 0, `Side ${sideKeys[i]} must be greater than 0`));
    angles.forEach((x, i) => x === undefined || need(x > 0 && x < 180, `Angle ${angleKeys[i]} must be between 0 and 180 degrees`));
    const steps: string[] = [];
    const solutions: Solved[] = [];
    const sine = (x: number) => Math.sin(x * RAD);
    const fromAngles = (S: number[], A3: number[], i: number) => {
      // Law of sines from the known side i.
      const ratio = S[i]! / sine(A3[i]!);
      steps.push(`Law of sines: ${sideKeys[i]} / sin ${angleKeys[i]} = ${clean(ratio)}`);
      const out = [0, 1, 2].map((j) => (j === i ? S[i]! : ratio * sine(A3[j]!)));
      [0, 1, 2].filter((j) => j !== i).forEach((j) => steps.push(`${sideKeys[j]} = ${clean(ratio)} × sin ${clean(A3[j]!)}° = ${clean(out[j]!)}`));
      return out;
    };
    const sssAngles = (S: number[], explain = true) => {
      const [a, b, c] = S as [number, number, number];
      // The half-angle form, tan(A/2) = √((s-b)(s-c) / (s(s-a))), with each difference taken so
      // that nearly equal sides cancel exactly: acos of the law of cosines loses every digit of a
      // needle-thin angle (sides 1e-10, 1, 1).
      const excess = (p: number, q: number, r: number) => {
        const [big, small] = p >= q ? [p, q] : [q, p];
        return Math.max(0, (big - r) + small);
      };
      const whole = a + b + c;
      const [xa, xb, xc] = [excess(b, c, a), excess(a, c, b), excess(a, b, c)];
      const half = (x: number, y: number, z: number) => (2 * Math.atan(Math.sqrt((y * z) / (whole * x)))) / RAD;
      const A = half(xa, xb, xc);
      const B = half(xb, xa, xc);
      if (explain) steps.push(`Law of cosines: A = acos((b² + c² - a²) / 2bc) = ${clean(A)}°`, `B = acos((a² + c² - b²) / 2ac) = ${clean(B)}°`, `C = 180° - A - B = ${clean(180 - A - B)}°`);
      return [A, B, 180 - A - B];
    };
    const angleCount = angles.filter((x) => x !== undefined).length;
    let method: string;
    let ambiguous = '';
    if (angleCount >= 2) {
      method = angleCount === 2 && sides.findIndex((x) => x !== undefined) === angles.findIndex((x) => x === undefined) ? 'ASA' : 'AAS';
      const sum = angles.reduce<number>((acc, x) => acc + (x ?? 0), 0);
      need(sum < 180, 'The two angles add up to 180° or more, so there is no triangle');
      const missingAngle = angles.findIndex((x) => x === undefined);
      const A3 = angles.map((x) => x ?? 180 - sum);
      steps.push(`${angleKeys[missingAngle]} = 180° - ${angles.filter((x) => x !== undefined).join('° - ')}° = ${clean(180 - sum)}°`);
      const i = sides.findIndex((x) => x !== undefined);
      const S = fromAngles(sides.map((x) => x ?? 0), A3, i);
      solutions.push({ a: S[0]!, b: S[1]!, c: S[2]!, A: A3[0]!, B: A3[1]!, C: A3[2]! });
    } else if (angleCount === 0) {
      method = 'SSS';
      const [a, b, c] = sides as [number, number, number];
      // Checked in exact decimals, so 0.1 + 0.2 = 0.3 is the flat case it is.
      const [qa, qb, qc] = [qFromNumber(a), qFromNumber(b), qFromNumber(c)];
      const longer = (x: Q, y: Q, z: Q) => qSub(qAdd(x, y), z).n > 0n;
      need(longer(qa, qb, qc) && longer(qa, qc, qb) && longer(qb, qc, qa), 'Each side must be shorter than the other two together (the triangle inequality), so these sides make no triangle');
      const [A, B, C] = sssAngles(sides as number[]) as [number, number, number];
      solutions.push({ a, b, c, A, B, C });
    } else {
      const k = angles.findIndex((x) => x !== undefined);
      const angle = angles[k]!;
      if (sides[k] === undefined) {
        method = 'SAS';
        const [i, j] = [0, 1, 2].filter((x) => x !== k) as [number, number];
        const x = sides[i]!, y = sides[j]!;
        const opposite = Math.sqrt(x * x + y * y - 2 * x * y * Math.cos(angle * RAD));
        steps.push(`Law of cosines: ${sideKeys[k]}² = ${sideKeys[i]}² + ${sideKeys[j]}² - 2·${sideKeys[i]}·${sideKeys[j]}·cos ${angleKeys[k]}, so ${sideKeys[k]} = ${clean(opposite)}`);
        const S = sides.map((s) => s ?? opposite) as number[];
        const A3 = sssAngles(S, false);
        const [first, last] = [i, j].map((x) => angleKeys[x]!);
        const [p, r] = [j, k].map((x) => sideKeys[x]!);
        steps.push(`Law of cosines: ${first} = acos((${p}² + ${sideKeys[k]}² - ${sideKeys[i]}²) / 2${p}${r}) = ${clean(A3[i]!)}°`,
          `${last} = 180° - ${angleKeys[k]} - ${first} = ${clean(A3[j]!)}°`);
        solutions.push({ a: S[0]!, b: S[1]!, c: S[2]!, A: A3[0]!, B: A3[1]!, C: A3[2]! });
      } else {
        method = 'SSA';
        // The other known side j: sin J = side_j · sin K / side_k; there may be two answers.
        const j = [0, 1, 2].find((x) => x !== k && sides[x] !== undefined)!;
        let ratio = (sides[j]! * sine(angle)) / sides[k]!;
        // A sine within rounding of 1 is the one right triangle (4, 8 and 30°: sin B = 8 × 0.5 / 4),
        // not two triangles a hair either side of 90°.
        if (Math.abs(ratio - 1) < 1e-12) ratio = 1;
        steps.push(`Law of sines: sin ${angleKeys[j]} = ${sideKeys[j]} × sin ${angleKeys[k]} / ${sideKeys[k]} = ${clean(ratio)}`);
        need(ratio <= 1 + 1e-12, `sin ${angleKeys[j]} would be ${clean(ratio)}, more than 1, so no triangle has these measurements`);
        const first = Math.asin(Math.min(1, ratio)) / RAD;
        const candidates = [first, 180 - first].filter((x, i) => (i === 0 || Math.abs(x - first) > 1e-9) && angle + x < 180 - 1e-9);
        need(candidates.length > 0, 'These measurements make no triangle');
        if (candidates.length === 2) {
          steps.push(`The ambiguous case: ${angleKeys[j]} = ${clean(candidates[0]!)}° or 180° - that = ${clean(candidates[1]!)}°, so two triangles fit`);
          ambiguous = `two triangles fit these measurements: ${angleKeys[j]} = ${clean(candidates[0]!)}° or ${clean(candidates[1]!)}°`;
        } else steps.push(`${angleKeys[j]} = asin ${clean(ratio)} = ${clean(first)}°${ratio === 1 ? ', a right angle' : ` (180° - that would leave no room for ${angleKeys[k]})`}`);
        const m = 3 - j - k;
        const ratioK = sides[k]! / sine(angle);
        candidates.forEach((J, n) => {
          const A3 = [0, 0, 0];
          A3[k] = angle; A3[j] = J;
          A3[m] = 180 - angle - J;
          const S = sides.map((x) => x ?? 0);
          S[m] = ratioK * sine(A3[m]!);
          const which = candidates.length === 2 ? `Triangle ${n + 1}: ` : '';
          steps.push(`${which}${angleKeys[m]} = 180° - ${angleKeys[k]} - ${angleKeys[j]} = ${clean(A3[m]!)}°`,
            `${which}${sideKeys[m]} = ${sideKeys[k]} / sin ${angleKeys[k]} × sin ${angleKeys[m]} = ${clean(ratioK)} × sin ${clean(A3[m]!)}° = ${clean(S[m]!)}`);
          solutions.push({ a: S[0]!, b: S[1]!, c: S[2]!, A: A3[0]!, B: A3[1]!, C: A3[2]! });
        });
      }
    }
    const facts = solutions.map(triangleFacts);
    const describe = (f: ReturnType<typeof triangleFacts>) => [
      `sides: a = ${f.a}, b = ${f.b}, c = ${f.c}`,
      `angles: A = ${f.A}°, B = ${f.B}°, C = ${f.C}°`,
      `area: ${f.area}`, `perimeter: ${f.perimeter}`, `type: ${f.type}`,
      `heights: ha = ${f.heights.ha}, hb = ${f.heights.hb}, hc = ${f.heights.hc}`,
      `inradius: ${f.inradius}, circumradius: ${f.circumradius}`,
    ].join('\n');
    const body = facts.length === 1 ? describe(facts[0]!) : facts.map((f, i) => `triangle ${i + 1}:\n${describe(f)}`).join('\n\n');
    const other = facts[1];
    // The diagram draws triangle 1; its caption gives what differs in triangle 2.
    const differs = other ? (['A', 'B', 'C', 'a', 'b', 'c'] as const).filter((key) => other[key] !== facts[0]![key])
      .map((key) => `${key} = ${Number(other[key]!.toPrecision(4))}${key === key.toUpperCase() ? '°' : ''}`) : [];
    const caption = other ? `Triangle 1 of 2 (triangle 2 has ${differs.join(', ')})` : '';
    return {
      text: withSteps(`case: ${method}${ambiguous ? `\n${ambiguous}` : ''}\n${body}`, steps),
      data: { case: method, solutions: facts, ...facts[0], count: facts.length, svg: triangleSvg(solutions[0]!, caption), steps },
    };
  },
};

// ----- areas of flat shapes -----

const AREA_SHAPES = ['square', 'rectangle', 'triangle', 'triangle-sides', 'circle', 'semicircle', 'sector', 'ellipse', 'trapezoid', 'parallelogram', 'rhombus', 'regular-polygon', 'annulus'] as const;

/** A length param: a positive exact number, or undefined. */
function length(args: Record<string, unknown>, key: string): Q | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  need(typeof value === 'number' && value > 0, `"${key}" must be greater than 0`);
  return qFromNumber(value);
}

/** "an annulus", "a regular polygon", "a triangle (from three sides)": a shape id in words with its article. */
function aShape(shape: string): string {
  const words = shape === 'triangle-sides' ? 'triangle (from three sides)' : shape.replace(/-/g, ' ');
  return `${/^[aeiou]/.test(words) ? 'an' : 'a'} ${words}`;
}
const AShape = (shape: string) => aShape(shape).replace(/^a/, 'A');

function needAll(args: Record<string, unknown>, shape: string, ...keys: string[]): Q[] {
  const missing = keys.filter((key) => args[key] === undefined || args[key] === null);
  need(missing.length === 0, `${AShape(shape)} needs ${keys.map((k) => `"${k}"`).join(', ')} (missing ${missing.join(', ')})`);
  return keys.map((key) => length(args, key)!);
}

/** The radius of a circle from radius, diameter or circumference, with how it was found. */
function radiusOf(args: Record<string, unknown>, shape: string, steps: string[]): Exact {
  const r = length(args, 'radius');
  const d = length(args, 'diameter');
  const c = length(args, 'circumference');
  const given = [r, d, c].filter(Boolean).length;
  need(given <= 1, `Give only one of "radius", "diameter" or "circumference" for ${aShape(shape)}, not ${given === 3 ? 'all three' : 'two'}`);
  need(given === 1, `${AShape(shape)} needs one of "radius", "diameter" or "circumference"`);
  if (r) return t(r);
  if (d) { steps.push(`r = d / 2 = ${qText(d)} / 2 = ${qText(qDiv(d, q(2n)))}`); return t(qDiv(d, q(2n))); }
  const radius = t(qDiv(c!, q(2n)), 1n, -1);
  steps.push(`r = C / 2π = ${qText(c!)} / 2π = ${exactText(radius)}`);
  return radius;
}

const PI: Exact = t(ONE, 1n, 1);
const num = (x: Q): Exact => t(x);

function withUnits(text: string, units: string, power: number): string {
  return units ? `${text} ${units}${power === 1 ? '' : power === 2 ? '²' : '³'}` : text;
}

/** n / (4 tan(π / n)) as a sum of coefficient × √root terms, for the polygons where it is one. */
const POLYGON_SURDS: Record<number, [Q, bigint][]> = {
  3: [[q(1n, 4n), 3n]], // √3 / 4
  4: [[ONE, 1n]],
  6: [[q(3n, 2n), 3n]], // 3√3 / 2
  8: [[q(2n), 1n], [q(2n), 2n]], // 2 + 2√2
  12: [[q(6n), 1n], [q(3n), 3n]], // 6 + 3√3
};

export const area: Engine = {
  id: 'calc-area',
  formula: [
    {
      title: 'Square',
      when: { shape: 'square' },
      lines: ['A = s²', 'P = 4 × s'],
      where: { A: 'the area', P: 'the perimeter', s: 'the length of a side' },
      inputs: { s: 'side' },
      results: { A: 'area.value', P: 'perimeter.value' },
      cases: [{ shape: 'square', side: 5 }, { shape: 'square', side: 2.4 }],
    },
    {
      title: 'Rectangle',
      when: { shape: 'rectangle' },
      lines: ['A = l × w', 'P = 2 × (l + w)'],
      where: { A: 'the area', P: 'the perimeter', l: 'the length', w: 'the width' },
      inputs: { l: 'length', w: 'width' },
      results: { A: 'area.value', P: 'perimeter.value' },
      cases: [{ shape: 'rectangle', length: 8, width: 3 }, { shape: 'rectangle', length: 12.5, width: 4.2 }],
    },
    {
      title: 'Triangle',
      when: { shape: 'triangle' },
      lines: ['A = b × h ÷ 2'],
      where: { A: 'the area', b: 'the base', h: 'the height, measured at a right angle to the base' },
      inputs: { b: 'base', h: 'height' },
      results: { A: 'area.value' },
      cases: [{ shape: 'triangle', base: 10, height: 6 }, { shape: 'triangle', base: 7.5, height: 3.2 }],
    },
    {
      title: 'Triangle from its three sides (Heron’s formula)',
      when: { shape: 'triangle-sides' },
      lines: ['A = √(s × (s − a) × (s − b) × (s − c))', 's = (a + b + c) ÷ 2', 'P = a + b + c'],
      where: { A: 'the area', s: 'half the perimeter', P: 'the perimeter', a: 'the first side', b: 'the second side', c: 'the third side' },
      assumes: ['Each side must be shorter than the other two together, or the three make no triangle.'],
      inputs: { a: 'a', b: 'b', c: 'c' },
      results: { A: 'area.value', P: 'perimeter.value' },
      cases: [{ shape: 'triangle-sides', a: 3, b: 4, c: 5 }, { shape: 'triangle-sides', a: 7, b: 8, c: 9 }],
    },
    {
      title: 'Circle',
      when: { shape: 'circle' },
      lines: ['A = π × r²', 'C = 2 × π × r', 'd = 2 × r'],
      where: { A: 'the area', C: 'the circumference', d: 'the diameter', r: 'the radius' },
      assumes: ['Given the diameter instead, the radius is half of it; given the circumference, the radius is C ÷ (2 × π).'],
      inputs: { r: 'radius' },
      results: { A: 'area.value', C: 'perimeter.value', d: 'diameter.value' },
      cases: [{ shape: 'circle', radius: 3 }, { shape: 'circle', radius: 12.5 }],
      covers: (args) => args.radius !== undefined,
    },
    {
      title: 'Semicircle',
      when: { shape: 'semicircle' },
      lines: ['A = π × r² ÷ 2', 'P = π × r + 2 × r'],
      where: { A: 'the area', P: 'the perimeter: the curved edge and the straight one', r: 'the radius' },
      assumes: ['Given the diameter instead, the radius is half of it.'],
      inputs: { r: 'radius' },
      results: { A: 'area.value', P: 'perimeter.value' },
      cases: [{ shape: 'semicircle', radius: 4 }, { shape: 'semicircle', radius: 2.5 }],
      covers: (args) => args.radius !== undefined,
    },
    {
      title: 'Sector',
      when: { shape: 'sector' },
      lines: ['A = θ ÷ 360 × π × r²', 'arc = θ ÷ 360 × 2 × π × r', 'P = arc + 2 × r'],
      where: { A: 'the area', arc: 'the length of the curved edge', P: 'the perimeter: the arc and the two straight edges', θ: 'the angle of the sector in degrees', r: 'the radius' },
      assumes: ['Given the diameter instead, the radius is half of it.'],
      inputs: { r: 'radius', θ: 'angle' },
      results: { A: 'area.value', arc: 'arcLength.value', P: 'perimeter.value' },
      cases: [{ shape: 'sector', radius: 6, angle: 60 }, { shape: 'sector', radius: 2.5, angle: 135 }],
      covers: (args) => args.radius !== undefined,
    },
    {
      title: 'Ellipse',
      when: { shape: 'ellipse' },
      lines: ['A = π × a × b', 'P = π × (a + b) × (1 + 3 × k ÷ (10 + √(4 − 3 × k)))', 'k = ((a − b) ÷ (a + b))²'],
      where: { A: 'the area', P: 'the perimeter, nearly', k: 'a measure of how far the ellipse is from a circle', a: 'half the long axis', b: 'half the short axis' },
      assumes: ['The perimeter of an ellipse has no exact formula; this one is Ramanujan’s, which is very close.'],
      inputs: { a: 'a', b: 'b' },
      results: { A: 'area.value', P: 'perimeter.value' },
      cases: [{ shape: 'ellipse', a: 5, b: 3 }, { shape: 'ellipse', a: 10, b: 2.5 }],
    },
    {
      title: 'Trapezoid',
      when: { shape: 'trapezoid' },
      lines: ['A = (a + b) × h ÷ 2'],
      where: { A: 'the area', a: 'one of the two parallel sides', b: 'the other parallel side', h: 'the height: the distance between the parallel sides' },
      inputs: { a: 'a', b: 'b', h: 'height' },
      results: { A: 'area.value' },
      cases: [{ shape: 'trapezoid', a: 6, b: 10, height: 4 }, { shape: 'trapezoid', a: 3.5, b: 8, height: 2.2 }],
    },
    {
      title: 'Parallelogram',
      when: { shape: 'parallelogram' },
      lines: ['A = b × h'],
      where: { A: 'the area', b: 'the base', h: 'the height, measured at a right angle to the base' },
      inputs: { b: 'base', h: 'height' },
      results: { A: 'area.value' },
      cases: [{ shape: 'parallelogram', base: 9, height: 4 }, { shape: 'parallelogram', base: 6.5, height: 2.8 }],
    },
    {
      title: 'Rhombus',
      when: { shape: 'rhombus' },
      lines: ['A = p × q ÷ 2', 's = √((p ÷ 2)² + (q ÷ 2)²)', 'P = 4 × s'],
      where: { A: 'the area', s: 'the length of a side', P: 'the perimeter', p: 'one diagonal', q: 'the other diagonal' },
      inputs: { p: 'a', q: 'b' },
      results: { A: 'area.value', s: 'side.value', P: 'perimeter.value' },
      cases: [{ shape: 'rhombus', a: 6, b: 8 }, { shape: 'rhombus', a: 10, b: 5.5 }],
    },
    {
      title: 'Regular polygon',
      when: { shape: 'regular-polygon' },
      lines: ['A = n × s² ÷ (4 × tan(π ÷ n))', 'P = n × s'],
      where: { A: 'the area', P: 'the perimeter', n: 'the number of sides', s: 'the length of a side' },
      assumes: ['The angle π ÷ n is in radians, which is 180° ÷ n.'],
      inputs: { n: 'sides', s: 'side' },
      results: { A: 'area.value', P: 'perimeter.value' },
      cases: [{ shape: 'regular-polygon', sides: 6, side: 4 }, { shape: 'regular-polygon', sides: 5, side: 3 }, { shape: 'regular-polygon', sides: 7, side: 2.5 }],
    },
    {
      title: 'Annulus (ring)',
      when: { shape: 'annulus' },
      lines: ['A = π × (R² − r²)'],
      where: { A: 'the area of the ring', R: 'the outer radius', r: 'the inner radius' },
      inputs: { R: 'radius', r: 'innerRadius' },
      results: { A: 'area.value' },
      cases: [{ shape: 'annulus', radius: 5, innerRadius: 3 }, { shape: 'annulus', radius: 9.5, innerRadius: 2 }],
    },
  ],
  params: {
    shape: { type: 'enum', values: AREA_SHAPES, default: 'rectangle', description: 'The shape. triangle uses base and height; triangle-sides uses a, b and c (Heron\'s formula); trapezoid uses a and b as the parallel sides; ellipse uses a and b as the semi-axes; rhombus uses a and b as the diagonals.' },
    side: optNum('Side length (square, regular polygon).'),
    length: optNum('Length (rectangle).'),
    width: optNum('Width (rectangle).'),
    base: optNum('Base (triangle, parallelogram).'),
    height: optNum('Perpendicular height (triangle, trapezoid, parallelogram).'),
    radius: optNum('Radius (circle, semicircle, sector; the outer radius of an annulus).'),
    diameter: optNum('Diameter, instead of the radius.'),
    circumference: optNum('Circumference, instead of the radius (circle).'),
    a: optNum('First value: parallel side (trapezoid), semi-axis (ellipse), diagonal (rhombus) or side a (triangle-sides).'),
    b: optNum('Second value, as for a.'),
    c: optNum('Side c (triangle-sides).'),
    angle: optNum('Angle of a sector in degrees.'),
    sides: optNum('Number of sides of a regular polygon (3 or more).'),
    innerRadius: optNum('Inner radius of an annulus (ring).'),
    units: { type: 'string', default: '', description: 'Unit of the lengths, such as cm, to label the answers (cm, cm²).' },
  },
  run(args) {
    const shape = args.shape as (typeof AREA_SHAPES)[number];
    const steps: string[] = [];
    let areaValue: Exact | number;
    let perimeter: Exact | number | undefined;
    let formula: string;
    const extra: Record<string, unknown> = {};
    switch (shape) {
      case 'square': {
        const [s] = needAll(args, shape, 'side') as [Q];
        formula = 'A = s²'; areaValue = num(qMul(s, s)); perimeter = num(qMul(s, q(4n)));
        steps.push(`A = ${qText(s)}² = ${exactText(areaValue)}`, `P = 4s = ${exactText(perimeter)}`);
        extra.diagonal = report(root(qMul(q(2n), qMul(s, s))));
        break;
      }
      case 'rectangle': {
        const [l, w] = needAll(args, shape, 'length', 'width') as [Q, Q];
        formula = 'A = l × w'; areaValue = num(qMul(l, w)); perimeter = num(qMul(q(2n), qAdd(l, w)));
        steps.push(`A = ${qText(l)} × ${qText(w)} = ${exactText(areaValue)}`, `P = 2(l + w) = ${exactText(perimeter)}`);
        extra.diagonal = report(root(qAdd(qMul(l, l), qMul(w, w))));
        break;
      }
      case 'triangle': case 'parallelogram': {
        const [base, h] = needAll(args, shape, 'base', 'height') as [Q, Q];
        const half = shape === 'triangle';
        formula = half ? 'A = ½ × b × h' : 'A = b × h';
        areaValue = num(qMul(qMul(base, h), half ? q(1n, 2n) : ONE));
        steps.push(`A = ${half ? '½ × ' : ''}${qText(base)} × ${qText(h)} = ${exactText(areaValue)}`);
        break;
      }
      case 'triangle-sides': {
        const [a, b, c] = needAll(args, shape, 'a', 'b', 'c') as [Q, Q, Q];
        need(qSub(qAdd(a, b), c).n > 0n && qSub(qAdd(a, c), b).n > 0n && qSub(qAdd(b, c), a).n > 0n, 'Each side must be shorter than the other two together, so these sides make no triangle');
        const s = qDiv(qAdd(qAdd(a, b), c), q(2n));
        const product = qMul(qMul(s, qSub(s, a)), qMul(qSub(s, b), qSub(s, c)));
        formula = 'Heron: A = √(s(s - a)(s - b)(s - c)), s = (a + b + c) / 2';
        areaValue = root(product);
        perimeter = num(qMul(s, q(2n)));
        steps.push(`s = (${qText(a)} + ${qText(b)} + ${qText(c)}) / 2 = ${qText(s)}`, `A = √(${qText(s)} × ${qText(qSub(s, a))} × ${qText(qSub(s, b))} × ${qText(qSub(s, c))}) = √${qText(product)} = ${exactText(areaValue)}`);
        break;
      }
      case 'circle': case 'semicircle': case 'sector': {
        const r = radiusOf(args, shape, steps);
        const rr = times(r, r);
        let fraction = ONE;
        if (shape === 'semicircle') fraction = q(1n, 2n);
        if (shape === 'sector') {
          need(typeof args.angle === 'number' && args.angle > 0 && args.angle <= 360, 'A sector needs "angle" in degrees, above 0 and at most 360');
          fraction = qDiv(qFromNumber(args.angle as number), q(360n));
        }
        areaValue = scale(times(PI, rr), fraction);
        const arc = scale(times(PI, scale(r, q(2n))), fraction);
        formula = shape === 'circle' ? 'A = πr²' : shape === 'semicircle' ? 'A = ½πr²' : 'A = (θ / 360) × πr²';
        steps.push(`A = ${shape === 'circle' ? '' : `${qText(fraction)} × `}π × (${exactText(r)})² = ${exactText(areaValue)}`);
        perimeter = shape === 'circle' ? arc : plus(arc, scale(r, q(2n)));
        steps.push(shape === 'circle' ? `C = 2πr = ${exactText(arc)}` : `P = arc + 2r = ${exactText(arc)} + ${exactText(scale(r, q(2n)))}`);
        Object.assign(extra, { radius: report(r), diameter: report(scale(r, q(2n))) });
        if (shape !== 'circle') extra.arcLength = report(arc);
        break;
      }
      case 'ellipse': {
        const [a, b] = needAll(args, shape, 'a', 'b') as [Q, Q];
        formula = 'A = πab';
        areaValue = t(qMul(a, b), 1n, 1);
        steps.push(`A = π × ${qText(a)} × ${qText(b)} = ${exactText(areaValue)}`);
        // Ramanujan's second approximation; no closed form exists.
        const x = qNumber(a), y = qNumber(b);
        const hh = ((x - y) / (x + y)) ** 2;
        perimeter = clean(Math.PI * (x + y) * (1 + (3 * hh) / (10 + Math.sqrt(4 - 3 * hh))));
        extra.perimeterNote = 'approximate (Ramanujan), as an ellipse\'s perimeter has no exact formula';
        break;
      }
      case 'trapezoid': {
        const [a, b, h] = needAll(args, shape, 'a', 'b', 'height') as [Q, Q, Q];
        formula = 'A = ½(a + b)h';
        areaValue = num(qMul(qMul(qAdd(a, b), h), q(1n, 2n)));
        steps.push(`A = ½ × (${qText(a)} + ${qText(b)}) × ${qText(h)} = ${exactText(areaValue)}`);
        break;
      }
      case 'rhombus': {
        const [p, r] = needAll(args, shape, 'a', 'b') as [Q, Q];
        formula = 'A = ½ × d1 × d2';
        areaValue = num(qMul(qMul(p, r), q(1n, 2n)));
        const side = root(qAdd(qMul(qDiv(p, q(2n)), qDiv(p, q(2n))), qMul(qDiv(r, q(2n)), qDiv(r, q(2n)))));
        perimeter = scale(side, q(4n));
        steps.push(`A = ½ × ${qText(p)} × ${qText(r)} = ${exactText(areaValue)}`, `side = √((d1/2)² + (d2/2)²) = ${exactText(side)}`, `P = 4 × side = ${exactText(perimeter)}`);
        extra.side = report(side);
        break;
      }
      case 'regular-polygon': {
        const [s] = needAll(args, shape, 'side') as [Q];
        const n = args.sides as number | undefined;
        need(n !== undefined && Number.isInteger(n) && n >= 3 && n <= 1000, 'A regular polygon needs "sides", a whole number from 3 to 1000');
        formula = 'A = n s² / (4 tan(π / n))';
        const sv = qNumber(s);
        // Where n / (4 tan(π / n)) is a sum of plain surds, the area is given exactly in them.
        const surds = POLYGON_SURDS[n];
        areaValue = surds
          ? plus(...surds.map(([c, r]) => t(qMul(c, qMul(s, s)), r)))
          : clean((n * sv * sv) / (4 * Math.tan(Math.PI / n)));
        perimeter = num(qMul(s, q(BigInt(n))));
        steps.push(`A = ${n} × ${qText(s)}² / (4 tan(180° / ${n})) = ${typeof areaValue === 'number' ? areaValue : exactText(areaValue)}`, `P = n × s = ${exactText(perimeter)}`);
        Object.assign(extra, { apothem: clean(sv / (2 * Math.tan(Math.PI / n))), circumradius: clean(sv / (2 * Math.sin(Math.PI / n))), interiorAngle: clean(180 - 360 / n) });
        break;
      }
      case 'annulus': {
        const R = t(needAll(args, shape, 'radius')[0]!);
        const r = t(needAll(args, shape, 'innerRadius')[0]!);
        need(valueOf(R) > valueOf(r), '"innerRadius" must be smaller than "radius"');
        formula = 'A = π(R² - r²)';
        const diff = plus(times(R, R), scale(times(r, r), q(-1n)));
        areaValue = times(PI, diff);
        steps.push(`A = π × (${exactText(R)}² - ${exactText(r)}²) = π × ${exactText(diff)} = ${exactText(areaValue)}`);
        break;
      }
      default:
        throw new ToolError(`Unknown shape "${shape}"`);
    }
    const units = String(args.units ?? '').trim();
    const areaReport = typeof areaValue === 'number' ? { exact: String(areaValue), value: areaValue } : report(areaValue);
    const perimeterReport = perimeter === undefined ? undefined : typeof perimeter === 'number' ? { exact: String(perimeter), value: perimeter } : report(perimeter);
    const show = (x: Exact | number, power: number) => withUnits(typeof x === 'number' ? String(x) : both(x), units, power);
    const lines = [`area: ${show(areaValue, 2)}`];
    if (perimeter !== undefined) lines.push(`${shape === 'circle' ? 'circumference' : 'perimeter'}: ${show(perimeter, 1)}${extra.perimeterNote ? ' (approximate)' : ''}`);
    for (const key of ['radius', 'diameter', 'arcLength', 'side', 'diagonal'] as const) {
      const value = extra[key] as { exact: string; value: number } | undefined;
      if (value) lines.push(`${key === 'arcLength' ? 'arc length' : key}: ${withUnits(value.exact === String(value.value) ? value.exact : `${value.exact} ≈ ${value.value}`, units, 1)}`);
    }
    for (const key of ['apothem', 'circumradius'] as const) if (extra[key] !== undefined) lines.push(`${key}: ${withUnits(String(extra[key]), units, 1)}`);
    if (extra.interiorAngle !== undefined) lines.push(`interior angle: ${extra.interiorAngle}°`);
    lines.push(`formula: ${formula}`);
    return {
      text: withSteps(lines.join('\n'), steps),
      data: { shape, area: areaReport, ...(perimeterReport ? { perimeter: perimeterReport } : {}), formula, ...extra, steps },
    };
  },
};

// ----- volume and surface area of solids -----

const SOLIDS = ['cube', 'cuboid', 'cylinder', 'cone', 'sphere', 'hemisphere', 'pyramid', 'triangular-prism', 'frustum', 'capsule'] as const;

export const solid: Engine = {
  id: 'calc-solid',
  formula: [
    {
      title: 'Cube',
      when: { measure: 'volume', shape: 'cube' },
      lines: ['V = s³'],
      where: { V: 'the volume', s: 'the length of an edge' },
      inputs: { s: 'side' },
      results: { V: 'volume.value' },
      cases: [{ shape: 'cube', side: 3 }, { shape: 'cube', side: 4.5 }],
    },
    {
      title: 'Cuboid (box)',
      when: { measure: 'volume', shape: 'cuboid' },
      lines: ['V = l × w × h'],
      where: { V: 'the volume', l: 'the length', w: 'the width', h: 'the height' },
      inputs: { l: 'length', w: 'width', h: 'height' },
      results: { V: 'volume.value' },
      cases: [{ shape: 'cuboid', length: 4, width: 3, height: 2 }, { shape: 'cuboid', length: 12.5, width: 6, height: 3.2 }],
    },
    {
      title: 'Cylinder',
      when: { measure: 'volume', shape: 'cylinder' },
      lines: ['V = π × r² × h'],
      where: { V: 'the volume', r: 'the radius', h: 'the height' },
      assumes: ['Given the diameter instead, the radius is half of it.'],
      inputs: { r: 'radius', h: 'height' },
      results: { V: 'volume.value' },
      cases: [{ shape: 'cylinder', radius: 3, height: 10 }, { shape: 'cylinder', radius: 1.5, height: 7.2 }],
      covers: (args) => args.radius !== undefined,
    },
    {
      title: 'Cone',
      when: { measure: 'volume', shape: 'cone' },
      lines: ['V = π × r² × h ÷ 3'],
      where: { V: 'the volume', r: 'the radius of the base', h: 'the height, from the base to the tip' },
      assumes: ['Given the diameter instead, the radius is half of it.'],
      inputs: { r: 'radius', h: 'height' },
      results: { V: 'volume.value' },
      cases: [{ shape: 'cone', radius: 3, height: 4 }, { shape: 'cone', radius: 2.5, height: 9 }],
      covers: (args) => args.radius !== undefined,
    },
    {
      title: 'Sphere',
      when: { measure: 'volume', shape: 'sphere' },
      lines: ['V = 4 ÷ 3 × π × r³'],
      where: { V: 'the volume', r: 'the radius' },
      assumes: ['Given the diameter instead, the radius is half of it.'],
      inputs: { r: 'radius' },
      results: { V: 'volume.value' },
      cases: [{ shape: 'sphere', radius: 3 }, { shape: 'sphere', radius: 6.5 }],
      covers: (args) => args.radius !== undefined,
    },
    {
      title: 'Hemisphere',
      when: { measure: 'volume', shape: 'hemisphere' },
      lines: ['V = 2 ÷ 3 × π × r³'],
      where: { V: 'the volume', r: 'the radius' },
      assumes: ['Given the diameter instead, the radius is half of it.'],
      inputs: { r: 'radius' },
      results: { V: 'volume.value' },
      cases: [{ shape: 'hemisphere', radius: 3 }, { shape: 'hemisphere', radius: 4.2 }],
      covers: (args) => args.radius !== undefined,
    },
    {
      title: 'Pyramid on a rectangular base',
      when: { measure: 'volume', shape: 'pyramid' },
      lines: ['V = l × w × h ÷ 3'],
      where: { V: 'the volume', l: 'the length of the base', w: 'the width of the base', h: 'the height, from the base to the tip' },
      inputs: { l: 'length', w: 'width', h: 'height' },
      results: { V: 'volume.value' },
      cases: [{ shape: 'pyramid', length: 6, width: 4, height: 5 }, { shape: 'pyramid', length: 9, width: 7.5, height: 12 }],
    },
    {
      title: 'Triangular prism',
      when: { measure: 'volume', shape: 'triangular-prism' },
      lines: ['V = T × L', 'T = √(s × (s − a) × (s − b) × (s − c))', 's = (a + b + c) ÷ 2'],
      where: { V: 'the volume', T: 'the area of the triangle at each end', s: 'half the distance round the triangle', a: 'the first side of the triangle', b: 'its second side', c: 'its third side', L: 'the length of the prism' },
      inputs: { a: 'a', b: 'b', c: 'c', L: 'length' },
      results: { V: 'volume.value' },
      cases: [{ shape: 'triangular-prism', a: 3, b: 4, c: 5, length: 10 }, { shape: 'triangular-prism', a: 7, b: 8, c: 9, length: 2.5 }],
    },
    {
      title: 'Frustum (a cone with its tip cut off)',
      when: { measure: 'volume', shape: 'frustum' },
      lines: ['V = π × h × (R² + R × r + r²) ÷ 3'],
      where: { V: 'the volume', R: 'the radius of the bottom', r: 'the radius of the top', h: 'the height' },
      inputs: { R: 'radius', r: 'topRadius', h: 'height' },
      results: { V: 'volume.value' },
      cases: [{ shape: 'frustum', radius: 5, topRadius: 3, height: 4 }, { shape: 'frustum', radius: 8, topRadius: 2.5, height: 6 }],
      covers: (args) => args.radius !== undefined,
    },
    {
      title: 'Capsule (a cylinder with a half sphere on each end)',
      when: { measure: 'volume', shape: 'capsule' },
      lines: ['V = π × r² × h + 4 ÷ 3 × π × r³'],
      where: { V: 'the volume', r: 'the radius', h: 'the height of the straight part' },
      inputs: { r: 'radius', h: 'height' },
      results: { V: 'volume.value' },
      cases: [{ shape: 'capsule', radius: 2, height: 6 }, { shape: 'capsule', radius: 1.5, height: 4.4 }],
      covers: (args) => args.radius !== undefined,
    },
    {
      title: 'Cube',
      when: { measure: 'surface-area', shape: 'cube' },
      lines: ['SA = 6 × s²'],
      where: { SA: 'the surface area', s: 'the length of an edge' },
      inputs: { s: 'side' },
      results: { SA: 'surfaceArea.value' },
      cases: [{ measure: 'surface-area', shape: 'cube', side: 3 }, { measure: 'surface-area', shape: 'cube', side: 4.5 }],
    },
    {
      title: 'Cuboid (box)',
      when: { measure: 'surface-area', shape: 'cuboid' },
      lines: ['SA = 2 × (l × w + l × h + w × h)'],
      where: { SA: 'the surface area', l: 'the length', w: 'the width', h: 'the height' },
      inputs: { l: 'length', w: 'width', h: 'height' },
      results: { SA: 'surfaceArea.value' },
      cases: [{ measure: 'surface-area', shape: 'cuboid', length: 4, width: 3, height: 2 }, { measure: 'surface-area', shape: 'cuboid', length: 12.5, width: 6, height: 3.2 }],
    },
    {
      title: 'Cylinder',
      when: { measure: 'surface-area', shape: 'cylinder' },
      lines: ['SA = 2 × π × r² + 2 × π × r × h'],
      where: { SA: 'the surface area: the two round ends and the curved side', r: 'the radius', h: 'the height' },
      inputs: { r: 'radius', h: 'height' },
      results: { SA: 'surfaceArea.value' },
      cases: [{ measure: 'surface-area', shape: 'cylinder', radius: 3, height: 10 }, { measure: 'surface-area', shape: 'cylinder', radius: 1.5, height: 7.2 }],
      covers: (args) => args.radius !== undefined,
    },
    {
      title: 'Cone',
      when: { measure: 'surface-area', shape: 'cone' },
      lines: ['SA = π × r² + π × r × l', 'l = √(r² + h²)'],
      where: { SA: 'the surface area: the base and the curved side', l: 'the slant height, from the edge of the base to the tip', r: 'the radius of the base', h: 'the height' },
      inputs: { r: 'radius', h: 'height' },
      results: { SA: 'surfaceArea.value', l: 'slantHeight.value' },
      cases: [{ measure: 'surface-area', shape: 'cone', radius: 3, height: 4 }, { measure: 'surface-area', shape: 'cone', radius: 2.5, height: 9 }],
      covers: (args) => args.radius !== undefined,
    },
    {
      title: 'Sphere',
      when: { measure: 'surface-area', shape: 'sphere' },
      lines: ['SA = 4 × π × r²'],
      where: { SA: 'the surface area', r: 'the radius' },
      inputs: { r: 'radius' },
      results: { SA: 'surfaceArea.value' },
      cases: [{ measure: 'surface-area', shape: 'sphere', radius: 3 }, { measure: 'surface-area', shape: 'sphere', radius: 6.5 }],
      covers: (args) => args.radius !== undefined,
    },
    {
      title: 'Hemisphere',
      when: { measure: 'surface-area', shape: 'hemisphere' },
      lines: ['SA = 3 × π × r²'],
      where: { SA: 'the surface area: the curved half (2 × π × r²) and the flat circle (π × r²)', r: 'the radius' },
      inputs: { r: 'radius' },
      results: { SA: 'surfaceArea.value' },
      cases: [{ measure: 'surface-area', shape: 'hemisphere', radius: 3 }, { measure: 'surface-area', shape: 'hemisphere', radius: 4.2 }],
      covers: (args) => args.radius !== undefined,
    },
    {
      title: 'Pyramid on a rectangular base',
      when: { measure: 'surface-area', shape: 'pyramid' },
      lines: ['SA = l × w + l × √(h² + (w ÷ 2)²) + w × √(h² + (l ÷ 2)²)'],
      where: { SA: 'the surface area: the base and the four triangles', l: 'the length of the base', w: 'the width of the base', h: 'the height, from the base to the tip' },
      assumes: ['The tip is over the middle of the base.'],
      inputs: { l: 'length', w: 'width', h: 'height' },
      results: { SA: 'surfaceArea.value' },
      cases: [{ measure: 'surface-area', shape: 'pyramid', length: 6, width: 4, height: 5 }, { measure: 'surface-area', shape: 'pyramid', length: 9, width: 7.5, height: 12 }],
    },
    {
      title: 'Triangular prism',
      when: { measure: 'surface-area', shape: 'triangular-prism' },
      lines: ['SA = 2 × T + (a + b + c) × L', 'T = √(s × (s − a) × (s − b) × (s − c))', 's = (a + b + c) ÷ 2'],
      where: { SA: 'the surface area: the two triangles and the three sides', T: 'the area of the triangle at each end', s: 'half the distance round the triangle', a: 'the first side of the triangle', b: 'its second side', c: 'its third side', L: 'the length of the prism' },
      inputs: { a: 'a', b: 'b', c: 'c', L: 'length' },
      results: { SA: 'surfaceArea.value' },
      cases: [{ measure: 'surface-area', shape: 'triangular-prism', a: 3, b: 4, c: 5, length: 10 }, { measure: 'surface-area', shape: 'triangular-prism', a: 7, b: 8, c: 9, length: 2.5 }],
    },
    {
      title: 'Frustum (a cone with its tip cut off)',
      when: { measure: 'surface-area', shape: 'frustum' },
      lines: ['SA = π × (R + r) × l + π × R² + π × r²', 'l = √((R − r)² + h²)'],
      where: { SA: 'the surface area: the curved side and the two round ends', l: 'the slant height', R: 'the radius of the bottom', r: 'the radius of the top', h: 'the height' },
      inputs: { R: 'radius', r: 'topRadius', h: 'height' },
      results: { SA: 'surfaceArea.value', l: 'slantHeight.value' },
      cases: [{ measure: 'surface-area', shape: 'frustum', radius: 5, topRadius: 3, height: 4 }, { measure: 'surface-area', shape: 'frustum', radius: 8, topRadius: 2.5, height: 6 }],
      covers: (args) => args.radius !== undefined,
    },
    {
      title: 'Capsule (a cylinder with a half sphere on each end)',
      when: { measure: 'surface-area', shape: 'capsule' },
      lines: ['SA = 2 × π × r × h + 4 × π × r²'],
      where: { SA: 'the surface area', r: 'the radius', h: 'the height of the straight part' },
      inputs: { r: 'radius', h: 'height' },
      results: { SA: 'surfaceArea.value' },
      cases: [{ measure: 'surface-area', shape: 'capsule', radius: 2, height: 6 }, { measure: 'surface-area', shape: 'capsule', radius: 1.5, height: 4.4 }],
      covers: (args) => args.radius !== undefined,
    },
  ],
  params: {
    measure: { type: 'enum', values: ['volume', 'surface-area'], default: 'volume', description: 'Which answer to lead with; both are worked out.' },
    shape: { type: 'enum', values: SOLIDS, default: 'cylinder', description: 'The solid. pyramid has a rectangular base (length × width) with its apex over the centre; triangular-prism uses the triangle\'s sides a, b, c and the prism\'s length; frustum is a cone with its top cut off (radius at the bottom, topRadius at the top); capsule is a cylinder of the given height with a hemisphere on each end.' },
    side: optNum('Edge length (cube).'),
    length: optNum('Length (cuboid, pyramid base, triangular prism).'),
    width: optNum('Width (cuboid, pyramid base).'),
    height: optNum('Height (cuboid, cylinder, cone, pyramid, frustum; the straight part of a capsule).'),
    radius: optNum('Radius (cylinder, cone, sphere, hemisphere, capsule; the bottom of a frustum).'),
    diameter: optNum('Diameter, instead of the radius.'),
    topRadius: optNum('Radius of the top of a frustum.'),
    a: optNum('Side a of the triangle (triangular prism).'),
    b: optNum('Side b of the triangle.'),
    c: optNum('Side c of the triangle.'),
    units: { type: 'string', default: '', description: 'Unit of the lengths, such as cm, to label the answers (cm², cm³).' },
  },
  run(args) {
    const shape = args.shape as (typeof SOLIDS)[number];
    const steps: string[] = [];
    let volume: Exact;
    let surface: Exact;
    let lateral: Exact | undefined;
    let formulas: string;
    const extra: Record<string, unknown> = {};
    const half = q(1n, 2n), third = q(1n, 3n);
    const radius = (): Exact => {
      const r = length(args, 'radius');
      const d = length(args, 'diameter');
      need(!(r && d), `Give "radius" or "diameter" for ${aShape(shape)}, not both`);
      need(r || d, `${AShape(shape)} needs "radius" or "diameter"`);
      if (d) steps.push(`r = d / 2 = ${qText(qDiv(d, q(2n)))}`);
      return t(r ?? qDiv(d!, q(2n)));
    };
    switch (shape) {
      case 'cube': {
        const [s] = needAll(args, shape, 'side') as [Q];
        volume = num(qMul(qMul(s, s), s)); surface = num(qMul(q(6n), qMul(s, s)));
        formulas = 'V = s³, SA = 6s²';
        steps.push(`V = ${qText(s)}³ = ${exactText(volume)}`, `SA = 6 × ${qText(s)}² = ${exactText(surface)}`);
        extra.spaceDiagonal = report(root(qMul(q(3n), qMul(s, s))));
        break;
      }
      case 'cuboid': {
        const [l, w, h] = needAll(args, shape, 'length', 'width', 'height') as [Q, Q, Q];
        volume = num(qMul(qMul(l, w), h));
        surface = num(qMul(q(2n), qAdd(qAdd(qMul(l, w), qMul(l, h)), qMul(w, h))));
        formulas = 'V = lwh, SA = 2(lw + lh + wh)';
        steps.push(`V = ${qText(l)} × ${qText(w)} × ${qText(h)} = ${exactText(volume)}`, `SA = 2(${qText(qMul(l, w))} + ${qText(qMul(l, h))} + ${qText(qMul(w, h))}) = ${exactText(surface)}`);
        extra.spaceDiagonal = report(root(qAdd(qAdd(qMul(l, l), qMul(w, w)), qMul(h, h))));
        break;
      }
      case 'cylinder': case 'cone': case 'capsule': {
        const r = radius();
        const [h] = needAll(args, shape, 'height') as [Q];
        const rr = times(r, r);
        const base = times(PI, rr);
        if (shape === 'cylinder') {
          volume = times(base, num(h));
          lateral = times(PI, times(scale(r, q(2n)), num(h)));
          surface = plus(lateral, scale(base, q(2n)));
          formulas = 'V = πr²h, SA = 2πr² + 2πrh';
          steps.push(`V = π × ${exactText(r)}² × ${qText(h)} = ${exactText(volume)}`, `curved surface = 2πrh = ${exactText(lateral)}`, `SA = 2πr² + 2πrh = ${exactText(surface)}`);
        } else if (shape === 'cone') {
          volume = scale(times(base, num(h)), third);
          const slant = root(qAdd(qMul(h, h), qMul(r[0]!.c, r[0]!.c)));
          lateral = times(times(PI, r), slant);
          surface = plus(lateral, base);
          formulas = 'V = ⅓πr²h, SA = πr² + πrl with slant l = √(r² + h²)';
          steps.push(`V = ⅓ × π × ${exactText(r)}² × ${qText(h)} = ${exactText(volume)}`, `slant l = √(r² + h²) = ${exactText(slant)}`, `curved surface = πrl = ${exactText(lateral)}`, `SA = πr² + πrl = ${exactText(surface)}`);
          extra.slantHeight = report(slant);
        } else {
          volume = plus(times(base, num(h)), scale(times(base, r), q(4n, 3n)));
          surface = plus(times(PI, times(scale(r, q(2n)), num(h))), scale(base, q(4n)));
          formulas = 'V = πr²h + (4/3)πr³, SA = 2πrh + 4πr²';
          steps.push(`V = π × ${exactText(r)}² × ${qText(h)} + (4/3) × π × ${exactText(r)}³ = ${exactText(volume)}`, `SA = 2πrh + 4πr² = ${exactText(surface)}`);
        }
        break;
      }
      case 'sphere': case 'hemisphere': {
        const r = radius();
        const rr = times(r, r);
        const full = scale(times(times(PI, rr), r), q(4n, 3n));
        if (shape === 'sphere') {
          volume = full; surface = scale(times(PI, rr), q(4n));
          formulas = 'V = (4/3)πr³, SA = 4πr²';
        } else {
          volume = scale(full, half);
          lateral = scale(times(PI, rr), q(2n));
          surface = scale(times(PI, rr), q(3n));
          formulas = 'V = (2/3)πr³, SA = 3πr² (curved 2πr² plus the flat πr²)';
        }
        steps.push(`V = ${shape === 'sphere' ? '(4/3)' : '(2/3)'} × π × ${exactText(r)}³ = ${exactText(volume)}`, `SA = ${shape === 'sphere' ? '4' : '3'} × π × ${exactText(r)}² = ${exactText(surface)}`);
        break;
      }
      case 'pyramid': {
        const [l, w, h] = needAll(args, shape, 'length', 'width', 'height') as [Q, Q, Q];
        volume = num(qMul(qMul(qMul(l, w), h), third));
        const slantL = root(qAdd(qMul(h, h), qMul(qDiv(w, q(2n)), qDiv(w, q(2n))))); // faces on the length edges
        const slantW = root(qAdd(qMul(h, h), qMul(qDiv(l, q(2n)), qDiv(l, q(2n)))));
        lateral = plus(scale(slantL, l), scale(slantW, w));
        surface = plus(num(qMul(l, w)), lateral);
        formulas = 'V = ⅓ × l × w × h, SA = lw + l·sₗ + w·s_w with face heights s = √(h² + (half the other side)²)';
        steps.push(`V = ⅓ × ${qText(l)} × ${qText(w)} × ${qText(h)} = ${exactText(volume)}`, `face heights: √(h² + (w/2)²) = ${exactText(slantL)}, √(h² + (l/2)²) = ${exactText(slantW)}`, `SA = ${qText(qMul(l, w))} + ${exactText(lateral)} = ${exactText(surface)}`);
        break;
      }
      case 'triangular-prism': {
        const [a, b, c, l] = needAll(args, shape, 'a', 'b', 'c', 'length') as [Q, Q, Q, Q];
        need(qSub(qAdd(a, b), c).n > 0n && qSub(qAdd(a, c), b).n > 0n && qSub(qAdd(b, c), a).n > 0n, 'Each side must be shorter than the other two together, so a, b and c make no triangle');
        const s = qDiv(qAdd(qAdd(a, b), c), q(2n));
        const end = root(qMul(qMul(s, qSub(s, a)), qMul(qSub(s, b), qSub(s, c))));
        volume = scale(end, l);
        lateral = num(qMul(qMul(s, q(2n)), l));
        surface = plus(scale(end, q(2n)), lateral);
        formulas = 'V = (area of the triangle) × length, SA = 2 × triangle + (a + b + c) × length; the triangle by Heron\'s formula';
        steps.push(`triangle area = √(s(s - a)(s - b)(s - c)) with s = ${qText(s)}: ${exactText(end)}`, `V = ${exactText(end)} × ${qText(l)} = ${exactText(volume)}`, `SA = 2 × ${exactText(end)} + ${qText(qMul(s, q(2n)))} × ${qText(l)} = ${exactText(surface)}`);
        break;
      }
      case 'frustum': {
        const R = radius();
        const rTop = length(args, 'topRadius');
        need(rTop !== undefined, 'A frustum needs "topRadius"');
        const [h] = needAll(args, shape, 'height') as [Q];
        const r = t(rTop!);
        const sum = plus(times(R, R), times(R, r), times(r, r));
        volume = scale(times(times(PI, sum), num(h)), third);
        const rv = R[0]!.root === 1n ? R[0]!.c : ZERO;
        const slant = root(qAdd(qMul(qSub(rv, rTop!), qSub(rv, rTop!)), qMul(h, h)));
        lateral = times(times(PI, plus(R, r)), slant);
        surface = plus(lateral, times(PI, times(R, R)), times(PI, times(r, r)));
        formulas = 'V = ⅓πh(R² + Rr + r²), SA = π(R + r)l + πR² + πr² with slant l = √((R - r)² + h²)';
        steps.push(`V = ⅓ × π × ${qText(h)} × (${exactText(sum)}) = ${exactText(volume)}`, `slant l = ${exactText(slant)}`, `SA = ${exactText(surface)}`);
        extra.slantHeight = report(slant);
        break;
      }
      default:
        throw new ToolError(`Unknown shape "${shape}"`);
    }
    const units = String(args.units ?? '').trim();
    const show = (x: Exact, power: number) => withUnits(both(x), units, power);
    const volumeLine = `volume: ${show(volume, 3)}`;
    const surfaceLine = `surface area: ${show(surface, 2)}`;
    const lines = args.measure === 'surface-area' ? [surfaceLine, volumeLine] : [volumeLine, surfaceLine];
    if (lateral) lines.push(`curved or side surface: ${show(lateral, 2)}`);
    for (const key of ['slantHeight', 'spaceDiagonal'] as const) {
      const value = extra[key] as { exact: string; value: number } | undefined;
      if (value) lines.push(`${key === 'slantHeight' ? 'slant height' : 'space diagonal'}: ${withUnits(value.exact === String(value.value) ? value.exact : `${value.exact} ≈ ${value.value}`, units, 1)}`);
    }
    lines.push(`formulas: ${formulas}`);
    return {
      text: withSteps(lines.join('\n'), steps),
      data: { shape, volume: report(volume), surfaceArea: report(surface), ...(lateral ? { lateralArea: report(lateral) } : {}), formulas, ...extra, steps },
    };
  },
};

export { isRational };
