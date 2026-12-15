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

// ------------------------------------------------------------ resource limits

test('deep nesting is refused with a clear message, not a stack overflow', async () => {
  const deep = '['.repeat(5000) + ']'.repeat(5000);
  for (const [id, args] of [
    ['json-flatten', { input: deep }], ['json-to-yaml', { input: deep }], ['json-to-toml', { input: `{"a":${deep}}` }],
    ['json-to-plist', { input: deep }], ['json5-to-json', { input: deep }], ['yaml-formatter', { input: deep }],
  ] as const) {
    await assert.rejects(call(id, args), /deep|levels|nest/i, id);
  }
  await assert.rejects(call('css-formatter', { input: '.a{'.repeat(5000) + '}'.repeat(5000) }), /deep|levels|nest/i);
  await assert.rejects(call('js-beautifier', { input: '('.repeat(5000) + ')'.repeat(5000) }), /deep/i);
});

test('graphql-formatter and html-formatter stay fast on large input', async () => {
  const started = Date.now();
  await call('graphql-formatter', { input: `{ ${Array.from({ length: 20000 }, (_, i) => `f${i}`).join(' ')} }` });
  await call('html-formatter', { input: Array.from({ length: 2000 }, (_, i) => `${'  '.repeat(i)}- x`).join('\n') });
  assert.ok(Date.now() - started < 5000, `took ${Date.now() - started} ms`);
});

// ------------------------------------------------------------ crashes

test('dates beyond the range JavaScript can hold are described, not thrown', async () => {
  const { isoDate } = await import('../src/engines/iso-date.ts');
  assert.equal(isoDate(0), '1970-01-01T00:00:00.000Z');
  assert.match(isoDate(1e300), /outside the range of dates/);
  const cookie = await text('cookie-parser', { input: 'Set-Cookie: a=b; Max-Age=99999999999999999', at: '2025-01-01T00:00:00Z' });
  assert.match(cookie, /400 days/);
  await assert.rejects(call('snowflake-decoder', { input: '1', platform: 'custom', epoch: 1e20 }), /epoch/i);
});

test('jwt-verify and pem-jwk-converter refuse broken JWK sets', async () => {
  await assert.rejects(call('pem-jwk-converter', { input: '{"keys":[null]}' }), /keys\[0\]/);
  await assert.rejects(call('pem-jwk-converter', { input: '{"keys":[]}' }), /no keys|empty/i);
});

test('self-signed-cert writes GeneralizedTime outside 1950-2049 and refuses years past 9999', async () => {
  await assert.rejects(call('self-signed-cert', { commonName: 'far.test', notBefore: '9999-01-01T00:00:00Z', days: 3650 }), /9999/);
  const old = await text('self-signed-cert', { commonName: 'old.test', notBefore: '1949-06-01T00:00:00Z', days: 10 });
  const decoded = await data('x509-decoder', { input: old });
  assert.equal(decoded.notBefore, '1949-06-01T00:00:00.000Z');
});

test('ssh-key-fingerprint refuses truncated or padded key data', async () => {
  const good = 'AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl';
  assert.match(await text('ssh-key-fingerprint', { input: `ssh-ed25519 ${good}` }), /SHA256:/);
  const bytes = Uint8Array.from(atob(good), (c) => c.charCodeAt(0));
  const short = btoa(String.fromCharCode(...bytes.subarray(0, 19 + 4 + 16))).replace(/=+$/, '');
  await assert.rejects(call('ssh-key-fingerprint', { input: `ssh-ed25519 ${short}` }), /truncated|32/);
});

test('query-string-builder names a lone surrogate instead of throwing URIError', async () => {
  await assert.rejects(call('query-string-builder', { input: 'x=\ud800' }), /lone surrogate/);
});

// ------------------------------------------------------------ JS, TS and source tools

test('a regex after the ) of if or the } of a block or declaration keeps its text', async () => {
  const { lexJs } = await import('../src/engines/source/js-lexer.ts');
  const regexes = (code: string) => lexJs(code).filter((t) => t.type === 'regex').map((t) => t.text);
  assert.deepEqual(regexes('if (x) /re/.test(s)'), ['/re/']);
  assert.deepEqual(regexes('if (x) {} / a +b/.test(s)'), ['/ a +b/']);
  assert.deepEqual(regexes("function f(){}\n/'/.test(s)"), ["/'/"]);
  assert.deepEqual(regexes('class A { m() {} }\n/x/.test(s)'), ['/x/']);
  // Still division after an expression.
  assert.deepEqual(regexes('const a = (b) / 2 / c; x = {a: 1} / 2; y = function () {} / 2; z = a[0] / 2 / 3'), []);
});

test('js-beautifier: semicolon-free code, for (;;) and TypeScript generics before =', async () => {
  assert.equal(await text('js-beautifier', { input: 'let x = 5\nlet y = x\nconsole.log(y)' }), 'let x = 5\nlet y = x\nconsole.log(y)');
  assert.match(await text('js-beautifier', { input: 'const total = a\n+ b' }), /\n {2}\+ b/);
  assert.match(await text('js-beautifier', { input: 'for(;;){break}' }), /^for \(;;\) \{/);
  const ts = await text('typescript-formatter', { input: "type C<T>=T extends string?'s':never;let x:Map<string,Set<number>>=new Map();" });
  assert.match(ts, /type C<T> = T extends string \? 's' : never;\nlet x: Map<string, Set<number>> = new Map\(\);/);
});

test('json-schema-to-typescript: root allOf is a type alias and alias cycles are refused', async () => {
  const root = await text('json-schema-to-typescript', { schema: '{"allOf":[{"type":"object","properties":{"a":{"type":"string"}}},{"type":"object","properties":{"b":{"type":"number"}},"required":["b"]}]}' });
  assert.match(root, /^export type Root = \{/);
  assert.match(await text('json-schema-to-typescript', { schema: '{"type":"object","properties":{"a":{"type":"string","description":"a { b"}}}' }), /^export interface Root \{/);
  await assert.rejects(call('json-schema-to-typescript', { schema: '{"$defs":{"A":{"$ref":"#/$defs/B"},"B":{"$ref":"#/$defs/A"}},"$ref":"#/$defs/A"}' }), /only point at each other/);
});

test('graphql-to-typescript renames types TypeScript reserves, keeping __typename', async () => {
  const out = await text('graphql-to-typescript', { input: 'type delete { a: Int }\ntype Q { d: delete }' });
  assert.match(out, /export interface deleteType \{\n {2}__typename\?: 'delete';/);
  assert.match(out, /d: deleteType \| null;/);
});

test('html-to-jsx keeps <pre> white space and writes boolean attributes bare', async () => {
  assert.equal(await text('html-to-jsx', { input: '<pre>  line1\n    line2</pre>' }), "<pre>{'  line1\\n    line2'}</pre>");
  assert.equal(await text('html-to-jsx', { input: '<pre>\nx &lt; y</pre>' }), '<pre>x &lt; y</pre>');
  assert.equal(await text('html-to-jsx', { input: '<input type="checkbox" checked="checked" disabled="">' }), '<input type="checkbox" defaultChecked disabled />');
});

// ------------------------------------------------------------ the rest

test('svg-path-editor: exponents, mirrored and stretched rotated arcs, and huge results', async () => {
  assert.match(await text('svg-path-editor', { input: 'M0 0 L1e2 1E-1' }), /^M0 0 L100 0\.1\n/);
  assert.match(await text('svg-path-editor', { input: 'M0 0 A20 40 30 0 1 10 0', scale: '-1,1' }), /^M0 0 A20 40 -30 0 0 -10 0\n/);
  const stretched = await data('svg-path-editor', { input: 'M0 0 A20 40 30 0 1 10 0', scale: '2,1' });
  assert.deepEqual(stretched.bbox, { x: 0, y: -0.927, width: 20, height: 0.927 });
  await assert.rejects(call('svg-path-editor', { input: 'M0 0 L10 10', scale: '1e308' }), /too large/);
});

test('css-specificity ends a hex escape at one white space', async () => {
  assert.deepEqual((await data('css-specificity', { input: '.\\31 23 #\\#id' })).selectors[0].specificity, [1, 1, 0]);
});

test('CSS generators refuse what CSS would drop and keep what it allows', async () => {
  await assert.rejects(call('css-animation-generator', { name: 'none' }), /keyword/);
  await assert.rejects(call('css-animation-generator', { timing: 'cubic-bezier(2, 0, 0, 1)' }), /between 0 and 1/);
  await assert.rejects(call('css-animation-generator', { timing: 'steps(0)' }), /at least 1/);
  assert.match(await text('css-animation-generator', { timing: 'steps(4, jump-none)' }), /steps\(4, jump-none\)/);
  await assert.rejects(call('css-grid-generator', { columns: 'minmax(100px,' }), /never closed/);
  await assert.rejects(call('css-grid-generator', { gap: '-4px' }), /negative/);
  await assert.rejects(call('flexbox-generator', { gap: '1px 2px 3px' }), /one or two/);
  assert.doesNotMatch(await text('clip-path-generator', { shape: 'regular-polygon', rotate: 1e308 }), /NaN/);
  assert.match(await text('css-gradient-text', { colors: 'red blue green' }), /#ff0000, #0000ff, #008000/);
  await assert.rejects(call('css-gradient-text', { colors: '#f00, #00f); } body { x: y' }), /\)/);
  await assert.rejects(call('css-gradient-text', { angle: 1e308 }), /angle/);
  await assert.rejects(call('cubic-bezier-editor', { curve: '0.25, 0.1, 0.25, 1e308' }), /y1 and y2/);
  assert.match(await text('css-loader-generator', {}), /box-sizing: border-box/);
  const thin = await text('css-scrollbar-generator', { width: 4 });
  assert.doesNotMatch(thin.split('-thumb {')[1]!.split('}')[0]!, /border:/);
  assert.match(await text('css-scrollbar-generator', { thumb: '#00000080' }), /thumb:hover \{ background: #00000080; \}/);
  assert.match(await text('css-toggle-generator', { label: '' }), /aria-label="Toggle"/);
});

test('json-to-ini quotes what INI would otherwise misread, and ini-to-json reads it back', async () => {
  for (const value of [{ s: { f: 'q"x' } }, { 'a]b': { k: '1' } }, { s: { 'k=v': '1' } }, { s: { "it's": 'say "hi"' } }]) {
    const ini = await text('json-to-ini', { input: JSON.stringify(value) });
    assert.deepEqual(JSON.parse(await text('ini-to-json', { input: ini })), value, ini);
  }
  await assert.rejects(call('json-to-ini', { input: '{"s":{"f":"both \' and \\""}}' }), /both/);
});

test('json-to-plist writes huge whole numbers as reals and refuses XML-illegal characters', async () => {
  assert.match(await text('json-to-plist', { input: '{"big":1e21,"n":9007199254740991}' }), /<real>1e\+21<\/real>[\s\S]*<integer>9007199254740991<\/integer>/);
  await assert.rejects(call('json-to-plist', { input: '{"u":"a\\u0001b"}' }), /U\+0001/);
});

test('toml-to-json keeps 64-bit integers exact and dates as written', async () => {
  const out = await call('toml-to-json', { input: 'max = 9223372036854775807\nmin = -9223372036854775808\nldt = 1979-05-27 07:32:00', indent: 0 });
  assert.equal(out.text, '{"max":9223372036854775807,"min":-9223372036854775808,"ldt":"1979-05-27 07:32:00"}');
  assert.equal(JSON.stringify(out.data), '{"max":9223372036854775807,"min":-9223372036854775808,"ldt":"1979-05-27 07:32:00"}');
  await assert.rejects(call('toml-to-json', { input: 'x = 9223372036854775808' }), /64-bit/);
  assert.match(await text('toml-to-yaml', { input: 'max = 9223372036854775807' }), /^max: 9223372036854775807$/m);
});

test('json5-to-json reads \\u escapes in bare keys', async () => {
  assert.equal(await text('json5-to-json', { input: '{\\u0061b: 1, \\u{63}: 2}', indent: 0 }), '{"ab":1,"c":2}');
  await assert.rejects(call('json5-to-json', { input: '{\\u0020: 1}' }), /cannot hold/);
});

test('json-to-dart writes ASCII identifiers', async () => {
  assert.match(await text('json-to-dart', { input: '{"ö-ü": 1}' }), /final int oU;/);
});

test('ipv6-calculator and random-mac-address follow RFC 5952 and know NAT64', async () => {
  assert.equal((await data('ipv6-calculator', { input: '::ffff:192.0.2.128' })).compressed, '::ffff:192.0.2.128');
  const nat = await data('ipv6-calculator', { input: '64:ff9b::192.0.2.33' });
  assert.match(String(nat.type), /NAT64/);
  assert.equal(nat.ipv4, '192.0.2.33');
  assert.equal((await data('random-mac-address', { input: '02-00-00-00-00-01' })).linkLocal, 'fe80::ff:fe00:1');
});

test('regex-visualizer: \\1 with no group is an octal escape; lazy labels read in full', async () => {
  assert.match(await text('regex-visualizer', { pattern: 'a\\1' }), /U\+0001/);
  assert.match(await text('regex-visualizer', { pattern: '(a)\\1' }), /same as group #1/);
  const svg = (await call('regex-visualizer', { pattern: 'a*?' })).files!.map((f) => new TextDecoder().decode(f.bytes)).join('');
  assert.match(svg, /any number of times \(as few as possible\)/);
});

test('lower-priority items: ascii-table hex forms, basic auth with nothing in it, a self-issued certificate that does not verify', async () => {
  for (const query of ['0x41', '\\x41', 'U+0041']) assert.equal((await data('ascii-table', { input: query })).rows[0].char, 'A', query);
  // RFC 7617 allows an empty user-id and password: the header is then "Basic Og==" (base64 of ":"); decoding nothing is refused.
  assert.equal(await text('basic-auth-header', { username: '', password: '' }), 'Authorization: Basic Og==');
  await assert.rejects(call('basic-auth-header', { direction: 'decode', header: 'Authorization: Basic ' }));
  const pem = await text('self-signed-cert', { commonName: 'broken.test' });
  const block = /-----BEGIN CERTIFICATE-----([^-]+)-----END CERTIFICATE-----/.exec(pem)![1]!;
  const der = Uint8Array.from(atob(block.replace(/\s/g, '')), (c) => c.charCodeAt(0));
  der[der.length - 1]! ^= 1;
  const broken = `-----BEGIN CERTIFICATE-----\n${btoa(String.fromCharCode(...der))}\n-----END CERTIFICATE-----`;
  const info = await call('x509-decoder', { input: broken });
  assert.equal((info.data as Record<string, unknown>).selfSignatureValid, false);
  assert.match(info.text, /Self-signed: NO: issuer and subject are the same/);
});

// ------------------------------------------------------------ prototype safety

test('__proto__ and constructor keys are kept as data and pollute nothing', async () => {
  const cases: [string, Record<string, unknown>, RegExp][] = [
    ['msgpack-decoder', { input: '83a95f5f70726f746f5f5f81a8706f6c6c7574656401ab636f6e7374727563746f7202a26f6b03', indent: 0 }, /^\{"__proto__":\{"polluted":1\},"constructor":2,"ok":3\}$/],
    ['msgpack-decoder', { input: 'a2695f5f70726f746f5f5fa168706f6c6c7574656401617801', indent: 0 }, /^\{"__proto__":\{"polluted":1\},"x":1\}$/],
    ['msgpack-decoder', { input: '14000000105f5f70726f746f5f5f000700000000', indent: 0 }, /^\{"__proto__":7\}$/],
    ['csp-builder', { mode: 'build', input: '{"__proto__":["self"],"constructor":"none","default-src":"self"}' }, /__proto__ is not a CSP directive/],
    ['css-to-js-object', { input: 'float: left; __proto__: y' }, /\['__proto__'\]: 'y'/],
    ['ini-to-json', { input: '[__proto__]\npolluted = 1\n[constructor]\nx = 2' }, /"__proto__": \{\n\s+"polluted": "1"[\s\S]*"constructor"/],
    ['yaml-to-json', { input: '__proto__:\n  polluted: 1\nconstructor: 2' }, /"__proto__": \{\n\s+"polluted": 1/],
    ['toml-to-json', { input: '[__proto__]\npolluted = 1\n[constructor]\nx = 2' }, /"__proto__": \{\n\s+"polluted": 1/],
    ['xml-to-json', { input: '<r><__proto__><polluted>1</polluted></__proto__><constructor>2</constructor></r>' }, /"__proto__"[\s\S]*"constructor"/],
    ['env-to-json', { input: '__proto__=1\nconstructor=2' }, /"__proto__": "1",\n\s+"constructor": "2"/],
    // A word is read as a schedule in words (cron-helper takes "weekdays at 9am"), not looked up as a macro.
    ['cron-helper', { input: 'constructor' }, /Could not read "constructor" as a schedule/],
    ['cron-helper', { input: '__proto__' }, /5 fields/],
  ];
  for (const [id, args, expected] of cases) {
    let out: string;
    try { out = await text(id, args); } catch (error) { out = String(error); }
    assert.match(out, expected, `${id}: ${out.slice(0, 200)}`);
    assert.equal(({} as Record<string, unknown>).polluted, undefined, id);
    assert.deepEqual(Object.keys(Object.prototype), [], id);
  }
  const oauth = await data('oauth-url-builder', { mode: 'inspect', url: 'https://a.example/auth?client_id=c&__proto__=1&constructor=2' });
  assert.deepEqual(oauth.parameters.slice(1).map((p: Record<string, unknown>) => [p.name, p.meaning]), [['__proto__', ''], ['constructor', '']]);
  assert.match(await text('strip-html-tags', { input: '<p __proto__="x" constructor="y">hi</p><__proto__>a</__proto__>' }), /hi/);
});

test('names every object inherits are refused or read as plain text, never crash', async () => {
  const refused: [string, Record<string, unknown>, RegExp][] = [
    ['cron-helper', { input: '__proto__' }, /5 fields/],
    ['days-until', { target: 'constructor' }, /must be a date/],
    ['derivative-calculator', { expression: '__proto__' }, /cannot be a name/],
    ['derivative-calculator', { expression: 'x^2', at: 'constructor' }, /cannot be a name/],
    ['integral-calculator', { expression: 'x*e^x', variable: 'constructor' }, /cannot be a variable name/],
    ['simplify-expression', { expression: 'toString' }, /cannot be a name/],
    ['function-table', { expression: 'constructor' }, /Unknown name "constructor"/],
    ['function-table', { expression: 'constructor(x)' }, /Unknown function "constructor"/],
    ['badge-generator', { message: 'm', color: '__proto__' }, /must be a colour name/],
    ['cubic-bezier-editor', { curve: 'constructor' }, /Give four numbers/],
    ['distance-between-cities', { from: 'constructor', to: 'Paris' }, /not in the table/],
  ];
  for (const [id, args, expected] of refused) {
    await assert.rejects(() => text(id, args), (error: Error) => error.name === 'ToolError' && expected.test(error.message), id);
  }
  assert.match(await text('readability-score', { input: 'constructor toString. The cat sat.' }), /Flesch reading ease/);
  assert.match(await text('strip-html-tags', { input: '<r><__proto__><polluted>1</polluted></__proto__></r>' }), /1/);
  assert.match(await text('k8s-yaml-validator', { input: '__proto__:\n  polluted: 1' }), /\?\/\?/);
  assert.match(await text('geojson-validator', { input: '{"type":"Feature","geometry":{"x":1},"properties":{}}' }), /needs a "type"/);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});
