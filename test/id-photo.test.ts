// The passport photo tool (id-photo): one photo at a print size, with its DPI written in the file.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../src/examples/index.ts';
import { fixtures } from '../src/examples/fixtures.ts';
import { jpegSegments } from '../src/engines/images/formats.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { runTool } from '../src/registry.ts';
import { getTool } from '../src/tools.ts';

/** The density a JPEG's JFIF header records: units (1 is dots per inch) and the two densities. */
function jfifDensity(bytes: Uint8Array): { units: number; x: number; y: number } {
  const app0 = jpegSegments(bytes).segments[0]!;
  assert.equal(app0.marker, 0xe0);
  assert.equal(String.fromCharCode(...bytes.subarray(app0.start + 4, app0.start + 9)), 'JFIF\0');
  const at = app0.start + 11;
  return { units: bytes[at]!, x: (bytes[at + 1]! << 8) | bytes[at + 2]!, y: (bytes[at + 3]! << 8) | bytes[at + 4]! };
}

test('a Schengen visa photo is one 35 x 45 mm JPEG that records the DPI it was made at, and says what it did not check', async () => {
  const platform = await nodePlatform();
  const input = await fixtures.portrait!(platform);
  for (const dpi of [300, 600]) {
    const result = await runTool(getTool('id-photo')!, { input, size: 'passport', dpi }, platform);
    assert.equal(result.files?.length, 1);
    assert.deepEqual(jfifDensity(result.files![0]!.bytes), { units: 1, x: dpi, y: dpi });
    // Its pixels at that DPI are the size: 35 and 45 mm.
    const data = result.data as { width: number; height: number };
    assert.ok(Math.abs((data.width / dpi) * 25.4 - 35) < 0.1 && Math.abs((data.height / dpi) * 25.4 - 45) < 0.1, `${dpi}: ${data.width} x ${data.height}`);
    assert.match(result.text, /Proportions: 7:9, width to height/);
    assert.match(result.text, /Not checked: where the face is and how large, the background/);
  }
});

test('a photo that already has the shape is not cut, and a wide one keeps the side asked for', async () => {
  const platform = await nodePlatform();
  const input = await fixtures.portrait!(platform);
  const square = await runTool(getTool('id-photo')!, { input, size: '2x2in' }, platform);
  assert.match(square.text, /Nothing was cut from the 160 x 160 photo/);
  const right = await runTool(getTool('id-photo')!, { input, size: 'passport', position: 'bottom' }, platform);
  assert.deepEqual((right.data as { crop: object }).crop, { x: 36, y: 0, width: 124, height: 160 });
  assert.match(right.text, /36 pixels from the left and 0 from the right, keeping its right/);
});
