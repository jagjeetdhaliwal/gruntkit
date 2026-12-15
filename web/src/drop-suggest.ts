// What the home page's drop box offers for a file. Loaded when the first file
// arrives: the type is read from the file's first bytes with the same signatures
// as the file-type-detector tool, never guessed from its name alone.
import { oldOfficeAdvice } from '../../src/engines/files/cfb.ts';
import { detect } from '../../src/engines/files/detect.ts';
import type { Lookup } from './views.ts';

export type Pick = [id: string, label: string];

export interface Kind { label: string; mime: string; extensions: string[] }

/** The tools worth offering first for a kind of file, in order. */
function picks(kind: Kind, name: string): Pick[] {
  const { mime } = kind;
  const ext = name.toLowerCase().split('.').pop() ?? '';
  const has = (...list: string[]) => list.includes(ext) || kind.extensions.some((e) => list.includes(e));
  if (mime === 'image/svg+xml') return [['svg-to-png', 'Convert to PNG'], ['svg-optimizer', 'Make it smaller'], ['svg-inspector', 'Look inside']];
  if (mime.startsWith('image/')) {
    return [
      ['image-compress', 'Make it smaller'],
      mime === 'image/jpeg' ? ['image-to-png', 'Convert to PNG'] : ['image-to-jpg', 'Convert to JPG'],
      ['remove-metadata', 'Remove location data'], ['image-crop', 'Crop'], ['image-resize', 'Resize'], ['image-to-webp', 'Convert to WebP'],
    ];
  }
  if (mime === 'application/pdf') return [['pdf-compress', 'Make it smaller'], ['pdf-to-png', 'Pages to PNG'], ['pdf-split', 'Split'], ['pdf-to-text', 'Get the text'], ['pdf-rotate', 'Rotate pages'], ['pdf-protect', 'Add a password']];
  if (mime.startsWith('audio/')) return [['audio-converter', 'Convert'], ['audio-trimmer', 'Trim'], ['normalize-audio', 'Even out the volume'], ['audio-inspector', 'Inspect']];
  if (mime.startsWith('video/')) return [['video-compress', 'Make it smaller'], ['video-trim', 'Trim'], ['extract-audio', 'Get the sound'], ['video-to-gif', 'Make a GIF']];
  // An Office file with a password on it is named for the newer formats, and no tool can read it: see advice().
  if (kind.label === PROTECTED) return [];
  // An old Excel workbook is read by the spreadsheet tools as it is.
  if (mime === 'application/vnd.ms-excel') return [['spreadsheet-converter', 'Convert to .xlsx'], ['excel-to-csv', 'To CSV'], ['excel-viewer', 'Look at the sheets']];
  if (has('docx')) return [['docx-to-pdf', 'Convert to PDF']];
  if (has('xlsx', 'xlsm')) return [['xlsx-to-pdf', 'Convert to PDF']];
  if (has('pptx', 'ppsx')) return [['pptx-to-pdf', 'Convert to PDF']];
  if (mime === 'application/rtf') return [['rtf-to-text', 'Get the text'], ['rtf-to-html', 'Convert to HTML']];
  if (mime === 'application/vnd.ms-outlook' || ext === 'msg' || ext === 'eml') return [['msg-viewer', 'Open the message'], ['eml-to-pdf', 'Save as PDF']];
  if (mime === 'application/zip') return [['zip-extract', 'Unzip'], ['zip-browser', 'List what is inside']];
  if (has('woff', 'woff2')) return [['font-inspector', 'Inspect the font'], ['woff-to-ttf', 'Convert to TTF'], ['font-tester', 'Preview the font']];
  if (has('ttf', 'otf')) return [['font-inspector', 'Inspect the font'], ['ttf-to-woff2', 'Convert to WOFF2'], ['font-tester', 'Preview the font']];
  if (has('ttc', 'otc')) return [['font-inspector', 'Inspect the font']];
  if (mime === 'application/json') return [['json-format', 'Format'], ['json-validate', 'Validate'], ['json-to-csv', 'To CSV'], ['json-to-yaml', 'To YAML']];
  if (mime === 'text/html') return [['html-to-markdown', 'To Markdown'], ['html-formatter', 'Format'], ['strip-html-tags', 'Plain text']];
  if (mime.startsWith('text/') && has('csv')) return [['csv-to-json', 'To JSON'], ['csv-analyzer', 'Check the columns'], ['csv-cleaner', 'Clean up']];
  if (mime.startsWith('text/') && has('md', 'markdown')) return [['markdown-to-html', 'To HTML'], ['markdown-to-pdf', 'To PDF'], ['markdown-toc', 'Table of contents']];
  if (mime.startsWith('text/')) return [['word-counter', 'Count words'], ['text-cleaner', 'Clean up'], ['remove-duplicate-lines', 'Remove duplicate lines'], ['case-converter', 'Change case']];
  return [];
}

const PROTECTED = 'Office document protected with a password';

/**
 * What to say of a file no tool here opens, though tools for its kind exist: an old Word or PowerPoint file, which
 * becomes readable once saved in the newer format, and an Office file with a password on it.
 */
function advice(kind: Kind): string | undefined {
  if (kind.mime === 'application/msword') return oldOfficeAdvice('word');
  if (kind.mime === 'application/vnd.ms-powerpoint') return oldOfficeAdvice('powerpoint');
  if (kind.label === PROTECTED) return 'The tools here cannot read it while it has a password. Open it in the program that made it and save a copy without one.';
  return undefined;
}

/** Tools that take any file, offered for every kind. */
const ANY: Pick[] = [['file-inspector', 'Inspect the file'], ['file-hash', 'Checksum']];

const SNIFF_BYTES = 16 * 1024 * 1024;

async function sniff(file: File): Promise<Kind> {
  // Large files: the first megabyte is enough for every signature but a ZIP's directory.
  const bytes = new Uint8Array(await (file.size > SNIFF_BYTES ? file.slice(0, 1024 * 1024) : file).arrayBuffer());
  const found = detect(bytes).detected;
  return found ?? { label: 'File of unknown type', mime: 'application/octet-stream', extensions: [] };
}

/** `lookup` is the catalogue's (catalogue.ts): a tool is offered only if the site has it. */
export async function suggest(file: File, lookup: Lookup): Promise<{ kind: Kind; picks: Pick[]; note?: string }> {
  const kind = await sniff(file);
  const note = advice(kind);
  // Only tools: they can take the file straight away. Browser apps open their own picker.
  const list = [...picks(kind, file.name), ...ANY].filter(([id]) => { const entry = lookup(id); return entry !== undefined && entry.kind !== 'app'; });
  return { kind, picks: list, ...(note ? { note } : {}) };
}

