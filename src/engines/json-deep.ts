// JSON of any depth. JSON.parse reads deep nesting, but JSON.stringify and recursive walks use the
// call stack, so a document nested some thousands of levels deep overflows it. These helpers loop
// with an explicit stack instead, or measure the depth so a recursive tool can refuse cleanly.
import { ToolError } from '../registry.ts';

/** Most characters a formatted document may have: deep nesting with indentation grows as depth squared. */
const MAX_OUTPUT = 100_000_000;

/**
 * The same text as JSON.stringify(value, null, indent) for parsed JSON (null, booleans, numbers, strings,
 * arrays and plain objects), at any depth. With sortKeys, object keys are in sorted order (integer-like keys
 * first, as JavaScript objects keep them).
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
    } else if (value !== null && typeof value === 'object') {
      let keys = Object.keys(value);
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
      value = (frame.items as Record<string, unknown>)[key];
    } else value = (frame.items as unknown[])[frame.i];
    frame.i++;
    write(value, frame.level + 1);
  }
  return out.join('');
}

/** How deeply arrays and objects nest: 0 for a plain value, 1 for [1], 2 for [[1]]. */
export function jsonDepth(root: unknown): number {
  let deepest = 0;
  const stack: [unknown, number][] = [[root, 0]];
  while (stack.length) {
    const [value, depth] = stack.pop()!;
    if (value === null || typeof value !== 'object') continue;
    if (depth + 1 > deepest) deepest = depth + 1;
    for (const inner of Object.values(value)) if (inner !== null && typeof inner === 'object') stack.push([inner, depth + 1]);
  }
  return deepest;
}

/** Deepest nesting the recursive JSON tools accept: far beyond real documents, well within the call stack. */
export const MAX_JSON_DEPTH = 1000;

/** Refuse a document nested deeper than MAX_JSON_DEPTH, before a recursive walk would overflow the stack. */
export function assertJsonDepth(value: unknown, label = 'The JSON'): void {
  const depth = jsonDepth(value);
  if (depth > MAX_JSON_DEPTH) throw new ToolError(`${label} is nested ${depth.toLocaleString('en-US')} levels deep; this tool handles at most ${MAX_JSON_DEPTH.toLocaleString('en-US')} levels`);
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
  if (depth > MAX_JSON_DEPTH) throw new ToolError(`${label} is nested ${depth.toLocaleString('en-US')} levels deep; this tool handles at most ${MAX_JSON_DEPTH.toLocaleString('en-US')} levels`);
}
