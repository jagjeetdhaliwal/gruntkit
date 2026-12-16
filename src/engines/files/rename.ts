import { CASE_STYLE_LABELS } from '../../value-labels.ts';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { splitName, wholeNumber } from './util.ts';
import { checkRegexTime, userRegExp } from '../patterns.ts';

const WORD = /[\p{L}\p{N}]+/gu;

/** Words of a name: runs of letters and digits, also split where lower case meets upper case ("myFile" -> my, File). */
function words(stem: string): string[] {
  return stem.replace(/(\p{Ll}|\p{N})(\p{Lu})/gu, '$1 $2').match(WORD) ?? [];
}

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();

function recase(stem: string, style: string): string {
  switch (style) {
    case 'lower': return stem.toLowerCase();
    case 'upper': return stem.toUpperCase();
    case 'title': return stem.replace(WORD, capital);
    case 'kebab': return words(stem).map((word) => word.toLowerCase()).join('-');
    case 'snake': return words(stem).map((word) => word.toLowerCase()).join('_');
    case 'camel': return words(stem).map((word, i) => (i === 0 ? word.toLowerCase() : capital(word))).join('');
    default: return words(stem).map(capital).join('');
  }
}

function fromPattern(pattern: string, stem: string, counter: number): string {
  return pattern.replace(/\{([^{}]*)\}/g, (token, body: string) => {
    if (body === 'name') return stem;
    if (body === 'n') return String(counter);
    const padded = /^n:(\d{1,2})$/.exec(body);
    if (padded) return String(counter).padStart(Number(padded[1]), '0');
    throw new ToolError(`Unknown placeholder ${token} in pattern. Use {name} (original name without extension), {n} (counter) or {n:3} (counter padded to 3 digits)`);
  });
}

const COMPOUND = /\.tar\.(?:gz|bz2|xz|zst)$/i;

/**
 * Splits a name into the dots it starts with, the part to rename, and the extension: ".bashrc" is a hidden file
 * with no extension, and "a.tar.gz" keeps ".tar.gz" together, so neither loses what makes it open.
 */
function nameParts(name: string): [dots: string, stem: string, extension: string] {
  const dots = /^\.*/.exec(name)![0];
  const rest = name.slice(dots.length);
  const compound = COMPOUND.exec(rest);
  if (compound && compound.index > 0) return [dots, rest.slice(0, compound.index), compound[0]];
  return [dots, ...splitName(rest)];
}

const RENAME_CASES = ['lower', 'upper', 'title', 'kebab', 'snake', 'camel', 'pascal'] as const;

export const batchRename: Engine = {
  id: 'batch-rename',
  outputsFiles: true,
  params: {
    inputs: { type: 'file', multiple: true, description: 'The files to rename, in the order the counter should follow.', required: true },
    mode: { type: 'enum', values: ['pattern', 'replace', 'case'], description: 'pattern: build each name from a template. replace: find and replace in the name. case: change the letter case or word style.', required: true },
    pattern: { type: 'string', description: 'For mode pattern: the new name without extension. {name} = original name, {n} = counter, {n:3} = counter zero-padded to 3 digits. Example: "holiday-{n:3}".', default: '{name}-{n}' },
    start: { type: 'number', description: 'For mode pattern: counter value of the first file.', default: 1 },
    step: { type: 'number', description: 'For mode pattern: how much the counter grows per file.', default: 1 },
    find: { type: 'string', description: 'For mode replace: the text to find in the name (extension excluded); every occurrence is replaced.', default: '' },
    replace: { type: 'string', description: 'For mode replace: the replacement; with regex, $1 refers to a capture group.', default: '' },
    regex: { type: 'boolean', description: 'For mode replace: treat find as a JavaScript regular expression.', default: false },
    ignoreCase: { type: 'boolean', description: 'For mode replace: match without regard to letter case.', default: false },
    case: { type: 'enum', values: RENAME_CASES, description: 'For mode case: the style applied to the name (extension excluded).', default: 'lower', valueLabels: Object.fromEntries(RENAME_CASES.map((style) => [style, CASE_STYLE_LABELS[style]])) },
    extension: { type: 'enum', values: ['keep', 'lower', 'upper'], description: 'What to do with the extension.', default: 'keep' },
  },
  async run(args, platform) {
    const files = args.inputs as FileData[];
    let rename: (stem: string, index: number) => string;
    if (args.mode === 'pattern') {
      const start = wholeNumber(args.start, 'start', 0, 1_000_000_000);
      const step = wholeNumber(args.step, 'step', 1, 1_000_000);
      if (String(args.pattern).trim() === '') throw new ToolError('pattern must not be empty');
      rename = (stem, index) => fromPattern(args.pattern, stem, start + index * step);
    } else if (args.mode === 'replace') {
      if (args.find === '') throw new ToolError('find must not be empty in replace mode');
      const matcher = userRegExp(args.regex ? args.find : String(args.find).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), args.ignoreCase ? 'giu' : 'gu', 'find');
      // A pattern that backtracks without end on some name is refused before it runs.
      if (args.regex) await checkRegexTime(platform, [{ source: matcher.source, flags: matcher.flags, inputs: files.map((file) => nameParts(file.name)[1]), what: 'find' }]);
      // A literal replacement must not have "$" interpreted; a function replacement is taken as is.
      rename = (stem) => (args.regex ? stem.replace(matcher, args.replace) : stem.replace(matcher, () => args.replace));
    } else {
      rename = (stem) => recase(stem, args.case);
    }

    const taken = new Map<string, string>();
    const renamed = files.map((file, index) => {
      const [dots, stem, extension] = nameParts(file.name);
      const newStem = rename(stem, index);
      const newName = dots + newStem + (args.extension === 'lower' ? extension.toLowerCase() : args.extension === 'upper' ? extension.toUpperCase() : extension);
      if (newStem.trim() === '' || newName === '.' || newName === '..') throw new ToolError(`"${file.name}" would get an empty name; adjust the settings`);
      if (/[/\\\0]/.test(newName)) throw new ToolError(`"${file.name}" would become "${newName}", which contains a slash; file names cannot contain "/" or "\\"`);
      // Compared without case, because common file systems treat such names as the same file.
      const key = newName.toLowerCase();
      if (taken.has(key)) throw new ToolError(`"${taken.get(key)}" and "${file.name}" would both become "${newName}"; add {n} to the pattern or change the settings so every name is unique`);
      taken.set(key, file.name);
      return { from: file.name, to: newName, file: { name: newName, type: file.type, bytes: file.bytes } satisfies FileData };
    });
    const changed = renamed.filter((item) => item.from !== item.to).length;
    const text = [`${renamed.length} ${renamed.length === 1 ? 'file' : 'files'}, ${changed} renamed (copies are returned; the originals are not touched)`, ...renamed.map((item) => `${item.from} -> ${item.to}`)].join('\n');
    return { text, data: { changed, files: renamed.map(({ from, to }) => ({ from, to })) }, files: renamed.map((item) => item.file) };
  },
};
