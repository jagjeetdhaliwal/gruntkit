// The set of stylesheets the SCSS and Less compilers may import from (and the source files the
// TypeScript checker reads): files given one by one, or one .zip of a project folder, held in
// memory. Imports are resolved against this set only; nothing here reads the file system or the network.
import { unzipSync } from 'fflate';
import { ToolError, type FileData } from '../../registry.ts';

/** Paths in the set use "/" and are relative to the project's top folder, such as "base/_reset.scss". */
export type FileSet = Map<string, string>;

const MAX_FILES = 2000;
const MAX_TEXT = 10_000_000;
const MAX_UNPACKED = 50_000_000;

const extension = (path: string): string => /\.[^./]+$/.exec(path)?.[0].toLowerCase() ?? '';
export const folderOf = (path: string): string => path.slice(0, path.lastIndexOf('/') + 1);
const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** How a folder is named in messages. */
export const folderLabel = (folder: string): string => (folder ? `the folder ${folder}` : 'the top folder');

/** True when an import names a URL (http:, file:, //host...) rather than a path. */
export const isUrl = (url: string): boolean => /^[a-z][a-z0-9+.-]*:|^\/\//i.test(url);

/**
 * Join a relative import onto the folder of the importing file. Returns undefined when the
 * path climbs out of the top folder with "..", or starts at the disk's root.
 */
export function joinPath(folder: string, relative: string): string | undefined {
  const clean = relative.replaceAll('\\', '/');
  if (clean.startsWith('/') || /^[a-z]:\//i.test(clean)) return undefined;
  const parts = folder.split('/').filter(Boolean);
  for (const part of clean.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return undefined;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join('/');
}

const isZip = (file: FileData): boolean =>
  extension(file.name) === '.zip' || (file.bytes[0] === 0x50 && file.bytes[1] === 0x4b && file.bytes[2] === 0x03 && file.bytes[3] === 0x04);

const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes).replace(/^﻿/, '');

/** What the files are called in messages. */
export interface FileNoun { one: string; many: string }
const STYLESHEET: FileNoun = { one: 'a stylesheet', many: 'stylesheets' };

/**
 * Read the given files into a set. `kinds` are the extensions kept (".scss", ".less"...).
 * A .zip is unpacked; its other files, hidden files and macOS metadata are skipped, and a
 * single folder holding everything is taken as the top folder.
 */
export function readFileSet(files: FileData[] | undefined, kinds: readonly string[], noun: FileNoun = STYLESHEET): FileSet {
  const set: FileSet = new Map();
  const list = files ?? [];
  if (!list.length) return set;
  const zips = list.filter(isZip);
  const named = `${kinds.slice(0, -1).join(', ')} or ${kinds.at(-1)}`;
  if (zips.length && list.length > 1) throw new ToolError(`Give either one .zip of the project folder or the ${named} files themselves, not both.`);
  let total = 0;
  const add = (path: string, text: string) => {
    total += text.length;
    if (total > MAX_TEXT) throw new ToolError(`The ${noun.many} are too long together: keep them under 10,000,000 characters.`);
    if (set.size >= MAX_FILES) throw new ToolError(`Too many ${noun.many}: give at most ${MAX_FILES}.`);
    set.set(path, text);
  };
  if (zips.length) {
    const zip = zips[0]!;
    let entries: Record<string, Uint8Array>;
    let unpacked = 0;
    try {
      entries = unzipSync(zip.bytes, {
        filter: (entry) => {
          const path = entry.name.replaceAll('\\', '/');
          const keep = !path.endsWith('/') && kinds.includes(extension(path)) && !path.split('/').some((part) => part.startsWith('.') || part === '__MACOSX');
          if (keep) unpacked += entry.originalSize;
          if (unpacked > MAX_UNPACKED) throw new ToolError(`${zip.name} holds more than 50 MB of ${noun.many}, which is too much to read.`);
          return keep;
        },
      });
    } catch (error) {
      if (error instanceof ToolError) throw error;
      throw new ToolError(`${zip.name} is not a readable ZIP archive.`);
    }
    // Paths are cleaned of "./" and leading "/"; an entry whose path climbs with ".." is left out.
    const paths = Object.keys(entries).map((raw) => [raw, joinPath('', raw.replace(/^\/+/, ''))] as const).filter((pair): pair is readonly [string, string] => !!pair[1]);
    if (!paths.length) throw new ToolError(`${zip.name} holds no ${named} files.`);
    const tops = new Set(paths.map(([, path]) => (path.includes('/') ? path.slice(0, path.indexOf('/')) : '')));
    const strip = tops.size === 1 && !tops.has('') ? `${[...tops][0]}/`.length : 0;
    for (const [raw, path] of paths) add(path.slice(strip), decode(entries[raw]!));
    return set;
  }
  for (const file of list) {
    const name = baseName(file.name.replaceAll('\\', '/'));
    if (!kinds.includes(extension(name))) throw new ToolError(`${file.name} is not ${noun.one}: give ${named} files, or one .zip of the project folder.`);
    if (set.has(name)) throw new ToolError(`Two files are named ${name}; to keep files of the same name in different folders, give the project as a .zip.`);
    add(name, decode(file.bytes));
  }
  return set;
}

/**
 * Pick the file to compile. `entry` names it (a path, a path without its extension, or a
 * file name that is unique in the set). Otherwise the first file that is not a partial and
 * that no other file imports: files nearer the top folder first, then by `kinds` order
 * (.scss before .css), then in the order given.
 */
export function chooseEntry(set: FileSet, entry: string, options: { kinds: readonly string[]; isPartial: (path: string) => boolean; imported: Set<string> }): string {
  const paths = [...set.keys()];
  const wanted = entry.trim().replaceAll('\\', '/').replace(/^\.?\//, '');
  if (wanted) {
    if (set.has(wanted)) return wanted;
    const matches = paths.filter((path) => path.replace(/\.[^./]+$/, '') === wanted || baseName(path) === wanted || baseName(path).replace(/\.[^./]+$/, '') === wanted);
    if (matches.length === 1) return matches[0]!;
    if (matches.length > 1) throw new ToolError(`The entry "${entry.trim()}" matches several files (${matches.join(', ')}); give its full path.`);
    throw new ToolError(`No file is named "${entry.trim()}". The files given are: ${listed(paths)}.`);
  }
  const depth = (path: string) => path.split('/').length;
  const rank = (path: string) => options.kinds.indexOf(extension(path));
  const candidates = paths.filter((path) => !options.isPartial(path) && rank(path) >= 0)
    .sort((a, b) => depth(a) - depth(b) || rank(a) - rank(b) || paths.indexOf(a) - paths.indexOf(b));
  const top = candidates.find((path) => !options.imported.has(path)) ?? candidates[0];
  if (!top) throw new ToolError(`Every file given is a partial (its name starts with "_"), so there is nothing to compile on its own. Add the main stylesheet, paste it as the input, or name one with entry.`);
  return top;
}

export function listed(paths: string[]): string {
  return paths.length > 12 ? `${paths.slice(0, 12).join(', ')} and ${paths.length - 12} more` : paths.join(', ');
}

/** The quoted URLs of @use, @forward and @import rules, roughly: enough to tell which files are imported by others. */
export function importUrls(text: string): string[] {
  const urls: string[] = [];
  for (const rule of text.matchAll(/@(use|forward|import)\b([^;{}]*)/g)) {
    const quoted = [...rule[2]!.matchAll(/(["'])([^"'\n]+)\1/g)].map((match) => match[2]!);
    // @use and @forward name one file; a "with (...)" after it may hold other strings.
    urls.push(...(rule[1] === 'import' ? quoted : quoted.slice(0, 1)));
  }
  return urls;
}
