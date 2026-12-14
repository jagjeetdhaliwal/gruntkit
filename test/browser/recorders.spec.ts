// The recorders and the webcam camera, fed by each engine's fake devices
// (see the launch options in playwright.config.ts).
import type { Page } from '@playwright/test';
import { download, expect, openPage, pngSize, test } from './helpers.ts';

/** The container a recording's first bytes announce. */
function container(bytes: Buffer): string {
  if (bytes.readUInt32BE(0) === 0x1a45dfa3) return 'webm';
  if (bytes.toString('ascii', 4, 8) === 'ftyp') return 'mp4';
  if (bytes.toString('ascii', 0, 4) === 'OggS') return 'ogg';
  return `unknown (${bytes.subarray(0, 8).toString('hex')})`;
}

const EXTENSION: Record<string, RegExp> = { webm: /\.webm$/, mp4: /\.(mp4|m4a)$/, ogg: /\.ogg$/ };

/**
 * Why an engine cannot run a capture test, or undefined when it can. Chromium and
 * Firefox have fake cameras and microphones, WebKit has mock devices, and Chromium
 * and WebKit have a fake screen.
 */
function captureLimit(browserName: string, screen: boolean): string | undefined {
  if (screen && browserName === 'firefox') return 'Firefox has no fake screen: with the prompt turned off it captures the real desktop, and headless it never delivers a frame to the recorder';
  return undefined;
}

async function record(page: Page, start: string, ms: number): Promise<{ name: string; bytes: Buffer }> {
  const status = page.locator('.app [role=status]').first();
  await page.getByRole('button', { name: start }).click();
  await expect(status).toHaveText('Recording.');
  await page.waitForTimeout(ms);
  await expect(page.getByRole('timer', { name: 'Recording length' })).not.toHaveText('00:00');
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(status).toContainText('Recording saved in this page');
  const link = page.locator('.wa-takes a[download]').first();
  return download(page, () => link.click());
}

for (const [id, start, kind] of [
  ['voice-recorder', 'Turn on microphone and record', 'audio'],
  ['webcam-recorder', 'Turn on camera and record', 'video'],
  ['screen-recorder', 'Choose what to share and record', 'video'],
] as const) {
  test(`${id} records a playable file`, async ({ page, browserName }) => {
    const limit = captureLimit(browserName, id === 'screen-recorder');
    test.skip(limit !== undefined, limit);
    await openPage(page, `/${id}`);
    const { name, bytes } = await record(page, start, 1600);
    expect(bytes.length).toBeGreaterThan(1000);
    const format = container(bytes);
    expect(name).toMatch(EXTENSION[format] ?? /^$/);
    expect(name).toContain(`gruntkit-${id.split('-')[0]}-`);
    if (format === 'webm' && browserName === 'chromium') {
      // Chromium writes no length into a recording; the app adds one, so players can show it and seek.
      expect(bytes.subarray(0, 4096).includes(Buffer.from([0x44, 0x89, 0x88]))).toBe(true);
      await expect.poll(() => page.locator('.wa-takes audio, .wa-takes video').first().evaluate((m: HTMLMediaElement) => (Number.isFinite(m.duration) ? m.duration : -1))).toBeGreaterThan(1);
    }
    // The take is listed with a player of the right kind.
    await expect(page.locator(`.wa-takes ${kind}`)).toHaveCount(1);
    // It is labelled with how long it ran (1.6 s of recording).
    await expect(page.locator('.wa-takes .wa-note').first()).toContainText(/ · 00:0[1-9] · /);
    // The camera is asked for HD, not left to the browser's 640 x 480 default (Chromium's fake camera can do it).
    if (id === 'webcam-recorder' && browserName === 'chromium') await expect(page.locator('.wa-takes .wa-note').first()).toContainText(' · 1280 × 720 · ');
    // Every device is let go once the recording stops.
    expect(await page.evaluate(() => (document.querySelector('.app video:not([controls])') as HTMLVideoElement | null)?.srcObject ?? null)).toBeNull();
  });
}

test('voice-recorder pause stops the clock and resume restarts it', async ({ page, browserName }) => {
  const limit = captureLimit(browserName, false);
  test.skip(limit !== undefined, limit);
  await openPage(page, '/voice-recorder');
  await page.getByRole('button', { name: 'Turn on microphone and record' }).click();
  await expect(page.locator('.app [role=status]').first()).toHaveText('Recording.');
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: 'Pause' }).click();
  const timer = page.getByRole('timer', { name: 'Recording length' });
  const held = await timer.textContent();
  await page.waitForTimeout(1200);
  await expect(timer).toHaveText(held!);
  await page.getByRole('button', { name: 'Resume' }).click();
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(page.locator('.wa-takes li')).toHaveCount(1);
});

test('webcam-photo takes a PNG at the camera\'s size', async ({ page, browserName }) => {
  const limit = captureLimit(browserName, false);
  test.skip(limit !== undefined, limit);
  await openPage(page, '/webcam-photo');
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await expect(page.locator('.app [role=status]').first()).toHaveText('Camera on.');
  const video = page.getByRole('application').or(page.locator('video[aria-label="Camera preview"]'));
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.videoWidth)).toBeGreaterThan(0);
  const size = await video.evaluate((el: HTMLVideoElement) => ({ width: el.videoWidth, height: el.videoHeight }));
  await page.getByRole('button', { name: 'Take photo' }).click();
  await expect(page.locator('.app [role=status]').first()).toHaveText('Photo 1 taken. Download it to keep it.');
  const { name, bytes } = await download(page, () => page.locator('.wa-takes a[download]').first().click());
  expect(name).toMatch(/^gruntkit-photo-\d{8}-\d{6}-1\.png$/);
  expect(pngSize(bytes)).toEqual(size);
  await page.getByRole('button', { name: 'Turn off camera' }).click();
  await expect(page.getByRole('button', { name: 'Take photo' })).toBeDisabled();
});

test('photo-booth takes a strip of photos after a countdown', async ({ page }) => {
  await openPage(page, '/photo-booth');
  const status = page.locator('.app [role=status]').first();
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await expect(status).toHaveText('Camera on.');
  await page.getByLabel('Photos').selectOption('3');
  await page.getByLabel('Layout').selectOption('grid');
  await page.getByLabel('Caption').fill('Test');
  await page.getByRole('button', { name: 'Take photos' }).click();
  await expect(status).toHaveText('Strip 1 ready. Download it to keep it.', { timeout: 20_000 });
  // Two columns of 640 px with three 24 px gaps; two rows of 480 px, their gaps and a caption band.
  const strip = page.getByRole('img', { name: 'Photo strip 1' });
  expect(await strip.evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight])).toEqual([1352, 2 * 480 + 2 * 24 + 70]);
  const { name, bytes } = await download(page, () => page.locator('.wa-takes a[download]').first().click());
  expect(name).toMatch(/^gruntkit-photo-strip-\d{8}-\d{6}-1\.jpg$/);
  expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
  // A strip can be stopped during its countdown.
  await page.getByRole('button', { name: 'Take photos' }).click();
  await expect(page.getByRole('button', { name: 'Turn off camera' })).toBeDisabled();
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(status).toHaveText('Stopped. No strip was made.');
  await expect(page.getByRole('img', { name: /^Photo strip/ })).toHaveCount(1);
  await page.getByRole('button', { name: 'Turn off camera' }).click();
  await expect(page.getByRole('button', { name: 'Take photos' })).toBeDisabled();
});
