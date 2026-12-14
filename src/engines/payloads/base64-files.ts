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

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'svg', 'ico', 'tif', 'tiff', 'heic']);

const cleanName = (name: string) => name.trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_');

function withExtension(name: string, extension: string): string {
  const base = cleanName(name) || 'file';
  return /\.[A-Za-z0-9]{1,8}$/.test(base) || !extension ? base : `${base}.${extension}`;
}

// Where a declared text type is more specific than what the bytes show (plain text), it wins.
const TEXT_EXTENSIONS: Record<string, string> = {
  'text/plain': 'txt', 'text/csv': 'csv', 'text/tab-separated-values': 'tsv', 'text/calendar': 'ics', 'text/vcard': 'vcf', 'text/x-vcard': 'vcf',
  'text/markdown': 'md', 'text/css': 'css', 'text/html': 'html', 'text/xml': 'xml', 'application/xml': 'xml', 'text/javascript': 'js',
  'application/javascript': 'js', 'application/json': 'json', 'application/ld+json': 'jsonld', 'text/yaml': 'yaml', 'application/yaml': 'yaml',
  'application/x-yaml': 'yaml', 'application/sql': 'sql', 'text/x-python': 'py', 'application/x-sh': 'sh', 'text/x-shellscript': 'sh',
};
const textual = (mime: string) => mime.startsWith('text/') || Object.hasOwn(TEXT_EXTENSIONS, mime);

const indexOf = (bytes: Uint8Array, signature: readonly number[], from = 0): number => {
  outer: for (let i = Math.max(0, from); i + signature.length <= bytes.length; i++) {
    for (let j = 0; j < signature.length; j++) if (bytes[i + j] !== signature[j]) continue outer;
    return i;
  }
  return -1;
};

/** What a file of a format with a known last part is missing when its bytes stop early, or null. */
function missingEnd(bytes: Uint8Array): { label: string; missing: string } | null {
  const starts = (signature: readonly number[]) => signature.every((byte, i) => bytes[i] === byte);
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return indexOf(bytes, [0x49, 0x45, 0x4e, 0x44], 8) < 0 ? { label: 'PNG', missing: 'IEND chunk' } : null;
  }
  if (starts([0xff, 0xd8, 0xff])) {
    return indexOf(bytes, [0xff, 0xd9], 2) < 0 ? { label: 'JPEG', missing: 'end marker (FF D9)' } : null;
  }
  if (starts([0x47, 0x49, 0x46, 0x38])) {
    // The 3B trailer is the last byte; zero padding after it is harmless.
    let end = bytes.length - 1;
    while (end > 0 && bytes[end] === 0) end--;
    return bytes[end] !== 0x3b ? { label: 'GIF', missing: 'trailer byte (3B)' } : null;
  }
  if (starts([0x50, 0x4b, 0x03, 0x04])) {
    // The end-of-central-directory record sits in the last 22 bytes plus a comment of up to 65535.
    return indexOf(bytes, [0x50, 0x4b, 0x05, 0x06], bytes.length - 65557) < 0 ? { label: 'ZIP', missing: 'end-of-central-directory record' } : null;
  }
  return null;
}

const cutOffNote = (end: { label: string; missing: string }) => `note: the data ends early: this ${end.label} stops before its ${end.missing}, so the file is cut off and may not open; check all of the Base64 was copied`;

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
    const end = missingEnd(uri.bytes);
    if (end && !size) {
      throw new ToolError(`The data ends early: this ${end.label} is incomplete (${uri.bytes.length} bytes) and even its pixel size is missing; check the whole Base64 text was copied`);
    }
    // A name ending in another image type's extension (avatar.png holding a JPEG) gets the right one.
    const given = cleanName(filename);
    const ext = /\.([A-Za-z0-9]{1,8})$/.exec(given)?.[1]?.toLowerCase();
    const wrongExt = ext !== undefined && IMAGE_EXTENSIONS.has(ext) && !found.extensions.includes(ext);
    const name = wrongExt && found.extensions[0] ? `${given.slice(0, -ext.length)}${found.extensions[0]}` : withExtension(filename, found.extensions[0] ?? '');
    const lines = [`type: ${found.label} (${found.mime})`, size ? `size: ${size.width} × ${size.height}` : '', `bytes: ${formatSize(uri.bytes.length)}`, `file: ${name}`];
    if (uri.mime && uri.mime !== found.mime) lines.push(`note: the data URI says ${uri.mime}, but the bytes are ${found.mime}`);
    if (name !== withExtension(filename, found.extensions[0] ?? '')) lines.push(`note: saved as ${name}, not ${given}, as the bytes are a ${found.label}`);
    if (end) lines.push(cutOffNote(end));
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
    let found = detect(uri.bytes).detected;
    // Content can only say "text"; a declared text/csv or text/calendar is more specific, so it stands.
    if (found?.mime === 'text/plain' && uri.mime && uri.mime !== 'text/plain' && textual(uri.mime)) {
      found = { label: 'Text', mime: uri.mime, extensions: [TEXT_EXTENSIONS[uri.mime] ?? 'txt'] };
    }
    const mime = found?.mime ?? uri.mime ?? 'application/octet-stream';
    const name = withExtension(filename, found?.extensions[0] ?? 'bin');
    const lines = [`type: ${found ? `${found.label} (${found.mime})` : `not recognised from its content${uri.mime ? `; the data URI says ${uri.mime}` : ''}`}`, `bytes: ${formatSize(uri.bytes.length)}`, `file: ${name}`];
    if (found && uri.mime && uri.mime !== found.mime) lines.push(`note: the data URI says ${uri.mime}, but the bytes are ${found.mime}`);
    const end = missingEnd(uri.bytes);
    if (end) lines.push(cutOffNote(end));
    return { text: lines.join('\n'), data: { mime, declared: uri.mime, bytes: uri.bytes.length, name }, files: [{ name, type: mime, bytes: uri.bytes }] };
  },
};
