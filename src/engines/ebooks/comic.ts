import { ToolError, type FileData } from '../../registry.ts';
import { archiveKind, readArchive } from '../archives/libarchive.ts';
import { readZipDirectory, readZipEntry } from '../files/zip.ts';
import { MEDIA_TYPES } from './epub.ts';

const PICTURE = /\.(jpe?g|png|gif|webp|bmp|avif)$/i;
const HIDDEN = /(^|\/)(__MACOSX|\.)/;

/** A picture named as the cover ("cover.jpg", "00_Cover.png", "front.webp") goes first wherever it is. */
const isCover = (path: string) => /^(?:[\d\s._-]*)(cover|front)\b/i.test(path.replace(/^.*\//, ''));

/**
 * Picture entries of a comic in reading order: natural sort, so page2 comes before page10, cover first.
 * CBZ is a ZIP; CBR (RAR) and CB7 (7-Zip) are read with libarchive, loaded only for them.
 */
export async function comicPages(file: FileData): Promise<(FileData & { path: string })[]> {
  const kind = archiveKind(file.bytes);
  let pages: { path: string; bytes: () => Uint8Array }[];
  if (kind === 'RAR 4' || kind === 'RAR 5' || kind === '7-Zip') {
    const items = await readArchive(file, { extract: true, want: (path) => PICTURE.test(path) && !HIDDEN.test(path) });
    pages = items.filter((i) => i.bytes).map((i) => ({ path: i.path, bytes: () => i.bytes! }));
  } else {
    let entries;
    try { entries = readZipDirectory(file.bytes); } catch {
      // A ZIP signature that cannot be read is a damaged or partly downloaded comic, not the wrong kind of file.
      if (file.bytes[0] === 0x50 && file.bytes[1] === 0x4b && file.bytes[2] === 0x03 && file.bytes[3] === 0x04) throw new ToolError(`${file.name} looks like a CBZ but is damaged or incomplete; download it again`);
      throw new ToolError(`${file.name} is not a comic book archive (CBZ, CBR or CB7)`);
    }
    pages = entries.filter((e) => !e.directory && PICTURE.test(e.path) && !HIDDEN.test(e.path)).map((e) => ({ path: e.path, bytes: () => readZipEntry(file.bytes, e) }));
  }
  if (pages.length === 0) throw new ToolError(`${file.name} holds no pictures`);
  pages.sort((a, b) => Number(isCover(b.path)) - Number(isCover(a.path)) || a.path.localeCompare(b.path, 'en', { numeric: true, sensitivity: 'base' }));
  return pages.map((p) => {
    const ext = p.path.split('.').pop()!.toLowerCase();
    return { name: p.path.replace(/^.*\//, ''), path: p.path, type: MEDIA_TYPES[ext] ?? 'image/jpeg', bytes: p.bytes() };
  });
}
