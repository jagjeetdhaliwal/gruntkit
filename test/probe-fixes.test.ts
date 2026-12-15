// Regression tests for bugs the probe found (test/probe/cases), one block per tool or group.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool } from '../src/index.ts';
import { readMidi } from '../src/engines/media/midi.ts';
import { nodePlatform } from '../src/node/platform.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => {
  const tool = getTool(id);
  assert.ok(tool, `tool ${id} is registered`);
  return runTool(tool, args, await nodePlatform());
};
const text = async (id: string, args: Record<string, unknown> = {}) => (await call(id, args)).text;

// ------------------------------------------------------------ iCalendar zones

test('ics tools convert Windows zone IDs and inline VTIMEZONE definitions', async () => {
  const cal = (tz: string, vt = '') => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${vt}BEGIN:VEVENT\r\nUID:1\r\nDTSTART;TZID="${tz}":20250715T140000\r\nDTEND;TZID="${tz}":20250715T150000\r\nSUMMARY:x\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
  assert.match(await text('ics-viewer', { input: cal('Pacific Standard Time'), timezone: 'UTC' }), /21:00–22:00 \(UTC\)/);
  const vt = 'BEGIN:VTIMEZONE\r\nTZID:Office\r\nBEGIN:STANDARD\r\nDTSTART:16010101T030000\r\nTZOFFSETFROM:+0200\r\nTZOFFSETTO:+0100\r\nRRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=10\r\nEND:STANDARD\r\nBEGIN:DAYLIGHT\r\nDTSTART:16010101T020000\r\nTZOFFSETFROM:+0100\r\nTZOFFSETTO:+0200\r\nRRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=3\r\nEND:DAYLIGHT\r\nEND:VTIMEZONE\r\n';
  assert.match(await text('ics-to-csv', { input: cal('Office', vt), timezone: 'UTC' }), /2025-07-15,12:00,2025-07-15,13:00/);
});

test('ics-event durations are elapsed time, and a skipped time is refused even when repeating', async () => {
  const late = await text('ics-event-generator', { title: 'Late', start: '2025-11-02 01:30', duration: 30, timezone: 'America/New_York', stamp: '2025-01-01T00:00:00Z' });
  assert.match(late, /DTSTART:20251102T053000Z\r\nDTEND:20251102T060000Z/);
  await assert.rejects(call('ics-event-generator', { title: 'Gap', start: '2025-03-30 01:30', timezone: 'Europe/London', repeat: 'weekly' }), /does not exist/);
});

// ------------------------------------------------------------ user regular expressions

test('a pattern that backtracks catastrophically is stopped and refused', async () => {
  const started = Date.now();
  await assert.rejects(call('json-schema-validator', { schema: '{"type":"string","pattern":"^(a+)+$"}', input: JSON.stringify(`${'a'.repeat(40)}!`) }), /still running after 3 seconds/);
  assert.ok(Date.now() - started < 15_000);
  assert.match(await text('regex-tester', { input: 'abc 123', pattern: '\\d+' }), /^1 match/);
});

// ------------------------------------------------------------ data formats

test('XML: deep nesting is refused, Unicode and prefixed names round-trip, control characters are refused', async () => {
  await assert.rejects(call('xml-to-json', { input: '<a>'.repeat(20_000) }), /nested more than 1,000 levels/);
  const xml = '<r xmlns:dc="http://purl.org/dc/elements/1.1/" xml:lang="en"><dc:title>T</dc:title><Straße>1</Straße></r>';
  const json = await text('xml-to-json', { input: xml });
  assert.match(await text('json-to-xml', { input: json }), /<r xmlns:dc="http:\/\/purl.org\/dc\/elements\/1.1\/" xml:lang="en">/);
  await assert.rejects(call('json-to-xml', { input: '{"a":"\\u0001x"}' }), /U\+0001/);
  assert.match(await text('csv-to-xml', { input: 'Größe,名前\n1,2\n' }), /<Größe>1<\/Größe>\s*<名前>2<\/名前>/);
  assert.match(await text('xml-to-csv', { input: '<feed><link/><link/><link/><entry><title>T1</title></entry><entry><title>T2</title></entry></feed>' }), /^title\nT1\nT2$/);
});

test('jsonl-to-json ignores a byte order mark', async () => {
  assert.equal(((await call('jsonl-to-json', { input: '﻿{"a":1}\n{"a":2}' })).data as { lines: number }).lines, 2);
});

// ------------------------------------------------------------ geography

test('geo tools: SRID, nesting, geohash, UTM labels, bbox, decimal commas, track checks', async () => {
  // The reprojection is reported in the note, keeping the GeoJSON clean (by-hand review, 2026-12-14).
  const mercator = await call('wkt-to-geojson', { input: 'SRID=3857;POINT (-13627361 4544761)' });
  assert.match(mercator.text, /-122\.4166667,\s+37\.7542037/);
  assert.match(mercator.note ?? '', /EPSG:3857/);
  await assert.rejects(call('wkt-to-geojson', { input: 'SRID=27700;POINT (1 2)' }), /SRID=27700/);
  await assert.rejects(call('wkt-to-geojson', { input: 'GEOMETRYCOLLECTION ('.repeat(10_000) }), /nested more than 100/);
  assert.match(await text('geohash-converter', { input: '0000' }), /-89\.9121/);
  assert.equal(((await call('coordinate-converter', { input: 'UTM 30U 699316 5710164' })).data as Record<string, unknown>).read, 'UTM');
  assert.equal(((await call('coordinate-converter', { input: '31U 448252 5411954' })).data as Record<string, unknown>).utm, '31U 448252 5411954');
  assert.match(await text('coordinate-converter', { input: 'u09tunquc' }), /48\.858/);
  assert.match(await text('geojson-validator', { input: '{"type":"Point","coordinates":[1,2],"bbox":[5,5,1,1]}' }), /south edge/);
  assert.equal(((await call('csv-to-geojson', { input: 'id;Latitude;Longitude\n1;51,5007;-0,1246\n', delimiter: ';' })).data as Record<string, unknown>).features, 1);
  const gpx = (points: string) => ({ input: { name: 't.gpx', type: 'application/gpx+xml', bytes: new TextEncoder().encode(`<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>${points}</trkseg></trk></gpx>`) } });
  await assert.rejects(call('gpx-track-stats', gpx('<trkpt lat="95" lon="1"/><trkpt lat="2" lon="2"/>')), /off the globe/);
  const stop = '<trkpt lat="45.0" lon="7.0"><time>2024-03-10T09:00:00Z</time></trkpt><trkpt lat="45.001" lon="7.0"><time>2024-03-10T09:01:00Z</time></trkpt><trkpt lat="45.001" lon="7.0"><time>2024-03-10T09:11:00Z</time></trkpt>';
  assert.match(await text('gpx-track-stats', gpx(stop)), /Moving time: 1 min 00 s/);
});

// ------------------------------------------------------------ contacts and social text

test('vanity phone numbers, couples, hashtags, WhatsApp, long emoji posts', async () => {
  assert.equal(await text('phone-number-formatter', { input: '+1 (800) FLOWERS', output: 'e164' }), '+18003569377');
  assert.equal(((await call('name-splitter', { input: 'Mr. & Mrs. John Smith' })).data as { names: { title: string; first: string }[] }).names[0]!.title, 'Mr. & Mrs.');
  assert.equal(await text('hashtag-formatter', { input: "don't stop" }), '#DontStop');
  assert.equal(await text('whatsapp-text-formatter', { input: '***both***' }), '*_both_*');
  await assert.rejects(call('whatsapp-link', { phone: '07700 900123' }), /national number/);
  const started = Date.now();
  assert.match(await text('social-character-counter', { input: 'a😀'.repeat(200_000), method: 'graphemes' }), /^400000 \//);
  // X's count weighs each emoji 2.
  assert.match(await text('social-character-counter', { input: 'a😀'.repeat(200_000) }), /^600000 \//);
  assert.ok(Date.now() - started < 10_000);
});

// ------------------------------------------------------------ subtitles

test('srt-to-text removes a scrolling repeat only at a word boundary', async () => {
  const srt = (a: string, b: string) => `1\n00:00:01,000 --> 00:00:02,000\n${a}\n\n2\n00:00:02,000 --> 00:00:03,000\n${b}\n`;
  assert.equal(await text('srt-to-text', { input: srt('No', 'Nobody knows.') }), 'No Nobody knows.');
  assert.equal(await text('srt-to-text', { input: srt('Hello there', 'Hello there my friend') }), 'Hello there my friend');
});

test('subtitles: backslashes survive ASS, empty rows do not end an SRT cue, a huge shift is refused', async () => {
  const srt = '1\n00:00:01,000 --> 00:00:02,000\nSaved in C:\\Users\\Nina\\notes\n';
  const ass = await text('subtitle-converter', { input: srt, to: 'ass' });
  assert.match(await text('subtitle-converter', { input: ass, to: 'srt' }), /C:\\Users\\Nina\\notes/);
  const rows = '[Script Info]\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,One\\N\\NTwo\n';
  assert.match(await text('subtitle-converter', { input: rows, to: 'srt' }), /One\nTwo\n/);
  await assert.rejects(call('subtitle-shift', { input: srt, shift: '9'.repeat(400) }), /at most 100 hours/);
});

test('midi: a note switched on and off at the same tick has no length', () => {
  // C4 on and off at tick 0, then C5 a while later (test/probe/cases/midi-to-wav.json, e-zero-length).
  const song = readMidi(Buffer.from('TVRoZAAAAAYAAAABAGBNVHJrAAAAHwD/UQMHoSAAwBAAkDxkAIA8AIFAkEhkYIBIAAD/LwA=', 'base64'));
  assert.equal(song.notes.length, 2);
  assert.equal(song.notes[0]!.end, song.notes[0]!.start);
});

// ------------------------------------------------------------ graphemes

test('text tools work on whole graphemes: accents, flags, emoji sequences and CRLF stay whole', async () => {
  assert.equal(await text('upside-down-text', { input: 'hi 🇺🇸' }), '🇺🇸 ᴉɥ');
  assert.equal(await text('upside-down-text', { input: 'cafe\u0301' }), 'ǝ\u0301ɟɐɔ');
  assert.equal(await text('upside-down-text', { input: 'ab\r\ncd' }), 'pɔ\r\nqɐ');
  assert.equal(await text('strikethrough-text', { input: '👍🏽' }), '👍🏽\u0336');
  assert.equal(await text('wrap-text', { input: 'cafe\u0301 cafe\u0301', width: 9 }), 'cafe\u0301 cafe\u0301');
  assert.deepEqual((await call('split-text', { input: 'ab👨‍👩‍👧', size: 4 })).data, { chunks: ['ab👨‍👩‍👧'], count: 1 });
  assert.match(await text('glitch-text', { input: '👨‍👩‍👧', seed: 'k', intensity: 20 }), /^👨‍👩‍👧/);
  assert.equal(await text('glitch-text-remover', { input: 'press 1️⃣ a\u0301\u0316' }), 'press 1️⃣ a');
  assert.deepEqual(Object.keys(getTool('glitch-text-remover')!.params), ['input']);
  assert.equal(await text('pig-latin', { input: 'café' }), 'afécay');
});

// ------------------------------------------------------------ line breaks and lookups

test('find-replace anchors treat CRLF as one line break', async () => {
  assert.equal(await text('find-replace', { input: 'x\ny\r\nz', find: '^', replace: '> ', regex: true }), '> x\n> y\r\n> z');
  assert.equal(await text('find-replace', { input: 'a\r\nb', find: '$', replace: ';', regex: true }), 'a;\r\nb;');
  assert.equal(await text('find-replace', { input: 'a$b^c', find: '[$^]', replace: '_', regex: true }), 'a_b_c');
});

test('text-diff reads an empty text as no lines and a lone CR as a line break', async () => {
  assert.deepEqual((await call('text-diff', { before: '', after: 'a' })).data, { added: 1, removed: 0, identical: false });
  assert.deepEqual((await call('text-diff', { before: 'a\rb', after: 'a\rc' })).data, { added: 1, removed: 1, identical: false });
  assert.match(await text('text-diff', { before: 'a\nb', after: 'a\r\nb' }), /only the line endings differ/);
});

test('emoji-search reads hyphens, word-cloud named colours, braille accents', async () => {
  assert.match(await text('emoji-search', { query: 'thumbs-up' }), /👍/);
  assert.match(await text('word-cloud', { input: 'alpha beta', palette: 'custom', colors: 'crimson, #08f' }), /fill="#dc143c"/);
  assert.equal(await text('braille-translator', { input: 'café' }), '⠉⠁⠋⠘⠌⠑');
  assert.equal(await text('braille-translator', { input: '⠉⠁⠋⠘⠌⠑' }), 'café');
  assert.deepEqual(((await call('braille-translator', { input: 'ạ' })).data as { unsupported: string[] }).unsupported, ['ạ']);
});

// ------------------------------------------------------------ numbers

test('the geodesic converges for nearly antipodal points and agrees with GeographicLib', async () => {
  const metres = async (from: string, to: string) => ((await call('distance-between-coordinates', { from, to })).data as { metres: number }).metres;
  assert.equal(await metres('0, 0', '0.5, 179.7'), 19944127.421);
  assert.equal(await metres('48.8584, 2.2945', '40.6892, -74.0445'), 5853103.677);
  assert.equal(await metres('90, 0', '-90, 0'), 20003931.459);
});

test('F tail probabilities with both degrees of freedom large (ln B for large arguments)', async () => {
  // scipy.stats.f.sf(2, 20, 40) = 0.03071417286992073
  assert.match(await text('p-value-calculator', { statistic: 2, distribution: 'f', df: 20, df2: 40, tail: 'right' }), /^p: 0\.0307141728699\n/);
  // scipy.stats.f.sf(1.2, 30, 60) = 0.2696309817870459
  assert.match(await text('p-value-calculator', { statistic: 1.2, distribution: 'f', df: 30, df2: 60, tail: 'right' }), /^p: 0\.269630981787\n/);
  // 10,000 groups: F = 0.800080008001 on 9999 and 20000 df; scipy.stats.f.sf gives 1.0.
  assert.match(await text('anova-calculator', { groups: '1 2 3\n2 3 5\n'.repeat(5000) }), /^F: 0\.800080008001\np: 1\n/);
});

test('config readers: __proto__ and constructor are ordinary keys, and nothing reaches Object.prototype', async () => {
  const ini = await runTool(getTool('ini-to-json')!, { input: '[__proto__]\npolluted = 1\n[constructor]\nx = 2' });
  const props = await runTool(getTool('properties-to-yaml')!, { input: '__proto__.polluted=1\nconstructor.prototype.x=1' });
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.match(ini.text, /"__proto__"/);
  assert.match(ini.text, /"constructor"/);
  assert.match(props.text, /__proto__/);
  await assert.rejects(runTool(getTool('json-unflatten')!, { input: '{"a[4294967295]":1}' }), /leaves a gap/);
});

test('number parameters given as text accept plain decimals only (no 0x, 0b, 0o or Infinity)', async () => {
  const { parseDecimal } = await import('../src/registry.ts');
  assert.equal(parseDecimal(' 12 '), 12);
  assert.equal(parseDecimal('-0.5'), -0.5);
  assert.equal(parseDecimal('.5'), 0.5);
  assert.equal(parseDecimal('1e-6'), 1e-6);
  for (const bad of ['0x10', '0b1', '0o7', 'Infinity', '', '1,000', '12px', '1e400']) assert.equal(parseDecimal(bad), undefined, bad);
});

test('sequence-calculator: geometric terms past the digit limit come from logarithms, with only true digits', async () => {
  const r = await runTool(getTool('sequence-calculator')!, { first: '2', step: '3', type: 'geometric', n: 100000 });
  // Exact: 2 × 3^99999 = 8.899809428202... × 10^47711; 3^100000 - 1 = 1.334971414230... × 10^47712.
  assert.match(r.text, /term 100000: ≈ 8\.89980943 × 10\^47711/);
  assert.match(r.text, /sum of the first 100000 terms: ≈ 1\.33497141 × 10\^47712/);
  const small = await runTool(getTool('sequence-calculator')!, { first: '-2', step: '-1/3', type: 'geometric', n: 100000 });
  assert.match(small.text, /sum of the first 100000 terms: -3\/2/);
});

test('CLI files: same-named inputs keep their paths, and very long output names are shortened', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, readdirSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { loadFileArgs, saveOutputs } = await import('../src/node/files.ts');
  const dir = mkdtempSync(join(tmpdir(), 'gk-files-'));
  mkdirSync(join(dir, 'x'));
  writeFileSync(join(dir, 'a.txt'), 'same');
  writeFileSync(join(dir, 'x', 'a.txt'), 'same');
  const tool = getTool('duplicate-files')!;
  const key = Object.entries(tool.params).find(([, p]) => p.type === 'file')![0];
  const before = process.cwd();
  process.chdir(dir);
  try {
    // Relative paths as typed tell the two apart, as zip does.
    const args = await loadFileArgs(tool, { [key]: ['a.txt', 'x/a.txt'] });
    assert.deepEqual((args[key] as { name: string }[]).map((f) => f.name), ['a.txt', 'x/a.txt']);
  } finally {
    process.chdir(before);
  }
  // Absolute paths keep the bare name, so no machine folders reach archives or reports.
  const absolute = await loadFileArgs(tool, { [key]: [join(dir, 'a.txt'), join(dir, 'x', 'a.txt')] });
  assert.deepEqual((absolute[key] as { name: string }[]).map((f) => f.name), ['a.txt', 'a.txt']);
  const out = join(dir, 'out');
  const long = `${'é'.repeat(300)}.pdf`;
  const saved = await saveOutputs([{ name: long, type: 'application/pdf', bytes: new Uint8Array([1]) }, { name: long, type: 'application/pdf', bytes: new Uint8Array([2]) }], out);
  assert.equal(saved.length, 2);
  for (const name of readdirSync(out)) { assert.ok(Buffer.byteLength(name) <= 255, name); assert.ok(name.endsWith('.pdf')); }
});
