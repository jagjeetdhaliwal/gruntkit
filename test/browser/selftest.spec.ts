// Every tool's worked examples, run in this browser by the /selftest page.
import { existsSync } from 'node:fs';
import { AUDIO_MODEL_SETS } from '../../src/engines/audio-ai/models.ts';
import { FONTTOOLS_VERSION, FONTTOOLS_WHEEL } from '../../src/engines/design/fonttools.ts';
import { DBIP_INDEX, DBIP_VERSION } from '../../src/engines/developer/dbip.ts';
import { DJVUJS_FILE, DJVUJS_VERSION } from '../../src/engines/djvu/version.ts';
import { LIBREDWG_FILES, LIBREDWG_VERSION, SOUNDFONT_FILE, SOUNDFONT_VERSION } from '../../src/engines/heavy/vendor.ts';
import { PANDOC_VERSION, PANDOC_WASM_FILE } from '../../src/engines/pandoc/version.ts';
import { MODELS_VERSION } from '../../src/engines/language/translate-models.ts';
import { MODELS as AI_MODELS, storedName, type AiModel } from '../../src/engines/vision-ai/models.ts';
import { expect, test } from './helpers.ts';

interface CaseResult { tool: string; index: number; title?: string; ok: boolean; problem?: string }

// What a browser engine genuinely cannot do. Anything else that skips is a failure.
// (None today: WebP and AVIF that a canvas cannot write go to the WebAssembly encoders in web/src/wasm-encode.ts.)
// The document converters skip when pandoc.wasm has not been fetched into vendor-build/ (node scripts/fetch-pandoc.ts),
// which is where vite preview serves it from; djvu-to-pdf likewise without DjVu.js (node scripts/fetch-djvu.ts).
// The offline translator skips the same way without vendor-build/translate-models/ (node scripts/fetch-translation-models.ts).
const ENGINE_LIMITS: RegExp[] = [
  ...existsSync(new URL(`../../vendor-build/pandoc/${PANDOC_VERSION}/${PANDOC_WASM_FILE}`, import.meta.url)) ? [] : [/needs pandoc/],
  ...existsSync(new URL(`../../vendor-build/djvujs/${DJVUJS_VERSION}/${DJVUJS_FILE}`, import.meta.url)) ? [] : [/DjVu\.js could not be/],
  ...existsSync(new URL(`../../vendor-build/translate-models/${MODELS_VERSION}/vocab.esen.spm.gz`, import.meta.url)) ? [] : [/translation model could not be downloaded/],
  ...existsSync(new URL(`../../vendor-build/libredwg/${LIBREDWG_VERSION}/${LIBREDWG_FILES.wasm.served}`, import.meta.url)) ? [] : [/LibreDWG.* could not be downloaded/],
  ...existsSync(new URL(`../../vendor-build/soundfont/${SOUNDFONT_VERSION}/${SOUNDFONT_FILE.served}`, import.meta.url)) ? [] : [/the SoundFont could not be downloaded/],
  // The AI image tools' models: each tool's examples skip when its model is not in vendor-build/.
  ...(Object.values(AI_MODELS) as AiModel[]).filter((model) => !model.files.every((file) => existsSync(new URL(`../../vendor-build/${model.name}/${model.version}/${storedName(file)}`, import.meta.url))))
    .map((model) => new RegExp(`model file ${model.name}/\\S+ could not be downloaded`)),
  ...existsSync(new URL(`../../vendor-build/fonttools/${FONTTOOLS_VERSION}/${FONTTOOLS_WHEEL.name}`, import.meta.url)) ? [] : [/needs fontTools, which could not be loaded/],
  ...existsSync(new URL(`../../vendor-build/dbip/${DBIP_VERSION}/${DBIP_INDEX.name}`, import.meta.url)) ? [] : [/needs the DB-IP Lite/],
  ...AUDIO_MODEL_SETS.every((set) => set.files.every((file) => existsSync(new URL(`../../vendor-build/${file.set}/${file.version}/${file.served}`, import.meta.url))))
    ? [] : [/(?:Basic Pitch|Spleeter|Kokoro|pronunciation dictionary).* could not be downloaded/],
];

test('every worked example passes in this browser', async ({ page }, info) => {
  // The AI image tools' examples run real models (on WebAssembly in a headless browser), which adds a few minutes.
  test.setTimeout(480_000);
  await page.goto('/selftest');
  await page.waitForFunction(() => window.gruntkitSelftest?.done === true, null, { timeout: 460_000, polling: 500 });
  const results = await page.evaluate(() => window.gruntkitSelftest!.results as CaseResult[]);
  expect(results.length).toBeGreaterThan(900);

  const label = (r: CaseResult) => `${r.tool}#${r.index}${r.title ? ` (${r.title})` : ''}: ${r.problem}`;
  const skipped = results.filter((r) => !r.ok && r.problem?.startsWith('skipped:'));
  const failed = results.filter((r) => !r.ok && !r.problem?.startsWith('skipped:'));
  for (const r of skipped) info.annotations.push({ type: 'selftest skip', description: `${r.tool}#${r.index}: ${r.problem!.slice('skipped: '.length)}` });
  console.log(`${info.project.name}: ${results.length} examples, ${results.length - failed.length - skipped.length} passed, ${failed.length} failed, ${skipped.length} skipped`);

  expect(failed.map(label), 'failed examples').toEqual([]);
  expect(skipped.filter((r) => !ENGINE_LIMITS.some((limit) => limit.test(r.problem!))).map(label), 'skips that are not known engine limits').toEqual([]);
  await expect(page.getByRole('status')).toContainText(/\d+ passed, 0 failed/);
});

test('typescript-check passes its worked examples with TypeScript 5.9, fetching only from this site', async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const elsewhere: string[] = [];
  const libs: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith('http') && url.origin !== new URL(baseURL!).origin) elsewhere.push(request.url());
    if (url.pathname.startsWith('/typescript-lib/')) libs.push(url.pathname.split('/').pop()!);
  });
  await page.goto('/selftest/typescript-check');
  await page.waitForFunction(() => window.gruntkitSelftest?.done === true, null, { timeout: 110_000, polling: 250 });
  const results = await page.evaluate(() => window.gruntkitSelftest!.results as CaseResult[]);
  expect(results.length).toBeGreaterThan(5);
  expect(results.filter((r) => !r.ok).map((r) => `#${r.index} (${r.title}): ${r.problem}`)).toEqual([]);
  expect(elsewhere).toEqual([]);
  // Only the lib files the options call for, each fetched once: never the whole set.
  expect(libs).toContain('lib.es2022.full.d.ts');
  expect(libs).toContain('lib.dom.d.ts');
  expect(new Set(libs).size).toBe(libs.length);
  expect(libs.length).toBeLessThan(90);
});

test('the typescript-check page runs TypeScript 5.9 and says so', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/typescript-check');
  await page.getByLabel('input', { exact: true }).fill("const port: number = '8080';\n");
  await page.getByRole('button', { name: 'Run typescript-check' }).click();
  await expect(page.getByLabel('Output')).toHaveText("1 error in 1 file (TypeScript 5.9.3, strict)\n\ninput.ts:1:7 error TS2322: Type 'string' is not assignable to type 'number'.", { timeout: 45_000 });
});

declare global {
  interface Window { gruntkitSelftest?: { done: boolean; results: unknown[] } }
}

test('the symbolic maths, SQL and jq tools pass their worked examples here, in workers and WebAssembly', async ({ page }) => {
  test.setTimeout(120_000);
  const ids = ['derivative-calculator', 'integral-calculator', 'limit-calculator', 'simplify-expression', 'sql-query', 'jq-filter', 'amortization-schedule', 'feet-inches-to-cm'];
  await page.goto(`/selftest/${ids.join(',')}`);
  await page.waitForFunction(() => window.gruntkitSelftest?.done === true, null, { timeout: 110_000, polling: 250 });
  const results = await page.evaluate(() => window.gruntkitSelftest!.results as CaseResult[]);
  expect(new Set(results.map((r) => r.tool))).toEqual(new Set(ids));
  expect(results.filter((r) => !r.ok).map((r) => `${r.tool}#${r.index}: ${r.problem}`)).toEqual([]);
});
