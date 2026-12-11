// web/worker.js, run in Node with a fake environment: /api/search (validation, rate
// limit, cache, missing binding) and the ffmpeg route it must keep serving.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
// @ts-expect-error The worker is plain JavaScript without type declarations.
import worker, { MAX_QUERY, MAX_RESULTS, RATE_LIMIT, toolIdOf } from '../web/worker.js';

// The Cache API, as Workers provide it on `caches.default`.
const store = new Map<string, Response>();
(globalThis as unknown as { caches: unknown }).caches = {
  default: {
    match: async (request: Request) => store.get(request.url)?.clone(),
    put: async (request: Request, response: Response) => { store.set(request.url, response.clone()); },
  },
};
beforeEach(() => store.clear());

interface Call { query: string; ai_search_options: unknown }
function fakeSearch(chunks: unknown[] = []) {
  const calls: Call[] = [];
  return {
    calls,
    env: {
      AI_SEARCH: { search: async (options: Call) => { calls.push(options); return { search_query: options.query, chunks }; } },
      ASSETS: { fetch: async () => new Response('asset') },
    },
  };
}

let ip = 0;
const post = (body: unknown, address = `203.0.113.${++ip}`) => new Request('https://gruntkit.com/api/search', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': address },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});
const waits: Promise<unknown>[] = [];
const ctx = { waitUntil: (promise: Promise<unknown>) => waits.push(promise) };
const call = async (request: Request, env: object) => {
  const response: Response = await worker.fetch(request, env, ctx);
  await Promise.all(waits.splice(0));
  return response;
};

const CHUNKS = [
  { id: 'a', score: 0.91, text: 'Image Compress', item: { key: 'https://gruntkit.com/image-compress', metadata: {} } },
  { id: 'b', score: 0.85, text: 'more of the same page', item: { key: 'https://gruntkit.com/image-compress', metadata: {} } },
  { id: 'c', score: 0.7, text: 'Resize', item: { key: 'gruntkit.com/image-resize.html', metadata: {} } },
  { id: 'd', score: 0.6, text: 'odd', item: { key: 'https://gruntkit.com/a/b<script>', metadata: {} } },
  { id: 'e', score: 0.5, text: 'home', item: { key: 'https://gruntkit.com/', metadata: {} } },
];

test('a search returns the tools of the pages it found, best first, once each', async () => {
  const { env, calls } = fakeSearch(CHUNKS);
  const response = await call(post({ query: '  My holiday   PHOTO is too big ' }), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('X-Cache'), 'MISS');
  assert.deepEqual(await response.json(), { query: 'my holiday photo is too big', results: [{ id: 'image-compress', score: 0.91 }, { id: 'image-resize', score: 0.7 }] });
  assert.deepEqual(calls, [{ query: 'my holiday photo is too big', ai_search_options: { retrieval: { max_num_results: 10 } } }]);
});

test('page addresses in any form map to tool ids', () => {
  for (const [key, id] of [
    ['https://gruntkit.com/word-counter', 'word-counter'],
    ['https://gruntkit.com/word-counter/', 'word-counter'],
    ['https://www.gruntkit.com/word-counter.html', 'word-counter'],
    ['gruntkit.com/word-counter', 'word-counter'],
    ['/word-counter', 'word-counter'],
    ['https://gruntkit.com/', undefined],
    ['https://gruntkit.com/a/b', undefined],
    [42, undefined],
  ] as const) assert.equal(toolIdOf({ item: { key } }), id, String(key));
});

test('at most eight pages come back, leaving room for five tools once sections are dropped', async () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ score: 1 - i / 100, item: { key: `https://gruntkit.com/tool-${i}` } }));
  assert.equal(MAX_RESULTS, 8);
  const { env } = fakeSearch(many);
  const { results } = await (await call(post({ query: 'anything at all' }), env)).json() as { results: { id: string }[] };
  assert.deepEqual(results.map((result) => result.id), ['tool-0', 'tool-1', 'tool-2', 'tool-3', 'tool-4', 'tool-5', 'tool-6', 'tool-7']);
});

test('the same question, however it is spaced or capitalised, is answered from the cache', async () => {
  const { env, calls } = fakeSearch(CHUNKS);
  await call(post({ query: 'merge two PDFs' }), env);
  const again = await call(post({ query: 'Merge  two pdfs' }), env);
  assert.equal(again.status, 200);
  assert.equal(again.headers.get('X-Cache'), 'HIT');
  assert.equal((await again.json() as { results: unknown[] }).results.length, 2);
  assert.equal(calls.length, 1);
  // The stored copy is kept for a day.
  assert.match([...store.values()][0]!.headers.get('Cache-Control')!, /max-age=86400/);
});

test('bad requests are refused before AI Search is called', async () => {
  const { env, calls } = fakeSearch();
  const cases: [Request, number][] = [
    [new Request('https://gruntkit.com/api/search'), 405],
    [post('not json'), 400],
    [post({}), 400],
    [post({ query: 42 }), 400],
    [post({ query: '   ' }), 400],
    [post({ query: 'x'.repeat(MAX_QUERY + 1) }), 400],
  ];
  for (const [request, status] of cases) {
    const response = await call(request, env);
    assert.equal(response.status, status, `${request.method} ${status}`);
    assert.equal(typeof (await response.json() as { error: string }).error, 'string');
  }
  assert.equal((await call(post({ query: 'x'.repeat(MAX_QUERY) }), env)).status, 200);
  assert.equal(calls.length, 1);
});

test('without the AI_SEARCH binding the API says so with a 503', async () => {
  const response = await call(post({ query: 'compress a photo' }), { ASSETS: { fetch: async () => new Response('asset') } });
  assert.equal(response.status, 503);
  assert.match((await response.json() as { error: string }).error, /not set up/);
});

test('each address gets a fixed number of searches per window', async () => {
  const { env } = fakeSearch(CHUNKS);
  const address = '198.51.100.7';
  for (let i = 0; i < RATE_LIMIT; i++) assert.equal((await call(post({ query: `question ${i}` }, address), env)).status, 200, `request ${i + 1}`);
  const refused = await call(post({ query: 'one more' }, address), env);
  assert.equal(refused.status, 429);
  assert.ok(Number(refused.headers.get('Retry-After')) > 0);
  // Another address is not affected.
  assert.equal((await call(post({ query: 'one more' }, '198.51.100.8'), env)).status, 200);
});

test('a failing AI Search gives a 502, not a crash', async () => {
  const env = { AI_SEARCH: { search: async () => { throw new Error('down'); } } };
  assert.equal((await call(post({ query: 'anything' }), env)).status, 502);
});

test('the ffmpeg core is still served from R2, and other paths from assets', async () => {
  const bytes = new TextEncoder().encode('wasm bytes');
  const env = {
    ASSETS: { fetch: async (request: Request) => new Response(`asset ${new URL(request.url).pathname}`) },
    MEDIA: { get: async (key: string) => (key === 'ffmpeg/0.12.10/ffmpeg-core.wasm' ? { body: new Blob([bytes]).stream(), size: bytes.length, httpEtag: '"e1"' } : null) },
  };
  const ok = await worker.fetch(new Request('https://gruntkit.com/vendor/ffmpeg/0.12.10/ffmpeg-core.wasm'), env, ctx);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('Content-Type'), 'application/wasm');
  assert.match(ok.headers.get('Cache-Control')!, /immutable/);
  assert.equal(await ok.text(), 'wasm bytes');
  assert.equal((await worker.fetch(new Request('https://gruntkit.com/vendor/ffmpeg/0.12.10/ffmpeg-core.js'), env, ctx)).status, 404);
  assert.equal((await worker.fetch(new Request('https://gruntkit.com/vendor/ffmpeg/0.12.10/ffmpeg-core.wasm', { method: 'POST' }), env, ctx)).status, 405);
  assert.equal(await (await worker.fetch(new Request('https://gruntkit.com/images'), env, ctx)).text(), 'asset /images');
  const www = await worker.fetch(new Request('https://www.gruntkit.com/pdf'), env, ctx);
  assert.equal(www.status, 301);
  assert.equal(www.headers.get('Location'), 'https://gruntkit.com/pdf');
});
