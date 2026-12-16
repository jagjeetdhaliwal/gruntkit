import { ToolError, type Engine, type Param, type ToolResult } from '../../registry.ts';
import { readNumber } from '../convert/numbers.ts';
import { encodeComponent } from '../uri.ts';
import { relativeLuminance } from './color.ts';
import { inRange, parseColor, toHex } from './util.ts';

// QR Code Model 2 (ISO/IEC 18004), byte mode, versions 1-40.

export const ECC_LEVELS = ['L', 'M', 'Q', 'H'] as const;
/** Each level by the share of the code that can be damaged and still scan. */
export const ECC_LABELS = { L: 'L (recovers 7%)', M: 'M (recovers 15%)', Q: 'Q (recovers 25%)', H: 'H (recovers 30%)' } as const;
export type EccLevel = (typeof ECC_LEVELS)[number];

// Indexed [level][version]; index 0 is unused.
const ECC_CODEWORDS_PER_BLOCK: Record<EccLevel, readonly number[]> = {
  L: [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  M: [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  Q: [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  H: [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
};
const ECC_BLOCKS: Record<EccLevel, readonly number[]> = {
  L: [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  M: [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  Q: [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  H: [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
};
// The two-bit level indicator stored in the format information.
const FORMAT_BITS: Record<EccLevel, number> = { L: 1, M: 0, Q: 3, H: 2 };

/** Modules left for data and error correction once every function pattern is placed. */
function rawDataModules(version: number): number {
  let result = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const align = Math.floor(version / 7) + 2;
    result -= (25 * align - 10) * align - 55;
    if (version >= 7) result -= 36;
  }
  return result;
}

const dataCodewords = (version: number, level: EccLevel): number =>
  Math.floor(rawDataModules(version) / 8) - ECC_CODEWORDS_PER_BLOCK[level][version]! * ECC_BLOCKS[level][version]!;

/** How many bytes of payload fit in a version at a level, in byte mode. */
export const byteCapacity = (version: number, level: EccLevel): number =>
  Math.floor((dataCodewords(version, level) * 8 - 4 - (version < 10 ? 8 : 16)) / 8);

function alignmentPositions(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const positions = [6];
  for (let pos = version * 4 + 10, i = 0; i < count - 1; i++, pos -= step) positions.splice(1, 0, pos);
  return positions;
}

// GF(2^8) with the QR polynomial x^8 + x^4 + x^3 + x^2 + 1.
function gfMultiply(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

/** Coefficients of the Reed-Solomon generator polynomial, highest power first, without the leading 1. */
function rsGenerator(degree: number): number[] {
  const result = new Array<number>(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMultiply(result[j]!, root);
      if (j + 1 < degree) result[j] = result[j]! ^ result[j + 1]!;
    }
    root = gfMultiply(root, 2);
  }
  return result;
}

function rsRemainder(data: readonly number[], generator: readonly number[]): number[] {
  const result = new Array<number>(generator.length).fill(0);
  for (const byte of data) {
    const factor = byte ^ result.shift()!;
    result.push(0);
    for (let i = 0; i < generator.length; i++) result[i] = result[i]! ^ gfMultiply(generator[i]!, factor);
  }
  return result;
}

/** Mode, length, payload, terminator and padding, as the data codewords of the symbol. */
function buildDataCodewords(bytes: Uint8Array, version: number, level: EccLevel): number[] {
  const bits: number[] = [];
  const push = (value: number, length: number) => { for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  push(0b0100, 4);
  push(bytes.length, version < 10 ? 8 : 16);
  for (const byte of bytes) push(byte, 8);
  const capacityBits = dataCodewords(version, level) * 8;
  push(0, Math.min(4, capacityBits - bits.length));
  push(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < capacityBits; pad ^= 0xec ^ 0x11) push(pad, 8);
  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) codewords.push(bits.slice(i, i + 8).reduce((byte, bit) => (byte << 1) | bit, 0));
  return codewords;
}

/** Split into blocks, add error correction to each, and interleave. */
function addErrorCorrection(data: readonly number[], version: number, level: EccLevel): number[] {
  const blockCount = ECC_BLOCKS[level][version]!;
  const eccLength = ECC_CODEWORDS_PER_BLOCK[level][version]!;
  const total = Math.floor(rawDataModules(version) / 8);
  const shortBlocks = blockCount - (total % blockCount);
  const shortDataLength = Math.floor(total / blockCount) - eccLength;
  const generator = rsGenerator(eccLength);
  const dataBlocks: number[][] = [];
  const eccBlocks: number[][] = [];
  for (let i = 0, offset = 0; i < blockCount; i++) {
    const length = shortDataLength + (i < shortBlocks ? 0 : 1);
    const block = data.slice(offset, offset + length);
    offset += length;
    dataBlocks.push(block);
    eccBlocks.push(rsRemainder(block, generator));
  }
  const result: number[] = [];
  for (let i = 0; i <= shortDataLength; i++) for (const block of dataBlocks) if (i < block.length) result.push(block[i]!);
  for (let i = 0; i < eccLength; i++) for (const block of eccBlocks) result.push(block[i]!);
  return result;
}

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

/** Penalty score of a finished symbol (ISO/IEC 18004 section 7.8.3); lower is better. */
function penalty(grid: boolean[][]): number {
  const size = grid.length;
  let score = 0;
  let dark = 0;
  const lineScore = (cell: (i: number) => boolean) => {
    let result = 0;
    let run = 1;
    for (let i = 1; i <= size; i++) {
      if (i < size && cell(i) === cell(i - 1)) { run++; continue; }
      if (run >= 5) result += run - 2;
      run = 1;
    }
    // 1:1:3:1:1 dark-light-dark-light-dark with four light modules on one side.
    for (let i = 0; i + 11 <= size; i++) {
      const at = (k: number) => cell(i + k);
      const core = (o: number) => at(o) && !at(o + 1) && at(o + 2) && at(o + 3) && at(o + 4) && !at(o + 5) && at(o + 6);
      if (core(0) && !at(7) && !at(8) && !at(9) && !at(10)) result += 40;
      if (!at(0) && !at(1) && !at(2) && !at(3) && core(4)) result += 40;
    }
    return result;
  };
  for (let i = 0; i < size; i++) {
    score += lineScore((x) => grid[i]![x]!);
    score += lineScore((y) => grid[y]![i]!);
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cell = grid[y]![x]!;
      if (cell) dark++;
      if (x + 1 < size && y + 1 < size && cell === grid[y]![x + 1] && cell === grid[y + 1]![x] && cell === grid[y + 1]![x + 1]) score += 3;
    }
  }
  const total = size * size;
  score += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
  return score;
}

export interface QrSymbol {
  version: number;
  level: EccLevel;
  mask: number;
  size: number;
  /** modules[y][x] is true for a dark module. */
  modules: boolean[][];
}

/**
 * Encode bytes as a QR symbol. The smallest version that fits is used unless
 * `minVersion` asks for a larger one; `mask` (0-7) overrides automatic selection.
 */
export function encodeQr(bytes: Uint8Array, level: EccLevel, options: { minVersion?: number; mask?: number } = {}): QrSymbol {
  let version = options.minVersion ?? 1;
  while (version <= 40 && byteCapacity(version, level) < bytes.length) version++;
  if (version > 40) {
    throw new ToolError(`Payload is ${bytes.length} bytes; a QR code at error-correction level ${level} holds at most ${byteCapacity(40, level)}. Shorten it or lower the level.`);
  }
  const size = version * 4 + 17;
  const grid = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const reserved = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const fix = (x: number, y: number, dark: boolean) => { grid[y]![x] = dark; reserved[y]![x] = true; };

  // Timing patterns.
  for (let i = 0; i < size; i++) { fix(6, i, i % 2 === 0); fix(i, 6, i % 2 === 0); }
  // Finder patterns with their separators.
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]] as const) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const [x, y] = [cx + dx, cy + dy];
        if (x < 0 || x >= size || y < 0 || y >= size) continue;
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        fix(x, y, ring !== 2 && ring !== 4);
      }
    }
  }
  // Alignment patterns, except where a finder pattern sits.
  const align = alignmentPositions(version);
  const last = align.length - 1;
  align.forEach((cy, i) => align.forEach((cx, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) fix(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));

  const drawFormat = (mask: number) => {
    const data = (FORMAT_BITS[level] << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;
    const bit = (i: number) => ((bits >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) fix(8, i, bit(i));
    fix(8, 7, bit(6));
    fix(8, 8, bit(7));
    fix(7, 8, bit(8));
    for (let i = 9; i < 15; i++) fix(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) fix(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) fix(8, size - 15 + i, bit(i));
    fix(8, size - 8, true);
  };
  drawFormat(0); // reserves the area; the real bits are written once the mask is chosen

  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1;
      const [a, b] = [size - 11 + (i % 3), Math.floor(i / 3)];
      fix(a, b, dark);
      fix(b, a, dark);
    }
  }

  // Data and error-correction bits, in the two-column zigzag from the bottom right.
  const codewords = addErrorCorrection(buildDataCodewords(bytes, version, level), version, level);
  let index = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (reserved[y]![x]) continue;
        if (index < codewords.length * 8) grid[y]![x] = ((codewords[index >>> 3]! >>> (7 - (index & 7))) & 1) === 1;
        index++;
      }
    }
  }

  const applyMask = (mask: number) => {
    const test = MASKS[mask]!;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!reserved[y]![x] && test(x, y)) grid[y]![x] = !grid[y]![x];
  };
  let mask = options.mask ?? -1;
  if (mask === -1) {
    let best = Infinity;
    for (let candidate = 0; candidate < 8; candidate++) {
      applyMask(candidate);
      drawFormat(candidate);
      const score = penalty(grid);
      if (score < best) { best = score; mask = candidate; }
      applyMask(candidate); // XOR again to undo
    }
  }
  applyMask(mask);
  drawFormat(mask);
  return { version, level, mask, size, modules: grid };
}

/** Draw dark modules as one path of horizontal runs, on a light background with a quiet zone. */
export function qrSvg(symbol: QrSymbol, o: { scale: number; margin: number; dark: string; light: string }): string {
  const total = symbol.size + o.margin * 2;
  let path = '';
  symbol.modules.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      let end = x;
      while (end + 1 < row.length && row[end + 1]) end++;
      path += `M${x + o.margin} ${y + o.margin}h${end - x + 1}v1h-${end - x + 1}z`;
      x = end;
    }
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${total * o.scale}" height="${total * o.scale}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges">`
    + `<rect width="${total}" height="${total}" fill="${o.light}"/><path fill="${o.dark}" d="${path}"/></svg>`;
}

const RENDER_PARAMS = {
  errorCorrection: { type: 'enum', values: ECC_LEVELS, description: 'Error-correction level: L recovers about 7% damage, M 15%, Q 25%, H 30%. Higher levels make a denser code.', default: 'M', valueLabels: ECC_LABELS, hint: 'How much of the code can be damaged and still scan. Higher levels make a denser code.' },
  scale: { type: 'number', description: 'Pixels per module in the SVG width and height (1-100).', default: 8 },
  margin: { type: 'number', description: 'Quiet zone around the code, in modules (0-20). The standard asks for 4.', default: 4 },
  dark: { type: 'string', description: 'Colour of dark modules as hex, rgb() or hsl().', default: '#000000' },
  light: { type: 'string', description: 'Background colour as hex, rgb() or hsl().', default: '#ffffff' },
} as const satisfies Record<string, Param>;

/** A warning for colours many scanners cannot read: light modules on a dark ground, or too little contrast. */
function colourWarning(dark: { r: number; g: number; b: number }, light: { r: number; g: number; b: number }): string | undefined {
  const [ink, ground] = [relativeLuminance(dark), relativeLuminance(light)];
  if (ink > ground) return 'The modules are lighter than the background (an inverted code): many phone cameras and scanners cannot read it, so test it before printing, or swap dark and light.';
  const ratio = (ground + 0.05) / (ink + 0.05);
  if (ratio < 4) return `The contrast between the dark and light colours is only ${ratio.toFixed(1)}:1; many scanners need about 4:1 or more, so test it before printing or use darker modules.`;
  return undefined;
}

/** The QR picture as an SVG file (and data.svg), with what it holds in the text. */
function render(payload: string, args: Record<string, any>, fileName: string): ToolResult {
  if (payload === '') throw new ToolError('Nothing to encode: the QR payload is empty');
  // A lone UTF-16 surrogate (half of an emoji) has no UTF-8 form; TextEncoder would quietly put U+FFFD in its place.
  if (/\p{Surrogate}/u.test(payload)) throw new ToolError('The text holds a lone surrogate (half of a character such as an emoji), which has no UTF-8 form; paste the character again');
  inRange('scale', args.scale, 1, 100, true);
  inRange('margin', args.margin, 0, 20, true);
  const symbol = encodeQr(new TextEncoder().encode(payload), args.errorCorrection as EccLevel);
  const [dark, light] = [parseColor(args.dark, 'dark'), parseColor(args.light, 'light')];
  const svg = qrSvg(symbol, { scale: args.scale, margin: args.margin, dark: toHex(dark), light: toHex(light) });
  const warning = colourWarning(dark, light);
  return {
    text: `QR code, version ${symbol.version} (${symbol.size}×${symbol.size} modules), error correction ${symbol.level}, in ${fileName}. It holds:\n${payload}`,
    files: [{ name: fileName, type: 'image/svg+xml', bytes: new TextEncoder().encode(svg) }],
    ...(warning ? { note: warning } : {}),
    data: {
      svg,
      ...(warning ? { warnings: [warning] } : {}),
      payload,
      version: symbol.version,
      errorCorrection: symbol.level,
      mask: symbol.mask,
      modules: symbol.size,
      rows: symbol.modules.map((row) => row.map((dark) => (dark ? '1' : '0')).join('')),
    },
  };
}

export const qr: Engine = {
  id: 'qr',
  outputsFiles: true,
  params: {
    input: { type: 'text', description: 'Text or URL to encode, as UTF-8 bytes (up to 2953 bytes at level L).', required: true },
    ...RENDER_PARAMS,
  },
  run: (args) => render(args.input, args, 'qr-code.svg'),
};

export const wifiQr: Engine = {
  id: 'qr-wifi',
  outputsFiles: true,
  params: {
    input: { type: 'text', description: 'Network name (SSID).', required: true },
    password: { type: 'string', description: 'Network password; required unless encryption is nopass.', default: '' },
    encryption: { type: 'enum', values: ['WPA', 'WEP', 'nopass'], description: 'Security type. Use WPA for WPA, WPA2 and WPA3 personal networks.', default: 'WPA', valueLabels: { WPA: 'WPA, WPA2 or WPA3', WEP: 'WEP', nopass: 'None (open network)' } },
    hidden: { type: 'boolean', description: 'Set when the network does not broadcast its SSID.', default: false },
    ...RENDER_PARAMS,
  },
  run(args) {
    const { input: ssid, password, encryption, hidden } = args;
    if (ssid === '') throw new ToolError('The network name (SSID) is empty');
    if (encryption !== 'nopass' && password === '') throw new ToolError('password is required for WPA and WEP; use --encryption nopass for an open network');
    // A code no phone can join with is flagged: IEEE 802.11 SSIDs are at most 32 bytes, WPA
    // passphrases 8 to 63 characters (or 64 hex digits), WEP keys 5 or 13 characters or 10 or 26 hex digits.
    const warnings: string[] = [];
    const ssidBytes = new TextEncoder().encode(ssid).length;
    if (ssidBytes > 32) warnings.push(`The network name is ${ssidBytes} bytes; a Wi-Fi network name is at most 32 bytes, so no phone will find it`);
    if (encryption === 'WPA' && !(password.length >= 8 && password.length <= 63) && !/^[0-9a-fA-F]{64}$/.test(password)) warnings.push(`A WPA password is 8 to 63 characters (or 64 hex digits); this one is ${password.length}, so the code cannot join a WPA network`);
    if (encryption === 'WEP' && ![5, 13].includes(password.length) && !/^(?:[0-9a-fA-F]{10}|[0-9a-fA-F]{26})$/.test(password)) warnings.push('A WEP key is 5 or 13 characters, or 10 or 26 hex digits; this one is neither');
    const escape = (value: string) => value.replace(/([\\;,:"])/g, '\\$1');
    const payload = `WIFI:T:${encryption};S:${escape(ssid)};${encryption === 'nopass' ? '' : `P:${escape(password)};`}${hidden ? 'H:true;' : ''};`;
    const result = render(payload, args, 'wifi-qr.svg');
    if (!warnings.length) return result;
    // The note is what the page, the CLI (stderr) and MCP show; data.warnings keeps them as a list.
    const all = [...warnings, ...((result.data as { warnings?: string[] }).warnings ?? [])];
    return { ...result, note: all.map((w) => (/[.!?]$/.test(w) ? w : `${w}.`)).join(' '), data: { ...(result.data as object), warnings: all } };
  },
};

const VCARD_FIELDS = {
  organization: 'Company or organisation.',
  title: 'Job title.',
  phone: 'Phone number, ideally in international form such as +44 20 7946 0000.',
  email: 'Email address.',
  url: 'Website address.',
  street: 'Street address.',
  city: 'City or locality.',
  region: 'State, province or region.',
  postalCode: 'Postal or ZIP code.',
  country: 'Country.',
  note: 'Free-form note.',
} as const;

/**
 * RFC 2426 section 2.6: a line longer than 75 octets is folded, CRLF and a space, so every line
 * fits. Folds fall between characters, never inside one's UTF-8 bytes.
 */
function fold(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = '', size = 0;
  for (const ch of line) {
    const bytes = encoder.encode(ch).length;
    // The first line holds 75 octets; later ones 74 after their leading space.
    if (size + bytes > (parts.length === 0 ? 75 : 74)) { parts.push(current); current = ''; size = 0; }
    current += ch; size += bytes;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

export const vcardQr: Engine = {
  id: 'qr-vcard',
  outputsFiles: true,
  params: {
    input: { type: 'text', description: 'Full name as it should be displayed, e.g. "Ada Lovelace".', required: true },
    firstName: { type: 'string', description: 'Given name for the structured name; if both this and lastName are empty, the full name is split at its last space.', default: '' },
    lastName: { type: 'string', description: 'Family name for the structured name.', default: '' },
    ...Object.fromEntries(Object.entries(VCARD_FIELDS).map(([key, description]) => [key, { type: 'string', description, default: '' } satisfies Param])),
    ...RENDER_PARAMS,
  },
  run(args) {
    const fullName = (args.input as string).trim().replace(/\s+/g, ' ');
    if (fullName === '') throw new ToolError('The contact name is empty');
    // Every kind of line break becomes \n, so no field can start a property line of its own.
    const escape = (value: string) => value.trim().replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1').replace(/\r\n|[\r\n\v\f\u0085\u2028\u2029]/g, '\\n').replace(/[\u0000-\u0008\u000e-\u001f\u007f]/g, '');
    let { firstName, lastName } = args as { firstName: string; lastName: string };
    if (firstName.trim() === '' && lastName.trim() === '') {
      const split = fullName.lastIndexOf(' ');
      firstName = split === -1 ? fullName : fullName.slice(0, split);
      lastName = split === -1 ? '' : fullName.slice(split + 1);
    }
    const field = (key: keyof typeof VCARD_FIELDS) => escape(args[key] as string);
    const lines = ['BEGIN:VCARD', 'VERSION:3.0', `N:${escape(lastName)};${escape(firstName)};;;`, `FN:${escape(fullName)}`];
    if (field('organization')) lines.push(`ORG:${field('organization')}`);
    if (field('title')) lines.push(`TITLE:${field('title')}`);
    if (field('phone')) lines.push(`TEL;TYPE=CELL:${field('phone')}`);
    if (field('email')) lines.push(`EMAIL:${field('email')}`);
    if (field('url')) lines.push(`URL:${field('url')}`);
    const address = [field('street'), field('city'), field('region'), field('postalCode'), field('country')];
    if (address.some(Boolean)) lines.push(`ADR:;;${address.join(';')}`);
    if (field('note')) lines.push(`NOTE:${field('note')}`);
    lines.push('END:VCARD');
    // Saved anyway, but a phone cannot write to or open these, so say so.
    const warnings: string[] = [];
    const email = String(args.email).trim(), url = String(args.url).trim();
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s.]+$/.test(email)) warnings.push(`"${email}" does not look like an email address (name@example.com), so the saved contact cannot be emailed.`);
    if (url && (/\s/.test(url) || (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(url) && !/^https?:\/\//i.test(url)))) warnings.push(`"${url}" is not a web address (https://...), so the saved link will not open.`);
    const result = render(lines.map(fold).join('\r\n'), args, 'contact-qr.svg');
    if (!warnings.length) return result;
    const all = [...warnings, ...((result.data as { warnings?: string[] }).warnings ?? [])];
    return { ...result, note: all.join(' '), data: { ...(result.data as object), warnings: all } };
  },
};

/** A UPI ID (virtual payment address): a handle, "@", then the bank or app's provider name. */
const VPA = /^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9.-]{1,64}$/;

export const upiQr: Engine = {
  id: 'qr-upi',
  outputsFiles: true,
  params: {
    input: { type: 'string', description: 'The payee\'s UPI ID, such as shop@okhdfcbank.', required: true },
    name: { type: 'string', description: 'Payee name shown in the payer\'s app.', required: true },
    amount: { type: 'string', description: 'Amount in rupees with up to two decimals, such as 250, ₹1,250.50 or 99,50; empty lets the payer type it. Commas may separate thousands (1,00,000); a lone comma that cannot be that is a decimal comma.', default: '' },
    note: { type: 'string', description: 'Note shown with the payment (up to 80 characters).', default: '' },
    reference: { type: 'string', description: 'Your own reference for the payment, such as an order number (up to 35 letters, digits, - or _).', default: '' },
    ...RENDER_PARAMS,
  },
  run(args) {
    const vpa = String(args.input).trim();
    if (!VPA.test(vpa)) throw new ToolError(`"${vpa}" is not a UPI ID; it looks like name@bank, such as shop@okhdfcbank`);
    const name = String(args.name).trim().replace(/\s+/g, ' ');
    if (name === '') throw new ToolError('The payee name is empty');
    if (name.length > 99) throw new ToolError('The payee name is longer than 99 characters');
    const parts = [`pa=${vpa}`, `pn=${encodeComponent(name, 'The payee name')}`];
    // A leading ₹, Rs or INR is dropped; commas are read as in amount-in-words, so "12,50" is 12.50, never 1250.
    const amountText = String(args.amount).trim().replace(/^(?:₹|rs\.?|inr)\s*/i, '');
    let amount = '';
    let amountNote: string | undefined;
    if (amountText !== '') {
      const reading = readNumber(amountText, 'amount');
      const fraction = reading.fraction.replace(/0+$/, '');
      if (reading.negative) throw new ToolError('amount must be more than zero');
      if (fraction.length > 2) throw new ToolError(`amount must be rupees with up to two decimals, such as 250 or 99.50 (got "${args.amount}")`);
      if (reading.whole.replace(/^0+(?=\d)/, '').length > 9) throw new ToolError(`amount is too large: at most 999999999.99 rupees (got "${args.amount}")`);
      amount = `${BigInt(reading.whole)}.${fraction.padEnd(2, '0')}`;
      if (/^0\.00$/.test(amount)) throw new ToolError('amount must be more than zero');
      amountNote = reading.note;
      parts.push(`am=${amount}`);
    }
    parts.push('cu=INR');
    const note = String(args.note).trim();
    if (note.length > 80) throw new ToolError('The note is longer than 80 characters');
    if (note) parts.push(`tn=${encodeComponent(note, 'The note')}`);
    const reference = String(args.reference).trim();
    if (reference && !/^[A-Za-z0-9_-]{1,35}$/.test(reference)) throw new ToolError('reference must be 1 to 35 letters, digits, - or _');
    if (reference) parts.push(`tr=${reference}`);
    const link = `upi://pay?${parts.join('&')}`;
    const result = render(link, args, 'upi-qr.svg');
    const shown = [amountNote, result.note].filter(Boolean).join(' ');
    return { ...result, ...(shown ? { note: shown } : {}), data: { link, ...(result.data as object) } };
  },
};
