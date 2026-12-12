// Data files the website serves from /vendor/<set>/<version>/ (R2), fetched by the command line and
// MCP server the same way: from the first local folder that has a copy (the cache, then vendor-build/
// in a checkout), otherwise downloaded once from gruntkit.com into the cache folder
// ($XDG_CACHE_HOME/gruntkit/<set>/<version>/, ~/.cache/... or %LOCALAPPDATA%\gruntkit\...). Every copy
// is checked against the size and SHA-256 pinned in the source before use. GRUNTKIT_NO_DOWNLOAD=1
// forbids the download.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { UnsupportedError } from '../errors.ts';

export interface PinnedFile {
  /** The /vendor/<set>/ folder, such as "fonttools". */
  set: string;
  version: string;
  name: string;
  size: number;
  sha256: string;
  /** What it is, for messages: "the fontTools wheel (MIT, 1.1 MB)". */
  about: string;
}

export const VENDOR_ORIGIN = 'https://gruntkit.com';

export function vendorCacheDir(set: string, version: string): string {
  const base = process.env.XDG_CACHE_HOME || (process.platform === 'win32' && process.env.LOCALAPPDATA) || join(homedir(), '.cache');
  return join(base, 'gruntkit', set, version);
}

const defaultDirs = (file: PinnedFile) => [vendorCacheDir(file.set, file.version), fileURLToPath(new URL(`../../vendor-build/${file.set}/${file.version}/`, import.meta.url))];
const matches = (file: PinnedFile, bytes: Uint8Array) => bytes.length === file.size && createHash('sha256').update(bytes).digest('hex') === file.sha256;

/** The file's bytes, checked: from a local copy, or downloaded once and kept in the cache. */
export async function pinnedVendorFile(file: PinnedFile, dirs: string[] = defaultDirs(file)): Promise<Uint8Array> {
  for (const dir of dirs) {
    const path = join(dir, file.name);
    if (!existsSync(path)) continue;
    const bytes = new Uint8Array(await readFile(path));
    if (matches(file, bytes)) return bytes;
  }
  const cache = vendorCacheDir(file.set, file.version);
  if (process.env.GRUNTKIT_NO_DOWNLOAD) {
    throw new UnsupportedError(`This tool needs ${file.about}, which is downloaded on first use, but GRUNTKIT_NO_DOWNLOAD is set. Put ${file.name} in ${cache} where downloads are allowed`);
  }
  const url = `${VENDOR_ORIGIN}/vendor/${file.set}/${file.version}/${file.name}`;
  let bytes: Uint8Array;
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    throw new UnsupportedError(`This tool needs ${file.about}, which could not be downloaded from ${url} (${(error as Error).message})`);
  }
  if (!matches(file, bytes)) throw new UnsupportedError(`The download of ${file.name} did not match its pinned size and SHA-256, so it was not used`);
  mkdirSync(cache, { recursive: true });
  const temporary = join(cache, `${file.name}.${process.pid}.part`);
  writeFileSync(temporary, bytes);
  renameSync(temporary, join(cache, file.name));
  return bytes;
}
