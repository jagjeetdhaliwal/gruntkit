// Downloads the AI audio models and data (Basic Pitch, Spleeter, Kokoro and its voices, Misaki's
// dictionaries; see src/engines/audio-ai/models.ts) from their sources at pinned commits, checks each
// against its size and SHA-256, and leaves them in vendor-build/<set>/<version>/, which git ignores,
// gzipping those served as .gz. vite dev and preview serve them from there, the command line and MCP
// server of this checkout read them there, and production serves them from R2 (scripts/upload-vendor.ts).
//
//   node scripts/fetch-audio-models.ts                 every set into vendor-build/
//   node scripts/fetch-audio-models.ts kokoro misaki   only those sets
//   node scripts/fetch-audio-models.ts --cache         into the user cache folder (~/.cache/gruntkit/<set>/<version>/)
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { constants, gunzipSync, gzipSync } from 'node:zlib';
import { AUDIO_MODEL_SETS } from '../src/engines/audio-ai/models.ts';
import { vendorCacheDir } from '../src/node/vendor-files.ts';

const cache = process.argv.includes('--cache');
const wanted = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const unknown = wanted.filter((name) => !AUDIO_MODEL_SETS.some((set) => set.set === name));
if (unknown.length) throw new Error(`unknown set ${unknown.join(', ')}; the sets are ${AUDIO_MODEL_SETS.map((set) => set.set).join(', ')}`);
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

for (const set of AUDIO_MODEL_SETS.filter((s) => !wanted.length || wanted.includes(s.set))) {
  for (const file of set.files) {
    const dir = cache ? vendorCacheDir(file) : fileURLToPath(new URL(`../vendor-build/${file.set}/${file.version}/`, import.meta.url));
    const target = join(dir, file.served);
    const gz = file.served.endsWith('.gz');
    if (existsSync(target)) {
      const stored = new Uint8Array(readFileSync(target));
      const bytes = gz ? new Uint8Array(gunzipSync(stored)) : stored;
      if (bytes.length === file.size && sha256(bytes) === file.sha256) { console.log(`${file.set}/${file.served}: already there`); continue; }
    }
    const url = set.base + (set.path?.(file) ?? file.name);
    console.log(`Downloading ${url}…`);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`download failed: ${response.status} ${response.statusText}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const hash = sha256(bytes);
    if (bytes.length !== file.size || hash !== file.sha256) throw new Error(`${file.name}: ${bytes.length} bytes with SHA-256 ${hash}, expected ${file.size} bytes with ${file.sha256}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(target, gz ? gzipSync(bytes, { level: constants.Z_BEST_COMPRESSION }) : bytes);
    writeFileSync(join(dir, 'LICENSE.txt'), `${set.credit}.\nLicence: ${set.licence}. Source: ${set.source}\nDownloaded from ${set.base}\n`);
    console.log(`${file.set}/${file.served}: ${(bytes.length / 1024 / 1024).toFixed(1)} MB in ${dir}`);
  }
}
