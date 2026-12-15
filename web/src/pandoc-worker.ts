// A module worker that runs pandoc (the official pandoc.wasm, GPL-2.0-or-later)
// off the page's main thread. On the first request it fetches the gzipped module
// from this site, reporting the download, unpacks it with DecompressionStream as
// it arrives, compiles it and starts it once (see pandoc-core.ts).
import { problemOf, type LoadProblem } from '../../src/load-failure.ts';
import type { Pandoc, PandocJob, PandocRun } from '../../src/platform.ts';
import { download } from './download.ts';
import { shimPandoc } from './pandoc-core.ts';

export type Request = { id: number; url: string; job: PandocJob };
export type Reply =
  | { id: number; ok: true; value: PandocRun }
  /** pandoc did not arrive or start: what kind of failure it was, for the page to put into words. */
  | { id: number; ok: false; load: LoadProblem }
  | { id: number; ok: false; error: { name: string; message: string } }
  | { progress: { loaded: number; total: number } };

const scope = self as unknown as { postMessage(message: Reply, transfer?: Transferable[]): void; onmessage: ((event: MessageEvent) => void) | null };

let pandoc: Promise<Pandoc> | undefined;

// The file is stored gzipped (about 16 MB instead of 60) and unpacked as it arrives.
const fetched = (url: string): Promise<ArrayBuffer> => download(url, { gzip: true, onProgress: (progress) => scope.postMessage({ progress }) });

const load = (url: string): Promise<Pandoc> => (pandoc ??= fetched(url).then((bytes) => WebAssembly.compile(bytes)).then(shimPandoc).catch((error: unknown) => {
  pandoc = undefined; // Let the next request try again.
  throw error;
}));

scope.onmessage = async (event: MessageEvent<Request>) => {
  const request = event.data;
  let ready: Pandoc;
  try {
    ready = await load(request.url);
  } catch (error) {
    scope.postMessage({ id: request.id, ok: false, load: problemOf(error) });
    return;
  }
  try {
    const value = await ready.convert(request.job);
    scope.postMessage({ id: request.id, ok: true, value }, value.files.map((file) => file.bytes.buffer as ArrayBuffer));
  } catch (error) {
    const { name, message } = error instanceof Error ? error : { name: 'Error', message: String(error) };
    scope.postMessage({ id: request.id, ok: false, error: { name, message } });
  }
};
