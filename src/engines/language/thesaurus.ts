// Synonyms, opposites and definitions from WordNet 3.1 (Princeton University, WordNet licence;
// see src/data/README.md), in the compact form scripts/build-thesaurus.ts writes: one synset (a
// set of words sharing one meaning) per line, with its part of speech, words, definition and
// links to antonyms, similar adjectives and the broader term.
import { need, type Platform } from '../../platform.ts';
import { ToolError, type Engine } from '../../registry.ts';

export const WORDNET_CREDIT = 'WordNet 3.1 (Princeton University)';
const POS_NAMES = { n: 'noun', v: 'verb', a: 'adjective', r: 'adverb' } as const;
type Pos = keyof typeof POS_NAMES;

interface Synset { pos: Pos; words: string[]; gloss: string; links: string }
interface WordNet {
  synsets: Synset[];
  index: Map<string, { id: number; rank: number }[]>;
  /** Irregular forms from WordNet's exception lists: "<pos> <form>" to its base forms. */
  irregular: Map<string, string[]>;
}

export function parseWordNet(text: string): WordNet {
  const synsets: Synset[] = [];
  const index = new Map<string, { id: number; rank: number }[]>();
  const irregular = new Map<string, string[]>();
  for (const line of text.split('\n')) {
    if (line === '' || line.startsWith('#')) continue;
    if (line.startsWith('=')) {
      const [pos, form, bases] = line.slice(1).split('\t') as [string, string, string];
      irregular.set(`${pos} ${form}`, bases.split('|'));
      continue;
    }
    const [pos, wordList, gloss, links] = line.split('\t') as [Pos, string, string, string];
    const id = synsets.length;
    const words: string[] = [];
    for (const token of wordList.split('|')) {
      const tilde = token.indexOf('~');
      const word = tilde < 0 ? token : token.slice(0, tilde);
      const rank = tilde < 0 ? 1 : parseInt(token.slice(tilde + 1), 36);
      words.push(word);
      const key = word.toLowerCase();
      const list = index.get(key);
      if (list) list.push({ id, rank }); else index.set(key, [{ id, rank }]);
    }
    synsets.push({ pos, words, gloss, links: links ?? '' });
  }
  return { synsets, index, irregular };
}

let loaded: Promise<WordNet> | undefined;
const loadWordNet = (platform: Platform) => {
  if (!loaded) {
    loaded = need(platform, 'wordnet')().then(parseWordNet);
    loaded.catch(() => { loaded = undefined; });
  }
  return loaded;
};

// WordNet's detachment rules for inflected forms (its "morphy"); its exception lists, for
// irregular forms such as mice and went, are tried first.
const ENDINGS: Record<Pos, [string, string][]> = {
  n: [['s', ''], ['ses', 's'], ['xes', 'x'], ['zes', 'z'], ['ches', 'ch'], ['shes', 'sh'], ['men', 'man'], ['ies', 'y']],
  v: [['s', ''], ['ies', 'y'], ['es', 'e'], ['es', ''], ['ed', 'e'], ['ed', ''], ['ing', 'e'], ['ing', '']],
  a: [['er', ''], ['est', ''], ['er', 'e'], ['est', 'e']],
  r: [],
};

interface Sense { id: number; rank: number; lemma: string }

/** The senses of a word, most common first within each part of speech, trying base forms when the word itself is not there. */
function senses(wn: WordNet, word: string): Sense[] {
  const exact = (wn.index.get(word) ?? []).map((s) => ({ ...s, lemma: word }));
  const posWithExact = new Set(exact.map((s) => wn.synsets[s.id]!.pos));
  const extra: Sense[] = [];
  for (const pos of ['n', 'v', 'a', 'r'] as Pos[]) {
    if (posWithExact.has(pos)) continue;
    const listed = (wn.irregular.get(`${pos} ${word}`) ?? []).filter((b) => (wn.index.get(b) ?? []).some((s) => wn.synsets[s.id]!.pos === pos));
    if (listed.length) {
      for (const base of listed) extra.push(...wn.index.get(base)!.filter((s) => wn.synsets[s.id]!.pos === pos && !extra.some((e) => e.id === s.id)).map((s) => ({ ...s, lemma: base })));
      continue;
    }
    for (const [from, to] of ENDINGS[pos]) {
      if (!word.endsWith(from) || word.length <= from.length + 1) continue;
      const stem = word.slice(0, -from.length);
      // A doubled final consonant (running, stopped, bigger) is undone too.
      const bases = [stem + to, ...(to === '' && /([b-df-hj-np-tv-z])\1$/.test(stem) ? [stem.slice(0, -1)] : [])];
      const base = bases.find((b) => (wn.index.get(b) ?? []).some((s) => wn.synsets[s.id]!.pos === pos));
      if (base) { extra.push(...wn.index.get(base)!.filter((s) => wn.synsets[s.id]!.pos === pos).map((s) => ({ ...s, lemma: base }))); break; }
    }
  }
  return [...exact, ...extra];
}

const ORDER: Pos[] = ['n', 'v', 'a', 'r'];
const POS_PARAM = { any: undefined, noun: 'n', verb: 'v', adjective: 'a', adverb: 'r' } as const;

export const thesaurus: Engine = {
  id: 'thesaurus',
  params: {
    word: { type: 'string', required: true, description: 'A word or short phrase, such as "happy" or "look up".' },
    partOfSpeech: { type: 'enum', values: Object.keys(POS_PARAM), default: 'any', description: 'Only meanings as this part of speech.' },
    limit: { type: 'number', default: 8, description: 'The most meanings to show for each part of speech (1-50).' },
    examples: { type: 'boolean', default: true, description: 'Show WordNet\'s example sentences under each meaning.' },
  },
  async run(args, platform) {
    const word = String(args.word).trim().toLowerCase().replace(/’/g, "'").replace(/[\s_]+/g, ' ');
    if (word === '' || word.length > 80) throw new ToolError('"word" must be a word or short phrase');
    const limit = Number(args.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new ToolError('"limit" must be a whole number from 1 to 50');
    const only = POS_PARAM[args.partOfSpeech as keyof typeof POS_PARAM];
    const wn = await loadWordNet(platform);
    let found = senses(wn, word);
    if (found.length === 0 && word.includes('-')) found = senses(wn, word.replace(/-/g, ' '));
    // WordNet spells loanwords without accents (cafe, naive): try the word with its accents taken off.
    const folded = word.normalize('NFD').replace(/\p{M}/gu, '');
    if (found.length === 0 && folded !== word) found = senses(wn, folded);
    if (only) found = found.filter((s) => wn.synsets[s.id]!.pos === only);
    if (found.length === 0) {
      return { text: `"${word}" is not in WordNet${only ? ` as ${POS_NAMES[only] === 'adjective' ? 'an' : 'a'} ${POS_NAMES[only]}` : ''}. Check the spelling, or try the base form (run, not running).`, data: { word, count: 0, meanings: [] } };
    }

    const wordsOf = (id: number, not: string) => wn.synsets[id]!.words.filter((w) => w.toLowerCase() !== not);
    const linked = (synset: Synset, kind: string, not: string) => [...new Set(synset.links.split(' ').filter((l) => l.startsWith(kind)).flatMap((l) => wordsOf(parseInt(l.slice(1), 36), not)))];

    const meanings = ORDER.flatMap((pos) => found.filter((s) => wn.synsets[s.id]!.pos === pos).sort((a, b) => a.rank - b.rank || a.id - b.id).slice(0, limit).map((sense) => {
      const synset = wn.synsets[sense.id]!;
      const [definition, ...rest] = synset.gloss.split(/;\s*(?=")/);
      const examples = rest.map((e) => e.trim().replace(/^"|"$/g, '').replace(/"\s*$/, '')).filter(Boolean);
      return {
        partOfSpeech: POS_NAMES[pos], lemma: sense.lemma,
        definition: definition!.trim(), examples,
        synonyms: wordsOf(sense.id, sense.lemma),
        similar: linked(synset, '&', sense.lemma),
        antonyms: linked(synset, '!', sense.lemma),
        broader: linked(synset, '@', sense.lemma).slice(0, 4),
      };
    }));

    const all = [...new Set(meanings.flatMap((m) => [...m.synonyms, ...m.similar]))];
    const lemmas = [...new Set(meanings.map((m) => m.lemma))];
    const out = [`${word}${lemmas.some((l) => l !== word) ? ` (${lemmas.join(', ')})` : ''}: ${meanings.length} meaning${meanings.length === 1 ? '' : 's'}`];
    if (all.length) out.push(`Synonyms: ${all.slice(0, 30).join(', ')}${all.length > 30 ? ` … and ${all.length - 30} more` : ''}`);
    let pos = '';
    let n = 0;
    for (const m of meanings) {
      if (m.partOfSpeech !== pos) { pos = m.partOfSpeech; n = 0; out.push('', pos[0]!.toUpperCase() + pos.slice(1)); }
      out.push(`${++n}. ${m.definition}`);
      if (args.examples && m.examples.length) out.push(`   e.g. ${m.examples.slice(0, 2).map((e) => `"${e}"`).join('; ')}`);
      if (m.synonyms.length) out.push(`   Same: ${m.synonyms.join(', ')}`);
      if (m.similar.length) out.push(`   Similar: ${m.similar.slice(0, 12).join(', ')}${m.similar.length > 12 ? ' …' : ''}`);
      if (m.antonyms.length) out.push(`   Opposite: ${m.antonyms.join(', ')}`);
      if (m.broader.length) out.push(`   Broader: ${m.broader.join(', ')}`);
    }
    out.push('', `From ${WORDNET_CREDIT}.`);
    return { text: out.join('\n'), data: { word, count: meanings.length, synonyms: all, meanings } };
  },
};
