// JSON of any depth. JSON.parse reads deep nesting, but JSON.stringify and recursive walks use the
// call stack, so a document nested some thousands of levels deep overflows it. These helpers loop
// with an explicit stack instead, or measure the depth so a recursive tool can refuse cleanly.
import { ToolError } from '../registry.ts';
import { ExactNumber } from './json-number.ts';

/** Most characters a formatted document may have: deep nesting with indentation grows as depth squared. */
const MAX_OUTPUT = 100_000_000;

/**
 * The same text as JSON.stringify(value, null, indent) for parsed JSON (null, booleans, numbers, strings,
 * arrays and plain objects), at any depth. With sortKeys, object keys are in sorted order (integer-like keys
 * first, as JavaScript objects keep them). A Map is written as an object with its keys in Map order, and an
 * ExactNumber as its digits.
 */
export function stringifyJson(root: unknown, indent = 0, sortKeys = false): string {
  interface Frame { close: string; keys: string[] | null; items: unknown; i: number; level: number }
  const out: string[] = [];
  let size = 0;
  const push = (text: string) => {
    size += text.length;
    if (size > MAX_OUTPUT) throw new ToolError(`The output would be over ${MAX_OUTPUT.toLocaleString('en-US')} characters (deep nesting indents every line further); use a smaller indent, or minify`);
    out.push(text);
  };
  const pad = (level: number): string => (indent ? `\n${' '.repeat(indent * level)}` : '');
  const stack: Frame[] = [];
  const write = (value: unknown, level: number): void => {
    if (Array.isArray(value)) {
      if (value.length === 0) push('[]');
      else { push('['); stack.push({ close: ']', keys: null, items: value, i: 0, level }); }
    } else if (value instanceof ExactNumber) push(value.text);
    else if (value !== null && typeof value === 'object') {
      let keys = value instanceof Map ? [...(value as Map<string, unknown>).keys()] : Object.keys(value);
      if (sortKeys) keys = Object.keys(Object.fromEntries(keys.sort().map((key) => [key, 0])));
      if (keys.length === 0) push('{}');
      else { push('{'); stack.push({ close: '}', keys, items: value, i: 0, level }); }
    } else push(JSON.stringify(value) ?? 'null');
  };
  write(root, 0);
  while (stack.length) {
    const frame = stack[stack.length - 1]!;
    const count = frame.keys ? frame.keys.length : (frame.items as unknown[]).length;
    if (frame.i === count) {
      push(pad(frame.level) + frame.close);
      stack.pop();
      continue;
    }
    push((frame.i > 0 ? ',' : '') + pad(frame.level + 1));
    let value: unknown;
    if (frame.keys) {
      const key = frame.keys[frame.i]!;
      push(JSON.stringify(key) + (indent ? ': ' : ':'));
      value = frame.items instanceof Map ? frame.items.get(key) : (frame.items as Record<string, unknown>)[key];
    } else value = (frame.items as unknown[])[frame.i];
    frame.i++;
    write(value, frame.level + 1);
  }
  return out.join('');
}

/**
 * How deeply arrays and objects nest: 0 for a plain value, 1 for [1], 2 for [[1]]. Shared parts (YAML
 * aliases, say) are measured once, and a value that contains itself is Infinity deep.
 */
export function jsonDepth(root: unknown): number {
  if (root === null || typeof root !== 'object') return 0;
  interface Frame { node: object; children: unknown[]; i: number; deepest: number }
  const done = new Map<object, number>();
  const open = new Set<object>();
  const frame = (node: object): Frame => { open.add(node); return { node, children: Object.values(node), i: 0, deepest: 0 }; };
  const stack: Frame[] = [frame(root)];
  while (stack.length) {
    const top = stack[stack.length - 1]!;
    if (top.i === top.children.length) {
      stack.pop();
      open.delete(top.node);
      done.set(top.node, top.deepest + 1);
      if (stack.length) stack[stack.length - 1]!.deepest = Math.max(stack[stack.length - 1]!.deepest, top.deepest + 1);
      continue;
    }
    const child = top.children[top.i++];
    if (child === null || typeof child !== 'object') continue;
    if (open.has(child)) return Infinity;
    const known = done.get(child);
    if (known !== undefined) top.deepest = Math.max(top.deepest, known);
    else stack.push(frame(child));
  }
  return done.get(root)!;
}

/** Deepest nesting the recursive tools accept: far beyond real documents, well within the call stack. */
export const MAX_JSON_DEPTH = 1000;

/** The refusal for data nested deeper than MAX_JSON_DEPTH (depth: how deep it is, when known). */
export function tooDeepError(label: string, depth?: number): ToolError {
  if (depth === Infinity) return new ToolError(`${label} contains itself (an alias inside its own anchor), so it has no end`);
  const how = depth === undefined ? `more than ${MAX_JSON_DEPTH.toLocaleString('en-US')} levels deep` : `${depth.toLocaleString('en-US')} levels deep`;
  return new ToolError(`${label} is nested ${how}; this tool handles at most ${MAX_JSON_DEPTH.toLocaleString('en-US')} levels`);
}

/** Refuse a document nested deeper than MAX_JSON_DEPTH, before a recursive walk would overflow the stack. */
export function assertJsonDepth(value: unknown, label = 'The JSON'): void {
  const depth = jsonDepth(value);
  if (depth > MAX_JSON_DEPTH) throw tooDeepError(label, depth);
}

/**
 * A nesting counter for a recursive parser: call enter() as a level opens and leave() as it closes;
 * enter() refuses past MAX_JSON_DEPTH levels, long before the call stack would run out.
 */
export function depthGuard(label: string): { enter(): void; leave(): void } {
  let depth = 0;
  return {
    enter() { if (++depth > MAX_JSON_DEPTH) throw tooDeepError(label); },
    leave() { depth--; },
  };
}

/** How deeply brackets nest in JSON text (outside strings), without parsing it. */
export function jsonTextDepth(text: string): number {
  let depth = 0;
  let deepest = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x22) { // a string: skip to its closing quote
      for (i++; i < text.length && text.charCodeAt(i) !== 0x22; i++) if (text.charCodeAt(i) === 0x5c) i++;
    } else if (c === 0x5b || c === 0x7b) { if (++depth > deepest) deepest = depth; }
    else if (c === 0x5d || c === 0x7d) depth--;
  }
  return deepest;
}

/** Refuse JSON text nested deeper than MAX_JSON_DEPTH, before a recursive parse or walk would overflow the stack. */
export function assertJsonTextDepth(text: string, label = 'The JSON'): void {
  const depth = jsonTextDepth(text);
  if (depth > MAX_JSON_DEPTH) throw tooDeepError(label, depth);
}
