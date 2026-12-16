// The service worker (/sw.js): keeps the pages a visitor opens, and the files they used, so they open again without
// a connection. scripts/build-sw.ts builds it into one script with the build's name in place of __OFFLINE_BUILD__.
// The rules (what is kept, for how long, under which names) are in offline-rules.ts; this file does the fetching
// and the storing.
//
// - Pages: network first. After NETWORK_TIMEOUT_MS without an answer the kept copy is shown, and the answer, when it
//   comes, replaces it. Offline with no copy, a page of its own lists the pages that are kept.
// - Files under /assets/, /vendor/ and the versioned libraries: the kept copy first, since their names change with
//   their content. Fonts, icons and pdf.js data: network first.
// - Everything else (other sites, anything but GET, ranges, the API, sitemaps, pages.json): not touched.
//
// A new build's worker takes over at once (skipWaiting, claim), carries the kept pages into its own cache and deletes
// the old one. A page served by the network without the marker (MARKER_NAME), as from a build from before this
// worker or one that turns it off, makes the worker delete everything it kept and unregister itself.
import {
  CACHE_PREFIX, FILES_CACHE, INDEX_PATH, MARKER_ON, NETWORK_TIMEOUT_MS, PAGES_PREFIX,
  budgetFor, classify, emptyIndex, evictionPlan, fileKey, forget, keepable, keptPages, markerIn, mergeIndex, noteFile, notePage,
  offlinePageHtml, pageKey, pagesCache, readIndex, refsIn, titleIn, totalBytes, type Kind, type OfflineIndex,
} from './offline-rules.ts';

declare const __OFFLINE_BUILD__: string;

// The parts of the service worker's global scope used here (the site's code is typed for pages, not workers).
interface ClientLike { type: string; url: string }
interface ExtendableEventLike extends Event { waitUntil(promise: Promise<unknown>): void }
interface FetchEventLike extends ExtendableEventLike { request: Request; clientId: string; respondWith(response: Promise<Response>): void }
interface MessageEventLike extends ExtendableEventLike { data: unknown; ports: readonly MessagePort[] }
interface Scope {
  location: Location;
  registration: { unregister(): Promise<boolean> };
  clients: { get(id: string): Promise<ClientLike | undefined>; matchAll(options: { type: 'window' }): Promise<readonly ClientLike[]>; claim(): Promise<void> };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate', listener: (event: ExtendableEventLike) => void): void;
  addEventListener(type: 'fetch', listener: (event: FetchEventLike) => void): void;
  addEventListener(type: 'message', listener: (event: MessageEventLike) => void): void;
}

const scope = globalThis as unknown as Scope;
const BUILD = __OFFLINE_BUILD__;
const ORIGIN = scope.location.origin;
const PAGES = pagesCache(BUILD);
const INDEX_URL = ORIGIN + INDEX_PATH;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Counts the times everything kept was deleted: a copy being stored when that happened is deleted too. */
let cleared = 0;
/** Set once the site has said it no longer wants this worker: from then on it answers and keeps nothing. */
let off = false;

/** A kept copy, without making the cache when it is not there (caches.open would). */
async function fromCache(name: string, url: string): Promise<Response | undefined> {
  try {
    return await caches.match(url, { cacheName: name, ignoreVary: true });
  } catch {
    return undefined;
  }
}

// ----- the index, changed one batch at a time -----

async function loadIndex(): Promise<OfflineIndex> {
  try {
    const hit = await fromCache(PAGES, INDEX_URL);
    return readIndex(hit ? await hit.json() : undefined, BUILD);
  } catch {
    return emptyIndex(BUILD);
  }
}

let budget: Promise<number> | undefined;
const budgetNow = () => (budget ??= (navigator.storage?.estimate?.() ?? Promise.resolve<StorageEstimate>({})).then((estimate) => budgetFor(estimate.quota), () => budgetFor(undefined)));

/** A change to the index: returns false when it changed nothing. */
type Change = (index: OfflineIndex) => boolean | void;
let pending: Change[] = [];
let running: Promise<void> | undefined;
/** Set when the browser refused to store more: the next batch lets go of half of what is kept. */
let squeeze = false;

/**
 * Changes are queued and applied by one runner, which reads the index, applies every change waiting, lets go of the
 * least recently used pages beyond the budget, writes the index and then deletes what it let go of. One runner means
 * no change is lost to another written at the same time.
 */
function update(change: Change): Promise<void> {
  pending.push(change);
  running ??= run().finally(() => {
    running = undefined;
    if (pending.length) void update(() => false);
  });
  return running;
}

async function run(): Promise<void> {
  while (pending.length) {
    const batch = pending;
    pending = [];
    if (off) continue;
    const index = await loadIndex();
    let changed = false;
    for (const change of batch) if (change(index) !== false) changed = true;
    if (!changed && !squeeze) continue;
    const limit = squeeze ? Math.floor(totalBytes(index) / 2) : await budgetNow();
    squeeze = false;
    const open = totalBytes(index) > limit ? (await scope.clients.matchAll({ type: 'window' })).map((client) => pageKey(client.url)) : [];
    const plan = evictionPlan(index, limit, open);
    forget(index, plan);
    try {
      await (await caches.open(PAGES)).put(INDEX_URL, new Response(JSON.stringify(index), { headers: { 'Content-Type': 'application/json' } }));
    } catch {
      // The index could not be written: the copies it lists stay, and the next change writes it again.
    }
    if (plan.pages.length + plan.files.length === 0) continue;
    const [pages, files] = await Promise.all([caches.open(PAGES), caches.open(FILES_CACHE)]);
    await Promise.all([...plan.pages.map((path) => pages.delete(ORIGIN + path)), ...plan.files.map((file) => files.delete(ORIGIN + file))]);
  }
}

// ----- storing -----

/** Stores a copy. When the browser says there is no room, lets go of the least recently used half and tries once more. */
async function put(cache: Cache, url: string, response: Response): Promise<boolean> {
  try {
    await cache.put(url, response.clone());
    return true;
  } catch (error) {
    if ((error as DOMException | undefined)?.name !== 'QuotaExceededError') return false;
    squeeze = true;
    await update(() => false);
    try {
      await cache.put(url, response);
      return true;
    } catch {
      return false;
    }
  }
}

/** Keeps a file the page `page` used. A file bigger than half the budget is not kept: it would push out everything else. */
async function keepFile(url: string, response: Response, page: string, generation: number): Promise<void> {
  if (off) return;
  const blob = await response.blob();
  if (blob.size > (await budgetNow()) / 2) return;
  const cache = await caches.open(FILES_CACHE);
  if (!(await put(cache, url, new Response(blob, { status: response.status, statusText: response.statusText, headers: response.headers })))) return;
  if (generation !== cleared) { await cache.delete(url); return; }
  await update((index) => noteFile(index, page, fileKey(url), blob.size, Date.now()));
}

/** Notes that `page` used a file it found already kept. */
const usedFile = (page: string, url: string) => update((index) => (fileKey(url) in index.files ? noteFile(index, page, fileKey(url), undefined, Date.now()) : false));

/** Deletes everything kept and unregisters: the site no longer asks for this worker. */
async function turnOff(): Promise<void> {
  off = true;
  await clearAll();
  await scope.registration.unregister();
}

async function clearAll(): Promise<void> {
  cleared += 1;
  await running;
  await Promise.all((await caches.keys()).filter((name) => name.startsWith(CACHE_PREFIX)).map((name) => caches.delete(name)));
}

/**
 * Keeps a page's HTML, and then the files it names, fetching any not kept yet once the page has had time to fetch
 * them itself: a page reached by a link inside the site, while a tab runs an older build's script, has its HTML
 * fetched but not its files.
 */
async function keepPage(path: string, response: Response, generation: number): Promise<void> {
  if (off) return;
  const html = await response.text();
  if (markerIn(html) !== MARKER_ON) return turnOff();
  const cache = await caches.open(PAGES);
  if (!(await put(cache, ORIGIN + path, new Response(html, { status: 200, headers: response.headers })))) return;
  if (generation !== cleared) { await cache.delete(ORIGIN + path); return; }
  const refs = refsIn(html, ORIGIN);
  await update((index) => notePage(index, path, { title: titleIn(html), bytes: new TextEncoder().encode(html).length, refs, now: Date.now() }));
  await sleep(5000);
  for (const ref of refs) {
    if (generation !== cleared || off) return;
    if (await fromCache(FILES_CACHE, ORIGIN + ref)) continue;
    const got = await fetch(ORIGIN + ref).catch(() => undefined);
    const kind = classify({ method: 'GET', url: ORIGIN + ref, origin: ORIGIN });
    if (got && keepable(answerOf(got), kind)) await keepFile(ORIGIN + ref, got, path, generation).catch(() => undefined);
  }
}

const answerOf = (response: Response) => ({
  status: response.status, type: response.type, redirected: response.redirected,
  cacheControl: response.headers.get('Cache-Control'), contentType: response.headers.get('Content-Type'),
});

// ----- which page a request is for -----

/** The page that started each worker script, so the files a worker fetches count for that page. */
const workerOwners = new Map<string, string>();
/** The page that asked for something last, for requests whose page cannot be told (a worker made from a blob). */
let lastPage: string | undefined;

async function pageOf(event: FetchEventLike): Promise<string | undefined> {
  const client = event.clientId ? await scope.clients.get(event.clientId).catch(() => undefined) : undefined;
  if (client?.type === 'window') {
    const page = pageKey(client.url);
    lastPage = page;
    const { destination } = event.request;
    if (destination === 'worker' || destination === 'sharedworker') workerOwners.set(event.request.url, page);
    return page;
  }
  return (client && workerOwners.get(client.url)) ?? lastPage;
}

// ----- answering -----

/** Keeps a copy of a file's answer for the page that asked, after the answer has gone to the page. */
function keepLater(event: FetchEventLike, response: Response, kind: Kind): void {
  if (!keepable(answerOf(response), kind)) return;
  const copy = response.clone();
  const generation = cleared;
  event.waitUntil(pageOf(event).then((page) => (page ? keepFile(event.request.url, copy, page, generation) : undefined)).catch(() => undefined));
}

async function immutable(event: FetchEventLike): Promise<Response> {
  const hit = await fromCache(FILES_CACHE, event.request.url);
  if (hit) {
    event.waitUntil(pageOf(event).then((page) => (page ? usedFile(page, event.request.url) : undefined)).catch(() => undefined));
    return hit;
  }
  const response = await fetch(event.request);
  keepLater(event, response, 'immutable');
  return response;
}

async function networkFirst(event: FetchEventLike): Promise<Response> {
  try {
    const response = await fetch(event.request);
    keepLater(event, response, 'static');
    return response;
  } catch (error) {
    const hit = await fromCache(FILES_CACHE, event.request.url);
    if (!hit) throw error;
    event.waitUntil(pageOf(event).then((page) => (page ? usedFile(page, event.request.url) : undefined)).catch(() => undefined));
    return hit;
  }
}

async function page(event: FetchEventLike): Promise<Response> {
  const { request } = event;
  const path = pageKey(request.url);
  const navigation = request.mode === 'navigate';
  if (navigation) lastPage = path;
  const generation = cleared;
  const network = fetch(request).then((response) => {
    if (keepable(answerOf(response), 'page')) event.waitUntil(keepPage(path, response.clone(), generation).catch(() => undefined));
    return response;
  });
  const first = await Promise.race([network.catch(() => 'failed' as const), sleep(NETWORK_TIMEOUT_MS).then(() => 'late' as const)]);
  if (first instanceof Response) return first;
  const kept = await fromCache(PAGES, ORIGIN + path);
  if (kept) {
    // A slow answer still replaces the copy when it comes.
    if (first === 'late') event.waitUntil(network.catch(() => undefined));
    event.waitUntil(update((index) => { const known = index.pages[path]; if (known) known.at = Date.now(); return !!known; }));
    return kept;
  }
  if (first === 'late') {
    try {
      return await network;
    } catch {
      // Answered below, as when the network failed at once.
    }
  }
  if (!navigation) return Response.error();
  return offlinePage(path);
}

/** The offline page, listing the kept pages that are really in the cache. */
async function offlinePage(path: string): Promise<Response> {
  const index = await loadIndex();
  const kept = [];
  for (const each of keptPages(index)) if (await fromCache(PAGES, ORIGIN + each.path)) kept.push(each);
  return new Response(offlinePageHtml(path, kept), { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

/**
 * A page that loaded before this worker controlled it says which of this site's files it used. They are kept from
 * the browser's own cache (only-if-cached), so nothing is downloaded again; where the browser cannot be asked that,
 * the page and the site's own small files are fetched as usual, and large files wait for their next use.
 */
async function backfill(path: string, urls: string[]): Promise<void> {
  lastPage = path;
  const generation = cleared;
  const cachedOnly = async (url: string, accept?: string): Promise<Response | undefined> => {
    try {
      return await fetch(url, { cache: 'only-if-cached', mode: 'same-origin', ...(accept ? { headers: { Accept: accept } } : {}) });
    } catch {
      return undefined;
    }
  };
  const pageUrl = ORIGIN + path;
  const html = (await cachedOnly(pageUrl, 'text/html')) ?? (await fetch(pageUrl, { headers: { Accept: 'text/html' } }).catch(() => undefined));
  if (html && keepable(answerOf(html), 'page')) await keepPage(path, html, generation).catch(() => undefined);
  for (const url of urls) {
    const kind = classify({ method: 'GET', url, origin: ORIGIN });
    if (kind === 'skip' || kind === 'page' || generation !== cleared || off) continue;
    if (await fromCache(FILES_CACHE, url)) { await usedFile(path, url); continue; }
    const small = kind !== 'immutable' || new URL(url).pathname.startsWith('/assets/');
    const got = (await cachedOnly(url)) ?? (small ? await fetch(url).catch(() => undefined) : undefined);
    if (got && keepable(answerOf(got), kind)) await keepFile(url, got, path, generation).catch(() => undefined);
  }
}

/** Carries the pages kept by earlier builds into this build's cache, deletes the old caches, and deletes files no page uses. */
async function takeOver(): Promise<void> {
  const names = await caches.keys();
  const target = await caches.open(PAGES);
  for (const name of names.filter((each) => each.startsWith(PAGES_PREFIX) && each !== PAGES)) {
    const cache = await caches.open(name);
    const hit = await cache.match(INDEX_URL);
    const old = readIndex(hit ? await hit.json().catch(() => undefined) : undefined, BUILD);
    for (const [path, kept] of Object.entries(old.pages)) {
      if (kept.html === 0) continue;
      const copy = await cache.match(ORIGIN + path);
      if (!copy || !(await put(target, ORIGIN + path, copy))) kept.html = 0;
    }
    await update((index) => mergeIndex(index, old));
  }
  // An empty change still runs the budget, which deletes the files no kept page uses.
  await update(() => true);
  await Promise.all(names.filter((name) => name.startsWith(CACHE_PREFIX) && name !== PAGES && name !== FILES_CACHE).map((name) => caches.delete(name)));
  // Files the index does not list (a copy stored as the worker was stopped, before the index was written).
  const index = await loadIndex();
  const files = await caches.open(FILES_CACHE);
  for (const request of await files.keys()) if (!(fileKey(request.url) in index.files)) await files.delete(request);
}

scope.addEventListener('install', (event) => event.waitUntil(scope.skipWaiting()));
scope.addEventListener('activate', (event) => event.waitUntil(takeOver().catch(() => undefined).then(() => scope.clients.claim())));

scope.addEventListener('fetch', (event) => {
  const { request } = event;
  if (off) return;
  const kind = classify({ method: request.method, url: request.url, origin: ORIGIN, mode: request.mode, accept: request.headers.get('Accept'), range: request.headers.get('Range') });
  if (kind === 'skip') return;
  event.respondWith(kind === 'page' ? page(event) : kind === 'immutable' ? immutable(event) : networkFirst(event));
});

scope.addEventListener('message', (event) => {
  const data = event.data as { type?: unknown; page?: unknown; urls?: unknown } | null;
  const reply = (value: unknown) => event.ports[0]?.postMessage(value);
  if (data?.type === 'clear') event.waitUntil(clearAll().then(() => reply({ cleared: true }), () => reply({ cleared: false })));
  else if (data?.type === 'used' && typeof data.page === 'string' && Array.isArray(data.urls)) {
    const urls = data.urls.filter((url): url is string => typeof url === 'string' && url.startsWith(`${ORIGIN}/`));
    event.waitUntil(backfill(pageKey(ORIGIN + data.page), urls).catch(() => undefined));
  }
});
