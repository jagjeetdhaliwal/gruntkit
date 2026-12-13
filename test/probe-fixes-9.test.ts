// Regression tests for fix batch 9 of the probe findings (test/probe/cases).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool } from '../src/index.ts';
import { nodePlatform } from '../src/node/platform.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => {
  const tool = getTool(id);
  assert.ok(tool, `tool ${id} is registered`);
  return runTool(tool, args, await nodePlatform());
};
const text = async (id: string, args: Record<string, unknown> = {}) => (await call(id, args)).text;
const data = async (id: string, args: Record<string, unknown> = {}) => (await call(id, args)).data as Record<string, any>;
const svgFile = (name: string, svg: string) => ({ name, type: 'image/svg+xml', bytes: new TextEncoder().encode(svg) });

// ------------------------------------------------------------ injection and leaks

test('design tokens cannot close the rule they are written into', async () => {
  const css = await text('design-tokens-converter', { input: JSON.stringify({ x: { $value: 'red; } body { display:none' }, y: { $value: '</style><script>' } }) });
  assert.equal(css.split('}').length, 2, 'only the closing brace of :root');
  assert.doesNotMatch(css, /<\/style>|<script>/);
  // Ordinary values are untouched, including ; inside url().
  const ok = await text('design-tokens-converter', { input: JSON.stringify({ bg: { $value: 'url("data:image/png;base64,AAAA") no-repeat' }, c: { $value: '#fff' } }) });
  assert.match(ok, /--bg: url\("data:image\/png;base64,AAAA"\) no-repeat;\n  --c: #fff;/);
});

test('design tokens keep __proto__ groups as data in JS output', async () => {
  const js = await text('design-tokens-converter', { input: '{"__proto__":{"polluted":{"$value":"1"}}}', format: 'js' });
  assert.match(js, /"__proto__"/);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

test('HTTPie header values that start with = or @ are escaped, so they stay headers', async () => {
  const out = await text('httpie-generator', { input: 'https://example.com/', headers: 'X-A: =x\nX-B: @/etc/passwd\nX-C: a\\b' });
  assert.match(out, /X-A:\\=x/);
  assert.match(out, /X-B:\\@\/etc\/passwd/);
  assert.match(out, /X-C:a\\\\b/);
  const converted = await text('curl-converter', { input: "curl -H 'X-B: @/etc/passwd' https://example.com/", to: 'httpie' });
  assert.match(converted, /X-B:\\@\/etc\/passwd/);
});

test('svg-sprite-generator removes scripts, handlers and javascript: links', async () => {
  const icon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><title>t<script>x()</script></title><script>alert(1)</script><a href="javascript:alert(2)"><circle r="9" onclick="alert(3)" fill="red"/></a></svg>';
  const result = await call('svg-sprite-generator', { inputs: [svgFile('a.svg', icon)] });
  const sprite = new TextDecoder().decode(result.files![0]!.bytes);
  assert.doesNotMatch(sprite, /script|onclick|javascript:/i);
  assert.match(sprite, /<circle r="9" fill="red"\/>/);
  assert.equal((result.data as Record<string, number>).scriptsRemoved, 4);
});

test('svg-to-data-uri keeps quotes in text and apostrophes in attributes', async () => {
  const uri = await text('svg-to-data-uri', { input: `<svg xmlns="http://www.w3.org/2000/svg"><text font-family="Bob's font">say "hi"</text></svg>`, output: 'uri' });
  const svg = decodeURIComponent(uri.slice('data:image/svg+xml,'.length));
  assert.equal(svg, `<svg xmlns='http://www.w3.org/2000/svg'><text font-family='Bob&apos;s font'>say "hi"</text></svg>`);
});

test('har-viewer redaction covers response bodies, fragments and redirectURL', async () => {
  const har = { log: { entries: [
    { request: { method: 'POST', url: 'https://a.example/token' }, response: { status: 200, headers: [], content: { mimeType: 'application/json', text: '{"access_token":"T0KEN","n":1}' } } },
    { request: { method: 'GET', url: 'https://a.example/auth#access_token=FRAG&state=1' }, response: { status: 302, headers: [{ name: 'Location', value: 'https://b.example/cb#access_token=FRAG2' }], redirectURL: 'https://b.example/cb#id_token=FRAG3', content: { mimeType: 'text/html', text: '<p>eyJhbGciOiJIUzI1NiJ9.e30.sig</p>' } } },
    { request: { method: 'GET', url: 'https://a.example/x', headers: { Authorization: 'secret' } } },
  ] } };
  const out = await call('har-viewer', { input: JSON.stringify(har), output: 'redacted' });
  assert.doesNotMatch(out.text, /T0KEN|FRAG|eyJhbGci|secret/);
  assert.match(out.text, /\\"n\\":1/);
  assert.equal((out.data as Record<string, number>).responseBodiesRedacted, 2);
  assert.match(await text('har-viewer', { input: JSON.stringify(har) }), /3 requests/);
});

test('csp-builder reads a meta tag whose policy uses single quotes', async () => {
  const built = await data('csp-builder', { mode: 'build', input: 'default-src self\nobject-src none\nbase-uri none' });
  const parsed = await data('csp-builder', { input: built.meta });
  assert.deepEqual(parsed.directives, [{ name: 'default-src', sources: ["'self'"] }, { name: 'object-src', sources: ["'none'"] }, { name: 'base-uri', sources: ["'none'"] }]);
});

test('font names from files are escaped as CSS strings', async () => {
  const { cssString, cssValue } = await import('../src/engines/cssgen/preview.ts');
  assert.equal(cssString('Bad"Name\\</style>'), '"Bad\\"Name\\\\\\3c /style\\3e "');
  assert.equal(cssValue('1px solid rgb(0 0 0 / 50%)'), '1px solid rgb(0 0 0 / 50%)');
  assert.equal(cssValue('red; } x {'), 'red\\3b  \\7d  x \\7b ');
});
