// Runs in front of the static site. It sends www to the root domain so the site
// has one address, serves the ffmpeg.wasm core from the MEDIA R2 bucket (the .wasm
// is over the 25 MiB limit for static assets), and answers /api/search, the
// site's search service (suggestions for a described job), with Cloudflare AI
// Search. Everything else is served from assets.

// /vendor/ffmpeg/<version>/<file>, stored in the bucket as ffmpeg/<version>/<file>.
const VENDOR = /^\/vendor\/ffmpeg\/(\d+\.\d+\.\d+)\/(ffmpeg-core\.(?:js|wasm))$/;
const TYPES = { js: 'text/javascript; charset=utf-8', wasm: 'application/wasm' };

async function vendor(request, env, version, file) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  if (!env.MEDIA) return new Response('Not found', { status: 404 });
  const object = await env.MEDIA.get(`ffmpeg/${version}/${file}`, { onlyIf: request.headers });
  if (!object) return new Response('Not found', { status: 404 });
  const headers = new Headers({
    'Content-Type': TYPES[file.slice(file.lastIndexOf('.') + 1)],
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

// A fixed window per address. It lives in this isolate's memory, so it is a
// cheap first line against loops and scripts, not an exact global limit.
const windows = new Map();

function limited(ip, now) {
  const start = now - (now % RATE_WINDOW);
  const seen = windows.get(ip);
  if (!seen || seen.start !== start) {
    if (windows.size > 10_000) for (const [key, value] of windows) if (value.start !== start) windows.delete(key);
    windows.set(ip, { start, count: 1 });
    return 0;
  }
  seen.count += 1;
  return seen.count > RATE_LIMIT ? Math.ceil((start + RATE_WINDOW - now) / 1000) : 0;
}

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

export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.hostname === 'www.gruntkit.com') {
      url.hostname = 'gruntkit.com';
      return Response.redirect(url.toString(), 301);
    }
    if (url.pathname === '/api/search') return search(request, env, ctx);
    const media = VENDOR.exec(url.pathname);
    if (media) return vendor(request, env, media[1], media[2]);
    return env.ASSETS.fetch(request);
  },
};
