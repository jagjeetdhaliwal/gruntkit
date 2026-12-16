// Offline machine translation with Mozilla's Firefox Translations models (MPL-2.0), run by
// bergamot-translator (MPL-2.0) compiled to WebAssembly. Only browsers have it: the website runs
// it in a worker and downloads each language pair's model (about 14 MB) the first time it is
// used. Between two languages other than English, the text goes through English.
import { need } from '../../platform.ts';
import { ToolError, type Engine } from '../../registry.ts';
import { LANGUAGES, route, type Language } from './translate-models.ts';

const MAX_CHARS = 20_000;
const CODES = Object.keys(LANGUAGES) as Language[];

/** The letters each language's model is trained on, beyond a to z. */
const EXTRA_LETTERS: Record<Language, string> = { en: '', es: 'ñáéíóúü', fr: 'àâæçéèêëîïôœùûüÿ', de: 'äöüß' };
/**
 * Stand-ins for names: the models copy these unchanged into every language they translate to (checked for
 * English to Spanish, French and German), where a name such as Zoë or Zürich is mangled or dropped.
 */
// They start with a consonant, so French never elides before them (d'Ella would come back as d'Zürich).
const STAND_INS = ['John', 'Paul', 'Lisa', 'Nina', 'Tina', 'Karl', 'Sara', 'Mark', 'Linda', 'Ben'];

/**
 * Capitalised words with letters the source language does not use (Zoë or Zürich in English) are swapped for
 * stand-in names before translating; `restore` puts them back (a German "Pauls" becomes "Zoës").
 */
export function protectNames(text: string, from: Language): { text: string; restore: (out: string) => string; names: string[] } {
  const known = new RegExp(`^[a-z${EXTRA_LETTERS[from]}'’-]+$`, 'u');
  const free = STAND_INS.filter((name) => !new RegExp(`(?<!\\p{L})${name}(?!\\p{L})`, 'iu').test(text));
  const swaps = new Map<string, string>();
  const protectedText = text.replace(/\p{Lu}[\p{L}\p{M}]*/gu, (word) => {
    if (known.test(word.normalize('NFC').toLowerCase())) return word;
    if (!swaps.has(word)) { if (swaps.size >= free.length) return word; swaps.set(word, free[swaps.size]!); }
    return swaps.get(word)!;
  });
  const restore = (out: string) => {
    let result = out;
    for (const [word, name] of swaps) result = result.replace(new RegExp(`(?<!\\p{L})${name}(?=s?(?!\\p{L}))`, 'gu'), word);
    return result;
  };
  return { text: protectedText, restore, names: [...swaps.keys()] };
}

export const translateOffline: Engine = {
  id: 'translate-offline',
  params: {
    input: { type: 'text', required: true, description: 'The text to translate (up to 20,000 characters).' },
    from: { type: 'enum', values: CODES, default: 'en', description: `Language of the text: ${CODES.map((c) => `${c} ${LANGUAGES[c]}`).join(', ')}.`, valueLabels: LANGUAGES, hint: 'Language of the text.' },
    to: { type: 'enum', values: CODES, default: 'es', description: 'Language to translate into.', valueLabels: LANGUAGES },
  },
  async run(args, platform) {
    const input = String(args.input);
    if (input.trim() === '') throw new ToolError('There is no text to translate');
    if (input.length > MAX_CHARS) throw new ToolError(`The text is ${input.length.toLocaleString('en-GB')} characters; the most is ${MAX_CHARS.toLocaleString('en-GB')}`);
    const from = args.from as Language;
    const to = args.to as Language;
    const steps = route(from, to);
    if (!steps) throw new ToolError(`There is no model from ${LANGUAGES[from]} to ${LANGUAGES[to]}`);
    if (steps.length === 0) return { text: input, data: { from, to, via: [], translation: input } };
    const translator = need(platform, 'translator');
    // Through English, a name must also survive the English model, so only English letters count as known.
    const guard = protectNames(input, steps.length > 1 ? 'en' : from);
    let text = guard.text;
    for (const pair of steps) text = await translator.translate(pair, text);
    text = guard.restore(text);
    const via = steps.length > 1 ? ['en'] : [];
    return { text, data: { from, to, via, translation: text, ...(guard.names.length ? { namesKept: guard.names } : {}) } };
  },
};
