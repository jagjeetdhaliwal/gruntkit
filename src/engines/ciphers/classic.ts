import { ToolError, type Engine } from '../../registry.ts';

// Classical ciphers on the 26 letters A-Z. Case is kept, and anything that is
// not an English letter (digits, spaces, accented letters) passes through as is.

const A = 65;
const a = 97;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Map every letter through `f` (given 0-25 and its position among letters), keeping case. */
export function mapLetters(text: string, f: (index: number, position: number) => number): string {
  let position = 0;
  let out = '';
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (code >= A && code < A + 26) out += String.fromCharCode(A + mod(f(code - A, position++), 26));
    else if (code >= a && code < a + 26) out += String.fromCharCode(a + mod(f(code - a, position++), 26));
    else out += ch;
  }
  return out;
}

export const mod = (n: number, m: number): number => ((n % m) + m) % m;

export const caesarShift = (text: string, shift: number): string => mapLetters(text, (i) => i + shift);

export const caesar: Engine = {
  id: 'caesar',
  params: {
    input: { type: 'text', description: 'The text to encode or decode.', required: true },
    shift: { type: 'number', description: 'How many places each letter moves forward in the alphabet (any whole number; 3 is Caesar\'s own, 13 is ROT13).', default: 3 },
    direction: { type: 'enum', values: ['encode', 'decode', 'all'], description: 'encode shifts forward, decode shifts back, all lists the text under every shift from 1 to 25 for when the shift is unknown.', default: 'encode' },
  },
  run({ input, shift, direction }) {
    if (!Number.isInteger(shift)) throw new ToolError('shift must be a whole number');
    if (direction === 'all') {
      const rows = Array.from({ length: 25 }, (_, n) => ({ shift: n + 1, text: caesarShift(input, -(n + 1)) }));
      return { text: rows.map((row) => `${String(row.shift).padStart(2)}: ${row.text}`).join('\n'), data: { decodings: rows } };
    }
    const effective = mod(direction === 'decode' ? -shift : shift, 26);
    return { text: caesarShift(input, effective), data: { shift: mod(shift, 26) } };
  },
};

/** Only the letters of a key, upper-cased; an empty result is an error. */
function keyLetters(key: string, what = 'key'): number[] {
  const letters = [...key.toUpperCase()].filter((ch) => ch >= 'A' && ch <= 'Z').map((ch) => ch.charCodeAt(0) - A);
  if (letters.length === 0) throw new ToolError(`The ${what} must contain at least one letter A-Z`);
  return letters;
}

export const vigenere: Engine = {
  id: 'vigenere',
  params: {
    input: { type: 'text', description: 'The text to encode or decode.', required: true },
    key: { type: 'string', description: 'The key word; only its letters count, and case does not matter.', required: true },
    direction: { type: 'enum', values: ['encode', 'decode'], description: 'Encode or decode.', default: 'encode' },
    variant: { type: 'enum', values: ['vigenere', 'autokey', 'beaufort', 'variant-beaufort'], description: 'vigenere: the key repeats. autokey: the key is followed by the plaintext itself. beaufort: letter = key - text (its own inverse). variant-beaufort: Vigenère with the directions swapped.', default: 'vigenere', valueLabels: { 'variant-beaufort': 'Variant Beaufort' } },
  },
  run({ input, key, direction, variant }) {
    const k = keyLetters(key);
    const decode = direction === 'decode';
    let out: string;
    if (variant === 'beaufort') out = mapLetters(input, (i, p) => k[p % k.length]! - i);
    else if (variant === 'autokey') {
      const stream = [...k];
      out = mapLetters(input, (i, p) => {
        const plain = decode ? mod(i - stream[p]!, 26) : i;
        stream.push(plain);
        return decode ? plain : i + stream[p]!;
      });
    } else {
      const sign = (variant === 'variant-beaufort') !== decode ? -1 : 1;
      out = mapLetters(input, (i, p) => i + sign * k[p % k.length]!);
    }
    return { text: out, data: { key: k.map((n) => ALPHABET[n]).join(''), variant, direction } };
  },
};

/** A keyed alphabet: the key's letters in order without repeats, then the rest of A-Z. */
export function keyedAlphabet(key: string): string {
  const seen = new Set<string>();
  for (const ch of key.toUpperCase() + ALPHABET) if (ch >= 'A' && ch <= 'Z') seen.add(ch);
  return [...seen].join('');
}

export const substitution: Engine = {
  id: 'substitution',
  params: {
    input: { type: 'text', description: 'The text to encode or decode.', required: true },
    cipher: { type: 'enum', values: ['atbash', 'rot47', 'substitution'], description: 'atbash: A<->Z, B<->Y and so on. rot47: rotates every printable ASCII character from ! to ~ by 47 places. substitution: each letter is replaced by the one at the same place in the key alphabet.', default: 'atbash' },
    key: { type: 'string', description: 'For substitution: either all 26 letters in a new order, or a key word that starts the alphabet (ZEBRA gives ZEBRACDFGHIJKLMNOPQSTUVWXY).', default: '' },
    direction: { type: 'enum', values: ['encode', 'decode'], description: 'Encode or decode. Atbash and ROT47 are their own inverse, so this only matters for substitution.', default: 'encode' },
  },
  run({ input, cipher, key, direction }) {
    if (cipher === 'atbash') return { text: mapLetters(input, (i) => 25 - i), data: { cipher } };
    if (cipher === 'rot47') {
      const text = [...input].map((ch) => {
        const c = ch.charCodeAt(0);
        return c >= 33 && c <= 126 && ch.length === 1 ? String.fromCharCode(33 + ((c - 33 + 47) % 94)) : ch;
      }).join('');
      return { text, data: { cipher } };
    }
    const cleaned = String(key).toUpperCase().replace(/[^A-Z]/g, '');
    if (cleaned === '') throw new ToolError('Substitution needs a key: 26 letters in a new order, or a key word');
    let alphabet: string;
    if (cleaned.length === 26) {
      if (new Set(cleaned).size !== 26) throw new ToolError('A 26-letter key must use each letter A-Z exactly once');
      alphabet = cleaned;
    } else alphabet = keyedAlphabet(cleaned);
    const forward = [...alphabet].map((ch) => ch.charCodeAt(0) - A);
    const backward: number[] = [];
    forward.forEach((to, from) => { backward[to] = from; });
    const table = direction === 'decode' ? backward : forward;
    return { text: mapLetters(input, (i) => table[i]!), data: { cipher, alphabet: { plain: ALPHABET, cipher: alphabet } } };
  },
};

// ---------------------------------------------------------------------- XOR

function readInput(text: string, format: string, what: string): Uint8Array {
  if (format === 'text') return new TextEncoder().encode(text);
  if (format === 'hex') {
    const clean = text.replace(/0x/gi, '').replace(/[\s:,]/g, '');
    if (!/^[0-9a-f]*$/i.test(clean) || clean.length % 2) throw new ToolError(`The ${what} is not valid hex: use pairs of 0-9 and a-f`);
    return Uint8Array.from(clean.match(/../g) ?? [], (pair) => parseInt(pair, 16));
  }
  const clean = text.replace(/\s+/g, '').replaceAll('-', '+').replaceAll('_', '/');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 === 1) throw new ToolError(`The ${what} is not valid Base64`);
  return Uint8Array.from(atob(clean.padEnd(Math.ceil(clean.length / 4) * 4, '=')), (ch) => ch.charCodeAt(0));
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const base64 = (bytes: Uint8Array) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };

function showBytes(bytes: Uint8Array, format: string): string {
  if (format === 'hex') return hex(bytes);
  if (format === 'base64') return base64(bytes);
  return new TextDecoder().decode(bytes);
}

// Relative letter frequencies of English, A-Z, plus the space, in percent.
const ENGLISH = [8.2, 1.5, 2.8, 4.3, 12.7, 2.2, 2.0, 6.1, 7.0, 0.15, 0.77, 4.0, 2.4, 6.7, 7.5, 1.9, 0.095, 6.0, 6.3, 9.1, 2.8, 0.98, 2.4, 0.15, 2.0, 0.074];
export const ENGLISH_FREQUENCIES = ENGLISH;

/** Higher for bytes that read like English text: letters by their frequency, spaces, few control bytes. */
function englishScore(bytes: Uint8Array): number {
  let score = 0;
  for (const b of bytes) {
    if (b >= 65 && b <= 90) score += ENGLISH[b - 65]! * 0.8;
    else if (b >= 97 && b <= 122) score += ENGLISH[b - 97]!;
    else if (b === 32) score += 13;
    else if (b === 10 || b === 13 || (b >= 33 && b <= 64) || (b >= 91 && b <= 96) || (b >= 123 && b <= 126)) score += 0.5;
    else score -= 20;
  }
  return score / Math.max(1, bytes.length);
}

const printable = (bytes: Uint8Array) => Array.from(bytes, (b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : b === 10 ? '\\n' : '.')).join('');

export const xorCipher: Engine = {
  id: 'xor',
  params: {
    input: { type: 'text', description: 'The data to XOR.', required: true },
    inputFormat: { type: 'enum', values: ['text', 'hex', 'base64'], description: 'How the input is written: UTF-8 text, hex or Base64.', default: 'text' },
    key: { type: 'string', description: 'The key, repeated across the input. Leave empty with mode crack to search every single-byte key.', default: '' },
    keyFormat: { type: 'enum', values: ['text', 'hex'], description: 'How the key is written: UTF-8 text or hex (for example ff or 1f2e).', default: 'text' },
    outputFormat: { type: 'enum', values: ['hex', 'base64', 'text'], description: 'How to show the result. text decodes the bytes as UTF-8.', default: 'hex' },
    mode: { type: 'enum', values: ['xor', 'crack'], description: 'xor applies the key. crack tries all 256 single-byte keys and lists the five whose output looks most like English.', default: 'xor' },
  },
  run({ input, inputFormat, key, keyFormat, outputFormat, mode }) {
    const data = readInput(input, inputFormat, 'input');
    if (data.length === 0) throw new ToolError('The input is empty');
    if (mode === 'crack') {
      const ranked = Array.from({ length: 256 }, (_, k) => {
        const out = data.map((b) => b ^ k);
        return { key: k, score: englishScore(out), bytes: out };
      }).sort((x, y) => y.score - x.score || x.key - y.key).slice(0, 5);
      const rows = ranked.map((r) => ({ key: `0x${r.key.toString(16).padStart(2, '0')}`, keyChar: r.key >= 32 && r.key < 127 ? String.fromCharCode(r.key) : '', score: Math.round(r.score * 100) / 100, text: printable(r.bytes) }));
      return {
        text: rows.map((r) => `key ${r.key}${r.keyChar ? ` ('${r.keyChar}')` : ''}  score ${r.score}: ${r.text}`).join('\n'),
        data: { candidates: rows },
      };
    }
    const k = readInput(key, keyFormat, 'key');
    if (k.length === 0) throw new ToolError('The key is empty');
    const out = data.map((b, i) => b ^ k[i % k.length]!);
    return { text: showBytes(out, outputFormat), data: { bytes: out.length, keyBytes: k.length, hex: hex(out) } };
  },
};
