// How to drive pandoc, shared by the two ways Gruntkit runs it: the official
// pandoc.wasm (a WASI module, in a web worker on the website and with node:wasi in
// Node), and a pandoc program on the system. Nothing here imports pandoc; the
// caller hands in the module's exports or runs the program with `programArgs`.
//
// pandoc.wasm exports `convert` and `query`. Each takes a pointer to UTF-8 JSON in
// the module's memory: for `convert`, options in the form of a pandoc defaults
// file. It reads and writes files in the directory preopened as "/": the input
// files named in the options, the output file, and "stdout", "stderr" and
// "warnings" (a JSON list), which the caller creates empty before each call.
import { ToolError } from '../../errors.ts';
import type { PandocJob } from '../../platform.ts';

export interface PandocExports {
  memory: WebAssembly.Memory;
  __wasm_call_ctors(): void;
  malloc(size: number): number;
  hs_init_with_rtsopts(argc: number, argv: number): void;
  convert(pointer: number, length: number): void;
  query(pointer: number, length: number): void;
}

/** Arguments for the Haskell runtime: a 64 MB suggested heap, as pandoc's own page uses. */
export const RTS_ARGS = ['pandoc.wasm', '+RTS', '-H64m', '-RTS'];

/** The files pandoc.wasm writes besides the output: created empty before each call. */
export const IO_FILES = ['stdin', 'stdout', 'stderr', 'warnings'] as const;

/** Pictures inside a Word, ODT or EPUB input are collected into this zip in the working directory. */
export const MEDIA_ZIP = 'media.zip';

function put(ex: PandocExports, bytes: Uint8Array): number {
  const at = ex.malloc(bytes.length);
  new Uint8Array(ex.memory.buffer, at, bytes.length).set(bytes);
  return at;
}

// A fresh view each time: malloc can grow the memory, which detaches older views of it.
const setWord = (ex: PandocExports, at: number, value: number) => new DataView(ex.memory.buffer).setUint32(at, value, true);

/** Run the constructors and start the Haskell runtime. Once per instance, after the WASI layer is initialised. */
export function startPandoc(ex: PandocExports): void {
  ex.__wasm_call_ctors();
  const argv = ex.malloc(4 * (RTS_ARGS.length + 1));
  RTS_ARGS.forEach((arg, i) => setWord(ex, argv + 4 * i, put(ex, new TextEncoder().encode(`${arg}\0`))));
  setWord(ex, argv + 4 * RTS_ARGS.length, 0);
  const argc = ex.malloc(4);
  setWord(ex, argc, RTS_ARGS.length);
  const argvPointer = ex.malloc(4);
  setWord(ex, argvPointer, argv);
  ex.hs_init_with_rtsopts(argc, argvPointer);
}

/** Call `convert` or `query` with these options. The results are in the preopened directory. */
export function callPandoc(ex: PandocExports, entry: 'convert' | 'query', options: object): void {
  const bytes = new TextEncoder().encode(JSON.stringify(options));
  ex[entry](put(ex, bytes), bytes.length);
}

/** The defaults-file options for a job, with the input written as `inputName`. */
export function jobOptions(job: PandocJob, inputName: string): Record<string, unknown> {
  return {
    from: job.from,
    to: job.to,
    'input-files': [inputName],
    ...(job.output ? { 'output-file': job.output } : {}),
    ...(job.extractMedia ? { 'extract-media': job.extractMedia } : {}),
    standalone: job.standalone,
    'table-of-contents': job.toc,
    wrap: job.wrap,
    // Never read or fetch anything but the input: no included files, no pictures from the web.
    sandbox: true,
    ...(job.title ? { metadata: { title: job.title } } : {}),
  };
}

/** The same options as arguments for a pandoc program, run in the job's working directory; `extra` goes before the input. */
export function programArgs(job: PandocJob, inputName: string, extra: string[] = []): string[] {
  return [
    `--from=${job.from}`, `--to=${job.to}`,
    ...(job.output ? [`--output=${job.output}`] : []),
    ...(job.extractMedia ? [`--extract-media=${job.extractMedia}`] : []),
    ...(job.standalone ? ['--standalone'] : []),
    ...(job.toc ? ['--toc'] : []),
    `--wrap=${job.wrap}`,
    '--sandbox',
    ...(job.title ? [`--metadata=title:${job.title}`] : []),
    ...extra,
    '--', inputName,
  ];
}

/** The readable lines of pandoc's JSON warnings; informational messages are left out. */
export function warningLines(json: string): string[] {
  if (!json.trim()) return [];
  try {
    const list = JSON.parse(json) as { verbosity?: string; pretty?: string; message?: string }[];
    return list.filter((entry) => entry.verbosity !== 'INFO').map((entry) => entry.pretty ?? entry.message ?? '').filter(Boolean);
  } catch {
    return [];
  }
}

/** pandoc's error output as a ToolError, without its "ERROR:" prefix. */
export function pandocFailure(stderr: string): ToolError {
  // "Error at "input.wiki" (line 6, column 1):" names a file the person never saw; say where in their text instead.
  const message = stderr.trim().replace(/^(ERROR|\[ERROR\]|pandoc):?\s*/i, '').replace(/\s+/g, ' ').replace(/\s*\^$/, '')
    .replace(/^Error at "input\.[a-z]+" \(line (\d+), column (\d+)\):\s*/i, 'at line $1, column $2: ');
  return new ToolError(`pandoc could not convert this document: ${message.length > 600 ? `${message.slice(0, 600)}…` : message || 'it stopped without saying why'}`);
}
