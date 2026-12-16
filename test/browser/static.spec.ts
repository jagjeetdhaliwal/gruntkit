// The pre-built pages in web/dist, read as files: no browser is needed. The
// web server in playwright.config.ts builds the site before this runs.
import { valueLabel } from '../../src/value-labels.ts';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { aliases } from '../../src/aliases.ts';
import { placeOf, SECTIONS } from '../../src/taxonomy.ts';
import { examples } from '../../src/examples/index.ts';
import { NEED_NOTES, pageBlurb } from '../../src/needs.ts';
import { tools } from '../../src/tools.ts';
import { presetsOf } from '../../web/src/related.ts';
import { readPagesFile, INDEXNOW_KEY } from '../../scripts/page-dates.ts';
import type { AgentsFacts } from '../../web/src/agents-view.ts';
import { APP_NOTE, appNotesHtml, appsWithNotices, toolNoticesHtml } from '../../web/src/notices.ts';
import { openingFields } from '../../web/src/labels.ts';
import { homeTitle, sectionDescription, sectionTitle, totalCount } from '../../web/src/catalogue-views.ts';
import { DESCRIPTION_LIMIT, ENDS_A_SENTENCE, LIMITS_LEAD, ONE_POSSIBLE_RESULT, TITLE_LIMIT, carriedConversion, carriedExample, carriedTables, chanceNoteHtml, conversionHtml, esc, exampleHtml, formulaHtml, formulasFor, keepsLines, tablesHtml, limitsHtml, notFoundHtml, pageTitle, snippet, unbranded, worksOnLocalFiles } from '../../web/src/views.ts';
import { KEPT, yourDataHtml } from '../../web/src/your-data-view.ts';
import { auditPresets, byFamily, WITHOUT } from '../../scripts/preset-audit.ts';
import { expect, test } from '@playwright/test';

const SITE = 'https://gruntkit.com';
const dist = new URL('../../web/dist/', import.meta.url);
const read = (name: string) => readFileSync(new URL(name, dist), 'utf8');

/** Every browser app. apps.spec.ts, audio.spec.ts and recorders.spec.ts test each one. */
export const APP_IDS = [
  'csv-studio', 'csv-chart', 'pivot-table', 'json-studio', 'json-viewer', 'sql-playground', 'jq-playground',
  'browser-info', 'keyboard-tester', 'html-playground', 'css-playground', 'javascript-playground', 'http-client', 'websocket-tester',
  'stopwatch', 'timer', 'pomodoro-timer', 'font-pairing', 'svg-tools', 'image-viewer', 'photo-editor', 'latex-editor',
  'pdf-viewer', 'pdf-presentation', 'pdf-read-aloud', 'pdf-organizer', 'pdf-editor', 'pdf-annotate', 'pdf-studio', 'whiteboard',
  'tone-generator', 'noise-generator', 'frequency-sweep', 'binaural-beats', 'dtmf-generator', 'metronome', 'guitar-tuner',
  'voice-recorder', 'webcam-recorder', 'screen-recorder', 'webcam-photo',
  'graphing-calculator',
  'symbols-copy-paste', 'typing-test', 'click-speed-test', 'flashcards', 'periodic-table',
  'alarm-clock', 'interval-timer', 'fullscreen-clock', 'event-countdown',
  'times-table-practice',
  'tally-counter', 'scoreboard', 'chess-clock', 'bingo-caller',
  'ruler', 'protractor', 'reading-ruler', 'responsive-tester',
  'epub-reader', 'comic-reader', 'model-viewer-3d', 'step-viewer', 'gpx-viewer',
  'subtitle-editor', 'speaker-test', 'sound-meter', 'hearing-test', 'spectrum-analyzer', 'virtual-piano', 'drum-machine', 'ear-trainer',
  'todo-list', 'kanban-board', 'habit-tracker', 'mind-map', 'diagram-editor', 'teleprompter', 'markdown-slides',
  'reaction-time-test', 'dead-pixel-test', 'refresh-rate-test', 'mouse-test', 'gamepad-tester', 'breathing-exercise', 'photo-booth',
  'python-playground', 'csv-sql-query', 'parquet-viewer',
  'remove-object', 'webcam-virtual-background',
];

const unescape = (text: string) => text.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function headOf(html: string) {
  const one = (pattern: RegExp) => {
    const all = [...html.matchAll(new RegExp(pattern, 'g'))];
    return all.length === 1 ? unescape(all[0]![1]!) : `${all.length} matches`;
  };
  return {
    title: one(/<title>([^<]*)<\/title>/),
    description: one(/<meta name="description" content="([^"]*)">/),
    canonical: one(/<link rel="canonical" href="([^"]*)">/),
    h1: one(/<h1[^>]*>([^<]*)<\/h1>/),
    noindex: html.includes('<meta name="robots" content="noindex">'),
    image: one(/<meta property="og:image" content="([^"]*)">/),
  };
}

/** What link previews and structured data say of a page, beside its <title> and description. */
function sharedAs(html: string) {
  const one = (pattern: RegExp) => { const found = html.match(pattern); return found ? unescape(found[1]!) : undefined; };
  const app = [...html.matchAll(/<script type="application\/ld\+json">([^<]*)<\/script>/g)].map((m) => JSON.parse(m[1]!) as { '@type'?: string; name?: string }).find((data) => data['@type'] === 'WebApplication');
  return { ogTitle: one(/<meta property="og:title" content="([^"]*)">/), ogDescription: one(/<meta property="og:description" content="([^"]*)">/), appName: app?.name };
}

/** `localFiles`: the page's tool works on the visitor's own files and sends nothing (worksOnLocalFiles), so the page says so. */
function expectPage(id: string, name: string, description: string, localFiles: boolean, original = id) {
  const file = `${id}.html`;
  expect(existsSync(new URL(file, dist)), file).toBe(true);
  const html = read(file);
  const title = pageTitle(name, localFiles);
  const short = snippet(description, localFiles ? 'local' : 'plain');
  expect(headOf(html), file).toEqual({ title, description: short, canonical: `${SITE}/${original}`, h1: name, noindex: false, image: `${SITE}/preview.png` });
  // The title is the name and a few words for a search result; a link preview repeats it without the site's name,
  // and everything that names the tool (the heading above, the structured data) keeps the plain name.
  expect(title.startsWith(name), file).toBe(true);
  expect(title.includes('No Upload'), file).toBe(localFiles);
  expect(sharedAs(html), file).toEqual({ ogTitle: unbranded(title), ogDescription: short, appName: name });
  // The heading sits in the page's own HTML, ahead of any script.
  expect(html, file).toMatch(/<div class="prerendered"[^>]*>[\s\S]*?<h1 class="tool-title">/);
}

test('every tool has a pre-built page with its title, description, canonical and heading', () => {
  expect(tools.length).toBeGreaterThan(400);
  for (const tool of tools) expectPage(tool.id, tool.name, tool.description, worksOnLocalFiles(tool.params));
  // Written out once, so a change to the wording shows here.
  expect(headOf(read('pdf-merge.html')).title).toBe('Merge PDFs Online – Free, No Upload · Gruntkit');
  expect(headOf(read('json-format.html')).title).toBe('JSON Formatter – Free Online · Gruntkit');
  expect(headOf(read('json-format.html')).description).toBe('Pretty-print JSON with a chosen indent, optionally sorting keys. Free, in your browser.');
  // The breach check goes over the network and the rates are fetched: neither page says nothing is uploaded.
  for (const id of ['password-strength-checker', 'currency-converter']) {
    const head = headOf(read(`${id}.html`));
    expect(head.title, id).not.toContain('No Upload');
    expect(head.description, id).not.toContain('uploaded');
  }
});

test('every alias has a pre-built page under its own name', () => {
  for (const alias of aliases) {
    const tool = alias.app ? undefined : tools.find((each) => each.id === alias.target);
    expectPage(alias.id, alias.name, alias.blurb, tool ? worksOnLocalFiles(tool.params) : false, foldedInto(alias) ?? alias.id);
    // The page links to the tool or app that does the work.
    expect(read(`${alias.id}.html`), alias.id).toContain(`href="/${alias.target}"`);
  }
});

const targetName = (id: string) => tools.find((tool) => tool.id === id)?.name ?? read(`${id}.html`).match(/<h1 class="tool-title">([^<]*)/)?.[1];
/**
 * What a built page shows that the build made for it, read off the page: every command with its result, and every
 * conversion table. A command calls the tool by the page's own address, which is no difference between two pages.
 */
const madeOn = (id: string, as = id): string[] => {
  const html = read(`${id}.html`);
  return [
    // A page with no example of its own shows how to ask what the tool takes, which is no example either.
    ...[...html.matchAll(/<pre class="cli[^"]*"><code>([\s\S]*?)<\/code><\/pre>/g)].map((m) => m[1]!).filter((code) => !code.startsWith('$ npx -y gruntkit describe ')).map((code) => code.replace(`gruntkit ${id} `, `gruntkit ${as} `)),
    ...[...html.matchAll(/<table class="facts-table">[\s\S]*?<\/table>/g)].map((m) => m[0]),
  ];
};
/**
 * An alias with no preset repeats its target's page, and points search engines there, when it has its target's
 * name or shows nothing the target's page does not.
 */
const sameAsTarget = (alias: (typeof aliases)[number]) => {
  if (alias.preset) return false;
  if (alias.name === targetName(alias.target)) return true;
  const target = new Set(madeOn(alias.target));
  return madeOn(alias.id, alias.target).every((made) => target.has(made));
};

/** The page an alias's page names as the original: a copy's (Alias.copyOf), or its target's when it repeats it; undefined for a page of its own. */
const foldedInto = (alias: (typeof aliases)[number]): string | undefined => alias.copyOf ?? (sameAsTarget(alias) ? alias.target : undefined);

test('a preset page that is a copy of another names it as the original, and no page links to it', () => {
  const copies = aliases.filter((alias) => alias.copyOf);
  expect(copies.map((alias) => alias.id)).toEqual(expect.arrayContaining(['jpg-size-reducer', 'resize-image-to-100kb', 'determinant-calculator']));
  const ids = new Set(copies.map((alias) => alias.id));
  // Every page the build wrote, read once: none links to a copy, though the copy's own page links out as any page does.
  const linking = new Map<string, string[]>();
  for (const file of readdirSync(dist).filter((name) => name.endsWith('.html'))) {
    for (const found of read(file).matchAll(/href="\/([a-z0-9-]+)"/g)) {
      if (ids.has(found[1]!)) linking.set(found[1]!, [...(linking.get(found[1]!) ?? []), file]);
    }
  }
  expect(Object.fromEntries(linking)).toEqual({});
  for (const alias of copies) {
    const html = read(`${alias.id}.html`);
    const original = `${SITE}/${alias.copyOf}`;
    expect(headOf(html).canonical, alias.id).toBe(original);
    expect(html, alias.id).toContain(`<meta property="og:url" content="${original}">`);
    // The structured data describes the original: the WebApplication's url and the breadcrumb's last item.
    expect(typed(`${alias.id}.html`, 'WebApplication')[0], alias.id).toMatchObject({ name: alias.name, url: original });
    expect(typed(`${alias.id}.html`, 'BreadcrumbList')[0]!.itemListElement.at(-1), alias.id).toMatchObject({ item: original });
    // Its name stays on the page it copies, in the "Also called" line under the intro.
    expect(read(`${alias.copyOf}.html`).match(/<p class="note also-called">[^<]*<\/p>/)?.[0] ?? '', alias.id).toContain(alias.name);
  }
});

test('a page under another name is its own page only when it shows something its tool page does not', () => {
  const plain = aliases.filter((alias) => !alias.preset);
  const own = plain.filter((alias) => !sameAsTarget(alias));
  // Most other names show what their tool's page shows; a format page (WebP to JPG) runs a file of its own format.
  expect(own.length).toBeGreaterThanOrEqual(15);
  expect(plain.length - own.length).toBeGreaterThanOrEqual(200);
  for (const alias of own) expect(madeOn(alias.id, alias.target).length, alias.id).toBeGreaterThan(0);
  expect(own.map((alias) => alias.id)).toContain('webp-to-jpg');
  expect(plain.filter(sameAsTarget).map((alias) => alias.id)).toEqual(expect.arrayContaining(['word-counter', 'mic-test', 'case-converter']));
});

/** The tools and apps a pre-built section page lists in its job groups. */
const listedOn = (html: string) => [...html.matchAll(/<ul class="tool-grid">([\s\S]*?)<\/ul>/g)].flatMap((m) => [...m[1]!.matchAll(/<a href="\/([^"]+)"/g)].map((link) => link[1]!));

test('every browser app has a pre-built page, and every app is covered by a test', () => {
  const listed = new Set(SECTIONS.flatMap((section) => listedOn(read(`${section.slug}.html`))));
  const toolIds = new Set(tools.map((tool) => tool.id));
  // What the section pages list besides the tools is the set of apps.
  expect([...listed].filter((id) => !toolIds.has(id)).sort()).toEqual([...APP_IDS].sort());
  for (const id of APP_IDS) {
    const head = headOf(read(`${id}.html`));
    // An app says nothing about what it takes in, so its title makes no claim about files.
    expect(head.title, id).toBe(pageTitle(head.h1));
    expect(head.title, id).not.toContain('No Upload');
    expect(head.description.length, id).toBeGreaterThan(40);
    expect(head.description, id).not.toContain('nothing is uploaded');
    expect(head.canonical, id).toBe(`${SITE}/${id}`);
    expect(head.noindex, id).toBe(false);
  }
});

const locs = (file: string) => [...read(file).matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]!);
const at = (paths: string[]) => paths.map((path) => `${SITE}/${path}`);

test('the sitemap lists exactly the pages to index, and robots.txt points at it', () => {
  const sitemap = locs('sitemap.xml');
  const expected = at(['', ...tools.map((t) => t.id), ...APP_IDS, ...aliases.filter((a) => !foldedInto(a)).map((a) => a.id), ...SECTIONS.map((s) => s.slug), 'agents', 'your-data', 'about', 'changelog', 'privacy']);
  expect(new Set(sitemap).size, 'no address twice').toBe(sitemap.length);
  expect([...sitemap].sort()).toEqual([...expected].sort());
  // Crawlers are told what the pages may be used for; the search service's crawler needs search and ai-input allowed.
  // One Sitemap line: the search service reads every sitemap listed here, so the index is not listed beside it.
  expect(read('robots.txt')).toBe(`User-agent: *\nContent-Signal: search=yes, ai-input=yes, ai-train=yes\nAllow: /\nDisallow: /selftest\n\nSitemap: ${SITE}/sitemap.xml\n`);
});

test('the same pages are also listed by kind, once each, under a sitemap index', () => {
  const byKind = {
    'sitemap-tools.xml': at(tools.map((t) => t.id)),
    'sitemap-apps.xml': at(APP_IDS),
    'sitemap-aliases.xml': at(aliases.filter((a) => !foldedInto(a)).map((a) => a.id)),
    'sitemap-pages.xml': at(['', ...SECTIONS.map((s) => s.slug), 'agents', 'your-data', 'about', 'changelog', 'privacy']),
  };
  // The files sit at the top of the site: a sitemap only counts for addresses under its own folder.
  expect(locs('sitemap-index.xml')).toEqual(Object.keys(byKind).map((file) => `${SITE}/${file}`));
  expect(read('sitemap-index.xml')).toContain('<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
  for (const [file, expected] of Object.entries(byKind)) {
    expect(read(file), file).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect([...locs(file)].sort(), file).toEqual([...expected].sort());
  }
  const all = Object.keys(byKind).flatMap(locs);
  expect(new Set(all).size, 'no address in two files').toBe(all.length);
  expect([...all].sort()).toEqual([...locs('sitemap.xml')].sort());
});

// pages.json is the build's record of what each page says and when that last changed (scripts/page-dates.ts). A
// date in a sitemap is that record's date for the page and nothing else: never the day of the build.
test('pages.json records every page of the sitemap, and the sitemaps carry its dates and no others', () => {
  const record = readPagesFile(read('pages.json'));
  expect(record, 'pages.json is a record of the pages').toBeDefined();
  const pages = record!.pages;
  expect(Object.keys(pages).map((path) => `${SITE}/${path}`).sort()).toEqual([...locs('sitemap.xml')].sort());
  const today = new Date().toISOString().slice(0, 10);
  for (const [path, page] of Object.entries(pages)) {
    expect(page.hash, path).toMatch(/^[0-9a-f]{16}$/);
    if (page.lastmod) expect(page.lastmod <= today, `${path} is not dated in the future`).toBe(true);
  }
  const dated = (file: string) => [...read(file).matchAll(/<url><loc>([^<]*)<\/loc>(?:<lastmod>([^<]*)<\/lastmod>)?<\/url>/g)].map((m) => [m[1]!, m[2]] as const);
  for (const file of ['sitemap.xml', 'sitemap-tools.xml', 'sitemap-apps.xml', 'sitemap-aliases.xml', 'sitemap-pages.xml']) {
    const rows = dated(file);
    expect(rows.length, `${file}: every line was read`).toBe(locs(file).length);
    for (const [loc, lastmod] of rows) expect(lastmod, `${file}: ${loc}`).toBe(pages[loc.slice(SITE.length + 1)]!.lastmod);
  }
  // Two pages that say different things have different fingerprints: the home page and a tool, a tool and its preset.
  expect(new Set([pages['']!.hash, pages['pdf-merge']!.hash, pages['base64-encode']!.hash]).size).toBe(3);
  // The key IndexNow checks is served from the top of the site, and holds only the key.
  expect(read(`${INDEXNOW_KEY}.txt`)).toBe(INDEXNOW_KEY);
});

/** What sits inside <main> in a pre-built page. */
const mainOf = (html: string) => html.slice(html.indexOf('<main id="main"'), html.indexOf('</main>'));
/** The text a reader without styles gets: tags dropped, entities read, white space run together. */
const plain = (html: string) => unescape(html.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();

test('every pre-built page reads whole as plain text: its heading is not in a <header>, and link names are spaced', () => {
  // The markdown version of a page (Accept: text/markdown) leaves out <header> elements, so a page's own
  // heading and intro must not be in one. The site's top bar is the one <header>, outside <main>.
  const files = readdirSync(dist).filter((name) => name.endsWith('.html'));
  expect(files.length).toBeGreaterThan(tools.length + aliases.length);
  for (const file of files) {
    const html = read(file);
    const body = mainOf(html);
    expect(body, file).not.toMatch(/<\/?header\b/);
    expect(body, file).toMatch(/<h1[ >]/);
    expect((html.match(/<header\b/g) ?? []).length, file).toBe(1);
    // Two parts of one link (a name, then its id) are never run together.
    expect(body, file).not.toMatch(/<\/span><span class="(tid|count|job-blurb|feature-name|feature-text|cat-card-verbs)\b/);
    // The sidebar's "PDF PDFs 97 tools" too.
    expect(html, file).not.toMatch(/<\/span><span class="side-(label|count)">/);
  }
  for (const file of ['word-counter.html', 'stopwatch.html', 'lbs-to-kg.html', 'agents.html', 'your-data.html', 'about.html', 'changelog.html', 'privacy.html', 'pdf.html']) {
    expect(mainOf(read(file)), file).toMatch(/<div class="(tool-head|page-head|cat-head)">[\s\S]*?<h1[^>]*>[^<]+<\/h1>\s*<p class="lede">[^<]/);
  }
  const related = read('pdf-compress.html').match(/<ul class="related-list">([\s\S]*?)<\/ul>/)![1]!;
  expect([...related.matchAll(/<a [^>]*>([\s\S]*?)<\/a>/g)].map((m) => plain(m[1]!))).toContain('PDF Size Breakdown pdf-size-analyzer');
  expect(plain(read('pdf.html').match(/<ul class="tool-grid">[\s\S]*?(<a href="\/pdf-merge"[\s\S]*?<\/a>)/)![1]!)).toMatch(/^.+ pdf-merge$/);
  expect(plain(mainOf(read('index.html')))).toContain(`${SECTIONS[0]!.title} ${SECTIONS[0]!.groups.reduce((sum, group) => sum + group.items.length, 0)} ${SECTIONS[0]!.verbs}`);
});

/** A page's structured data, each block parsed, with the nodes of a @graph laid out flat. */
function ldOf(file: string): Record<string, any>[] {
  return [...read(file).matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap((m) => {
    const data = JSON.parse(m[1]!);
    expect(data['@context'], file).toBe('https://schema.org');
    return data['@graph'] ?? [data];
  });
}
const typed = (file: string, type: string) => ldOf(file).filter((node) => node['@type'] === type);

test('structured data: the home page describes the site and its publisher, and tool pages point at both', () => {
  const [site] = typed('index.html', 'WebSite');
  const [org] = typed('index.html', 'Organization');
  expect(ldOf('index.html').length).toBe(2);
  expect(org).toEqual({ '@type': 'Organization', '@id': `${SITE}/#organization`, name: 'Gruntkit', url: `${SITE}/`, logo: `${SITE}/icon-512.png`, sameAs: ['https://www.npmjs.com/package/gruntkit', 'https://github.com/jagjeetdhaliwal/gruntkit'] });
  expect(existsSync(new URL('icon-512.png', dist))).toBe(true);
  expect(site).toMatchObject({ '@id': `${SITE}/#website`, name: 'Gruntkit', url: `${SITE}/`, publisher: { '@id': org!['@id'] } });
  // Every page that names the site or its publisher uses the ids the home page defines.
  const samples = ['webp-to-jpg.html', 'stopwatch.html', 'lbs-to-kg.html', ...SECTIONS.map((section) => `${section.slug}.html`), 'agents.html', 'your-data.html', 'about.html', 'changelog.html', 'privacy.html'];
  for (const file of samples) {
    for (const node of ldOf(file)) {
      if (node.isPartOf) expect(node.isPartOf, file).toEqual({ '@type': 'WebSite', '@id': site!['@id'], name: site!.name, url: site!.url });
      if (node.publisher) expect(node.publisher, file).toEqual({ '@type': 'Organization', '@id': org!['@id'], name: org!.name, url: org!.url });
    }
  }
  for (const [file, name] of [['webp-to-jpg.html', 'WebP to JPG Converter'], ['stopwatch.html', 'Stopwatch']] as const) {
    const [app] = typed(file, 'WebApplication');
    expect(app, file).toMatchObject({ name, url: `${SITE}/${file.slice(0, -5)}`, isPartOf: { '@id': site!['@id'] }, publisher: { '@id': org!['@id'] }, offers: { price: '0' } });
    expect(typed(file, 'BreadcrumbList')[0]!.itemListElement.at(-1), file).toMatchObject({ name, item: `${SITE}/${file.slice(0, -5)}` });
  }
  // Nothing the pages cannot back up: no ratings, reviews, questions, how-to steps or a search box.
  for (const file of ['index.html', ...samples]) expect(JSON.stringify(ldOf(file)), file).not.toMatch(/"(aggregateRating|review|FAQPage|HowTo|SearchAction)"/);
});

test('structured data: an alias that repeats its target describes the target, and a section names its featured pair as links, not as a list it does not hold', () => {
  const repeats = aliases.filter(sameAsTarget);
  expect(repeats.length).toBeGreaterThan(0);
  for (const alias of repeats) {
    const file = `${alias.id}.html`;
    const original = `${SITE}/${alias.target}`;
    expect(typed(file, 'WebApplication').map((node) => node.url), file).toEqual([original]);
    expect(typed(file, 'BreadcrumbList')[0]!.itemListElement.at(-1).item, file).toBe(original);
    expect(JSON.stringify(ldOf(file)), file).not.toContain(`"${SITE}/${alias.id}"`);
  }
  for (const section of SECTIONS) {
    const file = `${section.slug}.html`;
    const [page] = typed(file, 'CollectionPage');
    expect(page, file).toMatchObject({ name: section.heading, url: `${SITE}/${section.slug}`, significantLink: section.featured.map((item) => `${SITE}/${item.id}`) });
    // It was an ItemList that gave the section's count as numberOfItems and held two ListItems: a list that said
    // it had 146 items and showed 2. Google's rule for list markup is every item on the page; written out in full
    // the list was a quarter of a large section's HTML. So the page declares no list, and the pair it features are
    // its significant links: each is a link in the page, to a page the build wrote.
    expect(page!.mainEntity, file).toBeUndefined();
    expect(JSON.stringify(ldOf(file)), file).not.toMatch(/"ItemList"|numberOfItems/);
    for (const link of page!.significantLink as string[]) {
      expect(mainOf(read(file)), `${file} links to ${link}`).toContain(`<a href="${link.slice(SITE.length)}"`);
      expect(existsSync(new URL(`${link.slice(SITE.length + 1)}.html`, dist)), link).toBe(true);
    }
    expect(JSON.stringify(page).length, file).toBeLessThan(1500);
  }
});

test('every page in the sitemap has a preview picture, a large-image card, a short description of whole sentences and a unique title that fits', () => {
  const titles = new Set<string>();
  for (const loc of [...read('sitemap.xml').matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]!)) {
    const file = `${loc.slice(SITE.length + 1) || 'index'}.html`;
    const html = read(file);
    const head = headOf(html);
    expect(head.canonical, file).toBe(loc);
    expect(head.description.length, file).toBeLessThanOrEqual(DESCRIPTION_LIMIT);
    expect(head.description.length, file).toBeGreaterThanOrEqual(50);
    // Whole sentences: never cut off with "…", always closed with a full stop (or ? or !).
    expect(head.description.endsWith('…'), file).toBe(false);
    expect(head.description, file).toMatch(ENDS_A_SENTENCE);
    expect(titles.has(head.title), `${file} title is unique`).toBe(false);
    titles.add(head.title);
    // A search result shows about 60 characters of a title. (The home page's own title is longer.)
    if (file !== 'index.html') expect(head.title.length, `${file}: ${head.title}`).toBeLessThanOrEqual(TITLE_LIMIT);
    const picture = head.image.slice(SITE.length + 1);
    expect(existsSync(new URL(picture, dist)), `${file}: ${picture}`).toBe(true);
    for (const tag of ['<meta name="twitter:card" content="summary_large_image">', '<meta property="og:image:width" content="1200">', '<meta property="og:image:height" content="630">', '<meta property="og:locale" content="en_GB">', 'max-image-preview:large']) {
      expect(html, `${file}: ${tag}`).toContain(tag);
    }
    expect(html, file).toMatch(/<meta property="og:image:alt" content="[^"]{10,}">/);
  }
  // A preview picture is a 1200×630 PNG.
  const png = readFileSync(new URL('preview.png', dist));
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  for (const file of ['favicon.ico', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'site.webmanifest']) expect(existsSync(new URL(file, dist)), file).toBe(true);
});

test('the 404 page and the self-test are kept out of search results', () => {
  for (const [file, h1] of [['404.html', 'No such page'], ['selftest.html', 'Self-test']] as const) {
    const head = headOf(read(file));
    expect(head.noindex, file).toBe(true);
    expect(head.h1, file).toBe(h1);
  }
  expect(headOf(read('404.html')).title).toBe('Not found · Gruntkit');
  // The not-found page is served at whatever address was asked for, so it names no address of its own: it once
  // named https://gruntkit.com/404 as its canonical page and og:url, an address that is no page of the site.
  const missing = read('404.html');
  expect(missing).not.toMatch(/rel="canonical"|property="og:url"/);
  expect(missing).not.toContain('application/ld+json');
  expect(mainOf(missing)).toContain(`<div class="prerendered">${notFoundHtml()}</div>`);
  expect(headOf(read('agents.html'))).toMatchObject({ title: 'For agents · Gruntkit', canonical: `${SITE}/agents`, noindex: false });
});

test('each section has a pre-built page listing every tool in it once, with its featured pair', () => {
  const all: string[] = [];
  for (const section of SECTIONS) {
    const file = `${section.slug}.html`;
    const html = read(file);
    const head = headOf(html);
    expect(head, file).toMatchObject({ title: sectionTitle(section), description: sectionDescription(section), canonical: `${SITE}/${section.slug}`, h1: section.heading, noindex: false });
    expect(head.description, file).toContain(section.blurb);
    const listed = listedOn(html);
    expect(listed, file).toEqual(section.groups.flatMap((group) => group.items.map((item) => item.id)));
    all.push(...listed);
    for (const featured of section.featured) expect(html, file).toContain(`class="feature${featured === section.featured[0] ? ' feature-dark' : ''}" href="/${featured.id}"`);
    expect(html, file).toContain('"@type":"CollectionPage"');
  }
  expect(all.length).toBe(new Set(all).size);
  expect(all.length).toBe(tools.length + APP_IDS.length);
});

/** The addresses a block of a pre-built page links to, in order. */
const linksIn = (html: string | undefined) => [...(html ?? '').matchAll(/<a [^>]*href="\/([^"#]*)"/g)].map((m) => m[1]!);
/** A tool page's Presets block, and the lists of presets under the job groups of a section page. */
const presetsBlock = (html: string) => html.match(/<div class="presets"><h2>Presets<\/h2> <ul class="preset-list">([\s\S]*?)<\/ul><\/div>/)?.[1];
const groupPresets = (html: string) => [...html.matchAll(/<div class="group-presets"><h3 class="eyebrow">Presets<\/h3> <dl>([\s\S]*?)<\/dl><\/div>/g)].map((m) => m[1]!).join('');

test('every preset page is linked from its tool, from the other presets of that tool and from its section', () => {
  // All but a copy of another page (Alias.copyOf), which no page links to.
  const presets = aliases.filter((alias) => alias.preset && !alias.copyOf);
  expect(presets.length).toBeGreaterThan(250);
  const targets = [...new Set(presets.map((alias) => alias.target))];
  for (const target of targets) {
    const family = presetsOf(target).map((alias) => alias.id);
    // The tool's or app's own page lists all of them, in the order src/aliases.ts gives.
    expect(linksIn(presetsBlock(read(`${target}.html`))), target).toEqual(family);
    // Each preset page lists the others, and never itself.
    for (const id of family) expect(linksIn(presetsBlock(read(`${id}.html`))), id).toEqual(family.filter((other) => other !== id));
    // So does the section page, under the job group the tool is in.
    const section = placeOf(target)!.section;
    expect(linksIn(groupPresets(read(`${section.slug}.html`))), `${target} on /${section.slug}`).toEqual(expect.arrayContaining(family));
  }
  // The lists hold preset pages only, each once on its section page: a page that is only another name for a tool is not in them.
  const presetIds = new Set(presets.map((alias) => alias.id));
  const onSections = SECTIONS.flatMap((section) => linksIn(groupPresets(read(`${section.slug}.html`))));
  expect([...onSections].sort()).toEqual([...presetIds].sort());
  for (const alias of aliases.filter((entry) => !entry.preset)) {
    // Under another name the tool's page still lists the tool's presets.
    expect(linksIn(presetsBlock(read(`${alias.id}.html`))), alias.id).toEqual(presetsOf(alias.target).map((entry) => entry.id));
  }
  // A tool without presets has no block, and a preset link reads as the preset's own name.
  expect(read('image-crop.html')).not.toContain('class="presets"');
  expect(read('weight-converter.html')).toContain('<li><a class="chip" href="/lbs-to-kg">lbs to kg Converter</a></li>');
  expect(read('timer.html')).toMatch(/<section class="tool-more"><div class="related">[\s\S]*?<\/div><div class="presets"><h2>Presets<\/h2> <ul/);
  // Read as plain text, the heading, each tool's name and each preset's name stand apart.
  expect(plain(presetsBlock(read('weight-converter.html'))!)).toBe('kg to lbs Converter lbs to kg Converter Ounces to Grams Converter Stone to kg Converter');
  expect(plain(read('weight-converter.html').match(/<div class="presets">[\s\S]*?<\/ul>/)![0])).toMatch(/^Presets kg to lbs Converter lbs to kg Converter /);
  // On the section page the presets sit under their tool's name, outside the grid that lists the tools themselves.
  expect(plain(groupPresets(read('numbers.html')))).toContain(' Weight Converter kg to lbs Converter, lbs to kg Converter, Ounces to Grams Converter, Stone to kg Converter Area Converter ');
  expect(plain(read('numbers.html').match(/<div class="group-presets">[\s\S]*?<\/dl>/)![0])).toMatch(/^Presets \S/);
});

test('a tool or app page says what else it is called, in plain text, and a page under another name does not', () => {
  const line = (file: string) => read(file).match(/<p class="note also-called">([\s\S]*?)<\/p>/)?.[1];
  // The names of the pages that are only another name for the tool, straight after the intro.
  expect(read('json-format.html')).toMatch(/<p class="lede">[^<]*<\/p><p class="note also-called">Also called: JSON Beautifier\.<\/p><\/div>/);
  expect(unescape(line('image-compress.html')!)).toBe('Also called: Image Compressor, Photo Compressor.');
  // A name the tool's own name already says is left out: Word Counter and Character Counter, of Word and Character Counter.
  expect(unescape(line('text-stats.html')!)).toBe('Also called: Line Counter.');
  // Search words that read as a name, written as one in the spelling the site's names and intros use; a name with
  // a comma makes the list use semicolons.
  expect(unescape(line('audio-joiner.html')!)).toBe('Also called: Join Audio, Merge Audio, MP3 Joiner.');
  expect(unescape(line('eml-to-pdf.html')!)).toBe('Also called: MSG to PDF Converter, EML to PDF, Outlook to PDF.');
  expect(unescape(line('image-to-png.html')!)).toContain('JPEG to PNG');
  expect(unescape(line('statistics-calculator.html')!)).toBe('Also called: Standard Deviation Calculator; Mean, Median and Mode Calculator.');
  expect(unescape(line('timer.html')!)).toBe('Also called: Online Timer, Egg Timer.');
  // Units keep the lower case the names give them (cm to Inches Converter), an app's line as much as a tool's.
  expect(unescape(line('ruler.html')!)).toBe('Also called: Online Ruler, Actual Size Ruler, cm Ruler, Inch Ruler, mm Ruler.');
  // The same conversion the other way round is another job: "spaces to tabs" is not what Tabs to Spaces Converter is called.
  expect(line('tabs-to-spaces.html')).toBeUndefined();
  // A name is a claim. Word to PDF reads .docx and no .doc, PowerPoint to PDF no .ppt, and CSV to GeoJSON takes
  // pasted CSV and draws no map: "doc to pdf", the page PPT to PDF Converter and "excel to map" are not on the line.
  expect(unescape(line('docx-to-pdf.html')!)).toBe('Also called: Word to PDF Converter.');
  expect(line('pptx-to-pdf.html')).toBeUndefined();
  expect(line('csv-to-geojson.html')).toBeUndefined();
  // Search words that name a subject or a feature (crop, aspect ratio, 16:9) are not names: no line at all.
  expect(line('image-crop.html')).toBeUndefined();
  let withLine = 0;
  for (const id of [...tools.map((tool) => tool.id), ...APP_IDS]) {
    const text = line(`${id}.html`);
    if (text === undefined) continue;
    withLine += 1;
    // Plain text, never links; at most six names; ended like a sentence.
    expect(text, id).toMatch(/^Also called: [^<>]+[.!?]$/);
    expect(unescape(text).slice('Also called: '.length).split(/[;,] /).length, id).toBeLessThanOrEqual(text.includes(';') ? 6 : 12);
  }
  expect(withLine).toBeGreaterThan(300);
  // An alias page is itself one of the other names, so it carries no such line; a preset page names only its copies (Alias.copyOf).
  for (const alias of aliases) {
    const copies = aliases.filter((other) => other.copyOf === alias.id).map((other) => other.name);
    if (copies.length) expect(unescape(line(`${alias.id}.html`)!), alias.id).toBe(`Also called: ${copies.join(', ')}.`);
    else expect(read(`${alias.id}.html`), alias.id).not.toContain('also-called');
  }
});

test('every pre-built page carries the site frame: sidebar with sections, breadcrumb and footer', () => {
  for (const file of ['index.html', 'images.html', 'text-stats.html', 'word-counter.html', 'stopwatch.html', 'your-data.html', '404.html']) {
    const html = read(file);
    expect(html, file).toContain('<nav class="side-nav" id="side-nav" aria-label="Main"><a class="side-link');
    for (const section of SECTIONS) expect(html, file).toContain(`href="/${section.slug}"`);
    expect(html, file).toContain('href="/your-data">Your data</a>');
    for (const [href, text] of [['/about', 'About'], ['/privacy', 'Privacy'], ['/changelog', 'Changelog']]) expect(html, file).toContain(`href="${href}">${text}</a>`);
    expect(html, file).not.toContain('fonts.googleapis.com');
  }
  expect(read('word-counter.html')).toMatch(/<nav class="crumb"[^>]*><ol><li><a href="\/">Home<\/a><\/li><li><a href="\/text">Text<\/a><\/li><li><span aria-current="page">Word Counter<\/span>/);
  // A tool page shows the same call for an agent with a real worked example, and related tools.
  const tool = read('json-format.html');
  expect(tool).toContain('<h2>Use it from an AI agent</h2>');
  expect(tool).toMatch(/<pre class="cli agent-cli[^"]*"><code>\$ npx -y gruntkit json-format --input /);
  expect(tool).toContain('<h2>Related</h2>');
  for (const page of ['recent.html', 'favourites.html']) expect(headOf(read(page)).noindex, page).toBe(true);
});

test('every file a page names for its script was built, a tool’s or app’s page names its own, and no other page names any', () => {
  // scripts/page-preloads.ts writes the lines from Vite's manifest; test/browser/site.spec.ts opens a page of every
  // file of tools and every app's page and holds the lines to what the page's script asks for.
  const LINE = /<link rel="(modulepreload|preload" as="style)" crossorigin href="([^"]*)">/g;
  const named = (file: string) => [...read(file).matchAll(LINE)].map((match) => match[2]!);
  const said = (file: string) => JSON.parse(unescape(read(file).match(/<div class="prerendered" data-page="([^"]*)">/)?.[1] ?? 'null')) as { tool?: string; group?: string; app?: string; file?: string; section?: string } | null;
  const pages = readdirSync(dist).filter((name) => name.endsWith('.html'));
  expect(pages.length).toBeGreaterThan(1800);
  const built = new Set(readdirSync(new URL('assets/', dist)).map((name) => `/assets/${name}`));
  const byFile = new Map<string, string>();
  let withLines = 0;
  for (const file of pages) {
    const lines = named(file);
    const page = said(file);
    expect(lines.filter((href) => !built.has(href)), `${file} names files the build did not write`).toEqual([]);
    expect(new Set(lines).size, `${file} names a file twice`).toBe(lines.length);
    if (!page || page.section) { expect(lines, `${file}: a page that needs the first script alone`).toEqual([]); continue; }
    withLines += 1;
    const frame = page.tool ? /^\/assets\/tool-page-[\w-]+\.js$/ : /^\/assets\/app-page-[\w-]+\.js$/;
    expect(lines.filter((href) => /^\/assets\/(?:tool|app)-page-/.test(href)).map((href) => frame.test(href)), `${file} names its own frame and not the other`).toEqual([true]);
    expect(lines.some((href) => /^\/assets\/catalogue-/.test(href)), `${file} names the list of every page`).toBe(false);
    // Pages of the same file of tools, or of apps, name the same files: the one opened in a browser stands for all.
    const key = page.tool ? `tool ${page.group}` : `app ${page.file}`;
    expect(key, file).not.toMatch(/undefined/);
    if (!byFile.has(key)) byFile.set(key, lines.join(' '));
    expect(lines.join(' '), `${file} and another page of ${key}`).toBe(byFile.get(key));
  }
  // Every tool, app and other name has such a page, and the lines are there after the script that asks for them.
  expect(withLines).toBe(tools.length + APP_IDS.length + aliases.length);
  expect(byFile.size).toBeGreaterThan(90);
  expect(read('json-format.html')).toMatch(/<script type="module" crossorigin src="\/assets\/index-[\w-]+\.js"><\/script>\n  <link rel="modulepreload" crossorigin href="\/assets\/tool-page-/);
  // Vite's manifest, which the lines were read from, is not part of the site.
  expect(existsSync(new URL('.vite', dist)), 'web/dist/.vite').toBe(false);
});

test('the pre-built home page leads with the count and the privacy promise, with three proof points', () => {
  const html = read('index.html');
  const total = totalCount();
  expect(total).toBeGreaterThan(500);
  expect(html).toContain(`<span class="search-label">Search ${total} tools</span>`);
  expect(html).toContain(`<h1>${total} free tools.<br>All in your browser.</h1>`);
  expect(headOf(html).title).toBe(homeTitle());
  expect(homeTitle()).toBe(`Gruntkit: ${(Math.floor(total / 100) * 100).toLocaleString('en-US')}+ free online tools for PDFs, images, video and code`);
  expect(headOf(html).description).toBe('Free online tools for PDFs, images, video, text and code. They run in your browser, so your files never reach our servers. AI agents can use them too.');
  // The privacy promise is in the description, in bold with a lock drawn as SVG.
  expect(html).toMatch(/<p class="lede">Images, PDFs, audio, video, text, data and code\. <strong class="lede-privacy"><svg aria-hidden="true" class="lock"[^>]*>[\s\S]*?<\/svg>Your files never leave this device: no upload, no sign-up, no watermark\.<\/strong> Your AI agent can use the very same tools\.<\/p>/);
  const proofs = html.match(/<ul class="proofs" aria-label="Privacy at a glance">([\s\S]*?)<\/ul>/)?.[1] ?? '';
  expect([...proofs.matchAll(/<li class="proof"><svg[\s\S]*?<\/svg><span><strong>([^<]*)<\/strong>/g)].map((m) => m[1])).toEqual(['Runs on your device', 'Free, no account', 'No tracking']);
  expect(html).toContain('the text in this box goes to our search service');
  expect(html).not.toMatch(/small tools|Ask AI|to Cloudflare/i);
});

/** True when the build wrote this address of the site: a file under its own name, or a page as <name>.html. */
const builtAt = (address: string): boolean => {
  const path = address.replace(`${SITE}/`, '').replace(/^\//, '');
  return path !== '' && (existsSync(new URL(path, dist)) || existsSync(new URL(`${path}.html`, dist)));
};

test('llms.txt is a small index whose every address the build wrote, and llms-full.txt has a line for each tool', () => {
  const llms = read('llms.txt');
  expect(Buffer.byteLength(llms)).toBeLessThan(15_000);
  expect(llms.startsWith('# Gruntkit\n\n> ')).toBe(true);
  expect([...llms.matchAll(/^## (.+)$/gm)].map((m) => m[1])).toEqual(['Start here', 'Tools by section', 'Featured tools']);
  const addresses = [...llms.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]!);
  expect(addresses.length).toBeGreaterThan(4 + SECTIONS.length);
  for (const address of addresses) {
    expect(address.startsWith(`${SITE}/`), address).toBe(true);
    expect(builtAt(address), `${address} is in web/dist`).toBe(true);
  }
  for (const section of SECTIONS) expect(addresses, section.slug).toContain(`${SITE}/${section.slug}`);

  const full = read('llms-full.txt');
  const rows = full.split('\n').filter((line) => line.startsWith('- [`'));
  expect(rows.length).toBe(tools.length);
  rows.forEach((row, at) => {
    const tool = tools[at]!;
    expect(row).toBe(`- [\`${tool.id}\`](${SITE}/${tool.id}): ${tool.description}`);
    expect(existsSync(new URL(`${tool.id}.html`, dist)), `${tool.id}.html`).toBe(true);
  });
  expect(addresses).toContain(`${SITE}/llms-full.txt`);
});

test('the pre-built "For agents" page has its sections, and its links lead to pages the build wrote', () => {
  const body = mainOf(read('agents.html'));
  expect([...body.matchAll(/<h2>([^<]*)<\/h2>/g)].map((m) => unescape(m[1]!))).toEqual([
    'Install the MCP server', 'Remote (no install)', `Why the server lists three tools, not ${tools.length.toLocaleString('en-US')}`, 'One job from start to finish', 'What is in the catalogue',
    'What you can rely on', 'Files, limits and downloads', 'Machine-readable resources', 'Licences',
  ]);
  expect(body).toContain('<pre><code>claude mcp add gruntkit -- npx -y gruntkit mcp</code></pre>');
  expect(body).toContain('<pre><code>claude mcp add --transport http gruntkit https://gruntkit.com/mcp</code></pre>');
  // DB-IP Lite's licence asks for this line wherever the database is used.
  expect(body).toContain('<a href="https://db-ip.com">IP Geolocation by DB-IP</a>');
  const inside = [...body.matchAll(/<a href="(\/[^"]*)">/g)].map((m) => m[1]!);
  expect(inside.length).toBeGreaterThan(20);
  // The API catalog is the one address here that web/worker.js answers itself (test/worker.test.ts).
  for (const href of inside.filter((each) => each !== '/.well-known/api-catalog')) expect(builtAt(href), `${href} is in web/dist`).toBe(true);
});

// ----- the whole site, file by file -----

const pageFiles = () => readdirSync(dist).filter((name) => name.endsWith('.html'));
const isNoindex = (html: string) => html.includes('<meta name="robots" content="noindex">');

// What each type must carry, as its documentation said on 15 December 2026:
//   - https://developers.google.com/search/docs/appearance/structured-data/breadcrumb : a BreadcrumbList has "at
//     least two ListItems", each with position, name and item ("if the breadcrumb is the last item ... item is not
//     required");
//   - https://developers.google.com/search/docs/appearance/structured-data/software-app : name and offers.price
//     ("if the app is available without payment, set offers.price to 0"), and an applicationCategory from its list.
//     It also requires aggregateRating or review for the rich result; the site has neither and invents none, so
//     its tool pages are not eligible for that result (the test above keeps ratings out);
//   - https://developers.google.com/search/docs/appearance/site-names : a WebSite with name and url, "on the home page";
//   - https://developers.google.com/search/docs/appearance/structured-data/organization : "no required properties";
//   - https://schema.org/CollectionPage and https://schema.org/ItemList : no required properties; significantLink
//     takes URLs. https://developers.google.com/search/docs/appearance/structured-data/carousel wants a list to
//     hold "all the items that are listed on the page", so no page declares a list it only holds part of.
test('structured data on every page parses, refers only to what the page defines, and carries what its type requires', () => {
  const APP_CATEGORIES = ['GameApplication', 'SocialNetworkingApplication', 'TravelApplication', 'ShoppingApplication', 'SportsApplication', 'LifestyleApplication', 'BusinessApplication', 'DesignApplication', 'DeveloperApplication', 'DriverApplication', 'EducationalApplication', 'HealthApplication', 'FinanceApplication', 'SecurityApplication', 'BrowserApplication', 'CommunicationApplication', 'DesktopEnhancementApplication', 'EntertainmentApplication', 'MultimediaApplication', 'HomeApplication', 'UtilitiesApplication', 'ReferenceApplication'];
  const absolute = (value: unknown) => typeof value === 'string' && value.startsWith(`${SITE}/`);
  const named = (value: unknown) => typeof value === 'string' && value.trim().length > 0;
  const seen = new Map<string, number>();
  // One list of what is wrong, checked once at the end: there are thousands of blocks.
  const wrong: string[] = [];
  let blocks = 0;
  for (const file of pageFiles()) {
    const html = read(file);
    const say = (problem: string) => wrong.push(`${file}: ${problem}`);
    const nodes: Record<string, any>[] = [];
    const topLevel: Record<string, any>[] = [];
    const walk = (value: unknown) => {
      if (Array.isArray(value)) { for (const each of value) walk(each); return; }
      if (!value || typeof value !== 'object') return;
      nodes.push(value as Record<string, any>);
      for (const each of Object.values(value)) walk(each);
    };
    for (const [, json] of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
      blocks += 1;
      let data: Record<string, any>;
      try { data = JSON.parse(json!); } catch (error) { say(`a block of structured data does not parse: ${(error as Error).message}`); continue; }
      if (data['@context'] !== 'https://schema.org') say(`@context is ${data['@context']}`);
      // The page reads as data only what it writes as data: nothing escaped as HTML, and no tag that would end the script early.
      if (/<\/|&quot;|&amp;amp;/.test(json!)) say('a block holds HTML escapes or a closing tag');
      topLevel.push(...(data['@graph'] ?? [data]));
      walk(data);
    }
    // A node with an @id and nothing else points at a node; the node must be on the same page.
    const defined = new Set(nodes.filter((node) => node['@id'] && node['@type']).map((node) => node['@id']));
    for (const node of nodes) {
      if (node['@id'] && Object.keys(node).length === 1 && !defined.has(node['@id'])) say(`${node['@id']} is referred to and not defined on the page`);
      if (node['@type']) seen.set(node['@type'], (seen.get(node['@type']) ?? 0) + 1);
      switch (node['@type']) {
        case 'BreadcrumbList': {
          const items = (node.itemListElement ?? []) as Record<string, any>[];
          if (items.length < 2) say(`a breadcrumb of ${items.length}`);
          for (const [index, item] of items.entries()) {
            if (item['@type'] !== 'ListItem' || item.position !== index + 1 || !named(item.name) || !absolute(item.item)) say(`crumb ${index + 1} is ${JSON.stringify(item)}`);
          }
          break;
        }
        case 'WebApplication':
          if (!named(node.name)) say('the app has no name');
          if (node.offers?.['@type'] !== 'Offer' || node.offers.price !== '0' || node.offers.priceCurrency !== 'USD') say(`offers is ${JSON.stringify(node.offers)}`);
          if (!APP_CATEGORIES.includes(node.applicationCategory)) say(`applicationCategory is ${node.applicationCategory}`);
          if (!absolute(node.url)) say(`the app's url is ${node.url}`);
          break;
        case 'WebSite':
          if (node.name !== 'Gruntkit' || node.url !== `${SITE}/`) say(`the site is ${JSON.stringify(node)}`);
          break;
        case 'CollectionPage':
          if (!absolute(node.url) || !named(node.name)) say(`the collection is ${JSON.stringify(node)}`);
          for (const link of (node.significantLink ?? []) as string[]) if (!absolute(link)) say(`significantLink ${link}`);
          break;
        // The About page (an AboutPage about the publisher), and the Changelog and Privacy pages (WebPage).
        case 'AboutPage':
        case 'WebPage':
          if (!absolute(node.url) || !named(node.name) || node.isPartOf?.['@id'] !== `${SITE}/#website`) say(`the page is ${JSON.stringify(node)}`);
          if (node['@type'] === 'AboutPage' && node.about?.['@id'] !== `${SITE}/#organization`) say(`the about page is about ${JSON.stringify(node.about)}`);
          break;
        // The software itself, on the About page: Google's rich results for software need a name, offers and a category.
        case 'SoftwareApplication':
          if (!named(node.name) || !APP_CATEGORIES.includes(node.applicationCategory) || node.offers?.price !== '0' || !named(node.softwareVersion)) say(`the software is ${JSON.stringify(node)}`);
          if (node.author?.['@type'] !== 'Person' || !named(node.author.name)) say(`the software's author is ${JSON.stringify(node.author)}`);
          break;
        default:
      }
    }
    // The site and its publisher are spelt out on the home page; elsewhere they are only what a page is part of.
    if (file !== 'index.html' && topLevel.some((node) => node['@type'] === 'WebSite' || node['@type'] === 'Organization')) say('describes the site itself, which only the home page does');
    // A page kept out of search results describes nothing; every other page but the home page has its breadcrumb.
    if (isNoindex(html)) { if (topLevel.length) say('is kept out of search results and carries structured data'); }
    else if (file !== 'index.html' && topLevel.filter((node) => node['@type'] === 'BreadcrumbList').length !== 1) say('has no breadcrumb, or more than one');
  }
  expect(wrong).toEqual([]);
  expect(blocks).toBeGreaterThan(pageFiles().length);
  // Every type in use is one of these: a new one needs its requirements read and written in above.
  expect([...seen.keys()].sort()).toEqual(['AboutPage', 'BreadcrumbList', 'CollectionPage', 'ListItem', 'Offer', 'Organization', 'Person', 'SoftwareApplication', 'WebApplication', 'WebPage', 'WebSite']);
  expect([seen.get('AboutPage'), seen.get('SoftwareApplication'), seen.get('WebPage')]).toEqual([1, 1, 2]);
  expect(seen.get('CollectionPage')).toBe(SECTIONS.length);
});

test('every link inside the site leads to a page or file the build wrote; none leads to the not-found page or to a page that names another as its original', () => {
  const files = pageFiles();
  const canonicalOf = new Map(files.map((file) => [file.slice(0, -5), read(file).match(/<link rel="canonical" href="([^"]*)">/)?.[1]]));
  // The pages that say "the original is elsewhere": a name that repeats its tool, or a copy of another page. Linking to one sends a reader, and a crawler, round by the copy.
  const copies = new Set([...canonicalOf].filter(([name, canonical]) => canonical !== undefined && canonical !== `${SITE}/${name === 'index' ? '' : name}`).map(([name]) => name));
  expect([...copies].sort()).toEqual(aliases.filter(foldedInto).map((alias) => alias.id).sort());
  // One list of what is wrong, checked once at the end: there are over 60,000 links.
  const wrong: string[] = [];
  const built = new Map<string, boolean>();
  const isBuilt = (name: string) => { if (!built.has(name)) built.set(name, existsSync(new URL(name, dist)) || existsSync(new URL(`${name}.html`, dist))); return built.get(name)!; };
  let checked = 0;
  for (const file of files) {
    const html = read(file);
    const listed = !isNoindex(html) && !copies.has(file.slice(0, -5));
    for (const [, raw] of html.matchAll(/<a\b[^>]*?\bhref="([^"]*)"/g)) {
      const href = unescape(raw!);
      if (/^(https?:|mailto:)/.test(href) && !href.startsWith(SITE)) continue;
      checked += 1;
      if (href.startsWith('#')) { if (!html.includes(`id="${href.slice(1)}"`)) wrong.push(`${file}: ${href} is not on the page`); continue; }
      const path = href.replace(SITE, '').replace(/[?#].*$/, '');
      if (!path.startsWith('/')) { wrong.push(`${file}: ${href} does not start at the root`); continue; }
      // The API catalog is the one address here that web/worker.js answers itself (test/worker.test.ts).
      if (path === '/.well-known/api-catalog' || path === '/') continue;
      const name = path.slice(1);
      if (!isBuilt(name)) wrong.push(`${file}: ${href} is not in web/dist`);
      if (name === '404') wrong.push(`${file} links to the not-found page`);
      if (name.endsWith('.html')) wrong.push(`${file}: ${href} is not the page's one address`);
      if (listed && copies.has(name)) wrong.push(`${file} links to /${name}, which names ${canonicalOf.get(name)} as the original`);
    }
  }
  expect(wrong).toEqual([]);
  expect(checked).toBeGreaterThan(50_000);
  // The not-found page is in no list of the site's pages either.
  for (const file of readdirSync(dist).filter((name) => /\.(xml|txt|json)$/.test(name))) expect(read(file), file).not.toMatch(/gruntkit\.com\/404\b/);
});

test('every pre-built page has exactly one <h1>, one <title>, one description, and a canonical address unless it is the not-found page', () => {
  const wrong: string[] = [];
  const count = (html: string, pattern: RegExp) => (html.match(pattern) ?? []).length;
  for (const file of pageFiles()) {
    const html = read(file);
    for (const [what, found, wanted] of [
      ['<h1>', count(html, /<h1[ >]/g), 1], ['<title>', count(html, /<title>/g), 1], ['description', count(html, /<meta name="description"/g), 1],
      ['canonical', count(html, /<link rel="canonical"/g), file === '404.html' ? 0 : 1],
      // llms.txt covers every page under its folder (https://llmstxt.org), and each page points at it.
      ['link to llms.txt', count(html, /<link rel="describedby" type="text\/plain" href="\/llms\.txt">/g), 1],
    ] as const) if (found !== wanted) wrong.push(`${file}: ${found} ${what}`);
  }
  expect(wrong).toEqual([]);
  expect(existsSync(new URL('llms.txt', dist))).toBe(true);
});

// The licence and credit notes (FFmpeg, pandoc, the AI models, DB-IP...) were drawn by the browser alone, so a
// reader of the page as built, a search engine among them, never saw whose work a tool runs. They come from one
// place now (web/src/notices.ts) and are in the file.
test('the licence and credit notes of a tool or app are in its pre-built page, and in the pages under its other names', () => {
  const facts = JSON.parse(readFileSync(new URL('../../web/src/generated/agents-facts.json', import.meta.url), 'utf8')) as AgentsFacts;
  // The FFmpeg named is the one the site serves: the browser has its version from the same package.
  expect(facts.ffmpeg.core).toBe(JSON.parse(readFileSync(new URL('../../node_modules/@ffmpeg/core/package.json', import.meta.url), 'utf8')).version);
  const agentBox = (file: string) => read(file).match(/<div class="agent-box">([\s\S]*?)<\/div><div class="related">|<div class="agent-box">([\s\S]*?)<\/div>(?:<div class="presets">|<\/section>)/)?.slice(1).find(Boolean) ?? '';
  let withNotes = 0;
  const kinds = new Set<string>();
  for (const tool of tools) {
    const notes = toolNoticesHtml(tool, facts.ffmpeg);
    const pages = [tool.id, ...aliases.filter((alias) => !alias.app && alias.target === tool.id).map((alias) => alias.id)];
    for (const id of pages) {
      const box = agentBox(`${id}.html`);
      expect(box, `${id}.html has an agent box`).toContain('<pre class="cli agent-cli');
      // Everything after the box of code is the notes and nothing else, but for the line that says a result
      // drawn with random numbers is one of many (the test of the worked examples holds where that line stands).
      const after = box.slice(box.indexOf('</pre>') + '</pre>'.length);
      expect(after.startsWith(chanceNoteHtml(true)) ? after.slice(chanceNoteHtml(true).length) : after, `${id}.html`).toBe(notes);
    }
    if (notes) { withNotes += pages.length; kinds.add(notes); }
  }
  expect(withNotes).toBeGreaterThan(100);
  expect(kinds.size).toBeGreaterThanOrEqual(15);
  const media = read('audio-converter.html');
  expect(media).toContain(`FFmpeg ${facts.ffmpeg.version} compiled to WebAssembly (ffmpeg.wasm core ${facts.ffmpeg.core}, GPL-2.0-or-later)`);
  expect(media).toContain(`<a href="${facts.ffmpeg.coreSource}">ffmpeg.wasm</a>`);
  expect(read('wav-to-mp3.html')).toContain(`<a href="${facts.ffmpeg.source}">FFmpeg ${facts.ffmpeg.version}</a>`);
  expect(read('ip-geolocation-offline.html')).toContain('<a href="https://db-ip.com">IP Geolocation by DB-IP</a>');

  // An app's page says, after the frame the app is drawn in, that it runs only in the browser, then its own notes,
  // then what it does.
  // The frame itself is empty in the file: it once held a sentence the browser never showed.
  expect(appsWithNotices().sort()).toEqual(['model-viewer-3d', 'remove-object', 'step-viewer', 'webcam-virtual-background']);
  for (const id of APP_IDS) {
    for (const page of [id, ...aliases.filter((alias) => alias.app && alias.target === id).map((alias) => alias.id)]) {
      // A page that shows the tables of a tool (Alias.shows) has them next, before the links to other pages.
      const main = mainOf(read(`${page}.html`));
      const tables = main.match(/<section class="facts">.*?<\/section>/s)?.[0] ?? '';
      // Then what the app does (appFactsHtml in web/src/app-facts.ts, held to the app's code by test/app-facts.test.ts).
      const features = main.match(/<section class="app-facts">.*?<\/section>/s)?.[0] ?? '';
      expect(features, `${page}.html`).toMatch(/^<section class="app-facts"><h2>[^<]+ features<\/h2><ul class="features">(<li>[^<]+<\/li>){1,8}<\/ul><dl>.*<dt>Kept in this browser<\/dt>.*<dt>Offline<\/dt><dd>[^<]+<\/dd><\/dl><\/section>$/s);
      expect(main, `${page}.html`).toContain(`<div class="app-frame"><div class="app"></div></div>${appNotesHtml(id)}${features}${tables}<section class="tool-more">`);
    }
    expect(appNotesHtml(id).startsWith(`<p class="note">${APP_NOTE}</p>`), id).toBe(true);
    expect(appNotesHtml(id).includes('<a href="https://'), `${id} has a note of its own`).toBe(appsWithNotices().includes(id));
  }
});

test('the agent box of every tool page shows its worked example whole, read as plain text', () => {
  let boxes = 0;
  for (const file of pageFiles()) {
    const html = read(file);
    const first = html.match(/<section class="details" id="details" data-path="[^"]*" data-first="([^"]*)"/)?.[1];
    if (first === undefined) continue;
    boxes += 1;
    const box = html.match(/<pre class="cli agent-cli[^"]*"><code>([\s\S]*?)<\/code><\/pre>/)![1]!;
    // Laid out in blocks (a table kept on its lines beside prose that wraps), the last word of one block and the
    // first of the next once ran together: "…3,7" and "data.parquet" read "3,7data.parquet".
    expect(plain(box), file).toBe(unescape(first).replace(/\s+/g, ' ').trim());
  }
  expect(boxes).toBeGreaterThan(1000);
  expect(read('csv-to-parquet.html')).toMatch(/<span class="(kept|wrap)-block[^"]*">[^<]*\n<\/span><span class="(kept|wrap)-block/);
});

test('every tool page names the fields of its form, and carries its worked example, formulas and conversion table for the browser to draw the same blocks', async () => {
  const toolPages = [
    ...tools.map((tool) => ({ id: tool.id, name: tool.name, tool, preset: {} as Record<string, unknown> })),
    ...aliases.flatMap((alias) => {
      const tool = alias.app ? undefined : tools.find((each) => each.id === alias.target);
      return tool ? [{ id: alias.id, name: alias.name, tool, preset: (alias.preset ?? {}) as Record<string, unknown> }] : [];
    }),
  ];
  let blocks = 0;
  let withFiles = 0;
  let chances = 0;
  let formulaPages = 0;
  let conversionPages = 0;
  let tablePages = 0;
  for (const { id, name, tool, preset } of toolPages) {
    const html = read(`${id}.html`);
    // The formulas are formulaHtml of the tool's own definition, and the conversion rule and table conversionHtml of
    // what #details carries in data-conversion: the browser, given the same, draws the same. They follow the worked
    // example (or the form, where a page has none) and come before the agent box, and a page has no other such block.
    const conversion = html.match(/<section class="details" id="details" [^>]*? data-conversion="([^"]*)"(?: data-tables="[^"]*")?>/);
    const facts = conversion ? carriedConversion(unescape(conversion[1]!)) : undefined;
    if (conversion) expect(facts, id).toBeDefined();
    expect(!!conversion, id).toBe(!!tool.engine.conversion?.({ ...preset, ...tool.preset }));
    const formulas = formulaHtml(name, formulasFor(tool, preset));
    // So do the tables of the tool's answers for the options the page fixes, from data-tables: a page has them
    // exactly when its tool plans some for those options (a currency pair, when the page fixes both currencies).
    const carriedAsTables = html.match(/<section class="details" id="details" [^>]*? data-tables="([^"]*)">/);
    const tables = carriedTables(carriedAsTables ? unescape(carriedAsTables[1]!) : undefined);
    const planned = tool.id === 'currency-converter' ? typeof preset.from === 'string' && typeof preset.to === 'string' : !!(await tool.engine.tables?.({ ...preset, ...tool.preset }))?.length;
    expect(tables.length > 0, id).toBe(planned);
    if (tables.length) tablePages += 1;
    const factBlocks = formulas + (facts ? conversionHtml(name, facts) : '') + tablesHtml(tables);
    expect(html.match(/<section class="facts">.*?<\/section>/gs)?.join('') ?? '', id).toBe(factBlocks);
    expect(html, id).toContain(`</section>${factBlocks}<section class="tool-more">`);
    if (formulas) formulaPages += 1;
    if (facts) conversionPages += 1;
    // Under "Input", until the form is drawn there: the labels the form will show, not a line of filler.
    expect(html, id).not.toContain('The options and worked examples for this tool are listed below.');
    const pane = html.match(/<div class="pane pane-in"><div class="pane-head"><span class="eyebrow">Input<\/span><\/div><div class="pane-body">(.*?)<\/div><\/div><div class="pane pane-out">/)![1]!;
    expect([...pane.matchAll(/<li>(.*?)<\/li>/g)].map((item) => unescape(item[1]!)), id).toEqual(openingFields(tool.params, preset).map((field) => field.label));
    // The headings of the section below say whose they are.
    if (Object.keys(tool.params).length) expect(html, id).toContain(`<h2>${esc(name)} options</h2>`);
    expect(html, id).not.toMatch(/<h2>(Options|More examples|Another example)<\/h2>/);
    // The example block is exampleHtml of what #details carries: the browser, given the same two attributes, draws the same.
    const carried = html.match(/<section class="details" id="details" data-path="[^"]*" data-first="([^"]*)" data-example="([^"]*)"(?: data-conversion="[^"]*")?(?: data-tables="[^"]*")?>/);
    const block = html.match(/<section class="worked">.*?<\/section>/s)?.[0];
    if (!carried) {
      expect(block, id).toBeUndefined();
      expect(html, id).not.toContain('data-first=');
      continue;
    }
    const held = carriedExample(unescape(carried[1]!), unescape(carried[2]!));
    expect(held, id).toBeDefined();
    expect(block, id).toBe(exampleHtml(name, held!.example, held!.output, { keep: keepsLines(tool, id), sans: !!tool.engine.display?.sans }));
    // It comes straight after the form and before the agent box, and is the page's only one.
    expect(html.split('<section class="worked">').length, id).toBe(2);
    expect(html, id).toContain(`</section>${block}${factBlocks}<section class="tool-more">`);
    // A result that follows random numbers says so wherever it is shown: in the block and under the agent box,
    // beside the result and never inside it, since the command prints no such line.
    const chance = !!held!.example.chance;
    const note = chanceNoteHtml(true);
    expect(block!.includes(note), id).toBe(chance);
    const agentBox = html.match(/<pre class="cli agent-cli[^"]*"><code>[\s\S]*?<\/code><\/pre>(<p class="result-note">[^<]*<\/p>)?/)!;
    expect(agentBox[1], id).toBe(chance ? note : undefined);
    expect(unescape(carried[1]!), id).not.toContain(ONE_POSSIBLE_RESULT);
    expect([...html.matchAll(/<pre[\s\S]*?<\/pre>/g)].filter((box) => box[0].includes('One possible result')), id).toEqual([]);
    if (chance) chances += 1;
    blocks += 1;
    if (held!.example.files?.length) withFiles += 1;
  }
  // Most tool pages have one, and the tools that work on files are among them (they had none before).
  expect(blocks).toBeGreaterThan(1500);
  // The pickers, dice and shufflers among them.
  expect(chances).toBeGreaterThan(10);
  expect(withFiles).toBeGreaterThan(300);
  // The calculators whose formula a test holds to the code, and the converters that work from the table of units.
  expect(formulaPages).toBeGreaterThanOrEqual(280);
  expect(conversionPages).toBeGreaterThanOrEqual(31);
  // The pairs of currencies and of time zones, the video sizes and the two kitchen pages.
  expect(tablePages).toBeGreaterThanOrEqual(20);
  expect(read('usd-to-inr.html')).toContain('<section class="facts"><h2>USD to INR on 2024-01-02</h2> <div class="facts-scroll"><table class="facts-table"><thead><tr><th scope="col">USD</th> <th scope="col">INR</th></tr></thead>');
  expect(read('pst-to-est.html')).toContain('<th scope="col">PST to EST, 15 Jan 2026</th> <th scope="col">PDT to EDT, 15 Jul 2026</th>');
  expect(read('currency-converter.html')).not.toContain('data-tables=');
  // The converter for any unit fixes no pair and no kind, so it lists the kinds it converts and the units of each.
  expect(read('unit-converter.html')).toContain('<h2>Unit Converter units</h2> <dl class="formula-where"><div><dt>Length</dt> <dd>metre (m), kilometre (km), ');
  // A page that fixes a setting a formula has nothing to say for leaves that formula out: a Roth IRA has no employer's match.
  expect(read('401k-calculator.html')).toContain('<h3>What the employer adds over the first year</h3>');
  expect(read('roth-ira-calculator.html')).not.toContain('What the employer adds');
  expect(read('roth-ira-calculator.html')).toContain('<h2>Roth IRA Calculator formula</h2> <h3>What you put in over the first year</h3> <p class="formula">own = S × c ÷ 100</p>');
  expect(read('kg-to-lbs.html')).toContain('<h2>Kilograms to pounds formula</h2> <p class="formula">1 kg ≈ 2.20462 lb</p>');
  expect(read('celsius-to-fahrenheit.html')).toContain('<p class="formula">°F = °C × 9/5 + 32</p>');
  expect(read('loan-calculator.html')).toContain('<h2>Loan Calculator formula</h2> <p class="formula">M = P × r ÷ (1 − (1 + r)^−n)</p>');
  expect(read('word-counter.html')).not.toContain('class="facts"');
  // A tool that works on files says what its fields take, from the list its file picker is given.
  expect(read('pdf-compress.html')).toContain('<h2>Compress PDF formats</h2><dl class="formats"><dt>Input (required)</dt><dd>One file. Accepts: .pdf.</dd></dl>');
  expect(read('word-counter.html')).not.toContain('formats</h2>');
});

test('a limit a tool page lists is the tool\'s own sentence and nothing else, and no caption of an example is a note on its test', () => {
  // Each worked example has a title, written by its author as a note on what the test is for ("unknown format is
  // an error", "random: checks shape only"). Under "limits" a visitor reads what the tool says when it refuses,
  // so a line there is that sentence in quotation marks: no title in front of it, on any page.
  const toolPages = [
    ...tools.map((tool) => ({ id: tool.id, name: tool.name, tool })),
    ...aliases.flatMap((alias) => {
      const tool = alias.app ? undefined : tools.find((each) => each.id === alias.target);
      return tool ? [{ id: alias.id, name: alias.name, tool }] : [];
    }),
  ];
  let withLimits = 0;
  let lines = 0;
  for (const { id, name, tool } of toolPages) {
    const html = read(`${id}.html`);
    // Each title, with the words its example expects the tool to refuse with: a tool may open its own sentence
    // with the words its example is titled by (“Nothing to insert: give …”), and that is the tool speaking.
    const titled = (examples[tool.id] ?? []).flatMap((example) => (example.title ? [{ title: example.title.toLowerCase(), says: (example.expect.error ?? '').toLowerCase() }] : []));
    const list = html.match(/<ul class="limits">(.*?)<\/ul>/s);
    if (list) {
      const says = [...list[1]!.matchAll(/<li>(.*?)<\/li>/gs)].map((item) => unescape(item[1]!));
      expect(says.length, id).toBeGreaterThan(0);
      for (const line of says) {
        expect(line, id).toMatch(/^“[^]+”$/);
        // Not a title, and not a title with the sentence after it.
        const inner = line.slice(1, -1).toLowerCase();
        for (const { title, says } of titled) expect(inner === title || (inner.startsWith(`${title}: `) && !says.startsWith(title)), `${id}: “${title}”`).toBe(false);
      }
      // The whole block is the shared function's, of those sentences: nothing else can be drawn into it.
      expect(html, id).toContain(limitsHtml(name, says.map((line) => line.slice(1, -1))));
      expect(html.split('<ul class="limits">').length, id).toBe(2);
      withLimits += 1;
      lines += says.length;
    } else {
      expect(html, id).not.toContain(esc(LIMITS_LEAD));
    }
    // A caption over an example says what the example shows. What its test checks is no caption.
    const captions = [
      ...[...html.matchAll(/<div class="example"><p>(.*?)<\/p>/g)].map((found) => unescape(found[1]!)),
      ...[html.match(/<section class="details" id="details" data-path="[^"]*" data-first="[^"]*" data-example="([^"]*)">/)].flatMap((found) => {
        const title = found ? (JSON.parse(unescape(found[1]!)) as { title?: string }).title : undefined;
        return title ? [title] : [];
      }),
    ];
    for (const caption of captions) expect(caption, id).not.toMatch(/: checks /);
  }
  // The tools that work on files have them (compress-pdf: a target size it cannot reach, a file that is no PDF).
  expect(withLimits).toBeGreaterThan(200);
  expect(lines).toBeGreaterThan(withLimits);
  expect(read('image-convert.html')).toContain('<li>““Format” must be one of: png, jpeg, webp, avif”</li>');
  expect(read('image-convert.html')).not.toContain('Unknown format is an error');
});

test('every preset page shows data of its own, or is listed with the reason it does not', () => {
  const rows = auditPresets((id) => (existsSync(new URL(`${id}.html`, dist)) ? read(`${id}.html`) : undefined));
  expect(rows.length).toBe(aliases.filter((alias) => alias.preset && !alias.copyOf).length);
  const listed = new Map(Object.entries(WITHOUT).flatMap(([reason, group]) => group.pages.map((id) => [id, reason] as const)));
  // A page that shows nothing of its own is a copy of its tool's page under another name: each is known, with its reason.
  expect(rows.filter((row) => !row.own && !listed.has(row.id)).map((row) => row.id)).toEqual([]);
  // And the list holds no page that has since gained something of its own.
  expect(rows.filter((row) => row.own && listed.has(row.id)).map((row) => row.id)).toEqual([]);
  // The families whose pages each show a table of their own: every pair of units, of currencies and of time zones.
  const families = new Map(byFamily(rows).map((family) => [family.family, family]));
  for (const family of ['unit pairs', 'currency pairs', 'time-zone pairs']) expect(families.get(family)!.own, family).toBe(families.get(family)!.pages);
  expect(rows.filter((row) => row.own).length).toBeGreaterThanOrEqual(240);
  // A page for a file size shows that size reached on a file that was over it, not a file that already fitted.
  const sizes = aliases.filter((each) => typeof each.preset?.maxKb === 'number' || typeof each.preset?.targetKb === 'number');
  expect(sizes.length).toBeGreaterThanOrEqual(8);
  for (const alias of sizes) {
    const page = read(`${alias.id}.html`);
    const limit = (alias.preset!.maxKb ?? alias.preset!.targetKb) as number;
    expect(page, alias.id).toContain(alias.target === 'pdf-compress' ? `Within the target of ${limit} KB (${limit * 1000} bytes).` : `Within the limit of at most ${limit} KB (at most ${limit * 1000} bytes).`);
    expect(page.match(/data-first="[^"]*"/)![0], alias.id).not.toMatch(/unchanged|already/);
  }
  // No sample long enough to need a video size is kept, so a video size's page shows its tables and no run of a clip
  // that already fitted.
  const videos = aliases.filter((each) => each.target === 'video-compress-to-size');
  expect(videos.length).toBeGreaterThanOrEqual(4);
  for (const alias of videos) {
    const page = read(`${alias.id}.html`);
    expect(page, alias.id).not.toMatch(/unchanged\.|is already under the/);
    expect(page.match(/<table class="facts-table">/g)?.length ?? 0, alias.id).toBeGreaterThan(0);
  }
  // The email page lists the services, the 25 MB page the plain bit rates of 25 MB.
  expect(read('compress-video-for-email.html')).toContain('<td>Outlook.com</td> <td>20 MB</td> <td>14.56 MB</td>');
  expect(read('compress-video-to-25mb.html')).not.toContain('The attachment limit of each email service');
  // The Schengen page makes one photo of 35 x 45 mm; the passport sheet page fills a sheet with them.
  expect(read('schengen-visa-photo.html')).toContain('one 35 x 45 mm photo, 413 x 531 pixels at 300 DPI');
  expect(read('passport-photo-sheet.html')).toMatch(/25 copies of 35 x 45 mm on 1 Letter sheet/);
  // A page that opens an app on one part of it shows the answers of the tool that works from the same data,
  // carried in its own section; the app's other pages have none.
  for (const alias of aliases.filter((each) => each.shows)) {
    const page = read(`${alias.id}.html`);
    const section = page.match(/<section class="details" id="details" data-path="([^"]*)"(?: data-tables="([^"]*)")?>(.*?)<\/section>/s);
    expect(section?.[1], alias.id).toBe(alias.id);
    const tables = carriedTables(section![2] === undefined ? undefined : unescape(section![2]));
    expect(page.match(/<section class="facts">.*?<\/section>/gs)?.join('') ?? '', alias.id).toBe(tablesHtml(tables));
    expect(tables.length + (section![3]!.match(/<div class="example">/g)?.length ?? 0), alias.id).toBeGreaterThan(0);
    expect(section![3], alias.id).toContain(`<a href="/${alias.shows!.tool}">`);
  }
  expect(read('star-symbols.html')).toContain('<td>★</td> <td>black star</td> <td>U+2605</td>');
  expect(read('bass-tuner.html')).toContain('<td>4</td> <td>E1</td> <td>41.2 Hz</td>');
  expect(read('line-graph-maker.html')).toContain('line chart of visits by month (chart.svg):');
  expect(read('timer.html')).not.toContain('id="details"');
  expect(read('5-minute-timer.html')).not.toContain('id="details"');
});

test('a page named for a format shows a file of that format going in, and a page for a pair of zones, currencies or subtitle formats shows that pair', () => {
  /** What the example block of a page says goes in and comes out, or undefined when the page has no example. */
  const shown = (id: string) => {
    const carried = read(`${id}.html`).match(/<section class="details" id="details" data-path="[^"]*" data-first="([^"]*)" data-example="([^"]*)"(?: data-conversion="[^"]*")?(?: data-tables="[^"]*")?>/);
    if (!carried) return undefined;
    const held = carriedExample(unescape(carried[1]!), unescape(carried[2]!))!;
    return { input: held.example.input.map(([, value]) => value), files: held.example.files ?? [], output: held.output, title: held.example.title, command: unescape(carried[1]!).split('\n')[0]! };
  };
  // The sample is the page's own format, named for it and, where the file inspector knows the format, called by it.
  const takes: Record<string, RegExp> = {
    'webp-to-jpg': /^sample\.webp \(WebP image, /, 'webp-to-png': /^sample\.webp \(WebP image, /, 'png-to-webp': /^sample\.png \(PNG image, /,
    'avif-to-jpg': /^sample\.avif \(AVIF image, /, 'avif-to-png': /^sample\.avif \(AVIF image, /, 'avif-to-webp': /^sample\.avif \(AVIF image, /,
    'bmp-to-png': /^sample\.bmp \(BMP image, /, 'bmp-to-jpg': /^sample\.bmp \(BMP image, /, 'gif-to-png': /^spinner\.gif \(GIF image, /,
    'jpg-to-bmp': /^sample\.jpg \(JPEG image, /, 'jpg-to-avif': /^sample\.jpg \(JPEG image, /, 'svg-to-ico': /^sample\.svg \(SVG image, /, 'cur-to-png': /^pointer\.cur \(/,
    'mp3-to-wav': /^tone\.mp3 \(MP3 audio/, 'mp3-to-ogg': /^tone\.mp3 \(MP3 audio/, 'mp3-to-midi': /^tone\.mp3 \(MP3 audio/,
    'm4a-to-mp3': /^tone\.m4a \(MPEG-4 audio, /, 'flac-to-mp3': /^tone\.flac \(FLAC audio, /, 'ogg-to-mp3': /^tone\.ogg \(Ogg media, /, 'opus-to-mp3': /^tone\.opus \(Ogg media, /,
    'aac-to-mp3': /^tone\.aac \(/, 'wma-to-mp3': /^tone\.wma \(/, 'aiff-to-wav': /^tone\.aiff \(AIFF audio, /,
    'mov-to-mp4': /^clip\.mov \(QuickTime movie, /, 'mkv-to-mp4': /^clip\.mkv \(Matroska video, /, 'avi-to-mp4': /^clip\.avi \(AVI video, /, 'webm-to-mp4': /^clip\.webm \(WebM video, /,
    'wmv-to-mp4': /^clip\.wmv \(/, 'flv-to-mp4': /^clip\.flv \(Flash video, /, '3gp-to-mp4': /^clip\.3gp \(3GPP media, /, 'mts-to-mp4': /^clip\.mts \(/,
    'csv-to-excel': /^table\.csv \(Plain text, /, 'otf-to-woff2': /^Sample\.otf \(OpenType font/,
    // And the pages that had one before, whose sample is still their own.
    'heic-to-jpg': /^halves\.heic \(/, 'dng-to-jpg': /^test-sensor\.dng \(/, 'tga-to-jpg': /^texture\.tga \(/, 'cbr-to-pdf': /\.cbr \(/, 'obj-to-stl': /\.obj \(/,
    // Two written out by the build itself, for no program here writes them: an IGES box, and an AMR file of one silent second.
    'iges-to-stl': /^box\.iges \(/, 'amr-to-mp3': /^silence\.amr \(/,
  };
  for (const [id, sample] of Object.entries(takes)) {
    const block = shown(id);
    expect(block, id).toBeDefined();
    expect(block!.input.some((value) => sample.test(value)), `${id}: ${block!.input.join(' | ')}`).toBe(true);
    // No other sample file goes in on such a page.
    const from = id.split('-to-')[0]!;
    for (const value of block!.input.filter((each) => /^\S+\.\w+ \(/.test(each))) expect(value.split(' (')[0]!.toLowerCase(), id).toMatch(new RegExp(`\\.${from === 'jpg' ? 'jpe?g' : from}$`));
    expect(block!.files.length + block!.output.length, id).toBeGreaterThan(0);
  }
  expect(shown('iges-to-stl')!.output).toContain('size: 20 x 10 x 5 mm');
  expect(shown('amr-to-mp3')!.output).toContain('From amr_nb (8000 Hz, mono) to MP3');
  // No sample of these, so no example: a camera's raw file is a format nothing here writes.
  for (const id of ['cr2-to-jpg', 'nef-to-jpg', 'arw-to-jpg']) expect(shown(id), id).toBeUndefined();
  // The tool behind /ppt-to-pdf reads .pptx only and its page says so: it shows a .pptx, never a file called .ppt.
  expect(shown('ppt-to-pdf')!.input).toEqual([expect.stringMatching(/^deck\.pptx \(PowerPoint presentation/)]);
  // A page whose name says what it takes without "-to-" shows that going in, and a page for any video or audio
  // into one format shows another format than the pages for one format into it.
  expect(shown('mp3-cutter')!.input[0]).toMatch(/^tone\.mp3 \(MP3 audio/);
  expect(shown('video-to-mp3')!.input[0]).toMatch(/^clip\.mov \(QuickTime movie/);
  expect(shown('mp4-to-mp3')!.input[0]).toMatch(/^clip\.mp4 \(MPEG-4 video/);
  expect(shown('video-to-mov')!.input[0]).toMatch(/^clip\.mkv \(Matroska video/);
  expect(shown('mp3-converter')!.input[0]).toMatch(/^tone\.aiff \(AIFF audio/);

  // A page that opens on the current time shows an example at a stated one, for its own two zones.
  for (const alias of aliases.filter((each) => each.preset?.input === 'now')) {
    const block = shown(alias.id);
    expect(block, alias.id).toBeDefined();
    expect(block!.input.slice(0, 3), alias.id).toEqual([expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/), alias.preset!.from, alias.preset!.to]);
    expect(block!.command, alias.id).not.toContain("'now'");
    expect(block!.output.split('\n').map((line) => line.split(/\s/)[0]), alias.id).toEqual([alias.preset!.from, alias.preset!.to]);
  }
  expect(aliases.filter((each) => each.preset?.input === 'now').length).toBe(6);
  // So does a page that opens on today's date and adds a number of days: its example starts from a stated day.
  const fromToday = aliases.filter((each) => each.preset?.input === 'today' && typeof each.preset.amount === 'number');
  for (const alias of fromToday) {
    const page = read(`${alias.id}.html`);
    expect(page, alias.id).not.toContain("--input 'today'");
    expect(page, alias.id).toContain(`>${alias.preset!.amount} days from 15 January 2026.</p>`);
    expect(page, alias.id).toContain(`--input '2026-01-15' --amount '${alias.preset!.amount}'`);
  }
  expect(fromToday.length).toBe(5);
  // A currency page shows its own pair from a dated table of published rates, and says the table was given.
  for (const alias of aliases.filter((each) => each.target === 'currency-converter')) {
    const block = shown(alias.id);
    expect(block, alias.id).toBeDefined();
    expect(block!.title, alias.id).toBe('with a rate table given (the website and CLI fetch the latest one)');
    expect(block!.output, alias.id).toMatch(new RegExp(`^[\\d,.]+ ${alias.preset!.from} = [\\d,.]+ ${alias.preset!.to}\\n`));
    expect(block!.output, alias.id).toContain('Rates for 2024-01-02:');
    expect(block!.input.at(-1), alias.id).toContain('"date":"2024-01-02"');
  }
  // A subtitle page converts from the format it names to the format it names, each shown as the form's list names it.
  const converter = tools.find((each) => each.id === 'subtitle-converter')!;
  for (const alias of aliases.filter((each) => each.target === 'subtitle-converter')) {
    const block = shown(alias.id);
    expect(block, alias.id).toBeDefined();
    expect(block!.input.slice(1), alias.id).toEqual([valueLabel(String(alias.preset!.from), converter.params.from!), valueLabel(String(alias.preset!.to), converter.params.to!)]);
  }
  expect(aliases.filter((each) => each.target === 'subtitle-converter').length).toBe(9);
  expect(shown('word-to-epub')!.files).toEqual([expect.stringMatching(/^packing\.epub \(EPUB e-book, /)]);
  expect(shown('word-to-epub')!.input[0]).toMatch(/^packing\.docx \(Word document/);
});

test('the pre-built "Your data" page is the whole page: what is kept, what leaves the device, and nothing a browser must fill in', () => {
  const body = mainOf(read('your-data.html'));
  expect(body).toContain(`<div class="prerendered">${yourDataHtml()}</div>`);
  expect([...body.matchAll(/<h2>([^<]*)<\/h2>/g)].map((m) => unescape(m[1]!))).toEqual(['Kept in this browser', 'Downloaded AI models', 'Pages kept for offline use', 'What leaves your device', 'Erase everything']);
  expect((body.match(/<div class="kept-row"/g) ?? []).length).toBe(KEPT.length);
  for (const item of KEPT) {
    expect(plain(body), item.what).toContain(`${item.what} ${item.why} ${item.where}`);
    if (item.href) expect(builtAt(item.href), `${item.href} is in web/dist`).toBe(true);
  }
  // The parts the browser fills in are empty in the file, and there is no button for a reader without scripts to press.
  expect(body).not.toMatch(/<button|Not stored|\d bytes/);
  expect([...body.matchAll(/<(\w+)[^>]*\bdata-live\b[^>]*>([^<]*)</g)].map((m) => m[2])).toEqual(Array.from({ length: KEPT.length + 5 }, () => ''));
});

// The service worker that keeps used pages for offline use (web/src/offline-sw.ts): every page asks for it with its
// marker, the 404 page included, and /sw.js is one plain script that carries this build's name.
test('every page carries the offline marker, and /sw.js is built as one script named for the build', () => {
  for (const file of pageFiles()) expect(read(file), file).toContain('<meta name="gruntkit-offline" content="keep">');
  const worker = read('sw.js');
  expect(worker).toMatch(/var BUILD = "[0-9a-f]{12}";/);
  expect(worker).not.toMatch(/^\s*(?:import|export)\b/m);
  expect(worker).not.toContain('__offline_build_name__');
});


test('no page says a tool needs FFmpeg installed, which is for the command line; the catalog and llms-full.txt do', () => {
  const note = NEED_NOTES.ffmpeg;
  const needing = tools.filter((tool) => tool.needs === 'ffmpeg');
  expect(needing.length).toBeGreaterThanOrEqual(60);
  for (const file of pageFiles()) expect(read(file).includes('Needs FFmpeg'), file).toBe(false);
  for (const tool of needing) {
    const html = read(`${tool.id}.html`);
    // The intro and the structured data say what the tool does, whole, without the sentence.
    expect(plain(html.match(/<p class="lede">([\s\S]*?)<\/p>/)![1]!)).toBe(pageBlurb(tool));
    expect(ldOf(`${tool.id}.html`).some((node) => node.description === pageBlurb(tool)), tool.id).toBe(true);
    // The page still says the site runs FFmpeg, with its version and source (web/src/notices.ts).
    expect(html, tool.id).toContain('media tools run FFmpeg');
  }
  const catalog = JSON.parse(read('catalog.json')) as { tools: { id: string; description: string }[] };
  for (const tool of needing) expect(catalog.tools.find((each) => each.id === tool.id)!.description.endsWith(note), tool.id).toBe(true);
  expect(read('llms-full.txt').split(note).length - 1).toBe(needing.length);
});

test('a tool that fetches nothing says it works offline once used, and one that fetches data does not', () => {
  expect(read('json-format.html')).toContain('Runs on your device: nothing you enter is uploaded. Once you have used it here, it works offline too.');
  expect(read('currency-converter.html')).toContain('Runs on your device: nothing you enter is uploaded. Agents can call it');
  expect(read('currency-converter.html')).not.toContain('works offline');
});
