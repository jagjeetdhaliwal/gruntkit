import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { toBase64 } from '../files/base64.ts';
import { detect } from '../files/detect.ts';
import { formatBytes } from '../files/util.ts';

// Any file as Base64 text, the reverse of base64-to-file. image-to-base64 does
// the same for pictures with image-specific outputs (CSS, <img>, Markdown).

const MAX_BYTES = 50 * 1024 * 1024;

export const fileBase64: Engine = {
  id: 'file-base64',
  params: {
    input: { type: 'file', description: 'Any file: a PDF, font, audio clip, archive...', required: true },
    format: { type: 'enum', values: ['base64', 'data-uri', 'base64url', 'wrapped'], description: 'base64: one line. data-uri: data:<type>;base64,... base64url: the URL- and filename-safe alphabet without padding. wrapped: lines of 76 characters, as in email (MIME).', default: 'base64' },
  },
  run({ input, format }) {
    const file = input as FileData;
    if (file.bytes.length === 0) throw new ToolError(`${file.name} is empty`);
    if (file.bytes.length > MAX_BYTES) throw new ToolError(`${file.name} is ${formatBytes(file.bytes.length)}; files above ${formatBytes(MAX_BYTES)} are not turned into Base64 text`);
    const mime = detect(file.bytes).detected?.mime ?? (file.type && file.type !== 'application/octet-stream' ? file.type : 'application/octet-stream');
    const base64 = toBase64(file.bytes);
    const text =
      format === 'data-uri' ? `data:${mime};base64,${base64}`
      : format === 'base64url' ? base64.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
      : format === 'wrapped' ? base64.match(/.{1,76}/g)!.join('\n')
      : base64;
    return { text, data: { name: file.name, mime, bytes: file.bytes.length, base64Length: base64.length } };
  },
};
