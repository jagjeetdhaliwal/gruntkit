// Offline machine translation with Mozilla's Firefox Translations models (MPL-2.0), run by
// bergamot-translator (MPL-2.0) compiled to WebAssembly. Only browsers have it: the website runs
// it in a worker and downloads each language pair's model (about 14 MB) the first time it is
// used. Between two languages other than English, the text goes through English.
import { need } from '../../platform.ts';
import { ToolError, type Engine } from '../../registry.ts';
import { LANGUAGES, route, type Language } from './translate-models.ts';

const MAX_CHARS = 20_000;
const CODES = Object.keys(LANGUAGES) as Language[];

export const translateOffline: Engine = {
  id: 'translate-offline',
  params: {
    input: { type: 'text', required: true, description: 'The text to translate (up to 20,000 characters).' },
    from: { type: 'enum', values: CODES, default: 'en', description: `Language of the text: ${CODES.map((c) => `${c} ${LANGUAGES[c]}`).join(', ')}.` },
    to: { type: 'enum', values: CODES, default: 'es', description: 'Language to translate into.' },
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
    let text = input;
    for (const pair of steps) text = await translator.translate(pair, text);
    const via = steps.length > 1 ? ['en'] : [];
    return { text, data: { from, to, via, translation: text } };
  },
};
