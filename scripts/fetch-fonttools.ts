// Downloads the fontTools wheel (MIT) that otf-to-ttf runs in Pyodide, from Pyodide's own package
// index for the Pyodide release Gruntkit uses, checks its size and SHA-256 against
// src/engines/design/fonttools.ts (the same hash as Pyodide's pyodide-lock.json), and puts it in
// vendor-build/fonttools/<version>/, which git ignores. vite dev and preview serve it from there;
// production serves it from R2 (see scripts/upload-vendor.ts).
//
//   node scripts/fetch-fonttools.ts           into vendor-build/fonttools/<version>/
//   node scripts/fetch-fonttools.ts --cache   into the user cache folder (~/.cache/gruntkit/fonttools/<version>/)
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FONTTOOLS_URL, FONTTOOLS_VERSION, FONTTOOLS_WHEEL } from '../src/engines/design/fonttools.ts';
import { vendorCacheDir } from '../src/node/vendor-files.ts';

const dir = process.argv.includes('--cache') ? vendorCacheDir('fonttools', FONTTOOLS_VERSION) : fileURLToPath(new URL(`../vendor-build/fonttools/${FONTTOOLS_VERSION}/`, import.meta.url));
mkdirSync(dir, { recursive: true });
const path = join(dir, FONTTOOLS_WHEEL.name);
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

if (existsSync(path) && sha(readFileSync(path)) === FONTTOOLS_WHEEL.sha256) {
  console.log(`${FONTTOOLS_WHEEL.name}: already here`);
} else {
  const response = await fetch(FONTTOOLS_URL);
  if (!response.ok) throw new Error(`${FONTTOOLS_URL}: ${response.status} ${response.statusText}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length !== FONTTOOLS_WHEEL.size || sha(bytes) !== FONTTOOLS_WHEEL.sha256) throw new Error(`${FONTTOOLS_WHEEL.name}: ${bytes.length} bytes, SHA-256 ${sha(bytes)}; expected ${FONTTOOLS_WHEEL.size} bytes, ${FONTTOOLS_WHEEL.sha256}`);
  writeFileSync(path, bytes);
  console.log(`${FONTTOOLS_WHEEL.name}: ${(bytes.length / 1024 / 1024).toFixed(2)} MB, checked`);
}
writeFileSync(join(dir, 'LICENSE.txt'), 'fontTools, https://github.com/fonttools/fonttools\nMIT License: https://github.com/fonttools/fonttools/blob/main/LICENSE\n');
console.log(`fontTools in ${dir}`);
