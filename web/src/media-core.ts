// Runs media jobs on the ffmpeg.wasm core (@ffmpeg/core, the single-threaded
// build). Every job gets a fresh instance of the compiled module: FFmpeg's
// command-line code keeps global state between runs, and reusing one instance
// for many jobs eventually corrupts its memory. A new instance costs a few
// milliseconds once the module is compiled. The browser's media worker uses
// this, and so does test/media.test.ts, which loads the same core in Node to
// compare it with the system ffmpeg.
import { ToolError } from '../../src/errors.ts';
import { ffmpegFailure, probeArgs } from '../../src/engines/media/core.ts';
import type { Media, MediaFile, MediaJob } from '../../src/platform.ts';

/** The parts of the Emscripten module @ffmpeg/core creates that are used here. */
export interface FFmpegCore {
  exec(...args: string[]): number;
  ffprobe(...args: string[]): number;
  setTimeout(ms: number): void;
  setLogger(logger: (data: { type: string; message: string }) => void): void;
  reset(): void;
  FS: {
    mkdir(path: string): void;
    chdir(path: string): void;
    readdir(path: string): string[];
    writeFile(path: string, data: Uint8Array): void;
    readFile(path: string, options?: { encoding: 'binary' }): Uint8Array;
  };
}

/** The core's factory (the default export of ffmpeg-core.js). */
export type CoreFactory = (options: object) => Promise<FFmpegCore>;

/** A factory that makes instances from a module compiled once. */
export function fromModule(factory: CoreFactory, module: WebAssembly.Module): () => Promise<FFmpegCore> {
  return () => factory({
    instantiateWasm(imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void) {
      void WebAssembly.instantiate(module, imports).then((instance) => done(instance, module));
      return {};
    },
  });
}

/** Longest one command may run; the core stops itself and reports failure. */
export const COMMAND_TIMEOUT_MS = 10 * 60_000;

const DIR = '/job';
const safeName = (name: string) => /^[A-Za-z0-9._-]+$/.test(name) && !name.startsWith('.');

/** The length of a job file in seconds, from ffprobe; undefined when it has none (a still picture) or cannot be read. */
function lengthOf(core: FFmpegCore, call: (kind: 'exec' | 'ffprobe', args: string[]) => unknown, name: string): number | undefined {
  // Written outside the job directory, so it is not taken for an output.
  const report = '/length.json';
  try {
    call('ffprobe', [...probeArgs(), name, '-o', report]);
    const parsed = JSON.parse(new TextDecoder().decode(core.FS.readFile(report, { encoding: 'binary' }))) as { format?: { duration?: string } };
    const length = Number(parsed.format?.duration);
    return Number.isFinite(length) && length > 0 ? length : undefined;
  } catch {
    return undefined;
  }
}

/** Seconds from an ffmpeg time: plain seconds ("12.5") or [HH:]MM:SS[.ms]. */
function seconds(text: string | undefined): number | undefined {
  if (text === undefined) return undefined;
  const parts = text.split(':').map(Number);
  if (parts.some((part) => !Number.isFinite(part))) return undefined;
  return parts.reduce((total, part) => total * 60 + part, 0);
}

/** How long a command's output runs, from the input's length and any -ss, -t or -to it gives. */
function outputLength(args: string[], inputLength: number): number {
  const option = (name: string) => { const at = args.lastIndexOf(name); return at >= 0 ? seconds(args[at + 1]) : undefined; };
  const start = option('-ss') ?? 0;
  const length = option('-t') ?? (option('-to') !== undefined ? option('-to')! - start : inputLength - start);
  return Math.min(length, inputLength - start);
}

/**
 * Runs media jobs. `onProgress`, when given, hears how far each command has got ("Processing: 42%…"): FFmpeg is
 * asked to write its progress (`-progress pipe:1`), and its output time is measured against the input's length.
 */
export function coreMedia(newCore: () => Promise<FFmpegCore>, onProgress?: (text: string) => void): Media {
  /** Where a running command has got to, in seconds of output; reported to onProgress. */
  let progress: ((outSeconds: number) => void) | undefined;
  /** A fresh instance with the inputs written to /job, its working directory, and a log of what ffmpeg printed. */
  async function open(inputs: MediaFile[]) {
    for (const file of inputs) if (!safeName(file.name)) throw new Error(`unsafe job file name: ${file.name}`);
    const core = await newCore();
    let log: string[] = [];
    core.setLogger(({ type, message }) => {
      // -progress writes key=value lines to standard output; out_time_us is the output's length so far.
      if (type === 'stdout') {
        const done = /^out_time_us=(\d+)/.exec(message);
        if (done) progress?.(Number(done[1]) / 1e6);
        return;
      }
      if (type !== 'stderr' || message.startsWith('Aborted(')) return;
      log.push(message);
      if (log.length > 50) log = log.slice(-50);
    });
    core.FS.mkdir(DIR);
    core.FS.chdir(DIR);
    for (const file of inputs) core.FS.writeFile(file.name, file.bytes);

    const failure = (name: 'ffmpeg' | 'ffprobe', started: number) => {
      if (performance.now() - started >= COMMAND_TIMEOUT_MS) return new ToolError(`${name} took longer than ${COMMAND_TIMEOUT_MS / 60_000} minutes and was stopped`);
      return ffmpegFailure(name, log);
    };

    /** Run one command. ffprobe's return code is not reliable in this build (it stays -1), so the caller judges it by its output. */
    const call = (kind: 'exec' | 'ffprobe', args: string[]): (() => ToolError) => {
      log = [];
      const started = performance.now();
      core.setTimeout(COMMAND_TIMEOUT_MS);
      let code: number;
      try {
        code = kind === 'exec' ? core.exec(...args) : core.ffprobe(...args);
      } catch {
        throw new ToolError(`FFmpeg (WebAssembly) crashed on this file${log.length ? `: ${log.slice(-2).join(' | ')}` : ''}`);
      }
      core.reset();
      const fail = () => failure(kind === 'exec' ? 'ffmpeg' : 'ffprobe', started);
      if (kind === 'exec' && code !== 0) throw fail();
      return fail;
    };
    return { core, call };
  }

  return {
    async run(job: MediaJob) {
      // One instance runs a handful of commands well, but this build wears out over many (a 200-part split crashed it),
      // so a long job moves to a fresh instance every BATCH commands, taking the files made so far along as inputs.
      const BATCH = 20;
      const given = new Set(job.inputs.map((file) => file.name));
      let carried: MediaFile[] = [];
      let inputLength: number | undefined;
      try {
        for (let from = 0; from < Math.max(1, job.commands.length); from += BATCH) {
          const { core, call } = await open([...job.inputs, ...carried]);
          // The first input's length, read once, is what progress is measured against.
          if (onProgress && from === 0 && job.inputs[0]) inputLength = lengthOf(core, call, job.inputs[0].name);
          job.commands.slice(from, from + BATCH).forEach((args, i) => {
            const step = from + i;
            const total = inputLength ? outputLength(args, inputLength) : 0;
            let shown = -1;
            progress = total > 0 ? (outSeconds) => {
              const percent = Math.min(99, Math.floor((outSeconds / total) * 100));
              if (percent <= shown) return;
              shown = percent;
              onProgress!(`Processing${job.commands.length > 1 ? ` (step ${step + 1} of ${job.commands.length})` : ''}: ${percent}%…`);
            } : undefined;
            call('exec', progress ? ['-progress', 'pipe:1', '-nostats', ...args] : args);
          });
          carried = core.FS.readdir(DIR).filter((name) => name !== '.' && name !== '..' && !given.has(name))
            .map((name) => ({ name, bytes: core.FS.readFile(`${DIR}/${name}`, { encoding: 'binary' }) }));
        }
      } finally {
        progress = undefined;
      }
      return carried.sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
    },
    async probe(file, options) {
      progress = undefined;
      const { core, call } = await open([file]);
      const fail = call('ffprobe', [...probeArgs(options?.countFrames), file.name, '-o', 'probe.json']);
      let parsed: { format?: unknown } | undefined;
      try {
        parsed = JSON.parse(new TextDecoder().decode(core.FS.readFile(`${DIR}/probe.json`, { encoding: 'binary' })));
      } catch {
        parsed = undefined;
      }
      // An unreadable file leaves no output, or output without a format section.
      if (!parsed?.format) throw fail();
      return parsed;
    },
  };
}
