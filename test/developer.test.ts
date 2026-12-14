import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { test } from 'node:test';
import { getTool, runTool, ToolError } from '../src/index.ts';
import { developerTools } from '../src/tools/developer.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => runTool(getTool(id)!, args);
const text = async (id: string, args: Record<string, unknown> = {}) => (await call(id, args)).text;
const data = async (id: string, args: Record<string, unknown> = {}) => (await call(id, args)).data as Record<string, any>;

test('developer tools are registered with reference categories', () => {
  assert.ok(developerTools.length >= 55);
  for (const tool of developerTools) assert.equal(getTool(tool.id), tool);
});

test('byte codecs: hex, binary, octal, decimal', async () => {
  assert.equal(await text('hex-encoder', { input: 'héllo' }), '68c3a96c6c6f');
  assert.equal(await text('hex-decoder', { input: '68 C3 a9 6c:6c 0x6f' }), 'héllo');
  assert.equal(await text('binary-converter', { input: 'Hi' }), '01001000 01101001');
  assert.equal(await text('binary-converter', { input: '0100100001101001', direction: 'decode' }), 'Hi');
  assert.equal(await text('octal-converter', { input: 'Hi' }), '110 151');
  assert.equal(await text('octal-converter', { input: '110 151', direction: 'decode' }), 'Hi');
  assert.equal(await text('ascii-converter', { input: 'Hi!' }), '72 105 33');
  assert.equal(await text('ascii-converter', { input: '72, 105, 33', direction: 'decode' }), 'Hi!');
  await assert.rejects(call('hex-decoder', { input: 'zz' }), ToolError);
  await assert.rejects(call('hex-decoder', { input: 'abc' }), /multiple of 2/);
  // Bytes that are not UTF-8 are read as Latin-1, with a note (by-hand review, 2026-12-14).
  assert.equal(await text('hex-decoder', { input: 'ff' }), 'ÿ');
  await assert.rejects(call('ascii-converter', { input: '256', direction: 'decode' }), ToolError);
  await assert.rejects(call('binary-converter', { input: '0101', direction: 'encode', codec: 'hex' }), /unknown parameter/);
});

test('base32 matches the RFC 4648 test vectors', async () => {
  const vectors = { '': '', f: 'MY======', fo: 'MZXQ====', foo: 'MZXW6===', foob: 'MZXW6YQ=', fooba: 'MZXW6YTB', foobar: 'MZXW6YTBOI======' };
  for (const [plain, encoded] of Object.entries(vectors)) {
    if (plain !== '') assert.equal(await text('base32-encoder', { input: plain }), encoded);
    if (plain !== '') assert.equal(await text('base32-encoder', { input: encoded, direction: 'decode' }), plain);
  }
  assert.equal(await text('base32-encoder', { input: 'mzxw6ytboi', direction: 'decode' }), 'foobar');
  await assert.rejects(call('base32-encoder', { input: 'MZXW1', direction: 'decode' }), ToolError);
  await assert.rejects(call('base32-encoder', { input: 'M', direction: 'decode' }), /truncated/);
});

test('rot13, morse, unicode escapes and code points', async () => {
  assert.equal(await text('rot13', { input: 'Hello, World!' }), 'Uryyb, Jbeyq!');
  assert.equal(await text('morse-code', { input: 'SOS help' }), '... --- ... / .... . .-.. .--.');
  assert.equal(await text('morse-code', { input: '... --- ... / .... . .-.. .--.', direction: 'decode' }), 'SOS HELP');
  await assert.rejects(call('morse-code', { input: 'a#b' }), ToolError);
  await assert.rejects(call('morse-code', { input: '........', direction: 'decode' }), ToolError);
  assert.equal(await text('unicode-converter', { input: 'café 😀 \\' }), 'caf\\u00e9 \\ud83d\\ude00 \\\\');
  assert.equal(await text('unicode-converter', { input: 'caf\\u00e9 \\ud83d\\ude00 \\u{1F600} \\\\n', direction: 'decode' }), 'café 😀 😀 \\n');
  await assert.rejects(call('unicode-converter', { input: '\\ud83d', direction: 'decode' }), /surrogate/);
  const tricky = 'a\\u0041 \\\\ ü\n\t😀';
  assert.equal(await text('unicode-converter', { input: await text('unicode-converter', { input: tricky }), direction: 'decode' }), tricky);
  assert.equal(await text('code-point-converter', { input: 'A😀' }), 'U+0041 U+1F600');
  assert.equal(await text('code-point-converter', { input: 'U+0041 u+1f600', direction: 'decode' }), 'A😀');
  await assert.rejects(call('code-point-converter', { input: 'U+110000', direction: 'decode' }), ToolError);
  await assert.rejects(call('code-point-converter', { input: '65', direction: 'decode' }), ToolError);
});

test('unicode-inspector reports code points, categories and bytes', async () => {
  const { characters } = await data('unicode-inspector', { input: 'a​é😀' });
  assert.deepEqual(characters.map((c: any) => [c.codePoint, c.category, c.utf8, c.utf16]), [
    ['U+0061', 'Ll', '61', '0061'], ['U+200B', 'Cf', 'e2 80 8b', '200b'], ['U+00E9', 'Ll', 'c3 a9', '00e9'], ['U+1F600', 'So', 'f0 9f 98 80', 'd83d de00'],
  ]);
  await assert.rejects(call('unicode-inspector', { input: '' }), ToolError);
});

test('html entities', async () => {
  assert.equal(await text('html-entities', { input: `<a href="x">Tom & Jerry's</a>` }), '&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&#39;s&lt;/a&gt;');
  assert.equal(await text('html-entities', { input: 'café 😀', nonAscii: 'named' }), 'caf&eacute; &#x1F600;');
  assert.equal(await text('html-entities', { input: 'é', nonAscii: 'numeric' }), '&#xE9;');
  assert.equal(await text('html-decode', { input: '&lt;p&gt; &amp; &copy; &#169; &#xA9; &hellip; &euro; &nbsp;&#128512; &#x80; &Omega;&omega;&sigmaf;' }), '<p> & © © © … €  😀 € Ωως');
  const unknown = await data('html-decode', { input: '&bogus; &amp &amp;amp;' });
  assert.equal(unknown.text, '&bogus; &amp &amp;');
  assert.deepEqual(unknown.unknownReferences, ['&bogus;']);
  assert.equal(await text('html-decode', { input: '&#0; &#xD800; &#x110000;' }), '� � �');
  const sample = '<b>"x" & \'y\' ©</b>';
  assert.equal(await text('html-decode', { input: await text('html-entities', { input: sample, nonAscii: 'named' }) }), sample);
});

test('md5 matches the RFC 1321 test suite and node:crypto', async () => {
  const vectors: Record<string, string> = {
    '': 'd41d8cd98f00b204e9800998ecf8427e',
    a: '0cc175b9c0f1b6a831c399e269772661',
    abc: '900150983cd24fb0d6963f7d28e17f72',
    'message digest': 'f96b697d7cb7938d525a2f31aaf161d0',
    abcdefghijklmnopqrstuvwxyz: 'c3fcd3d76192e4007dfb496cca67e13b',
    ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789: 'd174ab98d277d9f5a5611c2c9f419d9f',
    '12345678901234567890123456789012345678901234567890123456789012345678901234567890': '57edf4a22be3c955ac49da2e2107b67a',
  };
  for (const [input, digest] of Object.entries(vectors)) {
    if (input !== '') assert.equal(await text('hash-md5', { input }), digest);
  }
  const { md5 } = await import('../src/engines/developer/crypto.ts');
  const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
  assert.equal(hex(md5(new Uint8Array(0))), vectors['']);
  // Every padding boundary, checked against Node's implementation.
  for (let length = 0; length <= 200; length++) {
    const bytes = Uint8Array.from({ length }, (_, i) => (i * 31 + length) & 255);
    assert.equal(hex(md5(bytes)), createHash('md5').update(bytes).digest('hex'), `length ${length}`);
  }
});

test('hash-generator returns every digest', async () => {
  const { hashes } = await data('hash-generator', { input: 'abc' });
  assert.equal(hashes.MD5, '900150983cd24fb0d6963f7d28e17f72');
  assert.equal(hashes['SHA-1'], 'a9993e364706816aba3e25717850c26c9cd0d89d');
  assert.equal(hashes['SHA-256'], 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(hashes['SHA-384'], 'cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7');
  assert.equal(hashes['SHA-512'], 'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f');
  assert.equal(await text('hash-generator', { input: 'abc', algorithm: 'SHA-1' }), 'a9993e364706816aba3e25717850c26c9cd0d89d');
});

test('nanoid-generator respects length, count and alphabet', async () => {
  const ids = (await text('nanoid-generator', { count: 5 })).split('\n');
  assert.equal(ids.length, 5);
  for (const id of ids) assert.match(id, /^[A-Za-z0-9_-]{21}$/);
  assert.match(await text('nanoid-generator', { length: 40, alphabet: 'ab' }), /^[ab]{40}$/);
  await assert.rejects(call('nanoid-generator', { alphabet: 'aa' }), ToolError);
  await assert.rejects(call('nanoid-generator', { length: 0 }), ToolError);
});

test('jwt-generator signs with HMAC', async () => {
  const payload = '{"sub":"1234567890","name":"John Doe","iat":1516239022}';
  const token = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
  assert.equal(await text('jwt-generator', { input: payload, secret: 'your-256-bit-secret' }), token);
  assert.equal(await text('jwt-generator', { input: payload, secret: Buffer.from('your-256-bit-secret').toString('hex'), secretEncoding: 'hex' }), token);
  assert.equal(await text('jwt-generator', { input: payload, secret: Buffer.from('your-256-bit-secret').toString('base64url'), secretEncoding: 'base64' }), token);
  for (const [algorithm, hash] of [['HS384', 'sha384'], ['HS512', 'sha512']] as const) {
    const signed = await text('jwt-generator', { input: ' { "a" : 1 } ', secret: 'k', algorithm, header: '{"kid":"1"}' });
    const [head, body, signature] = signed.split('.') as [string, string, string];
    assert.equal(Buffer.from(head, 'base64url').toString(), `{"alg":"${algorithm}","typ":"JWT","kid":"1"}`);
    assert.equal(Buffer.from(body, 'base64url').toString(), '{"a":1}');
    assert.equal(signature, createHmac(hash, 'k').update(`${head}.${body}`).digest('base64url'));
  }
  const decoded = await data('jwt-decode', { input: token });
  assert.equal(decoded.payload.name, 'John Doe');
  await assert.rejects(call('jwt-generator', { input: '[1]', secret: 'k' }), /JSON object/);
  await assert.rejects(call('jwt-generator', { input: '{"exp":"soon"}', secret: 'k' }), /exp/);
  await assert.rejects(call('jwt-generator', { input: '{}', secret: 'k', header: '{"alg":"none"}' }), /contradicts/);
  await assert.rejects(call('jwt-generator', { input: '{}', secret: 'xyz', secretEncoding: 'hex' }), ToolError);
});

test('cron-helper explains and schedules', async () => {
  const weekdays = await data('cron-helper', { input: '*/15 9-17 * * mon-fri', from: '2025-01-03T16:50:00Z', count: 5 });
  assert.deepEqual(weekdays.fields.minute, [0, 15, 30, 45]);
  assert.deepEqual(weekdays.fields.dayOfWeek, [1, 2, 3, 4, 5]);
  // 3 January 2025 is a Friday; the next run after 17:45 is Monday the 6th.
  assert.deepEqual(weekdays.nextRunsUtc, ['2025-01-03T17:00:00Z', '2025-01-03T17:15:00Z', '2025-01-03T17:30:00Z', '2025-01-03T17:45:00Z', '2025-01-06T09:00:00Z']);
  // Both day fields restricted: either matches.
  assert.deepEqual((await data('cron-helper', { input: '0 0 1,15 * 1', from: '2025-01-01', count: 4 })).nextRunsUtc,
    ['2025-01-06T00:00:00Z', '2025-01-13T00:00:00Z', '2025-01-15T00:00:00Z', '2025-01-20T00:00:00Z']);
  // A starred day-of-month means both must match.
  assert.deepEqual((await data('cron-helper', { input: '30 12 */2 * 3', from: '2025-01-01T12:30:00Z', count: 2 })).nextRunsUtc, ['2025-01-15T12:30:00Z', '2025-01-29T12:30:00Z']);
  assert.deepEqual((await data('cron-helper', { input: '0 0 29 2 *', from: '2025-01-01', count: 2 })).nextRunsUtc, ['2028-02-29T00:00:00Z', '2032-02-29T00:00:00Z']);
  assert.equal((await data('cron-helper', { input: '0 0 31 2 *', from: '2025-01-01' })).neverRuns, true);
  assert.equal((await data('cron-helper', { input: '@Weekly', count: 0 })).expression, '0 0 * * 0');
  assert.deepEqual((await data('cron-helper', { input: '0 0 * * 5-7', count: 0 })).fields.dayOfWeek, [0, 5, 6]);
  assert.match(await text('cron-helper', { input: '5 4 * * *', count: 0 }), /^Runs at 04:05, every day\./);
  for (const bad of ['* * * *', '60 * * * *', '* * * * 8', '5/15 * * * *', '* * 0 * *', '0 0 L * *', '0 0 ? * *', '* * * 13 *', '10-5 * * * *', '*/0 * * * *', '@reboot', '0 0 0 * * *']) {
    await assert.rejects(call('cron-helper', { input: bad }), ToolError, bad);
  }
  await assert.rejects(call('cron-helper', { input: '* * * * *', from: '2025-01-01T00:00:00' }), /offset/);
});

test('reference tables', async () => {
  assert.deepEqual((await data('http-status', { input: '404' })).rows, [{ code: '404', phrase: 'Not Found', meaning: 'No resource exists at this URI.' }]);
  assert.deepEqual((await data('http-status', { input: '3xx' })).rows.map((row: any) => row.code), ['300', '301', '302', '303', '304', '305', '307', '308']);
  assert.equal((await data('http-status')).count, 62);
  assert.deepEqual((await data('http-status', { input: 'teapot' })).rows.map((row: any) => row.code), ['418']);
  await assert.rejects(call('http-status', { input: '299' }), ToolError);
  assert.equal((await data('mime-lookup', { input: 'photo.JPG' })).rows[0].type, 'image/jpeg');
  assert.equal((await data('mime-lookup', { input: '.webp' })).rows[0].type, 'image/webp');
  assert.deepEqual((await data('mime-lookup', { input: 'image/jpeg; q=0.8' })).rows.map((row: any) => row.extension), ['jpg', 'jpeg']);
  assert.equal((await data('mime-lookup', { input: 'application/vnd.ms-excel' })).rows[0].extension, 'xls');
  assert.equal((await data('http-headers-reference', { input: 'etag' })).rows[0].header, 'ETag');
  assert.ok((await data('http-headers-reference', { input: 'cors' })).count >= 8);
  assert.deepEqual((await data('git-commands', { input: 'stash' })).rows.map((row: any) => row.command), ['git stash', 'git stash pop', 'git stash list']);
  assert.deepEqual((await data('ascii-table', { input: 'A' })).rows, [{ dec: '65', hex: '41', oct: '101', bin: '1000001', char: 'A', description: 'Uppercase letter' }]);
  assert.equal((await data('ascii-table', { input: ' ' })).rows[0].char, 'SP');
  assert.equal((await data('ascii-table', { input: 'ESC' })).rows[0].dec, '27');
  assert.equal((await data('ascii-table')).count, 128);
  await assert.rejects(call('ascii-table', { input: 'é' }), ToolError);
});

test('every regex-library pattern compiles and matches its own example', async () => {
  const { rows } = await data('regex-library');
  assert.ok(rows.length >= 20);
  for (const row of rows) assert.match(row.example, new RegExp(row.pattern), row.name);
  const pattern = (name: string) => new RegExp(rows.find((row: any) => row.name === name).pattern);
  for (const [name, bad] of [['Integer', '1.5'], ['Hex colour', '#12345'], ['UUID', '123e4567-e89b-02d3-a456-426614174000'], ['IPv4 address', '256.1.1.1'], ['IPv4 address', '01.1.1.1'],
    ['ISO 8601 date', '2025-13-01'], ['24-hour time', '24:00'], ['Email address (loose)', 'a@b'], ['URL slug', 'a--b'], ['Semantic version core', '1.02.3'],
    ['Base64', 'abc'], ['MAC address', '00:1A:2b:3C:4d'], ['E.164 phone number', '+0123'], ['US ZIP code', '1234']] as const) {
    assert.doesNotMatch(bad, pattern(name), `${name} should reject ${bad}`);
  }
});

test('user-agent parsing', async () => {
  const parse = async (input: string) => {
    const d = await data('user-agent', { input });
    return [d.browser?.name ?? null, d.browser?.version ?? null, d.engine?.name ?? null, d.os?.name ?? null, d.os?.version ?? null, d.device, d.bot];
  };
  assert.deepEqual(await parse('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0'),
    ['Edge', '120.0.0.0', 'Blink', 'Windows', '10 or 11', 'desktop', null]);
  assert.deepEqual(await parse('Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1'),
    ['Safari', '17.2', 'WebKit', 'iOS', '17.2', 'mobile', null]);
  assert.deepEqual(await parse('Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0'), ['Firefox', '121.0', 'Gecko', 'Linux', null, 'desktop', null]);
  assert.deepEqual(await parse('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'),
    ['Chrome', '120.0.0.0', 'Blink', 'macOS', '10.15.7', 'desktop', null]);
  assert.deepEqual(await parse('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'),
    ['Chrome', '120.0.0.0', 'Blink', 'Android', '14', 'mobile', null]);
  assert.deepEqual(await parse('curl/8.4.0'), ['curl', '8.4.0', null, null, null, 'http-client', null]);
  assert.deepEqual(await parse('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'), [null, null, null, null, null, 'bot', 'Googlebot']);
  await assert.rejects(call('user-agent', { input: '  ' }), ToolError);
});

test('url tools', async () => {
  const parsed = await data('url-parser', { input: 'https://user:pw@Example.com:8443/a/b%20c?x=1&x=2&y=a+b#frag' });
  assert.equal(parsed.hostname, 'example.com');
  assert.equal(parsed.port, '8443');
  assert.deepEqual(parsed.pathSegments, ['a', 'b%20c']);
  assert.deepEqual(parsed.query, { x: ['1', '2'], y: 'a b' });
  assert.equal(parsed.hash, '#frag');
  await assert.rejects(call('url-parser', { input: 'example.com/path' }), /scheme/);
  assert.deepEqual((await data('query-string-parser', { input: '?a=1&b=two%20words&a=3' })).pairs, [{ key: 'a', value: '1' }, { key: 'b', value: 'two words' }, { key: 'a', value: '3' }]);
  assert.deepEqual((await data('query-string-parser', { input: 'https://example.com/?q=x#h' })).query, { q: 'x' });
  await assert.rejects(call('query-string-parser', { input: 'https://example.com/' }), ToolError);
  assert.equal(await text('query-string-builder', { input: 'q=hello world\npage=2\ntag=a&b=c' }), 'q=hello%20world&page=2&tag=a%26b%3Dc');
  assert.equal(await text('query-string-builder', { input: 'q=1', base: 'https://example.com/s?x=1#top' }), 'https://example.com/s?x=1&q=1#top');
  await assert.rejects(call('query-string-builder', { input: 'novalue' }), ToolError);
  const cleaned = await data('url-cleaner', { input: 'https://example.com/p?id=7&utm_source=x&fbclid=abc&flag&q=a%20b&UTM_Medium=m#top' });
  assert.equal(cleaned.url, 'https://example.com/p?id=7&flag&q=a%20b#top');
  assert.deepEqual(cleaned.removed, ['utm_source', 'fbclid', 'UTM_Medium']);
  assert.equal(await text('url-cleaner', { input: 'https://example.com/?gclid=1' }), 'https://example.com/');
  assert.equal(await text('url-cleaner', { input: 'https://example.com/?a=1&ref=x', also: 'ref' }), 'https://example.com/?a=1');
  assert.equal(await text('utm-cleaner', { input: 'https://example.com/p?id=7&utm_source=x&fbclid=abc' }), 'https://example.com/p?id=7&fbclid=abc');
  assert.equal(await text('utm-builder', { input: 'https://example.com/p?id=7&utm_source=old#x', source: 'news letter', medium: 'email', campaign: 'spring&sale' }),
    'https://example.com/p?id=7&utm_source=news%20letter&utm_medium=email&utm_campaign=spring%26sale#x');
  await assert.rejects(call('utm-builder', { input: 'https://example.com' }), /missing required parameter "source"/);
  await assert.rejects(call('utm-builder', { input: 'ftp://example.com', source: 'a' }), ToolError);
});

test('curl-converter reads curl the way curl does', async () => {
  const command = `curl -sSL -X PUT 'https://api.example.com/items/1?x=1&y=2' \\\n  -H "Content-Type: application/json" -H 'X-Note: it'\\''s' \\\n  -u ada:s3cret --data-raw '{"name":"A \\"B\\""}'`;
  const { request, notes } = await data('curl-converter', { input: command, to: 'json' });
  assert.deepEqual(request, {
    method: 'PUT', url: 'https://api.example.com/items/1?x=1&y=2',
    headers: [['Content-Type', 'application/json'], ['X-Note', "it's"], ['Authorization', 'Basic YWRhOnMzY3JldA==']],
    body: '{"name":"A \\"B\\""}',
  });
  assert.deepEqual(notes, ['curl options with no equivalent here were dropped: -s, -S, -L']);
  assert.equal(await text('curl-converter', { input: `curl https://example.com --json '{"a":1}'` }),
    'const response = await fetch("https://example.com", {\n  method: "POST",\n  headers: {\n    "Content-Type": "application/json",\n    "Accept": "application/json"\n  },\n  body: "{\\"a\\":1}"\n});');
  // -d implies POST and a form content type; several -d are joined with "&"; --data-urlencode encodes only the value.
  assert.deepEqual((await data('curl-converter', { input: `curl example.com -d a=1 -d 'b=two words' --data-urlencode 'q=a b&c'`, to: 'json' })).request, {
    method: 'POST', url: 'http://example.com', headers: [['Content-Type', 'application/x-www-form-urlencoded']], body: 'a=1&b=two words&q=a%20b%26c',
  });
  assert.equal(await text('curl-converter', { input: `curl -G https://example.com/s -d q=1 --data-urlencode 'n=a b' -I`, to: 'curl' }), `curl --head 'https://example.com/s?q=1&n=a%20b'`);
  assert.equal(await text('curl-converter', { input: `curl -XDELETE https://example.com/1 -A 'my agent'`, to: 'httpie' }), `http DELETE https://example.com/1 \\\n  'User-Agent:my agent'`);
  assert.equal(await text('curl-converter', { input: `curl https://example.com -H 'Accept: a' -H 'accept: b'`, to: 'fetch' }),
    'const response = await fetch("https://example.com", {\n  headers: [\n    ["Accept","a"],\n    ["accept","b"]\n  ]\n});');
  assert.equal(await text('curl-converter', { input: `curl -d x=1 -H 'Content-Type:' https://example.com`, to: 'curl' }), `curl https://example.com \\\n  --header 'Content-Type:' \\\n  --data-raw x=1`);
  assert.match(await text('curl-converter', { input: `curl https://example.com -d 'not json' -H 'content-type: application/json'`, to: 'axios' }), /transformRequest: \[\(data\) => data\]/);
  // The normalised curl output parses back to the same request.
  const again = await data('curl-converter', { input: await text('curl-converter', { input: command, to: 'curl' }), to: 'json' });
  assert.deepEqual(again.request, request);
  for (const bad of ['wget https://example.com', 'curl', 'curl https://a.example https://b.example', 'curl https://example.com -H "A: $TOKEN"', 'curl https://example.com | jq .',
    'curl https://example.com -F file=@a.txt', 'curl https://example.com -d @body.json', 'curl https://example.com --frobnicate', "curl 'https://example.com", 'curl https://example.com -u ada',
    'curl https://example.com/{a,b}', 'curl https://example.com -I -d x=1']) {
    await assert.rejects(call('curl-converter', { input: bad }), ToolError, bad);
  }
});

test('request snippet generators', async () => {
  const request = { input: 'https://api.example.com/items?a=1&b=2', headers: 'Authorization: Bearer abc', body: '{"a": 1}' };
  assert.equal(await text('curl-generator', request), `curl 'https://api.example.com/items?a=1&b=2' \\\n  --header 'Authorization: Bearer abc' \\\n  --header 'Content-Type: application/json' \\\n  --data-raw '{"a": 1}'`);
  assert.equal(await text('fetch-generator', request),
    'const response = await fetch("https://api.example.com/items?a=1&b=2", {\n  method: "POST",\n  headers: {\n    "Authorization": "Bearer abc",\n    "Content-Type": "application/json"\n  },\n  body: "{\\"a\\": 1}"\n});');
  assert.equal(await text('axios-generator', request),
    'const response = await axios({\n  method: "post",\n  url: "https://api.example.com/items?a=1&b=2",\n  headers: {\n    "Authorization": "Bearer abc",\n    "Content-Type": "application/json"\n  },\n  data: "{\\"a\\": 1}"\n});');
  assert.equal(await text('httpie-generator', request), `http --raw '{"a": 1}' POST 'https://api.example.com/items?a=1&b=2' \\\n  'Authorization:Bearer abc' \\\n  Content-Type:application/json`);
  assert.equal(await text('fetch-generator', { input: 'https://example.com/' }), 'const response = await fetch("https://example.com/");');
  assert.equal(await text('curl-generator', { input: 'https://example.com/1', method: 'delete' }), 'curl --request DELETE https://example.com/1');
  assert.equal(await text('curl-generator', { input: 'https://example.com/', body: "it's" }), `curl https://example.com/ \\\n  --header 'Content-Type: text/plain' \\\n  --data-raw 'it'\\''s'`);
  // What the generator writes, the converter reads back.
  const round = await data('curl-converter', { input: await text('curl-generator', { ...request, method: 'PATCH' }), to: 'json' });
  assert.deepEqual(round.request, { method: 'PATCH', url: request.input, headers: [['Authorization', 'Bearer abc'], ['Content-Type', 'application/json']], body: request.body });
  await assert.rejects(call('fetch-generator', { input: 'https://example.com/', body: 'x', method: 'GET' }), /GET/);
  await assert.rejects(call('curl-generator', { input: 'example.com' }), /scheme/);
  await assert.rejects(call('curl-generator', { input: 'https://example.com', headers: 'Bad Header: 1' }), /header name/);
  await assert.rejects(call('curl-generator', { input: 'https://example.com', method: 'HEAD', body: 'x' }), ToolError);
});

test('regex tools', async () => {
  const tested = await data('regex-tester', { input: 'a1 b22 c333', pattern: '([a-z])(?<n>\\d+)' });
  assert.equal(tested.count, 3);
  assert.deepEqual(tested.matches[1], { match: 'b22', index: 3, end: 6, groups: ['b', '22'], named: { n: '22' } });
  assert.equal((await data('regex-tester', { input: 'a1 b22', pattern: '\\d+', flags: '' })).count, 1);
  assert.equal((await data('regex-tester', { input: 'abc', pattern: 'x' })).matched, false);
  assert.equal((await data('regex-tester', { input: 'abc', pattern: '' + 'b*' })).count, 4);
  assert.equal(await text('regex-match-extractor', { input: 'a1 b22 c333 a1', pattern: '[a-z](\\d+)', group: '1', unique: true }), '1\n22\n333');
  assert.equal(await text('regex-match-extractor', { input: 'x=1, y=2', pattern: '(?<key>\\w)=(\\d)', group: 'key' }), 'x\ny');
  assert.equal(await text('regex-match-extractor', { input: 'Ab aB', pattern: 'ab', flags: 'i' }), 'Ab\naB');
  await assert.rejects(call('regex-match-extractor', { input: 'a', pattern: 'a', group: '2' }), /does not exist/);
  assert.deepEqual((await data('regex-splitter', { input: 'a, b;c', pattern: '\\s*([,;])\\s*' })).parts, ['a', 'b', 'c']);
  assert.deepEqual((await data('regex-splitter', { input: 'a,,b', pattern: ',' })).parts, ['a', '', 'b']);
  assert.deepEqual((await data('regex-splitter', { input: 'a,,b,c', pattern: ',', dropEmpty: true, limit: 2 })).parts, ['a', 'b']);
  const literal = 'a.b*c (d) [e] {f} $1 ^x | y \\ / -';
  const escaped = await text('regex-escape', { input: literal });
  assert.equal(escaped, 'a\\.b\\*c \\(d\\) \\[e\\] \\{f\\} \\$1 \\^x \\| y \\\\ \\/ -');
  for (const flags of ['', 'u', 'v']) assert.ok(new RegExp(`^${escaped}$`, flags).test(literal));
  await assert.rejects(call('regex-tester', { input: 'x', pattern: '(' }), /not a valid/);
  await assert.rejects(call('regex-tester', { input: 'x', pattern: 'x', flags: 'q' }), /unknown flag/);
});

test('git helpers', async () => {
  const ignore = await text('gitignore-generator', { input: 'Node, macos\nnode' });
  assert.ok(ignore.startsWith('# Node.js\nnode_modules/\n'));
  assert.ok(ignore.includes('\n\n# macOS\n.DS_Store\n'));
  assert.equal(ignore.match(/# Node\.js/g)!.length, 1);
  await assert.rejects(call('gitignore-generator', { input: 'cobol' }), /Available: node/);
  assert.equal(await text('conventional-commit', { input: 'add retry to uploads', type: 'feat', scope: 'api', body: 'Retries three times.', breakingDescription: 'timeout option renamed', footers: 'Refs: #12' }),
    'feat(api)!: add retry to uploads\n\nRetries three times.\n\nBREAKING CHANGE: timeout option renamed\nRefs: #12');
  assert.equal(await text('conventional-commit', { input: 'correct typo', type: 'docs' }), 'docs: correct typo');
  assert.equal(await text('conventional-commit', { input: 'drop node 18', type: 'chore', breaking: true }), 'chore!: drop node 18');
  await assert.rejects(call('conventional-commit', { input: 'x', type: 'feature' }), /must be one of/);
  await assert.rejects(call('conventional-commit', { input: 'x', type: 'fix', scope: 'a b' }), ToolError);
  await assert.rejects(call('conventional-commit', { input: 'x', type: 'fix', footers: 'no token here' }), ToolError);
  assert.equal(await text('git-branch-name', { input: 'Fix: crash when user’s naïve café order is empty!!', type: 'fix', issue: 'PROJ-42', maxLength: 40 }), 'fix/PROJ-42-fix-crash-when-user-s-naive');
  assert.equal(await text('git-branch-name', { input: 'Add dark mode' }), 'add-dark-mode');
  assert.equal(await text('git-branch-name', { input: 'Add dark mode', type: 'Feature', issue: '#7' }), 'feature/7-add-dark-mode');
  await assert.rejects(call('git-branch-name', { input: '!!!' }), ToolError);
});

test('semver follows the 2.0.0 specification', async () => {
  const parsed = await data('semver-parser', { input: 'v1.4.0-rc.1+build.5' });
  assert.deepEqual([parsed.major, parsed.minor, parsed.patch, parsed.prerelease, parsed.build, parsed.isStable], ['1', '4', '0', ['rc', '1'], ['build', '5'], false]);
  for (const bad of ['1.2', '1.04.0', '1.0.0-', '1.0.0-01', '1.0.0+', 'a.b.c', '1.0.0-a..b']) await assert.rejects(call('semver-parser', { input: bad }), ToolError, bad);
  // The ordering example from section 11 of the specification.
  const ordered = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0'];
  assert.equal(await text('semver-sort', { input: [...ordered].reverse().join('\n') }), ordered.join('\n'));
  assert.equal((await data('semver-sort', { input: '1.2.3\n1.10.0\n1.9.9', descending: true })).highest, '1.10.0');
  assert.equal(await text('semver-compare', { input: '1.0.0-alpha.10', other: '1.0.0-alpha.9' }), '1.0.0-alpha.10 > 1.0.0-alpha.9');
  assert.equal((await data('semver-compare', { input: '1.0.0+a', other: '1.0.0+b' })).order, 0);
  assert.equal((await data('semver-compare', { input: '2.0.0-rc.1', other: '2.0.0' })).order, -1);
  assert.deepEqual((await data('semver-calculator', { input: '1.2.3', preid: 'rc' })).next,
    { major: '2.0.0', minor: '1.3.0', patch: '1.2.4', premajor: '2.0.0-rc.0', preminor: '1.3.0-rc.0', prepatch: '1.2.4-rc.0', prerelease: '1.2.4-rc.0' });
  // A prerelease "bumps" to the release it leads up to.
  assert.equal(await text('semver-calculator', { input: '2.0.0-rc.1', release: 'major' }), '2.0.0');
  assert.equal(await text('semver-calculator', { input: '1.3.0-rc.1', release: 'minor' }), '1.3.0');
  assert.equal(await text('semver-calculator', { input: '1.2.4-rc.1', release: 'patch' }), '1.2.4');
  assert.equal(await text('semver-calculator', { input: '1.2.4-rc.1', release: 'major' }), '2.0.0');
  assert.equal(await text('semver-calculator', { input: '1.2.4-rc.1', release: 'prerelease' }), '1.2.4-rc.2');
  assert.equal(await text('semver-calculator', { input: '1.2.4-rc.1', release: 'prerelease', preid: 'beta' }), '1.2.4-beta.0');
  assert.equal(await text('semver-calculator', { input: '1.2.3-alpha', release: 'prerelease' }), '1.2.3-alpha.0');
  assert.equal(await text('semver-calculator', { input: '1.2.3+build', release: 'patch' }), '1.2.4');
  assert.equal(await text('semver-calculator', { input: '99999999999999999999.0.0', release: 'major' }), '100000000000000000000.0.0');
});

test('github-url-parser', async () => {
  const file = await data('github-url-parser', { input: 'https://github.com/nodejs/node/blob/main/lib/fs.js#L10-L20' });
  assert.deepEqual([file.owner, file.repo, file.type, file.ref, file.path, file.lineStart, file.lineEnd], ['nodejs', 'node', 'file', 'main', 'lib/fs.js', 10, 20]);
  const ssh = await data('github-url-parser', { input: 'git@github.com:nodejs/node.git' });
  assert.deepEqual([ssh.fullName, ssh.type, ssh.cloneHttps, ssh.cloneSsh], ['nodejs/node', 'repository', 'https://github.com/nodejs/node.git', 'git@github.com:nodejs/node.git']);
  assert.deepEqual((({ type, number }) => [type, number])(await data('github-url-parser', { input: 'https://github.com/nodejs/node/pull/123/files' })), ['pull-request', 123]);
  assert.deepEqual((({ type, number }) => [type, number])(await data('github-url-parser', { input: 'github.com/nodejs/node/issues/9' })), ['issue', 9]);
  assert.deepEqual((({ type, ref, path }) => [type, ref, path])(await data('github-url-parser', { input: 'https://raw.githubusercontent.com/nodejs/node/refs/heads/main/README.md' })), ['raw', 'main', 'README.md']);
  assert.deepEqual((({ type, base, head }) => [type, base, head])(await data('github-url-parser', { input: 'https://github.com/nodejs/node/compare/v1...v2' })), ['compare', 'v1', 'v2']);
  assert.equal((await data('github-url-parser', { input: 'https://github.com/nodejs/node/commit/abc123' })).sha, 'abc123');
  assert.equal((await data('github-url-parser', { input: 'https://github.com/nodejs/node/releases/tag/v20.0.0' })).tag, 'v20.0.0');
  for (const bad of ['https://gitlab.com/a/b', 'https://github.com/nodejs', 'https://github.com/orgs/nodejs/repositories', 'not a url']) await assert.rejects(call('github-url-parser', { input: bad }), ToolError, bad);
});

test('css-minifier removes only what cannot matter', async () => {
  const min = (input: string) => text('css-minifier', { input });
  assert.equal(await min('a , b > c{ color : red ; margin : 0 auto ; }'), 'a,b>c{color:red;margin:0 auto}');
  assert.equal(await min('/* note */\n@charset "utf-8";\n@import url( "a.css" )  screen , print;\n/*! keep */\na{}'), '@charset "utf-8";@import url("a.css") screen,print;/*! keep */a{}');
  // Spaces that separate tokens stay: descendant combinators, "and (", calc operators, shorthand values.
  assert.equal(await min('.a .b :hover{width:calc( 100% - ( 2 * var( --g , 4px ) ) )}'), '.a .b :hover{width:calc(100% - (2 * var(--g,4px)))}');
  assert.equal(await min('@media screen and ( min-width : 100px ) , print{a{top:0}}'), '@media screen and (min-width : 100px),print{a{top:0}}');
  assert.equal(await min('a{font:12px / 1.5 "A  B" , serif;margin:-1px -2px!important}'), 'a{font:12px / 1.5 "A  B",serif;margin:-1px -2px!important}');
  // Strings, unquoted url() and custom properties are opaque.
  assert.equal(await min('a{content:"a;} /* x */";background:url( i/a b.png ) , url(data:x;base64,AA//*BB)}'), 'a{content:"a;} /* x */";background:url( i/a b.png ),url(data:x;base64,AA//*BB)}');
  assert.equal(await min(':root{ --x:  { a : b } ; --empty:; --y : a  b/* c */ ; }'), ':root{--x:  { a : b } ;--empty:;--y: a  b/* c */ }');
  // A comment between two tokens is only dropped if they stay two tokens.
  assert.equal(await min('a{color:re/**/d;margin:1px/* x */2px;top:0 /* y */}and/* z */(x){}'), 'a{color:re/**/d;margin:1px/**/2px;top:0}and/**/(x){}');
  // Escapes: "\\41 " swallows one space, so the second one is a real descendant combinator.
  assert.equal(await min('.a\\ b , .c\\41  d , #e\\:f{top:0}'), '.a\\ b,.c\\41  d,#e\\:f{top:0}');
  assert.equal(await min('a{back ground:red;;color:blue;}'), 'a{back ground:red;;color:blue}');
  assert.equal(await min('.card{ color:red; &:hover{ color:blue } .x &{ top:0 } @media (width>=400px){ color:green } }'), '.card{color:red;&:hover{color:blue}.x &{top:0}@media (width>=400px){color:green}}');
  assert.equal(await min('@keyframes k{ from{top:0} 50.5%{top:1px} to{top:2px} }'), '@keyframes k{from{top:0}50.5%{top:1px}to{top:2px}}');
  assert.equal(await min('a{};b{}'), 'a{};b{}');
  assert.equal(await min(''), '');
  for (const bad of ['a{color:red', 'a{b:c}}', 'a{b:"x\ny"}', 'a{b:(c}', 'a{}/* c', 'a{b:url(x}', 'a']) await assert.rejects(call('css-minifier', { input: bad }), ToolError, bad);
});

test('css-formatter changes whitespace only', async () => {
  const source = '@import "a.css";/* c */a,b>c{color:red;background:url(a.png) no-repeat,linear-gradient(red,blue)}@media (min-width:100px){.x{top:0;--v: 1 ;}}';
  const formatted = await text('css-formatter', { input: source });
  assert.equal(formatted, [
    '@import "a.css";', '/* c */', '', 'a,', 'b>c {', '  color: red;', '  background: url(a.png) no-repeat, linear-gradient(red, blue);', '}', '',
    '@media (min-width:100px) {', '  .x {', '    top: 0;', '    --v: 1 ;', '  }', '}', '',
  ].join('\n'));
  assert.equal(await text('css-formatter', { input: 'a{b:c}', indent: 4 }), 'a {\n    b: c;\n}\n');
  // Formatting then minifying gives the same result as minifying directly.
  const samples = [source, '.card{ color:red; &:hover{ color:blue } }', ':root{--x:{a:b};--y: 1px}', 'a{color:re/**/d}and/**/(x){}', '@font-face{font-family:"X";src:url(a.woff2)format("woff2"),url(b.woff)}'];
  for (const sample of samples) {
    const direct = await text('css-minifier', { input: sample });
    assert.equal(await text('css-minifier', { input: await text('css-formatter', { input: sample }) }), direct, sample);
    assert.equal(await text('css-minifier', { input: direct }), direct, sample);
  }
  await assert.rejects(call('css-formatter', { input: 'a{', indent: 2 }), ToolError);
  await assert.rejects(call('css-formatter', { input: 'a{}', indent: 9 }), ToolError);
});

test('html-minifier leaves the parsed document alone', async () => {
  const min = (input: string, options: Record<string, unknown> = {}) => text('html-minifier', { input, ...options });
  assert.equal(await min('<html   lang = "en" >\n<!-- gone --><body  class=\'a  b\'   data-x=y\n hidden ></DIV >'), '<html lang="en"><body class=\'a  b\' data-x=y hidden></DIV>');
  // An unquoted value would swallow the slash, so the space before it stays.
  assert.equal(await min('<br /><input disabled /><a href=x /><a href=/x/>'), '<br/><input disabled/><a href=x /><a href=/x/>');
  assert.equal(await min('<img  src="a>b.png"  alt=\'c"d\' ><div a="1"b=2  c>'), '<img src="a>b.png" alt=\'c"d\'><div a="1"b=2  c>');
  // Raw text elements are copied byte for byte, including things that look like comments.
  const raw = '<title> a <!-- kept --> b </title><style> a  >  b { } <!-- x --> </style><textarea>  a\n  b </textarea>';
  assert.equal(await min(raw, { collapseWhitespace: true }), raw);
  const script = '<script>\n if (a < b) { } <!-- <script> </script> --> still   script </script>';
  assert.equal(await min(`${script}<!-- gone -->  x   y`, { collapseWhitespace: true }), `${script} x y`);
  assert.equal(await min('<SCRIPT>a  <  b</script >  y   z'), '<SCRIPT>a  <  b</script>  y   z');
  assert.equal(await min('<!--[if IE]><p>IE</p><![endif]--><!-- x --><svg><![CDATA[ <!-- raw --> ]]></svg>'), '<!--[if IE]><p>IE</p><![endif]--><svg><![CDATA[ <!-- raw --> ]]></svg>');
  assert.equal(await min('<!DOCTYPE html><p>1 < 2 </ x> <? pi ?> a<!-->b<!--->c<!-- open'), '<!DOCTYPE html><p>1 < 2 </ x> <? pi ?> abc');
  assert.equal(await min('a <!-- x -->  b', { removeComments: false }), 'a <!-- x -->  b');
  // Collapsing drops a space only beside a block tag, keeps one beside inline tags, and skips pre.
  assert.equal(await min('<p>  Hello \n  <b>world</b>  </p>\n<pre>  keep\n   this  </pre>  end', { collapseWhitespace: true }), '<p>Hello <b>world</b> </p><pre>  keep\n   this  </pre>end');
  // By default only whitespace-only gaps change: gone between block tags and in head, one space beside inline
  // tags; a removed comment takes its line with it; text and pre keep their spacing.
  assert.equal(await min('<!DOCTYPE html>\n<html>\n<head>\n  <meta charset="utf-8">\n  <!-- note -->\n  <script src=a.js></script>\n</head>\n<body>\n  <div>\n    <!-- c -->\n    <p>Hi <b>there</b>\n    <i>you</i></p>\n  </div>\n</body>\n</html>\n'),
    '<!DOCTYPE html><html><head><meta charset="utf-8"><script src=a.js></script></head><body><div><p>Hi <b>there</b> <i>you</i></p></div></body></html>');
  assert.equal(await min('one\n  <!-- c -->\n  two <span>a</span>\n<!-- c -->\n<span>b</span><pre>\n x\n <!-- c -->\n y</pre>'), 'one\n  two <span>a</span> <span>b</span><pre>\n x\n \n y</pre>');
  // Malformed or unfinished tags are passed through untouched.
  for (const odd of ['<p a=>x</p>', '<p =b>y</p>', '<a/b>z</a>', '<div class="a', '</p  class="x">']) assert.equal(await min(odd), odd);
});

test('network tools', async () => {
  assert.deepEqual(await data('subnet-calculator', { input: '192.168.1.130/26' }), {
    address: '192.168.1.130', cidr: '192.168.1.128/26', network: '192.168.1.128', broadcast: '192.168.1.191', netmask: '255.255.255.192', wildcard: '0.0.0.63',
    prefix: 26, firstHost: '192.168.1.129', lastHost: '192.168.1.190', usableHosts: 62, totalAddresses: 64,
  });
  const p2p = await data('subnet-calculator', { input: '10.0.0.1 255.255.255.254' });
  assert.deepEqual([p2p.prefix, p2p.broadcast, p2p.firstHost, p2p.lastHost, p2p.usableHosts], [31, null, '10.0.0.0', '10.0.0.1', 2]);
  assert.equal((await data('subnet-calculator', { input: '8.8.8.8/255.255.255.255' })).prefix, 32);
  const all = await data('subnet-calculator', { input: '10.1.2.3/0' });
  assert.deepEqual([all.network, all.broadcast, all.netmask, all.totalAddresses], ['0.0.0.0', '255.255.255.255', '0.0.0.0', 4294967296]);
  for (const bad of ['10.0.0.1', '10.0.0.1/33', '10.0.0.256/8', '10.0.0.01/8', '10.0.0.1/255.0.255.0', '10.0.0/8']) await assert.rejects(call('subnet-calculator', { input: bad }), ToolError, bad);
  assert.equal(await text('cidr-splitter', { input: '10.0.0.77/22', newPrefix: 24 }), '10.0.0.0/24\n10.0.1.0/24\n10.0.2.0/24\n10.0.3.0/24');
  await assert.rejects(call('cidr-splitter', { input: '10.0.0.0/24', newPrefix: 24 }), ToolError);
  await assert.rejects(call('cidr-splitter', { input: '10.0.0.0/8', newPrefix: 24 }), /4096/);
  assert.equal(await text('ip-range-to-cidr', { input: '10.0.0.5 - 10.0.0.20' }), '10.0.0.5/32\n10.0.0.6/31\n10.0.0.8/29\n10.0.0.16/30\n10.0.0.20/32');
  assert.equal(await text('ip-range-to-cidr', { input: '0.0.0.0\n255.255.255.255' }), '0.0.0.0/0');
  assert.equal(await text('ip-range-to-cidr', { input: '192.168.0.0-192.168.1.255' }), '192.168.0.0/23');
  await assert.rejects(call('ip-range-to-cidr', { input: '10.0.0.9 - 10.0.0.1' }), /backwards/);
  const converted = { dotted: '192.168.1.1', decimal: 3232235777, hex: '0xC0A80101', binary: '11000000.10101000.00000001.00000001', octal: '0300.0250.01.01', ipv4MappedIpv6: '::ffff:c0a8:101', reverseDns: '1.1.168.192.in-addr.arpa' };
  for (const input of ['192.168.1.1', '3232235777', '0xc0a80101', '11000000101010000000000100000001']) assert.deepEqual(await data('ip-converter', { input }), converted);
  await assert.rejects(call('ip-converter', { input: '4294967296' }), ToolError);
});

test('ipv6-calculator follows RFC 5952', async () => {
  const compress = async (input: string) => (await data('ipv6-calculator', { input })).compressed;
  assert.equal(await compress('2001:0DB8:0000:0000:0000:ff00:0042:8329'), '2001:db8::ff00:42:8329');
  assert.equal(await compress('2001:db8:0:0:1:0:0:1'), '2001:db8::1:0:0:1');
  assert.equal(await compress('2001:db8:0:1:1:1:1:1'), '2001:db8:0:1:1:1:1:1');
  assert.equal(await compress('2001:0:0:1:0:0:0:1'), '2001:0:0:1::1');
  assert.equal(await compress('0:0:0:0:0:0:0:0'), '::');
  assert.equal(await compress('0:0:0:0:0:0:0:1'), '::1');
  assert.equal(await compress('1:0:0:0:0:0:0:0'), '1::');
  const mapped = await data('ipv6-calculator', { input: '::ffff:192.168.1.1' });
  // RFC 5952 section 5: an IPv4-mapped address is written with its IPv4 part in dotted form.
  assert.deepEqual([mapped.compressed, mapped.type, mapped.ipv4], ['::ffff:192.168.1.1', 'IPv4-mapped', '192.168.1.1']);
  const net = await data('ipv6-calculator', { input: '2001:db8:abcd:12::1/64' });
  assert.deepEqual([net.cidr, net.firstAddress, net.lastAddress, net.totalAddresses],
    ['2001:db8:abcd:12::/64', '2001:0db8:abcd:0012:0000:0000:0000:0000', '2001:0db8:abcd:0012:ffff:ffff:ffff:ffff', '18446744073709551616']);
  assert.deepEqual((({ type, zone }) => [type, zone])(await data('ipv6-calculator', { input: 'fe80::1%eth0' })), ['link-local unicast', 'eth0']);
  assert.equal((await data('ipv6-calculator', { input: '::1' })).type, 'loopback');
  assert.equal((await data('ipv6-calculator', { input: 'ff02::1' })).type, 'multicast');
  assert.equal((await data('ipv6-calculator', { input: 'fd12:3456::1' })).type, 'unique local');
  assert.equal((await data('ipv6-calculator', { input: '2606:4700::1111' })).type, 'global unicast');
  for (const bad of ['1::2::3', '1:2:3:4:5:6:7', '1:2:3:4:5:6:7:8:9', '12345::', 'g::1', '::1/129', ':1:2:3:4:5:6:7', '1:2:3:4:5:6:7::8']) await assert.rejects(call('ipv6-calculator', { input: bad }), ToolError, bad);
});

test('chmod-calculator', async () => {
  const mode = await data('chmod-calculator', { input: '755' });
  assert.deepEqual([mode.octal, mode.symbolic, mode.group, mode.command], ['755', 'rwxr-xr-x', { read: true, write: false, execute: true }, 'chmod 755 <file>']);
  assert.equal((await data('chmod-calculator', { input: 'rw-r--r--' })).octal, '644');
  assert.equal((await data('chmod-calculator', { input: '-rwxr-x---' })).octal, '750');
  assert.equal((await data('chmod-calculator', { input: '0644' })).symbolic, 'rw-r--r--');
  assert.equal((await data('chmod-calculator', { input: '4755' })).symbolic, 'rwsr-xr-x');
  assert.equal((await data('chmod-calculator', { input: '2644' })).symbolic, 'rw-r-Sr--');
  assert.equal((await data('chmod-calculator', { input: '1777' })).symbolic, 'rwxrwxrwt');
  const special = await data('chmod-calculator', { input: 'drwsr-xr-T' });
  assert.deepEqual([special.octal, special.setuid, special.setgid, special.sticky], ['5754', true, false, true]);
  for (const bad of ['788', '75', 'rwxrwxrwz', 'rwxr-xr', 'rwtr-xr-x', '']) await assert.rejects(call('chmod-calculator', { input: bad }), ToolError, bad);
});

test('docker-run-to-compose reads bundled flags, = values, variables and several commands', async () => {
  const one = await data('docker-run-to-compose', { input: 'docker run -dit -p80:80 --env=A=1 --name=App_1 -v "${HOME}/data":/data --restart=on-failure:3 --memory 512m redis:7 redis-server --save 60 1' });
  assert.deepEqual(one.compose.services.app_1, {
    image: 'redis:7', container_name: 'App_1', command: ['redis-server', '--save', '60', '1'], restart: 'on-failure:3',
    stdin_open: true, tty: true, ports: ['80:80'], volumes: ['${HOME}/data:/data'], environment: ['A=1'], mem_limit: '512m',
  });
  const many = await data('docker-run-to-compose', { input: 'docker run --net host --privileged nginx\ndocker container run \\\n  --network app --ip 10.0.0.5 --network-alias api nginx\npodman run --cpus 0.5 --log-driver json-file --log-opt max-size=10m alpine' });
  assert.deepEqual(Object.keys(many.compose.services), ['nginx', 'nginx-2', 'alpine']);
  assert.equal(many.compose.services.nginx.network_mode, 'host');
  assert.equal(many.compose.services.nginx.privileged, true);
  assert.deepEqual(many.compose.services['nginx-2'].networks, { app: { aliases: ['api'], ipv4_address: '10.0.0.5' } });
  assert.deepEqual(many.compose.networks, { app: { external: true } });
  assert.deepEqual(many.compose.services.alpine.logging, { driver: 'json-file', options: { 'max-size': '10m' } });
  assert.equal(many.compose.services.alpine.cpus, 0.5);
  const odd = await data('docker-run-to-compose', { input: 'docker run --device-read-bps /dev/sda:1mb --rm -q busybox' });
  assert.deepEqual(odd.warnings, ['--device-read-bps /dev/sda:1mb was left out: Compose has no equivalent']);
  await assert.rejects(call('docker-run-to-compose', { input: 'docker run -p 80:80' }), /No image found/);
  await assert.rejects(call('docker-run-to-compose', { input: 'docker ps' }), /No "docker run"/);
  await assert.rejects(call('docker-run-to-compose', { input: 'docker run -v $(id -u):/x alpine' }), /shell expansion/);
  await assert.rejects(call('docker-run-to-compose', { input: 'docker run --restart sometimes alpine' }), /--restart must be/);
});
