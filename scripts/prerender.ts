// Runs after `vite build web`. Writes one HTML page per tool, browser app, alias and
// section (web/dist/<id>.html, served at /<id>), so each has its own address, title,
// description and readable content before any script runs, inside the same frame
// (sidebar, top bar) the live site draws. Also writes sitemap.xml, robots.txt and 404.html.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'vite';
import { aliases } from '../src/aliases.ts';
import { examples } from '../src/examples/index.ts';
import { runTool, type Args, type Tool } from '../src/registry.ts';
import type { Example } from '../src/examples/types.ts';
import { SECTIONS, listedIds, placeOf } from '../src/taxonomy.ts';
import { tools } from '../src/tools.ts';
import type { WebApp } from '../web/src/apps/types.ts';
import { categoryHtml, crumbHtml, esc, homeHtml, homeTitle, snippet, LEAVES, sectionCount, sidebarHtml, totalCount, type Entry } from '../web/src/views.ts';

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

const flag = (key: string) => `--${key.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`)}`;
const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

// Every page the site can show, for names in lists and links.
const entries = new Map<string, Entry>();
for (const tool of tools) entries.set(tool.id, { id: tool.id, name: tool.name, description: tool.description, category: tool.category, keywords: tool.keywords, kind: 'tool' });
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
  description: string;
  body: string;
  /** The breadcrumb after "Home". */
  trail?: [string, string?][];
  index?: boolean;
  app?: boolean;
  /** Structured data other than the WebApplication of a tool or app page. */
  ld?: object;
  /** The address search engines should treat as the original, when this page repeats another. */
  canonical?: string;
}

/** Every page shares one preview picture: the logo. */
const image = `${SITE}/preview.png`;


const sidebar = sidebarHtml();

function page({ path, title, description, body, trail = [], index = true, app, ld, canonical }: Page): string {
  const url = `${SITE}/${path}`;
  const short = snippet(description);
  const name = title.replace(/ · Gruntkit$/, '');
  const crumbs = trail.length && index ? {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: [['Home', '/'] as [string, string?], ...trail].map(([label, href], i, all) => ({
      '@type': 'ListItem', position: i + 1, name: label, item: i === all.length - 1 ? url : `${SITE}${href}`,
    })),
  } : undefined;
  const head = [
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="Gruntkit">`,
    `<meta property="og:locale" content="en_GB">`,
    `<meta property="og:title" content="${esc(path ? name : title)}">`,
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
    crumbs ? `<script type="application/ld+json">${JSON.stringify(crumbs).replace(/</g, '\\u003c')}</script>` : '',
    app === undefined ? '' : `<script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org', '@type': 'WebApplication', name: title.replace(/ · Gruntkit$/, ''), description, url,
      applicationCategory: 'UtilitiesApplication', operatingSystem: 'Any', isAccessibleForFree: true,
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    }).replace(/</g, '\\u003c')}</script>`,
    ld ? `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...ld, url }).replace(/</g, '\\u003c')}</script>` : '',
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
    if (list.some((example) => !example.expect.error && example.expect.text !== undefined)) continue;
    for (const example of list.filter((each) => !each.expect.error && !JSON.stringify(each.args).includes('"fixture"')).slice(0, 2)) {
      if (Object.entries(example.args).some(([key, value]) => tool.params[key]?.online && value)) continue;
      const result = await Promise.race([
        runTool(tool, example.args as Args, platform).then((done) => done.text, () => undefined),
        new Promise<undefined>((resolve) => setTimeout(resolve, 4000).unref()),
      ]);
      const text = result?.trimEnd();
      if (text && text.length <= 1200 && !text.startsWith('<svg') && !text.includes('\uFFFD')) ranText.set(example, text);
    }
  }
}
await runUnwrittenExamples();

function shownExamples(tool: Tool, command: string) {
  return (examples[tool.id] ?? [])
    .map((example) => ({ ...example, text: example.expect.text ?? ranText.get(example) }))
    .filter((example) => !example.expect.error && example.text !== undefined && example.text.length <= 1200 && !JSON.stringify(example.args).includes('"fixture"'))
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
  const shown = shownExamples(tool, command);
  const params = Object.entries(tool.params);
  const html = `<section class="details" id="details" data-path="${esc(pageId)}">`
    // The first example is the one in the agent box above, so the list starts with the next one.
    + (shown.length > 1 ? `<h2>${shown.length > 2 ? 'More examples' : 'Another example'}</h2>` + shown.slice(1).map((example) => `<div class="example">${example.title ? `<p>${esc(capitalFirst(example.title))}.</p>` : ''}<pre class="cli"><code>$ ${esc(example.command)}\n${esc(example.output)}</code></pre></div>`).join('') : '')
    + (params.length ? `<h2>Options</h2><dl>${params.map(([key, param]) => `<dt>${esc(key)}</dt><dd>${esc(sentence(param.description))}${param.type === 'enum' ? ` <span class="opt-meta">One of: ${param.values!.map((value) => `<code>${esc(value)}</code>`).join(', ')}.</span>` : ''}${param.required ? ' <span class="opt-meta">Required.</span>' : param.default !== undefined && param.default !== '' ? ` <span class="opt-meta">Default: <code>${esc(String(param.default))}</code>.</span>` : ''}</dd>`).join('')}</dl>` : '')
    + `<p class="note">Runs on your device: nothing you enter is uploaded. Agents can call it over MCP as <code>${esc(tool.id)}</code>.</p></section>`;
  const first = shown[0];
  return { html, first: first && `$ ${first.command}\n${first.output}` };
}

/** Breadcrumb after "Home": the section, then the page. */
const trailFor = (targetId: string, name: string): [string, string?][] => {
  const section = placeOf(targetId)?.section;
  return section ? [[section.title, `/${section.slug}`], [name]] : [[name]];
};

/** Other tools from the same job group, then the whole section (as tool-page.ts draws it). */
const OPPOSITES: [string, string][] = [['encode', 'decode'], ['encoder', 'decoder'], ['escape', 'unescape'], ['flatten', 'unflatten'],
  ['minify', 'beautify'], ['minifier', 'beautifier'], ['encrypt', 'decrypt'], ['compress', 'decompress'], ['merge', 'split'], ['zip', 'unzip']];

/** How near two tool ids are: their counterpart scores highest, then each word they share. */
function closeness(a: string, b: string): number {
  const words = (id: string) => id.split('-');
  const [x, y] = [words(a), words(b)];
  const to = (list: string[]) => list.indexOf('to');
  const swapped = to(x) > 0 && to(y) > 0 && x.slice(0, to(x)).join('-') === y.slice(to(y) + 1).join('-') && x.slice(to(x) + 1).join('-') === y.slice(0, to(y)).join('-');
  const opposite = OPPOSITES.some(([one, two]) => [[one, two], [two, one]].some(([p, q]) => {
    const i = x.indexOf(p!);
    return i >= 0 && y.join('-') === [...x.slice(0, i), q!, ...x.slice(i + 1)].join('-');
  }));
  const shared = x.filter((word) => word !== 'to' && !COMMON.has(word) && y.includes(word)).length;
  // Words the two share in their names and keywords count too, at a lower weight, so a tool whose id
  // shares nothing (nanoid) still sits beside the tools about the same thing.
  const [m, n] = [topicWords(a), topicWords(b)];
  const topical = [...m].filter((word) => n.has(word)).length;
  return (swapped || opposite ? 10 : 0) + shared * 2 + Math.min(topical, 4);
}

const COMMON = new Set(['to', 'of', 'in', 'on', 'by', 'or', 'is', 'it', 'as', 'at', 'an', 'be', 'my', 'no', 'the', 'and', 'for', 'from', 'with', 'into', 'your', 'tool', 'tools', 'online', 'free', 'generator', 'converter', 'calculator', 'checker', 'maker', 'viewer', 'editor']);
const topicCache = new Map<string, Set<string>>();
function topicWords(id: string): Set<string> {
  let words = topicCache.get(id);
  if (!words) {
    const entry = entries.get(id);
    const text = [entry?.name ?? id, ...(entry?.keywords ?? [])].join(' ').toLowerCase();
    words = new Set(text.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1 && !COMMON.has(word)));
    topicCache.set(id, words);
  }
  return words;
}

function related(pageId: string, targetId: string): string {
  const place = placeOf(targetId);
  if (!place) return '';
  const candidates = place.group.items.filter((item) => item.id !== pageId && item.id !== targetId);
  // A tool's counterpart (encode and decode, a-to-b and b-to-a) and its closest names come first; the
  // group's own order breaks ties.
  const ranked = candidates
    .map((item, index) => ({ item, index, score: closeness(targetId, item.id) }))
    .sort((a, b) => b.score - a.score || a.index - b.index);
  // A tool alone in its group on its subject (nanoid among the SQL tools) borrows close tools from the rest of
  // its section first.
  const near = ranked.filter((entry) => entry.score >= 2);
  if (near.length < 3) {
    const seen = new Set([pageId, targetId, ...near.map((entry) => entry.item.id)]);
    const wider = place.section.groups.flatMap((group) => group.items)
      .filter((item) => !seen.has(item.id) && (seen.add(item.id), true))
      .map((item, index) => ({ item, index, score: closeness(targetId, item.id) }))
      .filter((entry) => entry.score >= 2)
      .sort((a, b) => b.score - a.score || a.index - b.index);
    near.push(...wider.slice(0, 3 - near.length));
  }
  const others = [...near, ...ranked.filter((entry) => !near.includes(entry))].slice(0, 5).map(({ item }) => item);
  return `<div class="related"><h2>Related</h2><ul class="related-list">${others.map((item) => `<li><a href="/${esc(item.id)}"><span class="related-name">${esc(lookup(item.id)?.name ?? item.id)}</span><span class="tid dim">${esc(item.id)}</span></a></li>`).join('')}</ul><a href="/${place.section.slug}" class="small-link">All ${esc(place.section.title.toLowerCase())} tools →</a></div>`;
}

const head = (name: string, blurb: string, note = '') =>
  `<header class="tool-head"><div class="tool-intro"><h1 class="tool-title">${esc(name)}</h1><p class="lede">${esc(blurb)}</p>${note}</div></header>`;

/** Where the form and result go once the script runs, so the page does not jump. */
const bench = (name: string) => `<section class="workbench" aria-label="${esc(name)}"><div class="pane pane-in"><div class="pane-head"><span class="eyebrow">Input</span></div><div class="pane-body"><p class="note">The options and worked examples for this tool are listed below.</p></div></div><div class="pane pane-out"><div class="pane-head"><span class="eyebrow">Result</span></div><div class="pane-body"></div></div></section>`;

function toolPage(pageId: string, name: string, blurb: string, tool: Tool, command: string, note = ''): string {
  const shown = details(pageId, tool, command);
  return head(name, blurb, note) + bench(name)
    + `<section class="tool-more"><div class="agent-box"><h2>Use it from an AI agent</h2><p>Same tool, same answer. Agents call it as <code class="tid">${esc(tool.id)}</code> over MCP or the command line.</p><pre class="cli agent-cli"><code>${esc(shown.first ?? `$ npx -y gruntkit describe ${tool.id}`)}</code></pre></div>${related(pageId, tool.id)}</section>`
    + shown.html;
}

function appPage(pageId: string, name: string, blurb: string, app: WebApp, note = ''): string {
  return head(name, blurb, note) + `<div class="app-frame"><div class="app"><p class="note">Interactive, and runs only in your browser. Nothing you open is uploaded.</p></div></div>`
    + `<section class="tool-more">${related(pageId, app.id)}</section>`;
}

const pages = new Map<string, Page>();
const add = (entry: Page) => {
  if (pages.has(entry.path)) throw new Error(`prerender: two pages for /${entry.path}`);
  if (entry.path && existsSync(new URL(entry.path, dist))) throw new Error(`prerender: /${entry.path} clashes with a built file or folder`);
  pages.set(entry.path, entry);
};

for (const tool of tools) {
  add({ path: tool.id, title: `${tool.name} · Gruntkit`, description: tool.description, app: false, trail: trailFor(tool.id, tool.name), body: toolPage(tool.id, tool.name, tool.description, tool, tool.id) });
}
for (const app of apps) {
  add({ path: app.id, title: `${app.name} · Gruntkit`, description: app.description, app: true, trail: trailFor(app.id, app.name), body: appPage(app.id, app.name, app.description, app) });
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
    path: alias.id, title: `${alias.name} · Gruntkit`, description: alias.blurb, app: Boolean(alias.app), trail: trailFor(target.id, alias.name),
    ...(same ? { canonical: `${SITE}/${target.id}` } : {}),
    body: alias.app ? appPage(alias.id, alias.name, alias.blurb, target as WebApp, note) : toolPage(alias.id, alias.name, alias.blurb, target as Tool, alias.preset ? target.id : alias.id, note),
  });
}

// One page per section, with its tools grouped by job.
for (const section of SECTIONS) {
  const items = section.groups.flatMap((group) => group.items);
  add({
    path: section.slug, title: `${section.heading} · Gruntkit`, description: `${section.blurb} ${sectionCount(section)} free tools that run in your browser.`,
    trail: [[section.title]], body: categoryHtml(section, lookup),
    ld: {
      '@type': 'CollectionPage', name: section.heading, description: section.blurb,
      mainEntity: { '@type': 'ItemList', numberOfItems: items.length, itemListElement: items.map((item, i) => ({ '@type': 'ListItem', position: i + 1, url: `${SITE}/${item.id}`, name: lookup(item.id)?.name ?? item.id })) },
    },
  });
}

const homeDescription = template.match(/<meta name="description" content="([^"]*)">/)![1]!;
writeFileSync(new URL('index.html', dist), page({
  path: '', title: homeTitle(), description: homeDescription, body: homeHtml(lookup),
  ld: { '@type': 'WebSite', name: 'Gruntkit', description: homeDescription },
}));
const prose = (title: string, lede: string, rest = '') => `<div class="prose"><header class="page-head"><h1 class="tool-title">${esc(title)}</h1><p class="lede">${esc(lede)}</p></header>${rest}</div>`;
add({
  path: 'agents', title: 'For agents · Gruntkit', description: 'Connect Gruntkit to an AI agent: an MCP server with search, describe and run, a command line, and a JSON catalog of every tool.', trail: [['For agents']],
  body: prose('For agents', 'Every tool takes plain arguments and returns plain text, over MCP or the command line.', `<div class="snippet"><span class="label">Claude Code</span><pre><code>claude mcp add gruntkit -- npx -y gruntkit mcp</code></pre></div><p><a href="/catalog.json">catalog.json</a> lists every tool with a JSON Schema for its input. <a href="/llms.txt">llms.txt</a> is the short version.</p><p class="note"><a href="https://db-ip.com">IP Geolocation by DB-IP</a>: ip-geolocation-offline uses the DB-IP Lite database under the <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0 licence</a>.</p>`),
});
add({
  path: 'your-data', title: 'Your data · Gruntkit', description: 'Exactly what Gruntkit keeps in your browser, how big it is, and how to erase it. There are no accounts, and your files are never sent to us.', trail: [['Your data']],
  body: prose('Your data', 'There are no accounts, and the tools run on your device, so no server ever sees your files or what you type into a tool. This browser keeps a few small things so the site remembers you: your theme, whether the sidebar is collapsed, your recently visited tools and your favourites.',
    `<section class="block"><h2>What leaves your device</h2><ul class="leaves">${LEAVES.map(([title, text]) => `<li><strong>${esc(title)}</strong> ${esc(text)}</li>`).join('')}</ul></section>`),
});
// Personal lists: they exist only in the visitor's browser, so they are not for search engines.
add({ path: 'recent', title: 'Recent · Gruntkit', description: 'The tools you opened lately, kept in this browser only.', index: false, trail: [['Recent']], body: prose('Recent', 'The last 20 tools you opened, kept in this browser only.') });
add({ path: 'favourites', title: 'Favourites · Gruntkit', description: 'Your starred tools: reorder them, remove them, or export them to another browser.', index: false, trail: [['Favourites']], body: prose('Favourites', 'The tools you starred, kept in this browser only.') });
add({ path: 'selftest', title: 'Self-test · Gruntkit', description: 'Runs every tool’s worked examples in this browser.', index: false, trail: [['Self-test']], body: '<h1 class="tool-title">Self-test</h1>' });

for (const entry of pages.values()) writeFileSync(new URL(`${entry.path}.html`, dist), page(entry));
writeFileSync(new URL('404.html', dist), page({ path: '404', title: 'Not found · Gruntkit', description: homeDescription, index: false, trail: [['Not found']], body: prose('No such page', 'There is no page at this address.', '<p><a href="/">See every tool</a>.</p>') }));

const indexed = ['', ...[...pages.values()].filter((entry) => entry.index !== false && !entry.canonical).map((entry) => entry.path)];
// Every page carries a title and a search snippet of its own.
const seen = new Map<string, string>();
for (const entry of [...pages.values()].filter((p) => p.index !== false && !p.canonical)) {
  const other = seen.get(entry.title);
  if (other) throw new Error(`prerender: /${entry.path} and /${other} share the title "${entry.title}"`);
  seen.set(entry.title, entry.path);
  if (entry.title.length > 70) throw new Error(`prerender: the title of /${entry.path} is over 70 characters`);
  if (snippet(entry.description).length > 160) throw new Error(`prerender: the description of /${entry.path} is over 160 characters`);
}
writeFileSync(new URL('sitemap.xml', dist), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${indexed.map((path) => `  <url><loc>${SITE}/${path}</loc></url>`).join('\n')}\n</urlset>\n`);
writeFileSync(new URL('robots.txt', dist), `User-agent: *\nAllow: /\nDisallow: /selftest\n\nSitemap: ${SITE}/sitemap.xml\n`);
console.log(`prerender: ${pages.size + 1} pages (${tools.length} tools, ${apps.length} apps, ${aliases.length} aliases, ${SECTIONS.length} sections), sitemap with ${indexed.length} addresses`);

/** Ends a description with a full stop, so the notes after it read as separate sentences. */
function sentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?:]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}
