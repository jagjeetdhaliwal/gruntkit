// Compressed RTF ([MS-OXRTFCP]): how Outlook stores the RTF body of a message (PidTagRtfCompressed,
// property 0x1009). A 16-byte header, then LZ77-style runs against a 4096-byte circular dictionary
// that starts out holding a fixed string of common RTF words.
import { ToolError } from '../../registry.ts';

/** COMPTYPE values: "LZFu" (compressed) and "MELA" (stored as is), read as little-endian DWORDs. */
const COMPRESSED = 0x75465a4c;
const UNCOMPRESSED = 0x414c454d;
const HEADER = 16;
const SIZE = 4096;

/** The dictionary's starting contents (section 2.1.2.1), 207 bytes. */
const INITIAL = '{\\rtf1\\ansi\\mac\\deff0\\deftab720{\\fonttbl;}{\\f0\\fnil \\froman \\fswiss \\fmodern \\fscript \\fdecor MS Sans SerifSymbolArialTimes New RomanCourier'
  + '{\\colortbl\\red0\\green0\\blue0\r\n\\par \\pard\\plain\\f0\\fs20\\b\\i\\u\\tab\\tx';

function freshDictionary(): Uint8Array {
  const dictionary = new Uint8Array(SIZE);
  for (let i = 0; i < INITIAL.length; i++) dictionary[i] = INITIAL.charCodeAt(i);
  return dictionary;
}

let table: Uint32Array | undefined;

/**
 * The CRC of section 2.1.3.2: the usual reflected CRC-32 table (polynomial 0xEDB88320), but started
 * at zero and with no final inversion, so it differs from the CRC-32 of ZIP and PNG.
 */
export function rtfCrc(bytes: Uint8Array, start = 0): number {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let crc = start >>> 0;
  for (let i = 0; i < bytes.length; i++) crc = (table[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8)) >>> 0;
  return crc;
}

export interface CompressedRtfInfo {
  /** "LZFu" or "MELA". */
  type: 'LZFu' | 'MELA';
  compSize: number;
  rawSize: number;
  crc: number;
}

/** Whether the bytes start with a compressed-RTF header (either COMPTYPE). */
export function isCompressedRtf(bytes: Uint8Array): boolean {
  if (bytes.length < HEADER) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = view.getUint32(8, true);
  return type === COMPRESSED || type === UNCOMPRESSED;
}

/** Read the header and decompress. Throws a ToolError naming what is wrong for a bad type, a short input or a CRC mismatch. */
export function decompressRtf(bytes: Uint8Array): { rtf: Uint8Array; info: CompressedRtfInfo } {
  if (bytes.length < HEADER) throw new ToolError(`The compressed RTF is ${bytes.length} bytes, shorter than its 16-byte header`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const compSize = view.getUint32(0, true);
  const rawSize = view.getUint32(4, true);
  const type = view.getUint32(8, true);
  const crc = view.getUint32(12, true);
  if (type !== COMPRESSED && type !== UNCOMPRESSED) {
    throw new ToolError(`Not compressed RTF: the type field is 0x${type.toString(16).padStart(8, '0')}, not "LZFu" (compressed) or "MELA" (uncompressed)`);
  }
  if (compSize < 12) throw new ToolError(`The compressed RTF header gives a size of ${compSize}, less than the 12 header bytes it counts`);
  const end = compSize + 4;
  if (end > bytes.length) throw new ToolError(`The compressed RTF is truncated: its header gives ${end} bytes but there are ${bytes.length}`);
  const info: CompressedRtfInfo = { type: type === COMPRESSED ? 'LZFu' : 'MELA', compSize, rawSize, crc };
  const contents = bytes.subarray(HEADER, end);

  if (type === UNCOMPRESSED) {
    // Section 2.2.3.1: copy the contents as they are; the CRC is not checked.
    return { rtf: contents.slice(0, Math.min(rawSize, contents.length)), info };
  }

  // Section 2.2.3: the CRC covers every byte of CONTENTS, padding after the end marker included.
  const computed = rtfCrc(contents);
  if (computed !== crc) {
    throw new ToolError(`The compressed RTF is corrupt: its CRC is 0x${crc.toString(16).padStart(8, '0')} but the data gives 0x${computed.toString(16).padStart(8, '0')}`);
  }

  const dictionary = freshDictionary();
  let write = INITIAL.length;
  // Each 2-byte reference yields at most 17 bytes, so this bound is never too small for valid input.
  const out = new Uint8Array(Math.max(rawSize, 0) <= contents.length * 9 ? rawSize : contents.length * 9);
  let length = 0;
  let at = 0;
  const put = (byte: number) => {
    if (length < out.length) out[length] = byte;
    length++;
    dictionary[write] = byte;
    write = (write + 1) % SIZE;
  };
  for (;;) {
    if (at >= contents.length) throw new ToolError('The compressed RTF is truncated: the data ends before its end marker');
    const control = contents[at++]!;
    for (let bit = 0; bit < 8; bit++) {
      if ((control & (1 << bit)) === 0) {
        if (at >= contents.length) throw new ToolError('The compressed RTF is truncated: the data ends before its end marker');
        put(contents[at++]!);
        continue;
      }
      if (at + 1 >= contents.length) throw new ToolError('The compressed RTF is truncated: the data ends inside a dictionary reference');
      const reference = (contents[at]! << 8) | contents[at + 1]!;
      at += 2;
      let read = reference >> 4;
      if (read === write) {
        if (length < rawSize) throw new ToolError(`The compressed RTF is truncated: it holds ${length} bytes but its header gives ${rawSize}`);
        return { rtf: out.slice(0, Math.min(length, rawSize)), info };
      }
      const count = (reference & 0x0f) + 2;
      for (let i = 0; i < count; i++) {
        put(dictionary[read]!);
        read = (read + 1) % SIZE;
      }
    }
  }
}

/**
 * Compress following section 2.3.3.2 and its FindLongestMatch procedure (a greedy longest match,
 * the earliest offset winning a tie). `type: 'MELA'` stores the bytes uncompressed instead.
 */
export function compressRtf(input: Uint8Array, type: 'LZFu' | 'MELA' = 'LZFu'): Uint8Array {
  const header = (contents: Uint8Array, crc: number, comptype: number) => {
    const out = new Uint8Array(HEADER + contents.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, contents.length + 12, true);
    view.setUint32(4, input.length, true);
    view.setUint32(8, comptype, true);
    view.setUint32(12, crc, true);
    out.set(contents, HEADER);
    return out;
  };
  if (type === 'MELA') return header(input, 0, UNCOMPRESSED);

  const dictionary = freshDictionary();
  let write = INITIAL.length;
  let filled = INITIAL.length;
  const add = (byte: number) => {
    dictionary[write] = byte;
    if (filled < SIZE) filled++;
    write = (write + 1) % SIZE;
  };
  const chunks: number[] = [];
  let cursor = 0;

  /** Longest match at the cursor; bytes matched are added to the dictionary as they are found, so a match can run on past the write offset. */
  const longest = (): { offset: number; length: number } => {
    const final = write % SIZE;
    let offset = filled < SIZE ? 0 : (write + 1) % SIZE;
    let best = 0;
    let bestOffset = 0;
    const max = Math.min(17, input.length - cursor);
    do {
      let length = 0;
      let d = offset;
      while (length < max && dictionary[d] === input[cursor + length]) {
        length++;
        if (length > best) add(input[cursor + length - 1]!);
        d = (d + 1) % SIZE;
      }
      if (length > best) { best = length; bestOffset = offset; }
      offset = (offset + 1) % SIZE;
    } while (offset !== final && best < 17);
    if (best === 0) add(input[cursor]!);
    return { offset: bestOffset, length: best };
  };

  let control = 0;
  let bit = 1;
  let tokens: number[] = [];
  const endRun = () => { chunks.push(control, ...tokens); control = 0; bit = 1; tokens = []; };
  while (cursor < input.length) {
    const match = longest();
    if (match.length <= 1) {
      tokens.push(input[cursor]!);
      cursor++;
    } else {
      const reference = (match.offset << 4) | (match.length - 2);
      tokens.push(reference >> 8, reference & 0xff);
      control |= bit;
      cursor += match.length;
    }
    if (bit === 0x80) endRun();
    else bit <<= 1;
  }
  const marker = write << 4;
  tokens.push(marker >> 8, marker & 0xff);
  control |= bit;
  endRun();
  const contents = Uint8Array.from(chunks);
  return header(contents, rtfCrc(contents), COMPRESSED);
}
