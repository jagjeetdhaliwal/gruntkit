// Evaluates a formula exactly as a page writes it, for the tests that hold the formulas to the tools
// (test/formulas.test.ts, test/conversions.test.ts). It reads what Formula in src/registry.ts allows and nothing
// else: + − × ÷ ^ and brackets, ² and ³, n! for a factorial, |x| for a size, √( ), the named functions below, π, and letters
// that stand for a number or a list of numbers. Multiplication is always written, but for a number straight before π (2π, 50π/9).
// A sum, product or power of a list and a number is worked out for each item of the list; Σ( ) adds a list up.

export type Value = number | number[];

type Token = { kind: 'number'; value: number } | { kind: 'name'; name: string } | { kind: 'op'; op: string };

/** A letter a formula uses: a word, a Greek letter, a letter with a bar or a subscript, a unit sign such as °C. */
const NAME = /^[\p{L}°][\p{L}\p{M}\p{Nd}\u2080-\u2089_′]*/u;
const NUMBER = /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/;
const SAME: Record<string, string> = { '-': '−', '*': '×', '·': '×', '/': '÷' };

function tokens(text: string): Token[] {
  const out: Token[] = [];
  let rest = text;
  while (rest.length) {
    const space = /^\s+/.exec(rest);
    if (space) { rest = rest.slice(space[0].length); continue; }
    const number = NUMBER.exec(rest);
    if (number) {
      out.push({ kind: 'number', value: Number(number[0]) });
      rest = rest.slice(number[0].length);
      if (rest.startsWith('π')) out.push({ kind: 'op', op: '×' });
      continue;
    }
    if (rest.startsWith('√') || rest.startsWith('Σ')) { out.push({ kind: 'name', name: rest[0]! }); rest = rest.slice(1); continue; }
    const name = NAME.exec(rest);
    if (name) { out.push({ kind: 'name', name: name[0].normalize('NFC') }); rest = rest.slice(name[0].length); continue; }
    const op = rest[0]!;
    if (!'+−-×*·÷/^(),²³|!'.includes(op)) throw new Error(`a formula cannot hold "${op}" (in "${text}")`);
    out.push({ kind: 'op', op: SAME[op] ?? op });
    rest = rest.slice(1);
  }
  return out;
}

const each = (a: Value, b: Value, f: (x: number, y: number) => number): Value => {
  if (typeof a === 'number' && typeof b === 'number') return f(a, b);
  if (typeof a === 'number') return (b as number[]).map((y) => f(a, y));
  if (typeof b === 'number') return a.map((x) => f(x, b));
  if (a.length !== b.length) throw new Error('two lists of different lengths in one formula');
  return a.map((x, i) => f(x, b[i]!));
};
const one = (value: Value, f: (x: number) => number): Value => (typeof value === 'number' ? f(value) : value.map(f));
const flat = (values: Value[]): number[] => values.flatMap((value) => value);
const single = (values: Value[], name: string): Value => {
  if (values.length !== 1) throw new Error(`${name}( ) takes one value`);
  return values[0]!;
};

/** n!: the whole numbers from 1 to n multiplied together, for a whole n of 0 or more. */
const factorial = (n: number): number => {
  if (!Number.isInteger(n) || n < 0) throw new Error(`${n}! is not defined: a factorial is of a whole number, 0 or more`);
  let product = 1;
  for (let k = 2; k <= n; k += 1) product *= k;
  return product;
};

/**
 * A formula means exact numbers, and a double can be a hair off a whole one: 0.3 ÷ 0.1 is 2.9999999999999996, and
 * 5 × 4 × 1.1 ÷ 2.2 is 10.000000000000002. floor( ), ceil( ) and trunc( ) take a value within a million-millionth
 * of a whole number as that number, as the tools do when they count whole tiles or boxes.
 */
const whole = (x: number): number => (Math.abs(x - Math.round(x)) <= 1e-12 * Math.max(1, Math.abs(x)) ? Math.round(x) : x);
const floor = (x: number): number => Math.floor(whole(x));
const ceil = (x: number): number => Math.ceil(whole(x));

const FUNCTIONS: Record<string, (values: Value[]) => Value> = {
  '√': (v) => one(single(v, '√'), Math.sqrt),
  'Σ': (v) => flat(v).reduce((sum, x) => sum + x, 0),
  count: (v) => flat(v).length,
  min: (v) => Math.min(...flat(v)),
  max: (v) => Math.max(...flat(v)),
  abs: (v) => one(single(v, 'abs'), Math.abs),
  ln: (v) => one(single(v, 'ln'), Math.log),
  log10: (v) => one(single(v, 'log10'), Math.log10),
  exp: (v) => one(single(v, 'exp'), Math.exp),
  sin: (v) => one(single(v, 'sin'), Math.sin),
  cos: (v) => one(single(v, 'cos'), Math.cos),
  tan: (v) => one(single(v, 'tan'), Math.tan),
  asin: (v) => one(single(v, 'asin'), Math.asin),
  acos: (v) => one(single(v, 'acos'), Math.acos),
  atan: (v) => one(single(v, 'atan'), Math.atan),
  floor: (v) => one(single(v, 'floor'), floor),
  ceil: (v) => one(single(v, 'ceil'), ceil),
  trunc: (v) => one(single(v, 'trunc'), (x) => (x < 0 ? ceil(x) : floor(x))),
  round: (v) => one(single(v, 'round'), Math.round),
};
const CONSTANTS: Record<string, number> = { π: Math.PI };

/** The letters an expression uses, other than the functions and π. */
export function lettersOf(expression: string): string[] {
  const list = tokens(expression);
  return [...new Set(list.flatMap((token, i) => (token.kind === 'name' && !(token.name in CONSTANTS) && !(token.name in FUNCTIONS && list[i + 1]?.kind === 'op' && (list[i + 1] as { op: string }).op === '(') ? [token.name] : [])))];
}

/** The value of an expression, given what its letters stand for. A letter with no value is an error. */
export function evaluate(expression: string, values: Record<string, Value> = {}): Value {
  const list = tokens(expression);
  let at = 0;
  const peek = (op: string) => { const token = list[at]; return token?.kind === 'op' && token.op === op; };
  const take = (op: string) => { if (!peek(op)) throw new Error(`expected "${op}" in "${expression}"`); at += 1; };

  const sum = (): Value => {
    let left = product();
    while (peek('+') || peek('−')) {
      const minus = peek('−');
      at += 1;
      const right = product();
      left = each(left, right, (x, y) => (minus ? x - y : x + y));
    }
    return left;
  };
  const product = (): Value => {
    let left = signed();
    while (peek('×') || peek('÷')) {
      const divide = peek('÷');
      at += 1;
      const right = signed();
      left = each(left, right, (x, y) => (divide ? x / y : x * y));
    }
    return left;
  };
  // −x^2 is −(x^2), and a power may itself be signed: (1 + r)^−n.
  const signed = (): Value => {
    if (peek('−')) { at += 1; return one(signed(), (x) => -x); }
    if (peek('+')) { at += 1; return signed(); }
    return power();
  };
  const power = (): Value => {
    let base = atom();
    for (;;) {
      if (peek('²')) { at += 1; base = one(base, (x) => x * x); }
      else if (peek('³')) { at += 1; base = one(base, (x) => x * x * x); }
      else if (peek('!')) { at += 1; base = one(base, factorial); }
      else break;
    }
    if (peek('^')) { at += 1; return each(base, signed(), (x, y) => x ** y); }
    return base;
  };
  const atom = (): Value => {
    const token = list[at];
    if (!token) throw new Error(`"${expression}" stops short`);
    at += 1;
    if (token.kind === 'number') return token.value;
    if (token.kind === 'op') {
      // |x| is the size of x, its sign dropped.
      if (token.op === '|') {
        const inner = sum();
        take('|');
        return one(inner, Math.abs);
      }
      if (token.op !== '(') throw new Error(`"${token.op}" is out of place in "${expression}"`);
      const inner = sum();
      take(')');
      return inner;
    }
    if (token.name in FUNCTIONS && peek('(')) {
      at += 1;
      const given: Value[] = [sum()];
      while (peek(',')) { at += 1; given.push(sum()); }
      take(')');
      return FUNCTIONS[token.name]!(given);
    }
    if (token.name in CONSTANTS) return CONSTANTS[token.name]!;
    if (!(token.name in values)) throw new UnknownLetter(token.name, expression);
    return values[token.name]!;
  };
  const value = sum();
  if (at !== list.length) throw new Error(`"${expression}" has something left over after its end`);
  return value;
}

export class UnknownLetter extends Error {
  letter: string;
  constructor(letter: string, expression: string) {
    super(`"${letter}" has no value in "${expression}"`);
    this.letter = letter;
  }
}

/** A formula line in its two halves: the letter worked out, and how. */
export function halves(line: string): { letter: string; expression: string } {
  const at = line.indexOf(' = ');
  if (at < 0) throw new Error(`a formula line reads "letter = expression": "${line}"`);
  const letter = line.slice(0, at).trim().normalize('NFC');
  if (NAME.exec(letter)?.[0] !== line.slice(0, at).trim()) throw new Error(`the left of "${line}" is not one letter or word`);
  return { letter, expression: line.slice(at + 3) };
}

/**
 * Works out every line of a formula from the values of its inputs, in whatever order the lines need (the answer
 * is written first and the letters it uses after it). Returns every letter's value.
 */
export function work(lines: string[], inputs: Record<string, Value>): Record<string, Value> {
  const values: Record<string, Value> = Object.fromEntries(Object.entries(inputs).map(([letter, value]) => [letter.normalize('NFC'), value]));
  let left = lines.map(halves);
  for (const { letter } of left) if (letter in values) throw new Error(`"${letter}" is both an input and worked out by a line`);
  while (left.length) {
    const later: typeof left = [];
    for (const line of left) {
      try {
        values[line.letter] = evaluate(line.expression, values);
      } catch (error) {
        // A letter another line works out: come back to this line once that one is done.
        if (error instanceof UnknownLetter && left.some((other) => other.letter === error.letter)) later.push(line);
        else throw error;
      }
    }
    if (later.length === left.length) throw new Error(`these lines go round in a circle: ${later.map((line) => line.letter).join(', ')}`);
    left = later;
  }
  return values;
}
