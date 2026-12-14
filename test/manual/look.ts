// Opens one site page in Chromium the way a person would, for the by-hand review pass (see test/manual/README.md):
// fills the form (a worked example, chosen values or local files), runs it, and reports what a reviewer needs:
// screenshots at desktop and phone widths in light and dark mode, the result, downloads, console errors, sideways
// scrolling, unlabelled controls and the keyboard order. The reviewer looks at the screenshots and judges.
//
//   node test/manual/look.ts <page> [--example N] [--args JSON] [--file key=/abs/path ...] [--no-run]
//                                   [--script steps.mjs] [--shots all|some|none] [--port 4500] [--out dir]
//
// --args takes the tool's parameters as JSON; {"fixture":"name"} gives a built-in sample file.
// --script names a module whose default export, async (page) => {}, runs after filling (for apps: clicks, typing).
// The site must be served from web/dist (the preview on port 4500 by default).
import { chromium, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { examples } from '../../src/examples/index.ts';
import { nodePlatform } from '../../src/node/platform.ts';
import { resolveTool } from '../../src/tools.ts';
import { buildArgs } from '../probe/inputs.ts';
import { fill, NotOnPage, submit } from '../probe/via-page.ts';

const argv = process.argv.slice(2);
const pageId = argv[0];
if (!pageId || pageId.startsWith('--')) {
  console.error('usage: node test/manual/look.ts <page> [--example N] [--args JSON] [--file key=/abs/path] [--no-run] [--script steps.mjs] [--shots all|some|none]');
  process.exit(2);
}
const option = (name: string) => { const i = argv.indexOf(name); return i < 0 ? undefined : argv[i + 1]; };
const many = (name: string) => argv.flatMap((value, i) => (argv[i - 1] === name ? [value] : []));
const port = Number(option('--port') ?? 4500);
const shots = option('--shots') ?? 'some';
const outDir = resolve(option('--out') ?? 'test/manual/shots');
mkdirSync(outDir, { recursive: true });

// An alias page (hash-md5, kg-to-lbs) has its main tool's form, with the alias's preset already filled in.
const tool = resolveTool(pageId)?.tool;
if (!tool && (argv.includes('--args') || argv.includes('--example') || argv.includes('--file'))) {
  console.error(`${pageId} is not a tool, so it has no form to fill; for an app or a site page use --script`);
  process.exit(2);
}
let args: Record<string, unknown> | undefined;
if (option('--example')) {
  const list = examples[pageId] ?? examples[tool!.id] ?? [];
  const example = list[Number(option('--example')) - 1];
  if (!example) { console.error(`${pageId} has no worked example ${option('--example')} (it has ${list.length})`); process.exit(2); }
  args = { ...example.args };
}
if (option('--args')) args = { ...args, ...JSON.parse(option('--args')!) };
// The page shows the alias's preset values; filled in again here so the check for required fields sees them.
const preset = resolveTool(pageId)?.preset;
if (args || (preset && many('--file').length)) args = { ...preset, ...args };
for (const spec of many('--file')) {
  const [key, path] = [spec.slice(0, spec.indexOf('=')), spec.slice(spec.indexOf('=') + 1)];
  const file = { name: basename(path), type: '', bytes: new Uint8Array(await readFile(path)) };
  args ??= {};
  const before = args[key];
  args[key] = before === undefined ? file : [...[before].flat(), file];
}

const report: string[] = [];
const say = (line: string) => report.push(line);
const browser = await chromium.launch({ args: ['--mute-audio'] });
const errors: string[] = [];

async function open(width: number, dark: boolean): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, colorScheme: dark ? 'dark' : 'light', acceptDownloads: true, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(`page error: ${error.message}`));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(`console: ${message.text().slice(0, 300)}`); });
  page.on('requestfailed', (request) => errors.push(`request failed: ${request.url()} ${request.failure()?.errorText ?? ''}`));
  const started = performance.now();
  await page.goto(`http://localhost:${port}/${pageId === 'index' ? '' : pageId}`, { waitUntil: 'load' });
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  if (tool) await page.locator('form.tool-form').waitFor({ timeout: 30_000 }).catch(() => {});
  say(`opened at ${width}px ${dark ? 'dark' : 'light'} in ${Math.round(performance.now() - started)} ms`);
  if ((await page.title()).startsWith('Not found')) { console.log(`PAGE NOT FOUND: /${pageId} shows the 404 page`); await browser.close(); process.exit(1); }
  return page;
}

/** Fill, run and (for apps) the reviewer's own steps. */
async function use(page: Page): Promise<void> {
  if (tool && args) {
    try {
      await fill(page, tool, await buildArgs(args, await nodePlatform()));
    } catch (error) {
      say(`could not fill the form: ${error instanceof NotOnPage ? error.message : String(error)}`);
      return;
    }
  }
  if (option('--script')) {
    const steps = (await import(pathToFileURL(resolve(option('--script')!)).href)).default as (page: Page) => Promise<void>;
    await steps(page);
  }
  if (tool && !argv.includes('--no-run')) {
    const started = performance.now();
    const reply = await submit(page, 120_000);
    if (reply === 'hang') { say('RESULT: no result within 120 s (still "Working…")'); return; }
    say(`RESULT (${reply.state}, ${Math.round(performance.now() - started)} ms): ${reply.text.slice(0, 1500)}${reply.text.length > 1500 ? ` … [${reply.text.length} characters]` : ''}`);
    for (const file of reply.files) say(`download: ${file.name} (${file.type || 'no type'}, ${Math.round(file.base64.length * 0.75)} bytes)`);
  }
}

/** Checks a person would notice: sideways scrolling, unnamed controls, images without text, the keyboard order. */
async function inspect(page: Page, width: number): Promise<void> {
  const facts = await page.evaluate(() => {
    const visible = (el: Element) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    const nameOf = (el: Element) => {
      const label = el.getAttribute('aria-label') ?? (el.getAttribute('aria-labelledby') ? document.getElementById(el.getAttribute('aria-labelledby')!)?.textContent : null)
        ?? ((el as HTMLInputElement).labels?.[0]?.textContent) ?? el.getAttribute('title') ?? (el as HTMLElement).innerText ?? (el as HTMLInputElement).value ?? el.getAttribute('alt');
      return (label ?? '').replace(/\s+/g, ' ').trim();
    };
    const wide = [...document.querySelectorAll('body *')].filter((el) => visible(el) && el.getBoundingClientRect().right > innerWidth + 1 && !el.closest('[style*="overflow"], pre, .table-wrap, [class*=scroll]'))
      .slice(0, 6).map((el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : ''} (right edge ${Math.round(el.getBoundingClientRect().right)}px)`);
    const unnamed = [...document.querySelectorAll('input, select, textarea, button, a[href], [role=button]')].filter((el) => visible(el) && (el as HTMLInputElement).type !== 'hidden' && !nameOf(el))
      .slice(0, 10).map((el) => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${(el as HTMLInputElement).type ? '[' + (el as HTMLInputElement).type + ']' : ''}`);
    const noAlt = [...document.querySelectorAll('img')].filter((img) => visible(img) && !img.hasAttribute('alt')).length;
    const h1 = [...document.querySelectorAll('h1')].map((h) => h.textContent?.trim());
    return { scroll: document.documentElement.scrollWidth, wide, unnamed, noAlt, h1, title: document.title, description: document.querySelector('meta[name=description]')?.getAttribute('content') ?? '' };
  });
  if (width === 1280) say(`title: ${facts.title} | h1: ${facts.h1.join(' / ') || 'NONE'} | description (${facts.description.length} chars): ${facts.description}`);
  say(`${width}px: ${facts.scroll > width + 1 ? `SCROLLS SIDEWAYS (page is ${facts.scroll}px wide)` : 'no sideways scrolling'}${facts.wide.length ? `; past the right edge: ${facts.wide.join(', ')}` : ''}`);
  if (facts.unnamed.length) say(`${width}px: controls with no accessible name: ${facts.unnamed.join(', ')}`);
  if (facts.noAlt) say(`${width}px: ${facts.noAlt} images without alt`);
}

async function keyboard(page: Page): Promise<void> {
  const order: string[] = [];
  // Start at the page's own content, as the skip link would; the sidebar's links come first otherwise.
  await page.evaluate(() => { const main = document.querySelector<HTMLElement>('main, #main, [role=main]'); if (main) { main.tabIndex = -1; main.focus(); } else (document.activeElement as HTMLElement | null)?.blur(); });
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press('Tab');
    const here = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return '';
      const s = getComputedStyle(el);
      const ring = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 || s.boxShadow !== 'none';
      const name = (el.getAttribute('aria-label') ?? (el as HTMLInputElement).labels?.[0]?.textContent ?? el.innerText ?? el.getAttribute('title') ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
      return `${el.tagName.toLowerCase()}${name ? ` "${name}"` : ''}${ring ? '' : ' (NO VISIBLE FOCUS)'}`;
    });
    if (!here) break;
    order.push(here);
  }
  say(`keyboard order (Tab, first ${order.length}): ${order.join(' → ')}`);
}

async function shoot(page: Page, name: string): Promise<void> {
  const path = `${outDir}/${pageId}-${name}.png`;
  // Full page, but not endless: a reviewer reads the top 3,000 pixels.
  // The window is made as tall as the page (fixed parts such as the sidebar then sit where they do on screen; a
  // full-page capture draws them part way down), up to the 3,000 pixels a reviewer reads, then put back.
  const viewport = page.viewportSize()!;
  const height = Math.min(await page.evaluate(() => document.documentElement.scrollHeight), 3000);
  await page.setViewportSize({ width: viewport.width, height: Math.max(height, viewport.height) });
  await page.waitForTimeout(200);
  await page.screenshot({ path });
  await page.setViewportSize(viewport);
  say(`screenshot: ${path}`);
}

try {
  const desktop = await open(1280, false);
  await use(desktop);
  await desktop.waitForTimeout(400);
  await inspect(desktop, 1280);
  await keyboard(desktop);
  if (shots !== 'none') await shoot(desktop, 'desktop-light');
  const variants: [number, boolean, string][] = shots === 'all' ? [[390, false, 'phone-light'], [390, true, 'phone-dark'], [1280, true, 'desktop-dark']] : shots === 'some' ? [[390, true, 'phone-dark']] : [[390, false, '']];
  for (const [width, dark, name] of variants) {
    const page = await open(width, dark);
    await use(page);
    await page.waitForTimeout(400);
    await inspect(page, width);
    if (name) await shoot(page, name);
  }
} finally {
  await browser.close();
}
const unique = [...new Set(errors)];
if (unique.length) say(`ERRORS (${unique.length}):\n  ${unique.slice(0, 12).join('\n  ')}`);
else say('no console or page errors');
console.log(report.join('\n'));
