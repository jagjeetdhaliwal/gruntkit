// A media tool page: FFmpeg (ffmpeg.wasm) is fetched only when a media tool runs,
// from this site's /vendor/ffmpeg/ path, with its progress shown; the page carries
// the GPL notice; results can be played back.
import { expect, openPage, test } from './helpers.ts';

/** A 0.5 s, 8 kHz, 16-bit mono WAV of a 440 Hz tone. */
function toneWav(): Buffer {
  const rate = 8000, frames = 4000;
  const out = Buffer.alloc(44 + frames * 2);
  out.write('RIFF', 0); out.writeUInt32LE(out.length - 8, 4); out.write('WAVE', 8);
  out.write('fmt ', 12); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24); out.writeUInt32LE(rate * 2, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34);
  out.write('data', 36); out.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) out.writeInt16LE(Math.round(16000 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2);
  return out;
}

test('a media tool loads FFmpeg on first run, shows progress and plays the result', async ({ page }) => {
  test.setTimeout(120_000);
  const vendor: string[] = [];
  page.on('request', (request) => { if (request.url().includes('/vendor/ffmpeg/')) vendor.push(new URL(request.url()).pathname); });

  await openPage(page, '/audio-tempo');
  await expect(page.getByText(/GPL-2\.0-or-later/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'ffmpeg.wasm' })).toHaveAttribute('href', /github\.com\/ffmpegwasm\/ffmpeg\.wasm\/tree\/v\d/);
  expect(vendor, 'nothing is fetched before a media tool runs').toEqual([]);

  // Record every status the page shows while it works.
  await page.evaluate(() => {
    const seen: string[] = ((window as unknown as { statuses: string[] }).statuses = []);
    const status = document.querySelector('.status')!;
    new MutationObserver(() => seen.push(status.textContent ?? '')).observe(status, { childList: true, characterData: true, subtree: true });
  });
  await page.getByLabel('input (required)').setInputFiles({ name: 'tone.wav', mimeType: 'audio/wav', buffer: toneWav() });
  await page.getByLabel('tempo (required)').fill('2');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText(/Done/, { timeout: 90_000 });
  await expect(page.getByLabel('Output')).toContainText('tone-tempo-2x.wav: WAV 16-bit');

  const statuses = await page.evaluate(() => (window as unknown as { statuses: string[] }).statuses);
  expect(statuses.some((text) => /Loading FFmpeg|Downloading FFmpeg|Starting FFmpeg/.test(text)), statuses.join(' / ')).toBe(true);
  expect(vendor.every((path) => /^\/vendor\/ffmpeg\/\d+\.\d+\.\d+\/ffmpeg-core\.(js|wasm)$/.test(path)), vendor.join(', ')).toBe(true);
  expect(vendor.some((path) => path.endsWith('.wasm'))).toBe(true);
  await expect(page.locator('.downloads audio')).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'Download tone-tempo-2x.wav' })).toBeVisible();
});
