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
const SKIP = /\b(?:https?:\/\/|www\.)\S+|\S+@\S+\.\S+|[\p{L}\p{M}\p{N}_]*[\p{N}_][\p{L}\p{M}\p{N}_]*/gu;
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

export const spellCheck: Engine = {
  id: 'spell-check',
  params: {
    input: { type: 'text', required: true, description: 'The text to check.' },
    language: { type: 'enum', values: SPELL_CODES, default: 'en-GB', description: `Dictionary: ${SPELL_CODES.map((code) => `${code} ${SPELL_LANGUAGES[code].name}`).join(', ')}.` },
    ignore: { type: 'string', default: '', description: 'Words to accept as spelt right, separated by commas or spaces (names, jargon).' },
    ignoreCaps: { type: 'boolean', default: true, description: 'Skip words written in capitals, such as acronyms (NASA, HTML).' },
    suggestions: { type: 'number', default: 5, description: 'The most suggestions to give for each word (0-10).' },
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

    const lineStarts = [0];
    for (let i = 0; i < input.length; i++) if (input[i] === '\n') lineStarts.push(i + 1);
    const where = (offset: number) => {
      let line = lineStarts.length - 1;
      while (lineStarts[line]! > offset) line--;
      return { line: line + 1, column: [...input.slice(lineStarts[line]!, offset)].length + 1 };
    };

    const found: Misspelling[] = [];
    const known = new Map<string, string[] | null>(); // word -> suggestions, or null when right
    let checked = 0;
    for (const { word, start } of words(input)) {
      checked++;
      if (ignored.has(word.toLowerCase())) continue;
      if (args.ignoreCaps && word.length > 1 && word === word.toUpperCase() && word !== word.toLowerCase()) continue;
      let suggestions = known.get(word);
      if (suggestions === undefined) {
        suggestions = correct(spell, word) ? null : limit === 0 ? [] : spell.suggest(word.replace(/’/g, "'")).slice(0, limit);
        known.set(word, suggestions);
      }
      if (suggestions) found.push({ word, start, end: start + word.length, ...where(start), suggestions });
    }

    const name = SPELL_LANGUAGES[language].name;
    if (found.length === 0) return { text: `No spelling mistakes found in ${checked} word${checked === 1 ? '' : 's'} (${name}).`, data: { language, words: checked, count: 0, misspellings: [] } };
    const unique = [...new Set(found.map((m) => m.word))];
    const lines = unique.map((word) => {
      const places = found.filter((m) => m.word === word);
      const at = places.slice(0, 3).map((m) => `line ${m.line}, column ${m.column}`).join('; ') + (places.length > 3 ? `; and ${places.length - 3} more` : '');
      const fixes = places[0]!.suggestions;
      return `${word} (${at}): ${fixes.length ? fixes.join(', ') : 'no suggestions'}`;
    });
    const text = `${unique.length} misspelt word${unique.length === 1 ? '' : 's'} in ${found.length} place${found.length === 1 ? '' : 's'}, of ${checked} words checked (${name}):\n${lines.join('\n')}`;
    return { text, data: { language, words: checked, count: found.length, misspellings: found } };
  },
};
