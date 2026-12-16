// The website's "For agents" page (web/src/agents-view.ts) states figures and prints commands. These check that the
// figures are the package's, the registry's and the server's own, that every config block is valid and starts the
// server the same way, and that every link on the page leads somewhere the site builds.
// test/mcp.test.ts re-runs the session the page prints and measures the listing on a running server;
// test/browser/pages.spec.ts checks that the page built ahead of time and the one the browser draws are the same.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { agentsFacts } from '../scripts/agents-facts.ts';
import { runsRemotely } from '../src/remote.ts';
import { VERSION, buildCatalog, buildLlmsTxt } from '../src/catalog.ts';
import { examples } from '../src/examples/index.ts';
import { listingBytes } from '../src/mcp.ts';
import { SECTIONS, listedIds } from '../src/taxonomy.ts';
import { tools } from '../src/tools.ts';
import { BYTES_PER_TOKEN, PLUGIN_REPO_PUBLIC, agentsHtml } from '../web/src/agents-view.ts';

const facts = await agentsFacts();
const html = agentsHtml(facts);
const count = (n: number) => n.toLocaleString('en-US');
const unescape = (text: string) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const snippets = [...html.matchAll(/<div class="snippet"><span class="label">([^<]*)<\/span><pre><code>([\s\S]*?)<\/code><\/pre><\/div>/g)].map((match) => ({ label: unescape(match[1]!), code: unescape(match[2]!) }));

test('the figures on the "For agents" page come from package.json, the registry, the taxonomy and the server', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(facts.version, pkg.version);
  assert.equal(facts.version, VERSION);
  assert.equal(facts.licence, pkg.license);
  assert.equal(pkg.engines.node, '>=22');
  assert.equal(facts.node, '22 or newer');
  assert.equal(facts.tools, tools.length);
  assert.equal(facts.tools + facts.apps, listedIds().length, 'tools and browser-only apps together are everything the site lists');
  assert.deepEqual(facts.sections.map((section) => section.slug), SECTIONS.map((section) => section.slug));
  for (const section of facts.sections) assert.equal(section.tools, tools.filter((tool) => tool.category === section.category).length, `${section.slug} holds the tools of category ${section.category}`);
  assert.equal(facts.remoteTools, tools.filter(runsRemotely).length);
  assert.equal(facts.examples, Object.entries(examples).filter(([id]) => tools.some((tool) => tool.id === id)).reduce((total, [, list]) => total + list.length, 0));
  assert.ok(tools.every((tool) => (examples[tool.id] ?? []).length > 0), 'the page says every tool has a worked example');
  assert.deepEqual(facts.listing, { lookup: listingBytes(), all: listingBytes({ all: true }) });
  assert.equal(facts.catalogBytes, Buffer.byteLength(JSON.stringify(buildCatalog(), null, 2) + '\n'));

  // Each figure is on the page, written as the page writes numbers.
  for (const figure of [facts.tools, facts.apps, facts.tools + facts.apps, facts.examples, facts.listing.lookup, facts.listing.all, facts.takeFiles, facts.writeFiles, facts.remoteTools]) {
    assert.ok(html.includes(count(figure)), `the page states ${count(figure)}`);
  }
  assert.ok(html.includes(`${count(facts.tools)} tools that an agent calls over MCP or from the command line, plus ${count(facts.apps)} apps that run only in the browser`), 'the count says what it counts');
  assert.ok(html.includes(`version ${facts.version} of the npm package`));
  // Tokens are an estimate from the bytes, to two digits, and the page says by which tokenizer.
  assert.ok(html.includes(`about ${count(Number((facts.listing.all / BYTES_PER_TOKEN).toPrecision(2)))} tokens`));
  assert.match(html, /o200k_base tokenizer/);
  assert.doesNotMatch(html, /undefined|NaN|\[object/);
});

test('the page has its sections in order, and keeps the DB-IP attribution', () => {
  assert.deepEqual([...html.matchAll(/<h2>([^<]*)<\/h2>/g)].map((match) => unescape(match[1]!)), [
    'Install the MCP server', 'Remote (no install)', `Why the server lists three tools, not ${count(facts.tools)}`, 'One job from start to finish', 'What is in the catalogue',
    'What you can rely on', 'Files, limits and downloads', 'Machine-readable resources', 'Licences',
  ]);
  assert.equal([...html.matchAll(/<h1[ >]/g)].length, 1);
  assert.match(html, /<h1 class="tool-title">For agents<\/h1>/);
  // DB-IP Lite's licence (CC BY 4.0) asks for this line.
  assert.ok(html.includes('<p class="note"><a href="https://db-ip.com">IP Geolocation by DB-IP</a>: ip-geolocation-offline uses the DB-IP Lite database under the <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0 licence</a>.</p>'));
});

test('every client is given the same command, and every config block is valid JSON', () => {
  const labels = snippets.map((snippet) => snippet.label);
  assert.deepEqual(labels.filter((label) => !label.startsWith('Claude Code plugin')), ['Claude Code', 'mcpServers', '.cursor/mcp.json', '.mcp.json', 'Codex CLI', '.gemini/settings.json', 'Command line', 'Claude Code (remote)', '.cursor/mcp.json (remote)', '.mcp.json (remote)', 'tools/call']);
  const by = (label: string) => snippets.find((snippet) => snippet.label === label)!.code;
  assert.equal(by('Claude Code'), 'claude mcp add gruntkit -- npx -y gruntkit mcp');
  assert.equal(by('Codex CLI'), 'codex mcp add gruntkit -- npx -y gruntkit mcp');
  assert.ok(buildLlmsTxt().includes(`\`${by('Claude Code')}\``), 'llms.txt gives the same line for Claude Code');
  for (const label of ['mcpServers', '.cursor/mcp.json', '.mcp.json', '.gemini/settings.json']) {
    const { gruntkit, ...others } = (JSON.parse(by(label)) as { mcpServers: Record<string, { command: string; args: string[]; type?: string; tools?: string[] }> }).mcpServers;
    assert.deepEqual(others, {}, label);
    assert.equal(gruntkit!.command, 'npx', label);
    assert.deepEqual(gruntkit!.args, ['-y', 'gruntkit', 'mcp'], label);
  }
  // The hosted server: every client is given the one URL, and nothing that runs on the machine.
  assert.equal(by('Claude Code (remote)'), 'claude mcp add --transport http gruntkit https://gruntkit.com/mcp');
  assert.deepEqual(JSON.parse(by('.cursor/mcp.json (remote)')), { mcpServers: { gruntkit: { url: 'https://gruntkit.com/mcp' } } });
  assert.deepEqual(JSON.parse(by('.mcp.json (remote)')), { mcpServers: { gruntkit: { type: 'http', url: 'https://gruntkit.com/mcp' } } });
  assert.match(html, /A remote run sends its arguments to gruntkit\.com, where the tool runs; they are processed there and not stored/);
  assert.match(html, /The local install keeps everything on your machine and runs every tool/);
  // Each line of the command-line example names a real command or tool.
  assert.deepEqual(by('Command line').split('\n'), ['npx -y gruntkit search sha256 hash', 'npx -y gruntkit describe hash-sha256', 'npx -y gruntkit hash-sha256 hello --json']);

  // The plugin installs from the GitHub repository, so its lines are shown only once that is public.
  assert.equal(labels.includes('Claude Code plugin'), PLUGIN_REPO_PUBLIC);
  assert.equal(labels.includes('Claude Code plugin (remote)'), PLUGIN_REPO_PUBLIC);
  assert.equal(html.includes('claude plugin install'), PLUGIN_REPO_PUBLIC);
});

test('every link on the page leads to a page or file the site builds, or to an https address', () => {
  const ids = new Set(tools.map((tool) => tool.id));
  // Everything with a page of its own: the tools, and the browser-only apps (two of which the licence list names).
  const pages = new Set([...ids, ...listedIds(), ...SECTIONS.map((section) => section.slug)]);
  const files = new Set(['/catalog.json', '/llms.txt', '/llms-full.txt', '/.well-known/api-catalog']);
  const hrefs = [...html.matchAll(/<a href="([^"]*)">/g)].map((match) => unescape(match[1]!));
  assert.ok(hrefs.length > 30);
  for (const href of hrefs) {
    if (href.startsWith('/')) assert.ok(files.has(href) || pages.has(href.slice(1)), `${href} is a tool, an app, a section or a file the site serves`);
    else assert.match(href, /^https:\/\/[a-z0-9.-]+(\/|$)/, href);
  }
  assert.deepEqual(SECTIONS.map((section) => `/${section.slug}`).filter((href) => !hrefs.includes(href)), [], 'each section is linked');
  // Tools the prose names in code, with the arguments it says they take.
  const byId = new Map(tools.map((tool) => [tool.id, tool]));
  assert.ok('rates' in byId.get('currency-converter')!.params);
  assert.ok('checkBreaches' in byId.get('password-strength-checker')!.params);
  for (const id of ['hash-sha256', 'json-format', 'ip-geolocation-offline']) assert.ok(ids.has(id), id);
});
