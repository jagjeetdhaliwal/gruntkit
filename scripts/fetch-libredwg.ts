// Downloads LibreDWG (GPL-3.0-or-later) as compiled to WebAssembly by @mlightcad/libredwg-web for
// dwg-to-dxf: the npm tarball is checked against its pinned integrity, and its Emscripten glue and
// WebAssembly against the SHA-256s in src/engines/heavy/vendor.ts. They are left in
// vendor-build/libredwg/<version>/ (the WebAssembly gzipped), which git ignores. There the command
// line and MCP server of this checkout find them, vite dev and preview serve them at
// /vendor/libredwg/<version>/, and scripts/upload-vendor.ts sends them to R2 for the website.
// They are never bundled into Gruntkit's own code.
//
//   node scripts/fetch-libredwg.ts            into vendor-build/libredwg/<version>/
//   node scripts/fetch-libredwg.ts --cache    into the user cache folder (~/.cache/gruntkit/libredwg/<version>/)
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { constants, gunzipSync, gzipSync } from 'node:zlib';
import { LIBREDWG_FILES, LIBREDWG_INTEGRITY, LIBREDWG_SOURCE, LIBREDWG_TARBALL, LIBREDWG_VERSION } from '../src/engines/heavy/vendor.ts';
import { untar } from '../src/node/on-demand.ts';
import { vendorCacheDir } from '../src/node/vendor-files.ts';

const dir = process.argv.includes('--cache') ? vendorCacheDir(LIBREDWG_FILES.glue) : fileURLToPath(new URL(`../vendor-build/libredwg/${LIBREDWG_VERSION}/`, import.meta.url));

console.log(`Downloading ${LIBREDWG_TARBALL}…`);
const response = await fetch(LIBREDWG_TARBALL);
if (!response.ok) throw new Error(`download failed: ${response.status} ${response.statusText}`);
const tarball = new Uint8Array(await response.arrayBuffer());
const [algorithm, expected] = LIBREDWG_INTEGRITY.split('-') as [string, string];
if (createHash(algorithm).update(tarball).digest('base64') !== expected) throw new Error('the tarball does not match its pinned integrity');

const unpacked = mkdtempSync(join(tmpdir(), 'gruntkit-libredwg-'));
try {
  untar(gunzipSync(tarball), unpacked);
  mkdirSync(dir, { recursive: true });
  for (const file of Object.values(LIBREDWG_FILES)) {
    const bytes = readFileSync(join(unpacked, 'wasm', file.name));
    const hash = createHash('sha256').update(bytes).digest('hex');
    if (bytes.length !== file.size || hash !== file.sha256) throw new Error(`${file.name}: SHA-256 ${hash}, expected ${file.sha256}`);
    const stored = file.served.endsWith('.gz') ? gzipSync(bytes, { level: constants.Z_BEST_COMPRESSION }) : bytes;
    writeFileSync(join(dir, file.served), stored);
    console.log(`${file.served}: ${(stored.length / 1024 / 1024).toFixed(2)} MB`);
  }
} finally {
  rmSync(unpacked, { recursive: true, force: true });
}
writeFileSync(join(dir, 'SOURCE.txt'), `LibreDWG as compiled to WebAssembly by @mlightcad/libredwg-web ${LIBREDWG_VERSION}, GPL-3.0-or-later.\nSource: ${LIBREDWG_SOURCE} and https://www.gnu.org/software/libredwg/\n`);
console.log(`LibreDWG ${LIBREDWG_VERSION} in ${dir}`);
