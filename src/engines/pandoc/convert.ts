// Document conversion with pandoc: any format it reads to any format it writes.
// The engine checks the request and builds a pandoc job; the platform runs it
// (see PandocJob in platform.ts). Text formats can be pasted or given as a file;
// Word, ODT, EPUB, PowerPoint and Excel go in and come out as files.
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { ToolError, type Engine, type FileData, type Param } from '../../registry.ts';
import { need, type PandocJob } from '../../platform.ts';
import { oldOfficeRefusal, type OfficeKind } from '../files/cfb.ts';
import { describeSize } from '../files/util.ts';
import { FORMATS, INPUT_FORMATS, OUTPUT_FORMATS, formatOfName, formatOfText, isBinary } from './formats.ts';
import { MEDIA_ZIP } from './wasm.ts';
import { pushAll } from '../extremes.ts';

/** The formats whose older form is a compound file (.doc, .xls, .ppt). */
const OLDER: Record<string, OfficeKind> = { docx: 'word', xlsx: 'excel', pptx: 'powerpoint' };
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

/** Most MediaWiki templates ({{ ) and links ([[ ) left open; pandoc's time doubles with each one. */
const MAX_UNCLOSED_WIKI = 10;
/** Most [ brackets open inside one another in Markdown; pandoc's time grows about threefold with each level past this. */
const MAX_MARKDOWN_BRACKETS = 6;
/** Most levels of indentation in reStructuredText (each is a nested block quote); pandoc slows sharply past this. */
const MAX_RST_DEPTH = 50;

/**
 * Refuse, before pandoc runs, the short inputs that make its parsers take exponential or steeply rising
 * time: unclosed MediaWiki templates and links, and reStructuredText indented level upon level.
 */
export function checkNesting(from: string, text: string): void {
  if (from === 'markdown' || from === 'gfm' || from === 'commonmark' || from === 'markdown_strict') {
    let depth = 0;
    let deepest = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === '\\') i++;
      else if (c === '[') deepest = Math.max(deepest, ++depth);
      else if (c === ']') depth = Math.max(0, depth - 1);
    }
    if (deepest > MAX_MARKDOWN_BRACKETS) {
      throw new ToolError(`This Markdown has [ brackets nested ${deepest} deep; over ${MAX_MARKDOWN_BRACKETS} makes the converter take minutes (each level about triples the time). Escape the brackets that are not links as \\[ and \\]`);
    }
  }
  if (from === 'mediawiki') {
    let templates = 0;
    let links = 0;
    for (const [pair] of text.matchAll(/\{\{|\}\}|\[\[|\]\]/g)) {
      if (pair === '{{') templates++;
      else if (pair === '}}') templates = Math.max(0, templates - 1);
      else if (pair === '[[') links++;
      else links = Math.max(0, links - 1);
    }
    if (templates + links > MAX_UNCLOSED_WIKI) {
      throw new ToolError(`This MediaWiki text leaves ${templates + links} templates ({{) or links ([[) unclosed; over ${MAX_UNCLOSED_WIKI} makes the converter take minutes. Close them with }} or ]], or remove the stray ones`);
    }
  }
  if (from === 'rst') {
    const open: number[] = [];
    let deepest = 0;
    for (const line of text.split(/\r\n|\r|\n/)) {
      if (!line.trim()) continue;
      const indent = /^[ \t]*/.exec(line)![0].replace(/\t/g, '        ').length;
      while (open.length && open[open.length - 1]! > indent) open.pop();
      if (!open.length || open[open.length - 1]! < indent) open.push(indent);
      deepest = Math.max(deepest, open.length);
    }
    if (deepest > MAX_RST_DEPTH) {
      throw new ToolError(`This reStructuredText is indented ${deepest} levels deep (each deeper indent is a nested block quote); over ${MAX_RST_DEPTH} makes the converter take minutes. Indent less deeply`);
    }
  }
}

// ---------------------------------------------------------------- fixes around pandoc

/** Markdown writers that cannot express pandoc's classes and spans, so pandoc writes them as raw HTML. */
const PLAIN_MARKDOWN = new Set(['gfm', 'commonmark', 'markdown_strict']);

/** LaTeX citation commands. Only the LaTeX and Pandoc Markdown writers keep them; every other writer drops them. */
const CITE = /\\(?:[Cc]ite[pt]?|[Pp]arencite|[Tt]extcite|[Aa]utocite|footcite|citeauthor|citeyear)\*?((?:\s*\[[^\]]*\])*)\s*\{([^}]*)\}/g;
const KEEPS_CITATIONS = new Set(['latex', 'beamer', 'context', 'markdown', 'json']);

/** Citations as bracketed text ("\cite[p.~5]{knuth1984}" is "[knuth1984, p.~5]"), so no reference vanishes. */
export function citationsAsText(source: string): { text: string; keys: string[] } {
  const keys: string[] = [];
  const text = source.replace(CITE, (_whole, options: string, list: string) => {
    const found = list.split(',').map((key) => key.trim()).filter(Boolean);
    pushAll(keys, found);
    // One optional argument is a page or note after the keys; two are a prefix and that note.
    const notes = [...options.matchAll(/\[([^\]]*)\]/g)].map((m) => m[1]!.trim());
    const before = notes.length >= 2 ? notes[0] : '';
    const after = notes.length >= 2 ? notes[1] : notes[0];
    return `[${before ? `${before} ` : ''}${found.join('; ')}${after ? `, ${after}` : ''}]`;
  });
  return { text, keys };
}

const REF_NAME = String.raw`<ref\s+name\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>/"']+))\s*`;

/**
 * Wikipedia reuses a footnote with <ref name="a"/>, which pandoc turns into a new, empty note: give each reuse the
 * text of the first <ref name="a">. A <references/> list is dropped, as the notes are written at the end anyway.
 */
export function wikiRefs(source: string): string {
  const named = new Map<string, string>();
  for (const m of source.matchAll(new RegExp(`${REF_NAME}>([\\s\\S]*?)</ref>`, 'gi'))) {
    const name = m[1] ?? m[2] ?? m[3] ?? '';
    if (!named.has(name)) named.set(name, m[4]!);
  }
  return source
    .replace(new RegExp(`${REF_NAME}/>`, 'gi'), (whole, a?: string, b?: string, c?: string) => {
      const text = named.get(a ?? b ?? c ?? '');
      return text === undefined ? whole : `<ref>${text}</ref>`;
    })
    .replace(/<references\s*\/>/gi, '');
}

/** Footnotes with the same one-line text become one, numbered again in order ([^1], [^2], ...). */
export function mergeFootnotes(markdown: string): string {
  const definitions = [...markdown.matchAll(/^\[\^(\d+)\]: (.+)$(?!\n {4})/gm)];
  const firstWith = new Map<string, string>();
  const sameAs = new Map<string, string>();
  for (const m of definitions) {
    const first = firstWith.get(m[2]!);
    if (first === undefined) firstWith.set(m[2]!, m[1]!); else sameAs.set(m[1]!, first);
  }
  if (sameAs.size === 0) return markdown;
  const merged = markdown.replace(/^\[\^(\d+)\]: .+\n?(?:\n(?=\[\^))?/gm, (line, n: string) => (sameAs.has(n) ? '' : line));
  const numbers = new Map<string, number>();
  return merged.replace(/\[\^(\d+)\]/g, (_whole, n: string) => {
    const target = sameAs.get(n) ?? n;
    if (!numbers.has(target)) numbers.set(target, numbers.size + 1);
    return `[^${numbers.get(target)}]`;
  }).replace(/\n{3,}/g, '\n\n').replace(/\n+$/, '\n');
}

const unescapeHtml = (text: string) => text.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/**
 * What pandoc writes as raw HTML in GitHub Markdown, written as Markdown: wiki links as [text](target), Org's
 * TODO and DONE keywords as plain words and its tags as :tag:.
 */
export function plainMarkdown(markdown: string): string {
  return markdown
    .replace(/<a href="([^"]*)" class="wikilink"(?: title="[^"]*")?>([^<]*)<\/a>/g, (_whole, href: string, text: string) => {
      const target = unescapeHtml(href);
      return `[${text}](${/[\s()<>]/.test(target) ? `<${target.replace(/[<>]/g, '')}>` : target})`;
    })
    .replace(/<span class="(?:todo|done) [^"]*">([^<]*)<\/span>/g, '$1')
    .replace(/<span class="tag" data-tag-name="[^"]*"><span class="smallcaps">([^<]*)<\/span><\/span>/g, ':$1:');
}

/** An Org file's #+TITLE, which pandoc keeps only as metadata, so a Markdown body would lose it. */
const orgTitle = (source: string) => /^#\+title:[ \t]*(.+?)[ \t]*$/im.exec(source)?.[1];

const article = (label: string) => (/^[aeiou]/i.test(label) ? 'an' : 'a');

const MAX_UNPACKED = 512 * 1024 * 1024;

/** What a zip package is, from its [Content_Types].xml or mimetype: a pandoc format id, or a description. */
function packageKind(files: Record<string, Uint8Array>, names: string[]): { id?: string; label: string } {
  // Office Open XML: the content types name the main part; failing that, its folder does.
  const types = files['[Content_Types].xml'] ? strFromU8(files['[Content_Types].xml']) : '';
  const folder = (top: string) => names.some((name) => name.toLowerCase().startsWith(top));
  if (/wordprocessingml/.test(types) || (types && folder('word/'))) return { id: 'docx', label: 'a Word document (.docx)' };
  if (/spreadsheetml/.test(types) || (types && folder('xl/'))) return { id: 'xlsx', label: 'an Excel workbook (.xlsx)' };
  if (/presentationml/.test(types) || (types && folder('ppt/'))) return { id: 'pptx', label: 'a PowerPoint presentation (.pptx)' };
  const mime = files.mimetype ? strFromU8(files.mimetype).trim() : '';
  if (mime === 'application/epub+zip' || files['META-INF/container.xml']) return { id: 'epub', label: 'an EPUB e-book (.epub)' };
  if (/^application\/vnd\.oasis\.opendocument\.text(?:-template)?$/.test(mime)) return { id: 'odt', label: 'an OpenDocument text (.odt)' };
  if (/opendocument\.spreadsheet/.test(mime)) return { label: 'an OpenDocument spreadsheet (.ods)' };
  if (/opendocument\.presentation/.test(mime)) return { label: 'an OpenDocument presentation (.odp)' };
  if (/opendocument\.graphics/.test(mime)) return { label: 'an OpenDocument drawing (.odg)' };
  if (!mime && files['content.xml']) return { id: 'odt', label: 'an OpenDocument file' };
  return { label: 'a zip archive that is not a document' };
}

/** Word runs hidden with w:vanish (leaf runs only: a run holding a text box is left to pandoc). */
const RUN = /<w:r(?:\s[^>]*)?>(?:(?!<w:r[\s>/]|<\/w:r>)[\s\S])*<\/w:r>/g;
const HIDDEN = /<w:vanish(?:\s+w:val="(?:true|1|on)")?\s*\/>/;

/**
 * Check a Word, ODT or other package before pandoc reads it, so the wrong kind of zip gets a clear
 * refusal rather than pandoc's "couldn't parse docx file", and fix what pandoc mishandles: hidden
 * Word text is taken out (the other Word tools leave it out too), and an ODT without the optional
 * styles.xml part gets an empty one (pandoc refuses such a file).
 */
export function preparePackage(file: FileData, from: string, fixedFrom = false): { bytes: Uint8Array; notes: string[] } {
  const label = FORMATS[from]!.label;
  let total = 0;
  const edit = from === 'docx' || from === 'odt';
  const names: string[] = [];
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(file.bytes, {
      filter: (entry) => {
        names.push(entry.name);
        total += entry.originalSize;
        if (total > MAX_UNPACKED) throw new ToolError(`${file.name} unpacks to more than 512 MB, which is too large to convert`);
        return edit || ['[Content_Types].xml', 'mimetype', 'META-INF/container.xml', 'content.xml'].includes(entry.name);
      },
    });
  } catch (error) {
    if (error instanceof ToolError) throw error;
    throw new ToolError(`${file.name} is not a ${label} file that can be read: the zip package is damaged`);
  }
  const kind = packageKind(files, names);
  if (kind.id !== from) {
    // On a page for one format (ODT to Word) there is no "from" to set: point to the converter that reads the file.
    const hint = !kind.id ? '' : fixedFrom ? `: this converter reads only ${label} files; use Document Converter for that kind of file` : `: set "from" to ${kind.id}, or use the converter for that kind of file`;
    throw new ToolError(`${file.name} is ${kind.label}, not ${article(label)} ${label} file (.${FORMATS[from]!.ext[0]})${hint}`);
  }
  const notes: string[] = [];
  let changed = false;
  if (from === 'docx') {
    for (const name of Object.keys(files).filter((n) => /^word\/(?:document|footnotes|endnotes|header\d*|footer\d*)\.xml$/i.test(n))) {
      let hidden = 0;
      const xml = strFromU8(files[name]!);
      const out = xml.replace(RUN, (run) => {
        const props = /^<w:r(?:\s[^>]*)?>\s*<w:rPr>([\s\S]*?)<\/w:rPr>/.exec(run)?.[1];
        if (!props || !HIDDEN.test(props)) return run;
        hidden++;
        return '';
      });
      if (hidden) { files[name] = strToU8(out); changed = true; notes.push(`${hidden} run${hidden === 1 ? '' : 's'} of hidden text in ${name} left out`); }
    }
  }
  if (from === 'odt' && !files['styles.xml']) {
    files['styles.xml'] = strToU8('<?xml version="1.0" encoding="UTF-8"?>\n<office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" '
      + 'xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" office:version="1.3">'
      + '<office:font-face-decls/><office:styles/><office:automatic-styles/><office:master-styles/></office:document-styles>\n');
    changed = true;
  }
  return { bytes: changed ? zipSync(files) : file.bytes, notes };
}

/**
 * Pictures pandoc took out of a Word, ODT or EPUB input. Their folders (media/, Images/) are dropped, as the
 * CLI and the browser save each file by its bare name; a name two pictures share keeps its folder, joined with "-".
 */
export function mediaFiles(zip: Uint8Array | undefined): (FileData & { path: string })[] {
  if (!zip?.length) return [];
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(zip);
  } catch {
    return [];
  }
  const kept = Object.entries(entries).filter(([name, bytes]) => !name.endsWith('/') && bytes.length > 0).sort(([a], [b]) => (a < b ? -1 : 1));
  const base = (path: string) => path.replace(/^.*\//, '');
  const shared = (path: string) => kept.filter(([other]) => base(other) === base(path)).length > 1;
  return kept.map(([path, bytes]) => ({ name: shared(path) ? path.replace(/\//g, '-') : base(path), path, type: 'application/octet-stream', bytes }));
}

/** The output's links to extracted pictures (./Images/cover.png) pointed at the names the pictures are saved under (./cover.png). */
export function relinkMedia(text: string, media: { name: string; path: string }[]): string {
  let out = text;
  for (const { name, path } of media) {
    if (name === path) continue;
    out = out.split(`./${path}`).join(`./${name}`);
    if (encodeURI(path) !== path) out = out.split(`./${encodeURI(path)}`).join(`./${encodeURI(name)}`);
  }
  return out;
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

/** pandoc's warning for a picture it could not find, in plain words. */
function plainWarning(line: string): string {
  const missing = /^Could not fetch resource (.+?): PandocResourceNotFound/.exec(line.trim());
  if (!missing) return line;
  const where = /^(https?|ftp):\/\//i.test(missing[1]!) ? 'is on the web and pictures are not downloaded' : 'was not found';
  return `${missing[1]} ${where}, so the result has no picture there (give the picture as a data: URL to include it)`;
}

async function convert(args: Record<string, unknown>, platform: Parameters<Engine['run']>[1], fixedFrom = false) {
  const file = args.file as FileData | undefined;
  const text = String(args.input ?? '');
  if (file && text.trim()) throw new ToolError('Give the document as text or as a file, not both');
  if (!file && !text.trim()) throw new ToolError('Paste the document as text, or give it as a file');
  const from = inputFormat(String(args.from), file, text);
  const to = String(args.to);
  const source = FORMATS[from]!;
  const target = FORMATS[to]!;
  if (!file && source.binary) throw new ToolError(`${source.label} documents must be given as a file (.${source.ext[0]}), not as text`);
  const wanted = `${/^[AEIOU]/.test(source.label) ? 'an' : 'a'} ${source.label} file (.${source.ext[0]})`;
  // An old .doc, .xls or .ppt where a newer Office file is read (or where the format was left to the file's name,
  // which an old name does not settle): say which older format it is and how to save it anew.
  if (file && (source.binary || args.from === 'auto')) {
    const older = oldOfficeRefusal(file, source.binary ? { kinds: OLDER[from] ? [OLDER[from]] : [], wanted } : { kinds: Object.values(OLDER), wanted: 'a document this tool reads' });
    if (older) throw new ToolError(older);
  }
  if (file && source.binary && !isZip(file.bytes)) throw new ToolError(`${file.name} is not ${wanted}: it is not a zip package`);
  // A Word, ODT or other zip package (or any file with NUL bytes) given where text is read: say so, not pandoc's "received binary data".
  if (file && !source.binary && (isZip(file.bytes) || file.bytes.subarray(0, 8192).includes(0))) {
    throw new ToolError(`${file.name} is a binary file, not ${source.label} text${args.from === 'auto' ? '; set "from" to its format' : '; this tool reads text only (the document-converter tool reads Word, ODT and EPUB files)'}`);
  }
  const prepared = file && source.binary ? preparePackage(file, from, fixedFrom) : undefined;
  let bytes = prepared ? prepared.bytes : file ? file.bytes : new TextEncoder().encode(text);
  const sourceText = source.binary ? '' : file ? new TextDecoder().decode(file.bytes) : text;
  if (!source.binary) checkNesting(from, sourceText);
  const fixes: string[] = [];
  let edited = sourceText;
  if (from === 'latex' && !KEEPS_CITATIONS.has(to)) {
    const cited = citationsAsText(edited);
    if (cited.keys.length) {
      edited = cited.text;
      fixes.push(`${cited.keys.length === 1 ? '1 citation' : `${cited.keys.length} citations`} kept as text in brackets (${[...new Set(cited.keys)].slice(0, 5).join(', ')}${cited.keys.length > 5 ? ', ...' : ''}): no bibliography is read`);
    }
  }
  if (from === 'mediawiki') edited = wikiRefs(edited);
  if (edited !== sourceText) bytes = new TextEncoder().encode(edited);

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
  let run: Awaited<ReturnType<typeof pandoc.convert>>;
  try {
    run = await pandoc.convert(job);
  } catch (error) {
    // A MediaWiki table left open runs to the end of the text; say which table, not "unexpected end of input".
    const opened = from === 'mediawiki' ? [...edited.matchAll(/^[ \t]*\{\|/gm)].length - [...edited.matchAll(/^[ \t]*\|\}/gm)].length : 0;
    if (opened > 0 && error instanceof ToolError && /unexpected end of input/.test(error.message)) {
      const line = edited.slice(0, [...edited.matchAll(/^[ \t]*\{\|/gm)].at(-1)!.index).split('\n').length;
      throw new ToolError(`The table that starts with {| on line ${line} is not closed with |}: add a line with |} where the table ends`);
    }
    throw error;
  }
  // Pasted text has no file name: name the result after its title (for an e-book, else its first heading).
  const heading = to === 'epub' && from === 'markdown' ? /^#[ \t]+(.+?)[ \t#]*$/m.exec(edited)?.[1] : undefined;
  const titled = (job.title || heading || '').replace(/[\u0000-\u001f\\/:*?"<>|]+/g, '_').replace(/[. ]+$/, '').slice(0, 80).trim();
  const stem = file ? stemOf(file.name) : titled || 'document';
  const name = `${stem}.${target.ext[0]}`;
  const warnings = [...(prepared?.notes ?? []), ...fixes, ...run.warnings.map(plainWarning)];
  const common = { from, to, name, pandoc: run.version, warnings };

  if (target.binary) {
    const output = run.files.find((entry) => entry.name === job.output);
    if (!output?.bytes.length) throw new ToolError(`pandoc wrote no ${target.label} file${run.warnings.length ? `: ${run.warnings.join('; ')}` : ''}`);
    const lines = [`${source.label} to ${target.label}: ${name}, ${describeSize(output.bytes.length)}`, ...warnings.map((line) => `Warning: ${line}`)];
    return { text: lines.join('\n'), data: { ...common, bytes: output.bytes.length }, files: [{ name, type: target.type!, bytes: output.bytes }] };
  }

  const extracted = mediaFiles(run.files.find((entry) => entry.name === MEDIA_ZIP)?.bytes);
  const media: FileData[] = extracted.map(({ name, type, bytes }) => ({ name, type, bytes }));
  let out = relinkMedia(run.text, extracted);
  if (PLAIN_MARKDOWN.has(to)) {
    out = plainMarkdown(out);
    if (from === 'mediawiki') out = mergeFootnotes(out);
    // Without standalone the Markdown has no title block, so an Org title becomes the top heading.
    const title = from === 'org' && !job.standalone && !job.title ? orgTitle(edited) : undefined;
    if (title) out = `# ${title}\n\n${out}`;
  }
  const files: FileData[] = [...(args.save ? [{ name, type: target.type ?? 'text/plain', bytes: new TextEncoder().encode(out) }] : []), ...media];
  // What was changed to keep content pandoc would drop is said above the result (and is in data.warnings).
  return { text: out, data: { ...common, characters: out.length, images: media.length }, files, ...(fixes.length ? { note: `${fixes.join('; ')}.` } : {}) };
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
    run: (args, platform) => convert(args, platform, true),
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
    run: (args, platform) => convert(args, platform, true),
  };
}
