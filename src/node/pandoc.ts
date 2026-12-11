// The Node side of the `pandoc` capability. Gruntkit does not ship pandoc (it is
// GPL-2.0-or-later); it uses, in this order:
//
//   1. GRUNTKIT_PANDOC_WASM: the path of a pandoc.wasm (or pandoc.wasm.gz), run with node:wasi;
//   2. GRUNTKIT_PANDOC: the path of a pandoc program;
//   3. pandoc.wasm (or .wasm.gz) in the cache folder: $XDG_CACHE_HOME/gruntkit/pandoc/, or
//      ~/.cache/gruntkit/pandoc/ (%LOCALAPPDATA%\gruntkit\pandoc\ on Windows);
//   4. in a checkout of Gruntkit, vendor-build/pandoc/<version>/ (scripts/fetch-pandoc.ts puts it there);
//   5. a pandoc program on PATH.
//
// pandoc.wasm sees only a private temporary folder (preopened as "/"), runs with
// pandoc's sandbox on, and is started once per process. A pandoc program runs in a
// fresh temporary folder each time, with --sandbox, no shell and a time limit.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { ToolError, UnsupportedError } from '../errors.ts';
import { PANDOC_VERSION, PANDOC_WASM_ZIP } from '../engines/pandoc/version.ts';
import { callPandoc, IO_FILES, jobOptions, pandocFailure, programArgs, startPandoc, warningLines, type PandocExports } from '../engines/pandoc/wasm.ts';
import type { MediaFile, Pandoc, PandocJob, PandocRun } from '../platform.ts';

/** Longest a pandoc program may run on one document. */
const PROGRAM_TIMEOUT_MS = 5 * 60_000;

/** The cache folder searched for pandoc.wasm. */
export function pandocCacheDir(): string {
  const base = process.env.XDG_CACHE_HOME || (process.platform === 'win32' && process.env.LOCALAPPDATA) || join(homedir(), '.cache');
  return join(base, 'gruntkit', 'pandoc');
}

export function missingPandoc(): string {
  return `This tool needs pandoc, which was not found. Either install pandoc 3 or later (macOS: brew install pandoc; Windows: winget install pandoc; others: https://pandoc.org/installing.html) so it is on your PATH, `
    + `or download ${PANDOC_WASM_ZIP} and put the pandoc.wasm inside it at ${join(pandocCacheDir(), 'pandoc.wasm')} (or set GRUNTKIT_PANDOC_WASM to its path). Pandoc is GPL-2.0-or-later and is not bundled with Gruntkit.`;
}

type Found = { kind: 'wasm'; path: string } | { kind: 'program'; path: string };

function wasmIn(dir: string): string | undefined {
  for (const name of ['pandoc.wasm', 'pandoc.wasm.gz']) if (existsSync(join(dir, name))) return join(dir, name);
  return undefined;
}

/** Where pandoc is, without running anything; a program on PATH is assumed and checked when it runs. */
export function findPandoc(env: NodeJS.ProcessEnv = process.env): Found {
  if (env.GRUNTKIT_PANDOC_WASM) {
    if (!existsSync(env.GRUNTKIT_PANDOC_WASM)) throw new UnsupportedError(`GRUNTKIT_PANDOC_WASM names ${env.GRUNTKIT_PANDOC_WASM}, which does not exist. ${missingPandoc()}`);
    return { kind: 'wasm', path: env.GRUNTKIT_PANDOC_WASM };
  }
  if (env.GRUNTKIT_PANDOC) return { kind: 'program', path: env.GRUNTKIT_PANDOC };
  const cached = wasmIn(pandocCacheDir());
  if (cached) return { kind: 'wasm', path: cached };
  const vendored = wasmIn(fileURLToPath(new URL(`../../vendor-build/pandoc/${PANDOC_VERSION}/`, import.meta.url)));
  if (vendored) return { kind: 'wasm', path: vendored };
  return { kind: 'program', path: 'pandoc' };
}

// ----- pandoc.wasm with node:wasi

interface Instance { ex: PandocExports; dir: string; version: string; path: string }
let starting: Promise<Instance> | undefined;
let live: Instance | undefined;

/** Runs `work` without the "WASI is an experimental feature" warning, so the command line's output stays clean. */
async function quietly<T>(work: () => T | Promise<T>): Promise<T> {
  const emit = process.emitWarning;
  process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    if (String(typeof warning === 'string' ? warning : warning.message).includes('WASI')) return;
    (emit as (...args: unknown[]) => void).call(process, warning, ...rest);
  }) as typeof process.emitWarning;
  try {
    return await work();
  } finally {
    process.emitWarning = emit;
  }
}

async function startInstance(path: string): Promise<Instance> {
  let module: WebAssembly.Module;
  try {
    const bytes = await readFile(path);
    module = await WebAssembly.compile(path.endsWith('.gz') ? gunzipSync(bytes) : bytes);
  } catch (error) {
    throw new UnsupportedError(`${path} could not be loaded as pandoc.wasm: ${(error as Error).message}. ${missingPandoc()}`);
  }
  const { WASI } = await quietly(() => import('node:wasi'));
  const dir = mkdtempSync(join(tmpdir(), 'gruntkit-pandoc-'));
  const wasi = await quietly(() => new WASI({ version: 'preview1', args: [], env: {}, preopens: { '/': dir }, returnOnExit: true }));
  const created = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasi.wasiImport as WebAssembly.ModuleImports });
  const ex = created.exports as unknown as PandocExports;
  // initialize() refuses a module that exports _start, which pandoc.wasm does but is not called here.
  wasi.initialize({ exports: { memory: ex.memory } });
  startPandoc(ex);
  const started: Instance = { ex, dir, version: '', path };
  started.version = String(JSON.parse(query(started, { query: 'version' }) || '""'));
  return started;
}

/** The running instance for this pandoc.wasm, started on first use: one at a time, however many calls wait for it. */
async function instance(path: string): Promise<Instance> {
  if (live?.path === path) return live;
  if (live) dropInstance();
  starting ??= startInstance(path).finally(() => { starting = undefined; });
  const started = await starting;
  if (started.path !== path) return instance(path);
  live = started;
  return started;
}

function reset(dir: string): void {
  for (const name of readdirSync(dir)) rmSync(join(dir, name), { recursive: true, force: true });
  for (const name of IO_FILES) writeFileSync(join(dir, name), '');
}

function query(target: Instance, options: object): string {
  reset(target.dir);
  callPandoc(target.ex, 'query', options);
  return readFileSync(join(target.dir, 'stdout'), 'utf8');
}

function dropInstance(): void {
  if (live) rmSync(live.dir, { recursive: true, force: true });
  live = undefined;
}
process.once('exit', dropInstance);

async function runWasm(path: string, job: PandocJob): Promise<PandocRun> {
  const target = await instance(path);
  const { dir } = target;
  reset(dir);
  writeFileSync(join(dir, job.input.name), job.input.bytes);
  try {
    callPandoc(target.ex, 'convert', jobOptions(job, job.input.name));
  } catch (error) {
    // A trap leaves the runtime in an unknown state: the next conversion starts a new instance.
    dropInstance();
    throw new ToolError(`pandoc stopped while converting this document: ${(error as Error).message}`);
  }
  const read = (name: string) => (existsSync(join(dir, name)) && statSync(join(dir, name)).isFile() ? new Uint8Array(readFileSync(join(dir, name))) : undefined);
  const stderr = new TextDecoder().decode(read('stderr'));
  const text = new TextDecoder().decode(read('stdout'));
  const files = [job.output, job.extractMedia].flatMap((name) => {
    const bytes = name ? read(name) : undefined;
    return name && bytes?.length ? [{ name, bytes }] : [];
  });
  const warnings = warningLines(new TextDecoder().decode(read('warnings')));
  reset(dir); // The document does not stay on disk between conversions.
  if (stderr.trim() && !text && files.length === 0) throw pandocFailure(stderr);
  return { text, files, warnings, version: target.version };
}

// ----- a pandoc program

interface Exit { code: number | null; stdout: string; stderr: string }

function exec(program: string, args: string[], cwd: string): Promise<Exit> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, shell: false });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { if (stdout.length < 256 * 1024 * 1024) stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-8000); });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, PROGRAM_TIMEOUT_MS);
    child.on('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(error.code === 'ENOENT' ? new UnsupportedError(program === 'pandoc' ? missingPandoc() : `GRUNTKIT_PANDOC names ${program}, which could not be run. ${missingPandoc()}`) : error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) reject(new ToolError(`pandoc took longer than ${PROGRAM_TIMEOUT_MS / 60_000} minutes and was stopped`));
      else resolve({ code, stdout, stderr });
    });
  });
}

const versions = new Map<string, Promise<string>>();

function programVersion(program: string): Promise<string> {
  let known = versions.get(program);
  if (!known) {
    known = exec(program, ['--version'], tmpdir()).then((exit) => /pandoc(?:\.exe)?\s+([\d.]+)/i.exec(exit.stdout)?.[1] ?? 'unknown');
    known.catch(() => versions.delete(program));
    versions.set(program, known);
  }
  return known;
}

async function runProgram(program: string, job: PandocJob): Promise<PandocRun> {
  const version = await programVersion(program);
  const dir = await mkdtemp(join(tmpdir(), 'gruntkit-pandoc-'));
  try {
    await writeFile(join(dir, job.input.name), job.input.bytes);
    // --log writes the warnings as JSON, as pandoc.wasm does; --quiet keeps them off standard error.
    const exit = await exec(program, programArgs(job, job.input.name, ['--log=warnings.json', '--quiet']), dir);
    if (exit.code !== 0) throw pandocFailure(exit.stderr);
    const files: MediaFile[] = [];
    for (const name of [job.output, job.extractMedia]) {
      if (!name || !existsSync(join(dir, name)) || !statSync(join(dir, name)).isFile()) continue;
      files.push({ name, bytes: new Uint8Array(await readFile(join(dir, name))) });
    }
    const log = existsSync(join(dir, 'warnings.json')) ? await readFile(join(dir, 'warnings.json'), 'utf8') : '';
    return { text: exit.stdout, files, warnings: warningLines(log), version };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function nodePandoc(): Pandoc {
  return {
    async convert(job) {
      if (!/^[A-Za-z0-9._-]+$/.test(job.input.name)) throw new Error(`unsafe job file name: ${job.input.name}`);
      const found = findPandoc();
      return found.kind === 'wasm' ? runWasm(found.path, job) : runProgram(found.path, job);
    },
  };
}

/** For tests: forget the started pandoc.wasm. */
export function resetPandoc(): void {
  dropInstance();
}
