// /llms.txt is a short index in the llms.txt format (https://llmstxt.org) and /llms-full.txt has the line for each
// tool. These check the shape of both, that the index stays small, and that every address in it is one the site
// builds. test/browser/static.spec.ts checks the same addresses against the built site.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { LICENCE, NODE_RANGE, VERSION, appCount, buildLlmsFullTxt, buildLlmsTxt, nodeRequirement, sectionCounts } from '../src/catalog.ts';
import { SECTIONS, listedIds } from '../src/taxonomy.ts';
import { tools } from '../src/tools.ts';

const SITE = 'https://gruntkit.com';
const llms = buildLlmsTxt();
const full = buildLlmsFullTxt();
const count = (n: number) => n.toLocaleString('en-US');

/** The pages and files the build writes that llms.txt may link to: each tool's page, each section's, and the ones named. */
const built = new Set([...tools.map((tool) => tool.id), ...SECTIONS.map((section) => section.slug), 'agents', 'your-data', 'privacy', 'about', 'changelog', 'catalog.json', 'llms-full.txt']);
const links = (text: string): string[] => [...text.matchAll(/\]\(([^)\s]+)\)/g)].map((match) => match[1]!);
/** The file split at its H2 headings: what comes before the first, then each section's title and lines. */
function sections(text: string): { head: string[]; parts: { title: string; lines: string[] }[] } {
  const head: string[] = [];
  const parts: { title: string; lines: string[] }[] = [];
  for (const line of text.split('\n')) {
    if (line.startsWith('## ')) parts.push({ title: line.slice(3), lines: [] });
    else (parts.at(-1)?.lines ?? head).push(line);
  }
  return { head, parts };
}

test('package.json has the licence and the Node.js range that llms.txt states', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(LICENCE, pkg.license, 'LICENCE in src/catalog.ts must be the "license" in package.json');
  assert.equal(NODE_RANGE, pkg.engines.node, 'NODE_RANGE in src/catalog.ts must be engines.node in package.json');
  assert.equal(nodeRequirement('>=22'), '22 or newer');
  assert.equal(nodeRequirement('^22.3 || >=24'), '^22.3 || >=24', 'a range it cannot word is shown as written');
  assert.ok(llms.includes(`version ${VERSION}, under the ${pkg.license} licence. It needs Node.js ${nodeRequirement(pkg.engines.node)}.`));
});

test('llms.txt is a small index: a title, a summary, how to install, then three sections of links', () => {
  // Small enough for an agent to read whole. With a line for each tool it was 266 kB.
  assert.ok(Buffer.byteLength(llms) < 15_000, `llms.txt is ${Buffer.byteLength(llms)} bytes`);

  const { head, parts } = sections(llms);
  // The format: an H1, a summary in a blockquote, then anything but headings until the first H2.
  assert.equal(head[0], '# Gruntkit');
  assert.equal(head[1], '');
  assert.match(head[2]!, /^> Small, exact utilities for AI agents/);
  assert.equal(llms.split('\n').filter((line) => /^# /.test(line)).length, 1, 'one H1');
  assert.deepEqual(head.filter((line, at) => at > 0 && line.startsWith('#')), [], 'no heading between the title and the first section');
  // The count says what it counts: tools an agent can call, and apart from them the apps that only a browser runs.
  assert.ok(head[2]!.includes(`${count(tools.length)} tools`) && head[2]!.includes(`${count(appCount())} apps that run only in the browser`), head[2]);
  for (const line of ['npx -y gruntkit mcp', 'claude mcp add gruntkit -- npx -y gruntkit mcp', 'npx -y gruntkit search <words>', 'npx -y gruntkit describe <tool-id>', 'npx -y gruntkit <tool-id> --param value']) {
    assert.ok(head.some((each) => each.startsWith('- ') && each.includes(`\`${line}\``)), `the install lines include: ${line}`);
  }

  assert.deepEqual(parts.map((part) => part.title), ['Start here', 'Tools by section', 'Featured tools']);
  for (const part of parts) {
    // Each section is a list of links, each with a line about its target; at most one short paragraph comes first.
    const lines = part.lines.filter(Boolean);
    const prose = lines.filter((line) => !line.startsWith('- '));
    assert.ok(prose.length <= 1 && (prose.length === 0 || lines[0] === prose[0]), `${part.title}: one paragraph at most, before the list`);
    for (const line of lines.filter((each) => each.startsWith('- '))) assert.match(line, /^- \[[^\]]+\]\(https:\/\/gruntkit\.com\/[^)\s]+\): \S/, line);
  }
});

test('every link in llms.txt is an absolute address of a page or file the site builds', () => {
  const all = links(llms);
  assert.ok(all.length >= 4 + SECTIONS.length);
  for (const url of all) {
    assert.ok(url.startsWith(`${SITE}/`), `${url} is absolute and on the site`);
    assert.ok(built.has(url.slice(SITE.length + 1)), `${url} is a page or file the build writes`);
  }
  assert.equal(new Set(all).size, all.length, 'no address is listed twice');
  const start = sections(llms).parts[0]!.lines.flatMap(links);
  assert.deepEqual(start, [`${SITE}/agents`, `${SITE}/catalog.json`, `${SITE}/llms-full.txt`, `${SITE}/your-data`, `${SITE}/privacy`, `${SITE}/about`, `${SITE}/changelog`]);
});

test('llms.txt lists each section with its own counts, and features only what the taxonomy features', () => {
  const [, bySection, featured] = sections(llms).parts;
  const counted = sectionCounts();
  // Tools and apps are counted apart; together they are everything the taxonomy lists.
  assert.equal(counted.reduce((total, section) => total + section.tools, 0), tools.length);
  assert.equal(counted.reduce((total, section) => total + section.apps, 0), appCount());
  assert.equal(tools.length + appCount(), listedIds().length);
  // A section holds one registry category, so its tools are that category's: the count is also what a search of the category finds.
  for (const section of counted) assert.equal(section.tools, tools.filter((tool) => tool.category === section.category).length, section.slug);

  const rows = bySection!.lines.filter((line) => line.startsWith('- '));
  assert.deepEqual(rows.flatMap(links), SECTIONS.map((section) => `${SITE}/${section.slug}`));
  rows.forEach((row, at) => {
    const section = counted[at]!;
    const size = `${count(section.tools)} tools${section.apps ? `, plus ${count(section.apps)} browser-only app${section.apps === 1 ? '' : 's'}` : ''}.`;
    assert.equal(row, `- [${section.heading}](${SITE}/${section.slug}): ${section.blurb} ${size}`);
  });

  // Featured tools are the ones each section's page features, in that order, less the apps (which no agent can call).
  const ids = new Set(tools.map((tool) => tool.id));
  const expected = SECTIONS.flatMap((section) => section.featured.map((item) => item.id)).filter((id) => ids.has(id));
  assert.ok(expected.length >= SECTIONS.length);
  assert.deepEqual(featured!.lines.filter((line) => line.startsWith('- ')).flatMap(links), expected.map((id) => `${SITE}/${id}`));
  for (const id of expected) assert.ok(featured!.lines.some((line) => line.includes(`\`${id}\``)), `${id} is named by the id to call it by`);
});

test('llms-full.txt has one line for each tool, with its id, its page and its description', () => {
  const { head, parts } = sections(full);
  assert.equal(head[0], '# Gruntkit: every tool');
  assert.match(head[2]!, /^> /);
  assert.ok(head[2]!.includes(`${count(tools.length)} tools`));
  assert.deepEqual(parts.map((part) => part.title), ['Tools']);
  const rows = parts[0]!.lines.filter(Boolean);
  assert.equal(rows.length, tools.length);
  rows.forEach((row, at) => {
    const tool = tools[at]!;
    assert.equal(row, `- [\`${tool.id}\`](${SITE}/${tool.id}): ${tool.description}`);
  });
  // A description is one line, or the list would break.
  assert.equal(full.split('\n').filter((line) => line.startsWith('- [`')).length, tools.length);
  assert.ok(links(llms).includes(`${SITE}/llms-full.txt`), 'the index links to it');
});

test('the README counts tools and browser-only apps apart, as the registry and the taxonomy have them', async () => {
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
  // When this fails, tools or apps were added or removed: change the sentence near the top of README.md.
  assert.ok(readme.includes(`There are ${count(tools.length)} tools, plus ${count(appCount())} apps that run only in the browser.`),
    `README.md should say: There are ${count(tools.length)} tools, plus ${count(appCount())} apps that run only in the browser.`);
});
