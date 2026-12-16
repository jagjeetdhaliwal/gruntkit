// Runs after `vite build web`. Writes one HTML page per tool, browser app, alias and
// section (web/dist/<id>.html, served at /<id>), so each has its own address, title,
// description and readable content before any script runs, inside the same frame
// (sidebar, top bar) the live site draws. Also writes the sitemaps, robots.txt and 404.html.
//
// The heading and intro of a page sit in a <div>, never a <header>: the host's markdown version of a page
// (asked for with Accept: text/markdown) leaves out everything inside <header>. The site's top bar stays one.
// First, before any tool's code loads: the stand-ins for the clock, the dice and the network (see the file).
import './pinned.ts';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { aliases, getAlias, type Alias } from '../src/aliases.ts';
import { examples } from '../src/examples/index.ts';
import type { ConversionRun, PageTable, Param, Tool } from '../src/registry.ts';
import { tableRun, usesNetwork } from '../src/registry.ts';
import { pageBlurb } from '../src/needs.ts';
import { loadApps, type ListedApp } from './load-apps.ts';
import { fingerprintOf, noCache, openCache } from './page-cache.ts';
import { appFile, preloadsOf, preloadTags, toolFile, APP_FRAME, TOOL_FRAME, type Manifest } from './page-preloads.ts';
import { pagePlatform, refusalForPage, runForPage, samplesAre, takesFixture, type Outcome, type Ran } from './page-examples.ts';
import { format, sampleOf } from './page-samples.ts';
import { fieldLabel, openingFields, paramName, refusalText } from '../web/src/labels.ts';
import { SECTIONS, listedIds, placeOf } from '../src/taxonomy.ts';
import { carriedAlias, saidAttribute, type PageParts, type Said } from '../web/src/built-page.ts';
import { categoryHtml, homeHtml, homeTitle, pageParts, sectionDescription, sectionTitle, sidebarHtml, totalCount } from '../web/src/catalogue-views.ts';
import { hubsOf, notNamesOf } from '../web/src/related.ts';
import { labelDetail, valueLabel } from '../src/value-labels.ts';
import { acceptedText, agentCliHtml, capitalFirst, carriedConversion, carriedExample, carriedTables, conversionHtml, exampleHtml, chanceNoteHtml, exampleValue, excerpt, fileNoteText, formulaHtml, formulasFor, keepsLines, limitsHtml, notFoundHtml, pageHeadHtml, tablesHtml, KINDS_OF_FILE, NOT_FOUND_TITLE, PAGE_META, PERSONAL_PAGES, WHOLE_RESULT, type ConversionFacts, type Worked, kindRows } from '../web/src/views.ts';
import { appFactsHtml } from '../web/src/app-facts.ts';
import { appNotesHtml, toolNoticesHtml } from '../web/src/notices.ts';
import { yourDataHtml } from '../web/src/your-data-view.ts';
import { buildServiceWorker } from './build-sw.ts';
import type { AgentsFacts } from '../web/src/agents-view.ts';
import { groups, tools } from '../src/tools.ts';
import { datePages, fingerprint, newestDate, readPagesFile, sitemapIndexXml, sitemapXml, PAGES_FILE, SNAPSHOT } from './page-dates.ts';
import { crumbHtml, esc, outputHtml, pageTitle, snippet, unbranded, worksOnLocalFiles, DESCRIPTION_LIMIT, ENDS_A_SENTENCE, HOME_DESCRIPTION, TITLE_LIMIT, type Entry, type Tagline } from '../web/src/views.ts';

/**
 * A choice's values as the options list names them: each value as agents and the command line pass it, followed by
 * what its label in the form's drop-down adds ("a4 (210 × 297 mm)", "docx “Word (DOCX)”"), when it adds anything
 * and the description does not already say what the value is by naming it.
 */
function choicesHtml(param: Param): string {
  const named = (value: string) => new RegExp(`(^|[^\\w-])${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\w-])`, 'i').test(param.description);
  const items = param.values!.map((value) => {
    if (value === '') return { html: 'empty (leave out)', detail: false };
    const detail = named(value) ? undefined : labelDetail(value, valueLabel(value, param));
    if (detail === undefined) return { html: `<code>${esc(value)}</code>`, detail: false };
    const words = /^\(.*\)$/.test(detail) ? detail : /[()]/.test(detail) ? `“${detail}”` : `(${detail})`;
    return { html: `<code>${esc(value)}</code> ${esc(words)}`, detail: true };
  });
  // Details may hold commas of their own, so a list with any is split by semicolons.
  return items.map((item) => item.html).join(items.some((item) => item.detail) ? '; ' : ', ');
}

const SITE = 'https://gruntkit.com';

// GRUNTKIT_DIST names another build folder under web/ (a build made beside the one being served, then swapped in).
const dist = new URL(`../web/${process.env.GRUNTKIT_DIST ?? 'dist'}/`, import.meta.url);
const template = readFileSync(new URL('index.html', dist), 'utf8');
// Vite's record of what it built (web/vite.config.ts asks for it): read here for the files each page's script will
// ask for (scripts/page-preloads.ts), and removed at the end, so that it is not served with the site.
const manifestFolder = new URL('.vite/', dist);
const manifest = JSON.parse(readFileSync(new URL('manifest.json', manifestFolder), 'utf8')) as Manifest;

// The browser apps are only importable through Vite (they use browser-only modules).
const apps = await loadApps();

const flag = (key: string) => `--${key.replace(/(?<=.)[A-Z]/g, (ch) => `-${ch.toLowerCase()}`)}`;
const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

// Every page the site can show, for names in lists and links.
const entries = new Map<string, Entry>();
const hubs = hubsOf(tools);
const notNames = notNamesOf(tools);
for (const tool of tools) entries.set(tool.id, { id: tool.id, name: tool.name, description: pageBlurb(tool), ...(tool.needs ? { needs: tool.needs } : {}), keywords: tool.keywords, kind: 'tool', ...(hubs.has(tool.id) ? { hub: hubs.get(tool.id) } : {}), ...(notNames.has(tool.id) ? { notNames: notNames.get(tool.id) } : {}) });
for (const app of apps) entries.set(app.id, { id: app.id, name: app.name, description: app.description, keywords: app.keywords ?? [], kind: 'app' });
for (const alias of aliases) {
  if (entries.has(alias.target)) entries.set(alias.id, { id: alias.id, name: alias.name, description: alias.blurb, keywords: alias.keywords ?? [], kind: 'alias', target: alias.target });
}
const lookup = (id: string) => entries.get(id);

// The taxonomy must place every tool and app exactly once (test/taxonomy.test.ts checks it too).
const listed = listedIds();
for (const id of [...tools.map((tool) => tool.id), ...apps.map((app) => app.id)]) {
  if (listed.filter((other) => other === id).length !== 1) throw new Error(`prerender: ${id} is not in exactly one group of src/taxonomy.ts`);
}

interface Page {
  path: string;
  title: string;
  /** The page's plain name, where it differs from the title (a tool page's title says more than its name). */
  name?: string;
  description: string;
  /** What the short description ends by saying, when there is room (see snippet): tool pages only. */
  tagline?: Tagline;
  body: string;
  /**
   * What the page is, for the script that takes it over (web/src/built-page.ts): a tool's, app's or section's page
   * says so, and the script then needs no list of the site's pages to draw it.
   */
  said?: Said;
  /** The breadcrumb after "Home". */
  trail?: [string, string?][];
  index?: boolean;
  app?: boolean;
  /** Structured data other than the breadcrumb and the WebApplication of a tool or app page: whole nodes, each with its own url. */
  ld?: object[];
  /** The address search engines should treat as the original, when this page repeats another. */
  canonical?: string;
  /** Which sitemap lists the page (sitemap-<kind>s.xml); pages left out of search results are in none. */
  kind?: PageKind;
  /** False for the one page served at any address the site does not have: it then names no canonical address and no og:url. */
  address?: boolean;
}

const PAGE_KINDS = ['tool', 'app', 'alias', 'page'] as const;
type PageKind = (typeof PAGE_KINDS)[number];

/** Every page shares one preview picture: the logo. */
const image = `${SITE}/preview.png`;

// Structured data. The site and its publisher are described in full on the home page; every other page names
// them by the same @id, so a reader of any one page can tell what the tool belongs to.
const HOME = `${SITE}/`;
const WEBSITE_ID = `${SITE}/#website`;
const ORGANIZATION_ID = `${SITE}/#organization`;
const partOfSite = { '@type': 'WebSite', '@id': WEBSITE_ID, name: 'Gruntkit', url: HOME };
const publishedBy = { '@type': 'Organization', '@id': ORGANIZATION_ID, name: 'Gruntkit', url: HOME };
const ldScript = (data: object) => `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;

const sidebar = sidebarHtml();
// Each page's fingerprint, by path: what the page itself says (see page()), for scripts/page-dates.ts.
const fingerprints = new Map<string, string>();
// The figures scripts/build-catalog.ts wrote (the version, the counts, the FFmpeg the site serves): the browser draws
// its pages from the same file, so a page built here and the live one say the same.
const facts = JSON.parse(readFileSync(new URL('../web/src/generated/agents-facts.json', import.meta.url), 'utf8')) as AgentsFacts;

/** The script tag Vite wrote for the script every page starts with: a page's preload lines go after it. */
const ENTRY_TAG = /<script type="module" crossorigin src="[^"]*"><\/script>/;
const entryTag = template.match(ENTRY_TAG)?.[0];
if (!entryTag) throw new Error(`prerender: the built index.html has no ${ENTRY_TAG}`);
/**
 * The lines that name the files a page's script will ask for, by what the page is: a tool's page its frame and the
 * tool's file, an app's page its frame and the app's file. Pages of the same file share one answer. A section and
 * every other page need the first script alone.
 */
const preloadLines = new Map<string, string[]>();
function preloadsFor(said: Said | undefined): string[] {
  if (!said || 'section' in said) return [];
  const sources = 'tool' in said ? [...TOOL_FRAME, toolFile(said.group)] : [...APP_FRAME, appFile(said.file)];
  const key = sources.join(' ');
  if (!preloadLines.has(key)) preloadLines.set(key, preloadTags(preloadsOf(manifest, sources)));
  return preloadLines.get(key)!;
}

function page({ path, title, name = unbranded(title), description, tagline, body, said, trail = [], index = true, app, ld, canonical, address = true }: Page): string {
  const url = `${SITE}/${path}`;
  // A page that repeats another (an alias with its target's name) describes the original in its structured data.
  const subject = canonical ?? url;
  const short = snippet(description, tagline);
  const crumbs = trail.length && index ? {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: [['Home', '/'] as [string, string?], ...trail].map(([label, href], i, all) => ({
      '@type': 'ListItem', position: i + 1, name: label, item: i === all.length - 1 ? subject : `${SITE}${href}`,
    })),
  } : undefined;
  const head = [
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="Gruntkit">`,
    `<meta property="og:locale" content="en_GB">`,
    // The title without the site's name, which og:site_name gives. (The structured data below keeps the plain name.)
    `<meta property="og:title" content="${esc(path ? unbranded(title) : title)}">`,
    `<meta property="og:description" content="${esc(short)}">`,
    address ? `<meta property="og:url" content="${esc(canonical ?? url)}">` : '',
    ...(index ? [
      `<meta property="og:image" content="${image}">`,
      `<meta property="og:image:type" content="image/png">`,
      `<meta property="og:image:width" content="1200">`,
      `<meta property="og:image:height" content="630">`,
      `<meta property="og:image:alt" content="The Gruntkit logo">`,
      `<meta name="twitter:card" content="summary_large_image">`,
      `<meta name="twitter:image" content="${image}">`,
    ] : [`<meta name="twitter:card" content="summary">`]),
    `<meta name="robots" content="${index ? 'index, follow, max-image-preview:large, max-snippet:-1' : 'noindex'}">`,
    crumbs ? ldScript(crumbs) : '',
    app === undefined ? '' : ldScript({
      '@context': 'https://schema.org', '@type': 'WebApplication', name, description, url: subject,
      applicationCategory: 'UtilitiesApplication', operatingSystem: 'Any', isAccessibleForFree: true,
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      isPartOf: partOfSite, publisher: publishedBy,
    }),
    ld?.length ? ldScript(ld.length === 1 ? { '@context': 'https://schema.org', ...ld[0] } : { '@context': 'https://schema.org', '@graph': ld }) : '',
  ].filter(Boolean).join('\n  ');
  const swaps: [RegExp, string][] = [
    [/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`],
    [/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(short)}">`],
    [/<link rel="canonical" href="[^"]*">/, `${address ? `<link rel="canonical" href="${esc(canonical ?? url)}">\n  ` : ''}${head}`],
    [/<nav class="side-nav" id="side-nav" aria-label="Main"><\/nav>/, `<nav class="side-nav" id="side-nav" aria-label="Main">${sidebar}</nav>`],
    [/<nav class="crumb" id="crumb" aria-label="Breadcrumb"><\/nav>/, `<nav class="crumb" id="crumb" aria-label="Breadcrumb">${crumbHtml(trail)}</nav>`],
    [/<span class="search-label">Search tools<\/span>/, `<span class="search-label">Search ${totalCount()} tools</span>`],
    [/<main id="main" tabindex="-1"><\/main>/, `<main id="main" tabindex="-1"><div class="prerendered"${said ? ` data-page="${esc(saidAttribute(said))}"` : ''}>${body}</div></main>`],
    [ENTRY_TAG, [entryTag, ...preloadsFor(said)].join('\n  ')],
  ];
  // The page's own parts, and none of the shell every page shares (the sidebar, the scripts' file names): a build
  // that changes nothing the page says leaves its fingerprint, and so its date in the sitemap, as they were. What
  // the page tells its own script (`said`) and the files it names for it are no part of what it says to a reader,
  // and are left out too.
  fingerprints.set(path, fingerprint([title, short, address ? canonical ?? url : '', head, crumbHtml(trail), body]));
  let html = template;
  for (const [pattern, replacement] of swaps) {
    if (!pattern.test(html)) throw new Error(`prerender: the built index.html has no ${pattern}`);
    html = html.replace(pattern, () => replacement);
  }
  return html;
}

// ----- worked examples -----
//
// Every example a page shows is run here, by the tool itself, with the clock, the dice and the network held still
// (scripts/page-examples.ts), so the same source builds the same page every time. What a page shows of a run: the
// tool's text (a long one cut to its first lines, saying how much is left out), and, of each file that went in or
// came out, its name, what it is, its size and what is cheap and true to say of it. Nothing is written by hand.
//
// Not shown: an example that reaches the network, one whose answer depends on the date, one with a private key in
// it or a secret made by chance (a password a page prints is everyone's), one the build has no runtime for, and
// one whose result is not text a person can read (the source of a picture, bytes that are not characters).
//
// A page named for a format (/webp-to-jpg) shows a file of that format going in: the build keeps a sample of each
// such format and puts it in place of the example's own (scripts/page-samples.ts, and forFormat below).
//
// A build that changes nothing a run depends on reads the runs of the build before it (scripts/page-cache.ts).
const platform = await pagePlatform();
/**
 * GRUNTKIT_CHECK_EXAMPLES=1: every example that calls a program or a worker thread (FFmpeg, pandoc), where the
 * clock and the dice cannot be counted, is run twice, and the build stops if the two differ in what a page shows.
 * It about doubles the time the examples take, so it is asked for, not done on every build.
 */
const CHECKED = process.env.GRUNTKIT_CHECK_EXAMPLES === '1';
/**
 * The runs of an earlier build, when nothing they depend on has changed since (scripts/page-cache.ts says what
 * that is, and why a result kept there cannot be a stale one). Not used by a build that checks its examples, and
 * off with GRUNTKIT_EXAMPLE_CACHE=0.
 */
const cached = !CHECKED && process.env.GRUNTKIT_EXAMPLE_CACHE !== '0';
const state = cached ? fingerprintOf() : undefined;
const cache = state ? openCache(state.key) : noCache();
/** A run that failed, or lacked a program or a model, may do better on the next build: it is not kept. */
const settled = (done: Outcome): boolean => done.skip !== 'failed' && done.skip !== 'needs a runtime the build does not have';
/** So may a sample that could not be made, and an example of a refusal that did not end in one: "no answer" is not kept either. */
const answered = (value: unknown): boolean => value !== null;

/** Tools outside the security section whose random result is a secret all the same (a PKCE verifier). */
const SECRETS_BY_CHANCE = new Set(['pkce-generator']);
/** Tools in the security section whose random result is no secret: a UUID names a thing and grants nothing. Shown as one possible result. */
const NOT_SECRET = new Set(['uuid-generate']);

/** An example a page can show, or why it cannot. */
type Resolved = { ran: Ran; why?: undefined } | { why: string; detail?: string; ran?: undefined };
const resolved = new Map<string, Resolved>();
/** How many runs were made, and how long they took, for the build's last line. */
const tally = { runs: 0, made: 0, ms: 0 };
const took = new Map<string, number>();

/**
 * Runs one example of a tool for the pages (once, whichever pages ask), and says whether a page can show it.
 * `data`: the run keeps the tool's result as data too (the rows of a converter's table are read from it).
 */
async function resolve(tool: Tool, args: Record<string, unknown>, data = false): Promise<Resolved> {
  const key = `${tool.id} ${JSON.stringify(args)}${data ? ' with its data' : ''}`;
  const known = resolved.get(key);
  if (known) return known;
  const decide = async (): Promise<Resolved> => {
    if (Object.entries(args).some(([name, value]) => tool.params[name]?.online && value)) return { why: 'reaches the network' };
    // A private key printed on a public page is everyone's key: such examples are not shown.
    if (/PRIVATE KEY/.test(JSON.stringify(args))) return { why: 'holds a private key' };
    const started = performance.now();
    let made = false;
    const done = await cache.get('run', key, () => { made = true; return runForPage(tool, args, platform, { twice: CHECKED, data }); }, settled);
    if (CHECKED && done.skip === 'not the same on every run') throw new Error(`prerender: ${key.slice(0, 300)} is not the same on every run (${done.detail}), so a page built with it would differ from build to build`);
    tally.runs += 1;
    if (made) {
      tally.made += 1;
      tally.ms += performance.now() - started;
      took.set(key, Math.round(performance.now() - started));
    }
    if (done.skip) return { why: done.skip, detail: done.detail };
    const { ran } = done;
    if (/PRIVATE KEY/.test(ran.text)) return { why: 'holds a private key' };
    // What a generator of passwords, keys and tokens makes is a secret; one shown here would be public, and a
    // visitor might still use it.
    if (ran.chance && (tool.category === 'security' || SECRETS_BY_CHANCE.has(tool.id)) && !NOT_SECRET.has(tool.id)) return { why: 'makes a secret by chance, which a page must not print' };
    if (ran.text.includes('\uFFFD')) return { why: 'its result is not readable text' };
    // The source of a picture is shown whole or not at all: its first lines are neither the picture nor its source.
    if (ran.text.startsWith('<svg') && ran.text.length > WHOLE_RESULT) return { why: 'its result is the source of a picture, too long to show whole' };
    if (!ran.text && ran.outputs.length === 0) return { why: 'it prints nothing' };
    return { ran };
  };
  const out = await decide();
  resolved.set(key, out);
  return out;
}

/**
 * True when an example does what the preset page promises: each preset option set, or defaulted, the same way.
 * A page that opens on the current time or date ("now": /pst-to-est, "today": /30-days-from-today) is the one
 * exception: no worked example can show the current time, so an example at a stated time does that page's job.
 */
function fitsPreset(tool: Tool, preset: Record<string, unknown>, args: Record<string, unknown>): boolean {
  const current = (key: string) => (preset[key] === 'now' || preset[key] === 'today') && typeof args[key] === 'string' && args[key] !== 'now' && args[key] !== 'today';
  // An example that leaves a preset option out ran with the tool's default, so the default is what it shows.
  return Object.keys(preset).every((key) => current(key) || (key in args ? args[key] : tool.params[key]?.default) === preset[key]);
}

/**
 * The words that name a file format, from the site's own data: every ending and media type a file field accepts,
 * and every word a page's name ends on after "-to-" (/image-to-avif), less the words for a whole kind of file
 * (image, video). "screenshot" and "landscape" are in neither, so /screenshot-to-pdf is not held to a format.
 */
const FORMATS = new Set<string>();
for (const tool of tools) {
  for (const param of Object.values(tool.params)) {
    for (const item of param.accept ?? []) {
      if (item.startsWith('.')) FORMATS.add(format(item.slice(1).toLowerCase()));
      else if (!item.endsWith('/*')) FORMATS.add(format(item.slice(item.indexOf('/') + 1).replace(/^(x-|vnd\.)/, '').replace(/\+.*$/, '').toLowerCase()));
    }
  }
}
for (const id of [...tools.map((tool) => tool.id), ...aliases.map((alias) => alias.id)]) {
  const made = /-to-([a-z0-9]+)$/.exec(id)?.[1];
  if (made && !(made.replace(/s$/, '') in KINDS_OF_FILE)) FORMATS.add(format(made));
}
/**
 * Pages whose name or blurb says what they take in without "-to-": an MP3 cutter cuts an MP3, and a page for any
 * video or audio into one format, which shares its tool with the pages for one format into it (/video-to-mp3 with
 * /mp4-to-mp3), shows a format none of those is for. /ppt-to-pdf is here for its tool, which reads the
 * .pptx a PowerPoint of today saves and says so on the page: no file of the older .ppt format is shown, for
 * nothing here opens one.
 */
const TAKES: Record<string, string> = { 'mp3-cutter': 'mp3', 'ppt-to-pdf': 'pptx', 'mp3-converter': 'aiff', 'video-to-mp3': 'mov', 'video-to-mov': 'mkv' };
/** The format a page under another name says it takes in ("webp" for /webp-to-jpg), or undefined when its name says none. */
function sourceFormat(pageId: string, toolId: string): string | undefined {
  const from = pageId === toolId ? undefined : TAKES[pageId] ?? /^([a-z0-9]+)-to-/.exec(pageId)?.[1];
  return from && FORMATS.has(format(from)) ? format(from) : undefined;
}

/**
 * An example's arguments as a page named for a format shows them: /webp-to-jpg must not show a PNG turned into a
 * JPG, though the tool behind it would do that too. Arguments whose sample is that format, by its bytes, are kept
 * as they are; otherwise the build's own sample of the format (scripts/page-samples.ts) is put in place of the
 * example's, in the first file field the example fills, and `swapped` says so. Undefined when there is no sample
 * that is the format: the page then shows no example of this.
 */
async function forFormat(tool: Tool, args: Record<string, unknown>, from: string): Promise<{ args: Record<string, unknown>; swapped: boolean } | undefined> {
  // Asked before the tool is run: a sample of the wrong kind costs no run. A sample that cannot be made is let
  // through, and resolve() says why.
  const is = (given: Record<string, unknown>) => cache.get('is', `${from} ${JSON.stringify(given)}`, async () => (await samplesAre(given, from, platform)) ?? null, answered);
  if (await is(args) !== false) return { args, swapped: false };
  const sample = sampleOf(from);
  const field = Object.keys(tool.params).find((key) => tool.params[key]!.type === 'file' && key in args);
  if (!sample || !field) return undefined;
  const other = { ...args, [field]: Array.isArray(args[field]) ? [sample] : sample };
  return await is(other) === true ? { args: other, swapped: true } : undefined;
}

/** An example as a page shows it. */
interface Shown {
  title?: string;
  /** The call an agent or a person at a terminal makes. */
  command: string;
  /** What it prints: the tool's text, cut if long. */
  output: string;
  /** The same in plain terms, for the block under the form. */
  worked: Worked;
  ran: Ran;
  /** What the tool was run with. */
  args: Record<string, unknown>;
}

/** The longest command a page shows; LONG_COMMAND for a page that would otherwise have no example at all. */
const COMMAND = 600;
const LONG_COMMAND = 1500;
/** The longest result shown whole for an example that asks for it (Example.wholeOnPage): a size chart on the page named for it. */
const WHOLE_ON_PAGE = 4000;

function shownAs(tool: Tool, command: string, title: string | undefined, args: Record<string, unknown>, ran: Ran, longest = COMMAND, whole = false): Shown | undefined {
  const parts = ['npx -y gruntkit', command];
  const input: Worked['input'] = [];
  for (const [key, value] of Object.entries(args)) {
    const param = tool.params[key];
    const label = param ? paramName(key, param) : key;
    const files = ran.inputs[key];
    if (files) {
      for (const file of files) { parts.push(flag(key), quote(file.name)); input.push([label, fileNoteText(file)]); }
    } else {
      if (typeof value === 'boolean') parts.push(value ? flag(key) : `--no-${flag(key).slice(2)}`);
      else parts.push(flag(key), quote(typeof value === 'string' ? value : JSON.stringify(value)));
      input.push([label, exampleValue(value, param)]);
    }
  }
  const line = parts.join(' ');
  if (line.length > longest) return undefined;
  // A result that follows the dice says so beside it, wherever the page shows it (chance, drawn by chanceNoteHtml):
  // the output is what the command printed and no more. Its title says what the tool's test checks ("random:
  // checks shape only"), which is nothing a visitor needs.
  const output = excerpt(ran.text, whole ? WHOLE_ON_PAGE : WHOLE_RESULT);
  // Counted as a browser will read the command back out of the page (see carriedExample).
  const lines = line.replace(/\r\n?/g, '\n').split('\n').length;
  // So does a title that says what the test checks of any other result ("seeded: checks shape only").
  const caption = title && !ran.chance && !TEST_NOTE.test(title) ? title : undefined;
  return {
    ...(caption ? { title: caption } : {}), command: line, output, ran, args,
    worked: { ...(caption ? { title: caption } : {}), input, ...(ran.outputs.length ? { files: ran.outputs.map(fileNoteText) } : {}), ...(lines > 1 ? { commandLines: lines } : {}), ...(ran.chance ? { chance: true } : {}) },
  };
}
/** A title that is a note on the test, not on the example: "random salt and nonce: checks the size only". */
const TEST_NOTE = /: checks /;

/** The most examples one page shows: the first under the form, the others under "More examples". */
const EXAMPLES_A_PAGE = 3;
/**
 * What makes an example costly to run: FFmpeg, the heavy libraries (speech, stems, 3D, fonts) and Python. Such a run
 * takes from a tenth of a second to several seconds, where the others take a few thousandths, and three on each
 * of their pages put a quarter of a minute on every build. Their pages show one example.
 */
const COSTLY = /^(media|heavy|fontTools)\b/;

interface PageExamples { shown: Shown[]; /** Why there is none, when there is none. */ why?: string }
const pageExamples = new Map<string, PageExamples>();

type Listed = NonNullable<(typeof examples)[string]>[number];
/**
 * Pages whose first example would be another page's: the title of the example each leads with instead. /mp4-converter
 * and /gif-to-mp4 set the same option, and the tool's first example into MP4 is a GIF, which is /gif-to-mp4's to show.
 */
const LEADS_WITH: Record<string, string> = { 'mp4-converter': 'an MP4 made again at quality 30: smaller, a little softer' };
/** A tool's examples that do a preset's job, the ones that set the most of its options first, then in the order their author wrote them. */
function fittingFor(tool: Tool, preset: Record<string, unknown>, pageId?: string): Listed[] {
  const keys = Object.keys(preset);
  const matched = (args: Record<string, unknown>) => keys.filter((key) => args[key] === preset[key]).length;
  const lead = pageId && LEADS_WITH[pageId];
  const fitting = (examples[tool.id] ?? [])
    .filter((example) => example.expect.error === undefined && fitsPreset(tool, preset, example.args as Record<string, unknown>))
    .map((example, index) => ({ example, index }))
    .sort((a, b) => matched(b.example.args as Record<string, unknown>) - matched(a.example.args as Record<string, unknown>) || a.index - b.index)
    .map(({ example }) => example);
  if (!lead) return fitting;
  const first = fitting.find((example) => example.title === lead);
  if (!first) throw new Error(`prerender: /${pageId} leads with "${lead}", which is no example of ${tool.id} that does its job`);
  return [first, ...fitting.filter((example) => example !== first)];
}
/**
 * The example each preset page leads with, by the page's id: the first that does its job. Another page of the
 * same tool, the tool's own among them, leaves such an example to that page where it has others to show after
 * its first: a preset page then shows a run no other page of its tool does. A page's first example is never
 * moved, and no page shows fewer examples for it.
 */
const leads = new Map<string, Listed>();
for (const alias of aliases) {
  const tool = alias.app || !alias.preset ? undefined : tools.find((each) => each.id === alias.target);
  const lead = tool && fittingFor(tool, alias.preset as Record<string, unknown>, alias.id)[0];
  if (lead) leads.set(alias.id, lead);
}
/** The examples of a tool that some other page than `pageId` leads with. */
function ledElsewhere(tool: Tool, pageId: string): Set<Listed> {
  return new Set(aliases.filter((alias) => alias.target === tool.id && alias.id !== pageId && leads.has(alias.id)).map((alias) => leads.get(alias.id)!));
}

/**
 * The examples of one page, in the order their author wrote them. On a preset page (lbs-to-kg) an example doing
 * another job (kg to lb) is left out, and the ones that set the most preset options come first; with none left,
 * or one, the tool's first examples are run with the preset laid over them and shown if they work (not with `overlay`
 * off: a page that opens an app shows only the examples written for its part of it).
 */
async function examplesFor(pageId: string, tool: Tool, command: string, preset: Record<string, unknown>, overlay = true): Promise<PageExamples> {
  const list = (examples[tool.id] ?? []).filter((example) => example.expect.error === undefined);
  if (list.length === 0) return { shown: [], why: 'the tool has no worked example' };
  const keys = Object.keys(preset);
  const inOrder = fittingFor(tool, preset, pageId);
  // After its first, a page shows the examples no other page of the tool leads with, and those only when it has no others.
  const taken = ledElsewhere(tool, pageId);
  const fitting = [...inOrder.slice(0, 1), ...inOrder.slice(1).filter((example) => !taken.has(example)), ...inOrder.slice(1).filter((example) => taken.has(example))];
  const shown: Shown[] = [];
  const whys: string[] = [];
  const from = sourceFormat(pageId, tool.id);
  // Two of a tool's examples that differ only in their sample are one example once the page's own sample is in both.
  const considered = new Set<string>();
  // `held`: options the run must be seen to keep. Where the tool's result names one of them with another value
  // (a width and height given beside a platform make the size "custom"), the run did another job and is not shown.
  // `overlaid`: the page's options laid over an example written for another job. A file that comes back as it went
  // in (a clip already under the size a page is for) shows the option doing nothing, and is not shown.
  const consider = async ({ title, args, wholeOnPage }: { title?: string; args: object; wholeOnPage?: boolean }, longest = COMMAND, held?: Record<string, unknown>, overlaid = false): Promise<Shown | undefined> => {
    let given = args as Record<string, unknown>;
    if (from && takesFixture(given)) {
      const fit = await forFormat(tool, given, from);
      if (!fit) { whys.push('its sample file is not the kind this page is for'); return undefined; }
      // The title was written for the example's own sample ("a PNG with transparency"), so it goes with it.
      if (fit.swapped) { given = fit.args; title = undefined; }
    }
    const key = `${longest} ${JSON.stringify(given)}`;
    if (considered.has(key)) return undefined;
    considered.add(key);
    const got = await resolve(tool, given, !!held || overlaid);
    if (!got.ran) { whys.push(got.why); return undefined; }
    const result = got.ran.data;
    if (overlaid && result && typeof result === 'object' && (result as Record<string, unknown>).unchanged === true) {
      whys.push('with this page\'s options its sample comes back unchanged');
      return undefined;
    }
    if (held && result && typeof result === 'object' && Object.entries(held).some(([key, value]) => key in result && (result as Record<string, unknown>)[key] !== value)) {
      whys.push('its other options overrule the one this page sets');
      return undefined;
    }
    const as = shownAs(tool, command, title, given, got.ran, longest, wholeOnPage);
    if (!as) whys.push(`its command is over ${longest.toLocaleString('en')} characters`);
    return as;
  };
  let next = 0;
  for (; next < fitting.length && shown.length < EXAMPLES_A_PAGE; next++) {
    const as = await consider(fitting[next]!);
    if (as) shown.push(as);
    // One example where each costs a run of FFmpeg, a heavy library or Python: see COSTLY.
    if (as?.ran.uses.via?.some((what) => COSTLY.test(what))) { next += 1; break; }
  }
  // The example under the form is an answer, where the tool has one to give: if the first is one result of many
  // (a random pick), the first of the tool's examples that is not goes before it.
  if (shown[0]?.ran.chance) {
    let sure = shown.find((each) => !each.ran.chance);
    for (; !sure && next < fitting.length; next++) {
      const as = await consider(fitting[next]!);
      if (as && !as.ran.chance) sure = as;
    }
    if (sure) shown.splice(0, shown.length, sure, ...shown.filter((each) => each !== sure).slice(0, EXAMPLES_A_PAGE - 1));
  }
  // With none short enough, the first whose command still fits a page is shown, alone.
  for (let i = 0; shown.length === 0 && i < fitting.length; i++) {
    const as = await consider(fitting[i]!, LONG_COMMAND);
    if (as) shown.push(as);
  }
  // A preset that says what a document is written in (from: latex, syntax: sass) can't be laid over samples
  // written in something else: the result would be the sample mangled, not an example. (Laid over a number, a
  // preset like from: cm is the page's own job, and so is a number base, which a tool reads or refuses.)
  const document = Object.values(tool.params).some((param) => param.type === 'text' || param.type === 'file');
  const namesFormat = (key: string) => /^(from|syntax|inputFormat|language)$/.test(key) && tool.params[key]?.type !== 'number';
  // The same is done for a page with one example of its own job, where a run costs little: the tool's page may
  // show that one too, and the tool's first examples with this page's options are runs no other page shows. Not
  // where the page has a table of its own to show (a converter's, or one its engine plans): it needs no second.
  const costly = shown.some((each) => each.ran.uses.via?.some((what) => COSTLY.test(what)));
  // A table that says what the tool is (TablePlan.general) is on its sibling pages too, so it is not one of the page's own.
  const plans = (await tool.engine.tables?.({ ...preset, ...tool.preset }, shown[0]?.args)) ?? [];
  const tabled = !!tool.engine.conversion?.({ ...preset, ...tool.preset }) || plans.some((plan) => !plan.general);
  if (overlay && shown.length < 2 && !(shown.length && (costly || tabled)) && keys.length > 0 && !(document && keys.some(namesFormat))) {
    const tried = new Set<string>();
    for (const example of list.slice(0, 4)) {
      if (shown.length >= 2) break;
      const args = { ...example.args, ...preset } as Record<string, unknown>;
      // An example the preset changes nothing in is the tool's own, shown on its page.
      if (shown.length && JSON.stringify(args) === JSON.stringify(example.args)) continue;
      if (tried.has(JSON.stringify(args))) continue;
      tried.add(JSON.stringify(args));
      // No title: the example's own says what it showed before the preset was laid over it.
      // A second example must be seen to keep the page's options; a page with no other example shows what the tool gives.
      const as = await consider({ args, wholeOnPage: example.wholeOnPage }, COMMAND, shown.length ? preset : undefined, true);
      if (as) shown.push(as);
    }
  }
  if (shown.length > 0) return { shown };
  if (fitting.length === 0 && whys.length === 0) return { shown, why: 'no example of the tool does this page\'s job' };
  // The reason most of its examples share.
  const counts = new Map<string, number>();
  for (const why of whys) counts.set(why, (counts.get(why) ?? 0) + 1);
  return { shown, why: [...counts].sort((a, b) => b[1] - a[1])[0]![0] };
}

/**
 * A limit a page quotes: the sentence the tool refuses with, and nothing else. The example that shows the refusal
 * has a title, and it is its author's note on what the test is for ("unknown format is an error"), so it is never
 * shown: the tool's sentence says what it will not do, and it is what a visitor will read in the form.
 */
type Limit = string;
const pageLimits = new Map<string, Limit[]>();
const LIMITS_A_PAGE = 4;

/**
 * The limits of a tool that works on files, from its own examples of what it refuses: each is run here, and the
 * page quotes what the tool then says, worded as its form words it (refusalText). Nothing is added to them.
 */
async function limitsFor(tool: Tool, preset: Record<string, unknown>): Promise<Limit[]> {
  const limits: Limit[] = [];
  if (!Object.values(tool.params).some((param) => param.type === 'file')) return limits;
  for (const example of examples[tool.id] ?? []) {
    if (limits.length === LIMITS_A_PAGE) break;
    const args = example.args as Record<string, unknown>;
    if (example.expect.error === undefined || !fitsPreset(tool, preset, args) || /PRIVATE KEY/.test(JSON.stringify(args))) continue;
    if (Object.entries(args).some(([name, value]) => tool.params[name]?.online && value)) continue;
    const key = `${tool.id} ${JSON.stringify(args)}`;
    if (!refusals.has(key)) {
      const refusal = await cache.get('refusal', key, async () => (await refusalForPage(tool, args, platform)) ?? null, answered);
      refusals.set(key, refusal ? refusalText(tool.id, refusal.message, tool.params, refusal.field) : undefined);
    }
    const says = refusals.get(key);
    if (!says || says.length > 300 || /PRIVATE KEY/.test(says) || limits.includes(says)) continue;
    limits.push(says);
  }
  return limits;
}
const refusals = new Map<string, string | undefined>();

// ----- conversions -----
//
// A converter whose engine has a table of units (Engine.conversion) says, for the conversion its page fixes, the
// rule (from that table) and a table of common values. Every figure is the tool's own answer: run here like the
// worked examples, pinned, with the page's preset, and read from the result's data. A run that fails or that
// follows the clock or the dice stops the build: a converter's page does not quietly lose its table.
const pageConversions = new Map<string, ConversionFacts>();

async function conversionFor(pageId: string, tool: Tool, preset: Record<string, unknown>): Promise<ConversionFacts | undefined> {
  const plan = tool.engine.conversion?.({ ...preset, ...tool.preset });
  if (!plan) return undefined;
  const answer = async (run: ConversionRun) => {
    const got = await resolve(tool, { ...preset, ...run.args }, true);
    if (!got.ran) throw new Error(`prerender: /${pageId} cannot show its conversion: ${tool.id} with ${JSON.stringify(run.args)} ${got.why}${got.detail ? ` (${got.detail})` : ''}`);
    if (got.ran.chance || got.ran.uses.network || got.ran.uses.unpinned) throw new Error(`prerender: /${pageId} would show a conversion that is not the same on every build: ${tool.id} with ${JSON.stringify(run.args)}`);
    return plan.read(got.ran.data);
  };
  const facts: ConversionFacts = { figures: plan.figures };
  if (plan.pair) {
    const { one, rows, ...relation } = plan.pair;
    const first = one && await answer(one);
    const table: [string, string, string?][] = [];
    for (const row of rows) {
      const { result, note } = await answer(row);
      table.push(note ? [row.value, result, note] : [row.value, result]);
    }
    facts.pair = { ...relation, ...(first ? { one: { result: first.result, exact: first.exact } } : {}), rows: table };
  }
  if (plan.units) {
    const rows: [string, string, string][] = [];
    for (const row of plan.units.rows) rows.push([row.unit.name, row.unit.symbol, (await answer(row)).result]);
    facts.units = { base: plan.units.base, rows };
  }
  if (plan.rules) facts.rules = plan.rules;
  if (plan.kinds) facts.kinds = kindRows(plan.kinds);
  return facts;
}

// ----- tables -----
//
// A tool whose engine plans tables (Engine.tables) shows, on a page that fixes enough of its options, the tool's
// answers for them: a currency pair at common amounts on the day its example's rates are for, a pair of time zones
// through a day on two stated dates, every symbol of a group. The runs are made here like a conversion's, and a
// run that fails or follows the clock, the dice or the network stops the build.
const pageTables = new Map<string, PageTable[]>();

async function tablesFor(pageId: string, tool: Tool, preset: Record<string, unknown>, example?: Record<string, unknown>): Promise<PageTable[]> {
  const plans = (await tool.engine.tables?.({ ...preset, ...tool.preset }, example)) ?? [];
  const tables: PageTable[] = [];
  for (const plan of plans) {
    const data: unknown[] = [];
    const texts: string[] = [];
    for (const args of plan.runs) {
      const got = await resolve(tool, tableRun(tool, args), true);
      if (!got.ran) throw new Error(`prerender: /${pageId} cannot show its table: ${tool.id} with ${JSON.stringify(args)} ${got.why}${got.detail ? ` (${got.detail})` : ''}`);
      if (got.ran.chance || got.ran.uses.network || got.ran.uses.unpinned) throw new Error(`prerender: /${pageId} would show a table that is not the same on every build: ${tool.id} with ${JSON.stringify(args)}`);
      data.push(got.ran.data);
      texts.push(got.ran.text);
    }
    tables.push(plan.read(data, texts));
  }
  return tables;
}

// Every tool page and every page under another name: its examples and its limits, before any page is written.
const toolPages: { pageId: string; tool: Tool; command: string; preset: Record<string, unknown> }[] = [
  ...tools.map((tool) => ({ pageId: tool.id, tool, command: tool.id, preset: {} })),
  ...aliases.flatMap((alias) => {
    const tool = alias.app ? undefined : tools.find((each) => each.id === alias.target);
    return tool ? [{ pageId: alias.id, tool, command: alias.preset ? tool.id : alias.id, preset: (alias.preset ?? {}) as Record<string, unknown> }] : [];
  }),
];
for (const { pageId, tool, command, preset } of toolPages) {
  pageExamples.set(pageId, await examplesFor(pageId, tool, command, preset));
  pageLimits.set(pageId, await limitsFor(tool, preset));
  const conversion = await conversionFor(pageId, tool, preset);
  if (conversion) pageConversions.set(pageId, conversion);
  const tables = await tablesFor(pageId, tool, preset, pageExamples.get(pageId)!.shown[0]?.args);
  if (tables.length) pageTables.set(pageId, tables);
}
// A page that opens a browser app on one part of what it holds, where a tool works from the same data (Alias.shows):
// that tool's tables and its examples for that part.
const shownBy = new Map<string, Tool>();
for (const alias of aliases) {
  if (!alias.shows) continue;
  const tool = tools.find((each) => each.id === alias.shows!.tool);
  if (!alias.app || !tool) throw new Error(`prerender: /${alias.id} says it shows ${alias.shows.tool}, ${tool ? 'but it does not open an app' : 'which is no tool'}`);
  const args = alias.shows.args as Record<string, unknown>;
  shownBy.set(alias.id, tool);
  pageExamples.set(alias.id, await examplesFor(alias.id, tool, tool.id, args, false));
  const tables = await tablesFor(alias.id, tool, args);
  if (tables.length) pageTables.set(alias.id, tables);
  if (!tables.length && !pageExamples.get(alias.id)!.shown.length) throw new Error(`prerender: /${alias.id} says it shows ${tool.id} with ${JSON.stringify(args)}, and the tool has no table and no example for that`);
}
cache.save();

const exampleFiles = (label: string, files: string[]) => (files.length ? `<p class="example-files">${label}: ${files.map(esc).join('; ')}</p>` : '');

/** One example under "More examples": its title, the call with what it printed, and the files that went in and came out. */
function exampleBlock(example: Shown): string {
  const out = outputHtml(example.output);
  return `<div class="example">${example.title ? `<p>${esc(capitalFirst(example.title))}.</p>` : ''}<pre class="cli${out.keep ? ' keep-lines' : ''}"><code>$ ${esc(example.command)}${example.output ? `\n${out.html}` : ''}</code></pre>${chanceNoteHtml(example.worked.chance)}`
    + exampleFiles('Input', Object.values(example.ran.inputs).flat().map(fileNoteText)) + exampleFiles('Result', example.ran.outputs.map(fileNoteText)) + '</div>';
}

function details(pageId: string, name: string, tool: Tool): { html: string; first?: string; example?: string; conversion?: string; tables?: string } {
  const preset: Record<string, unknown> = getAlias(pageId)?.preset ?? {};
  const shown = pageExamples.get(pageId)?.shown ?? [];
  // On a preset page the option's value there is the default a visitor gets.
  const params = Object.entries(tool.params).map(([key, param]) => [key, key in preset ? { ...param, default: preset[key] as typeof param.default } : param] as const);
  const first = shown[0];
  const firstText = first && `$ ${first.command}${first.output ? `\n${first.output}` : ''}`;
  const more = shown.slice(1).map(exampleBlock).join('');
  const fileFields = params.filter(([, param]) => param.type === 'file');
  const limits = pageLimits.get(pageId) ?? [];
  // The page script puts the first example back in the agent box and the example block it rebuilds, so it travels
  // with the section: the command and its output in data-first, the rest of the block in data-example.
  const example = first && JSON.stringify(first.worked);
  // A converter's rule and table travel the same way, in data-conversion (see conversionHtml).
  const facts = pageConversions.get(pageId);
  const conversion = facts && JSON.stringify(facts);
  // So do the tables of the tool's answers for the options the page fixes, in data-tables (see tablesHtml).
  const tables = pageTables.has(pageId) ? JSON.stringify(pageTables.get(pageId)) : undefined;
  const html = `<section class="details" id="details" data-path="${esc(pageId)}"${first ? ` data-first="${esc(firstText!)}" data-example="${esc(example!)}"` : ''}${conversion ? ` data-conversion="${esc(conversion)}"` : ''}${tables ? ` data-tables="${esc(tables)}"` : ''}>`
    // The first example is the one under the form and in the agent box above, so the list starts with the next one.
    + (more ? `<h2>${shown.length > 2 ? `More ${esc(name)} examples` : `Another ${esc(name)} example`}</h2>${more}` : '')
    // What a file field takes, from the same list its file picker offers.
    + (fileFields.length ? `<h2>${esc(name)} formats</h2><dl class="formats">${fileFields.map(([key, param]) => `<dt>${esc(fieldLabel(key, param))}</dt><dd>${param.multiple ? 'One or more files' : 'One file'}. Accepts: ${esc(acceptedText(param.accept))}.</dd>`).join('')}</dl>` : '')
    + limitsHtml(name, limits)
    + (params.length ? `<h2>${esc(name)} options</h2><dl class="options">${params.map(([key, param]) => `<dt>${esc(paramName(key, param))} <code>${esc(key)}</code></dt><dd>${esc(sentence(param.description))}${param.type === 'enum' ? ` <span class="opt-meta">One of: ${choicesHtml(param)}.</span>` : ''}${param.required ? ' <span class="opt-meta">Required.</span>' : param.default !== undefined && param.default !== '' ? ` <span class="opt-meta">Default: <code>${esc(String(param.default))}</code>.</span>` : ''}</dd>`).join('')}</dl>` : '')
    // Offline only where it is true: a tool that fetches nothing (usesNetwork), once its page and engine are kept,
    // which happens when it is used here (web/src/offline-sw.ts).
    + `<p class="note">Runs on your device: nothing you enter is uploaded.${usesNetwork(tool.engine) ? '' : ' Once you have used it here, it works offline too.'} Agents can call it over MCP as <code>${esc(tool.id)}</code>.</p></section>`;
  return { html, first: firstText, example, conversion, tables };
}

/**
 * The section of a page that opens a browser app on one part of what it holds (Alias.shows): the examples of the
 * tool that works from the same data, and, in data-tables, that tool's tables, which the page draws above it as a
 * tool page does (tablesHtml). The browser shows the section as it stands and draws the tables from it (renderApp).
 */
function appDetails(pageId: string, name: string): { html: string; tables?: string } {
  const tool = shownBy.get(pageId);
  if (!tool) return { html: '' };
  const shown = pageExamples.get(pageId)?.shown ?? [];
  const tables = pageTables.has(pageId) ? JSON.stringify(pageTables.get(pageId)) : undefined;
  const html = `<section class="details" id="details" data-path="${esc(pageId)}"${tables ? ` data-tables="${esc(tables)}"` : ''}>`
    + (shown.length ? `<h2>${esc(name)} ${shown.length > 1 ? 'examples' : 'example'}</h2>${shown.map(exampleBlock).join('')}` : '')
    + `<p class="note">${tables ? 'The table above is' : shown.length > 1 ? 'These are' : 'This is'} the answer of the <a href="/${esc(tool.id)}">${esc(tool.name)}</a> tool, which agents can call over MCP as <code>${esc(tool.id)}</code>.</p></section>`;
  return { html, tables };
}

/** Breadcrumb after "Home": the section, then the page. */
const trailFor = (targetId: string, name: string): [string, string?][] => {
  const section = placeOf(targetId)?.section;
  return section ? [[section.title, `/${section.slug}`], [name]] : [[name]];
};

// The parts of a page that name other pages (its intro, "Also called", Related, Presets) are drawn by pageParts:
// the browser lifts them out of this page as they stand, and draws them with the same function for a page reached
// from another (web/src/built-page.ts).
const head = (name: string, parts: PageParts, note = '') =>
  `<div class="tool-head"><div class="tool-intro"><h1 class="tool-title">${esc(name)}</h1>${parts.lede}${parts.alsoCalled}${note}</div></div>`;

/**
 * Where the form and result go once the script runs, so the page does not jump. Until then the Input side names the
 * fields the form will open with, under the labels it gives them (openingFields).
 */
function bench(pageId: string, name: string, tool: Tool): string {
  const fields = openingFields(tool.params, getAlias(pageId)?.preset ?? {});
  return `<section class="workbench" aria-label="${esc(name)} tool"><div class="pane pane-in"><div class="pane-head"><span class="eyebrow">Input</span></div><div class="pane-body">${fields.length ? `<ul class="field-names">${fields.map((field) => `<li>${esc(field.label)}</li>`).join('')}</ul>` : ''}</div></div><div class="pane pane-out"><div class="pane-head"><span class="eyebrow">Result</span></div><div class="pane-body"></div></div></section>`;
}

function toolPage(pageId: string, name: string, blurb: string, tool: Tool, note = ''): string {
  const shown = details(pageId, name, tool);
  const layout = { keep: keepsLines(tool, pageId), sans: !!tool.engine.display?.sans };
  const worked = carriedExample(shown.first, shown.example);
  const conversion = carriedConversion(shown.conversion);
  const tables = carriedTables(shown.tables);
  const parts = pageParts(pageId, blurb, tool.id, lookup);
  return head(name, parts, note) + bench(pageId, name, tool)
    // The first example in plain terms, drawn from what #details carries, as the browser draws it (tool-page.ts).
    + (worked ? exampleHtml(name, worked.example, worked.output, layout) : '')
    // The formula the tool works by, from its engine, and a converter's rule and table, from what #details carries.
    + formulaHtml(name, formulasFor(tool, getAlias(pageId)?.preset ?? {}))
    + (conversion ? conversionHtml(name, conversion) : '')
    // The tool's answers for the options the page fixes, as tables, from what #details carries.
    + tablesHtml(tables)
    + `<section class="tool-more"><div class="agent-box"><h2>Use it from an AI agent</h2><p>Same tool, same answer. Agents call it as <code class="tid">${esc(tool.id)}</code> over MCP or the command line.</p>${agentCliHtml(shown.first ?? `$ npx -y gruntkit describe ${getAlias(pageId)?.preset ? pageId : tool.id}`, layout)}${chanceNoteHtml(worked?.example.chance)}${toolNoticesHtml(tool, facts.ffmpeg)}</div>${parts.related}${parts.presets}</section>`
    + shown.html;
}

function appPage(pageId: string, name: string, blurb: string, app: ListedApp, note = ''): string {
  // The frame is empty until the app's code fills it; what the page says about the app comes after it, as in the browser.
  const parts = pageParts(pageId, blurb, app.id, lookup);
  const shown = appDetails(pageId, name);
  return head(name, parts, note) + `<div class="app-frame"><div class="app"></div></div>${appNotesHtml(app.id)}${appFactsHtml(app)}`
    + tablesHtml(carriedTables(shown.tables))
    + `<section class="tool-more">${parts.related}${parts.presets}</section>` + shown.html;
}

/** What the build made for a page that a reader can compare: each example's command and result, the conversion block and each table. */
const madeFor = (pageId: string, as = pageId): string[] => [
  // A page's commands call the tool by the page's own address ("gruntkit word-counter"), which is no difference.
  ...(pageExamples.get(pageId)?.shown ?? []).map((example) => JSON.stringify([example.command.replace(`gruntkit ${pageId} `, `gruntkit ${as} `), example.output])),
  ...(pageConversions.has(pageId) ? [JSON.stringify(pageConversions.get(pageId))] : []),
  ...(pageTables.get(pageId) ?? []).map((table) => JSON.stringify(table)),
];
/**
 * Whether a page under another name shows something its target's page does not: an example, a conversion block or a table
 * of its own (a WebP going into the JPG converter on /webp-to-jpg). A page with nothing of its own is a copy of its
 * target's under another name, and search engines are told so.
 */
function ownPage(pageId: string, targetId: string): boolean {
  const target = new Set(madeFor(targetId));
  return madeFor(pageId, targetId).some((made) => !target.has(made));
}

const pages = new Map<string, Page>();
const add = (entry: Page) => {
  if (pages.has(entry.path)) throw new Error(`prerender: two pages for /${entry.path}`);
  if (entry.path && existsSync(new URL(entry.path, dist))) throw new Error(`prerender: /${entry.path} clashes with a built file or folder`);
  pages.set(entry.path, entry);
};

/**
 * The title and short description of a tool, app or alias page, as main.ts sets them in the browser (views.ts has
 * the rules). Only a tool that works on the visitor's own files says "No Upload"; an app says nothing about what it
 * takes in, so its page makes no claim about files.
 */
const searchResult = (name: string, target: Tool | ListedApp): Pick<Page, 'title' | 'name' | 'tagline'> => {
  const localFiles = 'params' in target && worksOnLocalFiles(target.params);
  return { title: pageTitle(name, localFiles), name, tagline: localFiles ? 'local' : 'plain' };
};

// Which file of src/tools/ holds each tool's code: the page names it, so its script fetches that file and no list.
const groupOf = new Map(Object.entries(groups).flatMap(([group, list]) => list.map((tool) => [tool.id, group] as const)));
const toolSaid = (pageId: string, tool: Tool, alias?: Alias): Said => {
  const group = groupOf.get(tool.id);
  if (!group) throw new Error(`prerender: ${tool.id} is in no file of src/tools/ that src/tools.ts lists`);
  return { id: pageId, tool: tool.id, group, ...(alias ? { alias: carriedAlias(alias) } : {}) };
};

for (const tool of tools) {
  add({ path: tool.id, kind: 'tool', ...searchResult(tool.name, tool), description: pageBlurb(tool), app: false, trail: trailFor(tool.id, tool.name), body: toolPage(tool.id, tool.name, pageBlurb(tool), tool), said: toolSaid(tool.id, tool) });
}
for (const app of apps) {
  add({ path: app.id, kind: 'app', ...searchResult(app.name, app), description: app.description, app: true, trail: trailFor(app.id, app.name), body: appPage(app.id, app.name, app.description, app), said: { id: app.id, app: app.id, file: app.file } });
}
for (const alias of aliases) {
  const target = alias.app ? apps.find((app) => app.id === alias.target) : tools.find((tool) => tool.id === alias.target);
  if (!target) throw new Error(`prerender: alias ${alias.id} points at missing ${alias.target}`);
  const note = alias.app
    ? `<p class="note">This opens the <a href="/${esc(target.id)}">${esc(target.name)}</a>.</p>`
    : `<p class="note">This is the <a href="/${esc(target.id)}">${esc(target.id)}</a> tool${alias.preset ? ' with its options set for this job' : ''}.</p>`;
  // A page under another name and no preset is its target's page unless it shows something of its own: it then
  // names its target as canonical and is left out of the sitemap. Its address keeps working.
  // One with its target's very name is its target's page whatever it shows: two pages cannot share a title.
  // A preset page that is a copy of another (Alias.copyOf) names that page, in the same way.
  const same = !alias.preset && (alias.name === target.name || !ownPage(alias.id, target.id));
  if (alias.copyOf && (!entries.has(alias.copyOf) || getAlias(alias.copyOf)?.copyOf)) throw new Error(`prerender: /${alias.id} is a copy of ${alias.copyOf}, which is no page of its own`);
  const original = alias.copyOf ?? (same ? target.id : undefined);
  add({
    path: alias.id, kind: 'alias', ...searchResult(alias.name, target), description: alias.blurb, app: Boolean(alias.app), trail: trailFor(target.id, alias.name),
    ...(original ? { canonical: `${SITE}/${original}` } : {}),
    body: alias.app ? appPage(alias.id, alias.name, alias.blurb, target as ListedApp, note) : toolPage(alias.id, alias.name, alias.blurb, target as Tool, note),
    said: alias.app ? { id: alias.id, app: target.id, file: (target as ListedApp).file, alias: carriedAlias(alias) } : toolSaid(alias.id, target as Tool, alias),
  });
}

// One page per section, with its tools grouped by job.
for (const section of SECTIONS) {
  add({
    path: section.slug, kind: 'page', title: sectionTitle(section), description: sectionDescription(section),
    trail: [[section.title]], body: categoryHtml(section, lookup), said: { id: section.slug, section: section.slug },
    // The page is a collection, and its featured pair are its significant links. It carries no ItemList: a list
    // that gave the section's count and named two of its tools described a list it did not hold, which Google's
    // rules for list markup do not allow (every item on the page, or none), and written out in full the list was a
    // quarter of a large section's HTML. Every tool is a link in the page itself.
    ld: [{
      '@type': 'CollectionPage', name: section.heading, description: section.blurb, url: `${SITE}/${section.slug}`, isPartOf: partOfSite,
      significantLink: section.featured.map((item) => `${SITE}/${item.id}`),
    }],
  });
}

const homeDescription = template.match(/<meta name="description" content="([^"]*)">/)![1]!;
// The browser sets the same words when the home page is reached from another page (see HOME_DESCRIPTION).
if (homeDescription !== esc(HOME_DESCRIPTION)) throw new Error('prerender: the description in web/index.html and HOME_DESCRIPTION in web/src/views.ts differ');
const home: Page = {
  path: '', title: homeTitle(), description: homeDescription, body: homeHtml(lookup),
  ld: [
    // The npm package is the one other place Gruntkit is published under its own name.
    { ...publishedBy, logo: `${SITE}/icon-512.png`, sameAs: ['https://www.npmjs.com/package/gruntkit', 'https://github.com/jagjeetdhaliwal/gruntkit'] },
    { ...partOfSite, description: homeDescription, publisher: { '@id': ORGANIZATION_ID } },
  ],
};
writeFileSync(new URL('index.html', dist), page(home));
// For agents: the body is made by the function the browser uses, from the figures scripts/build-catalog.ts wrote
// (the version, the counts, the size of the MCP listing), so the page built here and the live one are the same.
const { agentsHtml } = await import('../web/src/agents-view.ts');
add({
  path: 'agents', kind: 'page', ...PAGE_META.agents, trail: [['For agents']],
  body: agentsHtml(facts),
});
// About, Changelog and Privacy: each body is made by the function the browser uses, from the same figures and the
// same reading of CHANGELOG.md, so the page built here and the live one are the same.
const { aboutHtml, AUTHOR } = await import('../web/src/about-view.ts');
const { privacyHtml } = await import('../web/src/privacy-view.ts');
const { changelogAtom, changelogHtml } = await import('../web/src/changelog-view.ts');
const changelog = JSON.parse(readFileSync(new URL('../web/src/generated/changelog.json', import.meta.url), 'utf8')) as import('../web/src/changelog-view.ts').Changelog;
add({
  path: 'about', kind: 'page', ...PAGE_META.about, trail: [['About']],
  body: aboutHtml(facts),
  ld: [{
    '@type': 'AboutPage', name: 'About Gruntkit', description: PAGE_META.about.description, url: `${SITE}/about`, isPartOf: partOfSite,
    about: { '@id': ORGANIZATION_ID }, mainEntity: { '@id': ORGANIZATION_ID },
  }, {
    // The software itself, as package.json describes it: the same program the website, the MCP server and the command line run.
    '@type': 'SoftwareApplication', name: 'Gruntkit', url: HOME, applicationCategory: 'DeveloperApplication', operatingSystem: 'Any',
    softwareVersion: facts.version, license: `https://opensource.org/licenses/${facts.licence}`, isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    author: { '@type': 'Person', name: AUTHOR }, publisher: publishedBy,
    sameAs: ['https://www.npmjs.com/package/gruntkit', 'https://github.com/jagjeetdhaliwal/gruntkit'],
  }],
});
add({
  path: 'changelog', kind: 'page', ...PAGE_META.changelog, trail: [['Changelog']],
  body: changelogHtml(changelog),
  ld: [{ '@type': 'WebPage', name: 'Changelog', description: PAGE_META.changelog.description, url: `${SITE}/changelog`, isPartOf: partOfSite }],
});
add({
  path: 'privacy', kind: 'page', ...PAGE_META.privacy, trail: [['Privacy']],
  body: privacyHtml(facts),
  ld: [{ '@type': 'WebPage', name: 'Privacy', description: PAGE_META.privacy.description, url: `${SITE}/privacy`, isPartOf: partOfSite, publisher: publishedBy }],
});
// The releases as an Atom feed, for a feed reader or a program that watches for a new version.
writeFileSync(new URL('changelog.xml', dist), changelogAtom(changelog, SITE));
// Your data: the body is made by the function the browser uses (web/src/your-data-view.ts); the browser then fills in
// the sizes and the buttons, which only it can.
add({
  path: 'your-data', kind: 'page', ...PAGE_META['your-data'], trail: [['Your data']],
  body: yourDataHtml(),
});
// Personal lists: they exist only in the visitor's browser, so they are not for search engines.
add({ path: 'recent', ...PAGE_META.recent, index: false, trail: [['Recent']], body: `<div class="prose">${pageHeadHtml(PERSONAL_PAGES.recent.title, PERSONAL_PAGES.recent.lede)}</div>` });
add({ path: 'favourites', ...PAGE_META.favourites, index: false, trail: [['Favourites']], body: `<div class="prose">${pageHeadHtml(PERSONAL_PAGES.favourites.title, PERSONAL_PAGES.favourites.lede)}</div>` });
add({ path: 'selftest', ...PAGE_META.selftest, index: false, trail: [['Self-test']], body: '<h1 class="tool-title">Self-test</h1>' });

for (const entry of pages.values()) writeFileSync(new URL(`${entry.path}.html`, dist), page(entry));
// The page for an address the site does not have, served with status 404 at whatever was asked for: it has no
// address of its own, so it names no canonical page and no og:url (`address: false`).
writeFileSync(new URL('404.html', dist), page({ path: '404', title: NOT_FOUND_TITLE, description: homeDescription, index: false, address: false, trail: [['Not found']], body: notFoundHtml() }));

// Every page carries a title and a search snippet of its own. The title fits what a search result shows (the
// rules in views.ts drop words before they would let one run over, so a longer title means a name over the limit),
// and the snippet is whole sentences: never cut off with "…", never over the limit.
const listedPages = [...pages.values()].filter((entry) => entry.index !== false && !entry.canonical);
const seen = new Map<string, string>();
for (const entry of listedPages) {
  const other = seen.get(entry.title);
  if (other) throw new Error(`prerender: /${entry.path} and /${other} share the title "${entry.title}"`);
  seen.set(entry.title, entry.path);
  if (entry.title.length > TITLE_LIMIT) throw new Error(`prerender: the title of /${entry.path} is over ${TITLE_LIMIT} characters: "${entry.title}"`);
}
// The home page's title is its own (homeTitle), but its description is held to the same rules.
for (const entry of [home, ...listedPages]) {
  const short = snippet(entry.description, entry.tagline);
  if (short.length > DESCRIPTION_LIMIT) throw new Error(`prerender: the description of /${entry.path} is over ${DESCRIPTION_LIMIT} characters: "${short}"`);
  if (short.endsWith('…')) throw new Error(`prerender: the description of /${entry.path} is cut off with "…": "${short}"`);
  if (!ENDS_A_SENTENCE.test(short)) throw new Error(`prerender: the description of /${entry.path} does not end a sentence: "${short}"`);
}

// Sitemaps. sitemap.xml is the whole list in one file, as it has always been: robots.txt names it, and it is what
// the search service reads (README, "AI search"). The same addresses are also written once each into a file per
// kind of page (sitemap-tools.xml, -apps, -aliases, -pages) with sitemap-index.xml listing those, so Search
// Console, given the index, reports indexing for each kind. They sit at the top of the site because a sitemap
// only counts for addresses under its own folder.
//
// <lastmod> is the day a page last said something different, never the day of the build (scripts/page-dates.ts):
// the live site's record of every page's fingerprint and date, saved by `npm run pages:snapshot`, is compared with
// this build's. A page that says what it said keeps its date, a new or changed one gets today's, and with no such
// record no page gets a date. The new record is written to pages.json and deployed with the site.
const indexed = ['', ...listedPages.map((entry) => entry.path)];
const live = existsSync(SNAPSHOT) ? readPagesFile(readFileSync(SNAPSHOT, 'utf8')) : undefined;
if (existsSync(SNAPSHOT) && !live) throw new Error(`prerender: ${SNAPSHOT.pathname} is not a record of the live site's pages: run npm run pages:snapshot again, or delete it`);
const record = datePages(new Map(indexed.map((path) => [path, fingerprints.get(path)!])), live, new Date().toISOString().slice(0, 10));
writeFileSync(new URL(PAGES_FILE, dist), `${JSON.stringify(record)}\n`);
const urlset = (paths: string[]) => sitemapXml(paths, record.pages);
const byKind = new Map<PageKind, string[]>(PAGE_KINDS.map((kind) => [kind, kind === 'page' ? [''] : []]));
for (const entry of listedPages) {
  if (!entry.kind) throw new Error(`prerender: /${entry.path} is in the sitemap but has no kind, so no sitemap of its kind lists it`);
  byKind.get(entry.kind)!.push(entry.path);
}
const split = [...byKind.values()].flat();
if (new Set(indexed).size !== indexed.length) throw new Error('prerender: sitemap.xml lists an address twice');
if (split.length !== indexed.length || new Set(split).size !== split.length || indexed.some((path) => !split.includes(path))) {
  throw new Error(`prerender: the sitemaps by kind (${split.length} addresses) do not hold exactly the ${indexed.length} addresses of sitemap.xml`);
}
const sitemapFile = (kind: PageKind) => `sitemap-${kind === 'alias' ? 'aliases' : `${kind}s`}.xml`;
writeFileSync(new URL('sitemap.xml', dist), urlset(indexed));
for (const [kind, paths] of byKind) {
  if (paths.length === 0) throw new Error(`prerender: no ${kind} pages for ${sitemapFile(kind)}`);
  writeFileSync(new URL(sitemapFile(kind), dist), urlset(paths));
}
writeFileSync(new URL('sitemap-index.xml', dist), sitemapIndexXml(PAGE_KINDS.map((kind) => ({ file: sitemapFile(kind), lastmod: newestDate(byKind.get(kind)!, record.pages) }))));
// One Sitemap line, and it stays sitemap.xml: the search service crawls every sitemap robots.txt lists, so the
// index beside it would have each page read twice. The Content-Signal line says search engines may index the
// pages and AI systems may quote and train on them; the search service's own crawler is turned away by
// search=no or ai-input=no, so those two stay yes.
writeFileSync(new URL('robots.txt', dist), `User-agent: *\nContent-Signal: search=yes, ai-input=yes, ai-train=yes\nAllow: /\nDisallow: /selftest\n\nSitemap: ${SITE}/sitemap.xml\n`);
// Vite's manifest has been read: it is the build's own note, and no part of the site.
rmSync(manifestFolder, { recursive: true });
// The service worker that keeps used pages for offline use, named after this build's files (scripts/build-sw.ts).
console.log(`prerender: service worker /sw.js for build ${await buildServiceWorker(dist)}`);
console.log(`prerender: ${pages.size + 1} pages (${tools.length} tools, ${apps.length} apps, ${aliases.length} aliases, ${SECTIONS.length} sections), sitemap with ${indexed.length} addresses (${[...byKind].map(([kind, paths]) => `${paths.length} in ${sitemapFile(kind)}`).join(', ')})`);
if (live) {
  const dated = Object.values(record.pages).filter((page) => page.lastmod).length;
  const moved = indexed.filter((path) => live.pages[path]?.hash !== record.pages[path]!.hash).length;
  console.log(`prerender: ${moved} of ${indexed.length} pages differ from the live site's record and are dated today; ${dated} pages carry a date in the sitemaps`);
} else console.log('prerender: no record of the live site (npm run pages:snapshot saves one), so the sitemaps carry no dates');

// Worked examples: how many tool pages show one, and why the others show none. GRUNTKIT_EXAMPLES_REPORT names a
// file to write the whole list to (each page, what it shows and what each shown run used).
{
  const none = new Map<string, number>();
  let withOne = 0;
  // Held here as well as by test/page-examples.test.ts: nothing a page shows reached the network or drew
  // randomness that was not from the fixed sequence, and a result drawn with random numbers says it is one of many.
  const pinned = (pageId: string) => {
    for (const { ran, worked } of pageExamples.get(pageId)!.shown) {
      if (ran.uses.network || ran.uses.unpinned) throw new Error(`prerender: /${pageId} shows an example that was not pinned: ${JSON.stringify(ran.uses)}`);
      if (ran.chance !== !!worked.chance) throw new Error(`prerender: /${pageId} shows a result that follows random numbers without saying so`);
    }
  };
  for (const pageId of shownBy.keys()) pinned(pageId);
  const report = toolPages.map(({ pageId, tool }) => {
    const { shown, why } = pageExamples.get(pageId)!;
    if (shown.length) withOne += 1; else none.set(why!, (none.get(why!) ?? 0) + 1);
    pinned(pageId);
    return { page: pageId, tool: tool.id, section: placeOf(tool.id)?.section.title, shown: shown.length, ...(why ? { why } : {}), uses: shown.map(({ ran }) => ({ ...ran.uses, chance: ran.chance })), files: shown.some(({ ran }) => Object.keys(ran.inputs).length + ran.outputs.length > 0), limits: pageLimits.get(pageId)!.length };
  });
  const withFormula = toolPages.filter(({ pageId, tool }) => formulasFor(tool, getAlias(pageId)?.preset ?? {}).length > 0).length;
  console.log(`prerender: ${withFormula} tool pages show a formula, ${pageConversions.size} a conversion rule or table, ${pageTables.size} pages a table of the tool's answers`);
  // How many of the runs were made by this build, and how many were read from an earlier one's (scripts/page-cache.ts).
  const from = state ? `${tally.made} made in ${(tally.ms / 1000).toFixed(1)} s, ${tally.runs - tally.made} read from .cache/page-examples/${state.key}.json` : `all made, in ${(tally.ms / 1000).toFixed(1)} s, with no cache`;
  console.log(`prerender: ${withOne} of ${toolPages.length} tool pages show a worked example (${tally.runs} runs: ${from}); ${toolPages.length - withOne} show none: ${[...none].sort((a, b) => b[1] - a[1]).map(([why, count]) => `${count} ${why}`).join('; ')}`);
  if (process.env.GRUNTKIT_EXAMPLES_REPORT) {
    const left = [...resolved].flatMap(([key, got]) => (got.ran ? [] : [{ example: key.slice(0, 300), why: got.why, detail: got.detail?.slice(0, 300) }]));
    writeFileSync(process.env.GRUNTKIT_EXAMPLES_REPORT, JSON.stringify({ pages: report, left, runs: [...took].sort((a, b) => b[1] - a[1]).map(([key, ms]) => ({ ms, example: key.slice(0, 160), why: resolved.get(key)?.why, uses: resolved.get(key)?.ran?.uses })) }, null, 1));
  }
}

/** Ends a description with a full stop, so the notes after it read as separate sentences. */
function sentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?:]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}
