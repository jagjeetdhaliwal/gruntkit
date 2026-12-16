// The site's own features: the ⌘K palette and AI search, the drop box, favourites,
// recent tools, the theme, the sidebar, the Your data page, section pages and tools
// that run as you type.
import { readdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import type { Page, Request } from '@playwright/test';
import { writeCfb } from '../../src/engines/files/cfb.ts';
import { listed, type Index } from '../../web/src/index-rows.ts';
import { LIST_FAILED, LIST_LOADING } from '../../web/src/search-box.ts';
import { download, expect, makePdf, makePng, openPage, test } from './helpers.ts';

const palette = (page: Page) => page.getByRole('dialog', { name: 'Search tools' });
const paletteInput = (page: Page) => palette(page).getByRole('combobox', { name: 'Search tools' });
const stored = (page: Page, key: string) => page.evaluate((name) => localStorage.getItem(`gruntkit:v1:${name}`), key);

/** Every call to /api/search the page makes. */
function watchSearch(page: Page): Request[] {
  const seen: Request[] = [];
  page.on('request', (request) => { if (new URL(request.url()).pathname === '/api/search') seen.push(request); });
  return seen;
}

test('the palette opens with Ctrl+K and "/", ranks as you type and works with the keyboard', async ({ page }) => {
  const calls = watchSearch(page);
  await openPage(page, '/agents');
  await page.keyboard.press('Control+k');
  await expect(palette(page)).toBeVisible();
  const input = paletteInput(page);
  await expect(input).toBeFocused();
  await input.pressSequentially('webp to png');
  const options = palette(page).getByRole('option');
  await expect(options.first()).toHaveAttribute('data-id', 'webp-to-png');
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  await expect(input).toHaveAttribute('aria-expanded', 'true');
  await expect(input).toHaveAttribute('aria-activedescendant', (await options.first().getAttribute('id'))!);
  // The last option always asks our search service on purpose.
  await expect(options.last()).toHaveText(/Describe it, and we’ll find the tool.*your words go to our search service, never your files/);

  await page.keyboard.press('ArrowDown');
  await expect(options.first()).toHaveAttribute('aria-selected', 'false');
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(input).toHaveAttribute('aria-activedescendant', (await options.nth(1).getAttribute('id'))!);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp'); // Wraps round to the last option.
  await expect(options.last()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/webp-to-png');
  await expect(palette(page)).toBeHidden();
  await expect(page.locator('main h1')).toHaveText('WebP to PNG Converter');

  // "/" opens it too, Escape closes it and gives focus back.
  await page.locator('main h1').click();
  await page.keyboard.press('/');
  await expect(palette(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(palette(page)).toBeHidden();
  // Typing "/" into a field types it.
  await openPage(page, '/text-stats');
  await page.getByLabel('Input (required)').pressSequentially('a/b');
  await expect(page.getByLabel('Input (required)')).toHaveValue('a/b');
  await expect(palette(page)).toBeHidden();

  // With the mouse: the search field in the top bar, then a click on a match.
  await page.getByRole('button', { name: /Search \d+ tools/ }).click();
  await paletteInput(page).fill('merge pdf');
  // One row per tool: the "Merge PDF" name and the tool it opens are not listed twice.
  await expect(palette(page).getByRole('option', { name: /Merge PDF/ })).toHaveCount(1);
  await palette(page).getByRole('option', { name: /Merge PDF/ }).click();
  await expect(page).toHaveURL(/\/(merge-pdf|pdf-merge)$/);
  expect(calls, 'typing never calls AI search').toEqual([]);
});

// ----- suggestions from our search service (/api/search, mocked) -----

const hero = (page: Page) => page.getByRole('combobox', { name: 'Type a tool, or describe the job' });
const suggestions = (page: Page) => page.getByRole('group', { name: 'Suggested by our search service' });
const answer = (...ids: string[]) => ({ json: { query: 'x', results: ids.map((id, i) => ({ id, score: 0.9 - i / 10 })) } });
/** Longer than the pause before a query is sent (700 ms), to show that none was. */
const PAST_PAUSE = 1200;

test('short queries, and longer ones with strong local matches, never leave the device', async ({ page }) => {
  const calls = watchSearch(page);
  // A tool that is not among the local matches for "make it smaller", so the suggestion is shown.
  await page.route('**/api/search', (route) => route.fulfill(answer('image-resize')));
  await openPage(page, '/');
  for (const query of ['resize', 'merge pdf', 'make it smaller', 'webp to png', 'json to csv']) {
    await hero(page).fill(query);
    await expect(page.locator('#ask-list').getByRole('option').last()).toHaveText(/Describe it/);
    await page.waitForTimeout(PAST_PAUSE);
    if (query === 'make it smaller') {
      // Three words that match no tool well: these are sent. Reset for the rest.
      await expect(suggestions(page)).toBeVisible();
      expect(calls).toHaveLength(1);
      calls.length = 0;
      continue;
    }
    expect(calls, query).toEqual([]);
    await expect(suggestions(page), query).toHaveCount(0);
  }
});

test('a described job asks once after a pause, and shows suggestions under the local matches', async ({ page }) => {
  const calls = watchSearch(page);
  await page.route('**/api/search', (route) => route.fulfill(answer('image-compress', 'no-such-tool', 'image-resize', 'exif-remover')));
  await openPage(page, '/');
  const query = 'my holiday photo is too big to email';
  await hero(page).fill(query);
  await page.waitForTimeout(300);
  expect(calls, 'nothing is sent before the pause').toEqual([]);
  await expect(suggestions(page)).toBeVisible();
  await expect.poll(() => calls.length).toBe(1);
  expect(calls[0]!.method()).toBe('POST');
  expect(calls[0]!.postDataJSON()).toEqual({ query });
  // Best match first; unknown ids are dropped.
  await expect(suggestions(page).getByRole('option')).toHaveText([/Compress Image\s*Best match.*image-compress/, /Resize Image.*image-resize/, /EXIF Remover.*exif-remover/]);
  await expect(page.getByRole('status').filter({ hasText: 'suggestions' })).toHaveText('3 suggestions from our search service.');
  // The "describe it" row stays last.
  await expect(page.locator('#ask-list').getByRole('option').last()).toHaveText(/Describe it/);

  // The same words again (in any case or spacing) are not sent twice.
  await hero(page).fill('');
  await hero(page).fill('My holiday  photo is too big to EMAIL');
  await expect(suggestions(page).getByRole('option')).toHaveCount(3);
  await page.waitForTimeout(300);
  expect(calls).toHaveLength(1);

  await suggestions(page).getByRole('option', { name: /Compress Image/ }).click();
  await expect(page).toHaveURL('/image-compress');
});

test('of up to 8 ids from the search service, pages that are not tools are dropped and at most 5 tools show, in order', async ({ page }) => {
  // Section pages (images, security, pdf) come back from the service as well.
  await page.route('**/api/search', (route) => route.fulfill(answer('image-compress', 'images', 'image-resize', 'security', 'exif-remover', 'pdf', 'image-to-webp', 'remove-metadata')));
  await openPage(page, '/');
  await hero(page).fill('my holiday photo is too big to email');
  await expect(suggestions(page).getByRole('option')).toHaveText([
    /Compress Image\s*Best match.*image-compress/, /Resize Image.*image-resize/, /EXIF Remover.*exif-remover/, /Image to WebP.*image-to-webp/, /Remove Metadata.*remove-metadata/,
  ]);
  // Only five even when more tools come back.
  await page.unroute('**/api/search');
  await page.route('**/api/search', (route) => route.fulfill(answer('images', 'image-crop', 'image-rotate', 'pdf', 'image-flip', 'image-to-png', 'image-to-jpg', 'image-resize')));
  await hero(page).fill('my holiday picture is far too large');
  const ids = page.locator('#ask-list [role="group"] [role="option"]');
  await expect(ids).toHaveCount(5);
  expect(await ids.evaluateAll((els) => els.map((el) => el.getAttribute('data-id')))).toEqual(['image-crop', 'image-rotate', 'image-flip', 'image-to-png', 'image-to-jpg']);
});

test('only the latest query’s suggestions are shown', async ({ page }) => {
  const calls = watchSearch(page);
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/search', async (route) => {
    const { query } = route.request().postDataJSON() as { query: string };
    if (query.startsWith('first')) {
      await held;
      // The page gave up on this request; answering it may fail.
      await route.fulfill(answer('pdf-merge', 'pdf-split')).catch(() => {});
    } else await route.fulfill(answer('image-crop'));
  });
  await openPage(page, '/');
  await page.keyboard.press('Control+k');
  await paletteInput(page).fill('first slow question about nothing');
  await expect.poll(() => calls.length).toBe(1);
  await expect(palette(page).getByText('Searching…')).toBeVisible();
  await paletteInput(page).fill('second quick question about nothing');
  await expect(suggestions(page).getByRole('option')).toHaveText([/Crop Image/]);
  release();
  await page.waitForTimeout(500);
  await expect(suggestions(page).getByRole('option')).toHaveText([/Crop Image/]);
  expect(calls).toHaveLength(2);
});

test('when the search service fails, one quiet line says so and the local matches stay', async ({ page, problems }) => {
  problems.allow.push(/503|429|Failed to load resource|NetworkError|net::/);
  const calls = watchSearch(page);
  const failures = [
    (route: import('@playwright/test').Route) => route.fulfill({ status: 503, json: { error: 'AI search is not set up on this site yet.' } }),
    (route: import('@playwright/test').Route) => route.fulfill({ status: 429, headers: { 'Retry-After': '30' }, json: { error: 'Too many searches. Try again in 30 seconds.' } }),
    (route: import('@playwright/test').Route) => route.abort('failed'),
  ];
  let next = 0;
  await page.route('**/api/search', (route) => failures[next++ % failures.length]!(route));
  await openPage(page, '/');
  await page.keyboard.press('Control+k');
  for (const [i, query] of ['make it smaller', 'shrink a pdf', 'count words in text'].entries()) {
    await paletteInput(page).fill(query);
    await expect(suggestions(page).getByText(/Our search service is unavailable right now/)).toBeVisible();
    expect(calls).toHaveLength(i + 1);
    await expect(palette(page).getByRole('status').filter({ hasText: 'unavailable' }).first()).toHaveText(/^Our search service is unavailable/);
    await expect(palette(page).getByRole('alert')).toHaveCount(0);
    await expect(palette(page).getByRole('option').first()).not.toHaveText(/Describe it/);
  }
  // Asking on purpose tries a failed query again.
  await paletteInput(page).press('ArrowUp');
  await paletteInput(page).press('Enter');
  await expect.poll(() => calls.length).toBe(4);
});

test('choosing “Describe it” asks at once, for a query of any length, and keeps the active option', async ({ page }) => {
  const calls = watchSearch(page);
  await page.route('**/api/search', (route) => route.fulfill(answer('image-resize', 'image-crop', 'image-compress')));
  await openPage(page, '/');
  await page.keyboard.press('Control+k');
  await paletteInput(page).fill('resize');
  const options = palette(page).getByRole('option');
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  const local = await palette(page).locator('#palette-list > [role="option"]').evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.id));
  expect(local).toContain('image-resize');
  await paletteInput(page).press('ArrowUp'); // To the last option.
  const ask = options.last();
  await expect(ask).toHaveAttribute('aria-selected', 'true');
  await paletteInput(page).press('Enter');
  await expect(suggestions(page).getByRole('option').first()).toBeVisible();
  expect(calls).toHaveLength(1);
  expect(calls[0]!.postDataJSON()).toEqual({ query: 'resize' });
  // Tools already among the local matches are not repeated.
  // A CSS locator: evaluateAll on the role-based one crashes Playwright's Firefox page.
  const shown = await palette(page).locator('[role="group"] [role="option"]').evaluateAll((els) => els.map((el) => el.getAttribute('data-id')));
  expect(shown.every((id) => id !== null && !local.includes(id))).toBe(true);
  expect(shown).toContain('image-crop');
  // The answer did not move the active option.
  await expect(ask).toHaveAttribute('aria-selected', 'true');
  await expect(paletteInput(page)).toHaveAttribute('aria-activedescendant', (await ask.getAttribute('id'))!);

  // From the hero box too, shown in its own list.
  await page.keyboard.press('Escape');
  await hero(page).fill('crop');
  await page.locator('#ask-list').getByRole('option', { name: /Describe it/ }).click();
  await expect(page.locator('#ask-list').getByRole('group', { name: 'Suggested by our search service' }).getByRole('option').first()).toBeVisible();
  expect(calls).toHaveLength(2);
  await expect(palette(page)).toBeHidden();
});

test('the arrow keys move through local matches and suggestions as one list', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/search', async (route) => { await held; await route.fulfill(answer('image-compress', 'image-resize')); });
  await openPage(page, '/');
  await page.keyboard.press('Control+k');
  const input = paletteInput(page);
  await input.fill('count words in text');
  await expect(palette(page).getByText('Searching…')).toBeVisible();
  const local = palette(page).locator('#palette-list > [role="option"]:not([data-id="__ask"])');
  const count = await local.count();
  expect(count).toBeGreaterThan(1);
  await input.press('ArrowDown');
  await expect(local.nth(1)).toHaveAttribute('aria-selected', 'true');
  release();
  await expect(suggestions(page).getByRole('option')).toHaveCount(2);
  // Arriving suggestions did not steal or reset the active option.
  await expect(local.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(input).toHaveAttribute('aria-activedescendant', (await local.nth(1).getAttribute('id'))!);
  // On down past the local matches, into the suggestions, then the last row.
  for (let i = 1; i < count; i++) await input.press('ArrowDown');
  const ai = suggestions(page).getByRole('option');
  await expect(ai.first()).toHaveAttribute('aria-selected', 'true');
  await expect(input).toHaveAttribute('aria-activedescendant', (await ai.first().getAttribute('id'))!);
  await input.press('ArrowDown');
  await expect(ai.nth(1)).toHaveAttribute('aria-selected', 'true');
  await input.press('ArrowDown');
  await expect(palette(page).getByRole('option').last()).toHaveAttribute('aria-selected', 'true');
  await input.press('ArrowUp');
  await expect(ai.nth(1)).toHaveAttribute('aria-selected', 'true');
  await input.press('Enter');
  await expect(page).toHaveURL('/image-resize');
  await expect(palette(page)).toBeHidden();
});

test('the drop box suggests tools for a PNG and opens one with the file loaded', async ({ page }) => {
  await openPage(page, '/');
  await page.getByLabel('File to look at').setInputFiles({ name: 'halves.png', mimeType: 'image/png', buffer: makePng(120, 80) });
  const chips = page.getByRole('group', { name: 'Tools for halves.png' });
  await expect(page.locator('#drop-out')).toContainText('halves.png: PNG image, ');
  await expect(chips.getByRole('button')).toHaveText(['Make it smaller', 'Convert to JPG', 'Remove location data', 'Crop', 'Resize', 'Convert to WebP', 'Inspect the file', 'Checksum']);
  await chips.getByRole('button', { name: 'Convert to JPG' }).click();
  await expect(page).toHaveURL('/image-to-jpg');
  await expect(page.locator('main')).toContainText('Loaded halves.png');
  // The file was handed over in memory, not through the address.
  expect(page.url()).not.toContain('halves');
  expect(await page.getByLabel('Input (required)').evaluate((input: HTMLInputElement) => [...input.files!].map((file) => file.name))).toEqual(['halves.png']);
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  const file = await download(page, () => page.getByRole('link', { name: /^Download halves\.jpg/ }).click());
  expect(file.bytes.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
});

test('the drop box knows a PDF by its bytes, whatever its name, and opens a PDF tool with it', async ({ page }) => {
  await openPage(page, '/');
  // No .pdf extension and no type: only the content says what it is.
  await page.getByLabel('File to look at').setInputFiles({ name: 'report', mimeType: 'application/octet-stream', buffer: await makePdf(['Quarterly numbers']) });
  const chips = page.getByRole('group', { name: 'Tools for report' });
  await expect(chips.getByRole('button', { name: 'Pages to PNG' })).toBeVisible();
  await expect(page.locator('#drop-out')).toContainText('report: PDF document, ');
  await chips.getByRole('button', { name: 'Get the text' }).click();
  await expect(page).toHaveURL('/pdf-to-text');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByLabel('Output')).toContainText('Quarterly numbers');
});

test('favourites: star a tool, keep it after a reload, and manage, export and import them', async ({ page }) => {
  await openPage(page, '/text-stats');
  const star = page.getByRole('button', { name: 'Add to favourites' });
  await expect(star).toHaveAttribute('aria-pressed', 'false');
  await star.click();
  await expect(page.getByRole('button', { name: 'In favourites' })).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(page.getByRole('button', { name: 'In favourites' })).toHaveAttribute('aria-pressed', 'true');
  // Listed under Favourites in the sidebar, and on the home page.
  await expect(page.locator('#side-favs').getByRole('link', { name: 'Word and Character Counter' })).toHaveAttribute('href', '/text-stats');
  await openPage(page, '/json-formatter');
  await page.getByRole('button', { name: 'Add to favourites' }).click();
  await openPage(page, '/uuid-generator');
  await page.getByRole('button', { name: 'Add to favourites' }).click();
  await openPage(page, '/');
  await expect(page.locator('#fav-list').getByRole('link')).toHaveText([/Word and Character Counter/, /JSON Formatter/, /UUID Generator/]);

  await page.getByRole('link', { name: 'Manage →' }).click();
  await expect(page).toHaveURL('/favourites');
  const rows = page.locator('.manage-row .row-name');
  await expect(rows).toHaveText(['Word and Character Counter', 'JSON Formatter', 'UUID Generator']);
  await page.getByRole('button', { name: 'Move Word and Character Counter down' }).click();
  await expect(rows).toHaveText(['JSON Formatter', 'Word and Character Counter', 'UUID Generator']);
  await page.getByRole('button', { name: 'Move UUID Generator up' }).click();
  await expect(rows).toHaveText(['JSON Formatter', 'UUID Generator', 'Word and Character Counter']);
  expect(JSON.parse((await stored(page, 'favourites'))!)).toEqual(['json-formatter', 'uuid-generator', 'text-stats']);

  const saved = await download(page, () => page.getByRole('button', { name: 'Export as a file' }).click());
  expect(saved.name).toBe('gruntkit-favourites.json');
  expect(JSON.parse(saved.bytes.toString('utf8'))).toMatchObject({ format: 'gruntkit-favourites', favourites: ['json-formatter', 'uuid-generator', 'text-stats'] });

  for (const name of ['JSON Formatter', 'UUID Generator', 'Word and Character Counter']) await page.getByRole('button', { name: `Remove ${name} from favourites` }).click();
  await expect(page.locator('.manage-list')).toContainText('No favourites yet');
  expect(await stored(page, 'favourites')).toBeNull();
  await page.getByLabel('Favourites file to import').setInputFiles({ name: 'gruntkit-favourites.json', mimeType: 'application/json', buffer: saved.bytes });
  await expect(page.getByText('Imported 3 new favourites from gruntkit-favourites.json.')).toBeVisible();
  await expect(rows).toHaveText(['JSON Formatter', 'UUID Generator', 'Word and Character Counter']);
  // A file that is not a favourites export is refused with a reason.
  await page.getByLabel('Favourites file to import').setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
  await expect(page.getByText('This is not a Gruntkit favourites file.')).toBeVisible();
  await expect(rows).toHaveCount(3);
});

test('recently used: newest first, one removed with ×, all removed with Clear, and nudged up in search', async ({ page }) => {
  for (const path of ['/text-stats', '/stopwatch', '/json-formatter']) await openPage(page, path);
  await openPage(page, '/');
  const list = page.locator('#recent-list');
  await expect(list.getByRole('link')).toHaveText([/JSON Formatter\s*Today/, /Stopwatch\s*Today/, /Word and Character Counter\s*Today/]);
  // The palette shows them before anything is typed.
  await page.keyboard.press('Control+k');
  await expect(palette(page).getByRole('option').first()).toHaveAttribute('data-id', 'json-formatter');
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Remove Stopwatch from recent' }).click();
  await expect(list.getByRole('link')).toHaveText([/JSON Formatter/, /Word and Character Counter/]);
  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(list).toHaveText('Tools you open appear here.');
  expect(await stored(page, 'recent')).toBeNull();

  // Recent pages are capped at 20.
  await page.evaluate(() => localStorage.setItem('gruntkit:v1:recent', JSON.stringify(Array.from({ length: 20 }, (_, i) => ({ id: `t${i}`, at: i })))));
  await openPage(page, '/text-stats');
  const kept = JSON.parse((await stored(page, 'recent'))!) as { id: string }[];
  expect(kept).toHaveLength(20);
  expect(kept[0]!.id).toBe('text-stats');
});

test('the theme follows the device until chosen, then the choice is remembered and drawn dark', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await openPage(page, '/');
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(await background()).toBe('rgb(245, 243, 238)');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(background).toBe('rgb(19, 20, 17)');
  await expect(page.getByRole('button', { name: 'Switch to light theme' })).toBeVisible();
  await page.emulateMedia({ colorScheme: 'light' });

  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect.poll(background).toBe('rgb(19, 20, 17)');
  expect(await stored(page, 'theme')).toBe('dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await background()).toBe('rgb(19, 20, 17)');
  // Text and the hero box are drawn light on dark.
  expect(await page.locator('main h1').evaluate((el) => getComputedStyle(el).color)).toBe('rgb(241, 238, 230)');
  expect(await page.locator('.ask-box').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(27, 29, 25)');
  await page.getByRole('button', { name: 'Switch to light theme' }).click();
  await expect.poll(background).toBe('rgb(245, 243, 238)');
});

test('the sidebar collapses to a narrow rail and stays that way', async ({ page }) => {
  await openPage(page, '/');
  const width = () => page.locator('#sidebar').evaluate((el) => el.getBoundingClientRect().width);
  expect(await width()).toBeGreaterThan(200);
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect.poll(width).toBeLessThan(100);
  await expect(page.getByRole('button', { name: 'Expand sidebar' })).toHaveAttribute('aria-expanded', 'false');
  // The links keep their names for screen readers.
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /^Images/ })).toBeVisible();
  await page.reload();
  expect(await width()).toBeLessThan(100);
  await page.getByRole('button', { name: 'Expand sidebar' }).click();
  await expect.poll(width).toBeGreaterThan(200);
  expect(await stored(page, 'sidebar')).toBeNull();
});

test('Your data lists what is stored with its real size, and erases it after asking on the page', async ({ page }) => {
  await openPage(page, '/');
  await page.evaluate(() => {
    localStorage.setItem('gruntkit:v1:favourites', JSON.stringify(['text-stats']));
    localStorage.setItem('gruntkit:v1:theme', 'dark');
    // Something made in an app, and the one thing kept only until the tab closes: both are listed, and both go.
    localStorage.setItem('gruntkit:v1:kanban', '{"columns":[]}');
    sessionStorage.setItem('gruntkit:v1:bingo', '{"balls":75,"called":[7]}');
  });
  page.on('dialog', () => { throw new Error('Your data must not use a browser dialog'); });
  await openPage(page, '/your-data');
  const bytes = (key: string, value: string) => new TextEncoder().encode(key + value).length;
  const favourites = bytes('gruntkit:v1:favourites', '["text-stats"]');
  const theme = bytes('gruntkit:v1:theme', 'dark');
  const row = (name: string) => page.locator('.kept-row').filter({ has: page.locator('.kept-name', { hasText: new RegExp(`^${name}$`) }) });
  await expect(row('Favourites').locator('.kept-size')).toHaveText(`${favourites} bytes`);
  await expect(row('Theme').locator('.kept-size')).toHaveText(`${theme} bytes`);
  await expect(row('Recently visited tools').locator('.kept-size')).toHaveText('Not stored');
  const kanban = bytes('gruntkit:v1:kanban', '{"columns":[]}');
  const bingo = bytes('gruntkit:v1:bingo', '{"balls":75,"called":[7]}');
  await expect(row('Kanban board').locator('.kept-size')).toHaveText(`${kanban} bytes`);
  await expect(row('Bingo game').locator('.kept-size')).toHaveText(`${bingo} bytes`);
  await expect(page.locator('.erase-box')).toContainText(`${favourites + theme + kanban + bingo} bytes are stored here.`);
  // What erasing removes is said before the button, and again when it asks: the apps' work goes too.
  await expect(page.locator('.erase-box')).toContainText('Erasing removes everything listed on this page: your settings, history and favourites, what you made in the apps, any downloaded AI models and the pages kept for offline use.');

  await page.getByRole('button', { name: 'Erase all' }).click();
  await expect(page.locator('.confirm')).toContainText('what you made in the apps (drawings, lists, boards, decks, documents), any downloaded AI models and the pages kept for offline use');
  await page.getByRole('button', { name: 'Keep it' }).click();
  expect(await stored(page, 'favourites')).not.toBeNull();
  expect(await stored(page, 'kanban')).not.toBeNull();
  await page.getByRole('button', { name: 'Erase all' }).click();
  await page.getByRole('button', { name: 'Yes, erase everything' }).click();
  await expect(page.locator('.erase-box')).toContainText('Nothing is stored here.');
  await expect(page.getByText('Erased. This browser now keeps nothing for Gruntkit.')).toBeVisible();
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  await expect(row('Bingo game').locator('.kept-size')).toHaveText('Not stored');
  await expect(page.getByRole('button', { name: 'Erase all' })).toBeDisabled();
  // The theme went back to following the device.
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', /./);
});

test('Your data lists the downloaded models and erases them, without loading the AI tools\' code', async ({ page }) => {
  await openPage(page, '/');
  // The test's browsers keep nothing on disk, and WebKit then keeps a cache's entries only for as long as the page
  // holds the cache. So the page holds it here, and the test moves within the site instead of loading pages.
  const keep = () => page.evaluate(async () => {
    const cache = await caches.open('gruntkit-models');
    await cache.put('/vendor/models/test/model.onnx', new Response(new Uint8Array(3 * 1024 * 1024), { headers: { 'Content-Length': String(3 * 1024 * 1024) } }));
    (window as unknown as { held: Cache }).held = cache;
  });
  const kept = () => page.evaluate(async () => (await caches.has('gruntkit-models')) ? (await (await caches.open('gruntkit-models')).keys()).length : 0);
  const yourData = async () => {
    await page.locator('a[href="/your-data"]').first().click();
    await expect(page.locator('main h1')).toHaveText('Your data');
  };
  await keep();
  const fetched: string[] = [];
  page.on('request', (request) => fetched.push(new URL(request.url()).pathname));
  await yourData();
  const row = page.locator('.kept-row').filter({ hasText: 'models/test/model.onnx' });
  await expect(row.locator('.kept-size')).toHaveText('3.0 MB');
  // The list is read with what the page already has: ONNX Runtime and the tools that use it are not asked for.
  expect(fetched.filter((path) => /vision-ai|onnx|ort-/i.test(path))).toEqual([]);
  await page.getByRole('button', { name: 'Erase downloaded models' }).click();
  await expect(page.getByText('The downloaded models were erased.')).toBeVisible();
  await expect(row).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Erase downloaded models' })).toBeHidden();
  expect(await kept()).toBe(0);

  // Erase all takes them too, and says so only once they are gone.
  await keep();
  await page.evaluate(() => localStorage.setItem('gruntkit:v1:theme', 'dark'));
  await page.locator('a[href="/"]').first().click();
  await expect(page.locator('main h1')).not.toHaveText('Your data');
  await yourData();
  await expect(row).toBeVisible();
  await page.getByRole('button', { name: 'Erase all' }).click();
  await page.getByRole('button', { name: 'Yes, erase everything' }).click();
  await expect(page.getByText('Erased. This browser now keeps nothing for Gruntkit.')).toBeVisible();
  await expect(row).toHaveCount(0);
  expect(await kept()).toBe(0);
  expect(fetched.filter((path) => /vision-ai|onnx|ort-/i.test(path))).toEqual([]);
});

test('a section page groups its tools by job, with jump links and a featured pair', async ({ page }) => {
  await openPage(page, '/pdf');
  await expect(page.locator('main h1')).toHaveText('PDF tools');
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toHaveText(/Home\s*\/?\s*PDFs/);
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /^PDFs/ })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.feature')).toHaveText([/Editor · in your browser\s*PDF Page Organiser/, /Most used\s*Merge PDFs/]);
  await page.getByRole('navigation', { name: 'Jobs on this page' }).getByRole('link', { name: 'Convert' }).click();
  await expect(page).toHaveURL('/pdf#convert');
  await expect(page.getByRole('heading', { name: 'Convert' })).toBeInViewport();
  await page.locator('#convert').getByRole('link', { name: /^To PNG/ }).click();
  await expect(page).toHaveURL('/pdf-to-png');
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'PDFs' })).toHaveAttribute('href', '/pdf');
  // Related tools come from the same job group.
  await expect(page.locator('.related-list a').first()).toHaveAttribute('href', '/pdf-to-images');
});

test('a quick text tool runs as you type; a heavy one waits for Run', async ({ page }) => {
  await openPage(page, '/word-counter');
  await expect(page.getByRole('button', { name: /^Run / })).toHaveCount(0);
  const input = page.getByLabel('Input (required)');
  await input.pressSequentially('one two');
  await expect(page.getByLabel('Output')).toContainText('words: 2');
  await input.pressSequentially(' three');
  await expect(page.getByLabel('Output')).toContainText('words: 3');
  await expect(page.locator('.tile', { hasText: 'words' }).locator('.tile-value')).toHaveText('3');
  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(page.getByRole('status')).toHaveText('Type to see the result');

  await openPage(page, '/rsa-key-generator');
  await expect(page.getByRole('button', { name: 'Run', exact: true })).toBeVisible();
  await expect(page.getByLabel('Output')).toHaveText('');
});

test('the size chart pages open on the chart, mark the size given, and the converters answer one size', async ({ page }) => {
  const output = page.getByLabel('Output');
  // The page named for the chart: nothing typed, so the men's chart with no row marked; the chart option is on.
  await openPage(page, '/shoe-size-converter');
  await expect(output).toContainText('Men\'s shoe sizes: US UK EU JP (cm) 1 0 32 20 1.5 0.5 32.5 20.5');
  await expect(output).not.toContainText('*');
  await expect(page.getByLabel('Chart', { exact: true })).toBeChecked();
  await page.getByLabel('Fit', { exact: true }).selectOption('kids');
  await expect(output).toContainText('Children\'s shoe sizes: US UK EU JP (cm) 1 0 15 9');
  await expect(output).toContainText('13.5 12.5 31 19.5 note:');
  // A size: its answer first, then the chart of the fit with that size's row marked.
  await page.getByLabel('Fit', { exact: true }).selectOption('women');
  await page.getByLabel('Size', { exact: true }).fill('38');
  await page.getByLabel('From', { exact: true }).selectOption('eu');
  await expect(output).toContainText('us: 7 uk: 5 eu: 38 jp: 24.5');
  await expect(output).toContainText('Women\'s shoe sizes (* = nearest to the size given): US UK EU JP (cm) 2 0 32 20');
  await expect(output).toContainText('6.5 4.5 37.5 24 7 5 38 24.5 * 7.5 5.5 38.5 25');

  // The converter itself: the chart while no size is given, one size alone once it is, and both when asked.
  await openPage(page, '/shoe-size');
  await expect(page.getByLabel('Chart', { exact: true })).not.toBeChecked();
  await expect(output).toContainText('Men\'s shoe sizes: US UK EU JP (cm)');
  await page.getByLabel('Size', { exact: true }).fill('9');
  await expect(output).toContainText('us: 9 uk: 8 eu: 42 jp: 27');
  await expect(output).not.toContainText('shoe sizes');
  await page.getByLabel('Chart', { exact: true }).check();
  await expect(output).toContainText('8.5 7.5 41.5 26.5 9 8 42 27 * 9.5 8.5 42.5 27.5');

  await openPage(page, '/ring-size-converter');
  await expect(output).toContainText('Ring sizes: US UK EU JP diameter mm circumference mm 0 - 37 - 11.63 36.55 0.5 A½ 38 - 12.04 37.82');
  await page.getByLabel('Size', { exact: true }).fill('17.3');
  await page.getByLabel('From', { exact: true }).selectOption('diameter-mm');
  await expect(output).toContainText('us: 7 uk: N½ eu: 54 jp: 14');
  await expect(output).toContainText('6.5 M½ 53 13 16.92 53.14 7 N½ 54 14 17.32 54.42 * 7.5 O½ 56 16 17.73 55.7');

  // Their worked examples, the charts among them, pass in this browser.
  await page.goto('/selftest/shoe-size,ring-size');
  await expect(page.getByRole('status')).toContainText(/\b12 passed, 0 failed/, { timeout: 30_000 });
});

test('health tools run in the page: due dates and CDC growth percentiles', async ({ page }) => {
  await openPage(page, '/pregnancy-week');
  await page.getByLabel('date (required)').fill('2026-03-01');
  await page.getByLabel('As of', { exact: true }).fill('2026-06-15');
  await expect(page.getByLabel('Output')).toContainText('due date: 2026-12-06');
  await expect(page.getByLabel('Output')).toContainText('15 weeks 1 day (week 16), second trimester');

  await openPage(page, '/bmi-child');
  await page.getByLabel('sex (required)').selectOption('female');
  await page.getByLabel('Age years').fill('10');
  await page.getByLabel('Weight', { exact: true }).fill('40');
  await page.getByLabel('Height', { exact: true }).fill('140');
  await expect(page.getByLabel('Output')).toContainText('BMI: 20.4 kg/m2, overweight (85th to under 95th)');
});

test('the baby-name data is fetched only when the baby-name tool runs, and its examples pass', async ({ page }) => {
  const fetched: string[] = [];
  page.on('request', (request) => { if (/\/assets\/baby-names-[\w-]+\.txt$/.test(new URL(request.url()).pathname)) fetched.push(request.url()); });
  await openPage(page, '/word-counter');
  expect(fetched).toEqual([]);
  await page.goto('/selftest/baby-name-explorer');
  await expect(page.getByRole('status')).toContainText(/\b8 passed, 0 failed/, { timeout: 30_000 });
  expect(fetched).toHaveLength(1);

  await openPage(page, '/name-popularity');
  await page.getByLabel('Name', { exact: true }).fill('Olivia');
  await expect(page.getByLabel('Output')).toContainText('Best rank: 1, in 2019-2025');
});

test('the CMU rhyme data is fetched only when a rhyme or syllable tool runs, and their examples pass', async ({ page }) => {
  const fetched: string[] = [];
  page.on('request', (request) => { if (/\/assets\/cmudict-rhymes-[\w-]+\.txt$/.test(new URL(request.url()).pathname)) fetched.push(request.url()); });
  await openPage(page, '/word-counter');
  expect(fetched).toEqual([]);
  await page.goto('/selftest/rhyme-finder');
  await expect(page.getByRole('status')).toContainText(/\b6 passed, 0 failed/, { timeout: 30_000 });
  expect(fetched).toHaveLength(1);
  await page.goto('/selftest/syllable-counter');
  await expect(page.getByRole('status')).toContainText(/\b4 passed, 0 failed/, { timeout: 30_000 });

  await openPage(page, '/rhyme-finder');
  await page.getByLabel('word (required)').fill('blue');
  await expect(page.getByLabel('Output')).toContainText('through');
});

test('the icon set is fetched only when icon-finder runs, and the brand and social examples pass in the browser', async ({ page }) => {
  const fetched: string[] = [];
  page.on('request', (request) => { if (/\/assets\/lucide-icons-[\w-]+\.txt$/.test(new URL(request.url()).pathname)) fetched.push(request.url()); });
  await openPage(page, '/word-counter');
  expect(fetched).toEqual([]);
  await page.goto('/selftest/icon-finder');
  await expect(page.getByRole('status')).toContainText(/\b3 passed, 0 failed/, { timeout: 30_000 });
  expect(fetched).toHaveLength(1);
  // Canvas drawing (quote cards, carousels, grids) and font parsing work in the page too.
  for (const [id, count] of [['quote-card-maker', 4], ['carousel-maker', 3], ['instagram-grid-preview', 2], ['text-to-svg', 4], ['woff-to-ttf', 4]] as const) {
    await page.goto(`/selftest/${id}`);
    await expect(page.getByRole('status'), id).toContainText(new RegExp(`\\b${count} passed, 0 failed`), { timeout: 30_000 });
  }
});

test('fonts are served from this site and pages make no third-party requests', async ({ page }) => {
  const outside: string[] = [];
  page.on('request', (request) => { if (new URL(request.url()).hostname !== 'localhost') outside.push(request.url()); });
  await openPage(page, '/');
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => [...document.fonts].filter((font) => font.status === 'loaded').map((font) => font.family.replace(/"/g, '')).sort())).toEqual(expect.arrayContaining(['Inter', 'Space Grotesk']));
  await openPage(page, '/images');
  expect(outside).toEqual([]);
  // The licence travels with the files.
  expect(await readFile(new URL('../../web/public/fonts/LICENSE-inter.txt', import.meta.url), 'utf8')).toContain('SIL Open Font License');
});

test('a password is typed into a masked box and never shown in the agent example', async ({ page }) => {
  await page.goto('/password-strength-checker');
  const box = page.getByLabel('Password (required)');
  await expect(box).toHaveAttribute('type', 'password');
  await box.fill('Summer2024!');
  await expect(page.getByText('Strength: fair (2 of 4). This is an estimate.').first()).toBeVisible({ timeout: 30_000 });
  await page.getByLabel('Show').check();
  await expect(box).toHaveAttribute('type', 'text');
  await expect(page.getByText("npx -y gruntkit password-strength-checker --password '<your password>'")).toBeVisible();
  expect(await page.locator('main').innerText()).not.toContain('Summer2024!');
  await expect(page.getByRole('button', { name: 'Open file' })).toHaveCount(0);
});

test('the breach check runs only on its button, sends only 5 characters of the SHA-1, and clears when the password changes', async ({ page, problems }) => {
  // The worker is not running here: /api/pwned answers as it would, for the prefix of "password"
  // (SHA-1 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8), with a padding line of count 0.
  const asked: string[] = [];
  let failing = false;
  await page.route('**/api/pwned/**', async (route) => {
    asked.push(new URL(route.request().url()).pathname);
    if (failing) return route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'Have I Been Pwned could not be reached. Try again later.' }) });
    return route.fulfill({ contentType: 'text/plain', body: `1E4C9B93F3F0682250B6CF8331B7EE68FD8:10434004\r\n${'0'.repeat(35)}:0` });
  });
  await page.goto('/password-strength-checker');
  const box = page.getByLabel('Password (required)');
  const button = page.getByRole('button', { name: 'Check against known breaches' });
  const result = page.locator('.breach-result');
  await expect(page.getByLabel('Check breaches')).toHaveCount(0);
  await expect(page.getByText('Only the first 5 characters of the password’s SHA-1 fingerprint go to our server, which asks Have I Been Pwned; the password itself never leaves this device.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Have I Been Pwned’s Pwned Passwords' })).toHaveAttribute('href', 'https://haveibeenpwned.com/Passwords');

  await box.fill('password');
  await expect(page.getByText('Strength: very weak (0 of 4). This is an estimate.').first()).toBeVisible({ timeout: 30_000 });
  expect(asked).toEqual([]);
  await button.click();
  await expect(result).toHaveText("Found 10,434,004 times in known breaches: don't use it.");
  expect(asked).toEqual(['/api/pwned/5BAA6']);

  await box.fill('password!');
  await expect(result).toBeEmpty();
  await page.waitForTimeout(400);
  expect(asked).toHaveLength(1);
  // "password!" has another prefix (7346A), and its suffix is not in the answer.
  await button.click();
  await expect(result).toHaveText('Not found in known breaches. That does not make it safe: a password can be easy to guess without ever having leaked.');
  expect(asked[1]).toBe('/api/pwned/7346A');

  failing = true;
  problems.allow.push(/status of 502/);
  await button.click();
  await expect(result).toContainText('Could not check known breaches: Have I Been Pwned could not be reached.');
});

test('currency pages fetch one whole rate table from this site, credit Frankfurter and convert as you type', async ({ page }) => {
  // The worker is not running here: /api/rates answers as it would.
  const asked: string[] = [];
  await page.route('**/api/rates**', (route) => {
    const path = new URL(route.request().url()).pathname;
    asked.push(path);
    if (path === '/api/rates') return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ source: 'Frankfurter', base: 'EUR', date: '2026-12-11', rates: { EUR: 1, USD: 1.17, INR: 105.3, CAD: 1.6 } }) });
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ source: 'Frankfurter', base: 'USD', group: 'day', from: '2026-11-11', to: '2026-12-11', dates: ['2026-12-01', '2026-12-02', '2026-12-03'], rates: { INR: [88, 89, 90] } }) });
  });
  await page.goto('/usd-to-inr');
  const output = page.getByLabel('Output');
  await expect(output).toContainText('1 USD = 90.00 INR');
  await expect(output).toContainText('Exchange rates: Frankfurter (frankfurter.dev).');
  await expect(output).toContainText('Rates for 2026-12-11');
  await expect(page.getByLabel('rates', { exact: true })).toHaveCount(0);
  await page.getByLabel('Amount', { exact: true }).fill('250');
  await expect(output).toContainText('250 USD = 22,500.00 INR');
  // A currency goes by its name or sign too; a name two currencies in the table share is not guessed at.
  await page.getByLabel('From', { exact: true }).fill('dollar');
  await expect(output).toHaveText('"dollar" fits 2 currencies in the rate table: USD (US dollar), CAD (Canadian dollar). Say which one by its three-letter code.');
  await page.getByLabel('From', { exact: true }).fill('Canadian dollars');
  await page.getByLabel('To', { exact: true }).fill('₹');
  await expect(output).toContainText('250 CAD = 16,453.13 INR');
  await page.getByLabel('From', { exact: true }).fill('€');
  await expect(output).toContainText('250 EUR = 26,325.00 INR');
  expect(asked).toEqual(['/api/rates']);

  await page.goto('/currency-chart');
  await page.getByLabel('To', { exact: true }).fill('INR');
  await expect(output).toContainText('Change: +2.27%');
  await expect(page.locator('img.result-diagram')).toHaveCount(1);
  expect(asked.at(-1)).toBe('/api/rates/series/USD/1y');
});

test('the email signature shows a preview and copies as formatted text', async ({ page, browserName }) => {
  await page.goto('/email-signature-generator');
  await page.getByLabel('Your name (required)').fill('Ada <Lovelace>');
  await page.getByLabel('Email', { exact: true }).fill('ada@example.com');
  const frame = page.getByRole('region', { name: 'Signature preview' });
  await expect(frame.getByText('Ada <Lovelace>')).toBeVisible();
  await expect(frame.getByRole('link', { name: 'ada@example.com' })).toHaveAttribute('href', 'mailto:ada@example.com');
  const copy = page.locator('.signature-actions .btn-fill');
  await expect(copy).toBeEnabled();
  if (browserName === 'chromium') {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await copy.click();
    await expect(copy).toHaveText('Copied');
    const html = await page.evaluate(async () => {
      const [item] = await navigator.clipboard.read();
      return item!.types.includes('text/html') ? await (await item!.getType('text/html')).text() : '';
    });
    expect(html).toContain('Ada &lt;Lovelace&gt;');
  }
  // An error clears the preview and turns the buttons off.
  await page.getByLabel('Email', { exact: true }).fill('not an address');
  await expect(copy).toBeDisabled();
});

test('the phone number tools fetch libphonenumber-js only when one runs, and pass their examples', async ({ page }) => {
  const scripts: string[] = [];
  page.on('request', (request) => { if (request.resourceType() === 'script') scripts.push(new URL(request.url()).pathname); });
  const library = () => scripts.filter((path) => /\/assets\/max-[\w-]+\.js$/.test(path));
  await openPage(page, '/word-counter');
  expect(library()).toEqual([]);
  await page.goto('/selftest/phone-number-formatter,extract-phone-numbers');
  await expect(page.getByRole('status')).toContainText(/\b8 passed, 0 failed/, { timeout: 30_000 });
  expect(library()).toHaveLength(1);
});

test('the SCSS, Less, TypeScript and WOFF2 compilers load only when their tool runs, and pass their examples', async ({ page }) => {
  // Every request counts, whatever its type: WebKit reports what a worker imports as "xhr", not "script", and each
  // compiler is told apart by its file name.
  const scripts: string[] = [];
  page.on('request', (request) => { scripts.push(new URL(request.url()).pathname); });
  const loaded = (name: RegExp) => scripts.filter((path) => name.test(path));
  const SASS = /\/assets\/sass\.default-[\w-]+\.js$/;
  const LESS = /\/assets\/less-[\w-]+\.js$/;
  const SUCRASE = /\/assets\/esm-[\w-]+\.js$/;
  const DECODER = /\/assets\/decompress_binding-[\w-]+\.js$/;
  const ENCODER = /\/assets\/compress_binding-[\w-]+\.js$/;
  // Opening their pages loads none of them.
  await openPage(page, '/scss-to-css');
  await openPage(page, '/ttf-to-woff2');
  expect([SASS, LESS, SUCRASE, DECODER, ENCODER].flatMap(loaded)).toEqual([]);
  for (const [ids, count, name] of [
    ['scss-to-css', 11, SASS], ['less-to-css', 10, LESS], ['ts-to-js', 10, SUCRASE],
    ['woff-to-ttf,font-inspector,text-to-svg', 11, DECODER], ['ttf-to-woff2', 4, ENCODER],
  ] as const) {
    await page.goto(`/selftest/${ids}`);
    await expect(page.getByRole('status'), ids).toContainText(new RegExp(`\\b${count} passed, 0 failed`), { timeout: 60_000 });
    // Sass and Less compile in a fresh worker per run (so a runaway compile can be stopped), and each worker asks
    // for the compiler again from the browser's cache; the others load once.
    if (name === SASS || name === LESS) expect(loaded(name).length, ids).toBeGreaterThan(0);
    else expect(loaded(name), ids).toHaveLength(1);
  }
});

test('Open file puts a Word file in the file field instead of pouring its bytes into the text box', async ({ page }) => {
  await openPage(page, '/document-converter');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open file' }).click();
  // A .docx is a ZIP: it starts with "PK".
  await (await chooser).setFiles({ name: 'report.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from('PK\u0003\u0004 not really a document') });
  await expect(page.locator('.open-note')).toHaveText('report.docx is not plain text, so it was put in the file field instead.');
  expect(await page.locator('form.tool-form textarea').first().inputValue()).not.toContain('PK');
});

test('an old .ppt given to the PowerPoint converter is refused with how to save it anew', async ({ page }) => {
  // The picker lists only .pptx; a file dragged onto the field, or chosen under "All files", still arrives.
  await openPage(page, '/ppt-to-pdf');
  const field = page.locator('form.tool-form input[type=file]').first();
  await expect(field).toHaveAttribute('accept', '.pptx,.ppsx');
  await expect(page.locator('form.tool-form .hint').first()).toContainText('An older .ppt file is not read (save it as .pptx in PowerPoint, LibreOffice or Google Slides first)');
  // The first bytes of every old Office file.
  await field.setInputFiles({ name: 'deck.ppt', mimeType: 'application/vnd.ms-powerpoint', buffer: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]) });
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByLabel('Output')).toHaveText('deck.ppt is in the older PowerPoint format (.ppt), which this tool cannot read. Open it in PowerPoint, LibreOffice or Google Slides and save it as .pptx; that copy can be read here.');
});

// The home page once called every one of these "a Microsoft compound file (legacy Office document or installer)"
// and offered only the two tools that take any file: for an old workbook, which six tools here read, and for an
// old Word file, where the one thing to say is how to make it readable.
test('the drop box names an old Word, Excel or PowerPoint file for what it is, and offers what helps', async ({ page }) => {
  const compound = (...streams: string[]) => Buffer.from(writeCfb(Object.fromEntries(streams.map((stream) => [stream, new Uint8Array(8)]))));
  await openPage(page, '/');
  const drop = page.getByLabel('File to look at');
  const out = page.locator('#drop-out');
  // No extension on any of them: the streams inside say what each is.
  await drop.setInputFiles({ name: 'letter', mimeType: 'application/octet-stream', buffer: compound('WordDocument', '1Table') });
  await expect(out).toContainText('letter: Word 97-2003 document, ');
  await expect(out).toContainText('No tool here reads the older Word format (.doc). Open it in Word, LibreOffice or Google Docs and save it as .docx; the tools here read that. These take it as it is:');
  await expect(page.getByRole('group', { name: 'Tools for letter' }).getByRole('button')).toHaveText(['Inspect the file', 'Checksum']);
  await drop.setInputFiles({ name: 'deck', mimeType: 'application/octet-stream', buffer: compound('PowerPoint Document') });
  await expect(out).toContainText('deck: PowerPoint 97-2003 presentation, ');
  await expect(out).toContainText('save it as .pptx; the tools here read that.');
  await drop.setInputFiles({ name: 'locked.docx', mimeType: 'application/octet-stream', buffer: compound('EncryptedPackage', 'EncryptionInfo') });
  await expect(out).toContainText('locked.docx: Office document protected with a password, ');
  await expect(out).toContainText('The tools here cannot read it while it has a password. Open it in the program that made it and save a copy without one. These take it as it is:');
  await expect(page.getByRole('group', { name: 'Tools for locked.docx' }).getByRole('button')).toHaveText(['Inspect the file', 'Checksum']);
  // An old workbook is read by the spreadsheet tools as it is, so they are offered and nothing needs saying.
  await drop.setInputFiles({ name: 'figures', mimeType: 'application/octet-stream', buffer: compound('Workbook') });
  await expect(out).toContainText('figures: Excel 97-2003 workbook, ');
  await expect(out).toContainText('Open it in:');
  await expect(out).not.toContainText('No tool here');
  await expect(page.getByRole('group', { name: 'Tools for figures' }).getByRole('button')).toHaveText(['Convert to .xlsx', 'To CSV', 'Look at the sheets', 'Inspect the file', 'Checksum']);
  await page.getByRole('group', { name: 'Tools for figures' }).getByRole('button', { name: 'Convert to .xlsx' }).click();
  await expect(page).toHaveURL('/spreadsheet-converter');
  await expect(page.locator('main')).toContainText('Loaded figures');
});

test('a tool or app whose code cannot be fetched keeps its pre-built page, with one line saying so', async ({ page, problems }) => {
  // What a visitor (or a search engine drawing the page) gets when the site was updated under an open page: the
  // files its script asks for are gone.
  problems.allow.push(/Failed to load resource|net::ERR|dynamically imported module|Importing a module script failed/);
  // The frame of a tool's page and the frame of an app's.
  await page.route(/\/assets\/(?:tool|app)-page-[\w-]+\.js$/, (route) => route.abort());
  for (const [path, name, what] of [['/word-counter', 'Word Counter', 'tool'], ['/stopwatch', 'Stopwatch', 'app'], ['/lbs-to-kg', 'lbs to kg Converter', 'tool']] as const) {
    await page.goto(path);
    const notice = page.locator('main .load-failed');
    await expect(notice, path).toHaveText(`This ${what} could not be loaded. Check your connection and reload the page.`);
    await expect(notice, path).toHaveAttribute('role', 'alert');
    // Search engines leave the line out of their results.
    await expect(notice, path).toHaveAttribute('data-nosnippet', '');
    // The page built ahead of time is all still there, with the line under its heading.
    const built = page.locator('main > .prerendered');
    await expect(built.locator('h1'), path).toHaveText(name);
    await expect(built.locator('.tool-head .lede'), path).toBeVisible();
    await expect(built.locator('.tool-head + .load-failed'), path).toHaveCount(1);
    await expect(built.locator('.related-list a').first(), path).toBeVisible();
    // The title the page was built with (none of the three works on files, so each has the plain wording).
    await expect(page, path).toHaveTitle(`${name} – Free Online · Gruntkit`);
  }
  // What the page was built with stays whole: the fields its form would have, its worked example, its options by name.
  await expect(page.locator('main > .prerendered .workbench .field-names li').first()).toHaveText('Value (required)');
  await expect(page.locator('main > .prerendered .worked h2')).toHaveText('lbs to kg Converter example');
  await expect(page.locator('main > .prerendered #details')).toContainText('lbs to kg Converter options');
  // From there to another tool: the first tool's page is not left under the second tool's address.
  await page.locator('.related-list a').first().click();
  await expect(page).not.toHaveURL('/lbs-to-kg');
  await expect(page.locator('main')).toHaveText('This tool could not be loaded. Check your connection and reload the page.');
  await expect(page.locator('main .prerendered')).toHaveCount(0);
  // Back at the first address the line is alone too: its page is no longer on screen to keep.
  await page.goBack();
  await expect(page).toHaveURL('/lbs-to-kg');
  await expect(page.locator('main')).toHaveText('This tool could not be loaded. Check your connection and reload the page.');
});

test('an app whose code is gone because a newer build is live loads its page again from that build, once', async ({ page, problems }) => {
  // Seconds after a deploy, a page of the build before asks for its app's file, which the host no longer has.
  problems.allow.push(/Failed to load resource|404|dynamically imported module|Importing a module script failed/);
  let newBuildLive = false;
  await page.route(/\/assets\/timers-[\w-]+\.js$/, (route) => (newBuildLive ? route.continue() : route.fulfill({ status: 404, headers: { 'Cache-Control': 'no-store' }, body: 'Not found' })));
  // The page's script asks for the page's HTML: it names another start script, so a newer build is live.
  await page.route('**/stopwatch', async (route) => {
    if (route.request().resourceType() !== 'fetch') return route.continue();
    const served = await route.fetch();
    newBuildLive = true;
    await route.fulfill({ response: served, body: (await served.text()).replace(/(<script type="module"[^>]*src="\/assets\/)index-[\w-]+\.js/, '$1index-NEWBUILD.js') });
  });
  const loads: string[] = [];
  page.on('request', (request) => { if (request.resourceType() === 'document') loads.push(new URL(request.url()).pathname); });
  await page.goto('/stopwatch');
  await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();
  // The page was loaded twice (the browser may report the second load a moment after the app is drawn).
  await expect.poll(() => loads).toEqual(['/stopwatch', '/stopwatch']);
  await expect(page.locator('main .load-failed')).toHaveCount(0);
});

test('an app whose code is gone while the page is of the live build says so, and does not load again', async ({ page, problems }) => {
  problems.allow.push(/Failed to load resource|404|dynamically imported module|Importing a module script failed/);
  await page.route(/\/assets\/timers-[\w-]+\.js$/, (route) => route.fulfill({ status: 404, body: 'Not found' }));
  const loads: string[] = [];
  page.on('request', (request) => { if (request.resourceType() === 'document') loads.push(new URL(request.url()).pathname); });
  await page.goto('/stopwatch');
  await expect(page.locator('main .load-failed')).toHaveText('This app could not be loaded. Check your connection and reload the page.');
  expect(loads).toEqual(['/stopwatch']);
});

// ----- what a first visit downloads -----
//
// The script every page starts with holds no list of the site's pages and no app. A tool's page opened at its own
// address is taken over from its own HTML (web/src/built-page.ts) with that script, the frame of a tool's page and
// the tool's code; an app's page with that script, the frame of an app's page and the one file of apps that holds
// the app. The catalogue (web/src/catalogue.ts: every page's name, description and search words, the sections,
// search) is one file fetched after that. Before, all of it was in the one script: 1,072 KB, 352 KB gzipped, in
// front of every page; and then every app's page asked for the code of all 92 apps, 452 KB of script.

const CATALOGUE = /\/assets\/catalogue-[\w-]+\.js$/;
const FRAME = /\/assets\/tool-page-[\w-]+\.js$/;
const APP_FRAME = /\/assets\/app-page-[\w-]+\.js$/;
/** Which file holds which app, with the fetching of it (web/src/app-files.ts): a small file of its own. */
const APP_FILES = /\/assets\/app-files-[\w-]+\.js$/;
const ENTRY = /^\/assets\/index-[\w-]+\.js$/;
const distFile = (path: string) => readFileSync(new URL(`../../web/dist${path}`, import.meta.url));
/** A file of the built site as the host sends it: its size, and its size gzipped. */
const sizeOf = (path: string) => { const bytes = distFile(path); return { raw: bytes.length, gzip: gzipSync(bytes).length }; };
const weigh = (paths: string[]) => paths.map(sizeOf).reduce((sum, each) => ({ raw: sum.raw + each.raw, gzip: sum.gzip + each.gzip }), { raw: 0, gzip: 0 });

/** The built files of the apps' code, one per file of web/src/apps/ that holds apps: what the list of them fetches each as. */
function appCode(): string[] {
  const assets = readdirSync(new URL('../../web/dist/assets/', import.meta.url));
  const lists = assets.filter((name) => APP_FILES.test(`/assets/${name}`));
  expect(lists, 'one list of the apps’ files').toHaveLength(1);
  const files = [...distFile(`/assets/${lists[0]}`).toString('utf8').matchAll(/import\([`"']\.\/([\w.-]+\.js)[`"']\)/g)].map((match) => `/assets/${match[1]}`);
  expect(files.length, 'files of apps').toBeGreaterThan(30);
  return files;
}

/** The files a built page names for its script to find fetched (scripts/page-preloads.ts), and the page without those lines. */
const PRELOAD_LINE = /\n\s*<link rel="(modulepreload|preload" as="style)" crossorigin href="([^"]*)">/g;
const namedIn = (html: string) => [...html.matchAll(PRELOAD_LINE)].map((match) => match[2]!);
const builtPage = (path: string) => distFile(`${path}.html`).toString('utf8');

/** The path of every script the page asks for, in the order asked. */
function watchScripts(page: Page): string[] {
  const asked: string[] = [];
  page.on('request', (request) => { const { pathname } = new URL(request.url()); if (pathname.endsWith('.js')) asked.push(pathname); });
  return asked;
}

/** Holds every request matching `pattern` until `release` is called; `asked` resolves when the first one is made. */
async function hold(page: Page, pattern: RegExp): Promise<{ asked: Promise<void>; release: () => void }> {
  let release!: () => void;
  let seen!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const asked = new Promise<void>((resolve) => { seen = resolve; });
  await page.route(pattern, async (route) => { seen(); await held; await route.continue(); });
  return { asked, release };
}

/**
 * Opens a page while a script it will ask for is held back, and waits until its own script has taken it over. Not
 * until it has loaded: a browser may count a page as loading for as long as a script it asked for is on its way
 * (Firefox and Safari do, when the script is asked for before the page has loaded).
 */
async function openMeanwhile(page: Page, path: string): Promise<void> {
  await page.goto(path, { waitUntil: 'commit' });
  await expect(page.locator('main .prerendered')).toHaveCount(0);
}

/**
 * Opens a page with its frame held back, lets it go, and returns the scripts asked for before the catalogue, which
 * is asked for once the page is ready and the browser idle. While the frame is held the page cannot be taken over,
 * and the catalogue is not asked for: nothing fetches it ahead of the page's own code.
 */
async function scriptsBeforeReady(page: Page, path: string, frame: RegExp): Promise<string[]> {
  const scripts = watchScripts(page);
  const held = await hold(page, frame);
  // Not until the page has loaded: Safari counts the page as loading for as long as a script it asked for is held back.
  await page.goto(path, { waitUntil: 'commit' });
  await held.asked;
  await page.waitForTimeout(500);
  expect(scripts.filter((script) => CATALOGUE.test(script)), 'the catalogue, before the page is ready').toEqual([]);
  await expect(page.locator('main > .prerendered')).toHaveCount(1);
  held.release();
  await expect(page.locator('main .prerendered')).toHaveCount(0);
  // Then, with nothing done by the visitor, the catalogue is fetched: one file, once.
  await expect.poll(() => scripts.filter((script) => CATALOGUE.test(script)).length).toBe(1);
  const first = scripts.slice(0, scripts.findIndex((script) => CATALOGUE.test(script)));
  expect(first[0]).toMatch(ENTRY);
  // Each file once: what the page names in its preload lines is the fetch its script's import then uses.
  expect(first.filter((script, at) => first.indexOf(script) !== at), 'scripts asked for twice').toEqual([]);
  return first;
}

/**
 * What a tool's page may ask for as script before it can be used, in bytes: a little above what it asks for today
 * (/json-format 203 KB, 84 KB gzipped, with the 8 KB of facts the hash and encoding tools in its file of tools show on
 * their pages, standards.ts; /kg-to-lbs, whose tool is in a larger file, 257 KB, 105 KB gzipped). A tool added to the same file of
 * src/tools/ raises the figure a little and may call for a higher line here; a list of the site's pages back in front
 * of the page raises it by 700 KB, which is what this is for.
 */
const FIRST_SCRIPT: [path: string, raw: number, gzip: number][] = [['/json-format', 212_000, 87_000], ['/kg-to-lbs', 280_000, 115_000]];

for (const [path, raw, gzip] of FIRST_SCRIPT) {
  test(`${path} opened at its own address is ready on ${Math.round(raw / 1000)} KB of script, and the list of every page comes after`, async ({ page }) => {
    const first = await scriptsBeforeReady(page, path, FRAME);
    expect(first.some((script) => FRAME.test(script)), 'the page frame').toBe(true);
    const apps = appCode();
    expect(first.filter((script) => APP_FRAME.test(script) || APP_FILES.test(script) || apps.includes(script)), 'the browser apps, on a tool page').toEqual([]);
    const total = weigh(first);
    expect(total.raw, `script before ${path} is ready: ${first.join(' ')}`).toBeLessThanOrEqual(raw);
    expect(total.gzip, `script before ${path} is ready, gzipped`).toBeLessThanOrEqual(gzip);
    // The figures are of the whole of it: nothing weighed here is a small part of what was asked for.
    expect(total.raw).toBeGreaterThan(100_000);
  });
}

/**
 * The same for an app's page: a little above today's figures (/stopwatch, a small app in a file of three, 96 KB;
 * /pdf-editor, whose file needs the page organiser's as well, 143 KB). They include the list of what each app does
 * and the rows of "Your data" an app's page draws its features from (web/src/app-facts.ts, web/src/kept.ts). When
 * every app's code was one file these were 456 KB and 499 KB. `own` is how many files of apps the page may ask for.
 */
const FIRST_APP_SCRIPT: [path: string, raw: number, gzip: number, own: number][] = [['/stopwatch', 100_000, 38_000, 1], ['/pdf-editor', 148_000, 57_000, 2]];

for (const [path, raw, gzip, own] of FIRST_APP_SCRIPT) {
  test(`${path} opened at its own address is ready on ${Math.round(raw / 1000)} KB of script: its own app's code and no other app's`, async ({ page }) => {
    const first = await scriptsBeforeReady(page, path, APP_FRAME);
    expect(first.filter((script) => APP_FRAME.test(script) || APP_FILES.test(script)), 'the app frame and the list of the apps’ files').toHaveLength(2);
    expect(first.filter((script) => FRAME.test(script)), 'the frame of a tool’s page, on an app’s page').toEqual([]);
    expect(first.filter((script) => appCode().includes(script)), 'files of apps').toHaveLength(own);
    const total = weigh(first);
    expect(total.raw, `script before ${path} is ready: ${first.join(' ')}`).toBeLessThanOrEqual(raw);
    expect(total.gzip, `script before ${path} is ready, gzipped`).toBeLessThanOrEqual(gzip);
    expect(total.raw).toBeGreaterThan(60_000);
    // The app is there to use, under the heading the page was built with.
    await expect(page.locator('main .app-frame .app > *').first()).toBeVisible();
  });
}

test('a page left alone fetches the list of pages, then which file holds each app, and no app’s code', async ({ page }) => {
  const scripts = watchScripts(page);
  await openPage(page, '/json-format');
  await expect.poll(() => scripts.filter((script) => APP_FILES.test(script)).length).toBe(1);
  expect(scripts.findIndex((script) => CATALOGUE.test(script)), 'the catalogue first').toBeLessThan(scripts.findIndex((script) => APP_FILES.test(script)));
  await page.waitForTimeout(700);
  const apps = appCode();
  expect(scripts.filter((script) => apps.includes(script) || APP_FRAME.test(script)), 'app code fetched ahead of a visit').toEqual([]);
  expect(scripts.filter((script) => CATALOGUE.test(script) || APP_FILES.test(script))).toHaveLength(2);
});

test('an app reached by a link is fetched when the link is followed: the page waits for it, and says so if it cannot be fetched', async ({ page, problems }) => {
  problems.allow.push(/Failed to load resource|net::ERR|dynamically imported module|Importing a module script failed|Unable to preload CSS/);
  const apps = appCode();
  const scripts = watchScripts(page);
  // A section page: it lists the stopwatch, and is ready on the first script alone.
  await openPage(page, '/numbers');
  await expect.poll(() => scripts.filter((script) => APP_FILES.test(script)).length).toBe(1);
  expect(scripts.filter((script) => apps.includes(script))).toEqual([]);
  await page.evaluate(() => { (window as { stayed?: boolean }).stayed = true; });

  // The app's own file is held back: the address changes at once and one line stands in for the page.
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const timers = (script: string) => apps.includes(script) && /\/timers-/.test(script);
  await page.route((url) => timers(url.pathname), async (route) => { await held; await route.continue(); });
  await page.locator('main a[href="/stopwatch"]').first().click();
  await expect(page).toHaveURL('/stopwatch');
  await expect(page.locator('main')).toHaveText('Loading app…');
  await expect(page.locator('main > p.note')).toHaveAttribute('role', 'status');
  release();
  await expect(page.locator('main h1')).toHaveText('Stopwatch');
  await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();
  await expect(page).toHaveTitle('Stopwatch – Free Online · Gruntkit');
  // One file of apps was fetched for it, and the frame of an app's page; none of a tool's page.
  expect(scripts.filter((script) => apps.includes(script))).toHaveLength(1);
  expect(scripts.filter((script) => APP_FRAME.test(script))).toHaveLength(1);
  expect(scripts.filter((script) => FRAME.test(script))).toEqual([]);
  // The other two apps of the same file open from what is already here.
  await page.unroute((url) => timers(url.pathname));
  const before = scripts.length;
  await page.locator('main .related-list a[href="/timer"]').first().click();
  await expect(page.locator('main h1')).toHaveText('Countdown Timer');
  expect(scripts.slice(before).filter((script) => apps.includes(script)), 'files of apps fetched for the second timer').toEqual([]);

  expect(await page.evaluate(() => (window as { stayed?: boolean }).stayed), 'no reload on the way').toBe(true);

  // An app in a file that cannot be fetched: its address, and one line saying so.
  const checks = (url: URL) => apps.includes(url.pathname) && /\/checks-/.test(url.pathname);
  let refused = 0;
  await page.route(checks, (route) => { refused += 1; return route.abort(); });
  await page.evaluate(() => { history.pushState(null, '', '/reaction-time-test'); dispatchEvent(new PopStateEvent('popstate')); });
  await expect(page.locator('main')).toHaveText('This app could not be loaded. Check your connection and reload the page.');
  expect(refused).toBeGreaterThan(0);
  // A reload, as the line asks, fetches the page anew and the app on it opens.
  await page.unroute(checks);
  await page.reload();
  await expect(page.locator('main h1')).toHaveText('Reaction Time Test');
  await expect(page.locator('main .prerendered')).toHaveCount(0);
  await expect(page.locator('main .app-frame .app > *').first()).toBeVisible();
});

// ----- the files a page names for its script -----
//
// A tool's or app's page names, in <link rel="modulepreload"> lines, the files its script will ask for the moment it
// runs, so the browser fetches them beside that script (scripts/page-preloads.ts reads them from Vite's manifest).
// A line for a file the script would not ask for is a download wasted on every visit. So each page here is opened
// with those lines taken out, and what its script then asks for by itself is held against what the lines named.
// One engine reads it: which files a script imports does not depend on the browser that runs it.

/**
 * Opens `path` without its preload lines and returns the files those lines named, with every script the page then
 * asked for. `late` says the script was asked for when all the named files had already arrived: by then the page's
 * code is running, and what it fetches is its own to ask for (a tool's preview, an app's library), which no line
 * names. A script asked for sooner is one the page's code is waiting for.
 */
async function openWithoutPreloads(page: Page, path: string): Promise<{ named: string[]; asked: { script: string; late: boolean }[] }> {
  const html = builtPage(path);
  const named = namedIn(html);
  const arrived = new Set<string>();
  const asked: { script: string; late: boolean }[] = [];
  page.on('requestfinished', (request) => { arrived.add(new URL(request.url()).pathname); });
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.endsWith('.js')) asked.push({ script: pathname, late: named.every((file) => arrived.has(file)) });
  });
  await page.route((url) => url.pathname === path, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html.replace(PRELOAD_LINE, '') }));
  await page.goto(path, { waitUntil: 'commit' });
  await expect(page.locator('main .prerendered'), path).toHaveCount(0);
  return { named, asked };
}

/** Ends what `openWithoutPreloads` set up, and whatever the page started (a camera, a timer, a worker). */
async function closeIt(page: Page): Promise<void> {
  page.removeAllListeners('request');
  page.removeAllListeners('requestfinished');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.goto('about:blank');
}

test('a tool’s page names exactly the scripts its code waits for, whichever file of tools it is in', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'which files a script imports does not depend on the browser');
  test.setTimeout(240_000);
  // One tool of each file of src/tools/, and a page under another name, which names what its tool's page names.
  const index = listed(JSON.parse(readFileSync(new URL('../../web/src/generated/tools-index.json', import.meta.url), 'utf8')) as Index);
  const byFile = new Map(index.map((tool) => [tool.group, tool.id]));
  expect(byFile.size).toBeGreaterThan(50);
  expect(namedIn(builtPage('/kg-to-lbs'))).toEqual(namedIn(builtPage('/weight-converter')));
  for (const id of [...byFile.values(), 'kg-to-lbs']) {
    const path = `/${id}`;
    const { named, asked } = await openWithoutPreloads(page, path);
    expect(named.length, `${path} names its files`).toBeGreaterThan(3);
    expect(named.filter((file) => !file.endsWith('.js')), `${path} names scripts only`).toEqual([]);
    expect(named.some((file) => FRAME.test(file)), `${path} names the frame of a tool’s page`).toBe(true);
    await expect.poll(() => asked.some(({ script }) => CATALOGUE.test(script)), path).toBe(true);
    expect(asked[0]!.script, path).toMatch(ENTRY);
    const scripts = asked.map(({ script }) => script);
    expect(named.filter((file) => !scripts.includes(file)), `${path} names files its script does not ask for`).toEqual([]);
    expect(asked.slice(1).filter(({ script, late }) => !late && !named.includes(script)).map(({ script }) => script), `${path} waits for files it does not name`).toEqual([]);
    await closeIt(page);
  }
});

test('every app’s page opens its app from the one file that holds it, and names the files its code waits for', async ({ page, browserName, problems }) => {
  test.skip(browserName !== 'chromium', 'which files a script imports does not depend on the browser');
  test.setTimeout(240_000);
  // The book readers show a chapter in a frame that runs no scripts, and Chromium says so when the page is left.
  problems.allow.push(/Blocked script execution in '(about:(blank|srcdoc)|blob:[^']*)'/);
  const index = listed(JSON.parse(readFileSync(new URL('../../web/src/generated/apps-index.json', import.meta.url), 'utf8')) as Index);
  expect(index.length).toBeGreaterThan(80);
  const apps = appCode();
  const entry = readdirSync(new URL('../../web/dist/assets/', import.meta.url)).filter((name) => ENTRY.test(`/assets/${name}`)).map((name) => `/assets/${name}`);
  let largest = { raw: 0, gzip: 0, path: '' };
  for (const app of index) {
    const path = `/${app.id}`;
    const { named, asked } = await openWithoutPreloads(page, path);
    // The app's own page, not the one for an address the site does not have, which is what a file without the app gives.
    await expect(page.locator('main h1.tool-title'), path).toHaveText(app.name);
    await expect(page.locator('main .app-frame .app'), path).toHaveCount(1);
    await expect(page.locator('main .load-failed'), path).toHaveCount(0);
    const scripts = asked.map(({ script }) => script);
    const code = named.filter((file) => file.endsWith('.js'));
    expect(code.filter((file) => !scripts.includes(file)), `${path} names files its script does not ask for`).toEqual([]);
    expect(asked.slice(1).filter(({ script, late }) => !late && !code.includes(script)).map(({ script }) => script), `${path} waits for files it does not name`).toEqual([]);
    // Its own file of apps and no other; the PDF editors' file needs the page organiser's as well.
    expect(scripts.filter((script) => apps.includes(script)), `${path}: files of apps`).toHaveLength(app.group === 'pdf-edit' ? 2 : 1);
    expect(scripts.filter((script) => FRAME.test(script)), `${path}: the frame of a tool’s page`).toEqual([]);
    expect(code.some((file) => APP_FRAME.test(file)) && code.some((file) => APP_FILES.test(file)), `${path} names the app frame and the list of files`).toBe(true);
    // A stylesheet the page names is one its script goes on to add.
    const styles = await page.locator('link[rel="stylesheet"]').evaluateAll((links) => links.map((link) => new URL((link as HTMLLinkElement).href).pathname));
    expect(named.filter((file) => file.endsWith('.css') && !styles.includes(file)), `${path} names stylesheets its script does not add`).toEqual([]);
    const total = weigh([...entry, ...code]);
    if (total.raw > largest.raw) largest = { ...total, path };
    await closeIt(page);
  }
  // No app's page waits for more script than this: a little above the largest today (the two apps that query files
  // with DuckDB, 320 KB, 97 KB gzipped). Every app's page waited for 452 KB when the apps were one file.
  expect(largest.raw, `the most script an app’s page names: ${largest.path}`).toBeLessThanOrEqual(350_000);
  expect(largest.gzip, `the most script an app’s page names, gzipped: ${largest.path}`).toBeLessThanOrEqual(130_000);
  expect(largest.raw).toBeGreaterThan(250_000);
});

test('the catalogue is one file with every page in it, and the script a page starts with has none of it', () => {
  const assets = readdirSync(new URL('../../web/dist/assets/', import.meta.url));
  const catalogues = assets.filter((name) => CATALOGUE.test(`/assets/${name}`));
  expect(catalogues).toHaveLength(1);
  const catalogue = distFile(`/assets/${catalogues[0]}`).toString('utf8');
  expect(catalogue.length).toBeGreaterThan(500_000);
  const entries = assets.filter((name) => /^index-[\w-]+\.js$/.test(name));
  expect(entries).toHaveLength(1);
  const entry = distFile(`/assets/${entries[0]}`).toString('utf8');
  expect(sizeOf(`/assets/${entries[0]}`).raw).toBeLessThan(65_000);
  // A tool's description (web/src/generated/tools-index.json), another name's (src/aliases.ts) and a section's
  // featured tool (src/taxonomy.ts): in the catalogue, and not in the entry script.
  for (const text of ['Pretty-print JSON with a chosen indent', 'Convert kilograms to pounds exactly', 'Count words, characters, sentences and lines as you type.']) {
    expect(catalogue.includes(text), `the catalogue says “${text}”`).toBe(true);
    expect(entry.includes(text), `the entry script says “${text}”`).toBe(false);
  }
  // Nor does the entry script wait for the catalogue: it names it only as a file to fetch later.
  expect(entry).not.toMatch(/^import[^;]*catalogue-/m);
  expect(entry).not.toMatch(/from"\.\/catalogue-/);
});

test('a tool can be used, and search asked, before the list of pages has arrived; search answers the moment it does', async ({ page }) => {
  const list = await hold(page, CATALOGUE);
  await openMeanwhile(page, '/word-counter');
  // The tool's own page needs none of it.
  await page.getByLabel('Input (required)').pressSequentially('one two three');
  await expect(page.getByLabel('Output')).toContainText('words: 3');
  await expect(page.locator('main .related-list a').first()).toBeVisible();
  await expect(page.locator('main .tool-head .lede')).toBeVisible();

  await page.keyboard.press('Control+k');
  const input = paletteInput(page);
  await input.pressSequentially('json format');
  await list.asked;
  // One line says the list is on its way; there is nothing to choose yet.
  await expect(palette(page).locator('.ai-status')).toHaveText(LIST_LOADING);
  await expect(palette(page).getByRole('option')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/word-counter');
  list.release();
  // With no further key pressed, what was typed is searched.
  const options = palette(page).getByRole('option');
  await expect(options.first()).toHaveAttribute('data-id', 'json-format');
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  await expect(palette(page).locator('.ai-status')).toHaveCount(0);
  // From here on every key is answered at once, from what is in the page.
  await input.fill('');
  await input.pressSequentially('webp to png');
  await expect(options.first()).toHaveAttribute('data-id', 'webp-to-png');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/webp-to-png');
});

test('a link followed before the list of pages has arrived waits for it, in the page, and back and forward work', async ({ page }) => {
  const list = await hold(page, CATALOGUE);
  await openMeanwhile(page, '/json-format');
  await page.evaluate(() => { (window as { stayed?: boolean }).stayed = true; });
  const link = page.locator('main .related-list a', { hasText: 'json-validate' });
  await link.click();
  // The address changes at once and a line stands in for the page; nothing is reloaded.
  await expect(page).toHaveURL('/json-validate');
  await expect(page.locator('main')).toHaveText('Loading…');
  await expect(page.locator('main > p.note')).toHaveAttribute('role', 'status');
  list.release();
  await expect(page.locator('main h1')).toHaveText('JSON Validator');
  await expect(page).toHaveTitle('JSON Validator – Free Online · Gruntkit');
  await expect(page.locator('main .related-list a').first()).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('JSON Validator');

  // Back at the address the site was opened at, the page is drawn from the catalogue and says what it said as built.
  await page.goBack();
  await expect(page).toHaveURL('/json-format');
  await expect(page.locator('main h1')).toHaveText('JSON Formatter');
  await expect(page.locator('main .related-list a', { hasText: 'json-validate' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('JSON Formatter');
  await page.goForward();
  await expect(page).toHaveURL('/json-validate');
  await expect(page.locator('main h1')).toHaveText('JSON Validator');
  // A section and the home page, which are the catalogue's to draw once the site is open.
  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link').nth(1).click();
  await expect(page.locator('main h1')).toBeVisible();
  await expect(page).toHaveURL('/data');
  await expect(page.locator('main .group').first()).toBeVisible();
  await page.getByRole('link', { name: 'Gruntkit home' }).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('combobox').first()).toBeVisible();
  expect(await page.evaluate(() => (window as { stayed?: boolean }).stayed), 'no reload on the way').toBe(true);
});

test('when the list of pages cannot be fetched, search and links say so, and the page already open still works', async ({ page, problems }) => {
  problems.allow.push(/Failed to load resource|net::ERR|dynamically imported module|Importing a module script failed/);
  await page.route(CATALOGUE, (route) => route.abort());
  await openPage(page, '/word-counter');
  await page.getByLabel('Input (required)').pressSequentially('one two');
  await expect(page.getByLabel('Output')).toContainText('words: 2');

  await page.keyboard.press('Control+k');
  const input = paletteInput(page);
  await input.pressSequentially('json');
  await expect(palette(page).locator('.ai-status')).toHaveText(LIST_FAILED);
  await expect(palette(page).getByRole('option')).toHaveCount(0);
  await page.keyboard.press('Escape');
  // A link to another page: the address changes, and one line says the page could not be loaded.
  await page.locator('main .related-list a').first().click();
  await expect(page).not.toHaveURL('/word-counter');
  await expect(page.locator('main')).toHaveText('This page could not be loaded. Check your connection and reload the page.');

  // Back at the tool, which is drawn from the catalogue now that its built page is gone, the same line says so.
  await page.goBack();
  await expect(page).toHaveURL('/word-counter');
  await expect(page.locator('main')).toHaveText('This page could not be loaded. Check your connection and reload the page.');
  // A reload fetches the page anew, and the tool on it works as before.
  await page.reload();
  await expect(page.locator('main .prerendered')).toHaveCount(0);
  await page.getByLabel('Input (required)').pressSequentially('one two three');
  await expect(page.getByLabel('Output')).toContainText('words: 3');
});

test('a page reached by a link shows the worked example, the conversion table and the further examples its built page has', async ({ page }) => {
  await openPage(page, '/weight-converter');
  await page.evaluate(() => { (window as { stayed?: boolean }).stayed = true; });
  await page.locator('main a[href="/kg-to-lbs"]').first().click();
  await expect(page).toHaveURL('/kg-to-lbs');
  await expect(page.locator('main h1')).toHaveText('kg to lbs Converter');
  // What only the build can make (it runs the tool for them) is read from the page's own HTML (web/src/built-details.ts).
  await expect(page.locator('main .worked h2')).toHaveText('kg to lbs Converter example');
  await expect(page.locator('main .worked')).toContainText('70 kg (kilogram) = 154.323583529 lb (pound)');
  await expect(page.getByRole('heading', { name: 'Kilograms to pounds conversion table' })).toBeVisible();
  await expect(page.locator('main .facts-table').first()).toContainText('2.20462');
  await expect(page.locator('main #details')).toHaveAttribute('data-path', 'kg-to-lbs');
  await expect(page.locator('main .agent-cli')).toContainText("npx -y gruntkit weight-converter --value '70' --from 'kg' --to 'lb'");
  // The tool on it works.
  await page.getByLabel('Value (required)').fill('2');
  await expect(page.getByLabel('Output')).toContainText('2 kg (kilogram) = 4.409');

  // Back at the page the site was opened at, and forward again: each has its own section, and there is one of it.
  await page.goBack();
  await expect(page).toHaveURL('/weight-converter');
  await expect(page.locator('main #details')).toHaveAttribute('data-path', 'weight-converter');
  await page.goForward();
  await expect(page).toHaveURL('/kg-to-lbs');
  await expect(page.locator('main #details')).toHaveAttribute('data-path', 'kg-to-lbs');
  await expect(page.locator('#details')).toHaveCount(1);
  await expect(page.locator('main .worked')).toHaveCount(1);
  expect(await page.evaluate(() => (window as { stayed?: boolean }).stayed), 'no reload on the way').toBe(true);
});

test('when the HTML of a page reached by a link cannot be fetched, the page is drawn without its examples and the tool works', async ({ page, problems }) => {
  problems.allow.push(/Failed to load resource|net::ERR/);
  await openPage(page, '/weight-converter');
  let refused = 0;
  await page.route('**/kg-to-lbs', (route) => { refused += 1; return route.abort(); });
  await page.locator('main a[href="/kg-to-lbs"]').first().click();
  await expect(page).toHaveURL('/kg-to-lbs');
  await expect(page.locator('main h1')).toHaveText('kg to lbs Converter');
  await expect(page.locator('main .worked')).toHaveCount(0);
  await expect(page.locator('main #details')).toHaveCount(0);
  // Without an example of its own the agent box says how to ask what the tool takes.
  await expect(page.locator('main .agent-cli')).toContainText('npx -y gruntkit describe kg-to-lbs');
  await page.getByLabel('Value (required)').fill('2');
  await expect(page.getByLabel('Output')).toContainText('2 kg (kilogram) = 4.409');
  expect(refused).toBe(1);

  // The failure is not remembered: the next visit asks again, and gets the page's examples.
  await page.unroute('**/kg-to-lbs');
  await page.goBack();
  await expect(page).toHaveURL('/weight-converter');
  await page.goForward();
  await expect(page).toHaveURL('/kg-to-lbs');
  await expect(page.locator('main .worked h2')).toHaveText('kg to lbs Converter example');
});

test('a link to a place on the same page scrolls there and draws nothing again, with or without the list of pages', async ({ page }) => {
  // The list of pages is held back: a page drawn again would have to wait for it, with "Loading…" in its place.
  const list = await hold(page, CATALOGUE);
  await openMeanwhile(page, '/pdf');
  await page.evaluate(() => { document.querySelector('main h1')!.setAttribute('data-as-drawn', ''); });
  await page.getByRole('navigation', { name: 'Jobs on this page' }).getByRole('link', { name: 'Convert' }).click();
  await expect(page).toHaveURL('/pdf#convert');
  await expect(page.getByRole('heading', { name: 'Convert' })).toBeInViewport();
  await expect(page.locator('main h1[data-as-drawn]')).toHaveCount(1);
  // Back to the top of the page and forward again, still the same page.
  await page.goBack();
  await expect(page).toHaveURL('/pdf');
  await page.goForward();
  await expect(page).toHaveURL('/pdf#convert');
  await expect(page.getByRole('heading', { name: 'Convert' })).toBeInViewport();
  await expect(page.locator('main h1[data-as-drawn]')).toHaveCount(1);
  list.release();

  // On a tool's page, the skip link leaves what was typed where it is.
  await openPage(page, '/word-counter');
  await page.getByLabel('Input (required)').fill('one two three');
  await expect(page.getByLabel('Output')).toContainText('words: 3');
  await page.evaluate(() => { (document.querySelector('a[href="#main"]') as HTMLAnchorElement).click(); });
  await expect(page).toHaveURL('/word-counter#main');
  await expect(page.getByLabel('Input (required)')).toHaveValue('one two three');
  await expect(page.getByLabel('Output')).toContainText('words: 3');
  // A link to another page still opens it, and back returns to the tool.
  await page.locator('main .related-list a').first().click();
  await expect(page).not.toHaveURL(/word-counter/);
  await page.goBack();
  await expect(page).toHaveURL('/word-counter#main');
  await expect(page.locator('main h1')).toHaveText('Word Counter');
});

test('a page opened at its own address does not ask for its own HTML a second time', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (request) => { const { pathname } = new URL(request.url()); if (!pathname.includes('.')) asked.push(pathname); });
  // An app's page carries no section of examples; a tool's page carries one.
  for (const path of ['/stopwatch', '/json-format']) {
    asked.length = 0;
    await openPage(page, path);
    await expect(page.locator('main h1')).toBeVisible();
    await page.waitForTimeout(300);
    expect(asked.filter((each) => each === path), path).toHaveLength(1);
  }
});
