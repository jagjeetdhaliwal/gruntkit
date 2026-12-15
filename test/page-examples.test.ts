// The worked examples a page is built with (scripts/page-examples.ts, scripts/pinned.ts): the same source must
// give the same page on every build, so nothing a page shows may follow the clock or chance without saying so.
// These hold the harness to that: it counts every draw of a random number and every read of the clock, answers
// each from a fixed value, and no example of any tool comes out differently unless the harness saw why.
//
// First, before any tool's code loads: the stand-ins go in as this module loads.
import { pinned, BUILD_CLOCK, BUILD_SEED, OTHER_CLOCK } from '../scripts/pinned.ts';
import assert from 'node:assert/strict';
import nodeCrypto, { randomBytes, randomFillSync, randomInt, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { fileNote, pagePlatform, playSeconds, refusalForPage, runForPage, samplesOf, takesFixture } from '../scripts/page-examples.ts';
import { examples } from '../src/examples/index.ts';
import { runTool, type Args, type Tool } from '../src/registry.ts';
import { tools } from '../src/tools.ts';

const platform = await pagePlatform();
const tool = (id: string): Tool => tools.find((each) => each.id === id) ?? assert.fail(`no tool ${id}`);

const draws = () => [
  Math.random(), [...crypto.getRandomValues(new Uint8Array(4))].join(','), crypto.randomUUID(),
  randomBytes(4).toString('hex'), randomUUID(), randomInt(1000), randomInt(5, 10), [...randomFillSync(new Uint8Array(3))].join(','),
  nodeCrypto.randomBytes(2).toString('hex'), nodeCrypto.webcrypto.getRandomValues(new Uint16Array(2)).join(','),
];

test('a pinned run answers every draw of a random number from the fixed sequence, and counts it', async () => {
  const first = await pinned(draws);
  const again = await pinned(draws);
  assert.equal(first.uses.random, 10, 'Math.random, the crypto global, and node:crypto by name and as a module');
  assert.deepEqual(first.value, again.value, 'the same seed gives the same numbers');
  assert.deepEqual(first.uses, { random: 10, unpinned: 0, clock: 0, network: 0, outside: 0 });
  const other = await pinned(draws, { seed: BUILD_SEED + 1 });
  assert.notDeepEqual(other.value, first.value, 'another seed gives other numbers');
  // Turned over: each number x is 1 - x (to the last bit), each byte b is 255 - b.
  const plain = await pinned(() => [Math.random(), ...crypto.getRandomValues(new Uint8Array(8))]);
  const mirrored = await pinned(() => [Math.random(), ...crypto.getRandomValues(new Uint8Array(8))], { mirrored: true });
  assert.ok(Math.abs(plain.value![0]! + mirrored.value![0]! - 1) < 1e-9);
  assert.deepEqual(mirrored.value!.slice(1), plain.value!.slice(1).map((byte) => 255 - byte));
  for (const value of [...(first.value as unknown[]), ...(other.value as unknown[])]) assert.ok(value !== undefined && value !== '');
  const int = first.value![6] as number;
  assert.ok(int >= 5 && int < 10, 'randomInt keeps to its range');
  assert.match(first.value![2] as string, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, 'a version 4 UUID');
  // A function taken before the run and called in it is still counted: a library keeps what it took.
  const held = crypto.getRandomValues.bind(crypto);
  assert.equal((await pinned(() => held(new Uint8Array(2)))).uses.random, 1);
  // Outside a pinned run everything is the real thing again.
  assert.notEqual(crypto.randomUUID(), crypto.randomUUID());
  assert.notEqual(randomBytes(8).toString('hex'), randomBytes(8).toString('hex'));
  assert.ok(Math.abs(Date.now() - BUILD_CLOCK) > 60_000);
});

test('a pinned run holds the clock still and counts each read of it', async () => {
  const run = await pinned(() => [Date.now(), new Date().toISOString(), Date(), new Date(0).toISOString(), new Date(2020, 1, 2).getMonth(), new Date() instanceof Date, new Date('2024-03-01T00:00:00Z').getTime()]);
  assert.deepEqual(run.value, [BUILD_CLOCK, '2026-01-15T10:20:30.000Z', 'Thu Jan 15 2026 10:20:30 GMT+0000 (Coordinated Universal Time)', '1970-01-01T00:00:00.000Z', 1, true, 1709251200000]);
  assert.equal(run.uses.clock, 4, 'Date.now(), new Date(), Date() and the new Date() tested: a date made from a value is no read of the clock');
  assert.equal((await pinned(() => new Date().getFullYear(), { at: OTHER_CLOCK })).value, 2032);
  // The second instant differs from the first in every field a result could show.
  const [a, b] = [new Date(BUILD_CLOCK), new Date(OTHER_CLOCK)];
  for (const part of ['getUTCFullYear', 'getUTCMonth', 'getUTCDate', 'getUTCDay', 'getUTCHours', 'getUTCMinutes', 'getUTCSeconds'] as const) assert.notEqual(a[part](), b[part](), part);
  assert.equal(process.env.TZ, 'UTC', 'one time zone for every build, wherever it is made');
});

test('a pinned run has no network, says so, and says when randomness is the platform\'s own', async () => {
  const fetched = await pinned(() => fetch('https://example.com/').then(() => 'reached', (error: unknown) => String(error)));
  assert.match(fetched.value!, /pages are built without the network/);
  assert.equal(fetched.uses.network, 1);
  const key = await pinned(async () => (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])).privateKey.type);
  assert.equal(key.value, 'private');
  assert.equal(key.uses.unpinned, 1, 'a key made inside the platform cannot be answered from the sequence: it is counted as such');
  const digest = await pinned(() => crypto.subtle.digest('SHA-256', new Uint8Array(3)));
  assert.deepEqual(digest.uses, { random: 0, unpinned: 0, clock: 0, network: 0, outside: 0 }, 'a hash draws nothing');
  // An error is handed back with what the work used, and one run at a time.
  const failed = await pinned(() => { Math.random(); throw new Error('no'); });
  assert.equal((failed.error as Error).message, 'no');
  assert.equal(failed.uses.random, 1);
  await pinned(async () => { await assert.rejects(pinned(() => 1), /already under way/); });
});

const run = async (id: string, args: Record<string, unknown>) => runForPage(tool(id), args, platform);

test('a tool that draws lots is shown as one result of many, the same one on every build', async () => {
  for (const [id, args] of [['random-picker', { input: 'Ada\nAlan\nGrace', count: 2 }], ['coin-flip', { count: 1 }], ['dice-roller', { input: 'd20' }], ['shuffle-lines', { input: 'a\nb\nc\nd' }], ['uuid-generate', {}]] as const) {
    const first = await run(id, args);
    const again = await run(id, args);
    assert.ok(first.ran && again.ran, `${id} runs`);
    assert.ok(first.ran.random && first.ran.uses.random > 0, `${id} is seen drawing random numbers`);
    assert.ok(first.ran.chance, `${id}: its result follows them, so a page says it is one of many`);
    assert.equal(first.ran.text, again.ran.text, `${id} gives the same result on every build`);
  }
  // One flip of a coin: two builds agreeing proves nothing (they agree half the time by chance); the count does.
  const flip = await run('coin-flip', { count: 1 });
  assert.ok(flip.ran?.chance);
});

test('a tool that draws nothing, or draws only for what no page shows, is shown as its answer', async () => {
  const counted = await run('text-stats', { input: 'hello world' });
  assert.ok(counted.ran && !counted.ran.random && !counted.ran.chance);
  assert.deepEqual(counted.ran.uses, { random: 0, unpinned: 0, clock: 0, network: 0, outside: 0 });
  // An encrypted PDF has a random salt inside: its bytes differ on every run, its name, size and report do not.
  const locked = await run('pdf-protect', { input: { fixture: 'pdf' }, userPassword: 'open-sesame' });
  assert.ok(locked.ran, 'pdf-protect runs');
  assert.ok(locked.ran.random && !locked.ran.chance, 'it draws random numbers, and what a page shows does not follow them');
  assert.match(locked.ran.inputs.input![0]!.kind, /^PDF/);
  assert.equal(locked.ran.outputs.length, 1);
});

test('an example that follows the date, makes a key, or needs what the build leaves out is not shown', async () => {
  const today = await run('todays-date', { timeZone: 'UTC' });
  assert.equal(today.skip, 'depends on the date');
  const keys = await run('key-pair-generator', {});
  assert.equal(keys.skip, 'random in a way that cannot be pinned');
  // A date that is given, not read, is no reason to leave an example out.
  const given = await run('add-days', { input: '2024-01-31', amount: 1, unit: 'months' });
  assert.ok(given.ran && !given.ran.chance, 'add-days from a given date');
  // No models, no exchange rates, no breach list: such an example says what it needs and is counted, never run.
  assert.equal(platform.inference, undefined);
  assert.equal(platform.exchangeRates, undefined);
  assert.equal(platform.pwnedRange, undefined);
  assert.equal(process.env.GRUNTKIT_NO_DOWNLOAD, '1', 'a build downloads nothing');
});

test('a refusal a page quotes is the tool\'s own, and only one that is the same on every build', async () => {
  const refused = await refusalForPage(tool('number-base-converter'), { input: '19', from: 8 }, platform);
  assert.equal(typeof refused?.message, 'string');
  assert.ok(refused!.message.length > 0);
  // As plain data, so a build that reads it from the cache of example runs holds what the build that made it held.
  assert.deepEqual(JSON.parse(JSON.stringify(refused)), refused);
  // A refusal of one field says which, and whether it was left empty: the page words it as the form does.
  const empty = await refusalForPage(tool('image-resize'), {}, platform);
  assert.deepEqual(empty?.field, { key: 'input', empty: true });
  assert.equal(await refusalForPage(tool('text-stats'), { input: 'fine' }, platform), undefined, 'an example that runs is no refusal');
  assert.equal(await refusalForPage(tool('alt-text-generator'), { input: { fixture: 'portrait' } }, platform), undefined, 'a missing runtime is not the tool refusing');
});

test('what a page says of a file is read from the file', async () => {
  const wav = new Uint8Array(44 + 16000);
  const view = new DataView(wav.buffer);
  const ascii = (at: number, text: string) => { for (let i = 0; i < text.length; i++) wav[at + i] = text.charCodeAt(i); };
  ascii(0, 'RIFF'); view.setUint32(4, 36 + 16000, true); ascii(8, 'WAVE'); ascii(12, 'fmt '); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, 8000, true); view.setUint32(28, 16000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  ascii(36, 'data'); view.setUint32(40, 16000, true);
  assert.equal(playSeconds(wav), 1, '16,000 bytes at 16,000 bytes a second');
  assert.equal(playSeconds(new Uint8Array(100)), undefined);
  assert.equal(playSeconds(new TextEncoder().encode('RIFF????WAVEnothing more')), undefined, 'a header cut short gives no length, not a wrong one');
  const note = await fileNote({ name: 'tone.wav', type: 'audio/wav', bytes: wav });
  assert.deepEqual(note, { name: 'tone.wav', kind: 'WAV audio', bytes: 16044, facts: ['1.0 s'] });
  assert.deepEqual(await fileNote({ name: 'notes.txt', type: 'text/plain', bytes: new TextEncoder().encode('one\ntwo\nthree\n') }), { name: 'notes.txt', kind: 'Plain text', bytes: 14, facts: ['3 lines'] });
  assert.deepEqual(await fileNote({ name: 'x.bin', type: 'application/octet-stream', bytes: new Uint8Array([0, 1, 2, 255]) }), { name: 'x.bin', kind: '', bytes: 4 });
  // The site's own samples: a PDF says its pages, a picture its pixels.
  const samples = await samplesOf({ input: { fixture: 'pdf' }, images: [{ fixture: 'png' }, { fixture: 'jpeg' }], level: 'x' }, platform);
  assert.deepEqual(Object.keys(samples), ['input', 'images'], 'only the arguments that are files');
  assert.match(samples.input![0]!.kind, /^PDF/);
  assert.match(samples.input![0]!.facts![0]!, /^\d+ pages?$/);
  assert.equal(samples.images!.length, 2);
  for (const picture of samples.images!) assert.match(picture.facts![0]!, /^\d+ × \d+ px$/);
  assert.ok(takesFixture({ input: { fixture: 'pdf' } }) && takesFixture({ inputs: [{ fixture: 'pdf' }] }) && !takesFixture({ input: 'pdf' }));
});

// ----- every example of every tool -----

/** What a run gave, as far as a page could show it. */
const outcome = (done: Awaited<ReturnType<typeof pinned<Awaited<ReturnType<typeof runTool>>>>>): string =>
  'error' in done ? `error: ${done.error instanceof Error ? done.error.message : String(done.error)}` : JSON.stringify([done.value!.text, (done.value!.files ?? []).map((file) => [file.name, file.type, file.bytes.length])]);

test('no example gives another result on another run unless the harness saw it draw a number or read the clock', async () => {
  // Each example that takes no sample file is run at one instant with one sequence, then at another instant with
  // another sequence. If the harness counted no draw and no read of the clock, the two must agree: a difference
  // means a source of chance or time it does not see, and a page built with it would differ from build to build.
  // (Examples with sample files are run by the build itself; GRUNTKIT_CHECK_EXAMPLES=1 runs those that call a
  // program twice.) A cheap call outside this thread is run twice as it is: nothing in it can be counted.
  const CHEAP_OUTSIDE = /^(jq|stylesheets|symbolic|typescriptCheck|regexTimer)\b/;
  // Without the programs and heavy libraries (FFmpeg, pandoc, speech, translation): their examples say what they
  // need and are passed over here, which keeps this to seconds.
  const { media: _media, pandoc: _pandoc, heavy: _heavy, fontTools: _fonts, translator: _translator, grammar: _grammar, ...quick } = platform;
  let checked = 0;
  let random = 0;
  let clock = 0;
  const unseen: string[] = [];
  for (const each of tools) {
    for (const example of examples[each.id] ?? []) {
      const args = example.args as Record<string, unknown>;
      if (takesFixture(args) || Object.entries(args).some(([key, value]) => each.params[key]?.online && value)) continue;
      const first = await pinned(() => runTool(each, args as Args, quick));
      if (first.uses.network > 0 || first.uses.unpinned > 0) continue;
      if (first.uses.random > 0) random += 1;
      if (first.uses.clock > 0) clock += 1;
      if (first.uses.random > 0 || first.uses.clock > 0) continue;
      if (first.uses.outside > 0 && !first.uses.via!.every((what) => CHEAP_OUTSIDE.test(what))) continue;
      const second = await pinned(() => runTool(each, args as Args, quick), { at: OTHER_CLOCK, seed: 0x5eed });
      checked += 1;
      if (outcome(first) !== outcome(second)) unseen.push(`${each.id} ${JSON.stringify(args).slice(0, 120)}`);
    }
  }
  assert.deepEqual(unseen, [], 'these examples differ between two runs, and the harness counted no reason why');
  assert.ok(checked > 1500, `${checked} examples were run twice`);
  assert.ok(random > 20 && clock > 10, `the harness sees the tools that draw (${random} examples) and that read the clock (${clock})`);
});

test('no tool reads the time or draws a number by a road the harness does not watch', () => {
  // The stand-ins cover Date, Math.random, the crypto global and node:crypto. These would go round them.
  const UNWATCHED = /performance\.now\(|performance\.timeOrigin|process\.hrtime|process\.uptime\(|Temporal\.Now|\bos\.uptime\(|Intl\.DateTimeFormat\([^)]*\)\.format\(\)/;
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.ts') && UNWATCHED.test(readFileSync(path, 'utf8'))) found.push(path);
    }
  };
  walk(new URL('../src/engines', import.meta.url).pathname);
  assert.deepEqual(found, []);
});
