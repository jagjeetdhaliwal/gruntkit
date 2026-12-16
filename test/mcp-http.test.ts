// The hosted MCP server (src/mcp-http.ts) called in Node as its Worker calls it, and the site's Worker passing /mcp
// to it. test/workerd/mcp-remote.test.ts runs both Workers in workerd.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { VERSION } from '../src/catalog.ts';
import { fitReply, handleMcp, MAX_BODY_BYTES, MAX_REPLY_BYTES, PREVIEW_CHARS, allowedOrigin, type McpContext } from '../src/mcp-http.ts';
import { listedTools } from '../src/mcp-server.ts';
import { ANTHROPIC_RATE_LIMIT_PER_MINUTE, fromAnthropic, localOnlyReason, RATE_LIMIT_PER_MINUTE } from '../src/remote.ts';
import { readFileSync } from 'node:fs';
import { getTool } from '../src/tools.ts';
// @ts-expect-error The worker is plain JavaScript without type declarations.
import worker, { MCP_PATH } from '../web/worker.js';

const ENDPOINT = 'https://gruntkit.com/mcp';
const ACCEPT = 'application/json, text/event-stream';
const context: McpContext = { siteFetch: () => Promise.reject(new Error('no site in this test')) };

const post = (body: unknown, headers: Record<string, string> = {}, at: McpContext = context) => handleMcp(new Request(ENDPOINT, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: ACCEPT, ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
}), at);
const call = async (method: string, params?: unknown, headers?: Record<string, string>) => {
  const response = await post({ jsonrpc: '2.0', id: 7, method, ...(params ? { params } : {}) }, headers);
  return { response, body: await response.json() as { result?: any; error?: { code: number; message: string } } };
};
const tool = async (name: string, args: Record<string, unknown>) => (await call('tools/call', { name, arguments: args })).body.result as { isError?: boolean; content: { text: string }[] };

test('initialize answers with the server, its instructions and the version the client asked for', async () => {
  const { response, body } = await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('Content-Type') ?? '', /^application\/json/);
  // Stateless: no session is started.
  assert.equal(response.headers.get('Mcp-Session-Id'), null);
  assert.equal(body.result.protocolVersion, '2025-06-18');
  assert.deepEqual(body.result.serverInfo, { name: 'gruntkit', title: 'Gruntkit', version: VERSION, websiteUrl: 'https://gruntkit.com' });
  assert.deepEqual(body.result.capabilities, { tools: {} });
  const instructions: string = body.result.instructions;
  assert.match(instructions, /search_tools.*describe_tool.*run_tool/s);
  assert.match(instructions, /runs on gruntkit\.com: the arguments of a run are sent there, processed and not stored/);
  assert.match(instructions, /npx -y gruntkit mcp/);
  assert.doesNotMatch(instructions, /outputDir/);
  assert.ok(instructions.length < 1000, `instructions are ${instructions.length} characters`);
  // A version it does not know is answered with the latest it does.
  const old = await call('initialize', { protocolVersion: '1999-01-01', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(old.body.result.protocolVersion, '2025-11-25');
});

test('tools/list has the stdio server\'s three tools, run_tool saying where tools run', async () => {
  const { body } = await call('tools/list');
  const local = listedTools();
  assert.deepEqual(body.result.tools.map((one: { name: string }) => one.name), ['search_tools', 'describe_tool', 'run_tool']);
  // search_tools and describe_tool are the stdio server's, word for word.
  assert.deepEqual(body.result.tools.slice(0, 2), JSON.parse(JSON.stringify(local.slice(0, 2))));
  assert.deepEqual(body.result.tools[2].inputSchema, local[2]!.inputSchema);
  assert.match(body.result.tools[2].description, /Tools run on gruntkit\.com: the arguments are sent there, processed and not stored/);
  assert.doesNotMatch(body.result.tools[2].description, /this machine/);
});

test('tools run, and tools that need the local install say so with the line that installs it', async () => {
  assert.deepEqual(await tool('run_tool', { tool: 'hash-sha256', arguments: { input: 'hello' } }), { content: [{ type: 'text', text: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824' }] });
  // An alias brings its preset, as over stdio.
  assert.equal((await tool('run_tool', { tool: 'json-format', arguments: { input: '{"a":1}' } })).content[0]!.text, '{\n  "a": 1\n}');

  const merge = await tool('run_tool', { tool: 'pdf-merge', arguments: { files: ['a.pdf'] } });
  assert.equal(merge.isError, true);
  assert.equal(merge.content[0]!.text, 'pdf-merge runs only in the local install, because it reads files, which would have to be uploaded. Install it with: npx -y gruntkit mcp (Claude Code: claude mcp add gruntkit -- npx -y gruntkit mcp). The local server runs every tool on your own machine.');
  const derivative = await tool('run_tool', { tool: 'derivative-calculator', arguments: { input: 'x^2' } });
  assert.match(derivative.content[0]!.text, /^derivative-calculator runs only in the local install, because its algebra engine/);
  const key = await tool('run_tool', { tool: 'argon2-hash', arguments: { input: 'x' } });
  assert.match(key.content[0]!.text, /because a run can take seconds of computing/);

  const described = JSON.parse((await tool('describe_tool', { tool: 'pdf-merge' })).content[0]!.text);
  assert.equal(described.runsHere, false);
  assert.match(described.localOnly, /^Runs only in the local install \(npx -y gruntkit mcp\), because it reads files/);
  assert.equal(JSON.parse((await tool('describe_tool', { tool: 'hash-sha256' })).content[0]!.text).runsHere, true);

  const found = (await tool('search_tools', { query: 'sha256', limit: 3 })).content[0]!.text.split('\n');
  for (const line of found) {
    const id = line.slice(0, line.indexOf(':'));
    assert.equal(line.endsWith(' [local install only]'), localOnlyReason(getTool(id)!) !== undefined, line);
  }
});

test('mistakes are tool errors, as over stdio; unknown methods are JSON-RPC errors', async () => {
  const bad = await tool('run_tool', { tool: 'hash-sha256', arguments: { nope: 1 } });
  assert.equal(bad.isError, true);
  assert.match(bad.content[0]!.text, /unknown parameter "nope"/);
  assert.match((await tool('run_tool', { tool: 'sha256-hash' })).content[0]!.text, /Did you mean: .*hash-sha256/);
  assert.equal((await tool('hash-sha256', { input: 'hello' })).isError, true);
  assert.equal((await tool('run_tool', { tool: 'hash-sha256', arguments: [] })).isError, true);
  assert.equal((await call('resources/list')).body.error?.code, -32601);
});

test('ping is answered, and a notification is accepted with no body', async () => {
  assert.deepEqual((await call('ping')).body.result, {});
  const note = await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(note.status, 202);
  assert.equal(await note.text(), '');
});

test('the protocol version header is checked', async () => {
  assert.equal((await call('ping', undefined, { 'MCP-Protocol-Version': '2025-11-25' })).response.status, 200);
  assert.equal((await call('ping', undefined, { 'MCP-Protocol-Version': '2025-03-26' })).response.status, 200);
  assert.equal((await call('ping', undefined, { 'MCP-Protocol-Version': '1999-01-01' })).response.status, 400);
});

test('GET and DELETE are refused with 405, preflights are answered, and any web page may call it', async () => {
  for (const method of ['GET', 'DELETE', 'PUT']) {
    const response = await handleMcp(new Request(ENDPOINT, { method, headers: { Accept: ACCEPT } }), context);
    assert.equal(response.status, 405, method);
    assert.equal(response.headers.get('Allow'), 'POST, OPTIONS');
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
  }
  const preflight = await handleMcp(new Request(ENDPOINT, { method: 'OPTIONS', headers: { Origin: 'https://inspector.example', 'Access-Control-Request-Method': 'POST' } }), context);
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get('Access-Control-Allow-Headers') ?? '', /MCP-Protocol-Version/);
  assert.match(preflight.headers.get('Access-Control-Allow-Methods') ?? '', /POST/);
  const fromPage = await call('ping', undefined, { Origin: 'http://localhost:6274' });
  assert.equal(fromPage.response.status, 200);
  assert.equal(fromPage.response.headers.get('Cache-Control'), 'no-store');
  assert.equal(fromPage.response.headers.get('X-Robots-Tag'), 'noindex');
});

test('an Origin that is not a web origin is refused', async () => {
  for (const origin of ['null', 'file://', 'chrome-extension://abc', 'https://a.example/path', 'not a url']) {
    assert.equal(allowedOrigin(origin), false, origin);
    assert.equal((await call('ping', undefined, { Origin: origin })).response.status, 403, origin);
  }
  assert.equal(allowedOrigin(null), true);
  assert.equal(allowedOrigin('https://claude.ai'), true);
});

test('bodies over the limit are refused before they are read whole, and bodies that are not JSON are parse errors', async () => {
  const big = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'run_tool', arguments: { tool: 'text-stats', arguments: { input: 'a'.repeat(MAX_BODY_BYTES) } } } });
  const declared = await post(big);
  assert.equal(declared.status, 413);
  // Sent in pieces with no length given, it is still stopped at the limit.
  const stream = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(big)); controller.close(); } });
  const streamed = await handleMcp(new Request(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: ACCEPT }, body: stream, duplex: 'half' } as RequestInit), context);
  assert.equal(streamed.status, 413);
  // Just under the limit is fine.
  const fits = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'run_tool', arguments: { tool: 'text-stats', arguments: { input: 'a'.repeat(MAX_BODY_BYTES - 200) } } } });
  assert.equal((await post(fits)).status, 200);

  const broken = await post('{"jsonrpc":');
  assert.equal(broken.status, 400);
  assert.equal((await broken.json() as { error: { code: number } }).error.code, -32700);
});

test('each address is limited by the rate limiting binding', async () => {
  // The binding's limit is the one the "For agents" page states.
  const config = JSON.parse(readFileSync(new URL('../wrangler.mcp.jsonc', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  assert.deepEqual(config.ratelimits.map((one: { name: string; simple: unknown }) => [one.name, one.simple]), [
    ['MCP_RATE_LIMIT', { limit: RATE_LIMIT_PER_MINUTE, period: 60 }],
    ['MCP_RATE_LIMIT_ANTHROPIC', { limit: ANTHROPIC_RATE_LIMIT_PER_MINUTE, period: 60 }],
  ]);
  const seen: string[] = [];
  let left = 2;
  const limited: McpContext = { ...context, rateLimit: { limit: async ({ key }) => { seen.push(key); return { success: left-- > 0 }; } } };
  const ping = () => post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { 'CF-Connecting-IP': '203.0.113.9' }, limited);
  assert.equal((await ping()).status, 200);
  assert.equal((await ping()).status, 200);
  const third = await ping();
  assert.equal(third.status, 429);
  assert.equal(third.headers.get('Retry-After'), '60');
  assert.deepEqual(seen, ['203.0.113.9', '203.0.113.9', '203.0.113.9']);
});

test('a result over the reply limit is cut to its start, with how to get all of it', () => {
  assert.deepEqual(fitReply('short'), { content: [{ type: 'text', text: 'short' }] });
  const long = 'x'.repeat(MAX_REPLY_BYTES + 10);
  const cut = fitReply(long).content[0]!.text;
  assert.match(cut, /^The result is 1\.0 MB, more than the hosted server sends \(1 MB\)\. The local install \(npx -y gruntkit mcp\) saves a result this large to a file\./);
  assert.ok(cut.endsWith(`\n\n${'x'.repeat(PREVIEW_CHARS)}`));
  // Measured as JSON: text that escapes to twice its size is cut sooner.
  assert.notEqual(fitReply('"'.repeat(MAX_REPLY_BYTES / 2 + 10)).content[0]!.text[0], '"');
});

test('exchange rates and the breach check are asked of the site, and nothing else is', async () => {
  const asked: string[] = [];
  const siteFetch: typeof fetch = async (input) => {
    const url = String(input instanceof Request ? input.url : input);
    asked.push(url);
    if (url.endsWith('/api/pwned/5BAA6')) return new Response('1E4C9B93F3F0682250B6CF8331B7EE68FD8:3861493\r\n');
    return new Response(JSON.stringify({ error: 'no rates in this test' }), { status: 503 });
  };
  const at: McpContext = { siteFetch };
  const checked = await post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'run_tool', arguments: { tool: 'password-strength-checker', arguments: { password: 'password', checkBreaches: true } } } }, {}, at);
  const reply = (await checked.json() as { result: { content: { text: string }[] } }).result;
  assert.match(reply.content[0]!.text, /3,861,493|3861493/);
  assert.deepEqual(asked, ['https://gruntkit.com/api/pwned/5BAA6']);
});

test('the site Worker passes /mcp to the MCP Worker, and answers 503 without it', async () => {
  assert.equal(MCP_PATH, '/mcp');
  const passed: Request[] = [];
  const env = { ASSETS: { fetch: async () => new Response('asset') }, MCP: { fetch: async (request: Request) => { passed.push(request); return new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json' } }); } } };
  const request = new Request('https://gruntkit.com/mcp', { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } });
  const answer: Response = await worker.fetch(request, env, { waitUntil() {} });
  assert.equal(answer.status, 200);
  assert.equal(await answer.text(), '{"ok":true}');
  assert.equal(answer.headers.get('Strict-Transport-Security'), 'max-age=31536000');
  assert.equal(passed.length, 1);
  // www and a trailing slash move to the one address first, keeping the method (308).
  const moved: Response = await worker.fetch(new Request('https://www.gruntkit.com/mcp/', { method: 'POST', body: '{}' }), env, { waitUntil() {} });
  assert.equal(moved.status, 308);
  assert.equal(moved.headers.get('Location'), 'https://gruntkit.com/mcp');
  const alone: Response = await worker.fetch(new Request('https://gruntkit.com/mcp', { method: 'POST', body: '{}' }), { ASSETS: env.ASSETS }, { waitUntil() {} });
  assert.equal(alone.status, 503);
  assert.equal((await alone.json() as { error: { message: string } }).error.message, 'The MCP server is unavailable right now');
});

test("Claude's connectors, calling from Anthropic's published addresses, have a limit of their own", async () => {
  for (const ip of ['160.79.104.1', '160.79.111.254', '153.61.208.0', '153.61.223.255']) assert.equal(fromAnthropic(ip), true, ip);
  for (const ip of ['160.79.112.0', '160.79.103.255', '153.61.224.1', '203.0.113.9', '2607:6bc0::1', 'unknown', '1.2.3']) assert.equal(fromAnthropic(ip), false, ip);
  const used: string[] = [];
  const limiter = (name: string) => ({ limit: async () => { used.push(name); return { success: true }; } });
  const both: McpContext = { ...context, rateLimit: limiter('everyone'), anthropicRateLimit: limiter('anthropic') };
  await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { 'CF-Connecting-IP': '160.79.105.20' }, both);
  await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { 'CF-Connecting-IP': '198.51.100.7' }, both);
  assert.deepEqual(used, ['anthropic', 'everyone']);
});
