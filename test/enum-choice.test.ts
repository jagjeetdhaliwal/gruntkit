import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { enumChoice } from '../src/registry.ts';
import { tools } from '../src/tools.ts';

test('choices take common spellings: any case, with or without punctuation', () => {
  for (const spelling of ['SHA-256', 'sha256', 'sha-256', 'SHA256', 'sha 256', ' Sha-256 ']) assert.equal(enumChoice(['MD5', 'SHA-1', 'SHA-256'], spelling), 'SHA-256', spelling);
  assert.equal(enumChoice(['P-256', 'P-384'], 'p256'), 'P-256');
  assert.equal(enumChoice(['L', 'M', 'Q', 'H'], 'q'), 'Q');
  assert.equal(enumChoice(['px', '%'], 'PX'), 'px');
  assert.equal(enumChoice(['px', '%'], '%'), '%');
});

test('choices told apart only by punctuation still need their exact spelling', () => {
  const formats = ['1,234.56', '1.234,56', '1 234,56', '1234.56'];
  assert.equal(enumChoice(formats, '1.234,56'), '1.234,56');
  assert.equal(enumChoice(formats, '1234,56'), undefined);
  assert.equal(enumChoice(['dd.mm.yyyy', 'dd/mm/yyyy'], 'dd-mm-yyyy'), undefined);
  assert.equal(enumChoice(['-', '*'], '+'), undefined);
  assert.equal(enumChoice(['MD5', 'SHA-256'], 'sha512'), undefined);
});

test('every choice of every tool is still reached by its own spelling', () => {
  for (const tool of tools) for (const [key, param] of Object.entries(tool.params)) {
    for (const value of param.type === 'enum' ? param.values ?? [] : []) assert.equal(enumChoice(param.values!, value), value, `${tool.id}.${key}: ${value}`);
  }
});

test('the MCP server takes sha256 for SHA-256 (an agent asked for it)', async () => {
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ['src/cli.ts', 'mcp'] }));
  try {
    const ran = await client.callTool({ name: 'run_tool', arguments: { tool: 'hash-generator', arguments: { input: 'hello', algorithm: 'sha256' } } });
    const text = (ran.content as { type: string; text: string }[]).map((part) => part.text).join('\n');
    assert.match(text, /2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824/);
  } finally {
    await client.close();
  }
});
