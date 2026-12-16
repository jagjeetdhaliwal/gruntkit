// What the service worker (offline-sw.ts) keeps so that pages a visitor has used open again without a connection,
// as pure functions over plain data: which requests it answers and how, which answers it may keep, the record of
// what is kept (the index), which pages to let go when the copies outgrow their budget, and the page shown for an
// address that has no copy. The worker, the "Your data" page (offline.ts) and the tests all read these.
//
// What is kept:
// - a page's HTML, when it is opened or fetched (network first, then the kept copy, then the offline page);
// - the files that page used: the site's own scripts and styles (/assets/, named by a hash of their content, so a
//   kept copy is never out of date), the versioned libraries and the vendor files (FFmpeg, pandoc, models) a tool
//   fetched, and the fonts, icons and pdf.js data. Nothing is fetched ahead for a page that was not opened.
// - one index: for each page, its title, when it was last used, and the files it used; for each file, its size.
//
// Two caches hold them. The pages and the index are in a cache named by the build ("gruntkit-offline-pages-<build>"):
// a new build starts a new one, carries the kept pages over, and deletes the old one. The files are in one cache
// for every build ("gruntkit-offline-files-v1"): their addresses change whenever their content does, so a copy can
// never be stale, and copying hundreds of megabytes at every deploy would hold up the first page after it. A file
// that no kept page uses any more is deleted when a new build takes over, and when pages are let go.

/** Every cache this feature makes starts with this; nothing else of the site's does. */
export const CACHE_PREFIX = 'gruntkit-offline-';
export const PAGES_PREFIX = `${CACHE_PREFIX}pages-`;
/** The cache of files, for every build. A change to how files are kept changes its number, and the old one is deleted. */
export const FILES_CACHE = `${CACHE_PREFIX}files-v1`;
export const pagesCache = (build: string): string => `${PAGES_PREFIX}${build}`;
/** Where the index is kept in the pages cache: an address the site never serves. */
export const INDEX_PATH = '/__offline/index.json';

/**
 * At most this much is kept: 500 MB is room for every page of the site and a few of the large engines (FFmpeg is
 * 32 MB, the speech model 92 MB). Less where the browser grants this site less: a third of its quota, since the AI
 * image models (model-cache.ts) and the apps' own storage share it.
 */
export const BUDGET_BYTES = 500 * 1024 * 1024;
export const budgetFor = (quota: number | undefined): number => (quota && quota > 0 ? Math.min(BUDGET_BYTES, Math.floor(quota / 3)) : BUDGET_BYTES);
/** How long a page waits for the network before its kept copy is shown instead (the network answer still updates the copy). */
export const NETWORK_TIMEOUT_MS = 3000;

/** The marker every page of a build that wants the service worker carries; a page without it turns the worker off. */
export const MARKER_NAME = 'gruntkit-offline';
export const MARKER_ON = 'keep';
export function markerIn(html: string): string | undefined {
  const tag = /<meta\s+name="gruntkit-offline"\s+content="([^"]*)"\s*\/?>/i.exec(html);
  return tag?.[1];
}

// ----- which requests -----

/**
 * How a request is answered: `page` (network first, then the kept copy), `immutable` (the kept copy first: its address
 * changes with its content), `static` (network first, then the kept copy: fonts, icons, pdf.js data, which keep their
 * names) or `skip` (left to the browser, never kept).
 */
export type Kind = 'page' | 'immutable' | 'static' | 'skip';

/** What `classify` needs of a request. */
export interface Asked {
  method: string;
  url: string;
  /** The service worker's own origin. */
  origin: string;
  mode?: string;
  accept?: string | null;
  range?: string | null;
}

/** Folders named by the version of what is in them, as web/worker.js keeps them a year (VERSIONED_LIBRARY there). */
const VERSIONED_LIBRARY = /^\/(?:pyodide|typescript-lib|bergamot)\/\d+(?:\.\d+)+\//;
/** Files for programs and search engines, and the MCP endpoint, which a page never needs: always asked of the network. */
const NEVER = /^\/(?:sw\.js|pages\.json|catalog\.json|api\/|mcp(?:\/|$)|\.well-known\/|__offline\/)|\.(?:xml|txt)$/;
/**
 * The vendor sets the AI image tools keep in a cache of their own (model-cache.ts), checked against their hashes:
 * a second copy here would only double what the browser stores. test/offline.test.ts keeps this list in step with
 * src/engines/vision-ai/models.ts.
 */
export const KEPT_BY_THE_PAGE = ['lama', 'modnet', 'scunet', 'ddcolor', 'depth-anything', 'florence2', 'onnxruntime'];
/** A page's address has no dot in its last part; files do. */
const PAGE_PATH = /^\/[^.]*$/;
const STATIC = /^\/(?:fonts\/|pdfjs\/|[^/]+\.(?:png|ico|svg|webmanifest)$)/;

export function classify(asked: Asked): Kind {
  if (asked.method !== 'GET' || asked.range) return 'skip';
  let url: URL;
  try {
    url = new URL(asked.url);
  } catch {
    return 'skip';
  }
  if (url.origin !== asked.origin || NEVER.test(url.pathname)) return 'skip';
  const vendor = /^\/vendor\/([^/]+)\//.exec(url.pathname);
  if (vendor) return KEPT_BY_THE_PAGE.includes(vendor[1]!) ? 'skip' : 'immutable';
  if (url.pathname.startsWith('/assets/') || VERSIONED_LIBRARY.test(url.pathname)) return 'immutable';
  if (asked.mode === 'navigate' || /\btext\/html\b/.test(asked.accept ?? '')) return PAGE_PATH.test(url.pathname) ? 'page' : 'skip';
  return STATIC.test(url.pathname) ? 'static' : 'skip';
}

/** What `keepable` needs of an answer. */
export interface Answer {
  status: number;
  type: string;
  redirected: boolean;
  cacheControl?: string | null;
  contentType?: string | null;
}

/** Only a whole, plain answer from this site that its server lets be stored: never a redirect, an error, a part or no-store. */
export function keepable(answer: Answer, kind: Kind): boolean {
  if (kind === 'skip' || answer.status !== 200 || answer.type !== 'basic' || answer.redirected) return false;
  if (/\bno-store\b/i.test(answer.cacheControl ?? '')) return false;
  return kind !== 'page' || /^text\/html\b/i.test(answer.contentType ?? '');
}

/** The key a page is kept under: its path, without a query or a trailing slash. */
export function pageKey(url: string): string {
  const path = new URL(url).pathname.replace(/\/+$/, '');
  return path === '' ? '/' : path;
}
/** The key a file is kept under: its path and query. */
export const fileKey = (url: string): string => {
  const parsed = new URL(url);
  return parsed.pathname + parsed.search;
};

// ----- what a page's HTML says -----

/** The page's title, as its <title> says it. */
export function titleIn(html: string): string {
  const raw = /<title>([^<]*)<\/title>/i.exec(html)?.[1] ?? '';
  return raw.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
}

/**
 * The files a page's HTML names for its script to start with: its script, its stylesheets, the modules it preloads
 * and its fonts, and its icons and web manifest. A kept page is only of use with these, so they are kept with it.
 */
export function refsIn(html: string, origin: string): string[] {
  const out = new Set<string>();
  for (const tag of html.match(/<(?:script|link)\b[^>]*>/gi) ?? []) {
    const isScript = /^<script/i.test(tag);
    const rel = /\brel="([^"]*)"/i.exec(tag)?.[1] ?? '';
    if (!isScript && !/\b(?:stylesheet|modulepreload|preload|manifest|icon)\b/i.test(rel)) continue;
    const ref = /\b(?:src|href)="([^"]+)"/i.exec(tag)?.[1];
    if (!ref || !ref.startsWith('/') || ref.startsWith('//')) continue;
    const url = new URL(ref, origin).href;
    if (classify({ method: 'GET', url, origin }) !== 'skip') out.add(fileKey(url));
  }
  return [...out];
}

// ----- the index -----

export interface KeptPage {
  /** The title of the kept HTML; empty while only its files are kept. */
  title: string;
  /** When the page was last opened or used, in milliseconds since 1970. */
  at: number;
  /** The size of its kept HTML in bytes, 0 when its HTML is not kept. */
  html: number;
  /** The files its HTML names (refsIn). */
  refs: string[];
  /** Every file it used, the named ones included. */
  files: string[];
}
export interface OfflineIndex {
  version: 1;
  build: string;
  pages: Record<string, KeptPage>;
  /** The size in bytes of each kept file. */
  files: Record<string, number>;
}

export const emptyIndex = (build: string): OfflineIndex => ({ version: 1, build, pages: {}, files: {} });

/** An index read back from the cache, or an empty one when it is missing or not one. */
export function readIndex(value: unknown, build: string): OfflineIndex {
  const index = value as Partial<OfflineIndex> | undefined;
  if (!index || index.version !== 1 || typeof index.pages !== 'object' || typeof index.files !== 'object' || !index.pages || !index.files) return emptyIndex(build);
  return { version: 1, build, pages: index.pages, files: index.files };
}

const pageIn = (index: OfflineIndex, path: string, now: number): KeptPage => (index.pages[path] ??= { title: '', at: now, html: 0, refs: [], files: [] });

/**
 * Records a page's HTML as kept. When the files it names have changed (a new build of the site), the files it used
 * from the old build's /assets/ are dropped from its list: the kept HTML no longer asks for them. Files outside
 * /assets/ (vendor files, versioned libraries, fonts) are the same in every build and stay.
 */
export function notePage(index: OfflineIndex, path: string, { title, bytes, refs, now }: { title: string; bytes: number; refs: string[]; now: number }): void {
  const page = pageIn(index, path, now);
  const same = page.refs.length === refs.length && page.refs.every((ref) => refs.includes(ref));
  const files = same ? page.files : page.files.filter((file) => !file.startsWith('/assets/'));
  page.title = title;
  page.at = now;
  page.html = bytes;
  page.refs = refs;
  page.files = [...new Set([...files, ...refs])];
}

/** Records that a page used a file: kept now with its size, or already kept (bytes undefined). Returns whether anything changed. */
export function noteFile(index: OfflineIndex, path: string, file: string, bytes: number | undefined, now: number): boolean {
  const page = pageIn(index, path, now);
  let changed = false;
  if (bytes !== undefined && index.files[file] !== bytes) { index.files[file] = bytes; changed = true; }
  if (!page.files.includes(file)) { page.files.push(file); changed = true; }
  // Once a minute is precise enough for "least recently used", and spares a write for every file a page loads.
  if (now - page.at > 60_000) { page.at = now; changed = true; }
  return changed;
}

/**
 * Adds what an earlier build's index keeps to this build's (whose cache the kept HTML has been copied into). A page in
 * both keeps this build's HTML when it has one, the files both used, and the later time of use.
 */
export function mergeIndex(into: OfflineIndex, from: OfflineIndex): boolean {
  for (const [path, page] of Object.entries(from.pages)) {
    const known = into.pages[path];
    if (!known) { into.pages[path] = { ...page, refs: [...page.refs], files: [...page.files] }; continue; }
    if (known.html === 0 && page.html > 0) Object.assign(known, { title: page.title, html: page.html, refs: [...page.refs] });
    known.files = [...new Set([...known.files, ...page.files])];
    known.at = Math.max(known.at, page.at);
  }
  for (const [file, bytes] of Object.entries(from.files)) into.files[file] ??= bytes;
  return true;
}

/** The bytes the kept copies take: every kept file once, and every kept page's HTML. */
export function totalBytes(index: OfflineIndex): number {
  return Object.values(index.files).reduce((sum, bytes) => sum + bytes, 0) + Object.values(index.pages).reduce((sum, page) => sum + page.html, 0);
}

/** Files no kept page uses. */
export function unused(index: OfflineIndex): string[] {
  const used = new Set(Object.values(index.pages).flatMap((page) => page.files));
  return Object.keys(index.files).filter((file) => !used.has(file));
}

/**
 * The pages to let go, least recently used first, until what is left fits `budget`, and the files then unused. The
 * pages in `keep` (the ones open now) are never let go, even when they alone are over the budget.
 */
export function evictionPlan(index: OfflineIndex, budget: number, keep: readonly string[] = []): { pages: string[]; files: string[] } {
  // How many kept pages use each file: a file goes when the last page that uses it goes.
  const uses = new Map<string, number>();
  for (const page of Object.values(index.pages)) for (const file of new Set(page.files)) uses.set(file, (uses.get(file) ?? 0) + 1);
  let size = Object.values(index.pages).reduce((sum, page) => sum + page.html, 0) + [...uses.keys()].reduce((sum, file) => sum + (index.files[file] ?? 0), 0);
  const pages: string[] = [];
  const order = Object.entries(index.pages).filter(([path]) => !keep.includes(path)).sort((a, b) => a[1].at - b[1].at || (a[0] < b[0] ? -1 : 1));
  for (const [path, page] of order) {
    if (size <= budget) break;
    pages.push(path);
    size -= page.html;
    for (const file of new Set(page.files)) {
      const left = uses.get(file)! - 1;
      uses.set(file, left);
      if (left === 0) size -= index.files[file] ?? 0;
    }
  }
  return { pages, files: Object.keys(index.files).filter((file) => !uses.get(file)) };
}

/** Lets go of pages and files in the index (the caller deletes the copies). */
export function forget(index: OfflineIndex, plan: { pages: string[]; files: string[] }): void {
  for (const path of plan.pages) delete index.pages[path];
  for (const file of plan.files) delete index.files[file];
}

/** The pages whose HTML is kept, most recently used first: what the offline page and "Your data" list. */
export function keptPages(index: OfflineIndex): { path: string; title: string; at: number }[] {
  return Object.entries(index.pages).filter(([, page]) => page.html > 0)
    .map(([path, page]) => ({ path, title: page.title || path, at: page.at }))
    .sort((a, b) => b.at - a.at || (a.path < b.path ? -1 : 1));
}

// ----- the offline page -----

const escape = (text: string): string => text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const day = (at: number): string => new Date(at).toISOString().slice(0, 10);
/** A kept page's name for a list: its title without the site's name and the words after a dash ("Stopwatch – Free Online · Gruntkit"). */
export function shortTitle(title: string, path: string): string {
  if (path === '/') return 'Home';
  return title.replace(/ · Gruntkit$/, '').replace(/ – .*$/, '').trim() || path;
}

/**
 * The page shown for an address that could not be fetched and has no kept copy. It stands alone (no script, no file
 * of the site), so it works whatever is kept, and it says only what is true: this page is not kept here, and these are.
 */
export function offlinePageHtml(path: string, kept: { path: string; title: string; at: number }[]): string {
  const list = kept.length
    ? `<p>These pages are kept in this browser, with the files they used when you opened them, so they open without a connection:</p><ul>${kept.map((page) => `<li><a href="${escape(page.path)}">${escape(shortTitle(page.title, page.path))}</a> <span>last opened ${day(page.at)}</span></li>`).join('')}</ul>`
    : '<p>No pages are kept in this browser yet. The pages you open while connected are kept, and then open here without a connection.</p>';
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
    // An icon of its own, so the browser asks for no /favicon.ico from this page, which the worker would note as a file
    // of a page it does not keep.
    + '<meta name="robots" content="noindex"><link rel="icon" href="data:,"><title>Offline · Gruntkit</title><style>'
    + 'body{font:16px/1.5 system-ui,sans-serif;margin:0;padding:2rem 1.25rem;background:#F5F3EE;color:#131411}'
    + 'main{max-width:40rem;margin:0 auto}h1{font-size:1.5rem;margin:0 0 1rem}a{color:inherit}li{margin:.35rem 0}li span{color:#5c5e57;font-size:.875rem}'
    + '@media (prefers-color-scheme:dark){body{background:#131411;color:#F5F3EE}li span{color:#a8aaa2}}'
    + `</style></head><body><main><h1>You are offline</h1><p>${escape(path)} could not be loaded, and this browser has no copy of it. <a href="${escape(path)}">Try again</a> once you are connected.</p>${list}</main></body></html>`;
}
