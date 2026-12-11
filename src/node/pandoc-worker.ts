// Runs pandoc.wasm on its own thread for src/node/pandoc.ts, so a long conversion never
// stalls the MCP server or anything else on the main thread. The thread keeps one
// started instance and takes one job at a time; pandoc.wasm sees only a private
// temporary folder (preopened as "/") with pandoc's sandbox on.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parentPort } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';
import { callPandoc, IO_FILES, jobOptions, startPandoc, warningLines, type PandocExports } from '../engines/pandoc/wasm.ts';
import type { PandocJob } from '../platform.ts';

/** What the thread sends back for one job. */
export type WorkerReply =
  | { ok: true; text: string; files: { name: string; bytes: Uint8Array }[]; warnings: string[]; version: string; stderr: string }
  | { ok: false; kind: 'unsupported' | 'tool'; message: string };

interface Instance { ex: PandocExports; dir: string; version: string; path: string }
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

function reset(dir: string): void {
  for (const name of readdirSync(dir)) rmSync(join(dir, name), { recursive: true, force: true });
  for (const name of IO_FILES) writeFileSync(join(dir, name), '');
}

function drop(): void {
  if (live) rmSync(live.dir, { recursive: true, force: true });
  live = undefined;
}

async function instance(path: string): Promise<Instance> {
  if (live?.path === path) return live;
  drop();
  const bytes = await readFile(path);
  const module = await WebAssembly.compile(path.endsWith('.gz') ? gunzipSync(bytes) : bytes);
  const { WASI } = await quietly(() => import('node:wasi'));
  const dir = mkdtempSync(join(tmpdir(), 'gruntkit-pandoc-'));
  const wasi = await quietly(() => new WASI({ version: 'preview1', args: [], env: {}, preopens: { '/': dir }, returnOnExit: true }));
  const created = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasi.wasiImport as WebAssembly.ModuleImports });
  const ex = created.exports as unknown as PandocExports;
  // initialize() refuses a module that exports _start, which pandoc.wasm does but is not called here.
  wasi.initialize({ exports: { memory: ex.memory } });
  startPandoc(ex);
  const started: Instance = { ex, dir, version: '', path };
  reset(dir);
  callPandoc(ex, 'query', { query: 'version' });
  started.version = String(JSON.parse(readFileSync(join(dir, 'stdout'), 'utf8') || '""'));
  live = started;
  return started;
}

async function run(path: string, job: PandocJob): Promise<WorkerReply> {
  let target: Instance;
  try {
    target = await instance(path);
  } catch (error) {
    drop();
    return { ok: false, kind: 'unsupported', message: `${path} could not be loaded as pandoc.wasm: ${(error as Error).message}.` };
  }
  const { dir } = target;
  reset(dir);
  writeFileSync(join(dir, job.input.name), job.input.bytes);
  try {
    callPandoc(target.ex, 'convert', jobOptions(job, job.input.name));
  } catch (error) {
    // A trap leaves the runtime in an unknown state: the next conversion starts a new instance.
    drop();
    return { ok: false, kind: 'tool', message: `pandoc stopped while converting this document: ${(error as Error).message}` };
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
  return { ok: true, text, files, warnings, version: target.version, stderr };
}

process.once('exit', drop);
parentPort?.on('message', (message: { id: number; path: string; job: PandocJob }) => {
  void run(message.path, message.job)
    .catch((error: unknown): WorkerReply => ({ ok: false, kind: 'tool', message: (error as Error).message }))
    .then((reply) => parentPort?.postMessage({ id: message.id, reply }));
});
