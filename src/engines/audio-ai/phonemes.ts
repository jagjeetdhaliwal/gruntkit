// English text to the phonemes Kokoro reads, without eSpeak. Words come from Misaki's pronunciation
// dictionaries (the "gold" list, then the "silver"), which are written in the very alphabet Kokoro was
// trained on; plurals, possessives and -ed, -ing and -ly forms of listed words are built from their
// stems; capitalised abbreviations are spelt out letter by letter; anything else is sounded out from
// its spelling by simple rules, which is a guess, and is reported as one.
import { wordsForSpeech } from './words.ts';

export type Lexicon = Map<string, string>;

/** Reads a gold and a silver dictionary (JSON objects of word to phonemes, or to phonemes by part of speech). */
export function readLexicon(gold: string, silver: string): Lexicon {
  const lexicon: Lexicon = new Map();
  for (const text of [silver, gold]) {
    for (const [word, value] of Object.entries(JSON.parse(text) as Record<string, string | Record<string, string | null>>)) {
      const phonemes = typeof value === 'string' ? value : value?.DEFAULT;
      if (phonemes) lexicon.set(word, phonemes);
    }
  }
  return lexicon;
}

const VOWELS = 'AIOQWYaiuæɐɑɒɔəɘɚɛɜɞɪɵʊʌᵊᵻ';
const isVowel = (ch: string) => VOWELS.includes(ch);
const VOICELESS = 'ptkfθ';
const SIBILANT = ['s', 'z', 'ʃ', 'ʒ', 'ʧ', 'ʤ'];
const lastSound = (phonemes: string) => phonemes.replace(/[ˈˌː]/g, '').slice(-1);

/** The -s of a plural or possessive: s after a voiceless sound, a syllable after a hissing one, z otherwise. */
function addS(stem: string, british: boolean): string {
  const last = lastSound(stem);
  return stem + (SIBILANT.includes(last) ? `${british ? 'ɪ' : 'ᵻ'}z` : VOICELESS.includes(last) ? 's' : 'z');
}

/** Ways a word's spelling can come from a listed stem, tried in order. */
function fromStem(word: string, find: (w: string) => string | undefined, british: boolean): string | undefined {
  const lower = word.toLowerCase();
  const reduced = british ? 'ɪ' : 'ᵻ';
  const plural = (stem: string) => addS(stem, british);
  const tries: [RegExp, (stem: string) => string, string[]][] = [
    [/'s$/, plural, ['']],
    [/s'$/, (s) => s, ['s']],
    [/ies$/, plural, ['y']],
    [/es$/, plural, ['', 'e']],
    [/s$/, plural, ['']],
    [/ied$/, (s) => `${s}d`, ['y']],
    [/ed$/, (s) => { const last = lastSound(s); return s + (last === 't' || last === 'd' ? `${reduced}d` : VOICELESS.includes(last) || last === 's' || last === 'ʃ' || last === 'ʧ' ? 't' : 'd'); }, ['', 'e', 'DOUBLE']],
    [/ing$/, (s) => `${s}ɪŋ`, ['', 'e', 'DOUBLE']],
    [/ly$/, (s) => `${s}li`, ['', 'le']],
    [/ness$/, (s) => `${s}nəs`, ['']],
  ];
  for (const [ending, build, restores] of tries) {
    if (!ending.test(lower)) continue;
    const base = lower.replace(ending, '');
    if (base.length < 2) continue;
    for (const restore of restores) {
      const stem = restore === 'DOUBLE' ? (/(.)\1$/.test(base) ? base.slice(0, -1) : '') : base + restore;
      const found = stem && find(stem);
      if (found) return build(found);
    }
  }
  return undefined;
}

// Sounding out from spelling: ordered rules, longest first, written in Kokoro's American phonemes.
const RULES: [RegExp, string][] = [
  [/^tch/, 'ʧ'], [/^ch/, 'ʧ'], [/^sh/, 'ʃ'], [/^th/, 'θ'], [/^ph/, 'f'], [/^wh/, 'w'], [/^ck/, 'k'], [/^ng/, 'ŋ'], [/^qu/, 'kw'],
  [/^gh/, ''], [/^dg/, 'ʤ'], [/^x/, 'ks'], [/^c(?=[eiy])/, 's'], [/^c/, 'k'], [/^g(?=[eiy])/, 'ʤ'], [/^g/, 'ɡ'], [/^j/, 'ʤ'], [/^r/, 'ɹ'],
  [/^y(?=[aeiou])/, 'j'], [/^igh/, 'I'], [/^eigh/, 'A'], [/^(?:ee|ea|ie)/, 'i'], [/^(?:oo)/, 'u'], [/^(?:ai|ay|ei|ey)/, 'A'], [/^(?:oa|oe)/, 'O'],
  [/^(?:ou|ow)/, 'W'], [/^(?:oi|oy)/, 'Y'], [/^(?:au|aw)/, 'ɔ'], [/^(?:ew|ue)/, 'u'],
  [/^ar/, 'ɑɹ'], [/^or/, 'ɔɹ'], [/^(?:er|ir|ur|yr)/, 'ɜɹ'],
  // A vowel, one consonant and a final e: the vowel says its name and the e is silent.
  [/^a(?=[^aeiouy]e$)/, 'A'], [/^e(?=[^aeiouy]e$)/, 'i'], [/^i(?=[^aeiouy]e$)/, 'I'], [/^o(?=[^aeiouy]e$)/, 'O'], [/^u(?=[^aeiouy]e$)/, 'u'],
  [/^e$/, ''], [/^y$/, 'i'], [/^a/, 'æ'], [/^e/, 'ɛ'], [/^i/, 'ɪ'], [/^o/, 'ɑ'], [/^u/, 'ʌ'], [/^y/, 'ɪ'],
  [/^([bdfhklmnpstvwz])\1/, '$1'], [/^[bdfhklmnpstvwz]/, '$&'],
];

/** British forms of the rule-made American sounds, as Misaki's British dictionaries write them. */
const toBritish = (phonemes: string) => phonemes
  .replace(/ɑɹ(?![AIOQWYaiuæɑɒɔəɛɜɪʊʌ])/g, 'ɑː').replace(/ɔɹ(?![AIOQWYaiuæɑɒɔəɛɜɪʊʌ])/g, 'ɔː').replace(/ɜɹ(?![AIOQWYaiuæɑɒɔəɛɜɪʊʌ])/g, 'ɜː')
  .replace(/æ/g, 'a').replace(/O/g, 'Q').replace(/ɑ(?!ː)/g, 'ɒ').replace(/i(?!ː)/g, 'iː').replace(/u(?!ː)/g, 'uː');

/** A guess from the spelling alone, stressed on its first vowel. */
export function soundOut(word: string, british = false): string {
  let rest = word.toLowerCase().replace(/[^a-z]/g, '');
  let out = '';
  while (rest) {
    const rule = RULES.find(([pattern]) => pattern.test(rest));
    if (!rule) { rest = rest.slice(1); continue; }
    const match = rule[0].exec(rest)!;
    out += rule[1].replace('$1', match[1] ?? '').replace('$&', match[0]);
    rest = rest.slice(match[0].length);
  }
  const first = [...out].findIndex(isVowel);
  if (first >= 0) out = `${out.slice(0, first)}ˈ${out.slice(first)}`;
  return british ? toBritish(out) : out;
}

export interface Phonemized {
  /** The phonemes, words separated by spaces, punctuation kept. */
  phonemes: string;
  /** Words that were in no dictionary and were sounded out from their spelling. */
  guessed: string[];
}

const PUNCTUATION = ';:,.!?—…"()“”';
const TOKEN = /[A-Za-z]+(?:'[A-Za-z]+)*'?|[;:,.!?—…"()“”]/g;

const LATIN_LETTERS: Record<string, string> = { ß: 'ss', æ: 'ae', Æ: 'Ae', œ: 'oe', Œ: 'Oe', ø: 'o', Ø: 'O', đ: 'd', Đ: 'D', ł: 'l', Ł: 'L', þ: 'th', Þ: 'Th', ı: 'i' };

/**
 * Latin letters without their accents (café, naïve, Zürich become cafe, naive, Zurich), which is how
 * the dictionaries spell them; the tokens are plain A-Z, so an accented letter would split a word.
 * Only marks on Latin letters go: other scripts are left as they are.
 */
export function foldAccents(text: string): string {
  return text.normalize('NFD').replace(/([A-Za-z])\p{M}+/gu, '$1').normalize('NFC').replace(/[ßæÆœŒøØđĐłŁþÞı]/g, (ch) => LATIN_LETTERS[ch]!);
}

/** English text as Kokoro phonemes. */
export function phonemize(text: string, lexicon: Lexicon, british = false): Phonemized {
  const find = (word: string): string | undefined => lexicon.get(word) ?? lexicon.get(word.toLowerCase())
    ?? lexicon.get(word[0]!.toUpperCase() + word.slice(1).toLowerCase());
  const tokens = wordsForSpeech(foldAccents(text), british).match(TOKEN) ?? [];
  const guessed: string[] = [];
  const words: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (PUNCTUATION.includes(token)) { words.push(token); continue; }
    const lower = token.toLowerCase();
    const next = tokens.slice(i + 1).find((t) => !PUNCTUATION.includes(t));
    const nextVowel = next ? /^[aeiou]/i.test(next) && !/^(?:uni|use|one|once|eu)/i.test(next) || /^(?:hour|honest|honour|honor|heir)/i.test(next) : false;
    // The few words said differently before a vowel, and the article "a", unstressed.
    if (lower === 'the') { words.push(nextVowel ? 'ði' : 'ðə'); continue; }
    if (token === 'a') { words.push('ɐ'); continue; }
    if (lower === 'to' && next) { words.push(nextVowel ? 'tʊ' : 'tə'); continue; }
    // Abbreviations listed with their full stop (Dr., Mr., St.) keep it as part of the word, not as a pause.
    if (tokens[i + 1] === '.' && lexicon.has(`${token}.`) && /^[A-Z]/.test(token)) { words.push(lexicon.get(`${token}.`)!); i++; continue; }
    let said = find(token);
    // Capitals not in the dictionary are an abbreviation: say each letter.
    if (!said && /^[A-Z]{2,6}s?$/.test(token)) {
      const letters = token.endsWith('s') && token.length > 2 && !lexicon.has(token) ? [...token.slice(0, -1)] : [...token];
      const spelt = letters.map((letter) => lexicon.get(letter));
      if (spelt.every(Boolean)) said = spelt.join('') + (letters.length < token.length ? 'z' : '');
    }
    said ??= fromStem(token, find, british);
    if (!said && /^[A-Za-z]{2,}'s$/.test(token)) {
      // The possessive of a word in no dictionary: its guess, with the -s.
      const base = token.slice(0, -2);
      let stem = find(base) ?? fromStem(base, find, british);
      if (!stem) { stem = soundOut(base, british); guessed.push(base); }
      said = addS(stem, british);
    }
    if (!said && token.includes("'")) said = token.split("'").map((part) => (part ? find(part) ?? soundOut(part, british) : '')).join('');
    if (!said) { said = soundOut(token, british); guessed.push(token); }
    words.push(said);
  }
  // Punctuation sits against the word before it, opening marks against the word after.
  let phonemes = '';
  for (const word of words) {
    const closing = ';:,.!?…)”'.includes(word) && word.length === 1;
    if (phonemes && !closing && !/[(“]$/.test(phonemes)) phonemes += ' ';
    phonemes += word;
  }
  return { phonemes: phonemes.replace(/\s+/g, ' ').trim(), guessed: [...new Set(guessed)] };
}

/** Kokoro's phoneme alphabet: each symbol's number in the model's input (onnx-community/Kokoro-82M-v1.0-ONNX, tokenizer.json). */
const VOCAB: Record<string, number> = Object.fromEntries([
  ...[';', ':', ',', '.', '!', '?'].map((ch, i) => [ch, i + 1]),
  ['—', 9], ['…', 10], ['"', 11], ['(', 12], [')', 13], ['“', 14], ['”', 15], [' ', 16], ['̃', 17],
  ['ʣ', 18], ['ʥ', 19], ['ʦ', 20], ['ʨ', 21], ['ᵝ', 22], ['ꭧ', 23], ['A', 24], ['I', 25], ['O', 31], ['Q', 33], ['S', 35], ['T', 36], ['W', 39], ['Y', 41], ['ᵊ', 42],
  ...'abcdefhijklmnopqrstuvwxyz'.split('').map((ch) => [ch, 'abcdefghijklmnopqrstuvwxyz'.indexOf(ch) + 43]),
  ['ɑ', 69], ['ɐ', 70], ['ɒ', 71], ['æ', 72], ['β', 75], ['ɔ', 76], ['ɕ', 77], ['ç', 78], ['ɖ', 80], ['ð', 81], ['ʤ', 82], ['ə', 83], ['ɚ', 85], ['ɛ', 86], ['ɜ', 87],
  ['ɟ', 90], ['ɡ', 92], ['ɥ', 99], ['ɨ', 101], ['ɪ', 102], ['ʝ', 103], ['ɯ', 110], ['ɰ', 111], ['ŋ', 112], ['ɳ', 113], ['ɲ', 114], ['ɴ', 115], ['ø', 116], ['ɸ', 118],
  ['θ', 119], ['œ', 120], ['ɹ', 123], ['ɾ', 125], ['ɻ', 126], ['ʁ', 128], ['ɽ', 129], ['ʂ', 130], ['ʃ', 131], ['ʈ', 132], ['ʧ', 133], ['ʊ', 135], ['ʋ', 136], ['ʌ', 138],
  ['ɣ', 139], ['ɤ', 140], ['χ', 142], ['ʎ', 143], ['ʒ', 147], ['ʔ', 148], ['ˈ', 156], ['ˌ', 157], ['ː', 158], ['ʰ', 162], ['ʲ', 164], ['↓', 169], ['→', 171], ['↗', 172],
  ['↘', 173], ['ᵻ', 177],
]);

/** The model's input numbers for phonemes; symbols outside its alphabet are left out. */
export function tokenize(phonemes: string): number[] {
  return [...phonemes].map((ch) => VOCAB[ch]).filter((id): id is number => id !== undefined);
}

/**
 * Splits phonemes into pieces the model can say in one go (it takes at most 510 symbols, and sounds
 * best under about 400): at sentence ends, then at other punctuation, then between words.
 */
export function pieces(phonemes: string, limit = 400): string[] {
  const out: string[] = [];
  const split = (text: string, level: number) => {
    if (tokenize(text).length <= limit || level > 2) {
      if (level > 2 && tokenize(text).length > limit) {
        // A single run with no space to break at: cut it by length.
        for (let at = 0; at < text.length; at += limit) out.push(text.slice(at, at + limit));
      } else if (text.trim()) out.push(text.trim());
      return;
    }
    const pattern = [/(?<=[.!?…])\s+/, /(?<=[,;:—])\s+/, /\s+/][level]!;
    let current = '';
    for (const part of text.split(pattern)) {
      const joined = current ? `${current} ${part}` : part;
      if (tokenize(joined).length <= limit) { current = joined; continue; }
      if (current) split(current, level + 1);
      current = part;
    }
    if (current) split(current, level + 1);
  };
  split(phonemes, 0);
  return out;
}
