// Every tool's worked examples, run in this browser by the /selftest page.
import { expect, test } from './helpers.ts';

interface CaseResult { tool: string; index: number; title?: string; ok: boolean; problem?: string }

// What a browser engine genuinely cannot do. Anything else that skips is a failure.
// (None today: WebP and AVIF that a canvas cannot write go to the WebAssembly encoders in web/src/wasm-encode.ts.)
const ENGINE_LIMITS: RegExp[] = [];

test('every worked example passes in this browser', async ({ page }, info) => {
  test.setTimeout(240_000);
  await page.goto('/selftest');
  await page.waitForFunction(() => window.gruntkitSelftest?.done === true, null, { timeout: 220_000, polling: 500 });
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

declare global {
  interface Window { gruntkitSelftest?: { done: boolean; results: unknown[] } }
}
