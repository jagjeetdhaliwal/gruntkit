// Touch alone, on a phone-sized screen. The android project (Chromium) gets real
// touch drags through the DevTools protocol; Playwright can only send taps to
// WebKit, so on the iphone project the drag tests are skipped and the tap tests run.
import type { Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { download, expect, makePdf, makePng, onPage, openPage, test, wholePage } from './helpers.ts';
import { pdfColours } from './pdf-read.ts';

const NO_DRAG = 'Playwright can send only taps to WebKit, not touch drags';

type Point = { x: number; y: number };

/** A one-finger drag made of real touch events (Chromium only). */
async function touchDrag(page: Page, from: Point, to: Point, steps = 12): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const at = (i: number) => [{ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
  for (let i = 1; i <= steps; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(i) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

async function centre(page: Page, selector: string): Promise<Point> {
  const target = page.locator(selector).first();
  await target.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
  const box = (await target.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test('a tap reaches the page as a touch', async ({ page }) => {
  await openPage(page, '/stopwatch');
  const kinds = page.evaluate(() => new Promise<string>((resolve) => addEventListener('pointerdown', (event) => resolve(event.pointerType), { once: true })));
  await page.getByRole('button', { name: 'Start' }).tap();
  expect(await kinds).toBe('touch');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
});

test('pdf-organizer: tapping a page and the move buttons reorders and saves', async ({ page }) => {
  const doc = await PDFDocument.create();
  for (let i = 0; i < 4; i++) doc.addPage([600 + 10 * i, 800]);
  await openPage(page, '/pdf-organizer');
  await page.getByLabel('PDF files').setInputFiles({ name: 'four.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) });
  const tiles = page.getByRole('option');
  await expect(tiles).toHaveCount(4);
  await tiles.nth(0).tap();
  await expect(tiles.nth(0)).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Move later' }).tap();
  await page.getByRole('button', { name: 'Move later' }).tap();
  await expect(tiles.locator('.po-src')).toHaveText(['p2', 'p3', 'p1', 'p4']);
  // A second tap on the same page clears it; then the last page is turned.
  await tiles.nth(2).tap();
  await expect(tiles.nth(2)).toHaveAttribute('aria-selected', 'false');
  await tiles.nth(3).tap();
  await page.getByRole('button', { name: 'Turn right' }).tap();
  await page.getByRole('button', { name: 'Move to start' }).tap();
  await expect(tiles.locator('.po-src')).toHaveText(['p4 ↻90°', 'p2', 'p3', 'p1']);
  const saved = await download(page, () => page.getByRole('button', { name: 'Save as a new PDF' }).tap());
  const pages = (await PDFDocument.load(saved.bytes)).getPages();
  expect(pages.map((p) => [p.getWidth(), p.getRotation().angle])).toEqual([[630, 90], [610, 0], [620, 0], [600, 0]]);
});

test('pdf-editor: a tap with the text tool places text there', async ({ page }) => {
  await openPage(page, '/pdf-editor');
  await page.getByLabel('PDF file').setInputFiles({ name: 'one.pdf', mimeType: 'application/pdf', buffer: await makePdf(['Page one']) });
  await wholePage(page);
  await page.getByRole('button', { name: 'Text', exact: true }).tap();
  const point = await onPage(page, 300, 400);
  await page.touchscreen.tap(point.x, point.y);
  const text = page.getByLabel(/^Text of the selected object/);
  await expect(text).toBeEnabled();
  await text.fill('Tapped');
  await expect(page.locator('.pe-layer text')).toHaveText('Tapped');
  // The text starts where the finger went down.
  const placed = await page.locator('.pe-layer text').first().evaluate((el: SVGTextElement) => [el.getBBox().x, el.getBBox().y]);
  expect(Math.abs(placed[0]! - 300)).toBeLessThan(10);
  expect(Math.abs(placed[1]! - 400)).toBeLessThan(30);
});

test('pdf-editor: a finger draws a line without scrolling the page', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_DRAG);
  await openPage(page, '/pdf-editor');
  await page.getByLabel('PDF file').setInputFiles({ name: 'one.pdf', mimeType: 'application/pdf', buffer: await makePdf(['Page one']) });
  await wholePage(page);
  await page.getByRole('button', { name: 'Draw', exact: true }).tap();
  const from = await onPage(page, 100, 300);
  const to = await onPage(page, 450, 500);
  // Where the page sits on the screen: a finger that scrolled instead of drawing would move it.
  const onScreen = async () => { const box = (await page.locator('.pe-layer').boundingBox())!; return [Math.round(box.x), Math.round(box.y)]; };
  const before = await onScreen();
  await touchDrag(page, from, to);
  await expect(page.locator('.pe-layer .pe-item')).toHaveCount(1);
  expect(await onScreen()).toEqual(before);
  // The ink covers the stroke from end to end.
  const box = await page.locator('.pe-layer .pe-item').first().evaluate((el: SVGGraphicsElement) => { const b = el.getBBox(); return [b.x, b.y, b.width, b.height]; });
  expect(box[0]!).toBeLessThan(110);
  expect(box[0]! + box[2]!).toBeGreaterThan(440);
  expect(box[1]!).toBeLessThan(310);
  expect(box[1]! + box[3]!).toBeGreaterThan(490);
  const saved = await download(page, () => page.getByRole('button', { name: 'Save as a new PDF' }).tap());
  expect((await pdfColours(saved.bytes))[0]!.stroke).toContain('#1f3fbf');
});

test('photo-editor: dragging the crop handles and the crop box with a finger', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_DRAG);
  await openPage(page, '/photo-editor');
  await page.getByLabel('Image', { exact: true }).setInputFiles({ name: 'halves.png', mimeType: 'image/png', buffer: makePng(400, 300) });
  await expect(page.locator('.ph-dims')).toHaveText('Original 400 × 300. Export will be 400 × 300.');
  await page.getByRole('button', { name: 'Draw crop' }).tap();
  const field = (label: string) => page.getByLabel(label, { exact: true });
  await expect(field('Width')).toHaveValue('400');
  const sheet = (await page.locator('.ph-sheet').boundingBox())!;
  const scale = sheet.width / 400;

  // Bottom right corner: 100 image pixels in from the right, 60 up from the bottom.
  const corner = await centre(page, '.ph-handle[data-handle="se"]');
  await touchDrag(page, corner, { x: corner.x - 100 * scale, y: corner.y - 60 * scale });
  await expect.poll(async () => [Number(await field('Width').inputValue()), Number(await field('Height').inputValue())]).toEqual([expect.closeTo(300, -1), expect.closeTo(240, -1)]);

  // Top left corner: 50 in from the left.
  const topLeft = await centre(page, '.ph-handle[data-handle="nw"]');
  await touchDrag(page, topLeft, { x: topLeft.x + 50 * scale, y: topLeft.y });
  await expect.poll(async () => Number(await field('Left (x)').inputValue())).toBeCloseTo(50, -1);

  // The box itself: moved 30 pixels down, keeping its size.
  const width = await field('Width').inputValue();
  const middle = await centre(page, '.ph-crop');
  await touchDrag(page, middle, { x: middle.x, y: middle.y + 30 * scale });
  await expect.poll(async () => Number(await field('Top (y)').inputValue())).toBeCloseTo(30, -1);
  await expect(field('Width')).toHaveValue(width);

  await page.getByRole('button', { name: 'Done cropping' }).tap();
  const w = Number(width), h = Number(await field('Height').inputValue());
  await expect(page.locator('.ph-dims')).toHaveText(`Original 400 × 300. Export will be ${w} × ${h}.`);
});
