import { ToolError, type Engine } from '../../registry.ts';
import { maxOf } from '../extremes.ts';
import { fromUtf8, toHex, utf8, wellFormed } from './util.ts';

/** The standards' data, which only a page's tables use: imported when the build asks for them, never in the browser. */
const standards = () => import('../hashing/standards.ts');

const CODECS = ['hex', 'binary', 'octal', 'decimal', 'unicode-escape', 'codepoints', 'base32', 'rot13', 'morse'] as const;
type Codec = (typeof CODECS)[number];

/** What each byte notation looks like: its digits per byte, the byte range, and é (c3 a9) written in it. */
const NOTATION = {
  2: { range: '00000000-11111111', e: '11000011 10101001' },
  8: { range: '000-377', e: '303 251' },
  10: { range: '0-255', e: '195 169' },
  16: { range: '00-ff', e: 'c3 a9' },
} as const;

/**
 * The hex digits of a dump from xxd ("00000000: 4869 210a  Hi!.") or hexdump -C ("00000000  48 69 21 0a  |Hi!.|"),
 * without the offsets and the text column; any other input as it is.
 */
function fromHexDump(text: string): string {
  const lines = text.split(/\r\n|\r|\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return text;
  // xxd: the hex groups are separated by single spaces, and two spaces lead to the text column.
  if (lines.every((line) => /^[0-9a-f]{4,}:\s/i.test(line))) {
    return lines.map((line) => line.replace(/^[0-9a-f]+:\s+/i, '').split(/\s{2,}/)[0]).join(' ');
  }
  // hexdump -C: the text column is between bars, and the last line holds only the length.
  if (lines.some((line) => line.includes('|')) && lines.every((line) => /^[0-9a-f]{6,}(\s.*\|.*\|)?$/i.test(line))) {
    return lines.map((line) => line.replace(/^[0-9a-f]+/i, '').replace(/\|.*\|$/, '')).join(' ');
  }
  return text;
}

/** Parse groups of digits in a radix into bytes. Unseparated input is cut into fixed-width groups. */
function parseBytes(input: string, radix: 2 | 8 | 10 | 16, width: number, name: string): Uint8Array {
  let text = input.trim();
  // Prefixes and escapes as code and tools write them: 0x41 and \x41, 0b01000001, \101 and 0o101.
  // A prefixed single digit (0x6, \x6) is unambiguous, so it is read as 06.
  if (radix === 16) text = fromHexDump(text).replace(/(\b0x|\\x)([0-9a-f])(?![0-9a-f])/gi, (_, prefix: string, digit: string) => `${prefix}0${digit}`).replace(/\b0x/gi, ' ').replace(/\\x/gi, ' ');
  if (radix === 2) text = text.replace(/\b0b/gi, ' ');
  if (radix === 8) text = text.replace(/\\|\b0o/gi, ' ');
  let groups = text.split(/[\s,;:-]+/).filter(Boolean);
  if (radix === 16) {
    // Hex grouped by two or more bytes, as xxd (4869 210a) and hexdump print it, is cut into bytes.
    groups = groups.flatMap((group) => {
      // A lone digit is more likely a dropped one (48 65 6 6c) than the byte 0x06, so it is refused.
      if (group.length === 1 && /^[0-9a-f]$/i.test(group)) {
        throw new ToolError(groups.length === 1
          ? 'Unseparated hex input must have a length that is a multiple of 2; got 1 digit'
          : `"${group}" is a single hex digit; each byte is two digits (write 0${group} if that byte is meant)`);
      }
      if (group.length <= 2 || !/^[0-9a-f]+$/i.test(group)) return [group];
      if (group.length % 2 !== 0) {
        throw new ToolError(groups.length === 1
          ? `Unseparated hex input must have a length that is a multiple of 2; got ${group.length} digits`
          : `"${group}" has an odd number of hex digits; each byte is two digits`);
      }
      return group.match(/../g)!;
    });
  } else if (groups.length === 1 && radix !== 10 && groups[0]!.length > width) {
    const run = groups[0]!;
    if (run.length % width !== 0) throw new ToolError(`Unseparated ${name} input must have a length that is a multiple of ${width}; got ${run.length} digits`);
    groups = run.match(new RegExp(`.{${width}}`, 'g')) ?? [];
  }
  // C-style octal with a leading zero (0110) is the same byte as 110.
  if (radix === 8) groups = groups.map((group) => group.replace(/^0(?=[0-7]{3}$)/, ''));
  const digits = { 2: /^[01]+$/, 8: /^[0-7]+$/, 10: /^[0-9]+$/, 16: /^[0-9a-f]+$/i }[radix];
  return Uint8Array.from(groups, (group) => {
    const value = digits.test(group) && group.length <= Math.max(width, 3) ? parseInt(group, radix) : NaN;
    if (!(value >= 0 && value <= 255)) throw new ToolError(`"${group}" is not a valid ${name} byte (${NOTATION[radix].range})`);
    return value;
  });
}

/** Bytes as UTF-8 text; bytes that are not UTF-8 are read as Latin-1, one character each, and a note says so. */
function bytesToText(bytes: Uint8Array, radix: 2 | 8 | 10 | 16): { text: string; note?: string } {
  try {
    return { text: fromUtf8(bytes, '') };
  } catch {
    return {
      text: Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''),
      note: `These bytes are not valid UTF-8, so each byte is shown as one Latin-1 (ISO-8859-1) character. In UTF-8, characters past 127 take two to four bytes: é is ${NOTATION[radix].e}.`,
    };
  }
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
  // Spaces and dashes are separators, as authenticator secrets are often shown (JBSW-Y3DP ...).
  const text = input.replace(/[\s-]+/g, '').toUpperCase();
  const body = text.replace(/=+$/, '');
  if (/[^A-Z2-7]/.test(body)) throw new ToolError('Base32 input may only contain A-Z, 2-7 and trailing = padding (RFC 4648 alphabet), with spaces or dashes between groups');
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

// The single-character escapes of JavaScript and JSON strings.
const SIMPLE_ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0', '"': '"', "'": "'", '/': '/', '\\': '\\' };

/** Decode the escapes of a JavaScript or JSON string: \uXXXX, \u{...}, \xHH and \n \t \" and the like. Unknown ones stay as written. */
function unicodeUnescape(input: string): string {
  const out = input.replace(/\\(?:u\{([0-9a-fA-F]{1,8})\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|(.))/gs, (match, braced?: string, plain?: string, hex?: string, single?: string) => {
    if (braced !== undefined) return scalar(braced, match);
    if (plain !== undefined) return String.fromCharCode(parseInt(plain, 16));
    if (hex !== undefined) return String.fromCharCode(parseInt(hex, 16));
    return Object.hasOwn(SIMPLE_ESCAPES, single!) ? SIMPLE_ESCAPES[single!]! : match;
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
  /** For hex and Base32: the rule, the standard and the test vectors of RFC 4648 (see standards.ts). */
  tables: async (fixed) => (fixed.codec === 'hex' || fixed.codec === 'base32' ? [(await standards()).encodingTable(fixed.codec, fixed.direction)] : undefined),
  run({ input, codec, direction }) {
    const encode = direction === 'encode';
    const bytes = (radix: 2 | 8 | 10 | 16, width: number, name: string): { text: string; note?: string } =>
      encode
        ? { text: Array.from(utf8(input), (byte) => (radix === 10 ? String(byte) : byte.toString(radix).padStart(width, '0'))).join(radix === 16 ? '' : ' ') }
        : bytesToText(parseBytes(input, radix, width, name), radix);
    switch (codec as Codec) {
      case 'hex': return bytes(16, 2, 'hex');
      case 'binary': return bytes(2, 8, 'binary');
      case 'octal': return bytes(8, 3, 'octal');
      case 'decimal': return bytes(10, 3, 'decimal');
      case 'base32': {
        if (encode) return { text: base32Encode(utf8(input)) };
        const decoded = base32Decode(input);
        try {
          return { text: fromUtf8(decoded, 'Base32') };
        } catch {
          // A TOTP secret and other keys are random bytes, not text.
          return { text: toHex(decoded, ' '), note: 'The decoded bytes are not UTF-8 text (an authenticator (TOTP) secret is random bytes), so they are shown as hex.' };
        }
      }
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

// Unicode names (control characters by their name aliases) of the characters this tool is used to find: controls,
// spaces, and invisible format characters. Other characters show no name; the full name list is too large to ship.
const C0 = 'NULL,START OF HEADING,START OF TEXT,END OF TEXT,END OF TRANSMISSION,ENQUIRY,ACKNOWLEDGE,ALERT,BACKSPACE,CHARACTER TABULATION,LINE FEED,LINE TABULATION,FORM FEED,CARRIAGE RETURN,SHIFT OUT,SHIFT IN,DATA LINK ESCAPE,DEVICE CONTROL ONE,DEVICE CONTROL TWO,DEVICE CONTROL THREE,DEVICE CONTROL FOUR,NEGATIVE ACKNOWLEDGE,SYNCHRONOUS IDLE,END OF TRANSMISSION BLOCK,CANCEL,END OF MEDIUM,SUBSTITUTE,ESCAPE,INFORMATION SEPARATOR FOUR,INFORMATION SEPARATOR THREE,INFORMATION SEPARATOR TWO,INFORMATION SEPARATOR ONE'.split(',');
const NAMES = new Map<number, string>([
  ...C0.map((name, i) => [i, name] as [number, string]),
  [0x20, 'SPACE'], [0x7f, 'DELETE'], [0x85, 'NEXT LINE'], [0xa0, 'NO-BREAK SPACE'], [0xad, 'SOFT HYPHEN'],
  [0x34f, 'COMBINING GRAPHEME JOINER'], [0x61c, 'ARABIC LETTER MARK'], [0x115f, 'HANGUL CHOSEONG FILLER'], [0x1160, 'HANGUL JUNGSEONG FILLER'],
  [0x1680, 'OGHAM SPACE MARK'], [0x180e, 'MONGOLIAN VOWEL SEPARATOR'],
  ...'EN QUAD,EM QUAD,EN SPACE,EM SPACE,THREE-PER-EM SPACE,FOUR-PER-EM SPACE,SIX-PER-EM SPACE,FIGURE SPACE,PUNCTUATION SPACE,THIN SPACE,HAIR SPACE,ZERO WIDTH SPACE,ZERO WIDTH NON-JOINER,ZERO WIDTH JOINER,LEFT-TO-RIGHT MARK,RIGHT-TO-LEFT MARK'
    .split(',').map((name, i) => [0x2000 + i, name] as [number, string]),
  [0x2028, 'LINE SEPARATOR'], [0x2029, 'PARAGRAPH SEPARATOR'],
  ...'LEFT-TO-RIGHT EMBEDDING,RIGHT-TO-LEFT EMBEDDING,POP DIRECTIONAL FORMATTING,LEFT-TO-RIGHT OVERRIDE,RIGHT-TO-LEFT OVERRIDE,NARROW NO-BREAK SPACE'
    .split(',').map((name, i) => [0x202a + i, name] as [number, string]),
  [0x205f, 'MEDIUM MATHEMATICAL SPACE'],
  ...'WORD JOINER,FUNCTION APPLICATION,INVISIBLE TIMES,INVISIBLE SEPARATOR,INVISIBLE PLUS'.split(',').map((name, i) => [0x2060 + i, name] as [number, string]),
  ...'LEFT-TO-RIGHT ISOLATE,RIGHT-TO-LEFT ISOLATE,FIRST STRONG ISOLATE,POP DIRECTIONAL ISOLATE'.split(',').map((name, i) => [0x2066 + i, name] as [number, string]),
  [0x3000, 'IDEOGRAPHIC SPACE'], [0x3164, 'HANGUL FILLER'], [0xfeff, 'ZERO WIDTH NO-BREAK SPACE'], [0xffa0, 'HALFWIDTH HANGUL FILLER'],
  [0xfffc, 'OBJECT REPLACEMENT CHARACTER'], [0xfffd, 'REPLACEMENT CHARACTER'], [0xe0001, 'LANGUAGE TAG'], [0xe007f, 'CANCEL TAG'],
]);

function characterName(cp: number): string | null {
  const known = NAMES.get(cp);
  if (known) return known;
  if (cp >= 0xfe00 && cp <= 0xfe0f) return `VARIATION SELECTOR-${cp - 0xfe00 + 1}`;
  if (cp >= 0xe0100 && cp <= 0xe01ef) return `VARIATION SELECTOR-${cp - 0xe0100 + 17}`;
  if (cp >= 0x1f1e6 && cp <= 0x1f1ff) return `REGIONAL INDICATOR SYMBOL LETTER ${String.fromCharCode(cp - 0x1f1e6 + 65)}`;
  if (cp >= 0x1f3fb && cp <= 0x1f3ff) return `EMOJI MODIFIER FITZPATRICK TYPE-${cp === 0x1f3fb ? '1-2' : cp - 0x1f3fb + 2}`;
  if (cp >= 0x80 && cp <= 0x9f) return 'C1 CONTROL';
  return null;
}

/** Lines of a table with each column padded to its widest cell; the last column is not padded. */
function table(rows: string[][]): string {
  const widths = rows[0]!.map((_, i) => maxOf(rows.map((row) => row[i]!.length)));
  return rows.map((row) => row.map((cell, i) => (i === row.length - 1 ? cell : cell.padEnd(widths[i]!))).join('  ').trimEnd()).join('\n');
}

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
        name: characterName(cp),
      };
    });
    // Invisible characters, and marks that would sit on the column gap, show no glyph; the name says what they are.
    const visible = (c: (typeof characters)[number]) => (/^[CZ]/.test(c.category) || c.category.startsWith('M') ? '' : c.char);
    const rows = characters.map((c) => [c.codePoint, `${c.category} ${c.categoryName}`, c.utf8 ?? 'none', c.utf16, c.htmlEntity, visible(c), c.name ?? '']);
    // The character and its name come last, so wide characters (emoji, CJK) cannot push the other columns out of line.
    const text = table([['Code point', 'Category', 'UTF-8', 'UTF-16', 'HTML', 'Char', 'Name'], ...rows]);
    return { text, data: { count: characters.length, characters } };
  },
};
