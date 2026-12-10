import { ToolError, type Engine } from '../../registry.ts';
import { wholeNumber } from './shared.ts';

const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;

/** Words typed twice in a row, such as "the the". */
export const doubledWords: Engine = {
  id: 'doubled-words',
  params: {
    input: { type: 'text', description: 'The text to check.', required: true },
    caseSensitive: { type: 'boolean', description: 'When false, "The the" counts as a repeat.', default: false },
  },
  run({ input, caseSensitive }) {
    const tokens = [...input.matchAll(WORD)];
    const fold = (word: string) => (caseSensitive ? word : word.toLowerCase());
    const found: { word: string; line: number; repeats: number }[] = [];
    for (let i = 0; i < tokens.length; i++) {
      let j = i;
      // A repeat is the same word again with only whitespace in between.
      while (
        j + 1 < tokens.length
        && fold(tokens[j + 1]![0]) === fold(tokens[i]![0])
        && /^\s+$/.test(input.slice(tokens[j]!.index + tokens[j]![0].length, tokens[j + 1]!.index))
      ) j++;
      if (j > i) {
        const line = input.slice(0, tokens[i]!.index).split(/\r\n|\r|\n/).length;
        found.push({ word: tokens[i]![0], line, repeats: j - i + 1 });
        i = j;
      }
    }
    const text = found.length === 0
      ? 'No repeated words found.'
      : found.map((f) => `line ${f.line}: "${f.word}" x${f.repeats}`).join('\n');
    return { text, data: { count: found.length, found } };
  },
};

export const repeatedPhrases: Engine = {
  id: 'repeated-phrases',
  params: {
    input: { type: 'text', description: 'The text to check.', required: true },
    minWords: { type: 'number', description: 'Shortest phrase length in words (1 counts single words).', default: 2 },
    maxWords: { type: 'number', description: 'Longest phrase length in words.', default: 6 },
    minCount: { type: 'number', description: 'Report phrases that occur at least this many times.', default: 2 },
    caseSensitive: { type: 'boolean', description: 'When false, phrases are compared in lower case.', default: false },
    limit: { type: 'number', description: 'Maximum number of phrases to report.', default: 50 },
  },
  run({ input, minWords, maxWords, minCount, caseSensitive, limit }) {
    wholeNumber(minWords, 'minWords', 1, 20);
    wholeNumber(maxWords, 'maxWords', 1, 20);
    wholeNumber(minCount, 'minCount', 2, 1_000_000);
    wholeNumber(limit, 'limit', 1, 10_000);
    if (maxWords < minWords) throw new ToolError('"maxWords" must be at least "minWords"');

    const counts = new Map<string, number>();
    // Phrases never run across sentence punctuation or a blank line.
    for (const segment of input.split(/[.!?;:…]+|(?:\r\n|\r|\n)[^\S\r\n]*(?:\r\n|\r|\n)/)) {
      const words: string[] = (segment.match(WORD) ?? []).map((word: string) => (caseSensitive ? word : word.toLowerCase()));
      for (let n = minWords; n <= maxWords; n++) {
        for (let i = 0; i + n <= words.length; i++) {
          const key = words.slice(i, i + n).join(' ');
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
      }
    }
    const frequent = new Map([...counts].filter(([, count]) => count >= minCount));
    // Drop a phrase when a longer one contains it and occurs just as often.
    const covered = new Set<string>();
    for (const [phrase, count] of frequent) {
      const words = phrase.split(' ');
      if (words.length <= minWords) continue;
      for (const part of [words.slice(1).join(' '), words.slice(0, -1).join(' ')]) {
        if (frequent.get(part) === count) covered.add(part);
      }
    }
    const phrases = [...frequent]
      .filter(([phrase]) => !covered.has(phrase))
      .map(([phrase, count]) => ({ phrase, count, words: phrase.split(' ').length }))
      .sort((a, b) => b.count - a.count || b.words - a.words || (a.phrase < b.phrase ? -1 : a.phrase > b.phrase ? 1 : 0))
      .slice(0, limit);
    const text = phrases.length === 0 ? 'No repeated phrases found.' : phrases.map((p) => `${p.count}x ${p.phrase}`).join('\n');
    return { text, data: { count: phrases.length, phrases } };
  },
};
