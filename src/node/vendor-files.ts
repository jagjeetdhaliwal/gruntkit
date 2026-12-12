// Files the heavier tools fetch instead of shipping (LibreDWG, the SoundFont, the fontTools wheel,
// the DB-IP tables), on the command line and MCP server: used from the cache folder or a
// checkout's vendor-build/ when there, otherwise downloaded once from gruntkit.com/vendor/ and
// kept in the cache. Every file is checked against its pinned size and SHA-256 before use.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { UnsupportedError } from '../errors.ts';
import { vendorPath, type VendorFile } from '../engines/heavy/vendor.ts';

/** Where the site's vendor files are downloaded from. */
export const VENDOR_ORIGIN = 'https://gruntkit.com';

/** ~/.cache/gruntkit/<set>/<version>/ (or under $XDG_CACHE_HOME, or %LOCALAPPDATA% on Windows), for a file or a set and version. */
export function vendorCacheDir(file: Pick<VendorFile, 'set' | 'version'> | string, version?: string): string {
  const [set, ver] = typeof file === 'string' ? [file, version!] : [file.set, file.version];
  const base = process.env.XDG_CACHE_HOME || (process.platform === 'win32' && process.env.LOCALAPPDATA) || join(homedir(), '.cache');
  return join(base, 'gruntkit', set, ver);
}

const checkoutDir = (file: VendorFile) => fileURLToPath(new URL(`../../vendor-build/${file.set}/${file.version}/`, import.meta.url));
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const unpack = (file: VendorFile & { stored?: boolean }, stored: Uint8Array) => (file.served.endsWith('.gz') && !file.stored ? new Uint8Array(gunzipSync(stored)) : stored);
const good = (file: VendorFile, bytes: Uint8Array) => bytes.length === file.size && sha256(bytes) === file.sha256;

/**
 * One pinned file, unpacked: from the cache folder or vendor-build/ when a good copy is there, otherwise
 * downloaded and kept in the cache folder. `about` says what needs it, for messages.
 */
export async function vendorBytes(file: VendorFile & { stored?: boolean }, about: string, dirs: string[] = [vendorCacheDir(file), checkoutDir(file)]): Promise<Uint8Array> {
  for (const dir of dirs) {
    const path = join(dir, file.served);
    if (!existsSync(path)) continue;
    const bytes = unpack(file, new Uint8Array(await readFile(path)));
    if (good(file, bytes)) return bytes;
  }
  const mb = (file.size / 1024 / 1024).toFixed(1);
  if (process.env.GRUNTKIT_NO_DOWNLOAD) {
    throw new UnsupportedError(`This tool needs ${about} (${file.name}, ${mb} MB), which is downloaded on first use, but GRUNTKIT_NO_DOWNLOAD is set. Put ${file.served} in ${vendorCacheDir(file)}`);
  }
  const url = `${VENDOR_ORIGIN}${vendorPath(file)}`;
  process.stderr.write(`Downloading ${about} (${file.name}, ${mb} MB, once; kept in ${vendorCacheDir(file)})…\n`);
  let stored: Uint8Array;
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    stored = new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    throw new UnsupportedError(`This tool needs ${about}, which could not be downloaded from ${url} (${(error as Error).message})`);
  }
  let bytes: Uint8Array;
  try {
    bytes = unpack(file, stored);
  } catch {
    throw new UnsupportedError(`The download of ${file.name} for ${about} was damaged, so it was not used`);
  }
  if (!good(file, bytes)) throw new UnsupportedError(`The download of ${file.name} for ${about} did not match its pinned size and SHA-256, so it was not used`);
  const dir = vendorCacheDir(file);
  mkdirSync(dir, { recursive: true });
  const temporary = join(dir, `${file.served}.${process.pid}.part`);
  writeFileSync(temporary, stored);
  renameSync(temporary, join(dir, file.served));
  return bytes;
}

/** A pinned file served as it is stored (not gzipped), with what it is for messages. */
export interface PinnedFile { set: string; version: string; name: string; size: number; sha256: string; about: string }

/** The same as vendorBytes, for a file described as a PinnedFile: pinned and returned as stored, even when gzipped. */
export const pinnedVendorFile = (file: PinnedFile, dirs?: string[]): Promise<Uint8Array> =>
  vendorBytes({ set: file.set, version: file.version, name: file.name, served: file.name, size: file.size, sha256: file.sha256, stored: true }, file.about, dirs);
