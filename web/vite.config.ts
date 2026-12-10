// Vite settings for the website. The only addition to the defaults: the
// ffmpeg.wasm core (about 32 MB, GPL-2.0-or-later) is not part of the build.
// In production web/worker.js serves it from an R2 bucket at
// /vendor/ffmpeg/<version>/; under `vite dev` and `vite preview` (and so the
// Playwright tests) the same paths are served from node_modules here.
import { createReadStream, readFileSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const core = new URL('../node_modules/@ffmpeg/core/', import.meta.url);
const version: string = JSON.parse(readFileSync(new URL('package.json', core), 'utf8')).version;
const FILES: Record<string, string> = { 'ffmpeg-core.js': 'text/javascript; charset=utf-8', 'ffmpeg-core.wasm': 'application/wasm' };

function ffmpegVendor(): Plugin {
  const serve = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const match = /^\/vendor\/ffmpeg\/([^/]+)\/([^/?]+)(?:\?.*)?$/.exec(req.url ?? '');
    if (!match) return next();
    const type = FILES[match[2]!];
    if (match[1] !== version || !type) { res.statusCode = 404; res.end('Not found'); return; }
    const path = fileURLToPath(new URL(`dist/esm/${match[2]}`, core));
    res.setHeader('Content-Type', type);
    res.setHeader('Content-Length', String(statSync(path).size));
    res.setHeader('Cache-Control', 'no-cache');
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(path).pipe(res);
  };
  return {
    name: 'gruntkit-ffmpeg-vendor',
    configureServer: (server) => { server.middlewares.use(serve); },
    configurePreviewServer: (server) => { server.middlewares.use(serve); },
  };
}

export default defineConfig({
  plugins: [ffmpegVendor()],
  define: { __FFMPEG_CORE_VERSION__: JSON.stringify(version) },
});
