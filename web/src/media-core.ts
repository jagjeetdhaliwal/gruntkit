// Runs media jobs on the ffmpeg.wasm core (@ffmpeg/core, the single-threaded
// build). Every job gets a fresh instance of the compiled module: FFmpeg's
// command-line code keeps global state between runs, and reusing one instance
// for many jobs eventually corrupts its memory. A new instance costs a few
// milliseconds once the module is compiled. The browser's media worker uses
// this, and so does test/media.test.ts, which loads the same core in Node to
// compare it with the system ffmpeg.
import { ToolError } from '../../src/errors.ts';
import { probeArgs } from '../../src/engines/media/core.ts';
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

export function coreMedia(newCore: () => Promise<FFmpegCore>): Media {
  /** A fresh instance with the inputs written to /job, its working directory, and a log of what ffmpeg printed. */
  async function open(inputs: MediaFile[]) {
    for (const file of inputs) if (!safeName(file.name)) throw new Error(`unsafe job file name: ${file.name}`);
    const core = await newCore();
    let log: string[] = [];
    core.setLogger(({ type, message }) => {
      if (type !== 'stderr' || message.startsWith('Aborted(')) return;
      log.push(message);
      if (log.length > 50) log = log.slice(-50);
    });
    core.FS.mkdir(DIR);
    core.FS.chdir(DIR);
    for (const file of inputs) core.FS.writeFile(file.name, file.bytes);

    const failure = (name: string, started: number) => {
      if (performance.now() - started >= COMMAND_TIMEOUT_MS) return new ToolError(`${name} took longer than ${COMMAND_TIMEOUT_MS / 60_000} minutes and was stopped`);
      const lines = log.map((line) => line.trim()).filter(Boolean).slice(-3).join(' | ');
      return new ToolError(`${name} could not process this file${lines ? `: ${lines}` : ''}`);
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
      for (let from = 0; from < Math.max(1, job.commands.length); from += BATCH) {
        const { core, call } = await open([...job.inputs, ...carried]);
        for (const args of job.commands.slice(from, from + BATCH)) call('exec', args);
        carried = core.FS.readdir(DIR).filter((name) => name !== '.' && name !== '..' && !given.has(name))
          .map((name) => ({ name, bytes: core.FS.readFile(`${DIR}/${name}`, { encoding: 'binary' }) }));
      }
      return carried.sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
    },
    async probe(file, options) {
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
