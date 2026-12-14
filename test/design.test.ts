import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool, ToolError } from '../src/index.ts';
import { fixtures } from '../src/examples/fixtures.ts';
import '../src/examples/index.ts';
import { nodePlatform } from '../src/node/platform.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => runTool(getTool(id)!, args);
const text = async (id: string, args: Record<string, unknown> = {}) => (await call(id, args)).text;
const data = async (id: string, args: Record<string, unknown> = {}) => (await call(id, args)).data as Record<string, any>;

test('color-convert: known values and rounding', async () => {
  const d = await data('color-convert', { input: '#336699' });
  assert.deepEqual(d.rgb, { r: 51, g: 102, b: 153 });
  assert.deepEqual(d.hsl, { h: 210, s: 50, l: 40 });
  assert.deepEqual(d.hsv, { h: 210, s: 67, v: 60 });
  assert.deepEqual(d.hwb, { h: 210, w: 20, b: 40 });
  assert.deepEqual(d.cmyk, { c: 67, m: 33, y: 0, k: 40 });
  assert.equal((await data('color-convert', { input: 'hsl(210, 50%, 40%)' })).hex, '#336699');
  assert.equal((await data('color-convert', { input: 'rgb(255, 0, 0)' })).hex, '#ff0000');
  assert.deepEqual((await data('color-convert', { input: '#0f0' })).hsl, { h: 120, s: 100, l: 50 });
  assert.deepEqual((await data('color-convert', { input: 'hsl(240 100% 50%)' })).rgb, { r: 0, g: 0, b: 255 });
  assert.deepEqual((await data('color-convert', { input: '#808080' })).hsl, { h: 0, s: 0, l: 50 });
  assert.deepEqual((await data('color-convert', { input: '#000000' })).cmyk, { c: 0, m: 0, y: 0, k: 100 });
  assert.match(await text('color-convert', { input: 'rgb(255 0 0 / 50%)' }), /^hex: #ff000080\nrgb: rgba\(255, 0, 0, 0\.5\)\nhsl: hsla\(0, 100%, 50%, 0\.5\)/);
  assert.equal((await data('color-convert', { input: 'red' })).hex, '#ff0000');
  await assert.rejects(call('color-convert', { input: 'banana' }), ToolError);
  await assert.rejects(call('color-convert', { input: '#12345' }), ToolError);
  await assert.rejects(call('color-convert', { input: 'rgb(1, 2)' }), ToolError);
});

test('palette-generator: hue rotation and mixing', async () => {
  assert.equal(await text('palette-generator', { input: '#ff0000', scheme: 'complementary' }), '#ff0000\n#00ffff');
  assert.equal(await text('palette-generator', { input: '#ff0000', scheme: 'triadic' }), '#ff0000\n#00ff00\n#0000ff');
  assert.equal(await text('palette-generator', { input: '#ff0000', scheme: 'square' }), '#ff0000\n#80ff00\n#00ffff\n#8000ff');
  assert.equal(await text('palette-generator', { input: '#336699', scheme: 'monochromatic', count: 2 }), '#112233\n#224466\n#336699\n#7799bb\n#bbccdd');
  assert.equal(await text('palette-generator', { input: '#000000', scheme: 'tints', count: 1 }), '#000000\n#808080');
  // The 210-degree rotation's green is exactly 85.5 (85.49999999999999 in floating point): it rounds up.
  assert.equal(await text('palette-generator', { input: '#2a9d8f', scheme: 'split-complementary' }), '#2a9d8f\n#9d2a72\n#9d562a');
  await assert.rejects(call('palette-generator', { input: '#000', scheme: 'tints', count: 0 }), ToolError);
});

test('contrast-checker: WCAG ratios and thresholds', async () => {
  const blackOnWhite = await data('contrast-checker', { input: '#000000', background: '#ffffff' });
  assert.equal(blackOnWhite.ratio, 21);
  assert.equal(blackOnWhite.aaaNormalText, true);
  assert.equal((await data('contrast-checker', { input: '#fff', background: '#fff' })).ratio, 1);
  const grey = await data('contrast-checker', { input: '#777777' });
  assert.equal(grey.ratio, 4.48);
  assert.deepEqual([grey.aaNormalText, grey.aaLargeText, grey.aaaNormalText, grey.aaaLargeText], [false, true, false, false]);
  const passing = await data('contrast-checker', { input: '#767676' });
  assert.equal(passing.ratio, 4.54);
  assert.equal(passing.aaNormalText, true);
  // Pure red on white: luminance 0.2126, so 1.05 / 0.2626.
  assert.equal((await data('contrast-checker', { input: '#ff0000' })).ratio, 4);
  // Half-transparent black over white is shown as #808080.
  assert.equal((await data('contrast-checker', { input: 'rgba(0, 0, 0, 0.5)' })).foreground, '#808080');
  await assert.rejects(call('contrast-checker', { input: '#000', background: 'rgba(0,0,0,0.5)' }), ToolError);
  await assert.rejects(call('contrast-checker', { input: 'nope' }), ToolError);
});

test('css generators return exact declarations', async () => {
  assert.equal(await text('gradient-generator', { input: '#ff0080\n#7928ca 50%\nrgb(0, 112, 243)', angle: 45 }),
    'background: linear-gradient(45deg, #ff0080, #7928ca 50%, rgb(0, 112, 243));');
  assert.equal(await text('gradient-generator', { input: 'red, blue', type: 'radial', repeating: true }), 'background: repeating-radial-gradient(circle, red, blue);');
  assert.equal(await text('gradient-generator', { input: 'red, blue', type: 'conic', angle: 0 }), 'background: conic-gradient(from 0deg, red, blue);');
  await assert.rejects(call('gradient-generator', { input: 'red' }), ToolError);
  await assert.rejects(call('gradient-generator', { input: 'red; x\nblue' }), ToolError);

  assert.equal(await text('css-shadow'), 'box-shadow: 0 4px 12px 0 rgba(0, 0, 0, 0.25);');
  assert.equal(await text('css-shadow', { x: 2, y: -2, blur: 0, spread: 1, color: '#336699', opacity: 1, inset: true }), 'box-shadow: inset 2px -2px 0 1px rgb(51, 102, 153);');
  await assert.rejects(call('css-shadow', { blur: -1 }), ToolError);
  await assert.rejects(call('css-shadow', { opacity: 2 }), ToolError);
  assert.equal(await text('text-shadow-generator', { x: 0, y: 2, blur: 4, color: '#f00', opacity: 0.5 }), 'text-shadow: 0 2px 4px rgba(255, 0, 0, 0.5);');

  assert.equal(await text('border-radius'), 'border-radius: 8px;');
  assert.equal(await text('border-radius', { radius: 4, topLeft: 10, bottomRight: 10 }), 'border-radius: 10px 4px;');
  assert.equal(await text('border-radius', { radius: 4, bottomRight: 0 }), 'border-radius: 4px 4px 0;');
  assert.equal(await text('border-radius', { topLeft: 1, topRight: 2, bottomRight: 3, bottomLeft: 4, unit: 'rem' }), 'border-radius: 1rem 2rem 3rem 4rem;');
  await assert.rejects(call('border-radius', { radius: -1 }), ToolError);

  assert.equal(await text('glassmorphism-generator'), [
    'background: rgba(255, 255, 255, 0.2);',
    'backdrop-filter: blur(10px);',
    '-webkit-backdrop-filter: blur(10px);',
    'border: 1px solid rgba(255, 255, 255, 0.3);',
    'border-radius: 16px;',
  ].join('\n'));
  // #808080 has CIE L* 53.59; 25 points either way is L* 28.59 (#434343) and 78.59 (#c2c2c2).
  assert.equal(await text('neumorphism-generator', { color: '#808080', intensity: 0.25, distance: 5, blur: 10, radius: 0, shape: 'pressed' }),
    'background: #808080;\nborder-radius: 0;\nbox-shadow: inset 5px 5px 10px #434343, inset -5px -5px 10px #c2c2c2;');
  assert.match(await text('neumorphism-generator', { color: '#808080', intensity: 0.25, shape: 'convex' }), /^background: linear-gradient\(145deg, #c2c2c2, #434343\);/);
  assert.equal(await text('neo-brutalism-generator'), 'background: #ffde59;\nborder: 3px solid #000000;\nborder-radius: 0;\nbox-shadow: 6px 6px 0 0 #000000;');
  await assert.rejects(call('neo-brutalism-generator', { background: 'red; color: blue' }), ToolError);

  const button = await call('css-button-generator', { selector: '.cta', background: '#646464', hoverDarken: 0.5 });
  assert.match(button.text, /^\.cta \{\n {2}display: inline-block;\n {2}padding: 10px 20px;/);
  assert.match(button.text, /\.cta:hover \{\n {2}background: #323232;\n\}/);
  await assert.rejects(call('css-button-generator', { selector: 'a { b' }), ToolError);
});

test('css-blob-generator: valid radii, repeatable with a seed', async () => {
  const seeded = await text('css-blob-generator', { seed: 'gruntkit' });
  assert.equal(await text('css-blob-generator', { seed: 'gruntkit' }), seeded);
  for (const result of [await call('css-blob-generator', { seed: 'gruntkit' }), await call('css-blob-generator')]) {
    const match = /^border-radius: (\d+)% (\d+)% (\d+)% (\d+)% \/ (\d+)% (\d+)% (\d+)% (\d+)%;$/.exec(result.text);
    assert.ok(match, result.text);
    const [tl, tr, br, bl, tlv, trv, brv, blv] = match.slice(1).map(Number) as [number, number, number, number, number, number, number, number];
    // The two radii along each side add up to exactly 100%, so nothing overlaps.
    assert.deepEqual([tl + tr, bl + br, tlv + blv, trv + brv], [100, 100, 100, 100]);
    for (const value of [tl, tr, br, bl, tlv, trv, brv, blv]) assert.ok(value >= 25 && value <= 75);
  }
  assert.equal(await text('css-blob-generator', { irregularity: 0 }), 'border-radius: 50% 50% 50% 50% / 50% 50% 50% 50%;');
  await assert.rejects(call('css-blob-generator', { irregularity: 60 }), ToolError);
});

test('noise: CSS data URI decodes to the same SVG as the texture tool', async () => {
  const svg = await text('noise-texture-generator', { width: 64, height: 64, frequency: 0.5, octaves: 2, seed: 7, opacity: 0.3 });
  assert.equal(svg, '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">'
    + '<filter id="n" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.5" numOctaves="2" seed="7" stitchTiles="stitch"/>'
    + '<feColorMatrix type="saturate" values="0"/></filter><rect width="100%" height="100%" filter="url(#n)" opacity="0.3"/></svg>');
  const css = await call('css-noise-generator', { size: 64, frequency: 0.5, octaves: 2, seed: 7, opacity: 0.3 });
  const uri = /url\("data:image\/svg\+xml,([^"]+)"\)/.exec(css.text)![1]!;
  assert.equal(decodeURIComponent(uri), svg);
  assert.match(css.text, /\nbackground-size: 64px 64px;\nbackground-repeat: repeat;$/);
  await assert.rejects(call('noise-texture-generator', { octaves: 0 }), ToolError);
});

test('clamp-generator: slope and intercept', async () => {
  // 16px at 320 to 24px at 1280: slope 8/960, intercept 16 - 320/120 = 13.3333px.
  assert.equal(await text('clamp-generator', { minSize: 16, maxSize: 24 }), 'clamp(1rem, 0.8333rem + 0.8333vw, 1.5rem)');
  assert.equal(await text('clamp-generator', { minSize: 16, maxSize: 32, minViewport: 400, maxViewport: 800 }), 'clamp(1rem, 4vw, 2rem)');
  assert.equal(await text('clamp-generator', { minSize: 10, maxSize: 100, unit: 'px', property: 'font-size' }), 'font-size: clamp(10px, 9.375vw - 20px, 100px);');
  assert.equal(await text('clamp-generator', { minSize: 32, maxSize: 16 }), 'clamp(1rem, 2.3333rem - 1.6667vw, 2rem)');
  assert.equal(await text('clamp-generator', { minSize: 16, maxSize: 16 }), '1rem');
  const d = await data('clamp-generator', { minSize: 10, maxSize: 100 });
  assert.equal(d.slopeVw, 9.375);
  assert.equal(d.interceptPx, -20);
  await assert.rejects(call('clamp-generator', { minSize: 16, maxSize: 24, minViewport: 800, maxViewport: 800 }), ToolError);
  await assert.rejects(call('clamp-generator', { minSize: 16 }), ToolError);
});

test('type-scale and spacing-calculator', async () => {
  const scale = await data('type-scale', { base: 16, ratio: 'major-third', stepsUp: 2, stepsDown: 1 });
  assert.deepEqual(scale.steps, [
    { step: 2, px: 25, rem: 1.563 },
    { step: 1, px: 20, rem: 1.25 },
    { step: 0, px: 16, rem: 1 },
    { step: -1, px: 12.8, rem: 0.8 },
  ]);
  assert.equal(await text('type-scale', { base: 10, ratio: '2', stepsUp: 1, stepsDown: 0, rootSize: 10, format: 'css' }), ':root {\n  --step-1: 2rem;\n  --step-0: 1rem;\n}');
  await assert.rejects(call('type-scale', { ratio: 'huge' }), ToolError);
  await assert.rejects(call('type-scale', { ratio: '1' }), ToolError);

  assert.deepEqual((await data('spacing-calculator', { base: 4, count: 4 })).steps.map((s: { px: number }) => s.px), [4, 8, 12, 16]);
  assert.deepEqual((await data('spacing-calculator', { base: 4, count: 5, progression: 'geometric' })).steps.map((s: { px: number }) => s.px), [4, 8, 16, 32, 64]);
  assert.deepEqual((await data('spacing-calculator', { base: 8, count: 6, progression: 'fibonacci' })).steps.map((s: { px: number }) => s.px), [8, 16, 24, 40, 64, 104]);
  assert.equal(await text('spacing-calculator', { count: 2, format: 'css' }), ':root {\n  --space-1: 0.5rem;\n  --space-2: 1rem;\n}');
  await assert.rejects(call('spacing-calculator', { count: 0 }), ToolError);
});

test('patterns, mesh gradient and placeholder image', async () => {
  assert.equal(await text('pattern-generator', { foreground: '#000', background: '#fff', size: 10, thickness: 1 }),
    'background-color: #fff;\nbackground-image: radial-gradient(circle, #000 1px, transparent 1px);\nbackground-size: 10px 10px;');
  assert.equal(await text('pattern-generator', { pattern: 'stripes', foreground: '#000', background: '#fff', size: 10, thickness: 5, angle: 90 }),
    'background: repeating-linear-gradient(90deg, #000 0, #000 5px, #fff 5px, #fff 10px);');
  assert.match(await text('pattern-generator', { pattern: 'checkerboard' }), /^background-image: conic-gradient\(#94a3b8 90deg, #ffffff 90deg 180deg, #94a3b8 180deg 270deg, #ffffff 270deg\);/);
  await assert.rejects(call('pattern-generator', { size: 4, thickness: 4 }), ToolError);

  assert.equal(await text('mesh-gradient-generator', { input: '#f00\n#00f' }),
    'background-color: #ff0000;\nbackground-image: radial-gradient(at 0% 0%, #ff0000 0px, transparent 50%), radial-gradient(at 100% 0%, #0000ff 0px, transparent 50%);');
  assert.equal(await text('mesh-gradient-generator', { input: '#f00, #00f', seed: 'a' }), await text('mesh-gradient-generator', { input: '#f00, #00f', seed: 'a' }));
  await assert.rejects(call('mesh-gradient-generator', { input: '#f00' }), ToolError);

  assert.equal(await text('placeholder-image', { width: 300, height: 100, input: 'A & B' }),
    '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100" viewBox="0 0 300 100" role="img" aria-label="A &amp; B">'
    + '<rect width="100%" height="100%" fill="#cccccc"/>'
    + '<text x="50%" y="50%" fill="#666666" font-family="sans-serif" font-size="20" text-anchor="middle" dominant-baseline="central">A &amp; B</text></svg>');
  assert.equal((await data('placeholder-image')).label, '600 × 400');
  assert.match(await text('placeholder-image', { format: 'data-uri' }), /^data:image\/svg\+xml,%3Csvg/);
  await assert.rejects(call('placeholder-image', { width: 0 }), ToolError);
});

test('svg-optimizer removes only what cannot change rendering', async () => {
  const source = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<!-- Created with Inkscape -->
<svg xmlns="http://www.w3.org/2000/svg"
     xmlns:xlink="http://www.w3.org/1999/xlink"
     xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"
     xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd"
     xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
     width="10" height="10" inkscape:version="1.2">
  <sodipodi:namedview id="base"><inkscape:grid type="xygrid"/></sodipodi:namedview>
  <metadata><rdf:RDF><!-- licence --></rdf:RDF></metadata>
  <g inkscape:label="Layer 1" id="layer1">
    <path d="M 0,0  L 10,10" title="a > b"/>
    <text x="1" y="2">  two  <tspan>words</tspan> </text>
    <use xlink:href="#layer1"/>
  </g>
</svg>
`;
  const result = await call('svg-optimizer', { input: source });
  assert.equal(result.text, '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="10" height="10">'
    + '<g id="layer1"><path d="M 0,0  L 10,10" title="a > b"/><text x="1" y="2">  two  <tspan>words</tspan> </text><use xlink:href="#layer1"/></g></svg>');
  const d = result.data as Record<string, any>;
  assert.equal(d.originalBytes, new TextEncoder().encode(source).length);
  assert.equal(d.optimizedBytes, result.text.length);
  assert.deepEqual(d.removed, { comments: 1, metadataElements: 1, editorElements: 1, editorAttributes: 2, namespaceDeclarations: 3, declarations: 2, whitespaceRuns: 12 });
  // Already minimal input comes back unchanged; entities in a DOCTYPE keep it in place.
  const minimal = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>';
  assert.equal(await text('svg-optimizer', { input: minimal }), minimal);
  const withEntity = '<!DOCTYPE svg [<!ENTITY c "#f00">]><svg xmlns="http://www.w3.org/2000/svg"><rect fill="&c;"/></svg>';
  assert.equal(await text('svg-optimizer', { input: withEntity }), withEntity);
  const styled = '<svg xmlns="http://www.w3.org/2000/svg"><style>\n a { fill: red }\n</style><?xml-stylesheet href="a.css"?></svg>';
  assert.equal(await text('svg-optimizer', { input: styled }), styled);
  await assert.rejects(call('svg-optimizer', { input: '<div></div>' }), ToolError);
  await assert.rejects(call('svg-optimizer', { input: '<svg><g></svg>' }), ToolError);
  await assert.rejects(call('svg-optimizer', { input: '<svg><!-- open</svg>' }), ToolError);
});

test('svg-inspector reports structure', async () => {
  const d = await data('svg-inspector', {
    input: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="12" viewBox="0 0 48 24"><g id="a"><path d="M0 0h1" fill="#FF0000" stroke="none"/>'
      + '<rect style="fill: blue; stroke:#ff0000" onclick="x()"/></g><image href="data:image/png;base64,AAAA"/><image href="https://example.com/a.png"/></svg>',
  });
  assert.equal(d.width, '24');
  assert.equal(d.height, '12');
  assert.deepEqual(d.viewBox, { minX: 0, minY: 0, width: 48, height: 24 });
  assert.equal(d.aspectRatio, 2);
  assert.equal(d.elementCount, 6);
  assert.deepEqual(d.elements, { image: 2, g: 1, path: 1, rect: 1, svg: 1 });
  assert.equal(d.maxDepth, 3);
  assert.equal(d.pathDataBytes, 6);
  assert.deepEqual(d.colors, ['#ff0000', 'blue']);
  assert.deepEqual(d.ids, ['a']);
  assert.equal(d.hasScript, true);
  assert.equal(d.embeddedImages, 1);
  assert.deepEqual(d.externalReferences, ['https://example.com/a.png']);
  await assert.rejects(call('svg-inspector', { input: 'not svg' }), ToolError);
});

test('svg-inspector: javascript: links, and colours, fonts and URLs set in CSS', async () => {
  const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">${body}</svg>`;
  for (const href of ['href="javascript:alert(1)"', 'xlink:href="JavaScript:x()"', 'href=" &#x6A;ava&#9;script:x()"', "href='&#106;avascript:x'", 'href="vbscript:x"']) {
    assert.equal((await data('svg-inspector', { input: svg(`<a ${href}><rect/></a>`) })).hasScript, true, href);
  }
  assert.equal((await data('svg-inspector', { input: svg('<a href="https://example.com/javascript:x"><rect/></a>') })).hasScript, false);
  const css = await data('svg-inspector', {
    input: svg('<style>/* fill: #123 */ @import "https://a.example/x.css"; rect { fill: #F00 !important; font-family: Arial } @media print { g { stroke: blue } }'
      + ' .p { fill: url(\'https://b.example/p.svg#g\') } .q { fill: url(#local) }</style><rect style="stroke: url(//c.example/s.svg); color: green"/>'),
  });
  assert.deepEqual(css.colors, ['#f00', 'blue', 'green']);
  assert.deepEqual(css.fonts, ['Arial']);
  assert.deepEqual(css.externalReferences, ['//c.example/s.svg', 'https://a.example/x.css', 'https://b.example/p.svg#g']);
});

test('flyer-maker: the classic header holds the headline and subheading; an overlong word is refused', async () => {
  for (const args of [
    { headline: 'Jazz Night — Live', paper: 'a3' },
    { headline: 'Jazz Night — Live', subheading: 'An evening of standards with the trio, every Friday', paper: 'a3' },
    { headline: 'Big Summer Garden Party Extravaganza Weekend', subheading: 'Food, music and games for all ages', paper: 'a5' },
  ]) {
    const svg = (await data('flyer-maker', { ...args, layout: 'classic' })).svg as string;
    const header = Number(/<rect x="0" y="0" width="[\d.]+" height="([\d.]+)" fill="#db2777"/.exec(svg)![1]);
    // Every white line of text (the headline and subheading) has its baseline inside the header,
    // with room for the descenders.
    for (const [, y, size] of svg.matchAll(/<text[^>]*y="([\d.]+)"[^>]*font-size="([\d.]+)"[^>]*fill="#ffffff"/g)) {
      assert.ok(Number(y) + 0.25 * Number(size) <= header, `${args.headline}: text at ${y} below the header (${header})`);
    }
  }
  await assert.rejects(call('flyer-maker', { headline: 'Pneumonoultramicroscopicsilicovolcanoconiosis-Festival-Weekend-Special' }), /too long to fit across the page/);
  await assert.rejects(call('flyer-maker', { headline: 'Fair', details: `See ${'x'.repeat(200)}` }), /too long to fit across the page/);
});

test('screen-size-reference: real resolution is the panel, not rounded CSS size x pixel ratio', async () => {
  // From the makers' specifications.
  assert.match(await text('screen-size-reference', { search: 'Pixel 7' }), /\(1080x2400 pixels\)/);
  assert.match(await text('screen-size-reference', { search: '12 mini' }), /\(1080x2340 pixels\)/);
  assert.match(await text('screen-size-reference', { search: 'Pixel 9 Pro' }), /Pixel 9 Pro: .*\(1280x2856 pixels\)/);
  assert.match(await text('screen-size-reference', { search: 'iPhone 16 Pro Max' }), /\(1320x2868 pixels\)/);
  const devices = (await data('screen-size-reference', { search: 'Pixel 7' })).devices as Record<string, unknown>[];
  assert.equal('panel' in devices[0]!, false);
});

test('text-to-svg: letter spacing is bounded, so the picture size stays finite', async () => {
  const font = await fixtures['brand-font']!(await nodePlatform());
  await assert.rejects(call('text-to-svg', { input: 'AB', font, letterSpacing: 1e308 }), /letterSpacing must be a number from -1000 to 1000/);
  assert.match((await call('text-to-svg', { input: 'AB', font, size: 100, letterSpacing: -1000 })).text, /viewBox="0 0 \d+ 100"/);
});

test('qr-generator: module matrix of a known symbol', async () => {
  // "HELLO WORLD" in byte mode at level M is a version 1 symbol; mask 4 has the lowest penalty.
  // Matrix cross-checked against an independent encoder.
  const result = await call('qr-generator', { input: 'HELLO WORLD', scale: 1, margin: 0 });
  const d = result.data as Record<string, any>;
  assert.equal(d.version, 1);
  assert.equal(d.mask, 4);
  assert.equal(d.modules, 21);
  assert.deepEqual(d.rows, [
    '111111101100101111111',
    '100000100001001000001',
    '101110100101001011101',
    '101110101001001011101',
    '101110101110101011101',
    '100000101001001000001',
    '111111101010101111111',
    '000000001001100000000',
    '100010111111011111001',
    '000100001011100001111',
    '001111110011011010010',
    '111110001100010000000',
    '111110101010101100110',
    '000000001010111101011',
    '111111101110101011010',
    '100000100101110110011',
    '101110101101011000110',
    '101110100100100011011',
    '101110100111000111000',
    '100000100001010000000',
    '111111101111111110101',
  ]);
  // The SVG comes as a file and in data.svg; the text says what the code holds.
  assert.match(result.text, /It holds:\nHELLO WORLD$/);
  assert.equal(new TextDecoder().decode(result.files![0]!.bytes), d.svg);
  assert.match(d.svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="21" height="21" viewBox="0 0 21 21" shape-rendering="crispEdges"><rect width="21" height="21" fill="#ffffff"\/><path fill="#000000" d="M0 0h7v1h-7zM8 0h2v1h-2zM12 0h1v1h-1zM14 0h7v1h-7z/);
  // The SVG path draws exactly the dark modules.
  const drawn = [...(d.svg as string).matchAll(/M\d+ \d+h(\d+)v1/g)].reduce((sum, run) => sum + Number(run[1]), 0);
  assert.equal(drawn, d.rows.join('').split('1').length - 1);
});

test('qr-generator: structure, version selection and limits', async () => {
  const finder = ['1111111', '1000001', '1011101', '1011101', '1011101', '1000001', '1111111'];
  // Byte capacities from the standard: version 1 holds 17/14/11/7 bytes at L/M/Q/H, version 2-L holds 32, version 40-L holds 2953.
  const cases: Array<[number, string, number]> = [[17, 'L', 1], [18, 'L', 2], [14, 'M', 1], [15, 'M', 2], [11, 'Q', 1], [7, 'H', 1], [8, 'H', 2], [32, 'L', 2], [33, 'L', 3], [2953, 'L', 40]];
  for (const [length, errorCorrection, version] of cases) {
    const d = await data('qr-generator', { input: 'a'.repeat(length), errorCorrection });
    assert.equal(d.version, version, `${length} bytes at ${errorCorrection}`);
    const size = version * 4 + 17;
    assert.equal(d.rows.length, size);
    const rows = d.rows as string[];
    for (const [x, y] of [[0, 0], [size - 7, 0], [0, size - 7]] as const) {
      assert.deepEqual(rows.slice(y, y + 7).map((row) => row.slice(x, x + 7)), finder);
    }
    // Timing pattern alternates along row 6 between the finders; the dark module sits beside the lower-left finder.
    assert.equal(rows[6]!.slice(8, size - 8), Array.from({ length: size - 16 }, (_, i) => (i % 2 === 0 ? '1' : '0')).join(''));
    assert.equal(rows[size - 8]![8], '1');
  }
  // UTF-8: "é" is two bytes, so seven of them (14 bytes) still fit version 1-M and eight do not.
  assert.equal((await data('qr-generator', { input: 'é'.repeat(7) })).version, 1);
  assert.equal((await data('qr-generator', { input: 'é'.repeat(8) })).version, 2);
  await assert.rejects(call('qr-generator', { input: 'a'.repeat(2954), errorCorrection: 'L' }), ToolError);
  await assert.rejects(call('qr-generator', { input: '' }), ToolError);
  await assert.rejects(call('qr-generator', { input: 'x', scale: 0 }), ToolError);
  await assert.rejects(call('qr-generator', { input: 'x', dark: 'ink' }), ToolError);
});

test('wifi-qr and vcard-qr build the right payload', async () => {
  assert.equal((await data('wifi-qr', { input: 'Home', password: 'secret' })).payload, 'WIFI:T:WPA;S:Home;P:secret;;');
  assert.equal((await data('wifi-qr', { input: 'My;Net', password: 'a:b\\c', hidden: true })).payload, 'WIFI:T:WPA;S:My\\;Net;P:a\\:b\\\\c;H:true;;');
  assert.equal((await data('wifi-qr', { input: 'Cafe', encryption: 'nopass' })).payload, 'WIFI:T:nopass;S:Cafe;;');
  await assert.rejects(call('wifi-qr', { input: 'Home' }), ToolError);
  // A password no WPA network accepts is said in the note, which the page, CLI and MCP all show.
  const short = await call('wifi-qr', { input: 'Home', password: 'short' });
  assert.match(short.note ?? '', /8 to 63 characters.*this one is 5/);
  assert.equal((short.data as Record<string, any>).warnings.length, 1);
  assert.equal((await call('wifi-qr', { input: 'Home', password: 'long enough' })).note, undefined);

  const card = await call('vcard-qr', { input: 'Ada Lovelace', organization: 'Analytical Engines, Ltd', phone: '+44 20 7946 0000', email: 'ada@example.com', city: 'London', country: 'UK' });
  assert.equal((card.data as Record<string, any>).payload, [
    'BEGIN:VCARD', 'VERSION:3.0', 'N:Lovelace;Ada;;;', 'FN:Ada Lovelace', 'ORG:Analytical Engines\\, Ltd',
    'TEL;TYPE=CELL:+44 20 7946 0000', 'EMAIL:ada@example.com', 'ADR:;;;London;;;UK', 'END:VCARD',
  ].join('\r\n'));
  assert.match((card.data as Record<string, any>).svg, /^<svg /);
  assert.equal(card.files?.[0]?.name, 'contact-qr.svg');
  assert.equal((await data('vcard-qr', { input: 'Cher' })).payload, 'BEGIN:VCARD\r\nVERSION:3.0\r\nN:;Cher;;;\r\nFN:Cher\r\nEND:VCARD');
  await assert.rejects(call('vcard-qr', { input: '  ' }), ToolError);
  assert.match((await call('vcard-qr', { input: 'Ada', email: 'not an email', url: 'javascript:alert(1)' })).note ?? '', /email address.*not a web address/);
  assert.equal((await call('vcard-qr', { input: 'Ada', email: 'ada@example.com', url: 'example.com:8080/a' })).note, undefined);
});

test('upi-qr reads the amount without guessing at commas', async () => {
  const link = async (amount: string) => (await data('upi-qr', { input: 'shop@okhdfcbank', name: 'Asha', amount })).link as string;
  // A decimal comma is 12.50, never 1250; thousands commas (Western or Indian grouping) are dropped.
  assert.match(await link('12,50'), /&am=12\.50&/);
  assert.match((await call('upi-qr', { input: 'shop@okhdfcbank', name: 'Asha', amount: '12,50' })).note ?? '', /decimal comma/);
  assert.match(await link('1,250.75'), /&am=1250\.75&/);
  assert.match(await link('1,00,000'), /&am=100000\.00&/);
  assert.match(await link('₹500'), /&am=500\.00&/);
  assert.match(await link('Rs. 99.5'), /&am=99\.50&/);
  await assert.rejects(link('1,2,3'), /does not read as one number/);
  await assert.rejects(link('-5'), /more than zero/);
  await assert.rejects(link('0.001'), /up to two decimals/);
});

test('barcodes: check digits and bar patterns', async () => {
  // EAN-13 5901234123457: leading 5 selects sets A B B A A B for 9 0 1 2 3 4.
  const ean13 = ['101', '0001011', '0100111', '0110011', '0010011', '0111101', '0011101', '01010',
    '1100110', '1101100', '1000010', '1011100', '1001110', '1000100', '101'].join('');
  for (const input of ['590123412345', '5901234123457', '5 901234 123457']) {
    const d = await data('ean-barcode', { input });
    assert.equal(d.value, '5901234123457');
    assert.equal(d.checkDigit, 7);
    assert.equal(d.modules, ean13);
    assert.equal(d.moduleCount, 95);
  }
  await assert.rejects(call('ean-barcode', { input: '5901234123458' }), /should end in 7/);
  await assert.rejects(call('ean-barcode', { input: '12345' }), ToolError);
  await assert.rejects(call('ean-barcode', { input: '59012341234X' }), ToolError);

  // UPC-A 036000291452: every left digit uses set A.
  const upca = ['101', '0001101', '0111101', '0101111', '0001101', '0001101', '0001101', '01010',
    '1101100', '1110100', '1100110', '1011100', '1001110', '1101100', '101'].join('');
  const upc = await data('upc-barcode', { input: '03600029145' });
  assert.equal(upc.value, '036000291452');
  assert.equal(upc.modules, upca);
  await assert.rejects(call('upc-barcode', { input: '036000291453' }), ToolError);

  // EAN-8 96385074: sets A A A A | C C C C.
  const ean8 = await data('barcode-generator', { input: '9638507', format: 'ean8' });
  assert.equal(ean8.value, '96385074');
  assert.equal(ean8.modules, ['101', '0001011', '0101111', '0111101', '0110111', '01010', '1001110', '1110010', '1000100', '1011100', '101'].join(''));

  // Code 39 "A" between two "*": narrow = 1 module, wide = 3, one narrow gap between characters.
  const star = '100010111011101';
  assert.equal((await data('barcode-generator', { input: 'A', format: 'code39' })).modules, `${star}0111010100010111${'0'}${star}`);
  // Code 39 has no lower case: letters are upper-cased, and the note says so.
  const lower = await call('barcode-generator', { input: 'a', format: 'code39' });
  assert.equal((lower.data as Record<string, any>).modules, `${star}0111010100010111${'0'}${star}`);
  assert.match(lower.note ?? '', /capital letters only/);
  await assert.rejects(call('barcode-generator', { input: 'é', format: 'code39' }), ToolError);
  await assert.rejects(call('barcode-generator', { input: 'A*B', format: 'code39' }), ToolError);

  // ITF "1234": start, pair 1/2 (bars 1, spaces 2), pair 3/4, stop.
  assert.equal((await data('barcode-generator', { input: '1234', format: 'itf' })).modules, `1010${'111010001010111000'}${'111011101000101000'}11101`);
  await assert.rejects(call('barcode-generator', { input: '123', format: 'itf' }), ToolError);

  const picture = await call('ean-barcode', { input: '5901234123457', moduleWidth: 1, height: 10, margin: 0, showText: false });
  assert.equal(picture.text, 'EAN-13 barcode for 5901234123457 (check digit 7), in barcode.svg.');
  assert.equal(picture.files?.[0]?.name, 'barcode.svg');
  const svg = (picture.data as Record<string, any>).svg as string;
  assert.equal(new TextDecoder().decode(picture.files![0]!.bytes), svg);
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="95" height="10" viewBox="0 0 95 10" shape-rendering="crispEdges"><rect width="95" height="10" fill="#ffffff"\/><path fill="#000000" d="M0 0h1v10h-1zM2 0h1v10h-1zM6 0h1v10h-1zM8 0h2v10h-2z/);
  await assert.rejects(call('ean-barcode', { input: '5901234123457', moduleWidth: 0 }), ToolError);
});
