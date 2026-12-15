// The cache of example runs a build may read (scripts/page-cache.ts). It must never hand back a result the tools
// would no longer give: its key moves with everything a run can depend on, what it hands back is what a build
// that ran the example would hold, and nothing but the page build opens it. Each test works in a folder of its
// own: the cache under .cache/ is never read here.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { CACHE_DIR, fingerprintOf, noCache, openCache } from '../scripts/page-cache.ts';

const scratch = mkdtempSync(join(tmpdir(), 'gruntkit-page-cache-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const VENDORED = new Date(Date.UTC(2020, 0, 1));
/** A small checkout: the files the key is made from, and some it is not. */
function checkout(name: string): string {
  const root = join(scratch, name);
  const put = (path: string, text: string) => { mkdirSync(join(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), text); };
  put('src/tools/a.ts', 'export const a = 1;');
  put('src/engines/deep/b.ts', 'export const b = 2;');
  put('src/examples/fixtures.ts', 'export const fixtures = {};');
  put('scripts/pinned.ts', 'export const BUILD_CLOCK = 1; export const BUILD_SEED = 2;');
  put('scripts/page-examples.ts', '// harness');
  put('scripts/page-samples.ts', '// samples');
  put('scripts/page-cache.ts', '// cache');
  put('scripts/page-samples/tone.aac.bin', 'sound');
  put('scripts/prerender.ts', '// the page builder');
  put('web/src/views.ts', '// what a page looks like');
  put('package-lock.json', '{"lockfileVersion":3}');
  put('node_modules/.package-lock.json', '{"packages":{}}');
  put('vendor-build/pandoc/1/pandoc.wasm', 'wasm');
  // vendor-build is told by each file's size and time, so the time is a fixed one here.
  utimesSync(join(root, 'vendor-build/pandoc/1/pandoc.wasm'), VENDORED, VENDORED);
  return root;
}
const program = (name: string, flag: string) => `${name} ${flag} version 1`;
const keyOf = (root: string, env: Record<string, string | undefined> = {}, said = program) => fingerprintOf(root, { env, program: said }).key;

test('the key moves when anything a run depends on does, and only then', () => {
  const root = checkout('key');
  const put = (path: string, text: string) => writeFileSync(join(root, path), text);
  const first = keyOf(root);
  assert.equal(keyOf(root), first, 'the same checkout gives the same key');
  assert.match(first, /^[0-9a-f]{32}$/);

  // What changes no run: the page builder, the site's own code, a variable the build reads for itself.
  put('scripts/prerender.ts', '// the page builder, changed');
  put('web/src/views.ts', '// changed');
  assert.equal(keyOf(root), first, 'a change to scripts/prerender.ts or web/ still finds every run');
  assert.equal(keyOf(root, { GRUNTKIT_DIST: 'dist-next', GRUNTKIT_EXAMPLES_REPORT: '/tmp/r.json', GRUNTKIT_NO_DOWNLOAD: '1', HOME: '/somewhere/else' }), first);

  // What can change a run: each moves the key, and moving it back gives the first key again.
  const moves = (what: string, change: () => void, undo: () => void) => {
    change();
    assert.notEqual(keyOf(root), first, what);
    undo();
    assert.equal(keyOf(root), first, `${what}, put back`);
  };
  moves('a tool', () => put('src/tools/a.ts', 'export const a = 3;'), () => put('src/tools/a.ts', 'export const a = 1;'));
  moves('an engine, however deep', () => put('src/engines/deep/b.ts', 'export const b = 3;'), () => put('src/engines/deep/b.ts', 'export const b = 2;'));
  moves('the samples the examples make', () => put('src/examples/fixtures.ts', 'export const fixtures = { png: 1 };'), () => put('src/examples/fixtures.ts', 'export const fixtures = {};'));
  moves('a new file in src', () => put('src/tools/new.ts', ''), () => rmSync(join(root, 'src/tools/new.ts')));
  moves('the pinned clock and seed', () => put('scripts/pinned.ts', 'export const BUILD_CLOCK = 9; export const BUILD_SEED = 2;'), () => put('scripts/pinned.ts', 'export const BUILD_CLOCK = 1; export const BUILD_SEED = 2;'));
  moves('the harness', () => put('scripts/page-examples.ts', '// harness 2'), () => put('scripts/page-examples.ts', '// harness'));
  moves('how a sample is chosen and checked', () => put('scripts/page-samples.ts', '// samples 2'), () => put('scripts/page-samples.ts', '// samples'));
  moves('the cache\'s own rules', () => put('scripts/page-cache.ts', '// cache 2'), () => put('scripts/page-cache.ts', '// cache'));
  moves('a checked-in sample\'s bytes', () => put('scripts/page-samples/tone.aac.bin', 'other sound'), () => put('scripts/page-samples/tone.aac.bin', 'sound'));
  moves('a new checked-in sample', () => put('scripts/page-samples/clip.avi.bin', 'film'), () => rmSync(join(root, 'scripts/page-samples/clip.avi.bin')));
  moves('the lock file', () => put('package-lock.json', '{"lockfileVersion":4}'), () => put('package-lock.json', '{"lockfileVersion":3}'));
  moves('what is installed', () => put('node_modules/.package-lock.json', '{"packages":{"x":{}}}'), () => put('node_modules/.package-lock.json', '{"packages":{}}'));

  // A file renamed with the same bytes is another checkout: paths are in the key.
  const renamed = checkout('renamed');
  assert.equal(keyOf(renamed), first, 'two checkouts with the same files give the same key');
  rmSync(join(renamed, 'src/tools/a.ts'));
  writeFileSync(join(renamed, 'src/tools/z.ts'), 'export const a = 1;');
  assert.notEqual(keyOf(renamed), first);

  // vendor-build is told by size and time, not read through: either moves the key.
  const wasm = join(root, 'vendor-build/pandoc/1/pandoc.wasm');
  utimesSync(wasm, new Date(Date.UTC(2021, 0, 1)), new Date(Date.UTC(2021, 0, 1)));
  assert.notEqual(keyOf(root), first, 'a rebuilt pandoc.wasm');
  utimesSync(wasm, VENDORED, VENDORED);
  assert.equal(keyOf(root), first);
  writeFileSync(wasm, 'wasm!');
  utimesSync(wasm, VENDORED, VENDORED);
  assert.notEqual(keyOf(root), first, 'a pandoc.wasm of another size');

  // The programs a run calls and the settings it reads.
  const base = keyOf(root);
  assert.notEqual(keyOf(root, {}, (name, flag) => (name === 'ffmpeg' ? 'ffmpeg version 2' : program(name, flag))), base, 'another FFmpeg');
  assert.notEqual(keyOf(root, {}, (name, flag) => (name === 'pandoc' ? 'none' : program(name, flag))), base, 'pandoc gone');
  assert.notEqual(keyOf(root, { GRUNTKIT_FFMPEG: '/opt/other/ffmpeg' }), base, 'FFmpeg named another way');
  assert.notEqual(keyOf(root, { GRUNTKIT_PANDOC_WASM: '/some/pandoc.wasm' }), base);
  assert.notEqual(keyOf(root, { GRUNTKIT_AI_MODELS: '/models' }), base, 'any setting of the tools\' own');
  assert.notEqual(keyOf(root, { LANG: 'de_DE.UTF-8' }), base);
  // Each part is named, so a build can say which one moved.
  assert.deepEqual(Object.keys(fingerprintOf(root, { env: {}, program }).parts), ['src', 'harness', 'installed', 'vendor', 'node', 'programs', 'settings']);
});

test('a kept value is the value a build that made it holds, and a build that reads it makes nothing', async () => {
  const dir = join(scratch, 'kept');
  const outcome = { ran: { text: 'Converted\n1 file', inputs: { input: [{ name: 'a.png', kind: 'PNG image', bytes: 235, facts: ['64 × 48 px'] }] }, outputs: [], random: false, chance: false, uses: { random: 0, unpinned: 0, clock: 0, network: 0, outside: 1, via: ['media'] }, left: undefined } };
  const cold = openCache('k1', dir);
  let runs = 0;
  const make = async () => { runs += 1; return outcome; };
  const made = await cold.get('run', 'tool {"a":1}', make);
  // Through JSON, as a later build will read it: no key that holds undefined, and no shared object to change.
  assert.deepEqual(made, JSON.parse(JSON.stringify(outcome)));
  assert.equal('left' in made.ran, false);
  assert.notEqual(made, outcome);
  assert.equal(await cold.get('refusal', 'tool {"b":2}', async () => null), null);
  assert.equal(await cold.get('is', 'png {"c":3}', async () => undefined), undefined);
  assert.equal(await cold.get('is', 'png {"d":4}', async () => false), false);
  // The same key again in one build is read, not made twice.
  assert.deepEqual(await cold.get('run', 'tool {"a":1}', make), made);
  assert.equal(runs, 1);
  assert.deepEqual([cold.made, cold.found], [4, 1]);
  cold.save();

  const warm = openCache('k1', dir);
  const read = await warm.get<typeof made>('run', 'tool {"a":1}', () => assert.fail('a kept run is not made again'));
  assert.equal(JSON.stringify(read), JSON.stringify(made), 'byte for byte what the first build held');
  // A build may change what it was handed without changing what the next asks for.
  read.ran.text = 'changed';
  assert.equal((await warm.get('run', 'tool {"a":1}', make)).ran.text, 'Converted\n1 file');
  assert.equal(await warm.get('refusal', 'tool {"b":2}', () => assert.fail('kept')), null);
  assert.equal(await warm.get('is', 'png {"c":3}', () => assert.fail('kept')), undefined, 'a kept "nothing" is still nothing, and still kept');
  assert.equal(await warm.get('is', 'png {"d":4}', () => assert.fail('kept')), false);
  // The kind is part of the key, and so is every character of the arguments.
  assert.equal(await warm.get('refusal', 'tool {"a":1}', async () => 'made'), 'made');
  assert.equal(await warm.get('run', 'tool {"a":2}', async () => 'made too'), 'made too');
  assert.deepEqual([warm.made, warm.found], [2, 5]);
});

test('a run that failed or lacked a program is not kept, and a throw keeps nothing', async () => {
  const dir = join(scratch, 'unsettled');
  const cache = openCache('k', dir);
  const settled = (done: { skip?: string }) => done.skip !== 'failed';
  assert.deepEqual(await cache.get('run', 'x', async () => ({ skip: 'failed' }), settled), { skip: 'failed' });
  assert.deepEqual(await cache.get('run', 'y', async () => ({ skip: 'depends on the date' }), settled), { skip: 'depends on the date' });
  await assert.rejects(cache.get('run', 'z', async () => { throw new Error('still running after 120 seconds'); }));
  cache.save();
  const next = openCache('k', dir);
  assert.deepEqual(await next.get('run', 'x', async () => ({ ran: true }), () => true), { ran: true }, 'tried again on the next build');
  assert.deepEqual(await next.get('run', 'y', () => assert.fail('kept')), { skip: 'depends on the date' });
  assert.equal(await next.get('run', 'z', async () => 'made'), 'made');
});

test('another state of the checkout reads nothing of this one, and a damaged file is not read', async () => {
  const dir = join(scratch, 'states');
  const one = openCache('state-one', dir);
  await one.get('run', 'x', async () => 'from state one');
  one.save();
  assert.equal(await openCache('state-two', dir).get('run', 'x', async () => 'made anew'), 'made anew');
  // A file copied under another state's name still says whose it is.
  writeFileSync(join(dir, 'state-three.json'), readFileSync(join(dir, 'state-one.json')));
  assert.equal(await openCache('state-three', dir).get('run', 'x', async () => 'made anew'), 'made anew');
  writeFileSync(join(dir, 'state-four.json'), '{"key":"state-four","entries":{"run x":{"value":"cut sh');
  assert.equal(await openCache('state-four', dir).get('run', 'x', async () => 'made anew'), 'made anew');
  // A build that made nothing new writes nothing.
  const before = readFileSync(join(dir, 'state-one.json'), 'utf8');
  const again = openCache('state-one', dir);
  await again.get('run', 'x', () => assert.fail('kept'));
  again.save();
  assert.equal(readFileSync(join(dir, 'state-one.json'), 'utf8'), before);
  assert.deepEqual(readdirSync(dir).filter((name) => name.includes('.partial')), [], 'nothing half written is left');
});

test('only the last few states are kept', async () => {
  const dir = join(scratch, 'pruned');
  for (let state = 1; state <= 7; state++) {
    const cache = openCache(`state-${state}`, dir);
    await cache.get('run', 'x', async () => state);
    cache.save();
    const at = new Date(Date.UTC(2026, 0, state));
    utimesSync(join(dir, `state-${state}.json`), at, at);
  }
  assert.deepEqual(readdirSync(dir).sort(), ['state-4.json', 'state-5.json', 'state-6.json', 'state-7.json']);
});

test('with no cache every value is made, and still passed through JSON', async () => {
  const cache = noCache();
  let runs = 0;
  const make = async () => { runs += 1; return { text: 'x', gone: undefined }; };
  assert.deepEqual(await cache.get('run', 'x', make), { text: 'x' });
  assert.equal('gone' in await cache.get('run', 'x', make), false);
  assert.equal(runs, 2);
  cache.save();
  assert.deepEqual([cache.made, cache.found], [2, 0]);
});

test('nothing but the page build opens the cache', () => {
  // The tests run the tools themselves. The page build is the one reader, a build that checks its examples reads
  // nothing, and a site built for the browser tests is built with the cache off.
  const mentions = (dir: string) => readdirSync(new URL(`../${dir}/`, import.meta.url), { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.(ts|mjs|js|sh)$/.test(name))
    .filter((name) => /from '[./]*(scripts\/)?page-cache\.ts'|import\([^)]*page-cache/.test(readFileSync(new URL(`../${dir}/${name}`, import.meta.url), 'utf8')))
    .map((name) => `${dir}/${name}`);
  assert.deepEqual(mentions('scripts'), ['scripts/prerender.ts']);
  assert.deepEqual(mentions('test'), ['test/page-cache.test.ts']);
  assert.deepEqual(mentions('src'), []);
  assert.deepEqual(mentions('web/src'), []);
  const build = readFileSync(new URL('../scripts/prerender.ts', import.meta.url), 'utf8');
  assert.match(build, /const cached = !CHECKED && process\.env\.GRUNTKIT_EXAMPLE_CACHE !== '0';/);
  assert.match(build, /const cache = state \? openCache\(state\.key\) : noCache\(\);/);
  assert.match(readFileSync(new URL('../playwright.config.ts', import.meta.url), 'utf8'), /env: \{ GRUNTKIT_EXAMPLE_CACHE: '0' \}/);
  // And it lives where git does not look.
  assert.ok(CACHE_DIR.endsWith(join('.cache', 'page-examples')));
  assert.ok(readFileSync(new URL('../.gitignore', import.meta.url), 'utf8').split('\n').includes('.cache'));
});
