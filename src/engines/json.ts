import { ToolError, type Engine } from '../registry.ts';
import { describeJsonError, locateJsonError } from './data/json-tools.ts';
import { assertJsonTextDepth } from './json-deep.ts';
import { exactNumber } from './json-number.ts';

/** Most characters a formatted document may have: deep nesting with indentation grows as depth squared. */
const MAX_OUTPUT = 100_000_000;
/** Most repeated keys listed. */
const MAX_REPEATS = 20;

interface Where { position?: number; line?: number; column?: number }

/** Line and column (1-based) of an offset. */
function lineColumn(input: string, position: number): { line: number; column: number } {
  const before = input.slice(0, position);
  return { line: before.split('\n').length, column: position - before.lastIndexOf('\n') };
}

/** Plain words for the usual slips; the scanner's own wording otherwise. */
function explain(input: string, position: number, message: string): string {
  if (input.trim() === '') return 'the input is empty';
  const found = input[position];
  let back = position - 1;
  while (back >= 0 && ' \t\r\n'.includes(input[back]!)) back--;
  if ((found === '}' || found === ']') && input[back] === ',') return `a trailing comma before "${found}"; remove the comma`;
  if (found === "'") return 'single quotes are not JSON; put strings and property names in double quotes';
  if (/property name/.test(message) && found !== undefined && /[A-Za-z_$]/.test(found)) return 'a property name must be in double quotes';
  if (/printable character/.test(message) && (found === '\n' || found === '\r')) return 'a string is not closed before the end of the line';
  if (/closing double quote/.test(message)) return 'a string is never closed';
  if (found === '/' && (input[position + 1] === '/' || input[position + 1] === '*')) return 'comments are not allowed in JSON';
  const parts = /^expected (.*) at line \d+, column \d+, found (.*)$/.exec(message);
  return parts ? `unexpected ${parts[2]}; expected ${parts[1]}` : message;
}

/** The line with the error, cut to about 60 characters around it, and a caret under the spot. */
function pointer(input: string, line: number, column: number): string {
  const text = input.split(/\r?\n|\r/)[line - 1] ?? '';
  const from = Math.max(0, column - 1 - 40);
  const shown = text.slice(from, column - 1 + 30);
  const lead = text.slice(from, column - 1).replace(/[^\t]/g, ' ');
  return `${from > 0 ? '...' : ''}${shown}\n${from > 0 ? '   ' : ''}${lead}^`;
}

/** Why the input is not JSON, worded the same in every browser, with where it is. */
function syntaxError(input: string, runtimeMessage: string): { message: string; where: Where } {
  const found = locateJsonError(input);
  if (found) {
    if (input.trim() === '') return { message: 'the input is empty', where: { position: found.position, line: found.line, column: found.column } };
    return { message: `line ${found.line}, column ${found.column}: ${explain(input, found.position, found.message)}`, where: { position: found.position, line: found.line, column: found.column } };
  }
  // The scanner agrees the text is JSON but the runtime does not: use the runtime's own words.
  const match = /position (\d+)/.exec(runtimeMessage);
  return { message: runtimeMessage, where: match ? { position: Number(match[1]), ...lineColumn(input, Number(match[1])) } : {} };
}

interface Container { close: '}' | ']'; items: Node[]; keys: string[] | null; names: string[] | null; seen: Map<string, number[]> | null }
type Node = string | Container;
export interface Repeat { key: string; lines: number[] }

/** Integer-like keys first in number order, then the rest in code-unit order: the order JavaScript objects keep. */
const INDEX_KEY = /^(0|[1-9]\d{0,9})$/;
function keyOrder(a: string, b: string): number {
  const ai = INDEX_KEY.test(a) && Number(a) < 2 ** 32 - 1, bi = INDEX_KEY.test(b) && Number(b) < 2 ** 32 - 1;
  if (ai !== bi) return ai ? -1 : 1;
  if (ai) return Number(a) - Number(b);
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Read valid JSON text into a tree that keeps every number as written (so big integers, 1.0, 1E2 and -0 come
 * out the same) and every member, repeated keys included. Strings are re-encoded the way JSON.stringify does.
 * Loops with an explicit stack, so any depth is fine.
 */
function readTree(input: string): { root: Node; repeats: Repeat[] } {
  const repeats: Repeat[] = [];
  const stack: Container[] = [];
  let root: Node | undefined;
  let line = 1;
  let pendingKey: string | undefined;
  const attach = (node: Node) => {
    const parent = stack[stack.length - 1];
    if (!parent) { root = node; return; }
    parent.items.push(node);
    if (parent.keys) parent.keys.push(pendingKey!);
    pendingKey = undefined;
  };
  for (let i = 0; i < input.length;) {
    const c = input[i]!;
    if (c === '\n') { line++; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r' || c === ',' || c === ':') { i++; continue; }
    if (c === '{' || c === '[') {
      const node: Container = c === '{'
        ? { close: '}', items: [], keys: [], names: [], seen: new Map() }
        : { close: ']', items: [], keys: null, names: null, seen: null };
      attach(node);
      stack.push(node);
      i++;
      continue;
    }
    if (c === '}' || c === ']') {
      const done = stack.pop()!;
      for (const [key, lines] of done.seen ?? []) if (lines.length > 1 && repeats.length < MAX_REPEATS) repeats.push({ key, lines });
      i++;
      continue;
    }
    let end = i + 1;
    if (c === '"') {
      while (input[end] !== '"') end += input[end] === '\\' ? 2 : 1;
      end++;
    } else while (end < input.length && !' \t\r\n,]}'.includes(input[end]!)) end++;
    const raw = input.slice(i, end);
    i = end;
    const parent = stack[stack.length - 1];
    if (c === '"') {
      const value = JSON.parse(raw) as string;
      const text = JSON.stringify(value);
      // In an object, a string with no key waiting is the key.
      if (parent?.keys && pendingKey === undefined) {
        pendingKey = text;
        parent.names!.push(value);
        const lines = parent.seen!.get(value);
        if (lines) lines.push(line);
        else parent.seen!.set(value, [line]);
        continue;
      }
      attach(text);
    } else attach(raw);
  }
  return { root: root!, repeats };
}

/** Print the tree with `indent` spaces per level (0: on one line), as JSON.stringify lays it out. */
function writeTree(root: Node, indent: number, sortKeys: boolean): string {
  interface Frame { node: Container; order: number[]; i: number; level: number }
  const out: string[] = [];
  let size = 0;
  const push = (text: string) => {
    size += text.length;
    if (size > MAX_OUTPUT) throw new ToolError(`The output would be over ${MAX_OUTPUT.toLocaleString('en-US')} characters (deep nesting indents every line further); use a smaller indent, or minify`);
    out.push(text);
  };
  const pad = (level: number): string => (indent ? `\n${' '.repeat(indent * level)}` : '');
  const stack: Frame[] = [];
  const write = (node: Node, level: number) => {
    if (typeof node === 'string') { push(node); return; }
    if (node.items.length === 0) { push(node.close === '}' ? '{}' : '[]'); return; }
    const order = node.items.map((_, k) => k);
    // Array.prototype.sort is stable, so repeated keys keep their order.
    if (sortKeys && node.names) order.sort((a, b) => keyOrder(node.names![a]!, node.names![b]!));
    push(node.close === '}' ? '{' : '[');
    stack.push({ node, order, i: 0, level });
  };
  write(root, 0);
  while (stack.length) {
    const frame = stack[stack.length - 1]!;
    if (frame.i === frame.order.length) {
      push(pad(frame.level) + frame.node.close);
      stack.pop();
      continue;
    }
    const k = frame.order[frame.i]!;
    push((frame.i > 0 ? ',' : '') + pad(frame.level + 1));
    if (frame.node.keys) push(frame.node.keys[k]! + (indent ? ': ' : ':'));
    frame.i++;
    write(frame.node.items[k]!, frame.level + 1);
  }
  return out.join('');
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Keys repeated within one object of valid JSON text, with the lines they are on (most JSON readers keep only the last). */
export function repeatedKeys(input: string): Repeat[] {
  return readTree(input).repeats;
}

/**
 * Read JSON keeping what JSON.parse loses: objects become Maps with their keys in written order (JavaScript
 * objects put integer-like keys first), and whole numbers too long for a double become ExactNumbers with
 * their digits. A repeated key keeps its first place and its last value, as with JSON.parse; `repeats` lists them.
 */
export function readJsonOrdered(input: string, label = 'JSON'): { value: unknown; repeats: Repeat[] } {
  try {
    JSON.parse(input);
  } catch (error) {
    throw new ToolError(`Invalid ${label}: ${describeJsonError(input) ?? (error as Error).message}`);
  }
  assertJsonTextDepth(input, `The ${label}`);
  const { root, repeats } = readTree(input);
  const convert = (node: Node): unknown => {
    if (typeof node !== 'string') {
      if (!node.names) return node.items.map(convert);
      const out = new Map<string, unknown>();
      node.items.forEach((item, i) => out.set(node.names![i]!, convert(item)));
      return out;
    }
    // Strings (already re-encoded), true, false and null; anything else is a number.
    return /^["tfn]/.test(node) ? JSON.parse(node) : exactNumber(node, label);
  };
  return { value: convert(root), repeats };
}

/** One sentence naming the repeated keys and their lines. */
export function repeatNote(repeats: Repeat[], kept: string): string {
  const list = repeats.slice(0, 5).map((r) => `${JSON.stringify(r.key)} (lines ${r.lines.join(', ')})`).join('; ');
  const more = repeats.length > 5 ? ` and ${repeats.length - 5} more` : '';
  return `${repeats.length === 1 ? 'A key is' : `${repeats.length} keys are`} repeated in the same object: ${list}${more}. ${kept}`;
}

export const json: Engine = {
  id: 'json',
  params: {
    input: { type: 'text', description: 'The JSON document.', required: true },
    mode: { type: 'enum', values: ['format', 'minify', 'validate'], description: 'What to do.', default: 'format' },
    indent: { type: 'number', description: 'Spaces per indent level (0-10).', default: 2 },
    sortKeys: { type: 'boolean', description: 'Sort object keys alphabetically.', default: false },
  },
  run({ input, mode, indent, sortKeys: sort }) {
    try {
      JSON.parse(input);
    } catch (error) {
      const { message, where } = syntaxError(input, (error as Error).message);
      if (mode === 'validate') {
        const shown = where.line !== undefined && input.trim() !== '' ? `\n${pointer(input, where.line, where.column!)}` : '';
        return { text: `invalid: ${message}${shown}`, data: { valid: false, error: message, ...where } };
      }
      throw new ToolError(`Invalid JSON: ${message}`);
    }
    // Numbers are printed as written, so big integers and spellings such as 1.0 or 1E2 are never changed.
    const { root, repeats } = readTree(input);
    const duplicates = repeats.length ? { duplicateKeys: repeats } : {};
    if (mode === 'validate') {
      if (!repeats.length) return { text: 'valid', data: { valid: true } };
      const lines = repeats.map((r) => `warning: key ${JSON.stringify(r.key)} is repeated in one object (lines ${r.lines.join(', ')})`);
      return {
        text: [`valid, with ${plural(repeats.length, 'repeated key')}; most JSON readers keep only the last value of a repeated key`, ...lines].join('\n'),
        data: { valid: true, ...duplicates },
      };
    }
    const spaces = Math.min(10, Math.max(0, Math.trunc(indent)));
    return {
      text: writeTree(root, mode === 'minify' ? 0 : spaces, sort),
      ...(repeats.length ? { data: duplicates, note: repeatNote(repeats, 'Every copy is kept as written, but most JSON readers keep only the last one.') } : {}),
    };
  },
};
