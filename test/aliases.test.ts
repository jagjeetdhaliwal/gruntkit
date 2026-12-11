import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { aliases } from '../src/aliases.ts';
import { searchTools } from '../src/search.ts';
import { getTool, resolveTool, tools } from '../src/tools.ts';
import { runOnNode } from '../src/node/run.ts';

// Browser apps are not importable in Node, so their ids are read from source.
const appDir = new URL('../web/src/apps/', import.meta.url);
const appIds = new Set(readdirSync(appDir).filter((file) => file.endsWith('.ts')).flatMap((file) => [...readFileSync(new URL(file, appDir), 'utf8').matchAll(/\bid: '([a-z0-9-]+)'/g)].map((m) => m[1]!)));

test('every alias is a fresh id that points at something real', () => {
  const ids = new Set(tools.map((tool) => tool.id));
  const seen = new Set<string>();
  for (const alias of aliases) {
    assert.match(alias.id, /^[a-z0-9]+(-[a-z0-9]+)*$/, alias.id);
    assert.ok(!ids.has(alias.id), `${alias.id} is already a tool id`);
    assert.ok(!seen.has(alias.id), `${alias.id} is listed twice`);
    seen.add(alias.id);
    assert.ok(alias.blurb.length > 20 && alias.blurb.endsWith('.'), `${alias.id} has a sentence`);
    if (alias.app) continue;
    const tool = getTool(alias.target);
    assert.ok(tool, `${alias.id} -> ${alias.target} exists`);
    for (const key of Object.keys(alias.preset ?? {})) assert.ok(key in tool.params, `${alias.id}: preset "${key}" is a parameter of ${tool.id}`);
  }
});

test('every jellykit name is a tool, an app or an alias', () => {
  const parity = ['data', 'developer', 'text', 'calc', 'convert', 'design', 'pdf', 'files', 'images', 'compose', 'apps', 'media'].flatMap((name) => {
    try { return JSON.parse(readFileSync(new URL(`../parity/${name}.json`, import.meta.url), 'utf8')) as { ref: string; status: string }[]; } catch { return []; }
  });
  const known = new Set([...tools.map((tool) => tool.id), ...aliases.map((alias) => alias.id)]);
  const missing = [...new Set(parity.filter((entry) => entry.status !== 'skipped').map((entry) => entry.ref))].filter((ref) => !known.has(ref) && !appIds.has(ref));
  assert.deepEqual(missing, []);
});

test('an alias runs its tool with its preset, and the caller can override it', async () => {
  assert.equal((await runOnNode(resolveTool('word-counter')!.tool, { input: 'one two three' })).text.includes('3'), true);
  const sorted = resolveTool('json-sort-keys')!;
  assert.equal((await runOnNode(sorted.tool, { ...sorted.preset, input: '{"b":1,"a":2}', indent: 0 })).text, '{"a":2,"b":1}');
  assert.equal((await runOnNode(sorted.tool, { ...sorted.preset, input: '{"b":1,"a":2}', indent: 0, sortKeys: false })).text, '{"b":1,"a":2}');
  const csv = resolveTool('mock-csv')!;
  assert.match((await runOnNode(csv.tool, { ...csv.preset, count: 1 })).text, /^id,name,email\n/);
});

test('unit, date and money aliases give the answer their name promises', async () => {
  const run = async (id: string, args: Record<string, unknown>) => {
    const found = resolveTool(id)!;
    return runOnNode(found.tool, { ...found.preset, ...args });
  };
  assert.match((await run('kg-to-lbs', { value: 1 })).text, /= 2\.20462262185 lb/);
  assert.match((await run('fahrenheit-to-celsius', { value: 212 })).text, /= 100 C/);
  assert.match((await run('inches-to-cm', { value: 1 })).text, /= 2\.54 cm/);
  assert.equal((await run('binary-to-text', { input: '01001000 01101001' })).text, 'Hi');
  assert.equal((await run('hourly-to-salary', { amount: 25 })).data && ((await run('hourly-to-salary', { amount: 25 })).data as { annual: number }).annual, 52000);
  // "today" is read in UTC by the engine; the website fills in the visitor's own date instead.
  const today = new Date().toISOString().slice(0, 10);
  const ninety = new Date(Date.parse(`${today}T00:00:00Z`) + 90 * 86_400_000).toISOString().slice(0, 10);
  assert.equal(((await run('90-days-from-today', {})).data as { date: string }).date, ninety);
  assert.match((await run('pst-to-est', { input: '2026-07-01T09:00' })).text, /America\/New_York\s+2026-07-01T12:00:00-04:00/);
});

test('searching by an alias name finds the tool', () => {
  assert.equal(searchTools(tools, 'word counter')[0]?.id, 'text-stats');
  assert.equal(searchTools(tools, 'webp to png')[0]?.id, 'image-to-png');
  assert.equal(searchTools(tools, 'emi calculator')[0]?.id, 'loan-calculator');
});
