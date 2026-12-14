// The AI image apps, running their real models from vendor-build/ (node scripts/fetch-ai-models.ts),
// which vite preview serves at /vendor/. Without a model there, its test is skipped.
import { existsSync } from 'node:fs';
import { MODELS, storedName, type AiModel } from '../../src/engines/vision-ai/models.ts';
import { PORTRAIT_JPEG } from '../../src/examples/vision-ai-samples.ts';
import { download, expect, makePng, openPage, pngSize, test } from './helpers.ts';

const fetched = (model: AiModel) => model.files.every((file) => existsSync(new URL(`../../vendor-build/${model.name}/${model.version}/${storedName(file)}`, import.meta.url)));
const missing = (model: AiModel) => (fetched(model) && fetched(MODELS.onnxruntime) ? undefined : `${model.name} is not in vendor-build/ (node scripts/fetch-ai-models.ts ${model.name})`);

test('remove-object paints a mark over the photo and fills it in with LaMa', async ({ page }) => {
  const why = missing(MODELS.lama);
  test.skip(why !== undefined, why);
  test.setTimeout(240_000);
  await openPage(page, '/remove-object');
  const status = page.locator('.app [role=status]').first();
  await expect(page.getByRole('button', { name: 'Remove' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeHidden();
  await page.getByLabel('Photo', { exact: true }).setInputFiles({ name: 'astronaut.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(PORTRAIT_JPEG, 'base64') });
  await expect(status).toContainText('160 x 160');
  // Without a mark there is nothing to do.
  await page.getByRole('button', { name: 'Remove' }).click();
  await expect(status).toHaveText('Paint over what should go first, or type a rectangle.');
  // A stroke down the space shuttle at the top right.
  const canvas = page.locator('canvas.ai-paint');
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.84, box.y + box.height * 0.05);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.84, box.y + box.height * 0.5, { steps: 8 });
  await page.mouse.up();
  await page.getByRole('button', { name: 'Remove' }).click();
  await expect(status).toContainText(/^Removed\. \d+ pixels filled by LaMa/, { timeout: 220_000 });
  const { name, bytes } = await download(page, () => page.getByRole('link', { name: 'Download PNG' }).click());
  expect(name).toMatch(/^astronaut-removed-\d{8}-\d{6}\.png$/);
  expect(pngSize(bytes)).toEqual({ width: 160, height: 160 });
  // A second removal, then Undo: the download is the one-removal picture again, not the newest.
  await page.getByLabel('Or rectangles (x,y,width,height; …)').fill('10,10,30,30');
  await page.getByRole('button', { name: 'Remove' }).click();
  await expect(status).toContainText(/^Removed\. \d+ pixels filled by LaMa/, { timeout: 220_000 });
  const second = await download(page, () => page.getByRole('link', { name: 'Download PNG' }).click());
  expect(Buffer.compare(second.bytes, bytes)).not.toBe(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(status).toHaveText('Went back one step.');
  const back = await download(page, () => page.getByRole('link', { name: 'Download PNG' }).click());
  expect(Buffer.compare(back.bytes, bytes)).toBe(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(status).toHaveText('Went back one step.');
  await expect(page.getByRole('link', { name: 'Download PNG' })).toBeHidden();
});

test('remove-object refuses a photo over 24 million pixels as soon as it is chosen, before any painting', async ({ page }) => {
  await openPage(page, '/remove-object');
  const status = page.locator('.app [role=status]').first();
  await page.getByLabel('Photo', { exact: true }).setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: makePng(5000, 4900) });
  await expect(status).toHaveText('The picture is 5000 x 4900 pixels; this tool takes up to 24 million pixels. Make it smaller first with Image Resize.', { timeout: 30_000 });
  await expect(status.getByRole('link', { name: 'Image Resize' })).toHaveAttribute('href', '/image-resize');
  await expect(page.locator('canvas.ai-paint')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Remove' })).toBeDisabled();
});

test('webcam-virtual-background opens the camera only when asked, and draws each frame with MODNet', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Uses Chromium\'s fake camera');
  const why = missing(MODELS.modnet);
  test.skip(why !== undefined, why);
  test.setTimeout(180_000);
  await page.addInitScript(() => {
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    (window as unknown as { cameraOpened: number }).cameraOpened = 0;
    navigator.mediaDevices.getUserMedia = (constraints) => { (window as unknown as { cameraOpened: number }).cameraOpened++; return open(constraints); };
  });
  await openPage(page, '/webcam-virtual-background');
  const status = page.locator('.app [role=status]').first();
  await expect(status).toHaveText('The camera stays off until you press the button. Nothing is recorded or sent anywhere.');
  expect(await page.evaluate(() => (window as unknown as { cameraOpened: number }).cameraOpened)).toBe(0);
  await expect(page.getByRole('button', { name: 'Take photo' })).toBeDisabled();
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await expect(status).toHaveText('Camera on. Everything happens on this device.', { timeout: 150_000 });
  const live = page.locator('canvas.ai-live');
  await expect(live).toBeVisible();
  expect(await live.evaluate((el: HTMLCanvasElement) => el.width)).toBeGreaterThan(0);
  await page.getByLabel('Background', { exact: true }).selectOption('colour');
  const { name, bytes } = await download(page, () => page.getByRole('button', { name: 'Take photo' }).click());
  expect(name).toMatch(/^gruntkit-background-\d{8}-\d{6}\.png$/);
  expect(pngSize(bytes).width).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Turn off camera' }).click();
  await expect(status).toHaveText('Camera off.');
  await expect(live).toBeHidden();
});

test('webcam-virtual-background clears a refused picture once a good one is chosen', async ({ page }) => {
  await openPage(page, '/webcam-virtual-background');
  const status = page.locator('.app [role=status]').first();
  await page.getByLabel('Background', { exact: true }).selectOption('picture');
  await expect(status).toHaveText('Choose a background picture below; until then the colour is used.');
  const pick = page.getByLabel('Background picture', { exact: true });
  await pick.setInputFiles({ name: 'notes.png', mimeType: 'image/png', buffer: Buffer.from('not a picture') });
  await expect(status).toHaveText('That file is not an image this browser can read.');
  await pick.setInputFiles({ name: 'portrait.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(PORTRAIT_JPEG, 'base64') });
  await expect(status).toHaveText('Background picture ready (160 × 160).');
  await expect(page.getByLabel('Background', { exact: true })).toHaveValue('picture');
});
