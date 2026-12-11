// Type-checking with TypeScript compiled to JavaScript (5.9, the last such release), over files held
// in memory. The compiler module and a way to read its lib.*.d.ts files are passed in, so this file
// loads nothing itself: web/src/typescript.ts fetches them for the website, and the unit tests read
// them from disk. Only the lib files the options call for are read, before the check starts.
import type * as TS from 'typescript-js';
import type { TypeScriptDiagnostic, TypeScriptJob, TypeScriptRun } from '../../src/platform.ts';

type Ts = typeof TS;
/** Returns the text of a file such as "lib.es2022.d.ts", or undefined when there is no such file. */
export type ReadLib = (name: string) => Promise<string | undefined>;

// Where the files sit in the compiler's view. Nothing here touches a real file system.
const ROOT = '/project';
const LIB = '/typescript-lib';

/** The lib files the options need: the ones named (or the target's default), and those they reference. */
async function loadLibs(ts: Ts, options: TS.CompilerOptions, readLib: ReadLib): Promise<Map<string, string>> {
  const libs = new Map<string, string>();
  const seen = new Set<string>();
  let wanted = options.lib?.length ? [...options.lib] : [ts.getDefaultLibFileName(options)];
  while (wanted.length) {
    const fresh = wanted.map((name) => name.toLowerCase()).filter((name) => !seen.has(name) && (seen.add(name), true));
    const texts = await Promise.all(fresh.map(readLib));
    wanted = [];
    fresh.forEach((name, i) => {
      const text = texts[i];
      if (text === undefined) return;
      libs.set(name, text);
      for (const ref of ts.preProcessFile(text, false, false).libReferenceDirectives) wanted.push(`lib.${ref.fileName}.d.ts`);
    });
  }
  return libs;
}

const CATEGORY: Record<number, TypeScriptDiagnostic['category']> = { 0: 'warning', 1: 'error', 2: 'message', 3: 'message' };

export async function checkWith(ts: Ts, readLib: ReadLib, job: TypeScriptJob): Promise<TypeScriptRun> {
  const toDiagnostic = (d: TS.Diagnostic, fallbackFile: string | null = null): TypeScriptDiagnostic => {
    const base = { code: `TS${d.code}`, category: CATEGORY[d.category] ?? 'error', message: ts.flattenDiagnosticMessageText(d.messageText, '\n') };
    if (!d.file || d.start === undefined) return { file: fallbackFile, line: null, column: null, ...base };
    const at = d.file.getLineAndCharacterOfPosition(d.start);
    const name = d.file.fileName.startsWith(`${ROOT}/`) ? d.file.fileName.slice(ROOT.length + 1) : d.file.fileName;
    return { file: name, line: at.line + 1, column: at.character + 1, ...base };
  };

  // The options as tsconfig.json would hold them; a problem with them is reported against tsconfig.json, as tsc does.
  const converted = ts.convertCompilerOptionsFromJson(job.compilerOptions, ROOT, 'tsconfig.json');
  if (converted.errors.length) return { version: ts.version, diagnostics: converted.errors.map((d) => toDiagnostic(d, 'tsconfig.json')) };
  const options = converted.options;
  const libs = await loadLibs(ts, options, readLib);

  const files = new Map(job.files.map((file) => [`${ROOT}/${file.path}`, file.text]));
  const read = (fileName: string): string | undefined => files.get(fileName) ?? (fileName.startsWith(`${LIB}/`) ? libs.get(fileName.slice(LIB.length + 1).toLowerCase()) : undefined);
  const folders = new Set<string>([ROOT, LIB]);
  for (const path of files.keys()) for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) folders.add(path.slice(0, at));

  const host: TS.CompilerHost = {
    getSourceFile: (fileName, languageVersion) => {
      const text = read(fileName);
      return text === undefined ? undefined : ts.createSourceFile(fileName, text, languageVersion, false);
    },
    getDefaultLibFileName: (o) => `${LIB}/${ts.getDefaultLibFileName(o)}`,
    getDefaultLibLocation: () => LIB,
    writeFile: () => {},
    getCurrentDirectory: () => ROOT,
    getCanonicalFileName: (fileName) => fileName,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    fileExists: (fileName) => read(fileName) !== undefined,
    readFile: read,
    directoryExists: (name) => folders.has(name.replace(/\/$/, '')),
    getDirectories: () => [],
  };
  const program = ts.createProgram({ rootNames: [...files.keys()], options, host });
  return { version: ts.version, diagnostics: ts.getPreEmitDiagnostics(program).map((d) => toDiagnostic(d)) };
}
