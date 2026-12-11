// Runs pandoc.wasm on an in-memory file system: the browser's way. A small WASI
// layer (@bjorn3/browser_wasi_shim, MIT or Apache-2.0) gives pandoc one directory,
// "/", holding only the current job's files. The website's pandoc worker uses this,
// and so does test/pandoc.test.ts, which runs the same module in Node to compare it
// with node:wasi.
import { File, OpenFile, PreopenDirectory, WASI, type Inode } from '@bjorn3/browser_wasi_shim';
import { ToolError } from '../../src/errors.ts';
import { callPandoc, IO_FILES, jobOptions, pandocFailure, startPandoc, warningLines, type PandocExports } from '../../src/engines/pandoc/wasm.ts';
import type { MediaFile, Pandoc } from '../../src/platform.ts';

/** Starts one instance of the compiled module. If a conversion traps, the next one starts a new instance. */
export async function shimPandoc(module: WebAssembly.Module): Promise<Pandoc> {
  interface Running { ex: PandocExports; files: Map<string, Inode>; version: string }

  const bytesOf = (files: Map<string, Inode>, name: string): Uint8Array | undefined => {
    const entry = files.get(name);
    return entry instanceof File ? entry.data : undefined;
  };
  const text = (files: Map<string, Inode>, name: string) => new TextDecoder().decode(bytesOf(files, name) ?? new Uint8Array());
  const reset = (files: Map<string, Inode>, inputs: MediaFile[]) => {
    files.clear();
    for (const name of IO_FILES) files.set(name, new File([]));
    for (const file of inputs) files.set(file.name, new File(file.bytes, { readonly: true }));
  };

  async function start(): Promise<Running> {
    const files = new Map<string, Inode>();
    const wasi = new WASI([], [], [new OpenFile(new File([])), new OpenFile(new File([])), new OpenFile(new File([])), new PreopenDirectory('/', files)]);
    const instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasi.wasiImport as WebAssembly.ModuleImports });
    const ex = instance.exports as unknown as PandocExports;
    wasi.initialize({ exports: { memory: ex.memory } });
    startPandoc(ex);
    reset(files, []);
    callPandoc(ex, 'query', { query: 'version' });
    return { ex, files, version: String(JSON.parse(text(files, 'stdout') || '""')) };
  }

  let running: Running | undefined = await start();
  return {
    async convert(job) {
      const target = running ?? (running = await start());
      reset(target.files, [job.input]);
      try {
        callPandoc(target.ex, 'convert', jobOptions(job, job.input.name));
      } catch (error) {
        // A trap leaves the runtime in an unknown state: the next conversion starts a new instance.
        running = undefined;
        throw new ToolError(`pandoc stopped while converting this document: ${(error as Error).message}`);
      }
      const stderr = text(target.files, 'stderr');
      const stdout = text(target.files, 'stdout');
      const files = [job.output, job.extractMedia].flatMap((name) => {
        const bytes = name ? bytesOf(target.files, name) : undefined;
        return name && bytes?.length ? [{ name, bytes: bytes.slice() }] : [];
      });
      const warnings = warningLines(text(target.files, 'warnings'));
      target.files.clear(); // Let the job's files go.
      if (stderr.trim() && !stdout && files.length === 0) throw pandocFailure(stderr);
      return { text: stdout, files, warnings, version: target.version };
    },
  };
}
