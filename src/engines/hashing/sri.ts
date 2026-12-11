import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { toBase64 } from '../convert/bytes.ts';

// Subresource Integrity (W3C SRI): "sha384-" and the Base64 digest of the file's exact bytes.

const HASHES: Record<string, string> = { sha256: 'SHA-256', sha384: 'SHA-384', sha512: 'SHA-512' };

const escapeAttr = (text: string) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export const sriHash: Engine = {
  id: 'sri-hash',
  params: {
    inputs: { type: 'file', multiple: true, accept: ['.js', '.mjs', '.css', 'text/javascript', 'text/css'], description: 'The script or stylesheet files, exactly as the server sends them (the same bytes, not a minified or re-encoded copy).', required: true },
    algorithm: { type: 'enum', values: [...Object.keys(HASHES), 'all'], description: 'Digest for the integrity value. sha384 is the usual choice; all gives sha256, sha384 and sha512 together, and browsers use the strongest.', default: 'sha384' },
    url: { type: 'string', description: 'Where the file will be served from, used as src or href in the HTML tag. Defaults to the file name.', default: '' },
  },
  async run({ inputs, algorithm, url }) {
    const files = inputs as FileData[];
    if (url && files.length > 1) throw new ToolError('url can only be given for a single file');
    const names = algorithm === 'all' ? Object.keys(HASHES) : [algorithm as string];
    const results = [];
    const lines: string[] = [];
    for (const file of files) {
      const parts: string[] = [];
      for (const name of names) {
        const digest = new Uint8Array(await crypto.subtle.digest(HASHES[name]!, file.bytes as Uint8Array<ArrayBuffer>));
        parts.push(`${name}-${toBase64(digest)}`);
      }
      const integrity = parts.join(' ');
      const src = escapeAttr(url || file.name);
      const css = /\.css$/i.test(file.name) || file.type === 'text/css';
      const tag = css
        ? `<link rel="stylesheet" href="${src}" integrity="${integrity}" crossorigin="anonymous">`
        : `<script src="${src}" integrity="${integrity}" crossorigin="anonymous"></script>`;
      results.push({ name: file.name, size: file.bytes.length, integrity, tag });
      lines.push(files.length > 1 ? `${file.name}\n${integrity}\n${tag}` : `${integrity}\n${tag}`);
    }
    return { text: lines.join('\n\n'), data: { files: results } };
  },
};
