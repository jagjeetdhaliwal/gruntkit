import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { toBase64 } from '../files/base64.ts';
import { detect } from '../files/detect.ts';
import { formatBytes } from '../files/util.ts';

// Any file as Base64 text, the reverse of base64-to-file. image-to-base64 does
// the same for pictures with image-specific outputs (CSS, <img>, Markdown).

const MAX_BYTES = 50 * 1024 * 1024;

// Text formats look alike to content sniffing (most come out as text/plain), so for these the extension
// decides. A stylesheet in a data: URI must be text/css or browsers ignore it.
const TEXT_TYPES: Record<string, string> = {
  css: 'text/css', csv: 'text/csv', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', svg: 'image/svg+xml',
  html: 'text/html', htm: 'text/html', xml: 'application/xml', md: 'text/markdown', txt: 'text/plain',
};
const textual = (mime: string) => mime.startsWith('text/') || mime === 'application/json' || mime === 'application/xml' || mime === 'image/svg+xml';

/** A file's MIME type from its content, with the extension deciding between text formats. */
export function mimeOf(file: FileData): string {
  const detected = detect(file.bytes).detected?.mime;
  const given = file.type && file.type !== 'application/octet-stream' ? file.type : '';
  const byExtension = TEXT_TYPES[/\.([^./]+)$/.exec(file.name)?.[1]?.toLowerCase() ?? ''];
  if (byExtension && (!detected || textual(detected))) return byExtension;
  if (detected === 'text/plain' && given) return given;
  return detected ?? (given || 'application/octet-stream');
}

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
    const mime = mimeOf(file);
    const base64 = toBase64(file.bytes);
    const text =
      format === 'data-uri' ? `data:${mime};base64,${base64}`
      : format === 'base64url' ? base64.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
      : format === 'wrapped' ? base64.match(/.{1,76}/g)!.join('\n')
      : base64;
    return { text, data: { name: file.name, mime, bytes: file.bytes.length, base64Length: base64.length } };
  },
};
