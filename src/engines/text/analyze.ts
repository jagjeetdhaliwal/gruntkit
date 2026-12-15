import { ToolError, type Engine } from '../../registry.ts';
import { graphemeCount } from './shared.ts';

/** Sentence ends: a run of . ! ? or an ellipsis, optional closing quotes or brackets, then whitespace or the end. */
const SENTENCE_END = /[.!?…]+["'’”)\]]*(?=\s|$)/gu;

export function countSentences(text: string): number {
  let count = 0;
  let last = 0;
  for (const match of text.matchAll(SENTENCE_END)) {
    if (/[\p{L}\p{N}]/u.test(text.slice(last, match.index))) count++;
    last = match.index + match[0].length;
  }
  if (/[\p{L}\p{N}]/u.test(text.slice(last))) count++;
  return count;
}

function duration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return minutes > 0 ? `${minutes} min ${seconds % 60} s` : `${seconds} s`;
}

export const textAnalyze: Engine = {
  id: 'text-analyze',
  formula: {
    when: { focus: 'time' },
    lines: ['reading = ceil(words × 60 ÷ speed)', 'speaking = ceil(words × 60 ÷ aloud)'],
    where: {
      reading: 'the time to read the text silently, in seconds', speaking: 'the time to read it aloud, in seconds', words: 'the number of words in the text',
      speed: 'the silent reading speed, in words a minute', aloud: 'the speaking speed, in words a minute',
    },
    assumes: ['A word is a run of characters with no space in it.', 'Each time is rounded up to a whole second, which is what ceil( ) does.'],
    inputs: { words: 'data:words', speed: 'wordsPerMinute', aloud: 'speakingWordsPerMinute' },
    results: { reading: 'readingSeconds', speaking: 'speakingSeconds' },
    cases: [
      { input: 'word '.repeat(400), focus: 'time' }, { input: 'one two three four five six seven', focus: 'time', wordsPerMinute: 238, speakingWordsPerMinute: 150 },
      { input: 'word '.repeat(1730), focus: 'time', wordsPerMinute: 250 }, { input: 'a b c\nd e', focus: 'time', wordsPerMinute: 180, speakingWordsPerMinute: 110 },
    ],
  },
  params: {
    input: { type: 'text', description: 'The text to analyse.', required: true },
    focus: { type: 'enum', values: ['all', 'sentences', 'paragraphs', 'time'], description: 'Which figures to put in the text output.', default: 'all' },
    wordsPerMinute: { type: 'number', description: 'Silent reading speed used for reading time.', default: 200 },
    speakingWordsPerMinute: { type: 'number', description: 'Speaking speed used for speaking time.', default: 130 },
  },
  run({ input, focus, wordsPerMinute, speakingWordsPerMinute }) {
    for (const [name, value] of [['wordsPerMinute', wordsPerMinute], ['speakingWordsPerMinute', speakingWordsPerMinute]] as const) {
      if (!(value > 0)) throw new ToolError(`"${name}" must be greater than 0`);
    }
    const wordList: string[] = input.match(/\S+/g) ?? [];
    const words = wordList.length;
    const lines = input === '' ? 0 : input.split(/\r\n|\r|\n/).length;
    const paragraphs = input.split(/(?:\r\n|\r|\n)[^\S\r\n]*(?:(?:\r\n|\r|\n)[^\S\r\n]*)+/).filter((block: string) => block.trim() !== '').length;
    const sentences = countSentences(input);
    // Letters, digits and their combining marks only, so punctuation does not inflate word lengths.
    const cores = wordList.map((word) => [...word.replace(/[^\p{L}\p{M}\p{N}]/gu, '')]).filter((core) => core.length > 0);
    const letters = cores.reduce((sum, core) => sum + core.length, 0);
    const longest = cores.reduce((best, core) => (core.length > best.length ? core : best), [] as string[]).join('');
    const round = (value: number) => Math.round(value * 100) / 100;
    // words * 60 first: (words / wpm) * 60 can land just above a whole number (249.00000000000003) and round up.
    const readingSeconds = Math.ceil((words * 60) / wordsPerMinute);
    const speakingSeconds = Math.ceil((words * 60) / speakingWordsPerMinute);
    const data = {
      characters: [...input].length,
      charactersNoSpaces: [...input.replace(/\s/g, '')].length,
      graphemes: graphemeCount(input),
      words,
      uniqueWords: new Set(cores.map((core) => core.join('').normalize('NFC').toLowerCase())).size,
      sentences,
      paragraphs,
      lines,
      averageWordLength: cores.length ? round(letters / cores.length) : 0,
      averageWordsPerSentence: sentences ? round(words / sentences) : 0,
      longestWord: longest,
      readingSeconds,
      speakingSeconds,
    };
    if (focus === 'sentences') return { text: String(sentences), data: { sentences, words, averageWordsPerSentence: data.averageWordsPerSentence } };
    if (focus === 'paragraphs') return { text: String(paragraphs), data: { paragraphs, lines, words } };
    if (focus === 'time') {
      return {
        text: `reading: ${duration(readingSeconds)} (${words} words at ${wordsPerMinute} wpm)\nspeaking: ${duration(speakingSeconds)} (at ${speakingWordsPerMinute} wpm)`,
        data: { words, wordsPerMinute, readingSeconds, speakingWordsPerMinute, speakingSeconds },
      };
    }
    return { text: Object.entries(data).map(([key, value]) => `${key}: ${value}`).join('\n'), data };
  },
};
