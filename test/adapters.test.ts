// How the CLI and the MCP server report what goes wrong: an unwritable output folder is a ToolError that
// says how to choose another, and an exception other than a ToolError (a bug) is one clear line, exit
// code 2 and `unexpected: true` on the CLI, an `isError` result (not a protocol error) over MCP.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { isUnexpected, judge, oddOutput } from './probe/judge.ts';
import type { ProbeCase } from './probe/types.ts';

const dir = mkdtempSync(join(tmpdir(), 'gruntkit-adapters-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// Loaded before the CLI: makes hash-sha256 throw a TypeError, as a bug in a tool would.
const breakTool = join(dir, 'break-tool.mjs');
writeFileSync(breakTool, `import { getTool } from ${JSON.stringify(pathToFileURL(join(process.cwd(), 'src/tools.ts')).href)};
const tool = getTool('hash-sha256');
tool.engine = { ...tool.engine, run() { throw new TypeError('boom'); } };
`);

const cli = (args: string[], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, ['--import', pathToFileURL(breakTool).href, 'src/cli.ts', ...args], { encoding: 'utf8', env: { ...process.env, ...env } });

test('the CLI reports a bug in a tool in one line, with exit code 2', () => {
  const plain = cli(['hash-sha256', '--input', 'x'], { GRUNTKIT_DEBUG: '' });
  assert.equal(plain.status, 2);
  assert.match(plain.stderr, /^error: hash-sha256 failed unexpectedly: boom\n/);
  assert.doesNotMatch(plain.stderr, /at .*\.ts:\d+/); // no stack trace...
  const debug = cli(['hash-sha256', '--input', 'x'], { GRUNTKIT_DEBUG: '1' });
  assert.match(debug.stderr, /TypeError: boom\n\s+at /); // ...unless asked for

  const json = cli(['hash-sha256', '--input', 'x', '--json']);
  assert.equal(json.status, 2);
  assert.deepEqual(JSON.parse(json.stdout), { ok: false, tool: 'hash-sha256', error: 'hash-sha256 failed unexpectedly: boom', unexpected: true });
});

test('the MCP server returns a bug in a tool as an isError result', async () => {
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ['--import', pathToFileURL(breakTool).href, 'src/cli.ts', 'mcp', '--all'] }));
  try {
    const reply = await client.callTool({ name: 'hash-sha256', arguments: { input: 'x' } });
    assert.equal(reply.isError, true);
    assert.equal((reply.content as { text: string }[])[0]!.text, 'hash-sha256 failed unexpectedly: boom');
  } finally {
    await client.close();
  }
});

test('the probe still grades these as crashes, not refusals', async () => {
  assert.ok(isUnexpected('hash-sha256 failed unexpectedly: boom', 'hash-sha256'));
  assert.ok(!isUnexpected('The input is empty', 'hash-sha256'));
  const judged = await judge({ id: 'x', kind: 'normal', title: 'x', args: {}, outcome: 'either' }, { kind: 'refused', message: 'hash-sha256 failed unexpectedly: boom' }, {});
  assert.equal(judged.verdict, 'crash');
});

test('the probe lets a word list hold the word "undefined", and still flags it elsewhere', () => {
  assert.equal(oddOutput('defined\nundefined\nrefined', { words: ['defined', 'undefined', 'refined'] }, {}), undefined);
  assert.equal(oddOutput('defined, undefined, refined', null, {}), undefined);
  assert.match(oddOutput('Hello undefined', null, {}) ?? '', /undefined/);
  assert.match(oddOutput('undefined', null, {}) ?? '', /undefined/);
  assert.match(oddOutput('volume NaN cm³', null, {}) ?? '', /NaN/);
  assert.match(oddOutput('words\n2, undefined, 4', null, {}) ?? '', /undefined/);
  // With a CSS unit stuck to it.
  assert.match(oddOutput('linear-gradient(Infinitydeg, red)', null, {}) ?? '', /Infinity/);
  assert.match(oddOutput('polygon(NaN% NaN%)', null, {}) ?? '', /NaN/);
  assert.match(oddOutput('width: NaNpx', null, {}) ?? '', /NaN/);
});

test('a case can mark words such as "undefined" as meant, and expect nothing else', async () => {
  assert.equal(oddOutput('slope: undefined (vertical line)', null, {}, ['undefined']), undefined);
  assert.equal(oddOutput('x → -Infinity', null, {}, ['Infinity']), undefined);
  assert.match(oddOutput('slope: undefined, area NaN', null, {}, ['undefined']) ?? '', /NaN/);
  const answer = { kind: 'answer', result: { text: 'slope: undefined (vertical line)', data: {} } } as const;
  const allowed = await judge({ id: 'x', kind: 'edge', title: 'x', args: {}, outcome: 'ok', expect: { allowWords: ['undefined'] } }, answer, {});
  assert.equal(allowed.verdict, 'pass');
  const refusalWanted = await judge({ id: 'x', kind: 'breaking', title: 'x', args: {}, outcome: 'refused', expect: { allowWords: ['undefined'] } }, answer, {});
  assert.equal(refusalWanted.verdict, 'wrong');
  const replayed = await judge({ id: 'example-again-1', kind: 'normal', title: 'x', args: {}, outcome: 'ok', fromExample: true }, answer, {});
  assert.equal(replayed.verdict, 'pass');
});

test('with outcome "either", expect grades only an answer, and error only a refusal', async () => {
  const either: ProbeCase = { id: 'x', kind: 'breaking', title: 'x', args: {}, outcome: 'either', expect: { contains: ['50%'] } };
  const refusal = { kind: 'refused', message: 'Too many tries; give at most 1000' } as const;
  assert.equal((await judge(either, refusal, {})).verdict, 'pass');
  assert.equal((await judge(either, { kind: 'answer', result: { text: 'chance: 50%', data: {} } }, {})).verdict, 'pass');
  assert.equal((await judge(either, { kind: 'answer', result: { text: 'chance: 49%', data: {} } }, {})).verdict, 'wrong');
  const withError: ProbeCase = { ...either, expect: { contains: ['50%'], error: 'at most' } };
  assert.equal((await judge(withError, refusal, {})).verdict, 'pass');
  assert.equal((await judge(withError, { kind: 'refused', message: 'Something else' }, {})).verdict, 'wrong');
  assert.equal((await judge(withError, { kind: 'answer', result: { text: 'chance: 50%', data: {} } }, {})).verdict, 'pass');
  // Without "either", a refusal still fails a case that expects an answer.
  assert.equal((await judge({ ...either, outcome: undefined }, refusal, {})).verdict, 'wrong');
});

test('an output folder that cannot be written is a clear refusal on the CLI and over MCP', { skip: process.getuid?.() === 0 && 'root can write anywhere' }, async () => {
  const input = join(dir, 'in.txt');
  writeFileSync(input, 'abc');
  const locked = join(dir, 'locked');
  mkdirSync(locked);
  chmodSync(locked, 0o500);
  try {
    const run = spawnSync(process.execPath, ['src/cli.ts', 'sha256sums', '--inputs', input, '--output-dir', locked], { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.equal(run.stderr, `error: Cannot save the output files in ${locked} (permission denied); choose a folder you can write to with --output-dir (the "outputDir" argument over MCP)\n`);

    const client = new Client({ name: 'test', version: '0' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: ['src/cli.ts', 'mcp', '--all'] }));
    try {
      const reply = await client.callTool({ name: 'sha256sums', arguments: { inputs: [input], outputDir: locked } });
      assert.equal(reply.isError, true);
      assert.match((reply.content as { text: string }[])[0]!.text, /^Cannot save the output files in .*locked \(permission denied\); choose a folder you can write to/);
    } finally {
      await client.close();
    }
  } finally {
    chmodSync(locked, 0o700);
  }
});
