// The audit of preset pages (scripts/preset-audit.ts) reads built pages and says which show data of their own.
// These tests give it small pages written here, so what it counts as a page's own is held without a build; the
// browser tests run it over the built site (test/browser/static.spec.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aliases } from '../src/aliases.ts';
import { tools } from '../src/tools.ts';
import { auditPresets, byFamily, dataOf, familyOf, WITHOUT } from '../scripts/preset-audit.ts';

const details = (first: string | undefined, inside = '') =>
  `<section class="details" id="details" data-path="x"${first === undefined ? '' : ` data-first="${first}" data-example="{&quot;input&quot;:[]}"`}>${inside}</section>`;
const more = (command: string, output: string, title = '') => `<div class="example">${title ? `<p>${title}.</p>` : ''}<pre class="cli"><code>$ ${command}\n${output}</code></pre></div>`;
const facts = (heading: string, body: string) => `<section class="facts"><h2>${heading}</h2> <p>${body}</p></section>`;

test('an example is the call and what it printed, whichever name it was made under and whatever its title', () => {
  const first = dataOf(details('$ npx -y gruntkit kg-to-lbs --value &#39;5&#39;\n11.0231 lb'), 'kg to lbs');
  assert.deepEqual(first, { examples: ["$ --value '5' 11.0231 lb"], first: true, facts: [] });
  const later = dataOf(details(undefined, more('npx -y gruntkit unit-converter --value &#39;5&#39;', '11.0231 lb', 'Five kilograms')), 'Unit Converter');
  assert.deepEqual(later, { examples: ["$ --value '5' 11.0231 lb"], first: false, facts: [] });
});

test('a block of facts is read without the page’s name in its heading, one block for each heading', () => {
  const html = `<section class="facts"><h2>Kg to Lbs formula</h2> <p class="formula">1 kg ≈ 2.20462 lb</p> <h2>Kg to Lbs table</h2> <table><tr><td>1</td> <td>2.20462</td></tr></table></section>`;
  assert.deepEqual(dataOf(html, 'Kg to Lbs').facts, ['formula 1 kg ≈ 2.20462 lb', 'table 1 2.20462']);
  assert.deepEqual(dataOf('<main>no data</main>', 'Empty'), { examples: [], first: false, facts: [] });
});

test('a preset page has data of its own only when no other page of its tool shows the same block', () => {
  // Three pages of one converter: one with a table of its own, one whose example the tool's page has second, one with none.
  const converter = aliases.find((alias) => alias.id === 'kg-to-lbs')!.target;
  assert.equal(aliases.find((alias) => alias.id === 'lbs-to-kg')!.target, converter);
  // The same block under each page's own name is one block: the name is not data.
  const named = (id: string) => [...tools, ...aliases].find((each) => each.id === id)!.name;
  const pages: Record<string, string> = {
    [converter]: details('$ npx -y gruntkit unit-converter --value &#39;1&#39;\n1 m', more('npx -y gruntkit unit-converter --value &#39;5&#39; --from &#39;lb&#39;', '2.26796 kg')) + facts(`${named(converter)} units`, 'metre'),
    'kg-to-lbs': details('$ npx -y gruntkit unit-converter --value &#39;5&#39; --from &#39;kg&#39;\n11.0231 lb') + facts(`${named('kg-to-lbs')} units`, 'metre') + facts('Kilograms to pounds table', '1 2.20462'),
    'lbs-to-kg': details('$ npx -y gruntkit unit-converter --value &#39;5&#39; --from &#39;lb&#39;\n2.26796 kg'),
  };
  const rows = auditPresets((id) => pages[id]);
  const row = (id: string) => rows.find((each) => each.id === id)!;
  assert.deepEqual({ example: row('kg-to-lbs').example, ownExamples: row('kg-to-lbs').ownExamples, ownFacts: row('kg-to-lbs').ownFacts, own: row('kg-to-lbs').own }, { example: 'own', ownExamples: 1, ownFacts: 1, own: true });
  assert.deepEqual({ example: row('lbs-to-kg').example, sharedWith: row('lbs-to-kg').sharedWith, own: row('lbs-to-kg').own }, { example: 'shared', sharedWith: [converter], own: false });
  assert.deepEqual({ example: row('cm-to-inches').example, own: row('cm-to-inches').own }, { example: 'none', own: false });
  // Every page that fixes options is audited, and each is in one family.
  // A copy of another page (Alias.copyOf) is that page under another name, and is not audited.
  assert.equal(rows.length, aliases.filter((alias) => alias.preset && !alias.copyOf).length);
  assert.ok(!rows.some((each) => aliases.find((alias) => alias.id === each.id)!.copyOf));
  assert.equal(byFamily(rows).reduce((sum, family) => sum + family.pages, 0), rows.length);
  assert.deepEqual(byFamily(rows).find((family) => family.family === 'unit pairs')!.own, 1);
});

test('a page that opens an app on one part of it is compared with the pages of the tool whose answers it shows', () => {
  const table = facts('All 2 symbols in “stars”', '★ BLACK STAR U+2605');
  const rows = (pages: Record<string, string>) => auditPresets((id) => pages[id]);
  assert.equal(rows({ 'star-symbols': table }).find((row) => row.id === 'star-symbols')!.own, true);
  assert.equal(rows({ 'star-symbols': table, 'symbol-search': table }).find((row) => row.id === 'star-symbols')!.own, false);
  assert.equal(rows({ 'star-symbols': table, 'heart-symbols': table }).find((row) => row.id === 'star-symbols')!.own, false);
});

test('each preset page is in a family by what it fixes', () => {
  const family = (id: string) => familyOf(aliases.find((alias) => alias.id === id)!);
  assert.deepEqual(['kg-to-lbs', 'usd-to-inr', 'pst-to-est', '30-days-from-today', 'compress-pdf-to-1mb', '5-minute-timer', 'star-symbols', 'mp4-to-webm', 'hash-sha384'].map(family),
    ['unit pairs', 'currency pairs', 'time-zone pairs', 'days from today', 'size targets', 'timers (browser app)', 'browser app presets', 'format pairs', 'one option of a tool']);
});

test('the pages listed as without data of their own are preset pages, each listed once under a reason', () => {
  const listed = Object.values(WITHOUT).flatMap((group) => group.pages);
  assert.equal(new Set(listed).size, listed.length);
  for (const id of listed) assert.ok(aliases.find((alias) => alias.id === id)?.preset, `${id} is a page that fixes options`);
  for (const id of listed) assert.ok(!aliases.find((alias) => alias.id === id)!.copyOf, `${id} is a page of its own, not a copy of another`);
  for (const group of Object.values(WITHOUT)) assert.ok(group.why.length > 20 && group.pages.length > 0);
});
