// Downloads the official pandoc.wasm (GPL-2.0-or-later) for the document
// converters, checks it, and leaves it in vendor-build/pandoc/<version>/, which git
// ignores:
//
//   pandoc.wasm      run by the command line and MCP server in this checkout (node:wasi)
//   pandoc.wasm.gz   what the website fetches from /vendor/pandoc/<version>/ (vite dev and
//                    preview serve it from here; production serves it from R2, see
//                    scripts/upload-vendor.ts)
//   COPYING.md, COPYRIGHT   pandoc's licence and notices, from the same archive
//
//   node scripts/fetch-pandoc.ts            into vendor-build/pandoc/<version>/
//   node scripts/fetch-pandoc.ts --cache    into the user cache folder instead (~/.cache/gruntkit/pandoc/),
//                                           where an installed gruntkit finds it
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { constants, gzipSync } from 'node:zlib';
import { unzipSync } from 'fflate';
import { PANDOC_VERSION, PANDOC_WASM_FILE, PANDOC_WASM_ZIP } from '../src/engines/pandoc/version.ts';
import { pandocCacheDir } from '../src/node/pandoc.ts';

/** SHA-256 of pandoc-3.14-wasm.zip as published on the release page. */
const ZIP_SHA256 = '84e1023db1892cfdeb9ee518b8d95e6f6c667bbde7c99f24ec889a2099367ee5';

const toCache = process.argv.includes('--cache');
const dir = toCache ? pandocCacheDir() : fileURLToPath(new URL(`../vendor-build/pandoc/${PANDOC_VERSION}/`, import.meta.url));

console.log(`Downloading ${PANDOC_WASM_ZIP}…`);
const response = await fetch(PANDOC_WASM_ZIP);
if (!response.ok) throw new Error(`download failed: ${response.status} ${response.statusText}`);
const zip = new Uint8Array(await response.arrayBuffer());
const hash = createHash('sha256').update(zip).digest('hex');
if (hash !== ZIP_SHA256) throw new Error(`SHA-256 of the download is ${hash}, expected ${ZIP_SHA256}`);

const entries = unzipSync(zip);
const pick = (name: string) => {
  const key = Object.keys(entries).find((path) => path.endsWith(`/${name}`) || path === name);
  if (!key) throw new Error(`${name} is not in the archive`);
  return entries[key]!;
};
const wasm = pick('pandoc.wasm');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'pandoc.wasm'), wasm);
writeFileSync(join(dir, 'COPYING.md'), pick('COPYING.md'));
writeFileSync(join(dir, 'COPYRIGHT'), pick('COPYRIGHT'));
if (!toCache) {
  const packed = gzipSync(wasm, { level: constants.Z_BEST_COMPRESSION });
  writeFileSync(join(dir, PANDOC_WASM_FILE), packed);
  console.log(`${PANDOC_WASM_FILE}: ${(packed.length / 1024 / 1024).toFixed(1)} MB (SHA-256 ${createHash('sha256').update(packed).digest('hex')})`);
}
console.log(`pandoc.wasm ${PANDOC_VERSION}: ${(wasm.length / 1024 / 1024).toFixed(1)} MB in ${dir}`);
