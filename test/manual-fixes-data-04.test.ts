// Regression tests for the by-hand review of the data and map tools (test/manual/batches/tools-data-04.json):
// the notes shown on the page and the elevation chart, which the probe cases cannot check.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool } from '../src/index.ts';
import { nodePlatform } from '../src/node/platform.ts';
import '../src/examples/index.ts';
import { fixtures } from '../src/examples/fixtures.ts';
import type { FileData } from '../src/registry.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => {
  const tool = getTool(id);
  assert.ok(tool, `tool ${id} is registered`);
  return runTool(tool, args, await nodePlatform());
};
const file = (name: string, text: string): FileData => ({ name, type: 'application/octet-stream', bytes: new TextEncoder().encode(text) });

test('csv-to-geojson shows skipped rows in the note', async () => {
  const result = await call('csv-to-geojson', { input: 'name,lat,lon\nA,1,2\nNowhere,,\n' });
  assert.equal(result.note, '1 row skipped; the first, row 3: no latitude or longitude');
  assert.doesNotMatch(result.text, /skipped/);
});

test('wkt-to-geojson reports a reprojection in the note, not inside the GeoJSON', async () => {
  const result = await call('wkt-to-geojson', { input: 'SRID=3857;POINT (-13627361 4544761)' });
  assert.match(result.note ?? '', /^Reprojected from Web Mercator/);
  assert.doesNotMatch(result.text, /reprojected/i);
  JSON.parse(result.text);
});

test('fit-to-gpx says a cut-short file is incomplete, in the note and the GPX', async () => {
  const fit = await fixtures['geo-fit']!(await nodePlatform()) as FileData;
  const cut = { ...fit, name: 'cut.fit', bytes: fit.bytes.slice(0, Math.floor(fit.bytes.length * 0.8)) };
  const result = await call('fit-to-gpx', { input: cut });
  assert.match(result.note ?? '', /^cut\.fit is cut short: \d+ track points? (was|were) read/);
  assert.match(result.text, /^<\?xml[^>]*\?>\n<!-- Warning: cut\.fit is cut short/);
  const whole = await call('fit-to-gpx', { input: fit });
  assert.equal(whole.note, undefined);
});

test('gpx-to-kml notes points left out for bad coordinates', async () => {
  const gpx = '<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><wpt lat="abc" lon="1"/><wpt lat="1" lon="2"><name>ok</name></wpt></gpx>';
  const result = await call('gpx-to-kml', { input: file('w.gpx', gpx) });
  assert.equal(result.note, '1 point was left out for a missing or unreadable latitude or longitude.');
});

test('xml-to-json flags mixed content in the note', async () => {
  const result = await call('xml-to-json', { input: '<p>Mixed <b>bold</b> text</p>' });
  assert.match(result.note ?? '', /^1 element \(<p>\) mixes text with child elements/);
  assert.equal((await call('xml-to-json', { input: '<p><b>bold</b></p>' })).note, undefined);
});

test('csv-to-xml lists renamed headers in the note', async () => {
  const result = await call('csv-to-xml', { input: 'a,a,\n1,2,3\n' });
  assert.equal(result.note, 'Renamed 2 columns to make XML names: column 2 "a" → a_2; column 3 (no header) → column_3.');
});

test('json-to-jsonl says which array of an object it wrote', async () => {
  const result = await call('json-to-jsonl', { input: '{"data":[1,2],"meta":{}}' });
  assert.equal(result.text, '1\n2');
  assert.equal(result.note, 'Wrote the items of "data", the object\'s one array.');
});

test('the elevation profile is readable when shrunk, starts at 0 and has distinct ticks', async () => {
  // A planned route first, then the recorded track: the profile is the track's, from 0 km.
  const points = Array.from({ length: 50 }, (_, i) => `<trkpt lat="${(51.5 + i * 0.001).toFixed(3)}" lon="0"><ele>${10 + i}</ele></trkpt>`).join('');
  const gpx = `<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><rte><rtept lat="0" lon="0"/><rtept lat="0" lon="1"/></rte><trk><trkseg>${points}</trkseg></trk></gpx>`;
  const result = await call('gpx-track-stats', { input: file('r.gpx', gpx) });
  const svg = (result.data as { svg: string }).svg;
  assert.match(svg, /viewBox="0 0 640 300"[^>]*font-size="15"/);
  assert.match(svg, /<rect width="640" height="300" fill="#ffffff"\/>/);
  const xLabels = [...svg.matchAll(/<text x="[\d.]+" y="270\.0" text-anchor="middle"[^>]*>([^<]+)<\/text>/g)].map((m) => m[1]);
  assert.equal(xLabels[0], '0');
  assert.equal(new Set(xLabels).size, xLabels.length, `distinct ticks: ${xLabels.join(', ')}`);
  assert.ok(xLabels.length >= 3);
});
