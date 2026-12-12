// Downloads the models the AI image tools use (src/engines/vision-ai/models.ts lists them, with
// their sources and licences), checks each file's size and SHA-256, and leaves them in
// vendor-build/<name>/<version>/, which git ignores (gzipped where the list says so). vite dev
// and preview serve them from there; production serves them from R2 (see scripts/upload-vendor.ts).
// ONNX Runtime's WebGPU build comes from node_modules/onnxruntime-web instead of a download.
//
//   node scripts/fetch-ai-models.ts                  every model, into vendor-build/
//   node scripts/fetch-ai-models.ts lama modnet      only those
//   node scripts/fetch-ai-models.ts --cache          into the user cache folder instead
//                                                    (~/.cache/gruntkit/<name>/<version>/), where
//                                                    an installed gruntkit finds them
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { constants, gzipSync } from 'node:zlib';
import { MODELS, storedName, type AiModel } from '../src/engines/vision-ai/models.ts';
import { modelCacheDir } from '../src/node/vision-ai.ts';

const toCache = process.argv.includes('--cache');
const wanted = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
for (const name of wanted) if (!(name in MODELS)) throw new Error(`No model "${name}"; the models are ${Object.keys(MODELS).join(', ')}`);
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

for (const model of Object.values(MODELS) as AiModel[]) {
  if (wanted.length && !wanted.includes(model.name)) continue;
  const dir = toCache ? modelCacheDir(model) : fileURLToPath(new URL(`../vendor-build/${model.name}/${model.version}/`, import.meta.url));
  mkdirSync(dir, { recursive: true });
  for (const file of model.files) {
    const path = join(dir, storedName(file));
    if (existsSync(path)) { console.log(`${model.name}/${storedName(file)}: already here`); continue; }
    let bytes: Uint8Array;
    if (file.url.startsWith('npm:')) {
      const [, pkg, rest] = /^npm:((?:@[^/]+\/)?[^@/]+)@[^/]+\/(.+)$/.exec(file.url)!;
      bytes = readFileSync(new URL(`../node_modules/${pkg}/${rest}`, import.meta.url));
    } else {
      process.stdout.write(`${model.name}/${file.name}: downloading ${(file.size / 1e6).toFixed(1)} MB… `);
      const response = await fetch(file.url);
      if (!response.ok) throw new Error(`${file.url}: ${response.status} ${response.statusText}`);
      bytes = new Uint8Array(await response.arrayBuffer());
    }
    if (bytes.length !== file.size || sha(bytes) !== file.sha256) throw new Error(`${file.name}: ${bytes.length} bytes with SHA-256 ${sha(bytes)}, expected ${file.size} bytes with ${file.sha256}`);
    const stored = file.gzip ? gzipSync(bytes, { level: constants.Z_BEST_COMPRESSION }) : bytes;
    writeFileSync(`${path}.part`, stored);
    renameSync(`${path}.part`, path);
    console.log(`${storedName(file)}: ${(stored.length / 1e6).toFixed(1)} MB${file.gzip ? ` (${(bytes.length / 1e6).toFixed(1)} MB unpacked)` : ''}`);
  }
  writeFileSync(join(dir, 'LICENSE.txt'), `${model.title}\n${model.source}\nLicence: ${model.licence}\n`);
}
console.log('Done.');
