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
// pandoc.wasm runs on its own thread (pandoc-worker.ts), so a long conversion never stalls
// the MCP server; it sees only a private temporary folder (preopened as "/"), runs with
// pandoc's sandbox on, is started once per process and is stopped after the time limit. A pandoc program runs in a
// fresh temporary folder each time, with --sandbox, no shell and a time limit.
import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { ToolError, UnsupportedError } from '../errors.ts';
import { PANDOC_VERSION, PANDOC_WASM_ZIP } from '../engines/pandoc/version.ts';
import { pandocFailure, programArgs, warningLines } from '../engines/pandoc/wasm.ts';
import type { WorkerReply } from './pandoc-worker.ts';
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

// ----- pandoc.wasm with node:wasi, on its own thread (src/node/pandoc-worker.ts)

let thread: Worker | undefined;
let nextId = 0;
const waiting = new Map<number, { owner: Worker; resolve: (reply: WorkerReply) => void; reject: (error: Error) => void }>();
/** Jobs run one at a time, so a time limit measures one conversion, not a queue. */
let queue: Promise<unknown> = Promise.resolve();

function stopThread(): void {
  const old = thread;
  thread = undefined;
  if (old) void old.terminate();
}

function worker(): Worker {
  if (thread) return thread;
  // Under node src/cli.ts this file is .ts; in the published package it is .js.
  const file = new URL(`./pandoc-worker${import.meta.url.endsWith('.ts') ? '.ts' : '.js'}`, import.meta.url);
  const created = new Worker(file);
  created.on('message', ({ id, reply }: { id: number; reply: WorkerReply }) => {
    waiting.get(id)?.resolve(reply);
    waiting.delete(id);
    if (![...waiting.values()].some((job) => job.owner === created)) created.unref(); // An idle thread never keeps the process alive.
  });
  const fail = (error: Error) => {
    if (thread === created) thread = undefined;
    // Only this thread's jobs: a thread stopped earlier may report its exit after a new one has started.
    for (const [id, job] of waiting) if (job.owner === created) { job.reject(error); waiting.delete(id); }
  };
  created.on('error', fail);
  created.on('exit', (code) => fail(new ToolError(`pandoc's thread stopped unexpectedly (exit code ${code})`)));
  created.unref();
  thread = created;
  return created;
}

function ask(path: string, job: PandocJob): Promise<WorkerReply> {
  const run = queue.then(() => new Promise<WorkerReply>((resolve, reject) => {
    const target = worker();
    const id = nextId++;
    const timer = setTimeout(() => {
      waiting.delete(id);
      stopThread(); // A runaway conversion is stopped; the next one starts a fresh thread.
      reject(new ToolError(`pandoc took longer than ${PROGRAM_TIMEOUT_MS / 60_000} minutes and was stopped`));
    }, PROGRAM_TIMEOUT_MS);
    timer.unref();
    waiting.set(id, {
      owner: target,
      resolve: (reply) => { clearTimeout(timer); resolve(reply); },
      reject: (error) => { clearTimeout(timer); reject(error); },
    });
    target.ref();
    target.postMessage({ id, path, job });
  }));
  queue = run.catch(() => undefined);
  return run;
}

async function runWasm(path: string, job: PandocJob): Promise<PandocRun> {
  const reply = await ask(path, job);
  if (!reply.ok) throw reply.kind === 'unsupported' ? new UnsupportedError(`${reply.message} ${missingPandoc()}`) : new ToolError(reply.message);
  if (reply.stderr.trim() && !reply.text && reply.files.length === 0) throw pandocFailure(reply.stderr);
  return { text: reply.text, files: reply.files, warnings: reply.warnings, version: reply.version };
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

/** For tests: stop pandoc's thread, so the next conversion starts afresh. */
export function resetPandoc(): void {
  stopThread();
}
