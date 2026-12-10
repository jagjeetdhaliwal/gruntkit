// QR Code reader for clean images (screenshots, generated codes): Model 2,
// versions 1-40, with Reed-Solomon error correction. It expects an undistorted
// code whose sides are parallel to the image edges; it does not correct
// perspective, so photos taken at an angle are out of scope.
import { ToolError, type Engine } from '../../registry.ts';
import { need } from '../../platform.ts';
import { IMAGE_ACCEPT, getPixels, load } from './util.ts';

type Level = 'L' | 'M' | 'Q' | 'H';

// Indexed [level][version]; index 0 is unused (ISO/IEC 18004 table 9).
const ECC_PER_BLOCK: Record<Level, readonly number[]> = {
  L: [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  M: [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  Q: [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  H: [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
};
const BLOCKS: Record<Level, readonly number[]> = {
  L: [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  M: [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  Q: [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  H: [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
};
// Level indicator in the format information: 01 = L, 00 = M, 11 = Q, 10 = H.
const LEVEL_OF_BITS: readonly Level[] = ['M', 'L', 'H', 'Q'];

const MASKS: ReadonlyArray<(x: number, y: number) => boolean> = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

// GF(2^8) with the QR polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d).
const EXP = new Uint8Array(510);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x; EXP[i + 255] = x; LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
const mul = (a: number, b: number): number => (a && b ? EXP[LOG[a]! + LOG[b]!]! : 0);
const inverse = (a: number): number => EXP[255 - LOG[a]!]!;
const evaluate = (poly: readonly number[], x: number): number => {
  // poly[i] is the coefficient of x^i.
  let y = 0;
  for (let i = poly.length - 1; i >= 0; i--) y = mul(y, x) ^ poly[i]!;
  return y;
};

/**
 * Correct a Reed-Solomon block in place (data then error-correction codewords,
 * generator roots alpha^0 .. alpha^(eccLength-1)). Returns the number of
 * codewords corrected, or -1 when there are more errors than can be fixed.
 */
export function rsCorrect(block: number[], eccLength: number): number {
  const syndromes = (): number[] => Array.from({ length: eccLength }, (_, i) => {
    let s = 0;
    for (const codeword of block) s = mul(s, EXP[i]!) ^ codeword;
    return s;
  });
  const synd = syndromes();
  if (synd.every((s) => s === 0)) return 0;

  // Berlekamp-Massey: the error locator polynomial sigma.
  let sigma = [1];
  let previous = [1];
  let length = 0;
  let shift = 1;
  let lastDiscrepancy = 1;
  for (let n = 0; n < eccLength; n++) {
    let discrepancy = synd[n]!;
    for (let i = 1; i <= length; i++) discrepancy ^= mul(sigma[i] ?? 0, synd[n - i]!);
    if (discrepancy === 0) { shift++; continue; }
    const factor = mul(discrepancy, inverse(lastDiscrepancy));
    const next = sigma.slice();
    for (let i = 0; i < previous.length; i++) next[i + shift] = (next[i + shift] ?? 0) ^ mul(factor, previous[i]!);
    for (let i = 0; i < next.length; i++) next[i] ??= 0;
    if (2 * length <= n) {
      previous = sigma;
      length = n + 1 - length;
      lastDiscrepancy = discrepancy;
      shift = 1;
    } else {
      shift++;
    }
    sigma = next;
  }
  if (length * 2 > eccLength) return -1;

  // Chien search: position p (power of x, counted from the last codeword) is in error when sigma(alpha^-p) = 0.
  const positions: number[] = [];
  for (let p = 0; p < block.length; p++) if (evaluate(sigma, EXP[(255 - p) % 255]!) === 0) positions.push(p);
  if (positions.length !== length) return -1;

  // Forney: magnitude = X * omega(1/X) / sigma'(1/X), with omega = S * sigma mod x^eccLength.
  const omega = Array.from({ length: eccLength }, (_, i) => {
    let sum = 0;
    for (let j = 0; j <= i && j < sigma.length; j++) sum ^= mul(sigma[j]!, synd[i - j]!);
    return sum;
  });
  const derivative = sigma.slice(1).map((coefficient, i) => (i % 2 === 0 ? coefficient : 0));
  for (const p of positions) {
    const xInverse = EXP[(255 - p) % 255]!;
    const denominator = evaluate(derivative, xInverse);
    if (denominator === 0) return -1;
    const magnitude = mul(EXP[p % 255]!, mul(evaluate(omega, xInverse), inverse(denominator)));
    block[block.length - 1 - p]! ^= magnitude;
  }
  return syndromes().every((s) => s === 0) ? positions.length : -1;
}

function alignmentPositions(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const positions = [6];
  for (let pos = version * 4 + 10, i = 0; i < count - 1; i++, pos -= step) positions.splice(1, 0, pos);
  return positions;
}

/** True for modules that belong to function patterns or format/version information. */
function functionModules(version: number): boolean[][] {
  const size = version * 4 + 17;
  const reserved = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const mark = (x: number, y: number, w: number, h: number) => {
    for (let yy = Math.max(0, y); yy < Math.min(size, y + h); yy++) for (let xx = Math.max(0, x); xx < Math.min(size, x + w); xx++) reserved[yy]![xx] = true;
  };
  mark(0, 0, 9, 9);            // top-left finder, separator and format information
  mark(size - 8, 0, 8, 9);     // top-right
  mark(0, size - 8, 9, 8);     // bottom-left (includes the dark module)
  mark(6, 0, 1, size);         // timing column
  mark(0, 6, size, 1);         // timing row
  const align = alignmentPositions(version);
  const last = align.length - 1;
  align.forEach((cy, i) => align.forEach((cx, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
    mark(cx - 2, cy - 2, 5, 5);
  }));
  if (version >= 7) { mark(size - 11, 0, 3, 6); mark(0, size - 11, 6, 3); }
  return reserved;
}

const FORMAT_CODES: readonly number[] = Array.from({ length: 32 }, (_, data) => {
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
});
const bitCount = (value: number): number => { let n = 0; for (let v = value; v; v &= v - 1) n++; return n; };

function readFormat(m: boolean[][]): { level: Level; mask: number } | undefined {
  const size = m.length;
  const at = (x: number, y: number) => (m[y]![x] ? 1 : 0);
  let first = 0;
  let second = 0;
  for (let i = 0; i <= 5; i++) first |= at(8, i) << i;
  first |= at(8, 7) << 6; first |= at(8, 8) << 7; first |= at(7, 8) << 8;
  for (let i = 9; i < 15; i++) first |= at(14 - i, 8) << i;
  for (let i = 0; i < 8; i++) second |= at(size - 1 - i, 8) << i;
  for (let i = 8; i < 15; i++) second |= at(8, size - 15 + i) << i;
  let best = -1;
  let bestDistance = 4; // the format code corrects up to 3 bit errors
  for (let data = 0; data < 32; data++) {
    const distance = Math.min(bitCount(FORMAT_CODES[data]! ^ first), bitCount(FORMAT_CODES[data]! ^ second));
    if (distance < bestDistance) { bestDistance = distance; best = data; }
  }
  return best === -1 ? undefined : { level: LEVEL_OF_BITS[best >> 3]!, mask: best & 7 };
}

const ALPHANUMERIC = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

/** Decode the data codewords of a symbol (after error correction) into bytes. */
export function parseSegments(codewords: readonly number[], version: number): Uint8Array {
  let position = 0;
  const total = codewords.length * 8;
  const read = (bits: number): number => {
    if (position + bits > total) throw new ToolError('The QR code data ends in the middle of a segment');
    let value = 0;
    for (let i = 0; i < bits; i++, position++) value = (value << 1) | ((codewords[position >>> 3]! >>> (7 - (position & 7))) & 1);
    return value;
  };
  const tier = version <= 9 ? 0 : version <= 26 ? 1 : 2;
  const out: number[] = [];
  const ascii = (text: string) => { for (const ch of text) out.push(ch.charCodeAt(0)); };
  while (total - position >= 4) {
    const mode = read(4);
    if (mode === 0) break; // terminator
    if (mode === 1) { // numeric
      let count = read([10, 12, 14][tier]!);
      while (count >= 3) { const v = read(10); if (v > 999) throw new ToolError('The QR code has an invalid numeric group'); ascii(String(v).padStart(3, '0')); count -= 3; }
      if (count === 2) { const v = read(7); if (v > 99) throw new ToolError('The QR code has an invalid numeric group'); ascii(String(v).padStart(2, '0')); }
      else if (count === 1) { const v = read(4); if (v > 9) throw new ToolError('The QR code has an invalid numeric group'); ascii(String(v)); }
    } else if (mode === 2) { // alphanumeric
      let count = read([9, 11, 13][tier]!);
      while (count >= 2) {
        const v = read(11);
        if (v >= 45 * 45) throw new ToolError('The QR code has an invalid alphanumeric pair');
        ascii(ALPHANUMERIC[Math.floor(v / 45)]! + ALPHANUMERIC[v % 45]!);
        count -= 2;
      }
      if (count === 1) { const v = read(6); if (v >= 45) throw new ToolError('The QR code has an invalid alphanumeric character'); ascii(ALPHANUMERIC[v]!); }
    } else if (mode === 4) { // byte
      const count = read([8, 16, 16][tier]!);
      for (let i = 0; i < count; i++) out.push(read(8));
    } else if (mode === 7) { // ECI designator: skipped; bytes are returned as they are
      const lead = read(8);
      if ((lead & 0x80) !== 0) read((lead & 0x40) === 0 ? 8 : 16);
    } else if (mode === 5 || mode === 9) { // FNC1 markers carry no text of their own
      if (mode === 9) read(8);
    } else {
      throw new ToolError(mode === 8 ? 'This QR code uses Kanji mode, which is not supported' : mode === 3 ? 'This QR code is part of a structured-append series, which is not supported' : 'The QR code uses an unknown segment mode');
    }
  }
  return Uint8Array.from(out);
}

export interface QrReading { bytes: Uint8Array; version: number; level: Level; mask: number; corrected: number }

/** Decode a module matrix (modules[y][x], true = dark) in its normal orientation. Returns undefined if it is not a readable symbol. */
export function decodeModules(modules: boolean[][]): QrReading | undefined {
  const size = modules.length;
  const version = (size - 17) / 4;
  if (!Number.isInteger(version) || version < 1 || version > 40) return undefined;
  const format = readFormat(modules);
  if (!format) return undefined;
  const { level, mask } = format;
  const reserved = functionModules(version);
  const flip = MASKS[mask]!;
  const bits: number[] = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (reserved[y]![x]) continue;
        bits.push(modules[y]![x] !== flip(x, y) ? 1 : 0);
      }
    }
  }
  const totalCodewords = bits.length >>> 3;
  const codewords: number[] = [];
  for (let i = 0; i < totalCodewords; i++) {
    let value = 0;
    for (let b = 0; b < 8; b++) value = (value << 1) | bits[i * 8 + b]!;
    codewords.push(value);
  }
  const blockCount = BLOCKS[level][version]!;
  const eccLength = ECC_PER_BLOCK[level][version]!;
  const shortBlocks = blockCount - (totalCodewords % blockCount);
  const shortData = Math.floor(totalCodewords / blockCount) - eccLength;
  const blocks: number[][] = Array.from({ length: blockCount }, () => []);
  let index = 0;
  for (let i = 0; i <= shortData; i++) {
    for (let b = 0; b < blockCount; b++) if (i < shortData || b >= shortBlocks) blocks[b]!.push(codewords[index++]!);
  }
  for (let i = 0; i < eccLength; i++) for (let b = 0; b < blockCount; b++) blocks[b]!.push(codewords[index++]!);
  let corrected = 0;
  const data: number[] = [];
  for (const block of blocks) {
    const fixed = rsCorrect(block, eccLength);
    if (fixed === -1) return undefined;
    corrected += fixed;
    data.push(...block.slice(0, block.length - eccLength));
  }
  return { bytes: parseSegments(data, version), version, level, mask, corrected };
}

interface Finder { x: number; y: number; module: number; hits: number }

/** Find finder patterns by their 1:1:3:1:1 dark-light-dark-light-dark profile, checked across and down. */
function findFinders(dark: Uint8Array, width: number, height: number): Finder[] {
  const ratioOk = (runs: readonly number[]): number => {
    const total = runs[0]! + runs[1]! + runs[2]! + runs[3]! + runs[4]!;
    if (total < 7) return 0;
    const unit = total / 7;
    const slack = unit / 2;
    const ok = Math.abs(runs[0]! - unit) <= slack && Math.abs(runs[1]! - unit) <= slack && Math.abs(runs[2]! - 3 * unit) <= 3 * slack
      && Math.abs(runs[3]! - unit) <= slack && Math.abs(runs[4]! - unit) <= slack;
    return ok ? unit : 0;
  };
  /** Walk outwards from a dark pixel along one axis; returns the centre and unit if the profile matches. */
  const cross = (x: number, y: number, dx: number, dy: number): { centre: number; unit: number } | undefined => {
    const limit = dx ? width : height;
    const isDark = (t: number) => dark[dx ? y * width + t : t * width + x] === 1;
    const start = dx ? x : y;
    if (!isDark(start)) return undefined;
    const runs = [0, 0, 0, 0, 0];
    let lo = start;
    while (lo >= 0 && isDark(lo)) { runs[2]!++; lo--; }
    let cursor = lo;
    while (cursor >= 0 && !isDark(cursor)) { runs[1]!++; cursor--; }
    while (cursor >= 0 && isDark(cursor)) { runs[0]!++; cursor--; }
    let hi = start + 1;
    while (hi < limit && isDark(hi)) { runs[2]!++; hi++; }
    cursor = hi;
    while (cursor < limit && !isDark(cursor)) { runs[3]!++; cursor++; }
    while (cursor < limit && isDark(cursor)) { runs[4]!++; cursor++; }
    if (!runs[0] || !runs[1] || !runs[3] || !runs[4]) return undefined;
    const unit = ratioOk(runs);
    return unit ? { centre: (lo + 1 + hi) / 2, unit } : undefined;
  };
  const found: Finder[] = [];
  for (let y = 0; y < height; y++) {
    const row = y * width;
    // Run-length encode the row, then test every window of five runs that starts dark.
    const starts: number[] = [0];
    for (let x = 1; x < width; x++) if (dark[row + x] !== dark[row + x - 1]) starts.push(x);
    starts.push(width);
    for (let i = dark[row] === 1 ? 0 : 1; i + 5 < starts.length; i += 2) {
      const runs = [0, 1, 2, 3, 4].map((k) => starts[i + k + 1]! - starts[i + k]!);
      if (!ratioOk(runs)) continue;
      const cx = Math.floor((starts[i + 2]! + starts[i + 3]!) / 2);
      const vertical = cross(cx, y, 0, 1);
      if (!vertical) continue;
      const horizontal = cross(cx, Math.min(height - 1, Math.floor(vertical.centre)), 1, 0);
      if (!horizontal) continue;
      const unit = (vertical.unit + horizontal.unit) / 2;
      const known = found.find((f) => Math.abs(f.x - horizontal.centre) <= f.module * 1.5 && Math.abs(f.y - vertical.centre) <= f.module * 1.5);
      if (known) {
        known.x = (known.x * known.hits + horizontal.centre) / (known.hits + 1);
        known.y = (known.y * known.hits + vertical.centre) / (known.hits + 1);
        known.module = (known.module * known.hits + unit) / (known.hits + 1);
        known.hits++;
      } else {
        found.push({ x: horizontal.centre, y: vertical.centre, module: unit, hits: 1 });
      }
    }
  }
  return found;
}

const rotate = (m: boolean[][]): boolean[][] => m.map((_, y) => m.map((__, x) => m[m.length - 1 - x]![y]!)); // 90 degrees clockwise
const transpose = (m: boolean[][]): boolean[][] => m.map((_, y) => m.map((__, x) => m[x]![y]!));

function scan(dark: Uint8Array, width: number, height: number): QrReading | undefined {
  const finders = findFinders(dark, width, height).sort((a, b) => b.hits - a.hits).slice(0, 12);
  // Triples that form an axis-aligned right angle with equal legs: a corner pattern, one level with it and one in line vertically.
  const triples: { corner: Finder; across: Finder; down: Finder; hits: number }[] = [];
  for (const corner of finders) {
    for (const across of finders) {
      if (across === corner || Math.abs(across.y - corner.y) > corner.module || Math.abs(across.x - corner.x) < corner.module * 10) continue;
      for (const down of finders) {
        if (down === corner || down === across || Math.abs(down.x - corner.x) > corner.module || Math.abs(down.y - corner.y) < corner.module * 10) continue;
        const legA = Math.abs(across.x - corner.x);
        const legB = Math.abs(down.y - corner.y);
        if (Math.abs(legA - legB) > Math.max(2 * corner.module, legA * 0.05)) continue;
        const units = [corner.module, across.module, down.module];
        if (Math.max(...units) > Math.min(...units) * 1.5) continue;
        triples.push({ corner, across, down, hits: corner.hits + across.hits + down.hits });
      }
    }
  }
  triples.sort((a, b) => b.hits - a.hits);
  for (const { corner, across, down } of triples.slice(0, 6)) {
    const unit = (corner.module + across.module + down.module) / 3;
    const x0 = Math.min(corner.x, across.x);
    const x1 = Math.max(corner.x, across.x);
    const y0 = Math.min(corner.y, down.y);
    const y1 = Math.max(corner.y, down.y);
    const estimate = Math.round(((x1 - x0 + (y1 - y0)) / 2 / unit + 7 - 17) / 4);
    // The estimate can be one version off when the modules are only a pixel or two wide.
    for (const version of [estimate, estimate - 1, estimate + 1]) {
      if (version < 1 || version > 40) continue;
      const size = version * 4 + 17;
      const pitchX = (x1 - x0) / (size - 7);
      const pitchY = (y1 - y0) / (size - 7);
      let grid: boolean[][] = [];
      for (let j = 0; j < size; j++) {
        const py = Math.min(height - 1, Math.max(0, Math.floor(y0 + (j - 3) * pitchY)));
        const row: boolean[] = [];
        for (let i = 0; i < size; i++) {
          const px = Math.min(width - 1, Math.max(0, Math.floor(x0 + (i - 3) * pitchX)));
          row.push(dark[py * width + px] === 1);
        }
        grid.push(row);
      }
      // Turn the grid so the corner pattern is top-left, then try it as drawn and mirrored.
      const cornerRight = corner.x > across.x;
      const cornerBottom = corner.y > down.y;
      const turns = !cornerRight && !cornerBottom ? 0 : cornerRight && !cornerBottom ? 3 : cornerRight && cornerBottom ? 2 : 1;
      for (let t = 0; t < turns; t++) grid = rotate(grid);
      const reading = decodeModules(grid) ?? decodeModules(transpose(grid));
      if (reading) return reading;
    }
  }
  return undefined;
}

export const qrScan: Engine = {
  id: 'compose-qr-scan',
  params: {
    input: { type: 'file', accept: IMAGE_ACCEPT, description: 'Image containing one QR code, such as a screenshot or a generated code.', required: true },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const source = await load(graphics, args.input);
    const { data } = getPixels(source);
    const { width, height } = source;
    // Brightness over white, then Otsu's threshold to separate dark from light.
    const grey = new Uint8Array(width * height);
    const counts = new Array<number>(256).fill(0);
    for (let p = 0; p < grey.length; p++) {
      const at = p * 4;
      const alpha = data[at + 3]! / 255;
      const value = Math.round((0.2126 * data[at]! + 0.7152 * data[at + 1]! + 0.0722 * data[at + 2]!) * alpha + 255 * (1 - alpha));
      grey[p] = value;
      counts[value]!++;
    }
    let sumAll = 0;
    for (let v = 0; v < 256; v++) sumAll += v * counts[v]!;
    let below = 0, sumBelow = 0, bestVariance = -1, threshold = 128;
    for (let v = 0; v < 256; v++) {
      below += counts[v]!;
      sumBelow += v * counts[v]!;
      const above = grey.length - below;
      if (below === 0 || above === 0) continue;
      const variance = below * above * (sumBelow / below - (sumAll - sumBelow) / above) ** 2;
      if (variance > bestVariance) { bestVariance = variance; threshold = v; }
    }
    const dark = new Uint8Array(grey.length);
    for (let p = 0; p < grey.length; p++) dark[p] = grey[p]! <= threshold ? 1 : 0;
    let reading = scan(dark, width, height);
    let inverted = false;
    if (!reading) {
      for (let p = 0; p < dark.length; p++) dark[p] = 1 - dark[p]!;
      reading = scan(dark, width, height);
      inverted = reading !== undefined;
    }
    if (!reading) {
      throw new ToolError('No readable QR code found. The code must be sharp, undistorted, complete and upright or turned by a multiple of 90 degrees (a screenshot or generated image, not a photo taken at an angle); crop closer if the image is busy.');
    }
    let text: string;
    let encoding = 'utf-8';
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(reading.bytes);
    } catch {
      text = Array.from(reading.bytes, (byte) => String.fromCharCode(byte)).join('');
      encoding = 'iso-8859-1';
    }
    return {
      text,
      data: {
        text, encoding, byteLength: reading.bytes.length,
        version: reading.version, modules: reading.version * 4 + 17, errorCorrection: reading.level, mask: reading.mask,
        correctedCodewords: reading.corrected, inverted,
      },
    };
  },
};
