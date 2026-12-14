// How English words sound, from the CMU Pronouncing Dictionary (BSD licence; see
// src/data/README.md), in the compact form built by scripts/build-rhymes.ts: for each
// pronunciation, its rhyme sound (the phonemes from the last stressed vowel to the end) and its
// number of syllables. Used by rhyme-finder and syllable-counter.
import { need, type Platform } from '../../platform.ts';

export const CMU_CREDIT = 'CMU Pronouncing Dictionary (BSD)';

/** One word with one rhyme sound. */
export interface Rhymer {
  /** As written in the data: names and other words not in the ENABLE list start with a capital, unless they hold an apostrophe. */
  word: string;
  syllables: number;
  /** In the ENABLE word list, so not a name or an abbreviation. */
  isWord: boolean;
}

/** One way to say a word. */
export interface Sound {
  /** ARPAbet phonemes from the last stressed vowel to the end, without stress marks, such as "AY T". */
  key: string;
  syllables: number;
}

export interface Pronunciations {
  /** Rhyme sound to the words that end in it, in alphabetical order. */
  byKey: Map<string, Rhymer[]>;
  /** Lower-case word to its sounds, the main pronunciation first. */
  byWord: Map<string, Sound[]>;
}

/** Read the text built by scripts/build-rhymes.ts. */
export function parsePronunciations(text: string): Pronunciations {
  const byKey = new Map<string, Rhymer[]>();
  const byWord = new Map<string, Sound[]>();
  for (const line of text.split('\n')) {
    if (line === '' || line.startsWith('#')) continue;
    const tab = line.indexOf('\t');
    const key = line.slice(0, tab);
    const list: Rhymer[] = [];
    for (const token of line.slice(tab + 1).split(' ')) {
      const m = /^([^~\d]+)(~?)(\d+)$/.exec(token);
      if (!m) throw new Error(`cannot read "${token}" in the pronunciation data`);
      const [, written, alt, n] = m as unknown as [string, string, string, string];
      const syllables = Number(n);
      const lower = written.toLowerCase();
      const isWord = written === lower;
      const word = isWord || written.includes("'") ? lower : written;
      if (!list.some((r) => r.word === word)) list.push({ word, syllables, isWord });
      const sound = { key, syllables };
      const sounds = byWord.get(lower);
      if (!sounds) byWord.set(lower, [sound]);
      else if (alt) sounds.push(sound);
      else sounds.unshift(sound);
    }
    byKey.set(key, list);
  }
  return { byKey, byWord };
}

let loaded: Promise<Pronunciations> | undefined;
export const loadPronunciations = (platform: Platform) => (loaded ??= need(platform, 'pronunciations')().then(parsePronunciations));

const VOWELS = new Set(['AA', 'AE', 'AH', 'AO', 'AW', 'AY', 'EH', 'ER', 'EY', 'IH', 'IY', 'OW', 'OY', 'UH', 'UW']);
// Consonants that sound alike at the end of a rhyme: stops, nasals, f and th sounds, hissing sounds, glides.
// R stays itself: after a vowel it colours the vowel (heart, hard), so "dolled" (L) is no near rhyme for "heart".
const KIND: Record<string, string> = {
  P: 'stop', B: 'stop', T: 'stop', D: 'stop', K: 'stop', G: 'stop',
  M: 'nasal', N: 'nasal', NG: 'nasal',
  F: 'fric', V: 'fric', TH: 'fric', DH: 'fric', HH: 'fric',
  S: 'hiss', Z: 'hiss', SH: 'hiss', ZH: 'hiss', CH: 'hiss', JH: 'hiss',
  W: 'glide', Y: 'glide',
};

// A rough English respelling of each ARPAbet phoneme, to show a rhyme sound to people ("AA R T" is "-ahrt").
const RESPELL: Record<string, string> = {
  AA: 'ah', AE: 'a', AH: 'u', AO: 'aw', AW: 'ow', AY: 'eye', EH: 'e', ER: 'ur', EY: 'ay', IH: 'i', IY: 'ee', OW: 'oh', OY: 'oy', UH: 'oo', UW: 'oo',
  B: 'b', CH: 'ch', D: 'd', DH: 'th', F: 'f', G: 'g', HH: 'h', JH: 'j', K: 'k', L: 'l', M: 'm', N: 'n', NG: 'ng', P: 'p', R: 'r', S: 's',
  SH: 'sh', T: 't', TH: 'th', V: 'v', W: 'w', Y: 'y', Z: 'z', ZH: 'zh',
};

/** A rhyme sound written for people: "AA R T" becomes "-ahrt". */
export const respell = (key: string) => `-${key.split(' ').map((p) => RESPELL[p] ?? p.toLowerCase()).join('')}`;

/** A rhyme sound with each consonant replaced by its kind: keys that share one are near rhymes. */
export const nearKey = (key: string) => key.split(' ').map((p) => (VOWELS.has(p) ? p : KIND[p] ?? p)).join(' ');
