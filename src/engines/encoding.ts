import { ToolError, type Engine } from '../registry.ts';
import { hex, readDataUri } from './payloads/bytes.ts';
import { encodeComponent } from './uri.ts';
/** The standards' data, which only a page's tables use: imported when the build asks for them, never in the browser. */
const standards = () => import('./hashing/standards.ts');

const direction = { type: 'enum', values: ['encode', 'decode'], description: 'Encode or decode.', required: true } as const;

export const base64: Engine = {
  id: 'base64',
  params: {
    input: { type: 'text', description: 'Text to encode, or Base64 to decode.', required: true },
    direction,
    urlSafe: { type: 'boolean', description: 'Use the URL-safe alphabet (-_ and no padding).', default: false },
  },
  /** The rule, the standard and the test vectors of RFC 4648 (see standards.ts). */
  tables: async (fixed) => (fixed.urlSafe ? undefined : [(await standards()).encodingTable('base64', fixed.direction)]),
  run({ input, direction, urlSafe }) {
    if (direction === 'encode') {
      const bytes = new TextEncoder().encode(input);
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      const encoded = btoa(binary);
      return { text: urlSafe ? encoded.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '') : encoded };
    }
    // Decoding reads both alphabets (+/ and -_), padding or none, and a whole data: URI.
    if (input.trim() === '') return { text: '' };
    const { bytes } = readDataUri(input);
    try {
      return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
    } catch {
      // Valid Base64 whose bytes are not text (an image, a zip): show them as hex rather than refuse.
      const note = `This is valid Base64, but it decodes to ${bytes.length} byte${bytes.length === 1 ? '' : 's'} of binary data, not UTF-8 text, so the bytes are shown as hex. Use Base64 to File to save them as a file.`;
      return { text: hex(bytes, ' '), note, data: { binary: true, bytes: bytes.length } };
    }
  },
};

/** Decode percent-escapes, naming the first bad one and where it is. `plus`: read + as a space (form data). */
function percentDecode(input: string, plus: boolean): string {
  const stray = /%(?![0-9A-Fa-f]{2})/.exec(input);
  if (stray) {
    const after = input.slice(stray.index, stray.index + 3);
    throw new ToolError(`"${after}" at character ${stray.index + 1} is not a percent-escape: a % must be followed by two hex digits (write a literal % as %25)`);
  }
  let out = '';
  let last = 0;
  for (const run of input.matchAll(/(?:%[0-9A-Fa-f]{2})+/g)) {
    const between = input.slice(last, run.index);
    out += plus ? between.replaceAll('+', ' ') : between;
    try {
      out += decodeURIComponent(run[0]);
    } catch {
      throw new ToolError(`The escapes "${run[0]}" at character ${run.index + 1} are not valid UTF-8 (a multi-byte character is cut short or broken)`);
    }
    last = run.index + run[0].length;
  }
  const rest = input.slice(last);
  return out + (plus ? rest.replaceAll('+', ' ') : rest);
}

export const url: Engine = {
  id: 'url',
  params: {
    input: { type: 'text', description: 'Text to percent-encode, or an encoded string to decode.', required: true },
    direction,
    plusAsSpace: { type: 'boolean', description: 'Read + as a space, as HTML forms and many query strings write it (scope=openid+profile). Off: + is kept, and only %20 is a space.', default: false },
  },
  /** The rule, the standard and the tool's answers for a few inputs (see standards.ts). */
  tables: async (fixed) => [(await standards()).encodingTable('url', fixed.direction)],
  run({ input, direction, plusAsSpace }) {
    if (direction === 'encode') return { text: encodeComponent(input, 'The input') };
    return { text: percentDecode(input, plusAsSpace) };
  },
};
