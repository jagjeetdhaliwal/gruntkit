// Uploads large vendor files to the R2 bucket that web/worker.js serves
// /vendor/<name>/<version>/<file> from (each is over the 25 MiB static-asset limit, or
// read in pieces with range requests). The worker only serves what its VENDOR_FILES
// allow-list names; keep the two in step.
//
//   npx wrangler r2 bucket create gruntkit-media     (once)
//   node scripts/upload-vendor.ts ffmpeg             (each time @ffmpeg/core changes)
//   node scripts/upload-vendor.ts protomaps          (each time the basemap is rebuilt; see below)
//   node scripts/upload-vendor.ts pandoc             (each time PANDOC_VERSION changes, after node scripts/fetch-pandoc.ts)
//   node scripts/upload-vendor.ts djvujs             (each time DJVUJS_VERSION changes, after node scripts/fetch-djvu.ts)
//   node scripts/upload-vendor.ts duckdb             (each time @duckdb/duckdb-wasm changes)
//   node scripts/upload-vendor.ts translate-models   (each time the model list changes, after node scripts/fetch-translation-models.ts)
//   node scripts/upload-vendor.ts ai-models          (each time a model in src/engines/vision-ai/models.ts changes, after node scripts/fetch-ai-models.ts)
//   node scripts/upload-vendor.ts libredwg           (each time LIBREDWG_VERSION changes, after node scripts/fetch-libredwg.ts)
//   node scripts/upload-vendor.ts soundfont          (each time SOUNDFONT_VERSION changes, after node scripts/fetch-soundfont.ts)
//   node scripts/upload-vendor.ts fonttools          (each time FONTTOOLS_VERSION changes, after node scripts/fetch-fonttools.ts)
//   node scripts/upload-vendor.ts dbip               (each month DBIP_VERSION moves, after node scripts/fetch-dbip.ts)
//   node scripts/upload-vendor.ts basic-pitch        (and spleeter, kokoro, misaki: the AI audio models, after node scripts/fetch-audio-models.ts)
//   node scripts/upload-vendor.ts <name> --dry-run   (print the commands only)
//
// ffmpeg: the ffmpeg.wasm core from node_modules/@ffmpeg/core.
// protomaps: the GPX viewer's world basemap, a low-zoom extract of a Protomaps daily build
// (OpenStreetMap data, ODbL), made with the pmtiles CLI (https://github.com/protomaps/go-pmtiles):
//   pmtiles extract https://build.protomaps.com/<YYYYMMDD>.pmtiles vendor-build/protomaps/<YYYYMMDD>/world-z6.pmtiles --maxzoom=6
// The newest folder under vendor-build/protomaps/ is uploaded; its name must match
// BASEMAP_VERSION in web/src/apps/gpx-viewer.ts.
// pandoc: the official pandoc.wasm (GPL-2.0-or-later), gzipped, from vendor-build/pandoc/<PANDOC_VERSION>/,
// where scripts/fetch-pandoc.ts downloads, checks and compresses it.
// djvujs: DjVu.js (GPL-2.0-or-later) as released, from vendor-build/djvujs/<DJVUJS_VERSION>/, where
// scripts/fetch-djvu.ts downloads and checks it.
// duckdb: DuckDB-wasm's exception-handling build (MIT) from node_modules/@duckdb/duckdb-wasm, gzipped
// into vendor-build/duckdb/<version>/ first (34 MB unpacked, about 8 MB gzipped).
// With it, its parquet extension (3 MB), fetched by node scripts/fetch-duckdb-parquet.ts.
// translate-models: the Firefox Translations models (MPL-2.0), gzipped, from
// vendor-build/translate-models/<version>/, where scripts/fetch-translation-models.ts puts them.
// ai-models: the AI image tools' models (LaMa, MODNet, SCUNet, DDColor, Depth Anything V2 Small,
// Florence-2 base) and ONNX Runtime's WebGPU build, from vendor-build/<name>/<version>/, where
// scripts/fetch-ai-models.ts downloads and checks them. One model alone: ai-models:<name>.
// fonttools: the fontTools wheel (MIT) from Pyodide's package index, from vendor-build/fonttools/<version>/,
// where scripts/fetch-fonttools.ts downloads and checks it.
// dbip: the DB-IP Lite tables (CC BY 4.0) in compact form, from vendor-build/dbip/<version>/, where
// scripts/fetch-dbip.ts builds them from DB-IP's CSV files and checks them against their pinned hashes.
//
// It runs `npx wrangler r2 object put` for each file, with its content type and a
// year-long immutable cache header (the version is in the path).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DJVUJS_FILE, DJVUJS_VERSION } from '../src/engines/djvu/version.ts';
import { AUDIO_MODEL_SETS } from '../src/engines/audio-ai/models.ts';
import { LIBREDWG_FILES, SOUNDFONT_FILE, type VendorFile } from '../src/engines/heavy/vendor.ts';
import { constants, gzipSync } from 'node:zlib';
import { PARQUET_FILE } from '../web/src/apps/duckdb-parquet.ts';
import { MODEL_FILES, MODELS_VERSION } from '../src/engines/language/translate-models.ts';
import { PANDOC_VERSION, PANDOC_WASM_FILE } from '../src/engines/pandoc/version.ts';
import { MODELS as AI_MODELS, storedFiles, type AiModel } from '../src/engines/vision-ai/models.ts';
import { FONTTOOLS_VERSION, FONTTOOLS_WHEEL } from '../src/engines/design/fonttools.ts';
import { DBIP_FILES, DBIP_VERSION } from '../src/engines/developer/dbip.ts';

const BUCKET = 'gruntkit-media';
interface Upload { key: string; path: string; type: string }

function ffmpeg(): Upload[] {
  const core = new URL('../node_modules/@ffmpeg/core/', import.meta.url);
  const { version } = JSON.parse(readFileSync(new URL('package.json', core), 'utf8')) as { version: string };
  return [
    { name: 'ffmpeg-core.js', type: 'text/javascript; charset=utf-8' },
    { name: 'ffmpeg-core.wasm', type: 'application/wasm' },
  ].map(({ name, type }) => ({ key: `ffmpeg/${version}/${name}`, path: fileURLToPath(new URL(`dist/esm/${name}`, core)), type }));
}

function protomaps(): Upload[] {
  const root = fileURLToPath(new URL('../vendor-build/protomaps/', import.meta.url));
  const versions = existsSync(root) ? readdirSync(root).filter((name) => /^\d{8}$/.test(name)).sort() : [];
  const version = versions.at(-1);
  if (!version) throw new Error(`No basemap build in ${root}; make one with the pmtiles command at the top of this script`);
  const path = `${root}${version}/world-z6.pmtiles`;
  if (!existsSync(path)) throw new Error(`${path} is missing`);
  return [{ key: `protomaps/${version}/world-z6.pmtiles`, path, type: 'application/vnd.pmtiles' }];
}

function pandoc(): Upload[] {
  const path = fileURLToPath(new URL(`../vendor-build/pandoc/${PANDOC_VERSION}/${PANDOC_WASM_FILE}`, import.meta.url));
  if (!existsSync(path)) throw new Error(`${path} is missing; run node scripts/fetch-pandoc.ts first`);
  return [{ key: `pandoc/${PANDOC_VERSION}/${PANDOC_WASM_FILE}`, path, type: 'application/gzip' }];
}

function djvujs(): Upload[] {
  const path = fileURLToPath(new URL(`../vendor-build/djvujs/${DJVUJS_VERSION}/${DJVUJS_FILE}`, import.meta.url));
  if (!existsSync(path)) throw new Error(`${path} is missing; run node scripts/fetch-djvu.ts first`);
  return [{ key: `djvujs/${DJVUJS_VERSION}/${DJVUJS_FILE}`, path, type: 'text/javascript; charset=utf-8' }];
}

function duckdb(): Upload[] {
  const pkg = new URL('../node_modules/@duckdb/duckdb-wasm/', import.meta.url);
  const { version } = JSON.parse(readFileSync(new URL('package.json', pkg), 'utf8')) as { version: string };
  const dir = fileURLToPath(new URL(`../vendor-build/duckdb/${version}/`, import.meta.url));
  const path = `${dir}duckdb-eh.wasm.gz`;
  if (!existsSync(path)) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path, gzipSync(readFileSync(new URL('dist/duckdb-eh.wasm', pkg)), { level: constants.Z_BEST_COMPRESSION }));
  }
  const parquet = `${dir}${PARQUET_FILE}`;
  if (!existsSync(parquet)) throw new Error(`${parquet} is missing; run node scripts/fetch-duckdb-parquet.ts first`);
  return [
    { key: `duckdb/${version}/duckdb-eh.wasm.gz`, path, type: 'application/gzip' },
    { key: `duckdb/${version}/${PARQUET_FILE}`, path: parquet, type: 'application/wasm' },
  ];
}

function translateModels(): Upload[] {
  const dir = fileURLToPath(new URL(`../vendor-build/translate-models/${MODELS_VERSION}/`, import.meta.url));
  return MODEL_FILES.map((file) => {
    const path = `${dir}${file}`;
    if (!existsSync(path)) throw new Error(`${path} is missing; run node scripts/fetch-translation-models.ts first`);
    return { key: `translate-models/${MODELS_VERSION}/${file}`, path, type: 'application/gzip' };
  });
}

function aiModels(only?: string): Upload[] {
  return (Object.values(AI_MODELS) as AiModel[]).filter((model) => !only || model.name === only).flatMap((model) => {
    const dir = fileURLToPath(new URL(`../vendor-build/${model.name}/${model.version}/`, import.meta.url));
    return storedFiles(model).map((file) => {
      const path = `${dir}${file}`;
      if (!existsSync(path)) throw new Error(`${path} is missing; run node scripts/fetch-ai-models.ts ${model.name} first`);
      return { key: `${model.name}/${model.version}/${file}`, path, type: file.endsWith('.gz') ? 'application/gzip' : 'application/octet-stream' };
    });
  });
}

// libredwg and soundfont: pinned files (src/engines/heavy/vendor.ts) that the fetch scripts put in
// vendor-build/<set>/<version>/ after checking them.
function pinned(files: VendorFile[], script: string): () => Upload[] {
  return () => files.map((file) => {
    const path = fileURLToPath(new URL(`../vendor-build/${file.set}/${file.version}/${file.served}`, import.meta.url));
    if (!existsSync(path)) throw new Error(`${path} is missing; run node scripts/${script} first`);
    const type = file.served.endsWith('.gz') ? 'application/gzip' : file.served.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'application/octet-stream';
    return { key: `${file.set}/${file.version}/${file.served}`, path, type };
  });
}

const SETS: Record<string, () => Upload[]> = {
  ffmpeg, protomaps, pandoc, djvujs, duckdb, 'translate-models': translateModels, 'ai-models': () => aiModels(),
  libredwg: pinned(Object.values(LIBREDWG_FILES), 'fetch-libredwg.ts'), soundfont: pinned([SOUNDFONT_FILE], 'fetch-soundfont.ts'),
  ...Object.fromEntries(Object.keys(AI_MODELS).map((model) => [`ai-models:${model}`, () => aiModels(model)])),
  fonttools, dbip,
  ...Object.fromEntries(AUDIO_MODEL_SETS.map((set) => [set.set, pinned(set.files, 'fetch-audio-models.ts')])),
};
function fonttools(): Upload[] {
  const path = fileURLToPath(new URL(`../vendor-build/fonttools/${FONTTOOLS_VERSION}/${FONTTOOLS_WHEEL.name}`, import.meta.url));
  if (!existsSync(path)) throw new Error(`${path} is missing; run node scripts/fetch-fonttools.ts first`);
  return [{ key: `fonttools/${FONTTOOLS_VERSION}/${FONTTOOLS_WHEEL.name}`, path, type: 'application/zip' }];
}

function dbip(): Upload[] {
  return DBIP_FILES.map(({ name }) => {
    const path = fileURLToPath(new URL(`../vendor-build/dbip/${DBIP_VERSION}/${name}`, import.meta.url));
    if (!existsSync(path)) throw new Error(`${path} is missing; run node scripts/fetch-dbip.ts first`);
    return { key: `dbip/${DBIP_VERSION}/${name}`, path, type: name.endsWith('.gz') ? 'application/gzip' : 'application/octet-stream' };
  });
}

const name = process.argv[2];
const dryRun = process.argv.includes('--dry-run');
const set = name ? SETS[name] : undefined;
if (!set) {
  console.error(`Usage: node scripts/upload-vendor.ts <${Object.keys(SETS).join('|')}> [--dry-run]`);
  process.exit(1);
}

for (const { key, path, type } of set()) {
  const args = [
    'wrangler', 'r2', 'object', 'put', `${BUCKET}/${key}`, '--remote',
    '--file', path, '--content-type', type, '--cache-control', 'public, max-age=31536000, immutable',
  ];
  console.log(`${(statSync(path).size / 1024 / 1024).toFixed(1)} MB  npx ${args.join(' ')}`);
  if (dryRun) continue;
  const result = spawnSync('npx', args, { stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
console.log(dryRun ? 'Dry run: nothing uploaded.' : `Uploaded ${name} to ${BUCKET}.`);
