import { inflateSync, zipSync, type Zippable } from 'fflate';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { globMatcher } from '../patterns.ts';
import { crc32, describeSize, formatBytes, splitName, wholeNumber } from './util.ts';
import { maxOf } from '../extremes.ts';
import { mimeOf } from '../archives/base64.ts';

// ZIP reading follows the PKWARE APPNOTE: the central directory at the end of
// the file is the authority for what the archive holds.

export interface ZipEntry {
  path: string;
  directory: boolean;
  size: number;
  compressedSize: number;
  method: number;
  crc32: number;
  encrypted: boolean;
  /** DOS timestamp, local time with no zone: "YYYY-MM-DD HH:MM:SS". */
  modified: string;
  localOffset: number;
}

const CP437_HIGH =
  'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';

/** Names are UTF-8 when flagged or when they decode as UTF-8; otherwise code page 437, the ZIP default. */
function decodeName(bytes: Uint8Array, flaggedUtf8: boolean): string {
  if (flaggedUtf8) return new TextDecoder().decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return Array.from(bytes, (byte) => (byte < 0x80 ? String.fromCharCode(byte) : CP437_HIGH[byte - 0x80]!)).join('');
  }
}

const pad = (value: number, width = 2) => String(value).padStart(width, '0');

function dosDateTime(date: number, time: number): string {
  return `${pad((date >> 9) + 1980, 4)}-${pad((date >> 5) & 15)}-${pad(date & 31)} ${pad(time >> 11)}:${pad((time >> 5) & 63)}:${pad((time & 31) * 2)}`;
}

const NOT_ZIP = 'This file is not a ZIP archive (no end-of-central-directory record found)';
const CUT_OFF = 'This ZIP looks cut off or damaged: the end of the ZIP is missing. Download it again';
const CORRUPT = 'This ZIP looks cut off or damaged: part of it could not be read. Download it again';

/** Why no end record was found: an empty file, a ZIP whose download stopped early, or not a ZIP at all. */
function missingEnd(bytes: Uint8Array): string {
  if (bytes.length === 0) return 'The file is empty';
  return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4 ? CUT_OFF : NOT_ZIP;
}

/** Files a Mac adds to archives it makes: "__MACOSX/" copies and "._name" AppleDouble files holding Finder data. */
export const isMacMetadata = (path: string): boolean => /(^|\/)__MACOSX\//.test(path) || /(^|\/)\._[^/]*$/.test(path);

function u64(view: DataView, offset: number): number {
  const value = view.getBigUint64(offset, true);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new ToolError(CORRUPT);
  return Number(value);
}

export function readZipDirectory(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50 && i + 22 + view.getUint16(i + 20, true) <= bytes.length) { eocd = i; break; }
  }
  if (eocd < 0) throw new ToolError(missingEnd(bytes));
  try {
    let count = view.getUint16(eocd + 10, true);
    let directorySize = view.getUint32(eocd + 12, true);
    let directoryOffset = view.getUint32(eocd + 16, true);
    let directoryEnd = eocd;
    if (view.getUint16(eocd + 4, true) !== 0 || view.getUint16(eocd + 6, true) !== 0) throw new ToolError('Multi-disk (split) ZIP archives are not supported');
    if ((count === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) && eocd >= 20 && view.getUint32(eocd - 20, true) === 0x07064b50) {
      const record = u64(view, eocd - 12);
      if (view.getUint32(record, true) !== 0x06064b50) throw new ToolError(CORRUPT);
      count = u64(view, record + 32);
      directorySize = u64(view, record + 40);
      directoryOffset = u64(view, record + 48);
      directoryEnd = record;
    }
    // Data placed before the archive (a self-extractor stub) shifts every stored offset by the same amount.
    let shift = 0;
    if (count > 0 && (directoryOffset + 4 > bytes.length || view.getUint32(directoryOffset, true) !== 0x02014b50)) {
      shift = directoryEnd - directorySize - directoryOffset;
      if (directoryOffset + shift < 0 || directoryOffset + shift + 4 > bytes.length || view.getUint32(directoryOffset + shift, true) !== 0x02014b50) throw new ToolError(CORRUPT);
    }

    const entries: ZipEntry[] = [];
    let at = directoryOffset + shift;
    for (let n = 0; n < count; n++) {
      if (view.getUint32(at, true) !== 0x02014b50) throw new ToolError(CORRUPT);
      const flags = view.getUint16(at + 8, true);
      const nameLength = view.getUint16(at + 28, true);
      const extraLength = view.getUint16(at + 30, true);
      const commentLength = view.getUint16(at + 32, true);
      let compressedSize = view.getUint32(at + 20, true);
      let size = view.getUint32(at + 24, true);
      let localOffset = view.getUint32(at + 42, true);
      const extraEnd = at + 46 + nameLength + extraLength;
      if (extraEnd + commentLength > bytes.length) throw new ToolError(CORRUPT);
      // ZIP64 extended information: 8-byte values, present only for the fields that are saturated, in this order.
      for (let field = at + 46 + nameLength; field + 4 <= extraEnd; ) {
        const id = view.getUint16(field, true);
        const length = view.getUint16(field + 2, true);
        if (id === 0x0001) {
          let cursor = field + 4;
          if (size === 0xffffffff) { size = u64(view, cursor); cursor += 8; }
          if (compressedSize === 0xffffffff) { compressedSize = u64(view, cursor); cursor += 8; }
          if (localOffset === 0xffffffff) localOffset = u64(view, cursor);
        }
        field += 4 + length;
      }
      const path = decodeName(bytes.subarray(at + 46, at + 46 + nameLength), (flags & 0x800) !== 0);
      entries.push({
        path,
        directory: path.endsWith('/'),
        size,
        compressedSize,
        method: view.getUint16(at + 10, true),
        crc32: view.getUint32(at + 16, true),
        encrypted: (flags & 1) !== 0,
        modified: dosDateTime(view.getUint16(at + 14, true), view.getUint16(at + 12, true)),
        localOffset: localOffset + shift,
      });
      at = extraEnd + commentLength;
    }
    return entries;
  } catch (error) {
    if (error instanceof RangeError) throw new ToolError(CORRUPT);
    throw error;
  }
}

const METHODS: Record<number, string> = { 0: 'stored', 8: 'deflate', 9: 'deflate64', 12: 'bzip2', 14: 'lzma', 93: 'zstd', 95: 'xz', 99: 'aes' };
const methodName = (method: number): string => METHODS[method] ?? `method ${method}`;

/** Decompress one entry and check it against the size and CRC-32 the archive records. */
export function readZipEntry(bytes: Uint8Array, entry: ZipEntry): Uint8Array {
  if (entry.encrypted) throw new ToolError(`"${entry.path}" is password-protected: open the ZIP with the Password-Protected ZIP tool (zip-password), which asks for the password`);
  if (entry.method !== 0 && entry.method !== 8) throw new ToolError(`"${entry.path}" uses ${methodName(entry.method)} compression; only stored and deflate entries can be extracted`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const header = entry.localOffset;
  if (header + 30 > bytes.length || view.getUint32(header, true) !== 0x04034b50) throw new ToolError(CORRUPT);
  const start = header + 30 + view.getUint16(header + 26, true) + view.getUint16(header + 28, true);
  if (start + entry.compressedSize > bytes.length) throw new ToolError(CORRUPT);
  const packed = bytes.subarray(start, start + entry.compressedSize);
  let content: Uint8Array;
  if (entry.method === 0) content = packed.slice();
  else {
    try {
      // One spare byte, so that data longer than the archive declares is caught by the length check below.
      content = inflateSync(packed, { out: new Uint8Array(entry.size + 1) });
    } catch {
      throw new ToolError(`"${entry.path}" could not be decompressed: its data is corrupt`);
    }
  }
  if (content.length !== entry.size || crc32(content) !== entry.crc32) throw new ToolError(`"${entry.path}" failed its integrity check (size or CRC-32 does not match the archive's record)`);
  return content;
}

const MAX_EXTRACT_BYTES = 1024 ** 3;
const ZIP_ACCEPT = ['.zip', 'application/zip'] as const;

export const zipRead: Engine = {
  id: 'zip-read',
  outputsFiles: true,
  params: {
    input: { type: 'file', description: 'The ZIP archive.', required: true, accept: ZIP_ACCEPT },
    filter: { type: 'string', description: 'Only entries whose full path matches this pattern (* = any characters, ? = one character, case-sensitive), for example "*.txt" or "docs/*". Empty = every entry.', default: '' },
    mode: { type: 'enum', values: ['list', 'extract'], description: 'List the entries or extract them.', required: true },
  },
  run({ input, filter, mode }) {
    const archive = input as FileData;
    const all = readZipDirectory(archive.bytes);
    const pattern = filter === '' ? null : globMatcher(filter);
    const matched = pattern ? all.filter((entry) => pattern(entry.path)) : all;
    let files = matched.filter((entry) => !entry.directory);
    if (pattern && matched.length === 0) throw new ToolError(`No entry matches "${filter}". The archive holds ${all.length} ${all.length === 1 ? 'entry' : 'entries'}; list it with zip-browser to see their paths`);
    if (mode === 'list') {
      const totalSize = files.reduce((sum, entry) => sum + entry.size, 0);
      const totalCompressed = files.reduce((sum, entry) => sum + entry.compressedSize, 0);
      const rows = matched.map((entry) => ({
        path: entry.path,
        directory: entry.directory,
        size: entry.size,
        compressedSize: entry.compressedSize,
        method: methodName(entry.method),
        modified: entry.modified,
        crc32: entry.crc32.toString(16).padStart(8, '0'),
        encrypted: entry.encrypted,
      }));
      const width = maxOf(rows.map((row) => String(row.size).length), 4);
      const packedWidth = maxOf(rows.map((row) => String(row.compressedSize).length), 6);
      const lines = [
        `${archive.name}: ${files.length} ${files.length === 1 ? 'file' : 'files'}, ${matched.length - files.length} ${matched.length - files.length === 1 ? 'folder' : 'folders'}, ${describeSize(totalSize)} uncompressed, ${describeSize(totalCompressed)} compressed`,
        `${'size'.padStart(width)}  ${'packed'.padStart(packedWidth)}  ${'method'.padEnd(8)}  ${'modified'.padEnd(19)}  ${'crc32'.padEnd(8)}  path`,
        ...rows.map((row) => `${String(row.size).padStart(width)}  ${String(row.compressedSize).padStart(packedWidth)}  ${row.method.padEnd(8)}  ${row.modified}  ${row.crc32}  ${row.path}${row.encrypted ? '  [encrypted]' : ''}`),
      ];
      return { text: lines.join('\n'), data: { archive: archive.name, files: files.length, folders: matched.length - files.length, size: totalSize, compressedSize: totalCompressed, entries: rows } };
    }

    // Mac Finder data is left out unless asked for by name, so a ZIP made on a Mac does not give twice the files.
    const macFiles = pattern && isMacMetadata(String(filter)) ? 0 : files.filter((entry) => isMacMetadata(entry.path)).length;
    // An archive of nothing but such files keeps them.
    const skipped = macFiles < files.length ? macFiles : 0;
    if (skipped) files = files.filter((entry) => !isMacMetadata(entry.path));
    if (files.length === 0) throw new ToolError(pattern ? `"${filter}" matches only folders; there is no file to extract` : 'The archive holds no files');
    const totalSize = files.reduce((sum, entry) => sum + entry.size, 0);
    if (totalSize > MAX_EXTRACT_BYTES) throw new ToolError(`These entries unpack to ${formatBytes(totalSize)}, above the ${formatBytes(MAX_EXTRACT_BYTES)} limit; use filter to extract fewer at a time`);
    // Output names are flat. When two entries share a file name, their folders become part of the name.
    const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1);
    const seen = new Map<string, number>();
    for (const entry of files) seen.set(baseName(entry.path), (seen.get(baseName(entry.path)) ?? 0) + 1);
    const taken = new Set<string>();
    const extracted = files.map((entry) => {
      let name = seen.get(baseName(entry.path))! > 1 ? entry.path.replace(/^\/+/, '').replaceAll('/', '_') : baseName(entry.path);
      const [stem, extension] = splitName(name);
      for (let n = 2; taken.has(name); n++) name = `${stem}-${n}${extension}`;
      taken.add(name);
      const bytes = readZipEntry(archive.bytes, entry);
      // Each file gets its real type (from its content, or its extension for text), so a browser can show it.
      return { path: entry.path, name, size: entry.size, file: { name, type: mimeOf({ name, type: '', bytes }), bytes } satisfies FileData };
    });
    const text = [
      `Extracted ${extracted.length} ${extracted.length === 1 ? 'file' : 'files'}, ${describeSize(totalSize)}, from ${archive.name}; sizes and CRC-32 checked`,
      ...(skipped ? [`Left out ${skipped} Mac Finder file${skipped === 1 ? '' : 's'} (__MACOSX/ and ._ names); filter for them by name to get them`] : []),
      ...extracted.map((item) => `${item.path}${item.name === item.path ? '' : ` -> ${item.name}`}  ${item.size} bytes`),
    ].join('\n');
    return { text, data: { archive: archive.name, size: totalSize, skippedMacFiles: skipped, files: extracted.map(({ path, name, size }) => ({ path, name, size })) }, files: extracted.map((item) => item.file) };
  },
};

export const zipCreate: Engine = {
  id: 'zip-create',
  outputsFiles: true,
  params: {
    inputs: { type: 'file', multiple: true, description: 'The files to put in the archive.', required: true },
    name: { type: 'string', description: 'File name of the archive; ".zip" is added when missing.', default: 'archive.zip' },
    folder: { type: 'string', description: 'Optional folder inside the archive to place the files in, for example "docs" or "a/b".', default: '' },
    level: { type: 'number', description: 'Deflate level: 0 stores without compressing, 9 is smallest and slowest.', default: 6 },
  },
  run({ inputs, name, folder, level }) {
    const files = inputs as FileData[];
    wholeNumber(level, 'level', 0, 9);
    const archiveName = String(name).trim();
    if (archiveName === '' || /[/\\\0]/.test(archiveName)) throw new ToolError('name must be a file name without slashes, for example "photos.zip"');
    const prefix = String(folder).trim().replaceAll('\\', '/').replace(/\/{2,}/g, '/').replace(/^\/|\/$/g, '');
    if (prefix.split('/').some((part) => part === '..' || part === '.')) throw new ToolError('folder must not contain "." or ".." segments');
    // A fixed timestamp (the earliest ZIP can hold) keeps the output identical for identical inputs.
    const mtime = new Date(1980, 0, 1, 0, 0, 0);
    const tree: Zippable = {};
    const entries: { name: string; path: string; size: number }[] = [];
    const taken = new Set<string>();
    for (const file of files) {
      const safe = file.name.replaceAll('\\', '/').split('/').filter((part) => part !== '' && part !== '.' && part !== '..').join('/') || 'file';
      const [stem, extension] = splitName(safe);
      let path = prefix ? `${prefix}/${safe}` : safe;
      for (let n = 2; taken.has(path); n++) path = `${prefix ? `${prefix}/` : ''}${stem}-${n}${extension}`;
      taken.add(path);
      // A ZIP entry records its path's length in 16 bits.
      const pathBytes = new TextEncoder().encode(path).length;
      if (pathBytes > 65_535) {
        throw new ToolError(`The path of "${file.name.length > 60 ? `${file.name.slice(0, 60)}…` : file.name}" inside the archive would be ${pathBytes.toLocaleString('en-US')} bytes; a ZIP entry's path can be at most 65,535 bytes (UTF-8), so shorten ${prefix ? '"folder" or ' : ''}the file name`);
      }
      tree[path] = [file.bytes, { level: level as 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9, mtime }];
      entries.push({ name: file.name, path, size: file.bytes.length });
    }
    const bytes = zipSync(tree);
    const outName = /\.zip$/i.test(archiveName) ? archiveName : `${archiveName}.zip`;
    const total = entries.reduce((sum, entry) => sum + entry.size, 0);
    const text = [
      `${outName}: ${entries.length} ${entries.length === 1 ? 'file' : 'files'}, ${describeSize(total)} -> ${describeSize(bytes.length)}`,
      ...entries.map((entry) => `${entry.path}  ${entry.size} bytes`),
    ].join('\n');
    return { text, data: { name: outName, size: bytes.length, uncompressedSize: total, entries }, files: [{ name: outName, type: 'application/zip', bytes }] };
  },
};
