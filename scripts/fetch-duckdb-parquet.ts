// Downloads DuckDB's official parquet extension for the browser build (MIT, signed by DuckDB),
// checks it against the pinned SHA-256, and leaves it in vendor-build/duckdb/<package version>/,
// which git ignores. vite dev and preview serve it from there; production serves it from R2
// (node scripts/upload-vendor.ts duckdb). The Parquet viewer and the SQL app need it.
//
//   node scripts/fetch-duckdb-parquet.ts
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { PARQUET_FILE, PARQUET_SHA256, PARQUET_SOURCE } from '../web/src/apps/duckdb-parquet.ts';

const pkg = new URL('../node_modules/@duckdb/duckdb-wasm/', import.meta.url);
const { version } = JSON.parse(readFileSync(new URL('package.json', pkg), 'utf8')) as { version: string };
const dir = new URL(`../vendor-build/duckdb/${version}/`, import.meta.url);

console.log(`Downloading ${PARQUET_SOURCE}…`);
const response = await fetch(PARQUET_SOURCE);
if (!response.ok) throw new Error(`download failed: ${response.status} ${response.statusText}`);
const bytes = new Uint8Array(await response.arrayBuffer());
const hash = createHash('sha256').update(bytes).digest('hex');
if (hash !== PARQUET_SHA256) throw new Error(`SHA-256 of the download is ${hash}, expected ${PARQUET_SHA256}`);
mkdirSync(dir, { recursive: true });
writeFileSync(new URL(PARQUET_FILE, dir), bytes);
console.log(`Wrote vendor-build/duckdb/${version}/${PARQUET_FILE} (${bytes.length} bytes).`);
