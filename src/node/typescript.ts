// The Node side of the `typescriptCheck` capability: the native TypeScript 7 compiler from the
// typescript package, run as `tsc --noEmit` on a copy of the files in a fresh private temporary
// directory, with a time limit. The directory is removed afterwards. The compiler only ever
// sees that directory (the options set noResolve), never the folder Gruntkit was started in.
//
// TypeScript 7 also has an API (typescript/unstable/sync) that talks to the same program. It is
// marked unstable, blocks the thread while it waits (which would stall the MCP server), and reads
// files from disk just the same, so the command line, with its stable flags and output, is used
// instead. (The website runs TypeScript 5.9 in the browser instead: see web/src/typescript.ts.)
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ToolError, UnsupportedError } from '../errors.ts';
import type { TypeScriptDiagnostic, TypeScriptJob, TypeScriptRun } from '../platform.ts';

/** Longest one check may run. */
export const CHECK_TIMEOUT_MS = 60_000;
const MAX_OUTPUT = 16 * 1024 * 1024;

interface Compiler { exe: string; version: string }
let compiler: Promise<Compiler> | undefined;

/** The compiler program for this system, found the way the package's own tsc command finds it. */
function findCompiler(): Promise<Compiler> {
  compiler ??= (async () => {
    try {
      const root = dirname(fileURLToPath(import.meta.resolve('typescript/package.json')));
      const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { version: string };
      const { default: getExePath } = await import(pathToFileURL(join(root, 'lib', 'getExePath.js')).href) as { default: () => string };
      return { exe: getExePath(), version };
    } catch (error) {
      compiler = undefined;
      throw new UnsupportedError(`Type-checking needs the TypeScript compiler for this system (the typescript package, version 7, and its @typescript/typescript-${process.platform}-${process.arch} package), which could not be loaded: ${(error as Error).message}`);
    }
  })();
  return compiler;
}

export async function typescriptCheck(job: TypeScriptJob): Promise<TypeScriptRun> {
  const { exe, version } = await findCompiler();
  const dir = await mkdtemp(join(tmpdir(), 'gruntkit-tsc-'));
  try {
    const paths: string[] = [];
    for (const file of job.files) {
      const target = resolve(dir, file.path);
      if (!target.startsWith(dir + sep) || /(^|\/)\.\.?(\/|$)/.test(file.path) || file.path.includes('\\')) throw new Error(`unsafe job file path: ${file.path}`);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, file.text);
      paths.push(file.path);
    }
    await writeFile(join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: job.compilerOptions, files: paths }, null, 2));
    const output = await run(exe, ['--project', 'tsconfig.json', '--noEmit', '--pretty', 'false'], dir);
    return { version, diagnostics: parseDiagnostics(output) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const LINE = /^(.+)\((\d+),(\d+)\): (error|warning|message) (TS\d+): (.*)$/;
const GLOBAL = /^(error|warning|message) (TS\d+): (.*)$/;

/** Read what `tsc --pretty false` prints. Lines that start with spaces continue the message above. */
export function parseDiagnostics(output: string): TypeScriptDiagnostic[] {
  const found: TypeScriptDiagnostic[] = [];
  for (const raw of output.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    if (!line) continue;
    const at = LINE.exec(line);
    if (at) {
      found.push({ file: at[1]!, line: Number(at[2]), column: Number(at[3]), category: at[4] as TypeScriptDiagnostic['category'], code: at[5]!, message: at[6]! });
      continue;
    }
    const global = GLOBAL.exec(line);
    if (global) {
      found.push({ file: null, line: null, column: null, category: global[1] as TypeScriptDiagnostic['category'], code: global[2]!, message: global[3]! });
      continue;
    }
    const last = found.at(-1);
    if (last && /^\s/.test(raw)) last.message += `\n${line}`;
  }
  return found;
}

function run(exe: string, args: string[], cwd: string): Promise<string> {
  return new Promise((done, fail) => {
    const child = spawn(exe, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, shell: false });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { if (stdout.length < MAX_OUTPUT) stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-4000); });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, CHECK_TIMEOUT_MS);
    child.on('error', (error) => {
      clearTimeout(timer);
      fail(new UnsupportedError(`The TypeScript compiler could not be started: ${error.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      // 0: no errors; 1 and 2: errors were found (2 when output would still have been written).
      if (timedOut) fail(new ToolError(`TypeScript took longer than ${CHECK_TIMEOUT_MS / 1000} seconds and was stopped`));
      else if (code === 0 || code === 1 || code === 2) done(stdout);
      else fail(new ToolError(`TypeScript stopped unexpectedly (exit code ${code})${stderr.trim() ? `: ${stderr.trim().split('\n').slice(-3).join(' | ')}` : ''}`));
    });
  });
}
