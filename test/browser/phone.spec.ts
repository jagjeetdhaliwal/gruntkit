// The site at phone width: the sidebar becomes a menu and the grids stack.
import type { Page } from '@playwright/test';
import { expect, makePdf, openPage, test } from './helpers.ts';

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

test('the sidebar is a menu on a phone, and no page is wider than the screen', async ({ page }) => {
  await openPage(page, '/');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link', { name: /^Images/ })).toBeHidden();
  const menu = page.getByRole('button', { name: 'Menu' });
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await menu.tap();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await expect(nav.getByRole('link', { name: /^Images/ })).toBeVisible();
  await nav.getByRole('link', { name: /^Images/ }).tap();
  await expect(page).toHaveURL('/images');
  await expect(page.locator('main h1')).toHaveText('Image tools');
  // Following a link closes the menu.
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(nav.getByRole('link', { name: /^Images/ })).toBeHidden();
  // The tool grid is one column.
  const columns = await page.locator('.tool-grid').first().evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
  expect(columns).toBe(1);

  for (const path of ['/', '/images', '/word-counter', '/stopwatch', '/your-data', '/agents', '/about', '/changelog', '/privacy', '/latex-editor']) {
    await openPage(page, path);
    expect(await overflow(page), path).toBeLessThanOrEqual(0);
  }
  // The tool page's two panes stack.
  await openPage(page, '/word-counter');
  const [input, result] = await Promise.all(['.pane-in', '.pane-out'].map((selector) => page.locator(selector).boundingBox()));
  expect(result!.y).toBeGreaterThanOrEqual(input!.y + input!.height - 2);
  // The search still opens from the top bar.
  await page.getByRole('button', { name: /Search \d+ tools/ }).tap();
  await expect(page.getByRole('dialog', { name: 'Search tools' })).toBeVisible();
});

test('the PDF presenter\'s slide bar fits a phone screen', async ({ page }) => {
  await openPage(page, '/pdf-presentation');
  await page.getByLabel('PDF file').setInputFiles({ name: 'deck.pdf', mimeType: 'application/pdf', buffer: await makePdf(['One', 'Two']) });
  await expect(page.getByRole('button', { name: 'Full screen' })).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});
