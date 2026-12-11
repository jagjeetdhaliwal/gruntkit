// Vite settings for the website. Two additions to the defaults. First, the
// GPL engines that are separate files are not part of the build: the ffmpeg.wasm
// core (about 32 MB) and pandoc.wasm (about 16 MB gzipped). In production
// web/worker.js serves them from an R2 bucket at /vendor/<name>/<version>/; under
// `vite dev` and `vite preview` (and so the Playwright tests) the same paths are
// served here, ffmpeg from node_modules and pandoc from vendor/ (put there by
// scripts/fetch-pandoc.ts; without it the document converters say pandoc is missing).
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { PANDOC_VERSION, PANDOC_WASM_FILE } from '../src/engines/pandoc/version.ts';

const core = new URL('../node_modules/@ffmpeg/core/', import.meta.url);
const version: string = JSON.parse(readFileSync(new URL('package.json', core), 'utf8')).version;

interface Vendored { version: string; files: Record<string, { type: string; path: URL }> }
const VENDOR: Record<string, Vendored> = {
  ffmpeg: {
    version,
    files: {
      'ffmpeg-core.js': { type: 'text/javascript; charset=utf-8', path: new URL('dist/esm/ffmpeg-core.js', core) },
      'ffmpeg-core.wasm': { type: 'application/wasm', path: new URL('dist/esm/ffmpeg-core.wasm', core) },
    },
  },
  pandoc: {
    version: PANDOC_VERSION,
    files: { [PANDOC_WASM_FILE]: { type: 'application/gzip', path: new URL(`../vendor/pandoc/${PANDOC_VERSION}/${PANDOC_WASM_FILE}`, import.meta.url) } },
  },
};

function vendorFiles(): Plugin {
  const serve = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const match = /^\/vendor\/([a-z]+)\/([^/]+)\/([^/?]+)(?:\?.*)?$/.exec(req.url ?? '');
    if (!match) return next();
    const entry = VENDOR[match[1]!];
    const file = entry?.version === match[2] ? entry.files[match[3]!] : undefined;
    const path = file && fileURLToPath(file.path);
    if (!file || !path || !existsSync(path)) { res.statusCode = 404; res.end('Not found'); return; }
    res.setHeader('Content-Type', file.type);
    res.setHeader('Content-Length', String(statSync(path).size));
    res.setHeader('Cache-Control', 'no-cache');
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(path).pipe(res);
  };
  return {
    name: 'gruntkit-vendor-files',
    configureServer: (server) => { server.middlewares.use(serve); },
    configurePreviewServer: (server) => { server.middlewares.use(serve); },
  };
}

// Second, wawoff2's two Emscripten bindings (WOFF2 decoder and encoder, WebAssembly inlined as
// base64) export their module only when they run under Node. In the browser build, export it
// too, so src/engines/files/woff2.ts can wait for it to start. They are loaded on demand, as
// chunks of their own.
function wawoff2Export(): Plugin {
  return {
    name: 'gruntkit-wawoff2-export',
    transform(code, id) {
      if (!/[\\/]wawoff2[\\/]build[\\/](de)?compress_binding\.js$/.test(id)) return null;
      // Their require("fs") and require("path") run only under Node; leave them out of the bundle.
      const browser = code.replace(/require\("(fs|path)"\)/g, 'null');
      return { code: `${browser}\n;module.exports = Module;\n`, map: null };
    },
  };
}

export default defineConfig({
  plugins: [vendorFiles(), wawoff2Export()],
  define: { __FFMPEG_CORE_VERSION__: JSON.stringify(version) },
});
