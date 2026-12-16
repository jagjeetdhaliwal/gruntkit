// Page addresses: loading each kind of page directly, following links without
// reloading, back and forward, old #/ links, alias presets, and running a tool.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { aliases } from '../../src/aliases.ts';
import { sectionBySlug } from '../../src/taxonomy.ts';
import { tools } from '../../src/tools.ts';
import { fieldCondition } from '../../web/src/labels.ts';
import { homeTitle, sectionCount } from '../../web/src/catalogue-views.ts';
import { HOME_DESCRIPTION, PAGE_META, snippet, type Tagline } from '../../web/src/views.ts';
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
  const cases: { path: string; h1: string; title: string; description: string; says?: Tagline; /** The page it names as the original, when not itself. */ canonical?: string; then?: () => Promise<void | void[]> }[] = [
    { path: '/text-stats', h1: tool.name, title: `${tool.name} – Free Online · Gruntkit`, description: tool.description, says: 'plain', then: () => expect(page.getByLabel('input (required)')).toBeVisible() },
    { path: '/pdf-merge', h1: 'Merge PDFs', title: 'Merge PDFs Online – Free, No Upload · Gruntkit', description: catalog.tools.find((entry) => entry.id === 'pdf-merge')!.description, says: 'local' },
    // A preset of a file tool, with a name too long for the site's name to follow.
    { path: '/schengen-visa-photo', h1: 'Schengen and UK Visa Photo (35 x 45 mm)', title: 'Schengen and UK Visa Photo (35 x 45 mm) – Free, No Upload', description: alias('schengen-visa-photo').blurb, says: 'local' },
    // The breach check goes over the network, so nothing is said about uploads.
    { path: '/password-strength-checker', h1: 'Password Strength Checker', title: 'Password Strength Checker – Free Online · Gruntkit', description: catalog.tools.find((entry) => entry.id === 'password-strength-checker')!.description, says: 'plain' },
    {
      // Another name for a tool that shows nothing the tool's page does not: its own page, which names the tool's as the original.
      path: '/word-counter', h1: 'Word Counter', title: 'Word Counter – Free Online · Gruntkit', description: alias('word-counter').blurb, says: 'plain', canonical: '/text-stats',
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
      path: '/pdf-screenshot', h1: 'PDF Screenshot', title: 'PDF Screenshot – Free Online · Gruntkit', description: alias('pdf-screenshot').blurb, says: 'plain', canonical: '/pdf-viewer',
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
    { path: '/about', h1: 'About Gruntkit', title: 'About · Gruntkit', description: PAGE_META.about.description },
    { path: '/changelog', h1: 'Changelog', title: 'Changelog · Gruntkit', description: PAGE_META.changelog.description },
    { path: '/privacy', h1: 'Privacy', title: 'Privacy · Gruntkit', description: PAGE_META.privacy.description },
    { path: '/agents', h1: 'For agents', title: 'For agents · Gruntkit', description: 'Connect Gruntkit to an AI agent: an MCP server with search, describe and run, a command line, and a JSON catalog of every tool.' },
    // The two lists that live in this browser only: their head is the site's, whatever the lists hold.
    { path: '/recent', h1: 'Recent', title: 'Recent · Gruntkit', description: 'The tools you opened lately, kept in this browser only.' },
    { path: '/favourites', h1: 'Favourites', title: 'Favourites · Gruntkit', description: 'Your starred tools: reorder them, remove them, or export them to another browser.' },
    { path: '/no-such-tool', h1: 'No such page', title: 'Not found · Gruntkit', description: HOME_DESCRIPTION, then: () => expect(page.locator('main .lede')).toHaveText('There is no page at this address.') },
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
    // An address the site does not have names no canonical page, as 404.html names none.
    await expect.poll(() => head(page), entry.path).toEqual({ title: entry.title, description: snippet(entry.description, entry.says), canonical: entry.path === '/no-such-tool' ? undefined : `${SITE}${entry.canonical ?? entry.path}`, h1: entry.h1, h1s: 1 });
    await entry.then?.();
  }
  // Reached by a link from another page, each has the same title and description as when loaded directly.
  for (const entry of cases.filter((each) => each.path !== '/no-such-tool')) {
    await openPage(page, '/');
    await page.evaluate((path) => { const link = document.createElement('a'); link.href = path; link.textContent = 'go'; document.querySelector('main')!.append(link); link.click(); }, entry.path);
    await expect(page).toHaveURL(entry.path);
    await expect.poll(async () => { const now = await head(page); return { title: now.title, description: now.description }; }, `${entry.path} by a link`).toEqual({ title: entry.title, description: snippet(entry.description, entry.says) });
    // The page's own code has arrived and drawn it before the next one is asked for.
    await expect(page.locator('main h1')).toHaveText(entry.h1);
  }
  // The self-test, reached from a tool's page, has its own title, description and address, not that tool's.
  await openPage(page, '/pdf-merge');
  await page.evaluate(() => { const link = document.createElement('a'); link.href = '/selftest/base64-encode'; link.textContent = 'go'; document.querySelector('main')!.append(link); link.click(); });
  await expect(page).toHaveURL('/selftest/base64-encode');
  await expect.poll(async () => { const now = await head(page); return { title: now.title, description: now.description, canonical: now.canonical }; }, 'the self-test by a link')
    .toEqual({ title: 'Self-test · Gruntkit', description: 'Runs every tool’s worked examples in this browser.', canonical: `${SITE}/selftest` });
  await expect(page.locator('main h1')).toHaveText('Self-test');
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

// A full self-test is thousands of examples, some of which load FFmpeg or a model: a visitor who leaves it is not
// left running them behind whatever page they went to. (Leaving while its code is still loading is the other half:
// the test above does that, and the shared fixture fails it on the uncaught error Firefox and Safari used to raise.)
test('leaving the self-test stops it', async ({ page, problems }) => {
  // Two seconds in, the self-test reaches tools whose data the site's host serves from a bucket and `vite preview`
  // does not have (/vendor/). Whether it gets that far before this test has seen 20 results and left depends on how
  // busy the machine is: on a loaded one it does, and the test failed on those 404s. They say nothing about
  // stopping, so they are let through; a failed request for anything else still fails the test.
  problems.allow.push(/^console error: Failed to load resource: the server responded with a status of 404/);
  const failed: string[] = [];
  page.on('response', (response) => { if (response.status() >= 400) failed.push(new URL(response.url()).pathname); });
  await page.goto('/selftest');
  const count = () => page.evaluate(() => window.gruntkitSelftest?.results.length ?? 0);
  await expect.poll(count, { timeout: 60_000 }).toBeGreaterThan(20);
  await page.evaluate(() => { const link = document.createElement('a'); link.href = '/'; link.textContent = 'go'; document.querySelector('main')!.append(link); link.click(); });
  await expect(page).toHaveURL('/');
  await expect(page.locator('main h1')).toBeVisible();
  // The example that was running when the visitor left may still finish; none is started after it.
  await page.waitForTimeout(300);
  const left = await count();
  await page.waitForTimeout(1500);
  expect(await count()).toBe(left);
  expect(await page.evaluate(() => window.gruntkitSelftest?.done)).toBe(false);
  expect(failed.filter((path) => !path.startsWith('/vendor/')), 'failed requests for files this server has').toEqual([]);
});

test('links inside the site change the page without reloading it, and back and forward work', async ({ page }) => {
  await openPage(page, '/word-counter');
  await mark(page);

  await page.locator('main').getByRole('link', { name: 'text-stats' }).first().click();
  await expect(page).toHaveURL('/text-stats');
  await expect(page.locator('main h1')).toHaveText('Word and Character Counter');
  await expect(page).toHaveTitle('Word and Character Counter – Free Online · Gruntkit');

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
  await expect(page).toHaveTitle('Word and Character Counter – Free Online · Gruntkit');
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

test('preset links and the "Also called" line are the same before and after the page script runs', async ({ page, request }) => {
  // Two tools with presets, an app with presets, two preset pages (one of an app), a page under another name,
  // a tool without presets, two section pages, a tool and an app whose line is made from search words, and two tools
  // whose inputs rule a search word out as a name (the page script knows that only from the index).
  const paths = ['/weight-converter', '/audio-converter', '/timer', '/lbs-to-kg', '/5-minute-timer', '/json-formatter', '/image-crop', '/numbers', '/audio-video',
    '/eml-to-pdf', '/ruler', '/horsepower-torque', '/docx-to-pdf', '/csv-to-vcf'];
  for (const path of paths) {
    const built = await (await request.get(path)).text();
    await openPage(page, path);
    // The live page has its form (or the section its groups) before it is compared.
    await expect(page.locator('main .tool-more, main .group').first()).toBeVisible();
    const [before, after] = await page.evaluate((html) => {
      /** The new blocks as written, what each follows, and the headings around them. */
      const blocks = (root: ParentNode) => ({
        also: root.querySelector('.also-called')?.outerHTML ?? null,
        alsoFollows: root.querySelector('.also-called')?.previousElementSibling?.className ?? null,
        presets: root.querySelector('.presets')?.outerHTML ?? null,
        presetsFollow: root.querySelector('.presets')?.previousElementSibling?.className ?? null,
        underGroups: [...root.querySelectorAll('.group')].map((group) => group.querySelector('.group-presets')?.outerHTML ?? null),
        headings: [...root.querySelectorAll('.tool-head h1, .tool-more h2, .cat-head h1, .group h2, .group h3')].map((heading) => heading.textContent),
      });
      const prerendered = new DOMParser().parseFromString(html, 'text/html').querySelector('main .prerendered')!;
      return [blocks(prerendered), blocks(document.querySelector('main')!)];
    }, built);
    expect(after, path).toEqual(before);
  }

  // A tool's page: other names under the intro, and every preset page as a link under the related tools.
  await openPage(page, '/weight-converter');
  await expect(page.locator('.tool-more h2')).toHaveText(['Use it from an AI agent', 'Related', 'Presets']);
  const presets = page.locator('.presets a');
  await expect(presets).toHaveText(['kg to lbs Converter', 'lbs to kg Converter', 'Ounces to Grams Converter', 'Stone to kg Converter']);
  await openPage(page, '/json-format');
  await expect(page.locator('.tool-intro > *')).toHaveText(['JSON Formatter', /^Pretty-print JSON/, 'Also called: JSON Beautifier.']);
  await expect(page.locator('.also-called a')).toHaveCount(0);
  await expect(page.locator('.presets a')).toHaveText(['JSON Sort Keys']);
  // Search words are written as names, in the site's own spelling, by the page script as by the pre-built page.
  await openPage(page, '/eml-to-pdf');
  await expect(page.locator('.also-called')).toHaveText('Also called: MSG to PDF Converter, EML to PDF, Outlook to PDF.');
  await openPage(page, '/horsepower-torque');
  await expect(page.locator('.also-called')).toHaveText('Also called: hp to Torque, Torque to Horsepower, kW to Nm.');
  // A search word for a file the tool does not take ("doc to pdf" where only .docx is read) is not a name here either.
  await openPage(page, '/docx-to-pdf');
  await expect(page.locator('.also-called')).toHaveText('Also called: Word to PDF Converter.');

  // A preset page links the other presets of its tool and not itself, reached without a reload; it has no "Also called".
  await openPage(page, '/weight-converter');
  await mark(page);
  await page.locator('.presets').getByRole('link', { name: 'lbs to kg Converter' }).click();
  await expect(page).toHaveURL('/lbs-to-kg');
  await expect(page.locator('main h1')).toHaveText('lbs to kg Converter');
  await expect(page.locator('.presets a')).toHaveText(['kg to lbs Converter', 'Ounces to Grams Converter', 'Stone to kg Converter']);
  await expect(page.locator('.also-called')).toHaveCount(0);
  await expect(page.locator('main').getByRole('link', { name: 'weight-converter' }).first()).toHaveAttribute('href', '/weight-converter');

  // A section page lists each tool's presets under its job group, and they open the preset page.
  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link').nth(1).click();
  await expect(page).toHaveURL('/numbers');
  const row = page.locator('.group-presets dl > div').filter({ has: page.locator('dt', { hasText: /^Weight Converter$/ }) });
  await expect(row.locator('dd a')).toHaveText(['kg to lbs Converter', 'lbs to kg Converter', 'Ounces to Grams Converter', 'Stone to kg Converter']);
  await row.getByRole('link', { name: 'Stone to kg Converter' }).click();
  await expect(page).toHaveURL('/stone-to-kg');
  await expect(page.getByLabel('value (required)')).toBeVisible();
  expect(await marked(page), 'no reload while following preset links').toBe(true);

  // An app's presets are listed on the app's page and on each of them.
  await openPage(page, '/5-minute-timer');
  await expect(page.locator('.presets a')).toHaveText(['10 Minute Timer', '30 Minute Timer', '1 Hour Timer', 'Meditation Timer']);
  await expect(page.locator('.tool-more h2')).toHaveText(['Related', 'Presets']);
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
  await expect(page.locator('main h1')).toHaveText('JSON Formatter');
  await openPage(page, '/#/pdf-screenshot');
  await expect(page).toHaveURL('/pdf-screenshot');
  await expect(page.locator('main h1')).toHaveText('PDF Screenshot');
  // The redirect replaces the old address rather than adding a step to the history.
  expect(await page.evaluate(() => history.length)).toBeLessThanOrEqual(3);
});

test('the fields a built page names under "Input" are the fields its form opens with', async ({ page, request }) => {
  // Until the script draws the form, the Input side of a built page lists the form's labels (openingFields in
  // web/src/labels.ts). The form decides for itself which fields to show; this holds the list to what it shows:
  // a text tool, a file tool, a page whose name sets options, and tools and preset pages whose forms hide the
  // fields that do nothing for the choice they open on.
  const conditional = tools.filter((tool) => Object.entries(tool.params).some(([key, param]) => { const when = fieldCondition(key, param, tool.params); return when && !('never' in when); }));
  const presets = aliases.filter((each) => each.preset && conditional.some((tool) => tool.id === each.target));
  const paths = ['word-counter', 'pdf-compress', 'lbs-to-kg', ...conditional.slice(0, 8).map((tool) => tool.id), ...presets.slice(0, 6).map((each) => each.id)];
  expect(paths.length).toBeGreaterThan(12);
  for (const path of paths) {
    const built = [...(await (await request.get(`/${path}`)).text()).match(/<ul class="field-names">(.*?)<\/ul>/)![1]!.matchAll(/<li>(.*?)<\/li>/g)]
      .map((item) => item[1]!.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
    await page.goto(`/${path}`);
    await expect(page.locator('.workbench .pane-foot'), path).toBeVisible();
    const live = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.workbench .pane-in .field')]
      .filter((field) => field.offsetParent !== null).map((field) => (field.querySelector('label, .legend')?.textContent ?? '').trim()).filter(Boolean));
    expect(built, path).toEqual(live);
    // The form opens empty: the page's worked example is beside it, never typed into it.
    if (path === 'word-counter') await expect(page.locator('.workbench .pane-in textarea').first()).toHaveValue('');
  }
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

// A page's example of a tool that draws random numbers is one result of many, and the page says so beside the
// result, never inside the box that shows what the command printed. Once the visitor's own run is in the agent box
// the line under it goes: that result is theirs, not the page's.
test('a random tool says its example is one possible result, beside the output, until the visitor runs it', async ({ page }) => {
  await openPage(page, '/random-picker');
  const note = 'One possible result: this tool uses random numbers, so every run gives another. This run used a fixed sequence in their place.';
  await expect(page.locator('.worked .worked-out .result-note')).toHaveText(note);
  await expect(page.locator('.agent-box > .result-note')).toHaveText(note);
  await expect(page.locator('.worked pre, .agent-box pre').filter({ hasText: 'One possible result' })).toHaveCount(0);
  await page.getByLabel('input (required)').fill('one\ntwo\nthree');
  await expect(page.getByRole('status')).toHaveText(/Done/);
  // The box holds the visitor's call now. It does not repeat their result, which an agent making the call would not get.
  await expect(page.locator('.agent-cli code')).toHaveText("$ npx -y gruntkit random-picker --input 'one\ntwo\nthree'\n(prints a new random value each time it runs)");
  await expect(page.locator('.agent-box > .result-note')).toHaveCount(0);
  // The example under the form is the page's, and keeps its line.
  await expect(page.locator('.worked .worked-out .result-note')).toHaveText(note);
  // A tool that draws nothing has no such line anywhere.
  await openPage(page, '/json-format');
  await expect(page.locator('.result-note')).toHaveCount(0);
});

// The page once ran a tool twice and called it random if the two results differed. A coin lands the same way twice
// half the time, so on half of all visits the coin was taken for a tool that always answers the same: no
// "Generate again", and one flip shown in the agent box as the answer. The page now counts the random numbers a
// run draws (draws.ts), and a tool that drew some is run until a result differs.
test('a tool whose result follows random numbers is known as one, however alike two of its results are', async ({ page }) => {
  // Opened eight times: by the old rule all eight came out right once in 256 runs of this test.
  for (let visit = 0; visit < 8; visit++) {
    await openPage(page, '/coin-flip');
    await expect(page.getByRole('status')).toHaveText(/Done/);
    await expect(page.getByRole('button', { name: 'Generate again' })).toBeVisible();
    await expect(page.locator('.agent-cli code')).toHaveText('$ npx -y gruntkit coin-flip\n(prints a new random value each time it runs)');
  }
  // Generate again makes a new flip each time: over twenty, both faces turn up.
  const faces = new Set<string>();
  for (let flip = 0; flip < 20; flip++) {
    await page.getByRole('button', { name: 'Generate again' }).click();
    await expect(page.getByRole('status')).toHaveText(/Done/);
    faces.add((await page.getByLabel('Output').innerText()).trim().split('\n')[0]!);
  }
  expect(faces.size).toBeGreaterThan(1);
  // Counting changes no number: a UUID is still a new, well-formed one each time.
  await openPage(page, '/uuid-generator');
  await expect(page.getByRole('status')).toHaveText(/Done/);
  const one = (await page.getByLabel('Output').innerText()).trim();
  await page.getByRole('button', { name: 'Generate again' }).click();
  await expect(page.getByLabel('Output')).not.toHaveText(one);
  expect(one).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  // A tool that draws none is not one: no button, and its answer is in the agent box.
  await openPage(page, '/text-stats');
  await page.getByLabel('input (required)').fill('two words');
  await expect(page.getByRole('status')).toHaveText(/Done/);
  await expect(page.locator('.agent-cli code')).toContainText('words: 2');
  await expect(page.getByRole('button', { name: 'Generate again' })).toBeHidden();
  // A seed makes a random tool repeatable: the box shows that result, and nothing offers another. Its first run
  // on this visit was the unseeded one the page opens with, so the tool is already known to be random; a seed
  // given later still quiets the button.
  await openPage(page, '/answer-ball');
  await expect(page.getByRole('button', { name: 'Generate again' })).toBeVisible();
  await page.getByLabel('seed').fill('abc');
  await expect(page.locator('.agent-cli code')).toHaveText("$ npx -y gruntkit answer-ball --seed 'abc'\nAsk me after lunch.\n\n(maybe; seed: abc. For fun only.)");
  await expect(page.getByRole('button', { name: 'Generate again' })).toBeHidden();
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
  expect(before!.headings.length).toBe(10);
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

// About, Changelog and Privacy are built ahead of time (scripts/prerender.ts) and drawn again by the browser
// (web/src/pages.ts) from the same functions and figures, with nothing added: opened at their own address or reached
// by a link, they are the same page.
test('the About, Changelog and Privacy pages the browser draws are the pages built ahead of time', async ({ page, request }) => {
  const view = (html: string, fromLive: boolean) => page.evaluate(({ html, fromLive }) => {
    const root = fromLive ? document.querySelector('main') : new DOMParser().parseFromString(html, 'text/html').querySelector('main .prerendered');
    return root ? { headings: [...root.querySelectorAll('h1, h2, h3')].map((node) => `${node.tagName} ${node.textContent}`), links: [...root.querySelectorAll('a')].map((node) => node.getAttribute('href')), html: root.innerHTML } : null;
  }, { html, fromLive });
  for (const [path, h1, links] of [['/about', 'About Gruntkit', ['/privacy', '/changelog', '/agents']], ['/changelog', 'Changelog', ['/changelog.xml']], ['/privacy', 'Privacy', ['/your-data', '/changelog']]] as const) {
    const built = await (await request.get(path)).text();
    const before = await view(built, false);
    expect(before, `the file served at ${path} is the pre-built page`).not.toBeNull();
    expect(before!.headings[0]).toBe(`H1 ${h1}`);
    for (const link of links) expect(before!.links, path).toContain(link);
    await openPage(page, path);
    expect(await view('', true), `${path} opened`).toEqual(before);
    // Reached by a link from another page, the browser draws it again: the same page.
    await openPage(page, '/agents');
    await page.evaluate((to) => { const link = Object.assign(document.createElement('a'), { href: to, textContent: to }); document.querySelector('main')!.append(link); link.click(); }, path);
    await expect(page.locator('main h1')).toHaveText(h1);
    expect(await view('', true), `${path} by a link`).toEqual(before);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  }
  // The feed beside the changelog is served as a feed, with the newest release first.
  const feed = await request.get('/changelog.xml');
  expect(feed.status()).toBe(200);
  const text = await feed.text();
  expect(text).toContain('<feed xmlns="http://www.w3.org/2005/Atom">');
  expect(text.match(/<entry>\s*<title>Gruntkit ([^<]+)<\/title>/)![1]).toBe(JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version);
});

// "Your data" is built ahead of time (scripts/prerender.ts) and drawn again by the browser (web/src/pages.ts), both
// from yourDataHtml in web/src/your-data-view.ts. The two once had different intros, and the list of what is kept
// was only in the browser. What a browser alone can know is marked data-live and set aside here: how many bytes
// each thing takes, anything else in this site's storage, the downloaded models and the buttons that erase.
test('the "Your data" page the browser draws is the page built ahead of time, plus the sizes and the erase buttons', async ({ page, request }) => {
  const built = await (await request.get('/your-data')).text();
  await openPage(page, '/');
  // Something stored, and something this site's pages did not write: both show only in the parts marked live.
  await page.evaluate(() => { localStorage.setItem('gruntkit:v1:theme', 'dark'); localStorage.setItem('left-by-something-else', 'x'); });
  await openPage(page, '/your-data');
  await expect(page.locator('.kept-row[data-key="gruntkit:v1:theme"] .kept-size')).toHaveText(/^\d+ bytes$/);
  const { before, after, live } = await page.evaluate((html) => {
    const view = (root: Element | null) => {
      if (!root) return null;
      const copy = root.cloneNode(true) as Element;
      const livePart = [...copy.querySelectorAll('[data-live]')];
      const text = livePart.map((part) => (part.textContent ?? '').replace(/\s+/g, ' ').trim());
      for (const part of livePart) part.remove();
      return {
        headings: [...copy.querySelectorAll('h1, h2')].map((node) => `${node.tagName} ${node.textContent}`),
        links: [...copy.querySelectorAll('a')].map((node) => `${node.textContent} -> ${node.getAttribute('href')}`),
        text: (copy.textContent ?? '').replace(/\s+/g, ' ').trim(),
        html: copy.innerHTML,
        live: text,
      };
    };
    const main = document.querySelector('main')!;
    return {
      before: view(new DOMParser().parseFromString(html, 'text/html').querySelector('main .prerendered')),
      after: view(main),
      live: { buttons: [...main.querySelectorAll('[data-live] button, button[data-live]')].map((button) => button.textContent), outside: main.querySelectorAll('button:not([data-live] button)').length },
    };
  }, built);
  expect(before, 'the file served at /your-data is the pre-built page').not.toBeNull();
  expect(before!.headings).toEqual(['H1 Your data', 'H2 Kept in this browser', 'H2 Downloaded AI models', 'H2 Pages kept for offline use', 'H2 What leaves your device', 'H2 Erase everything']);
  expect(before!.links.length).toBeGreaterThanOrEqual(15);
  expect(before!.text).toContain('This is all of it.');
  expect(before!.text).toContain('Theme Light or dark, if you picked one with the header button. Header button');
  expect(after!.headings).toEqual(before!.headings);
  expect(after!.links).toEqual(before!.links);
  expect(after!.text).toBe(before!.text);
  expect(after!.html).toBe(before!.html);
  // Before any script runs the live parts are empty; the browser fills them and adds nothing anywhere else.
  expect(before!.live.join('')).toBe('');
  expect(after!.live.filter((text) => text === 'Not stored').length).toBeGreaterThanOrEqual(15);
  expect(after!.live.some((text) => /^left-by-something-else Not written by Gruntkit’s own pages\. \d+ bytes Erase all$/.test(text)), after!.live.join(' | ')).toBe(true);
  expect(after!.live.some((text) => /^\d+ bytes are stored here\.$/.test(text))).toBe(true);
  expect(live.buttons).toEqual(expect.arrayContaining(['Erase all', 'Yes, erase everything', 'Keep it', 'Erase downloaded models']));
  expect(live.outside).toBe(0);
});

// A mistyped address: the page 404.html holds, then the pages with the nearest names, which only the browser can
// work out. Going on to one of them puts the canonical address back that the not-found page does not have.
test('an address the site does not have offers the pages with the nearest names, and names no canonical page', async ({ page }) => {
  await openPage(page, '/json-formater');
  await expect(page.locator('main h1')).toHaveText('No such page');
  await expect(page.locator('main .lede')).toHaveText('There is no page at this address.');
  const near = page.locator('main .near[data-live]');
  await expect(near.locator('p')).toHaveText('Did you mean one of these?');
  await expect(near.locator('.near-list a').first()).toHaveAttribute('href', /^\/json-/);
  await expect(page.locator('main').getByRole('link', { name: 'See every tool' })).toHaveAttribute('href', '/');
  await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
  const target = await near.locator('.near-list a').first().getAttribute('href');
  await near.locator('.near-list a').first().click();
  await expect(page).toHaveURL(target!);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${SITE}${target}`);
  await expect(page.locator('link[rel="canonical"]')).toHaveCount(1);
  // An address like no page at all gets the same page with nothing to suggest.
  await openPage(page, '/zzqqxxjjvv');
  await expect(page.locator('main .near[data-live]')).toBeEmpty();
  await expect(page.locator('main')).toHaveText(/^No such pageThere is no page at this address\.See every tool\.$/);
});

// "Share link" on a phone hands the page to the system's share sheet. It gave the sheet document.title, the long
// line written for search results ("Merge PDFs Online – Free, No Upload · Gruntkit") or, with a timer running, its
// count. What is shared is the page's own name and the site's.
test('Share link shares the page under its own name and the site\'s, not the search title or a running count', async ({ page }) => {
  await page.addInitScript(() => {
    const shared: unknown[] = [];
    (window as unknown as { shared: unknown[] }).shared = shared;
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (data: unknown) => { shared.push(data); } });
    const real = window.matchMedia.bind(window);
    window.matchMedia = (query: string) => (query === '(pointer: coarse)' ? { ...real(query), matches: true, media: query } as MediaQueryList : real(query));
  });
  const shared = () => page.evaluate(() => (window as unknown as { shared: { title: string; url: string }[] }).shared);
  await openPage(page, '/pdf-merge');
  await expect(page).toHaveTitle('Merge PDFs Online – Free, No Upload · Gruntkit');
  await page.getByRole('button', { name: 'Share link' }).click();
  expect(await shared()).toEqual([{ title: 'Merge PDFs · Gruntkit', url: new URL('/pdf-merge', page.url()).href }]);
  // A page under another name shares that name; a timer that is counting shares its name, not the count in the tab.
  await openPage(page, '/word-counter');
  await page.getByRole('button', { name: 'Share link' }).click();
  expect((await shared()).map((data) => data.title)).toEqual(['Word Counter · Gruntkit']);
  await openPage(page, '/timer');
  await page.getByRole('button', { name: '1 min' }).click();
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page).toHaveTitle(/^00:\d\d · Countdown Timer · Gruntkit$/);
  await page.getByRole('button', { name: 'Share link' }).click();
  expect((await shared()).map((data) => data.title)).toEqual(['Countdown Timer · Gruntkit']);
});

// The event countdown counts to the New Year as an example when opened plain. It put that count in the tab's title
// at once, so the title a search engine read after running the script was not the page's, and changed every second.
test('the event countdown keeps the page\'s own title until the visitor chooses an event', async ({ page }) => {
  await openPage(page, '/event-countdown');
  await expect(page.getByRole('timer', { name: 'Time left' })).toHaveText(/^\d+d \d\d:\d\d:\d\d$/);
  await page.waitForTimeout(600);
  await expect(page).toHaveTitle('Event Countdown – Free Online · Gruntkit');
  await page.getByLabel('Event').fill('Launch');
  await expect(page).toHaveTitle(/^\d+d \d\d:\d\d:\d\d to Launch · Event Countdown · Gruntkit$/);
  // Opened from a link that carries an event, it counts down in the title from the start.
  await page.goto('/event-countdown#t=2099-01-01T00:00&n=Century');
  await page.reload();
  await expect(page.locator('main .prerendered')).toHaveCount(0);
  await expect(page).toHaveTitle(/^\d+d \d\d:\d\d:\d\d to Century · Event Countdown · Gruntkit$/);
});
