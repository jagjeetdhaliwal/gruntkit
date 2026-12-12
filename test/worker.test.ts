// web/worker.js, run in Node with a fake environment: /api/search (validation, rate
// limit, cache, missing binding), /api/pwned with a fake fetch in place of Have I Been
// Pwned, and the ffmpeg route it must keep serving.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
// @ts-expect-error The worker is plain JavaScript without type declarations.
import { MODEL_FILES, MODELS_VERSION } from '../src/engines/language/translate-models.ts';
import { MODELS as AI_MODELS, storedFiles, type AiModel } from '../src/engines/vision-ai/models.ts';
import { LIBREDWG_FILES, SOUNDFONT_FILE, vendorPath } from '../src/engines/heavy/vendor.ts';
import { AUDIO_MODEL_SETS } from '../src/engines/audio-ai/models.ts';
import { FONTTOOLS_VERSION, FONTTOOLS_WHEEL } from '../src/engines/design/fonttools.ts';
import { DBIP_FILES, DBIP_VERSION } from '../src/engines/developer/dbip.ts';
import worker, { MAX_QUERY, MAX_RESULTS, PWNED_RATE_LIMIT, PWNED_USER_AGENT, RATE_LIMIT, toolIdOf, VENDOR_FILES } from '../web/worker.js';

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
