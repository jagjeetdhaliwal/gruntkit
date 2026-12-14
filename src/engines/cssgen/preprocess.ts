// SCSS, the indented Sass syntax and Less, compiled to CSS by the reference compilers:
// Dart Sass (the pure-JavaScript build) and Less. Both are large (Dart Sass is about
// 5 MB of JavaScript before minifying), so each is loaded on first use and never at startup.
// Neither may read files or the network. A stylesheet may import others from the files
// given with it (several stylesheets, or one .zip of the project), which are held in memory
// and served by our own importer (Sass) or file manager (Less); nothing else is ever loaded.
import type { Exception, Importer, Logger } from 'sass';
import { ToolError, type Args, type Engine, type FileData, type ToolResult } from '../../registry.ts';
import type { StylesheetLanguage } from '../../platform.ts';
import { chooseEntry, folderLabel, folderOf, importUrls, isUrl, joinPath, readFileSet, type FileSet } from './stylesheet-files.ts';

/** The exact compiler versions; worked examples depend on their output. package.json pins the same. */
export const SASS_LIBRARY = 'sass 1.109.0';
export const LESS_LIBRARY = 'less 4.9.1';

const MAX_INPUT = 2_000_000;

/** Compiler notes go after the CSS as a comment, so the output stays valid CSS. */
function withNotes(css: string, label: string, notes: string[]): string {
  if (!notes.length) return css;
  const body = notes.map((note) => ` * ${note.replace(/\*\//g, '* /')}`).join('\n');
  return `${css}\n\n/* ${label}:\n${body}\n */`;
}

const extension = (path: string): string => /\.[^./]+$/.exec(path)?.[0].toLowerCase() ?? '';
const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** The pasted text's name inside the project: at the top folder, and never a real file's name. */
const PASTED = '(input)';

interface Project { set: FileSet; entry: string; text: string; pasted: boolean }

/**
 * The stylesheets and the one to compile: the pasted text when there is some, else the file
 * named by `entry`, else the first file that is not a partial and that no other file imports.
 */
function project(args: { input?: unknown; files?: unknown; entry?: unknown }, kinds: readonly string[], pastedName: string, options: { isPartial: (path: string) => boolean; imports: (set: FileSet, from: string, url: string) => string | undefined }): Project {
  const set = readFileSet(args.files as FileData[] | undefined, kinds);
  const text = String(args.input ?? '');
  const entry = String(args.entry ?? '');
  if (text.length > MAX_INPUT) throw new ToolError('The stylesheet is too long: keep it under 2,000,000 characters.');
  if (text.trim()) {
    if (entry.trim()) throw new ToolError('Give either pasted text or an entry file name, not both: the pasted text is compiled as the entry.');
    return { set, entry: pastedName, text, pasted: true };
  }
  if (!set.size) throw new ToolError('Paste a stylesheet to compile, or give the stylesheet files.');
  const imported = new Set<string>();
  for (const [path, body] of set) {
    for (const url of importUrls(body)) {
      try {
        const hit = options.imports(set, folderOf(path), url);
        if (hit && hit !== path) imported.add(hit);
      } catch { /* an unclear import is reported when it is compiled */ }
    }
  }
  const chosen = chooseEntry(set, entry, { kinds, isPartial: options.isPartial, imported });
  return { set, entry: chosen, text: set.get(chosen)!, pasted: false };
}

/** "Sass error in base/_type.scss on line 3, column 5": the file is left out for the pasted text. */
function where(file: string | undefined, pasted: boolean, entry: string, line?: number, column?: number): string {
  const inFile = file && !(pasted && file === entry) ? ` in ${file}` : '';
  const at = typeof line === 'number' ? ` on line ${line}${typeof column === 'number' ? `, column ${column}` : ''}` : '';
  return `${inFile}${at}`;
}

const FILES_HINT = 'add the files it imports (or a .zip of the project folder) as files';

// ------------------------------------------------------------------ Sass

type Sass = typeof import('sass');
let sass: Promise<Sass> | undefined;
const loadSass = (): Promise<Sass> => (sass ??= import('sass'));

/** A Sass warning on one line: its text up to the "More info" link, with suggested rewrites joined by "or". */
function oneLine(message: string): string {
  const lines = message.split('\n').map((line) => line.trim()).filter(Boolean);
  const end = lines.findIndex((line) => /^More info/.test(line));
  const kept = end < 0 ? lines : lines.slice(0, end);
  return kept.reduce((out, line, i) => (i === 0 ? line : `${out}${/\)$/.test(kept[i - 1]!) ? ' or ' : ' '}${line}`), '') || message;
}

const SASS_KINDS = ['.scss', '.sass', '.css'] as const;
const isSassPartial = (path: string): boolean => baseName(path).startsWith('_');

/**
 * Find the file a Sass load names, by Sass's own rules: the name as given or as a partial
 * ("_name"); without an extension, .sass or .scss, then .css; then an index file in a folder of
 * that name. Imports (not @use) look for "name.import.scss" first. Two matches at the same step
 * are an error, as in Sass.
 */
export function findSassFile(set: FileSet, path: string, fromImport: boolean): string | undefined {
  const pair = (file: string) => [file, `${folderOf(file)}_${baseName(file)}`];
  const one = (files: string[]): string | undefined => {
    const hits = files.filter((file) => set.has(file));
    if (hits.length > 1) throw new Error(`It is not clear which file to load: ${hits.join(' and ')} both match.`);
    return hits[0];
  };
  const exact = (base: string): string | undefined => {
    const ext = extension(base);
    if ((SASS_KINDS as readonly string[]).includes(ext)) {
      const own = fromImport && ext !== '.css' ? one(pair(`${base.slice(0, -ext.length)}.import${ext}`)) : undefined;
      return own ?? one(pair(base));
    }
    const own = fromImport ? one([...pair(`${base}.import.sass`), ...pair(`${base}.import.scss`)]) : undefined;
    return own ?? one([...pair(`${base}.sass`), ...pair(`${base}.scss`)]) ?? one(pair(`${base}.css`));
  };
  return exact(path) ?? ((SASS_KINDS as readonly string[]).includes(extension(path)) ? undefined : exact(`${path}/index`));
}

// Canonical URLs of the files: mem:/~/path. A load that Sass resolves to outside "/~/" climbed out of the top folder.
const ROOT = 'mem:/~/';
const toUrl = (path: string): URL => new URL(ROOT + path.split('/').map(encodeURIComponent).join('/'));
function fromUrl(url: URL | string): string | undefined {
  const parsed = typeof url === 'string' ? new URL(url) : url;
  if (parsed.protocol !== 'mem:') return undefined;
  const path = decodeURIComponent(parsed.pathname);
  return path.startsWith('/~/') ? path.slice(3) : undefined;
}

function sassImporter(set: FileSet, entry: string, text: string, given: boolean): Importer<'sync'> {
  return {
    canonicalize(url, context) {
      if (!url.startsWith('mem:')) {
        throw new Error(isUrl(url) ? `"${url}" is a URL, and this tool never fetches anything: only the files given can be loaded.` : `Can't find "${url}" among the files given.`);
      }
      const path = fromUrl(url);
      if (path === undefined) throw new Error('This load climbs out of the project\'s top folder (with ".." or a path from "/"): only the files given can be loaded, so keep every import inside the project folder.');
      const found = findSassFile(set, path, context.fromImport);
      if (found !== undefined) return toUrl(found);
      const name = baseName(path);
      const folder = folderOf(path);
      const tried = /\.(s[ac]ss|css)$/i.test(name) ? `${name} or _${name}` : `${name} or _${name} (.scss, .sass or .css), or ${name}/_index or ${name}/index`;
      throw new Error(`Can't find "${path}" among the files given: looked in ${folderLabel(folder)} for ${tried}${given ? '' : `. No files were given: ${FILES_HINT}`}.`);
    },
    load(url) {
      const path = fromUrl(url)!;
      const contents = path === entry ? text : set.get(path);
      if (contents === undefined) return null;
      const ext = extension(path);
      return { contents, syntax: ext === '.sass' ? 'indented' : ext === '.css' ? 'css' : 'scss' };
    },
  };
}

/**
 * A stack overflow inside a compiler (a mixin or function that calls itself without end) as a
 * refusal; anything else is passed on.
 */
function tooDeep(error: unknown, compiler: string): never {
  const text = error instanceof Error ? `${error.name} ${error.message}` : typeof error === 'object' && error !== null ? String((error as { message?: unknown }).message) : String(error);
  if (error instanceof RangeError || /call stack|stack overflow|too much recursion/i.test(text)) {
    throw new ToolError(`${compiler} ran out of stack: the stylesheet nests calls too deeply, most likely a mixin or function that calls itself with no end`);
  }
  // Less in Chromium turns a stack overflow into an error with no message at all.
  if (typeof error === 'object' && error !== null && typeof (error as { message?: unknown }).message !== 'string') {
    throw new ToolError(`${compiler} stopped with an internal error that has no message, most likely from a mixin or function that calls itself with no end`);
  }
  throw error;
}

/**
 * Compile here, in this thread. Platforms call this from a worker they can stop, with a time and
 * memory limit (see platform.stylesheets), as an @while whose condition stays true never ends.
 */
export function stylesheetJob(language: StylesheetLanguage, args: Args): Promise<ToolResult> {
  return language === 'less' ? compileLess(args) : compileScss(args);
}

export const scssToCss: Engine = {
  id: 'scss-to-css',
  params: {
    input: { type: 'text', description: 'The SCSS (or indented Sass) to compile. Leave empty to compile one of the files instead. @use, @forward and @import load the files given; built-in modules such as "sass:math" always work.', default: '' },
    files: { type: 'file', multiple: true, accept: ['.scss', '.sass', '.css', '.zip'], description: 'Stylesheets that can be imported: .scss, .sass or .css files, or one .zip of the project folder. Imports are found by Sass\'s rules (partials, index files, paths relative to the importing file).' },
    entry: { type: 'string', description: 'The file to compile when nothing is pasted, such as "main.scss" or "src/app". Empty: the first file that is not a partial and that no other file imports.', default: '' },
    syntax: { type: 'enum', values: ['scss', 'sass'], description: 'For pasted text: scss is the braces-and-semicolons syntax (.scss); sass is the older indented syntax (.sass). Files go by their extension.', default: 'scss' },
    style: { type: 'enum', values: ['expanded', 'compressed'], description: 'expanded: one declaration per line, indented; compressed: as small as possible, for production.', default: 'expanded' },
  },
  run: (args, platform) => (platform.stylesheets ? platform.stylesheets('scss', args) : stylesheetJob('scss', args)),
};

async function compileScss({ input, files, entry, syntax, style }: Args): Promise<ToolResult> {
  const job = project({ input, files, entry }, SASS_KINDS, `${PASTED}.${syntax === 'sass' ? 'sass' : 'scss'}`, {
    isPartial: isSassPartial,
    imports: (set, from, url) => {
      if (isUrl(url) || url.startsWith('sass:')) return undefined;
      const path = joinPath(from, url);
      return path === undefined ? undefined : findSassFile(set, path, true);
    },
  });
  const { compileString } = await loadSass();
  const notes: string[] = [];
  const label = (url: URL | undefined) => {
    const path = url ? fromUrl(url) : undefined;
    return path && !(job.pasted && path === job.entry) ? `${path}, ` : '';
  };
  const logger: Logger = {
    warn(message, options) {
      const line = options.span ? `${label(options.span.url)}line ${options.span.start.line + 1}: ` : '';
      notes.push(`${options.deprecation ? 'deprecated: ' : 'warning: '}${line}${oneLine(message)}`);
    },
    debug(message, options) {
      notes.push(`@debug, ${label(options.span.url)}line ${options.span.start.line + 1}: ${message}`);
    },
  };
  const ext = extension(job.entry);
  const importer = sassImporter(job.set, job.entry, job.text, job.set.size > 0);
  let result;
  try {
    // Every load goes through the importer, which serves the in-memory files only; there are no load paths.
    result = compileString(job.text, {
      syntax: ext === '.sass' ? 'indented' : ext === '.css' ? 'css' : 'scss',
      style: style === 'compressed' ? 'compressed' : 'expanded',
      url: toUrl(job.entry),
      importer,
      importers: [importer],
      loadPaths: [],
      logger,
    });
  } catch (error) {
    const failure = error as Partial<Exception>;
    if (typeof failure.sassMessage !== 'string') tooDeep(error, 'Sass');
    if (/stack overflow|call stack/i.test(failure.sassMessage)) tooDeep(new RangeError(failure.sassMessage), 'Sass');
    const span = failure.span;
    const file = span?.url ? fromUrl(span.url) : undefined;
    const message = failure.sassMessage === "Can't find stylesheet to import." ? `Can't find "${span?.text ?? ''}" among the files given${job.set.size ? '' : `. No files were given: ${FILES_HINT}`}.` : failure.sassMessage;
    // Indented lines and no braces at all: most likely .sass text read as SCSS.
    const looksIndented = ext === '.scss' && (!file || file === job.entry) && !/[{}]/.test(job.text) && /^[ \t]+\S/m.test(job.text);
    // Braces and semicolons read as indented Sass: most likely SCSS with the wrong syntax chosen.
    const looksScss = ext === '.sass' && (!file || file === job.entry) && /[{}]/.test(job.text) && /;/.test(job.text);
    const hint = looksIndented ? ' If this is indented Sass (no braces), set Syntax to sass.'
      : looksScss ? ` This looks like SCSS (braces and semicolons): ${job.pasted ? 'set Syntax to scss' : `name the file ${baseName(job.entry).replace(/\.sass$/i, '.scss')}`}.` : '';
    throw new ToolError(`Sass error${where(file, job.pasted, job.entry, span ? span.start.line + 1 : undefined, span ? span.start.column + 1 : undefined)}: ${message}${hint}`);
  }
  const css = result.css;
  const loaded = result.loadedUrls.map((url) => fromUrl(url)).filter((path): path is string => path !== undefined && path !== job.entry);
  // Compressed CSS is meant to be copied as it is: its warnings go in the note, not in a comment.
  const compressed = style === 'compressed';
  return {
    text: compressed ? css : withNotes(css, 'Sass warnings', notes),
    ...(compressed && notes.length ? { note: `Sass warnings: ${notes.map((note) => note.replace(/\.$/, '')).join('; ')}.` } : {}),
    data: { css, warnings: notes, entry: job.pasted ? null : job.entry, loaded, syntax: job.pasted ? syntax : ext.slice(1), style, compiler: SASS_LIBRARY },
  };
}

// ------------------------------------------------------------------ Less

interface LessError { message?: string; line?: number | null; column?: number | null; type?: string; filename?: string }
interface LoadedFile { filename: string; contents: string }
interface FileManager {
  tryAppendLessExtension(path: string): string;
}
interface LessApi {
  render(input: string, options: Record<string, unknown>): Promise<{ css: string; imports?: string[] }>;
  AbstractPluginLoader: new () => object;
  AbstractFileManager: new () => FileManager;
  PluginLoader?: unknown;
}

let less: Promise<LessApi> | undefined;
function loadLess(): Promise<LessApi> {
  // The environment-neutral core of Less, given no file managers of its own: unlike the
  // browser and Node builds, it cannot fetch URLs or read files, and it does not touch the
  // page. Each compile adds a file manager that serves the files given, and nothing else.
  less ??= import('less/lib/less/index.js').then(({ default: create }) => {
    const api = create({}, [], '4.9.1') as LessApi;
    // @plugin would load and run JavaScript, so it is always refused.
    api.PluginLoader = class extends api.AbstractPluginLoader {
      loadPlugin(): Promise<never> { return Promise.reject({ message: '@plugin is not supported, as it would run JavaScript from another file.' }); }
    };
    return api;
  });
  return less;
}

const LESS_KINDS = ['.less', '.css'] as const;

/** The paths Less tries for an import: with ".less" added when it has no extension, then as written. */
function lessCandidates(path: string): string[] {
  return [...new Set([/\.[a-z]*$|[?;].*$/i.test(path) ? path : `${path}.less`, path])];
}

function lessFileManager(api: LessApi, set: FileSet, given: boolean): object {
  const Base = api.AbstractFileManager;
  return new (class extends Base {
    supports(): boolean { return true; }
    supportsSync(): boolean { return false; }
    loadFile(filename: string, currentDirectory: string): Promise<LoadedFile> {
      const fail = (message: string) => Promise.reject({ type: 'File', message });
      if (isUrl(filename)) return fail(`importing a URL ("${filename}") is not supported: this tool never fetches anything. A plain CSS import such as @import url(...) or "x.css" is kept as written.`);
      const path = joinPath(currentDirectory, filename);
      if (path === undefined) return fail(`"${filename}" climbs out of the project's top folder (with ".." or a path from "/"): only the files given can be imported, so keep every import inside the project folder.`);
      const candidates = lessCandidates(path);
      const found = candidates.find((candidate) => set.has(candidate));
      if (found !== undefined) return Promise.resolve({ filename: found, contents: set.get(found)! });
      return fail(`Can't find "${filename}" among the files given: looked in ${folderLabel(folderOf(candidates[0]!))} for ${baseName(candidates[0]!)}${given ? '' : `. No files were given: ${FILES_HINT}`}.`);
    }
  })();
}

export const lessToCss: Engine = {
  id: 'less-to-css',
  params: {
    input: { type: 'text', description: 'The Less to compile. Leave empty to compile one of the files instead. Variables, mixins, guards, operations and the built-in functions all work; @import loads the files given, and @plugin and inline JavaScript are refused.', default: '' },
    files: { type: 'file', multiple: true, accept: ['.less', '.css', '.zip'], description: 'Stylesheets that can be imported: .less or .css files, or one .zip of the project folder. Paths are relative to the importing file, and ".less" is added when an import has no extension.' },
    entry: { type: 'string', description: 'The file to compile when nothing is pasted, such as "main.less" or "src/app". Empty: the first .less file that no other file imports.', default: '' },
    style: { type: 'enum', values: ['expanded', 'compressed'], description: 'expanded: one declaration per line, indented; compressed: whitespace removed, using Less\'s own compression.', default: 'expanded' },
  },
  run: (args, platform) => (platform.stylesheets ? platform.stylesheets('less', args) : stylesheetJob('less', args)),
};

async function compileLess({ input, files, entry, style }: Args): Promise<ToolResult> {
  const job = project({ input, files, entry }, LESS_KINDS, `${PASTED}.less`, {
    isPartial: () => false,
    imports: (set, from, url) => {
      if (isUrl(url)) return undefined;
      const path = joinPath(from, url);
      return path === undefined ? undefined : lessCandidates(path).find((candidate) => set.has(candidate));
    },
  });
  const api = await loadLess();
  const manager = lessFileManager(api, job.set, job.set.size > 0);
  const plugin = { install(_less: unknown, plugins: { addFileManager(manager: object): void }) { plugins.addFileManager(manager); } };
  let result: { css: string; imports?: string[] };
  try {
    result = await api.render(job.text, { filename: job.entry, compress: style === 'compressed', javascriptEnabled: false, plugins: [plugin] });
  } catch (error) {
    const failure = error as LessError;
    if (typeof failure?.message !== 'string' || error instanceof RangeError || /call stack|too much recursion/i.test(failure.message)) tooDeep(error, 'Less');
    const line = typeof failure.line === 'number' ? failure.line : undefined;
    // Less asks whether "it is set in your options"; there is no such option here, so say what to do instead.
    const message = /inline javascript is not enabled/i.test(failure.message)
      ? 'inline JavaScript (`...` in backticks) is not supported, as it would run code; compute the value with Less operations or functions instead.'
      : failure.message;
    throw new ToolError(`Less error${where(failure.filename, job.pasted, job.entry, line, line !== undefined && typeof failure.column === 'number' ? failure.column + 1 : undefined)}: ${message}`);
  }
  const css = result.css.replace(/\n$/, '');
  const loaded = (result.imports ?? []).filter((path) => path !== job.entry);
  return { text: css, data: { css, entry: job.pasted ? null : job.entry, loaded, style, compiler: LESS_LIBRARY } };
}
