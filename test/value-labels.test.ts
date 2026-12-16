import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tools } from '../src/tools.ts';
import { defaultValueLabel, labelDetail, valueLabel } from '../src/value-labels.ts';

test('a value reads as words: split on - and _, the first capitalised, acronyms, formats and brands their usual way', () => {
  assert.equal(defaultValueLabel('instagram-portrait'), 'Instagram portrait');
  assert.equal(defaultValueLabel('top-left'), 'Top left');
  assert.equal(defaultValueLabel('youtube-banner'), 'YouTube banner');
  assert.equal(defaultValueLabel('linkedin-post'), 'LinkedIn post');
  assert.equal(defaultValueLabel('webp'), 'WebP');
  assert.equal(defaultValueLabel('jpeg'), 'JPEG');
  assert.equal(defaultValueLabel('data-uri'), 'Data URI');
  assert.equal(defaultValueLabel('utf8'), 'UTF-8');
  assert.equal(defaultValueLabel('es2020'), 'ES2020');
  assert.equal(defaultValueLabel('uuidv7'), 'UUIDv7');
  assert.equal(defaultValueLabel('to-ascii'), 'To ASCII');
  assert.equal(defaultValueLabel(''), '(leave out)');
  assert.equal(defaultValueLabel('constructor'), 'Constructor', 'a value named like an object property is still a word');
});

test('units stay as they are written, also at the start of a label', () => {
  for (const unit of ['cm', 'mm', 'in', 'ft', 'kg', 'lb', 'px', 'rem', 'deg']) assert.equal(defaultValueLabel(unit), unit);
  assert.equal(defaultValueLabel('ml'), 'mL');
  assert.equal(defaultValueLabel('m3'), 'm³');
  assert.equal(defaultValueLabel('running-5mph'), 'Running 5 mph');
});

test('paper sizes are named with their size, from the same table the PDF tools use', () => {
  assert.equal(defaultValueLabel('a4'), 'A4 (210 × 297 mm)');
  assert.equal(defaultValueLabel('a5'), 'A5 (148 × 210 mm)');
  assert.equal(defaultValueLabel('letter'), 'US Letter (8.5 × 11 in)');
  assert.equal(defaultValueLabel('tabloid'), 'Tabloid (11 × 17 in)');
});

test('a value written with capitals or other signs is kept as its author wrote it', () => {
  for (const value of ['SHA-256', 'en-US', 'MD5', 'P-256', 'kg/m3', 'dd/mm/yyyy', '1,234.56', 'mAh', 'NodePort', '*', '-']) assert.equal(defaultValueLabel(value), value);
  assert.equal(defaultValueLabel('1:1'), '1:1 (square)');
});

test('a number keeps the hyphen after it, and a code mixing letters and digits is not capitalised', () => {
  assert.equal(defaultValueLabel('uk-2025-26'), 'UK 2025-26');
  assert.equal(defaultValueLabel('75-ball'), '75-ball');
  assert.equal(defaultValueLabel('32f'), '32f');
  assert.equal(defaultValueLabel('plan-b'), 'Plan B');
});

test('a tool\'s own label wins, and values read as written stay as they are', () => {
  assert.equal(valueLabel('cover', { valueLabels: { cover: 'Cover (fill)' } }), 'Cover (fill)');
  assert.equal(valueLabel('flex-start', { asWritten: true }), 'flex-start');
  assert.equal(valueLabel('', { asWritten: true }), '(leave out)');
  assert.equal(valueLabel('flex-start', {}), 'Flex start');
});

test('what a label adds to its value: nothing for a respelling, the rest after the value, or the whole label', () => {
  assert.equal(labelDetail('top-left', 'Top left'), undefined);
  assert.equal(labelDetail('png', 'PNG'), undefined);
  assert.equal(labelDetail('instagram-portrait', 'Instagram portrait (1080 × 1350)'), '(1080 × 1350)');
  assert.equal(labelDetail('1:1', '1:1 (square)'), '(square)');
  assert.equal(labelDetail('docx', 'Word (DOCX)'), 'Word (DOCX)');
  assert.equal(labelDetail('sat-sun', 'Saturday and Sunday'), 'Saturday and Sunday');
  assert.equal(labelDetail('custom', 'Custom size'), 'Custom size');
  // "Sat" starts "Saturday", but the value is not the whole first word.
  assert.equal(labelDetail('sat', 'Saturday'), 'Saturday');
});

test('every drop-down of every tool names each choice once, and its own labels are for values it has', () => {
  for (const tool of tools) for (const [key, param] of Object.entries(tool.params)) {
    if (param.type !== 'enum') {
      assert.equal(param.valueLabels, undefined, `${tool.id}.${key}: labels on a param that is not a choice`);
      assert.equal(param.hint, undefined, `${tool.id}.${key}: a web hint is for a choice whose labels carry the detail`);
      continue;
    }
    for (const value of Object.keys(param.valueLabels ?? {})) assert.ok(param.values!.includes(value), `${tool.id}.${key}: a label for "${value}", which is not one of its values`);
    const labels = param.values!.map((value) => valueLabel(value, param));
    for (const label of labels) assert.ok(label.trim() !== '', `${tool.id}.${key}: an empty label`);
    assert.equal(new Set(labels).size, labels.length, `${tool.id}.${key}: two choices read the same: ${labels.join(' | ')}`);
  }
});
