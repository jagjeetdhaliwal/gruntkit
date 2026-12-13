// Node-side file handling for the CLI and the MCP server: turn paths into the
// FileData that engines take, and save the files they return.
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, resolve } from 'node:path';
import { ToolError, type Args, type FileData, type Tool } from '../registry.ts';

const MIME: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif',
  '.gif': 'image/gif', '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.tif': 'image/tiff', '.tiff': 'image/tiff',
  '.pdf': 'application/pdf', '.zip': 'application/zip', '.json': 'application/json', '.csv': 'text/csv',
  '.txt': 'text/plain', '.md': 'text/markdown', '.html': 'text/html', '.xml': 'application/xml',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.xls': 'application/vnd.ms-excel',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.doc': 'application/msword',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.ods': 'application/vnd.oasis.opendocument.spreadsheet', '.odt': 'application/vnd.oasis.opendocument.text',
  '.odp': 'application/vnd.oasis.opendocument.presentation', '.rtf': 'application/rtf', '.epub': 'application/epub+zip',
  '.tsv': 'text/tab-separated-values', '.yaml': 'application/yaml', '.yml': 'application/yaml', '.toml': 'application/toml',
  '.ics': 'text/calendar', '.vcf': 'text/vcard', '.eml': 'message/rfc822', '.gpx': 'application/gpx+xml',
  '.kml': 'application/vnd.google-earth.kml+xml', '.geojson': 'application/geo+json', '.parquet': 'application/vnd.apache.parquet',
  '.sqlite': 'application/vnd.sqlite3', '.db': 'application/vnd.sqlite3', '.srt': 'application/x-subrip', '.vtt': 'text/vtt',
  '.tar': 'application/x-tar', '.gz': 'application/gzip', '.7z': 'application/x-7z-compressed',
  '.mid': 'audio/midi', '.midi': 'audio/midi', '.aac': 'audio/aac', '.opus': 'audio/opus', '.mkv': 'video/x-matroska',
  '.heic': 'image/heic', '.jxl': 'image/jxl', '.psd': 'image/vnd.adobe.photoshop',
};

export const mimeFor = (name: string): string => MIME[extname(name).toLowerCase()] ?? 'application/octet-stream';

export async function readFileInput(path: string): Promise<FileData> {
  try {
    const bytes = await readFile(path);
    return { name: basename(path), type: mimeFor(path), bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    throw new ToolError(code === 'ENOENT' ? `File not found: ${path}` : `Could not read ${path}: ${(error as Error).message}`);
  }
}

/** Replace path strings in file params with the files' contents. */
export async function loadFileArgs(tool: Tool, args: Args): Promise<Args> {
  const loaded: Args = { ...args };
  for (const [key, param] of Object.entries(tool.params)) {
    if (param.type !== 'file' || loaded[key] === undefined) continue;
    const paths: unknown[] = Array.isArray(loaded[key]) ? loaded[key] : [loaded[key]];
    if (paths.some((path) => typeof path !== 'string')) throw new ToolError(`${tool.id}: "${key}" must be a file path`);
    const files = await Promise.all((paths as string[]).map(readFileInput));
    // Two inputs with the same name (dirA/a.txt, dirB/a.txt) would be told apart by nothing: name those by the relative
    // path as typed, as zip does. An absolute path, or one that climbs with "..", keeps the bare name: it would put the
    // machine's folders into archives and reports.
    const counts = new Map<string, number>();
    for (const file of files) counts.set(file.name, (counts.get(file.name) ?? 0) + 1);
    files.forEach((file, i) => {
      const typed = (paths[i] as string).replace(/\\/g, '/').replace(/^(\.\/)+/, '');
      const plain = !isAbsolute(paths[i] as string) && !/^[A-Za-z]:/.test(typed) && !typed.split('/').includes('..');
      if ((counts.get(file.name) ?? 0) > 1 && plain) file.name = typed;
    });
    loaded[key] = param.multiple ? files : files[0];
  }
  return loaded;
}

/** Save output files into `directory` and return their paths. Never overwrites: a taken name gets a numeric suffix. */
const WHY: Record<string, string> = {
  EACCES: 'permission denied', EPERM: 'permission denied', EROFS: 'the disk is read-only', ENOSPC: 'the disk is full',
  EDQUOT: 'the disk quota is used up', ENOTDIR: 'part of the path is a file, not a folder', EEXIST: 'a file of that name is in the way',
};

/** A ToolError for a folder the outputs cannot be written to, which says how to choose another. */
function unwritable(error: unknown, directory: string): unknown {
  const code = (error as NodeJS.ErrnoException)?.code;
  if (!code || !(code in WHY)) return error;
  return new ToolError(`Cannot save the output files in ${resolve(directory)} (${WHY[code]}); choose a folder you can write to with --output-dir (the "outputDir" argument over MCP)`);
}

export async function saveOutputs(files: FileData[], directory: string): Promise<string[]> {
  try {
    await mkdir(directory, { recursive: true });
  } catch (error) {
    throw unwritable(error, directory);
  }
  const saved: string[] = [];
  for (const file of files) {
    const safe = basename(file.name.replace(/\\/g, '/')) || 'output';
    const extension = extname(safe).length <= 16 ? extname(safe) : '';
    let stem = safe.slice(0, safe.length - extension.length);
    // File systems allow 255 bytes per name: keep room for the extension and a "-99" suffix, cutting whole characters.
    const fits = (text: string) => Buffer.byteLength(`${text}-99${extension}`) <= 240;
    if (!fits(stem)) {
      const chars = Array.from(stem);
      while (chars.length > 1 && !fits(chars.join(''))) chars.pop();
      stem = chars.join('');
    }
    let target = join(directory, `${stem}${extension}`);
    for (let n = 1; existsSync(target) || saved.includes(resolve(target)); n++) target = join(directory, `${stem}-${n}${extension}`);
    // `wx` fails instead of overwriting if the name is taken between the check and the write.
    try {
      await writeFile(target, file.bytes, { flag: 'wx' });
    } catch (error) {
      throw unwritable(error, directory);
    }
    saved.push(resolve(target));
  }
  return saved;
}
