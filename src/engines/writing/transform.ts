// Small text transformations: invisible characters, repeating, reversing, line
// prefixes, wrapping, columns, filtering, chunking, and removing punctuation,
// accents or Unicode differences.
import { capitalised } from '../../value-labels.ts';
import { ToolError, type Engine } from '../../registry.ts';
import { graphemes, joinLines, splitLines, stripAccents } from '../text/shared.ts';
import { maxOf } from '../extremes.ts';
import { checkRegexTime, userRegExp } from '../patterns.ts';

const whole = (value: number, name: string, min: number, max: number): number => {
  if (!Number.isInteger(value) || value < min || value > max) throw new ToolError(`"${name}" must be a whole number from ${min} to ${max}`);
  return value;
};

/** Turn \n, \t and \\ typed in a short option into the characters. */
export const unescape = (value: string): string => value.replace(/\\(n|t|r|\\)/g, (_, c: string) => ({ n: '\n', t: '\t', r: '\r', '\\': '\\' })[c]!);

// ----- invisible characters -----

export const INVISIBLE: Record<string, { char: string; name: string; note: string }> = {
  'hangul-filler': { char: 'ㅤ', name: 'Hangul filler', note: 'shows as a blank space; accepted as a name in many games and apps' },
  'braille-blank': { char: '⠀', name: 'Braille pattern blank', note: 'a blank cell as wide as a letter; rarely stripped' },
  'zero-width-space': { char: '​', name: 'zero width space', note: 'takes up no width; often removed by apps' },
  'no-break-space': { char: ' ', name: 'no-break space', note: 'looks like a normal space but is not trimmed by some apps' },
  'en-quad': { char: ' ', name: 'en quad', note: 'a wide space' },
  'em-space': { char: ' ', name: 'em space', note: 'a space as wide as the letter M' },
  'ideographic-space': { char: '　', name: 'ideographic space', note: 'a full-width space' },
  'word-joiner': { char: '⁠', name: 'word joiner', note: 'takes up no width' },
};

export const invisibleText: Engine = {
  id: 'invisible-text',
  params: {
    kind: { type: 'enum', values: Object.keys(INVISIBLE), description: 'Which blank character to use. Apps differ in which ones they accept, so try another if one is rejected.', default: 'hangul-filler', valueLabels: Object.fromEntries(Object.entries(INVISIBLE).map(([key, { char, name }]) => [key, `${capitalised(name)} (U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')})`])) },
    count: { type: 'number', description: 'How many characters, 1 to 10000.', default: 1 },
  },
  run({ kind, count }) {
    whole(count, 'count', 1, 10_000);
    const entry = INVISIBLE[kind]!;
    const code = `U+${entry.char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;
    // The result cannot be seen, so the note says what is there to copy.
    const note = `${count} \u00d7 ${entry.name} (${code}) ready, invisible by design: use Copy result. It ${entry.note}.`;
    return { text: entry.char.repeat(count), data: { character: entry.name, code, count, note: entry.note }, note };
  },
};

// ----- repeat -----

const MAX_OUTPUT = 5_000_000;

export const textRepeat: Engine = {
  id: 'text-repeat',
  params: {
    input: { type: 'text', description: 'The text to repeat.', required: true },
    count: { type: 'number', description: 'How many times, 1 to 100000.', default: 10 },
    separator: { type: 'string', description: 'Put between the copies; \\n is a new line, \\t a tab. Empty puts nothing between them.', default: '\\n' },
    numbered: { type: 'boolean', description: 'Start each copy with its number, as in "1. ".', default: false },
  },
  run({ input, count, separator, numbered }) {
    whole(count, 'count', 1, 100_000);
    const sep = unescape(separator);
    const size = (input.length + sep.length + (numbered ? 8 : 0)) * count;
    if (size > MAX_OUTPUT) throw new ToolError(`The result would be over ${MAX_OUTPUT.toLocaleString('en')} characters; lower "count"`);
    const copies = Array.from({ length: count }, (_, i) => (numbered ? `${i + 1}. ${input}` : input));
    const text = copies.join(sep);
    return { text, data: { count, characters: [...text].length } };
  },
};

// ----- reverse and mirror -----

// Mirror-image look-alikes for ASCII letters and brackets, read right to left.
const MIRROR: Record<string, string> = {
  a: 'ɒ', b: 'd', c: 'ɔ', d: 'b', e: 'ɘ', f: 'ꟻ', g: 'ϱ', h: 'ʜ', i: 'i', j: 'į', k: 'ʞ', l: 'l', m: 'm', n: 'ᴎ', o: 'o', p: 'q', q: 'p',
  r: 'ɿ', s: 'ꙅ', t: 'ƚ', u: 'u', v: 'v', w: 'w', x: 'x', y: 'y', z: 'z',
  A: 'A', B: 'ᙠ', C: 'Ɔ', D: 'ᗡ', E: 'Ǝ', F: 'ꟻ', G: 'Ꭾ', H: 'H', I: 'I', J: 'Ⴑ', K: 'ꓘ', L: '⅃', M: 'M', N: 'И', O: 'O', P: 'ꟼ', Q: 'Ọ',
  R: 'Я', S: 'Ꙅ', T: 'T', U: 'U', V: 'V', W: 'W', X: 'X', Y: 'Y', Z: 'Ƹ',
  '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '<': '>', '>': '<', '/': '\\', '\\': '/', '?': '⸮', '&': '⅋', '3': 'Ɛ', '7': '߈',
};

export const reverseText: Engine = {
  id: 'reverse-text',
  params: {
    input: { type: 'text', description: 'The text to reverse.', required: true },
    mode: {
      type: 'enum', values: ['characters', 'words', 'letters-in-words', 'mirror'],
      description: 'characters: the whole text back to front; words: the word order on each line; letters-in-words: each word spelt backwards in place; mirror: back to front with mirror-image look-alike letters.',
      default: 'characters',
    },
  },
  run({ input, mode }) {
    const split = splitLines(input);
    let text: string;
    switch (mode) {
      case 'words':
        text = joinLines(split.lines.map((line) => {
          const lead = /^\s*/.exec(line)![0];
          return lead + line.trim().split(/(\s+)/).reverse().join('');
        }), split);
        break;
      case 'letters-in-words':
        text = input.replace(/[\p{L}\p{N}\p{M}'’]+/gu, (word: string) => graphemes(word).reverse().join(''));
        break;
      case 'mirror':
        text = joinLines(split.lines.map((line) => graphemes(line).reverse().map((g) => MIRROR[g] ?? g).join('')), split);
        break;
      default:
        text = graphemes(input).reverse().join('');
    }
    return { text };
  },
};

// ----- prefix and suffix -----

export const prefixSuffix: Engine = {
  id: 'prefix-suffix',
  params: {
    input: { type: 'text', description: 'The text, one item per line.', required: true },
    prefix: { type: 'string', description: 'Put at the start of each line. {n} is replaced by the line\'s number.', default: '' },
    suffix: { type: 'string', description: 'Put at the end of each line. {n} is replaced by the line\'s number.', default: '' },
    skipEmpty: { type: 'boolean', description: 'Leave empty lines as they are, and do not count them for {n}.', default: true },
    start: { type: 'number', description: 'The first number for {n}.', default: 1 },
  },
  run({ input, prefix, suffix, skipEmpty, start }) {
    if (!Number.isInteger(start)) throw new ToolError('"start" must be a whole number');
    const split = splitLines(input);
    let n = start;
    let changed = 0;
    const lines = split.lines.map((line) => {
      if (skipEmpty && line.trim() === '') return line;
      const fill = (template: string) => template.replace(/\{n\}/g, String(n));
      const out = fill(prefix) + line + fill(suffix);
      n++;
      changed++;
      return out;
    });
    return { text: joinLines(lines, split), data: { changed } };
  },
};

// ----- wrap -----

/** Break one line into lines of at most `width` characters, at spaces where possible. */
function wrapLine(line: string, width: number, breakWords: boolean): string[] {
  const indent = /^[ \t]*/.exec(line)![0];
  const words = line.slice(indent.length).split(/[ \t]+/).filter(Boolean);
  if (words.length === 0) return [line.replace(/[ \t]+$/, '')];
  const room = Math.max(1, width - indent.length);
  const out: string[] = [];
  // Widths are counted in graphemes, so an accent typed as a separate mark or an emoji sequence is one character.
  let current = '';
  let currentWidth = 0;
  const push = () => { if (current) out.push(indent + current); current = ''; currentWidth = 0; };
  for (let word of words) {
    let chars = graphemes(word);
    if (currentWidth + (current ? 1 : 0) + chars.length <= room) {
      currentWidth += (current ? 1 : 0) + chars.length;
      current = current ? `${current} ${word}` : word;
      continue;
    }
    push();
    if (breakWords) {
      while (chars.length > room) {
        out.push(indent + chars.slice(0, room).join(''));
        chars = chars.slice(room);
      }
      word = chars.join('');
    }
    current = word;
    currentWidth = chars.length;
  }
  push();
  return out;
}

export const wrapText: Engine = {
  id: 'wrap-text',
  params: {
    input: { type: 'text', description: 'The text to wrap.', required: true },
    width: { type: 'number', description: 'The most characters on a line, 1 to 10000 (72 suits commit messages, 80 a terminal).', default: 72 },
    reflow: { type: 'boolean', description: 'Join the lines of each paragraph before wrapping, so short lines are filled up; when off, each existing line is wrapped on its own.', default: false },
    breakWords: { type: 'boolean', description: 'Cut words longer than the width; when off they are left on a line of their own.', default: false },
  },
  run({ input, width, reflow, breakWords }) {
    whole(width, 'width', 1, 10_000);
    const split = splitLines(input);
    let source = split.lines;
    if (reflow) {
      source = [];
      let paragraph: string[] = [];
      const flush = () => { if (paragraph.length) source.push(paragraph.join(' ')); paragraph = []; };
      for (const line of split.lines) {
        if (line.trim() === '') { flush(); source.push(''); } else paragraph.push(paragraph.length ? line.trim() : line.replace(/\s+$/, ''));
      }
      flush();
    }
    const lines = source.flatMap((line) => wrapLine(line, width, breakWords));
    const longest = maxOf(lines.map((line) => graphemes(line).length), 0);
    return { text: joinLines(lines, split), data: { lines: lines.length, longest } };
  },
};

// ----- columns -----

const DELIMITERS: Record<string, RegExp | string> = { whitespace: /[ \t]+/, tab: '\t', comma: ',', semicolon: ';', pipe: '|', colon: ':' };

/** Read "2", "1,3", "2-4", "3-" or "-1" (the last field) into 1-based picks; negatives count from the end. */
function readColumns(spec: string): { from: number; to: number }[] {
  const parts = spec.split(',').map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) throw new ToolError('"columns" must name at least one column, such as 2, 1,3 or 2-4');
  return parts.map((part) => {
    const single = /^-?\d+$/.exec(part);
    if (single) {
      const n = Number(part);
      if (n === 0) throw new ToolError('Columns are counted from 1 (or from -1 for the last)');
      return { from: n, to: n };
    }
    const range = /^(\d+)?-(\d+)?$/.exec(part);
    if (!range || (!range[1] && !range[2])) throw new ToolError(`"${part}" is not a column, such as 2, 1,3, 2-4 or 3-`);
    const from = range[1] ? Number(range[1]) : 1;
    const to = range[2] ? Number(range[2]) : Infinity;
    if (from === 0 || to < from) throw new ToolError(`"${part}" is not a valid range of columns`);
    return { from, to };
  });
}

export const textColumns: Engine = {
  // Columns and trees line up only when lines are not wrapped.
  display: { pre: true },
  id: 'text-columns',
  params: {
    input: { type: 'text', description: 'The text, one record per line.', required: true },
    columns: { type: 'string', description: 'Which fields to keep, counted from 1: 3, 1,3, 2-4, 3- (to the end) or -1 (the last).', required: true },
    delimiter: { type: 'enum', values: [...Object.keys(DELIMITERS), 'custom'], description: 'What separates the fields. whitespace treats any run of spaces and tabs as one break and ignores leading spaces.', default: 'whitespace' },
    customDelimiter: { type: 'string', description: 'With delimiter custom: the exact text between fields.', default: '' },
    joinWith: { type: 'string', description: 'Put between the kept fields; \\t is a tab. Empty uses the delimiter (a space for whitespace).', default: '' },
    skipShort: { type: 'boolean', description: 'Leave out lines that do not have the column; when off they give an empty line.', default: false },
  },
  run({ input, columns, delimiter, customDelimiter, joinWith, skipShort }) {
    const picks = readColumns(columns);
    let by: RegExp | string = DELIMITERS[delimiter] ?? '';
    if (delimiter === 'custom') {
      if (customDelimiter === '') throw new ToolError('Type the text that separates the fields in Custom delimiter, or pick another Delimiter.');
      by = unescape(customDelimiter);
    }
    const glue = joinWith !== '' ? unescape(joinWith) : delimiter === 'whitespace' ? ' ' : (by as string);
    const split = splitLines(input);
    const out: string[] = [];
    let skipped = 0;
    for (const line of split.lines) {
      const fields = delimiter !== 'whitespace' ? line.split(by) : line.trim() === '' ? [] : line.trim().split(by);
      const kept: string[] = [];
      for (const { from, to } of picks) {
        if (from < 0) { const field = fields[fields.length + from]; if (field !== undefined) kept.push(field); continue; }
        for (let i = from; i <= Math.min(to, fields.length); i++) kept.push(fields[i - 1]!);
      }
      if (kept.length === 0 && skipShort) { skipped++; continue; }
      out.push(kept.join(glue));
    }
    return { text: joinLines(out, split), data: { lines: out.length, skipped } };
  },
};

// ----- filter lines -----

export const lineFilter: Engine = {
  id: 'line-filter',
  params: {
    input: { type: 'text', description: 'The text, one item per line.', required: true },
    pattern: { type: 'text', description: 'What to look for in each line. Several terms can be given one per line or separated by |, and a line matches when it has any of them (with match regex, it is one regular expression).', required: true },
    mode: { type: 'enum', values: ['keep', 'remove'], description: 'keep: keep only the matching lines; remove: drop them.', default: 'keep' },
    match: { type: 'enum', values: ['contains', 'starts-with', 'ends-with', 'whole-line', 'regex'], description: 'How a line must match a term.', default: 'contains' },
    caseSensitive: { type: 'boolean', description: 'Treat upper and lower case as different.', default: false },
  },
  async run({ input, pattern, mode, match, caseSensitive }, platform) {
    if (pattern === '') throw new ToolError('"pattern" is empty');
    let test: (line: string) => boolean;
    if (match === 'regex') {
      const re = userRegExp(pattern, caseSensitive ? 'u' : 'iu', '"pattern"');
      await checkRegexTime(platform, [{ source: pattern, flags: re.flags, inputs: String(input).split(/\r\n|\r|\n/), what: '"pattern"' }]);
      test = (line) => re.test(line);
    } else {
      const fold = (s: string) => (caseSensitive ? s : s.toLowerCase());
      const terms = pattern.split(/\r\n|\r|\n|\|/).filter((term: string) => term !== '').map(fold);
      const one = { contains: (l: string, t: string) => l.includes(t), 'starts-with': (l: string, t: string) => l.startsWith(t), 'ends-with': (l: string, t: string) => l.endsWith(t), 'whole-line': (l: string, t: string) => l === t }[match as 'contains']!;
      test = (line) => terms.some((term: string) => one(fold(line), term));
    }
    const split = splitLines(input);
    const kept = split.lines.filter((line) => test(line) === (mode === 'keep'));
    return { text: joinLines(kept, split), data: { kept: kept.length, removed: split.lines.length - kept.length } };
  },
};

// ----- split into chunks -----

export const splitText: Engine = {
  id: 'split-text',
  params: {
    input: { type: 'text', description: 'The text to split.', required: true },
    by: { type: 'enum', values: ['characters', 'words', 'lines', 'sentences'], description: 'What "size" counts.', default: 'characters' },
    size: { type: 'number', description: 'The most units in each chunk (160 characters for an SMS, a few hundred words for a language model).', default: 1000 },
    overlap: { type: 'number', description: 'How many units each chunk repeats from the end of the one before, for context; 0 for none.', default: 0 },
    keepWords: { type: 'boolean', description: 'With by characters: end chunks at a space so words are not cut, unless one word is longer than a chunk.', default: true },
    separator: { type: 'string', description: 'Put between chunks in the text output; {n} is the chunk number and {total} the count. \\n is a new line.', default: '\\n\\n--- {n}/{total} ---\\n\\n' },
  },
  run({ input, by, size, overlap, keepWords, separator }) {
    whole(size, 'size', 1, 10_000_000);
    whole(overlap, 'overlap', 0, 10_000_000);
    if (overlap >= size) throw new ToolError('"overlap" must be smaller than "size"');
    const chunks: string[] = [];
    if (by === 'characters') {
      const chars = graphemes(input);
      let at = 0;
      while (at < chars.length) {
        let end = Math.min(at + size, chars.length);
        if (keepWords && end < chars.length && !/\s/.test(chars[end]!)) {
          let back = end;
          while (back > at && !/\s/.test(chars[back - 1]!)) back--;
          if (back > at) end = back;
        }
        chunks.push(chars.slice(at, end).join('').trim());
        if (end >= chars.length) break;
        let next = end - overlap;
        if (keepWords && overlap > 0) while (next < end && next > at && !/\s/.test(chars[next - 1]!)) next++;
        at = Math.max(next, at + 1);
        while (at < chars.length && /\s/.test(chars[at]!) && keepWords) at++;
      }
    } else {
      const units = by === 'words'
        ? input.split(/\s+/).filter(Boolean)
        : by === 'lines'
          ? splitLines(input).lines
          : (input.replace(/\s+/g, ' ').trim().match(/[^.!?…]+(?:[.!?…]+["'’”)\]]*|$)\s*/g) ?? []).map((s: string) => s.trim()).filter(Boolean);
      const glue = by === 'lines' ? '\n' : ' ';
      for (let at = 0; at < units.length; at += size - overlap) {
        chunks.push(units.slice(at, at + size).join(glue));
        if (at + size >= units.length) break;
      }
    }
    const kept = chunks.filter((chunk) => chunk !== '');
    const sep = unescape(separator);
    const text = kept.map((chunk, i) => (i === 0 ? '' : sep.replace(/\{n\}/g, String(i + 1)).replace(/\{total\}/g, String(kept.length))) + chunk).join('');
    return { text, data: { count: kept.length, chunks: kept } };
  },
};

// ----- punctuation, accents, normalisation -----

export const removePunctuation: Engine = {
  id: 'remove-punctuation',
  params: {
    input: { type: 'text', description: 'The text to clean.', required: true },
    keepApostrophes: { type: 'boolean', description: 'Keep apostrophes inside words, as in "don\'t".', default: true },
    keepHyphens: { type: 'boolean', description: 'Keep hyphens inside words, as in "well-known".', default: true },
    symbols: { type: 'boolean', description: 'Also remove symbols such as $, +, © and emoji (Unicode symbol categories).', default: false },
    keep: { type: 'string', description: 'Any other characters to keep, such as ".@".', default: '' },
  },
  run({ input, keepApostrophes, keepHyphens, symbols, keep }) {
    const keepSet = new Set([...keep]);
    const target = symbols ? /[\p{P}\p{S}]/u : /\p{P}/u;
    const chars = [...input];
    let removed = 0;
    const isWordChar = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
    const out = chars.map((char, i) => {
      if (!target.test(char) || keepSet.has(char)) return char;
      const inner = isWordChar(chars[i - 1]) && isWordChar(chars[i + 1]);
      if (keepApostrophes && inner && /['’]/.test(char)) return char;
      if (keepHyphens && inner && /[-‐‑]/.test(char)) return char;
      removed++;
      return '';
    }).join('');
    return { text: out.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+$/gm, ''), data: { removed } };
  },
};

// Letters that do not split into a base letter and a mark.
const LETTERS: Record<string, string> = {
  ß: 'ss', ẞ: 'SS', æ: 'ae', Æ: 'AE', œ: 'oe', Œ: 'OE', ø: 'o', Ø: 'O', ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ð: 'd', Ð: 'D',
  þ: 'th', Þ: 'Th', ı: 'i', ħ: 'h', Ħ: 'H', ŧ: 't', Ŧ: 'T', ŋ: 'ng', Ŋ: 'NG', ĸ: 'k', ſ: 's', ƒ: 'f',
};

export const removeAccents: Engine = {
  id: 'remove-accents',
  params: {
    input: { type: 'text', description: 'The text to change.', required: true },
    letters: { type: 'boolean', description: 'Also write letters with no accent-free form as plain Latin: ß → ss, æ → ae, ø → o, ł → l, đ → d, þ → th.', default: true },
  },
  run({ input, letters }) {
    let changed = 0;
    const out = graphemes(input).map((g) => {
      let plain = /\p{M}/u.test(g.normalize('NFD')) && /^\p{Script=Latin}|^\p{Script=Greek}|^\p{Script=Cyrillic}/u.test(g.normalize('NFD'))
        ? g.normalize('NFD').replace(/\p{M}/gu, '')
        : g;
      if (letters && LETTERS[plain]) plain = LETTERS[plain]!;
      if (plain !== g) changed++;
      return plain;
    }).join('');
    return { text: out, data: { changed } };
  },
};

export const unicodeNormalize: Engine = {
  id: 'unicode-normalize',
  params: {
    input: { type: 'text', description: 'The text to normalise.', required: true },
    form: {
      type: 'enum', values: ['NFC', 'NFD', 'NFKC', 'NFKD'],
      description: 'NFC joins letters and accents into single characters (the usual form); NFD splits them apart; NFKC and NFKD also replace compatibility characters, such as ﬁ, ² and full-width letters, with plain ones.',
      default: 'NFC',
    },
    compareWith: { type: 'text', description: 'Optional second text: report whether the two are the same once both are normalised.', default: '' },
  },
  run({ input, form, compareWith }) {
    const out = input.normalize(form);
    const data: Record<string, unknown> = {
      form, changed: out !== input, codePointsBefore: [...input].length, codePointsAfter: [...out].length,
    };
    if (compareWith !== '') {
      data.equalAsTyped = input === compareWith;
      data.equalAfterNormalising = out === compareWith.normalize(form);
    }
    const count = (n: number) => `${n} code point${n === 1 ? '' : 's'}`;
    const changedNote = out === input
      ? `Already in ${form}: nothing changed.`
      : `Changed to ${form}: ${count([...input].length)} became ${count([...out].length)}, though it may look the same.`;
    const compareNote = compareWith === '' ? ''
      : data.equalAfterNormalising
        ? data.equalAsTyped ? ' The two texts are identical.' : ` The two texts differ as typed but match once both are in ${form}.`
        : ` The two texts differ, even in ${form}.`;
    return { text: out, data, note: changedNote + compareNote };
  },
};

// ----- palindromes -----

export const palindromeCheck: Engine = {
  id: 'palindrome-check',
  params: {
    input: { type: 'text', description: 'The word, phrase or number to check.', required: true },
    ignore: { type: 'enum', values: ['punctuation-spaces-case', 'case', 'nothing'], description: 'What to ignore when comparing: by default spaces, punctuation, accents and case, so "Never odd or even" counts.', default: 'punctuation-spaces-case', valueLabels: { 'punctuation-spaces-case': 'Spaces, punctuation, accents and case', case: 'Case only', nothing: 'Nothing' } },
    perLine: { type: 'boolean', description: 'Check each line on its own.', default: false },
  },
  run({ input, ignore, perLine }) {
    const clean = (text: string) => {
      if (ignore === 'nothing') return graphemes(text);
      if (ignore === 'case') return graphemes(text.toLowerCase());
      // Only Latin, Greek and Cyrillic accents are dropped (Ésope reste ici et se repose); marks that make
      // another letter elsewhere, such as Japanese voicing (が is not か), are kept. Final ς is σ.
      return graphemes(stripAccents(text).toLowerCase().replace(/ς/g, 'σ').replace(/[^\p{L}\p{M}\p{N}]/gu, ''));
    };
    const check = (text: string) => {
      const chars = clean(text);
      const same = chars.length > 0 && chars.join('') === [...chars].reverse().join('');
      return { text, palindrome: same, compared: chars.join('') };
    };
    if (perLine) {
      const results = splitLines(input).lines.filter((line) => line.trim() !== '').map(check);
      return {
        text: results.map((r) => `${r.palindrome ? 'yes' : 'no'}\t${r.text}`).join('\n'),
        data: { palindromes: results.filter((r) => r.palindrome).length, lines: results.length, results },
      };
    }
    const result = check(input);
    if (result.compared === '') throw new ToolError('There are no letters or digits to compare');
    return {
      text: result.palindrome ? `Yes, it is a palindrome (${result.compared}).` : `No, it is not a palindrome: "${result.compared}" backwards is "${graphemes(result.compared).reverse().join('')}".`,
      data: { palindrome: result.palindrome, compared: result.compared },
    };
  },
};
