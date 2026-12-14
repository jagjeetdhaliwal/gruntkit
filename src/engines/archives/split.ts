import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { byteSource } from '../payloads/bytes.ts';
import { describeSize, formatBytes, sha256 } from '../files/util.ts';

// Split a file into numbered pieces (name.ext.001, .002, ...) as 7-Zip, HJSplit
// and `split -d` do, join such pieces back together, and make filler files of an
// exact size for testing upload limits.

const UNITS: Record<string, number> = { B: 1, KB: 1000, MB: 1000 ** 2, GB: 1000 ** 3, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3 };
const MAX_OUTPUT = 1024 ** 3;

export function parseSize(text: string, what: string): number {
  const match = /^\s*(\d+(?:\.\d+)?)\s*([KMG]i?B|B)?\s*$/i.exec(String(text));
  if (!match) throw new ToolError(`${what} must be a size such as 25 MB, 1.44 MB, 500 KiB or 1048576`);
  const unitKey = Object.keys(UNITS).find((u) => u.toLowerCase() === (match[2] ?? 'B').toLowerCase())!;
  const bytes = Math.round(Number(match[1]) * UNITS[unitKey]!);
  if (bytes < 1) throw new ToolError(`${what} must be at least 1 byte`);
  return bytes;
}

export const fileSplit: Engine = {
  id: 'file-split',
  outputsFiles: true,
  params: {
    input: { type: 'file', description: 'The file to split.', required: true },
    by: { type: 'enum', values: ['size', 'parts'], description: 'size makes pieces of at most a given size; parts makes a given number of equal pieces.', default: 'size' },
    size: { type: 'string', description: 'by size: the largest piece, such as 25 MB (an email limit), 1.44 MB or 500 KiB. KB and MB are powers of 1000, KiB and MiB of 1024.', default: '25 MB' },
    parts: { type: 'number', description: 'by parts: how many pieces (2-999).', default: 2 },
  },
  async run({ input, by, size, parts }) {
    const file = input as FileData;
    const total = file.bytes.length;
    if (total === 0) throw new ToolError(`${file.name} is empty`);
    // Piece boundaries: by size every pieceSize bytes; by parts at floor(i * total / parts), so exactly
    // `parts` pieces come out and they differ by at most one byte.
    let cuts: number[];
    if (by === 'parts') {
      if (!Number.isInteger(parts) || parts < 2 || parts > 999) throw new ToolError('parts must be a whole number from 2 to 999');
      if (parts > total) throw new ToolError(`${file.name} is only ${total} bytes; it cannot make ${parts} pieces`);
      cuts = Array.from({ length: parts + 1 }, (_, i) => Math.floor((i * total) / parts));
    } else {
      const pieceSize = parseSize(size, 'size');
      const count = Math.ceil(total / pieceSize);
      if (count < 2) throw new ToolError(`${file.name} (${describeSize(total)}) already fits in one piece of ${formatBytes(pieceSize)}`);
      if (count > 999) throw new ToolError(`That would make ${count} pieces; the limit is 999. Choose a larger size`);
      cuts = Array.from({ length: count + 1 }, (_, i) => Math.min(i * pieceSize, total));
    }
    const count = cuts.length - 1;
    const files: FileData[] = [];
    for (let i = 0; i < count; i++) {
      files.push({ name: `${file.name}.${String(i + 1).padStart(3, '0')}`, type: 'application/octet-stream', bytes: file.bytes.slice(cuts[i], cuts[i + 1]) });
    }
    const pieceSize = Math.max(...files.map((f) => f.bytes.length));
    const hash = await sha256(file.bytes);
    return {
      text: [
        `${file.name} (${describeSize(total)}) -> ${count} pieces of up to ${describeSize(pieceSize)}`,
        ...files.map((f) => `${f.name}  ${f.bytes.length} bytes`),
        '',
        `SHA-256 of the whole file: ${hash}`,
        'Join them with file-joiner, 7-Zip, or: cat name.001 name.002 ... > name (copy /b a.001+a.002 a on Windows).',
      ].join('\n'),
      data: { pieces: files.map((f) => ({ name: f.name, size: f.bytes.length })), sha256: hash },
      files,
    };
  },
};

export const fileJoin: Engine = {
  id: 'file-join',
  outputsFiles: true,
  params: {
    inputs: { type: 'file', multiple: true, description: 'The pieces (name.001, name.002... or name.part1, name.part2...), in any order.', required: true },
    name: { type: 'string', description: 'Name for the joined file; empty takes it from the pieces (video.mp4.001 gives video.mp4).', default: '' },
    expectedSha256: { type: 'string', description: 'Optional SHA-256 of the original, to check the result.', default: '' },
  },
  async run({ inputs, name, expectedSha256 }) {
    const pieces = inputs as FileData[];
    if (pieces.length < 2) throw new ToolError('Give at least two pieces to join');
    const numbered = pieces.map((p) => {
      const match = /^(.*?)(?:\.(\d{1,4})|\.part(\d{1,4})|\.(\d{1,4})\.part)$/i.exec(p.name);
      if (!match) throw new ToolError(`"${p.name}" does not end with a piece number such as .001`);
      return { file: p, base: match[1]!, n: Number(match[2] ?? match[3] ?? match[4]) };
    }).sort((x, y) => x.n - y.n);
    const bases = new Set(numbered.map((p) => p.base));
    if (bases.size > 1) throw new ToolError(`The pieces belong to different files: ${[...bases].join(', ')}`);
    const duplicate = numbered.find((p, i) => i > 0 && p.n === numbered[i - 1]!.n);
    if (duplicate) throw new ToolError(`Piece ${duplicate.n} was given twice`);
    const first = numbered[0]!.n;
    const missing: number[] = [];
    for (let i = 1; i < numbered.length; i++) for (let n = numbered[i - 1]!.n + 1; n < numbered[i]!.n; n++) missing.push(n);
    if (missing.length) throw new ToolError(`Piece${missing.length === 1 ? '' : 's'} ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} missing`);
    if (first > 1) throw new ToolError(`The first piece given is number ${first}; piece${first === 2 ? ' 1 is' : `s 1 to ${first - 1} are`} missing`);
    // Accept the checksum as people paste it: "sha256:<hex>" (GitHub, Docker) or a shasum line "<hex>  name".
    const given = String(expectedSha256).trim();
    const wanted = given ? (/(?:^|[^0-9a-f])([0-9a-f]{64})(?![0-9a-f])/i.exec(given)?.[1] ?? '').toLowerCase() : '';
    if (given && !wanted) throw new ToolError('expectedSha256 must be 64 hex digits (a "sha256:" prefix or a file name after it is fine)');
    const total = numbered.reduce((s, p) => s + p.file.bytes.length, 0);
    if (total > MAX_OUTPUT) throw new ToolError(`The joined file would be ${formatBytes(total)}, above the ${formatBytes(MAX_OUTPUT)} limit`);
    const bytes = new Uint8Array(total);
    let at = 0;
    for (const p of numbered) { bytes.set(p.file.bytes, at); at += p.file.bytes.length; }
    const outName = String(name).trim() || numbered[0]!.base;
    const hash = await sha256(bytes);
    const sizes = numbered.slice(0, -1).map((p) => p.file.bytes.length);
    const uneven = new Set(sizes).size > 1;
    const lines = [
      `${outName}: ${numbered.length} pieces, ${describeSize(total)}`,
      `SHA-256: ${hash}${wanted ? (wanted === hash ? '  OK, matches' : '  MISMATCH: the result is not the original') : ''}`,
    ];
    if (uneven) lines.push('Note: the pieces before the last are not all the same size; check none is a partial download');
    return { text: lines.join('\n'), data: { name: outName, pieces: numbered.length, size: total, sha256: hash, ...(wanted ? { matches: wanted === hash } : {}) }, files: [{ name: outName, type: 'application/octet-stream', bytes }] };
  },
};

const LOREM = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.\n';

export const dummyFile: Engine = {
  id: 'dummy-file',
  outputsFiles: true,
  params: {
    size: { type: 'string', description: 'Exact size, such as 10 MB, 1.5 MiB or 2048. KB and MB are powers of 1000, KiB and MiB of 1024. Up to 1 GiB.', default: '1 MB' },
    content: { type: 'enum', values: ['zeros', 'random', 'text'], description: 'zeros compress to almost nothing; random bytes do not compress at all (a fair test of upload speed); text repeats a line of Lorem ipsum.', default: 'zeros' },
    name: { type: 'string', description: 'File name; the extension does not change the content.', default: 'dummy.bin' },
    seed: { type: 'string', description: 'For random content: the same seed gives the same bytes. Empty uses the secure random source.', default: '' },
  },
  run({ size, content, name, seed }) {
    const bytes = parseSize(size, 'size');
    if (bytes > MAX_OUTPUT) throw new ToolError(`The largest dummy file is ${formatBytes(MAX_OUTPUT)}`);
    const fileName = String(name).trim().replace(/[/\\]/g, '_') || 'dummy.bin';
    const out = new Uint8Array(bytes);
    if (content === 'random') {
      const random = seed ? byteSource(seed) : (n: number) => crypto.getRandomValues(new Uint8Array(n));
      for (let at = 0; at < bytes; at += 65536) out.set(random(Math.min(65536, bytes - at)), at);
    } else if (content === 'text') {
      const line = new TextEncoder().encode(LOREM);
      for (let at = 0; at < bytes; at += line.length) out.set(line.subarray(0, Math.min(line.length, bytes - at)), at);
    }
    return {
      text: `${fileName}: ${describeSize(bytes)} of ${content === 'zeros' ? 'zero bytes' : content === 'random' ? 'random bytes' : 'repeated text'}`,
      data: { name: fileName, size: bytes, content },
      files: [{ name: fileName, type: content === 'text' ? 'text/plain' : 'application/octet-stream', bytes: out }],
    };
  },
};
