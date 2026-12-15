// DuckDB-wasm (MIT), shared by the SQL-on-CSV and Parquet apps and loaded only when one of them
// opens. Its worker script is a static file of this site; its WebAssembly (34 MB, about 8 MB
// gzipped) and its Parquet reader (an extension, 3 MB) come from /vendor/duckdb/<version>/ (R2 in
// production), downloaded once with progress. DuckDB is then told not to install or load anything
// more and may only read the files the page hands it, so it never asks another site for anything.
import * as duckdb from '@duckdb/duckdb-wasm';
import workerUrl from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url';
import { ToolError } from '../../../src/errors.ts';
import { loadFailureMessage, problemOf } from '../../../src/load-failure.ts';
import { download, megabytes, type Progress } from '../download.ts';
import { PARQUET_FILE } from './duckdb-parquet.ts';

declare const __DUCKDB_VERSION__: string;
export const DUCKDB_VERSION: string = __DUCKDB_VERSION__;

/** The folder of DuckDB's in-memory file system that the apps put files in, the only one it may use. */
export const FILES = 'gruntkit/';

export interface Duck { db: duckdb.AsyncDuckDB; conn: duckdb.AsyncDuckDBConnection }

let opened: Promise<Duck> | undefined;

/** The one DuckDB of this page, started on first use. `onStatus` hears about the download. */
export function openDuck(onStatus: (text: string) => void): Promise<Duck> {
  opened ??= (async () => {
    if (typeof WebAssembly !== 'object' || typeof Worker !== 'function') throw new Error('this browser cannot run DuckDB: it needs WebAssembly and web workers');
    onStatus('Loading DuckDB…');
    const folder = `${location.origin}/vendor/duckdb/${DUCKDB_VERSION}/`;
    const parts = { engine: { loaded: 0, total: 0 }, parquet: { loaded: 0, total: 0 } };
    const progress = (part: keyof typeof parts) => (now: Progress) => {
      parts[part] = now;
      const all = { loaded: parts.engine.loaded + parts.parquet.loaded, total: parts.engine.total + parts.parquet.total };
      onStatus(!now.total || all.loaded < all.total ? `Downloading DuckDB (once): ${megabytes(all)}…` : 'Starting DuckDB…');
    };
    // The extension is fetched here for its progress; LOAD below then finds it in the browser's cache.
    // A download that fails is said in the one fixed form (src/load-failure.ts), not in the browser's words for it.
    const [bytes] = await Promise.all([
      download(`${folder}duckdb-eh.wasm.gz`, { gzip: true, onProgress: progress('engine') }),
      download(`${folder}${PARQUET_FILE}`, { onProgress: progress('parquet') }),
    ]).catch((error: unknown) => { throw new ToolError(loadFailureMessage('DuckDB', problemOf(error))); });
    onStatus('Starting DuckDB…');
    const wasmUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/wasm' }));
    const worker = new Worker(workerUrl);
    const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker);
    try {
      await db.instantiate(wasmUrl);
    } finally {
      URL.revokeObjectURL(wasmUrl);
    }
    const conn = await db.connect();
    await conn.query(`LOAD '${folder}${PARQUET_FILE}'`);
    // Only the files this page registers (all under FILES) can be read or written: a query cannot
    // reach the network or anything else.
    await conn.query(`SET autoinstall_known_extensions = false; SET autoload_known_extensions = false; SET allowed_directories = ['${FILES}']; SET enable_external_access = false;`);
    return { db, conn };
  })().catch((error: unknown) => { opened = undefined; throw error; });
  return opened;
}

/** A DuckDB value as text for a table cell: big integers in full, dates as ISO, bytes in hex. */
export function cellText(value: unknown, type = ''): string {
  if (value === null || value === undefined) return '';
  // Arrow hands DATE and TIMESTAMP cells over as milliseconds since 1970, so the column's type says what they are.
  if (typeof value === 'number' && Number.isFinite(value) && /^Date/.test(type)) return new Date(value).toISOString().slice(0, 10);
  if (typeof value === 'number' && Number.isFinite(value) && /^Timestamp/.test(type)) return new Date(value).toISOString().replace('T', ' ').replace(/(\.000)?Z$/, '');
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString().replace('T00:00:00.000Z', '');
  if (value instanceof Uint8Array) return [...value].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (typeof value === 'object') {
    try { return JSON.stringify(value, (_, v: unknown) => (typeof v === 'bigint' ? v.toString() : v)); } catch { return String(value); }
  }
  return String(value);
}

/** Quote an SQL identifier. */
export const ident = (name: string): string => `"${name.replace(/"/g, '""')}"`;
/** Quote an SQL string. */
export const literal = (text: string): string => `'${text.replace(/'/g, "''")}'`;
