// The rules of the service worker that keeps used pages for offline use (web/src/offline-rules.ts), as pure
// functions: which requests it answers and how, which answers it keeps, the record of what is kept, which pages go
// when the copies outgrow the budget, and the offline page. Also the switch in web/worker.js that turns it off.
// test/browser/offline.spec.ts runs the worker itself in a browser.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { MODELS } from '../src/engines/vision-ai/models.ts';
import {
  BUDGET_BYTES, CACHE_PREFIX, FILES_CACHE, KEPT_BY_THE_PAGE, MARKER_ON, budgetFor, classify, emptyIndex, evictionPlan, forget, keepable, keptPages, markerIn,
  mergeIndex, noteFile, notePage, offlinePageHtml, pageKey, pagesCache, readIndex, refsIn, shortTitle, titleIn, totalBytes, unused, type Asked,
} from '../web/src/offline-rules.ts';
// @ts-expect-error The worker is plain JavaScript without type declarations.
import worker, { SERVICE_WORKER_OFF, SERVICE_WORKER_PATH, cacheControl } from '../web/worker.js';

const ORIGIN = 'https://gruntkit.com';
const ask = (path: string, extra: Partial<Asked> = {}) => classify({ method: 'GET', url: path.startsWith('http') ? path : ORIGIN + path, origin: ORIGIN, ...extra });

test('pages are network first, hashed files and vendor files kept first, fonts and icons network first', () => {
  assert.equal(ask('/json-format', { mode: 'navigate' }), 'page');
  assert.equal(ask('/', { mode: 'navigate' }), 'page');
  // The HTML a page fetches for another page reached by a link (built-details.ts).
  assert.equal(ask('/stopwatch', { accept: 'text/html' }), 'page');
  for (const path of ['/assets/index-DjCLll_f.js', '/assets/index-fHF-7FKv.css', '/assets/ffmpeg-core-AAAA.wasm', '/vendor/ffmpeg/0.12.10/ffmpeg-core.wasm', '/vendor/pandoc/3.14/pandoc.wasm.gz', '/pyodide/0.29.0/pyodide.asm.wasm', '/typescript-lib/5.9.3/lib.d.ts', '/bergamot/0.4.9/worker.js']) {
    assert.equal(ask(path), 'immutable', path);
  }
  for (const path of ['/fonts/inter.woff2', '/pdfjs/cmaps/78-H.bcmap', '/pdfjs/wasm/openjpeg.wasm', '/icon-192.png', '/favicon.ico', '/icon.svg', '/site.webmanifest']) assert.equal(ask(path), 'static', path);
});

test('nothing else is touched: other sites, other methods, ranges, the API, the MCP endpoint, machine files, sitemaps and the worker itself', () => {
  assert.equal(ask('https://example.com/assets/x.js'), 'skip');
  assert.equal(ask('https://www.gruntkit.com/json-format', { mode: 'navigate' }), 'skip');
  assert.equal(classify({ method: 'POST', url: `${ORIGIN}/api/search`, origin: ORIGIN }), 'skip');
  assert.equal(classify({ method: 'POST', url: `${ORIGIN}/mcp`, origin: ORIGIN }), 'skip');
  // A page whose address only starts with the letters is still a page.
  assert.equal(ask('/mcp-server-guide', { mode: 'navigate' }), 'page');
  assert.equal(classify({ method: 'HEAD', url: `${ORIGIN}/assets/a.js`, origin: ORIGIN }), 'skip');
  // The GPX basemap and the city tables are read in ranges: a part is never kept.
  assert.equal(ask('/vendor/protomaps/20250101/world-z6.pmtiles', { range: 'bytes=0-16383' }), 'skip');
  for (const path of ['/pages.json', '/catalog.json', '/llms.txt', '/llms-full.txt', '/robots.txt', '/sitemap.xml', '/sitemap-tools.xml', '/api/rates', '/api/pwned/ABCDE', '/mcp', '/mcp/', '/.well-known/api-catalog', SERVICE_WORKER_PATH, '/__offline/index.json', '/af030390e1d07945e23a9d076a6da48b.txt']) {
    assert.equal(ask(path, { mode: 'navigate' }), 'skip', path);
    assert.equal(ask(path), 'skip', path);
  }
  // A file opened in the tab is not a page; an address the site has no rule for is left alone.
  assert.equal(ask('/preview.png', { mode: 'navigate' }), 'skip');
  assert.equal(ask('/docs/readme.md'), 'skip');
  assert.equal(ask('/unknown/thing.bin'), 'skip');
});

test('the AI image models are left to the cache the tools keep them in, so no model is stored twice', () => {
  assert.deepEqual([...KEPT_BY_THE_PAGE].sort(), Object.values(MODELS).map((model) => model.name).sort());
  for (const name of KEPT_BY_THE_PAGE) assert.equal(ask(`/vendor/${name}/aaaaaaaa/model.onnx`), 'skip', name);
});

test('only a whole, plain answer from the site that may be stored is kept', () => {
  const ok = { status: 200, type: 'basic', redirected: false, cacheControl: 'public, max-age=31536000, immutable', contentType: 'text/javascript' };
  assert.equal(keepable(ok, 'immutable'), true);
  assert.equal(keepable({ ...ok, status: 206 }, 'immutable'), false);
  assert.equal(keepable({ ...ok, status: 404 }, 'immutable'), false);
  assert.equal(keepable({ ...ok, status: 0, type: 'opaqueredirect' }, 'page'), false);
  assert.equal(keepable({ ...ok, type: 'opaque' }, 'immutable'), false);
  assert.equal(keepable({ ...ok, redirected: true }, 'immutable'), false);
  assert.equal(keepable({ ...ok, cacheControl: 'no-store' }, 'static'), false);
  assert.equal(keepable({ ...ok, cacheControl: 'private, No-Store' }, 'static'), false);
  assert.equal(keepable(ok, 'skip'), false);
  // A page is kept only as HTML (never the JSON or text a page address could answer with).
  assert.equal(keepable({ ...ok, cacheControl: 'public, max-age=0, must-revalidate', contentType: 'text/html; charset=utf-8' }, 'page'), true);
  assert.equal(keepable({ ...ok, contentType: 'application/json' }, 'page'), false);
});

const HEAD = `<head><title>Stopwatch – Free Online · Gruntkit</title>
  <link rel="manifest" href="/site.webmanifest">
  <meta name="gruntkit-offline" content="keep">
  <link rel="canonical" href="https://gruntkit.com/stopwatch">
  <script type="application/ld+json">{}</script>
  <link rel="alternate" type="application/json" href="/catalog.json" title="Tool catalog">
  <link rel="preload" href="/fonts/inter.woff2" as="font" type="font/woff2" crossorigin>
  <script type="module" crossorigin src="/assets/index-DjCLll_f.js"></script>
  <link rel="modulepreload" crossorigin href="/assets/app-page-1xYmn9am.js">
  <link rel="modulepreload" crossorigin href="https://cdn.example/x.js">
  <link rel="stylesheet" crossorigin href="/assets/index-fHF-7FKv.css">
</head>`;

test('a page\'s HTML gives its title, its marker and the files it names for its script', () => {
  assert.equal(titleIn(HEAD), 'Stopwatch – Free Online · Gruntkit');
  assert.equal(titleIn('<title>Tom &amp; Jerry · Gruntkit</title>'), 'Tom & Jerry · Gruntkit');
  assert.equal(markerIn(HEAD), MARKER_ON);
  assert.equal(markerIn('<meta name="gruntkit-offline" content="off">'), 'off');
  assert.equal(markerIn('<head><title>An older build</title></head>'), undefined);
  assert.deepEqual(refsIn(HEAD, ORIGIN), ['/site.webmanifest', '/fonts/inter.woff2', '/assets/index-DjCLll_f.js', '/assets/app-page-1xYmn9am.js', '/assets/index-fHF-7FKv.css']);
});

test('every page of the site carries the marker that asks for the worker', () => {
  assert.equal(markerIn(readFileSync(new URL('../web/index.html', import.meta.url), 'utf8')), MARKER_ON);
});

test('a page is kept under its path, a file under its path and query', () => {
  assert.equal(pageKey(`${ORIGIN}/json-format?x=1#y`), '/json-format');
  assert.equal(pageKey(`${ORIGIN}/`), '/');
  assert.equal(pageKey(`${ORIGIN}/images/`), '/images');
  assert.equal(pagesCache('abc123'), `${CACHE_PREFIX}pages-abc123`);
  assert.ok(FILES_CACHE.startsWith(CACHE_PREFIX));
});

test('a new build of a kept page drops the old build\'s scripts from its list, and keeps its vendor files', () => {
  const index = emptyIndex('b1');
  notePage(index, '/video-compress', { title: 'Video Compressor', bytes: 1000, refs: ['/assets/index-A.js'], now: 1 });
  assert.equal(noteFile(index, '/video-compress', '/assets/ffmpeg-A.js', 2000, 2), true);
  assert.equal(noteFile(index, '/video-compress', '/vendor/ffmpeg/0.12.10/ffmpeg-core.wasm', 32_000_000, 3), true);
  // The same file used again changes nothing, within a minute.
  assert.equal(noteFile(index, '/video-compress', '/assets/ffmpeg-A.js', undefined, 4), false);
  assert.equal(noteFile(index, '/video-compress', '/assets/ffmpeg-A.js', undefined, 70_000), true);
  // The same build again: the list stands.
  notePage(index, '/video-compress', { title: 'Video Compressor', bytes: 1000, refs: ['/assets/index-A.js'], now: 80_000 });
  assert.deepEqual(index.pages['/video-compress']!.files, ['/assets/index-A.js', '/assets/ffmpeg-A.js', '/vendor/ffmpeg/0.12.10/ffmpeg-core.wasm']);
  // A new build: its own files, and the vendor file, which is the same in every build.
  notePage(index, '/video-compress', { title: 'Video Compressor', bytes: 1100, refs: ['/assets/index-B.js'], now: 90_000 });
  assert.deepEqual(index.pages['/video-compress']!.files, ['/vendor/ffmpeg/0.12.10/ffmpeg-core.wasm', '/assets/index-B.js']);
  assert.deepEqual(unused(index).sort(), ['/assets/ffmpeg-A.js']);
});

/** An index of pages used at the times given, each with a file of its own and one shared file. */
function sample(): ReturnType<typeof emptyIndex> {
  const index = emptyIndex('b1');
  const pages: [string, number, number][] = [['/a', 1, 100], ['/b', 2, 200], ['/c', 3, 300], ['/d', 4, 400]];
  for (const [path, at, bytes] of pages) {
    notePage(index, path, { title: path, bytes: 10, refs: ['/assets/index.js'], now: at });
    noteFile(index, path, `/assets${path}.js`, bytes, at);
  }
  index.files['/assets/index.js'] = 50;
  return index;
}

test('beyond the budget, the pages used least recently go first, and a file goes with the last page that uses it', () => {
  const index = sample();
  assert.equal(totalBytes(index), 4 * 10 + 100 + 200 + 300 + 400 + 50);
  assert.deepEqual(evictionPlan(index, 10_000), { pages: [], files: [] });
  assert.deepEqual(evictionPlan(index, 800), { pages: ['/a', '/b'], files: ['/assets/a.js', '/assets/b.js'] });
  // The pages open now stay, even when they are the oldest.
  assert.deepEqual(evictionPlan(index, 800, ['/a']), { pages: ['/b', '/c'], files: ['/assets/b.js', '/assets/c.js'] });
  // Never past the pages kept open, even when they alone are over the budget.
  assert.deepEqual(evictionPlan(index, 0, ['/d']).pages, ['/a', '/b', '/c']);
  // The shared file goes only with the last page.
  assert.ok(evictionPlan(index, 0).files.includes('/assets/index.js'));
  const plan = evictionPlan(index, 800);
  forget(index, plan);
  assert.deepEqual(Object.keys(index.pages), ['/c', '/d']);
  assert.ok(totalBytes(index) <= 800);
  // A file no page uses is let go even under the budget.
  index.files['/assets/left-over.js'] = 5;
  assert.deepEqual(evictionPlan(index, 10_000).files, ['/assets/left-over.js']);
});

test('the budget is 500 MB, or a third of what the browser grants when that is less', () => {
  assert.equal(BUDGET_BYTES, 500 * 1024 * 1024);
  assert.equal(budgetFor(undefined), BUDGET_BYTES);
  assert.equal(budgetFor(0), BUDGET_BYTES);
  assert.equal(budgetFor(300 * 1024 * 1024), 100 * 1024 * 1024);
  assert.equal(budgetFor(100 * 1024 ** 3), BUDGET_BYTES);
});

test('a new build carries the pages an earlier one kept, keeping its own record where it has one', () => {
  const old = sample();
  const now = emptyIndex('b2');
  notePage(now, '/a', { title: '/a new', bytes: 20, refs: ['/assets/index-2.js'], now: 50 });
  noteFile(now, '/e', '/assets/e.js', 7, 60);
  mergeIndex(now, old);
  assert.equal(now.build, 'b2');
  assert.deepEqual(Object.keys(now.pages).sort(), ['/a', '/b', '/c', '/d', '/e']);
  assert.equal(now.pages['/a']!.title, '/a new');
  assert.equal(now.pages['/a']!.at, 50);
  assert.deepEqual(now.pages['/a']!.files.sort(), ['/assets/a.js', '/assets/index-2.js', '/assets/index.js']);
  assert.equal(now.files['/assets/d.js'], 400);
  // A page the new build knows only by its files takes the earlier build's HTML.
  const later = emptyIndex('b3');
  noteFile(later, '/b', '/assets/b.js', 200, 500);
  mergeIndex(later, old);
  assert.equal(later.pages['/b']!.html, 10);
  assert.equal(later.pages['/b']!.at, 500);
});

test('an index read back is checked, and anything else counts as nothing kept', () => {
  const index = sample();
  assert.deepEqual(readIndex(JSON.parse(JSON.stringify(index)), 'b1'), index);
  for (const junk of [undefined, null, 'text', {}, { version: 2, pages: {}, files: {} }, { version: 1, pages: null, files: {} }]) assert.deepEqual(readIndex(junk, 'b9'), emptyIndex('b9'));
});

test('the offline page lists only the pages whose HTML is kept, newest first, and runs no script', () => {
  const index = sample();
  noteFile(index, '/home-only-files', '/assets/x.js', 1, 9);
  const kept = keptPages(index);
  assert.deepEqual(kept.map((page) => page.path), ['/d', '/c', '/b', '/a']);
  const html = offlinePageHtml('/json-format', kept);
  assert.match(html, /<h1>You are offline<\/h1>/);
  assert.match(html, /\/json-format could not be loaded, and this browser has no copy of it\./);
  assert.match(html, /<a href="\/d">\/d<\/a> <span>last opened 1970-01-01<\/span>/);
  assert.doesNotMatch(html, /home-only-files|<script|src=/);
  assert.match(offlinePageHtml('/x', []), /No pages are kept in this browser yet\./);
  // It names an icon of its own, so the browser asks this site for nothing while it is shown.
  assert.match(html, /<link rel="icon" href="data:,">/);
  // What a visitor typed into the address bar is written as text.
  assert.doesNotMatch(offlinePageHtml('/<img src=x onerror=alert(1)>', []), /<img/);
});

test('a kept page is listed by its name, without the site\'s name or the words after the dash', () => {
  assert.equal(shortTitle('Stopwatch – Free Online · Gruntkit', '/stopwatch'), 'Stopwatch');
  assert.equal(shortTitle('Your data · Gruntkit', '/your-data'), 'Your data');
  assert.equal(shortTitle('Gruntkit: 1,300+ free online tools for PDFs, images, video and code', '/'), 'Home');
  assert.equal(shortTitle('', '/x'), '/x');
});

// ----- the switch in web/worker.js -----

const assets = { ASSETS: { fetch: async (request: Request) => new Response(`file ${new URL(request.url).pathname}`, { headers: { 'Content-Type': 'text/javascript' } }) } };
const get = (path: string, env: object) => worker.fetch(new Request(`https://gruntkit.com${path}`), env, { waitUntil: () => undefined }) as Promise<Response>;

test('/sw.js is the built worker, checked on every visit, until OFFLINE is "off"', async () => {
  assert.equal(cacheControl(SERVICE_WORKER_PATH), 'no-cache');
  const built = await get(SERVICE_WORKER_PATH, assets);
  assert.equal(await built.text(), 'file /sw.js');
  assert.equal(built.headers.get('Cache-Control'), 'no-cache');
  assert.equal(await (await get(SERVICE_WORKER_PATH, { ...assets, OFFLINE: 'on' })).text(), 'file /sw.js');
  const off = await get(SERVICE_WORKER_PATH, { ...assets, OFFLINE: 'off' });
  assert.equal(off.status, 200);
  assert.equal(off.headers.get('Content-Type'), 'text/javascript; charset=utf-8');
  assert.equal(off.headers.get('Cache-Control'), 'no-cache');
  assert.equal(await off.text(), SERVICE_WORKER_OFF);
  // Pages are served as ever.
  assert.equal(await (await get('/json-format', { ...assets, OFFLINE: 'off' })).text(), 'file /json-format');
});

test('the switched-off worker deletes every copy the worker kept and answers no request', async () => {
  const listeners = new Map<string, (event: unknown) => void>();
  const deleted: string[] = [];
  let waited: Promise<unknown> = Promise.resolve();
  const scope = {
    addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
    skipWaiting: async () => undefined,
    clients: { claim: async () => undefined },
  };
  const caches = {
    keys: async () => [pagesCache('b1'), FILES_CACHE, 'gruntkit-models', 'other'],
    delete: async (name: string) => { deleted.push(name); return true; },
  };
  new Function('self', 'caches', SERVICE_WORKER_OFF)(scope, caches);
  assert.deepEqual([...listeners.keys()].sort(), ['activate', 'install']);
  listeners.get('activate')!({ waitUntil: (promise: Promise<unknown>) => { waited = promise; } });
  await waited;
  assert.deepEqual(deleted.sort(), [FILES_CACHE, pagesCache('b1')].sort());
});
