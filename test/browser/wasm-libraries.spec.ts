// The tools on WebAssembly libraries loaded when they run (src/platform.ts `libraries`):
// camera RAW, HEIC, JPEG XL, JPEG 2000, OpenEXR and GIMP files, OpenCV.js, qpdf, and
// DjVu.js. Their worked examples run in this browser, and the large ones show real
// download progress. DjVu.js is GPL and served from /vendor/djvujs/ (vendor-build/ here,
// after node scripts/fetch-djvu.ts); without it the DjVu examples may skip.
import { existsSync } from 'node:fs';
import { AUDIO_MODEL_SETS } from '../../src/engines/audio-ai/models.ts';
import { DJVUJS_FILE, DJVUJS_VERSION } from '../../src/engines/djvu/version.ts';
import { LIBREDWG_FILES, LIBREDWG_VERSION, SOUNDFONT_FILE, SOUNDFONT_VERSION } from '../../src/engines/heavy/vendor.ts';
import { DBIP_INDEX, DBIP_VERSION } from '../../src/engines/developer/dbip.ts';
import { FONTTOOLS_VERSION, FONTTOOLS_WHEEL } from '../../src/engines/design/fonttools.ts';
import type { Route } from '@playwright/test';
import { expect, makePng, openPage, test } from './helpers.ts';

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

// A library that does not arrive is said in one fixed form (src/load-failure.ts). Each browser has its own words for a
// request that got no answer ("Failed to fetch" in Chrome, "NetworkError when attempting to fetch resource." in Firefox,
// "Load failed" in Safari), and none of them may reach the page: the sentences are pinned here letter for letter, and
// this test runs in all three browsers.
test('a library that does not arrive is said in the same words in every browser, and the next run asks for it again', async ({ page, problems }) => {
  test.setTimeout(120_000);
  // The browser's own console line for a request that failed or came back 404 or 503.
  problems.allow.push(/Failed to load resource|opencv/i);
  // Two files have this name: a few bytes of the page's own code that hold the library's address, and the library
  // (10 MB), which the page fetches. Only the library is stopped here.
  const OPENCV = /\/assets\/opencv-[^/]*\.js$/;
  const asked: string[] = [];
  let answer: (route: Route) => Promise<void> = (route) => route.abort();
  await page.route(OPENCV, async (route) => {
    if (route.request().resourceType() !== 'fetch') return route.continue();
    asked.push(route.request().url());
    return answer(route);
  });
  const output = page.getByLabel('Output');
  const run = async () => {
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(page.getByRole('status')).toHaveText(/Error|Done/, { timeout: 60_000 });
  };

  await openPage(page, '/perspective-correct');
  await page.getByLabel('input (required)').setInputFiles({ name: 'halves.png', mimeType: 'image/png', buffer: makePng(120, 80) });
  await page.getByLabel('Corners', { exact: true }).fill('10,10 110,10 110,70 10,70');
  // The request gets no answer.
  await run();
  await expect(output).toHaveText('OpenCV could not be downloaded: the connection failed; check your connection and try again');
  await expect(page.getByRole('status')).toHaveText('Error');

  // An answer that is not the file: the status is named in plain words, and the address is not printed.
  for (const [status, sentence] of [
    [404, 'OpenCV could not be downloaded: the file is missing from this site (status 404)'],
    [503, 'OpenCV could not be downloaded: the site had an error (status 503); try again in a few minutes'],
  ] as const) {
    answer = (route) => route.fulfill({ status, contentType: 'text/plain', body: 'no' });
    await run();
    await expect(output).toHaveText(sentence);
  }
  // Each run asked again: a failed download is not kept, so "try again" is true without reloading the page.
  expect(asked).toHaveLength(3);

  // With the request let through, the same page loads the library and runs the tool.
  answer = (route) => route.continue();
  await run();
  await expect(page.getByRole('status')).toHaveText(/Done/);
  await expect(output).not.toContainText('could not be');
  expect(asked).toHaveLength(4);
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

// window.gruntkitSelftest is declared where the page sets it.
import type {} from '../../web/src/selftest-page.ts';

// The converters on larger libraries (src/engines/heavy/): Assimp, Open CASCADE, LibreDWG, RNNoise and
// SpessaSynth, run in a worker. LibreDWG and the SoundFont come from /vendor/ (vendor-build/ here, after
// node scripts/fetch-libredwg.ts and node scripts/fetch-soundfont.ts); without them those examples skip.
const HAVE_LIBREDWG = existsSync(new URL(`../../vendor-build/libredwg/${LIBREDWG_VERSION}/${LIBREDWG_FILES.wasm.served}`, import.meta.url));
const HAVE_SOUNDFONT = existsSync(new URL(`../../vendor-build/soundfont/${SOUNDFONT_VERSION}/${SOUNDFONT_FILE.served}`, import.meta.url));
const HEAVY_TOOLS = ['fbx-to-glb', 'step-to-glb', 'dwg-to-dxf', 'noise-reduction', 'midi-to-mp3'];

test('the 3D, CAD and audio converters pass their worked examples in this browser, asking no other site', async ({ page, baseURL }) => {
  test.setTimeout(180_000);
  const elsewhere: string[] = [];
  const vendor: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/vendor/') && !url.pathname.startsWith('/vendor/ffmpeg/')) vendor.push(url.pathname);
    if (url.protocol.startsWith('http') && url.origin !== new URL(baseURL!).origin) elsewhere.push(request.url());
  });
  await page.addInitScript(() => {
    const seen: string[] = ((window as unknown as { statuses: string[] }).statuses = []);
    addEventListener('gruntkit:media', (event) => seen.push((event as CustomEvent<{ text: string }>).detail.text));
  });
  await page.goto(`/selftest/${HEAVY_TOOLS.join(',')}`);
  await page.waitForFunction(() => window.gruntkitSelftest?.done === true, null, { timeout: 170_000, polling: 500 });
  const results = await page.evaluate(() => window.gruntkitSelftest!.results as CaseResult[]);
  expect(new Set(results.map((r) => r.tool))).toEqual(new Set(HEAVY_TOOLS));
  const label = (r: CaseResult) => `${r.tool}#${r.index}${r.title ? ` (${r.title})` : ''}: ${r.problem}`;
  const allowed = (r: CaseResult) => /^skipped:/.test(r.problem ?? '') && ((!HAVE_LIBREDWG && r.tool === 'dwg-to-dxf') || (!HAVE_SOUNDFONT && r.tool === 'midi-to-mp3'));
  expect(results.filter((r) => !r.ok && !allowed(r)).map(label)).toEqual([]);
  expect(elsewhere, 'nothing is fetched from another site').toEqual([]);
  const statuses = await page.evaluate(() => (window as unknown as { statuses: string[] }).statuses);
  for (const what of ['Assimp', 'Open CASCADE', ...(HAVE_SOUNDFONT ? ['the SoundFont'] : [])]) {
    expect(statuses.some((text) => text.startsWith(`Downloading ${what} (once): `) && / MB…$/.test(text)), `${what} progress: ${statuses.join(' / ')}`).toBe(true);
  }
  if (HAVE_LIBREDWG) expect(vendor.filter((path) => path.startsWith('/vendor/libredwg/')).sort()).toEqual([`/vendor/libredwg/${LIBREDWG_VERSION}/libredwg-web.js`, `/vendor/libredwg/${LIBREDWG_VERSION}/libredwg-web.wasm.gz`]);
  if (HAVE_SOUNDFONT) expect(vendor.filter((path) => path.startsWith('/vendor/soundfont/')), 'the SoundFont is downloaded once').toHaveLength(1);
});

test('the converter pages load no library until a tool runs, and name the libraries and their licences', async ({ page }) => {
  const fetched: string[] = [];
  page.on('request', (request) => fetched.push(new URL(request.url()).pathname));
  for (const path of ['/fbx-to-glb', '/step-to-glb', '/dwg-to-dxf', '/noise-reduction', '/midi-to-mp3']) await openPage(page, path);
  expect(fetched.filter((path) => /assimp|occt|libredwg|rnnoise|spessasynth|soundfont|heavy-worker/i.test(path))).toEqual([]);
  await openPage(page, '/dwg-to-dxf');
  // The licence note under the agent box: the page's worked example may name the library too, in its result.
  await expect(page.locator('.agent-box .note').filter({ hasText: /LibreDWG \(GPL-3\.0-or-later\)/ })).toBeVisible();
  await openPage(page, '/midi-to-mp3');
  await expect(page.locator('.agent-box .note').filter({ hasText: /FluidR3Mono GM 2\.305 SoundFont/ })).toBeVisible();
});

// otf-to-ttf loads Pyodide and the fontTools wheel from this site, and ip-geolocation-offline the DB-IP
// tables from /vendor/dbip/ (vendor-build/ here, after scripts/fetch-fonttools.ts and scripts/fetch-dbip.ts).
const HAVE_DATA = existsSync(new URL(`../../vendor-build/dbip/${DBIP_VERSION}/${DBIP_INDEX.name}`, import.meta.url))
  && existsSync(new URL(`../../vendor-build/fonttools/${FONTTOOLS_VERSION}/${FONTTOOLS_WHEEL.name}`, import.meta.url));
const FONT_IP_TOOLS = ['xz-bz2-extract', 'font-subsetter', 'otf-to-ttf', 'ip-geolocation-offline'];

test('the XZ/BZ2, font and IP location examples pass in the browser without sending input anywhere', async ({ page, baseURL }) => {
  test.skip(!HAVE_DATA, 'run node scripts/fetch-fonttools.ts and node scripts/fetch-dbip.ts first');
  test.setTimeout(240_000);
  const elsewhere: string[] = [];
  const dbip: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith('http') && url.origin !== new URL(baseURL!).origin) elsewhere.push(request.url());
    if (url.pathname.startsWith('/vendor/dbip/')) dbip.push(`${url.pathname} ${request.headers().range ?? ''}`.trim());
  });
  await page.goto(`/selftest/${FONT_IP_TOOLS.join(',')}`);
  await page.waitForFunction(() => window.gruntkitSelftest?.done === true, null, { timeout: 220_000, polling: 500 });
  const results = await page.evaluate(() => window.gruntkitSelftest!.results as CaseResult[]);
  expect(new Set(results.map((r) => r.tool))).toEqual(new Set(FONT_IP_TOOLS));
  expect(results.filter((r) => !r.ok).map((r) => `${r.tool}#${r.index}${r.title ? ` (${r.title})` : ''}: ${r.problem}`)).toEqual([]);
  expect(elsewhere).toEqual([]);
  expect(dbip.some((line) => /city-ranges\.bin bytes=\d+-\d+$/.test(line))).toBe(true);
  expect(dbip.every((line) => !/8\.8\.8\.8|1\.1\.1\.1/.test(line))).toBe(true);
});

// The AI audio tools run ONNX Runtime Web in the converter worker with models from /vendor/ (vendor-build/
// here, after node scripts/fetch-audio-models.ts); without them the test is skipped.
const HAVE_AUDIO_MODELS = AUDIO_MODEL_SETS.every((set) => set.files.every((file) => existsSync(new URL(`../../vendor-build/${file.set}/${file.version}/${file.served}`, import.meta.url))));
const AUDIO_AI_TOOLS = ['vocal-remover', 'audio-to-midi', 'text-to-speech'];

test('the AI audio tools pass their worked examples in the browser, with download progress, asking no other site', async ({ page, baseURL }) => {
  test.skip(!HAVE_AUDIO_MODELS, 'run node scripts/fetch-audio-models.ts first');
  test.setTimeout(300_000);
  const elsewhere: string[] = [];
  const vendor: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith('http') && url.origin !== new URL(baseURL!).origin) elsewhere.push(request.url());
    if (/^\/vendor\/(?:basic-pitch|spleeter|kokoro|misaki)\//.test(url.pathname)) vendor.push(url.pathname);
  });
  await page.addInitScript(() => {
    const seen: string[] = ((window as unknown as { statuses: string[] }).statuses = []);
    addEventListener('gruntkit:media', (event) => seen.push((event as CustomEvent<{ text: string }>).detail.text));
  });
  await page.goto(`/selftest/${AUDIO_AI_TOOLS.join(',')}`);
  await page.waitForFunction(() => window.gruntkitSelftest?.done === true, null, { timeout: 290_000, polling: 1000 });
  const results = await page.evaluate(() => window.gruntkitSelftest!.results as CaseResult[]);
  expect(new Set(results.map((r) => r.tool))).toEqual(new Set(AUDIO_AI_TOOLS));
  expect(results.filter((r) => !r.ok).map((r) => `${r.tool}#${r.index}${r.title ? ` (${r.title})` : ''}: ${r.problem}`)).toEqual([]);
  expect(elsewhere, 'nothing is fetched from another site').toEqual([]);
  const statuses = await page.evaluate(() => (window as unknown as { statuses: string[] }).statuses);
  for (const what of ['ONNX Runtime', 'the Kokoro speech model', 'the Spleeter voice model']) {
    expect(statuses.some((text) => text.startsWith(`Downloading ${what} (once): `) && / MB…$/.test(text)), `${what} progress: ${statuses.slice(0, 40).join(' / ')}`).toBe(true);
  }
  expect(vendor.filter((path) => path.endsWith('model_quantized.onnx')), 'the speech model is downloaded once').toHaveLength(1);
  expect(vendor.some((path) => path.startsWith('/vendor/misaki/') && path.endsWith('gb_gold.json.gz')), 'the British dictionary for the British voice').toBe(true);
});

test('the AI audio pages load no model until a tool runs, and name the models and their licences', async ({ page }) => {
  const fetched: string[] = [];
  page.on('request', (request) => fetched.push(new URL(request.url()).pathname));
  for (const path of ['/vocal-remover', '/audio-to-midi', '/text-to-speech', '/karaoke-maker']) await openPage(page, path);
  expect(fetched.filter((path) => /onnx|ort-wasm|kokoro|spleeter|basic-pitch|misaki|heavy-worker/i.test(path))).toEqual([]);
  await openPage(page, '/text-to-speech');
  await expect(page.getByText(/Kokoro-82M v1\.0 by hexgrad \(Apache-2\.0, model and voices\)/)).toBeVisible();
  await openPage(page, '/vocal-remover');
  await expect(page.getByText(/its 2-stem model \(MIT licence\)/)).toBeVisible();
  await openPage(page, '/audio-to-midi');
  await expect(page.getByText(/by Spotify \(Apache-2\.0, code and model/)).toBeVisible();
});
