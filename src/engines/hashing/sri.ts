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
    url: { type: 'string', description: 'Where the file will be served from, used as src or href in the HTML tag; defaults to the file name. A URL ending in / is a folder: each file\'s name is added to it, which is how to give a URL for several files.', default: '' },
  },
  async run({ inputs, algorithm, url }) {
    const files = inputs as FileData[];
    const base = String(url).trim();
    const folder = base.endsWith('/');
    if (base && !folder && files.length > 1) throw new ToolError(`With ${files.length} files, give the URL of their folder, ending in / (such as https://cdn.example.com/lib/); each file's name is added to it`);
    const names = algorithm === 'all' ? Object.keys(HASHES) : [algorithm as string];
    const results = [];
    const lines: string[] = [];
    let others = 0;
    for (const file of files) {
      const parts: string[] = [];
      for (const name of names) {
        const digest = new Uint8Array(await crypto.subtle.digest(HASHES[name]!, file.bytes as Uint8Array<ArrayBuffer>));
        parts.push(`${name}-${toBase64(digest)}`);
      }
      const integrity = parts.join(' ');
      const src = escapeAttr(folder ? base + file.name : base || file.name);
      const css = /\.css$/i.test(file.name) || file.type === 'text/css';
      const script = /\.[mc]?js$/i.test(file.name) || /javascript|ecmascript/i.test(file.type ?? '');
      // Browsers check integrity on scripts and stylesheets (and fetch() calls); a tag for anything else would break the page.
      const tag = css
        ? `<link rel="stylesheet" href="${src}" integrity="${integrity}" crossorigin="anonymous">`
        : script ? `<script src="${src}" integrity="${integrity}" crossorigin="anonymous"></script>` : '';
      if (!tag) others++;
      const shown = tag || '(no tag: this is not a script or stylesheet; browsers check integrity only on <script>, on <link> with rel stylesheet, preload or modulepreload, and in fetch())';
      results.push({ name: file.name, size: file.bytes.length, integrity, tag, kind: css ? 'stylesheet' : script ? 'script' : 'other' });
      lines.push(files.length > 1 ? `${file.name}\n${integrity}\n${shown}` : `${integrity}\n${shown}`);
    }
    const note = others ? `${others === files.length ? (others === 1 ? 'The file is' : 'The files are') : `${others} of the files ${others === 1 ? 'is' : 'are'}`} not a script or stylesheet, so only the integrity value is given, with no tag.` : undefined;
    return { text: lines.join('\n\n'), data: { files: results }, ...(note ? { note } : {}) };
  },
};
