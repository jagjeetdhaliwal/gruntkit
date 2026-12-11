// Compound File Binary format (MS-CFB): the "file system in a file" behind Outlook .msg and old
// Office documents. The reader handles version 3 (512-byte sectors) and 4 (4096-byte sectors), the
// mini stream and DIFAT chains. The writer makes version 3 files; it exists for building test files.
import { ToolError } from '../../registry.ts';

export interface CfbEntry {
  name: string;
  /** Storages hold other entries; streams hold bytes. */
  kind: 'storage' | 'stream';
  /** Full path from the root, joined with "/". */
  path: string;
  children: CfbEntry[];
  /** For a stream: its bytes, read on demand. */
  read(): Uint8Array;
  size: number;
}

const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const END_OF_CHAIN = 0xfffffffe;
const FREE = 0xffffffff;
const NO_STREAM = 0xffffffff;
const MAX_SECTORS = 4_000_000;

export const isCfb = (bytes: Uint8Array): boolean => bytes.length >= 512 && SIGNATURE.every((b, i) => bytes[i] === b);

/** Open a compound file and return its root storage. */
export function readCfb(bytes: Uint8Array, label = 'The file'): CfbEntry {
  const fail = (why: string): never => { throw new ToolError(`${label} is not a compound file that can be read: ${why}`); };
  if (!isCfb(bytes)) fail('it does not start with the compound file signature');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  const shift = u16(0x1e);
  if (shift !== 9 && shift !== 12) fail(`sector size 2^${shift} is not 512 or 4096 bytes`);
  const sectorSize = 1 << shift;
  const miniSize = 1 << u16(0x20);
  const cutoff = u32(0x38);
  const sectorCount = Math.ceil(bytes.length / sectorSize) - 1;
  const sector = (n: number): Uint8Array => {
    if (n >= sectorCount || n > MAX_SECTORS) fail(`sector ${n} lies beyond the end of the file`);
    const start = (n + 1) * sectorSize;
    return bytes.subarray(start, Math.min(start + sectorSize, bytes.length));
  };
  const perSector = sectorSize / 4;
  const words = (part: Uint8Array): number[] => {
    const out: number[] = [];
    const v = new DataView(part.buffer, part.byteOffset, part.byteLength);
    for (let i = 0; i + 4 <= part.length; i += 4) out.push(v.getUint32(i, true));
    return out;
  };

  // The FAT sectors are listed in the header's 109 slots, then in a chain of DIFAT sectors.
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) { const n = u32(0x4c + i * 4); if (n !== FREE && n !== END_OF_CHAIN) fatSectors.push(n); }
  let difat = u32(0x44);
  for (let guard = 0; difat !== END_OF_CHAIN && difat !== FREE && guard < 100_000; guard++) {
    const list = words(sector(difat));
    for (const n of list.slice(0, perSector - 1)) if (n !== FREE && n !== END_OF_CHAIN) fatSectors.push(n);
    difat = list[perSector - 1]!;
  }
  const fat: number[] = [];
  for (const n of fatSectors) fat.push(...words(sector(n)));

  const chain = (start: number, table: number[]): number[] => {
    const out: number[] = [];
    const seen = new Set<number>();
    for (let n = start; n !== END_OF_CHAIN && n !== FREE; n = table[n] ?? END_OF_CHAIN) {
      if (seen.has(n) || n >= table.length) fail('a sector chain loops or runs off the table');
      seen.add(n);
      out.push(n);
    }
    return out;
  };
  const readChain = (start: number, size: number): Uint8Array => {
    const out = new Uint8Array(size);
    let at = 0;
    for (const n of chain(start, fat)) {
      if (at >= size) break;
      const part = sector(n).subarray(0, size - at);
      out.set(part, at);
      at += part.length;
    }
    if (at < size) fail('a stream is shorter than its recorded size');
    return out;
  };

  const directory = readChain(u32(0x30), chain(u32(0x30), fat).length * sectorSize);
  const dir = new DataView(directory.buffer, directory.byteOffset, directory.byteLength);
  const count = directory.length / 128;
  interface Raw { name: string; type: number; left: number; right: number; child: number; start: number; size: number }
  const raw: Raw[] = [];
  for (let i = 0; i < count; i++) {
    const at = i * 128;
    const nameBytes = Math.min(64, dir.getUint16(at + 0x40, true));
    const name = new TextDecoder('utf-16le').decode(directory.subarray(at, at + Math.max(0, nameBytes - 2)));
    // Version 3 files keep only the low 32 bits of the size.
    const size = shift === 9 ? dir.getUint32(at + 0x78, true) : dir.getUint32(at + 0x78, true) + dir.getUint32(at + 0x7c, true) * 2 ** 32;
    raw.push({ name, type: directory[at + 0x42]!, left: dir.getUint32(at + 0x44, true), right: dir.getUint32(at + 0x48, true), child: dir.getUint32(at + 0x4c, true), start: dir.getUint32(at + 0x74, true), size });
  }
  const root = raw[0];
  if (!root || root.type !== 5) fail('the first directory entry is not the root storage');

  const miniFat = u32(0x40) > 0 ? words(readChain(u32(0x3c), chain(u32(0x3c), fat).length * sectorSize)) : [];
  let miniStream: Uint8Array | undefined;
  const readMini = (start: number, size: number): Uint8Array => {
    miniStream ??= readChain(root!.start, root!.size);
    const out = new Uint8Array(size);
    let at = 0;
    for (const n of chain(start, miniFat)) {
      if (at >= size) break;
      const part = miniStream.subarray(n * miniSize, Math.min((n + 1) * miniSize, miniStream.length)).subarray(0, size - at);
      out.set(part, at);
      at += part.length;
    }
    if (at < size) fail('a small stream is shorter than its recorded size');
    return out;
  };

  const visited = new Set<number>();
  const build = (index: number, path: string): CfbEntry => {
    const entry = raw[index]!;
    const kind = entry.type === 2 ? 'stream' : 'storage';
    const full = index === 0 ? '' : path ? `${path}/${entry.name}` : entry.name;
    const node: CfbEntry = {
      name: entry.name, kind, path: full, children: [], size: entry.size,
      read: () => (kind !== 'stream' ? new Uint8Array(0) : entry.size < cutoff ? readMini(entry.start, entry.size) : readChain(entry.start, entry.size)),
    };
    if (kind === 'storage') {
      // Children sit in a binary tree under the storage; walk it in order.
      const walk = (i: number) => {
        if (i === NO_STREAM || i >= raw.length) return;
        if (visited.has(i)) fail('the directory tree loops');
        visited.add(i);
        walk(raw[i]!.left);
        if (raw[i]!.type === 1 || raw[i]!.type === 2) node.children.push(build(i, full));
        walk(raw[i]!.right);
      };
      walk(entry.child);
    }
    return node;
  };
  return build(0, '');
}

// ---------------------------------------------------------------------------
// Writing (version 3)

export interface CfbInput { [name: string]: Uint8Array | CfbInput }

/** CFB name order: shorter names first, then by upper-cased UTF-16 code units. */
const compareNames = (a: string, b: string) => a.length - b.length || (a.toUpperCase() < b.toUpperCase() ? -1 : a.toUpperCase() > b.toUpperCase() ? 1 : 0);

export function writeCfb(tree: CfbInput): Uint8Array {
  interface Node { name: string; data?: Uint8Array; children: Node[]; left: number; right: number; child: number; start: number; size: number; type: number }
  const nodes: Node[] = [];
  const add = (name: string, value: Uint8Array | CfbInput | undefined, type: number): number => {
    const index = nodes.length;
    const node: Node = { name, children: [], left: NO_STREAM, right: NO_STREAM, child: NO_STREAM, start: END_OF_CHAIN, size: 0, type };
    nodes.push(node);
    if (value instanceof Uint8Array) { node.data = value; node.size = value.length; return index; }
    const names = Object.keys(value ?? {}).sort(compareNames);
    const ids = names.map((key) => add(key, value![key], value![key] instanceof Uint8Array ? 2 : 1));
    // A right-leaning chain is a valid (if unbalanced) tree; every node is black.
    ids.forEach((id, i) => { nodes[id]!.right = ids[i + 1] ?? NO_STREAM; });
    node.child = ids[0] ?? NO_STREAM;
    return index;
  };
  add('Root Entry', tree, 5);

  const mini: number[] = [];
  const miniData: Uint8Array[] = [];
  let miniSectors = 0;
  const big: Node[] = [];
  for (const node of nodes) {
    if (!node.data) continue;
    if (node.size >= 4096) { big.push(node); continue; }
    if (node.size === 0) continue;
    const count = Math.ceil(node.size / 64);
    node.start = miniSectors;
    for (let i = 0; i < count; i++) mini.push(i === count - 1 ? END_OF_CHAIN : miniSectors + i + 1);
    miniSectors += count;
    const padded = new Uint8Array(count * 64);
    padded.set(node.data);
    miniData.push(padded);
  }
  const miniStream = new Uint8Array(miniSectors * 64);
  let offset = 0;
  for (const part of miniData) { miniStream.set(part, offset); offset += part.length; }

  const dirSectors = Math.ceil(nodes.length / 4);
  const miniFatSectors = Math.ceil(mini.length / 128);
  const miniStreamSectors = Math.ceil(miniStream.length / 512);
  const bigSectors = big.map((node) => Math.ceil(node.size / 512));
  const content = dirSectors + miniFatSectors + miniStreamSectors + bigSectors.reduce((a, b) => a + b, 0);
  let fatSectors = 1;
  while (fatSectors * 128 < content + fatSectors) fatSectors++;
  if (fatSectors > 109) throw new Error('writeCfb: file too large for a header-only DIFAT');

  const fat: number[] = [];
  const run = (count: number): number => {
    const start = fat.length;
    for (let i = 0; i < count; i++) fat.push(i === count - 1 ? END_OF_CHAIN : start + i + 1);
    return count ? start : END_OF_CHAIN;
  };
  for (let i = 0; i < fatSectors; i++) fat.push(0xfffffffd); // FAT sectors are marked FATSECT.
  const dirStart = run(dirSectors);
  const miniFatStart = run(miniFatSectors);
  const miniStreamStart = run(miniStreamSectors);
  big.forEach((node, i) => { node.start = run(bigSectors[i]!); });
  nodes[0]!.start = miniStream.length ? miniStreamStart : END_OF_CHAIN;
  nodes[0]!.size = miniStream.length;
  while (fat.length < fatSectors * 128) fat.push(FREE);

  const total = fat.length > 0 ? fatSectors + content : 0;
  const out = new Uint8Array(512 + total * 512);
  const view = new DataView(out.buffer);
  out.set(SIGNATURE, 0);
  view.setUint16(0x18, 0x3e, true);
  view.setUint16(0x1a, 3, true);
  view.setUint16(0x1c, 0xfffe, true);
  view.setUint16(0x1e, 9, true);
  view.setUint16(0x20, 6, true);
  view.setUint32(0x2c, fatSectors, true);
  view.setUint32(0x30, dirStart, true);
  view.setUint32(0x38, 4096, true);
  view.setUint32(0x3c, miniFatSectors ? miniFatStart : END_OF_CHAIN, true);
  view.setUint32(0x40, miniFatSectors, true);
  view.setUint32(0x44, END_OF_CHAIN, true);
  for (let i = 0; i < 109; i++) view.setUint32(0x4c + i * 4, i < fatSectors ? i : FREE, true);
  const at = (sectorIndex: number) => 512 + sectorIndex * 512;
  fat.forEach((value, i) => view.setUint32(at(0) + i * 4, value, true));
  nodes.forEach((node, i) => {
    const base = at(dirStart) + i * 128;
    const name = node.name.slice(0, 31);
    for (let c = 0; c < name.length; c++) view.setUint16(base + c * 2, name.charCodeAt(c), true);
    view.setUint16(base + 0x40, (name.length + 1) * 2, true);
    out[base + 0x42] = node.type;
    out[base + 0x43] = 1;
    view.setUint32(base + 0x44, node.left, true);
    view.setUint32(base + 0x48, node.right, true);
    view.setUint32(base + 0x4c, node.child, true);
    view.setUint32(base + 0x74, node.size ? node.start : (node.type === 5 ? END_OF_CHAIN : 0), true);
    view.setUint32(base + 0x78, node.size, true);
  });
  // Unused directory slots are empty entries with no siblings.
  for (let i = nodes.length; i < dirSectors * 4; i++) {
    const base = at(dirStart) + i * 128;
    view.setUint32(base + 0x44, NO_STREAM, true); view.setUint32(base + 0x48, NO_STREAM, true); view.setUint32(base + 0x4c, NO_STREAM, true);
  }
  mini.forEach((value, i) => view.setUint32(at(miniFatStart) + i * 4, value, true));
  for (let i = mini.length; i < miniFatSectors * 128; i++) view.setUint32(at(miniFatStart) + i * 4, FREE, true);
  if (miniStream.length) out.set(miniStream, at(miniStreamStart));
  for (const node of big) out.set(node.data!, at(node.start));
  return out;
}
