import assert from 'node:assert/strict';
import { test } from 'node:test';
import { zipSync } from 'fflate';
import { getTool, runTool, ToolError } from '../src/index.ts';
import { globMatcher, userRegExp } from '../src/engines/patterns.ts';
import { nodePlatform } from '../src/node/platform.ts';

const platform = await nodePlatform();
const call = async (id: string, args: Record<string, unknown>) => runTool(getTool(id)!, args, platform);
const refuses = (id: string, args: Record<string, unknown>, pattern: RegExp) =>
  assert.rejects(call(id, args), (error: unknown) => error instanceof ToolError && pattern.test(error.message));

// V8 compiles a regular expression on its first match, so "too large" used to escape as a SyntaxError mid-run.
const digits = '9'.repeat(50_000);
const letters = 'abcdefghij'.repeat(10_000);

test('userRegExp refuses invalid and over-large patterns with a ToolError', () => {
  assert.equal(userRegExp('a+', 'g', '"pattern"').source, 'a+');
  assert.throws(() => userRegExp('(', '', '"pattern"'), (e: unknown) => e instanceof ToolError && e.message === '"pattern" is not a valid regular expression: Unterminated group');
  assert.throws(() => userRegExp(digits, '', '"pattern"'), (e: unknown) => e instanceof ToolError && /"pattern" is too long to search for/.test(e.message) && e.message.length < 300);
});

test('globMatcher matches like the old glob regular expressions, at any length', () => {
  const cases: [string, string, boolean][] = [
    ['*.txt', 'a.txt', true], ['*.txt', 'docs/a.txt', true], ['*.txt', 'a.txt.bak', false], ['docs/*', 'docs/x/y', true],
    ['?.md', 'a.md', true], ['?.md', 'ab.md', false], ['a*b*c', 'axxbyyc', true], ['a*b*c', 'axxbyy', false], ['*', '', true],
    ['', '', true], ['', 'a', false], ['a.b', 'axb', false], ['[x]', '[x]', true], ['**', 'abc', true], ['*a', 'bbba', true],
  ];
  for (const [glob, text, expected] of cases) assert.equal(globMatcher(glob)(text), expected, `${glob} ~ ${text}`);
  assert.equal(globMatcher(letters)(letters), true);
  assert.equal(globMatcher(letters)('a.txt'), false);
});

test('tools that take a pattern refuse a bad one cleanly', async () => {
  await refuses('regex-tester', { input: 'x', pattern: digits }, /"pattern" is too long/);
  await refuses('regex-match-extractor', { input: 'x', pattern: digits }, /"pattern" is too long/);
  await refuses('regex-splitter', { input: 'x', pattern: letters }, /"pattern" is too long/);
  await refuses('find-replace', { input: 'x', find: digits, replace: 'y' }, /"find" is too long/);
  await refuses('find-replace', { input: 'x', find: '(', replace: 'y', regex: true }, /"find" is not a valid regular expression: Unterminated group/);
  await refuses('text-redactor', { input: 'abc', terms: letters }, /"terms" is too long/);
});

test('tools that match text without a regular expression answer instead of failing', async () => {
  await refuses('aria-reference', { input: letters }, /^No ARIA role matches "abcdefghij/);
  await refuses('aria-reference', { input: 'x(' }, /No ARIA role matches "x\("/);
  assert.deepEqual(((await call('aria-reference', { input: '<nav>' })).data as { roles: { role: string }[] }).roles.map((r) => r.role).slice(0, 1), ['navigation']);
  assert.equal((await call('word-unscrambler', { letters: 'tseaht', pattern: letters })).text, 'No words found.');
  const zip = { name: 'a.zip', type: 'application/zip', bytes: zipSync({ 'a.txt': new Uint8Array([1]), 'docs/b.md': new Uint8Array([2]) }) };
  await refuses('zip-browser', { input: zip, filter: letters }, /No entry matches/);
  const listed = (await call('zip-browser', { input: zip, filter: 'docs/*' })).data as { entries: { path: string }[] };
  assert.deepEqual(listed.entries.map((e) => e.path), ['docs/b.md']);
});
