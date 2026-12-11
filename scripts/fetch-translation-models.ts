// Downloads the Firefox Translations models (MPL-2.0) the offline translator uses, checks each
// file's SHA-256 against src/engines/language/translate-models.ts, and leaves them gzipped in
// vendor-build/translate-models/<version>/, which git ignores. vite dev and preview serve them
// from there; production serves them from R2 (see scripts/upload-vendor.ts).
//
//   node scripts/fetch-translation-models.ts           into vendor-build/translate-models/<version>/
//   node scripts/fetch-translation-models.ts --cache   into the user cache folder instead
//                                                      (~/.cache/gruntkit/translate-models/<version>/),
//                                                      where an installed gruntkit finds them
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { constants, gzipSync } from 'node:zlib';
import { MODELS_BASE, MODELS_SOURCE, MODELS_VERSION, PAIRS } from '../src/engines/language/translate-models.ts';
import { translateModelsCacheDir } from '../src/node/language.ts';

const dir = process.argv.includes('--cache') ? translateModelsCacheDir() : fileURLToPath(new URL(`../vendor-build/translate-models/${MODELS_VERSION}/`, import.meta.url));
mkdirSync(dir, { recursive: true });
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

for (const [pair, files] of Object.entries(PAIRS)) {
  for (const file of files) {
    const path = join(dir, `${file.name}.gz`);
    if (existsSync(path)) { console.log(`${file.name}.gz: already here`); continue; }
    const url = `${MODELS_BASE}/${pair}/${file.name}`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: ${response.status} ${response.statusText}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (sha(bytes) !== file.sha256) throw new Error(`${file.name}: SHA-256 ${sha(bytes)}, expected ${file.sha256}`);
    const packed = gzipSync(bytes, { level: constants.Z_BEST_COMPRESSION });
    writeFileSync(path, packed);
    console.log(`${file.name}.gz: ${(packed.length / 1024 / 1024).toFixed(1)} MB (${(bytes.length / 1024 / 1024).toFixed(1)} MB unpacked)`);
  }
}
writeFileSync(join(dir, 'LICENSE.txt'), `Firefox Translations models, ${MODELS_SOURCE}\nMozilla Public License 2.0: https://www.mozilla.org/en-US/MPL/2.0/\n`);
console.log(`Models in ${dir}`);
