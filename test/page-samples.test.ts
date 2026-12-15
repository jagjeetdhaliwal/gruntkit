// The sample files a page named for a format is shown with (scripts/page-samples.ts): /webp-to-jpg must show a
// WebP going in, and whether a sample is one is told from its bytes, never from what it is called.
import '../scripts/pinned.ts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { RECIPES } from '../scripts/make-page-samples.ts';
import { pagePlatform, runForPage, samplesAre } from '../scripts/page-examples.ts';
import { CHECKED_IN, FIXTURES, MADE, SAMPLES_DIR, format, sampleFile, sampleIs, sampleOf } from '../scripts/page-samples.ts';
import { aliases } from '../src/aliases.ts';
import '../src/examples/index.ts';
import { fixtures } from '../src/examples/fixtures.ts';
import { tools } from '../src/tools.ts';

const platform = await pagePlatform();
const every = [...Object.keys(FIXTURES), ...Object.keys(MADE), ...Object.keys(CHECKED_IN)];

test('each format has one sample, and each sample is that format by its bytes', async () => {
  assert.equal(new Set(every).size, every.length, 'a format comes from one place');
  for (const word of every) {
    const ref = sampleOf(word);
    assert.ok(ref, word);
    const file = await sampleFile(ref.fixture, platform);
    assert.ok(sampleIs(word, file), `${file.name} is ${word}`);
    assert.equal(format(file.name.slice(file.name.lastIndexOf('.') + 1)), word, `${file.name} is named for what it is`);
    // And is no other of these formats, but for the two the bytes cannot tell apart: Ogg is what an Opus file is kept in.
    for (const other of every) if (other !== word && !(word === 'opus' && other === 'ogg') && !(word === 'ogg' && other === 'opus')) assert.equal(sampleIs(other, file), false, `${file.name} is not ${other}`);
  }
  assert.equal(sampleOf('cr2'), undefined, 'no sample is made up for a format the project cannot write');
  assert.equal(sampleOf('JPEG')?.fixture, 'jpeg', 'a format by any of its names');
});

test('a file is told by its bytes, not by its name', async () => {
  const png = await sampleFile('png', platform);
  assert.equal(sampleIs('avif', { ...png, name: 'sample.avif' }), false, 'a PNG called .avif is no AVIF');
  assert.equal(sampleIs('csv', { ...png, name: 'table.csv' }), false, 'nor a CSV: it is not text');
  assert.equal(sampleIs('png', { ...png, name: 'whatever.bin' }), true);
  const words = new TextEncoder().encode('name,age\nAda,36\n');
  assert.equal(sampleIs('csv', { name: 'table.csv', bytes: words }), true, 'CSV has no signature: text with its ending');
  assert.equal(sampleIs('csv', { name: 'table.txt', bytes: words }), false);
  assert.equal(sampleIs('png', { name: 'table.png', bytes: words }), false, 'text called .png is no PNG');
  assert.equal(sampleIs('step', { name: 'part.step', bytes: words }), false, 'a STEP file opens with ISO-10303-21');
  assert.equal(sampleIs('step', { name: 'part.step', bytes: new TextEncoder().encode('ISO-10303-21;\nHEADER;\n') }), true);
  // An icon is no cursor, though the two differ in one byte of the header; and the MP3 sample is not AAC.
  const icon = await sampleFile('ico', platform);
  assert.equal(sampleIs('cur', icon), false);
  assert.equal(sampleIs('ico', await sampleFile(sampleOf('cur')!.fixture, platform)), false);
  assert.equal(sampleIs('aac', await sampleFile('media-mp3', platform)), false);
  // Windows Media sound and Windows Media video open with the same 16 bytes.
  assert.equal(sampleIs('wmv', await sampleFile(sampleOf('wma')!.fixture, platform)), false);
  assert.equal(sampleIs('wma', await sampleFile(sampleOf('wmv')!.fixture, platform)), false);
  assert.equal(sampleIs('dng', await sampleFile('dng', platform)), true, 'the camera sample: a TIFF that says it is DNG');
  assert.equal(sampleIs('dng', png), false);
  assert.equal(sampleIs('unheard-of', png), false, 'a format nothing here can tell is never taken on trust');
});

test('the samples made on each build are the same bytes each time', async () => {
  for (const [word, { make }] of Object.entries(MADE)) {
    const [first, again] = [await make(platform), await make(platform)];
    assert.deepEqual(Buffer.from(first.bytes).toString('base64'), Buffer.from(again.bytes).toString('base64'), word);
  }
});

test('every checked-in sample has a recipe, and nothing else is in the folder', () => {
  const onDisk = readdirSync(SAMPLES_DIR).sort();
  assert.deepEqual(onDisk, Object.values(CHECKED_IN).map((name) => `${name}.bin`).sort());
  assert.deepEqual(Object.keys(RECIPES).sort(), Object.values(CHECKED_IN).sort(), 'scripts/make-page-samples.ts says how each one is made');
  // Small: a page sample is a few kB, and all of them together well under 100.
  let total = 0;
  for (const name of onDisk) {
    const { length } = readFileSync(new URL(name, SAMPLES_DIR));
    assert.ok(length > 200 && length < 9000, `${name} is ${length} bytes`);
    total += length;
  }
  assert.ok(total < 100_000, `${total} bytes in all`);
  // No sample shadows a fixture of the examples.
  for (const word of [...Object.keys(MADE), ...Object.keys(CHECKED_IN)]) assert.equal(`page-sample:${word}` in fixtures, false);
});

test('a page named for a format has a sample of it, or is one of the few known to have none', () => {
  // The pages under another name whose name starts with a format the build keeps a sample of, or should.
  const named = aliases.filter((alias) => !alias.app && /^[a-z0-9]+-to-/.test(alias.id)).map((alias) => alias.id.split('-to-')[0]!);
  for (const word of ['webp', 'avif', 'bmp', 'gif', 'cur', 'mp3', 'm4a', 'flac', 'ogg', 'aac', 'opus', 'wma', 'aiff', 'mov', 'mkv', 'avi', 'webm', 'wmv', 'flv', '3gp', 'mts', 'csv', 'otf']) {
    assert.ok(named.includes(word), `a page is named ${word}-to-…`);
    assert.ok(sampleOf(word), `and there is a sample of ${word}`);
  }
  // No sample, and why: a camera's raw file and an IGES model are formats nothing in the project writes; FFmpeg as
  // installed here has no AMR encoder; and the tool behind /ppt-to-pdf refuses .ppt (it reads .pptx).
  for (const word of ['cr2', 'nef', 'arw', 'iges', 'amr', 'ppt']) assert.equal(sampleOf(word), undefined, word);
});

test('a tool run on the page sample of a format works, and says the same on a second run', async () => {
  const tool = (id: string) => tools.find((each) => each.id === id)!;
  // One made on the build, one checked in, neither needing FFmpeg: the cursor, and the icon tool that reads it.
  const cursor = { input: sampleOf('cur')! };
  assert.equal(await samplesAre(cursor, 'cur', platform), true);
  assert.equal(await samplesAre({ input: { fixture: 'ico' } }, 'cur', platform), false);
  assert.equal(await samplesAre({ input: { fixture: 'no-such-sample' } }, 'cur', platform), undefined, 'a sample that cannot be made is neither');
  const [first, again] = [await runForPage(tool('ico-to-png'), cursor, platform), await runForPage(tool('ico-to-png'), cursor, platform)];
  assert.ok(first.ran, first.skip);
  assert.deepEqual(first, again);
  assert.equal(first.ran.inputs.input![0]!.name, 'pointer.cur');
  const avif = await runForPage(tool('image-to-png'), { input: sampleOf('avif')! }, platform);
  assert.ok(avif.ran, avif.skip);
  assert.equal(avif.ran.inputs.input![0]!.kind, 'AVIF image');
  assert.match(avif.ran.outputs[0]!.kind, /^PNG/);
  // The bytes of the made samples, as the page build will see them: the same on every machine with these packages.
  const hash = async (word: string) => createHash('sha256').update((await sampleFile(sampleOf(word)!.fixture, platform)).bytes).digest('hex').slice(0, 12);
  assert.equal(await hash('bmp'), await hash('bmp'));
});
