import { ANGLE_LABELS } from '../../value-labels.ts';
import { ToolError, type Engine } from '../../registry.ts';

// A recursive-descent evaluator for arithmetic expressions.
//
//   expr    := term (('+' | '-') term)*
//   term    := unary (('*' | '/') unary)*
//   unary   := ('-' | '+') unary | power
//   power   := postfix ('^' unary)?          right-associative; -2^2 = -4
//   postfix := primary '!'*
//   primary := number | constant | name '(' expr (',' expr)* ')' | '(' expr ')' | '|' expr '|'

type Token = { kind: 'num'; value: number; at: number } | { kind: 'id' | 'op'; text: string; at: number };

const MAX_LENGTH = 2000;
const MAX_DEPTH = 200;

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const pattern = /\s+|(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)|([A-Za-z_][A-Za-z0-9_]*)|(\*\*|[-+*/^(),!×÷−·|])|(.)/gy;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) {
    const at = match.index;
    if (match[1] !== undefined) {
      const value = Number(match[1]);
      if (!Number.isFinite(value)) throw new ToolError(`The number ${match[1].slice(0, 30)} at position ${at + 1} is too large; numbers go up to about 1.8e308`);
      tokens.push({ kind: 'num', value, at });
    } else if (match[2] !== undefined) tokens.push({ kind: 'id', text: match[2].toLowerCase(), at });
    else if (match[3] !== undefined) {
      const text = ({ '**': '^', '×': '*', '·': '*', '÷': '/', '−': '-' } as Record<string, string>)[match[3]] ?? match[3];
      tokens.push({ kind: 'op', text, at });
    } else if (match[4] !== undefined) {
      const hint = match[4] === '%' ? '; "%" is ambiguous, write mod(a, b) for a remainder or divide by 100 for a percentage' : '';
      throw new ToolError(`Unexpected character "${match[4]}" at position ${at + 1}${hint}`);
    }
  }
  return tokens;
}

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
  tau: 2 * Math.PI,
  phi: (1 + Math.sqrt(5)) / 2,
};

type Fn = { min: number; max: number; call: (...args: number[]) => number };

function factorial(n: number): number {
  if (!Number.isInteger(n) || n < 0) throw new ToolError(`Factorial needs a whole number that is 0 or greater (got ${n})`);
  if (n > 170) throw new ToolError('Factorials above 170! overflow floating point; use factorial-calculator for exact values');
  let result = 1;
  for (let i = 2; i <= n; i++) result *= i;
  return result;
}

function functions(degrees: boolean): Record<string, Fn> {
  const toRad = (x: number) => (degrees ? (x * Math.PI) / 180 : x);
  const fromRad = (x: number) => (degrees ? (x * 180) / Math.PI : x);
  // In degree mode, multiples of 90 give exact results.
  const quarter = (x: number, table: readonly number[]): number | undefined => {
    if (!degrees) return undefined;
    const r = ((x % 360) + 360) % 360;
    return r % 90 === 0 ? table[r / 90] : undefined;
  };
  const fn = (min: number, max: number, call: (...args: number[]) => number): Fn => ({ min, max, call });
  // The logarithm of 0 is minus infinity: say so, instead of "overflows".
  const logOf = (name: string, x: number, call: (x: number) => number): number => {
    if (x === 0) throw new ToolError(`${name}(0) is undefined (minus infinity); use a number greater than 0`);
    return call(x);
  };
  return {
    sin: fn(1, 1, (x) => quarter(x, [0, 1, 0, -1]) ?? Math.sin(toRad(x))),
    cos: fn(1, 1, (x) => quarter(x, [1, 0, -1, 0]) ?? Math.cos(toRad(x))),
    tan: fn(1, 1, (x) => {
      const exact = quarter(x, [0, NaN, 0, NaN]);
      if (exact !== undefined && Number.isNaN(exact)) throw new ToolError(`tan(${x}) is undefined in degrees`);
      return exact ?? Math.tan(toRad(x));
    }),
    asin: fn(1, 1, (x) => fromRad(Math.asin(x))),
    acos: fn(1, 1, (x) => fromRad(Math.acos(x))),
    atan: fn(1, 1, (x) => fromRad(Math.atan(x))),
    atan2: fn(2, 2, (y, x) => fromRad(Math.atan2(y!, x!))),
    sinh: fn(1, 1, Math.sinh),
    cosh: fn(1, 1, Math.cosh),
    tanh: fn(1, 1, Math.tanh),
    sqrt: fn(1, 1, Math.sqrt),
    cbrt: fn(1, 1, Math.cbrt),
    root: fn(2, 2, (x, n) => (x! < 0 && Number.isInteger(n) && Math.abs(n! % 2) === 1 ? -Math.pow(-x!, 1 / n!) : Math.pow(x!, 1 / n!))),
    pow: fn(2, 2, Math.pow),
    exp: fn(1, 1, Math.exp),
    ln: fn(1, 1, (x) => logOf('ln', x!, Math.log)),
    log: fn(1, 2, (x, base) => {
      if (base !== undefined && (base <= 0 || base === 1)) throw new ToolError(`log(x, ${base}): the base must be greater than 0 and not 1`);
      return logOf('log', x!, (v) => (base === undefined || base === 10 ? Math.log10(v) : base === 2 ? Math.log2(v) : Math.log(v) / Math.log(base)));
    }),
    log10: fn(1, 1, (x) => logOf('log10', x!, Math.log10)),
    log2: fn(1, 1, (x) => logOf('log2', x!, Math.log2)),
    abs: fn(1, 1, Math.abs),
    sign: fn(1, 1, Math.sign),
    floor: fn(1, 1, Math.floor),
    ceil: fn(1, 1, Math.ceil),
    trunc: fn(1, 1, Math.trunc),
    round: fn(1, 1, (x) => Math.sign(x!) * Math.round(Math.abs(x!))),
    min: fn(1, Infinity, Math.min),
    max: fn(1, Infinity, Math.max),
    hypot: fn(1, Infinity, Math.hypot),
    mod: fn(2, 2, (a, b) => {
      if (b === 0) throw new ToolError('mod(a, b) needs a non-zero b');
      return a! % b!;
    }),
    fact: fn(1, 1, factorial),
    deg: fn(1, 1, (x) => (x! * 180) / Math.PI),
    rad: fn(1, 1, (x) => (x! * Math.PI) / 180),
  };
}

/** How a compiled expression behaves. */
export interface CompileOptions {
  /** Trigonometric functions take and return degrees. */
  degrees?: boolean;
  /** Names of variables the expression may use, such as ["x"]. They take precedence over constants. */
  variables?: readonly string[];
  /** Allow multiplication without "*" before a name or a bracket: 2x, 3(x + 1), 2 sin(x), (x + 1)(x - 1). */
  implicit?: boolean;
  /**
   * Strict (the default) throws on division by zero and other domain errors with their position;
   * lenient returns NaN instead, which suits plotting, where such points are simply gaps.
   */
  lenient?: boolean;
}

type Node = (scope: Record<string, number>) => number;

/** Parse an expression once and return a function that evaluates it for given variable values. */
export function compile(source: string, options: CompileOptions = {}): (scope?: Record<string, number>) => number {
  if (source.length > MAX_LENGTH) throw new ToolError(`Expression is too long (limit ${MAX_LENGTH} characters)`);
  const tokens = tokenize(source);
  if (tokens.length === 0) throw new ToolError('Expression is empty; give something like "2 * (3 + 4)"');
  const fns = functions(options.degrees ?? false);
  const variables = new Set((options.variables ?? []).map((name) => name.toLowerCase()));
  const lenient = options.lenient ?? false;
  /** A domain error: thrown in strict mode, NaN in lenient mode. */
  const fail = (message: string): number => {
    if (lenient) return NaN;
    throw new ToolError(message);
  };
  const guard = (call: () => number): number => {
    if (!lenient) return call();
    try { return call(); } catch (error) { if (error instanceof ToolError) return NaN; throw error; }
  };
  let index = 0;
  let depth = 0;
  let bars = 0; // |...| pairs open at this point; inside one, a "|" closes it rather than starting a factor

  const peek = (): Token | undefined => tokens[index];
  const isOp = (text: string): boolean => {
    const token = tokens[index];
    return token !== undefined && token.kind === 'op' && token.text === text;
  };
  const where = (token: Token | undefined): string => (token ? `at position ${token.at + 1}` : 'at the end of the expression');
  const describe = (token: Token | undefined): string => (token ? `"${token.kind === 'num' ? token.value : token.text}"` : 'end of expression');
  const expect = (text: string): void => {
    if (!isOp(text)) throw new ToolError(`Expected "${text}" ${where(peek())}, found ${describe(peek())}`);
    index++;
  };
  const nest = (): void => {
    if (++depth > MAX_DEPTH) throw new ToolError('Expression is nested too deeply');
  };
  /** True when the next token can start a factor written straight after another (2x, 2(x), x(x + 1)); a bare number cannot. */
  const startsFactor = (): boolean => {
    const token = peek();
    return token !== undefined && (token.kind === 'id' || (token.kind === 'op' && (token.text === '(' || (token.text === '|' && bars === 0))));
  };

  function expr(): Node {
    nest();
    let left = term();
    for (;;) {
      if (isOp('+')) { index++; const a = left, b = term(); left = (s) => a(s) + b(s); }
      else if (isOp('-')) { index++; const a = left, b = term(); left = (s) => a(s) - b(s); }
      else break;
    }
    depth--;
    return left;
  }

  function term(): Node {
    let left = unary();
    for (;;) {
      if (isOp('*')) { index++; const a = left, b = unary(); left = (s) => a(s) * b(s); }
      else if (isOp('/')) {
        const at = peek();
        index++;
        const a = left, b = unary();
        left = (s) => {
          const right = b(s);
          return right === 0 ? fail(`Division by zero ${where(at)}`) : a(s) / right;
        };
      } else if (options.implicit && startsFactor()) {
        const a = left, b = power();
        left = (s) => a(s) * b(s);
      } else break;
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
      return negate ? (s) => -inner(s) : inner;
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
    return (s) => Math.pow(base(s), exponent(s));
  }

  function postfix(): Node {
    let value = primary();
    while (isOp('!')) {
      index++;
      const inner = value;
      value = (s) => guard(() => factorial(inner(s)));
    }
    return value;
  }

  function primary(): Node {
    const token = peek();
    if (token === undefined) throw new ToolError('Expression ends where a number was expected');
    if (token.kind === 'num') { index++; const value = token.value; return () => value; }
    if (token.kind === 'id') {
      index++;
      if (isOp('(') && !variables.has(token.text)) {
        // Own names only: "constructor(" or "toString(" must not find what every object inherits.
        const fn = Object.hasOwn(fns, token.text) ? fns[token.text] : undefined;
        if (!fn) throw new ToolError(`Unknown function "${token.text}" ${where(token)}; available: ${Object.keys(fns).join(', ')}`);
        index++;
        const args: Node[] = [];
        if (!isOp(')')) {
          args.push(expr());
          while (isOp(',')) { index++; args.push(expr()); }
        }
        expect(')');
        if (args.length < fn.min || args.length > fn.max) {
          const wanted = fn.min === fn.max ? `${fn.min}` : fn.max === Infinity ? `at least ${fn.min}` : `${fn.min} to ${fn.max}`;
          throw new ToolError(`${token.text}() takes ${wanted} argument(s), got ${args.length}`);
        }
        return (s) => guard(() => fn.call(...args.map((arg) => arg(s))));
      }
      if (variables.has(token.text)) {
        const name = token.text;
        return (s) => s[name] ?? NaN;
      }
      const constant = Object.hasOwn(CONSTANTS, token.text) ? CONSTANTS[token.text] : undefined;
      if (constant === undefined) {
        const hint = Object.hasOwn(fns, token.text) ? `"${token.text}" is a function; call it with parentheses` : `available constants: ${Object.keys(CONSTANTS).join(', ')}`;
        throw new ToolError(`Unknown name "${token.text}" ${where(token)}; ${hint}`);
      }
      return () => constant;
    }
    if (token.text === '(') {
      index++;
      const inner = expr();
      expect(')');
      return inner;
    }
    if (token.text === '|') {
      // |x| is the absolute value, as abs(x).
      index++;
      bars++;
      const inner = expr();
      bars--;
      if (!isOp('|')) throw new ToolError(`The absolute value bar ${where(token)} is not closed; write |x| or abs(x)`);
      index++;
      return (s) => Math.abs(inner(s));
    }
    throw new ToolError(`Unexpected ${describe(token)} ${where(token)}`);
  }

  const root = expr();
  const rest = peek();
  if (rest !== undefined) {
    const implicit = rest.kind !== 'op' || rest.text === '(';
    throw new ToolError(`Unexpected ${describe(rest)} ${where(rest)}${implicit ? '; write multiplication explicitly with *' : ''}`);
  }
  // Keys of the scope are matched in lower case, as names in the expression are.
  return (scope = {}) => root(Object.fromEntries(Object.entries(scope).map(([key, value]) => [key.toLowerCase(), value])));
}

export function evaluate(source: string, degrees = false): number {
  const result = compile(source, { degrees })();
  if (Number.isNaN(result)) throw new ToolError('The result is not a real number (for example the square root or logarithm of a negative number)');
  if (!Number.isFinite(result)) throw new ToolError('The result overflows floating point');
  return result;
}

export const expression: Engine = {
  id: 'calc-expression',
  params: {
    input: { type: 'text', description: 'The expression, for example "2 * (3 + 4)^2 - sqrt(16)", or "sin(30) + log(100)" with the angle unit set to deg.', required: true },
    angle: { type: 'enum', values: ['rad', 'deg'], default: 'rad', description: 'Unit for trigonometric functions and their inverses.', valueLabels: ANGLE_LABELS },
  },
  run({ input, angle }) {
    const result = Number(evaluate(input, angle === 'deg').toPrecision(15)) + 0;
    return { text: String(result), data: { result } };
  },
};
