// The pre-built pages in web/dist, read as files: no browser is needed. The
// web server in playwright.config.ts builds the site before this runs.
import { existsSync, readFileSync } from 'node:fs';
import { aliases } from '../../src/aliases.ts';
import { SECTIONS } from '../../src/taxonomy.ts';
import { tools } from '../../src/tools.ts';
import { homeTitle, snippet, totalCount } from '../../web/src/views.ts';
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

function expectPage(id: string, name: string, description: string, original = id) {
  const file = `${id}.html`;
  expect(existsSync(new URL(file, dist)), file).toBe(true);
  const html = read(file);
  expect(headOf(html), file).toEqual({ title: `${name} · Gruntkit`, description: snippet(description), canonical: `${SITE}/${original}`, h1: name, noindex: false, image: `${SITE}/preview.png` });
  // The heading sits in the page's own HTML, ahead of any script.
  expect(html, file).toMatch(/<div class="prerendered">[\s\S]*?<h1 class="tool-title">/);
}

test('every tool has a pre-built page with its title, description, canonical and heading', () => {
  expect(tools.length).toBeGreaterThan(400);
  for (const tool of tools) expectPage(tool.id, tool.name, tool.description);
});

test('every alias has a pre-built page under its own name', () => {
  for (const alias of aliases) {
    expectPage(alias.id, alias.name, alias.blurb, sameAsTarget(alias) ? alias.target : alias.id);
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
    expect(head.title, id).toBe(`${head.h1} · Gruntkit`);
    expect(head.description.length, id).toBeGreaterThan(40);
    expect(head.canonical, id).toBe(`${SITE}/${id}`);
    expect(head.noindex, id).toBe(false);
  }
});

test('the sitemap lists exactly the pages to index, and robots.txt points at it', () => {
  const sitemap = [...read('sitemap.xml').matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]!);
  const expected = ['', ...tools.map((t) => t.id), ...APP_IDS, ...aliases.filter((a) => !sameAsTarget(a)).map((a) => a.id), ...SECTIONS.map((s) => s.slug), 'agents', 'your-data'].map((path) => `${SITE}/${path}`);
  expect(new Set(sitemap).size, 'no address twice').toBe(sitemap.length);
  expect([...sitemap].sort()).toEqual([...expected].sort());
  const robots = read('robots.txt');
  expect(robots).toMatch(/^User-agent: \*$/m);
  expect(robots).toMatch(/^Disallow: \/selftest$/m);
  expect(robots).toMatch(new RegExp(`^Sitemap: ${SITE}/sitemap.xml$`, 'm'));
});

test('every page in the sitemap has a preview picture, a large-image card, a short description and a unique title', () => {
  const titles = new Set<string>();
  for (const loc of [...read('sitemap.xml').matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]!)) {
    const file = `${loc.slice(SITE.length + 1) || 'index'}.html`;
    const html = read(file);
    const head = headOf(html);
    expect(head.canonical, file).toBe(loc);
    expect(head.description.length, file).toBeLessThanOrEqual(160);
    expect(head.description.length, file).toBeGreaterThanOrEqual(50);
    expect(titles.has(head.title), `${file} title is unique`).toBe(false);
    titles.add(head.title);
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
    expect(head, file).toMatchObject({ title: `${section.heading} · Gruntkit`, canonical: `${SITE}/${section.slug}`, h1: section.heading, noindex: false });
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
