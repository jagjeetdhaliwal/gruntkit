import { gzipSync } from 'fflate';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { describeSize, formatBytes, splitName } from '../files/util.ts';
import { globMatcher } from '../patterns.ts';
import { compressionOf, decompress, gunzipAll } from './decompress.ts';
import { maxOf } from '../extremes.ts';
import { isMacMetadata } from '../files/zip.ts';

// TAR (POSIX ustar, with pax and GNU long-name extensions) and gzip.

export interface TarEntry { path: string; size: number; type: 'file' | 'directory' | 'symlink' | 'hardlink' | 'other'; mode: number; mtime: number; link: string; offset: number }

const decoder = new TextDecoder();
const field = (block: Uint8Array, start: number, length: number) => {
  const slice = block.subarray(start, start + length);
  const end = slice.indexOf(0);
  return decoder.decode(end < 0 ? slice : slice.subarray(0, end));
};

/** Numeric header fields are octal text, or big-endian binary when the first byte has its top bit set (GNU). */
function number(block: Uint8Array, start: number, length: number): number {
  if (block[start]! & 0x80) {
    let value = block[start]! & 0x7f;
    for (let i = 1; i < length; i++) value = value * 256 + block[start + i]!;
    return value;
  }
  const text = field(block, start, length).trim();
  return text === '' ? 0 : parseInt(text, 8);
}

function parsePax(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  let at = 0;
  const bytes = new TextEncoder().encode(text);
  while (at < bytes.length) {
    const space = bytes.indexOf(0x20, at);
    if (space < 0) break;
    const length = Number(decoder.decode(bytes.subarray(at, space)));
    if (!length) break;
    const record = decoder.decode(bytes.subarray(space + 1, at + length - 1));
    const eq = record.indexOf('=');
    if (eq > 0) out[record.slice(0, eq)] = record.slice(eq + 1);
    at += length;
  }
  return out;
}

export function isGzip(bytes: Uint8Array): boolean {
  return bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/** Every member of a .gz file, checked against its CRC-32 and length trailers. */
export function gunzip(bytes: Uint8Array, name: string): Uint8Array {
  return gunzipAll(bytes, name);
}

export function readTar(bytes: Uint8Array): TarEntry[] {
  const entries: TarEntry[] = [];
  let at = 0;
  let pax: Record<string, string> = {};
  let globalPax: Record<string, string> = {};
  let longName = '';
  let longLink = '';
  if (bytes.length < 512) throw new ToolError('This is not a TAR archive (it is shorter than one 512-byte header)');
  while (at + 512 <= bytes.length) {
    const header = bytes.subarray(at, at + 512);
    if (header.every((b) => b === 0)) break;
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : header[i]!;
    if (sum !== number(header, 148, 8)) throw new ToolError(at === 0 ? 'This is not a TAR archive (the first header\'s checksum does not match)' : `The TAR archive is corrupt at byte ${at}`);
    const size = number(header, 124, 12);
    const flag = String.fromCharCode(header[156]!);
    const dataStart = at + 512;
    if (dataStart + size > bytes.length) throw new ToolError('The TAR archive is truncated');
    const data = bytes.subarray(dataStart, dataStart + size);
    at = dataStart + Math.ceil(size / 512) * 512;
    if (flag === 'x') { pax = parsePax(decoder.decode(data)); continue; }
    if (flag === 'g') { globalPax = { ...globalPax, ...parsePax(decoder.decode(data)) }; continue; }
    if (flag === 'L') { longName = field(data, 0, data.length); continue; }
    if (flag === 'K') { longLink = field(data, 0, data.length); continue; }
    const ustar = field(header, 257, 5) === 'ustar';
    const prefix = ustar ? field(header, 345, 155) : '';
    const meta = { ...globalPax, ...pax };
    let path = meta.path ?? (longName || (prefix ? `${prefix}/${field(header, 0, 100)}` : field(header, 0, 100)));
    const type = flag === '0' || flag === '\0' || flag === '7' ? 'file' : flag === '5' ? 'directory' : flag === '2' ? 'symlink' : flag === '1' ? 'hardlink' : 'other';
    if (type === 'file' && path.endsWith('/')) path = path.replace(/\/+$/, '');
    entries.push({
      path: type === 'directory' && !path.endsWith('/') ? `${path}/` : path,
      size: meta.size !== undefined ? Number(meta.size) : size,
      type,
      mode: number(header, 100, 8),
      mtime: meta.mtime !== undefined ? Number(meta.mtime) : number(header, 136, 12),
      link: meta.linkpath ?? (longLink || field(header, 157, 100)),
      offset: dataStart,
    });
    pax = {};
    longName = '';
    longLink = '';
  }
  return entries;
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const isoTime = (seconds: number) => {
  const d = new Date(seconds * 1000);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
};
const modeString = (mode: number, type: string) => (type === 'directory' ? 'd' : type === 'symlink' ? 'l' : type === 'hardlink' ? 'h' : '-')
  + [6, 3, 0].map((shift) => `${mode >> shift & 4 ? 'r' : '-'}${mode >> shift & 2 ? 'w' : '-'}${mode >> shift & 1 ? 'x' : '-'}`).join('');


/** Flat output names; when two entries share a file name, their folders become part of the name. */
export function flatNames(paths: string[]): string[] {
  const base = (p: string) => p.slice(p.lastIndexOf('/') + 1);
  const counts = new Map<string, number>();
  for (const p of paths) counts.set(base(p), (counts.get(base(p)) ?? 0) + 1);
  const taken = new Set<string>();
  return paths.map((p) => {
    let name = counts.get(base(p))! > 1 ? p.replace(/^\/+/, '').replaceAll('/', '_') : base(p);
    const [stem, ext] = splitName(name);
    for (let n = 2; taken.has(name); n++) name = `${stem}-${n}${ext}`;
    taken.add(name);
    return name;
  });
}

const MAX_EXTRACT = 1024 ** 3;

/**
 * The listing or the extracted files of a TAR archive already decompressed. `compression` names the
 * compression it came in ("gzip", "xz", "bzip2"), or is empty for a plain TAR.
 */
/** Reads the TAR, naming the format when the bytes are another one people mistake for it. */
function readTarOf(tar: Uint8Array, compression: string): TarEntry[] {
  try {
    return readTar(tar);
  } catch (error) {
    if (!(error instanceof ToolError) || !/^This is not a TAR archive/.test(error.message)) throw error;
    if (tar[0] === 0x50 && tar[1] === 0x4b && !compression) throw new ToolError('This is a ZIP archive, not a TAR: open it with Extract ZIP File (zip-extract)');
    if (compression === 'gzip') throw new ToolError('This is a gzip-compressed file, not a TAR: unpack it with Gzip Compress and Decompress (gzip-tool)');
    if (compression) throw new ToolError(`This is a ${compression}-compressed file, not a TAR: unpack it with Open XZ and BZ2 Files (xz-bz2-extract)`);
    throw error;
  }
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "2 files, 1 folder, 1 link" */
function tally(entries: TarEntry[]): string {
  const of = (type: TarEntry['type']) => entries.filter((e) => e.type === type).length;
  const links = of('symlink') + of('hardlink');
  return [count(of('file'), 'file', 'files'), count(of('directory'), 'folder', 'folders'), links && count(links, 'link', 'links'), of('other') && count(of('other'), 'other entry', 'other entries')].filter(Boolean).join(', ');
}

/** Where a link points, the way tar -tv shows it. */
const linkText = (e: TarEntry) => (e.type === 'hardlink' ? ` link to ${e.link}` : e.link ? ` -> ${e.link}` : '');

export function tarResult(file: FileData, tar: Uint8Array, compression: string, mode: unknown, filter: unknown) {
  const all = readTarOf(tar, compression);
  if (all.length === 0) throw new ToolError('The TAR archive is empty');
  const pattern = filter ? globMatcher(String(filter)) : null;
  const chosen = pattern ? all.filter((e) => pattern(e.path)) : all;
  if (pattern && chosen.length === 0) throw new ToolError(`No entry matches "${filter}"`);
  const compressed = compression ? { compressed: true, compression } : { compressed: false };
  const sizeOf = (entries: TarEntry[]) => entries.reduce((s, e) => s + (e.type === 'file' ? e.size : 0), 0);
  if (mode === 'list') {
    const head = `${file.name}: ${compression ? `${compression}-compressed TAR, ` : 'TAR, '}${tally(chosen)}, ${describeSize(sizeOf(chosen))}; times in UTC`;
    const width = maxOf(chosen.map((e) => String(e.size).length), 4);
    const lines = chosen.map((e) => `${modeString(e.mode, e.type)}  ${String(e.type === 'file' ? e.size : 0).padStart(width)}  ${isoTime(e.mtime)}  ${e.path}${linkText(e)}`);
    return { text: [head, ...lines].join('\n'), data: { ...compressed, entries: chosen.map(({ offset, ...rest }) => ({ ...rest, modified: isoTime(rest.mtime) })) } };
  }
  // A hard link is extracted as a copy of the file it links to, as tar -x gives it the same content.
  const byPath = new Map(all.filter((e) => e.type === 'file').map((e) => [e.path.replace(/^\.\//, ''), e]));
  const targetOf = (e: TarEntry) => (e.type === 'hardlink' ? byPath.get(e.link.replace(/^\.\//, '')) : e.type === 'file' ? e : undefined);
  let files = chosen.filter((e) => targetOf(e));
  // Mac Finder data ("._name" AppleDouble files) is left out unless asked for by name.
  const mac = pattern && isMacMetadata(String(filter)) ? 0 : files.filter((e) => isMacMetadata(e.path)).length;
  const skippedMac = mac < files.length ? mac : 0;
  if (skippedMac) files = files.filter((e) => !isMacMetadata(e.path));
  const symlinks = chosen.filter((e) => e.type === 'symlink');
  const brokenLinks = chosen.filter((e) => e.type === 'hardlink' && !targetOf(e));
  if (files.length === 0) throw new ToolError('There are no files to extract (only folders or links)');
  const total = files.reduce((s, e) => s + targetOf(e)!.size, 0);
  if (total > MAX_EXTRACT) throw new ToolError(`These files unpack to ${formatBytes(total)}, above the ${formatBytes(MAX_EXTRACT)} limit; use filter to extract fewer`);
  const names = flatNames(files.map((e) => e.path));
  const out = files.map((e, i) => {
    const source = targetOf(e)!;
    return { name: names[i]!, type: 'application/octet-stream', bytes: tar.slice(source.offset, source.offset + source.size) };
  });
  const head = `${file.name}: ${compression ? `${compression}-compressed TAR, ` : 'TAR, '}extracted ${count(files.length, 'file', 'files')}, ${describeSize(total)}`;
  const notes = [
    skippedMac && `left out ${count(skippedMac, 'Mac Finder file', 'Mac Finder files')} (._ names); filter for them by name to get them`,
    symlinks.length && `skipped ${count(symlinks.length, 'symbolic link', 'symbolic links')}, which cannot be downloaded: ${symlinks.slice(0, 5).map((e) => `${e.path} -> ${e.link}`).join(', ')}${symlinks.length > 5 ? ', ...' : ''}`,
    brokenLinks.length && `skipped ${count(brokenLinks.length, 'hard link', 'hard links')} to a file not in the archive: ${brokenLinks.slice(0, 5).map((e) => `${e.path} -> ${e.link}`).join(', ')}`,
  ].filter(Boolean) as string[];
  return {
    text: [head, ...notes, ...files.map((e, i) => `${e.path}${names[i] === e.path ? '' : ` -> ${names[i]}`}  ${targetOf(e)!.size} bytes${e.type === 'hardlink' ? ` (hard link to ${e.link})` : ''}`)].join('\n'),
    data: { ...compressed, files: files.map((e, i) => ({ path: e.path, name: names[i], size: targetOf(e)!.size, ...(e.type === 'hardlink' ? { linkTo: e.link } : {}) })), skipped: { macFiles: skippedMac, symlinks: symlinks.map((e) => ({ path: e.path, link: e.link })), hardlinks: brokenLinks.map((e) => ({ path: e.path, link: e.link })) } },
    files: out,
  };
}

export const tarRead: Engine = {
  id: 'tar-read',
  outputsFiles: true,
  params: {
    input: { type: 'file', description: 'A .tar, .tar.gz or .tgz archive (.tar.xz and .tar.bz2 too).', required: true, accept: ['.tar', '.tgz', '.gz', '.txz', '.xz', '.tbz2', '.bz2', 'application/x-tar', 'application/gzip', 'application/x-xz', 'application/x-bzip2'] },
    mode: { type: 'enum', values: ['list', 'extract'], description: 'List the entries or extract the files.', default: 'extract' },
    filter: { type: 'string', description: 'Only entries whose path matches this pattern (* any characters, ? one), such as "*.txt" or "src/*". Empty = all.', default: '' },
  },
  async run({ input, mode, filter }) {
    const file = input as FileData;
    const kind = compressionOf(file.bytes);
    const tar = kind ? await decompress(file.bytes, file.name, kind) : file.bytes;
    return tarResult(file, tar, kind ?? '', mode, filter);
  },
};

// ------------------------------------------------------------------- writing

const enc = new TextEncoder();
const FIXED_MTIME = 946684800; // 2000-01-01T00:00:00Z: the same input always gives the same archive.

function octal(target: Uint8Array, start: number, length: number, value: number): void {
  target.set(enc.encode(value.toString(8).padStart(length - 1, '0')), start);
}

function header(path: string, size: number, type: '0' | '5' | 'x', mode: number): Uint8Array {
  const block = new Uint8Array(512);
  let name = path;
  let prefix = '';
  const bytes = enc.encode(path);
  if (bytes.length > 100) {
    // Split at a slash so the name fits ustar's 155 + 100 bytes; otherwise the caller adds a pax header.
    const cut = path.lastIndexOf('/', path.length - 2);
    if (cut > 0 && enc.encode(path.slice(0, cut)).length <= 155 && enc.encode(path.slice(cut + 1)).length <= 100) { prefix = path.slice(0, cut); name = path.slice(cut + 1); }
    else name = path.slice(0, 99);
  }
  block.set(enc.encode(name).subarray(0, 100), 0);
  octal(block, 100, 8, mode);
  octal(block, 108, 8, 0);
  octal(block, 116, 8, 0);
  octal(block, 124, 12, size);
  octal(block, 136, 12, FIXED_MTIME);
  block.fill(32, 148, 156);
  block[156] = type.charCodeAt(0);
  block.set(enc.encode('ustar\x0000'), 257);
  block.set(enc.encode(prefix).subarray(0, 155), 345);
  let sum = 0;
  for (const b of block) sum += b;
  block.set(enc.encode(`${sum.toString(8).padStart(6, '0')}\0 `), 148);
  return block;
}

const fitsUstar = (path: string) => {
  const bytes = enc.encode(path);
  if (bytes.length <= 100) return true;
  const cut = path.lastIndexOf('/', path.length - 2);
  return cut > 0 && enc.encode(path.slice(0, cut)).length <= 155 && enc.encode(path.slice(cut + 1)).length <= 100;
};

function paxRecord(key: string, value: string): string {
  const body = ` ${key}=${value}\n`;
  const size = enc.encode(body).length;
  let length = size + 1;
  while (String(length).length + size !== length) length = String(length).length + size;
  return `${length}${body}`;
}

export function writeTar(files: { path: string; bytes: Uint8Array }[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const folders = new Set<string>();
  const pad = (size: number) => new Uint8Array((512 - (size % 512)) % 512);
  const add = (path: string, bytes: Uint8Array, type: '0' | '5') => {
    if (!fitsUstar(path)) {
      const pax = enc.encode(paxRecord('path', path));
      parts.push(header('PaxHeader', pax.length, 'x', 0o644), pax, pad(pax.length));
    }
    parts.push(header(path, bytes.length, type, type === '5' ? 0o755 : 0o644), bytes, pad(bytes.length));
  };
  for (const file of files) {
    const segments = file.path.split('/');
    for (let i = 1; i < segments.length; i++) {
      const dir = `${segments.slice(0, i).join('/')}/`;
      if (!folders.has(dir)) { folders.add(dir); add(dir, new Uint8Array(0), '5'); }
    }
    add(file.path, file.bytes, '0');
  }
  parts.push(new Uint8Array(1024));
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export function safePath(name: string): string {
  return name.replaceAll('\\', '/').split('/').filter((part) => part !== '' && part !== '.' && part !== '..').join('/') || 'file';
}

export const tarCreate: Engine = {
  id: 'tar-create',
  outputsFiles: true,
  params: {
    inputs: { type: 'file', multiple: true, description: 'The files to pack.', required: true },
    name: { type: 'string', description: 'Archive name, without the extension.', default: 'archive' },
    folder: { type: 'string', description: 'Folder inside the archive to put the files in, such as "myapp-1.0" (the usual layout for source releases). Empty = top level.', default: '' },
    compression: { type: 'enum', values: ['gzip', 'none'], description: 'gzip makes a .tar.gz; none a plain .tar.', default: 'gzip' },
    level: { type: 'number', description: 'gzip level, 1 (fastest) to 9 (smallest).', default: 9 },
  },
  run({ inputs, name, folder, compression, level }) {
    const files = inputs as FileData[];
    if (!Number.isInteger(level) || level < 1 || level > 9) throw new ToolError('level must be a whole number from 1 to 9');
    const base = String(name).trim().replace(/\.(tar\.gz|tgz|tar)$/i, '') || 'archive';
    if (/[/\\]/.test(base)) throw new ToolError('name must be a file name without slashes');
    const prefix = String(folder).trim() ? safePath(String(folder).trim()) : '';
    const taken = new Set<string>();
    const entries = files.map((f) => {
      let path = (prefix ? `${prefix}/` : '') + safePath(f.name);
      const [stem, ext] = splitName(path);
      for (let n = 2; taken.has(path); n++) path = `${stem}-${n}${ext}`;
      taken.add(path);
      return { path, bytes: f.bytes };
    });
    const tar = writeTar(entries);
    const gz = compression === 'gzip';
    const bytes = gz ? gzipSync(tar, { level: level as 1, mtime: 0 }) : tar;
    const outName = `${base}${gz ? '.tar.gz' : '.tar'}`;
    const total = entries.reduce((s, e) => s + e.bytes.length, 0);
    return {
      text: [`${outName}: ${entries.length} file${entries.length === 1 ? '' : 's'}, ${describeSize(total)} -> ${describeSize(bytes.length)}`, ...entries.map((e) => `${e.path}  ${e.bytes.length} bytes`)].join('\n'),
      data: { name: outName, size: bytes.length, entries: entries.map((e) => ({ path: e.path, size: e.bytes.length })) },
      files: [{ name: outName, type: gz ? 'application/gzip' : 'application/x-tar', bytes }],
    };
  },
};

// ---------------------------------------------------------------------- gzip

function gzipName(bytes: Uint8Array): string | undefined {
  const flags = bytes[3]!;
  if (!(flags & 8)) return undefined;
  let at = 10;
  if (flags & 4) at += 2 + (bytes[10]! | (bytes[11]! << 8));
  const end = bytes.indexOf(0, at);
  if (end < 0) return undefined;
  // FNAME is Latin-1 by the specification, but gzip on macOS and Linux stores the name's own bytes, which are UTF-8.
  const raw = bytes.subarray(at, end);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    return Array.from(raw, (b) => String.fromCharCode(b)).join('');
  }
}

export const gzipTool: Engine = {
  id: 'gzip',
  outputsFiles: true,
  params: {
    input: { type: 'file', description: 'compress: any file. decompress: a .gz file.', required: true },
    mode: { type: 'enum', values: ['auto', 'compress', 'decompress'], description: 'auto decompresses gzip files and compresses everything else.', default: 'auto' },
    level: { type: 'number', description: 'compress: 1 (fastest) to 9 (smallest).', default: 9 },
  },
  run({ input, mode, level }) {
    const file = input as FileData;
    const decompress = mode === 'decompress' || (mode === 'auto' && isGzip(file.bytes));
    if (decompress) {
      if (!isGzip(file.bytes)) throw new ToolError(`${file.name} is not gzip data (it does not start with 1f 8b)`);
      const bytes = gunzip(file.bytes, file.name);
      const stored = gzipName(file.bytes)?.replace(/^.*[\\/]/, '');
      const name = stored || (/\.t?gz$/i.test(file.name) ? file.name.replace(/\.gz$/i, '').replace(/\.tgz$/i, '.tar') : `${file.name}.out`);
      return {
        text: `${file.name} -> ${name}: ${describeSize(file.bytes.length)} -> ${describeSize(bytes.length)}${stored ? ' (name stored in the file)' : ''}`,
        data: { mode: 'decompress', name, size: bytes.length, compressedSize: file.bytes.length },
        files: [{ name, type: 'application/octet-stream', bytes }],
      };
    }
    if (!Number.isInteger(level) || level < 1 || level > 9) throw new ToolError('level must be a whole number from 1 to 9');
    // The name is stored as UTF-8 bytes, as gzip on macOS and Linux does; fflate writes one byte per character.
    const filename = String.fromCharCode(...enc.encode(file.name));
    const bytes = gzipSync(file.bytes, { level: level as 1, mtime: 0, filename });
    const name = `${file.name}.gz`;
    const ratio = file.bytes.length ? Math.round((bytes.length / file.bytes.length) * 1000) / 10 : 0;
    return {
      text: `${file.name} -> ${name}: ${describeSize(file.bytes.length)} -> ${describeSize(bytes.length)} (${ratio}% of the original${ratio > 100 ? '; very small files grow, as gzip adds a header and checksum' : ''})`,
      data: { mode: 'compress', name, size: bytes.length, originalSize: file.bytes.length },
      files: [{ name, type: 'application/gzip', bytes }],
    };
  },
};
