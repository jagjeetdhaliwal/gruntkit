import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { aliases } from '../src/aliases.ts';
import { searchTools } from '../src/search.ts';
import { getTool, resolveTool, tools } from '../src/tools.ts';
import { snippet } from '../web/src/views.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { runOnNode } from '../src/node/run.ts';
import { runTool } from '../src/registry.ts';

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

test('a preset page that is a copy of another runs the same tool with the same options as that page', () => {
  const copies = aliases.filter((alias) => alias.copyOf);
  assert.ok(copies.length >= 6);
  for (const alias of copies) {
    const tool = getTool(alias.target)!;
    assert.ok(alias.preset && !alias.app, `${alias.id} is a preset page of a tool`);
    const of = aliases.find((other) => other.id === alias.copyOf);
    if (of) {
      // Another preset page of the same tool, which is a page of its own: a copy of a copy would have no original.
      assert.equal(of.target, alias.target, alias.id);
      assert.ok(of.preset && !of.copyOf, `${alias.id}: ${of.id} is a preset page of its own`);
      assert.deepEqual(alias.preset, of.preset, alias.id);
    } else {
      // The tool's own page: every option the copy sets is the tool's default.
      assert.equal(alias.copyOf, tool.id, alias.id);
      for (const [key, value] of Object.entries(alias.preset!)) assert.equal(tool.params[key]!.default, value, `${alias.id}: ${key}`);
    }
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
  assert.match((await run('pst-to-est', { input: '2026-07-01T09:00' })).text, /America\/New_York\s+Wed 1 Jul 2026, 12:00 pm EDT\s+2026-07-01T12:00:00-04:00/);
});

test('wave-1 presets give the answer their name promises', async () => {
  const run = async (id: string, args: Record<string, unknown>) => {
    const found = resolveTool(id)!;
    return runOnNode(found.tool, { ...found.preset, ...args });
  };
  const data = async (id: string, args: Record<string, unknown>) => (await run(id, args)).data as Record<string, unknown>;
  assert.match((await run('mm-to-inches', { value: 25.4 })).text, /= 1 in/);
  assert.match((await run('inches-to-feet', { value: 18 })).text, /= 1\.5 ft/);
  assert.match((await run('feet-to-meters', { value: 1 })).text, /= 0\.3048 m/);
  assert.match((await run('miles-to-km', { value: 1 })).text, /= 1\.609344 km/);
  assert.match((await run('oz-to-grams', { value: 1 })).text, /= 28\.349523125 g/);
  assert.match((await run('stone-to-kg', { value: 1 })).text, /= 6\.35029318 kg/);
  assert.match((await run('mph-to-kmh', { value: 1 })).text, /= 1\.609344 km\/h/);
  assert.match((await run('sqft-to-sqm', { value: 1 })).text, /= 0\.09290304 m2/);
  assert.match((await run('acres-to-hectares', { value: 1 })).text, /= 0\.40468564224 ha/);
  assert.match((await run('liters-to-gallons', { value: 3.785411784 })).text, /= 1 gal/);
  assert.match((await run('cups-to-ml', { value: 1 })).text, /= 236\.5882365 mL/);
  assert.match((await run('pressure-converter', { value: 1 })).text, /psi .*= 0\.0689475729317 bar/);
  assert.match((await run('energy-converter', { value: 1 })).text, /kWh .*= 3412\.14163313 BTU/);
  assert.equal((await run('hex-to-decimal', { input: 'ff' })).text, '255');
  assert.equal((await run('decimal-to-hex', { input: '255' })).text, 'ff');
  assert.equal((await run('decimal-to-binary', { input: '10' })).text, '1010');
  assert.equal((await run('binary-to-decimal', { input: '1010' })).text, '10');
  assert.equal((await run('base36-converter', { input: '35' })).text, 'z');
  assert.equal((await run('text-to-binary', { input: 'Hi' })).text, '01001000 01101001');
  assert.equal((await run('hex-to-text', { input: '48 69' })).text, 'Hi');
  assert.equal((await run('xml-escape', { input: `<a b="c">'&'</a>` })).text, '&lt;a b=&quot;c&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  assert.equal((await run('vaporwave-text', { input: 'abc' })).text, 'ａｂｃ');
  assert.match((await run('hash-sha384', { input: 'abc' })).text, /cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7/);
  assert.equal((await data('marks-percentage', { x: 450, y: 500 })).percent, 90);
  assert.equal((await data('reverse-sales-tax', { amount: 108, ratePercent: 8 })).net, 100);
  assert.equal((await data('salary-to-hourly', { amount: 52000 })).hourly, 25);
  // Quarterly compounding: 100000 x (1 + 0.07/4)^4.
  assert.equal((await data('fd-calculator', { principal: 100000, annualRatePercent: 7, years: 1 })).finalAmount, 107185.9);
  assert.deepEqual(Object.keys(await data('mean-median-mode', { input: '1 2 2 3' })).filter((key) => ['mean', 'median', 'mode'].includes(key)), ['mean', 'median', 'mode']);
  const lottery = (await data('lottery-numbers', {})).numbers as number[];
  assert.equal(lottery.length, 6);
  assert.deepEqual(lottery, [...lottery].sort((a, b) => a - b));
  assert.equal(new Set(lottery).size, 6);
  assert.ok(lottery.every((n) => n >= 1 && n <= 49));
  assert.match((await run('d20-roller', {})).text, /^1d20 \[\d+\] = \d+$/);
  assert.match((await run('est-to-ist', { input: '2026-07-01T09:00' })).text, /Asia\/Kolkata\s+Wed 1 Jul 2026, 6:30 pm IST\s+2026-07-01T18:30:00\+05:30/);
  assert.match((await run('pst-to-ist', { input: '2026-01-15T09:00' })).text, /Asia\/Kolkata\s+Thu 15 Jan 2026, 10:30 pm IST\s+2026-01-15T22:30:00\+05:30/);
  assert.match((await run('cst-to-est', { input: '2026-07-01T09:00' })).text, /America\/New_York\s+Wed 1 Jul 2026, 10:00 am EDT\s+2026-07-01T10:00:00-04:00/);
  assert.match((await run('utc-to-est', { input: '2026-01-15T12:00' })).text, /America\/New_York\s+Thu 15 Jan 2026, 7:00 am EST\s+2026-01-15T07:00:00-05:00/);
  assert.match((await run('gmt-to-ist', { input: '2026-07-01T12:00' })).text, /Asia\/Kolkata\s+Wed 1 Jul 2026, 5:30 pm IST\s+2026-07-01T17:30:00\+05:30/);
  const today = new Date().toISOString().slice(0, 10);
  const later = new Date(Date.parse(`${today}T00:00:00Z`) + 180 * 86_400_000).toISOString().slice(0, 10);
  assert.equal((await data('180-days-from-today', {})).date, later);
  assert.equal((await data('days-from-today', { amount: 180 })).date, later);
  const codes = (await run('backup-codes', {})).text.split('\n').filter((line) => /^[A-Z2-7]{10}$/.test(line));
  assert.equal(codes.length, 10);
});

test('document aliases print the heading their name promises', async () => {
  const platform = await nodePlatform();
  const make = async (id: string, args: Record<string, unknown>) => {
    const found = resolveTool(id)!;
    return runTool(found.tool, { ...found.preset, ...args }, platform);
  };
  assert.match((await make('gst-invoice', { input: '[{"description": "Chair", "unitPrice": "100"}]' })).text, /^TAX INVOICE: 1 line, .*GST \(18%\) 18\.00, Total due \(INR\) 118\.00/m);
  assert.match((await make('delivery-note', { input: '[{"description": "Chair", "quantity": 2}]' })).text, /^DELIVERY NOTE: 1 line, total quantity 2/m);
  assert.match((await make('estimate-generator', { input: '[{"description": "Paint", "unitPrice": "10"}]' })).text, /^ESTIMATE: /m);
  assert.match((await make('cash-memo', { input: '[{"description": "Rice", "unitPrice": "10"}]' })).text, /^CASH MEMO: /m);
  assert.match((await make('donation-receipt', { input: '[{"description": "Gift", "unitPrice": "50"}]' })).text, /^DONATION RECEIPT: /m);
  // The heading can still be changed, and the usual one comes back when it is cleared.
  assert.match((await make('delivery-note', { input: '[{"description": "Chair", "quantity": 2}]', title: '' })).text, /^PACKING SLIP: /m);
});

test('time aliases open with an answer in the visitor\'s terms', async () => {
  // countdown-timer is the ticking timer app; "how long until a date" is time-until, read in the device's zone.
  const countdown = aliases.find((alias) => alias.id === 'countdown-timer')!;
  assert.equal(countdown.app && countdown.target, 'timer');
  const until = resolveTool('time-until')!;
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const left = await runOnNode(until.tool, { ...until.preset, start: '2026-12-31T23:00', end: '2027-01-01T00:00' });
  assert.match(left.text, new RegExp(`^1 hour\\n[\\s\\S]*\\nstart and end read in ${local}, this device's time zone`));
  // pst-to-est opens on the current time, and a bare time of day is today in Pacific time.
  const pst = resolveTool('pst-to-est')!;
  assert.equal(pst.preset.input, 'now');
  assert.match((await runOnNode(pst.tool, { ...pst.preset })).text, /^America\/Los_Angeles  \w{3} \d+ \w{3} \d{4}, \d+:\d{2} [ap]m P[DS]T +\S+T\d{2}:\d{2}:\d{2}-0[78]:00/);
  assert.match((await runOnNode(pst.tool, { ...pst.preset, input: '9am' })).text, /T09:00:00-0[78]:00[\s\S]*T12:00:00-0[45]:00/);
});

test('app aliases preset only settings their app reads', () => {
  // Apps are browser-only, so the keys each one reads are listed here; test/browser checks the pages.
  const reads: Record<string, string[]> = { timer: ['hours', 'minutes', 'seconds', 'bell', 'every'], 'csv-chart': ['kind'], 'guitar-tuner': ['tuning'], 'symbols-copy-paste': ['group'], 'interval-timer': ['work', 'rest', 'rounds', 'prepare'], 'alarm-clock': ['minutes'], 'comic-reader': ['manga'], 'diagram-editor': ['template'], 'json-studio': ['sample'] };
  for (const alias of aliases.filter((entry) => entry.app && entry.preset)) {
    assert.ok(reads[alias.target], `${alias.id}: ${alias.target} does not read presets`);
    for (const key of Object.keys(alias.preset!)) assert.ok(reads[alias.target]!.includes(key), `${alias.id}: ${alias.target} ignores "${key}"`);
  }
});

test('searching by an alias name finds the tool', () => {
  assert.equal(searchTools(tools, 'word counter')[0]?.id, 'text-stats');
  assert.equal(searchTools(tools, 'webp to png')[0]?.id, 'image-to-png');
  assert.equal(searchTools(tools, 'emi calculator')[0]?.id, 'loan-calculator');
  // The name of a copy (Alias.copyOf) finds the page it copies, which the website lists in its place.
  assert.equal(searchTools(tools, 'determinant calculator')[0]?.id, 'matrix-calculator');
  const pages = [...tools, ...aliases.filter((alias) => !alias.copyOf).map((alias) => ({ id: alias.id, name: alias.name, description: alias.blurb, keywords: alias.keywords }))];
  assert.equal(searchTools(pages, 'jpg size reducer')[0]?.id, 'jpg-compress');
  assert.equal(searchTools(pages, 'resize image to 100kb')[0]?.id, 'compress-image-to-100kb');
});

test('page descriptions start where the text starts', () => {
  // Sentences were once matched with a global regex that skipped what it could not match: "… H.264 and AAC." became
  // "264 and AAC." on 76 pages.
  for (const [id, text] of [...tools.map((t) => [t.id, t.description]), ...aliases.map((a) => [a.id, a.blurb])] as [string, string][]) {
    const clean = text.replace(/\s+/g, ' ').trim();
    // A description is the start of the text, word for word, closed with a full stop where it stops early.
    const short = snippet(text);
    assert.ok(clean.startsWith(short.replace(/\.$/, '')), `${id}: ${short}`);
    assert.ok(short.length <= 160, `${id} is ${short.length} characters`);
  }
});
