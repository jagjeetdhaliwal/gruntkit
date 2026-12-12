import { ToolError, type Engine } from '../registry.ts';
import { encodeComponent } from './uri.ts';

const direction = { type: 'enum', values: ['encode', 'decode'], description: 'Encode or decode.', required: true } as const;

export const base64: Engine = {
  id: 'base64',
  params: {
    input: { type: 'text', description: 'Text to encode, or Base64 to decode.', required: true },
    direction,
    urlSafe: { type: 'boolean', description: 'Use the URL-safe alphabet (-_ and no padding).', default: false },
  },
  run({ input, direction, urlSafe }) {
    if (direction === 'encode') {
      const bytes = new TextEncoder().encode(input);
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      const encoded = btoa(binary);
      return { text: urlSafe ? encoded.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '') : encoded };
    }
    const cleaned = input.replace(/\s+/g, '').replaceAll('-', '+').replaceAll('_', '/');
    try {
      const binary = atob(cleaned.padEnd(Math.ceil(cleaned.length / 4) * 4, '='));
      const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
      return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
    } catch {
      throw new ToolError('Input is not valid Base64-encoded UTF-8 text');
    }
  },
};

export const url: Engine = {
  id: 'url',
  params: {
    input: { type: 'text', description: 'Text to percent-encode, or an encoded string to decode.', required: true },
    direction,
  },
  run({ input, direction }) {
    if (direction === 'encode') return { text: encodeComponent(input, 'The input') };
    try {
      return { text: decodeURIComponent(input) };
    } catch {
      throw new ToolError('Input contains a malformed percent-escape');
    }
  },
};
