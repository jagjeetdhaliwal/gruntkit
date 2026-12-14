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
  await refuses('led-resistor', { supply: 1e308, forwardVoltage: 2, current: '20' }, notFinite);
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

// ------------------------------------------------------------ numbers N3 to N6

test('suvat: no acceleration has one answer, and cancellation gives an exact 0', async () => {
  assert.deepEqual((await data('suvat-calculator', { s: 10, u: 5, a: 0 })).solutions, [{ s: 10, u: 5, v: 5, a: 0, t: 2 }]);
  assert.deepEqual((await data('suvat-calculator', { s: 10, v: 5, a: 0 })).solutions, [{ s: 10, u: 5, v: 5, a: 0, t: 2 }]);
  assert.equal((await data('suvat-calculator', { s: 44.145, a: 9.81, t: 3 })).solutions[0].u, 0);
});

test('speed-distance-time keeps hundredths of a second and refuses 75 minutes', async () => {
  assert.match(await text('speed-distance-time', { distance: 100, distanceUnit: 'm', time: '9.58 s' }), /0:00:09\.58/);
  await refuses('speed-distance-time', { distance: 5, time: '1:75:00' }, /0 to 59/);
});

test('counting: nothing to choose from, and huge results rounded not cut', async () => {
  const empty = await data('permutation-combination', { n: 0, r: 3, repetition: true });
  assert.equal(empty.combinations, '0');
  assert.match(await text('permutation-combination', { n: 1000000, r: 10000 }), /1\.63950141338 × 10\^59978/);
});

test('binomial probabilities keep their digits for a million trials', async () => {
  assert.match(await text('binomial-probability', { n: 1000000, p: 0.5, k: 500000 }), /P\(X = 500000\): 0\.000797884361332/);
});

test('probability over 100,000 trials is quick and exact enough', async () => {
  const started = Date.now();
  const out = await text('probability-calculator', { pA: '1/3', trials: 100000 });
  assert.ok(Date.now() - started < 5000);
  assert.match(out, /7\.49079635226 × 10\^-47713/);
});

test('z beyond the largest double, dice past 2^53, sharp s, accented words', async () => {
  assert.match(await text('z-score-calculator', { x: 1e308, mean: -1e308, sd: 1 }), /^z = 2e\+308/);
  assert.match(await text('dice-roller', { input: '9007199254740991+2' }), /= 9007199254740993$/);
  assert.match(await text('random-letter', { from: 'custom', custom: 'ß', count: 2, seed: 's' }), /^ẞ ẞ\n/);
  assert.match(await text('username-generator', { count: 3, word: 'Ana-María', style: 'kebab-case', digits: 0, seed: 'k' }), /anamaria/);
});

test('random-country holds the small states, and Timor-Leste is in Asia', async () => {
  const oceania = await text('random-country', { count: 17, continent: 'Oceania', seed: 'a' });
  for (const name of ['Tuvalu', 'Nauru', 'Palau', 'Marshall Islands']) assert.match(oceania, new RegExp(name));
  assert.doesNotMatch(oceania, /Timor/);
});

test('QR codes refuse a lone surrogate; vCard lines are folded; short Wi-Fi passwords are flagged', async () => {
  await refuses('qr-generator', { input: 'a\ud800b' }, /surrogate/);
  const vcard = await data('vcard-qr', { input: 'Ada Lovelace', note: 'x'.repeat(200) });
  for (const line of vcard.payload.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75, line);
  const wifi = await data('wifi-qr', { input: 'home', password: 'short' });
  assert.match(wifi.warnings[0], /8 to 63/);
});

test('chemistry: underflow, tiny dilutions, zero counts, conflicting molar mass, charge', async () => {
  assert.match(await text('half-life-calculator', { initial: 100, time: 1000000, halfLife: 1 }), /remaining: about 1\.01003405922 × 10\^-301028/);
  const tiny = await data('dilution-calculator', { c1: 1e-300, v1: 1e-300, c2: 1e-300 });
  assert.equal(tiny.v2, 1e-300);
  assert.equal(tiny.solventToAdd, 0);
  await refuses('molar-mass-calculator', { formula: 'H0' }, /count of 0/);
  await refuses('molarity-calculator', { molarity: 0.1, volume: 250, formula: 'NaCl', molarMass: 58 }, /give only one/);
  await refuses('equation-balancer', { equation: 'Fe^3+ = Fe^2+' }, /charges cannot/);
});

test('kitchen measures and voltage drop', async () => {
  assert.match(await text('grams-to-cups', { amount: 0.06, from: 'cup', to: 'cup' }), /kitchenMeasure: about 1 tbsp/);
  assert.match(await text('voltage-drop', { current: 100, length: 10, size: '00 AWG' }), /2\/0 AWG copper, 67\.4308822359 mm²/);
  await refuses('voltage-drop', { current: 16, length: 20, temperature: -300 }, /absolute zero/);
  await refuses('voltage-drop', { current: 16, length: 20, size: '0 mm2' });
});

test('everyday calculators: counts, sizes, ratios, ages, overs, handicaps, bands, cheques', async () => {
  const tiles = await data('tile-calculator', { areaLength: 2000, areaWidth: 2000, tileLength: 20, tileWidth: 20, jointMm: 0, wastePercent: 10 });
  assert.equal(tiles.tiles, 110000000);
  assert.equal((await data('clothing-size-converter', { category: 'men-shirts', size: 40, from: 'eu' })).eu, 40);
  assert.doesNotMatch(await text('coffee-ratio', { coffee: 20, ratio: 1 }), /cups: -/);
  assert.equal((await data('cat-age', { age: 1.5 })).humanYears, 21);
  await refuses('cricket-run-rate', { mode: 'required', runs: 100, overs: '10', target: 200, totalOvers: 20.5 }, /whole number/);
  assert.match(await text('golf-handicap', { rounds: '68, 72, 113\n69, 72, 113\n70, 72, 113' }), /asWritten: \+6\.0/);
  await refuses('take-home-pay', { grossAnnual: 100000, rates: 'custom', taxBands: '12570, 0\n50270, 20' }, /above, rate/);
  assert.match(await text('amount-in-words', { input: '12.340' }), /and 34\/100/);
  assert.match(await text('fuel-economy-converter', { value: 1000000, from: 'mpg-us' }), /litresPer100km: 0\.000235/);
  assert.match(await text('resolution-calculator', { width: 0.001, height: 0.001, dpi: 300 }), /warning: .*0 pixels/);
  await refuses('timezone-converter', { input: '2011-12-30T12:00', from: 'Pacific/Apia', to: 'UTC' }, /moved its UTC offset by 24 hours/);
  assert.equal((await data('unit-converter', { value: 1e300, from: 'km', to: 'nm' })).resultNumber, undefined);
});
