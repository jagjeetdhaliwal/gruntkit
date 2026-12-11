import { ToolError, type FileData } from '../../registry.ts';
import { archiveKind, readArchive } from '../archives/libarchive.ts';
import { readZipDirectory, readZipEntry } from '../files/zip.ts';
import { MEDIA_TYPES } from './epub.ts';

const PICTURE = /\.(jpe?g|png|gif|webp|bmp|avif)$/i;
const HIDDEN = /(^|\/)(__MACOSX|\.)/;

/**
 * Picture entries of a comic in reading order: natural sort, so page2 comes before page10.
 * CBZ is a ZIP; CBR (RAR) and CB7 (7-Zip) are read with libarchive, loaded only for them.
 */
export async function comicPages(file: FileData): Promise<FileData[]> {
  const kind = archiveKind(file.bytes);
  let pages: { path: string; bytes: () => Uint8Array }[];
  if (kind === 'RAR 4' || kind === 'RAR 5' || kind === '7-Zip') {
    const items = await readArchive(file, { extract: true, want: (path) => PICTURE.test(path) && !HIDDEN.test(path) });
    pages = items.filter((i) => i.bytes).map((i) => ({ path: i.path, bytes: () => i.bytes! }));
  } else {
    let entries;
    try { entries = readZipDirectory(file.bytes); } catch { throw new ToolError(`${file.name} is not a comic book archive (CBZ, CBR or CB7)`); }
    pages = entries.filter((e) => !e.directory && PICTURE.test(e.path) && !HIDDEN.test(e.path)).map((e) => ({ path: e.path, bytes: () => readZipEntry(file.bytes, e) }));
  }
  if (pages.length === 0) throw new ToolError(`${file.name} holds no pictures`);
  pages.sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true, sensitivity: 'base' }));
  return pages.map((p) => {
    const ext = p.path.split('.').pop()!.toLowerCase();
    return { name: p.path.replace(/^.*\//, ''), type: MEDIA_TYPES[ext] ?? 'image/jpeg', bytes: p.bytes() };
  });
}
