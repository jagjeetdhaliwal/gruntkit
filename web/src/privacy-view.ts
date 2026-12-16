// The "Privacy" page (/privacy) as one string of HTML. scripts/prerender.ts writes it into the page built ahead of
// time and web/src/pages.ts draws it in the browser, both from the same figures (agents-facts.json), so the two
// are the same page.
//
// Every statement is about what the code and its configuration do, and test/site-pages.test.ts holds the parts that
// can drift to the code: NETWORK_TOOLS has exactly the tools the registry marks as using the network (usesNetwork in
// src/registry.ts), each /api/ route web/worker.js answers is named here, and the hosts the local install downloads
// from are those src/node/ names. "What leaves your device" is LEAVES in web/src/views.ts, the same list the Your
// data page shows. Neither wrangler.jsonc nor wrangler.mcp.jsonc turns on Cloudflare's Workers Logs or any other
// logging, and the code writes no log of requests; if that changes, this page changes with it.
import type { AgentsFacts } from './agents-view.ts';
import { LEAVES, esc } from './views.ts';

/** The day this page last changed what it says. */
export const PRIVACY_UPDATED = '2026-12-16';

/**
 * The tools that use the network, by id, with where each sends what. On the website the request goes from the
 * browser; from the command line or the local MCP server, from your machine; on the hosted server, from gruntkit.com.
 */
export const NETWORK_TOOLS: Record<string, { name: string; what: string }> = {
  'currency-converter': { name: 'Currency Converter', what: 'fetches a table of exchange rates from gruntkit.com, which gets it from Frankfurter. The request names the table, never an amount.' },
  'historical-exchange-rates': { name: 'Historical Exchange Rates', what: 'fetches one day’s table of exchange rates the same way.' },
  'currency-chart': { name: 'Currency Chart', what: 'fetches one currency’s history of rates the same way.' },
  'password-strength-checker': { name: 'Password Strength Checker', what: 'only when you ask it to check against known breaches: it sends the first 5 characters of the password’s SHA-1 hash to Have I Been Pwned’s Pwned Passwords (the website and the hosted server ask it through gruntkit.com), and looks for the rest of the hash in the list that comes back. The password never leaves.' },
};

/** The /api/ routes of web/worker.js, each with what it is for. */
export const API_ROUTES: Record<string, string> = {
  '/api/search': 'search suggestions for a job described in words',
  '/api/rates': 'exchange-rate tables, from Frankfurter',
  '/api/pwned': 'the breach check’s lists of hashes, from Have I Been Pwned',
};

/** Hosts the command line and the local MCP server download from (src/node/on-demand.ts, vendor-files.ts, language.ts). */
export const DOWNLOAD_HOSTS = { libraries: 'registry.npmjs.org', files: 'gruntkit.com' } as const;

const NUMBER_WORDS = ['None', 'One', 'Two', 'Three', 'Four', 'Five', 'Six'];
const ISSUES = 'https://github.com/jagjeetdhaliwal/gruntkit/issues';
const code = (text: string): string => `<code>${esc(text)}</code>`;
const link = (href: string, text: string): string => `<a href="${esc(href)}">${esc(text)}</a>`;
const list = (items: string[]): string => `<ul class="leaves">${items.map((each) => `<li>${each}</li>`).join('')}</ul>`;
const longDay = (day: string): string => {
  const [year, month, date] = day.split('-').map(Number);
  return `${date} ${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][month! - 1]} ${year}`;
};

export function privacyHtml(facts: AgentsFacts): string {
  const network = Object.entries(NETWORK_TOOLS).map(([id, tool]) => `<strong>${link(`/${id}`, tool.name)}</strong> ${esc(tool.what)}`);
  return `<div class="prose"><div class="page-head"><h1 class="tool-title">Privacy</h1>`
    + '<p class="lede">Gruntkit has no accounts, no analytics, no ads and no cookies. On the website and in the local install, the tools run on your own device. The hosted MCP server runs tools on gruntkit.com and keeps nothing you send it. This page says exactly what goes where.</p></div>'
    + `<p class="note">Last updated <time datetime="${PRIVACY_UPDATED}">${longDay(PRIVACY_UPDATED)}</time>. What changes is listed in the ${link('/changelog', 'changelog')}.</p>`

    + '<h2>On this website</h2>'
    + `<p>Each tool runs in your browser. What you type into a tool and the files you open in it stay on your device: they are not uploaded, and no server of ours sees them. The pages load no analytics, advertising or other third-party scripts, and all of their files, fonts included, come from gruntkit.com. Our code sets no cookies.</p>`
    + `<p>${NUMBER_WORDS[network.length] ?? network.length} tools use the network:</p>${list(network)}`
    + `<p>No other tool sends what you give it. Everything that can leave your device while you use the site, each only when you start it:</p>`
    + `<ul class="leaves">${LEAVES.map(([title, text]) => `<li><strong>${esc(title)}</strong> ${esc(text)}</li>`).join('')}</ul>`

    + '<h2>What this browser keeps</h2>'
    + `<p>The site keeps a few things in your browser’s own storage so it remembers you: your theme, the tools you opened recently, your favourites, and what you made in apps such as the whiteboard or the to-do list. AI models and engines that a tool downloads are kept in the browser’s cache, so they are downloaded once. None of it is sent anywhere. ${link('/your-data', 'Your data')} lists every item, shows its size, and erases any of it or all of it.</p>`
    + '<p>Each page you open is also kept, with the files it used, so it opens again without a connection. The copies are of the site’s own pages and files, never of what you type or open. Your data has a switch that deletes them and keeps no more.</p>'

    + '<h2>The hosted MCP server</h2>'
    + `<p>An AI agent connected to ${code('https://gruntkit.com/mcp')} sends the arguments of each run to gruntkit.com, where the tool runs and the result goes back in the reply. The code processes them only to answer that request: it does not store them or write them to a log, and there are no accounts or sessions. It runs ${facts.remoteTools.toLocaleString('en-US')} of the ${facts.tools.toLocaleString('en-US')} tools, those that take text and numbers; tools that read or write files run only in the local install.</p>`
    + '<p>To stop runaway loops, each IP address may make a set number of requests a minute. The address is the key of a counter that Cloudflare’s rate limiting keeps for that minute; the server does not record it anywhere else.</p>'
    + '<p>The currency tools and the breach check work there as they do on the website: the server fetches the rate table or the list of hashes from the site’s own routes, which ask Frankfurter or Have I Been Pwned.</p>'

    + '<h2>The command line and the local MCP server</h2>'
    + `<p>${code('npx -y gruntkit')} and ${code('npx -y gruntkit mcp')} run on your machine, and nothing you give a tool is sent anywhere, except by the tools above that use the network. The command line asks gruntkit.com for exchange rates and asks Have I Been Pwned directly for a breach check.</p>`
    + `<p>Some tools need a large library or model that is not in the npm package. The first time one is needed it is downloaded, libraries from the npm registry (${esc(DOWNLOAD_HOSTS.libraries)}) and models and other large files from ${esc(DOWNLOAD_HOSTS.files)}, checked against a hash pinned in Gruntkit, and kept in a cache folder on your machine. Those requests name the file, never your input. ${code('GRUNTKIT_NO_DOWNLOAD=1')} forbids them.</p>`

    + '<h2>Our host</h2>'
    + `<p>Cloudflare hosts the website and the MCP server. Like any host, it handles each request, with your IP address and the address asked for. Our Workers do not turn on Cloudflare’s request logs, and our code keeps no record of who asked for what. The site’s own routes also count requests by IP address for a minute, in the Worker’s memory, to turn away scripts that ask too often. To answer repeated requests quickly, the site’s own routes keep their answers in Cloudflare’s cache: search suggestions by the words searched and breach-check lists by the 5 characters asked for, each for up to a day, and rate tables by the table, a past day’s for up to 30 days. The routes are ${Object.keys(API_ROUTES).map((route) => `${code(route)} (${esc(API_ROUTES[route]!)})`).join(', ')}. Cloudflare’s own handling is in ${link('https://www.cloudflare.com/privacypolicy/', 'its privacy policy')}.</p>`

    + '<h2>Questions</h2>'
    + `<p>Ask, or report anything this page gets wrong, in ${link(ISSUES, 'the GitHub issues')}. The code behind every statement here is public in ${link('https://github.com/jagjeetdhaliwal/gruntkit', 'the repository')}.</p>`
    + '</div>';
}
