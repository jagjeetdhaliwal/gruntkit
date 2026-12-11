import { ToolError, type Engine } from '../../registry.ts';
import { detect, imageSize } from '../files/detect.ts';
import { readDataUri } from './bytes.ts';

// Turn Base64 text or a data: URI back into the file it encodes. The type is
// read from the bytes themselves; a data: URI's declared type is reported
// alongside, and a mismatch is pointed out.

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp', 'image/avif', 'image/svg+xml', 'image/x-icon', 'image/vnd.microsoft.icon', 'image/tiff', 'image/heic']);

function svgSize(text: string): { width: number; height: number } | null {
  const open = /<svg\b[^>]*>/i.exec(text)?.[0];
  if (!open) return null;
  const attr = (name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(open)?.[1];
  const length = (value: string | undefined) => (value && /^\s*[\d.]+\s*(px)?\s*$/.test(value) ? Number.parseFloat(value) : null);
  const [w, h] = [length(attr('width')), length(attr('height'))];
  if (w !== null && h !== null) return { width: w, height: h };
  const box = attr('viewBox')?.trim().split(/[\s,]+/).map(Number);
  return box && box.length === 4 && box.every(Number.isFinite) ? { width: box[2]!, height: box[3]! } : null;
}

const cleanName = (name: string) => name.trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_');

function withExtension(name: string, extension: string): string {
  const base = cleanName(name) || 'file';
  return /\.[A-Za-z0-9]{1,8}$/.test(base) || !extension ? base : `${base}.${extension}`;
}

const formatSize = (size: number) => (size < 1024 ? `${size} bytes` : `${size} bytes (${(size / 1024).toFixed(1)} KB)`);

export const base64ToImage: Engine = {
  id: 'base64-to-image',
  outputsFiles: true,
  params: {
    input: { type: 'text', description: 'Base64 text of an image, or a whole data: URI (data:image/png;base64,...).', required: true },
    filename: { type: 'string', description: 'Name for the saved image, without or with an extension; the right extension is added when missing.', default: 'image' },
  },
  run({ input, filename }) {
    const uri = readDataUri(input);
    if (uri.bytes.length === 0) throw new ToolError('The input decodes to no bytes');
    const found = detect(uri.bytes).detected;
    if (!found || !IMAGE_TYPES.has(found.mime)) {
      throw new ToolError(`The bytes are ${found ? `a ${found.label}` : 'not a recognised format'}, not an image; use base64-to-file to save them as they are`);
    }
    const size = found.mime === 'image/svg+xml' ? svgSize(new TextDecoder().decode(uri.bytes)) : imageSize(uri.bytes);
    const name = withExtension(filename, found.extensions[0] ?? '');
    const lines = [`type: ${found.label} (${found.mime})`, size ? `size: ${size.width} × ${size.height}` : '', `bytes: ${formatSize(uri.bytes.length)}`, `file: ${name}`];
    if (uri.mime && uri.mime !== found.mime) lines.push(`note: the data URI says ${uri.mime}, but the bytes are ${found.mime}`);
    return {
      text: lines.filter(Boolean).join('\n'),
      data: { mime: found.mime, declared: uri.mime, width: size?.width ?? null, height: size?.height ?? null, bytes: uri.bytes.length, name },
      files: [{ name, type: found.mime, bytes: uri.bytes }],
    };
  },
};

export const base64ToFile: Engine = {
  id: 'base64-to-file',
  outputsFiles: true,
  params: {
    input: { type: 'text', description: 'Base64 text (standard or URL-safe, line breaks allowed), or a data: URI.', required: true },
    filename: { type: 'string', description: 'Name for the saved file; the extension of the detected type is added when it has none.', default: 'file' },
  },
  run({ input, filename }) {
    const uri = readDataUri(input);
    if (uri.bytes.length === 0) throw new ToolError('The input decodes to no bytes');
    const found = detect(uri.bytes).detected;
    const mime = found?.mime ?? uri.mime ?? 'application/octet-stream';
    const name = withExtension(filename, found?.extensions[0] ?? 'bin');
    const lines = [`type: ${found ? `${found.label} (${found.mime})` : `not recognised from its content${uri.mime ? `; the data URI says ${uri.mime}` : ''}`}`, `bytes: ${formatSize(uri.bytes.length)}`, `file: ${name}`];
    if (found && uri.mime && uri.mime !== found.mime) lines.push(`note: the data URI says ${uri.mime}, but the bytes are ${found.mime}`);
    return { text: lines.join('\n'), data: { mime, declared: uri.mime, bytes: uri.bytes.length, name }, files: [{ name, type: mime, bytes: uri.bytes }] };
  },
};
