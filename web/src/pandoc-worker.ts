// A module worker that runs pandoc (the official pandoc.wasm, GPL-2.0-or-later)
// off the page's main thread. On the first request it fetches the gzipped module
// from this site, reporting the download, unpacks it with DecompressionStream as
// it arrives, compiles it and starts it once (see pandoc-core.ts).
import type { Pandoc, PandocJob, PandocRun } from '../../src/platform.ts';
import { shimPandoc } from './pandoc-core.ts';

export type Request = { id: number; url: string; job: PandocJob };
export type Reply =
  | { id: number; ok: true; value: PandocRun }
  | { id: number; ok: false; error: { name: string; message: string } }
  | { progress: { loaded: number; total: number } };

const scope = self as unknown as { postMessage(message: Reply, transfer?: Transferable[]): void; onmessage: ((event: MessageEvent) => void) | null };

let pandoc: Promise<Pandoc> | undefined;

async function download(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`pandoc could not be downloaded (${response.status} ${url})`);
  const total = Number(response.headers.get('content-length')) || 0;
  let loaded = 0;
  let last = 0;
  const counted = response.body.pipeThrough(new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
    transform(chunk, controller) {
      loaded += chunk.length;
      if (loaded - last > 512 * 1024) { last = loaded; scope.postMessage({ progress: { loaded, total } }); }
      controller.enqueue(chunk);
    },
    flush() { scope.postMessage({ progress: { loaded, total: total || loaded } }); },
  }));
  // The file is stored gzipped (about 16 MB instead of 60) and unpacked here.
  const gunzip = new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>;
  return new Response(counted.pipeThrough(gunzip)).arrayBuffer();
}

const load = (url: string): Promise<Pandoc> => (pandoc ??= download(url).then((bytes) => WebAssembly.compile(bytes)).then(shimPandoc).catch((error: unknown) => {
  pandoc = undefined; // Let the next request try again.
  throw error;
}));

scope.onmessage = async (event: MessageEvent<Request>) => {
  const request = event.data;
  try {
    const value = await (await load(request.url)).convert(request.job);
    scope.postMessage({ id: request.id, ok: true, value }, value.files.map((file) => file.bytes.buffer as ArrayBuffer));
  } catch (error) {
    const { name, message } = error instanceof Error ? error : { name: 'Error', message: String(error) };
    scope.postMessage({ id: request.id, ok: false, error: { name, message } });
  }
};
