// Spell checking with nspell (MIT), which reads Hunspell dictionaries. The dictionary for a
// language is loaded the first time it is asked for (see dictionaries.ts) and kept.
import nspell from 'nspell';
import { need, type Platform } from '../../platform.ts';
import { ToolError, type Engine } from '../../registry.ts';
import { SPELL_CODES, SPELL_LANGUAGES, type SpellLanguageCode } from './dictionaries.ts';

type Speller = ReturnType<typeof nspell>;
const MAX_CHARS = 200_000;
const spellers = new Map<string, Promise<Speller>>();

function speller(language: SpellLanguageCode, platform: Platform): Promise<Speller> {
  let found = spellers.get(language);
  if (!found) {
    const utf8 = new TextDecoder();
    found = need(platform, 'spellDictionary')(language).then(({ aff, dic }) => nspell(utf8.decode(aff), utf8.decode(dic)));
    found.catch(() => spellers.delete(language));
    spellers.set(language, found);
  }
  return found;
}

export interface Misspelling {
  word: string;
  start: number;
  end: number;
  line: number;
  column: number;
  suggestions: string[];
}

// Words: letters and marks, joined by inner apostrophes or hyphens. Web addresses, email
// addresses and anything touching a digit or an underscore are left alone.
// The email and digit patterns are anchored to the start of a run (of non-spaces, or of
// word characters), where they matched anyway; unanchored they were tried again from every
// character of a long run, which took time growing with the square of its length.
const SKIP = /\b(?:https?:\/\/|www\.)\S+|(?<!\S)\S[^\s@]*@\S+\.\S+|(?<![\p{L}\p{M}\p{N}_])(?=[\p{L}\p{M}\p{N}_]*[\p{N}_])[\p{L}\p{M}\p{N}_]+/gu;
// No dictionary word is this long; longer ones are reported without suggestions, which
// would take time growing with the square of the word's length.
const MAX_SUGGEST_LENGTH = 60;
// Finding suggestions for a word that is nothing like a dictionary word can take a second or
// more, so only this many different misspelt words get them.
const MAX_SUGGESTED_WORDS = 50;
const WORD = /[\p{L}\p{M}]+(?:['’-][\p{L}\p{M}]+)*/gu;

/** The words of `text` with their offsets, skipping addresses and words with digits. */
export function words(text: string): { word: string; start: number }[] {
  const masked = text.replace(SKIP, (m) => ' '.repeat(m.length));
  return [...masked.matchAll(WORD)].map((m) => ({ word: m[0], start: m.index }));
}

function correct(spell: Speller, raw: string): boolean {
  const word = raw.replace(/’/g, "'");
  if (spell.correct(word)) return true;
  // A hyphenated word is right when each part is.
  if (word.includes('-')) return word.split('-').every((part) => spell.correct(part));
  return false;
}

// The accented forms of each letter: a wrong or missing accent is the commonest slip in French or Spanish
// ("trés" for "très"), and Hunspell's own suggestions often miss the word one accent away.
const ACCENTS: Record<string, string> = {
  a: 'aàâáäã', e: 'eéèêë', i: 'iîïíì', o: 'oôóòöõ', u: 'uùûüú', c: 'cç', n: 'nñ', y: 'yÿý',
};
const BASE = new Map<string, string>();
for (const [base, forms] of Object.entries(ACCENTS)) for (const form of forms) BASE.set(form, base);

/** Dictionary words one changed accent away from `word`, in reading order. */
function accentSwaps(spell: Speller, word: string): string[] {
  if (word.length > 30) return [];
  const out: string[] = [];
  const letters = [...word];
  letters.forEach((letter, i) => {
    const lower = letter.toLowerCase();
    const base = BASE.get(lower);
    if (base === undefined) return;
    for (const form of ACCENTS[base]!) {
      if (form === lower) continue;
      const swapped = [...letters];
      swapped[i] = letter === lower ? form : form.toUpperCase();
      const candidate = swapped.join('');
      if (spell.correct(candidate) && !out.includes(candidate)) out.push(candidate);
    }
  });
  return out;
}

/**
 * A suggestion in case no one writes: all capitals for a word that is not in capitals ("WEISS" for "weiß"), or
 * capitals run together after a small letter ("WEIrS"). Capitalised names and McDonald-style words stay.
 */
function oddCase(suggestion: string, word: string): boolean {
  const allCaps = suggestion === suggestion.toUpperCase() && suggestion !== suggestion.toLowerCase();
  if (allCaps) return word !== word.toUpperCase() && suggestion.length > 1;
  return /\p{Lu}{2}/u.test(suggestion) && /\p{Ll}/u.test(suggestion);
}

export const spellCheck: Engine = {
  id: 'spell-check',
  params: {
    input: { type: 'text', required: true, description: 'The text to check.' },
    language: { type: 'enum', values: SPELL_CODES, default: 'en-GB', description: `Dictionary: ${SPELL_CODES.map((code) => `${code} ${SPELL_LANGUAGES[code].name}`).join(', ')}.`, valueLabels: Object.fromEntries(SPELL_CODES.map((code) => [code, SPELL_LANGUAGES[code].name])), hint: 'The dictionary to check against.' },
    ignore: { type: 'string', default: '', description: 'Words to accept as spelt right, separated by commas or spaces (names, jargon).' },
    ignoreCaps: { type: 'boolean', default: true, description: 'Skip words written in capitals, such as acronyms (NASA, HTML).' },
    suggestions: { type: 'number', default: 5, description: `The most suggestions to give for each word (0-10). Only the first ${MAX_SUGGESTED_WORDS} different misspelt words get suggestions, and words over ${MAX_SUGGEST_LENGTH} letters get none.` },
  },
  async run(args, platform) {
    const input = String(args.input);
    if (input.trim() === '') throw new ToolError('There is no text to check');
    if (input.length > MAX_CHARS) throw new ToolError(`The text is ${input.length.toLocaleString('en-GB')} characters; the most is ${MAX_CHARS.toLocaleString('en-GB')}`);
    const limit = Number(args.suggestions);
    if (!Number.isInteger(limit) || limit < 0 || limit > 10) throw new ToolError('"suggestions" must be a whole number from 0 to 10');
    const language = args.language as SpellLanguageCode;
    const spell = await speller(language, platform);
    const ignored = new Set(String(args.ignore).split(/[\s,;]+/).filter(Boolean).map((w) => w.toLowerCase()));

    // Words come in order, so the line and column move forward from the last word's.
    let line = 0;
    let lineStart = 0;
    let column = 1;
    let reached = 0;
    const where = (offset: number) => {
      for (; reached < offset; reached++) {
        const code = input.charCodeAt(reached);
        if (code === 10 || (code === 13 && input.charCodeAt(reached + 1) !== 10)) { line++; lineStart = reached + 1; column = 1; continue; }
        // Count code points: the low half of a surrogate pair does not add a column.
        const low = code >= 0xdc00 && code <= 0xdfff;
        const afterHigh = reached > lineStart && (input.charCodeAt(reached - 1) & 0xfc00) === 0xd800;
        if (!(low && afterHigh)) column++;
      }
      return { line: line + 1, column };
    };

    const found: Misspelling[] = [];
    const known = new Map<string, string[] | null>(); // word -> suggestions, or null when right
    let checked = 0;
    let suggested = 0;
    let unsuggested = 0;
    for (const { word, start } of words(input)) {
      checked++;
      if (ignored.has(word.toLowerCase())) continue;
      if (args.ignoreCaps && word.length > 1 && word === word.toUpperCase() && word !== word.toLowerCase()) continue;
      let suggestions = known.get(word);
      if (suggestions === undefined) {
        if (correct(spell, word)) suggestions = null;
        else if (limit === 0 || word.length > MAX_SUGGEST_LENGTH) suggestions = [];
        else if (suggested >= MAX_SUGGESTED_WORDS) { suggestions = []; unsuggested++; }
        else {
          const plain = word.replace(/’/g, "'");
          const own = spell.suggest(plain).filter((s) => !oddCase(s, plain));
          suggestions = [...new Set([...accentSwaps(spell, plain), ...own])].slice(0, limit);
          suggested++;
        }
        known.set(word, suggestions);
      }
      if (suggestions) found.push({ word, start, end: start + word.length, ...where(start), suggestions });
    }

    const name = SPELL_LANGUAGES[language].name;
    if (checked === 0) return { text: 'No words to check: the text has no letters outside numbers, links and email addresses.', data: { language, words: 0, count: 0, misspellings: [] } };
    if (found.length === 0) return { text: `No spelling mistakes found in ${checked} word${checked === 1 ? '' : 's'} (${name}).`, data: { language, words: checked, count: 0, misspellings: [] } };
    const byWord = new Map<string, Misspelling[]>();
    for (const m of found) {
      const list = byWord.get(m.word);
      if (list) list.push(m); else byWord.set(m.word, [m]);
    }
    const unique = [...byWord.keys()];
    const lines = unique.map((word) => {
      const places = byWord.get(word)!;
      const at = places.slice(0, 3).map((m) => `line ${m.line}, column ${m.column}`).join('; ') + (places.length > 3 ? `; and ${places.length - 3} more` : '');
      const fixes = places[0]!.suggestions;
      return `${word} (${at}): ${fixes.length ? fixes.join(', ') : 'no suggestions'}`;
    });
    if (unsuggested) lines.push(`(Suggestions were looked for only for the first ${MAX_SUGGESTED_WORDS} different misspelt words; ${unsuggested} more have none.)`);
    const text = `${unique.length} misspelt word${unique.length === 1 ? '' : 's'} in ${found.length} place${found.length === 1 ? '' : 's'}, of ${checked} words checked (${name}):\n${lines.join('\n')}`;
    return { text, data: { language, words: checked, count: found.length, misspellings: found } };
  },
};
