// Reading RAR, 7-Zip and other archives with libarchive, compiled to WebAssembly by
// libarchive.js (MIT; libarchive itself is BSD-2-Clause). See src/data/README.md.
//
// libarchive.js normally runs libarchive in a Web Worker (or a worker thread in
// Node) and talks to it through comlink. Here its WebAssembly module is loaded
// directly, in the calling thread, the same way in Node and in browsers: the
// Emscripten loader finds libarchive.wasm next to itself (a file path in Node; in
// the website build Vite emits the .wasm as its own file). Both are loaded with a
// dynamic import on first use, so nothing is loaded until an archive is opened.
import type { LibarchiveModule } from 'libarchive.js/src/webworker/wasm-module.js';
import { imported, loadFailureMessage, problemOf } from '../../load-failure.ts';
import { ToolError, type FileData } from '../../registry.ts';
import { formatBytes } from '../files/util.ts';
import { readXar } from './xar.ts';

export interface ArchiveItem {
  /** Path inside the archive, with "/" separators; folders end in "/". */
  path: string;
  type: 'file' | 'directory' | 'symlink' | 'other';
  size: number;
  /** Last modified, in seconds since 1970 (UTC), when the archive records it. */
  mtime?: number;
  /** The contents, for files, when extracted. */
  bytes?: Uint8Array;
}

/** What kind of archive the bytes start like, or undefined. Only formats this reader is used for. */
export function archiveKind(bytes: Uint8Array): string | undefined {
  const at = (sig: number[], offset = 0) => sig.every((b, i) => bytes[offset + i] === b);
  if (at([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00])) return 'RAR 5';
  if (at([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00])) return 'RAR 4';
  if (at([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return '7-Zip';
  if (at([0x50, 0x4b, 0x03, 0x04]) || at([0x50, 0x4b, 0x05, 0x06])) return 'ZIP';
  if (at([0x4d, 0x53, 0x43, 0x46])) return 'Microsoft Cabinet';
  if (at([0x78, 0x61, 0x72, 0x21])) return 'XAR';
  if (bytes.length > 0x8006 && at([0x43, 0x44, 0x30, 0x30, 0x31], 0x8001)) return 'ISO 9660 disc image';
  if (bytes.length >= 7 && bytes[2] === 0x2d && bytes[3] === 0x6c && bytes[4] === 0x68 && bytes[6] === 0x2d) return 'LHA';
  if (bytes.length >= 512 && String.fromCharCode(...bytes.subarray(257, 262)) === 'ustar') return 'TAR';
  return undefined;
}

/**
 * A disc image with UDF volume descriptors (BEA01 then NSR02 or NSR03 from sector 16 on) and no ISO 9660
 * one. libarchive reads only the ISO 9660 side of a disc, so such an image (most Blu-rays, some DVDs)
 * cannot be opened; UDF bridge discs, which carry both, open through their ISO 9660 side.
 */
export function isUdfOnly(bytes: Uint8Array): boolean {
  let udf = false;
  for (let sector = 16; sector < 32 && (sector + 1) * 2048 <= bytes.length; sector++) {
    const id = String.fromCharCode(...bytes.subarray(sector * 2048 + 1, sector * 2048 + 6));
    if (id === 'CD001') return false;
    if (id === 'NSR02' || id === 'NSR03') udf = true;
    if (id === 'TEA01') break;
  }
  return udf;
}

let loading: Promise<LibarchiveModule> | undefined;

function load(): Promise<LibarchiveModule> {
  loading ??= (async () => {
    const [{ default: libarchive }, { WasmModule }] = await imported(Promise.all([
      import('libarchive.js/src/webworker/wasm-gen/libarchive.js'),
      import('libarchive.js/src/webworker/wasm-module.js'),
    ]));
    const module = await libarchive(new WasmModule());
    module.initFunctions();
    return module;
  })().catch((error: unknown) => {
    loading = undefined;
    throw new ToolError(loadFailureMessage('the archive reader (libarchive WebAssembly)', problemOf(error)));
  });
  return loading;
}

const TYPES: Record<number, ArchiveItem['type']> = { 0o100000: 'file', 0o040000: 'directory', 0o120000: 'symlink' };
const MAX_EXTRACT = 1024 ** 3;

function explain(message: string, name: string): string {
  if (/encrypt|passphrase|password/i.test(message)) return `${name} is encrypted. Password-protected RAR and 7-Zip archives cannot be opened here (libarchive does not decrypt them)`;
  if (/truncated|premature|unexpected end/i.test(message)) return `${name} looks cut off: it ends before the archive does. Download it again (${message})`;
  if (/crc|checksum|corrupt|damaged|invalid|bad /i.test(message)) return `${name} looks damaged or incomplete. Download it again (${message})`;
  return `${name} could not be read: ${message || 'the archive is damaged'}`;
}

// libarchive.js exports no archive_entry_mtime. In libarchive 3.7's struct archive_entry (wasm32), the
// modification time is the int64 at byte 48 and the size the int64 at byte 104; the size, which can be
// compared with archive_entry_size, shows whether the layout is the expected one.
const MTIME_AT = 48;
const SIZE_AT = 104;

/**
 * The entries of an archive in stored order. With `extract`, files whose path passes `want` (all by
 * default) carry their bytes; the others are skipped without decompressing. Throws ToolError for
 * damaged, encrypted or unsupported archives.
 */
export async function readArchive(file: FileData, options: { extract: boolean; want?: (path: string) => boolean }): Promise<ArchiveItem[]> {
  const kind = archiveKind(file.bytes);
  if (!kind && isUdfOnly(file.bytes)) throw new ToolError(`${file.name} is a UDF-only disc image (no ISO 9660 file system), which libarchive cannot read; images that carry both, as most DVDs and installer ISOs do, open here`);
  if (!kind) throw new ToolError(`${file.name} is not an archive this tool reads (RAR, 7Z, ZIP, TAR, CAB, ISO, XAR or LHA)`);
  // The libarchive WebAssembly build has no XAR support (it needs libxml2), so XAR has its own reader.
  if (kind === 'XAR') return readXar(file, options, MAX_EXTRACT);
  const lib = await load();
  const run = lib.runCode;
  const input = run.malloc(Math.max(1, file.bytes.length));
  if (!input) throw new ToolError(`${file.name} is too large to open here (${formatBytes(file.bytes.length)})`);
  lib.HEAPU8.set(file.bytes, input);
  const archive = run.openArchive(input, file.bytes.length, null, 'en_US.UTF-8');
  const items: ArchiveItem[] = [];
  let total = 0;
  let layoutKnown = true;
  try {
    if (!archive) throw new ToolError(explain('', file.name));
    for (;;) {
      const entry = run.getNextEntry(archive);
      if (!entry) break;
      const type = TYPES[run.getEntryType(entry)] ?? 'other';
      const raw = run.getEntryName(entry).replaceAll('\\', '/');
      const path = type === 'directory' && !raw.endsWith('/') ? `${raw}/` : raw;
      const size = type === 'file' ? run.getEntrySize(entry) : 0;
      const view = new DataView(lib.HEAPU8.buffer);
      if (view.getBigInt64(entry + SIZE_AT, true) !== BigInt(run.getEntrySize(entry))) layoutKnown = false;
      const mtime = Number(view.getBigInt64(entry + MTIME_AT, true));
      const item: ArchiveItem = { path, type, size, ...(mtime > 0 ? { mtime } : {}) };
      if (type === 'file' && options.extract && (options.want?.(path) ?? true)) {
        if (run.entryIsEncrypted(entry) > 0) throw new ToolError(explain('encrypted', file.name));
        total += size;
        if (total > MAX_EXTRACT) throw new ToolError(`These files unpack to more than ${formatBytes(MAX_EXTRACT)}; use filter to extract fewer`);
        const data = run.getFileData(archive, size);
        if (data < 0 || (data === 0 && size > 0)) throw new ToolError(explain(run.getError(archive), file.name));
        item.bytes = lib.HEAPU8.slice(data, data + size);
        run.free(data);
      } else {
        run.skipEntry(archive);
      }
      items.push(item);
    }
    const problem = run.getError(archive);
    if (problem) throw new ToolError(explain(problem, file.name));
  } finally {
    if (archive) run.closeArchive(archive);
    run.free(input);
  }
  if (items.length === 0) throw new ToolError(`${file.name} (${kind}) holds no entries, or it is damaged`);
  if (!layoutKnown) for (const item of items) delete item.mtime;
  return items;
}
