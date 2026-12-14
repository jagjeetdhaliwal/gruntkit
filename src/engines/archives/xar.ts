// A reader for XAR archives (macOS .pkg installers and .xar files), which the libarchive WebAssembly
// build cannot open (it is built without libxml2). The layout, from the xar project's format notes:
// a 28-byte big-endian header ("xar!", header size, version, compressed and uncompressed TOC
// lengths, checksum algorithm), a zlib-compressed XML table of contents, then the heap, which holds
// each file's data at the offset and length the TOC gives, zlib, bzip2 or xz compressed or stored.
import { Unzlib } from 'fflate';
import { ToolError, type FileData } from '../../registry.ts';
import { readXml, type Element } from '../data/xml.ts';
import { formatBytes } from '../files/util.ts';
import { decompress } from './decompress.ts';
import type { ArchiveItem } from './libarchive.ts';

const kids = (el: Element) => el.children.filter((c): c is Element => c.type === 'element');
const child = (el: Element | undefined, name: string) => (el ? kids(el).find((c) => c.name === name) : undefined);
const text = (el: Element | undefined): string => (el ? el.children.map((c) => (c.type === 'element' ? text(c) : c.type === 'text' || c.type === 'cdata' ? (c.type === 'cdata' ? c.raw.slice(9, -3) : c.raw) : '')).join('') : '');
const decode = (s: string) => s.replace(/&(lt|gt|amp|quot|apos|#x[0-9a-f]+|#\d+);/gi, (_, e: string) => (e === 'lt' ? '<' : e === 'gt' ? '>' : e === 'amp' ? '&' : e === 'quot' ? '"' : e === 'apos' ? "'" : String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)))));
const number = (el: Element | undefined) => (el ? Number(text(el).trim()) : NaN);

/** zlib data, refused once it passes `limit` bytes. */
function unzlib(bytes: Uint8Array, limit: number, name: string): Uint8Array {
  const parts: Uint8Array[] = [];
  let size = 0;
  const stream = new Unzlib((chunk) => {
    size += chunk.length;
    if (size > limit) throw new ToolError(`${name} holds more data than its table of contents says`);
    parts.push(chunk);
  });
  try {
    if (bytes.length === 0) stream.push(bytes, true);
    for (let at = 0; at < bytes.length; at += 16384) stream.push(bytes.subarray(at, at + 16384), at + 16384 >= bytes.length);
  } catch (error) {
    if (error instanceof ToolError) throw error;
    throw new ToolError(`${name} is damaged: its zlib data does not decompress`);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

const DIGESTS: Record<string, string> = { sha1: 'SHA-1', sha256: 'SHA-256', sha512: 'SHA-512' };

/** The entries of a XAR archive, in TOC order; see readArchive for the options. */
export async function readXar(file: FileData, options: { extract: boolean; want?: (path: string) => boolean }, maxExtract: number): Promise<ArchiveItem[]> {
  const bytes = file.bytes;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 28) throw new ToolError(`${file.name} is truncated: a XAR header is 28 bytes`);
  const headerSize = view.getUint16(4);
  const tocLength = Number(view.getBigUint64(8));
  const tocSize = Number(view.getBigUint64(16));
  if (headerSize < 28 || headerSize + tocLength > bytes.length) throw new ToolError(`${file.name} is truncated or damaged: its table of contents runs past the end of the file`);
  if (tocSize > 64 * 1024 * 1024) throw new ToolError(`${file.name} has a table of contents of ${formatBytes(tocSize)}, more than this reader takes`);
  const toc = new TextDecoder().decode(unzlib(bytes.subarray(headerSize, headerSize + tocLength), tocSize, `${file.name}'s table of contents`));
  let root: Element;
  try { root = readXml(toc).root; } catch { throw new ToolError(`${file.name} is damaged: its table of contents is not valid XML`); }
  const tocEl = child(root, 'toc');
  if (root.name !== 'xar' || !tocEl) throw new ToolError(`${file.name} is damaged: its table of contents has no <toc>`);
  const heap = headerSize + tocLength;
  const items: ArchiveItem[] = [];
  let total = 0;
  const walk = async (el: Element, prefix: string) => {
    for (const entry of kids(el).filter((c) => c.name === 'file')) {
      const name = decode(text(child(entry, 'name'))).replace(/\\/g, '/');
      const path = prefix + name;
      const kind = text(child(entry, 'type')).trim();
      const modified = Date.parse(text(child(entry, 'mtime')).trim());
      const mtime = Number.isFinite(modified) ? { mtime: modified / 1000 } : {};
      if (kind === 'directory') {
        items.push({ path: `${path}/`, type: 'directory', size: 0, ...mtime });
        await walk(entry, `${path}/`);
        continue;
      }
      const data = child(entry, 'data');
      const size = kind === 'file' ? (data ? number(child(data, 'size')) : 0) : 0;
      const item: ArchiveItem = { path, type: kind === 'file' ? 'file' : kind === 'symlink' ? 'symlink' : 'other', size: Number.isFinite(size) ? size : 0, ...mtime };
      // An empty file has no <data> element.
      if (item.type === 'file' && !data && options.extract && (options.want?.(path) ?? true)) item.bytes = new Uint8Array(0);
      if (item.type === 'file' && data && options.extract && (options.want?.(path) ?? true)) {
        const offset = number(child(data, 'offset'));
        const length = number(child(data, 'length'));
        if (!(Number.isSafeInteger(offset) && Number.isSafeInteger(length) && Number.isSafeInteger(size) && offset >= 0 && length >= 0 && size >= 0) || heap + offset + length > bytes.length) {
          throw new ToolError(`${file.name} is truncated or damaged: the data of ${path} lies outside the file`);
        }
        total += size;
        if (total > maxExtract) throw new ToolError(`These files unpack to more than ${formatBytes(maxExtract)}; use filter to extract fewer`);
        const stored = bytes.subarray(heap + offset, heap + offset + length);
        const encoding = child(data, 'encoding')?.attributes.find((a) => a.name === 'style')?.value ?? 'application/octet-stream';
        let out: Uint8Array;
        if (encoding === 'application/octet-stream') out = stored.slice();
        else if (encoding === 'application/x-gzip' || encoding === 'application/zlib') out = unzlib(stored, size, `${file.name} (${path})`);
        else if (encoding === 'application/x-bzip2') out = await decompress(stored, `${file.name} (${path})`, 'bzip2', size);
        else if (encoding === 'application/x-xz' || encoding === 'application/x-lzma') out = await decompress(stored, `${file.name} (${path})`, 'xz', size);
        else throw new ToolError(`${file.name} stores ${path} with ${encoding}, which this reader does not decode`);
        if (out.length !== size) throw new ToolError(`${file.name} is damaged: ${path} unpacks to ${out.length} bytes, not the ${size} its table of contents gives`);
        const check = child(data, 'extracted-checksum');
        const algorithm = DIGESTS[check?.attributes.find((a) => a.name === 'style')?.value.toLowerCase() ?? ''];
        if (check && algorithm && globalThis.crypto?.subtle) {
          const digest = new Uint8Array(await crypto.subtle.digest(algorithm, out as Uint8Array<ArrayBuffer>));
          const hex = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
          if (hex !== text(check).trim().toLowerCase()) throw new ToolError(`${file.name} is damaged: the checksum of ${path} does not match`);
        }
        item.bytes = out;
      }
      items.push(item);
    }
  };
  await walk(tocEl, '');
  if (items.length === 0) throw new ToolError(`${file.name} (XAR) holds no entries`);
  return items;
}
