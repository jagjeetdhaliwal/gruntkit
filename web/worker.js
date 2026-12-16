// Runs in front of the static site. It sends every other spelling of an address (http, www, a
// trailing slash, .html, /index, a doubled slash) to the page's one address in a single permanent
// redirect, serves vendor files (the ffmpeg.wasm core, pandoc.wasm, DuckDB-wasm, the
// world basemap, the translation models, DjVu.js, LibreDWG, the SoundFont, the fontTools wheel, the DB-IP tables,
// the AI image and audio models, and ONNX Runtime's WebGPU build) from the MEDIA R2 bucket (they are over the
// 25 MiB limit for static assets, downloaded rather than kept in the repository, or GPL code
// kept apart from the site's own), answers /api/search, the site's search service (suggestions for a
// described job), with Cloudflare AI Search, answers /api/pwned/<prefix> for the
// password checker's breach check from Have I Been Pwned, answers /api/rates
// with whole exchange-rate tables from Frankfurter, and answers /.well-known/api-catalog with the
// links a program follows to learn what the site offers it, passes /mcp to the hosted MCP server's own Worker, and answers /sw.js with a service worker that turns itself
// off when the variable OFFLINE is "off". Everything else is served from assets,
// with a cache lifetime that suits each kind of file and the headers the assets do not send themselves.

// ----- /vendor/<name>/<version>/<file> -----
// Stored in the bucket as <name>/<version>/<file>. Only the names, versions and files
// listed here are served; scripts/upload-vendor.ts puts them there.
export const VENDOR_FILES = {
  // ffmpeg.wasm core (GPL-2.0-or-later), loaded by the media tools.
  ffmpeg: { version: /^\d+\.\d+\.\d+$/, files: { 'ffmpeg-core.js': 'text/javascript; charset=utf-8', 'ffmpeg-core.wasm': 'application/wasm' } },
  // A low-zoom world basemap for the GPX viewer: a Protomaps build (OpenStreetMap data, ODbL),
  // versioned by its build date, read in pieces with HTTP range requests.
  protomaps: { version: /^\d{8}$/, files: { 'world-z6.pmtiles': 'application/vnd.pmtiles' } },
  // pandoc.wasm (GPL-2.0-or-later), loaded by the document converters. Stored gzipped and served as
  // application/gzip: the browser unpacks it with DecompressionStream, so its download progress
  // counts the bytes that really travel. pandoc versions have two to four parts (3.14, 3.9.0.2).
  pandoc: { version: /^\d+(?:\.\d+){1,3}$/, files: { 'pandoc.wasm.gz': 'application/gzip' } },
  // DjVu.js (GPL-2.0-or-later), loaded by djvu-to-pdf. Small, but kept out of the site's own
  // files and code because of its licence; the page checks its SHA-256 before running it.
  djvujs: { version: /^\d+\.\d+\.\d+$/, files: { 'djvu.js': 'text/javascript; charset=utf-8' } },
  // LibreDWG (GPL-3.0-or-later) as built by @mlightcad/libredwg-web, loaded by dwg-to-dxf: its glue and
  // its WebAssembly (gzipped), kept out of the site's own files and code because of its licence. The page
  // and the command line check both against src/engines/heavy/vendor.ts before running them.
  libredwg: { version: /^\d+\.\d+\.\d+$/, files: { 'libredwg-web.js': 'text/javascript; charset=utf-8', 'libredwg-web.wasm.gz': 'application/gzip' } },
  // The FluidR3Mono General MIDI SoundFont (MIT, 14 MB), loaded by midi-to-mp3.
  soundfont: { version: /^\d+\.\d+$/, files: { 'FluidR3Mono_GM.sf3': 'application/octet-stream' } },
  // The AI audio models (src/engines/audio-ai/models.ts), each set versioned by the commit of its source and
  // checked against its pinned SHA-256 by the page and the command line: Basic Pitch (Apache-2.0) for
  // audio-to-midi, Spleeter's 2-stem model (MIT) for vocal-remover, Kokoro-82M (Apache-2.0, 92 MB) and a
  // few of its voices for text-to-speech, and Misaki's pronunciation dictionaries (Apache-2.0), gzipped.
  'basic-pitch': { version: /^[0-9a-f]{7}$/, files: { 'nmp.onnx': 'application/octet-stream' } },
  spleeter: { version: /^[0-9a-f]{7}$/, files: { 'vocals.fp16.onnx': 'application/octet-stream', 'accompaniment.fp16.onnx': 'application/octet-stream' } },
  kokoro: {
    version: /^[0-9a-f]{7}$/,
    files: Object.fromEntries(['model_quantized.onnx', ...['af_heart', 'af_bella', 'am_michael', 'am_fenrir', 'bf_emma', 'bm_george'].map((voice) => `${voice}.bin`)].map((file) => [file, 'application/octet-stream'])),
  },
  misaki: { version: /^[0-9a-f]{7}$/, files: Object.fromEntries(['us_gold', 'us_silver', 'gb_gold', 'gb_silver'].map((name) => [`${name}.json.gz`, 'application/gzip'])) },
  // DuckDB-wasm (MIT), the exception-handling build used by the SQL and Parquet apps, gzipped
  // (34 MB unpacked); the browser unpacks it as it arrives.
  duckdb: { version: /^\d+\.\d+\.\d+$/, files: { 'duckdb-eh.wasm.gz': 'application/gzip', 'parquet.duckdb_extension.wasm': 'application/wasm' } },
  // The fontTools wheel (MIT) that otf-to-ttf unpacks into Pyodide; the page and the command line check
  // its SHA-256 (src/engines/design/fonttools.ts) before use.
  fonttools: { version: /^\d+\.\d+\.\d+$/, files: { 'fonttools-4.62.1-py3-none-any.whl': 'application/zip' } },
  // The DB-IP Lite tables (CC BY 4.0) for ip-geolocation-offline, in the compact forms scripts/fetch-dbip.ts
  // builds, versioned by DB-IP's monthly release. The city files are read in blocks with range requests.
  dbip: {
    version: /^\d{4}-\d{2}$/,
    files: { 'country.bin.gz': 'application/gzip', 'city-index.bin': 'application/octet-stream', 'city-ranges.bin': 'application/octet-stream', 'city-places.bin': 'application/octet-stream' },
  },
  // Firefox Translations models (MPL-2.0) for the offline translator, gzipped, one set per language
  // pair (src/engines/language/translate-models.ts lists them; test/worker.test.ts keeps the two in step).
  'translate-models': {
    version: /^\d+\.\d+\.\d+$/,
    files: Object.fromEntries([
      'model.enes.intgemm.alphas.bin.gz', 'lex.50.50.enes.s2t.bin.gz', 'vocab.esen.spm.gz',
      'model.esen.intgemm.alphas.bin.gz', 'lex.50.50.esen.s2t.bin.gz',
      'model.enfr.intgemm.alphas.bin.gz', 'lex.50.50.enfr.s2t.bin.gz', 'vocab.fren.spm.gz',
      'model.fren.intgemm.alphas.bin.gz', 'lex.50.50.fren.s2t.bin.gz',
      'model.ende.intgemm.alphas.bin.gz', 'lex.50.50.ende.s2t.bin.gz', 'vocab.deen.spm.gz',
      'model.deen.intgemm.alphas.bin.gz', 'lex.50.50.deen.s2t.bin.gz',
    ].map((file) => [file, 'application/gzip'])),
  },
  // The AI image tools' models (Apache-2.0 or MIT weights), each versioned by the first 8
  // characters of its pinned revision, and ONNX Runtime's WebGPU build (MIT), gzipped.
  // src/engines/vision-ai/models.ts lists them; test/worker.test.ts keeps the two in step.
  lama: { version: /^[0-9a-f]{8}$/, files: { 'inpainting_lama_2025jan.onnx': 'application/octet-stream' } },
  modnet: { version: /^[0-9a-f]{8}$/, files: { 'model.onnx': 'application/octet-stream' } },
  scunet: { version: /^[0-9a-f]{8}$/, files: { 'scunet_color_real_psnr.onnx': 'application/octet-stream', 'scunet_color_real_psnr.onnx.data': 'application/octet-stream' } },
  ddcolor: { version: /^[0-9a-f]{8}$/, files: { 'model.onnx': 'application/octet-stream' } },
  'depth-anything': { version: /^[0-9a-f]{8}$/, files: { 'model_quantized.onnx': 'application/octet-stream' } },
  florence2: {
    version: /^[0-9a-f]{8}$/,
    files: {
      'vision_encoder_q4.onnx': 'application/octet-stream', 'embed_tokens_quantized.onnx': 'application/octet-stream',
      'encoder_model_q4.onnx': 'application/octet-stream', 'decoder_model_merged_q4.onnx': 'application/octet-stream',
      'vocab.json.gz': 'application/gzip',
    },
  },
  onnxruntime: { version: /^\d+\.\d+\.\d+$/, files: { 'ort-wasm-simd-threaded.asyncify.wasm.gz': 'application/gzip' } },
};
const VENDOR = /^\/vendor\/([a-z0-9-]+)\/([0-9A-Za-z.-]+)\/([0-9A-Za-z._-]+)$/;

/** The vendor file a path names, or undefined when the allow-list does not have it. */
export function vendorFile(pathname) {
  const match = VENDOR.exec(pathname);
  if (!match) return undefined;
  const [, name, version, file] = match;
  const entry = Object.hasOwn(VENDOR_FILES, name) ? VENDOR_FILES[name] : undefined;
  if (!entry || !entry.version.test(version) || !Object.hasOwn(entry.files, file)) return undefined;
  return { key: `${name}/${version}/${file}`, type: entry.files[file] };
}

async function vendor(request, env, { key, type }) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  if (!env.MEDIA) return new Response('Not found', { status: 404 });
  const ranged = request.headers.has('Range');
  let object;
  try {
    object = await env.MEDIA.get(key, { onlyIf: request.headers, ...(ranged ? { range: request.headers } : {}) });
  } catch {
    // R2 refuses a range it cannot satisfy.
    return new Response('Range not satisfiable', { status: 416, headers: { 'Content-Range': 'bytes */*' } });
  }
  if (!object) return new Response('Not found', { status: 404 });
  const headers = new Headers({
    'Content-Type': type,
    // The version is in the path, so a file never changes.
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
    'Accept-Ranges': 'bytes',
    ETag: object.httpEtag,
  });
  // A matching If-None-Match leaves the body out.
  if (!('body' in object)) return new Response(null, { status: 304, headers });
  const body = request.method === 'HEAD' ? null : object.body;
  if (ranged && object.range) {
    const { offset, length, suffix } = object.range;
    const start = suffix !== undefined ? Math.max(0, object.size - suffix) : offset ?? 0;
    const end = suffix !== undefined ? object.size - 1 : Math.min(object.size, start + (length ?? object.size - start)) - 1;
    headers.set('Content-Range', `bytes ${start}-${end}/${object.size}`);
    headers.set('Content-Length', String(end - start + 1));
    return new Response(body, { status: 206, headers });
  }
  headers.set('Content-Length', String(object.size));
  return new Response(body, { headers });
}

// ----- /api/search -----
// The browser sends { query } (the visitor's words, never files). The AI_SEARCH
// binding is an AI Search instance that crawls this site from its sitemap, so each
// result is a page, and a tool's page address is its id (gruntkit.com/<id>).
// The answer is a list of tool ids; the page has the names and descriptions.

export const MAX_QUERY = 300;
// Distinct pages per answer. Section pages (/images, /security...) come back too and
// the browser drops them, so this leaves room for five tools after that.
export const MAX_RESULTS = 8;
export const RATE_LIMIT = 20; // requests per window, per IP address
export const RATE_WINDOW = 60_000; // ms
const CACHE_SECONDS = 86_400;
const TOOL_ID = /^[a-z0-9][a-z0-9-]{0,80}$/;

// A fixed window per address and route. It lives in this isolate's memory, so it
// is a cheap first line against loops and scripts, not an exact global limit.
function limiter(limit) {
  const windows = new Map();
  return (ip, now) => {
    const start = now - (now % RATE_WINDOW);
    const seen = windows.get(ip);
    if (!seen || seen.start !== start) {
      if (windows.size > 10_000) for (const [key, value] of windows) if (value.start !== start) windows.delete(key);
      windows.set(ip, { start, count: 1 });
      return 0;
    }
    seen.count += 1;
    return seen.count > limit ? Math.ceil((start + RATE_WINDOW - now) / 1000) : 0;
  };
}
const limited = limiter(RATE_LIMIT);

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers },
});

/** Lower case, single spaces: queries that differ only in that share a cache entry. */
export const normalise = (query) => query.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * The tool id of a search result: the path of the page it came from. Results
 * from other pages (home, sections, Your data) give an id the browser does not
 * know, and the browser drops those.
 */
export function toolIdOf(chunk) {
  const key = chunk?.item?.key;
  if (typeof key !== 'string') return undefined;
  let path;
  try {
    path = new URL(/^[a-z]+:\/\//i.test(key) ? key : `https://${key.replace(/^\/+/, 'gruntkit.com/')}`).pathname;
  } catch {
    return undefined;
  }
  const id = path.replace(/^\/+|\/+$/g, '').replace(/\.html$/, '');
  return TOOL_ID.test(id) ? id : undefined;
}

async function search(request, env, ctx) {
  if (request.method !== 'POST') return json({ error: 'Use POST with a JSON body: {"query": "..."}' }, 405, { Allow: 'POST' });
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'The body must be JSON: {"query": "..."}' }, 400);
  }
  const raw = body && typeof body === 'object' ? body.query : undefined;
  if (typeof raw !== 'string' || raw.trim() === '') return json({ error: 'Send a non-empty "query" string.' }, 400);
  if (raw.length > MAX_QUERY) return json({ error: `The query is longer than ${MAX_QUERY} characters.` }, 400);
  if (!env.AI_SEARCH) return json({ error: 'AI search is not set up on this site yet.' }, 503);

  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  const wait = limited(ip, Date.now());
  if (wait) return json({ error: `Too many searches. Try again in ${wait} seconds.` }, 429, { 'Retry-After': String(wait) });

  const query = normalise(raw);
  const key = new Request(`https://gruntkit.com/api/search?q=${encodeURIComponent(query)}`);
  const cache = globalThis.caches?.default;
  const hit = await cache?.match(key);
  if (hit) {
    const cached = new Response(hit.body, hit);
    cached.headers.set('X-Cache', 'HIT');
    cached.headers.set('Cache-Control', 'no-store');
    return cached;
  }

  let answer;
  try {
    answer = await env.AI_SEARCH.search({ query, ai_search_options: { retrieval: { max_num_results: 10 } } });
  } catch {
    return json({ error: 'AI search failed. Try again later.' }, 502);
  }
  const results = [];
  for (const chunk of answer?.chunks ?? []) {
    const id = toolIdOf(chunk);
    if (id && results.length < MAX_RESULTS && !results.some((result) => result.id === id)) results.push({ id, score: typeof chunk.score === 'number' ? Math.round(chunk.score * 1000) / 1000 : null });
  }
  const response = json({ query, results }, 200, { 'X-Cache': 'MISS' });
  if (cache) {
    const stored = response.clone();
    stored.headers.set('Cache-Control', `public, max-age=${CACHE_SECONDS}`);
    const put = cache.put(key, stored);
    if (ctx?.waitUntil) ctx.waitUntil(put);
    else await put;
  }
  return response;
}

// ----- /api/pwned/<prefix> -----
// The password checker's breach check. The browser hashes the password with SHA-1
// and sends only the first 5 hex characters; this asks Have I Been Pwned's Pwned
// Passwords for every suffix under that prefix, padded with fake count-0 lines so the
// answer's size says nothing, and the browser looks for its own suffix in the answer.
// Neither the password nor its full hash ever reaches this worker.
// https://haveibeenpwned.com/API/v3#PwnedPasswords

export const PWNED_RATE_LIMIT = 30; // requests per window, per IP address
export const PWNED_USER_AGENT = 'Gruntkit password checker (+https://gruntkit.com)';
const PWNED_PATH = /^\/api\/pwned\/([^/]*)$/;
const PREFIX = /^[0-9a-f]{5}$/i;
// Lines of SUFFIX:COUNT: anything else is not passed on as this site's text.
const RANGE_LINE = /^[0-9A-F]{35}:\d{1,12}$/;
const isRange = (body) => body.length > 0 && body.length < 200_000 && body.trimEnd().split('\n').every((line) => RANGE_LINE.test(line.replace(/\r$/, '')));
const pwnedLimited = limiter(PWNED_RATE_LIMIT);

const text = (body, headers = {}) => new Response(body, {
  headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers },
});

async function pwned(request, ctx, rawPrefix) {
  if (request.method !== 'GET') return json({ error: 'Use GET /api/pwned/<first 5 hex characters of the SHA-1>' }, 405, { Allow: 'GET' });
  if (!PREFIX.test(rawPrefix)) return json({ error: 'Send the first 5 hex characters (0-9, A-F) of the password’s SHA-1, and nothing else.' }, 400);
  const prefix = rawPrefix.toUpperCase();

  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  const wait = pwnedLimited(ip, Date.now());
  if (wait) return json({ error: `Too many breach checks. Try again in ${wait} seconds.` }, 429, { 'Retry-After': String(wait) });

  const key = new Request(`https://gruntkit.com/api/pwned/${prefix}`);
  const cache = globalThis.caches?.default;
  const hit = await cache?.match(key);
  if (hit) return text(await hit.text(), { 'X-Cache': 'HIT' });

  let body;
  try {
    const upstream = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, { headers: { 'Add-Padding': 'true', 'User-Agent': PWNED_USER_AGENT } });
    if (!upstream.ok) return json({ error: `Have I Been Pwned answered ${upstream.status}. Try again later.` }, 502);
    body = await upstream.text();
  } catch {
    return json({ error: 'Have I Been Pwned could not be reached. Try again later.' }, 502);
  }
  if (!isRange(body)) return json({ error: 'Have I Been Pwned sent an answer that is not a list of hashes. Try again later.' }, 502);
  if (cache) {
    const put = cache.put(key, text(body, { 'Cache-Control': `public, max-age=${CACHE_SECONDS}` }));
    if (ctx?.waitUntil) ctx.waitUntil(put);
    else await put;
  }
  return text(body, { 'X-Cache': 'MISS' });
}

// ----- /api/rates -----
// Whole exchange-rate tables from Frankfurter (https://frankfurter.dev; reference rates
// from central banks, free, no key, caching encouraged), for the currency tools. A request
// names at most a date, or a base currency from a fixed list and a range from a fixed list,
// never an amount or anything else a visitor typed. Only national currencies are passed on
// (Frankfurter's crypto and metal quotes are dropped). Every answer is one compact JSON
// table (see src/engines/money/currency.ts, which reads it):
//   /api/rates                       latest: { source, url, base: "EUR", date, rates: { USD: 1.17, ... }, dates?, names }
//   /api/rates/<YYYY-MM-DD>          the same for a past day (Frankfurter carries rates over weekends and holidays)
//   /api/rates/series/<BASE>/<RANGE> { source, url, base, from, to, group, dates: [...], rates: { USD: [..., null, ...] }, names }

export const FRANKFURTER = 'https://api.frankfurter.dev/v2';
export const RATES_USER_AGENT = 'Gruntkit currency tools (+https://gruntkit.com)';
export const RATES_RATE_LIMIT = 60; // upstream requests per window, per IP address (cached answers are not counted)
export const FIRST_RATES_DATE = '1999-01-04';
/** Base currencies a series can be asked for; any other pair is crossed from these in the browser. */
export const SERIES_BASES = ['EUR', 'USD', 'GBP', 'JPY', 'INR', 'CAD', 'AUD', 'CHF', 'CNY', 'MXN', 'PHP', 'NZD', 'SGD', 'HKD', 'ZAR', 'BRL', 'SEK', 'KRW'];
/** Ranges a series can be asked for: how far back from today, and the step between points. */
export const SERIES_RANGES = {
  '1m': { months: 1, group: 'day' },
  '3m': { months: 3, group: 'day' },
  '1y': { months: 12, group: 'week' },
  '5y': { months: 60, group: 'month' },
  '10y': { months: 120, group: 'month' },
};
const RATES_SECONDS = { latest: 3 * 3600, series: 6 * 3600, date: 30 * 86_400, currencies: 86_400 };
const RATES_PATH = /^\/api\/rates(?:\/(\d{4}-\d{2}-\d{2})|\/series\/([A-Za-z]{3})\/([0-9a-z]{2,3}))?$/;
const CODE = /^[A-Z]{3}$/;
const ratesLimited = limiter(RATES_RATE_LIMIT);

const utcDay = (date) => date.toISOString().slice(0, 10);
function monthsBefore(day, months) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() - months);
  return utcDay(date);
}
const validDay = (day) => !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) && utcDay(new Date(`${day}T00:00:00Z`)) === day;

async function upstream(path) {
  const response = await fetch(`${FRANKFURTER}${path}`, { headers: { Accept: 'application/json', 'User-Agent': RATES_USER_AGENT } });
  if (!response.ok) throw new Error(`Frankfurter answered ${response.status}`);
  return response.json();
}

/** National currencies (Frankfurter's type "currency") and their names, cached for a day. */
async function currencies(cache, ctx) {
  const key = new Request('https://gruntkit.com/api/rates/_currencies');
  const hit = await cache?.match(key);
  if (hit) return hit.json();
  const list = await upstream('/currencies');
  if (!Array.isArray(list)) throw new Error('Frankfurter sent a currency list that is not a list');
  const names = {};
  for (const item of list) if (item && item.type === 'currency' && CODE.test(item.iso_code) && typeof item.name === 'string') names[item.iso_code] = item.name.slice(0, 80);
  if (Object.keys(names).length < 20) throw new Error('Frankfurter sent too few currencies');
  if (cache) store(cache, ctx, key, JSON.stringify(names), RATES_SECONDS.currencies);
  return names;
}

function store(cache, ctx, key, body, seconds) {
  const put = cache.put(key, new Response(body, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `public, max-age=${seconds}` } }));
  if (ctx?.waitUntil) ctx.waitUntil(put);
  return put;
}

/** Frankfurter's rows ({ date, base, quote, rate }) for national currencies only, checked. */
function rows(answer, names, base) {
  if (!Array.isArray(answer)) throw new Error('Frankfurter sent rates that are not a list');
  return answer.filter((row) => row && row.base === base && Object.hasOwn(names, row.quote) && typeof row.rate === 'number' && Number.isFinite(row.rate) && row.rate > 0 && typeof row.date === 'string' && validDay(row.date));
}

/** One day's table: the newest date, each rate, and the dates of rates older than that (carried over). */
export function dayTable(answer, names, base = 'EUR') {
  const list = rows(answer, names, base);
  if (list.length === 0) return undefined;
  const date = list.reduce((max, row) => (row.date > max ? row.date : max), list[0].date);
  const rates = { [base]: 1 };
  const dates = {};
  for (const row of list) {
    rates[row.quote] = row.rate;
    if (row.date !== date) dates[row.quote] = row.date;
  }
  const codes = Object.keys(rates).sort();
  return {
    source: 'Frankfurter', url: 'https://frankfurter.dev', base, date,
    rates: Object.fromEntries(codes.map((code) => [code, rates[code]])),
    ...(Object.keys(dates).length ? { dates } : {}),
    names: Object.fromEntries(codes.filter((code) => names[code]).map((code) => [code, names[code]])),
  };
}

/** A run of tables as columns: the dates, then each currency's rate on each (null where it has none). */
export function seriesTable(answer, names, base, from, to, group) {
  const list = rows(answer, names, base);
  if (list.length === 0) return undefined;
  const dates = [...new Set(list.map((row) => row.date))].sort();
  const index = new Map(dates.map((date, i) => [date, i]));
  const rates = { [base]: dates.map(() => 1) };
  for (const row of list) (rates[row.quote] ??= dates.map(() => null))[index.get(row.date)] = row.rate;
  const codes = Object.keys(rates).sort();
  return {
    source: 'Frankfurter', url: 'https://frankfurter.dev', base, from, to, group, dates,
    rates: Object.fromEntries(codes.map((code) => [code, rates[code]])),
    names: Object.fromEntries(codes.filter((code) => names[code]).map((code) => [code, names[code]])),
  };
}

async function rates(request, ctx, day, rawBase, range) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'Use GET /api/rates, /api/rates/<YYYY-MM-DD> or /api/rates/series/<BASE>/<RANGE>' }, 405, { Allow: 'GET, HEAD' });
  const today = utcDay(new Date());
  let kind = 'latest';
  let path = '/rates?base=EUR';
  let key = 'https://gruntkit.com/api/rates';
  let build;
  if (day) {
    if (!validDay(day) || day < FIRST_RATES_DATE || day > today) return json({ error: `Ask for a date from ${FIRST_RATES_DATE} to today, as YYYY-MM-DD.` }, 400);
    kind = 'date';
    path = `/rates?base=EUR&date=${day}`;
    key = `https://gruntkit.com/api/rates/${day}`;
  } else if (rawBase) {
    const base = rawBase.toUpperCase();
    if (!SERIES_BASES.includes(base)) return json({ error: `A series is kept for these base currencies: ${SERIES_BASES.join(', ')}.` }, 400);
    const spec = Object.hasOwn(SERIES_RANGES, range) ? SERIES_RANGES[range] : undefined;
    if (!spec) return json({ error: `Ask for one of these ranges: ${Object.keys(SERIES_RANGES).join(', ')}.` }, 400);
    kind = 'series';
    const from = monthsBefore(today, spec.months);
    path = `/rates?base=${base}&from=${from}&to=${today}${spec.group === 'day' ? '' : `&group=${spec.group}`}`;
    key = `https://gruntkit.com/api/rates/series/${base}/${range}`;
    build = (answer, names) => seriesTable(answer, names, base, from, today, spec.group);
  }
  build ??= (answer, names) => dayTable(answer, names, 'EUR');
  const browserSeconds = kind === 'date' ? 86_400 : 3600;
  const reply = (body, cacheState) => new Response(request.method === 'HEAD' ? null : body, {
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `public, max-age=${browserSeconds}`, 'X-Content-Type-Options': 'nosniff', 'X-Cache': cacheState },
  });

  const cache = globalThis.caches?.default;
  const cacheKey = new Request(key);
  const hit = await cache?.match(cacheKey);
  if (hit) return reply(await hit.text(), 'HIT');

  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  const wait = ratesLimited(ip, Date.now());
  if (wait) return json({ error: `Too many rate requests. Try again in ${wait} seconds.` }, 429, { 'Retry-After': String(wait) });

  let table;
  try {
    const names = await currencies(cache, ctx);
    table = build(await upstream(path), names);
  } catch {
    return json({ error: 'Frankfurter could not be reached or sent something unexpected. Try again later.' }, 502);
  }
  if (!table) return json({ error: day ? `Frankfurter has no rates for ${day}.` : 'Frankfurter sent no rates.' }, 404);
  const body = JSON.stringify(table);
  if (cache) {
    const put = store(cache, ctx, cacheKey, body, RATES_SECONDS[kind]);
    if (!ctx?.waitUntil) await put;
  }
  return reply(body, 'MISS');
}

// ----- One address per page -----
// Each page has one address: https://gruntkit.com/<page>, with no www, trailing slash, .html,
// /index or doubled slash. A request for any other spelling is sent there in one permanent
// redirect with its query string, so a search engine counts one page and nobody takes two hops.
// (Left alone, the static assets answer .html, /index and a doubled slash with a temporary 307,
// and plain http is answered with the page itself.)
// Only gruntkit.com and www.gruntkit.com are moved to https and to the root domain. A request on
// any other host (localhost, a *.workers.dev preview, the tests) keeps its scheme, host and port
// and gets the path rules alone.
export const SITE = 'https://gruntkit.com';
const SITE_HOST = 'gruntkit.com';
const PRODUCTION_HOSTS = [SITE_HOST, `www.${SITE_HOST}`];
// A page asked for by its file name: /pdf-compress.html. Pages are the files in the root folder, so
// the rule stops there: a file in a folder (/assets/..., /pdfjs/..., /vendor/...) keeps its name.
const PAGE_FILE = /^\/([^/]+?)(?:\.html)+$/;

/** The one address of the page or file a URL names. It equals url.href when the URL is already that address. */
export function canonicalUrl(url) {
  const target = new URL(url);
  if (PRODUCTION_HOSTS.includes(target.hostname)) {
    target.protocol = 'https:';
    target.hostname = SITE_HOST;
    // Cloudflare also listens on a few other ports (8080, 8443...); the one address has none.
    target.port = '';
  }
  let path = target.pathname.replace(/\/{2,}/g, '/');
  if (path.length > 1) path = path.replace(/\/$/, '');
  path = path.replace(PAGE_FILE, '/$1');
  target.pathname = path === '/index' ? '/' : path;
  return target.href;
}

// A GET or HEAD moves with a 301. Any other method (a POST to /api/search) moves with a 308, which
// has the client send the same method and body to the new address; after a 301 most switch to GET.
const moved = (location, method) => new Response(null, { status: method === 'GET' || method === 'HEAD' ? 301 : 308, headers: { Location: location } });

// A browser that has been to https://gruntkit.com once goes straight to https for the next year,
// without asking over http first. Sent only with https answers from the root domain (browsers ignore
// it over http). It does not cover subdomains and does not ask for a place on browsers' preload lists.
const HSTS = 'max-age=31536000';

// ----- /.well-known/api-catalog -----
// Where a program looks first to learn what a site offers it (RFC 9727): a set of links in the
// Linkset JSON format (RFC 9264). Gruntkit's tools run on the visitor's or the agent's own machine
// (in the page, from the command line, or over MCP), or over MCP at /mcp, which is a protocol endpoint rather
// than an HTTP API with a description of its own, so no API for running them is listed. What the site publishes for programs is the tool catalogue, which is its
// machine-readable description (service-desc, RFC 8631), and three documents about using the tools
// (service-doc): llms.txt (a short index), llms-full.txt (a line for every tool) and the "For
// agents" page. The /api/ routes above serve this site's own pages and are not offered here.
export const API_CATALOG_PATH = '/.well-known/api-catalog';
export const API_CATALOG = {
  linkset: [{
    anchor: `${SITE}/`,
    'service-desc': [{ href: `${SITE}/catalog.json`, type: 'application/json', title: 'Every tool, with a JSON Schema for its input' }],
    'service-doc': [
      { href: `${SITE}/llms.txt`, type: 'text/plain', title: 'A short index: how to run the tools over MCP or the command line, and links to each section of the site' },
      { href: `${SITE}/llms-full.txt`, type: 'text/plain', title: 'Every tool on one line: its id, its page and what it does' },
      { href: `${SITE}/agents`, type: 'text/html', title: 'For agents: connecting over MCP and the command line' },
    ],
  }],
};
const API_CATALOG_BODY = `${JSON.stringify(API_CATALOG, null, 2)}\n`;
// The profile says that this set of links is an API catalog (RFC 9727, section 4.2).
const API_CATALOG_TYPE = 'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"';

function apiCatalog(request) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  return new Response(request.method === 'HEAD' ? null : API_CATALOG_BODY, {
    headers: {
      'Content-Type': API_CATALOG_TYPE,
      // RFC 9727 has a HEAD request answered with this link; a GET carries it too.
      Link: `<${API_CATALOG_PATH}>; rel="api-catalog"`,
      'Cache-Control': 'public, max-age=3600',
      'X-Robots-Tag': 'noindex',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

// ----- /sw.js: the service worker, and the switch that turns it off -----
// The site's service worker (web/src/offline-sw.ts, built into /sw.js) keeps the pages a visitor has used for offline
// use. A service worker outlives the deploy that installed it, so it can be turned off without a new build: with the
// variable OFFLINE set to "off" (wrangler.jsonc "vars", or the dashboard), /sw.js is answered with SERVICE_WORKER_OFF
// below. Browsers fetch /sw.js themselves on every visit (the page registers it with updateViaCache "none"), find it
// changed and install it at once: it deletes every copy the worker kept and answers nothing, so every request goes to
// the network as if there were no worker. Pages keep registering /sw.js, and get the same script again, which changes
// nothing. Setting OFFLINE back (or removing it) serves the built worker again.
// Rolling back to a build from before the worker needs no switch: its pages lack the marker the worker looks for
// (<meta name="gruntkit-offline">), and a worker that reads such a page from the network deletes its copies and unregisters.
export const SERVICE_WORKER_PATH = '/sw.js';
export const SERVICE_WORKER_OFF = `// Gruntkit's service worker, turned off: it deletes the copies kept for offline use and answers no request.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(caches.keys()
  .then((names) => Promise.all(names.filter((name) => name.startsWith('gruntkit-offline-')).map((name) => caches.delete(name))))
  .then(() => self.clients.claim())));
`;

function serviceWorkerOff(request) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  return new Response(request.method === 'HEAD' ? null : SERVICE_WORKER_OFF, {
    headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' },
  });
}

// ----- Static files -----
// Whatever is not one of the routes above comes from the static assets, which answer every file
// alike: "Cache-Control: public, max-age=0, must-revalidate" (ask again on every visit), a
// Content-Type with no charset, and nothing else. The rest is added here.
//
// How long a browser may keep a file without asking again:
//   - a year, without ever asking, where the address changes whenever the content does: /assets/
//     (Vite puts a hash of the content in every name there) and the libraries copied from an npm
//     package into a folder named by the package's version (/pyodide/<version>/,
//     /typescript-lib/<version>/, /bergamot/<version>/);
//   - 30 days for the fonts, whose names stay the same;
//   - a day for the icons, the share picture, the web manifest and the data pdf.js reads (character
//     maps, standard fonts, colour profiles), which keep their names too;
//   - not at all for /sw.js ("no-cache"), nor (the assets' own header, left as it is) for pages, robots.txt, sitemaps, llms.txt,
//     llms-full.txt, catalog.json and anything not named above. /pdfjs/wasm/ is left out on
//     purpose: its files are code that has to match the pdf.js in /assets/, and they keep their
//     names when pdf.js is upgraded, so a copy kept for a day could be run by a newer pdf.js than
//     it was built for.
// Only an answer that carries the file (200, 206 or 304) gets a lifetime: a 404 for a file that a
// new deploy has removed must not be kept for a year.
const KEEP_FOR_A_YEAR = 'public, max-age=31536000, immutable';
const KEEP_FOR_30_DAYS = 'public, max-age=2592000';
const KEEP_FOR_A_DAY = 'public, max-age=86400';
const VERSIONED_LIBRARY = /^\/(?:pyodide|typescript-lib|bergamot)\/\d+(?:\.\d+)+\/./;
const PDFJS_DATA = /^\/pdfjs\/(?:cmaps|iccs|standard_fonts)\/./;
const ICON_OR_MANIFEST = /^\/[^/]+\.(?:png|ico|svg|webmanifest)$/;

/** The Cache-Control for a static file's path, or undefined to leave the assets' own (ask every time). */
export function cacheControl(pathname) {
  // Checked on every visit, so a new build's service worker is found at once (browsers also cap this at a day).
  if (pathname === SERVICE_WORKER_PATH) return 'no-cache';
  if (pathname.startsWith('/assets/') || VERSIONED_LIBRARY.test(pathname)) return KEEP_FOR_A_YEAR;
  if (pathname.startsWith('/fonts/')) return KEEP_FOR_30_DAYS;
  if (PDFJS_DATA.test(pathname) || ICON_OR_MANIFEST.test(pathname)) return KEEP_FOR_A_DAY;
  return undefined;
}

// Files written for programs, not for a page of search results. Agents fetch them as before; search
// engines are asked not to list them.
// pages.json is the build's record of what each page says and when that last changed (scripts/page-dates.ts).
export const MACHINE_FILES = ['/catalog.json', '/llms.txt', '/llms-full.txt', '/pages.json'];
// The two of them that are text: UTF-8 with characters outside ASCII, like the pages.
const LLMS_FILES = ['/llms.txt', '/llms-full.txt'];
// Sent with every page, so a program finds these without reading the HTML (RFC 8288): the API
// catalog (RFC 9727), then the site's machine-readable description and its documentation (RFC 8631).
// The last says the same file is the llms.txt that covers the page, in the words of https://llmstxt.org
// (read 15 December 2026): 'rel="describedby" points to the llms.txt file that covers it', given as an
// HTTP Link header or a <link> element (web/index.html has the element), and written there as
// `</docs/llms.txt>; rel="describedby"`. An llms.txt covers every page under its folder; ours is at the root.
export const DISCOVERY_LINKS = `<${API_CATALOG_PATH}>; rel="api-catalog", </catalog.json>; rel="service-desc"; type="application/json", </llms.txt>; rel="service-doc"; type="text/plain", </llms.txt>; rel="describedby"`;
// Statuses whose answer never has a body.
const BODILESS = [204, 205, 304];
// A request's headers without the ones that ask for "the file, unless I have it" or for a part of it.
function unconditional(headers) {
  const copy = new Headers(headers);
  for (const name of ['If-None-Match', 'If-Modified-Since', 'If-Match', 'If-Unmodified-Since', 'If-Range', 'Range']) copy.delete(name);
  return copy;
}

// The page shown for an address the site does not have is a file of the site like any other
// (404.html), so asked for by its own name the assets served it as a page that exists: /404 answered
// 200. It is not a page of the site, so its name gets what every other missing address gets: the
// page, with status 404. That holds for every spelling of the name (/404.html, /404/, on www or over
// http): none is first moved to another address that would then answer 404.
export const NOT_FOUND_PAGE = '/404';

async function staticFile(request, env, url) {
  const missing = url.pathname === NOT_FOUND_PAGE;
  // The not-found page is asked for without the conditions a browser sends for a copy it holds
  // (If-None-Match, If-Modified-Since) or a Range, so the assets answer with the whole page and not
  // with a 304 or a 206, which cannot say "not found".
  const asked = missing ? new Request(url, { method: request.method === 'HEAD' ? 'HEAD' : 'GET', headers: unconditional(request.headers) }) : request;
  const found = await env.ASSETS.fetch(asked);
  // A copy, because the headers of the assets' own answer cannot be changed. An answer that must
  // not have a body (a 304 above all) is copied without one, or making the copy would fail.
  const response = missing && found.status === 200
    ? new Response(found.body, { status: 404, headers: found.headers })
    : new Response(BODILESS.includes(found.status) ? null : found.body, found);
  const { headers } = response;
  // No guessing a file's type from its bytes, and other sites are told the origin they were reached
  // from, not the page. Nothing here restricts what a page may load or run: the tools need that.
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  const type = headers.get('Content-Type') ?? '';
  const kind = type.split(';')[0].trim().toLowerCase();
  const page = kind === 'text/html';
  // Pages, llms.txt and llms-full.txt are UTF-8 with characters outside ASCII, which a browser left
  // to guess can show as the wrong letters.
  if ((page || (kind === 'text/plain' && LLMS_FILES.includes(url.pathname))) && !/;\s*charset\s*=/i.test(type)) headers.set('Content-Type', `${kind}; charset=utf-8`);
  const keep = [200, 206, 304].includes(found.status) ? cacheControl(url.pathname) : undefined;
  if (keep) headers.set('Cache-Control', keep);
  if (MACHINE_FILES.includes(url.pathname)) headers.set('X-Robots-Tag', 'noindex');
  // (Not the not-found page: it is no page of the site, whatever status the assets gave its file.)
  if (page && !missing && (found.status === 200 || found.status === 304)) headers.append('Link', DISCOVERY_LINKS);
  return response;
}

// The /api/ routes answer this site's own pages, so search engines are asked not to list the answers.
async function unlisted(answer) {
  const response = await answer;
  response.headers.set('X-Robots-Tag', 'noindex');
  return response;
}

// ----- /mcp: the hosted MCP server -----
// Answered by a Worker of its own, gruntkit-mcp (src/mcp-worker.ts, wrangler.mcp.jsonc), reached through the service
// binding MCP: the tool registry it loads is megabytes of code, and kept out of this Worker it never slows the
// website's own requests, nor shares their CPU time. That Worker asks this one's /api/ routes for exchange rates and
// the breach check through its own binding back, SITE. Without the binding (a deploy of this Worker alone), /mcp
// answers 503.
export const MCP_PATH = '/mcp';

async function mcp(request, env) {
  // A response from another Worker has headers that cannot be changed; the fetch handler adds HSTS to every answer.
  if (env.MCP) {
    const answer = await env.MCP.fetch(request);
    return new Response(answer.body, answer);
  }
  return new Response(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'The MCP server is unavailable right now' }, id: null }), {
    status: 503,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', 'X-Robots-Tag': 'noindex' },
  });
}

function route(request, env, ctx, url) {
  if (url.pathname === API_CATALOG_PATH) return apiCatalog(request);
  if (url.pathname === MCP_PATH) return mcp(request, env);
  if (url.pathname === SERVICE_WORKER_PATH && env.OFFLINE === 'off') return serviceWorkerOff(request);
  if (url.pathname === '/api/search') return unlisted(search(request, env, ctx));
  const range = PWNED_PATH.exec(url.pathname);
  if (range) return unlisted(pwned(request, ctx, range[1]));
  const table = RATES_PATH.exec(url.pathname);
  if (table) return unlisted(rates(request, ctx, table[1], table[2], table[3]));
  if (url.pathname.startsWith('/vendor/')) {
    const file = vendorFile(url.pathname);
    return file ? vendor(request, env, file) : new Response('Not found', { status: 404 });
  }
  return staticFile(request, env, url);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const canonical = canonicalUrl(url);
    // Every spelling of the not-found page's own name is answered as a missing page, not moved first.
    const named404 = new URL(canonical).pathname === NOT_FOUND_PAGE;
    const response = named404 ? await staticFile(request, env, new URL(NOT_FOUND_PAGE, url))
      : canonical === url.href ? await route(request, env, ctx, url) : moved(canonical, request.method);
    if (url.protocol === 'https:' && url.hostname === SITE_HOST) response.headers.set('Strict-Transport-Security', HSTS);
    return response;
  },
};
