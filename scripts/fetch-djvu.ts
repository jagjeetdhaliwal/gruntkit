// Downloads DjVu.js (the library, GPL-2.0-or-later) for djvu-to-pdf, checks it against
// the SHA-256 in src/engines/djvu/version.ts, and leaves it in
// vendor-build/djvujs/<version>/djvu.js, which git ignores. There the command line and
// MCP server of this checkout find it, vite dev and preview serve it at
// /vendor/djvujs/<version>/djvu.js, and scripts/upload-vendor.ts sends it to R2 for the
// website. The file is never bundled into Gruntkit's own code.
//
//   node scripts/fetch-djvu.ts            into vendor-build/djvujs/<version>/
//   node scripts/fetch-djvu.ts --cache    into the user cache folder instead (~/.cache/gruntkit/djvujs/),
//                                         where an installed gruntkit finds it
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DJVUJS_FILE, DJVUJS_SHA256, DJVUJS_SOURCE, DJVUJS_URL, DJVUJS_VERSION } from '../src/engines/djvu/version.ts';
import { djvuCacheDir } from '../src/node/libraries.ts';

const toCache = process.argv.includes('--cache');
const dir = toCache ? djvuCacheDir() : fileURLToPath(new URL(`../vendor-build/djvujs/${DJVUJS_VERSION}/`, import.meta.url));

console.log(`Downloading ${DJVUJS_URL}…`);
const response = await fetch(DJVUJS_URL);
if (!response.ok) throw new Error(`download failed: ${response.status} ${response.statusText}`);
const bytes = new Uint8Array(await response.arrayBuffer());
const hash = createHash('sha256').update(bytes).digest('hex');
if (hash !== DJVUJS_SHA256) throw new Error(`SHA-256 of the download is ${hash}, expected ${DJVUJS_SHA256}`);
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, DJVUJS_FILE), bytes);
writeFileSync(join(dir, 'SOURCE.txt'), `DjVu.js ${DJVUJS_VERSION}, GPL-2.0-or-later.\nSource: ${DJVUJS_SOURCE}\n`);
console.log(`djvu.js ${DJVUJS_VERSION}: ${(bytes.length / 1024).toFixed(0)} KB in ${dir}`);
