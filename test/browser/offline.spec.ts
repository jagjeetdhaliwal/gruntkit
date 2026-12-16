// The service worker that keeps used pages for offline use (web/src/offline-sw.ts), run in the browser: a page used
// once opens again without a connection, an address never opened shows the offline page with the kept pages, a new
// build's worker takes the copies over into its own cache, "Your data" lists and clears them, and a page from a
// build without the worker's marker turns it off. Every other spec runs with service workers blocked
// (playwright.config.ts); this one allows them.
import type { BrowserContext, Page } from '@playwright/test';
import { expect, openPage, test } from './helpers.ts';

test.use({ serviceWorkers: 'allow' });

// Offline, a request the page makes for a file nobody kept fails, and the browser says so in the console.
const OFFLINE_NOISE = [/Failed to load resource/, /ERR_INTERNET_DISCONNECTED/, /net::ERR_FAILED/, /NetworkError/, /Load failed/];
/**
 * Playwright's offline mode does not reach the requests a service worker makes in Firefox: the worker's fetch still
 * gets its answer from the network, so the tests that need the network gone run in Chromium and WebKit.
 */
const OFFLINE_IN_WORKER = (browserName: string) => browserName !== 'firefox';
const NO_OFFLINE_IN_FIREFOX = 'Playwright\'s offline mode does not reach a service worker\'s own requests in Firefox';

/** What the worker keeps, read from its own index as "Your data" reads it: each kept page, and whether every file it names is kept. */
async function keptState(page: Page): Promise<{ caches: string[]; pages: Record<string, { html: number; complete: boolean; files: number }> }> {
  return page.evaluate(async () => {
    const names = await caches.keys();
    const pages: Record<string, { html: number; complete: boolean; files: number }> = {};
    const files = names.includes('gruntkit-offline-files-v1') ? await caches.open('gruntkit-offline-files-v1') : undefined;
    for (const name of names.filter((each) => each.startsWith('gruntkit-offline-pages-'))) {
      const hit = await (await caches.open(name)).match('/__offline/index.json');
      if (!hit) continue;
      const index = await hit.json() as { pages: Record<string, { html: number; refs: string[]; files: string[] }> };
      for (const [path, kept] of Object.entries(index.pages)) {
        const present = await Promise.all(kept.refs.map(async (ref) => !!(await files?.match(ref))));
        pages[path] = { html: kept.html, complete: present.every(Boolean), files: kept.files.length };
      }
    }
    return { caches: names.filter((name) => name.startsWith('gruntkit-offline-')).sort(), pages };
  });
}

/** Waits until the worker controls the page and keeps `path` whole: its HTML and every file its HTML names. */
async function untilKept(page: Page, path: string): Promise<void> {
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 20_000 }).toBe(true);
  await expect.poll(async () => {
    const kept = (await keptState(page)).pages[path];
    return !!kept && kept.html > 0 && kept.complete;
  }, { timeout: 30_000 }).toBe(true);
}

/** The build name the served worker carries. */
async function buildOf(context: BrowserContext, baseURL: string): Promise<string> {
  const response = await context.request.get(`${baseURL}/sw.js`);
  return /var BUILD = "([0-9a-f]{12})"/.exec(await response.text())![1]!;
}

/** Counts the words of a line with the word counter, which runs as the text changes. */
async function useTextStats(page: Page): Promise<void> {
  await page.getByLabel('Input (required)').fill('one two three four');
  await expect(page.getByText('Words', { exact: true }).locator('xpath=preceding-sibling::*[1]')).toHaveText('4');
}

test('a tool used once opens and runs again without a connection', async ({ page, context, problems, browserName }) => {
  test.skip(!OFFLINE_IN_WORKER(browserName), NO_OFFLINE_IN_FIREFOX);
  problems.allow.push(...OFFLINE_NOISE);
  // The first visit loads before the worker is there: the page tells it, once it controls the page, what it used.
  await openPage(page, '/text-stats');
  await untilKept(page, '/text-stats');
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('main h1')).toContainText('Word and Character Counter');
  await expect(page.locator('main .prerendered')).toHaveCount(0);
  await useTextStats(page);
  // An app too: reached by a link, so its HTML was fetched by the page and kept beside its code.
  await context.setOffline(false);
  await page.goto('/');
  await page.evaluate(() => { const link = document.createElement('a'); link.href = '/stopwatch'; link.textContent = 'go'; document.querySelector('main')!.append(link); link.click(); });
  await expect(page.getByRole('timer', { name: 'Elapsed time' })).toBeVisible();
  await untilKept(page, '/stopwatch');
  await context.setOffline(true);
  await page.goto('/stopwatch');
  const display = page.getByRole('timer', { name: 'Elapsed time' });
  await expect(display).toHaveText('00:00.00');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(display).not.toHaveText('00:00.00');
  await context.setOffline(false);
});

test('offline, a page never opened shows the offline page, which lists the pages kept', async ({ page, context, problems, browserName }) => {
  test.skip(!OFFLINE_IN_WORKER(browserName), NO_OFFLINE_IN_FIREFOX);
  problems.allow.push(...OFFLINE_NOISE);
  await openPage(page, '/stopwatch');
  await untilKept(page, '/stopwatch');
  await context.setOffline(true);
  await page.goto('/json-formatter');
  await expect(page.locator('h1')).toHaveText('You are offline');
  await expect(page.getByText('/json-formatter could not be loaded, and this browser has no copy of it.')).toBeVisible();
  const kept = page.getByRole('link', { name: 'Stopwatch' });
  await expect(kept).toHaveAttribute('href', '/stopwatch');
  // It claims nothing it has not kept: the page asked for is not listed.
  await expect(page.getByRole('link', { name: /JSON/ })).toHaveCount(0);
  await kept.click();
  await expect(page.getByRole('timer', { name: 'Elapsed time' })).toHaveText('00:00.00');
  await context.setOffline(false);
});

test('a new build\'s worker carries the pages an older build kept into its own cache, and deletes the old one', async ({ page, context, baseURL, problems, browserName }) => {
  // The older build's copy holds only the files its HTML names; offline, the page also asks for a font its styles
  // name, which WebKit reports as an error of the page.
  problems.allow.push(...OFFLINE_NOISE, /^page error: \/localhost:\d+\/fonts\//);
  // The page registers the worker only when the test says, so that the older build's copies are in place first.
  await context.addInitScript(() => {
    const container = navigator.serviceWorker;
    const register = container.register.bind(container);
    (window as unknown as { registerNow: () => Promise<unknown> }).registerNow = () => register('/sw.js', { updateViaCache: 'none' });
    container.register = () => new Promise(() => undefined);
  });
  await openPage(page, '/agents');
  // What an older build's worker left: /stopwatch, with the files its HTML names, in the cache named by that build,
  // and a file no kept page uses.
  await page.evaluate(async () => {
    const html = await (await fetch('/stopwatch', { headers: { Accept: 'text/html' } })).text();
    // The files the worker keeps with a page (refsIn in offline-rules.ts): its scripts, styles, fonts, icons and manifest.
    const refs = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="(\/[^"]+)"/g)].map((match) => match[1]!)
      .filter((ref) => /^\/(?:assets|fonts)\/|^\/[^/]+\.(?:webmanifest|png|ico|svg)$/.test(ref));
    const pages = await caches.open('gruntkit-offline-pages-000000000000');
    const files = await caches.open('gruntkit-offline-files-v1');
    const sizes: Record<string, number> = {};
    for (const ref of refs) {
      const response = await fetch(ref);
      const blob = await response.blob();
      await files.put(ref, new Response(blob, { headers: response.headers }));
      sizes[ref] = blob.size;
    }
    await files.put('/assets/left-over-AAAAAAAA.js', new Response('// from a build no kept page uses'));
    sizes['/assets/left-over-AAAAAAAA.js'] = 32;
    await pages.put('/stopwatch', new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
    const index = { version: 1, build: '000000000000', pages: { '/stopwatch': { title: 'Stopwatch – Free Online · Gruntkit', at: Date.now(), html: html.length, refs, files: refs } }, files: sizes };
    await pages.put('/__offline/index.json', new Response(JSON.stringify(index), { headers: { 'Content-Type': 'application/json' } }));
  });
  const build = await buildOf(context, baseURL!);
  await page.evaluate(() => (window as unknown as { registerNow: () => Promise<unknown> }).registerNow());
  await expect.poll(async () => (await keptState(page)).caches, { timeout: 20_000 }).toEqual(['gruntkit-offline-files-v1', `gruntkit-offline-pages-${build}`]);
  const kept = (await keptState(page)).pages['/stopwatch'];
  expect(kept?.html).toBeGreaterThan(0);
  expect(kept?.complete).toBe(true);
  await expect.poll(() => page.evaluate(async () => !!(await caches.match('/assets/left-over-AAAAAAAA.js', { cacheName: 'gruntkit-offline-files-v1' })))).toBe(false);

  // The carried copy opens offline, though this browser never opened it while the worker was there.
  if (!OFFLINE_IN_WORKER(browserName)) return;
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.goto('/stopwatch');
  const display = page.getByRole('timer', { name: 'Elapsed time' });
  await expect(display).toHaveText('00:00.00');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(display).not.toHaveText('00:00.00');
  await context.setOffline(false);
});

test('"Your data" lists the kept pages and clears them', async ({ page }) => {
  await openPage(page, '/stopwatch');
  await untilKept(page, '/stopwatch');
  await page.locator('a[href="/your-data"]').first().click();
  await expect(page.locator('main h1')).toHaveText('Your data');
  const section = page.locator('#kept-offline');
  const row = section.locator('.kept-row').filter({ has: page.getByRole('link', { name: 'Stopwatch', exact: true }) });
  await expect(row).toBeVisible();
  await expect(row.locator('.kept-size')).toHaveText('/stopwatch');
  await expect(section).toContainText(/\d+ pages? kept, [\d.]+ (?:KB|MB) with the files they use\./);
  await page.getByRole('button', { name: 'Clear offline copies' }).click();
  await expect(page.getByText('The offline copies were deleted. Pages you open from now on are kept again.')).toBeVisible();
  await expect(section).toContainText('No pages are kept in this browser.');
  await expect(row).toHaveCount(0);
  const state = await keptState(page);
  expect(Object.values(state.pages).filter((kept) => kept.html > 0)).toEqual([]);
  expect(state.pages['/stopwatch']).toBeUndefined();
});

test('"Your data" turns keeping off, which deletes the copies and keeps none until it is turned on', async ({ page }) => {
  await openPage(page, '/stopwatch');
  await untilKept(page, '/stopwatch');
  await openPage(page, '/your-data');
  const keep = page.getByLabel('Keep the pages I open for offline use');
  await expect(keep).toBeChecked();
  await keep.uncheck();
  await expect(page.getByText('Pages are no longer kept, and the offline copies were deleted.')).toBeVisible();
  await expect(page.locator('#kept-offline')).toContainText('No pages are kept: keeping is turned off in this browser.');
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
  // A page opened now registers no worker and is not kept, and the choice outlives "Erase all".
  await openPage(page, '/timer');
  await page.waitForTimeout(500);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
  await openPage(page, '/your-data');
  await page.getByRole('button', { name: 'Erase all' }).click();
  await page.getByRole('button', { name: 'Yes, erase everything' }).click();
  await openPage(page, '/your-data');
  await expect(page.getByLabel('Keep the pages I open for offline use')).not.toBeChecked();
  // Turned on again, the worker comes back.
  await page.getByLabel('Keep the pages I open for offline use').check();
  await expect(page.getByText('Pages you open from now on are kept for offline use.')).toBeVisible();
  await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(1);
});

test('a page served without the marker, as by a build from before the worker, turns the worker off', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'Playwright routes a service worker\'s own requests in Chromium only');
  await openPage(page, '/stopwatch');
  await untilKept(page, '/stopwatch');
  // Without its script too, so that only the worker can act on the missing marker (the page's script would also
  // take the worker away: offline.ts).
  await context.route('**/json-formatter', async (route) => {
    const served = await route.fetch();
    const html = (await served.text()).replace(/<meta name="gruntkit-offline" content="keep">/, '').replace(/<script type="module"[^>]*><\/script>|<link rel="modulepreload"[^>]*>/g, '');
    await route.fulfill({ response: served, body: html });
  });
  await page.goto('/json-formatter');
  await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length), { timeout: 20_000 }).toBe(0);
  expect((await keptState(page)).caches).toEqual([]);
});
