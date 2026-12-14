import { ToolError, type Engine } from '../../registry.ts';
import { assertExactNumbers } from '../json-number.ts';
import { assertJsonDepth, MAX_JSON_DEPTH, tooDeepError } from '../json-deep.ts';

/** Where a JSON syntax error is: 0-based offset, 1-based line and column, and what was expected there. */
export interface JsonErrorAt { message: string; position: number; line: number; column: number }

/**
 * Find where and why `input` is not JSON, in the same words in every JavaScript engine (each engine
 * words its own JSON.parse errors differently, and some give no position). Loops with an explicit
 * stack, so nesting of any depth is fine. Returns null if no syntax error is found.
 */
export function locateJsonError(input: string): JsonErrorAt | null {
  let at = 0;
  const lineColumn = (i: number) => {
    const before = input.slice(0, i);
    return { line: before.split('\n').length, column: i - before.lastIndexOf('\n') };
  };
  class Fail extends Error {
    position: number;
    constructor(message: string, position: number) { super(message); this.position = position; }
  }
  const fail = (what: string, i = at): never => {
    const { line, column } = lineColumn(i);
    throw new Fail(i >= input.length ? `unexpected end of input; expected ${what}` : `expected ${what} at line ${line}, column ${column}, found ${JSON.stringify(input[i])}`, i);
  };
  const space = () => { while (at < input.length && ' \t\n\r'.includes(input[at]!)) at++; };
  const literal = (word: string) => {
    for (let k = 0; k < word.length; k++) if (input[at + k] !== word[k]) fail(`"${word}"`, at + k);
    at += word.length;
  };
  const string = () => {
    at++;
    for (;;) {
      if (at >= input.length) fail('a closing double quote');
      const c = input.charCodeAt(at);
      if (c === 0x22) { at++; return; }
      if (c < 0x20) fail('a printable character or an escape such as \\n');
      if (c === 0x5c) {
        const next = input[at + 1];
        if (next === 'u') {
          for (let k = 2; k < 6; k++) if (!/[0-9a-fA-F]/.test(input[at + k] ?? '')) fail('four hex digits after \\u', at + k);
          at += 6;
        } else if (next !== undefined && '"\\/bfnrt'.includes(next)) at += 2;
        else fail('a valid escape after a backslash', at + 1);
      } else at++;
    }
  };
  const digits = () => {
    if (!/[0-9]/.test(input[at] ?? '')) fail('a digit');
    while (/[0-9]/.test(input[at] ?? '')) at++;
  };
  const number = () => {
    if (input[at] === '-') at++;
    if (input[at] === '0') at++;
    else digits();
    if (input[at] === '.') { at++; digits(); }
    if (input[at] === 'e' || input[at] === 'E') {
      at++;
      if (input[at] === '+' || input[at] === '-') at++;
      digits();
    }
  };
  const key = () => {
    space();
    if (input[at] !== '"') fail('a property name in double quotes');
    string(); space();
    if (input[at] !== ':') fail('":" after a property name');
    at++;
  };
  /** One value; the open arrays and objects are on `open`, so depth costs no call stack. */
  const value = (): void => {
    const open: string[] = [];
    for (;;) {
      space();
      const c = input[at];
      if (c === '{') {
        at++; space();
        if (input[at] !== '}') { open.push('}'); key(); continue; }
        at++;
      } else if (c === '[') {
        at++; space();
        if (input[at] !== ']') { open.push(']'); continue; }
        at++;
      } else if (c === '"') string();
      else if (c === 't') literal('true');
      else if (c === 'f') literal('false');
      else if (c === 'n') literal('null');
      else if (c === '-' || /[0-9]/.test(c ?? '')) number();
      else fail('a value');
      // A value is complete: close what it completes, or move on to the next item.
      for (;;) {
        const close = open[open.length - 1];
        if (!close) return;
        space();
        if (input[at] === ',') { at++; if (close === '}') key(); break; }
        if (input[at] === close) { at++; open.pop(); continue; }
        fail(`"," or "${close}"`);
      }
    }
  };
  try {
    value(); space();
    if (at < input.length) fail('the end of the input');
    return null;
  } catch (error) {
    if (error instanceof Fail) return { message: error.message, position: error.position, ...lineColumn(error.position) };
    throw error;
  }
}

/** Describe where and why `input` is not JSON (see locateJsonError), or null if it is. */
export function describeJsonError(input: string): string | null {
  return locateJsonError(input)?.message ?? null;
}

export function parseJson(input: string, label = 'JSON'): unknown {
  let value: unknown;
  try {
    value = JSON.parse(input);
  } catch (error) {
    throw new ToolError(`Invalid ${label}: ${describeJsonError(input) ?? (error as Error).message}`);
  }
  assertExactNumbers(input, label);
  return value;
}

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Define an own property, so a "__proto__" key is data like any other. */
export function setOwn(target: object, key: string | number, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

const PLAIN_KEY = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

export type PathPart = string | number;

/** `a.b[0]["odd key"]`: dots for identifier-like keys, JSON strings in brackets for the rest. */
export function formatPath(parts: readonly PathPart[]): string {
  let path = '';
  for (const part of parts) {
    if (typeof part === 'number') path += `[${part}]`;
    else if (PLAIN_KEY.test(part)) path += path === '' ? part : `.${part}`;
    else path += `[${JSON.stringify(part)}]`;
  }
  return path;
}

/**
 * Read a path written by formatPath, or by other flatteners: between dots any characters but "." and "["
 * make a key (a.content-type, a.user name, a.é); a dot segment of digits with no leading zero (tags.0) is an
 * array index, as lodash and flat write them. A key with a "." or "[" in it, or a digit key, goes in quotes
 * and brackets: a["x.y"], a["0"].
 */
export function parsePath(path: string): PathPart[] {
  const parts: PathPart[] = [];
  const fail = (why: string): never => {
    throw new ToolError(`Bad path ${JSON.stringify(path)}: ${why}. Paths look like a.b[0], tags.0 or a["odd.key"]`);
  };
  let i = 0;
  while (i < path.length) {
    if (path[i] === '[') {
      if (path[i + 1] === '"') {
        let end = i + 2;
        while (end < path.length && path[end] !== '"') end += path[end] === '\\' ? 2 : 1;
        if (end >= path.length || path[end + 1] !== ']') fail('a quoted key is not closed with "]');
        let key: unknown;
        try { key = JSON.parse(path.slice(i + 1, end + 1)); } catch { fail('a quoted key is not a valid JSON string'); }
        parts.push(key as string);
        i = end + 2;
      } else {
        const match = /^\[(0|[1-9]\d*)\]/.exec(path.slice(i));
        if (!match) fail(`at position ${i + 1}, brackets must hold an array index (a whole number) or a key in double quotes`);
        parts.push(Number(match![1]));
        i += match![0].length;
      }
    } else {
      if (parts.length > 0) {
        if (path[i] !== '.') fail(`"${path[i]}" at position ${i + 1} must follow a dot or go inside brackets`);
        i++;
      }
      const match = /^[^.[]+/.exec(path.slice(i));
      if (!match) fail(`the key at position ${i + 1} is empty; write an empty key as [""]`);
      const key = match![0];
      parts.push(/^(?:0|[1-9]\d*)$/.test(key) && key.length < 16 ? Number(key) : key);
      i += key.length;
    }
  }
  return parts;
}

function flatten(value: unknown, parts: PathPart[], out: Record<string, unknown>): void {
  const entries: [PathPart, unknown][] | undefined = Array.isArray(value)
    ? value.map((item, i) => [i, item])
    : isObject(value) ? Object.entries(value) : undefined;
  if (!entries || entries.length === 0) {
    setOwn(out, formatPath(parts), value);
    return;
  }
  for (const [key, child] of entries) {
    parts.push(key);
    flatten(child, parts, out);
    parts.pop();
  }
}

function unflatten(flat: Record<string, unknown>): unknown {
  const paths = Object.keys(flat);
  if (paths.includes('')) {
    if (paths.length > 1) throw new ToolError('The empty path "" stands for the whole document, so it must be the only key');
    return flat[''];
  }
  if (paths.length === 0) return {};
  const built = new WeakSet<object>();
  const make = (part: PathPart): object => {
    const container = typeof part === 'number' ? [] : {};
    built.add(container);
    return container;
  };
  let root: object | undefined;
  for (const path of paths) {
    const parts = parsePath(path);
    if (parts.length > MAX_JSON_DEPTH) throw tooDeepError(`The path ${JSON.stringify(path.slice(0, 40))}...`, parts.length);
    const conflict = (): never => {
      throw new ToolError(`Path ${JSON.stringify(path)} conflicts with another path: the same place cannot be both a value and a container, or both an array and an object`);
    };
    root ??= make(parts[0]!);
    let node: object = root;
    parts.forEach((part, depth) => {
      if (Array.isArray(node) !== (typeof part === 'number')) conflict();
      // Arrays must be dense, so no index can reach the number of paths. Small gaps are named precisely by
      // checkDense below; a huge index is refused here, before the gap check walks millions of slots (and
      // 2^32 - 1 and up, which JavaScript keeps as a plain property and drops from the array).
      if (typeof part === 'number' && part >= paths.length && part >= 1_000_000) {
        throw new ToolError(`Index ${part} at "${formatPath(parts.slice(0, depth + 1))}" leaves a gap: with ${paths.length} path${paths.length === 1 ? '' : 's'}, array indexes must run from 0 without gaps`);
      }
      const holder = node as Record<PathPart, unknown>;
      const exists = Object.hasOwn(holder, part);
      if (depth === parts.length - 1) {
        if (exists) conflict();
        setOwn(holder, part, flat[path]);
        return;
      }
      if (!exists) setOwn(holder, part, make(parts[depth + 1]!));
      const next = holder[part];
      if (typeof next !== 'object' || next === null || !built.has(next)) conflict();
      node = next as object;
    });
  }
  const checkDense = (node: unknown, parts: PathPart[]): void => {
    if (typeof node !== 'object' || node === null || !built.has(node)) return;
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        if (!(i in node)) throw new ToolError(`The array at "${formatPath(parts)}" has no index ${i}; array indexes must run from 0 without gaps (a digit key such as a.200 is read as an index: write a["200"] to keep it a key)`);
      }
    }
    for (const [key, child] of Object.entries(node)) checkDense(child, [...parts, Array.isArray(node) ? Number(key) : key]);
  };
  checkDense(root, []);
  return root;
}

const clampIndent = (indent: number) => Math.min(10, Math.max(0, Math.trunc(indent)));

export const jsonFlatten: Engine = {
  id: 'json-flatten',
  params: {
    input: { type: 'text', description: 'The JSON document.', required: true },
    op: { type: 'enum', values: ['flatten', 'unflatten'], description: 'Direction.', required: true },
    indent: { type: 'number', description: 'Spaces per indent level in the output (0-10; a larger number counts as 10, a fraction is cut to a whole number).', default: 2 },
  },
  run({ input, op, indent }) {
    const parsed = parseJson(input);
    assertJsonDepth(parsed);
    if (op === 'flatten') {
      if (typeof parsed !== 'object' || parsed === null) throw new ToolError('Paste a JSON object or array to flatten; a single value has nothing to flatten');
      const out: Record<string, unknown> = {};
      flatten(parsed, [], out);
      return { text: JSON.stringify(out, null, clampIndent(indent)), data: { keys: Object.keys(out).length } };
    }
    if (!isObject(parsed)) throw new ToolError('Expected a JSON object whose keys are paths such as "a.b[0]"');
    return { text: JSON.stringify(unflatten(parsed), null, clampIndent(indent)) };
  },
};

const ESCAPES = '"\\/bfnrt';

/** Refuse what JSON.parse would, naming the character, where it is (in `input`) and how to write it. */
function checkStringBody(input: string, start: number, end: number): void {
  const at = (i: number) => {
    const before = input.slice(0, i);
    const line = before.split('\n').length;
    const column = i - before.lastIndexOf('\n');
    return line > 1 ? `line ${line}, column ${column}` : `column ${column}`;
  };
  const fail = (why: string): never => { throw new ToolError(`Not a valid JSON string body: ${why}`); };
  for (let i = start; i < end; i++) {
    const c = input[i]!;
    if (c === '"') fail(`unescaped " at ${at(i)}; write \\" instead`);
    const code = c.charCodeAt(0);
    if (code < 0x20) {
      const named: Record<string, string> = { '\n': 'a line break', '\r': 'a carriage return', '\t': 'a tab' };
      const escape = JSON.stringify(c).slice(1, -1);
      fail(`${named[c] ?? `control character U+${code.toString(16).toUpperCase().padStart(4, '0')}`} at ${at(i)}; write ${escape} instead`);
    }
    if (c !== '\\') continue;
    const next = input[i + 1];
    if (i + 1 >= end) fail(`a lone backslash at ${at(i)} ends the text; write \\\\ for a backslash`);
    if (next === 'u') {
      if (!/^[0-9a-fA-F]{4}$/.test(input.slice(i + 2, Math.min(i + 6, end)))) fail(`\\u at ${at(i)} must be followed by four hex digits`);
      i += 5;
    } else if (ESCAPES.includes(next!)) i++;
    else fail(`\\${next} at ${at(i)} is not a JSON escape; the escapes are \\" \\\\ \\/ \\b \\f \\n \\r \\t and \\uXXXX (write \\\\ for a backslash)`);
  }
}

export const jsonString: Engine = {
  id: 'json-string',
  params: {
    input: { type: 'text', description: 'The text to escape, or the escaped text to decode.', required: true },
    op: { type: 'enum', values: ['escape', 'unescape'], description: 'Direction.', required: true },
    quotes: { type: 'boolean', description: 'Wrap the result in double quotes, making a complete JSON string literal.', default: false },
  },
  run({ input, op, quotes }) {
    if (op === 'escape') {
      const literal = JSON.stringify(input);
      return { text: quotes ? literal : literal.slice(1, -1) };
    }
    // A whole literal "..." is read without its quotes; otherwise the input is the body as it stands.
    const body = input.trim();
    const quoted = body.length >= 2 && body.startsWith('"') && body.endsWith('"');
    const start = quoted ? input.indexOf(body) + 1 : 0;
    const end = quoted ? start + body.length - 2 : input.length;
    checkStringBody(input, start, end);
    return { text: JSON.parse(`"${input.slice(start, end)}"`) as string };
  },
};

// ------------------------------------------------------------------- diff

function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, i) => equal(item, b[i]));
  if (isObject(a) && isObject(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && equal(a[key], b[key]));
  }
  return false;
}

type Change =
  | { op: 'add'; path: string; after: unknown }
  | { op: 'remove'; path: string; before: unknown }
  | { op: 'change'; path: string; before: unknown; after: unknown };

function diff(before: unknown, after: unknown, parts: PathPart[], changes: Change[]): void {
  const path = () => `$${parts.length && typeof parts[0] === 'string' && PLAIN_KEY.test(parts[0]) ? '.' : ''}${formatPath(parts)}`;
  const visit = (key: PathPart, inBefore: boolean, inAfter: boolean, a: unknown, b: unknown) => {
    parts.push(key);
    if (inBefore && inAfter) diff(a, b, parts, changes);
    else if (inBefore) changes.push({ op: 'remove', path: path(), before: a });
    else changes.push({ op: 'add', path: path(), after: b });
    parts.pop();
  };
  if (Array.isArray(before) && Array.isArray(after)) {
    for (let i = 0; i < Math.max(before.length, after.length); i++) visit(i, i < before.length, i < after.length, before[i], after[i]);
  } else if (isObject(before) && isObject(after)) {
    const keys = [...Object.keys(before), ...Object.keys(after).filter((key) => !Object.hasOwn(before, key))];
    for (const key of keys) {
      const inBefore = Object.hasOwn(before, key), inAfter = Object.hasOwn(after, key);
      visit(key, inBefore, inAfter, inBefore ? before[key] : undefined, inAfter ? after[key] : undefined);
    }
  } else if (!equal(before, after)) changes.push({ op: 'change', path: path(), before, after });
}

export const jsonDiff: Engine = {
  id: 'json-diff',
  params: {
    before: { type: 'text', description: 'The original JSON document.', required: true },
    after: { type: 'text', description: 'The changed JSON document.', required: true },
  },
  run({ before, after }) {
    const changes: Change[] = [];
    const a = parseJson(before, 'JSON in "before"');
    const b = parseJson(after, 'JSON in "after"');
    // The comparison recurses: refuse nesting that would overflow the call stack.
    assertJsonDepth(a, 'The JSON in "before"');
    assertJsonDepth(b, 'The JSON in "after"');
    diff(a, b, [], changes);
    const count = (op: Change['op']) => changes.filter((change) => change.op === op).length;
    const data = { identical: changes.length === 0, added: count('add'), removed: count('remove'), changed: count('change'), changes };
    const lines = changes.map((change) => {
      if (change.op === 'add') return `+ ${change.path}: ${JSON.stringify(change.after)}`;
      if (change.op === 'remove') return `- ${change.path}: ${JSON.stringify(change.before)}`;
      return `~ ${change.path}: ${JSON.stringify(change.before)} -> ${JSON.stringify(change.after)}`;
    });
    return { text: changes.length === 0 ? 'identical' : lines.join('\n'), data };
  },
};
