// The "For agents" page (/agents) as one string of HTML. scripts/prerender.ts writes it into the page built
// ahead of time and web/src/pages.ts draws it in the browser, both from the same figures
// (web/src/generated/agents-facts.json, which `npm run catalog` writes from scripts/agents-facts.ts), so the two
// show the same page: test/browser/pages.spec.ts compares them. The browser adds only the Copy buttons.
//
// Every number comes from those figures. Every command and config block was checked against the client's own
// documentation on the date given below, and the session under "One job from start to finish" is re-run by
// test/mcp.test.ts, which fails when the server's replies stop matching what is printed here.
import { BASIC_PITCH, KOKORO, MISAKI, SPLEETER } from '../../src/engines/audio-ai/models.ts';
import { FONTTOOLS_VERSION } from '../../src/engines/design/fonttools-version.ts';
import { DJVUJS_SOURCE, DJVUJS_VERSION } from '../../src/engines/djvu/version.ts';
import { LIBREDWG_SOURCE, LIBREDWG_VERSION, SOUNDFONT_CREDIT, SOUNDFONT_LICENCE_URL } from '../../src/engines/heavy/vendor.ts';
import { PANDOC_SOURCE, PANDOC_VERSION } from '../../src/engines/pandoc/version.ts';
import { MODELS, TOOL_MODELS, modelMegabytes, type AiModel } from '../../src/engines/vision-ai/models.ts';
import { ANTHROPIC_RATE_LIMIT_PER_MINUTE, MAX_BODY_BYTES, MAX_REPLY_BYTES, PREVIEW_CHARS, RATE_LIMIT_PER_MINUTE, REMOTE_URL } from '../../src/remote.ts';
import { esc } from './views.ts';

/** What scripts/agents-facts.ts works out for this page from package.json, the registry, the taxonomy and the MCP server. */
export interface AgentsFacts {
  /** package.json: version, licence, and the Node.js it needs ("22 or newer"). */
  version: string;
  licence: string;
  node: string;
  /** Tools in the registry (what MCP and the command line offer), and the apps that run only in the browser. */
  tools: number;
  apps: number;
  /** Each section of the site: the registry category it holds, and how many of its entries are tools and apps. */
  sections: { slug: string; title: string; category: string; tools: number; apps: number }[];
  /** Tools with a file parameter, and tools that write files. */
  takeFiles: number;
  writeFiles: number;
  /** Worked examples over all tools. */
  examples: number;
  /** Tools the hosted server at gruntkit.com/mcp runs (src/remote.ts); the rest run only in the local install. */
  remoteTools: number;
  /** Bytes of the server's answer to tools/list: with the three lookup tools (the default), and with --all. */
  listing: { lookup: number; all: number };
  catalogBytes: number;
  /** The FFmpeg the website runs (web/src/media-info.ts): its release, the ffmpeg.wasm core built from it, and the source of each. */
  ffmpeg: { version: string; source: string; core: string; coreSource: string };
  /** Versions of the libraries a tool downloads from the npm registry when it first needs one (src/node/on-demand.ts). */
  versions: { assimpjs: string; occt: string; rnnoise: string; spessasynth: string; onnxruntime: string; pyodide: string };
}

/**
 * The Claude Code plugin installs from the public GitHub repository (github.com/jagjeetdhaliwal/gruntkit), so the
 * page shows its two lines (README, "Install as a Claude Code plugin"). Both were run against the repository on
 * 16 Dec 2026. Set this to false if the repository ever stops being public.
 */
export const PLUGIN_REPO_PUBLIC: boolean = true;

/**
 * Bytes of the --all listing to one token, by OpenAI's o200k_base tokenizer: 1,397,171 bytes were 331,804 tokens
 * (version 0.5.2, gpt-tokenizer 4.1.0; cl100k_base counted 326,137). The page turns the listing's current size into
 * tokens at this rate and says so. To measure again: node scripts/measure-mcp-listing.ts <tokenizer module>.
 */
export const BYTES_PER_TOKEN = 4.2;

/**
 * One job as three calls, captured from `node src/cli.ts mcp` over stdio: the params of each tools/call request
 * and the text of the reply, whole. test/mcp.test.ts makes the same calls and compares.
 */
export const TRANSCRIPT: { params: { name: string; arguments: Record<string, unknown> }; text: string }[] = [
  {
    params: { name: 'search_tools', arguments: { query: 'sha256 hash', limit: 3 } },
    text: 'hash-sha256: Compute the SHA-256 digest of text, as hex.\nfile-hash: Compute the MD5, SHA-1, SHA-256, SHA-384, SHA-512 or CRC-32 checksum of one or more files as lower-case hex in the "<checksum>  <name>" layout of sha256sum, and optionally verify it against an expected value.',
  },
  {
    params: { name: 'describe_tool', arguments: { tool: 'hash-sha256' } },
    text: `{
  "tool": "hash-sha256",
  "name": "SHA-256 Hash Generator",
  "description": "Compute the SHA-256 digest of text, as hex.",
  "category": "security",
  "arguments": {
    "type": "object",
    "properties": {
      "input": {
        "type": "string",
        "description": "Text to hash (as UTF-8 bytes)."
      }
    },
    "required": [
      "input"
    ],
    "additionalProperties": false
  },
  "examples": [
    {
      "arguments": {
        "input": "hello"
      },
      "result": "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
    }
  ]
}`,
  },
  {
    params: { name: 'run_tool', arguments: { tool: 'hash-sha256', arguments: { input: 'hello' } } },
    text: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
  },
];

// ----- how each client is told to start the server -----
// Checked on 2026-12-15 against:
//   Claude Code      https://code.claude.com/docs/en/mcp ("claude mcp add [options] <name> -- <command> [args...]")
//   mcpServers       https://modelcontextprotocol.io/docs/develop/connect-local-servers (Claude Desktop's claude_desktop_config.json)
//                    and https://code.claude.com/docs/en/mcp (.mcp.json: an entry with no "type" is a stdio server)
//   Cursor           https://cursor.com/docs/mcp, which now redirects to https://docs.grok.com/build/agents-window/mcp: the
//                    page calls the product Grok Build and keeps the .cursor/mcp.json paths. Its table of fields says
//                    "type" is required for a stdio server, though its own examples leave it out, so it is given.
//   VS Code          https://code.visualstudio.com/docs/agents/reference/mcp-configuration ("Portable configuration":
//                    mcpServers with "type" and "tools"; .vscode/mcp.json and `code --add-mcp` are the deprecated format)
//   Codex CLI        https://developers.openai.com/codex/mcp ("codex mcp add context7 -- npx -y @upstash/context7-mcp")
//   Gemini CLI       https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/mcp-server.md (mcpServers in settings.json)
//   Claude Code plugin  https://code.claude.com/docs/en/discover-plugins ("claude plugin marketplace add", "claude plugin install <plugin>@<marketplace>")
// The hosted server, checked on 2026-12-16 against:
//   Claude Code      https://code.claude.com/docs/en/mcp ("claude mcp add --transport http <name> <url>")
//   Cursor           https://docs.grok.com/build/agents-window/mcp (a remote server is an entry with "url", no "type")
//   VS Code          https://code.visualstudio.com/docs/agents/reference/mcp-configuration ("type": "http" and "url")
const START = 'npx -y gruntkit mcp';
const REMOTE = REMOTE_URL;
const REMOTE_PLUGIN = ['claude plugin marketplace add jagjeetdhaliwal/gruntkit', 'claude plugin install gruntkit-remote@gruntkit'].join('\n');
const remoteServers = (type: boolean): string => `{
  "mcpServers": {
    "gruntkit": {${type ? '\n      "type": "http",' : ''}
      "url": "${REMOTE}"
    }
  }
}`;
const mcpServers = (before = '', after = ''): string => `{
  "mcpServers": {
    "gruntkit": {${before ? `\n      ${before},` : ''}
      "command": "npx",
      "args": ["-y", "gruntkit", "mcp"]${after ? `,\n      ${after}` : ''}
    }
  }
}`;
const COMMAND_LINE = ['npx -y gruntkit search sha256 hash', 'npx -y gruntkit describe hash-sha256', 'npx -y gruntkit hash-sha256 hello --json'].join('\n');
const PLUGIN = ['claude plugin marketplace add jagjeetdhaliwal/gruntkit', 'claude plugin install gruntkit@gruntkit'].join('\n');
/**
 * What the page calls Cursor. Its documentation (cursor.com/docs/mcp) now redirects to docs.grok.com, which names the
 * product Grok Build and keeps the .cursor/ file paths, so the page gives both names until one of them is settled.
 */
const CURSOR_NAME = 'Cursor (Grok Build)';

// ----- small pieces -----
const count = (value: number): string => value.toLocaleString('en-US');
/** A figure that is an estimate, to two significant digits. */
const roughly = (value: number): string => count(Number(value.toPrecision(2)));
const plural = (value: number, word: string): string => `${count(value)} ${word}${value === 1 ? '' : 's'}`;
const code = (text: string): string => `<code>${esc(text)}</code>`;
const link = (href: string, text: string): string => `<a href="${esc(href)}">${esc(text)}</a>`;
const toolLink = (id: string): string => link(`/${id}`, id);
const megabytes = (files: { size: number }[]): number => Math.max(1, Math.round(files.reduce((total, file) => total + file.size, 0) / 1024 / 1024));
/** A box of code with a label; the browser adds a Copy button to each (pages.ts). */
const snippet = (label: string, text: string): string => `<div class="snippet"><span class="label">${esc(label)}</span><pre><code>${esc(text)}</code></pre></div>`;
/** A paragraph that starts with what it is about, in bold. */
const item = (lead: string, html: string): string => `<p><strong>${esc(lead)}</strong> ${html}</p>`;
const list = (items: string[]): string => `<ul class="leaves">${items.map((each) => `<li>${each}</li>`).join('')}</ul>`;
const point = (lead: string, html: string): string => `<strong>${esc(lead)}</strong> ${html}`;

/** The licences of what the tools download or run, with where each comes from. */
function licences(facts: AgentsFacts): string[] {
  const { ffmpeg, versions } = facts;
  const models = (Object.values(MODELS) as AiModel[]).filter((model) => model.name !== 'onnxruntime').map((model) =>
    `${link(model.source, model.title)}, ${esc(model.licence)}, about ${modelMegabytes(model)} MB, for ${Object.entries(TOOL_MODELS).filter(([, name]) => name === model.name).map(([id]) => toolLink(id)).join(', ')}.`);
  return [
    `FFmpeg, GPL-2.0-or-later, for the audio and video tools. The command line and MCP server run the one installed on your machine. The website runs ${link(ffmpeg.source, `FFmpeg ${ffmpeg.version}`)} compiled to WebAssembly, as ${link(ffmpeg.coreSource, `ffmpeg.wasm core ${ffmpeg.core}`)}, a separate file the browser downloads.`,
    `${link(PANDOC_SOURCE, `pandoc ${PANDOC_VERSION}`)}, GPL-2.0-or-later, for the document converters. The command line and MCP server run a pandoc on your machine. The website runs the official pandoc.wasm, a separate file the browser downloads.`,
    `${link(DJVUJS_SOURCE, `DjVu.js ${DJVUJS_VERSION}`)}, GPL-2.0-or-later, for ${toolLink('djvu-to-pdf')}. The command line and MCP server do not download it: they look for it at ${code('~/.cache/gruntkit/djvujs/djvu.js')}.`,
    `LibreDWG, GPL-3.0-or-later, as ${link(LIBREDWG_SOURCE, `@mlightcad/libredwg-web ${LIBREDWG_VERSION}`)}, for ${toolLink('dwg-to-dxf')}.`,
    `Open CASCADE Technology, LGPL-2.1, as ${link('https://github.com/kovacsv/occt-import-js', `occt-import-js ${versions.occt}`)}, for ${toolLink('step-to-glb')}.`,
    `Assimp, BSD-3-Clause, as ${link('https://github.com/kovacsv/assimpjs', `assimpjs ${versions.assimpjs}`)} (MIT), for ${toolLink('fbx-to-glb')}.`,
    `${link('https://github.com/xiph/rnnoise', 'RNNoise')} by Jean-Marc Valin and Xiph.Org, BSD-3-Clause, as ${link('https://github.com/jitsi/rnnoise-wasm', `@jitsi/rnnoise-wasm ${versions.rnnoise}`)} (Apache-2.0), for ${toolLink('noise-reduction')}.`,
    `${link('https://github.com/spessasus/spessasynth_core', `SpessaSynth ${versions.spessasynth}`)}, Apache-2.0, for ${toolLink('midi-to-mp3')}. It plays the ${esc(SOUNDFONT_CREDIT)}. ${link(SOUNDFONT_LICENCE_URL, 'Licence and credits')}.`,
    `ONNX Runtime Web ${esc(versions.onnxruntime)}, MIT, which runs the models below. Their results are a model's estimate, not an exact calculation.`,
    ...models,
    `${link(SPLEETER.source, 'Spleeter')} by Deezer Research, its 2-stem model, ${esc(SPLEETER.licence)}, about ${megabytes(SPLEETER.files)} MB, for ${toolLink('vocal-remover')}.`,
    `${link(BASIC_PITCH.source, 'Basic Pitch')} by Spotify, ${esc(BASIC_PITCH.licence)}, under 1 MB, for ${toolLink('audio-to-midi')}.`,
    `${link(KOKORO.source, 'Kokoro-82M')} by hexgrad, ${esc(KOKORO.licence)}, about ${megabytes(KOKORO.files)} MB, with the ${link(MISAKI.source, 'Misaki')} pronunciation dictionaries (${esc(MISAKI.licence)}), for ${toolLink('text-to-speech')}.`,
    `${link('https://github.com/fonttools/fonttools', `fontTools ${FONTTOOLS_VERSION}`)}, MIT, run in ${link('https://pyodide.org', `Pyodide ${versions.pyodide}`)} (MPL-2.0), for ${toolLink('otf-to-ttf')}.`,
  ];
}

/** The whole page: its heading and intro, then one section for each thing an agent's builder needs to know. */
export function agentsHtml(facts: AgentsFacts): string {
  const { listing } = facts;
  const session = TRANSCRIPT.map((step) => `> ${JSON.stringify(step.params)}\n${step.text}`).join('\n\n');
  const install = [
    snippet('Claude Code', `claude mcp add gruntkit -- ${START}`),
    item('Any client that reads an mcpServers block.', `Claude Desktop keeps it in ${code('claude_desktop_config.json')} (Settings, Developer, Edit Config), and Claude Code in a project's ${code('.mcp.json')}.`),
    snippet('mcpServers', mcpServers()),
    item(`${CURSOR_NAME}.`, `${code('.cursor/mcp.json')} in a project, or ${code('~/.cursor/mcp.json')} for every project.`),
    snippet('.cursor/mcp.json', mcpServers('"type": "stdio"')),
    item('VS Code (Copilot).', `${code('.mcp.json')} at the workspace root, or ${code('~/.copilot/mcp-config.json')} for every workspace.`),
    snippet('.mcp.json', mcpServers('"type": "stdio"', '"tools": ["*"]')),
    snippet('Codex CLI', `codex mcp add gruntkit -- ${START}`),
    item('Gemini CLI.', `${code('.gemini/settings.json')} in a project, or ${code('~/.gemini/settings.json')} for every project.`),
    snippet('.gemini/settings.json', mcpServers()),
    ...(PLUGIN_REPO_PUBLIC ? [
      item('Claude Code plugin.', 'It adds the MCP server and a skill that teaches an agent the command line.'),
      snippet('Claude Code plugin', PLUGIN),
    ] : []),
    item('No MCP: the command line.', `An agent that can run commands needs no server. With ${code('--json')} a run prints one JSON object: ${code('ok')}, ${code('text')} and ${code('data')}, or ${code('ok: false')} and ${code('error')}. The exit code is 0 for a result, 1 for a refused input and 2 for an unexpected failure.`),
    snippet('Command line', COMMAND_LINE),
  ].join('');

  const remote = [
    item('Claude (claude.ai and the desktop app).', `Settings, Connectors, Add custom connector, with the URL ${code(REMOTE)}.`),
    snippet('Claude Code (remote)', `claude mcp add --transport http gruntkit ${REMOTE}`),
    item(`${CURSOR_NAME}.`, `${code('.cursor/mcp.json')} in a project, or ${code('~/.cursor/mcp.json')} for every project.`),
    snippet('.cursor/mcp.json (remote)', remoteServers(false)),
    item('VS Code (Copilot).', `${code('.mcp.json')} at the workspace root, or ${code('~/.copilot/mcp-config.json')} for every workspace.`),
    snippet('.mcp.json (remote)', remoteServers(true)),
    ...(PLUGIN_REPO_PUBLIC ? [snippet('Claude Code plugin (remote)', REMOTE_PLUGIN)] : []),
  ].join('');

  const sections = facts.sections.map((section) =>
    `${link(`/${section.slug}`, section.title)} ${code(section.category)}: ${plural(section.tools, 'tool')}${section.apps ? `, ${plural(section.apps, 'browser-only app')}` : ''}`);

  const rely = [
    point('Checked results.', `Every tool has at least one worked example: its arguments, and what the result must be or contain. There are ${count(facts.examples)}. ${code('npx -y gruntkit selftest')} runs them on your machine, and gruntkit.com/selftest runs the same ones in a browser.`),
    point('Errors an agent can act on.', `A refused input comes back as a tool result with ${code('isError: true')} and a message that says what was wrong. An unknown tool id comes back with the nearest ids.`),
    point('Files are never overwritten.', `A tool that writes files saves them beside the first input file, in the working directory when there is none, or in ${code('outputDir')} (${code('--output-dir')} on the command line). A name that is taken gets a number added, and the reply lists the paths that were saved.`),
    point('The network is used for three things.', `Downloads on first use, described below. Exchange rates: tools that convert between currencies, such as ${toolLink('currency-converter')}, fetch a rate table from gruntkit.com unless one is passed as ${code('rates')}. The request names the table, never an amount. Breach checks: ${toolLink('password-strength-checker')} sends the first 5 characters of a password's SHA-1 hash to Have I Been Pwned, and only when ${code('checkBreaches')} is set. Every other tool sends nothing.`),
  ];

  const resources = [
    `${link('/catalog.json', 'catalog.json')} (${(facts.catalogBytes / 1e6).toFixed(1)} MB): every tool with its ${code('id')}, ${code('name')}, ${code('description')}, ${code('category')}, ${code('keywords')}, ${code('engine')}, an ${code('inputSchema')} in JSON Schema, and ${code('outputsFiles')} where it writes files; then ${code('aliases')}, the other names that tools answer to. ${code('npx -y gruntkit catalog')} prints the same JSON.`,
    `${link('/llms.txt', 'llms.txt')}: a short index in the llms.txt format, with the install lines and links to this page, the catalogue and each section.`,
    `${link('/llms-full.txt', 'llms-full.txt')}: one line for each tool, with its id, its page and what it does.`,
    `${link('/.well-known/api-catalog', '/.well-known/api-catalog')}: links to these files as an RFC 9727 API catalog.`,
    `Every page of this site is also served as markdown to a request that sends the header ${code('Accept: text/markdown')}.`,
  ];

  return `<div class="prose"><div class="page-head"><h1 class="tool-title">For agents</h1><p class="lede">Gruntkit is a set of small, exact utilities for AI agents: ${count(facts.tools)} tools that an agent calls over MCP or from the command line, plus ${plural(facts.apps, 'app')} that run only in the browser.</p></div>`
    + `<p>This page describes version ${esc(facts.version)} of the npm package ${code('gruntkit')}, which is under the ${esc(facts.licence)} licence and needs Node.js ${esc(facts.node)}. Each tool also runs on this site, at gruntkit.com/ followed by its id.</p>`
    + `<h2>Install the MCP server</h2><p>The server runs on your machine and speaks MCP over stdio. Every client starts it with the same command, ${code(START)}. They differ only in where they keep it.</p>${install}`
    + `<h2>Remote (no install)</h2><p>The same server is hosted at ${code(REMOTE)} over Streamable HTTP, for clients that take a URL. It lists the same three tools. A remote run sends its arguments to gruntkit.com, where the tool runs; they are processed there and not stored, and there are no accounts. The local install keeps everything on your machine and runs every tool.</p>`
    + `<p>The hosted server runs ${count(facts.remoteTools)} of the ${count(facts.tools)} tools: those that take text and numbers. Tools that read or write files, need FFmpeg or a large library, or can take seconds of computing run only in the local install: ${code('search_tools')} marks them ${code('[local install only]')}, ${code('describe_tool')} says why, and ${code('run_tool')} answers with the line that installs it. A request may be up to ${MAX_BODY_BYTES / 1024 / 1024} MB, a reply over ${MAX_REPLY_BYTES / 1024 / 1024} MB is cut to its first ${count(PREVIEW_CHARS)} characters, and each IP address may make ${RATE_LIMIT_PER_MINUTE} requests a minute (Claude's connectors, which call from Anthropic's published addresses on behalf of many people, ${count(ANTHROPIC_RATE_LIMIT_PER_MINUTE)} for each).</p>${remote}`
    + `<h2>Why the server lists three tools, not ${count(facts.tools)}</h2>`
    + `<p>By default the server answers ${code('tools/list')} with three tools: ${code('search_tools')}, ${code('describe_tool')} and ${code('run_tool')}. The agent searches for a tool, reads its arguments and runs it, so only the schemas it uses enter its context.</p>`
    + `<p>That answer is ${count(listing.lookup)} bytes of JSON. With ${code('--all')} the server lists every tool under its own id instead, and the answer is ${count(listing.all)} bytes, ${count(Math.round(listing.all / listing.lookup))} times as much. That is about ${roughly(listing.all / BYTES_PER_TOKEN)} tokens, at the ${BYTES_PER_TOKEN} bytes to a token that OpenAI's o200k_base tokenizer counts on this listing. Another model's tokenizer gives a different count.</p>`
    + `<p>${code('--tools hash-sha256,json-format')} keeps the three lookup tools and also lists the tools named.</p>`
    + `<h2>One job from start to finish</h2><p>The three calls that find and run one tool, captured from the server over stdio. A line that starts with ${code('>')} is the ${code('params')} of a ${code('tools/call')} request. The lines under it are the text of the reply, unchanged.</p>${snippet('tools/call', session)}`
    + `<h2>What is in the catalogue</h2><p>${count(facts.tools)} tools in ${facts.sections.length} categories. The word in code is the ${code('category')} that ${code('search_tools')} takes, and each name links to that section of the site. The ${plural(facts.apps, 'browser-only app')}, such as editors and recorders, are not offered over MCP or the command line. The site's count of ${count(facts.tools + facts.apps)} adds them to the tools.</p>${list(sections)}`
    + `<h2>What you can rely on</h2>${list(rely)}`
    + `<h2>Files, limits and downloads</h2>`
    + `<p>File arguments are local paths, so the files must be on the machine the server runs on. ${count(facts.takeFiles)} tools take a file and ${count(facts.writeFiles)} write one.</p>`
    + `<p>A reply over 4 MB is not sent whole. The full text is saved to a file in the system's temporary folder, and the reply gives its path and its first 20,000 characters.</p>`
    + `<p>The audio and video tools run the ${code('ffmpeg')} and ${code('ffprobe')} on your ${code('PATH')}, and the document converters run pandoc. Gruntkit ships neither. Without them those tools reply with how to install them.</p>`
    + `<p>Some tools need a large library or model that is not in the npm package, such as ImageMagick, OpenCV or an ONNX model. The first call that needs one downloads it from the npm registry or from gruntkit.com, checks it against a hash pinned in Gruntkit, and keeps it under ${code('~/.cache/gruntkit/')} (under ${code('%LOCALAPPDATA%')} on Windows). ${code('npx -y gruntkit libraries install')} fetches the libraries ahead of time, and ${code('GRUNTKIT_NO_DOWNLOAD=1')} forbids these downloads.</p>`
    + `<h2>Machine-readable resources</h2>${list(resources)}`
    + `<h2>Licences</h2><p>The npm package is under the ${esc(facts.licence)} licence. The programs, libraries and models below are not part of it. A tool runs or downloads one when it needs it, and each keeps its own licence.</p>${list(licences(facts))}`
    + `<p class="note"><a href="https://db-ip.com">IP Geolocation by DB-IP</a>: ip-geolocation-offline uses the DB-IP Lite database under the <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0 licence</a>.</p>`
    + '</div>';
}
