// The page's side of keeping pages for offline use (the service worker is offline-sw.ts): registering the worker,
// telling it what a page used before it was there, and, for "Your data", reading what it keeps and clearing it.
// Both sides read the same index through offline-rules.ts.
import { CACHE_PREFIX, INDEX_PATH, MARKER_NAME, MARKER_ON, PAGES_PREFIX, keptPages, readIndex, totalBytes } from './offline-rules.ts';

/** Where a visitor's choice not to keep pages is stored; it outlives "Erase all", which keeps it (pages.ts). */
export const OFFLINE_OFF_KEY = 'gruntkit:offline-off';

/** Whether the visitor has asked this browser not to keep pages for offline use. */
export function offlineTurnedOff(): boolean {
  try {
    return localStorage.getItem(OFFLINE_OFF_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Keeps pages again, or stops keeping them: off takes the worker away and deletes every copy. Returns true when
 * the change took (storage the browser will not write to keeps the choice from being saved).
 */
export async function setOfflineKeeping(on: boolean): Promise<boolean> {
  try {
    if (on) localStorage.removeItem(OFFLINE_OFF_KEY);
    else localStorage.setItem(OFFLINE_OFF_KEY, '1');
  } catch {
    return false;
  }
  if (on) startOffline();
  else {
    await clearOffline();
    await stopOffline();
  }
  return true;
}

/** The address the site was opened at: the page whose files were fetched before the worker took over. */
const opened = typeof location === 'object' ? location.pathname : '/';

/**
 * Registers the worker when the page asks for it (its marker), or takes away any worker and copies an earlier visit
 * left when it does not. A page that loaded before the worker controlled it tells the worker, once it does, which of
 * this site's files it used, so the first page a visitor opens is kept too.
 */
export function startOffline(): void {
  if (typeof navigator !== 'object' || !('serviceWorker' in navigator)) return;
  const container = navigator.serviceWorker;
  if (offlineTurnedOff() || document.querySelector(`meta[name="${MARKER_NAME}"]`)?.getAttribute('content') !== MARKER_ON) {
    void stopOffline();
    return;
  }
  if (!container.controller) {
    container.addEventListener('controllerchange', () => {
      const urls = performance.getEntriesByType('resource').map((entry) => entry.name).filter((url) => url.startsWith(`${location.origin}/`));
      container.controller?.postMessage({ type: 'used', page: opened, urls });
    }, { once: true });
  }
  // updateViaCache: 'none' has the browser ask for /sw.js itself on every check, so a new build's worker is found at once.
  container.register('/sw.js', { updateViaCache: 'none' }).catch(() => undefined);
}

async function stopOffline(): Promise<void> {
  try {
    for (const registration of await navigator.serviceWorker.getRegistrations()) await registration.unregister();
    await deleteCaches();
  } catch {
    // Storage the browser will not open (some private windows): nothing was kept there either.
  }
}

async function deleteCaches(): Promise<void> {
  if (typeof caches !== 'object') return;
  await Promise.all((await caches.keys()).filter((name) => name.startsWith(CACHE_PREFIX)).map((name) => caches.delete(name)));
}

/** What the worker keeps: the pages, most recently used first, and the bytes the copies take in all. */
export interface OfflineKept { pages: { path: string; title: string; at: number }[]; bytes: number }

export async function offlineKept(): Promise<OfflineKept> {
  const out: OfflineKept = { pages: [], bytes: 0 };
  try {
    if (typeof caches !== 'object') return out;
    for (const name of (await caches.keys()).filter((each) => each.startsWith(PAGES_PREFIX))) {
      const hit = await (await caches.open(name)).match(INDEX_PATH);
      const index = readIndex(hit ? await hit.json() : undefined, '');
      out.pages.push(...keptPages(index));
      out.bytes += totalBytes(index);
    }
  } catch {
    // A cache that cannot be read is listed as far as it could be.
  }
  return out;
}

/**
 * Deletes every copy kept for offline use. The worker is asked first, so that it does not write its record back over
 * the empty cache; then the caches are deleted here too, which also covers a worker that did not answer. Returns
 * true when no copy is left.
 */
export async function clearOffline(): Promise<boolean> {
  const worker = typeof navigator === 'object' ? navigator.serviceWorker?.controller : undefined;
  if (worker) {
    await new Promise<void>((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => resolve();
      setTimeout(resolve, 5000);
      worker.postMessage({ type: 'clear' }, [channel.port2]);
    });
  }
  try {
    await deleteCaches();
    return typeof caches !== 'object' || (await caches.keys()).every((name) => !name.startsWith(CACHE_PREFIX));
  } catch {
    return false;
  }
}
