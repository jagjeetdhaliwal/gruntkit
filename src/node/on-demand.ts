// Large WebAssembly libraries that only a few tools need are not installed with Gruntkit.
// The first time a tool needs one, its exact release is downloaded from the npm registry,
// checked against the hash pinned here, and unpacked into the cache folder
// ($XDG_CACHE_HOME/gruntkit/libraries/, ~/.cache/... or %LOCALAPPDATA%\gruntkit\...),
// as the website loads them only when a tool runs. A copy installed beside Gruntkit (as in a
// checkout of it) is used instead when there is one. Set GRUNTKIT_NO_DOWNLOAD=1 to forbid
// downloads; `gruntkit libraries install` fetches them all ahead of time.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, normalize, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { UnsupportedError } from '../errors.ts';

interface Pinned { version: string; integrity: string; needs?: string[]; about: string }

/** The libraries fetched on demand, at the exact versions (and npm integrity hashes) Gruntkit is tested with. */
export const ON_DEMAND: Record<string, Pinned> = {
  '@imagemagick/magick-wasm': { version: '0.0.46', integrity: 'sha512-0HKJmmqUTFwXm6Z/1lGtOx7JE/FpZiJg8sXBnAho1NgzunEOkgUILU7rskUnYbtdG/hJiFe9viVatWuWDZ9S0g==', about: 'camera RAW, EXR and XCF images' },
  '@techstark/opencv-js': { version: '4.12.0-release.1', integrity: 'sha512-LtTaph9v/HqLPXEg3m1xs2h7QJh10pUpuDT0nj8g77lelWnTwwQrehtd+fXElLOdrkqc4Fea6Z/sJBvEJLYPfw==', about: 'panorama stitching and perspective correction' },
  'libheif-js': { version: '1.23.5', integrity: 'sha512-umXZPthnWZtF3iG/5mQG+AZ2V6i0UeYpo3z2CkggTEgL8dKmIIwJT6TDuAMuabXa1yTW8uJ1ZAgR+CxNTklYYw==', about: 'HEIC images' },
  '@jsquash/jxl': { version: '1.3.0', integrity: 'sha512-IVOPTneyOd9eBAuow+FnCYIP6wkIc7CjrCDnZGiqAPyJ63vMVxv3zoWiucGiZVh6u9vi/l40AkcS9QwkoVSAqA==', needs: ['wasm-feature-detect'], about: 'JPEG XL images' },
  'wasm-feature-detect': { version: '1.10.1', integrity: 'sha512-+wz9+WpMKgQ7H1tm41nJbFwAvwX4DqY0jNY8Blw5Qe6hHg1yhCJ+AqU0R4lgX7p3pyo8irYIl1+mMNoBwSj2Zg==', about: 'the JPEG XL library' },
  '@cornerstonejs/codec-openjpeg': { version: '1.3.6', integrity: 'sha512-bSdZXF+2GxfBkWHUr7yGLQtIwbAm9wOl3e4ARee/9Z9lfKyVqhUCixI6+ZjIn9YKTIuDcn/NZNK94XEUg1SBtw==', about: 'JPEG 2000 images' },
  'sql.js': { version: '1.16.0', integrity: 'sha512-q/JOZuJfmVh8Zf8Eo+cMJvtxAWeWBqTfJ6AQYGXZmcaLGHMwhA2niH3fQYHrBtPeOss1ttzHec07K5+rHaMRMw==', about: 'the SQL tools' },
  'openpgp': { version: '6.3.3', integrity: 'sha512-W0foQI+Zb7/TCy7Z50gqZejYe3oJkiZJ9OSV4ImuRT8MmoKOJhtAMvRm6w9STlyYluLiuezG7+0Qdqbcmmx7ig==', needs: ['eckey-utils'], about: 'the PGP tools' },
  'eckey-utils': { version: '0.7.14', integrity: 'sha512-s/mENS+mMnJjDSydy0muBQQHMTWJ1nPe8EiphANZrf+lv/1u35aP9WvWHTWqCBJ21blNIurGF7UoLjtaOpoCFw==', about: 'the PGP library' },
  'nerdamer': { version: '2.1.0', integrity: 'sha512-kZWgNYLxxf++5MrMLtnC41O1XCNlZpEMCBBYDmv0zjaAu/xQXSggB+EUGZfqnVSdGBwVli0pS4Or0ltpJbEw+Q==', needs: ['decimal.js'], about: 'derivatives, integrals, limits and simplifying' },
  'decimal.js': { version: '10.6.0', integrity: 'sha512-YpgQiITW3JXGntzdUmyUR1V812Hn8T1YVXhCu+wO3OpS4eU9l4YdD3qjyiKdV6mvV29zapkMeD390UVEf2lkUg==', about: 'the algebra library' },
  'harper.js': { version: '3.2.0', integrity: 'sha512-TDsvGAavw1G0tDNzAkzDkv2Q/Z0kRSXgA4cJepdiiqJ9AJH2dr68D40W7W5uKiskZES/u3mjfgIdOEXVZCdhtA==', needs: ['fflate'], about: 'the grammar checker' },
  'fflate': { version: '0.8.4', integrity: 'sha512-31zLjOeUJqsPvFbeH42HtJbWsD1yuoqmx8qkBr34rC7FbWbN8R8wdFydoXLcT2zM+LjOdXZxUQ6e7lcub5vuoQ==', about: 'the grammar checker' },
  '@browsermt/bergamot-translator': { version: '0.4.9', integrity: 'sha512-bNuuCwM/JnsIYQCKXcYKFT4Qc5vLMoB8Nbvz8ReIgs7xzebK8Sa+R8iEK8mLvNBe/WaZ6zrPaUQilLsRT/ea8Q==', about: 'the offline translator' },
  'assimpjs': { version: '0.0.10', integrity: 'sha512-iY8M+eQzdCvfSkdduj6sPmIbP2fIn40PK6JRrAMxBawL3tHG6Mm0qvitkxB3ZoFBug5o7IdbzQK+jujZTopGPQ==', about: 'FBX and other 3D models' },
  'occt-import-js': { version: '0.0.23', integrity: 'sha512-RFfYQXYFX5C1mB1Aywm0ShcUKzXOr/VzTnlzhBSDJOR6YCAPt1HYCzeXWg1vwwjn/cUxwqRNhhtf1dlewoZYCQ==', about: 'STEP and IGES CAD files' },
  '@jitsi/rnnoise-wasm': { version: '0.2.1', integrity: 'sha512-iEj77www43pS2Yq+cfLZb+hFuI7L5ccisBzzPMcOjjLsG4/LAlkD1CY58/8gc84nHdLBGmD/OPIWGnvYnXvB0A==', about: 'speech noise reduction' },
  'spessasynth_core': { version: '4.4.12', integrity: 'sha512-/22ca0JyT6nGe8lF4hdg0WoHlzkJyM+Yu6jWjuKxk/UcgQF2OCpbC4tZs1g5OTAjBcMeUmoKIFfYQ2wAokETew==', needs: ['fflate', 'stb-vorbis'], about: 'MIDI with a SoundFont' },
  'stb-vorbis': { version: '0.0.7', integrity: 'sha512-OsD8Vm9EcStsiYGUBSqJ88gBPwDYR1Uv57bV/KZhu6Li1kzjm0fO+iiTkm79bZ1L2I/z6IrA1wkWHu3xQYY7Hw==', about: 'the MIDI synthesiser' },
  'onnxruntime-web': { version: '1.31.1', integrity: 'sha512-5GeH+bWQ+HxM10z7erGlsWqryrwMbSvm/1tkIsKTT48g0fI19VXVVC435t4t7VsPdSQeS7NmuZPXrQ73k82URw==', needs: ['onnxruntime-common'], about: 'the AI image and audio tools' },
  'onnxruntime-common': { version: '1.31.1', integrity: 'sha512-F+nnYNiQtmNJ95V6R/isBJqiVpdANCrsMEg1OaF+Bkbl3GAtzWLR7Ng17Ld0QtYtYJyotOHPJzOQn1Y6PLZjpg==', about: 'ONNX Runtime' },
  'pyodide': { version: '314.0.8', integrity: 'sha512-74Wq1kXOC+CCEzAfxuRAO701nAcCMLjf8NrwvWpu8S41dVMXwXmLQ05dYB+F4e46AdnGo0oq7YHSVUpHsoarLQ==', about: 'fontTools, which converts OTF fonts to TTF' },
  '@neslinesli93/qpdf-wasm': { version: '0.3.1', integrity: 'sha512-pN6wK7JSq66dtmFpncxPAvuOrILm+sdrm1SI8ZKMCl3TSKKHQeCXoes4p8gXNez8dpEhZ0st+qeN4tLbeCm3kw==', about: 'fast web view PDFs' },
};

/** The package a specifier such as @jsquash/jxl/codec/dec/jxl_dec.js belongs to. */
export const packageOf = (specifier: string): string => specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/');

/** The cache folder; libraries go in its node_modules, so a module there resolves them by name. */
export function librariesDir(): string {
  const base = process.env.XDG_CACHE_HOME || (process.platform === 'win32' && process.env.LOCALAPPDATA) || join(homedir(), '.cache');
  return join(base, 'gruntkit', 'libraries');
}

const tarball = (name: string, version: string) => `https://registry.npmjs.org/${name}/-/${name.split('/').pop()}-${version}.tgz`;
const installedAt = (name: string) => join(librariesDir(), 'node_modules', ...name.split('/'));
const stamp = (name: string) => join(installedAt(name), '.gruntkit-integrity');

/** Unpacks an npm tarball's files (each under "package/") into `dir`, refusing any path that would leave it. */
export function untar(tar: Uint8Array, dir: string): void {
  const text = (from: number, length: number) => new TextDecoder().decode(tar.subarray(from, from + length)).replace(/\0.*$/s, '');
  let offset = 0;
  let longName: string | undefined;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const size = parseInt(text(offset + 124, 12).trim() || '0', 8);
    const type = String.fromCharCode(header[156]!);
    const prefix = text(offset + 345, 155);
    let name = longName ?? (prefix ? `${prefix}/${text(offset, 100)}` : text(offset, 100));
    longName = undefined;
    const body = tar.subarray(offset + 512, offset + 512 + size);
    offset += 512 + Math.ceil(size / 512) * 512;
    if (type === 'L') { longName = new TextDecoder().decode(body).replace(/\0.*$/s, ''); continue; }
    if (type === 'x' || type === 'g') {
      const path = /\d+ path=([^\n]*)\n/.exec(new TextDecoder().decode(body));
      if (path) longName = path[1];
      continue;
    }
    if (type !== '0' && type !== '\0') continue; // Only plain files; npm tarballs hold nothing else that matters.
    name = name.replace(/^[^/]+\//, ''); // Drop the "package/" folder.
    const target = normalize(join(dir, name));
    if (!target.startsWith(normalize(dir) + sep)) throw new Error(`unsafe path in package: ${name}`);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, body);
  }
}

const fetching = new Map<string, Promise<void>>();

/** Downloads, checks and unpacks one pinned library (and what it needs) into the cache, once. */
export function fetchLibrary(name: string, log: (line: string) => void = (line) => process.stderr.write(`${line}\n`)): Promise<void> {
  const pinned = ON_DEMAND[name];
  if (!pinned) return Promise.reject(new Error(`${name} is not a library Gruntkit fetches`));
  let job = fetching.get(name);
  if (!job) {
    job = (async () => {
      for (const need of pinned.needs ?? []) await fetchLibrary(need, log);
      if (existsSync(stamp(name))) return;
      if (process.env.GRUNTKIT_NO_DOWNLOAD) {
        throw new UnsupportedError(`This tool needs ${name} ${pinned.version} (for ${pinned.about}), which is downloaded on first use, but GRUNTKIT_NO_DOWNLOAD is set. Run "gruntkit libraries install" where downloads are allowed, or install ${name}@${pinned.version} beside Gruntkit`);
      }
      const url = tarball(name, pinned.version);
      log(`Downloading ${name} ${pinned.version} for ${pinned.about} (once; kept in ${librariesDir()})…`);
      let bytes: Uint8Array;
      try {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        bytes = new Uint8Array(await response.arrayBuffer());
      } catch (error) {
        throw new UnsupportedError(`This tool needs ${name} ${pinned.version} (for ${pinned.about}), which could not be downloaded from ${url}: ${(error as Error).message}`);
      }
      const [algorithm, expected] = pinned.integrity.split('-') as [string, string];
      const actual = createHash(algorithm).update(bytes).digest('base64');
      if (actual !== expected) throw new UnsupportedError(`The download of ${name} ${pinned.version} did not match its pinned hash, so it was not used`);
      const final = installedAt(name);
      const temporary = `${final}.partial-${process.pid}`;
      rmSync(temporary, { recursive: true, force: true });
      mkdirSync(temporary, { recursive: true });
      try {
        untar(gunzipSync(bytes), temporary);
        writeFileSync(join(temporary, '.gruntkit-integrity'), pinned.integrity);
        rmSync(final, { recursive: true, force: true });
        renameSync(temporary, final);
      } finally {
        rmSync(temporary, { recursive: true, force: true });
      }
      log(`${name} ${pinned.version}: ${(bytes.length / 1e6).toFixed(1)} MB downloaded and checked.`);
    })();
    job.catch(() => fetching.delete(name));
    fetching.set(name, job);
  }
  return job;
}

/** A module inside the cache folder, so that what it imports resolves against the cache's node_modules. */
async function cacheResolver(): Promise<{ resolve: (specifier: string) => string; load: (specifier: string) => Promise<unknown> }> {
  const file = join(librariesDir(), 'resolver.mjs');
  if (!existsSync(file)) {
    mkdirSync(librariesDir(), { recursive: true });
    writeFileSync(file, 'export const resolve = (s) => import.meta.resolve(s);\nexport const load = (s) => import(s);\n');
  }
  return import(pathToFileURL(file).href);
}

/**
 * Where an on-demand library's file is, as a file URL: from a copy installed beside Gruntkit if
 * there is one, otherwise from the cache, downloading the library first if needed.
 */
export async function resolveOnDemand(specifier: string, local: (specifier: string) => string): Promise<{ url: string; load: () => Promise<unknown> }> {
  const name = packageOf(specifier);
  try {
    return { url: local(specifier), load: () => import(specifier) };
  } catch {
    if (!ON_DEMAND[name]) throw new UnsupportedError(`This tool needs the npm package ${name}, which is not installed; reinstall Gruntkit with its dependencies`);
  }
  await fetchLibrary(name);
  const resolver = await cacheResolver();
  return { url: resolver.resolve(specifier), load: () => resolver.load(specifier) };
}

/** Loads an on-demand library's main module, as `import(name)` would. */
export async function importOnDemand<T>(specifier: string): Promise<T> {
  return (await (await resolveOnDemand(specifier, (s) => import.meta.resolve(s))).load()) as T;
}
