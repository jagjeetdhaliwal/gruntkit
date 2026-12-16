import { inputSchema } from './registry.ts';
import { aliases } from './aliases.ts';
import { SECTIONS, listedIds } from './taxonomy.ts';
import { tools } from './tools.ts';
import { REMOTE_URL, runsRemotely } from './remote.ts';

export const VERSION = '0.6.1';
/** The licence and the Node.js range in package.json. test/llms.test.ts keeps them equal to it, as test/version.test.ts does VERSION. */
export const LICENCE = 'MIT';
export const NODE_RANGE = '>=22';

const SITE = 'https://gruntkit.com';
const count = (n: number): string => n.toLocaleString('en-US');

/** The machine-readable list of every tool: what agents and the site read. */
export function buildCatalog() {
  return {
    name: 'gruntkit',
    version: VERSION,
    homepage: SITE,
    tools: tools.map((tool) => ({
      id: tool.id,
      name: tool.name,
      description: tool.description,
      category: tool.category,
      keywords: tool.keywords,
      engine: tool.engine.id,
      ...(tool.engine.outputsFiles ? { outputsFiles: true } : {}),
      inputSchema: inputSchema(tool),
    })),
    // Other names each tool answers to; `preset` holds the arguments an alias implies.
    aliases: aliases.filter((alias) => !alias.app).map(({ id, name, target, preset }) => ({ id, name, tool: target, ...(preset ? { preset } : {}) })),
  };
}

/**
 * How many of a section's entries are tools (in this registry, so callable over MCP and the command line) and how
 * many are apps, which run only in the browser. The website's own counts ("1323 free tools") add the two together.
 */
export interface SectionCount { slug: string; title: string; heading: string; blurb: string; category: string; tools: number; apps: number }
export function sectionCounts(): SectionCount[] {
  const ids = new Set(tools.map((tool) => tool.id));
  return SECTIONS.map(({ slug, title, heading, blurb, category, groups }) => {
    const listed = groups.flatMap((group) => group.items.map((item) => item.id));
    const here = listed.filter((id) => ids.has(id)).length;
    return { slug, title, heading, blurb, category, tools: here, apps: listed.length - here };
  });
}

/** The browser-only apps: what the taxonomy lists beyond the registry's tools. */
export const appCount = (): number => listedIds().length - tools.length;

/** "146 tools, plus 6 browser-only apps", or just the tools where a section has no apps. */
const sectionSize = (section: SectionCount): string =>
  `${count(section.tools)} tools${section.apps ? `, plus ${count(section.apps)} browser-only app${section.apps === 1 ? '' : 's'}` : ''}`;

/** ">=22" as "22 or newer"; any other range is shown as written. */
export const nodeRequirement = (range: string): string => range.replace(/^>=\s*(\d+)$/, '$1 or newer');

/**
 * /llms.txt: a short index for an agent that has just met the site (https://llmstxt.org, v2.1). A title, a summary
 * in a blockquote, how to install and call the tools, then sections of links, each with a line about its target.
 * Every link is an absolute address of a page or file the site serves (test/llms.test.ts checks them against the
 * registry and the taxonomy; test/browser/static.spec.ts against the built site). The line for each tool is in
 * /llms-full.txt, which this file links to: listing all of them here made it too large to read whole.
 */
export function buildLlmsTxt(): string {
  const byId = new Map(tools.map((tool) => [tool.id, tool]));
  const sections = sectionCounts();
  // The pair each section's page features, where it is a tool an agent can call (some are browser-only apps).
  const featured = SECTIONS.flatMap((section) => section.featured).filter((item) => byId.has(item.id));
  const lines = [
    '# Gruntkit',
    '',
    `> Small, exact utilities for AI agents: ${count(tools.length)} tools for mechanical work that language models are unreliable at, such as hashing, encoding, counting, diffing, converting, and work on PDF, image, audio and video files. Each tool can be called over MCP, from the command line, and in the browser at ${SITE}/<tool-id>. The website also has ${count(appCount())} apps that run only in the browser.`,
    '',
    `Gruntkit is the npm package \`gruntkit\`, version ${VERSION}, under the ${LICENCE} licence. It needs Node.js ${nodeRequirement(NODE_RANGE)}. Tools run on the machine that calls them, or on gruntkit.com through the hosted MCP server below.`,
    '',
    '- MCP server (stdio): `npx -y gruntkit mcp`. It lists three tools: `search_tools`, `describe_tool` and `run_tool`. Add `--all` to list every tool directly, or `--tools id,id` to list chosen ones.',
    '- Claude Code: `claude mcp add gruntkit -- npx -y gruntkit mcp`',
    `- Hosted MCP server, nothing to install (Streamable HTTP): \`${REMOTE_URL}\`. It lists the same three tools and runs the ${count(tools.filter(runsRemotely).length)} tools that take text and numbers; the arguments of a run are sent to gruntkit.com, processed there and not stored. Tools that read or write files run only in the local install. Claude Code: \`claude mcp add --transport http gruntkit ${REMOTE_URL}\``,
    '- Find a tool from a shell: `npx -y gruntkit search <words>`',
    '- See a tool\'s parameters: `npx -y gruntkit describe <tool-id>`',
    '- Run a tool: `npx -y gruntkit <tool-id> --param value` (add `--json` for structured output)',
    '',
    '## Start here',
    '',
    `- [For agents](${SITE}/agents): How to add the MCP server to each client, a worked session, what the tools guarantee, their limits and licences.`,
    `- [catalog.json](${SITE}/catalog.json): Every tool as JSON: id, name, description, category, keywords and a JSON Schema for its input.`,
    `- [llms-full.txt](${SITE}/llms-full.txt): One line for each of the ${count(tools.length)} tools: its id, its page and what it does.`,
    `- [Your data](${SITE}/your-data): What the website keeps in the browser, and the few things that leave the device.`,
    `- [Privacy](${SITE}/privacy): What each part of Gruntkit does with your data: the website, the hosted MCP server and the local install.`,
    `- [About](${SITE}/about): What Gruntkit is, who it is for, and who makes it.`,
    `- [Changelog](${SITE}/changelog): What changed in each release, newest first.`,
    '',
    '## Tools by section',
    '',
    `Each page lists its tools by job. A tool's own page is ${SITE}/<tool-id>.`,
    '',
    ...sections.map((section) => `- [${section.heading}](${SITE}/${section.slug}): ${section.blurb} ${sectionSize(section)}.`),
    '',
    '## Featured tools',
    '',
    'The tools that the section pages feature, each with the id to call it by.',
    '',
    ...featured.map((item) => `- [${byId.get(item.id)!.name}](${SITE}/${item.id}): \`${item.id}\`. ${byId.get(item.id)!.description}`),
    '',
  ];
  return lines.join('\n');
}

/** /llms-full.txt: every tool on a line of its own, with its page. */
export function buildLlmsFullTxt(): string {
  const lines = [
    '# Gruntkit: every tool',
    '',
    `> The ${count(tools.length)} tools of Gruntkit, one to a line: the id to call it by, its page on the website, and what it does. ${SITE}/llms.txt is the short index, and ${SITE}/catalog.json has each tool's input as a JSON Schema.`,
    '',
    '- Run one over MCP: start `npx -y gruntkit mcp`, then call `run_tool` with the id and its arguments.',
    '- Run one from a shell: `npx -y gruntkit <tool-id> --param value` (add `--json` for structured output)',
    '- See a tool\'s parameters: `npx -y gruntkit describe <tool-id>`',
    '',
    '## Tools',
    '',
    ...tools.map((tool) => `- [\`${tool.id}\`](${SITE}/${tool.id}): ${tool.description}`),
    '',
  ];
  return lines.join('\n');
}
