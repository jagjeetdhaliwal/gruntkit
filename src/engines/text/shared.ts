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

let segmenter: Intl.Segmenter | null | undefined;
const graphemeSegmenter = (): Intl.Segmenter | null =>
  (segmenter ??= typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null);

/**
 * Split into user-perceived characters (extended grapheme clusters, UAX #29): "é" typed as e + accent,
 * a flag, an emoji with a skin tone or a ZWJ family, and CRLF each stay one unit. Every text tool
 * that counts, cuts, reverses or decorates characters goes through this. Falls back to code points
 * without Intl.Segmenter, keeping CRLF together.
 */
export function graphemes(text: string): string[] {
  const seg = graphemeSegmenter();
  if (seg) return Array.from(seg.segment(text), (s) => s.segment);
  return text.match(/\r\n|[\s\S]/gu) ?? [];
}

/** Number of user-perceived characters (see graphemes). */
export function graphemeCount(text: string): number {
  const seg = graphemeSegmenter();
  if (!seg) return graphemes(text).length;
  let count = 0;
  for (const _ of seg.segment(text)) count++;
  return count;
}

/**
 * Characters that continue a word: letters, digits and combining marks (the vowel signs and viramas of
 * Indic scripts, accents typed separately), and a ZWNJ or ZWJ between two of them (Persian and Indic
 * words). Every word-counting tool builds its pattern from these, so no script is shredded.
 */
export const WORD_BODY = String.raw`(?:[\p{L}\p{M}\p{N}]|[\u200c\u200d](?=[\p{L}\p{M}\p{N}]))*`;
/** One word: a letter or digit, then WORD_BODY; apostrophes and hyphens inside a word keep it whole. */
export const WORD_SOURCE = String.raw`[\p{L}\p{N}]${WORD_BODY}(?:['’-][\p{L}\p{N}]${WORD_BODY})*`;
/** WORD_SOURCE as a global pattern (use with matchAll or match). */
export const WORD_PATTERN = new RegExp(WORD_SOURCE, 'gu');
/** The words of a text, as written. Tools that count words normalise to NFC first, so "café" typed two ways is one word. */
export const wordsIn = (text: string): string[] => text.match(WORD_PATTERN) ?? [];

/** A random integer in [0, bound) without modulo bias. */
export function randomBelow(bound: number): number {
  const limit = Math.floor(0x1_0000_0000 / bound) * bound;
  const buffer = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buffer);
    if (buffer[0]! < limit) return buffer[0]! % bound;
  }
}
