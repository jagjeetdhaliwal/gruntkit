// The "About" page (/about) as one string of HTML. scripts/prerender.ts writes it into the page built ahead of time
// and web/src/pages.ts draws it in the browser, both from the same figures (web/src/generated/agents-facts.json,
// written by `npm run catalog`), so the two are the same page. Every count comes from those figures; the rest is
// what package.json, LICENSE, server.json and the plugins already say in public. test/site-pages.test.ts checks them.
import type { AgentsFacts } from './agents-view.ts';
import { NETWORK_TOOLS } from './privacy-view.ts';
import { esc } from './views.ts';

export const REPOSITORY = 'https://github.com/jagjeetdhaliwal/gruntkit';
export const ISSUES = `${REPOSITORY}/issues`;
export const NPM_PACKAGE = 'https://www.npmjs.com/package/gruntkit';
/** The server's name in the MCP Registry: mcpName in package.json and name in server.json. */
export const REGISTRY_NAME = 'com.gruntkit/gruntkit';
/** The copyright holder named in LICENSE. */
export const AUTHOR = 'Jagjeet Dhaliwal';

const count = (value: number): string => value.toLocaleString('en-US');
const code = (text: string): string => `<code>${esc(text)}</code>`;
const link = (href: string, text: string): string => `<a href="${esc(href)}">${esc(text)}</a>`;
const list = (items: string[]): string => `<ul class="leaves">${items.map((each) => `<li>${each}</li>`).join('')}</ul>`;
const point = (lead: string, html: string): string => `<strong>${esc(lead)}</strong> ${html}`;

export function aboutHtml(facts: AgentsFacts): string {
  const network = Object.entries(NETWORK_TOOLS).map(([id, tool]) => link(`/${id}`, tool.name));
  const ways = [
    point('The website.', `Every tool has a page at gruntkit.com, and runs in your browser when you use it there. The site also has ${count(facts.apps)} apps that run only in the browser, such as editors, recorders and timers.`),
    point('The MCP server.', `An AI agent can call every tool over the Model Context Protocol. ${code('npx -y gruntkit mcp')} runs the server on your own machine. The same server is hosted at ${code('https://gruntkit.com/mcp')} for clients that take a URL, with nothing to install; it runs the ${count(facts.remoteTools)} tools that take text and numbers. ${link('/agents', 'For agents')} shows how to connect each client.`),
    point('The command line.', `${code('npx -y gruntkit <tool-id> --param value')} runs any tool from a shell, and ${code('--json')} gives a result a program can read.`),
  ];
  const privacy = [
    point('On the website,', 'the tools run in your browser. What you type and the files you open are not uploaded.'),
    point('From the command line or the local MCP server,', 'the tools run on your machine.'),
    point('On the hosted MCP server,', 'the arguments of a run are sent to gruntkit.com, processed there to answer the request, and not stored.'),
    point('A few tools use the network', `wherever they run: ${network.slice(0, -1).join(', ')} and ${network.at(-1)}, which fetch exchange rates or check a password’s hash against known breaches, and say so.`),
  ];
  const open = [
    `The source is public at ${link(REPOSITORY, 'github.com/jagjeetdhaliwal/gruntkit')}, under the ${esc(facts.licence)} licence.`,
    `It is the npm package ${link(NPM_PACKAGE, 'gruntkit')}, version ${esc(facts.version)}, which needs Node.js ${esc(facts.node)}. ${link('/changelog', 'The changelog')} lists what each release changed.`,
    `The MCP server is listed in the MCP Registry as ${code(REGISTRY_NAME)}, and installs into Claude Code as a plugin from the repository.`,
  ];
  return `<div class="prose"><div class="page-head"><h1 class="tool-title">About Gruntkit</h1>`
    + `<p class="lede">Gruntkit is a set of ${count(facts.tools)} small, exact tools for mechanical work: hashing, encoding, counting, diffing, converting formats and units, date and number arithmetic, and work on PDF, image, audio and video files. Each tool gives the same answer on this website, to an AI agent over MCP, and on the command line.</p></div>`
    + '<h2>Who it is for</h2>'
    + '<p>People who need a quick job done, such as merging two PDFs, shrinking a photo or checking a hash, without signing up or sending their files to a server. And AI agents, with the people who build them: language models are unreliable at exact work like counting, hashing or date arithmetic, so an agent can call a tool for the answer instead of working it out.</p>'
    + `<h2>Three ways to use it</h2>${list(ways)}`
    + `<h2>Your data</h2>${list(privacy)}<p>There are no accounts, analytics or ads. ${link('/privacy', 'Privacy')} says exactly what goes where, and ${link('/your-data', 'Your data')} lists what this browser keeps and erases it.</p>`
    + '<h2>Offline</h2><p>A page you have used here opens again without a connection, with the files its tool needed, and the tools that use no network then work offline. The command line and the local MCP server work offline too, once any large library a tool needs has been downloaded.</p>'
    + `<h2>Open source</h2>${list(open)}`
    + `<h2>Who makes it</h2><p>Gruntkit is made by ${esc(AUTHOR)}, who holds its copyright and publishes it under the ${esc(facts.licence)} licence.</p>`
    + `<h2>Report a problem</h2><p>A wrong answer, a page that does not work, or a tool you would like: open an issue on ${link(ISSUES, 'GitHub')}. Say which tool, what you gave it, and what you expected.</p>`
    + '</div>';
}
