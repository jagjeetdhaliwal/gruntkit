// A bzip2 decoder, written from the format as the reference bzip2 1.0 program writes it: Huffman
// coded move-to-front symbols with zero runs, the Burrows-Wheeler transform undone, then the
// initial run-length coding undone. Every block's CRC and each stream's combined CRC are checked.
// Concatenated streams (as pbzip2 and lbzip2 write) are joined, as bzip2 -d does.
import { ToolError } from '../../registry.ts';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i << 24;
    for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1;
    table[i] = c >>> 0;
  }
  return table;
})();

class Bits {
  private at = 0;
  private buffer = 0;
  private count = 0;
  private readonly bytes: Uint8Array;
  private readonly name: string;
  constructor(bytes: Uint8Array, name: string) {
    this.bytes = bytes;
    this.name = name;
  }
  read(n: number): number {
    let value = 0;
    while (n > 0) {
      if (this.count === 0) {
        if (this.at >= this.bytes.length) throw new ToolError(`${this.name} is truncated: the bzip2 data ends in the middle of a block`);
        this.buffer = this.bytes[this.at++]!;
        this.count = 8;
      }
      const take = Math.min(n, this.count);
      value = value * (1 << take) + ((this.buffer >>> (this.count - take)) & ((1 << take) - 1));
      this.count -= take;
      n -= take;
    }
    return value;
  }
  bit(): number { return this.read(1); }
  /** Skip to the next whole byte; true when bytes remain after it. */
  align(): boolean { this.count = 0; return this.at < this.bytes.length; }
  get offset(): number { return this.at; }
}

/** Canonical Huffman tables for one coding group, read back in the order bzip2 assigns codes. */
function table(lengths: Uint8Array, size: number) {
  const count = new Uint16Array(22);
  for (let i = 0; i < size; i++) count[lengths[i]!]!++;
  const first = new Int32Array(22);
  const offset = new Uint16Array(22);
  const sorted = new Uint16Array(size);
  let code = 0, index = 0;
  for (let len = 1; len <= 20; len++) {
    first[len] = code;
    offset[len] = index;
    for (let s = 0; s < size; s++) if (lengths[s] === len) sorted[index++] = s;
    code = (code + count[len]!) << 1;
  }
  return { count, first, offset, sorted };
}

const MAGIC_BLOCK = 0x314159265359;
const MAGIC_END = 0x177245385090;

/** The bytes a .bz2 file holds. Throws ToolError for data that is not bzip2, damaged or truncated. */
export function bunzip2(input: Uint8Array, name: string, limit = 2 * 1024 ** 3): Uint8Array {
  if (input.length < 4 || input[0] !== 0x42 || input[1] !== 0x5a || input[2] !== 0x68) throw new ToolError(`${name} is not bzip2 data (it should start with "BZh")`);
  const bits = new Bits(input, name);
  let out = new Uint8Array(Math.min(limit, Math.max(1024, input.length * 4)));
  let size = 0;
  const grow = (need: number) => {
    if (need <= out.length) return;
    if (need > limit) throw new ToolError(`${name} unpacks to more than ${Math.round(limit / 1024 ** 2)} MiB, which is more than this tool can hold`);
    const next = new Uint8Array(Math.min(limit, Math.max(need, out.length * 2)));
    next.set(out.subarray(0, size));
    out = next;
  };
  let tt = new Uint32Array(0);
  for (;;) {
    // Stream header: "BZh" and the block size in hundreds of kilobytes.
    if (bits.read(24) !== 0x425a68) throw new ToolError(`${name} has data after its bzip2 stream that is not another bzip2 stream`);
    const level = bits.read(8) - 0x30;
    if (level < 1 || level > 9) throw new ToolError(`${name} has a bad bzip2 header (block size "${String.fromCharCode(level + 0x30)}")`);
    const blockMax = level * 100000;
    if (tt.length < blockMax) tt = new Uint32Array(blockMax);
    let streamCrc = 0;
    for (;;) {
      const magic = bits.read(48);
      const storedCrc = bits.read(32) >>> 0;
      if (magic === MAGIC_END) {
        if (storedCrc !== streamCrc >>> 0) throw new ToolError(`${name} is damaged: the bzip2 stream checksum does not match`);
        break;
      }
      if (magic !== MAGIC_BLOCK) throw new ToolError(`${name} is damaged: a bzip2 block does not start where it should`);
      if (bits.bit()) throw new ToolError(`${name} uses bzip2's old randomised blocks (bzip2 0.9.0 and earlier), which are not supported`);
      const origin = bits.read(24);
      // Which byte values occur: a 16-bit map of 16-value ranges, then a 16-bit map for each range used.
      const used: number[] = [];
      const ranges = bits.read(16);
      for (let r = 0; r < 16; r++) {
        if (!(ranges & (0x8000 >> r))) continue;
        const values = bits.read(16);
        for (let v = 0; v < 16; v++) if (values & (0x8000 >> v)) used.push(r * 16 + v);
      }
      if (used.length === 0) throw new ToolError(`${name} is damaged: a bzip2 block uses no byte values`);
      const alphabet = used.length + 2;
      const groups = bits.read(3);
      if (groups < 2 || groups > 6) throw new ToolError(`${name} is damaged: bad number of bzip2 Huffman tables`);
      const selectorCount = bits.read(15);
      if (selectorCount < 1) throw new ToolError(`${name} is damaged: a bzip2 block has no selectors`);
      const order = Array.from({ length: groups }, (_, i) => i);
      const selectors = new Uint8Array(selectorCount);
      for (let i = 0; i < selectorCount; i++) {
        let j = 0;
        while (bits.bit()) if (++j >= groups) throw new ToolError(`${name} is damaged: bad bzip2 selector`);
        const value = order[j]!;
        order.splice(j, 1);
        order.unshift(value);
        selectors[i] = value;
      }
      const tables = [];
      for (let g = 0; g < groups; g++) {
        const lengths = new Uint8Array(alphabet);
        let length = bits.read(5);
        for (let s = 0; s < alphabet; s++) {
          for (;;) {
            if (length < 1 || length > 20) throw new ToolError(`${name} is damaged: bad bzip2 code length`);
            if (!bits.bit()) break;
            length += bits.bit() ? -1 : 1;
          }
          lengths[s] = length;
        }
        tables.push(table(lengths, alphabet));
      }
      // Symbols: runs of the front byte (RUNA, RUNB as bijective base 2), move-to-front positions, end of block.
      const mtf = Uint8Array.from(used);
      const counts = new Uint32Array(256);
      const end = alphabet - 1;
      let n = 0, run = 0, runBit = 1, group = 0, left = 0;
      let current = tables[0]!;
      for (;;) {
        if (left === 0) {
          if (group >= selectorCount) throw new ToolError(`${name} is damaged: a bzip2 block runs past its selectors`);
          current = tables[selectors[group++]!]!;
          left = 50;
        }
        left--;
        let code = 0, symbol = -1;
        for (let len = 1; len <= 20; len++) {
          code = (code << 1) | bits.bit();
          const k = code - current.first[len]!;
          if (k >= 0 && k < current.count[len]!) { symbol = current.sorted[current.offset[len]! + k]!; break; }
        }
        if (symbol < 0) throw new ToolError(`${name} is damaged: bad bzip2 Huffman code`);
        if (symbol <= 1) {
          run += runBit << symbol;
          runBit <<= 1;
          if (run > blockMax) throw new ToolError(`${name} is damaged: a bzip2 block is longer than its header allows`);
          continue;
        }
        if (run > 0) {
          if (n + run > blockMax) throw new ToolError(`${name} is damaged: a bzip2 block is longer than its header allows`);
          const value = mtf[0]!;
          counts[value]! += run;
          tt.fill(value, n, n + run);
          n += run;
          run = 0;
          runBit = 1;
        }
        if (symbol === end) break;
        if (n >= blockMax) throw new ToolError(`${name} is damaged: a bzip2 block is longer than its header allows`);
        const index = symbol - 1;
        const value = mtf[index]!;
        mtf.copyWithin(1, 0, index);
        mtf[0] = value;
        counts[value]!++;
        tt[n++] = value;
      }
      if (origin >= n) throw new ToolError(`${name} is damaged: bad bzip2 block origin`);
      // Undo the Burrows-Wheeler transform: link each position to the next, keeping the byte in the low 8 bits.
      const start = new Uint32Array(256);
      for (let i = 0, sum = 0; i < 256; i++) { start[i] = sum; sum += counts[i]!; }
      for (let i = 0; i < n; i++) {
        const value = tt[i]! & 0xff;
        const j = start[value]!++;
        tt[j] = (tt[j]! | (i << 8)) >>> 0;
      }
      // Walk the links and undo the first run-length coding (four equal bytes, then a count of more).
      let crc = 0xffffffff;
      let position = tt[origin]! >>> 8;
      let last = -1, same = 0;
      // The output limit is checked here, as bytes are produced, so a small file that unpacks to
      // gigabytes is refused after `limit` bytes. Kept inline: this loop is the hot path.
      for (let i = 0; i < n; i++) {
        const link = tt[position]!;
        const value = link & 0xff;
        position = link >>> 8;
        if (same === 4) {
          if (size + value > out.length) grow(size + value);
          out.fill(last, size, size + value);
          size += value;
          for (let k = 0; k < value; k++) crc = (crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ last) & 0xff]!;
          same = 0;
          last = -1;
          continue;
        }
        if (value === last) same++;
        else { last = value; same = 1; }
        if (size >= out.length) grow(size + 1);
        out[size++] = value;
        crc = (crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ value) & 0xff]!;
      }
      crc >>>= 0;
      crc = ~crc >>> 0;
      if (crc !== storedCrc) throw new ToolError(`${name} is damaged: a bzip2 block's checksum does not match`);
      streamCrc = (((streamCrc << 1) | (streamCrc >>> 31)) ^ crc) >>> 0;
    }
    if (!bits.align()) break;
    // Another stream follows only if it starts with "BZh"; trailing zero padding is ignored, as bzip2 -d does.
    const rest = input.subarray(bits.offset);
    if (!(rest[0] === 0x42 && rest[1] === 0x5a && rest[2] === 0x68)) {
      if (rest.every((b) => b === 0)) break;
      throw new ToolError(`${name} has data after its bzip2 stream that is not another bzip2 stream`);
    }
  }
  return out.slice(0, size);
}
