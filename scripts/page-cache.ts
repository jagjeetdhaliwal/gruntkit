// A cache of the example runs the pages are built from (scripts/prerender.ts), so a build that changes nothing an
// example depends on does not run 2,600 tools again. Kept under .cache/, which git ignores.
//
// It must never hand back a result the tools would no longer give, so it is keyed on everything a run can depend
// on, and the whole cache is dropped when any of it changes (fingerprintOf):
//
//   all of src/                      the tools, their engines, the platform they run on, the examples and the
//                                    samples made from them. Which files one run reads cannot be told from
//                                    outside it (engines are imported on demand, data files are read by name), so
//                                    no finer key is tried: a change anywhere in src/ runs everything again
//   the harness                      scripts/pinned.ts (the fixed clock and dice), page-examples.ts,
//                                    page-samples.ts and this file, and the sample files in scripts/page-samples/
//   what is installed                package-lock.json and node_modules' own record of it, vendor-build/ (each
//                                    file's name, size and time), Node and what it is built with, the system
//   the programs a run calls         FFmpeg, ffprobe and a pandoc program if there is one: where each is, and
//                                    what it says of its build (pandoc.wasm is in vendor-build/)
//   the settings a run reads         every GRUNTKIT_* variable but the build's own, the locale, and Node's options
//
// A build after a change to web/ or to another script finds every run here; the arguments of a run are in its own
// key. What a build reads from here it reads as JSON, and a build that runs an example for the first time passes
// the result through the same JSON before using it, so the two build the same pages byte for byte.
//
// Not kept: a run that failed, or that needed a program or model the build did not find. Either may be a passing
// state of the machine, so it is tried again on the next build. GRUNTKIT_CHECK_EXAMPLES=1 neither reads nor writes
// this cache (it is there to run everything twice), GRUNTKIT_EXAMPLE_CACHE=0 turns it off, and only prerender.ts
// opens it: the tests run the tools themselves.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { release, version } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
/** Where the cache is kept: one file for each state of the things above. */
export const CACHE_DIR = join(ROOT, '.cache', 'page-examples');
/** How many states are kept: the current one, and the last few (a branch switched away from and back). */
const KEPT = 4;
/** The harness: a change to any of these can change what a run gives or how it is described. */
const HARNESS = ['scripts/pinned.ts', 'scripts/page-examples.ts', 'scripts/page-samples.ts', 'scripts/page-cache.ts', 'scripts/page-samples'];
/** What is installed, as the package manager records it. */
const INSTALLED = ['package-lock.json', 'node_modules/.package-lock.json'];
/** Variables the build itself reads, which change no run. */
const BUILD_ONLY = new Set(['GRUNTKIT_DIST', 'GRUNTKIT_EXAMPLES_REPORT', 'GRUNTKIT_CHECK_EXAMPLES', 'GRUNTKIT_EXAMPLE_CACHE', 'GRUNTKIT_NO_DOWNLOAD']);

/** Every file under a path, sorted, as paths from the root. A missing path gives none. */
function filesUnder(root: string, path: string): string[] {
  const full = join(root, path);
  if (!existsSync(full)) return [];
  if (!statSync(full).isDirectory()) return [path];
  return readdirSync(full, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)))
    .sort();
}

/** What a program says of its build, with where it really is and when that file last changed; "none" if it does not run. */
function programIdentity(name: string, flag: string): string {
  const said = spawnSync(name, [flag], { encoding: 'utf8' });
  if (said.error || said.status !== 0) return 'none';
  const where = spawnSync('which', [name], { encoding: 'utf8' }).stdout.trim();
  let file = where;
  try { file = realpathSync(where); } catch { /* named by a path `which` does not follow */ }
  let stamp = '';
  try { const { size, mtimeMs } = statSync(file); stamp = `${size} ${mtimeMs}`; } catch { /* a program found another way */ }
  return `${file} ${stamp}\n${said.stdout}`;
}

export interface Fingerprint { key: string; /** The hash of each part, to say which one moved. */ parts: Record<string, string> }

/**
 * One hash of everything an example run can depend on (see the top of this file). `root` is the checkout; the
 * rest are for the tests: the environment and the programs' answers, read from the machine when not given.
 */
export function fingerprintOf(root: string = ROOT, { env = process.env, program = programIdentity }: { env?: Record<string, string | undefined>; program?: (name: string, flag: string) => string } = {}): Fingerprint {
  const sha = (text: string | Uint8Array) => createHash('sha256').update(text).digest('hex');
  const contents = (paths: string[]) => sha(paths.flatMap((path) => filesUnder(root, path)).map((file) => `${file}\0${sha(readFileSync(join(root, file)))}`).join('\n'));
  const settings = Object.keys(env).filter((name) => name.startsWith('GRUNTKIT_') && !BUILD_ONLY.has(name)).sort().map((name) => `${name}=${env[name]}`);
  const parts: Record<string, string> = {
    src: contents(['src']),
    harness: contents(HARNESS),
    installed: contents(INSTALLED),
    // A gigabyte of models and libraries: told by each file's size and time, as make does, not read through.
    vendor: sha(filesUnder(root, 'vendor-build').map((file) => { const { size, mtimeMs } = statSync(join(root, file)); return `${file} ${size} ${mtimeMs}`; }).join('\n')),
    node: sha(JSON.stringify([process.version, process.versions, process.platform, process.arch, release(), version()])),
    programs: sha([program(env.GRUNTKIT_FFMPEG || 'ffmpeg', '-version'), program(env.GRUNTKIT_FFPROBE || 'ffprobe', '-version'), program(env.GRUNTKIT_PANDOC || 'pandoc', '--version')].join('\n')),
    settings: sha(JSON.stringify([settings, Intl.DateTimeFormat().resolvedOptions().locale, ['LANG', 'LC_ALL', 'NODE_OPTIONS', 'NODE_ICU_DATA'].map((name) => env[name] ?? '')])),
  };
  return { key: sha(JSON.stringify(parts)).slice(0, 32), parts };
}

/** What a build asks the cache for. */
export interface RunCache {
  /**
   * The value kept under a kind and a key, or `make()`'s, which is then kept unless `keep` says no. Either way the
   * value has been through JSON, so a build that made it and a build that read it hold the same.
   */
  get<T>(kind: string, key: string, make: () => Promise<T>, keep?: (value: T) => boolean): Promise<T>;
  /** Writes what was made to disk, and drops the oldest states past the few that are kept. */
  save(): void;
  /** How many values were read from the cache and how many were made. */
  readonly found: number;
  readonly made: number;
}

/** A value as JSON holds it: what a later build will read. */
const throughJson = <T>(value: T): T => (value === undefined ? value : JSON.parse(JSON.stringify(value)) as T);

/** A cache that keeps nothing: every value is made, and still passed through JSON as a kept one would be. */
export function noCache(): RunCache {
  let made = 0;
  return {
    async get(_kind, _key, make) { made += 1; return throughJson(await make()); },
    save() { /* nothing is kept */ },
    get found() { return 0; },
    get made() { return made; },
  };
}

/** The cache for one state of the things a run depends on, in a folder (the tests give their own). */
export function openCache(key: string, dir: string = CACHE_DIR): RunCache {
  const file = join(dir, `${key}.json`);
  let entries: Record<string, { value?: unknown }> = {};
  try {
    const read = JSON.parse(readFileSync(file, 'utf8')) as { key?: unknown; entries?: unknown };
    // A file that is not this state's (cut short, or copied under another name) is not read.
    if (read.key === key && read.entries && typeof read.entries === 'object') entries = read.entries as typeof entries;
  } catch { /* no cache yet, or one that cannot be read: everything is made */ }
  let found = 0;
  let made = 0;
  let changed = false;
  return {
    async get<T>(kind: string, name: string, make: () => Promise<T>, keep: (value: T) => boolean = () => true): Promise<T> {
      const id = `${kind} ${name}`;
      const kept = entries[id];
      if (kept) { found += 1; return throughJson(kept.value) as T; }
      made += 1;
      const value = throughJson(await make());
      if (keep(value)) { entries[id] = value === undefined ? {} : { value }; changed = true; }
      return throughJson(value);
    },
    save() {
      if (!changed) return;
      mkdirSync(dir, { recursive: true });
      // Written whole under another name, then moved into place: a build stopped half way leaves the old file.
      const partial = `${file}.${process.pid}.partial`;
      writeFileSync(partial, JSON.stringify({ key, entries }));
      renameSync(partial, file);
      changed = false;
      const others = readdirSync(dir).filter((name) => name.endsWith('.json') && name !== `${key}.json`)
        .map((name) => ({ name, at: statSync(join(dir, name)).mtimeMs })).sort((a, b) => b.at - a.at);
      for (const old of others.slice(KEPT - 1)) rmSync(join(dir, old.name), { force: true });
    },
    get found() { return found; },
    get made() { return made; },
  };
}
