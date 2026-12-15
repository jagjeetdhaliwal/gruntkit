// The pre-built pages in web/dist, read as files: no browser is needed. The
// web server in playwright.config.ts builds the site before this runs.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { aliases } from '../../src/aliases.ts';
import { placeOf, SECTIONS } from '../../src/taxonomy.ts';
import { tools } from '../../src/tools.ts';
import { presetsOf } from '../../web/src/related.ts';
import { DESCRIPTION_LIMIT, ENDS_A_SENTENCE, TITLE_LIMIT, homeTitle, pageTitle, sectionDescription, sectionTitle, snippet, totalCount, unbranded, worksOnLocalFiles } from '../../web/src/views.ts';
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
  expect(html, file).toMatch(/<div class="prerendered">[\s\S]*?<h1 class="tool-title">/);
}

test('every tool has a pre-built page with its title, description, canonical and heading', () => {
  expect(tools.length).toBeGreaterThan(400);
  for (const tool of tools) expectPage(tool.id, tool.name, tool.description, worksOnLocalFiles(tool.params));
  // Written out once, so a change to the wording shows here.
  expect(headOf(read('pdf-merge.html')).title).toBe('Merge PDFs Online – Free, No Upload · Gruntkit');
  expect(headOf(read('json-format.html')).title).toBe('JSON Format – Free Online · Gruntkit');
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
    expectPage(alias.id, alias.name, alias.blurb, tool ? worksOnLocalFiles(tool.params) : false, sameAsTarget(alias) ? alias.target : alias.id);
    // The page links to the tool or app that does the work.
    expect(read(`${alias.id}.html`), alias.id).toContain(`href="/${alias.target}"`);
  }
});

/** An alias with its target's name and no preset repeats the target's page, so it points search engines there. */
const targetName = (id: string) => tools.find((tool) => tool.id === id)?.name ?? read(`${id}.html`).match(/<h1 class="tool-title">([^<]*)/)?.[1];
const sameAsTarget = (alias: (typeof aliases)[number]) => !alias.preset && alias.name === targetName(alias.target);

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
  const expected = at(['', ...tools.map((t) => t.id), ...APP_IDS, ...aliases.filter((a) => !sameAsTarget(a)).map((a) => a.id), ...SECTIONS.map((s) => s.slug), 'agents', 'your-data']);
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
    'sitemap-aliases.xml': at(aliases.filter((a) => !sameAsTarget(a)).map((a) => a.id)),
    'sitemap-pages.xml': at(['', ...SECTIONS.map((s) => s.slug), 'agents', 'your-data']),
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
  // Dates are left out until the pages settle: a date that moves with every build would say nothing.
  for (const file of ['sitemap.xml', 'sitemap-index.xml', ...Object.keys(byKind)]) expect(read(file), file).not.toContain('<lastmod>');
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
  for (const file of ['word-counter.html', 'stopwatch.html', 'lbs-to-kg.html', 'agents.html', 'your-data.html', 'pdf.html']) {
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
  expect(org).toEqual({ '@type': 'Organization', '@id': `${SITE}/#organization`, name: 'Gruntkit', url: `${SITE}/`, logo: `${SITE}/icon-512.png`, sameAs: ['https://www.npmjs.com/package/gruntkit'] });
  expect(existsSync(new URL('icon-512.png', dist))).toBe(true);
  expect(site).toMatchObject({ '@id': `${SITE}/#website`, name: 'Gruntkit', url: `${SITE}/`, publisher: { '@id': org!['@id'] } });
  // Every page that names the site or its publisher uses the ids the home page defines.
  const samples = ['word-counter.html', 'stopwatch.html', 'lbs-to-kg.html', ...SECTIONS.map((section) => `${section.slug}.html`), 'agents.html', 'your-data.html'];
  for (const file of samples) {
    for (const node of ldOf(file)) {
      if (node.isPartOf) expect(node.isPartOf, file).toEqual({ '@type': 'WebSite', '@id': site!['@id'], name: site!.name, url: site!.url });
      if (node.publisher) expect(node.publisher, file).toEqual({ '@type': 'Organization', '@id': org!['@id'], name: org!.name, url: org!.url });
    }
  }
  for (const [file, name] of [['word-counter.html', 'Word Counter'], ['stopwatch.html', 'Stopwatch']] as const) {
    const [app] = typed(file, 'WebApplication');
    expect(app, file).toMatchObject({ name, url: `${SITE}/${file.slice(0, -5)}`, isPartOf: { '@id': site!['@id'] }, publisher: { '@id': org!['@id'] }, offers: { price: '0' } });
    expect(typed(file, 'BreadcrumbList')[0]!.itemListElement.at(-1), file).toMatchObject({ name, item: `${SITE}/${file.slice(0, -5)}` });
  }
  // Nothing the pages cannot back up: no ratings, reviews, questions, how-to steps or a search box.
  for (const file of ['index.html', ...samples]) expect(JSON.stringify(ldOf(file)), file).not.toMatch(/"(aggregateRating|review|FAQPage|HowTo|SearchAction)"/);
});

test('structured data: an alias that repeats its target describes the target, and a section names only its featured pair', () => {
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
    const count = section.groups.reduce((sum, group) => sum + group.items.length, 0);
    expect(page, file).toMatchObject({ name: section.heading, url: `${SITE}/${section.slug}`, mainEntity: { '@type': 'ItemList', numberOfItems: count } });
    // Every tool is a link in the page; written out again as data the list was a quarter of a large section's HTML.
    expect(page!.mainEntity.itemListElement.map((item: { url: string }) => item.url), file).toEqual(section.featured.map((item) => `${SITE}/${item.id}`));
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
  const presets = aliases.filter((alias) => alias.preset);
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
  expect(read('json-format.html')).toMatch(/<p class="lede">[^<]*<\/p><p class="note also-called">Also called: JSON Formatter, JSON Beautifier\.<\/p><\/div>/);
  expect(unescape(line('text-stats.html')!)).toBe('Also called: Word Counter, Character Counter, Line Counter.');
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
  expect(unescape(line('csv-to-geojson.html')!)).toBe('Also called: Excel to Map.');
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
  // An alias page is itself one of the other names, so it carries no such line.
  for (const alias of aliases) expect(read(`${alias.id}.html`), alias.id).not.toContain('also-called');
});

test('every pre-built page carries the site frame: sidebar with sections, breadcrumb and footer', () => {
  for (const file of ['index.html', 'images.html', 'text-stats.html', 'word-counter.html', 'stopwatch.html', 'your-data.html', '404.html']) {
    const html = read(file);
    expect(html, file).toContain('<nav class="side-nav" id="side-nav" aria-label="Main"><a class="side-link');
    for (const section of SECTIONS) expect(html, file).toContain(`href="/${section.slug}"`);
    expect(html, file).toContain('href="/your-data">Your data</a>');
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
    'Install the MCP server', `Why the server lists three tools, not ${tools.length.toLocaleString('en-US')}`, 'One job from start to finish', 'What is in the catalogue',
    'What you can rely on', 'Files, limits and downloads', 'Machine-readable resources', 'Licences',
  ]);
  expect(body).toContain('<pre><code>claude mcp add gruntkit -- npx -y gruntkit mcp</code></pre>');
  // DB-IP Lite's licence asks for this line wherever the database is used.
  expect(body).toContain('<a href="https://db-ip.com">IP Geolocation by DB-IP</a>');
  const inside = [...body.matchAll(/<a href="(\/[^"]*)">/g)].map((m) => m[1]!);
  expect(inside.length).toBeGreaterThan(20);
  // The API catalog is the one address here that web/worker.js answers itself (test/worker.test.ts).
  for (const href of inside.filter((each) => each !== '/.well-known/api-catalog')) expect(builtAt(href), `${href} is in web/dist`).toBe(true);
});
