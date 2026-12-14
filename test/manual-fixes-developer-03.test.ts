// Regression tests for the by-hand review of the developer tools (test/manual/batches/tools-developer-03.json):
// the notes and page settings the probe cases cannot check.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool } from '../src/index.ts';
import { shellWords } from '../src/engines/developer/http-snippets.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => {
  const tool = getTool(id);
  assert.ok(tool, `tool ${id} is registered`);
  return runTool(tool, args);
};

test('reference tables are shown unwrapped, in aligned columns', async () => {
  for (const id of ['http-status', 'mime-lookup', 'http-headers-reference', 'git-commands', 'ascii-table', 'regex-library']) {
    assert.equal(getTool(id)!.engine.display?.pre, true, id);
  }
  const result = await call('http-status', { input: '30' });
  assert.ok(!result.text.includes('\t'));
  assert.match(result.text, /^code  phrase {14}meaning\n300   Multiple Choices {4}Several representations/);
});

test('reference notes: ascii decimal reading, mime .ts, partial git matches', async () => {
  assert.equal((await call('ascii-table', { input: '65' })).note, 'Read as decimal 65; for hex 65 (e) write 0x65.');
  assert.equal((await call('ascii-table', { input: '0' })).note, undefined);
  assert.match((await call('mime-lookup', { input: 'app.ts' })).note ?? '', /TypeScript/);
  assert.match((await call('git-commands', { input: 'discard staged file changes' })).note ?? '', /^No row has every word; these have 3 of 4\.$/);
});

test('regex-library gives just the pattern for one match', async () => {
  const one = await call('regex-library', { input: 'ipv6' });
  assert.ok(!one.text.includes('\n'));
  assert.ok(new RegExp(one.text).test('2001:db8::1'));
  assert.match(one.note ?? '', /^IPv6 address: .* Example: 2001:db8::8a2e:370:7334$/);
  const many = await call('regex-library', { input: 'address' });
  assert.match(many.text, /^Email address \(loose\)\n {2}\^\[\^\\s@\]\+@/m);
});

test('url-parser notes an assumed scheme and broken escapes', async () => {
  assert.match((await call('url-parser', { input: 'example.com:8080/x' })).note ?? '', /^No scheme was given, so this is read as http:\/\/example\.com:8080\/x/);
  assert.match((await call('url-parser', { input: 'https://e.com/?x=%E0%A4%A' })).note ?? '', /Broken percent escapes in x=%E0%A4%A/);
  assert.equal((await call('url-parser', { input: 'https://e.com/?x=%C3%A9' })).note, undefined);
  assert.match((await call('query-string-parser', { input: 'a=%E9&b=1' })).note ?? '', /in a=%E9:/);
});

test('url-cleaner and utm-cleaner say what was removed', async () => {
  assert.equal((await call('url-cleaner', { input: 'https://e.com/?utm_source=a&fbclid=b&gclid=c&k=1' })).note, 'Removed: utm_source, fbclid, gclid.');
  assert.equal((await call('url-cleaner', { input: 'https://e.com/?k=1' })).note, 'No tracking parameters found; the URL is unchanged.');
  assert.equal((await call('utm-cleaner', { input: 'https://e.com/?fbclid=1' })).note, 'No utm_* parameters found; the URL is unchanged.');
  assert.equal((await call('url-cleaner', { input: 'https://x.com/a/status/1?s=20&t=abc&ref_src=twsrc' })).text, 'https://x.com/a/status/1');
});

test('utm-builder field hints explain each field', () => {
  const params = getTool('utm-builder')!.params;
  for (const field of ['source', 'medium', 'campaign', 'term', 'content', 'id']) {
    assert.ok(!params[field]!.description.startsWith('Value for'), field);
    assert.match(params[field]!.description, new RegExp(`Becomes utm_${field}\\.$`));
  }
});

test('regex-tester reads a pasted /pattern/flags literal, with a note', async () => {
  const result = await call('regex-tester', { input: 'A1 b22', pattern: '/[a-z]\\d+/i', flags: 'g' });
  assert.equal(result.text, '2 matches for /[a-z]\\d+/gi\n1. [0-2] "A1"\n2. [3-6] "b22"');
  assert.match(result.note ?? '', /^Read as a JavaScript regex literal: pattern \[a-z\]\\d\+, flags gi\./);
});

test('shell dialects: cmd ^ escapes and argv quoting, PowerShell quotes', () => {
  assert.deepEqual(shellWords('curl ^"https://e.com/a?b=1^&c=2^" ^\n  -H ^"x: 1^"'), ['curl', 'https://e.com/a?b=1&c=2', '-H', 'x: 1']);
  // Microsoft C runtime: 2n backslashes before a quote give n and toggle quoting; 2n+1 give n and a literal quote.
  assert.deepEqual(shellWords('curl ^\n "a\\\\" "b\\"c" d\\e'), ['curl', 'a\\', 'b"c', 'd\\e']);
  assert.deepEqual(shellWords("curl `\n  -d 'it''s' `\n  \"x`ty\""), ['curl', '-d', "it's", 'x\ty']);
  assert.deepEqual(shellWords('docker run -v C:\\data:/data nginx', { program: 'docker run', variables: true }), ['docker', 'run', '-v', 'C:\\data:/data', 'nginx']);
  assert.deepEqual(shellWords('docker run ^\n -v %CD%:/app nginx', { program: 'docker run', variables: true }), ['docker', 'run', '-v', '${PWD}:/app', 'nginx']);
  assert.throws(() => shellWords('curl https://e.com > out.json'), /remove it and everything after it/);
});
