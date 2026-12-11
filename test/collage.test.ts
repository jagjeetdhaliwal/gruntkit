// Pixel checks for the square, collage and colour-picker tools: the worked examples
// check sizes and positions, these check what lands in the pixels.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool, type FileData, type Surface } from '../src/index.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { pickColor } from '../src/engines/compose/pick.ts';

const platform = await nodePlatform();
const graphics = platform.graphics!;

async function flat(name: string, width: number, height: number, fill: string): Promise<FileData> {
  const surface = graphics.create(width, height);
  surface.context.fillStyle = fill;
  surface.context.fillRect(0, 0, width, height);
  return { name, type: 'image/png', bytes: await graphics.encode(surface, 'png') };
}
const output = async (id: string, args: Record<string, unknown>): Promise<Surface> => {
  const result = await runTool(getTool(id)!, args, platform);
  assert.equal(result.files?.length, 1);
  return graphics.decode(result.files![0]!.bytes);
};
const pixel = (surface: Surface, x: number, y: number) => [...surface.context.getImageData(x, y, 1, 1).data];

test('square-image-no-crop keeps every pixel of the picture and fills only the sides', async () => {
  const red = await flat('wide.png', 60, 20, '#ff0000');
  const clear = await output('square-image-no-crop', { input: red, background: 'transparent' });
  assert.deepEqual([clear.width, clear.height], [60, 60]);
  assert.deepEqual(pixel(clear, 30, 5), [0, 0, 0, 0], 'above the picture is transparent');
  assert.deepEqual(pixel(clear, 0, 20), [255, 0, 0, 255], 'top-left of the picture');
  assert.deepEqual(pixel(clear, 59, 39), [255, 0, 0, 255], 'bottom-right of the picture');
  assert.deepEqual(pixel(clear, 30, 40), [0, 0, 0, 0], 'below the picture is transparent');

  const green = await output('square-image-no-crop', { input: red, background: 'color', color: '#00ff00' });
  assert.deepEqual(pixel(green, 30, 0), [0, 255, 0, 255]);
  assert.deepEqual(pixel(green, 30, 30), [255, 0, 0, 255]);

  // A blurred copy of a one-colour picture is that colour everywhere.
  const blurred = await output('square-image-no-crop', { input: red });
  assert.deepEqual(pixel(blurred, 30, 2), [255, 0, 0, 255]);
});

test('image-collage-maker puts each photo in its own cell, in order, with the background between', async () => {
  const photos = await Promise.all([['a.png', '#ff0000'], ['b.png', '#00ff00'], ['c.png', '#0000ff'], ['d.png', '#ffff00']].map(([name, fill]) => flat(name!, 30, 30, fill!)));
  const sheet = await output('image-collage-maker', { inputs: photos, width: 100, gap: 10, border: 10, background: '#000000', format: 'png' });
  // 80 px inside the border, a 10 px gap: cells of 35 at 10 and 55.
  assert.deepEqual(pixel(sheet, 27, 27), [255, 0, 0, 255]);
  assert.deepEqual(pixel(sheet, 72, 27), [0, 255, 0, 255]);
  assert.deepEqual(pixel(sheet, 27, 72), [0, 0, 255, 255]);
  assert.deepEqual(pixel(sheet, 72, 72), [255, 255, 0, 255]);
  assert.deepEqual(pixel(sheet, 50, 50), [0, 0, 0, 255], 'the gap');
  assert.deepEqual(pixel(sheet, 5, 5), [0, 0, 0, 255], 'the border');
});

test('pickColor weights colour by alpha, so transparent pixels do not darken the mean', () => {
  // One opaque white pixel beside a transparent black one.
  const data = new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 0]);
  const picked = pickColor(data, 2, 1, 0, 0, 1);
  assert.equal(picked.hex, '#ffffff');
  assert.equal(picked.alpha, 128);
  assert.equal(picked.pixels, 2);
  assert.equal(pickColor(new Uint8ClampedArray([9, 9, 9, 0]), 1, 1, 0, 0).hex, '#000000', 'fully transparent reads as black, alpha 0');
});
