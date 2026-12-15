// Runs after `vite build web`. Writes one HTML page per tool, browser app, alias and
// section (web/dist/<id>.html, served at /<id>), so each has its own address, title,
// description and readable content before any script runs, inside the same frame
// (sidebar, top bar) the live site draws. Also writes the sitemaps, robots.txt and 404.html.
//
// The heading and intro of a page sit in a <div>, never a <header>: the host's markdown version of a page
// (asked for with Accept: text/markdown) leaves out everything inside <header>. The site's top bar stays one.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'vite';
import { aliases, getAlias } from '../src/aliases.ts';
import { examples } from '../src/examples/index.ts';
import { runTool, type Args, type Tool } from '../src/registry.ts';
import type { Example } from '../src/examples/types.ts';
import { SECTIONS, listedIds, placeOf } from '../src/taxonomy.ts';
import { hubsOf, relatedTools, sectionLink } from '../web/src/related.ts';
import { alsoCalledHtml, presetsHtml } from '../web/src/views.ts';
import { tools } from '../src/tools.ts';
import type { WebApp } from '../web/src/apps/types.ts';
import { categoryHtml, crumbHtml, esc, homeHtml, ledeHtml, outputHtml, homeTitle, pageTitle, sectionDescription, sectionTitle, snippet, unbranded, worksOnLocalFiles, DESCRIPTION_LIMIT, ENDS_A_SENTENCE, HOME_DESCRIPTION, LEAVES, TITLE_LIMIT, sectionCount, sidebarHtml, totalCount, type Entry, type Tagline } from '../web/src/views.ts';

const SITE = 'https://gruntkit.com';
/** A capital first letter, unless upper-casing would change the letter itself: ß becomes SS, so "ß becomes SS" stays. */
const capitalFirst = (text: string): string => {
  // A word written with a capital inside (iPhone, eBay, macOS) keeps its own spelling.
  if (/^\p{Ll}+\p{Lu}/u.test(text)) return text;
  const up = text.charAt(0).toUpperCase();
  return (up.length === 1 ? up : text.charAt(0)) + text.slice(1);
};

// GRUNTKIT_DIST names another build folder under web/ (a build made beside the one being served, then swapped in).
const dist = new URL(`../web/${process.env.GRUNTKIT_DIST ?? 'dist'}/`, import.meta.url);
const template = readFileSync(new URL('index.html', dist), 'utf8');

// The browser apps are only importable through Vite (they use browser-only modules).
const server = await createServer({ root: 'web', logLevel: 'error', server: { middlewareMode: true }, appType: 'custom' });
let apps: WebApp[];
try {
  apps = ((await server.ssrLoadModule('/src/apps/index.ts')) as { apps: WebApp[] }).apps;
} finally {
  await server.close();
}

const flag = (key: string) => `--${key.replace(/(?<=.)[A-Z]/g, (ch) => `-${ch.toLowerCase()}`)}`;
const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

// Every page the site can show, for names in lists and links.
const entries = new Map<string, Entry>();
const hubs = hubsOf(tools);
for (const tool of tools) entries.set(tool.id, { id: tool.id, name: tool.name, description: tool.description, category: tool.category, keywords: tool.keywords, kind: 'tool', ...(hubs.has(tool.id) ? { hub: hubs.get(tool.id) } : {}) });
for (const app of apps) entries.set(app.id, { id: app.id, name: app.name, description: app.description, category: app.category, keywords: app.keywords ?? [], kind: 'app' });
for (const alias of aliases) {
  const target = entries.get(alias.target);
  if (target) entries.set(alias.id, { id: alias.id, name: alias.name, description: alias.blurb, category: target.category, keywords: alias.keywords ?? [], kind: 'alias', target: alias.target });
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

function page({ path, title, name = unbranded(title), description, tagline, body, trail = [], index = true, app, ld, canonical }: Page): string {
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
    `<meta property="og:url" content="${esc(canonical ?? url)}">`,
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
    [/<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${esc(canonical ?? url)}">\n  ${head}`],
    [/<nav class="side-nav" id="side-nav" aria-label="Main"><\/nav>/, `<nav class="side-nav" id="side-nav" aria-label="Main">${sidebar}</nav>`],
    [/<nav class="crumb" id="crumb" aria-label="Breadcrumb"><\/nav>/, `<nav class="crumb" id="crumb" aria-label="Breadcrumb">${crumbHtml(trail)}</nav>`],
    [/<span class="search-label">Search tools<\/span>/, `<span class="search-label">Search ${totalCount()} tools</span>`],
    [/<main id="main" tabindex="-1"><\/main>/, `<main id="main" tabindex="-1"><div class="prerendered">${body}</div></main>`],
  ];
  let html = template;
  for (const [pattern, replacement] of swaps) {
    if (!pattern.test(html)) throw new Error(`prerender: the built index.html has no ${pattern}`);
    html = html.replace(pattern, () => replacement);
  }
  return html;
}

/** Worked examples that read well on a page: plain arguments and a short exact result. */
/**
 * Worked examples whose expectation is not the exact text (a pattern, data fields) are run here once, so their
 * pages can show real output too. Each gets a few seconds; one that fails, is slow or prints nothing is left out.
 */
const ranText = new Map<Example, string>();
async function runUnwrittenExamples(): Promise<void> {
  const { nodePlatform } = await import('../src/node/platform.ts');
  const platform = await nodePlatform();
  for (const tool of tools) {
    const list = examples[tool.id] ?? [];
    // Run the examples without written text, enough to fill the page's three alongside those with it.
    const written = list.filter((example) => !example.expect.error && example.expect.text !== undefined).length;
    const unwritten = list.filter((each) => !each.expect.error && each.expect.text === undefined && !JSON.stringify(each.args).includes('"fixture"'));
    for (const example of unwritten.slice(0, Math.max(0, 3 - written))) {
      const text = await runForPage(tool, example, platform);
      if (text) ranText.set(example, text);
    }
  }
  // A preset page (binary-to-decimal) whose tool has no example doing its job gets one: the tool's first
  // examples with the preset laid over them, run here and shown only if they work.
  for (const alias of aliases) {
    const tool = alias.app || !alias.preset ? undefined : tools.find((each) => each.id === alias.target);
    if (!tool) continue;
    const preset = alias.preset as Record<string, unknown>;
    const list = examples[tool.id] ?? [];
    const fitting = list.filter((example) => !example.expect.error && fitsPreset(tool, preset, example.args as Record<string, unknown>));
    if (fitting.some((example) => example.expect.text !== undefined || ranText.has(example))) continue;
    // Fitting examples checked by data alone have not been run yet: run them first.
    let ran = 0;
    for (const example of fitting.filter((each) => !JSON.stringify(each.args).includes('"fixture"')).slice(0, 3)) {
      const text = await runForPage(tool, example, platform);
      if (text) { ranText.set(example, text); ran += 1; }
    }
    if (ran) continue;
    // A preset that says what the input is written in (from: latex, syntax: sass) can't be laid over samples
    // written in something else: the result would be the sample mangled, not an example.
    if (Object.keys(preset).some((key) => /^(from|syntax|inputFormat|language)$/.test(key))) continue;
    const made: Example[] = [];
    for (const example of list.filter((each) => !each.expect.error && !JSON.stringify(each.args).includes('"fixture"')).slice(0, 4)) {
      const args = { ...example.args, ...preset } as Example['args'];
      if (made.some((done) => JSON.stringify(done.args) === JSON.stringify(args))) continue;
      const tried: Example = { args, expect: {} } as Example;
      const text = await runForPage(tool, tried, platform);
      if (text) { ranText.set(tried, text); made.push(tried); }
      if (made.length === 2) break;
    }
    if (made.length) madeForAlias.set(alias.id, made);
  }
}

/** True when an example does what the preset page promises: each preset option set, or defaulted, the same way. */
function fitsPreset(tool: Tool, preset: Record<string, unknown>, args: Record<string, unknown>): boolean {
  // An example that leaves a preset option out ran with the tool's default, so the default is what it shows.
  return Object.keys(preset).every((key) => (key in args ? args[key] : tool.params[key]?.default) === preset[key]);
}

const madeForAlias = new Map<string, Example[]>();

/** The example's text, or undefined when it fails, is slow, prints nothing usable or depends on the date. */
async function runForPage(tool: Tool, example: Example, platform: Awaited<ReturnType<typeof import('../src/node/platform.ts')['nodePlatform']>>): Promise<string | undefined> {
      if (Object.entries(example.args).some(([key, value]) => tool.params[key]?.online && value)) return undefined;
      // Run on two different days with the clock held still: an example whose text depends on the date (today
      // in a zone) would be stale on the built page, so it is not shown.
      const at = async (when: number) => {
        const Real = Date;
        class Fixed extends Real {
          constructor(...given: unknown[]) { if (given.length) super(...(given as [number])); else super(when); }
          static override now() { return when; }
        }
        globalThis.Date = Fixed as DateConstructor;
        try {
          return await Promise.race([
            runTool(tool, example.args as Args, platform).then((done) => done.text, () => undefined),
            new Promise<undefined>((resolve) => setTimeout(resolve, 4000).unref()),
          ]);
        } finally { globalThis.Date = Real; }
      };
      const result = await at(Date.now());
      if (result !== undefined && await at(Date.now() - 3 * 86_400_000) !== result) return undefined;
      const text = result?.trimEnd();
      return text && text.length <= 1200 && !text.startsWith('<svg') && !text.includes('\uFFFD') ? text : undefined;
}
await runUnwrittenExamples();

function shownExamples(pageId: string, tool: Tool, command: string, preset: Record<string, unknown> = {}) {
  // On a preset page (lbs-to-kg) an example doing another job (kg to lb) is left out, and the ones that set
  // the most preset options come first; with none left, the ones made for the page are shown.
  const keys = Object.keys(preset);
  const matched = (args: Record<string, unknown>) => keys.filter((key) => args[key] === preset[key]).length;
  return (madeForAlias.get(pageId) ?? examples[tool.id] ?? [])
    .filter((example) => fitsPreset(tool, preset, example.args as Record<string, unknown>))
    .map((example, index) => ({ example, index }))
    .sort((a, b) => matched(b.example.args as Record<string, unknown>) - matched(a.example.args as Record<string, unknown>) || a.index - b.index)
    .map(({ example }) => ({ ...example, text: example.expect.text ?? ranText.get(example) }))
    // A private key printed on a public page is everyone's key: such examples are not shown.
    .filter((example) => !example.expect.error && example.text !== undefined && example.text.length <= 1200 && !JSON.stringify(example.args).includes('"fixture"') && !/PRIVATE KEY/.test(example.text))
    .slice(0, 3)
    .map((example) => {
      const parts = ['npx -y gruntkit', command];
      for (const [key, value] of Object.entries(example.args as Args)) {
        if (typeof value === 'boolean') parts.push(value ? flag(key) : `--no-${flag(key).slice(2)}`);
        else parts.push(flag(key), quote(typeof value === 'string' ? value : JSON.stringify(value)));
      }
      return { title: example.title, command: parts.join(' '), output: example.text! };
    })
    .filter((example) => example.command.length <= 600);
}

function details(pageId: string, tool: Tool, command: string): { html: string; first?: string } {
  const preset: Record<string, unknown> = getAlias(pageId)?.preset ?? {};
  const shown = shownExamples(pageId, tool, command, preset);
  // On a preset page the option's value there is the default a visitor gets.
  const params = Object.entries(tool.params).map(([key, param]) => [key, key in preset ? { ...param, default: preset[key] as typeof param.default } : param] as const);
  const first = shown[0];
  const firstText = first && `$ ${first.command}\n${first.output}`;
  // The page script puts the first example back in the agent box it rebuilds, so it travels with the section.
  const html = `<section class="details" id="details" data-path="${esc(pageId)}"${firstText ? ` data-first="${esc(firstText)}"` : ''}>`
    // The first example is the one in the agent box above, so the list starts with the next one.
    + (shown.length > 1 ? `<h2>${shown.length > 2 ? 'More examples' : 'Another example'}</h2>` + shown.slice(1).map((example) => { const out = outputHtml(example.output); return `<div class="example">${example.title ? `<p>${esc(capitalFirst(example.title))}.</p>` : ''}<pre class="cli${out.keep ? ' keep-lines' : ''}"><code>$ ${esc(example.command)}\n${out.html}</code></pre></div>`; }).join('') : '')
    + (params.length ? `<h2>Options</h2><dl>${params.map(([key, param]) => `<dt>${esc(key)}</dt><dd>${esc(sentence(param.description))}${param.type === 'enum' ? ` <span class="opt-meta">One of: ${param.values!.map((value) => (value === '' ? 'empty (leave out)' : `<code>${esc(value)}</code>`)).join(', ')}.</span>` : ''}${param.required ? ' <span class="opt-meta">Required.</span>' : param.default !== undefined && param.default !== '' ? ` <span class="opt-meta">Default: <code>${esc(String(param.default))}</code>.</span>` : ''}</dd>`).join('')}</dl>` : '')
    + `<p class="note">Runs on your device: nothing you enter is uploaded. Agents can call it over MCP as <code>${esc(tool.id)}</code>.</p></section>`;
  return { html, first: firstText };
}

/** Breadcrumb after "Home": the section, then the page. */
const trailFor = (targetId: string, name: string): [string, string?][] => {
  const section = placeOf(targetId)?.section;
  return section ? [[section.title, `/${section.slug}`], [name]] : [[name]];
};

/** As tool-page.ts draws it. The space between a name and its id is not drawn (the link is a flex row); it keeps them apart as plain text. */
function related(pageId: string, targetId: string): string {
  const picked = relatedTools(pageId, targetId, (id) => entries.get(id));
  if (!picked) return '';
  const { items: others, section } = picked;
  return `<div class="related"><h2>Related</h2><ul class="related-list">${others.map((item) => `<li><a href="/${esc(item.id)}"><span class="related-name">${esc(lookup(item.id)?.name ?? item.id)}</span> <span class="tid dim">${esc(item.id)}</span></a></li>`).join('')}</ul><a href="/${section.slug}" class="small-link">${esc(sectionLink(section.heading))}</a></div>`;
}

// A tool's or app's own page says what else it is called; a page under another name already is one of those names.
const head = (pageId: string, name: string, blurb: string, note = '', toolId = pageId) =>
  `<div class="tool-head"><div class="tool-intro"><h1 class="tool-title">${esc(name)}</h1><p class="lede">${ledeHtml(blurb, (id) => entries.has(id) && id !== toolId && getAlias(id)?.target !== toolId, pageId)}</p>${pageId === toolId ? alsoCalledHtml(lookup(toolId), lookup) : ''}${note}</div></div>`;

/** Where the form and result go once the script runs, so the page does not jump. */
const bench = (name: string) => `<section class="workbench" aria-label="${esc(name)} tool"><div class="pane pane-in"><div class="pane-head"><span class="eyebrow">Input</span></div><div class="pane-body"><p class="note">The options and worked examples for this tool are listed below.</p></div></div><div class="pane pane-out"><div class="pane-head"><span class="eyebrow">Result</span></div><div class="pane-body"></div></div></section>`;

function toolPage(pageId: string, name: string, blurb: string, tool: Tool, command: string, note = ''): string {
  const shown = details(pageId, tool, command);
  return head(pageId, name, blurb, note, tool.id) + bench(name)
    + `<section class="tool-more"><div class="agent-box"><h2>Use it from an AI agent</h2><p>Same tool, same answer. Agents call it as <code class="tid">${esc(tool.id)}</code> over MCP or the command line.</p>${agentBoxHtml(shown.first ?? `$ npx -y gruntkit describe ${getAlias(pageId)?.preset ? pageId : tool.id}`)}</div>${related(pageId, tool.id)}${presetsHtml(pageId, tool.id)}</section>`
    + shown.html;
}

function appPage(pageId: string, name: string, blurb: string, app: WebApp, note = ''): string {
  return head(pageId, name, blurb, note, app.id) + `<div class="app-frame"><div class="app"><p class="note">Interactive, and runs only in your browser. Nothing you open is uploaded.</p></div></div>`
    + `<section class="tool-more">${related(pageId, app.id)}${presetsHtml(pageId, app.id)}</section>`;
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
const searchResult = (name: string, target: Tool | WebApp): Pick<Page, 'title' | 'name' | 'tagline'> => {
  const localFiles = 'params' in target && worksOnLocalFiles(target.params);
  return { title: pageTitle(name, localFiles), name, tagline: localFiles ? 'local' : 'plain' };
};

for (const tool of tools) {
  add({ path: tool.id, kind: 'tool', ...searchResult(tool.name, tool), description: tool.description, app: false, trail: trailFor(tool.id, tool.name), body: toolPage(tool.id, tool.name, tool.description, tool, tool.id) });
}
for (const app of apps) {
  add({ path: app.id, kind: 'app', ...searchResult(app.name, app), description: app.description, app: true, trail: trailFor(app.id, app.name), body: appPage(app.id, app.name, app.description, app) });
}
for (const alias of aliases) {
  const target = alias.app ? apps.find((app) => app.id === alias.target) : tools.find((tool) => tool.id === alias.target);
  if (!target) throw new Error(`prerender: alias ${alias.id} points at missing ${alias.target}`);
  const note = alias.app
    ? `<p class="note">This opens the <a href="/${esc(target.id)}">${esc(target.name)}</a>.</p>`
    : `<p class="note">This is the <a href="/${esc(target.id)}">${esc(target.id)}</a> tool${alias.preset ? ' with its options set for this job' : ''}.</p>`;
  // An alias with the same name and no preset is the same page as its target: say so to search engines.
  const same = !alias.preset && alias.name === target.name;
  add({
    path: alias.id, kind: 'alias', ...searchResult(alias.name, target), description: alias.blurb, app: Boolean(alias.app), trail: trailFor(target.id, alias.name),
    ...(same ? { canonical: `${SITE}/${target.id}` } : {}),
    body: alias.app ? appPage(alias.id, alias.name, alias.blurb, target as WebApp, note) : toolPage(alias.id, alias.name, alias.blurb, target as Tool, alias.preset ? target.id : alias.id, note),
  });
}

// One page per section, with its tools grouped by job.
for (const section of SECTIONS) {
  add({
    path: section.slug, kind: 'page', title: sectionTitle(section), description: sectionDescription(section),
    trail: [[section.title]], body: categoryHtml(section, lookup),
    // The list says how many tools the page holds and names only the featured pair: every tool is a link in the
    // page itself, and written out here as well the list was a quarter of a large section's HTML.
    ld: [{
      '@type': 'CollectionPage', name: section.heading, description: section.blurb, url: `${SITE}/${section.slug}`, isPartOf: partOfSite,
      mainEntity: { '@type': 'ItemList', numberOfItems: sectionCount(section), itemListElement: section.featured.map((item, i) => ({ '@type': 'ListItem', position: i + 1, url: `${SITE}/${item.id}`, name: lookup(item.id)?.name ?? item.id })) },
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
    { ...publishedBy, logo: `${SITE}/icon-512.png`, sameAs: ['https://www.npmjs.com/package/gruntkit'] },
    { ...partOfSite, description: homeDescription, publisher: { '@id': ORGANIZATION_ID } },
  ],
};
writeFileSync(new URL('index.html', dist), page(home));
const prose = (title: string, lede: string, rest = '') => `<div class="prose"><div class="page-head"><h1 class="tool-title">${esc(title)}</h1><p class="lede">${esc(lede)}</p></div>${rest}</div>`;
// For agents: the body is made by the function the browser uses, from the figures scripts/build-catalog.ts wrote
// (the version, the counts, the size of the MCP listing), so the page built here and the live one are the same.
const { agentsHtml } = await import('../web/src/agents-view.ts');
add({
  path: 'agents', kind: 'page', title: 'For agents · Gruntkit', description: 'Connect Gruntkit to an AI agent: an MCP server with search, describe and run, a command line, and a JSON catalog of every tool.', trail: [['For agents']],
  body: agentsHtml(JSON.parse(readFileSync(new URL('../web/src/generated/agents-facts.json', import.meta.url), 'utf8'))),
});
add({
  path: 'your-data', kind: 'page', title: 'Your data · Gruntkit', description: 'Exactly what Gruntkit keeps in your browser, how big it is, and how to erase it. There are no accounts, and your files are never sent to us.', trail: [['Your data']],
  body: prose('Your data', 'There are no accounts, and the tools run on your device, so no server ever sees your files or what you type into a tool. This browser keeps a few small things so the site remembers you: your theme, whether the sidebar is collapsed, your recently visited tools and your favourites.',
    `<section class="block"><h2>What leaves your device</h2><ul class="leaves">${LEAVES.map(([title, text]) => `<li><strong>${esc(title)}</strong> ${esc(text)}</li>`).join('')}</ul></section>`),
});
// Personal lists: they exist only in the visitor's browser, so they are not for search engines.
add({ path: 'recent', title: 'Recent · Gruntkit', description: 'The tools you opened lately, kept in this browser only.', index: false, trail: [['Recent']], body: prose('Recent', 'The last 20 tools you opened, kept in this browser only.') });
add({ path: 'favourites', title: 'Favourites · Gruntkit', description: 'Your starred tools: reorder them, remove them, or export them to another browser.', index: false, trail: [['Favourites']], body: prose('Favourites', 'The tools you starred, kept in this browser only.') });
add({ path: 'selftest', title: 'Self-test · Gruntkit', description: 'Runs every tool’s worked examples in this browser.', index: false, trail: [['Self-test']], body: '<h1 class="tool-title">Self-test</h1>' });

for (const entry of pages.values()) writeFileSync(new URL(`${entry.path}.html`, dist), page(entry));
writeFileSync(new URL('404.html', dist), page({ path: '404', title: 'Not found · Gruntkit', description: homeDescription, index: false, trail: [['Not found']], body: prose('No such page', 'There is no page at this address.', '<p><a href="/">See every tool</a>.</p>') }));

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
// only counts for addresses under its own folder. No <lastmod> yet: a date that moves on every build says nothing.
const XML = '<?xml version="1.0" encoding="UTF-8"?>\n';
const urlset = (paths: string[]) => `${XML}<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.map((path) => `  <url><loc>${SITE}/${path}</loc></url>`).join('\n')}\n</urlset>\n`;
const indexed = ['', ...listedPages.map((entry) => entry.path)];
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
writeFileSync(new URL('sitemap-index.xml', dist), `${XML}<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${PAGE_KINDS.map((kind) => `  <sitemap><loc>${SITE}/${sitemapFile(kind)}</loc></sitemap>`).join('\n')}\n</sitemapindex>\n`);
// One Sitemap line, and it stays sitemap.xml: the search service crawls every sitemap robots.txt lists, so the
// index beside it would have each page read twice. The Content-Signal line says search engines may index the
// pages and AI systems may quote and train on them; the search service's own crawler is turned away by
// search=no or ai-input=no, so those two stay yes.
writeFileSync(new URL('robots.txt', dist), `User-agent: *\nContent-Signal: search=yes, ai-input=yes, ai-train=yes\nAllow: /\nDisallow: /selftest\n\nSitemap: ${SITE}/sitemap.xml\n`);
console.log(`prerender: ${pages.size + 1} pages (${tools.length} tools, ${apps.length} apps, ${aliases.length} aliases, ${SECTIONS.length} sections), sitemap with ${indexed.length} addresses (${[...byKind].map(([kind, paths]) => `${paths.length} in ${sitemapFile(kind)}`).join(', ')})`);

/** Ends a description with a full stop, so the notes after it read as separate sentences. */
function sentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?:]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/** The agent box's command and output, with tables kept as on the live page. */
function agentBoxHtml(text: string): string {
  const cut = text.indexOf('\n');
  if (cut < 0) return `<pre class="cli agent-cli"><code>${esc(text)}</code></pre>`;
  const out = outputHtml(text.slice(cut + 1));
  return `<pre class="cli agent-cli${out.keep ? ' keep-lines' : ''}"><code>${esc(text.slice(0, cut))}\n${out.html}</code></pre>`;
}
