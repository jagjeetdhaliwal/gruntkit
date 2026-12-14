// One expression grammar, evaluated over different kinds of number: exact fractions
// (big numbers, sums, polynomials) and complex numbers. The grammar matches
// expression.ts: -2^2 = -4, ^ is right-associative, and 2x or 3(x + 1) are products
// when implicit multiplication is on.
import { ToolError } from '../../registry.ts';
import { need } from './util.ts';
import { ONE, ZERO, bigSqrt, q, qApprox, qAbs, qAdd, qDiv, qMul, qNeg, qParse, qSub, qText, type Q } from './exact.ts';
import { gcdBig } from './util.ts';

/** Thrown when an exact evaluation meets something with no exact answer (pi, sin, a fractional power). */
export class Inexact extends ToolError {}

export interface NumberKind<T> {
  literal(value: Q): T;
  add(a: T, b: T): T;
  sub(a: T, b: T): T;
  mul(a: T, b: T): T;
  div(a: T, b: T): T;
  neg(a: T): T;
  pow(a: T, b: T): T;
  factorial(a: T): T;
  /** A named constant, or undefined if the name is not one. */
  constant(name: string): T | undefined;
  /** Call a function; undefined if there is no function by that name. */
  call(name: string, args: T[]): T | undefined;
  /** Function names, for error messages. */
  functions: readonly string[];
}

type Token = { kind: 'num'; text: string; at: number } | { kind: 'id' | 'op'; text: string; at: number };

const MAX_LENGTH = 5000;

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const pattern = /\s+|(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)|([A-Za-z_][A-Za-z0-9_]*)|(\*\*|[-+*/^(),!×÷−·%])|(.)/gy;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) {
    const at = match.index;
    if (match[1] !== undefined) tokens.push({ kind: 'num', text: match[1], at });
    else if (match[2] !== undefined) tokens.push({ kind: 'id', text: match[2].toLowerCase(), at });
    else if (match[3] !== undefined) {
      const text = ({ '**': '^', '×': '*', '·': '*', '÷': '/', '−': '-' } as Record<string, string>)[match[3]] ?? match[3];
      tokens.push({ kind: 'op', text, at });
    } else if (match[4] !== undefined) {
      throw new ToolError(`Unexpected character "${match[4]}" at position ${at + 1}`);
    }
  }
  return tokens;
}

const SUPERSCRIPT_DIGITS = '⁰¹²³⁴⁵⁶⁷⁸⁹';
/** Powers typed on a phone or pasted from the web, x² or x⁻¹, written as ^2 and ^(-1). */
export function readSuperscripts(text: string): string {
  return text.replace(/⁻?[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (run) => {
    const digits = [...run.replace('⁻', '')].map((ch) => SUPERSCRIPT_DIGITS.indexOf(ch)).join('');
    return run.startsWith('⁻') ? `^(-${digits})` : `^${digits}`;
  });
}

export interface ParseOptions {
  variables?: readonly string[];
  implicit?: boolean;
  /** Read "a mod b" and "a % b" as the remainder, mod(a, b), at the level of * and / (as Python does). */
  modOperator?: boolean;
}

/** Parse once; the result evaluates the expression for given variable values. */
export function parseWith<T>(source: string, kind: NumberKind<T>, options: ParseOptions = {}): (scope?: Record<string, T>) => T {
  need(source.length <= MAX_LENGTH, `The expression is too long (limit ${MAX_LENGTH} characters)`);
  const tokens = tokenize(source);
  need(tokens.length > 0, 'The expression is empty');
  const variables = new Set((options.variables ?? []).map((name) => name.toLowerCase()));
  type Node = (scope: Record<string, T>) => T;
  let index = 0;
  let depth = 0;
  const peek = () => tokens[index];
  const isOp = (text: string) => { const t = tokens[index]; return t !== undefined && t.kind === 'op' && t.text === text; };
  const where = (t: Token | undefined) => (t ? `at position ${t.at + 1}` : 'at the end of the expression');
  const nest = () => { if (++depth > 200) throw new ToolError('The expression is nested too deeply'); };
  const startsFactor = () => { const t = peek(); return t !== undefined && (t.kind === 'id' || (t.kind === 'op' && t.text === '(')); };

  function expr(): Node {
    nest();
    let left = term();
    for (;;) {
      if (isOp('+')) { index++; const a = left, b = term(); left = (s) => kind.add(a(s), b(s)); }
      else if (isOp('-')) { index++; const a = left, b = term(); left = (s) => kind.sub(a(s), b(s)); }
      else break;
    }
    depth--;
    return left;
  }
  function term(): Node {
    let left = unary();
    for (;;) {
      if (isOp('*')) { index++; const a = left, b = unary(); left = (s) => kind.mul(a(s), b(s)); }
      else if (isOp('/')) { index++; const a = left, b = unary(); left = (s) => kind.div(a(s), b(s)); }
      else if (options.modOperator && (isOp('%') || (peek()?.kind === 'id' && peek()!.text === 'mod'))) {
        const sign = tokens[index++]!;
        const next = peek();
        if (next === undefined || (next.kind === 'op' && !['(', '-', '+'].includes(next.text))) {
          throw new ToolError(`"${sign.text}" ${where(sign)} needs a number after it: ${sign.text === '%' ? '% is the remainder here (17 % 5 = 2), not percent; for a percentage divide by 100' : 'write a mod b, such as 17 mod 5'}`);
        }
        const a = left, b = unary();
        left = (s) => {
          const result = kind.call('mod', [a(s), b(s)]);
          if (result === undefined) throw new ToolError('mod is not available here');
          return result;
        };
      }
      else if (options.implicit && startsFactor()) { const a = left, b = power(); left = (s) => kind.mul(a(s), b(s)); }
      else break;
    }
    return left;
  }
  function unary(): Node {
    if (isOp('-') || isOp('+')) {
      const negate = isOp('-');
      nest();
      index++;
      const inner = unary();
      depth--;
      return negate ? (s) => kind.neg(inner(s)) : inner;
    }
    return power();
  }
  function power(): Node {
    const base = postfix();
    if (!isOp('^')) return base;
    nest();
    index++;
    const exponent = unary();
    depth--;
    return (s) => kind.pow(base(s), exponent(s));
  }
  function postfix(): Node {
    let value = primary();
    while (isOp('!')) { index++; const inner = value; value = (s) => kind.factorial(inner(s)); }
    return value;
  }
  function primary(): Node {
    const t = peek();
    if (!t) throw new ToolError('The expression ends where a number was expected');
    index++;
    if (t.kind === 'num') {
      const parsed = qParse(t.text);
      if (!parsed) throw new ToolError(`"${t.text}" is not a number`);
      const value = kind.literal(parsed);
      return () => value;
    }
    if (t.kind === 'id') {
      if (isOp('(') && !variables.has(t.text)) {
        index++;
        const args: Node[] = [];
        if (!isOp(')')) {
          args.push(expr());
          while (isOp(',')) { index++; args.push(expr()); }
        }
        if (!isOp(')')) throw new ToolError(`Expected ")" ${where(peek())}`);
        index++;
        const name = t.text;
        const probe = kind.functions.includes(name);
        if (!probe) throw new ToolError(`Unknown function "${name}" ${where(t)}; available: ${kind.functions.join(', ')}`);
        return (s) => {
          const result = kind.call(name, args.map((arg) => arg(s)));
          if (result === undefined) throw new ToolError(`Unknown function "${name}"`);
          return result;
        };
      }
      if (variables.has(t.text)) {
        const name = t.text;
        return (s) => {
          const value = s[name];
          if (value === undefined) throw new ToolError(`No value for "${name}"`);
          return value;
        };
      }
      const constant = kind.constant(t.text);
      if (constant === undefined) {
        const hint = kind.functions.includes(t.text) ? `; "${t.text}" is a function, so call it with brackets` : variables.size ? `; the variable is ${[...variables].join(', ')}` : '';
        throw new ToolError(`Unknown name "${t.text}" ${where(t)}${hint}`);
      }
      return () => constant;
    }
    if (t.text === '(') {
      const inner = expr();
      if (!isOp(')')) throw new ToolError(`Expected ")" ${where(peek())}`);
      index++;
      return inner;
    }
    throw new ToolError(`Unexpected "${t.text}" ${where(t)}`);
  }

  const root = expr();
  const rest = peek();
  if (rest !== undefined) {
    const implicit = !options.implicit && (rest.kind !== 'op' || rest.text === '(');
    throw new ToolError(`Unexpected "${rest.text}" ${where(rest)}${implicit ? '; write multiplication with *' : ''}`);
  }
  return (scope = {}) => root(Object.fromEntries(Object.entries(scope).map(([k, v]) => [k.toLowerCase(), v])));
}

// ----- exact fractions -----

/** Digits a single exact result may have, so a typo such as 10^10^10 fails quickly. */
export const MAX_RESULT_DIGITS = 20_000;

/** log10 of |n|, in floating point (good to many digits, enough to size a power). */
function log10Of(n: bigint): number {
  const text = (n < 0n ? -n : n).toString();
  const lead = Math.min(15, text.length);
  return text.length - lead + Math.log10(Number(text.slice(0, lead)));
}

export function qPow(base: Q, exponent: Q): Q {
  if (exponent.d !== 1n) {
    // A perfect square or cube root raised to a power stays exact: 8^(2/3) = 4.
    const root = exactRoot(qAbs(base), exponent.d);
    if (root === undefined || (base.n < 0n && exponent.d % 2n === 0n)) throw new Inexact(`${qText(base)}^(${qText(exponent)}) is not a fraction`);
    return qPow(base.n < 0n ? qNeg(root) : root, q(exponent.n));
  }
  const e = exponent.n;
  if (e === 0n) return ONE;
  if (base.n === 0n) {
    if (e < 0n) throw new ToolError('0 cannot be raised to a negative power (division by zero)');
    return ZERO;
  }
  const magnitude = e < 0n ? -e : e;
  if ((base.n === 1n || base.n === -1n) && base.d === 1n) return base.n === 1n || magnitude % 2n === 0n ? ONE : q(-1n);
  // The result has about magnitude × log10(base) digits; checked before any digit is worked out,
  // so a single-digit base counts too (9^9^9 = 9^387420489 has 369,693,100 digits).
  const digits = Math.max(log10Of(base.n), log10Of(base.d)) * Number(magnitude);
  need(digits <= MAX_RESULT_DIGITS, `The power is too large: the result would have more than ${MAX_RESULT_DIGITS.toLocaleString('en')} digits`);
  const n = base.n ** magnitude;
  const d = base.d ** magnitude;
  return e < 0n ? q(d, n) : q(n, d);
}

/** The exact k-th root of a non-negative fraction, if it is one. */
export function exactRoot(value: Q, k: bigint): Q | undefined {
  const top = bigRoot(value.n, k);
  const bottom = bigRoot(value.d, k);
  return top ** k === value.n && bottom ** k === value.d ? q(top, bottom) : undefined;
}

/** Floor of the k-th root of a non-negative BigInt. */
export function bigRoot(n: bigint, k: bigint): bigint {
  if (n < 2n || k === 1n) return n;
  if (k === 2n) return bigSqrt(n);
  const bits = n.toString(2).length;
  let x = 1n << BigInt(Math.ceil(bits / Number(k)) + 1);
  for (;;) {
    const y = ((k - 1n) * x + n / x ** (k - 1n)) / k;
    if (y >= x) break;
    x = y;
  }
  while (x ** k > n) x--;
  while ((x + 1n) ** k <= n) x++;
  return x;
}

export function qFactorial(a: Q): Q {
  need(a.d === 1n && a.n >= 0n, `Factorial needs a whole number 0 or greater (got ${qText(a)})`);
  need(a.n <= 5000n, 'Factorials are limited to 5000!');
  let result = 1n;
  for (let i = 2n; i <= a.n; i++) result *= i;
  return q(result);
}

const whole = (a: Q, name: string): bigint => {
  need(a.d === 1n, `${name}() needs whole numbers (got ${qText(a)})`);
  return a.n;
};

function binomial(n: bigint, k: bigint): bigint {
  if (k < 0n || k > n) return 0n;
  if (k > n - k) k = n - k;
  let result = 1n;
  for (let i = 1n; i <= k; i++) result = (result * (n - k + i)) / i;
  return result;
}

const floorQ = (a: Q): bigint => (a.n >= 0n ? a.n / a.d : -((-a.n + a.d - 1n) / a.d));

export const RATIONAL: NumberKind<Q> = {
  literal: (value) => value,
  add: qAdd,
  sub: qSub,
  mul: qMul,
  div: (a, b) => {
    if (b.n === 0n) throw new ToolError('Division by zero');
    return qDiv(a, b);
  },
  neg: qNeg,
  pow: qPow,
  factorial: qFactorial,
  constant: (name) => {
    if (['pi', 'e', 'tau', 'phi'].includes(name)) throw new Inexact(`${name} is irrational, so it has no exact value`);
    return undefined;
  },
  functions: ['abs', 'floor', 'ceil', 'round', 'sqrt', 'cbrt', 'root', 'mod', 'gcd', 'lcm', 'min', 'max', 'ncr', 'npr', 'fact', 'sin', 'cos', 'tan', 'ln', 'log', 'exp'],
  call(name, args) {
    const count = (min: number, max = min) => need(args.length >= min && args.length <= max, `${name}() takes ${min === max ? min : `${min} to ${max}`} argument(s)`);
    switch (name) {
      case 'abs': count(1); return qAbs(args[0]!);
      case 'floor': count(1); return q(floorQ(args[0]!));
      case 'ceil': count(1); return q(-floorQ(qNeg(args[0]!)));
      case 'round': { count(1); const a = args[0]!; const r = floorQ(qAdd(qAbs(a), q(1n, 2n))); return q(a.n < 0n ? -r : r); }
      case 'sqrt': case 'cbrt': case 'root': {
        if (name === 'root') count(2); else count(1);
        const k = name === 'sqrt' ? 2n : name === 'cbrt' ? 3n : whole(args[1]!, 'root');
        need(k >= 1n && k <= 1000n, 'root(x, n) needs n from 1 to 1000');
        const a = args[0]!;
        need(a.n >= 0n || k % 2n === 1n, `${name}() of a negative number is not real`);
        const root = exactRoot(qAbs(a), k);
        if (!root) throw new Inexact(`${name}(${qText(a)}) is irrational`);
        return a.n < 0n ? qNeg(root) : root;
      }
      case 'mod': {
        count(2);
        const [a, b] = args as [Q, Q];
        need(b.n !== 0n, 'mod(a, b) needs b other than 0');
        // Floored: the remainder takes the sign of b, as in Python and in maths.
        return qSub(a, qMul(b, q(floorQ(qDiv(a, b)))));
      }
      case 'gcd': case 'lcm': {
        need(args.length >= 2, `${name}() takes at least 2 arguments`);
        const values = args.map((a) => whole(a, name));
        let acc = values[0]! < 0n ? -values[0]! : values[0]!;
        for (const v of values.slice(1)) {
          const b = v < 0n ? -v : v;
          acc = name === 'gcd' ? gcdBig(acc, b) : acc === 0n || b === 0n ? 0n : (acc / gcdBig(acc, b)) * b;
        }
        return q(acc);
      }
      case 'min': case 'max': {
        need(args.length >= 1, `${name}() takes at least 1 argument`);
        return args.reduce((best, a) => {
          const diff = qSub(a, best).n;
          return (name === 'min' ? diff < 0n : diff > 0n) ? a : best;
        });
      }
      case 'ncr': case 'npr': {
        count(2);
        const n = whole(args[0]!, name);
        const k = whole(args[1]!, name);
        need(n >= 0n && k >= 0n && n <= 100_000n, `${name}(n, k) needs whole numbers with 0 ≤ n ≤ 100000`);
        if (k > n) return ZERO;
        if (name === 'ncr') return q(binomial(n, k));
        let result = 1n;
        for (let i = n - k + 1n; i <= n; i++) result *= i;
        return q(result);
      }
      case 'fact': count(1); return qFactorial(args[0]!);
      default:
        throw new Inexact(`${name}() does not give exact fractions`);
    }
  },
};

/** Evaluate exactly; throws Inexact when the answer is irrational. */
export function exactValue(source: string, scope: Record<string, Q> = {}, implicit = true): Q {
  return parseWith(source, RATIONAL, { variables: Object.keys(scope), implicit })(scope);
}

// ----- writing fractions as decimals -----

/** Round a fraction half away from zero to `places` decimals (negative places round to tens, hundreds...). */
export function qRound(a: Q, places: number): Q {
  const scale = 10n ** BigInt(Math.abs(places));
  const scaled = places >= 0 ? qMul(a, q(scale)) : qDiv(a, q(scale));
  const r = floorQ(qAdd(qAbs(scaled), q(1n, 2n)));
  const signed = a.n < 0n ? -r : r;
  return places >= 0 ? q(signed, scale) : q(signed * scale);
}

/** A fraction whose denominator is a power of ten, written out in full ("-12.050" with minPlaces 3). */
export function qFixed(a: Q, places: number): string {
  const scale = 10n ** BigInt(Math.max(0, places));
  const scaled = qRound(a, Math.max(0, places));
  const n = (scaled.n * scale) / scaled.d;
  const negative = n < 0n;
  const digits = (negative ? -n : n).toString().padStart(places + 1, '0');
  const body = places > 0 ? `${digits.slice(0, -places)}.${digits.slice(-places)}` : digits;
  return negative ? `-${body}` : body;
}

/** The decimal form with trailing zeros removed, rounded to at most `places` decimals; `exact` says whether nothing was lost. */
export function qDecimal(a: Q, places = 20): { text: string; exact: boolean } {
  const rounded = qRound(a, places);
  const exact = rounded.n === a.n && rounded.d === a.d;
  let text = qFixed(rounded, places);
  if (text.includes('.')) text = text.replace(/0+$/, '').replace(/\.$/, '');
  if (text === '-0') text = '0';
  return { text, exact };
}

/** floor(log10 |a|) for a non-zero fraction: the power of ten of its first significant digit. */
export function qMagnitude(a: Q): number {
  const n = a.n < 0n ? -a.n : a.n;
  let e = n.toString().length - a.d.toString().length;
  // 10^e <= |a| < 10^(e + 1), corrected by one step at most.
  const compare = (power: number) => (power >= 0 ? n * 1n >= a.d * 10n ** BigInt(power) : n * 10n ** BigInt(-power) >= a.d);
  if (!compare(e)) e--;
  else if (compare(e + 1)) e++;
  return e;
}

/** Round to `digits` significant figures; returns the rounded value and the power of ten of its last kept digit. */
export function qSignificant(a: Q, digits: number): { value: Q; last: number } {
  if (a.n === 0n) return { value: ZERO, last: -(digits - 1) };
  const last = qMagnitude(a) - digits + 1;
  let value = qRound(a, -last);
  // Rounding 9.99 up to 10.0 moves the first digit along; the last kept place stays the same.
  return { value, last };
}

/** Write a fraction to `digits` significant figures in plain decimal, keeping significant trailing zeros ("1.20"). */
export function qSigText(a: Q, digits: number): string {
  const { value, last } = qSignificant(a, digits);
  if (last >= 0) return qFixed(value, 0);
  return qFixed(value, -last);
}

/** A short decimal for display: the exact value when it terminates within 15 places, otherwise 15 significant digits. */
export function qShow(a: Q): string {
  const { text, exact } = qDecimal(a, 15);
  if (exact) return text;
  const n = Number(qSigText(a, 15));
  // Beyond the range of a double (or too small for one), the 12-digit scientific form of the exact value.
  return Number.isFinite(n) && n !== 0 ? String(n) : String(qApprox(a));
}

/** A decimal with its repeating block in brackets, "0.1(6)", or with "..." if the block is longer than `limit` digits. */
export function qRecurring(a: Q, limit = 60): string {
  const negative = a.n < 0n;
  const n = negative ? -a.n : a.n;
  const intPart = n / a.d;
  let rem = n % a.d;
  const seen = new Map<bigint, number>();
  let digits = '';
  while (rem !== 0n && !seen.has(rem) && digits.length < limit) {
    seen.set(rem, digits.length);
    rem *= 10n;
    digits += (rem / a.d).toString();
    rem %= a.d;
  }
  let fraction = digits;
  if (rem !== 0n) fraction = seen.has(rem) ? `${digits.slice(0, seen.get(rem)!)}(${digits.slice(seen.get(rem)!)})` : `${digits}...`;
  const body = fraction ? `${intPart}.${fraction}` : `${intPart}`;
  return negative && body !== '0' ? `-${body}` : body;
}

/** Read a fraction such as "3/4", "-1 1/2", "0.75", "12.5%", "0.(3)" or "6.02e23". */
export function readQ(text: string, name: string): Q {
  // Commas go only between thousands groups after a non-zero first group (1,234.5): "0,500" is a decimal comma,
  // not 500, so it is refused with a hint rather than read as a number 1000 times bigger.
  const input = String(text).trim().replace(/(?<=\d)_(?=\d)/g, '')
    .replace(/(?<![\d.,])[1-9]\d{0,2}(?:,\d{3})+(?![\d,])/g, (group) => group.replaceAll(',', '')).replace(/−/g, '-');
  const comma = /\d*,\d+/.exec(input);
  need(!comma, `"${name}" has a comma that does not separate thousands ("${comma?.[0]}"); write decimals with a point, such as ${comma?.[0].replace(',', '.')}`);
  need(input.length > 0, `"${name}" is empty`);
  need(input.length <= 2000, `"${name}" is too long`);
  let match = /^([+-]?)(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)$/.exec(input);
  if (match) {
    const d = BigInt(match[4]!);
    need(d !== 0n, `"${name}" has a denominator of 0`);
    const n = BigInt(match[2] ?? '0') * d + BigInt(match[3]!);
    return q(match[1] === '-' ? -n : n, d);
  }
  match = /^([+-]?)(\d*)\.(\d*)\((\d+)\)$/.exec(input);
  if (match) {
    // 0.1(6): the fixed part plus the repeating block over 9s.
    const [, sign, intPart = '', fixed = '', repeat = ''] = match;
    const base = q(BigInt(intPart + fixed || '0'), 10n ** BigInt(fixed.length));
    const tail = q(BigInt(repeat), (10n ** BigInt(repeat.length) - 1n) * 10n ** BigInt(fixed.length));
    const value = qAdd(base, tail);
    return sign === '-' ? qNeg(value) : value;
  }
  match = /^(.*?)\s*%$/.exec(input);
  if (match) return qDiv(readQ(match[1]!, name), q(100n));
  match = /^([+-]?\d*\.?\d*)\s*(?:[x×*]\s*10\s*\^\s*|[x×*]\s*10\*\*)([+-]?\d+)$/i.exec(input);
  const value = match ? qParse(`${match[1]}e${match[2]}`) : qParse(input);
  if (!value) throw new ToolError(`"${name}" must be a number such as 12, -3.5, 3/4, 1 1/2, 12.5% or 6.02e23 (got "${input.slice(0, 40)}")`);
  return value;
}

/** Like readQ, but an empty value is undefined. */
export const readOptQ = (text: unknown, name: string): Q | undefined =>
  text === undefined || text === null || String(text).trim() === '' ? undefined : readQ(String(text), name);

// ----- square roots of fractions as surds -----

/** √(value) as coefficient × √radicand with a whole, square-free radicand: √(8/9) = (2/3)√2. */
export function surd(value: Q): { coefficient: Q; radicand: bigint } {
  need(value.n >= 0n, 'Cannot take the square root of a negative number here');
  // √(n/d) = √(n·d)/d
  const [outside, inside] = squareFree(value.n * value.d);
  return { coefficient: q(outside, value.d), radicand: inside };
}

/** n = outside² × inside with inside as small as trial division finds. */
function squareFree(n: bigint): [bigint, bigint] {
  let outside = 1n;
  let inside = n;
  for (let p = 2n; p <= 100_000n && p * p <= inside; p += p === 2n ? 1n : 2n) {
    while (inside % (p * p) === 0n) { inside /= p * p; outside *= p; }
  }
  const root = bigSqrt(inside);
  if (root * root === inside) return [outside * root, 1n];
  return [outside, inside];
}

/** "3", "2√5", "√5/2", "(3/2)√7" */
export function surdText(coefficient: Q, radicand: bigint): string {
  if (radicand === 1n || coefficient.n === 0n) return qText(coefficient);
  const root = `√${radicand}`;
  const sign = coefficient.n < 0n ? '-' : '';
  const c = qAbs(coefficient);
  if (c.d === 1n) return `${sign}${c.n === 1n ? '' : c.n}${root}`;
  return `${sign}${c.n === 1n ? '' : c.n}${root}/${c.d}`;
}

/** A surd's decimal value to 12 significant digits. */
export const surdNumber = (coefficient: Q, radicand: bigint): number =>
  Number(((Number(coefficient.n) / Number(coefficient.d)) * Math.sqrt(Number(radicand))).toPrecision(12)) + 0;

/** Exact √ text of a non-negative fraction, with its decimal. */
export function sqrtExact(value: Q): { text: string; value: number; rational: boolean } {
  const { coefficient, radicand } = surd(value);
  return { text: surdText(coefficient, radicand), value: surdNumber(coefficient, radicand), rational: radicand === 1n };
}

export { qText, qAbs, ZERO, ONE };
