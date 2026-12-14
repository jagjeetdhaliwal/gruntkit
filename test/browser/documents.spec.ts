// The document converters: pandoc (the official pandoc.wasm) is fetched only when a
// converter runs, from this site's /vendor/pandoc/ path, gzipped, with its progress
// shown; the page carries the GPL notice; a Word result can be downloaded and holds
// the text, and a text result is shown exactly. Needs vendor-build/pandoc/ (node
// scripts/fetch-pandoc.ts); without it the test is skipped.
import { existsSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { PANDOC_VERSION, PANDOC_WASM_FILE } from '../../src/engines/pandoc/version.ts';
import { download, expect, openPage, test } from './helpers.ts';

const HAVE_WASM = existsSync(new URL(`../../vendor-build/pandoc/${PANDOC_VERSION}/${PANDOC_WASM_FILE}`, import.meta.url));

test('a document converter loads pandoc on first run, shows progress, and converts in the browser', async ({ page }) => {
  test.skip(!HAVE_WASM, `vendor-build/pandoc/${PANDOC_VERSION}/${PANDOC_WASM_FILE} is missing: run node scripts/fetch-pandoc.ts`);
  test.setTimeout(120_000);
  const vendor: string[] = [];
  page.on('request', (request) => { if (request.url().includes('/vendor/')) vendor.push(new URL(request.url()).pathname); });

  await openPage(page, '/markdown-to-docx');
  await expect(page.getByText(/official pandoc\.wasm, GPL-2\.0-or-later/)).toBeVisible();
  await expect(page.getByRole('link', { name: `pandoc ${PANDOC_VERSION}` })).toHaveAttribute('href', `https://github.com/jgm/pandoc/tree/${PANDOC_VERSION}`);
  expect(vendor, 'nothing is fetched before a converter runs').toEqual([]);

  await page.evaluate(() => {
    const seen: string[] = ((window as unknown as { statuses: string[] }).statuses = []);
    const status = document.querySelector('.status')!;
    new MutationObserver(() => seen.push(status.textContent ?? '')).observe(status, { childList: true, characterData: true, subtree: true });
  });
  await page.getByLabel('Input', { exact: true }).fill('# Trip notes\n\nPack **light**.\n\n- Passport\n- Charger\n');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText(/Done/, { timeout: 90_000 });
  await expect(page.getByLabel('Output')).toContainText('Markdown (Pandoc) to Word: document.docx');

  const statuses = await page.evaluate(() => (window as unknown as { statuses: string[] }).statuses);
  expect(statuses.some((text) => /Downloading pandoc \(once\): [\d.]+ of [\d.]+ MB/.test(text)), statuses.join(' / ')).toBe(true);
  expect(vendor).toEqual([`/vendor/pandoc/${PANDOC_VERSION}/${PANDOC_WASM_FILE}`]);

  const file = await download(page, () => page.getByRole('link', { name: 'Download document.docx' }).click());
  expect(file.name).toBe('document.docx');
  const xml = new TextDecoder().decode(unzipSync(new Uint8Array(file.bytes))['word/document.xml']);
  expect(xml).toContain('Trip notes');
  expect(xml).toContain('Passport');

  // The same page session keeps pandoc started: the hub converts text without fetching it again.
  // Through the section page, which lists every converter (Related lists the closest five).
  await page.locator('main a.small-link').first().click();
  await page.locator('main a[href="/document-converter"]').first().click();
  await expect(page).toHaveURL(/\/document-converter$/);
  await page.getByLabel('Input', { exact: true }).fill('Title\n=====\n\nSee `the docs <https://example.com>`_.\n');
  await page.getByLabel('from').selectOption('rst');
  await page.getByLabel('To', { exact: true }).selectOption('gfm');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByLabel('Output')).toHaveText('# Title\n\nSee [the docs](https://example.com).', { timeout: 30_000 });
  expect(vendor).toHaveLength(1);
});
