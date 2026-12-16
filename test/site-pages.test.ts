// The website's About, Changelog and Privacy pages (web/src/about-view.ts, changelog-view.ts, privacy-view.ts).
// These check that what the pages state is what the code, the configuration and package.json say: the counts, the
// author, the registry name, the tools that use the network, the routes and download hosts, and that CHANGELOG.md
// has an entry for the version package.json is at, so a release cannot ship without one.
// test/browser/pages.spec.ts and the parity check compare the pages built ahead of time with the ones the browser draws.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { agentsFacts } from '../scripts/agents-facts.ts';
import { VERSION, buildLlmsTxt } from '../src/catalog.ts';
import { MODELS_ORIGIN } from '../src/node/language.ts';
import { VENDOR_ORIGIN } from '../src/node/vendor-files.ts';
import { usesNetwork } from '../src/registry.ts';
import { runsRemotely } from '../src/remote.ts';
import { tools } from '../src/tools.ts';
import { AUTHOR, ISSUES, NPM_PACKAGE, REGISTRY_NAME, REPOSITORY, aboutHtml } from '../web/src/about-view.ts';
import { GROUPS, UNRELEASED, changelogAtom, changelogHtml, inlineHtml, longDate, parseChangelog, released } from '../web/src/changelog-view.ts';
import { API_ROUTES, DOWNLOAD_HOSTS, NETWORK_TOOLS, PRIVACY_UPDATED, privacyHtml } from '../web/src/privacy-view.ts';
import { LEAVES, PAGE_META, esc } from '../web/src/views.ts';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const pkg = JSON.parse(read('../package.json'));
const facts = await agentsFacts();
const log = parseChangelog(read('../CHANGELOG.md'));
const plain = (html: string): string => html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const hrefs = (html: string): string[] => [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1]!);
const count = (n: number): string => n.toLocaleString('en-US');

// ----- Changelog -----

test('CHANGELOG.md has an entry for the version package.json is at, and it is the newest', () => {
  const [newest] = released(log);
  assert.equal(newest?.version, pkg.version, 'the newest release in CHANGELOG.md is the version in package.json: add its entry before releasing');
  assert.equal(newest?.version, VERSION);
});

test('CHANGELOG.md lists releases newest first, each once, with Unreleased at the top if it is there', () => {
  const versions = released(log).map((release) => release.version);
  assert.equal(new Set(versions).size, versions.length, 'each version once');
  const order = (version: string) => version.split('.').map(Number);
  for (let at = 1; at < versions.length; at++) {
    const [a, b] = [order(versions[at - 1]!), order(versions[at]!)];
    assert.ok(a[0]! > b[0]! || (a[0] === b[0] && (a[1]! > b[1]! || (a[1] === b[1] && a[2]! > b[2]!))), `${versions[at - 1]} comes before ${versions[at]}`);
  }
  const dates = released(log).map((release) => release.date!);
  assert.deepEqual([...dates].sort().reverse(), dates, 'the dates go back in time too');
  for (const date of dates) assert.equal(new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10), date, `${date} is a real day`);
  log.releases.forEach((release, at) => assert.ok(release.version !== UNRELEASED || at === 0, 'Unreleased comes first'));
  assert.equal(versions.at(-1), '0.1.0', 'the list goes back to the first release');
  // Plain sentences for a reader, not commit hashes.
  for (const release of log.releases) for (const group of release.groups) for (const item of group.items) {
    assert.doesNotMatch(item, /\b[0-9a-f]{7,40}\b/, `${release.version}: ${item}`);
    assert.match(item, /[.!?]$/, `${release.version}: an item is a whole sentence: ${item}`);
  }
});

test('the changelog reader refuses a file out of its form, and reads one in it', () => {
  const good = '# Changelog\n\nAbout it.\n\n## Unreleased\n\n### Added\n\n- One thing,\n  on two lines.\n\n## 1.0.0 - 2026-01-02\n\n### Changed\n\n- Two.\n\n### Fixed\n\n- Three `x<y`.\n';
  assert.deepEqual(parseChangelog(good), {
    intro: ['About it.'],
    releases: [
      { version: UNRELEASED, groups: [{ title: 'Added', items: ['One thing, on two lines.'] }] },
      { version: '1.0.0', date: '2026-01-02', groups: [{ title: 'Changed', items: ['Two.'] }, { title: 'Fixed', items: ['Three `x<y`.'] }] },
    ],
  });
  for (const [bad, why] of [
    ['# Changes\n', /starts with "# Changelog"/],
    ['# Changelog\n\n## v1.0.0\n\n### Added\n\n- A.\n', /release heading/],
    ['# Changelog\n\n## 1.0.0 - 2026-01-02\n\n### Removed\n\n- A.\n', /a group is one of/],
    ['# Changelog\n\n## 1.0.0 - 2026-01-02\n\n### Fixed\n\n- A.\n\n### Added\n\n- B.\n', /in the order/],
    ['# Changelog\n\n## 1.0.0 - 2026-01-02\n\n- A.\n', /under a group/],
    ['# Changelog\n\n## 1.0.0 - 2026-01-02\n\n### Added\n', /no items/],
    ['# Changelog\n\n## 1.0.0 - 2026-01-02\n\n### Added\n\n- A.\n\n## Unreleased\n\n### Added\n\n- B.\n', /Unreleased comes before/],
  ] as const) assert.throws(() => parseChangelog(bad), why, bad);
  assert.deepEqual(GROUPS, ['Added', 'Changed', 'Fixed']);
});

test('the Changelog page shows every release with its date and groups, and its text marked up safely', () => {
  const html = changelogHtml(log);
  const text = plain(html);
  assert.ok(html.startsWith('<div class="prose"><div class="page-head"><h1 class="tool-title">Changelog</h1><p class="lede">'));
  for (const release of log.releases) {
    assert.ok(html.includes(`<h2>${release.version}${release.date ? ` <time class="release-date" datetime="${release.date}">${longDate(release.date)}</time>` : ''}</h2>`), release.version);
    for (const group of release.groups) for (const item of group.items) assert.ok(text.includes(plain(inlineHtml(item))), item);
  }
  assert.equal(longDate('2026-12-16'), '16 December 2026');
  assert.equal(inlineHtml('Use `a<b` at https://example.com/x. Then <i>.'), 'Use <code>a&lt;b</code> at <a href="https://example.com/x">https://example.com/x</a>. Then &lt;i&gt;.');
  // The file in the build is the file in the repository.
  assert.deepEqual(JSON.parse(read('../web/src/generated/changelog.json')), log, 'web/src/generated/changelog.json is CHANGELOG.md as read now: run npm run catalog');
});

test('the Atom feed has an entry for each release, newest first, and none for Unreleased', () => {
  const feed = changelogAtom(log, 'https://gruntkit.com');
  const entries = [...feed.matchAll(/<entry>[\s\S]*?<title>Gruntkit ([^<]+)<\/title>[\s\S]*?<updated>([^<]+)<\/updated>[\s\S]*?<\/entry>/g)].map((match) => [match[1], match[2]]);
  assert.deepEqual(entries, released(log).map((release) => [release.version, `${release.date}T00:00:00Z`]));
  assert.ok(feed.startsWith('<?xml version="1.0" encoding="utf-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom">'));
  assert.ok(feed.includes(`<updated>${released(log)[0]!.date}T00:00:00Z</updated>\n  <author>`), 'the feed is as new as its newest release');
  assert.ok(feed.includes('<link rel="self" type="application/atom+xml" href="https://gruntkit.com/changelog.xml"/>'));
  // Markup inside an entry is escaped once more, as Atom's type="html" asks.
  assert.doesNotMatch(feed.replace(/<\/?(feed|title|id|link|updated|author|name|entry|content)\b[^>]*>/g, '').replace(/<\?xml[^>]*>/, ''), /</);
});

// ----- About -----

test('the About page states the registry\'s counts and what package.json, LICENSE and server.json say', () => {
  const html = aboutHtml(facts);
  const text = plain(html);
  assert.ok(text.includes(`a set of ${count(tools.length)} small, exact tools`));
  assert.ok(text.includes(`${count(facts.apps)} apps that run only in the browser`));
  assert.ok(text.includes(`it runs the ${count(tools.filter(runsRemotely).length)} tools that take text and numbers`));
  assert.ok(text.includes(`version ${pkg.version}, which needs Node.js 22 or newer`));
  assert.ok(text.includes(`under the ${pkg.license} licence`));
  assert.match(read('../LICENSE'), new RegExp(`^Copyright \\(c\\) \\d{4} ${AUTHOR}$`, 'm'), 'the author is the copyright holder LICENSE names');
  assert.ok(text.includes(`made by ${AUTHOR}`));
  assert.equal(REGISTRY_NAME, pkg.mcpName);
  assert.equal(REGISTRY_NAME, JSON.parse(read('../server.json')).name);
  assert.equal(ISSUES, pkg.bugs.url);
  assert.equal(`git+${REPOSITORY}.git`, pkg.repository.url);
  assert.equal(NPM_PACKAGE, `https://www.npmjs.com/package/${pkg.name}`);
  for (const href of ['/agents', '/privacy', '/your-data', '/changelog', REPOSITORY, ISSUES, NPM_PACKAGE, ...Object.keys(NETWORK_TOOLS).map((id) => `/${id}`)]) assert.ok(hrefs(html).includes(href), href);
  for (const line of ['npx -y gruntkit mcp', 'https://gruntkit.com/mcp', 'npx -y gruntkit <tool-id> --param value']) assert.ok(text.includes(line), line);
});

// ----- Privacy -----

test('the Privacy page names exactly the tools the registry marks as using the network', () => {
  const marked = tools.filter((tool) => usesNetwork(tool.engine));
  assert.deepEqual(Object.keys(NETWORK_TOOLS).sort(), marked.map((tool) => tool.id).sort(), 'NETWORK_TOOLS in web/src/privacy-view.ts is the tools usesNetwork marks');
  for (const tool of marked) assert.equal(NETWORK_TOOLS[tool.id]!.name, tool.name, tool.id);
  const text = plain(privacyHtml(facts));
  const words = ['None', 'One', 'Two', 'Three', 'Four', 'Five', 'Six'];
  assert.ok(text.includes(`${words[marked.length]} tools use the network:`));
  for (const tool of marked) assert.ok(text.includes(`${tool.name} ${plain(esc(NETWORK_TOOLS[tool.id]!.what))}`), tool.id);
});

test('the Privacy page names each /api/ route the site\'s Worker answers, and the hosts the local install downloads from', () => {
  const worker = read('../web/worker.js');
  const routes = new Set([...worker.matchAll(/'(\/api\/[a-z]+)'|\^\\\/api\\\/([a-z]+)/g)].map((match) => match[1] ?? `/api/${match[2]}`));
  assert.deepEqual([...routes].sort(), Object.keys(API_ROUTES).sort());
  const text = plain(privacyHtml(facts));
  for (const route of routes) assert.ok(text.includes(route), route);
  assert.match(read('../src/node/on-demand.ts'), new RegExp(`\`https://${DOWNLOAD_HOSTS.libraries.replace(/\./g, '\\.')}/\\$\\{name\\}`));
  assert.equal(new URL(VENDOR_ORIGIN).host, DOWNLOAD_HOSTS.files);
  assert.equal(new URL(MODELS_ORIGIN).host, DOWNLOAD_HOSTS.files);
  assert.ok(text.includes(`(${DOWNLOAD_HOSTS.libraries})`) && text.includes(`from ${DOWNLOAD_HOSTS.files}`));
});

test('the Privacy page\'s claims about logging hold: no logs turned on, none written by the code', () => {
  for (const file of ['../wrangler.jsonc', '../wrangler.mcp.jsonc']) {
    assert.doesNotMatch(read(file), /"(observability|logpush|tail_consumers|logs)"/, `${file} turns on no Cloudflare logging, as the Privacy page says`);
  }
  for (const file of ['../web/worker.js', '../src/mcp-http.ts', '../src/mcp-worker.ts']) assert.doesNotMatch(read(file), /\bconsole\./, `${file} writes no log`);
  // The MCP server's one line to the console is an error, and only when GRUNTKIT_DEBUG=1 is set on the machine running it.
  for (const line of read('../src/mcp-server.ts').split('\n').filter((each) => /\bconsole\./.test(each))) assert.match(line, /GRUNTKIT_DEBUG === '1'/);
  const text = plain(privacyHtml(facts));
  for (const [title, said] of LEAVES) assert.ok(text.includes(`${title} ${said}`), title);
  assert.ok(text.includes(`Last updated ${longDate(PRIVACY_UPDATED)}.`));
  assert.ok(text.includes(`It runs ${count(facts.remoteTools)} of the ${count(facts.tools)} tools`));
  for (const href of ['/your-data', '/changelog', 'https://github.com/jagjeetdhaliwal/gruntkit/issues']) assert.ok(hrefs(privacyHtml(facts)).includes(href), href);
});

test('llms.txt links the About, Changelog and Privacy pages, each under its own title', () => {
  const llms = buildLlmsTxt();
  for (const path of ['about', 'changelog', 'privacy'] as const) {
    assert.ok(llms.includes(`(https://gruntkit.com/${path}): `), path);
    assert.ok(PAGE_META[path].title.endsWith(' · Gruntkit'), path);
  }
});

test('the About, Changelog and Privacy pages run no sentences together', () => {
  // A full stop with no space after it ("what.To") once slipped into the Privacy page when a sentence was taken out.
  for (const [name, html] of [['about', aboutHtml(facts)], ['changelog', changelogHtml(log)], ['privacy', privacyHtml(facts)]] as const) {
    assert.doesNotMatch(plain(html.replace(/<\/(p|li|h[1-3]|time)>/g, ' ')), /[a-z)][.,;:][A-Z]/, name);
  }
});
