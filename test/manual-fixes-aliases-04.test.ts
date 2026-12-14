// Regression tests for the by-hand review of the alias pages (test/manual/batches/aliases-04.json):
// what the probe cases cannot check, such as the sharpness of an icon drawn from an SVG.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kb } from '../src/engines/compose/util.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { runTool } from '../src/registry.ts';
import { resolveTool } from '../src/tools.ts';

const call = async (id: string, args: Record<string, unknown>) => {
  const found = resolveTool(id);
  assert.ok(found, `${id} resolves`);
  return runTool(found.tool, { ...found.preset, ...args }, await nodePlatform());
};
const svgFile = (svg: string) => ({ name: 'logo.svg', type: 'image/svg+xml', bytes: new TextEncoder().encode(svg) });

test('icon sizes are in decimal kB, as the download sizes are', () => {
  assert.equal(kb(999), '999 B');
  assert.equal(kb(3462), '3.5 kB');
  assert.equal(kb(23_775), '23.8 kB');
});

test('svg-to-ico draws a viewBox-only SVG at the icon size, so the 256 px icon has a sharp edge', async () => {
  const input = svgFile('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="45" fill="#e11d48"/></svg>');
  const result = await call('svg-to-ico', { input, sizes: '16,256' });
  assert.doesNotMatch(result.text, /soft/);
  const bytes = result.files![0]!.bytes;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The second directory entry is the 256 px image (written as width 0).
  assert.equal(bytes[6 + 16], 0);
  const [size, offset] = [view.getUint32(6 + 16 + 8, true), view.getUint32(6 + 16 + 12, true)];
  const graphics = (await nodePlatform()).graphics!;
  const image = await graphics.decode(bytes.subarray(offset, offset + size));
  assert.deepEqual([image.width, image.height], [256, 256]);
  const row = image.context.getImageData(0, 128, 256, 1).data;
  // Across the circle's left edge (at x = 12.8) at most two pixels are part-transparent; enlarged from 150 px it took four.
  const partial = Array.from({ length: 40 }, (_, x) => row[x * 4 + 3]!).filter((alpha) => alpha > 0 && alpha < 255);
  assert.ok(partial.length <= 2, `edge alphas ${partial.join(', ')}`);
});

test('energy-converter reads Calories with a capital C as the food Calorie (kcal)', async () => {
  const food = await call('energy-converter', { value: 250, from: 'Calories', to: 'kJ' });
  assert.equal((food.data as { result: string }).result, '1046');
  assert.match(food.text, /food Calorie, the kilocalorie/);
  const small = await call('energy-converter', { value: 250, from: 'calories', to: 'kJ' });
  assert.equal((small.data as { result: string }).result, '1.046');
  assert.equal((await call('energy-converter', { value: 1, from: 'Cal', to: 'cal' }) as { data: { result: string } }).data.result, '1000');
});
