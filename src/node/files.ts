// Node-side file handling for the CLI and the MCP server: turn paths into the
// FileData that engines take, and save the files they return.
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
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
    loaded[key] = param.multiple ? files : files[0];
  }
  return loaded;
}

/** Save output files into `directory` and return their paths. Never overwrites: a taken name gets a numeric suffix. */
export async function saveOutputs(files: FileData[], directory: string): Promise<string[]> {
  await mkdir(directory, { recursive: true });
  const saved: string[] = [];
  for (const file of files) {
    const safe = basename(file.name) || 'output';
    const extension = extname(safe);
    const stem = safe.slice(0, safe.length - extension.length);
    let target = join(directory, safe);
    for (let n = 1; existsSync(target) || saved.includes(resolve(target)); n++) target = join(directory, `${stem}-${n}${extension}`);
    // `wx` fails instead of overwriting if the name is taken between the check and the write.
    await writeFile(target, file.bytes, { flag: 'wx' });
    saved.push(resolve(target));
  }
  return saved;
}
