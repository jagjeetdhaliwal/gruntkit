// Regression tests for the by-hand review of the design tools (test/manual/batches/tools-design-02.json):
// the previews, notes and fonts the probe cases cannot check.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PDFDict, PDFDocument, PDFName } from 'pdf-lib';
import { getTool, runTool } from '../src/index.ts';
import { fixtures } from '../src/examples/fixtures.ts';
import '../src/examples/index.ts';
import { nodePlatform } from '../src/node/platform.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => {
  const tool = getTool(id);
  assert.ok(tool, `tool ${id} is registered`);
  return runTool(tool, args, await nodePlatform());
};
const svgOf = (result: { data?: unknown }) => (result.data as { svg: string }).svg;
const file = (name: string, text: string) => ({ name, type: 'image/svg+xml', bytes: new TextEncoder().encode(text) });

/** Sized, titled, nothing that runs or loads, every element closed, text escaped. */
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

test('colour results with no colour shown now draw one', async () => {
  const cases: Array<[string, Record<string, unknown>]> = [
    ['css-color-names', {}],
    ['css-color-names', { search: 'slate' }],
    ['color-name-finder', { input: '#1da1f2' }],
    ['color-mixer', { input: 'rgb(255 0 0 / 50%)', with: 'blue', steps: 5 }],
    ['accessible-palette', { input: '#1DA1F2, #FF9900, #14171A, #F5F8FA' }],
    ['svg-shape-divider', {}],
  ];
  for (const [id, args] of cases) checkSvg(svgOf(await call(id, args)), id);
  const names = svgOf(await call('css-color-names', {}));
  assert.equal(names.match(/<rect x=/g)?.length, 148, 'a swatch per named colour');
  assert.ok(names.includes('>lightgoldenrodyellow</text>'));
  const pairs = svgOf(await call('accessible-palette', { input: '#14171a, #ff9900', level: 'aa-large', blackWhite: false }));
  assert.ok(pairs.includes('fill="#14171a" stroke') && pairs.includes('fill="#ff9900">Aa</text>'), 'orange Aa on the dark background');
  const none = await call('accessible-palette', { input: 'red, blue', blackWhite: false });
  assert.equal((none.data as { svg?: string }).svg, undefined, 'no picture when no pair passes');
});

test('css-color-names rows stay short', async () => {
  const result = await call('css-color-names', {});
  const longest = Math.max(...result.text.split('\n').map((line) => line.length));
  assert.equal(longest, 'lightgoldenrodyellow #fafad2 rgb(250,250,210)'.length);
});

test('color-mixer keeps alpha in the mix, the steps and the swatches', async () => {
  const result = await call('color-mixer', { input: 'rgb(255 0 0 / 50%)', with: 'blue', space: 'srgb', steps: 3 });
  const data = result.data as { mixed: string; steps: string[]; svg: string };
  assert.equal(data.mixed, '#5500aabf');
  assert.deepEqual(data.steps, ['#ff000080', '#5500aabf', '#0000ff']);
  assert.ok(data.svg.includes('fill="#ff0000" fill-opacity="0.5"'), 'the see-through input is drawn see-through');
  assert.match(result.text, /Transparency is mixed too/);
  const opaque = await call('color-mixer', { input: 'red', with: 'blue' });
  assert.doesNotMatch(opaque.text, /Transparency/);
});

test('svg-shape-divider previews a white divider on a grey section', async () => {
  const data = (await call('svg-shape-divider', {})).data as { svg: string; divider: string; html: string };
  assert.ok(data.svg.includes('fill="#475569"'), 'a dark backdrop behind a white divider');
  assert.match(data.divider, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 1200 120"/);
  const dark = (await call('svg-shape-divider', { color: '#14171a', position: 'top' })).data as { svg: string };
  assert.ok(dark.svg.includes('fill="#e2e8f0"'), 'a light backdrop behind a dark divider');
});

test('font-tester draws the waterfall at true size, wrapping long lines', async () => {
  const font = await fixtures['brand-font']!(await nodePlatform());
  const svg = svgOf(await call('font-tester', { font, input: 'AB AB AB', sizes: '12, 200' }));
  // Tiny.ttf: A and B together are 120 units per 100 px, so "AB" at 200 px is 240 px; two of them do
  // not fit in 420 px, so each goes on its own line and the picture is 240 + 72 px wide.
  assert.match(svg, /width="312"/);
  assert.doesNotMatch(svg, /scale\(/, 'no scaling of the outlines');
  assert.ok(svg.includes('font-size="13" fill="#6b7280">200px</text>'), 'readable size labels');
});

test('svg-to-pdf reads the CSS font shorthand', async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="80"><style>.t{font: italic bold 14px Georgia, serif}</style><text class="t" x="10" y="30">Title</text><text x="10" y="60" style="font: 12px/1.4 \'Courier New\', monospace; font-weight: 700">Code</text></svg>';
  const result = await call('svg-to-pdf', { input: file('fonts.svg', svg) });
  const doc = await PDFDocument.load(result.files![0]!.bytes);
  const fonts = doc.context.enumerateIndirectObjects().map(([, object]) => object).filter((object) => object instanceof PDFDict && String(object.get(PDFName.of('Type'))) === '/Font')
    .map((font) => String((font as PDFDict).get(PDFName.of('BaseFont')))).sort();
  assert.deepEqual(fonts, ['/Courier-Bold', '/Times-BoldItalic']);
});

test('t-shirt-mockup shows the mockup once, as its file', async () => {
  const result = await call('t-shirt-mockup', { text: 'HELLO' });
  assert.equal((result.data as { svg?: string }).svg, undefined);
  assert.equal(result.files?.length, 1);
});

test('refusals name the way forward', async () => {
  const font = await fixtures['font-otf']!(await nodePlatform());
  await assert.rejects(call('font-tester', { font }), /convert it first with the OTF to TTF Converter on this site/);
  await assert.rejects(call('text-to-svg', { input: 'A', font }), /OTF to TTF Converter/);
  const ttf = await fixtures['brand-font']!(await nodePlatform());
  await assert.rejects(call('woff-to-ttf', { input: ttf }), /Tiny\.ttf is already a TrueType font, so there is nothing to unpack/);
  await assert.rejects(call('woff-to-ttf', { input: font }), /already an OpenType font/);
});
