import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { toolsListLine } from '../scripts/measure-mcp-listing.ts';
import { VERSION } from '../src/catalog.ts';
import { listingBytes } from '../src/mcp.ts';
import { usesNetwork } from '../src/registry.ts';
import { searchTools } from '../src/search.ts';
import { tools } from '../src/tools.ts';
import { BYTES_PER_TOKEN, TRANSCRIPT } from '../web/src/agents-view.ts';

async function connect(...flags: string[]) {
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ['src/cli.ts', 'mcp', ...flags] }));
  return client;
}
const text = (reply: unknown) => (reply as { content: { text: string }[] }).content[0]!.text;

test('search ranks the obvious tool first', () => {
  const first = (query: string) => searchTools(tools, query)[0]?.id;
  assert.equal(first('sha256 hash'), 'hash-sha256');
  assert.equal(first('merge pdf'), 'pdf-merge');
  assert.equal(first('csv to json'), 'csv-to-json');
  assert.equal(first('qr scanner'), 'qr-scanner');
  assert.deepEqual(searchTools(tools, 'zzzznotatool'), []);
  assert.ok(searchTools(tools, '', { category: 'pdf', limit: 50 }).every((tool) => tool.category === 'pdf'));
});

test('the MCP server says who it is and how its three tools fit together', async () => {
  const client = await connect();
  try {
    assert.deepEqual(client.getServerVersion(), { name: 'gruntkit', title: 'Gruntkit', version: VERSION, websiteUrl: 'https://gruntkit.com' });
    const instructions = client.getInstructions() ?? '';
    // Every client gets this on connect and may put it in the model's context, so it stays short.
    assert.ok(instructions.length > 200 && instructions.length < 1000, `instructions are ${instructions.length} characters`);
    const at = ['search_tools', 'describe_tool', 'run_tool'].map((name) => instructions.indexOf(name));
    assert.ok(at[0]! >= 0 && at[0]! < at[1]! && at[1]! < at[2]!, 'search, then describe, then run');
    assert.match(instructions, /outputDir/);
  } finally {
    await client.close();
  }
});

test('the MCP server lists three lookup tools by default and they work', async () => {
  const client = await connect();
  try {
    const { tools: listed } = await client.listTools();
    assert.deepEqual(listed.map((tool) => tool.name), ['search_tools', 'describe_tool', 'run_tool']);
    assert.ok(JSON.stringify(listed).length < 4000);
    // Looking tools up touches nothing outside; running one can, because a few tools fetch data.
    assert.deepEqual(listed.map((tool) => tool.annotations?.openWorldHint), [false, false, true]);

    assert.match(text(await client.callTool({ name: 'search_tools', arguments: { query: 'sha256' } })), /^hash-sha256: /m);
    const described = JSON.parse(text(await client.callTool({ name: 'describe_tool', arguments: { tool: 'hash-sha256' } })));
    assert.equal(described.arguments.type, 'object');
    assert.ok('input' in described.arguments.properties);

    const ran = await client.callTool({ name: 'run_tool', arguments: { tool: 'hash-sha256', arguments: { input: 'hello' } } });
    assert.equal(text(ran), '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');

    const bad = await client.callTool({ name: 'run_tool', arguments: { tool: 'hash-sha256', arguments: { nope: 1 } } });
    assert.equal(bad.isError, true);
    const missing = await client.callTool({ name: 'run_tool', arguments: { tool: 'sha256-hash' } });
    assert.equal(missing.isError, true);
    assert.match(text(missing), /Did you mean: .*hash-sha256/);
    // A tool that is not listed cannot be called by its own name.
    assert.equal((await client.callTool({ name: 'hash-sha256', arguments: { input: 'hello' } })).isError, true);
  } finally {
    await client.close();
  }
});

test('--tools lists chosen tools directly and --all lists every tool', async () => {
  const some = await connect('--tools', 'hash-sha256,json-format');
  try {
    const names = (await some.listTools()).tools.map((tool) => tool.name);
    assert.deepEqual(names, ['search_tools', 'describe_tool', 'run_tool', 'hash-sha256', 'json-format']);
    assert.match(some.getInstructions() ?? '', /run_tool\. These are also listed under their own ids and can be called directly: hash-sha256, json-format\./);
    assert.equal(text(await some.callTool({ name: 'json-format', arguments: { input: '{"a":1}' } })), '{\n  "a": 1\n}');
  } finally {
    await some.close();
  }
  const all = await connect('--all');
  try {
    const names = (await all.listTools()).tools.map((tool) => tool.name);
    assert.equal(names.length, tools.length);
    assert.ok(!names.includes('run_tool'));
    // Listed one by one, only the tools that can reach the network say so: the three that fetch exchange rates,
    // and the password checker, whose breach check is a param marked `online`.
    const openWorld = (await all.listTools()).tools.filter((tool) => tool.annotations?.openWorldHint !== false).map((tool) => tool.name).sort();
    assert.deepEqual(openWorld, ['currency-chart', 'currency-converter', 'historical-exchange-rates', 'password-strength-checker']);
    assert.deepEqual(tools.filter((tool) => usesNetwork(tool.engine)).map((tool) => tool.id).sort(), openWorld);
    // No lookup tools are listed, so the instructions must not send the model to them.
    assert.doesNotMatch(all.getInstructions() ?? '', /search_tools|describe_tool|run_tool/);
    assert.match(all.getInstructions() ?? '', /Every tool is listed under its own id/);
  } finally {
    await all.close();
  }
});

// The "For agents" page and the README say how large the listing is. The page's figures are worked out when the
// site is built, by listingBytes; here a server is started and asked, as a client asks, and must send as many.
test('the sizes stated for tools/list are what a running server sends', async () => {
  const sent = async (...flags: string[]) => Buffer.byteLength(JSON.stringify((JSON.parse(await toolsListLine(flags)) as { result: unknown }).result));
  const lookup = await sent();
  const all = await sent('--all');
  assert.equal(listingBytes(), lookup, 'the default listing');
  assert.equal(listingBytes({ all: true }), all, 'the listing with --all');

  // What the README says in words, which no build rewrites: three tools in about 2 kB, every tool in more than a
  // megabyte and over 300,000 tokens. When one of these fails, change the sentence in README.md and src/mcp.ts.
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme, /more than a megabyte of JSON Schema, over 300,000 tokens/);
  assert.match(readme, /take about 2 kB/);
  assert.ok(all > 1_000_000, `every tool is ${all} bytes`);
  assert.ok(all / BYTES_PER_TOKEN > 300_000, `every tool is about ${Math.round(all / BYTES_PER_TOKEN)} tokens`);
  assert.ok(lookup >= 1_500 && lookup < 2_500, `the three lookup tools are ${lookup} bytes`);
});

// The page prints one job as three calls and says the replies are unchanged. When this fails, the server's wording
// has moved: paste the new replies into TRANSCRIPT (web/src/agents-view.ts).
test('the session printed on the "For agents" page is what the server answers', async () => {
  const client = await connect();
  try {
    assert.deepEqual(TRANSCRIPT.map((step) => step.params.name), ['search_tools', 'describe_tool', 'run_tool']);
    for (const step of TRANSCRIPT) {
      const reply = await client.callTool(step.params);
      assert.notEqual(reply.isError, true, step.params.name);
      assert.equal(text(reply), step.text, step.params.name);
    }
  } finally {
    await client.close();
  }
});

const json = async (path: string) => JSON.parse(await readFile(new URL(`../${path}`, import.meta.url), 'utf8'));

// The MCP Registry reads mcpName from the published npm package and refuses a server.json whose name or
// version differs; the plugin's version is how Claude Code tells that there is an update to fetch.
test('server.json and the Claude Code plugin name this package at its current version', async () => {
  const pkg = await json('package.json');
  const server = await json('server.json');
  assert.equal(server.name, pkg.mcpName, 'server.json "name" must be the mcpName in package.json');
  assert.equal(server.version, pkg.version, 'server.json "version" must be the version in package.json');
  assert.ok(server.description.length <= 100, 'the registry allows a description of at most 100 characters');
  // Every npm release updates the Registry listing too (scripts/publish-registry.ts), so it never names an old version.
  assert.equal(pkg.scripts.postpublish, 'node scripts/publish-registry.ts', 'npm publish must be followed by the MCP Registry update');
  const packages = server.packages.map((entry: { registryType: string; identifier: string; version: string; transport: { type: string }; packageArguments: { value: string }[] }) =>
    [entry.registryType, entry.identifier, entry.version, entry.transport.type, entry.packageArguments.map((argument) => argument.value)]);
  assert.deepEqual(packages, [['npm', pkg.name, pkg.version, 'stdio', ['mcp']]], 'server.json must name this npm package at the version in package.json, started with "mcp"');

  // The hosted server is listed beside the package (src/mcp-http.ts answers it).
  assert.deepEqual(server.remotes, [{ type: 'streamable-http', url: 'https://gruntkit.com/mcp' }]);

  const plugin = await json('plugins/gruntkit/.claude-plugin/plugin.json');
  const remote = await json('plugins/gruntkit-remote/.claude-plugin/plugin.json');
  assert.equal(plugin.version, pkg.version, 'plugins/gruntkit/.claude-plugin/plugin.json "version" must be the version in package.json');
  assert.equal(remote.version, pkg.version, 'plugins/gruntkit-remote/.claude-plugin/plugin.json "version" must be the version in package.json');
  const marketplace = await json('.claude-plugin/marketplace.json');
  assert.deepEqual(marketplace.plugins.map((entry: { name: string; source: string }) => [entry.name, entry.source]), [[plugin.name, './plugins/gruntkit'], [remote.name, './plugins/gruntkit-remote']]);
  // The plugin runs the version released with it, so what the Claude directory reviewed is what runs.
  assert.deepEqual((await json('plugins/gruntkit/.mcp.json')).mcpServers, { gruntkit: { command: 'npx', args: ['-y', `${pkg.name}@${pkg.version}`, 'mcp'] } });
  // The hosted plugin names the endpoint and nothing else: no command runs on the user's machine.
  assert.deepEqual(await json('plugins/gruntkit-remote/.mcp.json'), { mcpServers: { gruntkit: { type: 'http', url: 'https://gruntkit.com/mcp' } } });
  // Claude Code reads only its own fields, and the directory refuses others (such as "network").
  const allowed = ['name', 'displayName', 'version', 'description', 'author', 'homepage', 'privacyPolicyUrl', 'repository', 'license', 'keywords', 'categories', 'tags'];
  for (const manifest of [plugin, remote]) assert.deepEqual(Object.keys(manifest).filter((key) => !allowed.includes(key)), [], manifest.name);
  // The directory asks a plugin that reaches a server for a privacy policy; both name the site's /privacy page.
  for (const manifest of [plugin, remote]) assert.equal(manifest.privacyPolicyUrl, 'https://gruntkit.com/privacy', manifest.name);
});

/** Run a shell command line in a folder with no standard input, and return what it printed. */
function shell(command: string, cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('/bin/sh', ['-c', command], { cwd, stdio: ['ignore', 'pipe', 'ignore'] });
    let printed = '';
    child.stdout.on('data', (chunk) => { printed += chunk; });
    child.on('error', reject);
    child.on('close', () => resolve(printed));
  });
}

// The skill teaches an agent by example, so each example is re-run here: every "$ npx -y gruntkit ..." line in
// SKILL.md must print exactly the lines that follow it. When this fails, paste the new output into SKILL.md.
test('the examples in the skill are what the command line prints', { skip: process.platform === 'win32' }, async () => {
  const skill = await readFile(new URL('../plugins/gruntkit/skills/gruntkit/SKILL.md', import.meta.url), 'utf8');
  const gruntkit = `"${process.execPath}" "${fileURLToPath(new URL('../src/cli.ts', import.meta.url))}"`;
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'gruntkit-skill-')));
  try {
    // The two one-page PDFs that the file example merges.
    await Promise.all([['Cover page', 'cover'], ['Report body', 'report']].map(([text, name]) => shell(`${gruntkit} text-to-pdf "${text}" --name ${name}`, dir)));
    const examples = [...skill.matchAll(/```console\n([\s\S]*?)```/g)].flatMap((block) => block[1]!.split(/^\$ /m).filter(Boolean));
    assert.ok(examples.length >= 4, 'the skill has worked examples');
    for (const example of examples) {
      const [command, ...expected] = example.replace(/\n$/, '').split('\n') as [string, ...string[]];
      assert.ok(command.includes('npx -y gruntkit '), command);
      const printed = await shell(command.replace('npx -y gruntkit', gruntkit), dir);
      assert.equal(printed.replace(/\n$/, '').replaceAll(dir, '<cwd>'), expected.join('\n'), `$ ${command}`);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
