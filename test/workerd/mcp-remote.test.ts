// The hosted MCP server run as Cloudflare runs it: both Workers (wrangler.jsonc and wrangler.mcp.jsonc) under
// `wrangler dev --local`, in workerd, called at /mcp through the site's Worker as gruntkit.com/mcp is. A real MCP
// client connects, the stdio server's own checks are repeated where they apply, and every worked example of every
// tool the endpoint says it runs is run through run_tool and checked against what the example expects.
//
// Run with `npm run test:workerd` (not part of `npm test`: it starts wrangler and makes a few thousand requests).
// It needs web/dist to exist, as wrangler serves it as the site's assets; an empty folder will do.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { examples } from '../../src/examples/index.ts';
import { VERSION } from '../../src/catalog.ts';
import { localOnlyReason, runsRemotely } from '../../src/remote.ts';
import { tools } from '../../src/tools.ts';
import { TRANSCRIPT } from '../../web/src/agents-view.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PORT = Number(process.env.WORKERD_PORT ?? 8791);
const ENDPOINT = `http://127.0.0.1:${PORT}/mcp`;

let wrangler: ChildProcess | undefined;
let log = '';

before(async () => {
  assert.ok(existsSync(`${ROOT}web/dist`), 'web/dist must exist (build the site, or make an empty folder) for wrangler to serve as assets');
  wrangler = spawn('npx', ['wrangler', 'dev', '--local', '-c', 'wrangler.jsonc', '-c', 'wrangler.mcp.jsonc', '--port', String(PORT), '--ip', '127.0.0.1'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  wrangler.stdout!.on('data', (chunk) => { log += chunk; });
  wrangler.stderr!.on('data', (chunk) => { log += chunk; });
  const started = Date.now();
  while (!/Ready on http/.test(log)) {
    if (wrangler.exitCode !== null || Date.now() - started > 120_000) throw new Error(`wrangler dev did not start:\n${log}`);
    await new Promise((done) => setTimeout(done, 250));
  }
});

after(() => {
  // wrangler starts workerd in its own process group: end the whole group.
  if (wrangler?.pid) try { process.kill(-wrangler.pid, 'SIGTERM'); } catch { /* already gone */ }
});

// The endpoint allows each IP address 120 requests a minute. These checks make thousands, so each says it comes from
// an address of its own, which wrangler dev passes on as Cloudflare would pass the caller's.
let caller = 0;
const address = () => `198.18.${(++caller >> 8) & 255}.${caller & 255}`;
const fetchAs: typeof fetch = (input, init) => {
  const headers = new Headers(init?.headers);
  headers.set('CF-Connecting-IP', address());
  return fetch(input, { ...init, headers });
};

async function connect(): Promise<Client> {
  const client = new Client({ name: 'gruntkit-workerd-test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(ENDPOINT), { fetch: fetchAs }));
  return client;
}

const text = (reply: unknown) => (reply as { content: { text: string }[] }).content.map((part) => part.text).join('');

test('an MCP client connects over Streamable HTTP and finds the three lookup tools', async () => {
  const client = await connect();
  try {
    assert.deepEqual(client.getServerVersion(), { name: 'gruntkit', title: 'Gruntkit', version: VERSION, websiteUrl: 'https://gruntkit.com' });
    assert.match(client.getInstructions() ?? '', /runs on gruntkit\.com: the arguments of a run are sent there, processed and not stored/);
    const { tools: listed } = await client.listTools();
    assert.deepEqual(listed.map((tool) => tool.name), ['search_tools', 'describe_tool', 'run_tool']);
    assert.deepEqual(listed.map((tool) => tool.annotations?.openWorldHint), [false, false, true]);
    await client.ping();
  } finally {
    await client.close();
  }
});

test('the session printed on the "For agents" page runs the same remotely, with local-only tools marked', async () => {
  const client = await connect();
  try {
    const [search, describe, run] = TRANSCRIPT;
    const found = text(await client.callTool(search!.params));
    // file-hash reads files, so the hosted server lists it as running only in the local install.
    assert.equal(found, search!.text.replace(/(file-hash: .*)$/m, '$1 [local install only]'));
    const described = JSON.parse(text(await client.callTool(describe!.params)));
    assert.deepEqual(described, { ...JSON.parse(describe!.text), runsHere: true });
    assert.equal(text(await client.callTool(run!.params)), run!.text);
  } finally {
    await client.close();
  }
});

test('mistakes come back as tool errors the model can correct, as from the stdio server', async () => {
  const client = await connect();
  try {
    const bad = await client.callTool({ name: 'run_tool', arguments: { tool: 'hash-sha256', arguments: { nope: 1 } } });
    assert.equal(bad.isError, true);
    const missing = await client.callTool({ name: 'run_tool', arguments: { tool: 'sha256-hash' } });
    assert.equal(missing.isError, true);
    assert.match(text(missing), /Did you mean: .*hash-sha256/);
    assert.equal((await client.callTool({ name: 'hash-sha256', arguments: { input: 'hello' } })).isError, true);
    const local = await client.callTool({ name: 'run_tool', arguments: { tool: 'pdf-merge', arguments: {} } });
    assert.equal(local.isError, true);
    assert.match(text(local), /^pdf-merge runs only in the local install, because it reads files.*npx -y gruntkit mcp/);
  } finally {
    await client.close();
  }
});

test('every example of every tool the endpoint runs passes in workerd', { timeout: 30 * 60_000 }, async () => {
  const remote = tools.filter(runsRemotely);
  const jobs = remote.flatMap((tool) => (examples[tool.id] ?? []).map((example, index) => ({ tool, example, index })))
    .filter(({ example }) => !JSON.stringify(example.args).includes('"fixture"'));
  const failures: string[] = [];
  const times: [number, string][] = [];
  let ran = 0;
  const client = await connect();
  try {
    const next = async (): Promise<void> => {
      const job = jobs.shift();
      if (!job) return;
      const { tool, example, index } = job;
      const started = performance.now();
      const reply = await client.callTool({ name: 'run_tool', arguments: { tool: tool.id, arguments: example.args } });
      times.push([performance.now() - started, `${tool.id}#${index}`]);
      const got = text(reply);
      // The result's text, without the note the server sends after it ("\n\nNote: 64 bits of entropy.").
      const body = got.includes('\n\nNote: ') ? got.slice(0, got.lastIndexOf('\n\nNote: ')) : got;
      const expect = example.expect;
      const problem = expect.error !== undefined
        ? (reply.isError && got.includes(expect.error) ? undefined : `expected an error with "${expect.error}", got ${reply.isError ? 'error' : 'result'}: ${got.slice(0, 200)}`)
        : reply.isError ? `failed: ${got.slice(0, 300)}`
          // The text, then the note as the stdio server sends it ("\n\nNote: ...").
          : expect.text !== undefined && got !== expect.text && body !== expect.text ? `text differs: ${JSON.stringify(got.slice(0, 200))}`
            : expect.contains?.find((part) => !got.includes(part)) !== undefined ? `text lacks ${JSON.stringify(expect.contains.find((part) => !got.includes(part)))}`
              : expect.matches !== undefined && !new RegExp(expect.matches).test(got) && !new RegExp(expect.matches).test(body) ? `text does not match /${expect.matches}/`
                : undefined;
      ran += 1;
      if (problem) failures.push(`${tool.id}#${index}: ${problem}`);
      return next();
    };
    await Promise.all(Array.from({ length: 4 }, next));
  } finally {
    await client.close();
  }
  console.log(`workerd: ${ran} examples of ${remote.length} remote tools (of ${tools.length}); ${failures.length} failed`);
  // Wall time per call, request and reply included: the slowest show how far runs stay from the CPU limit.
  console.log(`slowest: ${times.sort((a, b) => b[0] - a[0]).slice(0, 5).map(([ms, id]) => `${id} ${Math.round(ms)} ms`).join(', ')}`);
  assert.deepEqual(failures, []);
  assert.ok(remote.every((tool) => localOnlyReason(tool) === undefined));
  // Every remote tool has at least one example that ran here (none of them takes a file, so none is skipped).
  assert.ok(remote.every((tool) => (examples[tool.id] ?? []).some((example) => !JSON.stringify(example.args).includes('"fixture"'))));
});

test('the site Worker answers /mcp preflights, refuses GET, and limits each address', async () => {
  const preflight = await fetch(ENDPOINT, { method: 'OPTIONS', headers: { Origin: 'https://example.com', 'Access-Control-Request-Method': 'POST', 'CF-Connecting-IP': address() } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), '*');
  const get = await fetch(ENDPOINT, { headers: { Accept: 'text/event-stream', 'CF-Connecting-IP': address() } });
  assert.equal(get.status, 405);
  assert.equal(get.headers.get('Allow'), 'POST, OPTIONS');
  const ip = address();
  const ping = () => fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'CF-Connecting-IP': ip }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) }).then((response) => response.status);
  const statuses: number[] = [];
  for (let i = 0; i < 125; i++) statuses.push(await ping());
  assert.equal(statuses.filter((status) => status === 200).length, 120);
  assert.equal(statuses.at(-1), 429);
});
