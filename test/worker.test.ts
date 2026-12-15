// web/worker.js, run in Node with a fake environment: /api/search (validation, rate
// limit, cache, missing binding), /api/pwned with a fake fetch in place of Have I Been
// Pwned, the ffmpeg route it must keep serving, and what it does around the static
// assets: one address per page, cache lifetimes, headers, and /.well-known/api-catalog.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { beforeEach, test } from 'node:test';
import { MODEL_FILES, MODELS_VERSION } from '../src/engines/language/translate-models.ts';
import { MODELS as AI_MODELS, storedFiles, type AiModel } from '../src/engines/vision-ai/models.ts';
import { LIBREDWG_FILES, SOUNDFONT_FILE, vendorPath } from '../src/engines/heavy/vendor.ts';
import { AUDIO_MODEL_SETS } from '../src/engines/audio-ai/models.ts';
import { FONTTOOLS_VERSION, FONTTOOLS_WHEEL } from '../src/engines/design/fonttools.ts';
import { DBIP_FILES, DBIP_VERSION } from '../src/engines/developer/dbip.ts';
// @ts-expect-error The worker is plain JavaScript without type declarations.
import worker, { API_CATALOG, API_CATALOG_PATH, cacheControl, canonicalUrl, DISCOVERY_LINKS, MACHINE_FILES, MAX_QUERY, MAX_RESULTS, NOT_FOUND_PAGE, PWNED_RATE_LIMIT, PWNED_USER_AGENT, RATE_LIMIT, SITE, toolIdOf, VENDOR_FILES } from '../web/worker.js';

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
  { id: 'a', score: 0.91, text: 'Compress Image', item: { key: 'https://gruntkit.com/image-compress', metadata: {} } },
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
  const slash = await worker.fetch(new Request('https://gruntkit.com/compress-pdf/?x=1'), env, ctx);
  assert.equal(slash.status, 301);
  assert.equal(slash.headers.get('Location'), 'https://gruntkit.com/compress-pdf?x=1');
  assert.equal(await (await worker.fetch(new Request('https://gruntkit.com/'), env, ctx)).text(), 'asset /');
});

test('pandoc.wasm is served gzipped from R2 under /vendor/pandoc/, and only listed files are', async () => {
  const gz = new Uint8Array([0x1f, 0x8b, 8, 0]);
  const keys: string[] = [];
  const env = {
    ASSETS: { fetch: async (request: Request) => new Response(`asset ${new URL(request.url).pathname}`, { status: 404 }) },
    MEDIA: { get: async (key: string) => { keys.push(key); return key === 'pandoc/3.14/pandoc.wasm.gz' ? { body: new Blob([gz]).stream(), size: gz.length, httpEtag: '"p1"' } : null; } },
  };
  const ok = await worker.fetch(new Request('https://gruntkit.com/vendor/pandoc/3.14/pandoc.wasm.gz'), env, ctx);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('Content-Type'), 'application/gzip');
  assert.equal(ok.headers.get('Content-Length'), '4');
  assert.equal(ok.headers.get('Content-Encoding'), null, 'the browser unpacks it itself');
  assert.deepEqual(new Uint8Array(await ok.arrayBuffer()), gz);
  // Four-part versions (3.9.0.2) are allowed; a version that is not one is not.
  assert.equal((await worker.fetch(new Request('https://gruntkit.com/vendor/pandoc/3.9.0.2/pandoc.wasm.gz'), env, ctx)).status, 404);
  assert.deepEqual(keys, ['pandoc/3.14/pandoc.wasm.gz', 'pandoc/3.9.0.2/pandoc.wasm.gz']);
  for (const path of ['/vendor/pandoc/3.14/pandoc.wasm', '/vendor/pandoc/latest/pandoc.wasm.gz', '/vendor/pandoc/3.14/../x', '/vendor/other/1.0.0/pandoc.wasm.gz', '/vendor/pandoc/3.14/ffmpeg-core.wasm', '/vendor/constructor/1.0.0/x']) {
    const response = await worker.fetch(new Request(`https://gruntkit.com${path}`), env, ctx);
    assert.equal(response.status, 404, path);
  }
  assert.equal(keys.length, 2, 'paths that are not listed never reach the bucket');
});

test('DjVu.js is served from R2 under /vendor/djvujs/, as JavaScript', async () => {
  const code = new TextEncoder().encode('var DjVu = {};');
  const keys: string[] = [];
  const env = {
    ASSETS: { fetch: async (request: Request) => new Response(`asset ${new URL(request.url).pathname}`, { status: 404 }) },
    MEDIA: { get: async (key: string) => { keys.push(key); return key === 'djvujs/0.5.4/djvu.js' ? { body: new Blob([code]).stream(), size: code.length, httpEtag: '"d1"' } : null; } },
  };
  const ok = await worker.fetch(new Request('https://gruntkit.com/vendor/djvujs/0.5.4/djvu.js'), env, ctx);
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('Content-Type') ?? '', /^text\/javascript/);
  assert.deepEqual(new Uint8Array(await ok.arrayBuffer()), code);
  for (const path of ['/vendor/djvujs/latest/djvu.js', '/vendor/djvujs/0.5.4/djvu_viewer.js', '/vendor/djvujs/0.5/djvu.js']) {
    assert.equal((await worker.fetch(new Request(`https://gruntkit.com${path}`), env, ctx)).status, 404, path);
  }
  assert.deepEqual(keys, ['djvujs/0.5.4/djvu.js']);
});

test('DuckDB-wasm and the translation models are served from R2, and only listed files are', async () => {
  const keys: string[] = [];
  const env = {
    ASSETS: { fetch: async (request: Request) => new Response(`asset ${new URL(request.url).pathname}`, { status: 404 }) },
    MEDIA: { get: async (key: string) => { keys.push(key); return { body: new Blob([new Uint8Array([0x1f, 0x8b])]).stream(), size: 2, httpEtag: '"x"' }; } },
  };
  const duck = await worker.fetch(new Request('https://gruntkit.com/vendor/duckdb/1.32.0/duckdb-eh.wasm.gz'), env, ctx);
  assert.equal(duck.status, 200);
  assert.equal(duck.headers.get('Content-Type'), 'application/gzip');
  const parquet = await worker.fetch(new Request('https://gruntkit.com/vendor/duckdb/1.32.0/parquet.duckdb_extension.wasm'), env, ctx);
  assert.equal(parquet.headers.get('Content-Type'), 'application/wasm');
  for (const file of MODEL_FILES) {
    const response = await worker.fetch(new Request(`https://gruntkit.com/vendor/translate-models/${MODELS_VERSION}/${file}`), env, ctx);
    assert.equal(response.status, 200, file);
  }
  assert.equal(keys.length, 2 + MODEL_FILES.length);
  for (const path of ['/vendor/duckdb/1.32.0/duckdb-mvp.wasm', '/vendor/duckdb/1.32.0/json.duckdb_extension.wasm', '/vendor/duckdb/latest/duckdb-eh.wasm.gz', `/vendor/translate-models/${MODELS_VERSION}/model.enit.intgemm.alphas.bin.gz`, '/vendor/translate-models/0.3.3/registry.json']) {
    assert.equal((await worker.fetch(new Request(`https://gruntkit.com${path}`), env, ctx)).status, 404, path);
  }
  assert.equal(keys.length, 2 + MODEL_FILES.length, 'paths that are not listed never reach the bucket');
});

test('LibreDWG and the SoundFont are served from R2 at the versions and names pinned in vendor.ts', async () => {
  const keys: string[] = [];
  const env = {
    ASSETS: { fetch: async (request: Request) => new Response(`asset ${new URL(request.url).pathname}`, { status: 404 }) },
    MEDIA: { get: async (key: string) => { keys.push(key); return { body: new Blob([new Uint8Array([1, 2])]).stream(), size: 2, httpEtag: '"x"' }; } },
  };
  const pinned = [...Object.values(LIBREDWG_FILES), SOUNDFONT_FILE];
  for (const file of pinned) {
    const response = await worker.fetch(new Request(`https://gruntkit.com${vendorPath(file)}`), env, ctx);
    assert.equal(response.status, 200, file.served);
  }
  const types = await Promise.all(pinned.map(async (file) => (await worker.fetch(new Request(`https://gruntkit.com${vendorPath(file)}`), env, ctx)).headers.get('Content-Type')));
  assert.deepEqual(types, ['text/javascript; charset=utf-8', 'application/gzip', 'application/octet-stream']);
  assert.deepEqual(keys.slice(0, 3), pinned.map((file) => `${file.set}/${file.version}/${file.served}`));
  const before = keys.length;
  for (const path of ['/vendor/libredwg/0.9.4/libredwg-web.wasm', '/vendor/libredwg/latest/libredwg-web.js', '/vendor/soundfont/2.305/FluidR3_GM.sf2', '/vendor/soundfont/1/FluidR3Mono_GM.sf3']) {
    assert.equal((await worker.fetch(new Request(`https://gruntkit.com${path}`), env, ctx)).status, 404, path);
  }
  assert.equal(keys.length, before, 'paths that are not listed never reach the bucket');
});

test('the AI audio models are served from R2 at the versions and names pinned in audio-ai/models.ts', async () => {
  const keys: string[] = [];
  const env = {
    ASSETS: { fetch: async (request: Request) => new Response(`asset ${new URL(request.url).pathname}`, { status: 404 }) },
    MEDIA: { get: async (key: string) => { keys.push(key); return { body: new Blob([new Uint8Array([1, 2])]).stream(), size: 2, httpEtag: '"x"' }; } },
  };
  const pinned = AUDIO_MODEL_SETS.flatMap((set) => set.files);
  for (const file of pinned) {
    const response = await worker.fetch(new Request(`https://gruntkit.com${vendorPath(file)}`), env, ctx);
    assert.equal(response.status, 200, file.served);
    assert.equal(response.headers.get('Content-Type'), file.served.endsWith('.gz') ? 'application/gzip' : 'application/octet-stream', file.served);
  }
  assert.deepEqual(keys, pinned.map((file) => `${file.set}/${file.version}/${file.served}`));
  for (const path of ['/vendor/kokoro/1939ad2/model.onnx', '/vendor/kokoro/latest/model_quantized.onnx', '/vendor/kokoro/1939ad2/af_sky.bin', '/vendor/misaki/fba1236/us_gold.json', '/vendor/spleeter/93ba771/vocals.onnx']) {
    assert.equal((await worker.fetch(new Request(`https://gruntkit.com${path}`), env, ctx)).status, 404, path);
  }
  assert.equal(keys.length, pinned.length, 'paths that are not listed never reach the bucket');
});

test('the AI image models and ONNX Runtime are served from R2, exactly as src/engines/vision-ai/models.ts lists them', async () => {
  const keys: string[] = [];
  const env = {
    ASSETS: { fetch: async (request: Request) => new Response(`asset ${new URL(request.url).pathname}`, { status: 404 }) },
    MEDIA: { get: async (key: string) => { keys.push(key); return { body: new Blob([new Uint8Array([1])]).stream(), size: 1, httpEtag: '"x"' }; } },
  };
  const models = Object.values(AI_MODELS) as AiModel[];
  for (const model of models) {
    assert.deepEqual(Object.keys((VENDOR_FILES as Record<string, { files: Record<string, string> }>)[model.name]!.files).sort(), storedFiles(model).sort(), model.name);
    for (const file of storedFiles(model)) {
      const response = await worker.fetch(new Request(`https://gruntkit.com/vendor/${model.name}/${model.version}/${file}`), env, ctx);
      assert.equal(response.status, 200, `${model.name}/${file}`);
      assert.equal(response.headers.get('Content-Type'), file.endsWith('.gz') ? 'application/gzip' : 'application/octet-stream');
    }
  }
  const count = keys.length;
  for (const path of ['/vendor/lama/latest/inpainting_lama_2025jan.onnx', '/vendor/lama/aee6d22f/lama_fp32.onnx', '/vendor/modnet/fa2fa546/model_quantized.onnx', '/vendor/florence2/e88a44ea/tokenizer.json', '/vendor/onnxruntime/1.31.1/ort-wasm-simd-threaded.jsep.wasm']) {
    assert.equal((await worker.fetch(new Request(`https://gruntkit.com${path}`), env, ctx)).status, 404, path);
  }
  assert.equal(keys.length, count, 'paths that are not listed never reach the bucket');
});

// ----- /api/pwned -----

// Two real suffixes under 5BAA6 (the SHA-1 of "password" is 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8)
// and a padding line with a count of 0, as Have I Been Pwned sends them.
const RANGE = '003D68EB55068C33ACE09247EE4C639306B:3\r\n1E4C9B93F3F0682250B6CF8331B7EE68FD8:10434004\r\nFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF:0';

interface Upstream { url: string; headers: Headers }
function fakeHibp(answer: () => Response | Promise<Response>) {
  const calls: Upstream[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), headers: new Headers(init?.headers) });
    return answer();
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}
const env = { ASSETS: { fetch: async () => new Response('asset') } };
const range = (prefix: string, address = `198.51.100.${++ip % 250}`, method = 'GET') =>
  new Request(`https://gruntkit.com/api/pwned/${prefix}`, { method, headers: { 'CF-Connecting-IP': address } });

test('a breach check asks Have I Been Pwned for the upper-case prefix, padded, and passes the lines on as text', async () => {
  const hibp = fakeHibp(() => new Response(RANGE));
  try {
    const response = await call(range('5baa6'), env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Content-Type'), 'text/plain; charset=utf-8');
    assert.equal(response.headers.get('X-Cache'), 'MISS');
    assert.equal(await response.text(), RANGE);
    assert.equal(hibp.calls.length, 1);
    assert.equal(hibp.calls[0]!.url, 'https://api.pwnedpasswords.com/range/5BAA6');
    assert.equal(hibp.calls[0]!.headers.get('Add-Padding'), 'true');
    assert.equal(hibp.calls[0]!.headers.get('User-Agent'), PWNED_USER_AGENT);
    assert.match(PWNED_USER_AGENT, /gruntkit\.com/);
    // Cached under this site's own address for a day; the same prefix in any case is a hit.
    const stored = store.get('https://gruntkit.com/api/pwned/5BAA6');
    assert.equal(stored?.headers.get('Cache-Control'), 'public, max-age=86400');
    const again = await call(range('5BAA6'), env);
    assert.equal(again.headers.get('X-Cache'), 'HIT');
    assert.equal(again.headers.get('Cache-Control'), 'no-store');
    assert.equal(await again.text(), RANGE);
    assert.equal(hibp.calls.length, 1);
  } finally {
    hibp.restore();
  }
});

test('a breach check takes exactly 5 hex characters, by GET, and nothing else reaches Have I Been Pwned', async () => {
  const hibp = fakeHibp(() => new Response(RANGE));
  try {
    for (const prefix of ['5BAA', '5BAA61', '5BAG6', '', 'password', '5BAA6%20', '5BAA6/x']) {
      const response = await call(range(prefix), env);
      assert.ok([301, 400, 404].includes(response.status) || (await response.text()) === 'asset', prefix);
      if (response.status === 400) assert.match((await response.json() as { error: string }).error, /5 hex characters/);
    }
    const post = await call(range('5BAA6', undefined, 'POST'), env);
    assert.equal(post.status, 405);
    assert.equal(post.headers.get('Allow'), 'GET');
    assert.equal(hibp.calls.length, 0);
  } finally {
    hibp.restore();
  }
});

test('each address gets a fixed number of breach checks per window', async () => {
  const hibp = fakeHibp(() => new Response(RANGE));
  try {
    const address = '198.51.100.250';
    for (let i = 0; i < PWNED_RATE_LIMIT; i++) {
      const prefix = (0x10000 + i).toString(16).toUpperCase();
      assert.equal((await call(range(prefix, address), env)).status, 200, `request ${i + 1}`);
    }
    const refused = await call(range('ABCDE', address), env);
    assert.equal(refused.status, 429);
    assert.ok(Number(refused.headers.get('Retry-After')) > 0);
    assert.equal((await call(range('ABCDE'), env)).status, 200, 'another address is not limited');
  } finally {
    hibp.restore();
  }
});

test('Have I Been Pwned failing, unreachable or answering nonsense gives a 502 in JSON, and nothing is cached', async () => {
  const answers: (() => Response)[] = [
    () => new Response('busy', { status: 503 }),
    () => { throw new TypeError('fetch failed'); },
    () => new Response('<html>not a range</html>'),
  ];
  for (const answer of answers) {
    const hibp = fakeHibp(answer);
    try {
      const response = await call(range('ABCDE'), env);
      assert.equal(response.status, 502);
      assert.match(response.headers.get('Content-Type') ?? '', /application\/json/);
      assert.match((await response.json() as { error: string }).error, /Have I Been Pwned/);
      assert.equal(store.size, 0);
    } finally {
      hibp.restore();
    }
  }
});

// ----- /api/rates -----

const CURRENCIES = [
  { iso_code: 'EUR', name: 'Euro', type: 'currency' },
  { iso_code: 'USD', name: 'United States Dollar', type: 'currency' },
  { iso_code: 'GBP', name: 'British Pound', type: 'currency' },
  { iso_code: 'BTC', name: 'Bitcoin', type: 'crypto' },
  ...Array.from({ length: 20 }, (_, i) => ({ iso_code: `X${String.fromCharCode(65 + i)}A`, name: `Filler ${i}`, type: 'currency' })),
];
const LATEST = [
  { date: '2026-12-11', base: 'EUR', quote: 'EUR', rate: 1 },
  { date: '2026-12-11', base: 'EUR', quote: 'USD', rate: 1.17 },
  { date: '2026-12-10', base: 'EUR', quote: 'GBP', rate: 0.87 },
  { date: '2026-12-11', base: 'EUR', quote: 'BTC', rate: 0.00001 },
];
function fakeFrankfurter(answer: (url: string) => unknown = () => LATEST) {
  const calls: Upstream[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, headers: new Headers(init?.headers) });
    return Response.json(url.endsWith('/currencies') ? CURRENCIES : answer(url));
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}
const rates = (path = '', address = `192.0.2.${++ip % 250}`) => new Request(`https://gruntkit.com/api/rates${path}`, { headers: { 'CF-Connecting-IP': address } });

test('the latest rate table is a compact euro table of national currencies, cached at the edge', async () => {
  const upstream = fakeFrankfurter();
  try {
    const response = await call(rates(), env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('X-Cache'), 'MISS');
    assert.deepEqual(await response.json(), {
      source: 'Frankfurter', url: 'https://frankfurter.dev', base: 'EUR', date: '2026-12-11',
      rates: { EUR: 1, GBP: 0.87, USD: 1.17 }, dates: { GBP: '2026-12-10' },
      names: { EUR: 'Euro', GBP: 'British Pound', USD: 'United States Dollar' },
    });
    assert.deepEqual(upstream.calls.map((c) => c.url), ['https://api.frankfurter.dev/v2/currencies', 'https://api.frankfurter.dev/v2/rates?base=EUR']);
    assert.match(upstream.calls[1]!.headers.get('User-Agent')!, /gruntkit\.com/);
    assert.equal(store.get('https://gruntkit.com/api/rates')?.headers.get('Cache-Control'), 'public, max-age=10800');
    const again = await call(rates(), env);
    assert.equal(again.headers.get('X-Cache'), 'HIT');
    assert.equal(upstream.calls.length, 2);
  } finally {
    upstream.restore();
  }
});

test('a past day is asked for by date and kept for 30 days; impossible dates are refused without asking', async () => {
  const upstream = fakeFrankfurter((url) => (url.includes('date=2024-01-02') ? LATEST.map((row) => ({ ...row, date: '2024-01-02' })) : []));
  try {
    const response = await call(rates('/2024-01-02'), env);
    assert.equal(response.status, 200);
    assert.equal((await response.json() as { date: string }).date, '2024-01-02');
    assert.ok(upstream.calls.some((c) => c.url === 'https://api.frankfurter.dev/v2/rates?base=EUR&date=2024-01-02'));
    assert.equal(store.get('https://gruntkit.com/api/rates/2024-01-02')?.headers.get('Cache-Control'), 'public, max-age=2592000');
    const before = upstream.calls.length;
    for (const day of ['/1998-12-31', '/2024-02-30', '/2999-01-01']) assert.equal((await call(rates(day), env)).status, 400, day);
    assert.equal(await (await call(rates('/2024-01-0x'), env)).text(), 'asset', 'not a rates path: served as an asset');
    assert.equal(upstream.calls.length, before);
    assert.equal((await call(rates('/2000-01-01'), env)).status, 404, 'no rows for that day');
  } finally {
    upstream.restore();
  }
});

test('a series names only a listed base and range, and comes back as columns', async () => {
  const rows = [
    { date: '2026-11-01', base: 'USD', quote: 'EUR', rate: 0.9 }, { date: '2026-11-01', base: 'USD', quote: 'GBP', rate: 0.8 },
    { date: '2026-12-01', base: 'USD', quote: 'EUR', rate: 0.88 }, { date: '2026-12-01', base: 'USD', quote: 'BTC', rate: 0.00001 },
  ];
  const upstream = fakeFrankfurter(() => rows);
  try {
    const response = await call(rates('/series/usd/1y'), env);
    assert.equal(response.status, 200);
    const body = await response.json() as { base: string; group: string; dates: string[]; rates: Record<string, (number | null)[]> };
    assert.equal(body.base, 'USD');
    assert.equal(body.group, 'week');
    assert.deepEqual(body.dates, ['2026-11-01', '2026-12-01']);
    assert.deepEqual(body.rates, { EUR: [0.9, 0.88], GBP: [0.8, null], USD: [1, 1] });
    const asked = upstream.calls.find((c) => c.url.includes('/rates?'))!.url;
    assert.match(asked, /^https:\/\/api\.frankfurter\.dev\/v2\/rates\?base=USD&from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}&group=week$/);
    const before = upstream.calls.length;
    assert.equal((await call(rates('/series/XYZ/1y'), env)).status, 400);
    assert.equal((await call(rates('/series/USD/2y'), env)).status, 400);
    assert.equal(upstream.calls.length, before);
  } finally {
    upstream.restore();
  }
});

test('Frankfurter failing or sending nonsense gives a 502, and nothing is cached', async () => {
  for (const answer of [() => { throw new TypeError('fetch failed'); }, () => ({ not: 'a list' })]) {
    const upstream = fakeFrankfurter(answer as () => unknown);
    try {
      const response = await call(rates(), env);
      assert.equal(response.status, 502);
      assert.ok(!store.has('https://gruntkit.com/api/rates'));
    } finally {
      upstream.restore();
    }
  }
  const post = await call(new Request('https://gruntkit.com/api/rates', { method: 'POST' }), env);
  assert.equal(post.status, 405);
});

// ----- /vendor/ -----

test('vendor files come only from the allow-list, and the basemap answers range requests', async () => {
  const bytes = new TextEncoder().encode('PMTiles0123456789');
  const asked: string[] = [];
  const media = {
    get: async (key: string, options: { range?: Headers }) => {
      asked.push(key);
      if (key !== 'protomaps/20261210/world-z6.pmtiles') return null;
      const header = options.range?.get('Range');
      const m = header ? /bytes=(\d+)-(\d+)/.exec(header) : null;
      const [start, end] = m ? [Number(m[1]), Number(m[2])] : [0, bytes.length - 1];
      return { body: new Blob([bytes.slice(start, end + 1)]).stream(), size: bytes.length, httpEtag: '"p1"', range: m ? { offset: start, length: end - start + 1 } : undefined };
    },
  };
  const withMedia = { ...env, MEDIA: media };
  const part = await worker.fetch(new Request('https://gruntkit.com/vendor/protomaps/20261210/world-z6.pmtiles', { headers: { Range: 'bytes=0-6' } }), withMedia, ctx);
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('Content-Range'), `bytes 0-6/${bytes.length}`);
  assert.equal(part.headers.get('Content-Length'), '7');
  assert.equal(part.headers.get('Accept-Ranges'), 'bytes');
  assert.equal(part.headers.get('Content-Type'), 'application/vnd.pmtiles');
  assert.equal(await part.text(), 'PMTiles');
  const whole = await worker.fetch(new Request('https://gruntkit.com/vendor/protomaps/20261210/world-z6.pmtiles'), withMedia, ctx);
  assert.equal(whole.status, 200);
  assert.equal(whole.headers.get('Content-Length'), String(bytes.length));
  for (const path of ['/vendor/protomaps/latest/world-z6.pmtiles', '/vendor/protomaps/20261210/other.pmtiles', '/vendor/secrets/1.0.0/key.txt', '/vendor/ffmpeg/0.12.10/ffmpeg-core.exe']) {
    assert.equal((await worker.fetch(new Request(`https://gruntkit.com${path}`), withMedia, ctx)).status, 404, path);
  }
  assert.deepEqual(asked, ['protomaps/20261210/world-z6.pmtiles', 'protomaps/20261210/world-z6.pmtiles']);
});

test('the fontTools wheel and the DB-IP tables are served from R2, the city tables in ranges, and only listed files are', async () => {
  const bytes = new TextEncoder().encode('0123456789abcdef');
  const keys: string[] = [];
  const media = {
    get: async (key: string, options: { range?: Headers }) => {
      keys.push(key);
      const header = options.range?.get('Range');
      const m = header ? /bytes=(\d+)-(\d+)/.exec(header) : null;
      const [start, end] = m ? [Number(m[1]), Number(m[2])] : [0, bytes.length - 1];
      return { body: new Blob([bytes.slice(start, end + 1)]).stream(), size: bytes.length, httpEtag: '"d1"', range: m ? { offset: start, length: end - start + 1 } : undefined };
    },
  };
  const withMedia = { ...env, MEDIA: media };
  const wheel = await worker.fetch(new Request(`https://gruntkit.com/vendor/fonttools/${FONTTOOLS_VERSION}/${FONTTOOLS_WHEEL.name}`), withMedia, ctx);
  assert.equal(wheel.status, 200);
  assert.equal(wheel.headers.get('Content-Type'), 'application/zip');
  for (const { name } of DBIP_FILES) {
    const response = await worker.fetch(new Request(`https://gruntkit.com/vendor/dbip/${DBIP_VERSION}/${name}`), withMedia, ctx);
    assert.equal(response.status, 200, name);
  }
  const part = await worker.fetch(new Request(`https://gruntkit.com/vendor/dbip/${DBIP_VERSION}/city-ranges.bin`, { headers: { Range: 'bytes=4-9' } }), withMedia, ctx);
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('Content-Range'), `bytes 4-9/${bytes.length}`);
  assert.equal(await part.text(), '456789');
  assert.equal(keys.length, 2 + DBIP_FILES.length);
  for (const path of [`/vendor/fonttools/${FONTTOOLS_VERSION}/fonttools-4.0.0-py3-none-any.whl`, '/vendor/fonttools/latest/x.whl', `/vendor/dbip/${DBIP_VERSION}/dbip-city-lite.csv.gz`, '/vendor/dbip/2026/country.bin.gz']) {
    assert.equal((await worker.fetch(new Request(`https://gruntkit.com${path}`), withMedia, ctx)).status, 404, path);
  }
  assert.equal(keys.length, 2 + DBIP_FILES.length, 'paths that are not listed never reach the bucket');
});

// ----- The static assets, and what the worker does around them -----

// The assets as Cloudflare answers for them: every file "ask again on every visit", a Content-Type
// with no charset (or none at all), an ETag, a 304 for a matching If-None-Match, no body for a HEAD,
// a part for a Range, and the 404 page for anything else.
const REVALIDATE = 'public, max-age=0, must-revalidate';
const YEAR = 'public, max-age=31536000, immutable';
const MONTH = 'public, max-age=2592000';
const DAY = 'public, max-age=86400';
const SITE_FILES: Record<string, string> = {
  '/': 'text/html', '/pdf-compress': 'text/html', '/agents': 'text/html',
  '/robots.txt': 'text/plain', '/sitemap.xml': 'application/xml', '/llms.txt': 'text/plain', '/llms-full.txt': 'text/plain', '/catalog.json': 'application/json',
  '/assets/index-BkzYGkJP.js': 'text/javascript', '/assets/index-CW6fSUdB.css': 'text/css', '/assets/avif_enc-Co4TcJko.wasm': 'application/wasm',
  // The list of every page, which a page fetches after it is drawn (web/src/catalogue.ts): a script like any other.
  '/assets/catalogue-DWXgVH15.js': 'text/javascript',
  '/pyodide/314.0.8/pyodide.asm.wasm': 'application/wasm', '/typescript-lib/5.9.3/lib.dom.d.ts': 'video/mp2t', '/bergamot/0.4.9/translator-worker.js': 'text/javascript',
  '/fonts/inter.woff2': 'font/woff2', '/fonts/LICENSE-inter.txt': 'text/plain',
  '/pdfjs/cmaps/78-EUC-V.bcmap': '', '/pdfjs/standard_fonts/FoxitSerif.pfb': 'application/x-font-type1', '/pdfjs/iccs/CGATS001Compat-v2-micro.icc': 'application/vnd.iccprofile',
  '/pdfjs/wasm/openjpeg.wasm': 'application/wasm', '/pdfjs/wasm/quickjs-eval.js': 'text/javascript',
  '/icon.svg': 'image/svg+xml', '/favicon.ico': 'image/vnd.microsoft.icon', '/apple-touch-icon.png': 'image/png', '/preview.png': 'image/png', '/site.webmanifest': 'application/manifest+json',
};
function fakeSite(files: Record<string, string> = SITE_FILES) {
  const asked: string[] = [];
  const fetch = async (request: Request) => {
    const { pathname } = new URL(request.url);
    asked.push(pathname);
    const type = files[pathname];
    if (type === undefined) return new Response(request.method === 'HEAD' ? null : '<h1>Not found</h1>', { status: 404, headers: { 'Content-Type': 'text/html', 'Cache-Control': REVALIDATE } });
    // Bytes, not a string: a string body would be given a Content-Type of its own.
    const body = new TextEncoder().encode(`file ${pathname}`);
    const headers = new Headers({ ETag: `"${pathname}"`, 'Cache-Control': REVALIDATE });
    if (type) headers.set('Content-Type', type);
    if (request.headers.get('If-None-Match') === headers.get('ETag')) return new Response(null, { status: 304, headers });
    const part = /^bytes=(\d+)-(\d+)$/.exec(request.headers.get('Range') ?? '');
    if (part) {
      // Cloudflare's assets send no Cache-Control with the answer to a range request.
      headers.delete('Cache-Control');
      headers.set('Content-Range', `bytes ${part[1]}-${part[2]}/${body.length}`);
      return new Response(body.slice(Number(part[1]), Number(part[2]) + 1), { status: 206, headers });
    }
    headers.set('Content-Length', String(body.length));
    return new Response(request.method === 'HEAD' ? null : body, { headers });
  };
  return { asked, env: { ASSETS: { fetch } } };
}
const get = (address: string, site: object, init?: RequestInit) => call(new Request(address, init), site);

test('every other spelling of an address moves once, permanently, to the one address, and keeps its query', async () => {
  const { env: site, asked } = fakeSite();
  for (const [from, to] of [
    // As measured on the live site before this: 200 over http, two hops from www, 307 for the rest.
    ['http://gruntkit.com/pdf-compress', 'https://gruntkit.com/pdf-compress'],
    ['http://www.gruntkit.com/pdf-compress/', 'https://gruntkit.com/pdf-compress'],
    ['https://gruntkit.com/pdf-compress.html', 'https://gruntkit.com/pdf-compress'],
    ['https://gruntkit.com/index.html', 'https://gruntkit.com/'],
    ['https://gruntkit.com/index', 'https://gruntkit.com/'],
    ['https://gruntkit.com//pdf-compress', 'https://gruntkit.com/pdf-compress'],
    // Each rule alone, and all of them at once.
    ['https://www.gruntkit.com/pdf-compress', 'https://gruntkit.com/pdf-compress'],
    ['https://gruntkit.com/pdf-compress/', 'https://gruntkit.com/pdf-compress'],
    ['http://gruntkit.com/', 'https://gruntkit.com/'],
    ['https://www.gruntkit.com/', 'https://gruntkit.com/'],
    ['http://www.gruntkit.com//pdf-compress.html/?x=1', 'https://gruntkit.com/pdf-compress?x=1'],
    ['https://gruntkit.com/pdf-compress/?x=1&y=a%20b', 'https://gruntkit.com/pdf-compress?x=1&y=a%20b'],
    ['http://gruntkit.com/index.html?utm_source=x', 'https://gruntkit.com/?utm_source=x'],
    ['https://gruntkit.com/a//b/', 'https://gruntkit.com/a/b'],
    // Cloudflare answers on a few other ports too; the one address has none.
    ['http://gruntkit.com:8080/pdf-compress', 'https://gruntkit.com/pdf-compress'],
    // A doubled slash never sends anyone to another site.
    ['https://gruntkit.com//evil.example/', 'https://gruntkit.com/evil.example'],
    // Files and API routes move to https and the root domain as pages do.
    ['http://gruntkit.com/api/rates', 'https://gruntkit.com/api/rates'],
    ['http://www.gruntkit.com/vendor/ffmpeg/0.12.10/ffmpeg-core.wasm', 'https://gruntkit.com/vendor/ffmpeg/0.12.10/ffmpeg-core.wasm'],
    ['https://gruntkit.com/assets/index-BkzYGkJP.js/', 'https://gruntkit.com/assets/index-BkzYGkJP.js'],
    ['https://gruntkit.com/.well-known/api-catalog/', 'https://gruntkit.com/.well-known/api-catalog'],
  ] as const) {
    for (const method of ['GET', 'HEAD']) {
      const response = await get(from, site, { method });
      assert.equal(response.status, 301, `${method} ${from}`);
      assert.equal(response.headers.get('Location'), to, `${method} ${from}`);
      assert.equal(await response.text(), '');
    }
    assert.equal(canonicalUrl(new URL(to)), to, `${to} is not moved again`);
  }
  assert.deepEqual(asked, [], 'a request that is moved never reaches the assets');
});

test('an address a request is moved to is never moved again, whatever the path: no second hop and no loop', () => {
  // The same 20,000 addresses on every run, put together from the pieces the rules look at and from
  // characters a URL writes in more than one way.
  let seed = 20261215;
  const next = (below: number) => { seed = (seed * 1664525 + 1013904223) >>> 0; return Math.floor((seed / 2 ** 32) * below); };
  const pieces = ['/', '/', '//', '.', '..', '%2e', '%2F', '\\', 'index', '.html', '.HTML', 'a', 'b-c', 'é', '%C3%A9', ' ', '%20', '|', '^', '{', '[', '"', '<', '~', '$1', '$&', ';', ':', '@', '=', '+', '%', '%zz', 'api', 'assets', '.well-known'];
  const origins = ['https://gruntkit.com', 'http://gruntkit.com', 'https://www.gruntkit.com', 'http://www.gruntkit.com:8080', 'http://localhost:8787', 'https://gruntkit.example.workers.dev'];
  const queries = ['', '?', '?x=1', '?a=%2F&b=//', '?q=a b'];
  let moved = 0;
  for (let i = 0; i < 20_000; i++) {
    const origin = origins[next(origins.length)]!;
    const url = new URL(origin + '/' + Array.from({ length: next(7) }, () => pieces[next(pieces.length)]).join('') + queries[next(queries.length)]);
    const once = canonicalUrl(url);
    if (once !== url.href) moved += 1;
    assert.equal(canonicalUrl(new URL(once)), once, url.href);
    const there = new URL(once);
    assert.equal(there.search, url.search, url.href);
    assert.equal(there.origin, /(^|\/\/)(www\.)?gruntkit\.com(:|$)/.test(origin) ? 'https://gruntkit.com' : origin, url.href);
  }
  assert.ok(moved > 5_000 && moved < 20_000, `${moved} of 20000 were moved`);
});

test('an address already in its one form is served, and only pages lose .html and /index: files in folders keep their names', async () => {
  const { env: site, asked } = fakeSite();
  const paths = [
    '/', '/pdf-compress', '/pdf-compress?x=1', '/robots.txt', '/assets/index-BkzYGkJP.js', '/fonts/inter.woff2', '/pdfjs/wasm/quickjs-eval.js', '/typescript-lib/5.9.3/lib.dom.d.ts',
    '/assets/page-BkzYGkJP.html', '/pdfjs/index.html', '/pdfjs/index', '/api/index.html', '/index.htm', '/indexes', '/.html',
  ];
  for (const path of paths) {
    const response = await get(`https://gruntkit.com${path}`, site);
    assert.ok(response.status === 200 || response.status === 404, `${path} answered ${response.status}`);
    assert.equal(response.headers.get('Location'), null, path);
  }
  assert.deepEqual(asked, paths.map((path) => path.replace(/\?.*$/, '')), 'each reached the assets under the path it was asked for');
  // The vendor and API routes are not pages either.
  assert.equal((await get('https://gruntkit.com/vendor/ffmpeg/0.12.10/ffmpeg-core.html', site)).status, 404);
  assert.equal((await get('https://gruntkit.com/api/pwned/index.html', site)).status, 400);
});

test('only gruntkit.com is moved to https and the root domain: local and preview addresses keep their scheme, host and port', async () => {
  const { env: site } = fakeSite();
  for (const origin of ['http://localhost:8787', 'http://127.0.0.1:8787', 'http://gruntkit.example.workers.dev', 'https://gruntkit.example.workers.dev', 'http://www.example.test', 'http://notgruntkit.com']) {
    const page = await get(`${origin}/pdf-compress`, site);
    assert.equal(page.status, 200, origin);
    assert.equal(await page.text(), 'file /pdf-compress');
    // The path rules apply there too.
    for (const [from, to] of [['/pdf-compress/', '/pdf-compress'], ['/pdf-compress.html?x=1', '/pdf-compress?x=1'], ['/index.html', '/'], ['//pdf-compress', '/pdf-compress']] as const) {
      const moved = await get(`${origin}${from}`, site);
      assert.equal(moved.status, 301, `${origin}${from}`);
      assert.equal(moved.headers.get('Location'), `${origin}${to}`);
    }
  }
});

test('a POST that has to move is told to POST again with a 308, and a POST to the one address is answered', async () => {
  const { env: searching, calls } = fakeSearch(CHUNKS);
  for (const from of ['http://gruntkit.com/api/search', 'https://www.gruntkit.com/api/search', 'https://gruntkit.com/api/search/', 'http://www.gruntkit.com//api/search/']) {
    const response = await call(new Request(from, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: 'compress a photo' }) }), searching);
    assert.equal(response.status, 308, from);
    assert.equal(response.headers.get('Location'), 'https://gruntkit.com/api/search', from);
  }
  assert.equal(calls.length, 0);
  const answered = await call(post({ query: 'compress a photo' }), searching);
  assert.equal(answered.status, 200);
  assert.equal(answered.headers.get('Location'), null);
  assert.equal(calls.length, 1);
});

test('a file whose address changes with its content is kept for a year, a font for 30 days, an icon or PDF data file for a day', async () => {
  const { env: site } = fakeSite();
  for (const [path, lifetime] of [
    ['/assets/index-BkzYGkJP.js', YEAR], ['/assets/index-CW6fSUdB.css', YEAR], ['/assets/avif_enc-Co4TcJko.wasm', YEAR],
    ['/assets/catalogue-DWXgVH15.js', YEAR],
    ['/pyodide/314.0.8/pyodide.asm.wasm', YEAR], ['/typescript-lib/5.9.3/lib.dom.d.ts', YEAR], ['/bergamot/0.4.9/translator-worker.js', YEAR],
    ['/fonts/inter.woff2', MONTH], ['/fonts/LICENSE-inter.txt', MONTH],
    ['/pdfjs/cmaps/78-EUC-V.bcmap', DAY], ['/pdfjs/standard_fonts/FoxitSerif.pfb', DAY], ['/pdfjs/iccs/CGATS001Compat-v2-micro.icc', DAY],
    ['/icon.svg', DAY], ['/favicon.ico', DAY], ['/apple-touch-icon.png', DAY], ['/preview.png', DAY], ['/site.webmanifest', DAY],
  ] as const) {
    const response = await get(`https://gruntkit.com${path}`, site);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get('Cache-Control'), lifetime, path);
    assert.equal(await response.text(), `file ${path}`);
  }
});

test('pages, robots.txt, sitemaps, llms.txt, llms-full.txt, catalog.json and the PDF code are still asked for on every visit', async () => {
  const { env: site } = fakeSite();
  for (const path of ['/', '/pdf-compress', '/agents', '/robots.txt', '/sitemap.xml', '/llms.txt', '/llms-full.txt', '/catalog.json', '/pdfjs/wasm/openjpeg.wasm', '/pdfjs/wasm/quickjs-eval.js']) {
    const response = await get(`https://gruntkit.com${path}`, site);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get('Cache-Control'), REVALIDATE, path);
  }
  // Paths that only look like the long-lived ones get no lifetime either.
  for (const path of ['/sitemap-tools.xml', '/pyodide/latest/pyodide.mjs', '/pyodide/314.0.8', '/images/icon.png', '/assetsx/index-BkzYGkJP.js', '/fontsx/inter.woff2', '/pdfjs/LICENSE', '/tools.json']) {
    assert.equal(cacheControl(path), undefined, path);
  }
});

test('a missing file, or a redirect from the assets, is never given a lifetime', async () => {
  const { env: site } = fakeSite();
  for (const path of ['/assets/gone-AAAAAAAA.js', '/pyodide/314.0.8/gone.wasm', '/fonts/gone.woff2', '/pdfjs/cmaps/gone.bcmap', '/gone.png']) {
    const response = await get(`https://gruntkit.com${path}`, site);
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.get('Cache-Control'), REVALIDATE, path);
    assert.equal(await response.text(), '<h1>Not found</h1>');
  }
  const redirecting = { ASSETS: { fetch: async () => new Response(null, { status: 307, headers: { Location: '/assets/other-BBBBBBBB.js' } }) } };
  const response = await get('https://gruntkit.com/assets/index-BkzYGkJP.js', redirecting);
  assert.equal(response.status, 307);
  assert.equal(response.headers.get('Location'), '/assets/other-BBBBBBBB.js');
  assert.equal(response.headers.get('Cache-Control'), null);
});

test('a conditional request still gets its 304, a HEAD no body and a range its part, each with the file\'s lifetime', async () => {
  const { env: site } = fakeSite();
  const script = 'https://gruntkit.com/assets/index-BkzYGkJP.js';
  const unchanged = await get(script, site, { headers: { 'If-None-Match': '"/assets/index-BkzYGkJP.js"' } });
  assert.equal(unchanged.status, 304);
  assert.equal(unchanged.body, null);
  assert.equal(unchanged.headers.get('ETag'), '"/assets/index-BkzYGkJP.js"');
  assert.equal(unchanged.headers.get('Cache-Control'), YEAR);
  const changed = await get(script, site, { headers: { 'If-None-Match': '"an older copy"' } });
  assert.equal(changed.status, 200);
  assert.equal(changed.headers.get('ETag'), '"/assets/index-BkzYGkJP.js"');
  assert.equal(await changed.text(), 'file /assets/index-BkzYGkJP.js');

  const head = await get(script, site, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.body, null);
  assert.equal(head.headers.get('Content-Length'), String('file /assets/index-BkzYGkJP.js'.length));
  assert.equal(head.headers.get('Content-Type'), 'text/javascript');
  assert.equal(head.headers.get('Cache-Control'), YEAR);

  const part = await get(script, site, { headers: { Range: 'bytes=5-11' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('Content-Range'), `bytes 5-11/${'file /assets/index-BkzYGkJP.js'.length}`);
  assert.equal(part.headers.get('Cache-Control'), YEAR);
  assert.equal(await part.text(), '/assets');

  // A page: the same answers, still with no lifetime.
  const page = await get('https://gruntkit.com/pdf-compress', site, { headers: { 'If-None-Match': '"/pdf-compress"' } });
  assert.equal(page.status, 304);
  assert.equal(page.body, null);
  assert.equal(page.headers.get('ETag'), '"/pdf-compress"');
  assert.equal(page.headers.get('Cache-Control'), REVALIDATE);
  assert.equal(page.headers.get('Content-Type'), 'text/html; charset=utf-8');
  const pagePart = await get('https://gruntkit.com/pdf-compress', site, { headers: { Range: 'bytes=0-3' } });
  assert.equal(pagePart.status, 206);
  assert.equal(pagePart.headers.get('Cache-Control'), null, 'none is invented where the assets sent none');

  // A 304 handed over with an empty stream for a body (a Response cannot be built that way here, so
  // this is only shaped like one) is still passed on as a 304, not turned into an error.
  const streamed = { ASSETS: { fetch: async () => ({ status: 304, statusText: '', headers: new Headers({ ETag: '"e1"', 'Content-Type': 'text/html' }), body: new Blob([]).stream() }) } };
  const still = await get('https://gruntkit.com/', streamed, { headers: { 'If-None-Match': '"e1"' } });
  assert.equal(still.status, 304);
  assert.equal(still.body, null);
  assert.equal(still.headers.get('ETag'), '"e1"');
});

test('nothing is built into /assets/ under a name without a content hash, since those files are kept for a year', () => {
  // Vite's defaults name every file in /assets/ after a hash of its content. A file put there by hand, or an
  // output name set in the config, would stay in browsers for a year whatever a later deploy changed.
  assert.ok(!existsSync(new URL('../web/public/assets', import.meta.url)), 'web/public/assets would be copied to /assets/ under its own names');
  assert.doesNotMatch(readFileSync(new URL('../web/vite.config.ts', import.meta.url), 'utf8'), /assetFileNames|chunkFileNames|entryFileNames|assetsDir/);
});

test('every static answer says not to guess its type and what to tell other sites, and nothing restricts what a page may load', async () => {
  const { env: site } = fakeSite();
  for (const path of ['/', '/pdf-compress', '/assets/index-BkzYGkJP.js', '/pdfjs/cmaps/78-EUC-V.bcmap', '/llms.txt', '/no-such-page']) {
    const response = await get(`https://gruntkit.com${path}`, site);
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff', path);
    assert.equal(response.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin', path);
    // The tools load WebAssembly, workers and blob: and data: URLs, and none of these is set up for that.
    for (const header of ['Content-Security-Policy', 'Content-Security-Policy-Report-Only', 'Cross-Origin-Opener-Policy', 'Cross-Origin-Embedder-Policy', 'Cross-Origin-Resource-Policy', 'Permissions-Policy', 'X-Frame-Options']) {
      assert.equal(response.headers.get(header), null, `${path} ${header}`);
    }
  }
});

test('https on gruntkit.com promises https for a year, without subdomains or preload, and no other address promises anything', async () => {
  const { env: site } = fakeSite();
  for (const [address, status] of [
    ['https://gruntkit.com/', 200], ['https://gruntkit.com/assets/index-BkzYGkJP.js', 200], ['https://gruntkit.com/no-such-page', 404],
    ['https://gruntkit.com/pdf-compress/', 301], ['https://gruntkit.com/.well-known/api-catalog', 200], ['https://gruntkit.com/api/search', 405], ['https://gruntkit.com/vendor/nothing/1.0.0/file', 404],
  ] as const) {
    const response = await get(address, site);
    assert.equal(response.status, status, address);
    assert.equal(response.headers.get('Strict-Transport-Security'), 'max-age=31536000', address);
  }
  for (const [address, status] of [
    ['http://gruntkit.com/', 301], ['http://www.gruntkit.com/', 301], ['https://www.gruntkit.com/', 301],
    ['http://localhost:8787/', 200], ['http://localhost:8787/pdf-compress/', 301], ['https://gruntkit.example.workers.dev/', 200], ['https://notgruntkit.com/', 200],
  ] as const) {
    const response = await get(address, site);
    assert.equal(response.status, status, address);
    assert.equal(response.headers.get('Strict-Transport-Security'), null, address);
  }
});

test('catalog.json, llms.txt and llms-full.txt are kept out of search results and pages are not; pages and the two llms files are declared UTF-8', async () => {
  const { env: site } = fakeSite();
  assert.deepEqual(MACHINE_FILES, ['/catalog.json', '/llms.txt', '/llms-full.txt', '/pages.json']);
  for (const method of ['GET', 'HEAD']) {
    const catalog = await get('https://gruntkit.com/catalog.json', site, { method });
    assert.equal(catalog.status, 200);
    assert.equal(catalog.headers.get('X-Robots-Tag'), 'noindex');
    assert.equal(catalog.headers.get('Content-Type'), 'application/json');
    // The short index and the line-per-tool list: both hidden from search results, both declared UTF-8.
    for (const path of ['/llms.txt', '/llms-full.txt']) {
      const llms = await get(`https://gruntkit.com${path}`, site, { method });
      assert.equal(llms.status, 200, path);
      assert.equal(llms.headers.get('X-Robots-Tag'), 'noindex', path);
      assert.equal(llms.headers.get('Content-Type'), 'text/plain; charset=utf-8', path);
      assert.equal(await llms.text(), method === 'GET' ? `file ${path}` : '', `agents still get ${path}`);
    }
  }
  for (const path of ['/', '/pdf-compress', '/agents', '/no-such-page']) {
    const page = await get(`https://gruntkit.com${path}`, site);
    assert.equal(page.headers.get('Content-Type'), 'text/html; charset=utf-8', path);
    assert.equal(page.headers.get('X-Robots-Tag'), null, path);
  }
  // Other files keep the type the assets gave them, and are not hidden from search engines.
  for (const [path, type] of [['/robots.txt', 'text/plain'], ['/sitemap.xml', 'application/xml'], ['/fonts/LICENSE-inter.txt', 'text/plain'], ['/assets/index-BkzYGkJP.js', 'text/javascript'], ['/pdfjs/cmaps/78-EUC-V.bcmap', null]] as const) {
    const response = await get(`https://gruntkit.com${path}`, site);
    assert.equal(response.headers.get('Content-Type'), type, path);
    assert.equal(response.headers.get('X-Robots-Tag'), null, path);
  }
  // A charset the assets do send is left as it is.
  const { env: declared } = fakeSite({ '/': 'text/html; charset=UTF-8', '/llms.txt': 'text/plain;charset=utf-8', '/llms-full.txt': 'text/plain; charset=UTF-8' });
  assert.equal((await get('https://gruntkit.com/', declared)).headers.get('Content-Type'), 'text/html; charset=UTF-8');
  assert.equal((await get('https://gruntkit.com/llms.txt', declared)).headers.get('Content-Type'), 'text/plain;charset=utf-8');
  assert.equal((await get('https://gruntkit.com/llms-full.txt', declared)).headers.get('Content-Type'), 'text/plain; charset=UTF-8');
});

test('answers under /api/ are kept out of search results: found, cached, refused or failed', async () => {
  const { env: searching } = fakeSearch(CHUNKS);
  const first = await call(post({ query: 'crop a photo to a square' }), searching);
  assert.equal(first.headers.get('X-Cache'), 'MISS');
  // A copy cached before this header existed has none of its own.
  for (const stored of store.values()) stored.headers.delete('X-Robots-Tag');
  const again = await call(post({ query: 'crop a photo to a square' }), searching);
  assert.equal(again.headers.get('X-Cache'), 'HIT');
  const answers = [first, again, await call(post({}), searching), await get('https://gruntkit.com/api/search', searching), await call(post({ query: 'anything' }), { ASSETS: searching.ASSETS })];
  assert.deepEqual(answers.map((response) => response.status), [200, 200, 400, 405, 503]);

  const hibp = fakeHibp(() => new Response(RANGE));
  try {
    answers.push(await call(range('5BAA6'), env), await call(range('nothex'), env));
    assert.deepEqual(answers.slice(-2).map((response) => response.status), [200, 400]);
  } finally {
    hibp.restore();
  }
  const upstream = fakeFrankfurter();
  try {
    answers.push(await call(rates(), env), await call(rates(), env), await call(rates('/1998-12-31'), env));
    assert.deepEqual(answers.slice(-3).map((response) => [response.status, response.headers.get('X-Cache')]), [[200, 'MISS'], [200, 'HIT'], [400, null]]);
  } finally {
    upstream.restore();
  }
  for (const response of answers) assert.equal(response.headers.get('X-Robots-Tag'), 'noindex', `${response.status} ${response.headers.get('Content-Type')}`);
});

// ----- /.well-known/api-catalog and the Link header -----

// Link relation types on IANA's registry that say what a target is to a program: RFC 9727
// (api-catalog), RFC 8631 (service-*, status), RFC 6573 (item) and POWDER (describedby).
const REGISTERED_RELATIONS = ['api-catalog', 'describedby', 'item', 'service-desc', 'service-doc', 'service-meta', 'status'];

test('/.well-known/api-catalog is an RFC 9727 set of links to what the site offers programs, and to no API it does not have', async () => {
  const { env: site, asked } = fakeSite();
  assert.equal(API_CATALOG_PATH, '/.well-known/api-catalog');
  const response = await get('https://gruntkit.com/.well-known/api-catalog', site);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Content-Type'), 'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"');
  assert.equal(response.headers.get('Link'), '</.well-known/api-catalog>; rel="api-catalog"');
  assert.equal(response.headers.get('X-Robots-Tag'), 'noindex');
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  const body = await response.json() as { linkset: Record<string, unknown>[] };
  assert.deepEqual(body, API_CATALOG);
  assert.deepEqual(Object.keys(body), ['linkset']);
  assert.equal(body.linkset.length, 1);
  const { anchor, ...rest } = body.linkset[0]!;
  const relations = rest as Record<string, { href: string; type: string; title: string }[]>;
  assert.equal(anchor, 'https://gruntkit.com/');
  assert.equal(SITE, 'https://gruntkit.com');
  assert.deepEqual(Object.keys(relations), ['service-desc', 'service-doc']);
  for (const relation of Object.keys(relations)) assert.ok(REGISTERED_RELATIONS.includes(relation), relation);
  assert.deepEqual(relations['service-desc']!.map((target) => [target.href, target.type]), [['https://gruntkit.com/catalog.json', 'application/json']]);
  assert.deepEqual(relations['service-doc']!.map((target) => [target.href, target.type]), [['https://gruntkit.com/llms.txt', 'text/plain'], ['https://gruntkit.com/llms-full.txt', 'text/plain'], ['https://gruntkit.com/agents', 'text/html']]);
  // llms.txt is now a short index and the line for each tool is in llms-full.txt: each title says which it is.
  const [index, full] = relations['service-doc']!;
  assert.match(index!.title, /short index/);
  assert.doesNotMatch(index!.title, /each tool|every tool/);
  assert.match(full!.title, /Every tool/);
  // Every target is a file the site serves, with the type the link gives; none is one of the /api/ routes.
  assert.deepEqual(asked, [], 'the catalog itself comes from the worker');
  for (const target of Object.values(relations).flat()) {
    assert.deepEqual(Object.keys(target), ['href', 'type', 'title']);
    assert.ok(!new URL(target.href).pathname.startsWith('/api/'), target.href);
    const served = await get(target.href, site);
    assert.equal(served.status, 200, target.href);
    assert.equal(served.headers.get('Content-Type')!.split(';')[0], target.type, target.href);
  }
  assert.deepEqual(asked, ['/catalog.json', '/llms.txt', '/llms-full.txt', '/agents']);

  // RFC 9727, section 2: a HEAD is answered with a Link header naming the catalog.
  const head = await get('https://gruntkit.com/.well-known/api-catalog', site, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.body, null);
  assert.equal(head.headers.get('Link'), '</.well-known/api-catalog>; rel="api-catalog"');
  assert.equal(head.headers.get('Content-Type'), response.headers.get('Content-Type'));
  const refused = await get('https://gruntkit.com/.well-known/api-catalog', site, { method: 'POST' });
  assert.equal(refused.status, 405);
  assert.equal(refused.headers.get('Allow'), 'GET, HEAD');
  // On a preview address it is the same document: the links are to the published site.
  assert.deepEqual(await (await get('http://localhost:8787/.well-known/api-catalog', site)).json(), API_CATALOG);
});

test('every page carries a short Link header to the API catalog, the tool catalogue and llms.txt; other files and the 404 page do not', async () => {
  const { env: site } = fakeSite();
  const expected = '</.well-known/api-catalog>; rel="api-catalog", </catalog.json>; rel="service-desc"; type="application/json", </llms.txt>; rel="service-doc"; type="text/plain", </llms.txt>; rel="describedby"';
  assert.equal(DISCOVERY_LINKS, expected);
  assert.ok(expected.length < 200, `${expected.length} bytes`);
  for (const path of ['/', '/pdf-compress', '/agents']) {
    assert.equal((await get(`https://gruntkit.com${path}`, site)).headers.get('Link'), expected, path);
    assert.equal((await get(`https://gruntkit.com${path}`, site, { method: 'HEAD' })).headers.get('Link'), expected, `HEAD ${path}`);
    assert.equal((await get(`https://gruntkit.com${path}`, site, { headers: { 'If-None-Match': `"${path}"` } })).headers.get('Link'), expected, `304 ${path}`);
  }
  // Each link has a registered relation type and a target the site serves, from any page.
  const links = [...expected.matchAll(/<([^>]+)>; rel="([^"]+)"(?:; type="([^"]+)")?(?:, |$)/g)].map(([, target, rel, type]) => ({ target: target!, rel: rel!, type }));
  assert.deepEqual(links.map((link) => link.rel), ['api-catalog', 'service-desc', 'service-doc', 'describedby']);
  // llms.txt is named twice: as the site's documentation for programs (RFC 8631), and as the llms.txt that covers
  // the page, in the form https://llmstxt.org gives for the header: `</docs/llms.txt>; rel="describedby"`.
  assert.ok(expected.endsWith(', </llms.txt>; rel="describedby"'));
  assert.deepEqual(links.filter((link) => link.target === '/llms.txt').map((link) => link.rel), ['service-doc', 'describedby']);
  for (const link of links) {
    assert.ok(REGISTERED_RELATIONS.includes(link.rel), link.rel);
    const served = await get(new URL(link.target, 'https://gruntkit.com/pdf-compress').href, site);
    assert.equal(served.status, 200, link.target);
    if (link.type) assert.equal(served.headers.get('Content-Type')!.split(';')[0], link.type, link.target);
  }
  // The header says the same as the catalog: one description for programs, and llms.txt as documentation.
  const [entry] = API_CATALOG.linkset;
  assert.equal(entry['service-desc'][0].href, new URL(links[1]!.target, SITE).href);
  assert.equal(entry['service-doc'][0].href, new URL(links[2]!.target, SITE).href);

  for (const path of ['/catalog.json', '/llms.txt', '/llms-full.txt', '/robots.txt', '/assets/index-BkzYGkJP.js', '/icon.svg', '/no-such-page']) {
    assert.equal((await get(`https://gruntkit.com${path}`, site)).headers.get('Link'), null, path);
  }
  // A Link header the assets send themselves is kept beside it.
  const preloading = { ASSETS: { fetch: async () => new Response('<h1>Home</h1>', { headers: { 'Content-Type': 'text/html', Link: '</fonts/inter.woff2>; rel="preload"; as="font"' } }) } };
  assert.equal((await get('https://gruntkit.com/', preloading)).headers.get('Link'), `</fonts/inter.woff2>; rel="preload"; as="font", ${expected}`);
});

// The page shown for a missing address is a file of the site (404.html), which the assets serve at /404 like
// any page: asked for by name it answered 200, a page that exists. It is no page of the site.
test('the not-found page asked for by its own name is answered as not found, in every spelling, and never as a page', async () => {
  assert.equal(NOT_FOUND_PAGE, '/404');
  const { env: site, asked } = fakeSite({ ...SITE_FILES, '/404': 'text/html' });
  for (const address of [
    'https://gruntkit.com/404', 'https://gruntkit.com/404.html', 'https://gruntkit.com/404/', 'https://gruntkit.com//404.html/', 'https://gruntkit.com/404?x=1',
    'http://gruntkit.com/404', 'https://www.gruntkit.com/404.html', 'http://localhost:8787/404', 'http://localhost:8787/404.html',
  ]) {
    asked.length = 0;
    const response = await get(address, site);
    assert.equal(response.status, 404, address);
    // Not moved to another address first, which would then answer 404: one answer.
    assert.equal(response.headers.get('Location'), null, address);
    assert.equal(await response.text(), 'file /404', address);
    assert.equal(response.headers.get('Content-Type'), 'text/html; charset=utf-8', address);
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff', address);
    // It is not a page of the site: it does not point programs at the catalogue, and is not kept.
    assert.equal(response.headers.get('Link'), null, address);
    assert.equal(response.headers.get('Cache-Control'), REVALIDATE, address);
    assert.deepEqual(asked, ['/404'], address);
  }
  // A browser that holds a copy asks "unless I have it"; the answer is still the page and a 404, never a 304 or a part.
  for (const headers of [{ 'If-None-Match': '"/404"' }, { Range: 'bytes=0-3' }, { 'If-None-Match': '"/404"', Range: 'bytes=0-3' }] as Record<string, string>[]) {
    const response = await get('https://gruntkit.com/404', site, { headers });
    assert.equal(response.status, 404, JSON.stringify(headers));
    assert.equal(await response.text(), 'file /404');
  }
  const head = await get('https://gruntkit.com/404.html', site, { method: 'HEAD' });
  assert.equal(head.status, 404);
  assert.equal(await head.text(), '');
  const posted = await get('https://gruntkit.com/404', site, { method: 'POST', body: 'x' });
  assert.equal(posted.status, 404);
  // Only on gruntkit.com over https does the answer promise https, as for any other address.
  assert.equal((await get('https://gruntkit.com/404', site)).headers.get('Strict-Transport-Security'), 'max-age=31536000');
  assert.equal((await get('http://localhost:8787/404', site)).headers.get('Strict-Transport-Security'), null);

  // Any other missing address is answered as before, by the assets: their 404 page, with status 404.
  const missing = await get('https://gruntkit.com/no-such-page', site);
  assert.equal(missing.status, 404);
  assert.equal(await missing.text(), '<h1>Not found</h1>');
  // Names that only look like it are ordinary addresses, and real pages still answer 200.
  for (const path of ['/4040', '/404s', '/a/404', '/404.htm']) {
    asked.length = 0;
    const response = await get(`https://gruntkit.com${path}`, site);
    assert.equal(response.status, 404, path);
    assert.deepEqual(asked, [path], path);
  }
  assert.equal((await get('https://gruntkit.com/pdf-compress', site)).status, 200);
  assert.equal((await get('https://gruntkit.com/', site)).status, 200);
  // Were the build ever to leave 404.html out, the assets' own answer is passed on as it is.
  const { env: bare } = fakeSite();
  assert.equal((await get('https://gruntkit.com/404', bare)).status, 404);
});

test('the module wrangler loads exports the handler and nothing else', async () => {
  // The Workers runtime takes every named export of its main module for a handler and will not start on a
  // string or a number, so the names this file reads from web/worker.js must not reach web/worker-entry.js.
  // @ts-expect-error The entry is plain JavaScript without type declarations.
  const entry = await import('../web/worker-entry.js');
  assert.deepEqual(Object.keys(entry), ['default']);
  assert.equal(typeof entry.default.fetch, 'function');
  const config = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
  assert.match(config, /"main":\s*"web\/worker-entry\.js"/);
});
