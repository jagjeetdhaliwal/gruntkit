import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fixtures } from '../src/examples/fixtures.ts';
import '../src/examples/brand.ts';
import { resolveTool } from '../src/tools.ts';
import { runTool } from '../src/registry.ts';
import { parseIcons } from '../src/engines/design/icons.ts';
import { NAMED_COLORS } from '../src/engines/design/named.ts';
import { toOklab, fromOklab } from '../src/engines/design/colorkit.ts';

const run = async (id: string, args: Record<string, unknown>) => {
  const found = resolveTool(id)!;
  return runTool(found.tool, { ...found.preset, ...args });
};

test('the icon set parses into unique names with drawable bodies and tags', async () => {
  const icons = parseIcons(await readFile(new URL('../src/data/lucide-icons.txt', import.meta.url), 'utf8'));
  assert.ok(icons.length > 2000);
  assert.equal(new Set(icons.map((icon) => icon.name)).size, icons.length);
  for (const icon of icons) {
    assert.match(icon.name, /^[a-z0-9-]+$/);
    assert.match(icon.body, /^(<(path|circle|rect|line|ellipse|polyline|polygon) [^<>]*\/>)+$/, icon.name);
  }
  assert.ok(icons.filter((icon) => icon.tags.length > 0).length > icons.length * 0.8);
});

test('the named colour table has 148 distinct names and OKLab round-trips each colour', () => {
  assert.equal(NAMED_COLORS.length, 148);
  assert.equal(new Set(NAMED_COLORS.map((c) => c.name)).size, 148);
  for (const color of NAMED_COLORS) {
    const back = fromOklab(toOklab(color));
    for (const key of ['r', 'g', 'b'] as const) assert.ok(Math.abs(back[key] - color[key]) < 0.01, `${color.name} ${key}`);
  }
});

test('woff-to-ttf gives back exactly the font the WOFF wraps', async () => {
  const [woff, ttf] = await Promise.all([fixtures['brand-font-woff']!({}), fixtures['brand-font']!({})]);
  const result = await run('woff-to-ttf', { input: woff });
  assert.deepEqual(result.files![0]!.bytes, ttf.bytes);
});

test('every 50-950 scale runs from light to dark and keeps the colour at its step', async () => {
  for (const input of ['#3b82f6', '#16a34a', '#f59e0b', '#111827', '#fde68a', '#7c3aed']) {
    const { data } = await run('tailwind-palette', { input }) as { data: { anchor: number; colors: { step: number; hex: string }[] } };
    const lightness = data.colors.map((c) => toOklab({ r: parseInt(c.hex.slice(1, 3), 16), g: parseInt(c.hex.slice(3, 5), 16), b: parseInt(c.hex.slice(5, 7), 16) }).L);
    for (let i = 1; i < lightness.length; i++) assert.ok(lightness[i]! < lightness[i - 1]!, `${input} step ${data.colors[i]!.step}`);
    assert.equal(data.colors.find((c) => c.step === data.anchor)!.hex, input);
  }
});

test('whatsapp formatting from Markdown survives a preview round trip', async () => {
  const wa = (await run('whatsapp-text-formatter', { input: '**Sale** ends *today* ~~maybe~~' })).text;
  assert.equal(wa, '*Sale* ends _today_ ~maybe~');
  assert.equal((await run('whatsapp-text-formatter', { input: wa, mode: 'preview' })).text, '<strong>Sale</strong> ends <em>today</em> <s>maybe</s>');
  assert.equal((await run('whatsapp-text-formatter', { input: wa, mode: 'plain' })).text, 'Sale ends today maybe');
});
