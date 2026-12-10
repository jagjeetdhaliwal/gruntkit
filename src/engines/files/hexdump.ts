import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { wholeNumber } from './util.ts';

const MAX_LENGTH = 65536;

/** One line per `columns` bytes, laid out as `xxd` does: 8-digit hex offset, bytes in groups of two, then printable ASCII. */
export function hexDump(bytes: Uint8Array, start: number, columns: number): string {
  const hexWidth = columns * 2 + Math.ceil(columns / 2) - 1;
  const lines: string[] = [];
  for (let at = 0; at < bytes.length; at += columns) {
    const row = bytes.subarray(at, at + columns);
    let hex = '';
    let ascii = '';
    row.forEach((byte, i) => {
      if (i > 0 && i % 2 === 0) hex += ' ';
      hex += byte.toString(16).padStart(2, '0');
      ascii += byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : '.';
    });
    lines.push(`${(start + at).toString(16).padStart(8, '0')}: ${hex.padEnd(hexWidth)}  ${ascii}`);
  }
  return lines.join('\n');
}

export const hexDumpEngine: Engine = {
  id: 'hex-dump',
  params: {
    input: { type: 'file', description: 'The file to dump.', required: true },
    offset: { type: 'number', description: 'Byte offset to start at; a negative value counts back from the end of the file.', default: 0 },
    length: { type: 'number', description: `How many bytes to show (1-${MAX_LENGTH}); fewer are shown if the file ends first.`, default: 256 },
    columns: { type: 'number', description: 'Bytes per line (1-64).', default: 16 },
  },
  run({ input, offset, length, columns }) {
    const { bytes, name } = input as FileData;
    wholeNumber(length, 'length', 1, MAX_LENGTH);
    wholeNumber(columns, 'columns', 1, 64);
    if (!Number.isInteger(offset)) throw new ToolError('offset must be a whole number');
    const start = offset < 0 ? bytes.length + offset : offset;
    if (start < 0 || start > bytes.length) throw new ToolError(`offset ${offset} is outside the file, which is ${bytes.length} bytes long`);
    const slice = bytes.subarray(start, start + length);
    const data = { name, fileSize: bytes.length, offset: start, length: slice.length, hex: Array.from(slice, (byte) => byte.toString(16).padStart(2, '0')).join('') };
    return { text: slice.length === 0 ? `(no bytes at offset ${start}; the file is ${bytes.length} bytes long)` : hexDump(slice, start, columns), data };
  },
};
