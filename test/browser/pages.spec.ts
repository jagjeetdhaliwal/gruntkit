// Page addresses: loading each kind of page directly, following links without
// reloading, back and forward, old #/ links, alias presets, and running a tool.
import { execFileSync } from 'node:child_process';
import type { Page } from '@playwright/test';
import { aliases } from '../../src/aliases.ts';
import { sectionBySlug } from '../../src/taxonomy.ts';
import { HOME_DESCRIPTION, homeTitle, sectionCount, snippet, type Tagline } from '../../web/src/views.ts';
import { download, expect, makePng, openPage, test } from './helpers.ts';

const SITE = 'https://gruntkit.com';

interface Catalog { tools: { id: string; name: string; description: string }[] }
const alias = (id: string) => aliases.find((entry) => entry.id === id)!;

async function head(page: Page) {
  return page.evaluate(() => ({
    title: document.title,
    description: document.querySelector('meta[name="description"]')?.getAttribute('content'),
    canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href'),
    h1: document.querySelector('main h1')?.textContent,
    h1s: document.querySelectorAll('main h1').length,
  }));
}

/** Mark the window, so a later check can tell whether the page was reloaded. */
const mark = (page: Page) => page.evaluate(() => { (window as unknown as { marker: number }).marker = 42; });
const marked = (page: Page) => page.evaluate(() => (window as unknown as { marker?: number }).marker === 42);

/** The same call made with the command line, for comparison with the page. */
function cli(...args: string[]): string {
  return execFileSync(process.execPath, ['src/cli.ts', ...args], { encoding: 'utf8' }).replace(/\n$/, '');
}

test('each kind of page, loaded directly, has the right heading, title, description and canonical', async ({ page, request }) => {
  const catalog = await (await request.get('/catalog.json')).json() as Catalog;
  const tool = catalog.tools.find((entry) => entry.id === 'text-stats')!;
  // `says` is what a tool page's description ends with when there is room: 'local' only for a tool that works on
  // the visitor's own files and sends nothing, whose title says "No Upload".
  const cases: { path: string; h1: string; title: string; description: string; says?: Tagline; then?: () => Promise<void> }[] = [
    { path: '/text-stats', h1: tool.name, title: `${tool.name} – Free Online · Gruntkit`, description: tool.description, says: 'plain', then: () => expect(page.getByLabel('input (required)')).toBeVisible() },
    { path: '/pdf-merge', h1: 'Merge PDFs', title: 'Merge PDFs Online – Free, No Upload · Gruntkit', description: catalog.tools.find((entry) => entry.id === 'pdf-merge')!.description, says: 'local' },
    // A preset of a file tool, with a name too long for the site's name to follow.
    { path: '/schengen-visa-photo', h1: 'Schengen and UK Visa Photo (35 x 45 mm)', title: 'Schengen and UK Visa Photo (35 x 45 mm) – Free, No Upload', description: alias('schengen-visa-photo').blurb, says: 'local' },
    // The breach check goes over the network, so nothing is said about uploads.
    { path: '/password-strength-checker', h1: 'Password Strength Checker', title: 'Password Strength Checker – Free Online · Gruntkit', description: catalog.tools.find((entry) => entry.id === 'password-strength-checker')!.description, says: 'plain' },
    {
      path: '/word-counter', h1: 'Word Counter', title: 'Word Counter – Free Online · Gruntkit', description: alias('word-counter').blurb, says: 'plain',
      then: async () => {
        await expect(page.getByLabel('input (required)')).toBeVisible();
        await expect(page.locator('main').getByRole('link', { name: 'text-stats' }).first()).toHaveAttribute('href', '/text-stats');
      },
    },
    {
      path: '/stopwatch', h1: 'Stopwatch', title: 'Stopwatch – Free Online · Gruntkit', description: 'Time something to a hundredth of a second and note lap times along the way.', says: 'plain',
      then: () => expect(page.getByRole('timer', { name: 'Elapsed time' })).toBeVisible(),
    },
    {
      path: '/pdf-screenshot', h1: 'PDF Screenshot', title: 'PDF Screenshot – Free Online · Gruntkit', description: alias('pdf-screenshot').blurb, says: 'plain',
      then: async () => {
        await expect(page.getByLabel('PDF file')).toBeAttached();
        await expect(page.locator('main').getByRole('link', { name: 'PDF Viewer' }).first()).toHaveAttribute('href', '/pdf-viewer');
      },
    },
    {
      path: '/images', h1: 'Image tools', title: `${sectionCount(sectionBySlug('images')!)} Free Image Tools Online · Gruntkit`, description: `Convert, shrink, crop and touch up pictures. Everything runs on your device. ${sectionCount(sectionBySlug('images')!)} free tools that run in your browser.`,
      then: () => expect(page.locator('main').getByRole('link', { name: /^To PNG/ })).toHaveAttribute('href', '/image-to-png'),
    },
    { path: '/your-data', h1: 'Your data', title: 'Your data · Gruntkit', description: 'Exactly what Gruntkit keeps in your browser, how big it is, and how to erase it. There are no accounts, and your files are never sent to us.' },
    { path: '/agents', h1: 'For agents', title: 'For agents · Gruntkit', description: 'Connect Gruntkit to an AI agent: an MCP server with search, describe and run, a command line, and a JSON catalog of every tool.' },
    { path: '/no-such-tool', h1: 'No such page', title: 'Not found · Gruntkit', description: HOME_DESCRIPTION, then: () => expect(page.locator('main')).toContainText('There is no tool called “no-such-tool”.') },
  ];
  for (const entry of cases) {
    // The page as it was built, before any script has run: the live page must come to exactly the same head.
    const built = await (await request.get(entry.path)).text();
    const unescape = (text: string) => text.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    if (entry.path !== '/no-such-tool') {
      expect(unescape(built.match(/<title>([^<]*)<\/title>/)![1]!), `${entry.path} as built`).toBe(entry.title);
      expect(unescape(built.match(/<meta name="description" content="([^"]*)">/)![1]!), `${entry.path} as built`).toBe(snippet(entry.description, entry.says));
    }
    await openPage(page, entry.path);
    await expect.poll(() => head(page), entry.path).toEqual({ title: entry.title, description: snippet(entry.description, entry.says), canonical: `${SITE}${entry.path}`, h1: entry.h1, h1s: 1 });
    await entry.then?.();
  }
  // Reached by a link from another page, each has the same title and description as when loaded directly.
  for (const entry of cases.filter((each) => each.path !== '/no-such-tool')) {
    await openPage(page, '/');
    await page.evaluate((path) => { const link = document.createElement('a'); link.href = path; link.textContent = 'go'; document.querySelector('main')!.append(link); link.click(); }, entry.path);
    await expect(page).toHaveURL(entry.path);
    await expect.poll(async () => { const now = await head(page); return { title: now.title, description: now.description }; }, `${entry.path} by a link`).toEqual({ title: entry.title, description: snippet(entry.description, entry.says) });
  }
  // The home page: only what will survive its redesign.
  await openPage(page, '/');
  await expect(page).toHaveTitle(homeTitle());
  await expect.poll(async () => (await head(page)).canonical).toBe(`${SITE}/`);
  // Reached from another page, the home page has its own description, not the one the site was opened with.
  await openPage(page, '/pdf-merge');
  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Home' }).click();
  await expect(page).toHaveURL('/');
  await expect.poll(async () => { const now = await head(page); return { title: now.title, description: now.description }; }).toEqual({ title: homeTitle(), description: HOME_DESCRIPTION });
});

test('links inside the site change the page without reloading it, and back and forward work', async ({ page }) => {
  await openPage(page, '/word-counter');
  await mark(page);

  await page.locator('main').getByRole('link', { name: 'text-stats' }).first().click();
  await expect(page).toHaveURL('/text-stats');
  await expect(page.locator('main h1')).toHaveText('Text Stats');
  await expect(page).toHaveTitle('Text Stats – Free Online · Gruntkit');

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'For agents' }).click();
  await expect(page).toHaveURL('/agents');
  await expect(page.locator('main h1')).toHaveText('For agents');

  await page.getByRole('link', { name: 'Gruntkit home' }).click();
  await expect(page).toHaveURL('/');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /^Numbers & everyday/ }).click();
  await expect(page).toHaveURL('/numbers');
  await expect(page.locator('main h1')).toHaveText('Numbers and everyday tools');
  await page.locator('main').getByRole('link', { name: /^Stopwatch/ }).click();
  await expect(page).toHaveURL('/stopwatch');
  await expect(page.getByRole('timer', { name: 'Elapsed time' })).toBeVisible();
  expect(await marked(page), 'no reload while following links').toBe(true);

  await page.goBack();
  await expect(page).toHaveURL('/numbers');
  await page.goBack();
  await expect(page).toHaveURL('/');
  await page.goBack();
  await expect(page).toHaveURL('/agents');
  await expect(page.locator('main h1')).toHaveText('For agents');
  await page.goBack();
  await expect(page).toHaveURL('/text-stats');
  await expect(page).toHaveTitle('Text Stats – Free Online · Gruntkit');
  await expect.poll(async () => (await head(page)).canonical).toBe(`${SITE}/text-stats`);
  await page.goForward();
  await expect(page).toHaveURL('/agents');
  await expect(page.locator('main h1')).toHaveText('For agents');
  expect(await marked(page), 'no reload going back and forward').toBe(true);

  // Files such as catalog.json are real downloads of the file, not pages of the site.
  await page.getByRole('navigation', { name: 'Site links' }).getByRole('link', { name: 'catalog.json' }).click();
  await expect(page).toHaveURL('/catalog.json');
  expect(await marked(page)).toBe(false);
});

test('an app left for another page stops what it was doing', async ({ page }) => {
  await page.clock.install();
  await openPage(page, '/timer');
  await page.getByRole('button', { name: '1 min' }).click();
  await page.getByRole('button', { name: 'Start' }).click();
  await page.clock.runFor(2_000);
  await expect(page).toHaveTitle(/^00:5\d · Countdown Timer · Gruntkit$/);
  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Home' }).click();
  await expect(page).toHaveTitle(homeTitle());
  await page.clock.runFor(70_000);
  // The countdown was stopped: it does not write its time into the new page's title.
  await expect(page).toHaveTitle(homeTitle());
});

test('old #/ addresses move to the real ones', async ({ page }) => {
  await openPage(page, '/#/json-format');
  await expect(page).toHaveURL('/json-format');
  await expect(page.locator('main h1')).toHaveText('JSON Format');
  await openPage(page, '/#/pdf-screenshot');
  await expect(page).toHaveURL('/pdf-screenshot');
  await expect(page.locator('main h1')).toHaveText('PDF Screenshot');
  // The redirect replaces the old address rather than adding a step to the history.
  expect(await page.evaluate(() => history.length)).toBeLessThanOrEqual(3);
});

test('an alias page starts from the options its name implies', async ({ page }) => {
  const input = '{"b":1,"a":[2,1]}';
  await openPage(page, '/json-sort-keys');
  await expect(page.getByLabel('Sort keys', { exact: true })).toBeChecked();
  await expect(page.locator('main')).toContainText('This is the json-format tool with its options set for this job.');
  // json-format runs as you type: there is no Run button.
  await page.getByLabel('input (required)').fill(input);
  await expect(page.getByLabel('Output')).toHaveText(cli('json-format', '--input', input, '--sort-keys'));
  await expect(page.getByRole('button', { name: 'Run', exact: true })).toHaveCount(0);

  await openPage(page, '/json-format');
  await expect(page.getByLabel('Sort keys', { exact: true })).not.toBeChecked();
  await page.getByLabel('input (required)').fill(input);
  await expect(page.getByLabel('Output')).toHaveText(cli('json-format', '--input', input));

  await openPage(page, '/mock-csv');
  await expect(page.getByLabel('format')).toHaveValue('csv');
});

test('a tool run on its page gives the same output as the command line', async ({ page }) => {
  const text = 'Hello world, hello again.\nSecond line.';
  await openPage(page, '/text-stats');
  await page.getByLabel('input (required)').fill(text);
  await expect(page.getByRole('status')).toHaveText(/Done/);
  await expect(page.getByLabel('Output')).toHaveText(cli('text-stats', '--input', text));
  // The agent box shows the same call from a shell, and its real output.
  await expect(page.locator('.agent-cli code')).toHaveText(`$ npx -y gruntkit text-stats --input 'Hello world, hello again.\nSecond line.'\n${cli('text-stats', '--input', text)}`);

  // A mistake is reported as an error, not thrown.
  await openPage(page, '/json-validate');
  await page.getByLabel('input (required)').fill('{"a": }');
  await expect(page.locator('.bar')).toHaveAttribute('data-state', 'ok');
  // The reason comes from the engine's own JSON parser, so its wording differs between browsers.
  expect(cli('json-validate', '--input', '{"a": }')).toMatch(/^invalid: /);
  await expect(page.getByLabel('Output')).toHaveText(/^invalid: \S/);
});

test('a file tool reads an upload and offers its result as a download', async ({ page }) => {
  await openPage(page, '/png-to-jpg');
  await page.getByLabel('input (required)').setInputFiles({ name: 'halves.png', mimeType: 'image/png', buffer: makePng(120, 80) });
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText(/^Done/);
  const file = await download(page, () => page.getByRole('link', { name: /^Download halves\.jpg/ }).click());
  expect(file.bytes.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
  // Width and height from the JPEG's frame header.
  const sof = file.bytes.indexOf(Buffer.from([0xff, 0xc0]));
  expect([file.bytes.readUInt16BE(sof + 7), file.bytes.readUInt16BE(sof + 5)]).toEqual([120, 80]);
});

// The "For agents" page is built ahead of time (scripts/prerender.ts) and drawn again by the browser
// (web/src/pages.ts), both from agentsHtml in web/src/agents-view.ts with the same figures. The two once said
// different things; this holds them to the same headings, text, links and markup.
test('the "For agents" page the browser draws is the page built ahead of time, plus Copy buttons', async ({ page, request }) => {
  const built = await (await request.get('/agents')).text();
  await openPage(page, '/agents');
  const { before, after, buttons, boxes } = await page.evaluate((html) => {
    const view = (root: Element | null) => {
      if (!root) return null;
      const copy = root.cloneNode(true) as Element;
      // The one thing the browser adds: a Copy button on each box of code.
      for (const button of copy.querySelectorAll('button.copy')) button.remove();
      return {
        headings: [...copy.querySelectorAll('h1, h2')].map((node) => `${node.tagName} ${node.textContent}`),
        links: [...copy.querySelectorAll('a')].map((node) => `${node.textContent} -> ${node.getAttribute('href')}`),
        text: (copy.textContent ?? '').replace(/\s+/g, ' ').trim(),
        html: copy.innerHTML,
      };
    };
    const main = document.querySelector('main')!;
    return {
      before: view(new DOMParser().parseFromString(html, 'text/html').querySelector('main .prerendered')),
      after: view(main),
      buttons: [...main.querySelectorAll('.snippet > button.copy')].map((button) => button.getAttribute('aria-label')),
      boxes: [...main.querySelectorAll('.snippet > .label')].map((label) => `Copy: ${label.textContent}`),
    };
  }, built);
  expect(before, 'the file served at /agents is the pre-built page').not.toBeNull();
  expect(before!.headings.length).toBe(9);
  expect(before!.links.length).toBeGreaterThan(40);
  expect(after!.headings).toEqual(before!.headings);
  expect(after!.links).toEqual(before!.links);
  expect(after!.text).toBe(before!.text);
  expect(after!.html).toBe(before!.html);
  expect(boxes.length).toBeGreaterThanOrEqual(8);
  expect(buttons).toEqual(boxes);

  // On a phone the boxes of code scroll inside themselves and nothing makes the page wider than the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
