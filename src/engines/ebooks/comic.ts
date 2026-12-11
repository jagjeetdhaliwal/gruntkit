import { ToolError, type FileData } from '../../registry.ts';
import { readZipDirectory, readZipEntry } from '../files/zip.ts';
import { MEDIA_TYPES } from './epub.ts';

/** Image entries of a CBZ (ZIP) in reading order: natural sort, so page2 comes before page10. */
export function comicPages(file: FileData): FileData[] {
  if (file.bytes[0] === 0x52 && file.bytes[1] === 0x61 && file.bytes[2] === 0x72 && file.bytes[3] === 0x21) {
    throw new ToolError('This is a CBR (RAR) comic. RAR cannot be opened here because its decompression code is under a licence that does not allow reuse; convert it to CBZ with a RAR tool first');
  }
  if (file.bytes[0] === 0x37 && file.bytes[1] === 0x7a) throw new ToolError('This is a CB7 (7-Zip) comic, which is not supported; repack it as CBZ');
  let entries;
  try { entries = readZipDirectory(file.bytes); } catch { throw new ToolError(`${file.name} is not a CBZ comic (not a ZIP archive)`); }
  const images = entries.filter((e) => !e.directory && /\.(jpe?g|png|gif|webp|bmp|avif)$/i.test(e.path) && !/(^|\/)(__MACOSX|\.)/.test(e.path));
  if (images.length === 0) throw new ToolError(`${file.name} holds no pictures`);
  images.sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true, sensitivity: 'base' }));
  return images.map((e) => {
    const ext = e.path.split('.').pop()!.toLowerCase();
    return { name: e.path.replace(/^.*\//, ''), type: MEDIA_TYPES[ext] ?? 'image/jpeg', bytes: readZipEntry(file.bytes, e) };
  });
}
