import { ToolError, type Engine } from '../../registry.ts';
import { utf8 } from './util.ts';

/** The standards' data, which only a page's tables use: imported when the build asks for them, never in the browser. */
const standards = () => import('../hashing/standards.ts');

// Quoted-printable (RFC 2045 section 6.7), and RFC 2047 encoded words ("=?UTF-8?Q?...?=") when decoding.

const CHARSETS = ['utf-8', 'iso-8859-1', 'windows-1252'] as const;
const LINE = 76;
const HEX = '0123456789ABCDEF';

function charsetBytes(text: string, charset: string): Uint8Array {
  if (charset === 'utf-8') return utf8(text);
  // iso-8859-1 is one byte per code point below 256; windows-1252 differs only in 0x80-0x9f, mapped back through the decoder.
  const reverse = new Map<string, number>();
  if (charset === 'windows-1252') {
    const decoder = new TextDecoder('windows-1252');
    for (let b = 0x80; b < 0xa0; b++) reverse.set(decoder.decode(Uint8Array.of(b)), b);
  }
  return Uint8Array.from(Array.from(text), (ch) => {
    const mapped = reverse.get(ch);
    if (mapped !== undefined) return mapped;
    const code = ch.codePointAt(0)!;
    if (code > 0xff || (charset === 'windows-1252' && code >= 0x80 && code < 0xa0)) throw new ToolError(`"${ch}" cannot be written in ${charset}; use utf-8`);
    return code;
  });
}

function decodeBytes(bytes: Uint8Array, charset: string): string {
  try {
    return new TextDecoder(charset, { fatal: charset === 'utf-8' }).decode(bytes);
  } catch {
    throw new ToolError('The decoded bytes are not valid UTF-8; if the message declares charset=iso-8859-1 or windows-1252, choose that charset');
  }
}

function encodeLine(bytes: Uint8Array): string {
  const tokens: string[] = [];
  bytes.forEach((byte, i) => {
    const last = i === bytes.length - 1;
    const literal = (byte >= 33 && byte <= 126 && byte !== 61) || ((byte === 32 || byte === 9) && !last);
    tokens.push(literal ? String.fromCharCode(byte) : `=${HEX[byte >> 4]}${HEX[byte & 15]}`);
  });
  // Soft line breaks: at most 76 characters per line, counting the "=" that ends a broken line; tokens stay whole.
  const out: string[] = [];
  let line = '';
  for (const token of tokens) {
    if (line.length + token.length > LINE - 1) { out.push(`${line}=`); line = ''; }
    line += token;
  }
  out.push(line);
  // The last piece may reach 76 characters, since it needs no "=".
  if (out.length > 1 && out[out.length - 2]!.length - 1 + out[out.length - 1]!.length <= LINE) {
    const tail = out.pop()!;
    out[out.length - 1] = out[out.length - 1]!.slice(0, -1) + tail;
  }
  return out.join('\n');
}

const ENCODED_WORD = /=\?([^?\s]+)\?([QqBb])\?([^?\s]*)\?=/g;

function decodeQp(body: string, warnings: string[]): Uint8Array {
  const out: number[] = [];
  const text = body.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/=\n/g, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '=') {
      const pair = text.slice(i + 1, i + 3);
      if (/^[0-9A-Fa-f]{2}$/.test(pair)) { out.push(parseInt(pair, 16)); i += 2; continue; }
      if (warnings.length < 5) warnings.push(`"=${pair}" at character ${i + 1} is not an =XX escape and was kept as it is`);
    }
    for (const byte of utf8(ch)) out.push(byte);
  }
  return Uint8Array.from(out);
}

function decodeWords(text: string): string {
  // Whitespace between two adjacent encoded words is not part of the text (RFC 2047 section 6.2).
  return text.replace(/(\?=)\s+(?==\?)/g, '$1').replace(ENCODED_WORD, (_, charset: string, kind: string, data: string) => {
    const name = charset.toLowerCase().replace(/\*.*$/, '');
    let bytes: Uint8Array;
    if (kind.toUpperCase() === 'B') {
      try {
        bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      } catch {
        throw new ToolError(`The encoded word "=?${charset}?B?${data}?=" has invalid Base64`);
      }
    } else {
      bytes = decodeQp(data.replaceAll('_', ' '), []);
    }
    try {
      return new TextDecoder(name, { fatal: true }).decode(bytes);
    } catch {
      throw new ToolError(`The encoded word for charset "${charset}" could not be decoded`);
    }
  });
}

export const quotedPrintable: Engine = {
  id: 'quoted-printable',
  params: {
    input: { type: 'text', description: 'Text to encode, or quoted-printable text (an email body, or a header with =?charset?Q?...?= or ?B? encoded words) to decode.', required: true },
    direction: { type: 'enum', values: ['encode', 'decode'], description: 'encode writes text as quoted-printable; decode turns it back.', default: 'encode' },
    charset: { type: 'enum', values: CHARSETS, description: 'Character set of the bytes: the one the email declares in Content-Type. Encoded words name their own.', default: 'utf-8' },
  },
  /** The rule, the standard and the tool's answers for a few inputs, in UTF-8 (see standards.ts). */
  tables: async (fixed) => (fixed.charset && fixed.charset !== 'utf-8' ? undefined : [(await standards()).encodingTable('quoted-printable', fixed.direction)]),
  run({ input, direction, charset }) {
    if (direction === 'encode') {
      const lines = (input as string).split(/\r\n|\r|\n/);
      const text = lines.map((line) => encodeLine(charsetBytes(line, charset))).join('\n');
      return { text, data: { encoded: text, charset } };
    }
    if (/=\?[^?\s]+\?[QqBb]\?[^?\s]*\?=/.test(input) && !/=\r?\n/.test(input)) {
      const text = decodeWords(input);
      return { text, data: { text, encodedWords: true } };
    }
    const warnings: string[] = [];
    const text = decodeBytes(decodeQp(input, warnings), charset);
    return { text, data: { text, charset, warnings } };
  },
};
