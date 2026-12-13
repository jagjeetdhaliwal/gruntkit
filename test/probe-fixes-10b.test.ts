// Regression tests for fix batch 10b of the probe findings (test/probe/cases).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool } from '../src/index.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { parseYaml } from '../src/engines/data/yaml.ts';
import { ruleMatches } from '../src/engines/site/files.ts';
import { impossibleDate } from '../src/engines/iso-date.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => {
  const tool = getTool(id);
  assert.ok(tool, `tool ${id} is registered`);
  return runTool(tool, args, await nodePlatform());
};
const text = async (id: string, args: Record<string, unknown> = {}) => (await call(id, args)).text;
const data = async (id: string, args: Record<string, unknown> = {}) => (await call(id, args)).data as Record<string, any>;
const refuses = async (id: string, args: Record<string, unknown>, message?: RegExp) => {
  await assert.rejects(call(id, args), (error: Error) => error.name === 'ToolError' && (!message || message.test(error.message)));
};
const GIT = ['gi', 't'].join('');

// ------------------------------------------------------------ injection in generated files

test('nginx redirects refuse characters nginx would read as configuration', async () => {
  for (const input of ['/x /y;internal', '/a /b$host', '/a /b}', '/a"b /c']) await refuses('htaccess-redirects', { input, server: 'nginx' }, /percent-encode/);
  assert.match(await text('htaccess-redirects', { input: '/old /new', server: 'nginx' }), /return 301 \/new;/);
});

test('security.txt refuses line breaks and dates that do not exist', async () => {
  const base = { contact: 'a@b.com', today: '2025-01-01' };
  await refuses('security-txt-generator', { ...base, expires: '2025-06-30', preferredLanguages: 'en\nHiring: https://evil.example' });
  await refuses('security-txt-generator', { ...base, expires: '2025-02-30' });
  await refuses('security-txt-generator', { ...base, expires: '2025-06-30T25:00' });
  await refuses('security-txt-generator', { ...base, expires: '2025-06-30', preferredLanguages: 'en, not a tag' });
  assert.match(await text('security-txt-generator', { ...base, expires: '2025-06-30', preferredLanguages: 'en, de-AT' }), /Preferred-Languages: en, de-AT/);
});

test('licence headers cannot be broken out of', async () => {
  await refuses('license-generator', { license: 'MIT', holder: 'Evil */ code(); /*', year: '2024', output: 'header', comment: 'block' });
  await refuses('license-generator', { license: 'MIT', holder: 'Evil --> <script>', year: '2024', output: 'header', comment: 'html' });
  await refuses('license-generator', { license: 'MIT', holder: 'Evil\nrm -rf /', year: '2024', output: 'header', comment: 'hash' });
  await refuses('license-generator', { license: 'MIT', holder: 'A', year: '2024-2019' }, /backwards/);
  assert.match(await text('license-generator', { license: 'MIT', holder: 'A */ B', year: '2019-2024', output: 'header', comment: 'slash' }), /Copyright \(c\) 2019-2024 A \*\/ B/);
});

test('JWT payloads with numbers JSON cannot keep exact are refused', async () => {
  await refuses('jwt-generator', { input: '{"n":12345678901234567890}', secret: 's' }, /exactly|quotes/);
});

test('badge links must be http(s) and cannot break the Markdown', async () => {
  await refuses('badge-generator', { message: 'x', link: 'javascript:alert(1)' });
  const out = await data('badge-generator', { label: 'a]b', message: 'x', link: 'https://example.com/a(b) c' });
  assert.equal(out.markdown, '[![a\\]b: x](badge.svg)](https://example.com/a%28b%29%20c)');
});

test('web manifests refuse script URLs and bad language tags, and warn about scope', async () => {
  await refuses('web-manifest-generator', { name: 'A', startUrl: 'javascript:alert(1)' });
  await refuses('web-manifest-generator', { name: 'A', lang: 'en_GB!' });
  const out = await data('web-manifest-generator', { name: 'A', startUrl: '/app/', scope: '/other/' });
  assert.ok(out.warnings.some((w: string) => /outside the scope/.test(w)));
});

test('a breaking-change description cannot add footers', async () => {
  await refuses('conventional-commit', { input: 'x', type: 'fix', breakingDescription: 'line1\nSigned-off-by: someone' });
});

// ------------------------------------------------------------ code tools

test('robots.txt wildcards match in linear time and escapes are normalised', async () => {
  const start = Date.now();
  assert.equal(ruleMatches('/*a*a*a*a*a*a*a*a*b', `/${'a'.repeat(5000)}`), false);
  assert.ok(Date.now() - start < 1000);
  assert.equal(ruleMatches('/*.php$', '/x/index.php'), true);
  assert.equal(ruleMatches('/*.php$', '/x/index.php?a'), false);
  assert.equal(ruleMatches('/a*b*c', '/aXbYcZ'), true);
  assert.equal(ruleMatches('/a*b$', '/ab'), true);
  assert.equal(ruleMatches('/a*ab$', '/ab'), false);
  assert.match(await text('robots-txt-tester', { robots: 'User-agent: *\nDisallow: /%7Ejoe/\n', url: '/~joe/index.html' }), /BLOCKED/);
  assert.match(await text('robots-txt-tester', { robots: 'User-agent: *\nDisallow: /~joe/\n', url: '/%7ejoe/x' }), /BLOCKED/);
});

test('share preview reads attribute values holding > and markup', async () => {
  const out = await data('og-preview', { html: '<meta property="og:title" content="a > b"><meta property=og:description content=\'<b>x</b>\'><!-- <meta property="og:image" content="no"> -->' });
  assert.equal(out.title, 'a > b');
  assert.equal(out.description, '<b>x</b>');
  assert.equal(out.image, '');
});

test('sitemaps drop repeated URLs and refuse impossible dates', async () => {
  const xml = await text('sitemap-generator', { urls: 'https://example.com/\nhttps://example.com/b\nhttps://example.com/' });
  assert.equal(xml.match(/<loc>https:\/\/example\.com\/<\/loc>/g)!.length, 1);
  await refuses('sitemap-generator', { urls: 'https://example.com/ 2024-02-30' });
  assert.match(await text('sitemap-generator', { urls: 'https://example.com/ 2024-02-29' }), /2024-02-29/);
});

test('Kubernetes Service ports and Ingress paths are checked', async () => {
  const svc = await data('k8s-yaml-validator', { input: 'apiVersion: v1\nkind: Service\nmetadata:\n  name: s\nspec:\n  selector:\n    app: a\n  ports:\n    - port: 99999\n      targetPort: 0\n' });
  assert.equal(svc.errors, 2);
  const named = await data('k8s-yaml-validator', { input: 'apiVersion: v1\nkind: Service\nmetadata:\n  name: s\nspec:\n  selector:\n    app: a\n  ports:\n    - port: 80\n      targetPort: http\n' });
  assert.equal(named.valid, true);
});

test('Actions workflows flag untrusted branch names and event text in run:', async () => {
  for (const expr of ['github.head_ref', 'github.event.pull_request.head.ref', 'github.event.issue.title', 'github.event.commits[0].author.email']) {
    const out = await text('github-actions-validator', { input: `on: push\npermissions: {}\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo \${{ ${expr} }}\n` });
    assert.match(out, /puts event text/, expr);
  }
  const safe = await text('github-actions-validator', { input: 'on: push\npermissions: {}\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ${{ github.sha }}\n' });
  assert.doesNotMatch(safe, /puts event text/);
});

test('YAML anchors, aliases and merge keys are read for config files, with an expansion limit', async () => {
  const doc = parseYaml('x-d: &d\n  restart: always\n  image: a:1\nservices:\n  web:\n    <<: *d\n    image: b:2\n  db:\n    - &n 1\n    - *n\n', { anchors: true });
  assert.deepEqual(doc, { 'x-d': { restart: 'always', image: 'a:1' }, services: { web: { image: 'b:2', restart: 'always' }, db: [1, 1] } });
  assert.throws(() => parseYaml('a: *nope\n', { anchors: true }), /no anchor/);
  assert.throws(() => parseYaml('a: &a 1\n'), /not supported/);
  const bomb = ['x: &x [a,a,a,a,a,a,a,a,a]', 'y: &y [*x,*x,*x,*x,*x,*x,*x,*x,*x]', 'z: &z [*y,*y,*y,*y,*y,*y,*y,*y,*y]', 'w: &w [*z,*z,*z,*z,*z,*z,*z,*z,*z]', 'v: &v [*w,*w,*w,*w,*w,*w,*w,*w,*w]', 'u: [*v,*v,*v,*v,*v,*v,*v,*v,*v]'].join('\n');
  assert.throws(() => parseYaml(bomb, { anchors: true }), /expand to more than/);
  const compose = await data('compose-validator', { input: 'x-base: &base\n  image: nginx:1.27\n  restart: always\nservices:\n  a:\n    <<: *base\n  b:\n    <<: *base\n' });
  assert.equal(compose.valid, true);
});

test(`${GIT} reference finds tasks by their words`, async () => {
  const out = await text(`${GIT}-commands`, { input: 'delete a branch' });
  assert.match(out, /git branch -d/);
  assert.match(out, /git push origin --delete/);
});

test('diff viewer decodes quoted names and refuses hunks with wrong counts', async () => {
  const out = await text(`${GIT}-diff-viewer`, { input: 'diff --git "a/sp ace\\303\\251.txt" "b/sp ace\\303\\251.txt"\n--- "a/sp ace\\303\\251.txt"\n+++ "b/sp ace\\303\\251.txt"\n@@ -1 +1 @@\n-a\n+b\n', output: 'summary' });
  assert.match(out, /sp aceé\.txt/);
  await refuses(`${GIT}-diff-viewer`, { input: '--- a/x\n+++ b/x\n@@ -1,3 +1,1 @@\n-a\n' }, /promises 3 old/);
  // A context line whose leading space was stripped still counts.
  const ok = await data(`${GIT}-diff-viewer`, { input: '--- a/x\n+++ b/x\n@@ -1,3 +1,3 @@\n a\n\n-b\n+c\n' });
  assert.equal(ok.added, 1);
});

test('docker run to Compose warns about two containers with one name', async () => {
  const out = await data('docker-run-to-compose', { input: 'docker run --name web nginx\ndocker run --name web redis' });
  assert.ok(out.warnings.some((w: string) => /--name web/.test(w)));
});

test('JSON to SQL says when it is given CSV', async () => {
  await refuses('json-to-sql', { input: 'a,b\n1,2', table: 't' }, /csv-to-sql/);
});

// ------------------------------------------------------------ Infinity and NaN written into text

test('results with Infinity or NaN in their text are refused, not printed', async () => {
  const notFinite = /not a finite number|too large|too long/;
  await refuses('led-resistor', { supply: 1e308, forwardVoltage: 2, current: 20 }, notFinite);
  await refuses('horsepower-torque', { torque: 1e308, rpm: 5000 }, notFinite);
  await refuses('speed-eta', { distance: 1e308, speed: 100 }, notFinite);
  await refuses('race-time-predictor', { distance: 1e-300, time: '20:00' }, notFinite);
  await refuses('one-rep-max', { weight: 1e308, reps: 5 }, notFinite);
  await refuses('hours-to-decimal', { input: '9'.repeat(400) }, notFinite);
  await refuses('rent-split-by-room', { rent: 1e308, rooms: 'Sam 14\nAlex 12' }, /too large/);
  await refuses('gear-ratio', { gears: '3.36', finalDrive: 1e308, tyre: '632' }, notFinite);
  await refuses('function-table', { expression: '-1e309*x' }, /too large/);
});

test('exact results beyond the range of a double are shown in scientific notation', async () => {
  const area = await data('area-calculator', { shape: 'circle', radius: 1e300 });
  assert.equal(area.area.exact, `${'1' + '0'.repeat(600)}π`);
  assert.equal(area.area.value, '3.14159265359e+600');
  const ev = await data('expected-value', { outcomes: `1${'0'.repeat(400)} 1/2\n0 1/2` });
  assert.match(String(ev.expectedValue), /≈ 5e\+399$/);
  assert.equal(ev.standardDeviation, '5e+399');
  const pe = await text('percent-error', { measured: `1${'0'.repeat(400)}`, accepted: '3' });
  assert.match(pe, /percent error: 3.33333333333e\+401%/);
  // Ordinary values are unchanged.
  assert.equal((await data('area-calculator', { shape: 'circle', radius: 2 })).area.value, 12.5663706144);
});

test('the normal-distribution chart labels ticks past the largest double in symbols', async () => {
  const out = await data('normal-distribution', { sd: 1e308, upper: 1 });
  assert.doesNotMatch(out.svg, /Infinity/);
  assert.match(out.svg, /μ\+3σ/);
});

test('expected value reads a loss written -$5', async () => {
  assert.equal((await data('expected-value', { outcomes: '$10 25%\n-$5 75%' })).expectedValue, '-5/4 ≈ -1.25');
});

test('roast times are rounded before they are split into hours and minutes', async () => {
  const out = await data('roast-time', { meat: 'beef', weight: 1.5, unit: 'kg', doneness: 'medium' });
  assert.doesNotMatch(JSON.stringify(out), /60 min/);
});

// ------------------------------------------------------------ dates

test('dates that do not exist are found in every form Date would roll over', () => {
  for (const text of ['2024-02-30', '2023-02-29T00:00:00Z', '2024-13-01', '2024-04-31', '2024-06-30T25:00', '30 Feb 2024', 'February 30, 2024', 'Tue, 31 Apr 2024 10:00:00 GMT', '02/30/2024']) {
    assert.ok(impossibleDate(text), text);
  }
  for (const text of ['2024-02-29', '2024-06-30T24:00', '29 Feb 2024', 'Mar 31, 2024', '12/31/2024', 'now', '2024-01-01T23:59:59Z']) {
    assert.equal(impossibleDate(text), undefined, text);
  }
});

test('date parsers refuse impossible dates instead of rolling them over', async () => {
  await refuses('timestamp-convert', { input: '2024-02-30' }, /Could not read/);
  await refuses('timestamp-convert', { input: '2023-02-29T00:00:00Z' });
  assert.match(await text('timestamp-convert', { input: '2024-02-29' }), /2024-02-29T00:00:00.000Z/);
  await refuses('jwt-verify', { token: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.AAAA', key: 's', at: '2024-02-30' }, /not a real date/);
  await refuses('toml-to-json', { input: 'd = 2024-02-30' }, /not a real date/);
  await refuses('cron-helper', { input: '0 9 * * *', from: '2025-02-29' }, /not a real date/);
});

test('years 0001 to 0099 stay themselves', async () => {
  const dates = await data('random-date', { from: '0050-03-01', to: '0050-03-01' });
  assert.deepEqual(dates.dates, ['0050-03-01']);
  const today = await data('todays-date', { date: '0001-01-01' });
  assert.equal(today.us, '01/01/0001');
  assert.equal(today.compact, '00010101');
  assert.equal(today.weekday, 'Monday');
  const eta = await data('speed-eta', { depart: '0050-06-01 09:00', distance: 100, speed: 50 });
  assert.match(eta.arrival, /^0050-06-01 11:00/);
});

// ------------------------------------------------------------ numbers typed into text fields

test('numbers in text fields are read as decimals: 0x10 is a typo, not 16', async () => {
  await refuses('oven-temperature', { value: '0x15E', from: 'F' });
  await refuses('golf-handicap', { rounds: '0x58\n90\n91' });
  await refuses('ring-size', { size: '0x10', from: 'us' });
  await refuses('syllable-counter', { input: 'an old silent pond', pattern: '0x5,7,5' });
  await refuses('enigma-machine', { input: 'HELLO', rings: '0x1 1 1' });
  assert.match(await text('oven-temperature', { value: '350', from: 'F' }), /177/);
  assert.match(await text('ring-size', { size: '7½', from: 'us' }), /7\.5/);
});
