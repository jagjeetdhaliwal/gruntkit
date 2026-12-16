// Shared pieces for the browser tests: a `test` that fails on page errors and
// console errors, sample files made in memory, and download helpers.
import { readFile } from 'node:fs/promises';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { test as base, expect, type Download, type Page } from '@playwright/test';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export { expect };

interface Problems {
  /** Console errors matching one of these are expected by the test and not counted. */
  allow: RegExp[];
}

/**
 * Like Playwright's `test`, but every page error and console error fails the test,
 * unless the test lists it in `problems.allow`.
 */
export const test = base.extend<{ problems: Problems }>({
  problems: [async ({ page }, use) => {
    const problems: Problems = { allow: [] };
    const seen: string[] = [];
    page.on('pageerror', (error) => seen.push(`page error: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() === 'error') seen.push(`console error: ${message.text()}`);
    });
    await use(problems);
    expect(seen.filter((line) => !problems.allow.some((pattern) => pattern.test(line))), 'page and console errors').toEqual([]);
  }, { auto: true }],
});

/**
 * The key that moves keyboard focus to the next control of any kind. Safari on a Mac stops plain Tab only at text
 * boxes and lists unless "Press Tab to highlight each item on a webpage" is switched on; Option+Tab stops at every
 * control, which is how its keyboard users reach buttons and checkboxes. (Seen in WebKit on macOS; elsewhere
 * WebKit, like Chromium and Firefox, stops plain Tab at every control.)
 */
export const nextControlKey = (browserName: string): string => (browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab');

/** Open an app (or any page) and wait until the page script has replaced the pre-built content. */
export async function openPage(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.locator('main .prerendered')).toHaveCount(0);
}

// ----- sample files -----

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0);
  return Buffer.concat([head, data, crc]);
}

/**
 * An RGB PNG: the left half red, the right half blue, so crops and turns can be told apart.
 * `grain` adds a fixed pseudo-random ±grain to every channel, giving lossy encoders detail to throw away.
 */
export function makePng(width: number, height: number, grain = 0): Buffer {
  const rows: Buffer[] = [];
  let seed = 1;
  const noise = () => (grain ? ((seed = (seed * 1103515245 + 12345) >>> 0) % (2 * grain + 1)) - grain : 0);
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x++) row.set((x < width / 2 ? [220, 30, 30] : [30, 30, 220]).map((value) => value + noise()), 1 + x * 3);
    rows.push(row);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

/** Width and height from a PNG's header. */
export function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(bytes.subarray(1, 4).toString('ascii'), 'PNG signature').toBe('PNG');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** Decoded PNGs, so a test that samples many pixels of one screenshot decodes it once. */
const decodedPngs = new WeakMap<Buffer, { pixels: Buffer; stride: number; channels: number }>();

/** The RGBA colour of one pixel of an 8-bit RGB or RGBA, non-interlaced PNG. */
export function pngPixel(bytes: Buffer, x: number, y: number): number[] {
  const { pixels, stride, channels } = decodedPngs.get(bytes) ?? decodePng(bytes);
  const at = y * stride + x * channels;
  return [...pixels.subarray(at, at + channels), ...(channels === 3 ? [255] : [])];
}

function decodePng(bytes: Buffer): { pixels: Buffer; stride: number; channels: number } {
  const { width, height } = pngSize(bytes);
  const colourType = bytes[25]!;
  const channels = colourType === 6 ? 4 : colourType === 2 ? 3 : 0;
  expect(bytes[24], 'bit depth').toBe(8);
  expect(channels, 'colour type').toBeGreaterThan(0);
  const idat: Buffer[] = [];
  for (let at = 8; at < bytes.length;) {
    const length = bytes.readUInt32BE(at);
    if (bytes.toString('ascii', at + 4, at + 8) === 'IDAT') idat.push(bytes.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(height * stride);
  for (let row = 0; row < height; row++) {
    const filter = raw[row * (stride + 1)]!;
    for (let i = 0; i < stride; i++) {
      const value = raw[row * (stride + 1) + 1 + i]!;
      const left = i >= channels ? out[row * stride + i - channels]! : 0;
      const up = row > 0 ? out[(row - 1) * stride + i]! : 0;
      const corner = row > 0 && i >= channels ? out[(row - 1) * stride + i - channels]! : 0;
      const p = left + up - corner;
      const paeth = Math.abs(p - left) <= Math.abs(p - up) && Math.abs(p - left) <= Math.abs(p - corner) ? left : Math.abs(p - up) <= Math.abs(p - corner) ? up : corner;
      const predicted = [0, left, up, (left + up) >> 1, paeth][filter]!;
      out[row * stride + i] = (value + predicted) & 0xff;
    }
  }
  const decoded = { pixels: out, stride, channels };
  decodedPngs.set(bytes, decoded);
  return decoded;
}

/** A US Letter PDF with one line of text on each page. */
export async function makePdf(lines: string[]): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const line of lines) {
    const page = doc.addPage([612, 792]);
    page.drawText(line, { x: 72, y: 700, size: 24, font, color: rgb(0, 0, 0) });
  }
  return Buffer.from(await doc.save());
}

export const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 50 25" width="100" height="50"><rect width="50" height="25" fill="#2a9d8f"/><circle cx="12" cy="12" r="8" fill="#e76f51"/></svg>';

// ----- downloads -----

/**
 * Run `action`, wait for the download it starts, and return its name and bytes. A download started from script
 * must click a link that is in the document (saveBlob in web/src/dom.ts): some browsers ignore a detached one.
 */
export async function download(page: Page, action: () => Promise<unknown>): Promise<{ name: string; bytes: Buffer }> {
  await page.evaluate(() => {
    const w = window as typeof window & { __detachedDownloads?: string[] };
    if (w.__detachedDownloads) { w.__detachedDownloads.length = 0; return; }
    w.__detachedDownloads = [];
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      if (this.hasAttribute('download') && !this.isConnected) w.__detachedDownloads!.push(this.download);
      click.call(this);
    };
  });
  const [file] = await Promise.all([page.waitForEvent('download'), action()]);
  expect(await page.evaluate(() => (window as typeof window & { __detachedDownloads?: string[] }).__detachedDownloads ?? []), 'downloads started from a link outside the document').toEqual([]);
  return { name: file.suggestedFilename(), bytes: await bytesOf(file) };
}

export async function bytesOf(file: Download): Promise<Buffer> {
  const path = await file.path();
  return readFile(path);
}

// ----- the PDF editor's page -----

/** Zoom out until the whole page fits in its scrolling stage, and bring the stage into view. */
export async function wholePage(page: Page): Promise<void> {
  const stage = page.locator('.pe-pane:not([hidden]) .pe-stage, .app > .pe-stage').first();
  await expect(stage).toBeVisible();
  for (let i = 0; i < 12; i++) {
    const fits = await stage.evaluate((el) => el.querySelector<HTMLElement>('.pe-sheet')!.offsetHeight + 24 <= el.clientHeight);
    if (fits) break;
    await page.locator('.pe-pane:not([hidden]), .app').last().getByRole('button', { name: 'Zoom out' }).click();
  }
  await stage.scrollIntoViewIfNeeded();
}

/** A point on the shown page, in PDF points from its top left corner. */
export async function onPage(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const layer = page.locator('.pe-pane:not([hidden]) .pe-layer, .app > .pe-stage .pe-layer').first();
  // The whole page fits on screen (see wholePage), so showing the layer shows every point of it.
  await layer.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
  const box = (await layer.boundingBox())!;
  const size = await layer.evaluate((svg) => svg.getAttribute('viewBox')!.split(' ').map(Number));
  return { x: box.x + (x / size[2]!) * box.width, y: box.y + (y / size[3]!) * box.height };
}
