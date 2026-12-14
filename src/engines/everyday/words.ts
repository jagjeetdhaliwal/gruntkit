// Word games on the ENABLE word list (public domain; see src/data/README.md): an
// unscrambler and a Wordle helper. Results put common words first, ranked by the
// zxcvbn-ts English frequency lists, which only order words and never add any.
import { ToolError, type Engine } from '../../registry.ts';
import { need, type Platform } from '../../platform.ts';
import { isOffensive } from './offensive.ts';

/** Read the front-coded list: an upper-case letter (A = 0) gives the letters shared with the word before. */
export function decodeWords(encoded: string): string[] {
  const words: string[] = [];
  let previous = '';
  const re = /([A-Z])([a-z]*)/g;
  for (const m of encoded.trim().matchAll(re)) {
    previous = previous.slice(0, m[1]!.charCodeAt(0) - 65) + m[2];
    words.push(previous);
  }
  return words;
}

let list: Promise<string[]> | undefined;
export const loadWords = (platform: Platform) => (list ??= need(platform, 'wordList')().then(decodeWords));

let ranks: Promise<Map<string, number>> | undefined;
/** Frequency rank of each word (0 = most used); words in neither list have none. */
export function loadRanks(): Promise<Map<string, number>> {
  ranks ??= import('@zxcvbn-ts/language-en').then(({ dictionary }) => {
    const map = new Map<string, number>();
    const spoken = dictionary['commonWords-en'] as string[];
    const written = dictionary['wikipedia-en'] as string[];
    spoken.forEach((word, i) => { if (!map.has(word)) map.set(word, i); });
    // Written-only words rank after the spoken ones.
    written.forEach((word, i) => { if (!map.has(word)) map.set(word, spoken.length + i); });
    return map;
  });
  return ranks;
}

/** A word counts as common when it is among the most used 30,000 in the spoken list. */
export const COMMON = 30_000;

/**
 * Swear words, slurs and crude words. The spoken frequency list comes from film and TV subtitles, so these rank
 * high there; they are moved to the rarer tail, never removed, so a page for everyone does not lead with them.
 */
const CRUDE = /^(?:fuck|shit|cunt|twat|wank|whor|slut|bastard|asshole|arsehole|nigg|fag|kike|gook|jizz|dick|bitch|piss|dildo|porn|boner|titt)|^(?:cocks?|pricks?|tits?|pussy|pussies|cum|cums|horny|pubic|dykes?|spics?|chinks?|retards?|retarded|boobs?|booby|boobies|arse|arses)$/;

export function order(words: string[], rank: Map<string, number>): { common: string[]; rarer: string[] } {
  const r = (w: string) => (CRUDE.test(w) || isOffensive(w) ? Infinity : rank.get(w) ?? Infinity);
  const sorted = [...words].sort((a, b) => r(a) - r(b) || (a < b ? -1 : a > b ? 1 : 0));
  return { common: sorted.filter((w) => r(w) < COMMON), rarer: sorted.filter((w) => r(w) >= COMMON) };
}

export const lettersOnly = (value: string, name: string) => {
  const text = String(value).trim().toLowerCase();
  if (!/^[a-z]*$/.test(text)) throw new ToolError(`"${name}" may contain only the letters a to z`);
  return text;
};

/** A pattern such as "h?u?e": letters fixed, ?, _ or . for any letter. Matched square by square, so any length works. */
function readPattern(value: string): ((word: string) => boolean) | undefined {
  const text = String(value).trim().toLowerCase();
  if (text === '') return undefined;
  if (!/^[a-z?_.]+$/.test(text)) throw new ToolError('"pattern" may contain letters and ?, _ or . for an unknown letter');
  return (word) => word.length === text.length && /^[a-z]*$/.test(word) && [...text].every((ch, i) => ch === '?' || ch === '_' || ch === '.' || ch === word[i]);
}

export function line(label: string, words: { common: string[]; rarer: string[] }, limit: number): string {
  const all = [...words.common, ...words.rarer];
  const shown = all.slice(0, limit);
  const common = shown.filter((w) => words.common.includes(w));
  const rarer = shown.slice(common.length);
  const more = all.length > shown.length ? ` … and ${all.length - shown.length} more` : '';
  return `${label} (${all.length}): ${common.join(', ')}${common.length && rarer.length ? ' | ' : ''}${rarer.length ? `rarer: ${rarer.join(', ')}` : ''}${more}`;
}

/**
 * Two-letter words ENABLE (1997) lacks that are valid in today's tournament lists. Each is on the official
 * Collins Scrabble Words two-letter list (scrabble.collinsdictionary.com, checked 2026-12-14) and in the
 * North American NWL as well; Collins-only words such as ZO, CH and ZE are left out.
 */
const LATER_TWO_LETTER = ['da', 'ew', 'fe', 'gi', 'ki', 'oi', 'ok', 'po', 'qi', 'te', 'za'];

export const wordUnscramble: Engine = {
  id: 'word-unscramble',
  params: {
    letters: { type: 'string', description: 'The letters you have, such as "tseaht". Use ? for a blank tile that can be any letter.', required: true },
    useAll: { type: 'boolean', description: 'Only words that use every letter (anagrams).', default: false },
    minLength: { type: 'number', description: 'Shortest word to list (2-15).', default: 3 },
    length: { type: 'number', description: 'Only words of exactly this length; 0 for any.', default: 0 },
    startsWith: { type: 'string', description: 'Only words that start with these letters.', default: '' },
    endsWith: { type: 'string', description: 'Only words that end with these letters.', default: '' },
    contains: { type: 'string', description: 'Only words that contain these letters in a row.', default: '' },
    pattern: { type: 'string', description: 'Only words matching a pattern such as "h?u?e" (? for any letter); it also fixes the length.', default: '' },
    limit: { type: 'number', description: 'The most words to show for each length (1-1000).', default: 40 },
  },
  async run(args, platform) {
    const raw = String(args.letters).trim().toLowerCase().replace(/[\s*]/g, (ch) => (ch === '*' ? '?' : ''));
    if (!/^[a-z?]+$/.test(raw)) throw new ToolError('"letters" may contain only the letters a to z and ? for a blank');
    if (raw.length > 20) throw new ToolError('"letters" takes at most 20 letters');
    const { minLength, length, limit, useAll } = args;
    if (!Number.isInteger(minLength) || minLength < 2 || minLength > 15) throw new ToolError('"minLength" must be a whole number from 2 to 15');
    if (!Number.isInteger(length) || length < 0 || length > 20) throw new ToolError('"length" must be a whole number from 0 to 20');
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new ToolError('"limit" must be a whole number from 1 to 1000');
    const starts = lettersOnly(args.startsWith, 'startsWith');
    const ends = lettersOnly(args.endsWith, 'endsWith');
    const inside = lettersOnly(args.contains, 'contains');
    const pattern = readPattern(args.pattern);

    const blanks = [...raw].filter((ch) => ch === '?').length;
    const have = new Array<number>(26).fill(0);
    for (const ch of raw) if (ch !== '?') have[ch.charCodeAt(0) - 97]!++;
    const fits = (word: string) => {
      const left = [...have];
      let spare = blanks;
      for (let i = 0; i < word.length; i++) {
        const c = word.charCodeAt(i) - 97;
        if (left[c]! > 0) left[c]!--;
        else if (spare-- <= 0) return false;
      }
      return true;
    };
    const [enable, rank] = await Promise.all([loadWords(platform), loadRanks()]);
    const words = minLength <= 2 ? [...enable, ...LATER_TWO_LETTER] : enable;
    const found = words.filter((w) => w.length <= raw.length && w.length >= minLength
      && (!useAll || w.length === raw.length) && (length === 0 || w.length === length)
      && w.startsWith(starts) && w.endsWith(ends) && w.includes(inside) && (!pattern || pattern(w)) && fits(w));
    if (found.length === 0) return { text: 'No words found.', data: { count: 0, groups: [] } };
    const lengths = [...new Set(found.map((w) => w.length))].sort((a, b) => b - a);
    const groups = lengths.map((n) => ({ length: n, ...order(found.filter((w) => w.length === n), rank) }));
    return {
      text: groups.map((g) => line(`${g.length} letters`, g, limit)).join('\n'),
      data: { count: found.length, groups: groups.map((g) => ({ length: g.length, words: [...g.common, ...g.rarer], common: g.common.length })) },
    };
  },
};

interface Rule { at: (string | undefined)[]; notAt: Set<string>[]; min: Map<string, number>; max: Map<string, number> }

/** Turn "crane bygyb" guesses and the simple fields into per-position and per-letter rules. */
function readRules(size: number, guesses: string, pattern: string, present: string, absent: string): Rule {
  const rule: Rule = { at: new Array(size).fill(undefined), notAt: Array.from({ length: size }, () => new Set()), min: new Map(), max: new Map() };
  const fix = (i: number, ch: string) => {
    if (rule.at[i] && rule.at[i] !== ch) throw new ToolError(`Position ${i + 1} cannot be both ${rule.at[i]!.toUpperCase()} and ${ch.toUpperCase()}`);
    rule.at[i] = ch;
  };
  for (const raw of String(guesses).split(/\r\n|\r|\n/)) {
    const text = raw.trim().toLowerCase();
    if (text === '') continue;
    const m = /^([a-z]+)[\s:=,]+([gybx.\-_]+)$/.exec(text);
    if (!m || m[1]!.length !== size || m[2]!.length !== size) {
      throw new ToolError(`Write each guess as the ${size}-letter word, a space and ${size} marks: g for green, y for yellow, b for grey (for example "crane bygyb"); could not read "${raw.trim()}"`);
    }
    const [, word, marks] = m as unknown as [string, string, string];
    const counted = new Map<string, number>();
    for (let i = 0; i < size; i++) if (marks[i] === 'g' || marks[i] === 'y') counted.set(word[i]!, (counted.get(word[i]!) ?? 0) + 1);
    for (let i = 0; i < size; i++) {
      const ch = word[i]!;
      if (marks[i] === 'g') fix(i, ch);
      else {
        rule.notAt[i]!.add(ch);
        // A grey letter means there are no more of it than the green and yellow copies of this guess.
        if (marks[i] !== 'y') rule.max.set(ch, Math.min(rule.max.get(ch) ?? Infinity, counted.get(ch) ?? 0));
      }
    }
    for (const [ch, n] of counted) rule.min.set(ch, Math.max(rule.min.get(ch) ?? 0, n));
  }
  const p = String(pattern).trim().toLowerCase();
  if (p !== '') {
    if (p.length !== size || !/^[a-z?_.]+$/.test(p)) throw new ToolError(`"pattern" must be ${size} characters: known letters and ? for unknown ones, such as "?r??e"`);
    [...p].forEach((ch, i) => { if (/[a-z]/.test(ch)) { fix(i, ch); rule.min.set(ch, Math.max(rule.min.get(ch) ?? 0, 1)); } });
  }
  for (const ch of lettersOnly(present, 'present')) rule.min.set(ch, Math.max(rule.min.get(ch) ?? 0, 1));
  for (const ch of lettersOnly(absent, 'absent')) if (!rule.min.has(ch)) rule.max.set(ch, 0);
  return rule;
}

export const wordleHelp: Engine = {
  id: 'wordle-help',
  params: {
    guesses: { type: 'text', description: 'Guesses so far, one per line: the word, a space, then one mark per letter: g green (right place), y yellow (wrong place), b grey (not in the word). Example: "crane bygyb".', default: '' },
    pattern: { type: 'string', description: 'Instead of or as well as guesses: the letters you know in place, ? for the rest, such as "?r??e".', default: '' },
    present: { type: 'string', description: 'Letters known to be in the word somewhere (yellows).', default: '' },
    absent: { type: 'string', description: 'Letters known not to be in the word (greys).', default: '' },
    length: { type: 'number', description: 'Word length (4-11).', default: 5 },
    limit: { type: 'number', description: 'The most candidates to show (1-2000).', default: 60 },
  },
  async run(args, platform) {
    const size = args.length;
    if (!Number.isInteger(size) || size < 4 || size > 11) throw new ToolError('"length" must be a whole number from 4 to 11');
    if (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > 2000) throw new ToolError('"limit" must be a whole number from 1 to 2000');
    const rule = readRules(size, args.guesses, args.pattern, args.present, args.absent);
    const [words, rank] = await Promise.all([loadWords(platform), loadRanks()]);
    const found = words.filter((w) => {
      if (w.length !== size) return false;
      for (let i = 0; i < size; i++) {
        if (rule.at[i] !== undefined && w[i] !== rule.at[i]) return false;
        if (rule.notAt[i]!.has(w[i]!)) return false;
      }
      const counts = new Map<string, number>();
      for (const ch of w) counts.set(ch, (counts.get(ch) ?? 0) + 1);
      for (const [ch, n] of rule.min) if ((counts.get(ch) ?? 0) < n) return false;
      for (const [ch, n] of rule.max) if ((counts.get(ch) ?? 0) > n) return false;
      return true;
    });
    if (found.length === 0) return { text: 'No words fit these clues. Check the marks on each guess.', data: { count: 0, common: [], rarer: [] } };
    const ranked = order(found, rank);
    return { text: line('Candidates', ranked, args.limit), data: { count: found.length, common: ranked.common, rarer: ranked.rarer } };
  },
};
