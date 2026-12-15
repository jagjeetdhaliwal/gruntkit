// Runs every tool's worked examples (src/examples/) on the Node platform.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { examples } from '../src/examples/index.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { selftest } from '../src/selftest.ts';
import { getTool, tools } from '../src/tools.ts';

test('every example names a registered tool', () => {
  assert.deepEqual(Object.keys(examples).filter((id) => !getTool(id)), []);
});

test('every example passes', async () => {
  const withExamples = tools.filter((tool) => examples[tool.id]?.length);
  // Without ffmpeg installed the media examples skip (test/media.test.ts reports that), and without pandoc the
  // document converters (test/pandoc.test.ts reports that); nothing else may.
  const engineMissing = (problem = '') => problem.startsWith('skipped:') && /\bffmpeg|\bffprobe|needs pandoc|needs DjVu\.js|needs the Firefox Translations models|needs LibreDWG|needs the General MIDI SoundFont|needs the fontTools|fontTools could not be started|needs the DB-IP Lite|needs the model [a-z0-9-]+ \(|model file [a-z0-9-]+\/\S+ could not be downloaded|for the AI image tools|needs (?:the (?:Basic Pitch|Spleeter|Kokoro)|Kokoro's|the (?:American|British) English pronunciation)/.test(problem);
  const failed = (await selftest(withExamples, await nodePlatform())).filter((result) => !result.ok && !engineMissing(result.problem));
  assert.deepEqual(failed.map((result) => `${result.tool}#${result.index}: ${result.problem}`), []);
});

test('every tool has an example', () => {
  assert.deepEqual(tools.filter((tool) => !examples[tool.id]?.length).map((tool) => tool.id), []);
});

test('a self-test that is told to stop runs no further example, and returns what it had', async () => {
  const some = ['base64-encode', 'text-stats', 'json-format'].map((id) => getTool(id)!);
  const total = some.reduce((sum, tool) => sum + examples[tool.id]!.length, 0);
  assert.ok(total > 4);
  const seen: string[] = [];
  // Asked before each example: true once three have reported.
  const results = await selftest(some, await nodePlatform(), (result) => seen.push(result.tool), () => seen.length >= 3);
  assert.equal(results.length, 3);
  assert.equal(seen.length, 3);
  // Stopped from the start: nothing runs.
  assert.deepEqual(await selftest(some, await nodePlatform(), undefined, () => true), []);
  // Not asked to stop: every example runs.
  assert.equal((await selftest(some, await nodePlatform())).length, total);
});
