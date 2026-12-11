// DuckDB-wasm 1.32.0 (DuckDB v1.4.3) does not build its Parquet reader in: DuckDB normally fetches
// the signed parquet extension from extensions.duckdb.org. This site serves its own copy instead,
// pinned here, from /vendor/duckdb/<package version>/ (R2 in production; vendor-build/ locally,
// filled by node scripts/fetch-duckdb-parquet.ts). DuckDB and its extensions are MIT.
export const DUCKDB_CORE_VERSION = 'v1.4.3';
export const PARQUET_FILE = 'parquet.duckdb_extension.wasm';
export const PARQUET_SOURCE = `https://extensions.duckdb.org/${DUCKDB_CORE_VERSION}/wasm_eh/${PARQUET_FILE}`;
export const PARQUET_SHA256 = '22765c8f7dc741cda2b571a66ac7bb355295d7d69a6c37e5315b265672984f55';
export const PARQUET_BYTES = 3_045_039;
