// Where the AI image tools keep the models they download: one Cache Storage cache. Apart from the tools' own code
// (vision-ai.ts, which loads ONNX Runtime) so that the Your data page can list and erase the models without
// loading any of it: a page that erases what the browser keeps must not depend on a second download to do so.

export const MODEL_CACHE = 'gruntkit-models';

/** The cache, or undefined where Cache Storage is off (private windows in some browsers): models are then downloaded each time. */
export async function openModelCache(): Promise<Cache | undefined> {
  try {
    return typeof caches === 'object' ? await caches.open(MODEL_CACHE) : undefined;
  } catch {
    return undefined;
  }
}

/** The models kept in Cache Storage, for the Your data page: each URL and its size in bytes. */
export async function cachedModels(): Promise<{ url: string; bytes: number }[]> {
  const cache = await openModelCache();
  if (!cache) return [];
  const out: { url: string; bytes: number }[] = [];
  try {
    for (const request of await cache.keys()) {
      const response = await cache.match(request);
      out.push({ url: request.url, bytes: Number(response?.headers.get('Content-Length')) || 0 });
    }
  } catch {
    // A cache that cannot be read is listed as far as it could be.
  }
  return out;
}

/** Erases every downloaded model from this browser. */
export async function eraseModels(): Promise<void> {
  if (typeof caches === 'object') await caches.delete(MODEL_CACHE).catch(() => undefined);
}
