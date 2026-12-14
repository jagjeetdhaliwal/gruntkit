import { ToolError, type Engine } from '../../registry.ts';
import { morseDecode } from '../developer/codec.ts';
import { caesarShift, ENGLISH_FREQUENCIES, mapLetters, mod } from './classic.ts';

// Guesses which cipher or encoding produced a piece of text, from its character
// set and letter statistics: index of coincidence, a chi-squared fit to English
// letter frequencies, and the periodic index of coincidence for Vigenère keys.
// It ranks candidates and shows the best decoding it can make for each.

const ENGLISH_IC = 0.0667;
const RANDOM_IC = 1 / 26;
const EXPECTED = ENGLISH_FREQUENCIES.map((f) => f / ENGLISH_FREQUENCIES.reduce((s, v) => s + v, 0));

const lettersOf = (text: string): number[] => [...text.toUpperCase()].filter((ch) => ch >= 'A' && ch <= 'Z').map((ch) => ch.charCodeAt(0) - 65);

function counts(letters: number[]): number[] {
  const c = new Array<number>(26).fill(0);
  for (const l of letters) c[l]!++;
  return c;
}

export function indexOfCoincidence(letters: number[]): number {
  const n = letters.length;
  if (n < 2) return 0;
  return counts(letters).reduce((sum, f) => sum + f * (f - 1), 0) / (n * (n - 1));
}

/** Chi-squared distance from English letter frequencies; lower is more English-like. */
export function chiSquared(letters: number[]): number {
  const n = letters.length;
  if (n === 0) return Infinity;
  return counts(letters).reduce((sum, observed, i) => {
    const expected = EXPECTED[i]! * n;
    return sum + (observed - expected) ** 2 / expected;
  }, 0);
}

/** The Caesar shift whose decoding fits English best. */
export function bestShift(letters: number[]): { shift: number; chi: number } {
  let best = { shift: 0, chi: Infinity };
  for (let s = 0; s < 26; s++) {
    const chi = chiSquared(letters.map((l) => mod(l - s, 26)));
    if (chi < best.chi) best = { shift: s, chi };
  }
  return best;
}

/** Likely Vigenère key length: the period whose columns have the most English-like index of coincidence. */
function vigenereKey(letters: number[]): { length: number; ic: number; key: string } | null {
  const maxPeriod = Math.min(20, Math.floor(letters.length / 6));
  const periods: { length: number; ic: number }[] = [];
  for (let period = 2; period <= maxPeriod; period++) {
    let total = 0;
    for (let col = 0; col < period; col++) total += indexOfCoincidence(letters.filter((_, i) => i % period === col));
    periods.push({ length: period, ic: total / period });
  }
  // The shortest period that is clearly English-like, so multiples of the true length do not win.
  const best = periods.find((p) => p.ic > 0.06) ?? periods.reduce<{ length: number; ic: number } | null>((m, p) => (!m || p.ic > m.ic ? p : m), null);
  if (!best || best.ic < 0.055) return null;
  const key = Array.from({ length: best.length }, (_, col) => String.fromCharCode(65 + bestShift(letters.filter((_, i) => i % best!.length === col)).shift)).join('');
  return { ...best, key };
}

/** Whether letters fit English closely enough to be read as English: chi-squared grows with length even for real text. */
const englishLike = (letters: number[]) => letters.length > 0 && chiSquared(letters) < 40 + 0.2 * letters.length;

/** Share of the characters (spaces left out) that are letters A-Z: high for prose, low for encodings. */
function letterShare(text: string): number {
  const chars = [...text].filter((ch) => !/\s/.test(ch));
  return chars.length ? lettersOf(chars.join('')).length / chars.length : 0;
}

/** `exact`: recognised from the text's format (Base64, hex...), not guessed from letter statistics. */
interface Candidate { name: string; confidence: number; reason: string; attempt?: string; exact?: boolean }

const round = (n: number, places = 4) => Math.round(n * 10 ** places) / 10 ** places;
const preview = (text: string) => (text.length > 120 ? `${text.slice(0, 120)}…` : text);

function base32Bytes(text: string): Uint8Array {
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const ch of text.replace(/=+$/, '')) {
    value = (value << 5) | 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(ch);
    bits += 5;
    if (bits >= 8) { bits -= 8; out.push((value >> bits) & 0xff); }
  }
  return Uint8Array.from(out);
}

function encodings(text: string): Candidate[] {
  const t = text.trim();
  const compact = t.replace(/\s+/g, '');
  const out: Candidate[] = [];
  const tryDecode = (bytes: Uint8Array): string | undefined => {
    try {
      const s = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      return /^[\x09\x0a\x0d\x20-\x7e\u00a0-\uffff]*$/.test(s) ? s : undefined;
    } catch { return undefined; }
  };
  if (/^[01\s]+$/.test(t) && compact.length % 8 === 0 && compact.length >= 8) {
    const bytes = Uint8Array.from(compact.match(/.{8}/g)!, (b) => parseInt(b, 2));
    out.push({ name: 'Binary (8-bit bytes)', confidence: 0.95, reason: 'only 0 and 1, in multiples of 8', attempt: tryDecode(bytes) });
  }
  if (/^[.\-/\s|]+$/.test(t) && /[.-]/.test(t)) {
    let attempt: string | undefined;
    try { attempt = morseDecode(t); } catch { /* a sequence that is not a Morse letter: identified, not decoded */ }
    out.push({ name: 'Morse code', confidence: 0.95, reason: `only dots, dashes and separators${attempt === undefined ? '' : ', all valid International Morse letters'}`, attempt });
  }
  const isHex = /^(?:0x)?[0-9a-f\s]+$/i.test(t) && compact.length % 2 === 0 && compact.length >= 4 && !/^[01\s]+$/.test(t);
  if (isHex) {
    const bytes = Uint8Array.from(compact.replace(/^0x/i, '').match(/../g)!, (b) => parseInt(b, 16));
    out.push({ name: 'Hexadecimal', confidence: 0.9, reason: 'only 0-9 and a-f, in pairs', attempt: tryDecode(bytes) });
  }
  if (/^\d+(?:[\s,]+\d+)+$/.test(t)) {
    const numbers = t.split(/[\s,]+/).map(Number);
    if (numbers.every((n) => n >= 1 && n <= 26)) out.push({ name: 'A1Z26 (letter numbers)', confidence: 0.8, reason: 'numbers from 1 to 26', attempt: numbers.map((n) => String.fromCharCode(64 + n)).join('') });
    else if (numbers.every((n) => n >= 32 && n <= 126)) out.push({ name: 'Decimal character codes', confidence: 0.8, reason: 'numbers in the printable ASCII range', attempt: String.fromCharCode(...numbers) });
  }
  if (/^[A-Z2-7]+=*$/.test(compact) && compact.length % 8 === 0 && compact.length >= 8 && /[2-7]/.test(compact)) {
    const attempt = tryDecode(base32Bytes(compact));
    out.push({ name: 'Base32', confidence: attempt ? 0.9 : 0.8, reason: `upper-case A-Z and 2-7 in blocks of 8${attempt ? ', decodes to readable text' : ''}`, attempt });
  }
  // A hex digest is also valid Base64 by its alphabet; hex explains it better.
  if (!isHex && /^[A-Za-z0-9+/]+={0,2}$/.test(compact) && compact.length % 4 === 0 && compact.length >= 8 && /[a-z]/.test(compact) && /[A-Z0-9]/.test(compact) && !/\s/.test(t.replace(/\n/g, ''))) {
    let attempt: string | undefined;
    let valid = true;
    try { attempt = tryDecode(Uint8Array.from(atob(compact), (c) => c.charCodeAt(0))); } catch { valid = false; }
    if (attempt !== undefined) out.push({ name: 'Base64', confidence: 0.9, reason: 'A-Z, a-z, 0-9, + and /, length a multiple of 4, decodes to readable text', attempt });
    else if (valid) {
      // Random-looking bytes: an encrypted, compressed or hashed value written as Base64.
      const strong = /[+/=]/.test(compact) || compact.length >= 24;
      out.push({ name: 'Base64 of binary data (possibly encrypted or compressed)', confidence: strong ? 0.8 : 0.6, reason: 'A-Z, a-z, 0-9, + and /, length a multiple of 4; the bytes it holds are not text' });
    }
  }
  if (/%[0-9a-f]{2}/i.test(t) && !/\s/.test(t)) {
    let attempt: string | undefined;
    try { attempt = decodeURIComponent(t); } catch { /* a stray % that is not an escape */ }
    if (attempt !== undefined) out.push({ name: 'URL encoding (percent-encoding)', confidence: 0.9, reason: '%XX escapes that decode to UTF-8 text', attempt });
  }
  for (const c of out) c.exact = true;
  if (/^[!-~\s]+$/.test(t) && /[!-/:-@[-`{-~]/.test(t)) {
    const rot47 = [...t].map((ch) => { const c = ch.charCodeAt(0); return c >= 33 && c <= 126 ? String.fromCharCode(33 + ((c - 33 + 47) % 94)) : ch; }).join('');
    const letters = lettersOf(rot47);
    // The decoding must read like prose (mostly letters, English letter frequencies), and much more so than the input.
    const share = letterShare(rot47);
    if (letters.length >= 10 && share >= 0.75 && share - letterShare(t) >= 0.25 && englishLike(letters)) {
      out.push({ name: 'ROT47', confidence: 0.75, reason: `decoding with ROT47 gives mostly letters with English-like frequencies (chi-squared ${round(chiSquared(letters), 1)})`, attempt: rot47 });
    }
  }
  return out;
}

export const cipherIdentifier: Engine = {
  id: 'cipher-identifier',
  params: {
    input: { type: 'text', description: 'The ciphertext or encoded text. At least 30 letters gives useful statistics; a few hundred is better.', required: true },
  },
  run({ input }) {
    const text = String(input);
    if (text.trim() === '') throw new ToolError('The input is empty');
    const letters = lettersOf(text);
    const candidates: Candidate[] = encodings(text);
    const ic = indexOfCoincidence(letters);
    const chi = chiSquared(letters);
    const enoughLetters = letters.length >= 20;
    // A clean decoding of a byte encoding (Base64, hex, binary...) explains the text; letter statistics would only add noise.
    const decoded = candidates.some((c) => c.attempt !== undefined && c.confidence >= 0.8);

    if (enoughLetters && !decoded) {
      const shift = bestShift(letters);
      const atbash = chiSquared(letters.map((l) => 25 - l));
      const englishIc = ic > 0.052;
      if (chi < 60 && englishIc) candidates.push({ name: 'Plain text, or a transposition cipher', confidence: 0.85, reason: `letter frequencies already match English (chi-squared ${round(chi, 1)}); if it does not read, the letters have been rearranged, not replaced` });
      else if (englishIc && shift.chi < 80 && shift.shift !== 0) {
        candidates.push({ name: shift.shift === 13 ? 'ROT13' : `Caesar cipher, shift ${shift.shift}`, confidence: 0.9, reason: `index of coincidence ${round(ic)} is English-like and shifting back by ${shift.shift} fits English (chi-squared ${round(shift.chi, 1)})`, attempt: caesarShift(text, -shift.shift) });
      }
      if (englishIc && atbash < 80 && chi >= 60) candidates.push({ name: 'Atbash', confidence: 0.9, reason: `reversing the alphabet fits English (chi-squared ${round(atbash, 1)})`, attempt: mapLetters(text, (i) => 25 - i) });
      if (englishIc && chi >= 60 && shift.chi >= 80 && atbash >= 80) {
        candidates.push({ name: 'Monoalphabetic substitution (or an affine cipher)', confidence: 0.7, reason: `index of coincidence ${round(ic)} is English-like, so each letter always maps to the same one, but no shift fits; solve it by frequency analysis` });
      }
      if (!englishIc && letters.length >= 40) {
        const vig = vigenereKey(letters);
        if (vig) {
          let p = 0;
          const plain = mapLetters(text, (i) => i - (vig.key.charCodeAt(p++ % vig.key.length) - 65));
          const plainLetters = lettersOf(plain);
          // Random letters show some period by chance, mostly when each key position has only a few letters to go on:
          // trust the key only with enough letters per position and a decryption with English letter frequencies.
          const perPosition = Math.floor(letters.length / vig.length);
          const doubt = !englishLike(plainLetters) || indexOfCoincidence(plainLetters) < 0.055
            ? `, but its decryption does not read like English (chi-squared ${round(chiSquared(plainLetters), 1)}, index of coincidence ${round(indexOfCoincidence(plainLetters))}), so the key is wrong, the text is not English, or the letters are random`
            : perPosition < 10 ? `, but with only ${perPosition} letters per key position this can happen by chance in random letters` : '';
          candidates.push({
            name: `Vigenère cipher, key length ${vig.length}`, confidence: doubt ? 0.4 : 0.75,
            reason: `index of coincidence ${round(ic)} is flat, but taking every ${vig.length} letters apart gives an English-like ${round(vig.ic)}; the likeliest key is ${vig.key}${doubt}`,
            attempt: plain,
          });
        } else if (ic < 0.045) {
          candidates.push({ name: 'Polyalphabetic cipher with a long key, or random letters', confidence: 0.4, reason: `index of coincidence ${round(ic)} is close to random (${round(RANDOM_IC)}) and no short Vigenère period stands out` });
        }
      }
    }
    // What the text's format proves outranks what letter statistics suggest.
    const topExact = Math.max(0, ...candidates.filter((c) => c.exact).map((c) => c.confidence));
    for (const c of candidates) if (!c.exact && topExact > 0) c.confidence = Math.min(c.confidence, round(topExact - 0.05, 2));
    candidates.sort((x, y) => y.confidence - x.confidence || Number(!!y.exact) - Number(!!x.exact));
    const lines = [
      `${letters.length} letters A-Z, ${[...text].length} characters`,
      `index of coincidence: ${round(ic)} (English about ${ENGLISH_IC}, random letters ${round(RANDOM_IC)})`,
      `chi-squared against English: ${letters.length ? round(chi, 1) : 'n/a'}`,
      '',
      candidates.length ? 'Likely:' : enoughLetters ? 'No confident match.' : 'Too few letters for letter statistics; at least 20 are needed.',
      ...candidates.map((c, i) => `${i + 1}. ${c.name} (${Math.round(c.confidence * 100)}%): ${c.reason}${c.attempt !== undefined ? `\n   -> ${preview(c.attempt)}` : ''}`),
    ];
    return { text: lines.join('\n'), data: { letters: letters.length, indexOfCoincidence: round(ic), chiSquared: letters.length ? round(chi, 2) : null, candidates: candidates.map(({ exact: _, ...c }) => c) } };
  },
};
