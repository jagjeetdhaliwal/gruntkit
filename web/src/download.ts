// Fetches a large file and reports how much of it has arrived, for engines downloaded on first
// use (Harper, the translation models, DuckDB, Pyodide). A gzipped file is unpacked with
// DecompressionStream as it arrives, so the progress counts the bytes that really travel.
export interface Progress { loaded: number; total: number }

export async function download(url: string, options: { gzip?: boolean; onProgress?: (progress: Progress) => void } = {}): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`${url} could not be downloaded (${response.status})`);
  const total = Number(response.headers.get('content-length')) || 0;
  let loaded = 0;
  let last = 0;
  const report = options.onProgress;
  const counted = response.body.pipeThrough(new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
    transform(chunk, controller) {
      loaded += chunk.length;
      if (report && loaded - last > 256 * 1024) { last = loaded; report({ loaded, total }); }
      controller.enqueue(chunk);
    },
    flush() { report?.({ loaded, total: total || loaded }); },
  }));
  if (!options.gzip) return new Response(counted).arrayBuffer();
  if (typeof DecompressionStream !== 'function') throw new Error('this browser cannot unpack the download: it needs DecompressionStream (Chrome 80, Firefox 113, Safari 16.4 or later)');
  const gunzip = new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>;
  return new Response(counted.pipeThrough(gunzip)).arrayBuffer();
}

/** "3.2 of 12.0 MB" */
export const megabytes = ({ loaded, total }: Progress): string => {
  // MB of a million bytes, as the pages state sizes.
  const mb = (bytes: number) => (bytes / 1e6).toFixed(1);
  return total ? `${mb(loaded)} of ${mb(total)} MB` : `${mb(loaded)} MB`;
};
