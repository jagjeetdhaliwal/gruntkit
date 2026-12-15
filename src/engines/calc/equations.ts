// Solving equations exactly: one linear or quadratic equation in one unknown, or a
// system of linear equations, with every coefficient kept as an exact fraction.
import { ToolError, type Engine } from '../../registry.ts';
import { readNumber } from '../convert/numbers.ts';
import { need, out } from './util.ts';
import {
  ONE, ZERO, lcmBig, q, qAbs, qAdd, qDiv, qEq, qIsZero, qMul, qNeg, qNumber, qParse, qSub, qText, squareFactor, type Q,
} from './exact.ts';

// A polynomial is a map from a monomial key to its coefficient. Keys list the
// variables in alphabetical order with their powers: "" (constant), "x", "x^2", "x*y".
type Poly = Map<string, Q>;

const MAX_DEGREE = 2;
const MAX_EQUATIONS = 6;

function monomial(key: string): Record<string, number> {
  const powers: Record<string, number> = {};
  if (key === '') return powers;
  for (const part of key.split('*')) {
    const [name, power] = part.split('^');
    powers[name!] = Number(power ?? 1);
  }
  return powers;
}

function keyOf(powers: Record<string, number>): string {
  return Object.keys(powers).filter((name) => powers[name]! > 0).sort()
    .map((name) => (powers[name] === 1 ? name : `${name}^${powers[name]}`)).join('*');
}

const degreeOf = (key: string): number => Object.values(monomial(key)).reduce((sum, power) => sum + power, 0);

function polyConst(value: Q): Poly {
  return qIsZero(value) ? new Map() : new Map([['', value]]);
}

function polyAdd(a: Poly, b: Poly, sign: 1 | -1 = 1): Poly {
  const result = new Map(a);
  for (const [key, value] of b) {
    const sum = qAdd(result.get(key) ?? ZERO, sign === 1 ? value : qNeg(value));
    if (qIsZero(sum)) result.delete(key);
    else result.set(key, sum);
  }
  return result;
}

function polyMul(a: Poly, b: Poly): Poly {
  let result: Poly = new Map();
  for (const [ka, va] of a) {
    for (const [kb, vb] of b) {
      const powers = monomial(ka);
      for (const [name, power] of Object.entries(monomial(kb))) powers[name] = (powers[name] ?? 0) + power;
      const key = keyOf(powers);
      if (degreeOf(key) > MAX_DEGREE) throw new ToolError('Only linear and quadratic equations are supported (no term may have a degree above 2)');
      result = polyAdd(result, new Map([[key, qMul(va, vb)]]));
    }
  }
  return result;
}

const constantOf = (p: Poly): Q | undefined => {
  if (p.size === 0) return ZERO;
  return p.size === 1 && p.has('') ? p.get('')! : undefined;
};

type Token = { kind: 'num'; value: Q; at: number } | { kind: 'var'; name: string; at: number } | { kind: 'op'; text: string; at: number };

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const pattern = /\s+|(\d+\.?\d*|\.\d+)|([A-Za-z])|([-+*/^()=×÷−·])|([²³])|(.)/gy;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) {
    const at = match.index;
    if (match[1] !== undefined) tokens.push({ kind: 'num', value: qParse(match[1])!, at });
    else if (match[2] !== undefined) tokens.push({ kind: 'var', name: match[2].toLowerCase(), at });
    else if (match[3] !== undefined) {
      const text = ({ '×': '*', '·': '*', '÷': '/', '−': '-' } as Record<string, string>)[match[3]] ?? match[3];
      tokens.push({ kind: 'op', text, at });
    } else if (match[4] !== undefined) {
      // x² and x³ as pasted from documents and phone keyboards: ^2 and ^3.
      tokens.push({ kind: 'op', text: '^', at }, { kind: 'num', value: q(match[4] === '²' ? 2n : 3n), at });
    } else if (match[5] === '|') {
      throw new ToolError(`Absolute value |...| at position ${at + 1} is not supported; solve the equation once with the inside as it is and once with its sign changed`);
    } else if (match[5] !== undefined) {
      throw new ToolError(`Unexpected character "${match[5]}" at position ${at + 1}; use numbers, single-letter unknowns, + - * / ^, brackets and =`);
    }
  }
  return tokens;
}

/** Parse one side of an equation into a polynomial. Letters are unknowns; "2xy" is 2·x·y. */
function parseSide(source: string, offset: number): Poly {
  const tokens = tokenize(source);
  if (tokens.length === 0) throw new ToolError(`A side of an equation is empty (near position ${offset + 1})`);
  let index = 0;
  let depth = 0;
  const peek = () => tokens[index];
  const isOp = (text: string) => { const t = tokens[index]; return t !== undefined && t.kind === 'op' && t.text === text; };
  const where = (t: Token | undefined) => (t ? `at position ${t.at + offset + 1}` : 'at the end');

  function expr(): Poly {
    if (++depth > 100) throw new ToolError('The equation is nested too deeply');
    let left = term();
    for (;;) {
      if (isOp('+')) { index++; left = polyAdd(left, term()); }
      else if (isOp('-')) { index++; left = polyAdd(left, term(), -1); }
      else break;
    }
    depth--;
    return left;
  }
  function term(): Poly {
    let left = unary();
    for (;;) {
      const t = peek();
      if (isOp('*')) { index++; left = polyMul(left, unary()); }
      else if (isOp('/')) {
        index++;
        const divisor = constantOf(unary());
        if (divisor === undefined) throw new ToolError(`Dividing by an expression with an unknown ${where(t)} is not supported; multiply it out first`);
        if (qIsZero(divisor)) throw new ToolError(`Division by zero ${where(t)}`);
        left = polyMul(left, polyConst(qDiv(ONE, divisor)));
      } else if (t && (t.kind === 'var' || t.kind === 'num' || (t.kind === 'op' && t.text === '('))) {
        left = polyMul(left, power()); // implicit: 2x, 3(x + 1), x y
      } else break;
    }
    return left;
  }
  function unary(): Poly {
    if (isOp('-')) { index++; return polyMul(polyConst(qNeg(ONE)), unary()); }
    if (isOp('+')) { index++; return unary(); }
    return power();
  }
  function power(): Poly {
    const base = primary();
    if (!isOp('^')) return base;
    const at = peek();
    index++;
    const exponent = constantOf(primary());
    if (exponent === undefined || exponent.d !== 1n || exponent.n < 0n || exponent.n > 2n) {
      throw new ToolError(`The power ${where(at)} must be 0, 1 or 2`);
    }
    let result = polyConst(ONE);
    for (let i = 0n; i < exponent.n; i++) result = polyMul(result, base);
    return result;
  }
  function primary(): Poly {
    const t = peek();
    if (!t) throw new ToolError('An equation ends where a number or unknown was expected');
    index++;
    if (t.kind === 'num') return polyConst(t.value);
    if (t.kind === 'var') return new Map([[t.name, ONE]]);
    if (t.text === '(') {
      const inner = expr();
      if (!isOp(')')) throw new ToolError(`Expected ")" ${where(peek())}`);
      index++;
      return inner;
    }
    throw new ToolError(`Unexpected "${t.text}" ${where(t)}`);
  }

  const result = expr();
  if (index < tokens.length) throw new ToolError(`Unexpected "${(() => { const t = tokens[index]!; return t.kind === 'num' ? qText(t.value) : t.kind === 'var' ? t.name : t.text; })()}" ${where(tokens[index])}`);
  return result;
}

// ----- formatting -----

/** "2x^2 - 3x + 1/2", unknowns in alphabetical order, highest degree first. */
function polyText(p: Poly, order: string[]): string {
  const keys = [...p.keys()].sort((a, b) => degreeOf(b) - degreeOf(a) || rank(a, order) - rank(b, order));
  if (keys.length === 0) return '0';
  return keys.map((key, i) => {
    const c = p.get(key)!;
    const negative = c.n < 0n;
    const size = qAbs(c);
    const body = key === '' ? qText(size) : qEq(size, ONE) ? key : size.d === 1n ? `${qText(size)}${key}` : `(${qText(size)})${key}`;
    return i === 0 ? (negative ? `-${body}` : body) : `${negative ? ' - ' : ' + '}${body}`;
  }).join('');
}
const rank = (key: string, order: string[]) => (key === '' ? order.length : order.indexOf(key.split(/[*^]/)[0]!));

/** A linear equation as "2x + 3y = 7" from its coefficients and right-hand side. */
function rowText(coefficients: Q[], rhs: Q, names: string[]): string {
  const p: Poly = new Map();
  coefficients.forEach((c, i) => { if (!qIsZero(c)) p.set(names[i]!, c); });
  return `${polyText(p, names)} = ${qText(rhs)}`;
}

// ----- solving -----

/** A fraction or negative number in brackets, so "6 ÷ (-3/2)" reads unambiguously. */
const bracket = (value: Q): string => (value.d === 1n && value.n > 0n ? qText(value) : `(${qText(value)})`);

interface Solution { text: string; data: Record<string, unknown> }

function solveLinearOne(p: Poly, name: string, steps: string[]): Solution {
  const a = p.get(name) ?? ZERO;
  const b = p.get('') ?? ZERO;
  if (!qIsZero(b)) {
    steps.push(`${b.n < 0n ? `Add ${qText(qNeg(b))} to` : `Subtract ${qText(b)} from`} both sides: ${polyText(new Map([[name, a]]), [name])} = ${qText(qNeg(b))}`);
  }
  const x = qDiv(qNeg(b), a);
  if (!qEq(a, ONE)) steps.push(`Divide both sides by ${bracket(a)}: ${name} = ${qText(x)}`);
  return {
    text: `${name} = ${qText(x)}`,
    data: { kind: 'linear', solutions: { [name]: qText(x) }, decimals: { [name]: qNumber(x) } },
  };
}

/** a ± b·√m over a common denominator: "3", "(3 ± √5)/2", "-1 ± 2i". */
function surdPair(center: Q, coefficient: Q, radicand: bigint, imaginary: boolean): [string, string] {
  const den = lcmBig(center.d, coefficient.d);
  const a = (center.n * den) / center.d;
  const b = (coefficient.n * den) / coefficient.d;
  const unit = imaginary ? 'i' : '';
  const root = radicand === 1n ? '' : `√${radicand}`;
  const bText = b === 1n ? (unit + root || '1') : `${b}${unit}${root}`;
  const make = (sign: '+' | '-') => {
    const body = a === 0n ? (sign === '-' ? `-${bText}` : bText) : `${a} ${sign} ${bText}`;
    return den === 1n ? body : a === 0n ? `${body}/${den}` : `(${body})/${den}`;
  };
  return [make('-'), make('+')];
}

function solveQuadratic(p: Poly, name: string, steps: string[]): Solution {
  const a = p.get(`${name}^2`)!;
  const b = p.get(name) ?? ZERO;
  const c = p.get('') ?? ZERO;
  steps.push(`Quadratic in standard form a${name}^2 + b${name} + c = 0 with a = ${qText(a)}, b = ${qText(b)}, c = ${qText(c)}`);
  const disc = qSub(qMul(b, b), qMul(q(4n), qMul(a, c)));
  steps.push(`Discriminant: b^2 - 4ac = ${qText(disc)}`);
  const center = qDiv(qNeg(b), qMul(q(2n), a));
  const twoA = qAbs(qMul(q(2n), a));
  // √(n/d) = √(n·d)/d, then pull square factors out of n·d.
  const negative = disc.n < 0n;
  const [outside, inside] = squareFactor((negative ? -disc.n : disc.n) * disc.d);
  const coefficient = qDiv(q(outside, disc.d), twoA);
  steps.push(`Quadratic formula: ${name} = (-b ± √(b^2 - 4ac)) / 2a`);
  if (qIsZero(disc)) {
    steps.push(`The discriminant is 0, so there is one repeated root: ${name} = -b / 2a = ${qText(center)}`);
    return { text: `${name} = ${qText(center)} (repeated root)`, data: { kind: 'quadratic', discriminant: qText(disc), roots: [qText(center)], decimals: [qNumber(center)] } };
  }
  if (!negative && inside === 1n) {
    const roots = [qSub(center, coefficient), qAdd(center, coefficient)].sort((x, y) => qNumber(x) - qNumber(y));
    steps.push(`√${qText(disc)} = ${qText(q(outside, disc.d))}, a rational number, so both roots are exact fractions`);
    return {
      text: roots.map((r) => `${name} = ${qText(r)}`).join('\n'),
      data: { kind: 'quadratic', discriminant: qText(disc), roots: roots.map(qText), decimals: roots.map(qNumber) },
    };
  }
  const [low, high] = surdPair(center, coefficient, inside, negative);
  const centerValue = qNumber(center);
  const spread = Math.abs(qNumber(coefficient)) * Math.sqrt(Number(inside));
  if (negative) {
    steps.push('The discriminant is negative, so the roots are complex conjugates');
    const im = Number(spread.toPrecision(12)) + 0;
    return {
      text: `${name} = ${low}\n${name} = ${high}`,
      data: { kind: 'quadratic', discriminant: qText(disc), roots: [low, high], complex: true, real: centerValue, imaginary: im },
    };
  }
  steps.push(`√${qText(disc)} does not simplify to a fraction, so the roots are left in surd form`);
  const decimals = [centerValue - spread, centerValue + spread].map((v) => Number(v.toPrecision(12)) + 0);
  return {
    text: `${name} = ${low} ≈ ${decimals[0]}\n${name} = ${high} ≈ ${decimals[1]}`,
    data: { kind: 'quadratic', discriminant: qText(disc), roots: [low, high], decimals },
  };
}

function solveSystem(polys: Poly[], names: string[], steps: string[]): Solution {
  const n = names.length;
  // Rows of [coefficients..., right-hand side].
  const rows: Q[][] = polys.map((p) => [...names.map((name) => p.get(name) ?? ZERO), qNeg(p.get('') ?? ZERO)]);
  steps.push('Write each equation with the unknowns on the left and the number on the right:');
  rows.forEach((row, i) => steps.push(`  (${i + 1}) ${rowText(row.slice(0, n), row[n]!, names)}`));
  const label = rows.map((_, i) => `(${i + 1})`);
  let pivotRow = 0;
  const pivots: number[] = [];
  for (let col = 0; col < n && pivotRow < rows.length; col++) {
    const found = rows.findIndex((row, i) => i >= pivotRow && !qIsZero(row[col]!));
    if (found < 0) continue;
    if (found !== pivotRow) {
      [rows[found], rows[pivotRow]] = [rows[pivotRow]!, rows[found]!];
      [label[found], label[pivotRow]] = [label[pivotRow]!, label[found]!];
    }
    const pivot = rows[pivotRow]!;
    for (let i = 0; i < rows.length; i++) {
      if (i === pivotRow || qIsZero(rows[i]![col]!)) continue;
      const factor = qDiv(rows[i]![col]!, pivot[col]!);
      rows[i] = rows[i]!.map((value, j) => qSub(value, qMul(factor, pivot[j]!)));
      const negative = factor.n < 0n;
      const size = qAbs(factor);
      const times = qEq(size, ONE) ? '' : `${qText(size)} × `;
      steps.push(`Eliminate ${names[col]} from ${label[i]}: ${label[i]} ${negative ? '+' : '-'} ${times}${label[pivotRow]} gives ${rowText(rows[i]!.slice(0, n), rows[i]![n]!, names)}`);
      label[i] = `${label[i]}'`;
    }
    pivots.push(col);
    pivotRow++;
  }
  // A row reading 0 = c with c not 0 means there is no solution.
  if (rows.some((row) => row.slice(0, n).every(qIsZero) && !qIsZero(row[n]!))) {
    steps.push('One equation has become 0 = a non-zero number, so the equations contradict each other');
    return { text: 'no solution (the equations are inconsistent)', data: { kind: 'system', consistent: false, unique: false } };
  }
  if (pivots.length < n) {
    const free = names.filter((_, i) => !pivots.includes(i));
    steps.push(`Only ${pivots.length} independent equation${pivots.length === 1 ? '' : 's'} for ${n} unknowns, so ${free.join(', ')} can take any value`);
    const reduced = rows.slice(0, pivots.length).map((row) => rowText(row.slice(0, n), row[n]!, names));
    return {
      text: `infinitely many solutions; ${free.join(', ')} free:\n${reduced.join('\n')}`,
      data: { kind: 'system', consistent: true, unique: false, free, equations: reduced },
    };
  }
  const solutions: Record<string, string> = {};
  const decimals: Record<string, number> = {};
  pivots.forEach((col, i) => {
    const row = rows[i]!;
    const value = qDiv(row[n]!, row[col]!);
    if (!qEq(row[col]!, ONE)) steps.push(`From ${label[i]}: ${rowText(row.slice(0, n), row[n]!, names)}, so ${names[col]} = ${qText(row[n]!)} ÷ ${bracket(row[col]!)} = ${qText(value)}`);
    else steps.push(`From ${label[i]}: ${names[col]} = ${qText(value)}`);
    solutions[names[col]!] = qText(value);
    decimals[names[col]!] = qNumber(value);
  });
  return {
    text: names.map((name) => `${name} = ${solutions[name]}`).join('\n'),
    data: { kind: 'system', consistent: true, unique: true, solutions, decimals },
  };
}

/**
 * Equations are separated by new lines and semicolons. A comma separates them only when the text on both sides
 * holds an "=", so "1,5x + 2 = 8" and "2x = 3, 7" stay one equation (and are read or refused as such).
 */
function splitEquations(source: string): { text: string; offset: number }[] {
  const parts: { text: string; offset: number }[] = [];
  let offset = 0;
  for (const line of source.split(/([\n;])/)) {
    if (!/^[\n;]$/.test(line)) {
      let start = 0;
      for (let comma = line.indexOf(','); comma !== -1; comma = line.indexOf(',', comma + 1)) {
        const next = line.indexOf(',', comma + 1);
        const before = line.slice(start, comma);
        const after = line.slice(comma + 1, next === -1 ? undefined : next);
        if (!before.includes('=') || !after.includes('=')) continue;
        if (before.trim()) parts.push({ text: before, offset: offset + start });
        start = comma + 1;
      }
      if (line.slice(start).trim()) parts.push({ text: line.slice(start), offset: offset + start });
    }
    offset += line.length;
  }
  return parts;
}

/** "1,5" between digits is a decimal comma, read as 1.5 with a note; any other comma left in an equation is refused. */
function decimalCommas(text: string, offset: number, notes: string[]): string {
  return text.replace(/(?<![\d.])(\d*),(\d*)(?![\d.])/g, (whole: string, before: string, after: string, at: number) => {
    const where = `at position ${offset + at + before.length + 1}`;
    if (!before || !after) throw new ToolError(`Unexpected "," ${where}: separate equations with new lines or semicolons, and write decimals with a point (1.5)`);
    if (after.length === 3) throw new ToolError(`"${whole}" ${where} could be ${before}.${after} or ${before}${after}; write it with a point for decimals, or with no comma`);
    notes.push(`Read "${whole}" as ${before}.${after}, with a decimal comma.`);
    return `${before}.${after}`;
  });
}

export const equationSolver: Engine = {
  id: 'calc-equation-solver',
  params: {
    input: {
      type: 'text', required: true,
      description: 'One equation, or several separated by new lines or semicolons (or commas between whole equations). Single letters are unknowns and multiplication may be implied; write decimals with a point: "2x + 3 = 7", "x^2 - 5x + 6 = 0" (or x²), "2x + y = 5; x - y = 1".',
    },
  },
  run({ input }) {
    const parts = splitEquations(String(input));
    need(parts.length > 0, 'Give at least one equation, such as 2x + 3 = 7');
    need(parts.length <= MAX_EQUATIONS, `At most ${MAX_EQUATIONS} equations at a time`);
    const notes: string[] = [];
    const steps: string[] = [];
    const polys = parts.map(({ text: raw, offset: at }) => {
      const text = decimalCommas(raw, at, notes);
      const sides = text.split('=');
      need(sides.length <= 2, `"${text.trim()}" has more than one "="`);
      if (sides.length === 1) {
        // "x^2 - 4" alone means "= 0", but a lone number (such as the 1 of "1,5x") is not an equation.
        need(parts.length === 1, `"${raw.trim()}" is not an equation: it has no "="; separate equations with new lines or semicolons, and write decimals with a point (1.5)`);
        need(/[A-Za-z]/.test(text), `"${raw.trim()}" is not an equation: it has no "=" and no unknown`);
        // A word such as "hello" would otherwise be read as h·e·l·l·o and refused for its degree.
        need(!/[A-Za-z]{2,}/.test(text), `"${raw.trim().slice(0, 40)}" is not an equation: it has no "=". Type one such as 2x + 3 = 7`);
      }
      const left = parseSide(sides[0]!, at);
      const right = sides.length === 2 ? parseSide(sides[1]!, at + sides[0]!.length + 1) : new Map<string, Q>();
      return polyAdd(left, right, -1);
    });
    const names = [...new Set(polys.flatMap((p) => [...p.keys()].flatMap((key) => Object.keys(monomial(key)))))].sort();
    const degree = Math.max(0, ...polys.flatMap((p) => [...p.keys()].map(degreeOf)));
    polys.forEach((p, i) => steps.push(`${polys.length > 1 ? `(${i + 1}) ` : ''}Move every term to the left: ${polyText(p, names)} = 0`));

    let solution: Solution;
    if (names.length === 0) {
      const holds = polys.every((p) => p.size === 0);
      solution = { text: holds ? 'true for every value (an identity)' : 'no solution (the equation is false)', data: { kind: 'constant', holds } };
    } else if (degree === 2) {
      need(polys.length === 1 && names.length === 1, 'Quadratic equations are solved one at a time, in one unknown; systems must be linear');
      solution = solveQuadratic(polys[0]!, names[0]!, steps);
    } else if (polys.length === 1 && names.length === 1) {
      solution = solveLinearOne(polys[0]!, names[0]!, steps);
    } else {
      need(names.length <= MAX_EQUATIONS, `At most ${MAX_EQUATIONS} unknowns`);
      need(polys.length >= names.length || polys.length > 1, `One equation cannot fix ${names.length} unknowns (${names.join(', ')}); give ${names.length} equations`);
      solution = solveSystem(polys, names, steps);
    }
    let number = 0;
    // Sub-lines such as "(1) 2x + y = 5" are not indented in the text, so the steps wrap like prose on a narrow page.
    const numbered = steps.map((step) => (step.startsWith('  ') ? step.trimStart() : `${++number}. ${step}`));
    const note = notes.length ? notes.join(' ') : undefined;
    return { text: `${solution.text}\n\nsteps:\n${numbered.join('\n')}`, ...(note ? { note } : {}), data: { ...solution.data, unknowns: names, steps, ...(note ? { note } : {}) } };
  },
};

// ----- long division -----

const MAX_DIVISION_DIGITS = 200;

export const longDivision: Engine = {
  id: 'calc-long-division',
  formula: {
    lines: ['q = floor(n ÷ d)', 'r = n − d × q'],
    where: {
      q: 'the quotient: how many whole times the divisor goes into the dividend', r: 'the remainder: what is left over',
      n: 'the dividend: the number being divided', d: 'the divisor: the number to divide by',
    },
    assumes: ['Checked the other way round, the divisor times the quotient, plus the remainder, gives back the dividend.', 'Here floor rounds down to a whole number.'],
    inputs: { n: 'dividend', d: 'divisor' },
    results: { q: 'quotient', r: 'remainder' },
    cases: [{ dividend: '1235', divisor: '4' }, { dividend: '22', divisor: '7' }, { dividend: '987654', divisor: '321' }, { dividend: '12.5', divisor: '0.4' }, { dividend: '0.9', divisor: '0.3' }],
  },
  params: {
    dividend: { type: 'string', required: true, description: 'The number being divided, in digits, such as 1235 or 12.5 (1,234.5 and a decimal comma such as 12,5 are read too); at most 200 digits.' },
    divisor: { type: 'string', required: true, description: 'The number to divide by, such as 4 or 0.25; not 0.' },
    decimalPlaces: { type: 'number', default: 20, description: 'How many decimal places to work out after the point before stopping, 0 to 200; a repeating block is found and marked even sooner.' },
  },
  run({ dividend, divisor, decimalPlaces }) {
    const notes: string[] = [];
    const read = (text: string, name: string): { int: bigint; places: number } => {
      const value = String(text).trim();
      need(!/^[-−]/.test(value), `"${name}" is negative: divide without the minus sign, then put a minus on the answer if exactly one of the two numbers is negative`);
      need(/^[\d.,\s_]+$/.test(value), `"${name}" must be a number written in digits, 0 or more, such as 1235 or 12.5 (got "${value.slice(0, 40)}")`);
      // Thousands commas (1,234.5) are dropped and a decimal comma (12,5) is read as a point, as in amount-in-words.
      const { whole, fraction, note } = readNumber(value, `"${name}"`);
      if (note) notes.push(note);
      need((whole + fraction).length <= MAX_DIVISION_DIGITS, `"${name}" is limited to ${MAX_DIVISION_DIGITS} digits`);
      return { int: BigInt(whole + fraction), places: fraction.length };
    };
    need(Number.isInteger(decimalPlaces) && decimalPlaces >= 0 && decimalPlaces <= 200, '"decimalPlaces" must be a whole number from 0 to 200');
    const a = read(dividend, 'dividend');
    const b = read(divisor, 'divisor');
    need(b.int !== 0n, '"divisor" must not be 0');
    const steps: string[] = [];
    // Shift the point so that both are whole numbers.
    const places = Math.max(a.places, b.places);
    const top = a.int * 10n ** BigInt(places - a.places);
    const bottom = b.int * 10n ** BigInt(places - b.places);
    if (places > 0) steps.push(`Multiply both numbers by ${10n ** BigInt(places)} to clear the decimal points: ${top} ÷ ${bottom}`);

    const digits = top.toString();
    let remainder = 0n;
    let quotient = '';
    for (const [i, digit] of [...digits].entries()) {
      const current = remainder * 10n + BigInt(digit);
      const qDigit = current / bottom;
      const product = qDigit * bottom;
      const verb = i === 0 ? `Take ${current}` : `Bring down ${digit} to make ${current}`;
      if (current < bottom && quotient === '' && i < digits.length - 1) {
        // A leading digit smaller than the divisor: carry it on.
        steps.push(`${verb}: ${current} is less than ${bottom}, so carry it to the next digit`);
      } else {
        steps.push(`${verb}: ${current} ÷ ${bottom} = ${qDigit}; ${qDigit} × ${bottom} = ${product}; ${current} - ${product} = ${current - product}`);
      }
      remainder = current - product;
      if (quotient !== '' || qDigit !== 0n || i === digits.length - 1) quotient += qDigit.toString();
    }
    const wholeQuotient = BigInt(quotient);
    steps.push(`Quotient ${wholeQuotient}, remainder ${remainder}; check: ${wholeQuotient} × ${bottom} + ${remainder} = ${top}`);

    // Decimal places: keep dividing the remainder by the divisor, watching for a remainder seen before.
    const seen = new Map<bigint, number>();
    let fraction = '';
    let rem = remainder;
    let repeatFrom = -1;
    while (rem !== 0n && fraction.length < decimalPlaces) {
      if (seen.has(rem)) { repeatFrom = seen.get(rem)!; break; }
      seen.set(rem, fraction.length);
      const current = rem * 10n;
      const digit = current / bottom;
      if (fraction.length < 10) steps.push(`Add a 0 to the remainder: ${current} ÷ ${bottom} = ${digit}; ${current} - ${digit * bottom} = ${current - digit * bottom}`);
      else if (fraction.length === 10) steps.push('... and so on for the remaining decimal places');
      fraction += digit.toString();
      rem = current - digit * bottom;
    }
    if (repeatFrom < 0 && rem !== 0n && seen.has(rem)) repeatFrom = seen.get(rem)!;
    const terminates = rem === 0n;
    let decimal: string;
    if (terminates) decimal = fraction ? `${wholeQuotient}.${fraction}` : `${wholeQuotient}`;
    else if (repeatFrom >= 0) decimal = `${wholeQuotient}.${fraction.slice(0, repeatFrom)}(${fraction.slice(repeatFrom)})`;
    else decimal = `${wholeQuotient}.${fraction}...`;
    if (repeatFrom >= 0) steps.push(`The remainder ${rem} has come up before, so the digits ${fraction.slice(repeatFrom)} repeat for ever`);

    // The remainder in the units of the original numbers (it was scaled up with them).
    const padded = remainder.toString().padStart(places + 1, '0');
    const remainderDecimal = places > 0 ? `${padded.slice(0, -places)}.${padded.slice(-places)}`.replace(/\.?0+$/, '') || '0' : remainder.toString();
    const exact = qText(q(top, bottom));
    const data = {
      quotient: wholeQuotient.toString(), remainder: remainderDecimal,
      decimal, terminates, repeating: repeatFrom >= 0 ? fraction.slice(repeatFrom) : undefined, fraction: exact, steps,
    };
    const head = `${String(dividend).trim()} ÷ ${String(divisor).trim()} = ${wholeQuotient} R ${remainderDecimal}\ndecimal: ${decimal}\nfraction: ${exact}`;
    const { data: clean } = out(data);
    const note = notes.length ? notes.join(' ') : undefined;
    return { text: `${head}\n\nsteps:\n${steps.map((step, i) => `${i + 1}. ${step}`).join('\n')}`, ...(note ? { note } : {}), data: clean };
  },
};
