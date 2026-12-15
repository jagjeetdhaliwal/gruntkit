// What a page links to beside its own tool: the preset pages of that tool, and the other names it is known by
// (web/src/related.ts). The pre-built pages and the live ones both draw from these.
import assert from 'node:assert/strict';
import test from 'node:test';
import { aliases } from '../src/aliases.ts';
import { placeOf } from '../src/taxonomy.ts';
import { tools } from '../src/tools.ts';
import { alsoCalled, presetLinks, presetsOf } from '../web/src/related.ts';

const byId = new Map(tools.map((tool) => [tool.id, tool]));
const find = (id: string) => byId.get(id);
const also = (id: string) => alsoCalled(byId.get(id)!, find);
const lower = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

test('a tool lists every preset page of its own, and each preset page lists the others', () => {
  const presets = aliases.filter((alias) => alias.preset);
  assert.ok(presets.length > 250);
  const targets = [...new Set(aliases.map((alias) => alias.target))];
  // Every preset page is listed once, under its own tool or app, in the order of src/aliases.ts.
  assert.deepEqual(targets.flatMap((target) => presetsOf(target).map((alias) => alias.id)).sort(), presets.map((alias) => alias.id).sort());
  for (const target of targets) {
    assert.deepEqual(presetsOf(target).map((alias) => alias.id), presets.filter((alias) => alias.target === target).map((alias) => alias.id), target);
    // The section page lists presets under the tool's own entry, so the tool must have a place.
    if (presetsOf(target).length) assert.ok(placeOf(target), `${target} is in a section`);
  }
  // A page that is only another name for a tool sets no option and is no preset.
  assert.deepEqual(presetsOf('json-format').map((alias) => alias.id), ['json-sort-keys']);
  assert.ok(!presetsOf('text-stats').some((alias) => alias.id === 'word-counter'));
  assert.deepEqual(presetsOf('image-crop'), []);

  const weights = presetsOf('weight-converter').map((alias) => alias.id);
  assert.ok(weights.includes('lbs-to-kg') && weights.length >= 4);
  // The tool's page links them all with their own names; a preset page leaves itself out; so does any other page of the tool.
  assert.deepEqual(presetLinks('weight-converter', 'weight-converter').map((link) => link.id), weights);
  assert.deepEqual(presetLinks('lbs-to-kg', 'weight-converter').map((link) => link.id), weights.filter((id) => id !== 'lbs-to-kg'));
  assert.equal(presetLinks('weight-converter', 'weight-converter').find((link) => link.id === 'lbs-to-kg')!.name, 'lbs to kg Converter');
  assert.deepEqual(presetLinks('json-formatter', 'json-format'), [{ id: 'json-sort-keys', name: 'JSON Sort Keys' }]);
  // A browser app's presets are listed the same way.
  assert.ok(presetsOf('timer').some((alias) => alias.id === '5-minute-timer' && alias.app));
});

test('the other names of a tool: its alias names first, then the search words that read as a name', () => {
  // Pages that are only another name for the tool.
  assert.deepEqual(also('json-format'), ['JSON Formatter', 'JSON Beautifier']);
  assert.deepEqual(also('text-stats'), ['Word Counter', 'Character Counter', 'Line Counter']);
  // A search word ending in what the tool is, a conversion, and another verb with the words of the tool's names.
  assert.deepEqual(also('big-number-calculator'), ['large number calculator', 'exact calculator']);
  assert.deepEqual(also('audio-joiner'), ['join audio', 'merge audio', 'mp3 joiner']);
  // Written as the page writes it: JPEG and PNG have capitals there.
  assert.equal(also('image-to-png').at(-1), 'JPEG to PNG');
  assert.deepEqual(also('feet-inches-to-cm'), ['height converter', 'ft in to cm']);
  // No more than six.
  for (const tool of tools) assert.ok(alsoCalled(tool, find).length <= 6, tool.id);
});

test('what the name or intro already says, a subject, a question and the name of another page are left out', () => {
  // Subjects, features and file types are not names: crop, trim, aspect ratio, 16:9, square, cut.
  assert.deepEqual(also('image-crop'), []);
  assert.deepEqual(also('pdf-merge'), []);
  // An alias with only the title's words (Password Checker for Password Strength Checker) adds nothing, and a question is no name.
  assert.deepEqual(also('password-strength-checker'), ['Password Entropy Calculator', 'password strength test']);
  // "fit to gpx" is the title again (FIT and TCX to GPX Converter); so is a search word that only adds "convert".
  assert.deepEqual(also('fit-to-gpx'), []);
  assert.ok(!also('docx-to-markdown').some((name) => /convert/.test(name)));
  // "remove pages" is in the intro ("Remove a page selection …"), plural or not.
  assert.deepEqual(also('pdf-delete-pages'), []);
  // "degrees to radians" and "radians to degrees" are preset pages of their own, linked from the page as presets.
  assert.deepEqual(also('angle-converter'), ['deg to rad']);
  // A purpose is not a conversion (minutes to read), and a screen reader is not a checker.
  assert.ok(!also('pdf-reading-time').includes('minutes to read'));
  assert.ok(!also('pdf-accessibility-check').includes('screen reader'));

  // No name on any page is another page's name or address, and none repeats the page's own or another on the line.
  const owner = new Map<string, string>();
  for (const tool of tools) { owner.set(lower(tool.name), tool.id); owner.set(lower(tool.id), tool.id); }
  for (const alias of aliases) for (const text of [alias.name, alias.id]) owner.set(lower(text), alias.preset ? alias.id : alias.target);
  let pages = 0;
  for (const tool of tools) {
    const names = alsoCalled(tool, find);
    if (names.length) pages += 1;
    assert.equal(new Set(names.map(lower)).size, names.length, `${tool.id}: no name twice`);
    for (const name of names) {
      assert.equal(owner.get(lower(name)) ?? tool.id, tool.id, `${tool.id}: "${name}" is the page ${owner.get(lower(name))}`);
      assert.notEqual(lower(name), lower(tool.name), tool.id);
      assert.ok(!` ${lower(`${tool.name} . ${tool.description}`)} `.includes(` ${lower(name)} `), `${tool.id}: "${name}" is already on the page`);
      // A single search word is a subject, never a name; only an alias's name may be one word.
      if (!aliases.some((alias) => alias.target === tool.id && alias.name === name)) assert.ok(name.trim().split(/\s+/).length >= 2, `${tool.id}: "${name}"`);
    }
  }
  assert.ok(pages > 300, `${pages} tools have other names`);
});
