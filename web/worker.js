// Runs in front of the static site. It sends www to the root domain so the site
// has one address, and serves the ffmpeg.wasm core from the MEDIA R2 bucket
// (the .wasm is over the 25 MiB limit for static assets); everything else is
// served from assets.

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

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname === 'www.gruntkit.com') {
      url.hostname = 'gruntkit.com';
      return Response.redirect(url.toString(), 301);
    }
    const media = VENDOR.exec(url.pathname);
    if (media) return vendor(request, env, media[1], media[2]);
    return env.ASSETS.fetch(request);
  },
};
