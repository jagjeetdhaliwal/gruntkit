// Regression tests for the by-hand review of the design tools (test/manual/batches/tools-design-01.json):
// the previews and notes shown on the page, which the probe cases cannot check.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool } from '../src/index.ts';
import { nodePlatform } from '../src/node/platform.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => {
  const tool = getTool(id);
  assert.ok(tool, `tool ${id} is registered`);
  return runTool(tool, args, await nodePlatform());
};

/** Tags open and close in order, and nothing outside the picture is referred to. */
function checkSvg(svg: string, id: string): void {
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="\d+" height="\d+" viewBox="0 0 \d+ \d+"><title>[^<]+<\/title>/, `${id}: sized picture with a title`);
  assert.doesNotMatch(svg, /<script|on[a-z]+=|href=|url\((?!(&quot;|["'])?(#|%23|data:))/i, `${id}: nothing runs or loads`);
  const open: string[] = [];
  for (const [, close, name, selfClosing] of svg.matchAll(/<(\/?)([a-zA-Z][\w:-]*)(?:\s[^<>]*?)?(\/?)>/g)) {
    if (close) assert.equal(open.pop(), name, `${id}: </${name}> closes the open element`);
    else if (!selfClosing) open.push(name!);
  }
  assert.deepEqual(open, [], `${id}: every element is closed`);
  assert.doesNotMatch(svg.replace(/<[^<>]*>/g, ''), /[<>]|&(?!(amp|lt|gt|quot|#\d+);)/, `${id}: text is escaped`);
}

const VISUAL: Array<[string, Record<string, unknown>]> = [
  ['color-convert', { input: '#ff990080' }],
  ['palette-generator', { input: '#1db954', scheme: 'monochromatic', count: 20 }],
  ['contrast-checker', { input: '#777777' }],
  ['contrast-checker', { input: '#777777', method: 'apca' }],
  ['gradient-generator', { input: 'oklch(70% 0.2 120), rgb(0 0 0 / 50%)', type: 'conic' }],
  ['css-shadow', {}],
  ['border-radius', { radius: 50, unit: '%' }],
  ['text-shadow-generator', {}],
  ['glassmorphism-generator', {}],
  ['neumorphism-generator', { shape: 'concave' }],
  ['neo-brutalism-generator', { background: 'Light Blue' }],
  ['css-button-generator', { selector: 'button[type="submit"], a.btn' }],
  ['css-blob-generator', { seed: 'x' }],
  ['css-noise-generator', { size: 64, opacity: 0.1 }],
  ['pattern-generator', { pattern: 'stripes' }],
  ['mesh-gradient-generator', { input: 'red, #00f, oklch(80% 0.1 200)' }],
];

test('the visual design tools draw a preview and keep their text', async () => {
  for (const [id, args] of VISUAL) {
    const result = await call(id, args);
    const svg = (result.data as { svg?: unknown }).svg;
    assert.equal(typeof svg, 'string', `${id} has data.svg`);
    checkSvg(svg as string, id);
    assert.ok(!result.text.includes('<svg'), `${id}: the text is still the CSS or values, not the picture`);
  }
});

test('previews apply the generated CSS', async () => {
  const gradient = await call('gradient-generator', { input: '#ff0080, #7928ca' });
  assert.ok((gradient.data as { svg: string }).svg.includes('background: linear-gradient(90deg, #ff0080, #7928ca)'));
  const button = await call('css-button-generator', { background: '#000' });
  const svg = (button.data as { svg: string }).svg;
  assert.ok(svg.includes('background: #000000') && svg.includes('background: #1a1a1a'), 'normal and hover backgrounds are both drawn');
  const contrast = await call('contrast-checker', { input: '#1db954', background: '#191414' });
  assert.match((contrast.data as { svg: string }).svg, /<title>#1db954 text on #191414: 7\.05:1<\/title>/);
});

test('css-noise keeps the tile in data and previews it over mid grey', async () => {
  const result = await call('css-noise-generator', { size: 64, opacity: 0.1 });
  const data = result.data as { tile: string; svg: string };
  assert.match(data.tile, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="64" height="64"/);
  assert.ok(data.svg.includes('background-color: #808080'));
  await assert.rejects(call('css-noise-generator', { size: 0 }), /size must be a whole number from 1 to 10000/);
});

test('notes: bytes saved, clipped colours, greys and lost neumorphism shadows', async () => {
  const svg = await call('svg-optimizer', { input: '<?xml version="1.0"?>\n<!-- c -->\n<svg xmlns="http://www.w3.org/2000/svg">\n  <rect width="1" height="1"/>\n</svg>\n' });
  const data = svg.data as { originalBytes: number; optimizedBytes: number; savedBytes: number; savedPercent: number };
  assert.equal(svg.note, `Saved ${data.savedBytes} bytes (${data.savedPercent}%): ${data.originalBytes} bytes down to ${data.optimizedBytes} bytes.`);
  const same = await call('svg-optimizer', { input: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
  assert.match(same.note ?? '', /^Nothing to remove/);

  assert.match((await call('color-convert', { input: 'color(display-p3 1 0 0)' })).note ?? '', /outside the sRGB range.*clipped to the nearest sRGB colour, #ff0000/);
  assert.equal((await call('color-convert', { input: '#ff0000' })).note, undefined);

  assert.match((await call('palette-generator', { input: '#808080', scheme: 'triadic' })).note ?? '', /grey has no hue/);
  assert.equal((await call('palette-generator', { input: '#808080', scheme: 'tints' })).note, undefined);

  assert.match((await call('neumorphism-generator', { color: '#ffffff' })).note ?? '', /only the dark one shows/);
  assert.match((await call('neumorphism-generator', { color: '#000000' })).note ?? '', /only the light one shows/);
  assert.equal((await call('neumorphism-generator', { color: '#e0e0e0' })).note, undefined);
});

test('one colour check across the CSS generators', async () => {
  // Named colours are accepted everywhere, and written in their CSS spelling where the text keeps the colour.
  assert.equal((await call('pattern-generator', { foreground: 'Navy', background: 'light blue' })).text.split('\n')[0], 'background-color: lightblue;');
  assert.match((await call('css-button-generator', { color: 'white', background: 'tomato' })).text, /background: #ff6347;\n {2}color: white;/);
  assert.match((await call('mesh-gradient-generator', { input: 'navy, white' })).text, /^background-color: #000080;/);
  // Invalid colours are refused everywhere.
  for (const [id, args] of [
    ['gradient-generator', { input: 'banana, 12345' }],
    ['pattern-generator', { foreground: 'banana' }],
    ['neo-brutalism-generator', { borderColor: 'banana' }],
    ['mesh-gradient-generator', { input: 'banana, #fff' }],
    ['css-button-generator', { color: 'banana' }],
    ['css-button-generator', { background: 'rgb(1 2 3 4)' }],
  ] as const) await assert.rejects(call(id, args), /Cannot read|without a slash/, `${id} ${JSON.stringify(args)}`);
});

test('colour syntax: modern spaces, hue units and the slash before alpha', async () => {
  const hex = async (input: string) => (await call('color-convert', { input })).data as { hex: string };
  assert.equal((await hex('hsl(0.5turn 100% 50%)')).hex, '#00ffff');
  assert.equal((await hex('hsl(3.14159265rad 100% 50%)')).hex, '#00ffff');
  assert.equal((await hex('hsl(200grad 100% 50%)')).hex, '#00ffff');
  assert.equal((await hex('lch(54.29 106.84 40.85)')).hex, '#ff0000');
  assert.equal((await hex('oklab(0.628 0.2249 0.1258)')).hex, '#ff0000');
  assert.equal((await hex('color(srgb 1 0.5 0 / 50%)')).hex, '#ff800080');
  assert.equal((await hex('color(xyz-d65 0.95046 1 1.08906)')).hex, '#ffffff');
  // What the tool writes, it can read back (HSL and HWB are rounded to whole percent, so only nearly).
  const out = (await call('color-convert', { input: '#1db954' })).text;
  for (const line of out.split('\n').filter((l) => /^(hex|rgb|hsl|hwb|oklch):/.test(l))) {
    const back = (await hex(line.slice(line.indexOf(':') + 2))).hex;
    if (/^(hex|rgb|oklch)/.test(line)) assert.equal(back, '#1db954', line);
    else assert.ok([1, 3, 5].every((i) => Math.abs(parseInt(back.slice(i, i + 2), 16) - parseInt('#1db954'.slice(i, i + 2), 16)) <= 3), line);
  }
  await assert.rejects(call('color-convert', { input: 'rgb(10 20 30 40)' }), /fourth value without a slash/);
  await assert.rejects(call('color-convert', { input: 'rgb(10, 20, 30 / 0.5)' }), /mixes commas/);
});
