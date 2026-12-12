// Downloads the FluidR3Mono GM SoundFont (MIT) that midi-to-mp3 plays MIDI files with, checks it
// against the size and SHA-256 in src/engines/heavy/vendor.ts, and leaves it in
// vendor-build/soundfont/<version>/, which git ignores. vite dev and preview serve it from there,
// the command line and MCP server of this checkout read it there, and production serves it from
// R2 (see scripts/upload-vendor.ts).
//
//   node scripts/fetch-soundfont.ts           into vendor-build/soundfont/<version>/
//   node scripts/fetch-soundfont.ts --cache   into the user cache folder (~/.cache/gruntkit/soundfont/<version>/)
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SOUNDFONT_CREDIT, SOUNDFONT_FILE, SOUNDFONT_LICENCE_URL, SOUNDFONT_URL, SOUNDFONT_VERSION } from '../src/engines/heavy/vendor.ts';
import { vendorCacheDir } from '../src/node/vendor-files.ts';

const dir = process.argv.includes('--cache') ? vendorCacheDir(SOUNDFONT_FILE) : fileURLToPath(new URL(`../vendor-build/soundfont/${SOUNDFONT_VERSION}/`, import.meta.url));

console.log(`Downloading ${SOUNDFONT_URL}…`);
const response = await fetch(SOUNDFONT_URL);
if (!response.ok) throw new Error(`download failed: ${response.status} ${response.statusText}`);
const bytes = new Uint8Array(await response.arrayBuffer());
const hash = createHash('sha256').update(bytes).digest('hex');
if (bytes.length !== SOUNDFONT_FILE.size || hash !== SOUNDFONT_FILE.sha256) throw new Error(`SHA-256 of the download is ${hash}, expected ${SOUNDFONT_FILE.sha256}`);
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, SOUNDFONT_FILE.served), bytes);
writeFileSync(join(dir, 'LICENSE.txt'), `${SOUNDFONT_CREDIT}.\nLicence and credits: ${SOUNDFONT_LICENCE_URL}\n`);
console.log(`${SOUNDFONT_FILE.name}: ${(bytes.length / 1024 / 1024).toFixed(1)} MB in ${dir}`);
