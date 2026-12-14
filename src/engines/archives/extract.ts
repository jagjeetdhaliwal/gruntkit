// Open RAR and 7-Zip archives (and the other formats libarchive reads), and repack
// them as ZIP. The reading is done by libarchive; see libarchive.ts.
import { zipSync, type Zippable } from 'fflate';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { describeSize, splitName, wholeNumber } from '../files/util.ts';
import { archiveKind, readArchive, type ArchiveItem } from './libarchive.ts';
import { globMatcher } from '../patterns.ts';
import { flatNames, safePath } from './tar.ts';
import { maxOf } from '../extremes.ts';

export const ARCHIVE_ACCEPT = ['.rar', '.7z', '.cbr', '.cb7', '.cab', '.iso', '.xar', '.lzh', '.lha', 'application/vnd.rar', 'application/x-rar-compressed', 'application/x-7z-compressed'];

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function summary(file: FileData, items: ArchiveItem[]): string {
  const files = items.filter((i) => i.type === 'file');
  const total = files.reduce((s, i) => s + i.size, 0);
  return `${file.name}: ${archiveKind(file.bytes)} archive, ${count(files.length, 'file', 'files')}, ${count(items.length - files.length, 'other entry', 'other entries')}, ${describeSize(total)}`;
}

export const archiveExtract: Engine = {
  id: 'archive-extract',
  outputsFiles: true,
  params: {
    input: { type: 'file', description: 'A .rar (RAR 4 or 5), .7z, .cab, .iso, .xar or .lzh archive. Password-protected RAR and 7-Zip archives are not supported.', required: true, accept: ARCHIVE_ACCEPT },
    mode: { type: 'enum', values: ['list', 'extract'], description: 'List the entries or extract the files.', default: 'extract' },
    filter: { type: 'string', description: 'Only entries whose path matches this pattern (* any characters, ? one), such as "*.txt" or "docs/*". Empty = all.', default: '' },
  },
  async run({ input, mode, filter }) {
    const file = input as FileData;
    const pattern = filter ? globMatcher(filter) : null;
    const all = await readArchive(file, { extract: mode === 'extract', want: (path) => !pattern || pattern(path) });
    const chosen = pattern ? all.filter((i) => pattern(i.path)) : all;
    if (pattern && chosen.length === 0) throw new ToolError(`No entry matches "${filter}"`);
    const head = summary(file, chosen);
    const kind = archiveKind(file.bytes);
    if (mode === 'list') {
      const width = maxOf(chosen.map((i) => String(i.size).length), 4);
      return {
        text: [head, ...chosen.map((i) => `${String(i.size).padStart(width)}  ${i.path}`)].join('\n'),
        data: { format: kind, entries: chosen.map(({ path, type, size }) => ({ path, type, size })) },
      };
    }
    const files = chosen.filter((i) => i.type === 'file');
    if (files.length === 0) throw new ToolError('There are no files to extract (only folders or links)');
    const names = flatNames(files.map((i) => i.path));
    return {
      text: [head, ...files.map((i, n) => `${i.path}${names[n] === i.path ? '' : ` -> ${names[n]}`}  ${i.size} bytes`)].join('\n'),
      data: { format: kind, files: files.map((i, n) => ({ path: i.path, name: names[n], size: i.size })) },
      files: files.map((i, n) => ({ name: names[n]!, type: 'application/octet-stream', bytes: i.bytes ?? new Uint8Array(0) })),
    };
  },
};

export const archiveToZip: Engine = {
  id: 'archive-to-zip',
  outputsFiles: true,
  params: {
    input: { type: 'file', description: 'A .rar (RAR 4 or 5) or .7z archive, or a .cbr or .cb7 comic. Password-protected archives are not supported.', required: true, accept: ARCHIVE_ACCEPT },
    level: { type: 'number', description: 'Deflate level for the ZIP: 0 stores without compressing, 9 is smallest and slowest.', default: 6 },
  },
  async run({ input, level }) {
    const file = input as FileData;
    wholeNumber(level, 'level', 0, 9);
    const items = await readArchive(file, { extract: true });
    const files = items.filter((i) => i.type === 'file');
    if (files.length === 0) throw new ToolError(`${file.name} holds no files to repack`);
    // Folders, paths and dates are kept. ZIP dates are local time from 1980 on (fflate takes them up to 2099);
    // an entry with no date gets the earliest, so the same input gives the same ZIP.
    const dateOf = (item: ArchiveItem) => new Date(Math.min(Math.max((item.mtime ?? 0) * 1000, new Date(1980, 0, 1).getTime()), new Date(2099, 11, 31, 23, 59, 58).getTime()));
    const options = (item: ArchiveItem) => ({ level: level as 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9, mtime: dateOf(item) });
    const tree: Zippable = {};
    const taken = new Set<string>();
    const paths = files.map((i) => {
      let path = safePath(i.path);
      const [stem, ext] = splitName(path);
      for (let n = 2; taken.has(path); n++) path = `${stem}-${n}${ext}`;
      taken.add(path);
      tree[path] = [i.bytes ?? new Uint8Array(0), options(i)];
      return path;
    });
    // A folder with nothing in it would be lost, so it gets an entry of its own.
    const folders = items.filter((i) => i.type === 'directory').map((i) => ({ item: i, path: safePath(i.path) }));
    const parents = new Set<string>();
    for (const path of [...paths, ...folders.map((f) => f.path)]) {
      for (let cut = path.lastIndexOf('/'); cut > 0; cut = path.lastIndexOf('/', cut - 1)) parents.add(path.slice(0, cut));
    }
    const emptyFolders = folders.filter((f) => !parents.has(f.path));
    for (const { item, path } of emptyFolders) tree[path] = [{}, options(item)];
    const bytes = zipSync(tree);
    const [stem, ext] = splitName(file.name);
    const comic = /^\.cb[r7]$/i.test(ext);
    const name = `${stem}.${comic ? 'cbz' : 'zip'}`;
    const total = files.reduce((s, i) => s + i.size, 0);
    return {
      text: [`${file.name} (${archiveKind(file.bytes)}) -> ${name}: ${count(files.length, 'file', 'files')}${emptyFolders.length ? `, ${count(emptyFolders.length, 'empty folder', 'empty folders')}` : ''}, ${describeSize(total)} -> ${describeSize(bytes.length)}`, ...paths.map((p, n) => `${p}  ${files[n]!.size} bytes`), ...emptyFolders.map((f) => `${f.path}/  (empty folder)`)].join('\n'),
      data: { format: archiveKind(file.bytes), name, files: files.length, size: bytes.length, uncompressedSize: total, paths, emptyFolders: emptyFolders.map((f) => `${f.path}/`) },
      files: [{ name, type: comic ? 'application/vnd.comicbook+zip' : 'application/zip', bytes }],
    };
  },
};
