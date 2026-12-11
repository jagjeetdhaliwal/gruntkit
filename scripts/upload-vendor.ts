// Uploads the GPL engines the website loads as separate files to the R2 bucket
// that web/worker.js serves /vendor/<name>/<version>/<file> from. Once per
// version of each:
//
//   npx wrangler r2 bucket create gruntkit-media     (once)
//   node scripts/upload-vendor.ts ffmpeg             (each time @ffmpeg/core changes)
//   node scripts/fetch-pandoc.ts && node scripts/upload-vendor.ts pandoc
//                                                    (each time PANDOC_VERSION changes)
//   node scripts/upload-vendor.ts all --dry-run      (print the commands only)
//
// It runs `npx wrangler r2 object put` for each file, with its content type and
// a year-long immutable cache header (the version is in the path). The names and
// files must match the allow-list in web/worker.js (VENDOR).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PANDOC_VERSION, PANDOC_WASM_FILE } from '../src/engines/pandoc/version.ts';

const BUCKET = 'gruntkit-media';

interface Upload { name: string; version: string; files: { file: string; type: string; path: string }[]; missing: string }

function ffmpeg(): Upload {
  const core = new URL('../node_modules/@ffmpeg/core/', import.meta.url);
  const { version } = JSON.parse(readFileSync(new URL('package.json', core), 'utf8')) as { version: string };
  const at = (file: string) => fileURLToPath(new URL(`dist/esm/${file}`, core));
  return {
    name: 'ffmpeg', version, missing: 'Run npm ci first.',
    files: [
      { file: 'ffmpeg-core.js', type: 'text/javascript; charset=utf-8', path: at('ffmpeg-core.js') },
      { file: 'ffmpeg-core.wasm', type: 'application/wasm', path: at('ffmpeg-core.wasm') },
    ],
  };
}

function pandoc(): Upload {
  return {
    name: 'pandoc', version: PANDOC_VERSION, missing: 'Run node scripts/fetch-pandoc.ts first.',
    files: [{ file: PANDOC_WASM_FILE, type: 'application/gzip', path: fileURLToPath(new URL(`../vendor/pandoc/${PANDOC_VERSION}/${PANDOC_WASM_FILE}`, import.meta.url)) }],
  };
}

const ENGINES: Record<string, () => Upload> = { ffmpeg, pandoc };
const wanted = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const dryRun = process.argv.includes('--dry-run');
const names = wanted.includes('all') ? Object.keys(ENGINES) : wanted;
if (names.length === 0 || names.some((name) => !ENGINES[name])) {
  console.error(`Usage: node scripts/upload-vendor.ts <${Object.keys(ENGINES).join('|')}|all> [--dry-run]`);
  process.exit(2);
}

for (const upload of names.map((name) => ENGINES[name]!())) {
  for (const { file, type, path } of upload.files) {
    if (!existsSync(path)) {
      console.error(`${path} is missing. ${upload.missing}`);
      process.exit(1);
    }
    const args = [
      'wrangler', 'r2', 'object', 'put', `${BUCKET}/${upload.name}/${upload.version}/${file}`, '--remote',
      '--file', path, '--content-type', type, '--cache-control', 'public, max-age=31536000, immutable',
    ];
    console.log(`${(statSync(path).size / 1024 / 1024).toFixed(1)} MB  npx ${args.join(' ')}`);
    if (dryRun) continue;
    const result = spawnSync('npx', args, { stdio: 'inherit', shell: process.platform === 'win32' });
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
  console.log(dryRun ? `Dry run: ${upload.name} ${upload.version} not uploaded.` : `Uploaded ${upload.name} ${upload.version} to ${BUCKET}/${upload.name}/${upload.version}/.`);
}
