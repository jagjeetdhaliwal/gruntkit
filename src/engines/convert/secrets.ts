import { ToolError, type Engine, type Param } from '../../registry.ts';
import { randomBytes, toBase64, toBase64Url, toHex } from './bytes.ts';
import { checkCount, randomIndex } from './random.ts';
import { WORDS } from './wordlist.ts';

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

const bitsOf = (choices: number, picks: number) => Math.round(Math.log2(choices) * picks * 100) / 100;

/** A random-string engine; with `fixed` the alphabet is not a parameter. */
function stringEngine(id: string, defaultLength: number, fixed?: string): Engine {
  const params: Record<string, Param> = {
    length: { type: 'number', description: 'Characters per string (1-4096).', default: defaultLength },
    count: { type: 'number', description: 'How many strings to generate (1-100).', default: 1 },
  };
  if (!fixed) {
    params.alphabet = { type: 'enum', values: [...Object.keys(ALPHABETS), 'custom'], description: 'Character set to draw from; "custom" uses the characters parameter.', default: 'alphanumeric' };
    params.characters = { type: 'string', description: 'The characters to draw from when alphabet is "custom"; duplicates are dropped.', default: '' };
  }
  return {
    id,
    params,
    run({ length, count, alphabet, characters }) {
      if (!Number.isInteger(length) || length < 1 || length > 4096) throw new ToolError('length must be a whole number from 1 to 4096');
      checkCount(count, 100);
      const name: string = fixed ?? alphabet;
      const symbols = name === 'custom' ? [...new Set(String(characters))] : [...ALPHABETS[name]!];
      if (symbols.length < 2) throw new ToolError('With alphabet "custom", pass at least two different characters in "characters"');
      const strings = Array.from({ length: count }, () =>
        Array.from({ length }, () => symbols[randomIndex(symbols.length)]).join(''),
      );
      return { text: strings.join('\n'), data: { strings, alphabetSize: symbols.length, entropyBits: bitsOf(symbols.length, length) } };
    },
  };
}

export const randomString = stringEngine('random-string', 24);
export const randomHex = stringEngine('random-hex', 32, 'hex');
export const pin = stringEngine('pin', 6, 'digits');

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
    return { text: secrets.join('\n'), data: { secrets, bytes, bits: bytes * 8, encoding } };
  },
};

export const WORDLIST_SIZE = WORDS.length;

export const passphrase: Engine = {
  id: 'passphrase',
  params: {
    words: { type: 'number', description: 'Words per passphrase (3-24). Each word adds 10 bits of entropy.', default: 6 },
    separator: { type: 'string', description: 'Text placed between words.', default: '-' },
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
    return { text: passphrases.join('\n'), data: { passphrases, wordlistSize: WORDS.length, entropyBits: bitsOf(WORDS.length, words) } };
  },
};
