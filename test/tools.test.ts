import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, inputSchema, runTool, ToolError, tools } from '../src/index.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => runTool(getTool(id)!, args);

test('every tool has a unique id, a description and a valid schema', () => {
  assert.equal(new Set(tools.map((t) => t.id)).size, tools.length);
  for (const tool of tools) {
    assert.match(tool.id, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(tool.description.length > 10, tool.id);
    const schema = inputSchema(tool);
    for (const key of schema.required) assert.ok(key in schema.properties, `${tool.id}.${key}`);
    for (const key of Object.keys(tool.preset)) assert.ok(!(key in schema.properties), `${tool.id} exposes preset ${key}`);
  }
});

test('json tools', async () => {
  assert.equal((await call('json-format', { input: '{"b":1,"a":[1,2]}', sortKeys: true })).text, '{\n  "a": [\n    1,\n    2\n  ],\n  "b": 1\n}');
  assert.equal((await call('json-minify', { input: '{ "a" : 1 }' })).text, '{"a":1}');
  assert.deepEqual((await call('json-validate', { input: '[1,2]' })).data, { valid: true });
  assert.equal(((await call('json-validate', { input: '{"a":}' })).data as { valid: boolean }).valid, false);
  await assert.rejects(call('json-format', { input: '{' }), ToolError);
});

test('csv round trip keeps quotes, commas and newlines', async () => {
  const rows = [{ name: 'Ada "the first"', note: 'a,b\nc' }, { name: 'Bo', note: '' }];
  const csv = (await call('json-to-csv', { input: JSON.stringify(rows) })).text;
  assert.deepEqual(JSON.parse((await call('csv-to-json', { input: csv })).text), rows);
});

test('encoding round trips non-ASCII text', async () => {
  const text = 'héllo wörld ✓ 日本';
  for (const pair of [['base64-encode', 'base64-decode'], ['url-encode', 'url-decode']] as const) {
    const encoded = (await call(pair[0], { input: text })).text;
    assert.equal((await call(pair[1], { input: encoded })).text, text);
  }
  assert.equal((await call('base64-encode', { input: 'hi' })).text, 'aGk=');
  assert.equal((await call('base64-encode', { input: '??>', urlSafe: true })).text, 'Pz8-');
  await assert.rejects(call('base64-decode', { input: '!!!' }), ToolError);
});

test('hashes match known vectors', async () => {
  assert.equal((await call('hash-sha256', { input: 'abc' })).text, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal((await call('hash-sha1', { input: 'abc' })).text, 'a9993e364706816aba3e25717850c26c9cd0d89d');
});

test('generators respect their bounds', async () => {
  const uuids = (await call('uuid-generate', { count: 3 })).text.split('\n');
  assert.equal(uuids.length, 3);
  for (const id of uuids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.match((await call('password-generate', { length: 32, symbols: false })).text, /^[A-Za-z0-9]{32}$/);
  await assert.rejects(call('password-generate', { length: 2 }), ToolError);
});

test('jwt-decode reads claims without verifying', async () => {
  const token = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
  const data = (await call('jwt-decode', { input: token })).data as Record<string, any>;
  assert.equal(data.payload.name, 'John Doe');
  assert.equal(data.iatDate, '2018-01-18T01:30:22.000Z');
  assert.equal(data.signatureVerified, false);
});

test('text tools', async () => {
  assert.deepEqual((await call('text-stats', { input: 'one two\nthrée 👍' })).data, { characters: 15, charactersNoSpaces: 12, words: 4, lines: 2, bytesUtf8: 19, codePoints: 15 });
  assert.equal((await call('slugify', { input: '  Héllo, World! parseHTTPResponse ' })).text, 'hello-world-parse-http-response');
  assert.equal((await call('case-convert', { input: 'user_first-name', to: 'camel' })).text, 'userFirstName');
  assert.equal((await call('case-convert', { input: 'userFirstName', to: 'constant' })).text, 'USER_FIRST_NAME');
  const diff = await call('text-diff', { before: 'a\nb\nc', after: 'a\nx\nc\nd' });
  assert.equal(diff.text, '  a\n- b\n+ x\n  c\n+ d');
  assert.deepEqual(diff.data, { added: 2, removed: 1, identical: false });
});

test('timestamp-convert accepts seconds, milliseconds and ISO', async () => {
  for (const input of ['1700000000', '1700000000000', '2023-11-14T22:13:20Z']) {
    assert.equal(((await call('timestamp-convert', { input })).data as { iso: string }).iso, '2023-11-14T22:13:20.000Z');
  }
  await assert.rejects(call('timestamp-convert', { input: 'not a date' }), ToolError);
});

test('arguments are checked before an engine runs', async () => {
  await assert.rejects(call('json-format', {}), /missing required parameter "input"/);
  await assert.rejects(call('json-format', { input: '1', mode: 'minify' }), /unknown parameter "mode"/);
  await assert.rejects(call('case-convert', { input: 'a', to: 'sideways' }), /must be one of/);
  assert.equal((await call('json-format', { input: '[1]', indent: '4' })).text, '[\n    1\n]');
});
