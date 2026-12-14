// Word-level analysis of English text: frequencies, keyword density, letter counts,
// syllables, readability scores and passive voice.
import { ToolError, type Engine, parseDecimal } from '../../registry.ts';
import { countSentences } from '../text/analyze.ts';
import { graphemes, splitLines, wordsIn } from '../text/shared.ts';
import { CMU_CREDIT, loadPronunciations } from '../everyday/pronounce.ts';

/** The words of a text in NFC, so that canonically equivalent spellings count as one word. */
export const wordsOf = (text: string): string[] => wordsIn(text.normalize('NFC'));

/** Common English function words, left out of keyword lists when asked. */
export const STOP_WORDS = new Set(`a about above after again against all also am an and any are aren't as at be because been before being below between
both but by can can't cannot could couldn't did didn't do does doesn't doing don't down during each few for from further had hadn't has hasn't have
haven't having he he'd he'll he's her here here's hers herself him himself his how how's i i'd i'll i'm i've if in into is isn't it it's its itself
just let's me more most mustn't my myself no nor not now of off on once only or other ought our ours ourselves out over own same shan't she she'd
she'll she's should shouldn't so some such than that that's the their theirs them themselves then there there's these they they'd they'll they're
they've this those through to too under until up us very was wasn't we we'd we'll we're we've were weren't what what's when when's where where's
which while who who's whom why why's will with won't would wouldn't you you'd you'll you're you've your yours yourself yourselves`.split(/\s+/));

const round = (value: number, places = 2) => Math.round(value * 10 ** places) / 10 ** places;
const plainWord = (word: string) => word.toLowerCase().replace(/’/g, "'");

const limitParam = { type: 'number', description: 'The most entries to list, 1 to 10000.', default: 50 } as const;
const checkLimit = (limit: number) => {
  if (!Number.isInteger(limit) || limit < 1 || limit > 10_000) throw new ToolError('"limit" must be a whole number from 1 to 10000');
};

// ----- word frequency -----

export const wordFrequency: Engine = {
  id: 'word-frequency',
  params: {
    input: { type: 'text', description: 'The text to count.', required: true },
    skipCommonWords: { type: 'boolean', description: 'Leave out common English words such as "the", "and" and "of".', default: false },
    minLength: { type: 'number', description: 'Leave out words shorter than this many letters.', default: 1 },
    caseSensitive: { type: 'boolean', description: 'Count "Apple" and "apple" separately.', default: false },
    limit: limitParam,
  },
  run({ input, skipCommonWords, minLength, caseSensitive, limit }) {
    checkLimit(limit);
    const words = wordsOf(input);
    const counts = new Map<string, number>();
    for (const word of words) {
      const key = caseSensitive ? word.replace(/’/g, "'") : plainWord(word);
      if ([...key].length < minLength || (skipCommonWords && STOP_WORDS.has(plainWord(word)))) continue;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const sorted = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    const rows = sorted.slice(0, limit).map(([word, count]) => ({ word, count, percent: round((count / words.length) * 100) }));
    if (rows.length === 0) return { text: 'No words to count.', data: { totalWords: words.length, uniqueWords: 0, words: [] } };
    return {
      text: rows.map((r) => `${r.word}\t${r.count}\t${r.percent}%`).join('\n'),
      data: { totalWords: words.length, uniqueWords: counts.size, words: rows },
    };
  },
};

// ----- keyword density -----

/** Phrases of n words that do not cross sentence ends or other punctuation. */
function phrases(text: string, n: number, skipCommon: boolean): Map<string, number> {
  const counts = new Map<string, number>();
  for (const run of text.split(/[.!?;:,()"“”…\n\r]+/)) {
    const words = wordsOf(run).map(plainWord);
    for (let i = 0; i + n <= words.length; i++) {
      const gram = words.slice(i, i + n);
      if (skipCommon && (STOP_WORDS.has(gram[0]!) || STOP_WORDS.has(gram[n - 1]!))) continue;
      const key = gram.join(' ');
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

export const keywordDensity: Engine = {
  id: 'keyword-density',
  params: {
    input: { type: 'text', description: 'The page or article text.', required: true },
    keywords: { type: 'text', description: 'Optional keywords or phrases to check, one per line; when empty, the most used one-, two- and three-word phrases are listed.', default: '' },
    skipCommonWords: { type: 'boolean', description: 'In the automatic lists, leave out phrases that start or end with a common word such as "the" or "of".', default: true },
    minCount: { type: 'number', description: 'In the automatic lists, leave out phrases used fewer times than this.', default: 2 },
    limit: { ...limitParam, description: 'The most phrases to list for each length, 1 to 10000.', default: 10 },
  },
  run({ input, keywords, skipCommonWords, minCount, limit }) {
    checkLimit(limit);
    const total = wordsOf(input).length;
    if (total === 0) throw new ToolError('The text has no words');
    const density = (count: number) => round((count / total) * 100);
    const wanted = String(keywords).split(/\r\n|\r|\n/).map((k) => wordsOf(k).map(plainWord).join(' ')).filter(Boolean);
    if (wanted.length > 0) {
      const rows = wanted.map((phrase) => {
        const n = phrase.split(' ').length;
        const count = phrases(input, n, false).get(phrase) ?? 0;
        return { phrase, count, density: density(count) };
      });
      return {
        text: rows.map((r) => `${r.phrase}\t${r.count}\t${r.density}%`).join('\n'),
        data: { totalWords: total, keywords: rows },
      };
    }
    const lists: Record<string, { phrase: string; count: number; density: number }[]> = {};
    const blocks: string[] = [];
    for (const n of [1, 2, 3]) {
      const rows = [...phrases(input, n, skipCommonWords)]
        .filter(([, count]) => count >= minCount)
        .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
        .slice(0, limit)
        .map(([phrase, count]) => ({ phrase, count, density: density(count) }));
      const name = ['words', 'twoWordPhrases', 'threeWordPhrases'][n - 1]!;
      lists[name] = rows;
      blocks.push(`${['One word', 'Two words', 'Three words'][n - 1]}:\n${rows.length ? rows.map((r) => `${r.phrase}\t${r.count}\t${r.density}%`).join('\n') : '(none)'}`);
    }
    return { text: `${total} words. Density is uses per 100 words.\n\n${blocks.join('\n\n')}`, data: { totalWords: total, ...lists } };
  },
};

// ----- character frequency -----

const SHOW: Record<string, string> = { ' ': 'space', '\t': 'tab', '\n': 'newline', '\r': 'return', ' ': 'no-break space' };

/** Code point order (JavaScript's < compares UTF-16 units, which puts U+FF5A after U+10428). */
function byCodePoint(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i]!.codePointAt(0)! - y[i]!.codePointAt(0)!;
    if (d) return d;
  }
  return x.length - y.length;
}

export const characterFrequency: Engine = {
  id: 'character-frequency',
  params: {
    input: { type: 'text', description: 'The text to count.', required: true },
    count: { type: 'enum', values: ['letters', 'letters-digits', 'visible', 'all'], description: 'Which characters to count: letters only, letters and digits, everything except whitespace, or everything.', default: 'letters' },
    caseSensitive: { type: 'boolean', description: 'Count "A" and "a" separately.', default: false },
    order: { type: 'enum', values: ['count', 'alphabet'], description: 'Most frequent first, or in alphabetical (code point) order.', default: 'count' },
  },
  run({ input, count, caseSensitive, order }) {
    const keep = { letters: /^\p{L}/u, 'letters-digits': /^[\p{L}\p{N}]/u, visible: /^\S/u, all: /^[\s\S]/u }[count as 'letters']!;
    const counts = new Map<string, number>();
    let total = 0;
    // NFC first, so a precomposed and a decomposed é are the same character.
    for (let char of graphemes(input.replace(/\r\n/g, '\n').normalize('NFC'))) {
      if (!keep.test(char)) continue;
      if (!caseSensitive) char = char.toLowerCase();
      counts.set(char, (counts.get(char) ?? 0) + 1);
      total++;
    }
    if (total === 0) return { text: 'No characters to count.', data: { total: 0, distinct: 0, characters: [] } };
    const rows = [...counts].map(([char, n]) => ({ char, count: n, percent: round((n / total) * 100) }));
    rows.sort(order === 'alphabet' ? (a, b) => byCodePoint(a.char, b.char) : (a, b) => b.count - a.count || byCodePoint(a.char, b.char));
    return {
      text: rows.map((r) => `${SHOW[r.char] ?? r.char}\t${r.count}\t${r.percent}%`).join('\n'),
      data: { total, distinct: rows.length, characters: rows },
    };
  },
};

// ----- syllables -----

// Words the rules below get wrong, with their syllable counts.
const SYLLABLE_EXCEPTIONS: Record<string, number> = {
  people: 2, business: 2, every: 2, everything: 3, everyone: 3, everybody: 4, different: 3, area: 3, idea: 3, ideas: 3, poem: 2, poems: 2,
  poet: 2, poetry: 3, create: 2, created: 3, recipe: 3, simile: 3, apostrophe: 4, catastrophe: 4, naive: 2, quiet: 2, diet: 2, science: 2,
  fire: 1, hour: 1, hours: 1, our: 1, flower: 2, power: 2, tower: 2, shower: 2, coyote: 3, cafe: 2, karate: 3, maybe: 2, someone: 2,
  sometimes: 2, somewhere: 2, something: 2, anyone: 3, evening: 2, ruined: 2, toward: 2, towards: 2, being: 2, eyes: 1, eye: 1,
};

/** Estimated syllables in an English word: vowel groups, with rules for silent e, -ed, -es and common vowel pairs. */
export function syllables(word: string): number {
  const w = word.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '');
  if (w === '') return 0;
  if (Object.hasOwn(SYLLABLE_EXCEPTIONS, w)) return SYLLABLE_EXCEPTIONS[w]!;
  const groups = (text: string) => (text.match(/[aeiouy]+/g) ?? []).length;
  // Short words: a final e after another vowel is silent (one, are, ice).
  if (w.length <= 3) return Math.max(1, groups(w.replace(/([aeiouy][^aeiouy]?)e$/, '$1')));
  let s = w;
  // -ing straight after a vowel is a syllable the vowel group hides: going, saying.
  const extra = /[aeiouy]ing$/.test(s) ? 1 : 0;
  // Silent -ed (jumped) unless after t or d (wanted); silent -es (makes) unless after a hissing sound (boxes, pages).
  if (/[^aeiouy]les$/.test(s)) s = s.slice(0, -1);
  else if (/ed$/.test(s) && !/[td]ed$/.test(s)) s = s.slice(0, -2);
  else if (/es$/.test(s) && !/(s|x|z|ch|sh|c|g)es$/.test(s)) s = s.slice(0, -2);
  // Silent e before common endings: lovely, statement, hopeful, kindness.
  s = s.replace(/([^aeiouy])e(ly|ment|ments|ful|ness|less)$/, '$1$2');
  // A final e is silent, except in -le after a consonant (table) and -ee (free).
  if (/e$/.test(s) && !/[^aeiouy]le$/.test(s) && !/ee$/.test(s)) s = s.slice(0, -1);
  // A leading y is a consonant: yellow.
  if (s.startsWith('y')) s = s.slice(1);
  // Vowel pairs that are usually two syllables: piano, lion, actual, video, happier.
  const split = (s.match(/[^cts]ia|[^tscgx]io|[^qg]ua|eo|ie(?:r|st)$|ii/g) ?? []).length;
  return Math.max(1, groups(s) + split + extra);
}

export const syllableCounter: Engine = {
  id: 'syllable-counter',
  params: {
    input: { type: 'text', description: 'The words or lines to count. Words the CMU Pronouncing Dictionary does not have are estimated from spelling rules.', required: true },
    pattern: { type: 'string', description: 'Optional syllables each line should have, separated by commas, such as 5,7,5 for a haiku; empty lines are skipped.', default: '' },
    showWords: { type: 'boolean', description: 'List every word with its count.', default: false },
  },
  async run({ input, pattern, showWords }, platform) {
    const lines = splitLines(input).lines.filter((line) => line.trim() !== '');
    if (lines.length === 0) throw new ToolError('Type some words to count');
    const { byWord } = await loadPronunciations(platform);
    const estimated = new Set<string>();
    // The dictionary's count, the fewest of its pronunciations (fire, every), with any others it lists;
    // the spelling rules for words it lacks.
    const count = (part: string): { syllables: number; also?: number[] } => {
      const sounds = byWord.get(part);
      if (sounds) {
        const counts = [...new Set(sounds.map((s) => s.syllables))].sort((a, b) => a - b);
        return counts.length > 1 ? { syllables: counts[0]!, also: counts.slice(1) } : { syllables: counts[0]! };
      }
      // A contraction the dictionary lacks counts as its first part (would've as would).
      const apostrophe = part.indexOf("'");
      if (apostrophe > 0) return count(part.slice(0, apostrophe));
      const n = syllables(part);
      if (n > 0) estimated.add(part);
      return { syllables: n };
    };
    const rows = lines.map((line) => {
      const words = wordsOf(line).map((word) => {
        const parts = word.toLowerCase().replace(/’/g, "'").split('-').map((part) => part.replace(/^'+|'+$/g, '')).filter(Boolean).map(count);
        const also = parts.length === 1 && parts[0]!.also ? { also: parts[0]!.also } : {};
        return { word, syllables: parts.reduce((sum, p) => sum + p.syllables, 0), ...also };
      });
      return { line, syllables: words.reduce((sum, w) => sum + w.syllables, 0), words };
    });
    const total = rows.reduce((sum, r) => sum + r.syllables, 0);
    const shown = (w: { word: string; syllables: number; also?: number[] }) => `${w.word} ${w.syllables}${w.also ? ` (or ${w.also.join(' or ')})` : ''}`;
    const out = rows.map((r) => `${r.syllables}\t${r.line.trim()}${showWords ? `\n\t${r.words.map(shown).join(', ')}` : ''}`);
    const data: Record<string, unknown> = { total, lines: rows.map(({ line, syllables: s, words }) => ({ line: line.trim(), syllables: s, words })) };
    let verdict = '';
    if (String(pattern).trim() !== '') {
      const want = String(pattern).split(/[\s,/-]+/).filter(Boolean).map((t) => parseDecimal(t) ?? NaN);
      if (want.some((n) => !Number.isInteger(n) || n < 0)) throw new ToolError('"pattern" must be whole numbers separated by commas, such as 5,7,5');
      const problems: string[] = [];
      if (rows.length !== want.length) problems.push(`${rows.length} line${rows.length === 1 ? '' : 's'}, expected ${want.length}`);
      rows.forEach((r, i) => { if (want[i] !== undefined && r.syllables !== want[i]) problems.push(`line ${i + 1} has ${r.syllables}, expected ${want[i]}`); });
      data.matches = problems.length === 0;
      data.pattern = want;
      verdict = problems.length === 0 ? `\n\nFits the ${want.join('-')} pattern.` : `\n\nDoes not fit the ${want.join('-')} pattern: ${problems.join('; ')}.`;
    }
    const guesses = [...estimated];
    data.estimated = guesses;
    const note = guesses.length ? `\n\nEstimated from spelling, not in the ${CMU_CREDIT}: ${guesses.join(', ')}.` : '';
    return { text: `${out.join('\n')}\n\nTotal: ${total} syllable${total === 1 ? '' : 's'}${verdict}${note}`, data };
  },
};

// ----- readability -----

const EASE_BANDS: [number, string][] = [[90, 'very easy'], [80, 'easy'], [70, 'fairly easy'], [60, 'plain English'], [50, 'fairly difficult'], [30, 'difficult'], [-Infinity, 'very difficult']];

export const readabilityScore: Engine = {
  id: 'readability-score',
  params: {
    input: { type: 'text', description: 'The English text to score; a few sentences at least.', required: true },
  },
  run({ input }) {
    const words = wordsOf(input).filter((word) => /\p{L}/u.test(word));
    const sentences = Math.max(1, countSentences(input));
    if (words.length === 0) throw new ToolError('The text has no words');
    // Hyphenated words count part by part (well-known); an apostrophe adds no syllable (don't, it's).
    const counts = words.map((word) => word.replace(/['’]/g, '').split('-').reduce((sum, part) => sum + syllables(part), 0));
    const syllableTotal = counts.reduce((a, b) => a + b, 0);
    const polysyllables = counts.filter((n) => n >= 3).length;
    const letters = words.reduce((sum, word) => sum + (word.match(/[\p{L}\p{N}]/gu)?.length ?? 0), 0);
    const W = words.length;
    const wps = W / sentences;
    const spw = syllableTotal / W;
    const ease = 206.835 - 1.015 * wps - 84.6 * spw;
    const data = {
      words: W, sentences, syllables: syllableTotal, polysyllables,
      fleschReadingEase: round(ease, 1),
      fleschKincaidGrade: round(0.39 * wps + 11.8 * spw - 15.59, 1),
      gunningFog: round(0.4 * (wps + 100 * (polysyllables / W)), 1),
      smog: round(1.043 * Math.sqrt(polysyllables * (30 / sentences)) + 3.1291, 1),
      colemanLiau: round(0.0588 * ((letters / W) * 100) - 0.296 * ((sentences / W) * 100) - 15.8, 1),
      automatedReadabilityIndex: round(4.71 * (letters / W) + 0.5 * wps - 21.43, 1),
      averageWordsPerSentence: round(wps, 1),
      averageSyllablesPerWord: round(spw, 2),
      band: EASE_BANDS.find(([min]) => ease >= min)![1],
    };
    // The formulas run past their scales on very easy or very hard text (a grade of -0.6, an ease of 109). The text
    // shows them clamped to the scale, grades from 0 and ease from 0 to 100; data keeps the raw values.
    const grade = (n: number) => String(Math.max(0, n));
    const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
    const text = [
      `Flesch reading ease: ${Math.min(100, Math.max(0, data.fleschReadingEase))} of 100, higher is easier (${data.band})`,
      `Flesch-Kincaid grade: ${grade(data.fleschKincaidGrade)}`,
      `Gunning fog: ${grade(data.gunningFog)}`,
      `SMOG: ${grade(data.smog)}`,
      `Coleman-Liau: ${grade(data.colemanLiau)}`,
      `Automated readability index: ${grade(data.automatedReadabilityIndex)}`,
      'Grades are US school years: 8 means a reader of about 13 or 14 can follow the text.',
      `${plural(W, 'word')}, ${plural(sentences, 'sentence')}, ${plural(syllableTotal, 'syllable')} (${polysyllables} word${polysyllables === 1 ? '' : 's'} of three or more)`,
      ...(W < 100 || sentences < 3 ? ['The text is short (under 100 words or 3 sentences), so these scores are only rough.'] : []),
    ].join('\n');
    return { text, data };
  },
};

// ----- passive voice and long sentences -----

const BE = 'am|is|are|was|were|be|been|being|is not|was not|are not|were not|isn\'t|wasn\'t|aren\'t|weren\'t|get|gets|got|gotten|getting';
const IRREGULAR = `arisen awoken beaten become begun bent bet bitten bled blown born borne bought bound bred brought broken built burnt burst
caught chosen clung come cost crept cut dealt done drawn dreamt driven drunk dug eaten fallen fed felt fought found fled flung flown forbidden
forgotten forgiven frozen given gone ground grown hung heard held hidden hit hurt kept knelt known laid led leant leapt learnt left lent let lain
lit lost made meant met mistaken overcome paid proven put quit read rid ridden risen run said sought seen sold sent set sewn shaken shed shone
shot shown shrunk shut sung sunk slain slept slid slung spoken sped spent spilt spun spread sprung stood stolen stuck stung struck sworn swept
swollen swum swung taken taught torn told thought thrown thrust trodden understood undertaken upset woken worn woven wept won wound withdrawn
withheld written`.split(/\s+/);
const NOT_PARTICIPLE = new Set('bed red need speed seed feed indeed hundred shed breed greed weed proceed exceed succeed sacred naked wicked rugged ragged'.split(' '));
const ADJECTIVES = new Set('interested tired excited bored scared worried pleased surprised confused embarrassed delighted disappointed satisfied amazed annoyed ashamed concerned convinced determined dressed engaged exhausted frightened involved married prepared qualified related relaxed retired shocked supposed talented terrified thrilled'.split(' '));
const PASSIVE = new RegExp(`\\b(${BE})\\s+(?:(\\w+ly|not|also|often|never|always|already|still|just)\\s+)?(\\w+ed|${IRREGULAR.join('|')})\\b`, 'gi');

export const passiveVoice: Engine = {
  id: 'passive-voice',
  params: {
    input: { type: 'text', description: 'The English text to check.', required: true },
    maxWords: { type: 'number', description: 'Flag sentences longer than this many words; 0 turns the check off.', default: 25 },
    passive: { type: 'boolean', description: 'Flag phrases that look like the passive voice: a form of "be" or "get" followed by a past participle.', default: true },
  },
  run({ input, maxWords, passive }) {
    if (!Number.isInteger(maxWords) || maxWords < 0) throw new ToolError('"maxWords" must be a whole number, 0 or more');
    const findings: { sentence: number; line: number; kind: 'passive' | 'long'; match: string; words: number; text: string }[] = [];
    // A point between digits (3.5) does not end a sentence.
    const re = /(?:[^.!?…]|(?<=\d)\.(?=\d))+(?:[.!?…]+["'’”)\]]*|$)/g;
    let index = 0;
    for (const m of input.matchAll(re)) {
      const sentence = m[0].trim();
      if (!/\p{L}/u.test(sentence)) continue;
      index++;
      const offset = m.index! + m[0].indexOf(sentence[0]!);
      const line = input.slice(0, offset).split(/\r\n|\r|\n/).length;
      const words = wordsOf(sentence).length;
      const flat = sentence.replace(/\s+/g, ' ');
      if (passive) {
        for (const p of flat.matchAll(PASSIVE)) {
          const participle = p[3]!.toLowerCase();
          if (NOT_PARTICIPLE.has(participle) || ADJECTIVES.has(participle) || participle.length < 3) continue;
          findings.push({ sentence: index, line, kind: 'passive', match: p[0], words, text: flat });
        }
      }
      if (maxWords > 0 && words > maxWords) findings.push({ sentence: index, line, kind: 'long', match: `${words} words`, words, text: flat });
    }
    const passiveCount = findings.filter((f) => f.kind === 'passive').length;
    const longCount = findings.filter((f) => f.kind === 'long').length;
    const summary = `${index} sentence${index === 1 ? '' : 's'}: ${passiveCount} possible passive phrase${passiveCount === 1 ? '' : 's'}, ${longCount} long sentence${longCount === 1 ? '' : 's'}.`;
    // One entry per flagged sentence, listing everything found in it.
    const bySentence = new Map<number, typeof findings>();
    for (const f of findings) bySentence.set(f.sentence, [...(bySentence.get(f.sentence) ?? []), f]);
    const entries = [...bySentence.values()].map((list) => {
      const passives = list.filter((f) => f.kind === 'passive').map((f) => `"${f.match}"`);
      const notes = [...(passives.length ? [`passive ${passives.join(', ')}`] : []), ...list.filter((f) => f.kind === 'long').map((f) => `long (${f.match})`)];
      return `line ${list[0]!.line}, sentence ${list[0]!.sentence}: ${notes.join('; ')}\n  ${list[0]!.text}`;
    });
    const text = findings.length === 0 ? `${summary} Nothing to flag.` : `${summary}\n\n${entries.join('\n')}`;
    return { text, data: { sentences: index, passive: passiveCount, long: longCount, findings } };
  },
};
