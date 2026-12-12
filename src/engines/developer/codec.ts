import { ToolError, type Engine } from '../../registry.ts';
import { fromUtf8, toHex, utf8, wellFormed } from './util.ts';

const CODECS = ['hex', 'binary', 'octal', 'decimal', 'unicode-escape', 'codepoints', 'base32', 'rot13', 'morse'] as const;
type Codec = (typeof CODECS)[number];

/** Parse groups of digits in a radix into bytes. Unseparated input is cut into fixed-width groups. */
function parseBytes(input: string, radix: 2 | 8 | 10 | 16, width: number, name: string): Uint8Array {
  let text = input.trim();
  if (radix === 16) text = text.replace(/\b0x/gi, ' ').replace(/\\x/gi, ' ');
  let groups = text.split(/[\s,;:-]+/).filter(Boolean);
  if (groups.length === 1 && radix !== 10 && groups[0]!.length > width) {
    const run = groups[0]!;
    if (run.length % width !== 0) throw new ToolError(`Unseparated ${name} input must have a length that is a multiple of ${width}; got ${run.length} digits`);
    groups = run.match(new RegExp(`.{${width}}`, 'g')) ?? [];
  }
  const digits = { 2: /^[01]+$/, 8: /^[0-7]+$/, 10: /^[0-9]+$/, 16: /^[0-9a-f]+$/i }[radix];
  return Uint8Array.from(groups, (group) => {
    const value = digits.test(group) && group.length <= Math.max(width, 3) ? parseInt(group, radix) : NaN;
    if (!(value >= 0 && value <= 255)) throw new ToolError(`"${group}" is not a ${name} byte value (0-255)`);
    return value;
  });
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(bytes: Uint8Array): string {
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += B32[(buffer >> bits) & 31];
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) out += B32[(buffer << (5 - bits)) & 31];
  return out.padEnd(Math.ceil(out.length / 8) * 8, '=');
}

function base32Decode(input: string): Uint8Array {
  const text = input.replace(/\s+/g, '').toUpperCase();
  const body = text.replace(/=+$/, '');
  if (/[^A-Z2-7]/.test(body)) throw new ToolError('Base32 input may only contain A-Z, 2-7 and trailing = padding (RFC 4648 alphabet)');
  if ([1, 3, 6].includes(body.length % 8)) throw new ToolError('Base32 input is truncated: its length cannot encode a whole number of bytes');
  if (text.length !== body.length && text.length % 8 !== 0) throw new ToolError('Base32 padding is wrong: padded input must be a multiple of 8 characters');
  const out: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of body) {
    buffer = (buffer << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 255);
    }
    buffer &= (1 << bits) - 1;
  }
  if (buffer !== 0) throw new ToolError('Base32 input has non-zero trailing bits, so it is not a canonical encoding');
  return Uint8Array.from(out);
}

// International Morse code, ITU-R M.1677-1.
const MORSE: Record<string, string> = {
  A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....', I: '..', J: '.---', K: '-.-', L: '.-..', M: '--',
  N: '-.', O: '---', P: '.--.', Q: '--.-', R: '.-.', S: '...', T: '-', U: '..-', V: '...-', W: '.--', X: '-..-', Y: '-.--', Z: '--..',
  0: '-----', 1: '.----', 2: '..---', 3: '...--', 4: '....-', 5: '.....', 6: '-....', 7: '--...', 8: '---..', 9: '----.',
  '.': '.-.-.-', ',': '--..--', ':': '---...', '?': '..--..', "'": '.----.', '-': '-....-', '/': '-..-.', '(': '-.--.', ')': '-.--.-',
  '"': '.-..-.', '=': '-...-', '+': '.-.-.', '@': '.--.-.',
};
const MORSE_REVERSE = new Map(Object.entries(MORSE).map(([ch, code]) => [code, ch]));

function morseEncode(input: string): string {
  return input.trim().split(/\s+/).filter(Boolean).map((word) =>
    [...word.toUpperCase()].map((ch) => {
      const code = MORSE[ch];
      if (!code) throw new ToolError(`"${ch}" has no International Morse code (ITU-R M.1677-1 covers A-Z, 0-9 and . , : ? ' - / ( ) " = + @)`);
      return code;
    }).join(' '),
  ).join(' / ');
}

export function morseDecode(input: string): string {
  const normal = input.replace(/[−–—_]/g, '-').replace(/[·•]/g, '.');
  return normal.split(/\s*[/|\n]\s*|\s{3,}/).map((word) => word.trim()).filter(Boolean).map((word) =>
    word.split(/\s+/).map((code) => {
      const ch = MORSE_REVERSE.get(code);
      if (!ch) throw new ToolError(`"${code}" is not an International Morse code sequence; separate letters with spaces and words with " / "`);
      return ch;
    }).join(''),
  ).join(' ');
}

const rot13 = (input: string) => input.replace(/[a-z]/gi, (ch) => {
  const base = ch <= 'Z' ? 65 : 97;
  return String.fromCharCode(((ch.charCodeAt(0) - base + 13) % 26) + base);
});

function unicodeEscape(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const unit = input.charCodeAt(i);
    if (unit === 0x5c) out += '\\\\';
    else if (unit >= 0x20 && unit < 0x7f) out += input[i];
    else out += `\\u${unit.toString(16).padStart(4, '0')}`;
  }
  return out;
}

function scalar(hex: string, shown: string): string {
  const value = parseInt(hex, 16);
  if (!(value <= 0x10ffff)) throw new ToolError(`${shown} is above U+10FFFF, the last Unicode code point`);
  return String.fromCodePoint(value);
}

function unicodeUnescape(input: string): string {
  const out = input.replace(/\\(?:\\|u\{([0-9a-fA-F]{1,8})\}|u([0-9a-fA-F]{4}))/g, (match, braced?: string, plain?: string) => {
    if (match === '\\\\') return '\\';
    return braced !== undefined ? scalar(braced, match) : String.fromCharCode(parseInt(plain!, 16));
  });
  if (!wellFormed(out)) throw new ToolError('The escapes contain an unpaired UTF-16 surrogate (\\ud800-\\udfff must come in high/low pairs)');
  return out;
}

function codePointsDecode(input: string): string {
  return input.trim().split(/[\s,;]+/).filter(Boolean).map((token) => {
    const match = /^(?:U\+|0x|\\u\{?)([0-9a-f]{1,8})\}?$/i.exec(token);
    if (!match) throw new ToolError(`"${token}" is not a code point; write each one as U+0041 (hexadecimal)`);
    const ch = scalar(match[1]!, token);
    if (!wellFormed(ch)) throw new ToolError(`${token} is a surrogate, not a character`);
    return ch;
  }).join('');
}

export const codec: Engine = {
  id: 'codec',
  params: {
    input: { type: 'text', description: 'Text to encode, or encoded text to decode.', required: true },
    codec: { type: 'enum', values: CODECS, description: 'Encoding.', required: true },
    direction: { type: 'enum', values: ['encode', 'decode'], description: 'encode turns text into the encoding; decode turns it back into text.', default: 'encode' },
  },
  run({ input, codec, direction }) {
    const encode = direction === 'encode';
    const bytes = (radix: 2 | 8 | 10 | 16, width: number, name: string) =>
      encode
        ? Array.from(utf8(input), (byte) => (radix === 10 ? String(byte) : byte.toString(radix).padStart(width, '0'))).join(radix === 16 ? '' : ' ')
        : fromUtf8(parseBytes(input, radix, width, name), name);
    switch (codec as Codec) {
      case 'hex': return { text: bytes(16, 2, 'hex') };
      case 'binary': return { text: bytes(2, 8, 'binary') };
      case 'octal': return { text: bytes(8, 3, 'octal') };
      case 'decimal': return { text: bytes(10, 3, 'decimal') };
      case 'base32': return { text: encode ? base32Encode(utf8(input)) : fromUtf8(base32Decode(input), 'Base32') };
      case 'rot13': return { text: rot13(input) };
      case 'morse': return { text: encode ? morseEncode(input) : morseDecode(input) };
      case 'unicode-escape': return { text: encode ? unicodeEscape(input) : unicodeUnescape(input) };
      case 'codepoints':
        if (!encode) return { text: codePointsDecode(input) };
        if (!wellFormed(input)) throw new ToolError('Input contains an unpaired UTF-16 surrogate');
        return { text: Array.from(input as string, (ch) => `U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`).join(' ') };
    }
  },
};

const CATEGORIES: Record<string, string> = {
  Lu: 'Uppercase Letter', Ll: 'Lowercase Letter', Lt: 'Titlecase Letter', Lm: 'Modifier Letter', Lo: 'Other Letter',
  Mn: 'Nonspacing Mark', Mc: 'Spacing Mark', Me: 'Enclosing Mark', Nd: 'Decimal Number', Nl: 'Letter Number', No: 'Other Number',
  Pc: 'Connector Punctuation', Pd: 'Dash Punctuation', Ps: 'Open Punctuation', Pe: 'Close Punctuation', Pi: 'Initial Punctuation',
  Pf: 'Final Punctuation', Po: 'Other Punctuation', Sm: 'Math Symbol', Sc: 'Currency Symbol', Sk: 'Modifier Symbol', So: 'Other Symbol',
  Zs: 'Space Separator', Zl: 'Line Separator', Zp: 'Paragraph Separator', Cc: 'Control', Cf: 'Format', Cs: 'Surrogate', Co: 'Private Use', Cn: 'Unassigned',
};
const CATEGORY_TESTS = Object.keys(CATEGORIES).map((code) => [code, new RegExp(`^\\p{gc=${code}}$`, 'u')] as const);

export const unicodeInspect: Engine = {
  id: 'unicode-inspect',
  params: { input: { type: 'text', description: 'The text to inspect, up to 2000 code points.', required: true } },
  run({ input }) {
    const chars = Array.from(input as string);
    if (chars.length === 0) throw new ToolError('input is empty; pass at least one character');
    if (chars.length > 2000) throw new ToolError(`input has ${chars.length} code points; the limit is 2000`);
    const characters = chars.map((char) => {
      const cp = char.codePointAt(0)!;
      const surrogate = cp >= 0xd800 && cp <= 0xdfff;
      const category = surrogate ? 'Cs' : CATEGORY_TESTS.find(([, test]) => test.test(char))?.[0] ?? 'Cn';
      return {
        char,
        codePoint: `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`,
        decimal: cp,
        category,
        categoryName: CATEGORIES[category]!,
        utf8: surrogate ? null : toHex(utf8(char), ' '),
        utf16: Array.from({ length: char.length }, (_, i) => char.charCodeAt(i).toString(16).padStart(4, '0')).join(' '),
        htmlEntity: `&#x${cp.toString(16).toUpperCase()};`,
      };
    });
    const visible = (c: (typeof characters)[number]) => (/^[CZ]/.test(c.category) || c.category.startsWith('M') ? ' ' : c.char);
    const text = characters.map((c) => `${c.codePoint}\t${visible(c)}\t${c.category} ${c.categoryName}\tUTF-8: ${c.utf8 ?? 'none'}\tUTF-16: ${c.utf16}`).join('\n');
    return { text, data: { count: characters.length, characters } };
  },
};
