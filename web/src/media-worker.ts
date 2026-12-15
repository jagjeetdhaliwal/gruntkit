// A module worker that runs FFmpeg (ffmpeg.wasm) off the page's main thread.
// The core's JavaScript and WebAssembly are fetched from this site on the first
// request, the download is reported as progress, and the module is compiled once.
import { imported, problemOf, type LoadProblem } from '../../src/load-failure.ts';
import type { Media } from '../../src/platform.ts';
import { download } from './download.ts';
import { coreMedia, fromModule, type CoreFactory } from './media-core.ts';

export type Message =
  | { kind: 'run'; job: Parameters<Media['run']>[0] }
  | { kind: 'probe'; file: Parameters<Media['probe']>[0]; countFrames: boolean };
export type Request = Message & { id: number; base: string };

export type Reply =
  | { id: number; ok: true; value: unknown }
  /** FFmpeg did not arrive or start: what kind of failure it was, for the page to put into words. */
  | { id: number; ok: false; load: LoadProblem }
  | { id: number; ok: false; error: { name: string; message: string } }
  | { progress: { loaded: number; total: number } }
  /** How far the running job has got, in words ("Processing: 42%…"). */
  | { status: string };

const scope = self as unknown as { postMessage(message: Reply, transfer?: Transferable[]): void; onmessage: ((event: MessageEvent) => void) | null; location: Location };

let media: Promise<Media> | undefined;

function load(base: string): Promise<Media> {
  return (media ??= (async () => {
    const [factory, wasm] = await Promise.all([
      imported(import(/* @vite-ignore */ new URL('ffmpeg-core.js', base).href)).then((module) => module.default as CoreFactory),
      download(new URL('ffmpeg-core.wasm', base).href, { onProgress: (progress) => scope.postMessage({ progress }) }),
    ]);
    return coreMedia(fromModule(factory, await WebAssembly.compile(wasm)), (status) => scope.postMessage({ status }));
  })().catch((error: unknown) => {
    media = undefined; // Let the next request try again.
    throw error;
  }));
}

scope.onmessage = async (event: MessageEvent<Request>) => {
  const request = event.data;
  let ready: Media;
  try {
    ready = await load(request.base);
  } catch (error) {
    scope.postMessage({ id: request.id, ok: false, load: problemOf(error) });
    return;
  }
  try {
    const value = request.kind === 'run' ? await ready.run(request.job) : await ready.probe(request.file, { countFrames: request.countFrames });
    const transfer = request.kind === 'run' ? (value as { bytes: Uint8Array }[]).map((file) => file.bytes.buffer as ArrayBuffer) : [];
    scope.postMessage({ id: request.id, ok: true, value }, transfer);
  } catch (error) {
    const { name, message } = error instanceof Error ? error : { name: 'Error', message: String(error) };
    scope.postMessage({ id: request.id, ok: false, error: { name, message } });
  }
};
