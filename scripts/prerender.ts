// Runs after `vite build web`. Writes one HTML page per tool, browser app and alias
// (web/dist/<id>.html, served at /<id>), so each has its own address, title,
// description and readable content before any script runs. Also writes
// sitemap.xml, robots.txt and 404.html.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'vite';
import { aliases, type Alias } from '../src/aliases.ts';
import { examples } from '../src/examples/index.ts';
import { CATEGORIES, type Args, type Tool } from '../src/registry.ts';
import { tools } from '../src/tools.ts';
import type { WebApp } from '../web/src/apps/types.ts';

const SITE = 'https://gruntkit.com';
const dist = new URL('../web/dist/', import.meta.url);
const template = readFileSync(new URL('index.html', dist), 'utf8');

// The browser apps are only importable through Vite (they use browser-only modules).
const server = await createServer({ root: 'web', logLevel: 'error', server: { middlewareMode: true }, appType: 'custom' });
let apps: WebApp[];
try {
  apps = ((await server.ssrLoadModule('/src/apps/index.ts')) as { apps: WebApp[] }).apps;
} finally {
  await server.close();
}

const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const flag = (key: string) => `--${key.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`)}`;
const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;
const heading = (category: string) => (category === 'pdf' ? 'PDF' : category.charAt(0).toUpperCase() + category.slice(1));

interface Page {
  path: string;
  title: string;
  description: string;
  body: string;
  index?: boolean;
  app?: boolean;
}

function page({ path, title, description, body, index = true, app }: Page): string {
  const url = `${SITE}/${path}`;
  const head = [
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="Gruntkit">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    `<meta property="og:url" content="${esc(url)}">`,
    `<meta name="twitter:card" content="summary">`,
    index ? '' : `<meta name="robots" content="noindex">`,
    app === undefined ? '' : `<script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org', '@type': 'WebApplication', name: title.replace(/ · Gruntkit$/, ''), description, url,
      applicationCategory: 'UtilitiesApplication', operatingSystem: 'Any', isAccessibleForFree: true,
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    }).replace(/</g, '\\u003c')}</script>`,
  ].filter(Boolean).join('\n  ');
  const swaps: [RegExp, string][] = [
    [/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`],
    [/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(description)}">`],
    [/<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${esc(url)}">\n  ${head}`],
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
function shownExamples(tool: Tool, command: string) {
  return (examples[tool.id] ?? [])
    .filter((example) => !example.expect.error && example.expect.text !== undefined && example.expect.text.length <= 1200 && !JSON.stringify(example.args).includes('"fixture"'))
    .slice(0, 3)
    .map((example) => {
      const parts = ['npx -y gruntkit', command];
      for (const [key, value] of Object.entries(example.args as Args)) {
        if (typeof value === 'boolean') parts.push(value ? flag(key) : `--no-${flag(key).slice(2)}`);
        else parts.push(flag(key), quote(typeof value === 'string' ? value : JSON.stringify(value)));
      }
      return { title: example.title, command: parts.join(' '), output: example.expect.text! };
    })
    .filter((example) => example.command.length <= 600);
}

function details(pageId: string, tool: Tool, command: string): string {
  const shown = shownExamples(tool, command);
  const params = Object.entries(tool.params);
  return `<section class="details" id="details" data-path="${esc(pageId)}">`
    + (shown.length ? `<h2>Examples</h2>` + shown.map((example) => `${example.title ? `<p>${esc(example.title.charAt(0).toUpperCase() + example.title.slice(1))}.</p>` : ''}<div class="snippet"><span class="label">Command</span><pre><code>${esc(example.command)}</code></pre></div><div class="snippet"><span class="label">Result</span><pre><code>${esc(example.output)}</code></pre></div>`).join('') : '')
    + (params.length ? `<h2>Options</h2><dl>${params.map(([key, param]) => `<dt>${esc(key)}</dt><dd>${esc(param.description)}${param.type === 'enum' ? ` One of: ${esc(param.values!.join(', '))}.` : ''}${param.required ? ' Required.' : param.default !== undefined && param.default !== '' ? ` Default: ${esc(String(param.default))}.` : ''}</dd>`).join('')}</dl>` : '')
    + `<p class="empty">Runs on your device: nothing you enter is uploaded. Agents can call it over MCP as <code>${esc(tool.id)}</code>.</p></section>`;
}

const crumb = (category: string, id: string) => `<p class="crumb"><a href="/">tools</a> / ${esc(category)} / ${esc(id)}</p>`;

const pages = new Map<string, Page>();
const add = (entry: Page) => {
  if (pages.has(entry.path)) throw new Error(`prerender: two pages for /${entry.path}`);
  if (entry.path && existsSync(new URL(entry.path, dist))) throw new Error(`prerender: /${entry.path} clashes with a built file or folder`);
  pages.set(entry.path, entry);
};

const aliasesFor = (id: string, app: boolean) => aliases.filter((alias) => alias.target === id && Boolean(alias.app) === app);

for (const tool of tools) {
  add({
    path: tool.id, title: `${tool.name} · Gruntkit`, description: tool.description, app: false,
    body: crumb(tool.category, tool.id) + `<h1 class="tool-title">${esc(tool.name)}</h1><p class="lede">${esc(tool.description)}</p>` + details(tool.id, tool, tool.id),
  });
}
for (const app of apps) {
  add({
    path: app.id, title: `${app.name} · Gruntkit`, description: app.description, app: true,
    body: crumb(app.category, app.id) + `<h1 class="tool-title">${esc(app.name)}</h1><p class="lede">${esc(app.description)}</p><p class="empty">Interactive, and runs only in your browser. Nothing you open is uploaded.</p>`,
  });
}
for (const alias of aliases) {
  const target = alias.app ? apps.find((app) => app.id === alias.target) : tools.find((tool) => tool.id === alias.target);
  if (!target) throw new Error(`prerender: alias ${alias.id} points at missing ${alias.target}`);
  const note = alias.app
    ? `<p class="empty">This opens the <a href="/${esc(target.id)}">${esc(target.name)}</a>.</p>`
    : `<p class="empty">This is the <a href="/${esc(target.id)}">${esc(target.id)}</a> tool${alias.preset ? ' with its options set for this job' : ''}.</p>`;
  add({
    path: alias.id, title: `${alias.name} · Gruntkit`, description: alias.blurb, app: Boolean(alias.app),
    body: crumb(target.category, alias.id) + `<h1 class="tool-title">${esc(alias.name)}</h1><p class="lede">${esc(alias.blurb)}</p>${note}`
      + (alias.app ? '' : details(alias.id, target as Tool, alias.preset ? target.id : alias.id)),
  });
}

// Home: every tool and app with the other names it answers to, as plain links.
const entries = [...tools.map((tool) => ({ ...tool, webOnly: false })), ...apps.map((app) => ({ ...app, webOnly: true }))];
const list = CATEGORIES.map((category) => {
  const group = entries.filter((entry) => entry.category === category);
  if (group.length === 0) return '';
  return `<h2>${esc(heading(category))} · ${group.length}</h2><ul class="tools">${group.map((entry) => {
    const also = aliasesFor(entry.id, entry.webOnly);
    return `<li><a href="/${esc(entry.id)}"><span class="id">${esc(entry.id)}${entry.webOnly ? '<span class="tag">browser only</span>' : ''}</span><span class="desc">${esc(entry.description)}</span></a>`
      + (also.length ? `<p class="also">Also: ${also.map((alias: Alias) => `<a href="/${esc(alias.id)}">${esc(alias.name)}</a>`).join(', ')}</p>` : '') + '</li>';
  }).join('')}</ul>`;
}).join('');
const homeDescription = template.match(/<meta name="description" content="([^"]*)">/)![1]!;
writeFileSync(new URL('index.html', dist), page({
  path: '', title: 'Gruntkit: exact utilities for AI agents', description: homeDescription,
  body: `<h1>Grunt work, done <em>exactly</em>.</h1><p class="lede">${tools.length} small tools your agent can call instead of guessing: hashes, JSON, CSV, text, maths, PDFs, images. Same tools over MCP, the command line, and this page.</p><h2>Find a tool</h2>${list}`,
}));
add({
  path: 'agents', title: 'For agents · Gruntkit', description: 'Connect Gruntkit to an AI agent: an MCP server with search, describe and run, a command line, and a JSON catalog of every tool.',
  body: `<h1 class="tool-title">For agents</h1><p class="lede">Every tool takes plain arguments and returns plain text, over MCP or the command line.</p><div class="snippet"><span class="label">Claude Code</span><pre><code>claude mcp add gruntkit -- npx -y gruntkit mcp</code></pre></div><p><a href="/catalog.json">catalog.json</a> lists every tool with a JSON Schema for its input. <a href="/llms.txt">llms.txt</a> is the short version.</p>`,
});
add({ path: 'selftest', title: 'Self-test · Gruntkit', description: 'Runs every tool’s worked examples in this browser.', index: false, body: '<h1 class="tool-title">Self-test</h1>' });

for (const entry of pages.values()) writeFileSync(new URL(`${entry.path}.html`, dist), page(entry));
writeFileSync(new URL('404.html', dist), page({ path: '404', title: 'Not found · Gruntkit', description: homeDescription, index: false, body: '<h1 class="tool-title">No such page</h1><p class="lede"><a href="/">See every tool</a>.</p>' }));

const indexed = ['', ...[...pages.values()].filter((entry) => entry.index !== false).map((entry) => entry.path)];
writeFileSync(new URL('sitemap.xml', dist), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${indexed.map((path) => `  <url><loc>${SITE}/${path}</loc></url>`).join('\n')}\n</urlset>\n`);
writeFileSync(new URL('robots.txt', dist), `User-agent: *\nAllow: /\nDisallow: /selftest\n\nSitemap: ${SITE}/sitemap.xml\n`);
console.log(`prerender: ${pages.size + 1} pages (${tools.length} tools, ${apps.length} apps, ${aliases.length} aliases), sitemap with ${indexed.length} addresses`);
