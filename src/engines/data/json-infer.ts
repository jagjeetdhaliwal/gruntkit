import { ToolError, type Engine } from '../../registry.ts';
import { assertExactNumbers } from '../json-number.ts';
import { assertJsonTextDepth } from '../json-deep.ts';
import { describeJsonError, isObject, setOwn } from './json-tools.ts';

// One description of "what values were seen here", built by merging every
// sample at a position; TypeScript and JSON Schema are two printings of it.

export interface Shape {
  null: boolean;
  boolean: boolean;
  integer: boolean;
  /** A number with a fractional part was seen. */
  fraction: boolean;
  string: boolean;
  /** Merged shape of every element of every array seen here. */
  items?: Shape;
  /** `seen` counts the objects merged, so a property with a lower count is optional. */
  object?: { seen: number; props: Map<string, { shape: Shape; seen: number }> };
  /** Integers outside the signed 64-bit range were seen (only from parseWithLiterals); `integer` is set too. */
  big?: { min: bigint; max: bigint };
  /** Integers beyond Number.MAX_SAFE_INTEGER (either sign), which JSON.parse rounds, were seen (only from number literals); `integer` is set too. */
  unsafe?: { min: bigint; max: bigint };
  /** An integer within Number.MAX_SAFE_INTEGER was seen. */
  safeInteger?: boolean;
}

export const empty = (): Shape => ({ null: false, boolean: false, integer: false, fraction: false, string: false });

/**
 * A number with the text it was written as. A double cannot tell 1.0 from 1, and loses the digits of
 * 12345678901234567890, but typed languages care about both.
 */
export class NumberLiteral {
  readonly value: number;
  readonly source: string;
  constructor(value: number, source: string) {
    this.value = value;
    this.source = source;
  }
}

const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;
const SAFE_MAX = BigInt(Number.MAX_SAFE_INTEGER);

const widen = (range: { min: bigint; max: bigint } | undefined, n: bigint) =>
  (range ? { min: n < range.min ? n : range.min, max: n > range.max ? n : range.max } : { min: n, max: n });

/** Whether this runtime's JSON.parse hands a reviver each number's source text (ES2025; Node 21+, Chrome 114+, Firefox 135+, Safari 18.4+). */
const REVIVER_SOURCE = (() => {
  let seen = false;
  const probe = (_key: string, value: unknown, context?: { source?: string }) => {
    seen = context?.source === '1.0';
    return value;
  };
  JSON.parse('1.0', probe as (key: string, value: unknown) => unknown);
  return seen;
})();

/**
 * The text of every number in valid JSON, by its path (a JSON array of keys and indexes). A small
 * tokenizer: strings are skipped whole, so digits and brackets inside them are not counted. A key that
 * appears twice keeps its last number, as JSON.parse keeps the last value.
 */
export function numberLiterals(text: string): Map<string, string> {
  const found = new Map<string, string>();
  const stack: { array: boolean; index: number; key: string; expectKey: boolean }[] = [];
  const path = () => JSON.stringify(stack.map((frame) => (frame.array ? frame.index : frame.key)));
  const number = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    const top = stack[stack.length - 1];
    if (c === '"') {
      let end = i + 1;
      while (text[end] !== '"') end += text[end] === '\\' ? 2 : 1;
      end++;
      if (top && !top.array && top.expectKey) {
        top.key = JSON.parse(text.slice(i, end)) as string;
        top.expectKey = false;
      }
      i = end;
    } else if (c === '-' || (c >= '0' && c <= '9')) {
      number.lastIndex = i;
      const literal = number.exec(text)![0];
      found.set(path(), literal);
      i += literal.length;
    } else {
      if (c === '{' || c === '[') stack.push({ array: c === '[', index: 0, key: '', expectKey: c === '{' });
      else if (c === '}' || c === ']') stack.pop();
      else if (c === ',' && top) {
        if (top.array) top.index++;
        else top.expectKey = true;
      }
      i++;
    }
  }
  return found;
}

/**
 * Parse JSON with every number as a NumberLiteral. The reviver's source text is used where the runtime
 * has it; elsewhere, or when `useSource` is false, numberLiterals finds the same text by path.
 * Throws SyntaxError on invalid JSON.
 */
export function parseWithLiterals(input: string, { useSource = REVIVER_SOURCE }: { useSource?: boolean } = {}): unknown {
  // A reviver and the walks after it recurse: refuse nesting that would overflow the call stack.
  assertJsonTextDepth(input);
  if (useSource) {
    const reviver = (_key: string, value: unknown, context?: { source?: string }) =>
      typeof value === 'number' ? new NumberLiteral(value, context!.source!) : value;
    return JSON.parse(input, reviver as (key: string, value: unknown) => unknown);
  }
  const value: unknown = JSON.parse(input);
  const literals = numberLiterals(input);
  const wrap = (here: unknown, path: (string | number)[]): unknown => {
    if (typeof here === 'number') return new NumberLiteral(here, literals.get(JSON.stringify(path)) ?? String(here));
    if (Array.isArray(here)) return here.map((item, index) => wrap(item, [...path, index]));
    if (isObject(here)) {
      const out = {};
      for (const [key, child] of Object.entries(here)) setOwn(out, key, wrap(child, [...path, key]));
      return out;
    }
    return here;
  };
  return wrap(value, []);
}

/**
 * JSON for json-to-typescript and json-schema: numbers are plain numbers as JSON.parse gives them (so 1.0
 * is an integer, as it always was here), except integers written as bare digits beyond
 * Number.MAX_SAFE_INTEGER, which stay NumberLiterals with their exact digits. Any other number that a
 * double cannot hold exactly is refused, as before.
 */
export function parseSample(input: string): unknown {
  let parsed: unknown;
  try {
    parsed = parseWithLiterals(input);
  } catch (error) {
    if (error instanceof ToolError) throw error;
    throw new ToolError(`Invalid JSON: ${describeJsonError(input) ?? (error as Error).message}`);
  }
  const unwrap = (here: unknown): unknown => {
    if (here instanceof NumberLiteral) {
      if (/^-?\d+$/.test(here.source) && !Number.isSafeInteger(here.value)) return here;
      assertExactNumbers(here.source);
      return here.value;
    }
    if (Array.isArray(here)) return here.map(unwrap);
    if (isObject(here)) {
      const out = {};
      for (const [key, child] of Object.entries(here)) setOwn(out, key, unwrap(child));
      return out;
    }
    return here;
  };
  return unwrap(parsed);
}

/** The JSON keys whose values include integers beyond Number.MAX_SAFE_INTEGER ("the root" for a root value). */
export function unsafeKeys(root: Shape): string[] {
  const keys = new Set<string>();
  const walk = (shape: Shape, label: string) => {
    if (shape.unsafe) keys.add(label);
    if (shape.items) walk(shape.items, label);
    for (const [key, prop] of shape.object?.props ?? []) walk(prop.shape, JSON.stringify(key));
  };
  walk(root, 'the root');
  return [...keys];
}

export function observe(shape: Shape, value: unknown): void {
  if (value === null) shape.null = true;
  else if (value instanceof NumberLiteral) {
    if (/[.eE]/.test(value.source)) shape.fraction = true;
    else {
      shape.integer = true;
      const n = BigInt(value.source);
      if (n < INT64_MIN || n > INT64_MAX) shape.big = widen(shape.big, n);
      if (n < -SAFE_MAX || n > SAFE_MAX) shape.unsafe = widen(shape.unsafe, n);
      else shape.safeInteger = true;
    }
  }
  else if (typeof value === 'boolean') shape.boolean = true;
  else if (typeof value === 'number') {
    if (Number.isInteger(value)) { shape.integer = true; shape.safeInteger = true; }
    else shape.fraction = true;
  } else if (typeof value === 'string') shape.string = true;
  else if (Array.isArray(value)) {
    shape.items ??= empty();
    for (const item of value) observe(shape.items, item);
  } else if (isObject(value)) {
    shape.object ??= { seen: 0, props: new Map() };
    shape.object.seen++;
    for (const [key, child] of Object.entries(value)) {
      let prop = shape.object.props.get(key);
      if (!prop) shape.object.props.set(key, (prop = { shape: empty(), seen: 0 }));
      prop.seen++;
      observe(prop.shape, child);
    }
  }
}

const isEmpty = (shape: Shape) =>
  !(shape.null || shape.boolean || shape.integer || shape.fraction || shape.string || shape.items || shape.object);

// ------------------------------------------------------------- TypeScript

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** JavaScript's global types and TypeScript's utility types, which a declaration named "Date" or "Record" would hide. */
export const JS_BUILTINS = 'Array ArrayBuffer AggregateError Atomics BigInt BigInt64Array BigUint64Array Boolean DataView Date Error EvalError FinalizationRegistry Float32Array Float64Array Function Generator Int8Array Int16Array Int32Array Intl Iterator JSON Map Math Number Object Promise Proxy RangeError ReferenceError Reflect RegExp Set SharedArrayBuffer String Symbol SyntaxError TypeError URIError Uint8Array Uint8ClampedArray Uint16Array Uint32Array WeakMap WeakRef WeakSet Record Partial Required Readonly Pick Omit Exclude Extract NonNullable ReturnType Parameters InstanceType Awaited Uppercase Lowercase Capitalize Uncapitalize PropertyKey ArrayLike PromiseLike Iterable ReadonlyArray'.split(' ');
/** Words a JavaScript or TypeScript declaration cannot be named (reserved words, and TypeScript's own type names). */
export const JS_KEYWORDS = new Set('break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with yield let static implements interface package private protected public await arguments eval undefined NaN Infinity any unknown never object string number boolean symbol bigint'.split(' '));

/** PascalCase across any separator, underscores included: billing_address becomes BillingAddress. */
function pascal(text: string): string {
  const name = text.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join('');
  return /^\p{L}/u.test(name) ? name : `_${name}`;
}

function toTypeScript(root: Shape, rootName: string): { text: string; renamed: string[] } {
  const builtins = new Set(JS_BUILTINS);
  const used = new Set<string>(JS_BUILTINS);
  const renamed: string[] = [];
  const declarations: string[] = [];
  const reserve = (wanted: string): string => {
    let name = wanted;
    for (let n = 2; used.has(name); n++) name = `${wanted}${n}`;
    used.add(name);
    if (name !== wanted && builtins.has(wanted)) renamed.push(`${name} (not ${wanted})`);
    return name;
  };
  const typeOf = (shape: Shape, hint: string): string => {
    const parts: string[] = [];
    if (shape.string) parts.push('string');
    // A reader that keeps them exact hands over integers beyond Number.MAX_SAFE_INTEGER as bigint, and the rest as numbers.
    if (shape.unsafe) parts.push(shape.fraction || shape.safeInteger ? 'number | bigint' : 'bigint');
    else if (shape.integer || shape.fraction) parts.push('number');
    if (shape.boolean) parts.push('boolean');
    if (shape.object) parts.push(declare(shape.object, hint));
    if (shape.items) {
      const item = typeOf(shape.items, `${hint}Item`);
      parts.push(item.includes(' | ') ? `(${item})[]` : `${item}[]`);
    }
    if (shape.null) parts.push('null');
    return parts.length ? parts.join(' | ') : 'unknown';
  };
  const declare = (object: NonNullable<Shape['object']>, hint: string): string => {
    const name = reserve(hint);
    const slot = declarations.push('') - 1;
    const lines = [...object.props].map(([key, prop]) => {
      const label = IDENTIFIER.test(key) ? key : JSON.stringify(key);
      return `  ${label}${prop.seen < object.seen ? '?' : ''}: ${typeOf(prop.shape, pascal(key))};`;
    });
    declarations[slot] = lines.length ? `export interface ${name} {\n${lines.join('\n')}\n}` : `export interface ${name} {}`;
    return name;
  };
  const plainObject = root.object && !(root.null || root.boolean || root.integer || root.fraction || root.string || root.items);
  if (plainObject) declare(root.object!, rootName);
  else {
    used.add(rootName);
    const slot = declarations.push('') - 1;
    declarations[slot] = `export type ${rootName} = ${typeOf(root, rootName)};`;
  }
  return { text: declarations.join('\n\n'), renamed };
}

export const jsonToTypescript: Engine = {
  id: 'json-to-typescript',
  params: {
    input: { type: 'text', description: 'A sample JSON document.', required: true },
    rootName: { type: 'string', description: 'Name of the top-level type; reserved words and built-in type names (string, class, Date) are refused.', default: 'Root' },
  },
  run({ input, rootName }) {
    if (!IDENTIFIER.test(rootName)) throw new ToolError('rootName must be a valid identifier, such as Root or ApiResponse');
    if (JS_KEYWORDS.has(rootName)) throw new ToolError(`rootName "${rootName}" is a reserved word or built-in type in TypeScript, so it cannot name an interface; pick another, such as Root or ApiResponse`);
    if (JS_BUILTINS.includes(rootName)) throw new ToolError(`rootName "${rootName}" would hide the built-in ${rootName} type; pick another, such as ${rootName}Data`);
    const shape = empty();
    observe(shape, parseSample(input));
    const generated = toTypeScript(shape, rootName);
    const renamedNote = generated.renamed.length ? `// Numbered so they do not clash with a built-in or imported name: ${generated.renamed.join(', ')}.\n\n` : '';
    const text = renamedNote + generated.text;
    const keys = unsafeKeys(shape);
    if (keys.length === 0) return { text };
    // JSON.parse rounds them before any reviver runs, but the reviver's context carries the source text (Node 21+, current browsers).
    const note = `// Integers beyond Number.MAX_SAFE_INTEGER in ${keys.join(', ')} are typed bigint, since JSON.parse would round them. Read them exactly with\n`
      + '// JSON.parse(text, (_key, value, context) => (Number.isInteger(value) && !Number.isSafeInteger(value) && /^-?\\d+$/.test(context?.source) ? BigInt(context.source) : value))\n'
      + '// and write them with JSON.stringify(value, (_key, item) => (typeof item === \'bigint\' ? JSON.rawJSON(item.toString()) : item)).';
    return { text: `${note}\n\n${text}` };
  },
};

// ------------------------------------------------------------ JSON Schema

function toSchema(shape: Shape): Record<string, unknown> {
  const options: Record<string, unknown>[] = [];
  if (shape.object) {
    const required = [...shape.object.props].filter(([, prop]) => prop.seen === shape.object!.seen).map(([key]) => key);
    options.push({
      type: 'object',
      properties: Object.fromEntries([...shape.object.props].map(([key, prop]) => [key, toSchema(prop.shape)])),
      ...(required.length ? { required } : {}),
    });
  }
  if (shape.items) options.push({ type: 'array', ...(isEmpty(shape.items) ? {} : { items: toSchema(shape.items) }) });
  if (shape.string) options.push({ type: 'string' });
  if (shape.fraction) options.push({ type: 'number' });
  else if (shape.integer) options.push({ type: 'integer' });
  if (shape.boolean) options.push({ type: 'boolean' });
  if (shape.null) options.push({ type: 'null' });
  if (options.length === 0) return {};
  if (options.length === 1) return options[0]!;
  if (options.every((option) => Object.keys(option).length === 1)) return { type: options.map((option) => option.type) };
  return { anyOf: options };
}

export const jsonSchema: Engine = {
  id: 'json-schema',
  params: {
    input: { type: 'text', description: 'A sample JSON document.', required: true },
  },
  run({ input }) {
    const shape = empty();
    observe(shape, parseSample(input));
    const schema = { $schema: 'https://json-schema.org/draft/2020-12/schema', ...toSchema(shape) };
    return { text: JSON.stringify(schema, null, 2), data: schema };
  },
};
