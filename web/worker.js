// Runs in front of the static site. It sends www to the root domain so the site
// has one address, serves the GPL engines that are separate files (the ffmpeg.wasm
// core and pandoc.wasm) from the MEDIA R2 bucket (they are over, or close to, the
// 25 MiB limit for static assets), answers /api/search, the site's search service
// (suggestions for a described job), with Cloudflare AI Search, and answers
// /api/pwned/<prefix> for the password checker's breach check from Have I Been
// Pwned. Everything else is served from assets.

// /vendor/<name>/<version>/<file>, stored in the bucket as <name>/<version>/<file>. Only the
// names, version forms and files listed here are served; scripts/upload-vendor.ts uploads them.
// pandoc.wasm is stored gzipped and served as application/gzip: the browser unpacks it with
// DecompressionStream, so its download progress counts the bytes that really travel.
export const VENDOR = {
  ffmpeg: { version: /^\d+\.\d+\.\d+$/, files: { 'ffmpeg-core.js': 'text/javascript; charset=utf-8', 'ffmpeg-core.wasm': 'application/wasm' } },
  pandoc: { version: /^\d+(?:\.\d+){1,3}$/, files: { 'pandoc.wasm.gz': 'application/gzip' } },
};
const VENDOR_PATH = /^\/vendor\/([a-z]+)\/([^/]+)\/([^/]+)$/;

/** The content type of an allowed vendor path, or undefined. */
export function vendorType(name, version, file) {
  const entry = Object.hasOwn(VENDOR, name) ? VENDOR[name] : undefined;
  if (!entry || !entry.version.test(version) || !Object.hasOwn(entry.files, file)) return undefined;
  return entry.files[file];
}

async function vendor(request, env, name, version, file, type) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  if (!env.MEDIA) return new Response('Not found', { status: 404 });
  const object = await env.MEDIA.get(`${name}/${version}/${file}`, { onlyIf: request.headers });
  if (!object) return new Response('Not found', { status: 404 });
  const headers = new Headers({
    'Content-Type': type,
    // The version is in the path, so a file never changes.
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
    ETag: object.httpEtag,
  });
  // A matching If-None-Match leaves the body out.
  if (!('body' in object)) return new Response(null, { status: 304, headers });
  headers.set('Content-Length', String(object.size));
  return new Response(request.method === 'HEAD' ? null : object.body, { headers });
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

export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.hostname === 'www.gruntkit.com') {
      url.hostname = 'gruntkit.com';
      return Response.redirect(url.toString(), 301);
    }
    // One address per page: /tool/ moves permanently to /tool (the static assets would answer 307).
    if (url.pathname.length > 1 && url.pathname.endsWith('/')) {
      url.pathname = url.pathname.replace(/\/+$/, '') || '/';
      return Response.redirect(url.toString(), 301);
    }
    if (url.pathname === '/api/search') return search(request, env, ctx);
    const range = PWNED_PATH.exec(url.pathname);
    if (range) return pwned(request, ctx, range[1]);
    const vendored = VENDOR_PATH.exec(url.pathname);
    const type = vendored && vendorType(vendored[1], vendored[2], vendored[3]);
    if (type) return vendor(request, env, vendored[1], vendored[2], vendored[3], type);
    return env.ASSETS.fetch(request);
  },
};
