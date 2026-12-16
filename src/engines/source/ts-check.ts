// Type-checking with the TypeScript compiler, through the platform's `typescriptCheck`: the native
// TypeScript 7 compiler in Node (command line and MCP), TypeScript 5.9 compiled to JavaScript in
// browsers. This engine gathers the files, builds the compiler options and lays out the diagnostics,
// so both report the same way.
//
// Imports are resolved only between the files given: the options set noResolve, so the compiler
// never follows a path out to other files, and an import of anything else (an npm package, a file
// not given) is reported as "Cannot find module".
import { ToolError, type Engine } from '../../registry.ts';
import { need, type TypeScriptDiagnostic } from '../../platform.ts';
import { readFileSet, type FileSet } from '../cssgen/stylesheet-files.ts';

const KINDS = ['.ts', '.tsx', '.mts', '.cts'] as const;
const NOUN = { one: 'a TypeScript file', many: 'TypeScript files' };
/** Targets both compilers accept (TypeScript 5.9 knows none after es2024). */
export const TARGETS = ['es2015', 'es2016', 'es2017', 'es2018', 'es2019', 'es2020', 'es2021', 'es2022', 'es2023', 'es2024', 'esnext'] as const;

/** One diagnostic as a line of text, such as "src/app.ts:4:7 error TS2322: ...". */
export function formatDiagnostic(d: TypeScriptDiagnostic): string {
  const where = d.file === null ? '' : `${d.file}:${d.line}:${d.column} `;
  return `${where}${d.category} ${d.code}: ${d.message.replace(/\n/g, '\n  ')}`;
}

/** "es2022, dom" or "lib.dom.d.ts" to the names tsconfig.json takes. */
function libraries(text: string): string[] {
  const names = text.split(/[\s,]+/).map((name) => name.trim().toLowerCase().replace(/^lib\./, '').replace(/\.d\.ts$/, '')).filter(Boolean);
  for (const name of names) if (!/^[a-z0-9]+(\.[a-z0-9]+)*$/.test(name)) throw new ToolError(`"${name}" is not a library name: use names such as es2022, dom, dom.iterable or webworker.`);
  return [...new Set(names)];
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const typescriptCheck: Engine = {
  id: 'typescript-check',
  params: {
    input: { type: 'text', description: 'TypeScript to check, as input.ts (input.tsx when jsx is not none). Leave empty to check only the files. It can import the files given, as "./name".', default: '' },
    files: { type: 'file', multiple: true, accept: ['.ts', '.tsx', '.mts', '.cts', '.zip'], description: 'TypeScript files (.ts, .tsx, .mts, .cts and .d.ts), or one .zip of the project folder. Imports between them are checked; anything else, such as an npm package, is reported as not found. A tsconfig.json is not read: the options here apply.' },
    strict: { type: 'boolean', description: 'All of TypeScript\'s strict checks: no implicit any, strict null checks and the rest. Off reports only plain type errors.', default: true },
    target: { type: 'enum', values: TARGETS, description: 'The JavaScript version the code is written for. It sets which built-in types exist when lib is empty.', default: 'es2022' },
    jsx: { type: 'enum', values: ['none', 'preserve', 'react-jsx', 'react'], description: 'none: pasted text is a .ts file (.tsx files are still read, as preserve). preserve, react-jsx (the automatic runtime) or react (React.createElement): pasted text is a .tsx file. JSX needs React\'s types or your own JSX namespace among the files.', default: 'none', asWritten: true },
    lib: { type: 'string', description: 'Built-in type libraries, separated by commas, such as "es2022, dom" or just "es2022" for code without a browser. Empty: TypeScript\'s default for the target, which includes the DOM.', default: '' },
  },
  async run({ input, files, strict, target, jsx, lib }, platform) {
    const check = need(platform, 'typescriptCheck');
    const given = readFileSet(files, KINDS, NOUN);
    const text = String(input ?? '');
    if (!text.trim() && !given.size) throw new ToolError('Paste some TypeScript, or give .ts files or one .zip of the project folder.');
    const set: FileSet = new Map();
    if (text.trim()) {
      const name = jsx === 'none' ? 'input.ts' : 'input.tsx';
      if (given.has(name)) throw new ToolError(`A file given is also named ${name}, the name used for the pasted text: rename it, or check the files without pasting.`);
      set.set(name, text);
    }
    for (const [path, body] of given) set.set(path, body);
    const libs = libraries(String(lib ?? ''));
    const hasTsx = [...set.keys()].some((path) => path.toLowerCase().endsWith('.tsx'));
    const jsxMode = jsx !== 'none' ? jsx : hasTsx ? 'preserve' : undefined;

    const compilerOptions: Record<string, unknown> = {
      strict: Boolean(strict),
      target,
      module: 'esnext',
      moduleResolution: 'bundler',
      ...(libs.length ? { lib: libs } : {}),
      ...(jsxMode ? { jsx: jsxMode } : {}),
      // Only the files given take part: imports never reach other files, and no @types are read.
      noResolve: true,
      types: [],
      allowImportingTsExtensions: true,
      noEmit: true,
      skipDefaultLibCheck: true,
    };
    const run = await check({ files: [...set].map(([path, body]) => ({ path, text: body })), compilerOptions });
    const refused = run.diagnostics.find((d) => d.file === 'tsconfig.json');
    if (refused) {
      // A bad lib name gets the whole list of good ones; name the bad ones and a few common good ones instead.
      const known = /'--lib'/.test(refused.message) ? [...refused.message.matchAll(/'([a-z0-9.]+)'/g)].map((m) => m[1]!) : [];
      const unknown = libs.filter((name) => !known.includes(name));
      if (known.length > 5 && unknown.length) {
        const list = unknown.map((name) => `"${name}"`).join(' and ');
        throw new ToolError(`${list} ${unknown.length === 1 ? 'is not a TypeScript lib name' : 'are not TypeScript lib names'}; common ones: ${['es2022', 'esnext', 'dom', 'dom.iterable', 'webworker'].filter((name) => known.includes(name)).join(', ')} (TypeScript ${run.version} knows ${known.length}, from es5 to ${known.filter((name) => /^es\d{4}$/.test(name)).at(-1) ?? 'esnext'} and their parts, such as es2022.array).`);
      }
      throw new ToolError(`TypeScript ${run.version} refused the options: ${refused.message}`);
    }
    // The same order from both compilers: files as given, then by position and code.
    const order = [...set.keys()];
    const rank = (d: TypeScriptDiagnostic) => (d.file === null ? -1 : order.indexOf(d.file));
    const diagnostics = [...run.diagnostics].sort((a, b) => rank(a) - rank(b) || (a.line ?? 0) - (b.line ?? 0) || (a.column ?? 0) - (b.column ?? 0) || a.code.localeCompare(b.code));
    const errors = diagnostics.filter((d) => d.category === 'error');
    const withErrors = new Set(errors.map((d) => d.file).filter((file) => file !== null));
    const mode = `TypeScript ${run.version}, ${strict ? 'strict' : 'not strict'}`;
    const summary = errors.length
      ? `${plural(errors.length, 'error')}${withErrors.size ? ` in ${plural(withErrors.size, 'file')}` : ''} (${mode})`
      : `No errors in ${plural(set.size, 'file')} (${mode})`;
    return {
      text: diagnostics.length ? `${summary}\n\n${diagnostics.map(formatDiagnostic).join('\n')}` : summary,
      data: {
        ok: errors.length === 0,
        errors: errors.length,
        diagnostics,
        files: order,
        options: { strict: Boolean(strict), target, jsx: jsxMode ?? 'none', lib: libs },
        typescript: run.version,
      },
    };
  },
};
