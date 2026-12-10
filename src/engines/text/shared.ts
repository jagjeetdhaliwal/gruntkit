import { ToolError } from '../../registry.ts';

export interface SplitText {
  lines: string[];
  /** The first line ending found in the input, reused when joining. */
  eol: string;
  /** Whether the input ended with a line ending. */
  trailing: boolean;
}

/** Split into lines without inventing an empty last line for a trailing newline. */
export function splitLines(input: string): SplitText {
  const eol = /\r\n|\r|\n/.exec(input)?.[0] ?? '\n';
  const lines = input.split(/\r\n|\r|\n/);
  const trailing = lines.length > 1 && lines[lines.length - 1] === '';
  if (trailing) lines.pop();
  return { lines, eol, trailing };
}

export function joinLines(lines: string[], from: SplitText): string {
  if (lines.length === 0) return '';
  return lines.join(from.eol) + (from.trailing ? from.eol : '');
}

/** Compare by Unicode code point (plain `<` compares UTF-16 units). */
export function compareCodePoints(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) {
    const d = x[i]!.codePointAt(0)! - y[i]!.codePointAt(0)!;
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

export function wholeNumber(value: number, name: string, min: number, max: number): number {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ToolError(`"${name}" must be a whole number from ${min} to ${max}`);
  }
  return value;
}

/** Number of user-perceived characters; falls back to code points without Intl.Segmenter. */
export function graphemeCount(text: string): number {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    let count = 0;
    for (const _ of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)) count++;
    return count;
  }
  return [...text].length;
}

/** A random integer in [0, bound) without modulo bias. */
export function randomBelow(bound: number): number {
  const limit = Math.floor(0x1_0000_0000 / bound) * bound;
  const buffer = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buffer);
    if (buffer[0]! < limit) return buffer[0]! % bound;
  }
}
