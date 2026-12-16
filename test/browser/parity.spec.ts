// Each page as it was built ahead of time against the same page once the browser has drawn it (test/browser/parity.ts
// does the comparing): the same headings, links, text, <title>, description and canonical address, one <h1>, and no
// error in the console. Search engines and AI crawlers read one rendering or the other, and the two had drifted
// apart more than once: licence notes only the browser drew, a "Your data" page with a different intro, an app's tab
// title that began counting down as it opened. This holds a small sample to "the same"; `node scripts/parity.ts`
// runs the same comparison over about 190 pages.
//
// Each page is held to it twice: opened at its own address, where the browser takes the built page over and keeps
// what it says of other pages, and reached from another page by a link, where the browser draws all of it from the
// catalogue (web/src/catalogue.ts). The second is what keeps the catalogue's drawing and the build's the same.
import { expect, test } from '@playwright/test';
import { compare, compareLinked, gapsOf, isKnown, pathsOf, samplePages, KNOWN_GAPS, NO_SUCH_PAGE, type Compared, type View } from './parity.ts';

const sample = samplePages('small');
const paths = pathsOf(sample);

test('the sample covers each kind of page', () => {
  expect(sample.tools.length).toBeGreaterThanOrEqual(12);
  expect(sample.apps.length).toBeGreaterThanOrEqual(3);
  expect(sample.presets.length).toBeGreaterThanOrEqual(2);
  expect(sample.otherNames.length).toBeGreaterThanOrEqual(2);
  expect(sample.hubs.length).toBeGreaterThanOrEqual(2);
  expect(sample.others).toEqual(['', 'agents', 'your-data', 'about', 'changelog', 'privacy', 'recent', 'favourites', NO_SUCH_PAGE.slice(1)]);
  expect(new Set(paths).size).toBe(paths.length);
  expect(paths.length).toBeGreaterThanOrEqual(30);
});

for (const path of paths) {
  test(`${path} says the same before and after its script runs`, async ({ page }) => {
    const result = await compare(page, path);
    // Both renderings were read: a page with nothing in it would also "match".
    expect(result.before.main?.headings.length, 'headings in the pre-built page').toBeGreaterThan(0);
    expect(result.after.main?.text.length, 'text the browser drew').toBeGreaterThan(20);
    expect(gapsOf(result).filter((gap) => !isKnown(gap)).map((gap) => `${gap.kind}: ${gap.detail}`)).toEqual([]);
  });
}

for (const path of paths) {
  test(`${path} reached by a link says what the page built for it says`, async ({ page }) => {
    const result = await compareLinked(page, path);
    expect(result.before.main?.headings.length, 'headings in the pre-built page').toBeGreaterThan(0);
    expect(result.after.main?.text.length, 'text the browser drew').toBeGreaterThan(20);
    // The page read is the one the link led to, not the one it was followed from.
    expect(new URL(page.url()).pathname).toBe(path);
    expect(gapsOf(result).filter((gap) => !isKnown(gap)).map((gap) => `${gap.kind}: ${gap.detail}`)).toEqual([]);
  });
}

test('a tool page reached by a link is read against the built one whole: the parts that name other pages, and its worked examples', async ({ page }) => {
  // Nothing is set aside for a page reached by a link: the intro with its links, "Also called", Related and
  // Presets, which the catalogue draws there, and the example, the command in the agent box and the section of
  // further examples, which are read from the page's own HTML (web/src/built-details.ts).
  const result = await compareLinked(page, '/json-format');
  expect(result.linked).toBe(true);
  expect(result.after.main!.headings).toContain('H2 JSON Formatter example');
  expect(result.after.main!.headings).toEqual(result.before.main!.headings);
  expect(result.after.main!.headings).toContain('H2 Related');
  expect(result.after.main!.links.filter((link) => !/-> \/json-format$/.test(link)).length, 'links to other pages').toBeGreaterThan(5);
  expect(result.after.main!.links).toEqual(result.before.main!.links);
  // The breadcrumb, which a page opened at its own address keeps as built and this one draws.
  expect(result.after.frame!.links).toEqual(result.before.frame!.links);
});

// The known gaps are still there, and are exactly these: when one is closed, its line in KNOWN_GAPS goes too.
for (const path of [...new Set(KNOWN_GAPS.map((gap) => gap.path))]) {
  test(`${path} differs only in the way that is written down as known`, async ({ page }) => {
    const found = gapsOf(await compare(page, path));
    expect(found.filter((gap) => !isKnown(gap)).map((gap) => `${gap.kind}: ${gap.detail}`)).toEqual([]);
    expect(found.map((gap) => gap.kind).sort()).toEqual(KNOWN_GAPS.filter((gap) => gap.path === path).map((gap) => gap.kind).sort());
  });
}

test('the comparison sees a heading, a link, a sentence, a head or a second <h1> that only one rendering has', () => {
  const view = (extra: Partial<View> = {}): View => ({ headings: ['H1 Merge PDFs', 'H2 Related'], links: ['Split PDF pdf-split -> /pdf-split'], blocks: ['Merge PDFs', 'Join files.'], text: 'Merge PDFs Join files.', ...extra });
  const head = { title: 'Merge PDFs · Gruntkit', description: 'Join files.', canonical: 'https://gruntkit.com/pdf-merge', h1s: 1, liveH1s: 0 };
  const page = (after: Partial<Compared['after']>): Compared => ({ path: '/pdf-merge', before: { main: view(), frame: view(), head }, after: { main: view(), frame: view(), head, ...after }, errors: [] });
  const kinds = (result: Compared) => gapsOf(result).map((gap) => gap.kind);
  expect(kinds(page({}))).toEqual([]);
  expect(kinds(page({ main: view({ headings: ['H1 Merge PDFs', 'H2 Related', 'H2 Licences'] }) }))).toEqual(['heading only in the browser']);
  expect(kinds(page({ main: view({ links: [] }) }))).toEqual(['link only in the pre-built page']);
  expect(kinds(page({ main: view({ links: ['Split PDF pdf-split -> /split-pdf'] }) }))).toEqual(['link only in the pre-built page', 'link only in the browser']);
  expect(kinds(page({ main: view({ blocks: ['Merge PDFs', 'Join files.', 'Runs FFmpeg.'], text: 'Merge PDFs Join files. Runs FFmpeg.' }) }))).toEqual(['text only in the browser']);
  expect(kinds(page({ main: view({ text: 'Merge PDFsJoin files.' }) }))).toEqual(['text spaced or joined differently']);
  expect(kinds(page({ frame: view({ links: [] }) }))).toEqual(['link only in the pre-built page (frame)']);
  expect(kinds(page({ head: { ...head, title: '00:40 · Merge PDFs · Gruntkit' } }))).toEqual(['title changes when scripts run']);
  expect(kinds(page({ head: { ...head, canonical: null } }))).toEqual(['canonical changes when scripts run']);
  expect(kinds(page({ head: { ...head, h1s: 2 } }))).toEqual(['not exactly one <h1> after scripts']);
  expect(kinds(page({ head: { ...head, h1s: 2, liveH1s: 1 } }))).toEqual(['a second <h1> inside a live part after scripts']);
  expect(kinds({ ...page({}), errors: ['page error: boom'] })).toEqual(['console or page error']);
  // A gap in a page reached by a link says so.
  expect(gapsOf({ ...page({ main: view({ links: [] }) }), linked: true }).map((gap) => gap.detail)).toEqual([expect.stringMatching(/^reached by a link: /)]);
  expect(kinds(page({ main: null }))).toEqual(['no drawn content']);
});
