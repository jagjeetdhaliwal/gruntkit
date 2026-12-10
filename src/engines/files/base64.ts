import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { detect } from './detect.ts';
import { formatBytes } from './util.ts';

const MAX_BYTES = 20 * 1024 * 1024;

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const escapeAttribute = (text: string) => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export const imageBase64: Engine = {
  id: 'image-base64',
  params: {
    input: { type: 'file', description: 'The image file.', required: true, accept: ['image/*'] },
    format: { type: 'enum', values: ['data-uri', 'base64', 'css', 'html', 'markdown'], description: 'data-uri: data:<mime>;base64,... base64: the bare Base64 text. css: a background-image declaration. html: an <img> tag. markdown: an image link.', default: 'data-uri' },
    alt: { type: 'string', description: 'Alternative text for the html and markdown formats.', default: '' },
  },
  run({ input, format, alt }) {
    const file = input as FileData;
    if (file.bytes.length === 0) throw new ToolError(`${file.name} is empty`);
    if (file.bytes.length > MAX_BYTES) throw new ToolError(`${file.name} is ${formatBytes(file.bytes.length)}; images above ${formatBytes(MAX_BYTES)} are not turned into Base64 text`);
    // The MIME type comes from the content; the name is only trusted when the content is not recognised.
    const detected = detect(file.bytes).detected?.mime;
    const mime = detected?.startsWith('image/') ? detected : !detected && file.type.startsWith('image/') ? file.type : null;
    if (!mime) throw new ToolError(`${file.name} is not a recognised image (PNG, JPEG, GIF, WebP, AVIF, SVG, BMP, ICO, TIFF and similar)`);
    const base64 = toBase64(file.bytes);
    const uri = `data:${mime};base64,${base64}`;
    const text =
      format === 'base64' ? base64
      : format === 'css' ? `background-image: url("${uri}");`
      : format === 'html' ? `<img src="${uri}" alt="${escapeAttribute(alt)}">`
      : format === 'markdown' ? `![${String(alt).replace(/[[\]\\]/g, '\\$&')}](${uri})`
      : uri;
    return { text, data: { name: file.name, mime, bytes: file.bytes.length, base64Length: base64.length, dataUri: uri } };
  },
};
