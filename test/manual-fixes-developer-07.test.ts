// Regression tests for the by-hand review of the developer tools (test/manual/batches/tools-developer-07.json):
// the notes and page settings the probe cases cannot check.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool } from '../src/index.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => {
  const tool = getTool(id);
  assert.ok(tool, `tool ${id} is registered`);
  return runTool(tool, args);
};

test('web-manifest-generator and security-txt-generator show their warnings in the note', async () => {
  const manifest = await call('web-manifest-generator', { name: 'Zürich Transit Planner', icons: '/icon-192.png 192x192', startUrl: '/index.html', scope: '/app/' });
  assert.match(manifest.note ?? '', /^Warnings: installable apps need a 192x192 and a 512x512 icon; the name is long .*; start_url \/index\.html is outside the scope \/app\/.*\.$/);
  assert.equal((await call('web-manifest-generator', { name: 'App' })).note, undefined);
  const far = await call('security-txt-generator', { contact: 'a@b.com', expires: '2028-06-30', today: '2026-12-14' });
  assert.equal(far.note, 'Warning: the expiry is more than a year away; RFC 9116 recommends less than a year.');
  const past = await call('security-txt-generator', { contact: 'a@b.com', expires: '2020-01-01', today: '2026-12-14' });
  assert.match(past.note ?? '', /expiry date has passed/);
  assert.equal(getTool('security-txt-generator')!.engine.params.today!.agentOnly, true);
});

test('htaccess-redirects reports chains and a skipped header row in the note', async () => {
  const chain = await call('htaccess-redirects', { input: '/a /b\n/b /c' });
  assert.equal(chain.note, '/a → /b → /c is a chain; point /a straight at /c.');
  const header = await call('htaccess-redirects', { input: 'Old URL,New URL\n/x /y' });
  assert.match(header.note ?? '', /Skipped the first line "Old URL,New URL", which looks like a header row/);
  assert.equal((await call('htaccess-redirects', { input: '/x /y' })).note, undefined);
});

test('k8s-manifest-generator notes an image without a tag', async () => {
  assert.match((await call('k8s-manifest-generator', { name: 'web', image: 'nginx' })).note ?? '', /nginx uses :latest \(or no tag\)/);
  assert.equal((await call('k8s-manifest-generator', { name: 'web', image: 'nginx:1.27' })).note, undefined);
});

test('js-minifier states the bytes saved', async () => {
  assert.equal((await call('js-minifier', { input: 'function  add ( a , b ) {\n  return a + b ;\n}\n' })).note, '45 → 30 bytes (33.3% smaller).');
});

test('regex-visualizer notes \\p without the u flag', async () => {
  assert.match((await call('regex-visualizer', { pattern: '^\\p{Lu}$' })).note ?? '', /add the u flag/);
  assert.equal((await call('regex-visualizer', { pattern: '^\\p{Lu}$', flags: 'u' })).note, undefined);
});

test('validators give line numbers in data too', async () => {
  const result = await call('github-actions-validator', { input: 'on: push\npermissions:\n  contents: read\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - name: Broken\n        run: echo ${{ github.sha\n' });
  const findings = (result.data as { findings: { path: string; line?: number }[] }).findings;
  assert.deepEqual(findings.map((f) => [f.path, f.line]), [['jobs.test.steps[0].run', 9]]);
});

test('sitemap-generator, meta-tag-generator and robots-txt-tester notes (batch 6)', async () => {
  const sitemap = await call('sitemap-generator', { urls: 'https://example.com/\nhttps://example.com\nhttps://other.com/' });
  assert.match(sitemap.note ?? '', /^Warnings: https:\/\/example\.com\/ is listed more than once.*URLs span several hosts/);
  const meta = await call('meta-tag-generator', { title: 'x'.repeat(87), description: 'd', image: 'https://e.com/a.png' });
  assert.equal(meta.note, 'Warning: the title is 87 characters; search results usually cut titles after about 60.');
  const robots = await call('robots-txt-tester', { robots: 'User-agent: Googlebot\nDisallow: /p\n', url: '/p', userAgent: 'Googlebot/2.1' });
  assert.equal(robots.note, 'Read Googlebot/2.1 as the product token googlebot.');
});
