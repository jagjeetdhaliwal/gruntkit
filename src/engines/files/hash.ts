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

export const fileHash: Engine = {
  id: 'file-hash',
  params: {
    inputs: { type: 'file', multiple: true, description: 'One or more files to hash.', required: true },
    algorithm: { type: 'enum', values: [...ALGORITHMS, 'all'], description: 'Hash algorithm, or all of them. MD5, SHA-1 and CRC-32 detect accidental corruption only; they do not resist tampering.', default: 'SHA-256' },
    expected: { type: 'string', description: 'Optional checksum to verify against (hex, any letter case); each file is then reported as OK or MISMATCH. Not usable with algorithm "all".', default: '' },
  },
  async run({ inputs, algorithm, expected }) {
    const files = inputs as FileData[];
    const wanted = String(expected).trim().toLowerCase();
    if (wanted !== '') {
      if (algorithm === 'all') throw new ToolError('Choose one algorithm to verify an expected checksum');
      if (!/^[0-9a-f]+$/.test(wanted) || wanted.length !== HEX_LENGTH[algorithm]) throw new ToolError(`expected must be the ${HEX_LENGTH[algorithm]} hex digits of a ${algorithm} checksum (got ${wanted.length} characters)`);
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
    const note = failed === 0 ? undefined
      : `MISMATCH: ${files.length === 1 ? 'the file does' : `${failed} of ${files.length} files do`} NOT match the expected ${algorithm} checksum; the file may be damaged, incomplete or not the one published.`;
    return { text: lines.join('\n'), data, ...(note ? { note } : {}) };
  },
};
