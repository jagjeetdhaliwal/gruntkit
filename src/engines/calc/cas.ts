// Symbolic maths: derivatives, integrals, limits and simplifying. The algebra is done by
// nerdamer (Apache-2.0, pure JavaScript), loaded on first use. A computer algebra system
// can be wrong or can give up, so every answer here is checked numerically before it is
// shown: a derivative against finite differences, an antiderivative by differentiating it
// back, a limit against values close to the point, a definite integral against adaptive
// Gauss-Kronrod quadrature, and a rewrite against the original at sample points. When the
// check fails, or nerdamer finds nothing, the tool says so instead of guessing.
import { loadFailureMessage } from '../../load-failure.ts';
import { ToolError, type Args, type Engine, type Param, type ToolResult } from '../../registry.ts';
import { readSuperscripts } from './exact-expr.ts';

interface Expr {
  toString(): string;
  toTeX(): string;
  buildFunction(args?: string[]): (...args: number[]) => number;
  variables(): string[];
  hasDecimal(): boolean;
}
type Nerdamer = ((input: string, subs?: Record<string, string>) => Expr) & { version(): string; errors?: Record<string, unknown> };

/**
 * Why nerdamer stopped, as one of a few kinds. Its own message is never shown: it is the library's wording, and
 * what it names is often a step of its own working, not what was typed. A plain TypeError or RangeError from
 * inside it (it has those too) is 'other'.
 */
type Stop = 'zero-division' | 'zero-power' | 'undefined' | 'too-large' | 'syntax' | 'other';
function stopOf(N: Nerdamer | undefined, error: unknown): Stop {
  const is = (...names: string[]) => names.some((name) => { const kind = N?.errors?.[name]; return typeof kind === 'function' && error instanceof kind; });
  if (is('DivisionByZeroError')) return 'zero-division';
  if (is('ZeroToZeroPowerError')) return 'zero-power';
  // The factorial of a negative whole number is a RangeError; its text is read only to tell which kind this is.
  if (is('UndefinedError', 'OutOfFunctionDomainError', 'NaNError') || (error instanceof RangeError && /undefined/i.test(error.message))) return 'undefined';
  if (is('ParserError', 'ParserSyntaxError', 'UnexpectedTokenError', 'UnexpectedInputError', 'OperatorError', 'PreprocessorError')) return 'syntax';
  // A factorial or power past what it will compute: its own limit, or the platform's for whole numbers and call depth.
  // (Firefox's error for a call stack that ran out is an InternalError, "too much recursion", not a RangeError.)
  if (error instanceof RangeError || (error instanceof Error && /exceeds the limit|exceeded|too much recursion|too (?:large|big)/i.test(error.message))) return 'too-large';
  return 'other';
}
const NO_VALUE = 'a function in it is used where it has no value, as tan is at pi/2 or a factorial at -1';
const WHY_UNDEFINED: Record<'zero-division' | 'zero-power' | 'undefined', string> = { 'zero-division': 'it divides by zero', 'zero-power': 'it raises 0 to the power 0', undefined: NO_VALUE };
const TOO_LARGE = 'a number in it is too large or too long to work with (such as the factorial of a number over 25000, or a power with thousands of digits), or it nests too deeply';

// Names nerdamer reads as a function or operator of its own when a value follows ("mod 2", "not x", "x in y"),
// found by asking it, once for each name.
const ownWords = new Map<string, boolean>();
function isOwnWord(N: Nerdamer, name: string, before: boolean): boolean {
  const key = `${name} ${before}`;
  let own = ownWords.get(key);
  if (own === undefined) {
    try {
      const read = N(before ? `${name} zq` : name).toString();
      own = before ? read !== `${name}*zq` && read !== `zq*${name}` : false;
    } catch {
      own = true;
    }
    ownWords.set(key, own);
  }
  return own;
}

/**
 * The same expression with each decimal written as the exact fraction it is: 0.5 as (1/2), 2.50 as (5/2),
 * 1.5e-3 as (3/2000). Nothing about its meaning changes. It is what guarded() gives nerdamer when it stops on
 * a bug of its own: a power that comes to 0 over a base written with a decimal point (0.5^0, (x+0.5)^(1-1))
 * throws a TypeError inside it, where the same power over a fraction is 1. A power that has no value stays
 * refused: 0.0^0 is 0^0 here, which nerdamer rightly calls undefined.
 */
export function exactDecimals(text: string): string {
  return text.replace(/(?<![\w.])(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?(?![\w.])/g, (whole, int: string, frac: string | undefined, exp: string | undefined) => {
    if ((!int && !frac) || (frac === undefined && exp === undefined)) return whole; // not a number, or a whole number as written
    const shift = (frac?.length ?? 0) - Number(exp ?? 0);
    if (Math.abs(shift) > 400) return whole;
    let top = BigInt(`${int}${frac ?? ''}` || '0');
    let bottom = 1n;
    if (shift > 0) bottom = 10n ** BigInt(shift); else top *= 10n ** BigInt(-shift);
    let [a, b] = [top, bottom];
    while (b) [a, b] = [b, a % b];
    if (a > 1n) { top /= a; bottom /= a; }
    return bottom === 1n ? `${top}` : `(${top}/${bottom})`;
  });
}

/**
 * Parse what the caller typed, after normalise() has passed it. What nerdamer refuses, and what it would read as
 * something else, becomes a ToolError in this tool's own words naming the input: a name it keeps for itself,
 * a value that is undefined ("1/0"), or a list where one expression is wanted.
 */
function parse(N: Nerdamer, text: string, what: string, subs?: Record<string, string>): Expr {
  for (const match of text.matchAll(/([A-Za-z_]\w*)(?=(\s+[A-Za-z_])?)/g)) {
    const name = match[1]!;
    if (name.length === 1 || FUNCTIONS.has(name) || CONSTANTS.has(name)) continue;
    if (isOwnWord(N, name, false)) throw new ToolError(`"${name}" cannot be a name in the ${what}: the algebra engine reads it as an operator; use another name`);
    if (match[2] && isOwnWord(N, name, true)) throw new ToolError(`"${name}" cannot stand before a value in the ${what}: the algebra engine reads it as a function or operator of its own; write ${name}*... to multiply, or use another name`);
  }
  const attempt = (source: string): Expr | Stop => {
    try {
      return N(source, subs);
    } catch (error) {
      return stopOf(N, error);
    }
  };
  const read = attempt(text);
  if (typeof read === 'string') {
    if (read === 'syntax') {
      // syntaxProblem() found nothing, so what is left is most often one of nerdamer's own words used as a name.
      const word = text.match(/[A-Za-z_]\w+/g)?.find((name) => !FUNCTIONS.has(name) && !CONSTANTS.has(name) && isOwnWord(N, name, true));
      if (word) throw new ToolError(`"${word}" cannot be a name in the ${what}: the algebra engine reads it as a function or operator of its own; use another name`);
      throw new ToolError(`The ${what} is not a well-formed expression; check its operators and brackets`);
    }
    if (read === 'too-large') throw new ToolError(`The ${what} cannot be worked with: ${TOO_LARGE}`);
    if (read === 'other') throw new ToolError(`The algebra engine could not work with the ${what} as it is written; writing it another way may help`);
    throw new ToolError(`The ${what} is undefined: ${WHY_UNDEFINED[read]}`);
  }
  const type = (read as { dataType?: unknown }).dataType;
  if (type !== undefined && type !== 'EXP') throw new ToolError(`The ${what} reads as a list of values, not one expression; check for two values with only a space or a stray point between them`);
  return read;
}

/**
 * nerdamer, asked again in exact fractions whenever it stops on something of its own over an expression that
 * has decimals in it (see exactDecimals). Every question the engines put to it goes through here: what was
 * typed, and its own answers handed back to it to differentiate, take a limit of or evaluate at a point, where
 * the same bug turned "the derivative of 0.5^x at 0" into a false "not defined there".
 */
function guarded(raw: Nerdamer): Nerdamer {
  const ask = (input: string, subs?: Record<string, string>): Expr => {
    try {
      return raw(input, subs);
    } catch (error) {
      if (stopOf(raw, error) !== 'other') throw error;
      const exact = exactDecimals(input);
      const exactSubs = subs && Object.fromEntries(Object.entries(subs).map(([name, value]) => [name, exactDecimals(value)]));
      if (exact === input && (!subs || Object.keys(subs).every((name) => exactSubs![name] === subs[name]))) throw error;
      return raw(exact, exactSubs);
    }
  };
  return Object.assign(ask, { version: () => raw.version(), errors: raw.errors });
}

let loading: Promise<Nerdamer> | undefined;
let source: () => Promise<unknown> = () => import('nerdamer');
/** Where nerdamer comes from: in Node it may be a copy downloaded on first use (see node/on-demand.ts). */
export function useNerdamer(load: () => Promise<unknown>): void {
  source = load;
  loading = undefined;
}
// The loaded engine, for the printer below, which has only an expression in hand.
let loaded: Nerdamer | undefined;
function cas(): Promise<Nerdamer> {
  loading ??= source().then((mod) => (loaded = guarded(((mod as { default?: unknown }).default ?? mod) as Nerdamer))).catch((error: unknown) => {
    loading = undefined;
    // A ToolError is already in this site's words (the Node side says why a download failed); anything else is
    // the platform's own wording for a module that did not arrive.
    throw error instanceof ToolError ? error : new ToolError(loadFailureMessage('the algebra engine (nerdamer)', { kind: 'code' }));
  });
  return loading;
}

// ----- input -----

const FUNCTIONS = new Set([
  'sin', 'cos', 'tan', 'sec', 'csc', 'cot', 'asin', 'acos', 'atan', 'asec', 'acsc', 'acot',
  'sinh', 'cosh', 'tanh', 'sech', 'csch', 'coth', 'asinh', 'acosh', 'atanh',
  'log', 'log10', 'exp', 'sqrt', 'cbrt', 'abs',
]);
const RENAMED: Record<string, string> = { ln: 'log', arcsin: 'asin', arccos: 'acos', arctan: 'atan', arsinh: 'asinh', arcosh: 'acosh', artanh: 'atanh' };
const CONSTANTS = new Set(['e', 'pi']);

// Every name a function can be typed by, longest first, so that "sinhx" is sinh of x and not sin of hx.
const TYPED_FUNCTIONS = [...FUNCTIONS, ...Object.keys(RENAMED)].sort((a, b) => b.length - a.length);
// English words that are a function's name and one more letter. Each is taken as a name, as typed.
const WORDS = new Set(['sine', 'sing', 'sink', 'sins', 'cost', 'cosy', 'cots', 'cote', 'tang', 'tank', 'tans', 'sect', 'secs', 'logo', 'logs', 'expo']);

/**
 * What a name was most likely meant as when it is a function's name run together with what the function
 * applies to: "sinx" is sin(x), "cos2t" is cos(2t), "xlnx" is x*ln(x). nerdamer reads each as one variable of
 * that name, so d/dx of sinx comes back 0: a wrong answer to what was meant. Returns the bracketed form to
 * offer, or undefined for a name that is taken as a name.
 *
 * Where the line is. After the function's name there must be nothing but digits and then at most one letter,
 * "pi", or the variable in use (sinx, sin2, sin2x, sinpi, sintheta with theta as the variable), and before it
 * nothing, or the variable in use (xsinx). A longer tail makes a name of its own (tangent, login, cosine,
 * sinxy). So does one of the few English words formed this way (sink, cost, logs: WORDS above), unless its last
 * letter is the variable in use: with t as the variable, cost is cos(t). The one constant with a name, pi,
 * is caught only when the variable in use comes straight after it (pix is pi*x when x is the variable).
 */
export function runTogether(name: string, variable?: string): string | undefined {
  if (FUNCTIONS.has(name) || CONSTANTS.has(name) || Object.hasOwn(RENAMED, name)) return undefined;
  if (variable && name === `pi${variable}`) return `pi*${variable}`;
  const fronts = variable && name.startsWith(variable) && name.length > variable.length ? ['', variable] : [''];
  for (const front of fronts) {
    const rest = name.slice(front.length);
    for (const fn of TYPED_FUNCTIONS) {
      if (!rest.startsWith(fn)) continue;
      const tail = rest.slice(fn.length);
      const digits = /^\d*/.exec(tail)![0];
      const last = tail.slice(digits.length);
      if (!tail || !(last === '' || /^[A-Za-z]$/.test(last) || last === 'pi' || last === variable)) continue;
      if (!front && WORDS.has(name) && last !== variable) continue;
      return `${front ? `${front}*` : ''}${fn}(${tail})`;
    }
  }
  return undefined;
}

/** Turn what people type into nerdamer's syntax, refusing anything outside plain algebra. */
export function normalise(input: string, what = 'expression', variable?: string): string {
  let text = readSuperscripts(String(input).trim())
    .replace(/[π]/g, 'pi').replace(/[×·]/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-')
    .replace(/\*\*/g, '^').replace(/√\s*\(/g, 'sqrt(');
  if (!text) throw new ToolError(`The ${what} is empty`);
  if (text.length > 2000) throw new ToolError(`The ${what} is longer than 2,000 characters`);
  const bad = text.match(/[^0-9A-Za-z_\s+\-*/^().,!]/);
  if (bad) throw new ToolError(`The ${what} contains "${bad[0]}", which is not part of an algebraic expression (use + - * / ^ and brackets)`);
  if (text.includes(',')) throw new ToolError(`The ${what} contains a comma; write decimals with a point and give one expression`);
  // nerdamer keeps symbols in plain objects, so names every object inherits (constructor, toString,
  // __proto__) would find those members instead of a symbol.
  const inherited = text.match(/[A-Za-z_]\w*/g)?.find((name) => name in Object.prototype);
  if (inherited) throw new ToolError(`"${inherited}" cannot be a name in the ${what}; use a short name such as x, y or a`);
  text = text.replace(/[A-Za-z_]\w*/g, (name) => (Object.hasOwn(RENAMED, name) ? RENAMED[name]! : name));
  for (const match of text.matchAll(/([A-Za-z_]\w*)\s*\(/g)) {
    const name = match[1]!;
    if (!FUNCTIONS.has(name) && !CONSTANTS.has(name) && name.length > 1) {
      throw new ToolError(`"${name}" is not a function this tool knows. Use sin, cos, tan, sec, csc, cot, their inverses (asin ...), sinh and the other hyperbolic functions, ln or log (natural), log10, exp, sqrt, cbrt or abs`);
    }
  }
  // 2e+x is 2*e + x. nerdamer takes "2e+" for the start of a number in scientific notation and, finding no
  // digits after the sign, reads 0.2 and drops the sign. With digits there (2e+3) it is a number, as everywhere.
  text = text.replace(/(?<![\w.])(\d+\.?\d*|\.\d+)([eE])(?=[+-](?!\d))/g, '$1*$2');
  const problem = syntaxProblem(text, variable);
  if (problem) throw new ToolError(`The ${what} is not a well-formed expression: ${problem}`);
  return text;
}

type Token = { kind: 'number' | 'name' | 'operator' | 'factorial' | 'open' | 'close'; text: string; at: number };

/**
 * The first thing wrong with the way an expression is written, in plain words, or undefined if nothing is found.
 * `text` holds only what normalise() lets through: digits, letters, _ . + - * / ^ ! ( ) and spaces. nerdamer
 * decides what an expression means; this says why one cannot be read, in this tool's words and before the
 * engine is loaded, and stops three things nerdamer reads as something else: two values with only a space
 * between them, which are a list to it ("x 2" is the pair x, 2); a function's name with nothing to apply
 * to, which is a variable of that name to it ("sin^2(x)" is the variable sin, squared, times x); and a
 * function's name run together with what it applies to, which is one variable to it ("sinx": see
 * runTogether() for where that line is drawn). `variable` is the variable in use, where the tool has one.
 */
export function syntaxProblem(text: string, variable?: string): string | undefined {
  const tokens: Token[] = [];
  const pieces = /\s+|[\d.]+(?:[eE][+-]?\d+)?|[A-Za-z_]\w*|[-+*/^]|[!()]/y;
  for (let at = 0; at < text.length; at = pieces.lastIndex) {
    pieces.lastIndex = at;
    const piece = pieces.exec(text)?.[0];
    if (piece === undefined) return `"${text[at]}" is not part of an algebraic expression`;
    if (/^\s/.test(piece)) continue;
    const kind: Token['kind'] = /^[\d.]/.test(piece) ? 'number' : /^[A-Za-z_]/.test(piece) ? 'name' : piece === '(' ? 'open' : piece === ')' ? 'close' : piece === '!' ? 'factorial' : 'operator';
    if (kind === 'number' && !/^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(piece)) return `"${piece}" is not a number`;
    tokens.push({ kind, text: piece, at });
  }
  const quote = (from: Token, to: Token) => `"${text.slice(from.at, to.at + to.text.length).replace(/\s+/g, ' ')}"`;
  let wanted = true; // whether a value has to come next
  const open: Token[] = [];
  for (const [i, token] of tokens.entries()) {
    const before = tokens[i - 1];
    const after = tokens[i + 1];
    if (token.kind === 'number' || token.kind === 'name' || token.kind === 'open') {
      // One value straight after another multiplies them (2x, x y, 2(x+1)) or is what a function applies to
      // (sqrt 2), except a number after a number or a plain name, which nerdamer takes for the next item of a list.
      const applied = before?.kind === 'name' && FUNCTIONS.has(before.text) && token.at > before.at + before.text.length;
      if (!wanted && token.kind === 'number' && before && (before.kind === 'number' || before.kind === 'name') && !applied) {
        return `${quote(before, token)} has two values with nothing between them; put an operator such as * between them`;
      }
      const meant = token.kind === 'name' ? runTogether(token.text, variable) : undefined;
      if (meant) return `"${token.text}" would be read as a single name, not as ${meant}; write ${meant} if that is what it means, or use a different name`;
      if (token.kind === 'name' && FUNCTIONS.has(token.text) && !(after && (after.kind === 'open' || after.kind === 'number' || after.kind === 'name'))) {
        return `"${token.text}" is a function and needs a value in brackets after it, as in ${token.text}(x)${after?.text === '^' ? `; write a power after the brackets, as in ${token.text}(x)^2` : ''}`;
      }
      if (token.kind === 'open') open.push(token);
      wanted = token.kind === 'open';
    } else if (token.kind === 'close') {
      if (open.length === 0) return 'there is a ")" with no "(" before it';
      if (wanted) return before!.kind === 'open' ? `the brackets ${quote(tokens[i - 2]?.kind === 'name' ? tokens[i - 2]! : before!, token)} have nothing in them` : `"${before!.text}" has no value after it, before the ")"`;
      open.pop();
      wanted = false;
    } else if (token.kind === 'factorial') {
      if (wanted) return '"!" needs a value before it';
    } else {
      // + and - may be signs wherever a value is wanted; * / ^ never.
      if (wanted && token.text !== '+' && token.text !== '-') {
        if (!before) return `it starts with "${token.text}", which needs a value before it`;
        return before.kind === 'open' ? `"${token.text}" straight after "(" has no value before it` : `${quote(before, token)} has two operators with no value between them`;
      }
      wanted = true;
    }
  }
  const last = tokens.at(-1);
  if (wanted && last && last.kind === 'operator') return `it ends with "${last.text}", which needs a value after it`;
  if (open.length > 0) return open.length === 1 ? 'a "(" is never closed' : `${open.length} of its "(" are never closed`;
  return undefined;
}

function variableName(name: string): string {
  const v = String(name).trim();
  if (!/^[A-Za-z]\w*$/.test(v)) throw new ToolError(`The variable must be a name such as x or t, not "${name}"`);
  if (CONSTANTS.has(v) || v === 'i' || FUNCTIONS.has(v)) throw new ToolError(`"${v}" is a constant or function name; choose another variable`);
  if (v in Object.prototype) throw new ToolError(`"${v}" cannot be a variable name; use a short name such as x or t`);
  return v;
}

/** A point to approach or a bound: a number, a constant expression, or ±infinity. */
function point(text: string, what: string): string {
  const t = String(text).trim().toLowerCase().replace(/\s+/g, '');
  if (['inf', 'infinity', '+inf', '+infinity', '∞', '+∞', 'oo'].includes(t)) return 'Infinity';
  if (['-inf', '-infinity', '-∞', '-oo'].includes(t)) return '-Infinity';
  return normalise(text, what);
}

// ----- output -----

// Inverse hyperbolic functions nobody can type here (normalise() knows only asinh, acosh and atanh), and their names in nerdamer's LaTeX.
const STAND_INS: [string, string][] = [['acoth', 'arcoth'], ['asech', 'arsech'], ['acsch', 'arcsch']];

/**
 * nerdamer's LaTeX for an expression. It cannot write a power whose exponent holds atanh of anything with a
 * variable in it (e^atanh(x), 2^(x*atanh(x))): it stops with an error about a numeric range, though it reads,
 * differentiates and prints such a power as text. It writes the same power over the other inverse hyperbolic
 * functions, so the expression is written with one of those standing in for atanh and the name is put back.
 * The stand-in is trusted only if nerdamer reads the swapped text back as the same expression, name for name.
 */
function toTex(e: Expr): string {
  try {
    return e.toTeX();
  } catch (error) {
    const text = e.toString();
    if (!loaded || !/\batanh\(/.test(text)) throw error;
    for (const [name, texName] of STAND_INS) {
      if (text.includes(name)) continue;
      const swapped = loaded(text.replace(/\batanh\(/g, `${name}(`));
      if (swapped.toString().replaceAll(`${name}(`, 'atanh(') !== text) continue;
      return swapped.toTeX().replaceAll(`\\operatorname{${texName}}`, '\\operatorname{artanh}');
    }
    throw error;
  }
}

/** LaTeX with ln for the natural log, and ln|u| rather than ln(|u|). */
const latex = (e: Expr): string => {
  let tex = toTex(e).replace(/\\mathrm\{log\}/g, '\\ln');
  const head = '\\ln\\left(\\left|';
  for (let at = tex.indexOf(head); at >= 0; at = tex.indexOf(head, at + 1)) {
    const end = closing(tex, at + head.length);
    if (end >= 0 && tex.startsWith('\\right|\\right)', end)) tex = `${tex.slice(0, at)}\\ln\\left|${tex.slice(at + head.length, end)}\\right|${tex.slice(end + '\\right|\\right)'.length)}`;
  }
  return tex;
};

/** Where the \right| closing a \left| opened before `from` starts, or -1. */
function closing(tex: string, from: number): number {
  let depth = 1;
  for (let i = from; i < tex.length; i++) {
    if (tex.startsWith('\\left|', i)) depth++;
    else if (tex.startsWith('\\right|', i) && --depth === 0) return i;
  }
  return -1;
}

// Function names in nerdamer's LaTeX, back to the names typed.
const TEX_NAMES: Record<string, string> = {
  ln: 'ln', sin: 'sin', cos: 'cos', tan: 'tan', sec: 'sec', csc: 'csc', cot: 'cot', arcsin: 'asin', arccos: 'acos', arctan: 'atan',
  arcsec: 'asec', arccsc: 'acsc', arccot: 'acot', sinh: 'sinh', cosh: 'cosh', tanh: 'tanh', sech: 'sech', csch: 'csch', coth: 'coth',
  arsinh: 'asinh', arcosh: 'acosh', artanh: 'atanh', pi: 'pi', infty: 'Infinity',
};

/**
 * Plain text read off nerdamer's LaTeX, which writes polynomials in descending powers ((x-3)(x-2),
 * x^3+3x^2+3x+1) where its plain form puts constants first. Throws on anything it does not know.
 */
function texToText(tex: string): string {
  let i = 0;
  const group = (): string => {
    if (tex[i] !== '{') throw new Error('expected {');
    i++;
    const inner = sequence('}');
    i++;
    return inner;
  };
  // A part of a fraction or a power keeps brackets unless it is one number, name or call.
  const atom = (t: string) => /^-?[\w.]+$/.test(t) || /^[a-z]\w*\((?:[^()]|\([^()]*\))*\)$/i.test(t) || /^\((?:[^()]|\([^()]*\))*\)$/.test(t) || /^\|[^|]*\|$/.test(t);
  const bracketed = String.raw`(?:\w+|\((?:[^()]|\([^()]*\))*\))`;
  const power = new RegExp(`^${bracketed}\\^${bracketed}$`);
  const wrap = (t: string) => (atom(t) || power.test(t) ? t : `(${t})`);
  // True when t has a + or - outside brackets and bars, after its first character.
  const sum = (t: string) => {
    let depth = 0;
    let bars = false;
    for (let k = 0; k < t.length; k++) {
      const ch = t[k]!;
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      else if (ch === '|') bars = !bars;
      else if (k > 0 && depth === 0 && !bars && (ch === '+' || ch === '-') && t[k - 1] !== '^') return true;
    }
    return false;
  };
  const sequence = (end: string): string => {
    let out = '';
    while (i < tex.length && !tex.startsWith(end, i)) {
      const c = tex[i]!;
      if (c === ' ') { i++; continue; }
      if (c === '{') { out += group(); continue; }
      if (c === '^') { i++; const exponent = tex[i] === '{' ? group() : tex[i++]!; out += `^${atom(exponent) ? exponent : `(${exponent})`}`; continue; }
      if (c !== '\\') { out += c; i++; continue; }
      const name = /^\\([A-Za-z]+)/.exec(tex.slice(i))?.[1];
      if (!name) throw new Error(`unknown ${tex.slice(i, i + 2)}`);
      i += name.length + 1;
      if (name === 'left') {
        const kind = tex[i++];
        const inner = sequence(kind === '|' ? '\\right|' : '\\right)');
        i += 7;
        out += kind === '|' ? `|${inner}|` : `(${inner})`;
      } else if (name === 'cdot') out += '*';
      else if (name === 'frac') { const top = group(); const bottom = group(); out += `${sum(top) ? `(${top})` : top}/${wrap(bottom)}`; }
      else if (name === 'sqrt') {
        if (tex[i] === '[') { const close = tex.indexOf(']', i); const n = tex.slice(i + 1, close); i = close + 1; out += n === '3' ? `cbrt(${group()})` : `${wrap(group())}^(1/${n})`; }
        else out += `sqrt(${group()})`;
      } else if (name === 'operatorname' || name === 'mathrm') { const inner = group(); out += TEX_NAMES[inner] ?? inner; }
      else if (Object.hasOwn(TEX_NAMES, name)) out += TEX_NAMES[name];
      else throw new Error(`unknown \\${name}`);
    }
    return out;
  };
  const text = sequence('\u0000');
  // Drop * after a number (3x^2, 2(x+1)) and between brackets ((x-3)(x-2)), but not after an exponent (x^2*y).
  return text.replace(/(?<![\w.^])(\d+(?:\.\d+)?)\*(?=[A-Za-z(])/g, '$1').replaceAll(')*(', ')(').replaceAll('|*(', '|(');
}

/** Whether two forms are the same expression: the same to nerdamer, or equal at every sample point where both are real. */
function sameExpression(a: Expr, b: Expr): boolean {
  if (a.toString() === b.toString()) return true;
  const vars = [...new Set([...a.variables(), ...b.variables()])].sort();
  let fa: (...args: number[]) => number;
  let fb: (...args: number[]) => number;
  try {
    [fa, fb] = [a.buildFunction(vars), b.buildFunction(vars)];
  } catch {
    return false;
  }
  let agreed = 0;
  for (const [k, x] of SAMPLES.entries()) {
    const point = vars.map((_, j) => (j === 0 ? x : OTHERS[(k + j) % OTHERS.length]!));
    const [u, w] = [fa(...point), fb(...point)];
    if (!Number.isFinite(u) && !Number.isFinite(w)) continue;
    if (!close(u, w, 1e-9)) return false;
    agreed++;
  }
  return agreed >= 3;
}

/** Plain text, as the LaTeX line orders it, with ln for the natural log and ln|u| for ln(abs(u)); nerdamer's own form if that fails. */
const plain = (e: Expr): string => {
  const fallback = e.toString().replace(/\blog\(/g, 'ln(').replace(/\bInf\b/g, 'Infinity');
  try {
    const text = texToText(latex(e));
    // Read back, it must be the same expression; the printer is only trusted when nerdamer agrees.
    const back = loaded?.(text.replace(/\bln\|([^|]*)\|/g, 'log(abs($1))').replace(/\|([^|]*)\|/g, 'abs($1)').replace(/\bln\(/g, 'log('));
    return back !== undefined && sameExpression(back, e) ? text : fallback;
  } catch {
    return fallback;
  }
};
/** The input as typed (after normalising), with ln for the natural log. */
/** What was typed, without its spaces, except one kept where two names or numbers would run together (2 pi x, sin x). */
const shown = (text: string): string => text.trim().replace(/\s+/g, (_, at: number, whole: string) => (/\w/.test(whole[at - 1] ?? '') && /\w/.test(whole.slice(at).trimStart()[0] ?? '') ? ' ' : '')).replace(/\blog\(/g, 'ln(');
/** ±Infinity written ∞ and -∞ in the plain-text lines; the data keeps nerdamer's spelling. */
const infinity = (text: string): string => text.replace(/\bInfinity\b/g, '∞');

/** Rewrite each call name(inner) in nerdamer's text; replace returns the new text, or undefined to keep the call. */
function replaceCalls(text: string, names: string[], replace: (name: string, inner: string) => string | undefined): string {
  let out = '';
  let at = 0;
  for (const match of text.matchAll(new RegExp(`\\b(${names.join('|')})\\(`, 'g'))) {
    const start = match.index;
    if (start < at) continue;
    let depth = 0;
    let end = start + match[1]!.length;
    for (; end < text.length; end++) {
      if (text[end] === '(') depth++;
      else if (text[end] === ')' && --depth === 0) break;
    }
    const inner = text.slice(start + match[1]!.length + 1, end);
    const next = replace(match[1]!, inner);
    if (next === undefined) continue;
    out += text.slice(at, start) + next;
    at = end + 1;
  }
  return out + text.slice(at);
}
const unevaluated = (e: Expr, fn: string): boolean => new RegExp(`\\b${fn}\\(`).test(e.toString());
const isInfinite = (e: Expr): 1 | -1 | 0 => { const s = e.toString(); return s === 'Inf' || s === 'Infinity' ? 1 : s === '-Inf' || s === '-Infinity' ? -1 : 0; };

// ----- numerical checks -----

const SAMPLES = [0.3, 0.7, 1.1, 1.7, 2.3, -0.4, -1.3, 3.1, 0.05, 4.7];
const OTHERS = [0.61, 1.37, 0.83, 1.91, 0.47];

/** A real function of the variable, with any other symbols held at fixed sample values. */
function numeric(e: Expr, variable: string, extra: string[]): (x: number) => number {
  const others = extra.filter((v) => v !== variable);
  let fn: (...args: number[]) => number;
  try {
    fn = e.buildFunction([variable, ...others]);
  } catch {
    return () => NaN;
  }
  const fixed = others.map((_, i) => OTHERS[i % OTHERS.length]!);
  return (x: number) => {
    try {
      const value = fn(x, ...fixed);
      return typeof value === 'number' ? value : NaN;
    } catch {
      return NaN;
    }
  };
}

const close = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));

/** Check that g is the derivative of f at sample points, by central differences. Returns how many points agreed, or -1 on a disagreement. */
function derivativeAgrees(f: (x: number) => number, g: (x: number) => number): number {
  let agreed = 0;
  for (const x of SAMPLES) {
    const h = 1e-5 * Math.max(1, Math.abs(x));
    const [a, b, d] = [f(x - h), f(x + h), g(x)];
    if (![a, b, d].every(Number.isFinite)) continue;
    const estimate = (b - a) / (2 * h);
    // Richardson step with half the spacing, for a sharper estimate before declaring a mismatch.
    const [a2, b2] = [f(x - h / 2), f(x + h / 2)];
    const better = (4 * ((b2 - a2) / h) - estimate) / 3;
    if (close(estimate, d, 1e-4) || close(better, d, 1e-5)) agreed++;
    else return -1;
  }
  return agreed;
}

/** Check that f and g agree at sample points. Returns how many agreed, or -1 on a disagreement. */
function sameFunction(f: (x: number) => number, g: (x: number) => number): number {
  let agreed = 0;
  for (const x of SAMPLES) {
    const [a, b] = [f(x), g(x)];
    if (!Number.isFinite(a) && !Number.isFinite(b)) continue;
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    if (close(a, b, 1e-9)) agreed++;
    else return -1;
  }
  return agreed;
}

// Gauss-Kronrod 7-15 nodes and weights (as in QUADPACK's qk15).
const XGK = [0.991455371120812639206854697526329, 0.949107912342758524526189684047851, 0.864864423359769072789712788640926, 0.741531185599394439863864773280788, 0.586087235467691130294144845693013, 0.405845151377397166906606412076961, 0.207784955007898467600689403773245, 0];
const WGK = [0.02293532201052922496373200805897, 0.063092092629978553290700663189204, 0.104790010322250183839876322541518, 0.140653259715525918745189590510238, 0.16900472663926790282658342659855, 0.190350578064785409913256402421014, 0.204432940075298892414161999234649, 0.209482141084727828012999174891714];
const WG = [0.129484966168869693270611432679082, 0.27970539148927666790146777142378, 0.381830050505118944950369775488975, 0.417959183673469387755102040816327];

function kronrod(f: (x: number) => number, a: number, b: number): { value: number; error: number } {
  const c = (a + b) / 2;
  const half = (b - a) / 2;
  const fc = f(c);
  let k = fc * WGK[7]!;
  let g = fc * WG[3]!;
  for (let j = 0; j < 7; j++) {
    const dx = half * XGK[j]!;
    const sum = f(c - dx) + f(c + dx);
    k += WGK[j]! * sum;
    if (j % 2 === 1) g += WG[(j - 1) / 2]! * sum;
  }
  return { value: k * half, error: Math.abs((k - g) * half) };
}

/** Adaptive quadrature on a finite interval; undefined when it does not settle (a divergent or badly behaved integral). */
export function quadrature(f: (x: number) => number, a: number, b: number): { value: number; error: number } | undefined {
  type Piece = { a: number; b: number; value: number; error: number };
  const first = kronrod(f, a, b);
  const pieces: Piece[] = [{ a, b, ...first }];
  for (let round = 0; round < 4000; round++) {
    let total = 0;
    let error = 0;
    let worst = 0;
    for (let i = 0; i < pieces.length; i++) {
      total += pieces[i]!.value;
      error += pieces[i]!.error;
      if (pieces[i]!.error > pieces[worst]!.error) worst = i;
    }
    if (!Number.isFinite(total) || !Number.isFinite(error)) return undefined;
    if (error <= Math.max(1e-13, 1e-11 * Math.abs(total))) return { value: total, error };
    const piece = pieces[worst]!;
    const mid = (piece.a + piece.b) / 2;
    if (!(mid > piece.a && mid < piece.b)) return undefined;
    pieces.splice(worst, 1, { a: piece.a, b: mid, ...kronrod(f, piece.a, mid) }, { a: mid, b: piece.b, ...kronrod(f, mid, piece.b) });
  }
  return undefined;
}

/** Quadrature over any interval, mapping infinite ends onto a finite one. */
function integrateNumerically(f: (x: number) => number, lo: number, hi: number): { value: number; error: number } | undefined {
  if (Number.isFinite(lo) && Number.isFinite(hi)) return quadrature(f, lo, hi);
  if (Number.isFinite(lo)) return quadrature((t) => f(lo + t / (1 - t)) / ((1 - t) * (1 - t)), 0, 1);
  if (Number.isFinite(hi)) return quadrature((t) => f(hi - t / (1 - t)) / ((1 - t) * (1 - t)), 0, 1);
  return quadrature((t) => f(t / (1 - t * t)) * (1 + t * t) / ((1 - t * t) * (1 - t * t)), -1, 1);
}

/** Values of f approaching a point from one side (or out towards ±infinity). */
function approach(f: (x: number) => number, at: number, side: 1 | -1): number[] {
  if (!Number.isFinite(at)) return [1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7].map((x) => f(Math.sign(at) * x));
  const scale = Math.max(1, Math.abs(at));
  return [1e-1, 1e-2, 1e-3, 1e-4, 1e-5, 1e-6].map((h) => f(at + side * h * scale));
}

/**
 * Do the values near the point support the limit L? 'yes', 'no' or 'unclear' (not real there).
 * Floating point loses digits close to the point (sin(tan x) - tan(sin x) is exactly 0 in doubles for
 * small x), so the values must close in on L steadily from the coarse end, not only touch it at the
 * fine end where rounding can make anything look right.
 */
function limitAgrees(values: number[], limit: number): 'yes' | 'no' | 'unclear' {
  const real = values.filter((v) => !Number.isNaN(v));
  if (real.length < 4) return 'unclear';
  if (!Number.isFinite(limit)) {
    if (!real.every((v) => Math.sign(v) === Math.sign(limit))) return 'no';
    const sizes = real.map(Math.abs);
    const growing = sizes.slice(0, 4).every((v, i) => i === 0 || v > sizes[i - 1]! * 1.2);
    return growing && sizes[3]! > 5 ? 'yes' : 'no';
  }
  const tolerance = 2e-3 * Math.max(1, Math.abs(limit));
  const errors = real.map((v) => Math.abs(v - limit));
  const reached = errors.findIndex((e) => e <= tolerance);
  if (reached < 0) return 'no';
  // Until the values are within the tolerance, each step closer to the point must bring them closer to L.
  for (let k = 1; k <= reached; k++) if (!(errors[k]! <= 0.8 * errors[k - 1]!)) return 'no';
  // And they must stay close once there, give or take rounding.
  return errors.slice(reached, reached + 2).every((e) => e <= tolerance) ? 'yes' : 'no';
}

const toNumber = (N: Nerdamer, text: string): number => {
  if (text === 'Infinity' || text === 'Inf') return Infinity;
  if (text === '-Infinity' || text === '-Inf') return -Infinity;
  try {
    const value = N(text).buildFunction([])();
    return typeof value === 'number' ? value : NaN;
  } catch {
    return NaN;
  }
};

const describe = (values: number[]): string => values.filter((v) => !Number.isNaN(v)).slice(-3).map((v) => (Number.isFinite(v) ? Number(v.toPrecision(6)) : v > 0 ? 'huge' : '-huge')).join(', ');

// ----- params -----

const expression: Param = { type: 'text', required: true, description: 'The expression, such as x^3*sin(x) or (x^2-1)/(x-1). Use * for products (2x also works), ^ for powers, ln or log for the natural log, log10, exp, sqrt, abs, trig and hyperbolic functions, pi and e.' };
const variable: Param = { type: 'string', default: 'x', description: 'The variable; other letters are treated as constants.' };

const exactNote = 'Exact, by nerdamer, and checked numerically.';

// ----- derivative -----

const derivativeInline: Engine = {
  id: 'cas-derivative',
  params: {
    expression,
    variable,
    order: { type: 'number', default: 1, description: 'Which derivative: 1 for the first, 2 for the second, up to 10.' },
    at: { type: 'string', default: '', description: 'Optionally, a value of the variable to evaluate the derivative at, such as 2, 1/3 or pi/4.' },
  },
  async run({ expression: input, variable: name, order, at }): Promise<ToolResult> {
    if (!Number.isInteger(order) || order < 1 || order > 10) throw new ToolError('order must be a whole number from 1 to 10');
    const v = variableName(name);
    const text = normalise(input, 'expression', v);
    const N = await cas();
    const f = parse(N, text, 'expression');
    const others = f.variables();
    let current = f;
    let previous = f;
    let checked = 0;
    for (let k = 1; k <= order; k++) {
      previous = current;
      const next = N(`diff(${current.toString()},${v})`);
      if (unevaluated(next, 'diff')) throw new ToolError(`No derivative found for ${plain(current)}`);
      const agreed = derivativeAgrees(numeric(current, v, others), numeric(next, v, others));
      if (agreed < 0) throw new ToolError(`The derivative nerdamer gave, ${plain(next)}, did not match a numerical derivative, so no answer is given`);
      checked = k === 1 ? agreed : Math.min(checked, agreed);
      current = next;
    }
    const head = order === 1 ? `d/d${v}` : `d^${order}/d${v}^${order}`;
    const texHead = order === 1 ? `\\frac{d}{d${v}}` : `\\frac{d^{${order}}}{d${v}^{${order}}}`;
    const lines = [`${head} [${shown(text)}] = ${plain(current)}`, `LaTeX: ${texHead}\\left[${latex(f)}\\right] = ${latex(current)}`];
    const data: Record<string, unknown> = { input: shown(text), variable: v, order, result: plain(current), latex: latex(current), checkedPoints: checked };
    if (String(at).trim()) {
      const where = point(at, 'point');
      // The point itself has to be a value before the derivative can be asked for there.
      parse(N, where, 'point');
      let value: Expr;
      try {
        value = N(current.toString(), { [v]: where });
      } catch (error) {
        const stop = stopOf(N, error);
        const why = stop === 'zero-division' ? ': it divides by zero there' : stop === 'zero-power' ? ': it raises 0 to the power 0 there' : stop === 'undefined' ? ': a function in it has no value there' : stop === 'too-large' ? ': its value there is too large to work with' : '';
        const formula = plain(current);
        throw new ToolError(`The derivative${formula.length <= 60 ? `, ${formula},` : ''} is not defined at ${v} = ${infinity(shown(where))}${why}`);
      }
      // The formula can give a value where the function has no derivative: sign(x) at 0 for |x|.
      // So the function differentiated last must be defined at the point, with the same slope from
      // either side.
      const xp = toNumber(N, where);
      if (Number.isFinite(xp) && others.every((name) => name === v)) {
        const before = numeric(previous, v, others);
        const middle = before(xp);
        if (!Number.isFinite(middle)) throw new ToolError(`${plain(previous)} is not defined at ${v} = ${shown(where)}, so it has no derivative there`);
        const slopes = (h: number) => [(middle - before(xp - h)) / h, (before(xp + h) - middle) / h] as const;
        const h = 1e-5 * Math.max(1, Math.abs(xp));
        const [left1, right1] = slopes(h);
        const [left2, right2] = slopes(h / 10);
        // A smooth function's one-sided slopes close in as the step shrinks; at a corner they stay apart.
        const gap1 = Math.abs(right1 - left1), gap2 = Math.abs(right2 - left2);
        if ([left1, right1, left2, right2].every(Number.isFinite) && !close(left2, right2, 1e-3) && gap2 > 0.5 * gap1) {
          throw new ToolError(`${plain(previous)} has no derivative at ${v} = ${shown(where)}: its slope from the left is about ${Number(left2.toPrecision(6))} and from the right about ${Number(right2.toPrecision(6))}`);
        }
      }
      const decimal = toNumber(N, value.toString());
      lines.push(`at ${v} = ${shown(where)}: ${plain(value)}${Number.isFinite(decimal) && !/^-?\d+(\/\d+)?$/.test(value.toString()) ? ` ≈ ${Number(decimal.toPrecision(12))}` : ''}`);
      data.at = shown(where);
      data.value = plain(value);
      if (Number.isFinite(decimal)) data.decimal = Number(decimal.toPrecision(12));
    }
    lines.push(checked > 0 ? `${exactNote.slice(0, -1)} at ${checked} points.` : 'Exact, by nerdamer; not checked numerically (the expression is not real at the sample points).');
    return { text: lines.join('\n'), data };
  },
};

// ----- integral -----

/**
 * ∫ 1/x dx is ln|x| + C, not ln(x) + C: nerdamer leaves out the bars, so each log in an antiderivative
 * whose argument can be negative gets them (ln|sec(x)|, ln|x-1|). Logs inside another log's argument are
 * left alone (ln|ln(x)|). The new form is kept only if it still differentiates back to the integrand.
 */
function absoluteLogs(N: Nerdamer, F: Expr, v: string, others: string[], fx: (x: number) => number): Expr {
  const text = F.toString();
  let out = '';
  let at = 0;
  for (const match of text.matchAll(/\blog\(/g)) {
    const start = match.index;
    if (start < at) continue;
    let depth = 0;
    let end = start + 3;
    for (; end < text.length; end++) {
      if (text[end] === '(') depth++;
      else if (text[end] === ')' && --depth === 0) break;
    }
    const inner = text.slice(start + 4, end);
    // Bars only where they matter: somewhere the integrand is real but the argument below zero. So
    // ∫ 2x/(x^2+1) dx stays ln(x^2+1), and ∫ ln(x) dx (real only for x > 0) stays x*ln(x)-x.
    const g = numeric(N(inner), v, others);
    const negative = !/^abs\(/.test(inner) && Array.from({ length: 81 }, (_, k) => -10 + k * 0.25 + 0.013).some((x) => g(x) < 0 && Number.isFinite(fx(x)));
    out += `${text.slice(at, start)}log(${negative ? `abs(${inner})` : inner})`;
    at = end + 1;
  }
  if (at === 0) return F;
  const G = N(out + text.slice(at));
  return derivativeAgrees(numeric(G, v, others), fx) < 0 ? F : G;
}

const integralInline: Engine = {
  id: 'cas-integral',
  params: {
    expression,
    variable,
    lower: { type: 'string', default: '', description: 'Lower limit for a definite integral, such as 0, -1/2, pi or -infinity. Leave both limits empty for the antiderivative.' },
    upper: { type: 'string', default: '', description: 'Upper limit for a definite integral, such as 1, pi/2 or infinity.' },
  },
  async run({ expression: input, variable: name, lower, upper }): Promise<ToolResult> {
    const v = variableName(name);
    const text = normalise(input, 'expression', v);
    const definite = String(lower).trim() !== '' || String(upper).trim() !== '';
    if (definite && (String(lower).trim() === '' || String(upper).trim() === '')) throw new ToolError('Give both limits for a definite integral, or neither for the antiderivative');
    const N = await cas();
    const f = parse(N, text, 'expression');
    const others = f.variables();
    const fx = numeric(f, v, others);

    // The antiderivative, checked by differentiating it back.
    let F: Expr | undefined = N(`integrate(${f.toString()},${v})`);
    const noForm = (e: Expr) => unevaluated(e, 'integrate') || (/\bi\b/.test(e.toString()) && !/\bi\b/.test(f.toString()));
    if (noForm(F)) {
      // A rational function may integrate in real terms once split into partial fractions.
      const split = N(`integrate(partfrac(${f.toString()},${v}),${v})`);
      F = noForm(split) ? undefined : split;
    }
    if (F && derivativeAgrees(numeric(F, v, others), fx) < 0) {
      throw new ToolError(`The antiderivative nerdamer gave, ${plain(F)}, did not differentiate back to the integrand, so no answer is given`);
    }

    if (!definite) {
      if (F) F = absoluteLogs(N, F, v, others, fx);
      if (!F) {
        return {
          text: `∫ ${shown(text)} d${v}: no closed form found.\nNerdamer could not integrate this in terms of standard functions. Many integrals, such as ∫ e^(x^2) dx, have no elementary antiderivative; this one may be one of them, or may simply be beyond the engine.`,
          data: { input: shown(text), variable: v, found: false },
        };
      }
      return {
        text: `∫ ${shown(text)} d${v} = ${plain(F)} + C\nLaTeX: \\int ${latex(f)}\\, d${v} = ${latex(F)} + C\n${exactNote}`,
        data: { input: shown(text), variable: v, found: true, result: plain(F), latex: latex(F) },
      };
    }

    const [a, b] = [point(lower, 'lower limit'), point(upper, 'upper limit')];
    const [lo, hi] = [toNumber(N, a), toNumber(N, b)];
    if (others.some((o) => o !== v)) throw new ToolError(`A definite integral needs an expression in ${v} alone; it also has ${others.filter((o) => o !== v).join(', ')}`);
    if (Number.isNaN(lo) || Number.isNaN(hi)) throw new ToolError('The limits must be real numbers or ±infinity');
    if (lo === hi) return { text: `∫ from ${infinity(shown(a))} to ${infinity(shown(b))} of ${shown(text)} d${v} = 0`, data: { input: shown(text), found: true, result: '0', latex: '0', decimal: 0 } };
    const [from, to] = lo < hi ? [lo, hi] : [hi, lo];
    const sign = lo < hi ? 1 : -1;
    const approx = integrateNumerically(fx, from, to);
    const head = `∫ from ${infinity(shown(a))} to ${infinity(shown(b))} of ${shown(text)} d${v}`;
    const texHead = `\\int_{${latex(N(a))}}^{${latex(N(b))}} ${latex(f)}\\, d${v}`;
    const numericLine = approx ? `≈ ${Number((sign * approx.value).toPrecision(10))} (numerical, by adaptive Gauss-Kronrod quadrature; not exact)` : '';
    if (!approx) {
      throw new ToolError(`${head}: numerical integration does not settle, so the integral probably diverges (or the integrand is not real on the interval). No value is given`);
    }
    const fail = (why: string): ToolResult => ({
      text: `${head}: no exact value found.\n${why}\n${numericLine}`,
      data: { input: shown(text), variable: v, found: false, decimal: Number((sign * approx.value).toPrecision(10)) },
    });
    if (!F) return fail('Nerdamer found no antiderivative in closed form.');
    // The antiderivative must be real and finite all the way across the interval.
    const Fx = numeric(F, v, others);
    const inside = Array.from({ length: 63 }, (_, k) => (Number.isFinite(from) && Number.isFinite(to) ? from + ((to - from) * (k + 1)) / 64 : Number.isFinite(from) ? from + 2 ** (k / 4) - 1 + 1e-3 : Number.isFinite(to) ? to - (2 ** (k / 4) - 1) - 1e-3 : (k - 31) * 0.37));
    if (!inside.every((x) => Number.isFinite(Fx(x)))) return fail(`The antiderivative ${plain(F)} is not finite and real across the whole interval, so it cannot be used directly.`);
    const edge = (at: string, side: 'left' | 'right'): Expr | undefined => {
      // Where the antiderivative is finite at the limit, substitute; otherwise take its one-sided limit.
      if (at !== 'Infinity' && at !== '-Infinity') {
        try {
          const direct = N(F!.toString(), { [v]: at });
          if (!direct.hasDecimal() && isInfinite(direct) === 0 && Number.isFinite(toNumber(N, direct.toString()))) return direct;
        } catch {
          // fall through to the limit
        }
      }
      const settled = (value: Expr) => !unevaluated(value, 'limit') && isInfinite(value) === 0 && !value.hasDecimal();
      const value = N(`limit(${F!.toString()},${v},${at},${side})`);
      if (settled(value)) return value;
      if (at !== 'Infinity' && at !== '-Infinity') return undefined;
      // nerdamer takes erf(x) to 1 at infinity, but not (√π/2)·erf(x): put in the known values at ±∞
      // of erf, atan and tanh wherever their argument runs off to ±∞, then try again.
      const ends: Record<string, string> = { erf: '1', atan: 'pi/2', tanh: '1' };
      try {
        const known = replaceCalls(F!.toString(), Object.keys(ends), (name, inner) => {
          const to = isInfinite(N(`limit(${inner},${v},${at})`));
          return to === 0 ? undefined : `(${to < 0 ? '-' : ''}${ends[name]})`;
        });
        if (known === F!.toString()) return undefined;
        const next = N(known).variables().includes(v) ? N(`limit(${known},${v},${at},${side})`) : N(known);
        return settled(next) ? next : undefined;
      } catch {
        return undefined;
      }
    };
    const top = edge(lo < hi ? b : a, 'left');
    const bottom = edge(lo < hi ? a : b, 'right');
    if (!top || !bottom) return fail('Nerdamer found an antiderivative but could not find its exact value at a limit.');
    let result = N(`(${top.toString()})-(${bottom.toString()})`);
    if (sign < 0) result = N(`-(${result.toString()})`);
    if (result.hasDecimal()) return fail('Nerdamer gave only a decimal value at a limit.');
    try {
      // ln(2)/2 + ln(3)/2 - ln(4)/2 reads better as ln(3/2)/2; keep the shorter form only if it is the same number.
      const simpler = N(`simplify(${result.toString()})`);
      if (!unevaluated(simpler, 'simplify') && !simpler.hasDecimal() && simpler.toString().length < result.toString().length
        && close(toNumber(N, simpler.toString()), toNumber(N, result.toString()), 1e-12)) result = simpler;
    } catch {
      // keep the form we have
    }
    const exactValue = toNumber(N, result.toString());
    if (!close(exactValue, sign * approx.value, 1e-7)) {
      return fail(`The value from the antiderivative, ${plain(result)}, disagreed with numerical integration, so it is not given.`);
    }
    const decimal = Number(exactValue.toPrecision(12));
    const exactText = plain(result);
    return {
      text: `${head} = ${exactText}${/^-?\d+$/.test(exactText) ? '' : ` ≈ ${decimal}`}\nLaTeX: ${texHead} = ${latex(result)}\nantiderivative: ${plain(F)}\n${exactNote}`,
      data: { input: shown(text), variable: v, found: true, result: exactText, latex: latex(result), decimal, antiderivative: plain(F) },
    };
  },
};

// ----- limit -----

const limitInline: Engine = {
  id: 'cas-limit',
  params: {
    expression,
    variable,
    approaches: { type: 'string', required: true, description: 'The value the variable approaches: a number, a constant such as pi/2, infinity or -infinity.' },
    direction: { type: 'enum', values: ['both', 'left', 'right'], default: 'both', description: 'both for the two-sided limit; left (from below) or right (from above) for a one-sided limit.' },
  },
  async run({ expression: input, variable: name, approaches, direction }): Promise<ToolResult> {
    const v = variableName(name);
    const text = normalise(input, 'expression', v);
    const at = point(approaches, 'point');
    const N = await cas();
    const f = parse(N, text, 'expression');
    const others = f.variables().filter((o) => o !== v);
    if (others.length) throw new ToolError(`A limit needs an expression in ${v} alone; it also has ${others.join(', ')}`);
    const atValue = toNumber(N, at);
    if (Number.isNaN(atValue)) throw new ToolError('The point must be a real number or ±infinity');
    const fx = numeric(f, v, []);
    const infinite = !Number.isFinite(atValue);
    const where = infinite ? (atValue > 0 ? 'Infinity' : '-Infinity') : shown(at);
    const whereText = infinity(where);
    const arrow = `${v} → ${whereText}${infinite || direction === 'both' ? '' : direction === 'left' ? '⁻' : '⁺'}`;
    const head = `lim (${arrow}) ${shown(text)}`;
    const texHead = `\\lim_{${v} \\to ${infinite ? (atValue > 0 ? '\\infty' : '-\\infty') : latex(N(at))}${infinite || direction === 'both' ? '' : direction === 'left' ? '^-' : '^+'}} ${latex(f)}`;

    /** One side's limit of g (f, or f rewritten), checked against f's values; a string explains why there is none. */
    const side = (g: Expr, dir: 'left' | 'right' | 'both'): Expr | string => {
      const value = N(`limit(${g.toString()},${v},${at},${dir})`);
      if (unevaluated(value, 'limit')) return 'nerdamer found none';
      let result = value;
      if (value.hasDecimal()) {
        // nerdamer sometimes writes a whole number as 1.0; anything else is not exact.
        if (!/^-?\d+\.0+$/.test(value.toString())) return 'not exact';
        result = N(value.toString().replace(/\.0+$/, ''));
      }
      const inf = isInfinite(result);
      const target = inf ? inf * Infinity : toNumber(N, result.toString());
      const sides: (1 | -1)[] = infinite ? [atValue > 0 ? -1 : 1] : dir === 'both' ? [-1, 1] : [dir === 'left' ? -1 : 1];
      for (const s of sides) {
        const values = approach(fx, atValue, s);
        const agrees = limitAgrees(values, target);
        if (agrees === 'unclear') return `the expression is not real ${infinite ? 'there' : `on the ${s < 0 ? 'left' : 'right'} of ${whereText}`}`;
        if (agrees === 'no') return `nerdamer gave ${infinity(plain(result))}, but values close to ${whereText} (${describe(values)}) do not support it`;
      }
      return result;
    };

    function found(answer: Expr): ToolResult {
      const value = plain(answer);
      const decimal = toNumber(N, answer.toString());
      return {
        text: `${head} = ${infinity(value)}${Number.isFinite(decimal) && !/^-?\d+$/.test(value) ? ` ≈ ${Number(decimal.toPrecision(12))}` : ''}\nLaTeX: ${texHead} = ${latex(answer)}\n${exactNote}`,
        data: { input: shown(text), variable: v, approaches: where, direction, found: true, exists: true, result: value, latex: latex(answer), ...(Number.isFinite(decimal) ? { decimal: Number(decimal.toPrecision(12)) } : {}) },
      };
    }

    /** The exact limit of g (f, or f rewritten) as a result, or why there is none. */
    const solve = (g: Expr): ToolResult | string => {
      if (infinite || direction !== 'both') {
        const one = side(g, infinite ? 'both' : direction);
        return typeof one === 'string' ? one : found(one);
      }
      // The two-sided search first, checked from both sides; failing that, each side on its own.
      const both = side(g, 'both');
      if (typeof both !== 'string') return found(both);
      const left = side(g, 'left');
      const right = side(g, 'right');
      if (typeof left === 'string') return left;
      if (typeof right === 'string') return right;
      if (left.toString() === right.toString()) return found(left);
      return {
        text: `${head} does not exist: the limit from the left is ${infinity(plain(left))} and from the right is ${infinity(plain(right))}.\nExact one-sided limits by nerdamer, each checked numerically.`,
        data: { input: shown(text), variable: v, approaches: where, direction, exists: false, left: plain(left), right: plain(right) },
      };
    };

    let outcome = solve(f);
    // nerdamer takes sin(x)/cos(x) to infinity at pi/2 but not tan(x), so try again in sines and cosines.
    const trig: Record<string, (u: string) => string> = { tan: (u) => `(sin(${u})/cos(${u}))`, sec: (u) => `(1/cos(${u}))`, csc: (u) => `(1/sin(${u}))`, cot: (u) => `(cos(${u})/sin(${u}))` };
    if (typeof outcome === 'string' && /\b(tan|sec|csc|cot)\(/.test(f.toString())) {
      try {
        const again = solve(N(replaceCalls(f.toString(), Object.keys(trig), (name, inner) => trig[name]!(inner))));
        if (typeof again !== 'string') outcome = again;
      } catch {
        // keep the first reason
      }
    }
    if (typeof outcome !== 'string') return outcome;

    // No exact limit: say what the values close to the point suggest, labelled as an estimate.
    type Estimate = { value: number; values: number[]; shown: string; looks?: string };
    const estimate = (s: 1 | -1): Estimate | undefined => {
      const values = approach(fx, atValue, s);
      for (const end of [Infinity, -Infinity]) if (limitAgrees(values, end) === 'yes') return { value: end, values, shown: end > 0 ? '∞' : '-∞' };
      // The second-finest value, as the finest can lose digits to rounding; the three finest must agree.
      const n = values.length;
      const [before, value, last] = [values[n - 3]!, values[n - 2]!, values[n - 1]!];
      if (![before, value, last].every(Number.isFinite)) return undefined;
      const scale = Math.max(1, Math.abs(value));
      const spread = Math.max(Math.abs(value - before), Math.abs(last - value)) / scale;
      if (spread > 1e-4 || limitAgrees(values, value) !== 'yes') return undefined;
      // Keep only the digits the values agree on.
      const digits = Math.min(10, Math.max(2, Math.floor(-Math.log10(spread || 1e-12)) - 1));
      const rounded = Number((Math.round((value / scale) * 10 ** digits) / 10 ** digits * scale).toPrecision(12)) || 0;
      let looks: string | undefined;
      for (let q = 2; q <= 12 && !looks; q++) {
        const p = Math.round(value * q);
        if (p % q !== 0 && Math.abs(value - p / q) <= Math.max(10 * spread * scale, 1e-9) && limitAgrees(values, p / q) === 'yes') looks = `${p}/${q}`;
      }
      return { value: rounded, values, shown: String(rounded), looks };
    };
    const sides: (1 | -1)[] = infinite ? [atValue > 0 ? -1 : 1] : direction === 'both' ? [-1, 1] : [direction === 'left' ? -1 : 1];
    const estimates = sides.map(estimate);
    const base = { input: shown(text), variable: v, approaches: where, direction, found: false, reason: outcome, method: 'numerical' };
    const why = outcome === 'nerdamer found none' ? 'nerdamer found no exact limit.' : `No exact limit was found (${outcome}).`;
    if (estimates.every((e): e is Estimate => e !== undefined)) {
      const [one, other] = [estimates[0]!, estimates[1]];
      const same = !other || (Number.isFinite(one.value) ? close(one.value, other.value, 1e-4) : one.value === other.value);
      const valuesLine = estimates.map((e, k) => `${sides.length > 1 ? (k === 0 ? 'from the left' : 'from the right') : `as ${v} → ${whereText}`}: ${describe(e.values)}`).join('; ');
      if (!same) {
        return {
          text: `${head} does not exist, by a numerical estimate: from the left the values approach ${one.shown} and from the right ${other!.shown}.\n${why} Values ${valuesLine}. These are estimates, not exact.`,
          data: { ...base, exists: false, left: one.shown, right: other!.shown },
        };
      }
      const data = { ...base, estimate: Number.isFinite(one.value) ? one.value : one.value > 0 ? 'Infinity' : '-Infinity', ...(one.looks ? { looksLike: one.looks } : {}) };
      if (!Number.isFinite(one.value)) {
        return { text: `${head}: the values grow without bound, towards ${one.shown} (numerical estimate, not exact).\n${why} Values ${valuesLine}.`, data };
      }
      return {
        text: `${head} ≈ ${one.shown} (numerical estimate, not exact)\n${why} Values ${valuesLine}${one.looks ? `; they close in on ${one.looks}, though that is not proved` : ''}.`,
        data,
      };
    }
    return {
      text: `${head}: no limit found (${outcome}).\nNo answer is given rather than a guess. The limit may not exist (it may oscillate), or it may be beyond the engine.`,
      data: { input: shown(text), variable: v, approaches: where, direction, found: false, reason: outcome },
    };
  },
};

// ----- simplify, expand, factor -----

/**
 * How many rational points the two expressions agree at exactly, by nerdamer's exact arithmetic on
 * (f) - (g) with every variable set to the point; 0 if any point gives a non-zero difference or
 * cannot be worked out exactly.
 */
function exactlyEqual(N: Nerdamer, f: Expr, g: Expr, vars: string[]): number {
  const points = ['2', '3', '1/2', '-3/2', '5/3', '-7/4'];
  let agreed = 0;
  for (let k = 0; k < points.length; k++) {
    const subs = Object.fromEntries(vars.map((name, i) => [name, points[(k + i) % points.length]!]));
    try {
      const difference = N(`(${f.toString()})-(${g.toString()})`, subs).toString();
      if (difference !== '0') return 0;
      agreed++;
    } catch {
      return 0;
    }
  }
  return agreed;
}

/**
 * A factored product written the usual way, number first, then single factors, then bracketed ones:
 * 2x(x+2)(x-2) where nerdamer's LaTeX gives 2·(x+2)·x·(x-2). Undefined when it is not a plain product
 */
function productOrder(e: Expr): { text: string; tex: string } | undefined {
  const whole = latex(e);
  const sign = whole.startsWith('-') ? '-' : '';
  const tex = whole.slice(sign.length);
  // The factors are the parts between top-level \cdot; a top-level + or - means it is a sum.
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < tex.length; i++) {
    if (tex.startsWith('\\left', i) || tex[i] === '{') depth++;
    else if (tex.startsWith('\\right', i) || tex[i] === '}') depth--;
    else if (depth === 0 && (tex[i] === '+' || tex[i] === '-')) return undefined;
    else if (depth === 0 && tex.startsWith(' \\cdot ', i)) { parts.push(tex.slice(from, i)); from = i + 7; i += 6; }
  }
  parts.push(tex.slice(from));
  const rank = (part: string) => (/^\d+$/.test(part) ? 0 : part.startsWith('\\left(') ? 2 : 1);
  const sorted = parts.map((part, k) => ({ part, k })).sort((p, q) => rank(p.part) - rank(q.part) || p.k - q.k).map((p) => p.part);
  if (parts.length < 2) return undefined;
  try {
    const text = texToText(sign + sorted.join(' \\cdot '));
    // Read back, it must be the same expression, as in plain().
    const back = loaded?.(text);
    if (back === undefined || !sameExpression(back, e)) return undefined;
    const joined = sorted.reduce((out, part, k) => (k === 0 ? part : `${out}${rank(sorted[k - 1]!) === 0 || rank(part) === 2 ? ' ' : ' \\cdot '}${part}`), '');
    // x(x+2) rather than x*(x+2); a power keeps its * (x^2*(x+1)).
    return { text: text.replace(/(?<=[A-Za-z])\*\(/g, '('), tex: sign + joined };
  } catch {
    return undefined;
  }
}

const rewriteInline: Engine = {
  id: 'cas-rewrite',
  params: {
    expression: { ...expression, description: 'The expression to rewrite, such as (x^2-1)/(x-1), (x+1)^3 or x^2-5x+6. Use * for products (2x also works), ^ for powers, ln for the natural log, sqrt, abs, trig functions, pi and e.' },
    operation: { type: 'enum', values: ['simplify', 'expand', 'factor'], default: 'simplify', description: 'simplify combines and cancels; expand multiplies out brackets and powers; factor writes a polynomial as a product of factors over the rationals.' },
  },
  async run({ expression: input, operation }): Promise<ToolResult> {
    const text = normalise(input);
    const N = await cas();
    const f = parse(N, text, 'expression');
    const result = N(`${operation}(${f.toString()})`);
    if (unevaluated(result, operation)) throw new ToolError(`nerdamer could not ${operation} this expression`);
    const vars = f.variables();
    const v = vars[0] ?? 'x';
    const done = { simplify: 'simplified', expand: 'expanded', factor: 'factored' }[operation as string] ?? operation;
    let agreed = sameFunction(numeric(f, v, vars), numeric(result, v, vars));
    let check = agreed > 0 ? `${exactNote.slice(0, -1)} at ${agreed} points.` : 'Exact, by nerdamer.';
    if (agreed < 0) {
      // Floating point loses digits on large coefficients ((x+1)^30 has 155117520 x^15); evaluate
      // the difference exactly at rational points before turning the answer down.
      const exactPoints = exactlyEqual(N, f, result, vars);
      if (exactPoints === 0) throw new ToolError(`The ${done} form nerdamer gave, ${plain(result)}, does not equal the original at sample points, so no answer is given`);
      agreed = exactPoints;
      check = `Exact, by nerdamer, and checked exactly at ${exactPoints} rational points.`;
    }
    const ordered = operation === 'factor' ? productOrder(result) : undefined;
    const [printed, tex] = ordered ? [ordered.text, ordered.tex] : [plain(result), latex(result)];
    // nerdamer rewrites while it reads (x/2+x/3 is read as 5x/6), so compare what is shown, not its forms.
    const bare = (t: string) => t.replace(/[\s*]/g, '');
    const unchanged = bare(printed) === bare(shown(text));
    const note = operation === 'factor' && unchanged ? 'It does not factor over the rationals.'
      : operation === 'simplify' ? (unchanged ? 'nerdamer found no simpler form.' : 'The two are equal wherever the original is defined.') : '';
    return {
      text: [`${shown(text)} = ${printed}`, `LaTeX: ${tex}`, note, check].filter(Boolean).join('\n'),
      data: { input: shown(text), operation, result: printed, latex: tex, unchanged },
    };
  },
};

// ----- running, with a time limit where the platform offers one -----

const inline = { derivative: derivativeInline, integral: integralInline, limit: limitInline, rewrite: rewriteInline };
export type SymbolicKind = keyof typeof inline;
export const SYMBOLIC_KINDS = Object.keys(inline) as SymbolicKind[];

/** What a platform says when the worker it runs a job in dies without an answer: the platform's own error text differs by engine. */
export const SYMBOLIC_STOPPED = 'The algebra engine stopped without an answer; try again, or write the expression another way';

const DOING: Record<SymbolicKind, (args: Args) => string> = {
  derivative: () => 'differentiate',
  integral: () => 'integrate',
  limit: () => 'find the limit of',
  rewrite: (args) => (typeof args.operation === 'string' ? args.operation : 'rewrite'),
};

/** atanh(u) as the logarithm it is, ln((1+u)/(1-u))/2: the same function wherever atanh has a real value (-1 < u < 1), and with no real value elsewhere, like atanh. */
const atanhAsLog = (text: string): string => replaceCalls(text, ['atanh', 'artanh'], (_, inner) => {
  const u = /^\s*\w+\s*$/.test(inner) ? inner.trim() : `(${atanhAsLog(inner)})`;
  return `(ln((1+${u})/(1-${u}))/2)`;
});

/**
 * Other ways to write what was typed, tried in turn when nerdamer stops on a bug of its own, and what the
 * answer then says was done. Each keeps the meaning in every case: see exactDecimals() and atanhAsLog().
 */
const REWRITES: [(text: string) => string, string][] = [
  [exactDecimals, 'Decimals were read as exact fractions (0.5 as 1/2): the algebra engine could not work with them as decimals here.'],
  [atanhAsLog, 'atanh(u) was written as ln((1+u)/(1-u))/2, which is the same function: the algebra engine could not work with atanh here.'],
  [(text) => atanhAsLog(exactDecimals(text)), 'Decimals were read as exact fractions and atanh(u) was written as ln((1+u)/(1-u))/2, which is the same function: the algebra engine could not work with them as written.'],
];
// The arguments that hold an expression or a value: the expression itself, and the points and bounds.
const TEXT_ARGS = ['expression', 'at', 'lower', 'upper', 'approaches'];
/** The same arguments with each expression rewritten, or undefined if the rewrite changes none of them. */
function rewritten(args: Args, rewrite: (text: string) => string): Args | undefined {
  const out: Args = { ...args };
  let changed = false;
  for (const key of TEXT_ARGS) {
    const value = args[key];
    if (typeof value !== 'string') continue;
    out[key] = rewrite(value);
    changed ||= out[key] !== value;
  }
  return changed ? out : undefined;
}

/**
 * Run a symbolic job here, in this thread. Platforms call this from a worker they can stop.
 *
 * Every failure leaves as a ToolError in this tool's words. nerdamer can stop partway through its own working,
 * with an error of its own or a plain TypeError (differentiating a constant that has no value, factoring a
 * decimal): what it says then describes its insides, so it is not passed on.
 */
export async function symbolicJob(kind: SymbolicKind, args: Args): Promise<ToolResult> {
  let error: unknown;
  try {
    return await inline[kind].run(args, {});
  } catch (first) {
    error = first;
  }
  // nerdamer stopped on something of its own, not on the input (that would be a ToolError): the same job is tried
  // on the same expression, written a way that keeps clear of its known bugs. What the rewritten form comes to,
  // an answer or a refusal in this tool's words, is true of what was typed, because the two mean the same.
  for (const [rewrite, note] of REWRITES) {
    if (error instanceof ToolError || stopOf(loaded, error) !== 'other') break;
    const again = rewritten(args, rewrite);
    if (!again) continue;
    try {
      const result = await inline[kind].run(again, {});
      return { ...result, text: `${result.text}\n${note}`, data: { ...(result.data as Record<string, unknown>), note } };
    } catch (second) {
      error = second;
    }
  }
  if (error instanceof ToolError) throw error;
  const stop = stopOf(loaded, error);
  const doing = DOING[kind](args);
  if (stop === 'zero-division' || stop === 'zero-power') throw new ToolError(`The algebra engine met ${stop === 'zero-division' ? 'a division by zero' : '0 to the power 0'} while trying to ${doing} this expression, so no answer is given`);
  if (stop === 'undefined') throw new ToolError(`The algebra engine met a value that is not defined (such as tan at pi/2) while trying to ${doing} this expression, so no answer is given`);
  if (stop === 'too-large') throw new ToolError(`The algebra engine could not ${doing} this expression: ${TOO_LARGE.replace('a number in it is', 'a number it met along the way is')}`);
  throw new ToolError(`The algebra engine could not ${doing} this expression, so no answer is given`);
}

// Some inputs send the algebra into a very long search (a limit by repeated l'Hopital steps on
// a large expression). Where the platform can run the job in a worker, it stops it after a time.
const wrap = (kind: SymbolicKind, engine: Engine): Engine => ({
  ...engine,
  run: (args, platform) => (platform.symbolic ? platform.symbolic(kind, args) : symbolicJob(kind, args)),
});

export const derivative = wrap('derivative', derivativeInline);
export const integral = wrap('integral', integralInline);
export const limit = wrap('limit', limitInline);
export const rewrite = wrap('rewrite', rewriteInline);
