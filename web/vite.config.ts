// Vite settings for the website. Two additions to the defaults. First, the
// ffmpeg.wasm core (about 32 MB, GPL-2.0-or-later) is not part of the build.
// In production web/worker.js serves it from an R2 bucket at
// /vendor/ffmpeg/<version>/; under `vite dev` and `vite preview` (and so the
// Playwright tests) the same paths are served from node_modules here.
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { DJVUJS_FILE, DJVUJS_VERSION } from '../src/engines/djvu/version.ts';
import { AUDIO_MODEL_SETS } from '../src/engines/audio-ai/models.ts';
import { LIBREDWG_FILES, SOUNDFONT_FILE, type VendorFile } from '../src/engines/heavy/vendor.ts';
import { FONTTOOLS_VERSION, FONTTOOLS_WHEEL } from '../src/engines/design/fonttools.ts';
import { DBIP_FILES, DBIP_VERSION } from '../src/engines/developer/dbip.ts';
import { gzipSync } from 'node:zlib';
import { MODEL_FILES, MODELS_VERSION } from '../src/engines/language/translate-models.ts';
import { MODELS, storedFiles, type AiModel } from '../src/engines/vision-ai/models.ts';
import { PANDOC_VERSION, PANDOC_WASM_FILE } from '../src/engines/pandoc/version.ts';
import { PARQUET_FILE } from './src/apps/duckdb-parquet.ts';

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

// The GPX viewer's basemap (about 45 MB, not in the repository) is served the same way from
// vendor-build/protomaps/<version>/ when it has been built there (see scripts/upload-vendor.ts),
// with range requests as R2 answers them; otherwise it is a 404 and the viewer draws the track
// on a plain background.
function basemapVendor(): Plugin {
  const serve = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const match = /^\/vendor\/protomaps\/(\d{8})\/(world-z6\.pmtiles)(?:\?.*)?$/.exec(req.url ?? '');
    if (!match) return next();
    const path = fileURLToPath(new URL(`../vendor-build/protomaps/${match[1]}/${match[2]}`, import.meta.url));
    if (!existsSync(path)) { res.statusCode = 404; res.end('Not found'); return; }
    const size = statSync(path).size;
    res.setHeader('Content-Type', 'application/vnd.pmtiles');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'no-cache');
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    let start = 0, end = size - 1;
    if (range) {
      if (range[1] === '') start = Math.max(0, size - Number(range[2]));
      else { start = Number(range[1]); if (range[2] !== '') end = Math.min(end, Number(range[2])); }
      if (start > end) { res.statusCode = 416; res.setHeader('Content-Range', `bytes */${size}`); res.end(); return; }
      res.statusCode = 206;
      res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
    }
    res.setHeader('Content-Length', String(end - start + 1));
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(path, { start, end }).pipe(res);
  };
  return {
    name: 'gruntkit-basemap-vendor',
    configureServer: (server) => { server.middlewares.use(serve); },
    configurePreviewServer: (server) => { server.middlewares.use(serve); },
  };
}

// pandoc.wasm (gzipped, about 16 MB, GPL-2.0-or-later) is served the same way from
// vendor-build/pandoc/<version>/ when scripts/fetch-pandoc.ts has put it there; otherwise it is a
// 404 and the document converters say pandoc could not be loaded.
function pandocVendor(): Plugin {
  const serve = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const match = /^\/vendor\/pandoc\/([^/]+)\/([^/?]+)(?:\?.*)?$/.exec(req.url ?? '');
    if (!match) return next();
    const path = fileURLToPath(new URL(`../vendor-build/pandoc/${PANDOC_VERSION}/${PANDOC_WASM_FILE}`, import.meta.url));
    if (match[1] !== PANDOC_VERSION || match[2] !== PANDOC_WASM_FILE || !existsSync(path)) { res.statusCode = 404; res.end('Not found'); return; }
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Length', String(statSync(path).size));
    res.setHeader('Cache-Control', 'no-cache');
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(path).pipe(res);
  };
  return {
    name: 'gruntkit-pandoc-vendor',
    configureServer: (server) => { server.middlewares.use(serve); },
    configurePreviewServer: (server) => { server.middlewares.use(serve); },
  };
}

// DjVu.js (GPL-2.0-or-later) likewise, from vendor-build/djvujs/<version>/ when
// scripts/fetch-djvu.ts has put it there; otherwise djvu-to-pdf says it could not be loaded.
function djvuVendor(): Plugin {
  const serve = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const match = /^\/vendor\/djvujs\/([^/]+)\/([^/?]+)(?:\?.*)?$/.exec(req.url ?? '');
    if (!match) return next();
    const path = fileURLToPath(new URL(`../vendor-build/djvujs/${DJVUJS_VERSION}/${DJVUJS_FILE}`, import.meta.url));
    if (match[1] !== DJVUJS_VERSION || match[2] !== DJVUJS_FILE || !existsSync(path)) { res.statusCode = 404; res.end('Not found'); return; }
    res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
    res.setHeader('Content-Length', String(statSync(path).size));
    res.setHeader('Cache-Control', 'no-cache');
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(path).pipe(res);
  };
  return {
    name: 'gruntkit-djvu-vendor',
    configureServer: (server) => { server.middlewares.use(serve); },
    configurePreviewServer: (server) => { server.middlewares.use(serve); },
  };
}

// The offline translator's models (gzipped, about 90 MB for six pairs) are served the same way from
// vendor-build/translate-models/<version>/ when scripts/fetch-translation-models.ts has put them
// there; otherwise they are a 404 and the translator says the model could not be downloaded.
function translateModelsVendor(): Plugin {
  const serve = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const match = /^\/vendor\/translate-models\/([^/]+)\/([^/?]+)(?:\?.*)?$/.exec(req.url ?? '');
    if (!match) return next();
    const path = fileURLToPath(new URL(`../vendor-build/translate-models/${MODELS_VERSION}/${match[2]}`, import.meta.url));
    if (match[1] !== MODELS_VERSION || !MODEL_FILES.includes(match[2]!) || !existsSync(path)) { res.statusCode = 404; res.end('Not found'); return; }
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Length', String(statSync(path).size));
    res.setHeader('Cache-Control', 'no-cache');
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(path).pipe(res);
  };
  return {
    name: 'gruntkit-translate-models-vendor',
    configureServer: (server) => { server.middlewares.use(serve); },
    configurePreviewServer: (server) => { server.middlewares.use(serve); },
  };
}

// The AI image tools' models and ONNX Runtime's WebGPU build (src/engines/vision-ai/models.ts) are
// served the same way from vendor-build/<name>/<version>/ when scripts/fetch-ai-models.ts has put
// them there; otherwise they are a 404 and the tools say the model could not be downloaded.
function aiModelsVendor(): Plugin[] {
  return (Object.values(MODELS) as AiModel[]).map((model) =>
    pinnedSetVendor(model.name, model.version, Object.fromEntries(storedFiles(model).map((file) => [file, file.endsWith('.gz') ? 'application/gzip' : 'application/octet-stream']))));
}

// LibreDWG (GPL-3.0-or-later) and the FluidR3Mono SoundFont likewise, from vendor-build/<set>/<version>/
// when scripts/fetch-libredwg.ts and scripts/fetch-soundfont.ts have put them there; otherwise they are a
// 404 and dwg-to-dxf or midi-to-mp3 says it could not be downloaded.
// The AI audio models too (scripts/fetch-audio-models.ts).
const PINNED: VendorFile[] = [...Object.values(LIBREDWG_FILES), SOUNDFONT_FILE, ...AUDIO_MODEL_SETS.flatMap((set) => set.files)];
function pinnedVendor(): Plugin {
  const serve = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const path = (req.url ?? '').replace(/\?.*$/, '');
    const file = PINNED.find((f) => path === `/vendor/${f.set}/${f.version}/${f.served}`);
    if (!file) return next();
    const local = fileURLToPath(new URL(`../vendor-build/${file.set}/${file.version}/${file.served}`, import.meta.url));
    if (!existsSync(local)) { res.statusCode = 404; res.end('Not found'); return; }
    res.setHeader('Content-Type', file.served.endsWith('.gz') ? 'application/gzip' : file.served.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'application/octet-stream');
    res.setHeader('Content-Length', String(statSync(local).size));
    res.setHeader('Cache-Control', 'no-cache');
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(local).pipe(res);
  };
  return {
    name: 'gruntkit-pinned-vendor',
    configureServer: (server) => { server.middlewares.use(serve); },
    configurePreviewServer: (server) => { server.middlewares.use(serve); },
  };
}

// onnxruntime-web's bundles name their WebAssembly with new URL(..., import.meta.url), which would
// make Vite copy it into the build: the WebGPU one is over the 25 MiB static-file limit. Gruntkit
// hands the runtime its WebAssembly itself (web/src/vision-ai.ts), so the reference is blanked.
function onnxWasmUrls(): Plugin {
  return {
    name: 'gruntkit-onnx-wasm-urls',
    transform(code, id) {
      if (!/[\\/]onnxruntime-web[\\/]dist[\\/]ort\.(wasm|webgpu)\.bundle\.min\.mjs$/.test(id)) return null;
      return { code: code.replace(/new URL\("ort-wasm-simd-threaded(?:\.asyncify)?\.wasm",import\.meta\.url\)/g, 'new URL("data:application/wasm,")'), map: null };
    },
  };
}

// The fontTools wheel (MIT) for otf-to-ttf, and the DB-IP Lite tables for ip-geolocation-offline, are
// served the same way from vendor-build/<set>/<version>/ when scripts/fetch-fonttools.ts and
// scripts/fetch-dbip.ts have put them there; otherwise they are a 404 and the tool says so. Range
// requests are answered, as R2 does, since the IP tables are read in pieces.
function pinnedSetVendor(set: string, version: string, files: Record<string, string>): Plugin {
  const serve = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const match = new RegExp(`^/vendor/${set}/([^/]+)/([^/?]+)(?:\\?.*)?$`).exec(req.url ?? '');
    if (!match) return next();
    const path = fileURLToPath(new URL(`../vendor-build/${set}/${version}/${match[2]}`, import.meta.url));
    if (match[1] !== version || !Object.hasOwn(files, match[2]!) || !existsSync(path)) { res.statusCode = 404; res.end('Not found'); return; }
    const size = statSync(path).size;
    res.setHeader('Content-Type', files[match[2]!]!);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'no-cache');
    const range = /^bytes=(\d+)-(\d*)$/.exec(String(req.headers.range ?? ''));
    if (range) {
      const start = Number(range[1]);
      const end = Math.min(size - 1, range[2] ? Number(range[2]) : size - 1);
      if (start > end) { res.statusCode = 416; res.setHeader('Content-Range', `bytes */${size}`); res.end(); return; }
      res.statusCode = 206;
      res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
      res.setHeader('Content-Length', String(end - start + 1));
      if (req.method === 'HEAD') { res.end(); return; }
      createReadStream(path, { start, end }).pipe(res);
      return;
    }
    res.setHeader('Content-Length', String(size));
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(path).pipe(res);
  };
  return {
    name: `gruntkit-${set}-vendor`,
    configureServer: (server) => { server.middlewares.use(serve); },
    configurePreviewServer: (server) => { server.middlewares.use(serve); },
  };
}

// DuckDB-wasm's exception-handling build (34 MB, MIT) is served from R2 in production as
// /vendor/duckdb/<version>/duckdb-eh.wasm.gz; here it is gzipped from node_modules on first request.
// Its Parquet extension comes from vendor-build/duckdb/<version>/ (node scripts/fetch-duckdb-parquet.ts).
const duckdbPkg = new URL('../node_modules/@duckdb/duckdb-wasm/', import.meta.url);
const duckdbVersion: string = JSON.parse(readFileSync(new URL('package.json', duckdbPkg), 'utf8')).version;
function duckdbVendor(): Plugin {
  let packed: Buffer | undefined;
  const serve = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const match = /^\/vendor\/duckdb\/([^/]+)\/([^/?]+)(?:\?.*)?$/.exec(req.url ?? '');
    if (!match) return next();
    const parquet = new URL(`../vendor-build/duckdb/${duckdbVersion}/${PARQUET_FILE}`, import.meta.url);
    if (match[1] === duckdbVersion && match[2] === PARQUET_FILE && existsSync(parquet)) {
      // Cached like the production route, so DuckDB's LOAD finds the copy the page fetched first.
      const bytes = readFileSync(parquet);
      res.setHeader('Content-Type', 'application/wasm');
      res.setHeader('Content-Length', String(bytes.length));
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.end(req.method === 'HEAD' ? undefined : bytes);
      return;
    }
    if (match[1] !== duckdbVersion || match[2] !== 'duckdb-eh.wasm.gz') { res.statusCode = 404; res.end('Not found'); return; }
    packed ??= gzipSync(readFileSync(new URL('dist/duckdb-eh.wasm', duckdbPkg)), { level: 1 });
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Length', String(packed.length));
    res.setHeader('Cache-Control', 'no-cache');
    res.end(req.method === 'HEAD' ? undefined : packed);
  };
  return {
    name: 'gruntkit-duckdb-vendor',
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
  plugins: [ffmpegVendor(), basemapVendor(), pandocVendor(), djvuVendor(), translateModelsVendor(), duckdbVendor(), pinnedVendor(), pinnedSetVendor('fonttools', FONTTOOLS_VERSION, { [FONTTOOLS_WHEEL.name]: 'application/zip' }),
    pinnedSetVendor('dbip', DBIP_VERSION, Object.fromEntries(DBIP_FILES.map(({ name }) => [name, name.endsWith('.gz') ? 'application/gzip' : 'application/octet-stream']))), ...aiModelsVendor(), wawoff2Export(), onnxWasmUrls()],
  worker: { format: 'es', plugins: () => [onnxWasmUrls()] },
  // Vite's own record of what it built: each source file's chunk under its hashed name, and the chunks that one
  // imports. scripts/prerender.ts reads it to name, in each page, the files that page's script will ask for, and
  // then removes it, so it is not served.
  build: { manifest: true },
  define: { __FFMPEG_CORE_VERSION__: JSON.stringify(version), __DUCKDB_VERSION__: JSON.stringify(duckdbVersion) },
});
