// More word tools on the ENABLE list (see words.ts): a random word, a crossword
// pattern finder and a rhyme finder that goes by sound (pronounce.ts), falling back to
// spelling for words it does not know. Common words come first, ranked by the zxcvbn-ts
// English frequency lists.
import { ToolError, type Engine } from '../../registry.ts';
import { randomSource } from '../design/util.ts';
import { seedOf } from '../games/puzzles.ts';
import type { Platform } from '../../platform.ts';
import { COMMON, lettersOnly, line, loadRanks, loadWords, order } from './words.ts';
import { isOffensive } from './offensive.ts';
import { CMU_CREDIT, loadPronunciations, nearKey, respell, type Rhymer } from './pronounce.ts';

const seedParam = { type: 'string', default: '', description: 'Any text; the same seed and settings give the same words. Empty picks a random seed, which is reported.' } as const;

const whole = (value: number, name: string, min: number, max: number) => {
  if (!Number.isInteger(value) || value < min || value > max) throw new ToolError(`"${name}" must be a whole number from ${min} to ${max}`);
  return value;
};

// ---------------------------------------------------------------- random word

export const randomWord: Engine = {
  id: 'random-word',
  params: {
    count: { type: 'number', default: 1, description: 'How many words, 1 to 100.' },
    minLength: { type: 'number', default: 3, description: 'Shortest word, 2 to 15 letters.' },
    maxLength: { type: 'number', default: 8, description: 'Longest word, 2 to 15 letters.' },
    startsWith: { type: 'string', default: '', description: 'Only words that start with these letters.' },
    common: { type: 'boolean', default: true, description: 'Only everyday words (the 30,000 most used in English speech); off draws from the whole ENABLE list of 172,823 words, many of them rare. Slurs and crude words are left out either way.' },
    seed: seedParam,
  },
  async run(args, platform) {
    const count = whole(args.count, 'count', 1, 100);
    const min = whole(args.minLength, 'minLength', 2, 15);
    const max = whole(args.maxLength, 'maxLength', 2, 15);
    if (min > max) throw new ToolError('"minLength" is more than "maxLength"');
    const starts = lettersOnly(args.startsWith, 'startsWith');
    const [words, rank] = await Promise.all([loadWords(platform), loadRanks()]);
    // Slurs and crude words are never drawn, from either pool: the draws are for games and classrooms.
    const pool = words.filter((w) => w.length >= min && w.length <= max && w.startsWith(starts) && (!args.common || (rank.get(w) ?? Infinity) < COMMON) && !isOffensive(w));
    if (pool.length === 0) throw new ToolError('No words fit these settings; allow other lengths or turn off "common"');
    const used = seedOf(args.seed);
    const random = randomSource(used);
    const bag = [...pool];
    const picked: string[] = [];
    for (let i = 0; i < count && bag.length > 0; i++) picked.push(bag.splice(Math.floor(random() * bag.length), 1)[0]!);
    const short = picked.length < count ? `\nOnly ${picked.length} words fit, so each appears once.` : '';
    return { text: `${picked.join('\n')}\n\nDrawn from ${pool.length} words; seed: ${used}${short}`, data: { words: picked, pool: pool.length, seed: used } };
  },
};

// ---------------------------------------------------------------- crossword helper

export const crosswordHelp: Engine = {
  id: 'crossword-help',
  params: {
    pattern: { type: 'string', required: true, description: 'The answer as you have it: known letters, and ? (or . or _) for each empty square, such as "c?t" or "?a??le". The length is the number of squares.' },
    include: { type: 'string', default: '', description: 'Letters that must appear somewhere in the answer.' },
    exclude: { type: 'string', default: '', description: 'Letters the answer cannot contain.' },
    limit: { type: 'number', default: 100, description: 'The most words to show (1-2000).' },
  },
  async run(args, platform) {
    const text = String(args.pattern).trim().toLowerCase().replace(/\s+/g, '');
    if (!/^[a-z?_.]+$/.test(text)) throw new ToolError('"pattern" may contain letters and ?, _ or . for an empty square, such as "c?t"');
    if (text.length < 2 || text.length > 20) throw new ToolError('"pattern" must be 2 to 20 squares long');
    const limit = whole(args.limit, 'limit', 1, 2000);
    const include = lettersOnly(args.include, 'include');
    const exclude = lettersOnly(args.exclude, 'exclude');
    const clash = [...include].find((ch) => exclude.includes(ch));
    if (clash) throw new ToolError(`"${clash}" is in both include and exclude`);
    const re = new RegExp(`^${text.replace(/[?_.]/g, '[a-z]')}$`);
    const [words, rank] = await Promise.all([loadWords(platform), loadRanks()]);
    const found = words.filter((w) => w.length === text.length && re.test(w) && [...include].every((ch) => w.includes(ch)) && ![...exclude].some((ch) => w.includes(ch)));
    const open = [...text].filter((ch) => !/[a-z]/.test(ch)).length;
    if (found.length === 0) return { text: `No ${text.length}-letter words fit "${text}".`, data: { count: 0, common: [], rarer: [] } };
    const ranked = order(found, rank);
    return {
      text: line(`${text.length} letters, ${open} unknown`, ranked, limit),
      data: { count: found.length, common: ranked.common, rarer: ranked.rarer },
    };
  },
};

// ---------------------------------------------------------------- rhymes

const isVowel = (word: string, i: number) => 'aeiou'.includes(word[i]!) || (word[i] === 'y' && i > 0);

/**
 * The spelled rhyme of a word: from its last vowel group to the end ("cat" -> "at",
 * "night" -> "ight"). A silent final e after a consonant goes with the vowel before it
 * ("cake" -> "ake").
 */
export function rhymeKey(word: string): string {
  let end = word.length;
  if (end > 2 && word[end - 1] === 'e' && !isVowel(word, end - 2)) {
    // Look for a vowel before the final consonants; without one the e is the vowel ("the").
    let i = end - 2;
    while (i >= 0 && !isVowel(word, i)) i--;
    if (i >= 0) end = i + 1;
  }
  let i = end - 1;
  while (i >= 0 && !isVowel(word, i)) i--;
  if (i < 0) return word;
  while (i > 0 && isVowel(word, i - 1)) i--;
  return word.slice(i);
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export const rhymeFind: Engine = {
  id: 'rhyme-find',
  params: {
    word: { type: 'string', required: true, description: 'The word to rhyme, such as "light".' },
    syllables: { type: 'number', default: 0, description: 'Only rhymes with this many syllables, 1 to 10; 0 for any.' },
    near: { type: 'boolean', default: true, description: 'Also list near rhymes: the same stressed vowel with similar consonants after it (light, ride, like).' },
    wordsOnly: { type: 'boolean', default: true, description: 'Only dictionary words; off adds names, abbreviations and contractions.' },
    limit: { type: 'number', default: 40, description: 'The most words to show for each syllable count (1-2000).' },
  },
  async run(args, platform) {
    // Accents are folded, so "café" is looked up as "cafe".
    const word = String(args.word).trim().toLowerCase().replace(/’/g, "'").normalize('NFD').replace(/\p{M}/gu, '');
    if (!/^[a-z][a-z']*$/.test(word)) throw new ToolError('"word" must be one word written with the letters a to z');
    const syllables = whole(args.syllables, 'syllables', 0, 10);
    const limit = whole(args.limit, 'limit', 1, 2000);
    const [sounds, rank] = await Promise.all([loadPronunciations(platform), loadRanks()]);
    const own = sounds.byWord.get(word);
    if (!own) return spellingRhymes(word, syllables, limit, platform, rank);

    const keep = (r: Rhymer) => r.word.toLowerCase() !== word && (!args.wordsOnly || r.isWord) && (syllables === 0 || r.syllables === syllables);
    // Common words first, then the rest in alphabetical order, in groups by syllables.
    const grouped = (found: Rhymer[]) => {
      const groups = new Map<number, string[]>();
      for (const n of [...new Set(found.map((r) => r.syllables))].sort((a, b) => a - b)) {
        const ranked = order(found.filter((r) => r.syllables === n).map((r) => r.word), rank);
        groups.set(n, [...ranked.common, ...ranked.rarer]);
      }
      return groups;
    };
    const show = (label: string, groups: Map<number, string[]>) => {
      if (groups.size === 0) return [`${label}: none${syllables ? ` of ${plural(syllables, 'syllable')}` : ''}`];
      return [...groups].map(([n, words]) => {
        const more = words.length > limit ? ` … and ${words.length - limit} more` : '';
        return `${label}, ${plural(n, 'syllable')} (${words.length}): ${words.slice(0, limit).join(', ')}${more}`;
      });
    };
    const asObject = (groups: Map<number, string[]>) => Object.fromEntries(groups);
    const count = (groups: Map<number, string[]>) => [...groups.values()].reduce((sum, w) => sum + w.length, 0);

    const keys = [...new Set(own.map((s) => s.key))];
    const blocks: string[] = [];
    const pronunciations = keys.map((key, i) => {
      const perfect = grouped((sounds.byKey.get(key) ?? []).filter(keep));
      const lines = [i === 0 ? `${word}: rhyme sound "${respell(key)}"` : `${word} also said with rhyme sound "${respell(key)}"`, ...show('Perfect', perfect)];
      const result: Record<string, unknown> = { sound: key, perfectCount: count(perfect), perfect: asObject(perfect) };
      if (args.near) {
        const target = nearKey(key);
        const seen = new Set((sounds.byKey.get(key) ?? []).map((r) => r.word));
        const found: Rhymer[] = [];
        for (const [other, list] of sounds.byKey) {
          if (other === key || other[0] !== key[0] || nearKey(other) !== target) continue;
          for (const r of list) if (!seen.has(r.word) && keep(r)) { seen.add(r.word); found.push(r); }
        }
        const near = grouped(found);
        lines.push(...show('Near', near));
        Object.assign(result, { nearCount: count(near), near: asObject(near) });
      }
      blocks.push(lines.join('\n'));
      return result;
    });
    const note = `Matched by sound from the last stressed vowel to the end, from the ${CMU_CREDIT}.`;
    return { text: `${blocks.join('\n\n')}\n\n${note}`, data: { word, method: 'sound', pronunciations } };
  },
};

// Words the dictionary does not have are matched by their spelling on the ENABLE list.
async function spellingRhymes(word: string, syllables: number, limit: number, platform: Platform, rank: Map<string, number>) {
  const key = rhymeKey(word);
  // Vowel groups, less a silent final e (cake, but not table): a rough syllable count.
  const groups = (w: string) => Math.max(1, (w.match(/[aeiou]+|(?<=.)y/g) ?? []).length - (/[^aeiouy]e$/.test(w) && !/[^aeiouy]le$/.test(w) ? 1 : 0));
  const words = await loadWords(platform);
  const found = words.filter((w) => w !== word && w.endsWith(key) && rhymeKey(w) === key && !word.endsWith(w) && (syllables === 0 || groups(w) === syllables));
  const note = `"${word}" is not in the ${CMU_CREDIT}, so its sound is unknown. These words are matched by spelling only: they end in the same letters from the last vowel, which may not sound the same.`;
  const base = { word, method: 'spelling', ending: key, count: found.length };
  if (found.length === 0) return { text: `${note}\n\nSpelling only, ending in -${key}: none`, data: { ...base, common: [], rarer: [] } };
  const ranked = order(found, rank);
  return { text: `${note}\n\n${line(`Spelling only, ending in -${key}`, ranked, limit)}`, data: { ...base, common: ranked.common, rarer: ranked.rarer } };
}
