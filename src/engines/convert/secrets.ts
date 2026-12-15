import { ToolError, type Engine, type Param } from '../../registry.ts';
import { randomBytes, toBase64, toBase64Url, toHex } from './bytes.ts';
import { checkCount, randomIndex } from './random.ts';
import { WORDS } from './wordlist.ts';
import { graphemes } from '../text/shared.ts';

const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const UPPER = LOWER.toUpperCase();
const DIGITS = '0123456789';

export const ALPHABETS: Record<string, string> = {
  alphanumeric: LOWER + UPPER + DIGITS,
  letters: LOWER + UPPER,
  lowercase: LOWER,
  uppercase: UPPER,
  digits: DIGITS,
  hex: '0123456789abcdef',
  base32: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567',
  base58: '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz',
  'url-safe': LOWER + UPPER + DIGITS + '-_',
};

export const bitsOf = (choices: number, picks: number) => Math.round(Math.log2(choices) * picks * 100) / 100;
/** The lengths a page for a list of strings gives the entropy of, with its own length among them. */
export const stringTableLengths = (length: number): number[] => [...new Set([8, 10, 12, 16, 24, 32, length])].sort((a, b) => a - b);

/** "≈ 142.9 bits of entropy each", for the line shown with the result. */
const bitsNote = (bits: number, count: number) =>
  `${Number.isInteger(bits) ? '' : '≈ '}${Math.round(bits * 10) / 10} bits of entropy${count > 1 ? ' each' : ''}.`;

/** A random-string engine; with `fixed` the alphabet is not a parameter. */
function stringEngine(id: string, defaultLength: number, fixed?: string): Engine {
  const params: Record<string, Param> = {
    length: { type: 'number', description: 'Characters per string (1-4096).', default: defaultLength },
    count: { type: 'number', description: 'How many strings to generate (1-100).', default: 1 },
  };
  if (!fixed) {
    params.alphabet = { type: 'enum', values: [...Object.keys(ALPHABETS), 'custom'], description: 'Character set to draw from; "custom" uses the characters parameter.', default: 'alphanumeric' };
    params.characters = { type: 'string', description: 'The characters to draw from when alphabet is "custom", as you see them (an emoji or an accented letter is one); duplicates are dropped.', default: '' };
  }
  return {
    id,
    params,
    /**
     * A page for a list of strings from a named alphabet says what each one is made of, and the entropy of one at
     * other lengths. The strings are made by chance and are not shown; the figures are bitsOf's, which run() gives.
     */
    tables(args) {
      const count = Number(args.count);
      const name = fixed ?? String(args.alphabet ?? params.alphabet?.default);
      const symbols = ALPHABETS[name];
      if (!Number.isInteger(count) || count < 2 || !symbols) return undefined;
      const length = typeof args.length === 'number' ? args.length : defaultLength;
      return [{
        runs: [],
        read: () => ({
          title: `What each of the ${count} strings is made of`,
          head: ['Length', 'Drawn from', 'Entropy'],
          rows: [[`${length} characters`, `${symbols.length} characters: ${symbols}`, `${bitsOf(symbols.length, length)} bits`]],
          note: 'Each character is drawn on its own from the device\'s secure random source, so one string seen by someone else says nothing of the rest.',
        }),
      }, {
        runs: [],
        read: () => ({
          title: `The entropy of one string of these ${symbols.length} characters, by length`,
          head: ['Length', 'Entropy'],
          rows: stringTableLengths(length).map((each) => [`${each} characters`, `${bitsOf(symbols.length, each)} bits`]),
          note: `Each character adds log2 ${symbols.length} = ${bitsOf(symbols.length, 1)} bits: what this tool gives with its result.`,
        }),
      }];
    },
    run({ length, count, alphabet, characters }) {
      if (!Number.isInteger(length) || length < 1 || length > 4096) throw new ToolError('length must be a whole number from 1 to 4096');
      checkCount(count, 100);
      const name: string = fixed ?? alphabet;
      // A custom alphabet is split into characters as seen, so a ZWJ emoji is never cut into pieces.
      const symbols = name === 'custom' ? [...new Set(graphemes(String(characters)))] : [...ALPHABETS[name]!];
      if (symbols.length < 2) throw new ToolError('With alphabet "custom", pass at least two different characters in "characters"');
      const strings = Array.from({ length: count }, () =>
        Array.from({ length }, () => symbols[randomIndex(symbols.length)]).join(''),
      );
      const entropyBits = bitsOf(symbols.length, length);
      return { text: strings.join('\n'), note: bitsNote(entropyBits, count), data: { strings, alphabetSize: symbols.length, entropyBits } };
    },
  };
}

export const randomString = stringEngine('random-string', 24);
export const randomHex = stringEngine('random-hex', 32, 'hex');
export const pin = stringEngine('pin', 6, 'digits');

const MIN_KEY_BYTES = 16;
const ENCODERS: Record<string, (bytes: Uint8Array) => string> = { hex: toHex, base64: toBase64, base64url: toBase64Url };

export const secret: Engine = {
  id: 'secret',
  params: {
    bytes: { type: 'number', description: 'Random bytes per secret (1-1024); 32 bytes is 256 bits.', default: 32 },
    encoding: { type: 'enum', values: Object.keys(ENCODERS), description: 'How the bytes are written out. base64 is padded; base64url is unpadded.', default: 'hex' },
    count: { type: 'number', description: 'How many secrets to generate (1-100).', default: 1 },
  },
  run({ bytes, encoding, count }) {
    if (!Number.isInteger(bytes) || bytes < 1 || bytes > 1024) throw new ToolError('bytes must be a whole number from 1 to 1024');
    checkCount(count, 100);
    const secrets = Array.from({ length: count }, () => ENCODERS[encoding as string]!(randomBytes(bytes)));
    const note = bytes < MIN_KEY_BYTES
      ? `${bytes} byte${bytes === 1 ? '' : 's'} (${bytes * 8} bits) is too short for a secret key: use at least ${MIN_KEY_BYTES} bytes (128 bits); 32 is usual.`
      : bitsNote(bytes * 8, count);
    return { text: secrets.join('\n'), note, data: { secrets, bytes, bits: bytes * 8, encoding, ...(bytes < MIN_KEY_BYTES ? { tooShort: true } : {}) } };
  },
};

export const WORDLIST_SIZE = WORDS.length;
const MIN_WORDS = 5;

export const passphrase: Engine = {
  id: 'passphrase',
  params: {
    words: { type: 'number', description: 'Words per passphrase (3-24). Each word adds 10 bits of entropy.', default: 6 },
    separator: { type: 'string', description: 'Text placed between words. Left empty, words run together and some pairs read two ways (pea + rice or pear + ice), so turn on Capitalize.', default: '-' },
    capitalize: { type: 'boolean', description: 'Start every word with a capital letter.', default: false },
    count: { type: 'number', description: 'How many passphrases to generate (1-100).', default: 1 },
  },
  run({ words, separator, capitalize, count }) {
    if (!Number.isInteger(words) || words < 3 || words > 24) throw new ToolError('words must be a whole number from 3 to 24');
    checkCount(count, 100);
    const passphrases = Array.from({ length: count }, () =>
      Array.from({ length: words }, () => {
        const word = WORDS[randomIndex(WORDS.length)]!;
        return capitalize ? word.charAt(0).toUpperCase() + word.slice(1) : word;
      }).join(String(separator)),
    );
    const entropyBits = bitsOf(WORDS.length, words);
    const warnings = [
      ...(words < MIN_WORDS ? [`${words} words is weak for a password: use at least ${MIN_WORDS} (6 is the default).`] : []),
      ...(separator === '' && !capitalize ? ['With no separator and no capitals, some word pairs run together and read two ways; add a separator or turn on Capitalize.'] : []),
    ];
    return {
      text: passphrases.join('\n'),
      note: [bitsNote(entropyBits, count), ...warnings].join(' '),
      data: { passphrases, wordlistSize: WORDS.length, entropyBits, ...(warnings.length ? { warnings } : {}) },
    };
  },
};
