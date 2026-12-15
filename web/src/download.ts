// Fetches a large file and reports how much of it has arrived, for engines downloaded on first
// use (FFmpeg, pandoc, Harper, the translation and AI models, DuckDB, Pyodide). A gzipped file is
// unpacked with DecompressionStream as it arrives, so the progress counts the bytes that really
// travel. A download that fails is a LoadFailure (src/load-failure.ts): it says which kind of
// failure it was, and never carries the browser's own words for it.
import { fetchFile, LoadFailure } from '../../src/load-failure.ts';

export interface Progress { loaded: number; total: number }

export async function download(url: string, options: { gzip?: boolean; signal?: AbortSignal; onProgress?: (progress: Progress) => void } = {}): Promise<ArrayBuffer> {
  const { gzip, signal, onProgress: report } = options;
  const response = await fetchFile(url, signal ? { signal } : undefined);
  if (!response.body) throw new LoadFailure({ kind: 'other' });
  if (gzip && typeof DecompressionStream !== 'function') throw new LoadFailure({ kind: 'unpack' });
  const total = Number(response.headers.get('content-length')) || 0;
  let loaded = 0;
  let last = 0;
  let whole = false; // every byte of the answer has come
  let packed = true; // a gzipped file starts 1f 8b: anything else is not the file
  let body = response.body.pipeThrough(new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
    transform(chunk, controller) {
      if (loaded === 0 && chunk.length >= 2) packed = chunk[0] === 0x1f && chunk[1] === 0x8b;
      loaded += chunk.length;
      if (report && loaded - last > 256 * 1024) { last = loaded; report({ loaded, total }); }
      controller.enqueue(chunk);
    },
    flush() { whole = true; report?.({ loaded, total: total || loaded }); },
  }));
  if (gzip) body = body.pipeThrough(new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>);
  try {
    return await new Response(body).arrayBuffer();
  } catch (error) {
    if (signal?.aborted) throw error; // Stopped by the caller, who says so in its own words.
    // The bytes stopped arriving: a network failure. Unless all of them came, or they were never
    // the gzipped file asked for (a web page, say): then it is what arrived that is wrong.
    throw new LoadFailure({ kind: whole || (gzip && !packed) ? 'other' : 'network' });
  }
}

/** "3.2 of 12.0 MB" */
export const megabytes = ({ loaded, total }: Progress): string => {
  // MB of a million bytes, as the pages state sizes.
  const mb = (bytes: number) => (bytes / 1e6).toFixed(1);
  return total ? `${mb(loaded)} of ${mb(total)} MB` : `${mb(loaded)} MB`;
};
