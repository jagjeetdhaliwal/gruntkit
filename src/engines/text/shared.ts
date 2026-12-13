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

// East Asian Wide and Fullwidth characters (Unicode UAX #11): Hangul Jamo, CJK punctuation and ideographs,
// kana, Hangul syllables, fullwidth forms, Tangut, kana supplements and the supplementary ideograph planes.
const WIDE = /^[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{17000}-\u{18aff}\u{1b000}-\u{1b2ff}\u{20000}-\u{3fffd}]/u;
const VS16 = String.fromCharCode(0xfe0f);

/**
 * Columns the text takes in a monospace font: two for East Asian Wide and Fullwidth characters and
 * for emoji shown as emoji, none for a lone combining mark or control character, one otherwise.
 */
export function displayWidth(text: string): number {
  let width = 0;
  for (const g of graphemes(text)) {
    if (WIDE.test(g) || /\p{Emoji_Presentation}|\p{Regional_Indicator}/u.test(g) || (g.includes(VS16) && /\p{Extended_Pictographic}/u.test(g))) width += 2;
    else if (!/^[\p{M}\p{Cc}\p{Cf}]+$/u.test(g)) width += 1;
  }
  return width;
}

/**
 * Case-insensitive comparison key: full case folding as far as JavaScript offers it (upper-casing
 * first turns ß into SS, final ς into Σ and ligatures such as ﬁ into FI), in NFC so composed and
 * decomposed accents match.
 */
export function foldCase(text: string): string {
  return text.normalize('NFC').toUpperCase().toLowerCase().normalize('NFC');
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

/**
 * Drop Latin-style accents: the combining diacritics of U+0300 to U+036F on a Latin, Greek or Cyrillic
 * letter (café to cafe, Ελλάδα to Ελλαδα). Other marks are part of their letters and stay: the kana
 * voicing marks (が is not か), Indic vowel signs and viramas, Hangul. Compatibility forms are folded
 * (ﬁ to fi, full-width letters to ASCII) and the result is NFC.
 */
export function stripAccents(text: string): string {
  return text.normalize('NFKD').replace(/([\p{sc=Latin}\p{sc=Greek}\p{sc=Cyrillic}])[\u0300-\u036f]+/gu, '$1').normalize('NFC');
}

/**
 * The words of an identifier or phrase, for the case tools: split on spaces, punctuation and camelCase
 * boundaries (XMLParser is XML and Parser), with Latin-style accents dropped (see stripAccents).
 * Linear in the input: no pattern here backtracks over a long run of capitals.
 */
/** Latin letters that are not a base letter plus an accent, so stripAccents leaves them: their usual ASCII spelling. */
const FOLD: Record<string, string> = { ß: 'ss', ẞ: 'SS', æ: 'ae', Æ: 'AE', œ: 'oe', Œ: 'OE', ø: 'o', Ø: 'O', ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ð: 'd', Ð: 'D', þ: 'th', Þ: 'Th', ı: 'i', ħ: 'h', Ħ: 'H', ŧ: 't', Ŧ: 'T', ĸ: 'k', ŀ: 'l', Ŀ: 'L' };
const FOLDABLE = new RegExp(`[${Object.keys(FOLD).join('')}]`, 'g');

/** One-word-per-identifier text loses nothing by folding: Ærøskøbing becomes Aeroskobing, Straße becomes Strasse. */
export const foldLatin = (text: string): string => stripAccents(text).replace(FOLDABLE, (ch, at: number, all: string) => {
  const out = FOLD[ch]!;
  // A capital that becomes two letters takes the case of what follows: Ærø is Aero (one word), ÆRØ is AERO.
  return out.length > 1 && out === out.toUpperCase() && /\p{Ll}/u.test(all[at + 1] ?? '') ? out[0] + out.slice(1).toLowerCase() : out;
});

/** True when the text reads as prose (it has spaces or line breaks) rather than one identifier such as userAccountID. */
export const isProse = (text: string): boolean => /\s/.test(text.trim());

const WORD = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’][\p{L}\p{M}\p{N}]+)*/gu;
const upperFirst = (word: string): string => {
  const first = String.fromCodePoint(word.codePointAt(0) ?? 0x20);
  return first.toUpperCase() + word.slice(first.length);
};

/**
 * Title Case for prose, in place: each word gets a capital first letter and everything else (punctuation, accents,
 * line breaks, the rest of each word: iPhone, NASA) stays as typed. Text typed all in capitals is lowered first.
 */
export function titleProse(text: string): string {
  const base = /\p{Ll}/u.test(text) ? text : text.toLowerCase();
  return base.replace(WORD, upperFirst);
}

/**
 * Sentence case for prose, in place: lower case, then a capital at the start of each sentence and line, and the
 * pronoun I. Punctuation and line breaks stay. (Names lose their capitals, as in any sentence-case tool.)
 */
export function sentenceProse(text: string): string {
  return text.toLowerCase()
    .replace(/(?<![\p{L}\p{M}\p{N}'’])i(?=$|['’](?:m|ve|ll|d)(?![\p{L}\p{M}\p{N}])|[^\p{L}\p{M}\p{N}'’])/gmu, 'I')
    .replace(/(^|[.!?…][\s"'’”)\]]*\s|[\r\n]\s*)([^\p{L}\p{N}\n]*)(\p{L})/gu, (_, before: string, gap: string, letter: string) => before + gap + letter.toUpperCase());
}

export function caseWords(input: string): string[] {
  return foldLatin(input)
    .replace(/([\p{Ll}\p{N}])(?=\p{Lu})/gu, '$1 ')
    .replace(/(\p{Lu})(?=\p{Lu}\p{Ll})/gu, '$1 ')
    // A word starts with a letter or digit, so a lone mark (an emoji's variation selector) is not one.
    .match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) ?? [];
}

/** Upper-case the first character (a whole code point, so letters outside the BMP work) and lower-case the rest. */
export const capitalise = (word: string): string => {
  const first = String.fromCodePoint(word.codePointAt(0) ?? 0x20).trimStart();
  return first.toUpperCase() + word.slice(first.length).toLowerCase();
};

/** Scripts whose letters a ZWJ or ZWNJ joins or keeps apart on purpose (conjuncts, Persian half-spaces). */
const JOINING_SCRIPT = String.raw`\p{scx=Arabic}\p{scx=Syriac}\p{scx=Nko}\p{scx=Mongolian}\p{scx=Devanagari}\p{scx=Bengali}\p{scx=Gurmukhi}\p{scx=Gujarati}`
  + String.raw`\p{scx=Oriya}\p{scx=Tamil}\p{scx=Telugu}\p{scx=Kannada}\p{scx=Malayalam}\p{scx=Sinhala}\p{scx=Tibetan}\p{scx=Myanmar}\p{scx=Khmer}`;
// "(?![\s\S])" rather than "$": Firefox fails a character class matching an astral character just before a plain $
// (/[\u{1F468}x]$/u.test('\u{1F468}') is false when compiled through new Function or a module), and these sets hold some.
const END = String.raw`(?![\s\S])`;
const EMOJI_BEFORE = new RegExp(String.raw`[\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f]${END}`, 'u');
const JOINED_BEFORE = new RegExp(String.raw`[${JOINING_SCRIPT}]${END}`, 'u');
const JOINED_AFTER = new RegExp(String.raw`^[${JOINING_SCRIPT}]`, 'u');

/**
 * Remove zero-width joiners (U+200D) and non-joiners (U+200C) where they join nothing, keeping them
 * where they do: inside an emoji ZWJ sequence (a family of three), and between two letters or marks of a
 * script that uses them (Devanagari conjuncts, Persian half-spaces). `which` limits the characters removed.
 */
export function removeStrayJoiners(text: string, which: RegExp = /[\u200c\u200d]/g): string {
  return text.replace(which, (joiner: string, at: number) => {
    const before = text.slice(Math.max(0, at - 2), at);
    const after = text.slice(at + 1, at + 3);
    if (JOINED_BEFORE.test(before) && JOINED_AFTER.test(after)) return joiner;
    if (joiner === '\u200d' && EMOJI_BEFORE.test(before) && /^\p{Extended_Pictographic}/u.test(after)) return joiner;
    return '';
  });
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
