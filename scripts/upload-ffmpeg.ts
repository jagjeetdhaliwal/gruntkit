// One-time (per @ffmpeg/core version) upload of the ffmpeg.wasm core to the R2
// bucket that web/worker.js serves /vendor/ffmpeg/<version>/ from.
//
//   npx wrangler r2 bucket create gruntkit-media     (once)
//   node scripts/upload-ffmpeg.ts                    (each time @ffmpeg/core changes)
//   node scripts/upload-ffmpeg.ts --dry-run          (print the commands only)
//
// It runs `npx wrangler r2 object put` for each file, with its content type and
// a year-long immutable cache header (the version is in the path).
import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const BUCKET = 'gruntkit-media';
const core = new URL('../node_modules/@ffmpeg/core/', import.meta.url);
const { version } = JSON.parse(readFileSync(new URL('package.json', core), 'utf8')) as { version: string };
const files = [
  { name: 'ffmpeg-core.js', type: 'text/javascript; charset=utf-8' },
  { name: 'ffmpeg-core.wasm', type: 'application/wasm' },
];
const dryRun = process.argv.includes('--dry-run');

for (const { name, type } of files) {
  const path = fileURLToPath(new URL(`dist/esm/${name}`, core));
  const args = [
    'wrangler', 'r2', 'object', 'put', `${BUCKET}/ffmpeg/${version}/${name}`, '--remote',
    '--file', path, '--content-type', type, '--cache-control', 'public, max-age=31536000, immutable',
  ];
  console.log(`${(statSync(path).size / 1024 / 1024).toFixed(1)} MB  npx ${args.join(' ')}`);
  if (dryRun) continue;
  const result = spawnSync('npx', args, { stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
console.log(dryRun ? 'Dry run: nothing uploaded.' : `Uploaded @ffmpeg/core ${version} to ${BUCKET}/ffmpeg/${version}/.`);
