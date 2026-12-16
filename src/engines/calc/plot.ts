// Functions of x as a table of values with an SVG plot, and the unit circle with
// exact values at multiples of 15 degrees and a diagram.
import { ANGLE_LABELS } from '../../value-labels.ts';
import { ToolError, type Engine } from '../../registry.ts';
import { compile } from './expression.ts';
import { clean, need } from './util.ts';
import { q, qDiv, qMul, qParse, type Q } from './exact.ts';
import { maxOf } from '../extremes.ts';

const MAX_ROWS = 1001;
const SAMPLES = 600;

/** Accept "y = ...", "f(x) = ..." or the bare right-hand side. */
export function functionBody(text: string): string {
  return text.trim().replace(/^(?:y|f\s*\(\s*x\s*\))\s*=\s*/i, '');
}

/** Compile f(x) for plotting: implicit multiplication allowed, domain errors give NaN. */
export function compileFunction(text: string, degrees = false): (x: number) => number {
  const body = functionBody(text);
  if (body.includes('=')) throw new ToolError('Give one function of x, such as "x^2 - 3" or "y = 2x + 1"');
  const f = compile(body, { degrees, variables: ['x'], implicit: true, lenient: true });
  return (x) => f({ x });
}

const fmt = (value: number): string => {
  if (value === 0) return '0';
  const text = String(Number(value.toPrecision(4)));
  return text.includes('e') ? value.toExponential(2) : text;
};

/** A "nice" step for about `count` ticks across `span`. */
export function niceStep(span: number, count: number): number {
  const raw = span / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const scaled = raw / power;
  return (scaled < 1.5 ? 1 : scaled < 3 ? 2 : scaled < 7 ? 5 : 10) * power;
}

const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Draw sampled curves on axes as a standalone SVG document. */
export function plotSvg(xMin: number, xMax: number, curve: [number, number][], label: string): string {
  const W = 480, H = 360, P = 36;
  const ys = curve.map(([, y]) => y).filter(Number.isFinite).sort((a, b) => a - b);
  let yMin = ys.length ? ys[Math.floor(ys.length * 0.02)]! : -1;
  let yMax = ys.length ? ys[Math.ceil(ys.length * 0.98) - 1]! : 1;
  if (yMin > 0) yMin = 0;
  if (yMax < 0) yMax = 0;
  if (yMax - yMin < 1e-9) { yMin -= 1; yMax += 1; }
  const pad = (yMax - yMin) * 0.08;
  yMin -= pad;
  yMax += pad;
  const px = (x: number) => P + ((x - xMin) / (xMax - xMin)) * (W - 2 * P);
  const py = (y: number) => H - P - ((y - yMin) / (yMax - yMin)) * (H - 2 * P);
  const r = (n: number) => Math.round(n * 10) / 10;
  const parts: string[] = [];
  const xStep = niceStep(xMax - xMin, 8);
  const yStep = niceStep(yMax - yMin, 6);
  for (let x = Math.ceil(xMin / xStep) * xStep; x <= xMax + xStep / 1e6; x += xStep) {
    const at = r(px(x));
    parts.push(`<line x1="${at}" y1="${P}" x2="${at}" y2="${H - P}" stroke="#e3e3e3"/>`, `<text x="${at}" y="${H - P + 14}" text-anchor="middle">${esc(fmt(clean(x)))}</text>`);
  }
  for (let y = Math.ceil(yMin / yStep) * yStep; y <= yMax + yStep / 1e6; y += yStep) {
    const at = r(py(y));
    parts.push(`<line x1="${P}" y1="${at}" x2="${W - P}" y2="${at}" stroke="#e3e3e3"/>`, `<text x="${P - 4}" y="${at + 4}" text-anchor="end">${esc(fmt(clean(y)))}</text>`);
  }
  if (xMin <= 0 && xMax >= 0) parts.push(`<line x1="${r(px(0))}" y1="${P}" x2="${r(px(0))}" y2="${H - P}" stroke="#777"/>`);
  if (yMin <= 0 && yMax >= 0) parts.push(`<line x1="${P}" y1="${r(py(0))}" x2="${W - P}" y2="${r(py(0))}" stroke="#777"/>`);
  // Break the line at gaps and at jumps far outside the view (asymptotes).
  const paths: string[] = [];
  let current: string[] = [];
  let previous: number | undefined;
  for (const [x, y] of curve) {
    const inView = Number.isFinite(y) && y >= yMin - (yMax - yMin) * 4 && y <= yMax + (yMax - yMin) * 4;
    const jump = previous !== undefined && Number.isFinite(y) && Math.abs(y - previous) > (yMax - yMin) * 2;
    if (!inView || jump) {
      if (current.length > 1) paths.push(current.join(' '));
      current = [];
    }
    if (inView) current.push(`${current.length ? 'L' : 'M'}${r(px(x))} ${r(py(Math.max(yMin - (yMax - yMin), Math.min(yMax + (yMax - yMin), y))))}`);
    previous = Number.isFinite(y) ? y : undefined;
  }
  if (current.length > 1) paths.push(current.join(' '));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="sans-serif" font-size="11" fill="#333">`
    + `<rect width="${W}" height="${H}" fill="#fff"/><title>${esc(label)}</title>`
    + `<svg x="0" y="0" width="${W}" height="${H}" overflow="hidden">${parts.join('')}`
    + `<clipPath id="plot"><rect x="${P}" y="${P}" width="${W - 2 * P}" height="${H - 2 * P}"/></clipPath>`
    + `<g clip-path="url(#plot)" fill="none" stroke="#2563eb" stroke-width="2">${paths.map((d) => `<path d="${d}"/>`).join('')}</g></svg>`
    + `<text x="${P}" y="${P - 12}" font-size="13">${esc(label)}</text></svg>`;
}

/** Roots of f between a and b: sign changes on a fine grid, refined by bisection. */
function findRoots(f: (x: number) => number, a: number, b: number): number[] {
  const roots: number[] = [];
  const n = 2000;
  let x0 = a;
  let y0 = f(a);
  if (y0 === 0) roots.push(a);
  for (let i = 1; i <= n; i++) {
    const x1 = a + ((b - a) * i) / n;
    const y1 = f(x1);
    if (y1 === 0) roots.push(x1);
    else if (Number.isFinite(y0) && Number.isFinite(y1) && y0 !== 0 && Math.sign(y0) !== Math.sign(y1)) {
      let lo = x0, hi = x1, flo = y0;
      for (let k = 0; k < 200 && hi - lo > Math.abs(lo) * 1e-15 + 1e-300; k++) {
        const mid = (lo + hi) / 2;
        const fm = f(mid);
        if (!Number.isFinite(fm)) { lo = hi = NaN; break; }
        if (fm === 0) { lo = hi = mid; break; }
        if (Math.sign(fm) === Math.sign(flo)) { lo = mid; flo = fm; } else hi = mid;
      }
      const root = (lo + hi) / 2;
      // A sign change across a pole (1/x at 0) is not a root.
      if (Number.isFinite(root) && Math.abs(f(root)) < 1e-6 * Math.max(1, Math.abs(y0), Math.abs(y1))) roots.push(root);
    }
    x0 = x1;
    y0 = y1;
  }
  return [...new Set(roots.map((root) => Number(root.toPrecision(10)) + 0))];
}

export const functionTable: Engine = {
  id: 'calc-function-table',
  params: {
    expression: { type: 'string', required: true, description: 'A function of x, such as "x^2 - 2x - 3", "y = sin(x)", "1/x" or "|x| - 2"; multiplication may be implied (2x, 3(x + 1)). Functions: abs, sqrt, cbrt, ln, log, exp, sin, cos, tan, asin, acos, atan, floor, ceil, round, min, max and more.' },
    from: { type: 'number', default: -5, description: 'First x value.' },
    to: { type: 'number', default: 5, description: 'Last x value.' },
    step: { type: 'number', default: 1, description: 'Distance between x values in the table.' },
    angle: { type: 'enum', values: ['rad', 'deg'], default: 'rad', description: 'Unit for trigonometric functions.', valueLabels: ANGLE_LABELS },
  },
  run({ expression, from, to, step, angle }) {
    need(to > from, '"to" must be greater than "from"');
    need(step > 0, '"step" must be greater than 0');
    const count = Math.floor((to - from) / step + 1e-9) + 1;
    need(count <= MAX_ROWS, `That is ${count} rows; the limit is ${MAX_ROWS}. Use a larger step or a shorter range`);
    const f = compileFunction(expression, angle === 'deg');
    const points = Array.from({ length: count }, (_, i) => {
      const x = clean(from + i * step);
      const y = f(x);
      return { x, y: Number.isFinite(y) ? clean(y) : null };
    });
    const curve: [number, number][] = Array.from({ length: SAMPLES + 1 }, (_, i) => {
      const x = from + ((to - from) * i) / SAMPLES;
      return [x, f(x)];
    });
    const roots = findRoots(f, from, to);
    const label = `y = ${functionBody(expression)}`;
    const width = maxOf(points.map((p) => String(p.x).length), 1);
    const lines = [label, `${'x'.padStart(width)}  y`, ...points.map((p) => `${String(p.x).padStart(width)}  ${p.y === null ? 'undefined' : p.y}`)];
    lines.push(roots.length ? `zeros between ${from} and ${to}: ${roots.map((root) => `x ≈ ${root}`).join(', ')}` : `no zeros found between ${from} and ${to}`);
    return { text: lines.join('\n'), data: { expression: functionBody(expression), points, roots, svg: plotSvg(from, to, curve, label) } };
  },
};

// ----- unit circle -----

// sin at k × 15 degrees for k = 0..6; the other quadrants follow by symmetry.
const SIN_FIRST = ['0', '(√6 - √2)/4', '1/2', '√2/2', '√3/2', '(√6 + √2)/4', '1'];
// tan at k × 15 degrees for k = 0..11 (period 180 degrees); null where it is undefined.
const TAN_TABLE = ['0', '2 - √3', '√3/3', '1', '√3', '2 + √3', null, '-(2 + √3)', '-√3', '-1', '-√3/3', '-(2 - √3)'];
// Reciprocals, for csc, sec and cot.
const RECIPROCAL: Record<string, string> = {
  '1': '1', '1/2': '2', '√2/2': '√2', '√3/2': '2√3/3', '(√6 - √2)/4': '√6 + √2', '(√6 + √2)/4': '√6 - √2',
  '2 - √3': '2 + √3', '√3/3': '√3', '√3': '√3/3', '2 + √3': '2 - √3',
};

/** "(a)" with the brackets dropped when they wrap the whole text. */
const unwrap = (text: string): string => (text.startsWith('(') && text.indexOf(')') === text.length - 1 ? text.slice(1, -1) : text);

function negate(text: string): string {
  if (text === '0') return '0';
  if (text.startsWith('-')) return unwrap(text.slice(1));
  return text.includes(' ') && !text.startsWith('(') ? `-(${text})` : `-${text}`;
}

function sinExact(k: number): string {
  if (k <= 6) return SIN_FIRST[k]!;
  if (k <= 12) return SIN_FIRST[12 - k]!;
  if (k <= 18) return negate(SIN_FIRST[k - 12]!);
  return negate(SIN_FIRST[24 - k]!);
}

function reciprocal(text: string | null): string | null {
  if (text === null || text === '0') return null;
  const negative = text.startsWith('-');
  const body = negative ? text.slice(1) : text;
  const flip = RECIPROCAL[body] ?? RECIPROCAL[unwrap(body)];
  if (flip === undefined) return null;
  return negative ? negate(flip) : flip;
}

/** The angle as a fraction of π: "π/6", "-3π/4", "2π". */
function piText(turnsOfPi: Q): string {
  if (turnsOfPi.n === 0n) return '0';
  const sign = turnsOfPi.n < 0n ? '-' : '';
  const n = turnsOfPi.n < 0n ? -turnsOfPi.n : turnsOfPi.n;
  const top = n === 1n ? 'π' : `${n}π`;
  return turnsOfPi.d === 1n ? `${sign}${top}` : `${sign}${top}/${turnsOfPi.d}`;
}

/** Read "30", "-45", "pi/6", "π/6", "2pi/3", "3π/4" or "1.2" as an exact number of degrees when possible. */
function parseAngle(text: string, unit: string): { degrees: Q | null; radians: number } {
  const value = text.trim().toLowerCase().replace(/\s+/g, '').replace(/π/g, 'pi');
  const piForm = /^([+-]?)(\d+(?:\.\d+)?)?\*?pi(?:\/(\d+(?:\.\d+)?))?$/.exec(value);
  if (piForm) {
    const [, sign, top = '1', bottom = '1'] = piForm;
    const multiple = qDiv(qParse(top)!, qParse(bottom)!);
    if (qParse(bottom)!.n === 0n) throw new ToolError('Division by zero in the angle');
    const signed = sign === '-' ? q(-multiple.n, multiple.d) : multiple;
    return { degrees: qMul(signed, q(180n)), radians: (Number(signed.n) / Number(signed.d)) * Math.PI };
  }
  const plain = qParse(value);
  if (!plain) throw new ToolError(`"angle" must be a number such as 30 or -45, or a multiple of pi such as pi/6 or 3π/4 (got "${text.trim().slice(0, 40)}")`);
  if (unit === 'deg') return { degrees: plain, radians: (Number(plain.n) / Number(plain.d)) * (Math.PI / 180) };
  return { degrees: null, radians: Number(plain.n) / Number(plain.d) };
}

function circleSvg(radians: number, label: string, cos: number, sin: number): string {
  const S = 320, C = 160, R = 120;
  const x = C + R * cos;
  const y = C - R * sin;
  const r = (n: number) => Math.round(n * 10) / 10;
  const norm = ((radians % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const arcR = 28;
  const large = norm > Math.PI ? 1 : 0;
  const arc = norm === 0 ? '' : `<path d="M${C + arcR} ${C} A${arcR} ${arcR} 0 ${large} 0 ${r(C + arcR * Math.cos(norm))} ${r(C - arcR * Math.sin(norm))}" fill="none" stroke="#d97706" stroke-width="2"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}" width="${S}" height="${S}" font-family="sans-serif" font-size="12" fill="#333">`
    + `<title>Unit circle at ${esc(label)}</title><rect width="${S}" height="${S}" fill="#fff"/>`
    + `<line x1="20" y1="${C}" x2="${S - 20}" y2="${C}" stroke="#999"/><line x1="${C}" y1="20" x2="${C}" y2="${S - 20}" stroke="#999"/>`
    + `<circle cx="${C}" cy="${C}" r="${R}" fill="none" stroke="#555" stroke-width="1.5"/>`
    + `<text x="${C + R + 4}" y="${C - 4}">1</text><text x="${C - R - 14}" y="${C - 4}">-1</text><text x="${C + 4}" y="${C - R - 4}">1</text><text x="${C + 4}" y="${C + R + 14}">-1</text>`
    + arc
    + `<line x1="${r(x)}" y1="${r(y)}" x2="${r(x)}" y2="${C}" stroke="#dc2626" stroke-width="2" stroke-dasharray="4 3"/>`
    + `<line x1="${C}" y1="${C}" x2="${r(x)}" y2="${C}" stroke="#16a34a" stroke-width="3"/>`
    + `<line x1="${C}" y1="${C}" x2="${r(x)}" y2="${r(y)}" stroke="#2563eb" stroke-width="2"/>`
    + `<circle cx="${r(x)}" cy="${r(y)}" r="4.5" fill="#2563eb"/>`
    + `<text x="12" y="${S - 26}" fill="#16a34a">cos = x</text><text x="12" y="${S - 10}" fill="#dc2626">sin = y</text>`
    + `<text x="12" y="18">${esc(label)}</text></svg>`;
}

export const unitCircle: Engine = {
  id: 'calc-unit-circle',
  formula: [
    {
      title: 'An angle in degrees',
      when: { unit: 'deg' },
      lines: ['x = cos(θ × π ÷ 180)', 'y = sin(θ × π ÷ 180)', 't = y ÷ x'],
      where: { x: 'the cosine of θ: the x of the point on the circle', y: 'the sine of θ: the y of the point on the circle', t: 'the tangent of θ', θ: 'the angle in degrees, turned anticlockwise from the positive x-axis' },
      assumes: [
        'The circle has a radius of 1 and its centre at (0, 0).',
        'The tangent has no value where x is 0, at 90° and 270°.',
        'The cosecant, secant and cotangent are 1 ÷ y, 1 ÷ x and x ÷ y.',
        'Here cos and sin take an angle in radians, which is why degrees are first multiplied by π ÷ 180.',
      ],
      inputs: { θ: 'angle' },
      results: { x: 'cos', y: 'sin', t: 'tan' },
      cases: [{ angle: '30' }, { angle: '165' }, { angle: '-45' }, { angle: '250' }],
    },
    {
      title: 'An angle in radians',
      when: { unit: 'rad' },
      lines: ['x = cos(θ)', 'y = sin(θ)', 't = y ÷ x'],
      where: { x: 'the cosine of θ: the x of the point on the circle', y: 'the sine of θ: the y of the point on the circle', t: 'the tangent of θ', θ: 'the angle in radians, turned anticlockwise from the positive x-axis' },
      assumes: [
        'The circle has a radius of 1 and its centre at (0, 0).',
        'The tangent has no value where x is 0, at π ÷ 2 and 3 × π ÷ 2.',
        'The cosecant, secant and cotangent are 1 ÷ y, 1 ÷ x and x ÷ y.',
      ],
      inputs: { θ: 'angle' },
      results: { x: 'cos', y: 'sin', t: 'tan' },
      cases: [{ angle: '1', unit: 'rad' }, { angle: '2.5', unit: 'rad' }, { angle: '-0.75', unit: 'rad' }],
    },
  ],
  params: {
    angle: { type: 'string', required: true, description: 'The angle, such as 30, -45, 1.2, pi/6 or 3π/4 (a multiple of pi is always radians).' },
    unit: { type: 'enum', values: ['deg', 'rad'], default: 'deg', description: 'Unit of a plain number; "pi" forms are read as radians whatever this says.' },
  },
  run({ angle, unit }) {
    const { degrees, radians } = parseAngle(String(angle), unit);
    need(Math.abs(radians) < 1e9, 'The angle is too large');
    let sinText: string | null = null, cosText: string | null = null, tanText: string | null = null;
    let degreesValue = (radians * 180) / Math.PI;
    let radiansText: string | undefined;
    let quadrant: string;
    let reference: number;
    let normalised: number;
    let sin: number, cos: number, tan: number | null;
    if (degrees) {
      degreesValue = Number(degrees.n) / Number(degrees.d);
      radiansText = piText(qDiv(degrees, q(180n)));
      const turn = ((degreesValue % 360) + 360) % 360;
      normalised = clean(turn);
      const special = degrees.d === 1n && degrees.n % 15n === 0n;
      if (special) {
        const k = Number(((degrees.n / 15n) % 24n + 24n) % 24n);
        sinText = sinExact(k);
        cosText = sinExact((k + 6) % 24);
        tanText = TAN_TABLE[k % 12]!;
      }
    } else {
      normalised = clean((((radians % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) * 180 / Math.PI);
    }
    const rad = degrees ? (degreesValue * Math.PI) / 180 : radians;
    // Exact zeros and ones where the angle is a multiple of 90 degrees.
    const axis = degrees && degrees.d === 1n && degrees.n % 90n === 0n ? Number(((degrees.n / 90n) % 4n + 4n) % 4n) : -1;
    sin = axis >= 0 ? [0, 1, 0, -1][axis]! : clean(Math.sin(rad));
    cos = axis >= 0 ? [1, 0, -1, 0][axis]! : clean(Math.cos(rad));
    tan = axis === 1 || axis === 3 ? null : axis >= 0 ? 0 : clean(Math.tan(rad));
    if (normalised % 90 === 0) quadrant = `on the ${normalised % 180 === 0 ? 'x' : 'y'}-axis`;
    else quadrant = ['I', 'II', 'III', 'IV'][Math.floor(normalised / 90)]!;
    reference = clean(normalised <= 90 ? normalised : normalised <= 180 ? 180 - normalised : normalised <= 270 ? normalised - 180 : 360 - normalised);

    const label = degrees ? `${clean(degreesValue)}°${radiansText ? ` (${radiansText})` : ''}` : `${clean(radians)} rad (${clean(degreesValue)}°)`;
    const show = (name: string, exact: string | null, value: number | null) =>
      `${name} = ${value === null ? 'undefined' : exact && exact !== String(value) ? `${exact} ${exact.includes('√') ? '≈' : '='} ${value}` : String(value)}`;
    const csc = sin === 0 ? null : clean(1 / sin);
    const sec = cos === 0 ? null : clean(1 / cos);
    const cot = tan === null ? 0 : tan === 0 ? null : clean(1 / tan);
    const cotText = tan === null ? '0' : reciprocal(tanText);
    const lines = [
      `angle: ${label}`,
      `point on the circle: (${cosText ?? cos}, ${sinText ?? sin})`,
      show('sin', sinText, sin), show('cos', cosText, cos), show('tan', tanText, tan),
      show('csc', reciprocal(sinText), csc), show('sec', reciprocal(cosText), sec), show('cot', cotText, cot),
      `quadrant: ${quadrant}`, `reference angle: ${reference}°`,
      // Only for angles outside 0 to 360 degrees; for 150 it would just repeat 150.
      ...(clean(degreesValue) === normalised ? [] : [`same position as: ${normalised}°`]),
    ];
    return {
      text: lines.join('\n'),
      data: {
        degrees: clean(degreesValue), radians: clean(rad), radiansInPi: radiansText,
        sin, cos, tan, csc, sec, cot,
        exact: sinText ? { sin: sinText, cos: cosText, tan: tanText, csc: reciprocal(sinText), sec: reciprocal(cosText), cot: cotText } : undefined,
        quadrant, referenceAngle: reference, coterminal: normalised,
        svg: circleSvg(rad, label, cos, sin),
      },
    };
  },
};
