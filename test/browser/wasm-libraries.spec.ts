// The tools on WebAssembly libraries loaded when they run (src/platform.ts `libraries`):
// camera RAW, HEIC, JPEG XL, JPEG 2000, OpenEXR and GIMP files, OpenCV.js, qpdf, and
// DjVu.js. Their worked examples run in this browser, and the large ones show real
// download progress. DjVu.js is GPL and served from /vendor/djvujs/ (vendor-build/ here,
// after node scripts/fetch-djvu.ts); without it the DjVu examples may skip.
import { existsSync } from 'node:fs';
import { DJVUJS_FILE, DJVUJS_VERSION } from '../../src/engines/djvu/version.ts';
import { expect, openPage, test } from './helpers.ts';

interface CaseResult { tool: string; index: number; title?: string; ok: boolean; problem?: string }

const HAVE_DJVU = existsSync(new URL(`../../vendor-build/djvujs/${DJVUJS_VERSION}/${DJVUJS_FILE}`, import.meta.url));
const TOOLS = ['raw-to-jpg', 'heic-to-png', 'heic-to-pdf', 'jxl-to-jpg', 'jpg-to-jxl', 'jp2-to-jpg', 'exr-to-png', 'xcf-to-png',
  'perspective-correct', 'panorama-stitch', 'image-deskew', 'pdf-deskew', 'pdf-linearize', 'djvu-to-pdf'];

test('the WebAssembly library tools pass their worked examples in this browser, loading the big libraries with progress', async ({ page, baseURL }) => {
  test.setTimeout(240_000);
  const elsewhere: string[] = [];
  const fetched: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    fetched.push(url.pathname);
    if (url.protocol.startsWith('http') && url.origin !== new URL(baseURL!).origin) elsewhere.push(request.url());
  });
  await page.addInitScript(() => {
    const seen: string[] = ((window as unknown as { statuses: string[] }).statuses = []);
    addEventListener('gruntkit:media', (event) => seen.push((event as CustomEvent<{ text: string }>).detail.text));
  });
  await page.goto(`/selftest/${TOOLS.join(',')}`);
  await page.waitForFunction(() => window.gruntkitSelftest?.done === true, null, { timeout: 220_000, polling: 500 });
  const results = await page.evaluate(() => window.gruntkitSelftest!.results as CaseResult[]);
  expect(new Set(results.map((r) => r.tool))).toEqual(new Set(TOOLS));
  const label = (r: CaseResult) => `${r.tool}#${r.index}${r.title ? ` (${r.title})` : ''}: ${r.problem}`;
  const allowed = (r: CaseResult) => !HAVE_DJVU && r.tool === 'djvu-to-pdf' && /^skipped:/.test(r.problem ?? '');
  expect(results.filter((r) => !r.ok && !allowed(r)).map(label)).toEqual([]);
  expect(elsewhere, 'nothing is fetched from another site').toEqual([]);

  const statuses = await page.evaluate(() => (window as unknown as { statuses: string[] }).statuses);
  for (const what of ['ImageMagick', 'OpenCV']) {
    expect(statuses.some((text) => text.startsWith(`Downloading ${what} (once): `) && / MB…$/.test(text)), `${what} progress: ${statuses.join(' / ')}`).toBe(true);
  }
  expect(fetched.filter((path) => /magick.*\.wasm$/.test(path)), 'ImageMagick is downloaded once').toHaveLength(1);
});

test('a tool page does not load its WebAssembly library until the tool runs', async ({ page }) => {
  const fetched: string[] = [];
  page.on('request', (request) => fetched.push(new URL(request.url()).pathname));
  for (const path of ['/perspective-correct', '/raw-to-jpg', '/pdf-linearize']) await openPage(page, path);
  expect(fetched.filter((path) => /opencv|magick|qpdf|djvu/i.test(path))).toEqual([]);
});

if (HAVE_DJVU) {
  test('DjVu.js comes from this site\'s /vendor/djvujs/ path, only when djvu-to-pdf runs', async ({ page }) => {
    test.setTimeout(60_000);
    const vendor: string[] = [];
    page.on('request', (request) => { if (request.url().includes('/vendor/')) vendor.push(new URL(request.url()).pathname); });
    await page.goto('/selftest/djvu-to-pdf');
    await page.waitForFunction(() => window.gruntkitSelftest?.done === true, null, { timeout: 50_000, polling: 250 });
    const results = await page.evaluate(() => window.gruntkitSelftest!.results as CaseResult[]);
    expect(results.filter((r) => !r.ok)).toEqual([]);
    expect([...new Set(vendor)]).toEqual([`/vendor/djvujs/${DJVUJS_VERSION}/${DJVUJS_FILE}`]);

    await openPage(page, '/djvu-to-pdf');
    await expect(page.getByText(/DjVu\.js [\d.]+ \(GPL-2\.0-or-later\)/)).toBeVisible();
    await expect(page.getByRole('link', { name: `DjVu.js ${DJVUJS_VERSION}` })).toHaveAttribute('href', /github\.com\/RussCoder\/djvujs\/tree\//);
  });
}

declare global {
  interface Window { gruntkitSelftest?: { done: boolean; results: unknown[] } }
}
