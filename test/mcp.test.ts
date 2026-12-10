import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { searchTools } from '../src/search.ts';
import { tools } from '../src/tools.ts';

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

test('the MCP server lists three lookup tools by default and they work', async () => {
  const client = await connect();
  try {
    const { tools: listed } = await client.listTools();
    assert.deepEqual(listed.map((tool) => tool.name), ['search_tools', 'describe_tool', 'run_tool']);
    assert.ok(JSON.stringify(listed).length < 4000);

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
    assert.equal(text(await some.callTool({ name: 'json-format', arguments: { input: '{"a":1}' } })), '{\n  "a": 1\n}');
  } finally {
    await some.close();
  }
  const all = await connect('--all');
  try {
    const names = (await all.listTools()).tools.map((tool) => tool.name);
    assert.equal(names.length, tools.length);
    assert.ok(!names.includes('run_tool'));
  } finally {
    await all.close();
  }
});
