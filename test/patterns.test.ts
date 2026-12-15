import assert from 'node:assert/strict';
import { test } from 'node:test';
import { zipSync } from 'fflate';
import { getTool, runTool, ToolError } from '../src/index.ts';
import { globMatcher, userRegExp } from '../src/engines/patterns.ts';
import { regexSyntaxError } from '../src/engines/regex-syntax.ts';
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

// Why each of these is refused, in the words the tools use in every engine (they are V8's).
const BAD: [source: string, flags: string, reason: string][] = [
  ['(', '', 'Unterminated group'], ['(?:a', '', 'Unterminated group'], ['a(?=b', 'u', 'Unterminated group'], ['((a)', '', 'Unterminated group'],
  [')', '', "Unmatched ')'"], ['a)', 'u', "Unmatched ')'"], ['(a))', '', "Unmatched ')'"],
  ['*', '', 'Nothing to repeat'], ['a**', '', 'Nothing to repeat'], ['^*', '', 'Nothing to repeat'], ['a|+', '', 'Nothing to repeat'], ['(?:?)', '', 'Nothing to repeat'],
  ['{1}', '', 'Nothing to repeat'], ['\\b+', '', 'Nothing to repeat'], ['x{1}{2}', '', 'Nothing to repeat'], ['a+*', 'u', 'Nothing to repeat'],
  ['\\', '', '\\ at end of pattern'], ['[\\', '', '\\ at end of pattern'], ['a\\', 'u', '\\ at end of pattern'],
  ['[', '', 'Unterminated character class'], ['[a-', '', 'Unterminated character class'], ['[\\]', '', 'Unterminated character class'], ['[^', 'u', 'Unterminated character class'],
  ['[z-a]', '', 'Range out of order in character class'], ['[\\u{1F600}-\\u{1F5FF}]', 'u', 'Range out of order in character class'], ['[b-\\x41]', '', 'Range out of order in character class'],
  ['[\\d-z]', 'u', 'Invalid character class'], ['[a-\\w]', 'u', 'Invalid character class'],
  ['a{2,1}', '', 'numbers out of order in {} quantifier'], ['a{99999999999,5}', 'u', 'numbers out of order in {} quantifier'],
  ['a{', 'u', 'Incomplete quantifier'], ['a{1,', 'u', 'Incomplete quantifier'], ['a{,2}', 'u', 'Incomplete quantifier'],
  ['{', 'u', 'Lone quantifier brackets'], ['}', 'u', 'Lone quantifier brackets'], [']', 'u', 'Lone quantifier brackets'], ['a]', 'v', 'Lone quantifier brackets'],
  ['(?<=a)*', '', 'Invalid quantifier'], ['(?<!a){2}', '', 'Invalid quantifier'], ['(?=a)+', 'u', 'Invalid quantifier'], ['(?!a)?', 'u', 'Invalid quantifier'],
  ['(?', '', 'Invalid group'], ['(?x)', '', 'Invalid group'], ['(?i)', '', 'Invalid group'], ['(?i=a)', '', 'Invalid group'], ['(?i<a>b)', '', 'Invalid group'],
  ['(?ii:a)', '', 'Repeated flag in flag group'], ['(?i-i:a)', '', 'Repeated flag in flag group'], ['(?i--m:a)', '', 'Multiple dashes in flag group'], ['(?-:a)', '', 'Invalid flag group'],
  ['(?<1a>.)', '', 'Invalid capture group name'], ['(?<a', '', 'Invalid capture group name'], ['(?<>.)', '', 'Invalid capture group name'], ['(?<a b>.)', 'u', 'Invalid capture group name'],
  ['(?<a>.)\\k<a', '', 'Invalid capture group name'], ['\\k<1>', 'u', 'Invalid capture group name'], ['(?<a\\x>.)', '', 'Invalid capture group name'],
  ['(?<a>.)(?<a>.)', '', 'Duplicate capture group name'], ['(?<a>(?<a>.))', '', 'Duplicate capture group name'], ['(?<a>.)|(?<b>.)(?<b>.)', 'u', 'Duplicate capture group name'],
  ['(?:(?<a>x)|y)(?<a>z)', '', 'Duplicate capture group name'], ['(?<year>\\d{4})-(?<year>\\d{2})', '', 'Duplicate capture group name'],
  ['(?<a>.)\\k', '', 'Invalid named reference'], ['\\k', 'u', 'Invalid named reference'], ['\\k{a}', 'u', 'Invalid named reference'],
  ['(?<a>.)\\k<b>', '', 'Invalid named capture referenced'], ['\\k<a>', 'u', 'Invalid named capture referenced'],
  ['\\1', 'u', 'Invalid escape'], ['(a)\\2', 'u', 'Invalid escape'], ['\\a', 'u', 'Invalid escape'], ['\\-', 'u', 'Invalid escape'], ['\\x4', 'u', 'Invalid escape'], ['[\\e]', 'u', 'Invalid escape'], ['(?<a>.)[\\k]', '', 'Invalid escape'],
  ['\\00', 'u', 'Invalid decimal escape'], ['[\\1]', 'u', 'Invalid decimal escape'], ['\\07', 'u', 'Invalid decimal escape'],
  ['\\u{110000}', 'u', 'Invalid Unicode escape'], ['\\u12', 'u', 'Invalid Unicode escape'], ['\\u{}', 'u', 'Invalid Unicode escape'], ['\\c', 'u', 'Invalid Unicode escape'], ['\\c1', 'u', 'Invalid Unicode escape'], ['(?<\\u{110000}>.)', '', 'Invalid Unicode escape'],
  ['\\p{Foo}', 'u', 'Invalid property name'], ['\\p', 'u', 'Invalid property name'], ['\\p{L', 'u', 'Invalid property name'], ['\\P{Script=Nope}', 'v', 'Invalid property name'], ['\\p{L=}', 'u', 'Invalid property name'],
  ['[\\p{Foo}]', 'u', 'Invalid property name in character class'], ['[a\\P{]', 'u', 'Invalid property name in character class'],
  // The first thing wrong is the one named, as in V8, whatever else follows.
  ['a**(', '', 'Nothing to repeat'], ['[z-a](', '', 'Range out of order in character class'], ['(?<a>.)(?<a>.)[', '', 'Duplicate capture group name'], ['(\\', '', '\\ at end of pattern'],
];
// The same name twice where both groups can take part, in shapes the V8 in Node 24 (13.6) lets through or reports
// later; Chromium 159, Firefox 159 and WebKit 27.2 refuse each of them for the repeated name, so this engine may
// say that, say nothing, or name the unclosed group.
const BAD_NEWER_ENGINES: [source: string, flags: string, reason: string][] = [
  ['(?<a>.)(?:x|(?<a>.))', '', 'Duplicate capture group name'], ['(?<a>.)(?=y|(?<a>.))', 'u', 'Duplicate capture group name'], ['(?<a>(?<a>.)', '', 'Duplicate capture group name'],
];
// What looks odd and is valid: nothing is said about these.
const GOOD: [source: string, flags: string][] = [
  ['a{', ''], ['{', ''], [']', ''], ['}', ''], ['a{,2}', ''], ['\\k<a>', ''], ['\\k', ''], ['\\1', ''], ['\\8', ''], ['[\\d-z]', ''], ['(?=a)*', ''], ['\\c', ''], ['[\\c1]', ''], ['\\u{41}', ''], ['\\x4', ''], ['\\a\\-', ''],
  ['(?<a>.)|(?<a>.)', ''], ['(?:(?<a>x)|(?<a>y))\\k<a>', ''], ['(?<a>x)|(?:y(?<a>z))', 'u'], ['(?<a>.\\k<a>)', ''], ['(?<a>.)\\k<a>', 'u'], ['(a)\\1', 'u'], ['\\2(a)(b)', 'u'],
  ['(?i:a)(?-i:b)(?i-m:c)(?s-i:d)', ''], ['\\p{L}\\P{Script=Greek}[\\p{Lu}\\p{gc=Nd}]', 'u'], ['[\\u{1F600}-\\u{1F64F}]', 'u'], ['[\\uD83D\\uDE00-\\uD83D\\uDE4F]', 'u'],
  ['(?<$_\\u0061\\u{62}>.)', ''], ['a{2,}?', 'u'], ['a{2,99999999999}', 'u'], ['[]', ''], ['[^]', 'u'], ['[\\b\\-]', 'u'], ['\\/\\^\\$\\.\\*\\+\\?\\(\\)\\[\\]\\{\\}\\|', 'u'], ['[a-]', 'u'], ['[-a]', 'u'],
  ['(?<=a)(?<!b)(?=c)(?!d)', 'u'], ['\\0', 'u'], ['\\cA\\x41\\u0041\\u{1F600}', 'u'], ['\\377\\18', ''], ['[\\q{ab}--a]', 'v'],
];
/** The engine's own reason for refusing a pattern, or null if it takes it (V8's wording, without the source). */
const engineSays = (source: string, flags: string): string | null => {
  try { new RegExp(source, flags); return null; } catch (error) { const message = (error as Error).message; return message.slice(message.lastIndexOf(': ') + 2); }
};

test('regexSyntaxError says why a pattern is refused in fixed words, the ones V8 uses', () => {
  for (const [source, flags, reason] of BAD) {
    assert.equal(regexSyntaxError(source, flags), reason, `/${source}/${flags}`);
    assert.equal(engineSays(source, flags), reason, `this engine on /${source}/${flags}`);
  }
  for (const [source, flags, reason] of BAD_NEWER_ENGINES) {
    assert.equal(regexSyntaxError(source, flags), reason, `/${source}/${flags}`);
    const theirs = engineSays(source, flags);
    assert.ok(theirs === reason || theirs === null || theirs === 'Unterminated group', `this engine on /${source}/${flags}: ${theirs}`);
  }
  for (const [source, flags] of GOOD) {
    assert.equal(engineSays(source, flags), null, `this engine on /${source}/${flags}`);
    assert.equal(regexSyntaxError(source, flags), null, `/${source}/${flags}`);
  }
  // Every reason reaches the tools' message, after the name of the argument.
  for (const [source, flags, reason] of BAD) assert.throws(() => userRegExp(source, flags, '"pattern"'), (e: unknown) => e instanceof ToolError && e.message === `"pattern" is not a valid regular expression: ${reason}`);
  // The v flag's classes are left to the engine, whose own reason is passed on.
  assert.equal(regexSyntaxError('[a&&&b]', 'v'), null);
  assert.throws(() => userRegExp('[a&&&b]', 'v', '"pattern"'), (e: unknown) => e instanceof ToolError && e.message === '"pattern" is not a valid regular expression: Invalid character in character class');
});

test('regexSyntaxError agrees with this engine on 40,000 made-up patterns', () => {
  const pieces = ['(', ')', ')', '(?:', '(?=', '(?!', '(?<=', '(?<!', '(?<a>', '(?<a>', '(?<b>', '(?<', '(?', '[', ']', '[^', '-', '\\', '\\k<a>', '\\k<b>', '\\k', '\\1', '\\2', '\\0', '\\8', '\\c', '\\cA', '\\c1',
    '\\x', '\\x41', '\\u', '\\u{', '\\u{41}', '\\u{110000}', '\\u0041', '\\uD83D', '\\uDE00', '}', '{', '{1}', '{2,1}', '{1,', '{1,}', '{,2}', '{99999999999}', ',', '*', '+', '?', '|', '|', '^', '$', '.', 'a', 'z', '1', '0', '7', '9',
    '\\d', '\\w', '\\S', '\\p{L}', '\\p{', '\\P{Lu}', '\\p{Script=Greek}', '\\p{Foo}', '\\p{L=}', '\\p', '\\b', '\\B', '\\-', '\\/', '\\a', '\\n', '\\.', '\\]', '\\[', '\\(', '😀', '\uD83D', '<', '>', '=', '!', ':',
    '(?i:', '(?-i:', '(?i-m:', '(?ii:', '(?-:', '(?i', 'k', 'c', 'u', 'x', '_', 'é', ' ', '/', '&&', '--', '\\q{ab}', '\\00', '\\377', '\\18', '(?<\\u0061>', '(?<1>', '\\k<', '\\k<a', 'z-a', 'a-\\d'];
  let seed = 20261215;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
  const pick = <T>(list: T[]): T => list[Math.floor(random() * list.length)]!;
  const count = { refused: 0, taken: 0, left: 0, later: 0 };
  for (let i = 0; i < 40_000; i++) {
    const source = Array.from({ length: 1 + Math.floor(random() * (random() < 0.5 ? 4 : 14)) }, () => pick(pieces)).join('');
    const flags = pick(['', '', 'u', 'u', 'v', 'i', 'iu']);
    const theirs = engineSays(source, flags);
    const ours = regexSyntaxError(source, flags);
    count[theirs === null ? 'taken' : 'refused']++;
    if (ours === theirs) continue;
    // The v flag's classes are not read (see regex-syntax.ts).
    if (ours === null && flags.includes('v') && source.includes('[')) { count.left++; continue; }
    // The V8 in Node 24 misses a repeated name in some shapes (see BAD_NEWER_ENGINES) and so names a later mistake.
    if (ours === 'Duplicate capture group name' && theirs !== null) { count.later++; continue; }
    assert.fail(`/${source}/${flags}: this engine says ${theirs ?? 'it is valid'}, regexSyntaxError says ${ours ?? 'nothing'}`);
  }
  assert.ok(count.refused > 20_000 && count.taken > 4_000 && count.later < 400, JSON.stringify(count));
});

test('regexSyntaxError reads a huge pattern in one pass', () => {
  const started = performance.now();
  assert.equal(regexSyntaxError(`${'(?<a>x)|'.repeat(30_000)}(`, ''), 'Unterminated group');
  assert.equal(regexSyntaxError(`${'(?<a>x)|'.repeat(30_000)}y(?<a>z)(?<a>z)`, 'u'), 'Duplicate capture group name');
  assert.equal(regexSyntaxError('(?<b>'.repeat(30_000), ''), 'Unterminated group');
  assert.equal(regexSyntaxError(`${'(?:'.repeat(200_000)}(?<a>x)${')'.repeat(200_000)}(?<a>y)`, ''), 'Duplicate capture group name');
  assert.equal(regexSyntaxError(`${'[a-z]\\k<n>(?:b|c)'.repeat(50_000)}*+`, 'u'), 'Nothing to repeat');
  assert.ok(performance.now() - started < 3000, `${Math.round(performance.now() - started)} ms`);
  // How many groups a pattern may have is the engine's limit, not syntax: past V8's 32,767 nothing is said, and the
  // engine's own reason is what the tools pass on.
  assert.equal(regexSyntaxError('()'.repeat(32_767) + ')', ''), "Unmatched ')'");
  assert.equal(regexSyntaxError('()'.repeat(32_768) + ')', ''), null);
  assert.throws(() => userRegExp('()'.repeat(32_768), '', '"pattern"'), (e: unknown) => e instanceof ToolError && e.message === '"pattern" is not a valid regular expression: Too many captures');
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
