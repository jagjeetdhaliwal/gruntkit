import { ToolError, type Engine } from '../../registry.ts';
import { checkRegexTime, crlfLineAnchors, userRegExp } from '../patterns.ts';
import { joinLines, splitLines, wholeNumber } from './shared.ts';
import { maxOf } from '../extremes.ts';

export const findReplace: Engine = {
  id: 'find-replace',
  params: {
    input: { type: 'text', description: 'The text to search.', required: true },
    find: { type: 'string', description: 'What to look for: plain text, or a JavaScript regular expression when regular expressions are on.', required: true },
    replace: { type: 'string', description: 'The replacement. In regex mode $1, $<name> and $& refer to the match; otherwise it is inserted literally.', default: '' },
    regex: { type: 'boolean', label: 'Use a regular expression', description: 'Read "find" as a JavaScript regular expression, in Unicode mode; ^ and $ match at each line break (CRLF counts as one).', default: false },
    caseSensitive: { type: 'boolean', label: 'Match case', description: 'Match upper and lower case exactly.', default: true },
    wholeWord: { type: 'boolean', label: 'Whole words only', description: 'Only match when not touching a letter, digit or underscore on either side.', default: false },
    firstOnly: { type: 'boolean', label: 'Replace only the first match', description: 'Replace only the first match instead of all.', default: false },
  },
  async run({ input, find, replace, regex, caseSensitive, wholeWord, firstOnly }, platform) {
    if (find === '') throw new ToolError('Type what to find: "find" is empty.');
    let source: string = regex ? find : find.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&');
    if (wholeWord) source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`;
    const flags = `gmu${caseSensitive ? '' : 'i'}`;
    userRegExp(source, flags, '"find"');
    // ^ and $ treat CRLF as one line break (plain m-flag anchors also match between CR and LF).
    if (regex) source = crlfLineAnchors(source);
    const pattern = userRegExp(source, flags, '"find"');
    if (regex) await checkRegexTime(platform, [{ source, flags: pattern.flags, inputs: [input], what: '"find"' }]);
    const matches = [...(input as string).matchAll(pattern)].length;
    const target = firstOnly ? new RegExp(source, pattern.flags.replace('g', '')) : pattern;
    // In regex mode the replacement string keeps its $-references; otherwise it is inserted as written.
    const text: string = regex ? input.replace(target, replace) : input.replace(target, () => replace);
    const note = matches === 0 ? `No match for “${find}”: the text is unchanged.` : undefined;
    return { text, data: { replacements: firstOnly ? Math.min(1, matches) : matches }, ...(note ? { note } : {}) };
  },
};

const pads = ['none', 'space', 'zero'] as const;

export const lineNumbers: Engine = {
  id: 'line-numbers',
  params: {
    input: { type: 'text', description: 'The text.', required: true },
    mode: { type: 'enum', values: ['add', 'remove'], description: 'add: prefix each line with its number; remove: strip the leading number of each line with its separator character (. ) : |) and one following space or tab; a number with no separator is taken off only when the numbers count up line by line from below 1000, so lines starting 2024 and 2025 keep their years.', default: 'add' },
    start: { type: 'number', description: 'Number of the first line.', default: 1 },
    step: { type: 'number', description: 'Increase per line.', default: 1 },
    separator: { type: 'string', description: 'Text between the number and the line.', default: '. ' },
    pad: { type: 'enum', values: pads, description: 'Pad numbers on the left to the width of the widest one.', default: 'none' },
    skipBlank: { type: 'boolean', description: 'Leave blank lines unnumbered and do not count them.', default: false },
  },
  run({ input, mode, start, step, separator, pad, skipBlank }) {
    const split = splitLines(input);
    if (mode === 'remove') {
      // A bare number ("2024 was good") is content unless the numbers count up line by line, as numbering does;
      // otherwise only a number with its separator ("1. ", "2) ", "3: ", "4| ") is taken off.
      const leading = split.lines.map((line) => /^[ \t]*(\d+)/.exec(line)?.[1]).filter((n): n is string => n !== undefined).map(Number);
      const counting = leading.length > 1 && leading[0]! < 1000 && leading.every((n, i) => i === 0 || n === leading[i - 1]! + 1);
      const numbering = counting ? /^[ \t]*\d+[.):|]?[ \t]?/ : /^[ \t]*\d+[.):|][ \t]?/;
      return { text: joinLines(split.lines.map((line) => line.replace(numbering, '')), split) };
    }
    wholeNumber(start, 'start', -1_000_000_000, 1_000_000_000);
    wholeNumber(step, 'step', -1_000_000, 1_000_000);
    const numbered = split.lines.map((line) => !(skipBlank && line.trim() === ''));
    const labels: string[] = [];
    let next = start;
    for (const on of numbered) {
      labels.push(on ? String(next) : '');
      if (on) next += step;
    }
    const width = maxOf(labels.map((label) => label.length), 0);
    const out = split.lines.map((line, i) => {
      if (!numbered[i]) return line;
      const label = labels[i]!;
      const padded = pad === 'space' ? label.padStart(width, ' ')
        : pad === 'zero' ? (label.startsWith('-') ? `-${label.slice(1).padStart(width - 1, '0')}` : label.padStart(width, '0'))
        : label;
      return padded + separator + line;
    });
    return { text: joinLines(out, split), data: { numbered: numbered.filter(Boolean).length } };
  },
};

// No-break spaces: U+00A0, the figure space U+2007 and the narrow no-break space U+202F (French punctuation).
const NO_BREAK = new Set(['\u00a0', '\u2007', '\u202f']);
const SPACE_NAMES: Record<string, string> = { ' ': '·', '\t': '→' };

export const whitespaceShow: Engine = {
  id: 'whitespace-show',
  params: { input: { type: 'text', description: 'The text to inspect.', required: true } },
  run({ input }) {
    const data = { spaces: 0, tabs: 0, noBreakSpaces: 0, lf: 0, crlf: 0, cr: 0, other: 0, linesWithTrailingWhitespace: 0 };
    data.linesWithTrailingWhitespace = (input.split(/\r\n|\r|\n/) as string[]).filter((line) => /\s$/u.test(line)).length;
    const text = (input as string).replace(/\r\n|[\s​-‍⁠﻿]/gu, (ch) => {
      switch (ch) {
        case ' ': data.spaces++; return SPACE_NAMES[ch]!;
        case '\t': data.tabs++; return SPACE_NAMES[ch]!;
        case '\r\n': data.crlf++; return '␍␊\n';
        case '\n': data.lf++; return '␊\n';
        case '\r': data.cr++; return '␍\n';
        default:
          if (NO_BREAK.has(ch)) { data.noBreakSpaces++; return '⍽'; }
          data.other++; return `<U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}>`;
      }
    });
    return { text, data };
  },
};

// The standard passage, as individual words.
const LOREM = ('lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua '
  + 'enim ad minim veniam quis nostrud exercitation ullamco laboris nisi aliquip ex ea commodo consequat duis aute irure in '
  + 'reprehenderit voluptate velit esse cillum eu fugiat nulla pariatur excepteur sint occaecat cupidatat non proident sunt culpa '
  + 'qui officia deserunt mollit anim id est laborum').split(' ');
const OPENING = LOREM.slice(0, 8);

/** mulberry32: a small seeded generator, so the same seed always gives the same text. */
function generator(seed: number) {
  let state = seed >>> 0;
  return (bound: number) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) % bound;
  };
}

const sentenceOf = (words: string[]) => `${words.join(' ').replace(/^./, (ch) => ch.toUpperCase())}.`;

export const loremIpsum: Engine = {
  id: 'lorem-ipsum',
  params: {
    count: { type: 'number', description: 'How many units to produce.', default: 3 },
    unit: { type: 'enum', values: ['paragraphs', 'sentences', 'words'], description: 'What "count" counts.', default: 'paragraphs' },
    startWithLorem: { type: 'boolean', description: 'Begin with the words "Lorem ipsum dolor sit amet consectetur adipiscing elit".', default: true },
    seed: { type: 'number', description: 'Change this number for different text; the same number and options always give the same text.', default: 1 },
  },
  run({ count, unit, startWithLorem, seed }) {
    wholeNumber(count, 'count', 1, unit === 'words' ? 10_000 : 1_000);
    wholeNumber(seed, 'seed', 0, 0xffff_ffff);
    const next = generator(seed);
    const randomWords = (n: number) => Array.from({ length: n }, () => LOREM[next(LOREM.length)]!);
    let first = startWithLorem;
    const sentence = () => {
      const words = first ? [...OPENING] : randomWords(6 + next(9));
      first = false;
      return sentenceOf(words);
    };
    if (unit === 'words') {
      const words = [...(startWithLorem ? OPENING : []), ...randomWords(count)].slice(0, count);
      return { text: sentenceOf(words) };
    }
    if (unit === 'sentences') return { text: Array.from({ length: count }, sentence).join(' ') };
    const paragraphs = Array.from({ length: count }, () => Array.from({ length: 4 + next(4) }, sentence).join(' '));
    return { text: paragraphs.join('\n\n') };
  },
};
