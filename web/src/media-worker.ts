// A module worker that runs FFmpeg (ffmpeg.wasm) off the page's main thread.
// The core's JavaScript and WebAssembly are fetched from this site on the first
// request, the download is reported as progress, and the module is compiled once.
import { coreMedia, fromModule, type CoreFactory } from './media-core.ts';
import type { Media } from '../../src/platform.ts';

export type Message =
  | { kind: 'run'; job: Parameters<Media['run']>[0] }
  | { kind: 'probe'; file: Parameters<Media['probe']>[0]; countFrames: boolean };
export type Request = Message & { id: number; base: string };

export type Reply =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; error: { name: string; message: string } }
  | { progress: { loaded: number; total: number } }
  /** How far the running job has got, in words ("Processing: 42%…"). */
  | { status: string };

const scope = self as unknown as { postMessage(message: Reply, transfer?: Transferable[]): void; onmessage: ((event: MessageEvent) => void) | null; location: Location };

let media: Promise<Media> | undefined;

async function download(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`FFmpeg could not be downloaded (${response.status} ${url})`);
  const total = Number(response.headers.get('content-length')) || 0;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  let last = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    if (loaded - last > 512 * 1024) { last = loaded; scope.postMessage({ progress: { loaded, total } }); }
  }
  scope.postMessage({ progress: { loaded, total: total || loaded } });
  const bytes = new Uint8Array(loaded);
  let at = 0;
  for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length; }
  return bytes.buffer;
}

function load(base: string): Promise<Media> {
  return (media ??= (async () => {
    const [factory, wasm] = await Promise.all([
      import(/* @vite-ignore */ new URL('ffmpeg-core.js', base).href).then((module) => module.default as CoreFactory),
      download(new URL('ffmpeg-core.wasm', base).href),
    ]);
    return coreMedia(fromModule(factory, await WebAssembly.compile(wasm)), (status) => scope.postMessage({ status }));
  })().catch((error: unknown) => {
    media = undefined; // Let the next request try again.
    throw error;
  }));
}

scope.onmessage = async (event: MessageEvent<Request>) => {
  const request = event.data;
  try {
    const ready = await load(request.base);
    const value = request.kind === 'run' ? await ready.run(request.job) : await ready.probe(request.file, { countFrames: request.countFrames });
    const transfer = request.kind === 'run' ? (value as { bytes: Uint8Array }[]).map((file) => file.bytes.buffer as ArrayBuffer) : [];
    scope.postMessage({ id: request.id, ok: true, value }, transfer);
  } catch (error) {
    const { name, message } = error instanceof Error ? error : { name: 'Error', message: String(error) };
    scope.postMessage({ id: request.id, ok: false, error: { name, message } });
  }
};
