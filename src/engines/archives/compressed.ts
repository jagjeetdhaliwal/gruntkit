// Open .xz and .bz2 files: a single compressed file comes back as itself; a compressed TAR
// (.tar.xz, .txz, .tar.bz2, .tbz2) is unpacked with the TAR reader, or kept whole as a .tar.
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { describeSize } from '../files/util.ts';
import { compressionOf, decompress } from './decompress.ts';
import { tarResult } from './tar.ts';

const SUFFIXES: [RegExp, string][] = [[/\.(txz|tbz2?|tb2)$/i, '.tar'], [/\.(xz|bz2|bz)$/i, '']];

/** The name of the decompressed file: the compression suffix taken off, ".out" added when there is none. */
export function decompressedName(name: string): string {
  for (const [suffix, replacement] of SUFFIXES) if (suffix.test(name)) return name.replace(suffix, replacement) || 'file';
  return `${name}.out`;
}

/** A POSIX or GNU TAR: the header checksum of the first block matches. */
function looksLikeTar(bytes: Uint8Array): boolean {
  if (bytes.length < 512) return false;
  const stored = parseInt(new TextDecoder().decode(bytes.subarray(148, 156)).replace(/\0.*$/s, '').trim(), 8);
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : bytes[i]!;
  return stored === sum;
}

export const xzBz2Extract: Engine = {
  id: 'xz-bz2-extract',
  outputsFiles: true,
  params: {
    input: { type: 'file', description: 'An .xz or .bz2 file, or a compressed TAR: .tar.xz, .txz, .tar.bz2 or .tbz2.', required: true, accept: ['.xz', '.txz', '.bz2', '.tbz2', '.tbz', 'application/x-xz', 'application/x-bzip2'] },
    mode: { type: 'enum', values: ['list', 'extract'], description: 'List the entries or extract the files.', default: 'extract' },
    unpackTar: { type: 'boolean', description: 'When the file holds a TAR, unpack its files. Turn off to get the .tar itself.', default: true },
    filter: { type: 'string', description: 'For a TAR: only entries whose path matches this pattern (* any characters, ? one), such as "*.txt" or "src/*". Empty = all.', default: '' },
  },
  async run({ input, mode, unpackTar, filter }) {
    const file = input as FileData;
    const kind = compressionOf(file.bytes);
    if (kind !== 'xz' && kind !== 'bzip2') {
      const b = file.bytes;
      // Formats people mistake for these, named so the person knows what they have.
      const other = b[0] === 0x5d && b[1] === 0 && b[2] === 0 ? 'an old-style .lzma file (LZMA-alone), which this page cannot open'
        : b[0] === 0x28 && b[1] === 0xb5 && b[2] === 0x2f && b[3] === 0xfd ? 'a Zstandard (.zst) file, which this page cannot open'
        : b[0] === 0x37 && b[1] === 0x7a && b[2] === 0xbc && b[3] === 0xaf ? 'a 7-Zip archive: open it with Open 7Z and RAR Files (7z-extract)'
        : undefined;
      throw new ToolError(kind === 'gzip' ? `${file.name} is gzip-compressed; open it with gzip-tool or tar-extract` : other ? `${file.name} is ${other}` : `${file.name} is not xz or bzip2 data (an .xz file starts with FD 37 7A 58 5A 00, a .bz2 file with "BZh")`);
    }
    const bytes = await decompress(file.bytes, file.name, kind);
    if (unpackTar !== false && looksLikeTar(bytes)) return tarResult(file, bytes, kind, mode, filter);
    if (filter) throw new ToolError(`${file.name} holds one file, not a TAR archive, so filter does not apply`);
    let name = decompressedName(file.name);
    if (looksLikeTar(bytes) && !/\.tar$/i.test(name)) name = `${name}.tar`;
    const head = `${file.name} -> ${name}: ${kind}, ${describeSize(file.bytes.length)} -> ${describeSize(bytes.length)}`;
    const data = { compression: kind, name, size: bytes.length, compressedSize: file.bytes.length };
    if (mode === 'list') return { text: head, data };
    return { text: head, data, files: [{ name, type: name.endsWith('.tar') ? 'application/x-tar' : 'application/octet-stream', bytes }] };
  },
};
