// SCSS, the indented Sass syntax and Less, compiled to CSS by the reference compilers:
// Dart Sass (the pure-JavaScript build) and Less. Both are large (Dart Sass is about
// 5 MB of JavaScript before minifying), so each is loaded on first use and never at startup.
// Neither may read files or the network: a stylesheet compiles on its own, and an import
// of another stylesheet is refused with a plain message.
import type { Exception, Logger } from 'sass';
import { ToolError, type Engine } from '../../registry.ts';

/** The exact compiler versions; worked examples depend on their output. package.json pins the same. */
export const SASS_LIBRARY = 'sass 1.109.0';
export const LESS_LIBRARY = 'less 4.9.1';

const MAX_INPUT = 2_000_000;

function source(input: unknown): string {
  const text = String(input ?? '');
  if (!text.trim()) throw new ToolError('Paste a stylesheet to compile.');
  if (text.length > MAX_INPUT) throw new ToolError('The stylesheet is too long: keep it under 2,000,000 characters.');
  return text;
}

/** Compiler notes go after the CSS as a comment, so the output stays valid CSS. */
function withNotes(css: string, label: string, notes: string[]): string {
  if (!notes.length) return css;
  const body = notes.map((note) => ` * ${note.replace(/\*\//g, '* /')}`).join('\n');
  return `${css}\n\n/* ${label}:\n${body}\n */`;
}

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

export const scssToCss: Engine = {
  id: 'scss-to-css',
  params: {
    input: { type: 'text', description: 'The SCSS (or indented Sass) source. Built-in modules such as @use "sass:math" work; @use and @import of other files do not, so paste a partial\'s contents in place of its import.', required: true },
    syntax: { type: 'enum', values: ['scss', 'sass'], description: 'scss: the braces-and-semicolons syntax (.scss); sass: the older indented syntax (.sass).', default: 'scss' },
    style: { type: 'enum', values: ['expanded', 'compressed'], description: 'expanded: one declaration per line, indented; compressed: as small as possible, for production.', default: 'expanded' },
  },
  async run({ input, syntax, style }) {
    const text = source(input);
    const { compileString } = await loadSass();
    const notes: string[] = [];
    const logger: Logger = {
      warn(message, options) {
        const line = options.span ? `line ${options.span.start.line + 1}: ` : '';
        notes.push(`${options.deprecation ? 'deprecated: ' : 'warning: '}${line}${oneLine(message)}`);
      },
      debug(message, options) {
        notes.push(`@debug, line ${options.span.start.line + 1}: ${message}`);
      },
    };
    let css: string;
    try {
      // No importers and no load paths: nothing outside the given text is read.
      css = compileString(text, { syntax: syntax === 'sass' ? 'indented' : 'scss', style: style === 'compressed' ? 'compressed' : 'expanded', logger, importers: [], loadPaths: [] }).css;
    } catch (error) {
      const failure = error as Partial<Exception>;
      if (typeof failure.sassMessage !== 'string') throw error;
      const at = failure.span ? ` on line ${failure.span.start.line + 1}, column ${failure.span.start.column + 1}` : '';
      // Node says it cannot find the file; the browser build says it would need an importer.
      if (/^(Can't find stylesheet to import|Custom importers are required to load stylesheets)/.test(failure.sassMessage)) {
        throw new ToolError(`Sass error${at}: this tool compiles one stylesheet on its own, so @use, @forward and @import of other files are not supported. Paste the other file's contents in place of the import; built-in modules such as "sass:math" and "sass:color" work.`);
      }
      throw new ToolError(`Sass error${at}: ${failure.sassMessage}`);
    }
    return { text: withNotes(css, 'Sass warnings', notes), data: { css, warnings: notes, syntax, style, compiler: SASS_LIBRARY } };
  },
};

// ------------------------------------------------------------------ Less

interface LessError { message?: string; line?: number | null; column?: number | null; type?: string }
interface LessApi {
  render(input: string, options: Record<string, unknown>): Promise<{ css: string }>;
  AbstractPluginLoader: new () => object;
  PluginLoader?: unknown;
}

let less: Promise<LessApi> | undefined;
function loadLess(): Promise<LessApi> {
  // The environment-neutral core of Less, given no file managers: unlike the browser and
  // Node builds, it cannot fetch URLs or read files, and it does not touch the page.
  less ??= import('less/lib/less/index.js').then(({ default: create }) => {
    const api = create({}, [], '4.9.1') as LessApi;
    // @plugin would load and run JavaScript; with no file managers it can never be found,
    // but Less still needs a loader to exist.
    api.PluginLoader = class extends api.AbstractPluginLoader {
      loadPlugin(): Promise<never> { return Promise.reject({ message: '@plugin is not supported' }); }
    };
    return api;
  });
  return less;
}

export const lessToCss: Engine = {
  id: 'less-to-css',
  params: {
    input: { type: 'text', description: 'The Less source. Variables, mixins, guards, operations and the built-in functions all work; @import of other .less files and @plugin do not, so paste an imported file\'s contents in its place.', required: true },
    style: { type: 'enum', values: ['expanded', 'compressed'], description: 'expanded: one declaration per line, indented; compressed: whitespace removed, using Less\'s own compression.', default: 'expanded' },
  },
  async run({ input, style }) {
    const text = source(input);
    const api = await loadLess();
    let css: string;
    try {
      css = (await api.render(text, { filename: 'input.less', compress: style === 'compressed', javascriptEnabled: false })).css;
    } catch (error) {
      const failure = error as LessError;
      if (typeof failure?.message !== 'string') throw error;
      const at = typeof failure.line === 'number' ? ` on line ${failure.line}${typeof failure.column === 'number' ? `, column ${failure.column + 1}` : ''}` : '';
      const lineText = typeof failure.line === 'number' ? text.split(/\r?\n/)[failure.line - 1] ?? '' : '';
      if (/^Could not find a file-manager/.test(failure.message)) {
        throw new ToolError(/^\s*@plugin\b/.test(lineText)
          ? `Less error${at}: @plugin is not supported, as it would run JavaScript from another file.`
          : `Less error${at}: this tool compiles one stylesheet on its own, so @import of other .less files is not supported. Paste the other file's contents in place of the import; a plain CSS import such as @import url(...) or "x.css" is kept as written.`);
      }
      throw new ToolError(`Less error${at}: ${failure.message}`);
    }
    css = css.replace(/\n$/, '');
    return { text: css, data: { css, style, compiler: LESS_LIBRARY } };
  },
};
