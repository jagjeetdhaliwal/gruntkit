import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { md5 } from '../developer/crypto.ts';
import { buffer, crc32, toHex } from './util.ts';

const ALGORITHMS = ['MD5', 'SHA-1', 'SHA-256', 'SHA-384', 'SHA-512', 'CRC-32'] as const;
const HEX_LENGTH: Record<string, number> = { 'MD5': 32, 'SHA-1': 40, 'SHA-256': 64, 'SHA-384': 96, 'SHA-512': 128, 'CRC-32': 8 };

async function digest(algorithm: string, bytes: Uint8Array): Promise<string> {
  if (algorithm === 'MD5') return toHex(md5(bytes));
  if (algorithm === 'CRC-32') return crc32(bytes).toString(16).padStart(8, '0');
  return toHex(new Uint8Array(await crypto.subtle.digest(algorithm, buffer(bytes))));
}

/**
 * The checksum in what was pasted: bare hex, or a line copied from a checksum file, either the
 * "<hex>  <name>" of sha256sum (SHA256SUMS) or the "SHA256 (<name>) = <hex>" of BSD tools. With several
 * lines, the one naming a file being checked is used.
 */
function readExpected(text: string, names: string[]): { hex: string; line?: string } {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 1 && /^[0-9a-f]+$/i.test(lines[0]!)) return { hex: lines[0]!.toLowerCase() };
  const parsed = lines.flatMap((line) => {
    const gnu = /^\\?([0-9a-f]{8,})\s+[*]?(.+)$/i.exec(line);
    const bsd = /^[\w-]+\s*\((.+)\)\s*=\s*([0-9a-f]{8,})$/i.exec(line);
    return gnu ? [{ hex: gnu[1]!, name: gnu[2]!.trim() }] : bsd ? [{ hex: bsd[2]!, name: bsd[1]!.trim() }] : [];
  });
  const base = (name: string) => name.replace(/^.*[/\\]/, '');
  const chosen = parsed.find((entry) => names.includes(base(entry.name))) ?? parsed[0];
  return chosen ? { hex: chosen.hex.toLowerCase(), line: base(chosen.name) } : { hex: text.trim().toLowerCase() };
}

const BY_LENGTH: Record<number, string> = Object.fromEntries(Object.entries(HEX_LENGTH).map(([name, length]) => [length, name]));

export const fileHash: Engine = {
  id: 'file-hash',
  params: {
    inputs: { type: 'file', multiple: true, description: 'One or more files to hash.', required: true },
    algorithm: { type: 'enum', values: [...ALGORITHMS, 'all'], description: 'Hash algorithm, or all of them. MD5, SHA-1 and CRC-32 detect accidental corruption only; they do not resist tampering.', default: 'SHA-256' },
    expected: { type: 'string', description: 'Optional checksum to verify against (hex, any letter case), or a line copied from a checksum file such as SHA256SUMS; each file is then reported as OK or MISMATCH. With algorithm left at SHA-256, a checksum of another length picks its own (32 hex digits MD5, 40 SHA-1, 96 SHA-384, 128 SHA-512, 8 CRC-32). Not usable with algorithm "all".', default: '' },
  },
  async run({ inputs, algorithm: chosen, expected }) {
    const files = inputs as FileData[];
    const read = readExpected(String(expected), files.map((file) => file.name));
    const wanted = read.hex;
    let algorithm = chosen as string;
    const notes: string[] = [];
    if (read.line !== undefined) notes.push(`Read the checksum from the pasted line for ${read.line}.`);
    if (wanted !== '') {
      if (algorithm === 'all') throw new ToolError('Choose one algorithm to verify an expected checksum');
      const guess = /^[0-9a-f]+$/.test(wanted) ? BY_LENGTH[wanted.length] : undefined;
      // Left at its default, the algorithm follows the checksum's length: 32 hex digits are an MD5, 40 a SHA-1, 128 a SHA-512.
      if (algorithm === 'SHA-256' && guess !== undefined && guess !== algorithm) {
        algorithm = guess;
        notes.push(`The expected checksum has ${wanted.length} hex digits, the length of ${guess}, so it was checked with ${guess}.`);
      }
      if (!/^[0-9a-f]+$/.test(wanted) || wanted.length !== HEX_LENGTH[algorithm]) {
        throw new ToolError(`expected must be the ${HEX_LENGTH[algorithm]} hex digits of ${algorithm === 'MD5' ? 'an' : 'a'} ${algorithm} checksum (got ${wanted.length} characters)${guess ? `; ${wanted.length} hex digits looks like ${guess}: choose ${guess} under algorithm` : ''}`);
      }
    }
    const algorithms = algorithm === 'all' ? [...ALGORITHMS] : [algorithm as string];
    const results: Record<string, unknown>[] = [];
    const lines: string[] = [];
    for (const file of files) {
      const hashes: Record<string, string> = {};
      for (const name of algorithms) hashes[name] = await digest(name, file.bytes);
      const result: Record<string, unknown> = { name: file.name, size: file.bytes.length, hashes };
      if (algorithm === 'all') {
        lines.push(`${file.name} (${file.bytes.length} bytes)`, ...algorithms.map((name) => `  ${`${name}:`.padEnd(9)}${hashes[name]}`));
      } else {
        // The `<checksum>  <name>` layout of sha256sum and md5sum.
        const hex = hashes[algorithm]!;
        result.hex = hex;
        if (wanted !== '') result.matches = hex === wanted;
        lines.push(`${hex}  ${file.name}${wanted === '' ? '' : hex === wanted ? '  OK' : '  MISMATCH'}`);
        // Put the expected value under the computed one, so the difference shows without comparing by eye.
        if (wanted !== '' && hex !== wanted) lines.push(`${wanted}  expected`);
      }
      results.push(result);
    }
    const data: Record<string, unknown> = { algorithm, files: results };
    if (wanted !== '') data.allMatch = results.every((result) => result.matches === true);
    const failed = results.filter((result) => result.matches === false).length;
    if (failed > 0) notes.unshift(`MISMATCH: ${files.length === 1 ? 'the file does' : `${failed} of ${files.length} files do`} NOT match the expected ${algorithm} checksum; the file may be damaged, incomplete or not the one published.`);
    return { text: lines.join('\n'), data, ...(notes.length ? { note: notes.join(' ') } : {}) };
  },
};
