// Document conversion with pandoc: any format it reads to any format it writes.
// The engine checks the request and builds a pandoc job; the platform runs it
// (see PandocJob in platform.ts). Text formats can be pasted or given as a file;
// Word, ODT, EPUB, PowerPoint and Excel go in and come out as files.
import { unzipSync } from 'fflate';
import { ToolError, type Engine, type FileData, type Param } from '../../registry.ts';
import { need, type PandocJob } from '../../platform.ts';
import { describeSize } from '../files/util.ts';
import { FORMATS, INPUT_FORMATS, OUTPUT_FORMATS, formatOfName, formatOfText, isBinary } from './formats.ts';
import { MEDIA_ZIP } from './wasm.ts';

const isZip = (bytes: Uint8Array) => bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
const stemOf = (name: string) => name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').replace(/[\u0000-\u001f<>:"|?*]/g, '_').trim() || 'document';
const extensions = (ids: readonly string[]) => [...new Set(ids.flatMap((id) => FORMATS[id]!.ext))].map((ext) => `.${ext}`);
const BINARY_INPUTS = INPUT_FORMATS.filter((id) => isBinary(id));

function inputFormat(chosen: string, file: FileData | undefined, text: string): string {
  if (chosen !== 'auto') return chosen;
  if (!file) return formatOfText(text);
  const named = formatOfName(file.name);
  if (named) return named;
  if (isZip(file.bytes)) throw new ToolError(`The format of ${file.name} is not clear from its name: set "from" (${BINARY_INPUTS.join(', ')})`);
  return formatOfText(new TextDecoder().decode(file.bytes.subarray(0, 4096)));
}

/** Pictures pandoc took out of a Word, ODT or EPUB input, named as the output refers to them (media/...). */
function mediaFiles(zip: Uint8Array | undefined): FileData[] {
  if (!zip?.length) return [];
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(zip);
  } catch {
    return [];
  }
  return Object.entries(entries).filter(([name, bytes]) => !name.endsWith('/') && bytes.length > 0).sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, bytes]) => ({ name, type: 'application/octet-stream', bytes }));
}

const PARAMS: Record<string, Param> = {
  input: { type: 'text', default: '', description: 'The document as text: Markdown, HTML, LaTeX, reStructuredText, Org, MediaWiki or another text format. Leave empty when giving a file.' },
  file: { type: 'file', accept: extensions(INPUT_FORMATS), description: 'Or the document as a file. Word (.docx), OpenDocument (.odt), EPUB, PowerPoint and Excel files can only be given this way.' },
  from: { type: 'enum', values: ['auto', ...INPUT_FORMATS], default: 'auto', description: 'The input format, as pandoc names it. auto goes by the file extension; pasted text is read as Markdown unless it looks like HTML or LaTeX.' },
  to: { type: 'enum', values: OUTPUT_FORMATS, default: 'docx', description: 'The output format, as pandoc names it: markdown is Pandoc Markdown, gfm is GitHub Markdown.' },
  standalone: { type: 'boolean', default: false, description: 'For text formats, a whole document (an HTML page with its <head>, LaTeX with its preamble) instead of the body alone. Word, ODT, EPUB and PowerPoint are always whole documents.' },
  toc: { type: 'boolean', default: false, description: 'Add a table of contents made from the headings (in text formats, only with standalone).' },
  wrap: { type: 'enum', values: ['none', 'auto', 'preserve'], default: 'none', description: 'Line wrapping in text output: none puts each paragraph on one line, auto wraps at 72 characters, preserve keeps the input\'s line breaks.' },
  title: { type: 'string', default: '', description: 'The document\'s title, written into its metadata (an EPUB should have one). Empty keeps the input\'s own title, if any.' },
  save: { type: 'boolean', default: false, description: 'Also return a text result as a file. Word, ODT, EPUB and PowerPoint results are always files.' },
};

async function convert(args: Record<string, unknown>, platform: Parameters<Engine['run']>[1]) {
  const file = args.file as FileData | undefined;
  const text = String(args.input ?? '');
  if (file && text.trim()) throw new ToolError('Give the document as text or as a file, not both');
  if (!file && !text.trim()) throw new ToolError('Paste the document as text, or give it as a file');
  const from = inputFormat(String(args.from), file, text);
  const to = String(args.to);
  const source = FORMATS[from]!;
  const target = FORMATS[to]!;
  if (!file && source.binary) throw new ToolError(`${source.label} documents must be given as a file (.${source.ext[0]}), not as text`);
  if (file && source.binary && !isZip(file.bytes)) throw new ToolError(`${file.name} is not a ${source.label} file (.${source.ext[0]}): it is not a zip package`);
  // A Word, ODT or other zip package (or any file with NUL bytes) given where text is read: say so, not pandoc's "received binary data".
  if (file && !source.binary && (isZip(file.bytes) || file.bytes.subarray(0, 8192).includes(0))) {
    throw new ToolError(`${file.name} is a binary file, not ${source.label} text${args.from === 'auto' ? '; set "from" to its format' : '; this tool reads text only (the document-converter tool reads Word, ODT and EPUB files)'}`);
  }
  const bytes = file ? file.bytes : new TextEncoder().encode(text);

  const pandoc = need(platform, 'pandoc');
  const inputName = `input.${source.ext[0]}`;
  const job: PandocJob = {
    from, to,
    input: { name: inputName, bytes },
    ...(target.binary ? { output: `output.${target.ext[0]}` } : {}),
    ...(source.binary && !target.binary ? { extractMedia: MEDIA_ZIP } : {}),
    standalone: target.binary === true || args.standalone === true,
    toc: args.toc === true,
    wrap: args.wrap as PandocJob['wrap'],
    title: String(args.title ?? '').trim(),
  };
  const run = await pandoc.convert(job);
  const stem = file ? stemOf(file.name) : 'document';
  const name = `${stem}.${target.ext[0]}`;
  const common = { from, to, name, pandoc: run.version, warnings: run.warnings };

  if (target.binary) {
    const output = run.files.find((entry) => entry.name === job.output);
    if (!output?.bytes.length) throw new ToolError(`pandoc wrote no ${target.label} file${run.warnings.length ? `: ${run.warnings.join('; ')}` : ''}`);
    const lines = [`${source.label} to ${target.label}: ${name}, ${describeSize(output.bytes.length)}`, ...run.warnings.map((line) => `Warning: ${line}`)];
    return { text: lines.join('\n'), data: { ...common, bytes: output.bytes.length }, files: [{ name, type: target.type!, bytes: output.bytes }] };
  }

  const media = mediaFiles(run.files.find((entry) => entry.name === MEDIA_ZIP)?.bytes);
  const files: FileData[] = [...(args.save ? [{ name, type: target.type ?? 'text/plain', bytes: new TextEncoder().encode(run.text) }] : []), ...media];
  return { text: run.text, data: { ...common, characters: run.text.length, images: media.length }, files };
}

/** The converter: any input format, pasted or as a file, to any output format. */
export const documentConvert: Engine = { id: 'document-convert', outputsFiles: true, params: PARAMS, run: convert };

/**
 * The same converter for one text format: the text box and the file picker say that format, so a
 * tool such as markdown-to-epub does not promise the other formats the general converter reads.
 */
export function textConverter(from: (typeof INPUT_FORMATS)[number], note = ''): Engine {
  const { input, file, ...rest } = PARAMS;
  const format = FORMATS[from]!;
  return {
    id: `document-convert-text-${from}`,
    outputsFiles: true,
    params: {
      input: { ...input!, description: `The document as ${format.label} text.${note ? ` ${note}` : ''} Leave empty when giving a file.` },
      file: { ...file!, accept: format.ext.map((ext) => `.${ext}`).concat(['.txt'], format.type ? [format.type] : []), description: `Or the document as a ${format.label} file (.${format.ext[0]}).` },
      ...rest,
    },
    run: convert,
  };
}

/**
 * The same converter for one format that only comes as a file (Word, ODT, EPUB): the file is required,
 * there is no text box, and the file picker offers that format.
 */
export function fileConverter(from: (typeof INPUT_FORMATS)[number]): Engine {
  const { input: _text, file, ...rest } = PARAMS;
  const format = FORMATS[from]!;
  return {
    id: `document-convert-${from}`,
    outputsFiles: true,
    params: { file: { ...file!, required: true, accept: format.ext.map((ext) => `.${ext}`).concat(format.type ? [format.type] : []), description: `The ${format.label} document (.${format.ext[0]}).` }, ...rest },
    run: convert,
  };
}
