// Unusual input that used to escape as an internal error: cut-short files, over-long names and
// passwords, malformed expressions. Each is refused with a ToolError, or answered where an answer exists.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool, ToolError } from '../src/index.ts';
import '../src/examples/index.ts';
import { fixtures } from '../src/examples/fixtures.ts';
import { nodePlatform } from '../src/node/platform.ts';
import type { FileData } from '../src/registry.ts';

const platform = await nodePlatform();
const call = async (id: string, args: Record<string, unknown>) => runTool(getTool(id)!, args, platform);
const cut = (file: FileData, length: number): FileData => ({ ...file, bytes: file.bytes.slice(0, length) });
/** Resolves when the call answers or refuses with a ToolError; anything else fails the test. */
const answersOrRefuses = async (id: string, args: Record<string, unknown>) => {
  try {
    return await call(id, args);
  } catch (error) {
    if (!(error instanceof ToolError)) throw error;
    return undefined;
  }
};

test('fit-to-gpx keeps the track before the cut in a FIT file cut short', async () => {
  const fit = await fixtures['geo-fit']!(platform);
  for (let length = 0; length < fit.bytes.length; length++) await answersOrRefuses('fit-to-gpx', { input: cut(fit, length) });
  const half = await call('fit-to-gpx', { input: cut(fit, Math.floor(fit.bytes.length * 0.75)) });
  assert.equal((half.data as { truncated?: boolean }).truncated, true);
  assert.ok((half.data as { trackPoints: number }).trackPoints >= 1);
  await assert.rejects(call('fit-to-gpx', { input: cut(fit, 40) }), /cut short before its first position record/);
  assert.equal('truncated' in ((await call('fit-to-gpx', { input: fit })).data as object), false);
});

test('a font cut short is refused as truncated by the tools that draw with it', async () => {
  for (const name of ['brand-font', 'brand-font-woff']) {
    const font = await fixtures[name]!(platform);
    for (let length = 0; length < font.bytes.length; length++) {
      await answersOrRefuses('font-tester', { font: cut(font, length), input: 'AB' });
      await answersOrRefuses('text-to-svg', { font: cut(font, length), input: 'AB' });
    }
    await assert.rejects(call('text-to-svg', { font: cut(font, Math.floor(font.bytes.length / 2)), input: 'AB' }), /is truncated or corrupt|is not a font this tool can read/);
  }
});

test('the symbolic tools refuse malformed and undefined expressions', async () => {
  // Each in this tool's own words: the algebra library's messages are not passed on.
  const refused = (id: string, args: Record<string, unknown>, message: string) => assert.rejects(call(id, args), (error: unknown) => error instanceof ToolError && error.message === message, `${id} ${JSON.stringify(args)}`);
  await refused('derivative-calculator', { expression: '../../../etc/passwd' }, 'The expression is not a well-formed expression: ".." is not a number');
  await refused('integral-calculator', { expression: 'x+*2' }, 'The expression is not a well-formed expression: "+*" has two operators with no value between them');
  await refused('limit-calculator', { expression: '(x', approaches: '0' }, 'The expression is not a well-formed expression: a "(" is never closed');
  await refused('simplify-expression', { expression: '1/0' }, 'The expression is undefined: it divides by zero');
  await refused('derivative-calculator', { expression: '1/x', at: '0' }, 'The derivative, -1/x^2, is not defined at x = 0: it divides by zero there');
});

test('probability-calculator asks for P(A) when it is blank', async () => {
  for (const pA of ['', '   ', '\n\n']) await assert.rejects(call('probability-calculator', { pA }), /^ToolError: "pA" is empty/);
});

test('zip-create refuses a path longer than a ZIP entry can hold', async () => {
  const file = { name: 'a.txt', type: 'text/plain', bytes: new Uint8Array([1]) };
  await assert.rejects(call('zip-create', { inputs: [file], folder: 'abcdefghij'.repeat(10_000) }),
    /^ToolError: The path of "a\.txt" inside the archive would be 100,006 bytes; a ZIP entry's path can be at most 65,535 bytes \(UTF-8\), so shorten "folder" or the file name$/);
  const fits = await call('zip-create', { inputs: [file], folder: 'f'.repeat(65_535 - 6) });
  assert.equal((fits.data as { entries: { path: string }[] }).entries[0]!.path.length, 65_535);
});

test('pdf-linearize uses only the part of a password a PDF reader reads', async () => {
  const { pdfPassword } = await import('../src/engines/pdf/linearize.ts');
  assert.equal(pdfPassword('secret'), 'secret');
  assert.equal(pdfPassword('a'.repeat(200)), 'a'.repeat(127));
  assert.equal(pdfPassword('é'.repeat(100)), 'é'.repeat(63));
  const pdf = (await call('text-to-pdf', { input: 'hello' })).files![0]!;
  const out = await call('pdf-linearize', { input: pdf, password: 'abcdefghij'.repeat(10_000) });
  assert.equal((out.data as { linearized: boolean }).linearized, true);
});

test('large input is appended without spreading it into call arguments', async () => {
  // Each of these spread an input-sized list into push(...) or fromCodePoint(...), which overflows
  // the call stack past some 100,000 items.
  const n = 300_000;
  const list = JSON.stringify(Array.from({ length: n }, (_, i) => i));
  assert.equal(((await call('json-path', { input: list, path: '$[*]' })).data as { count: number }).count, n);
  const code = `\`\`\`\n${'x\n'.repeat(n)}\`\`\`\n`;
  assert.equal((await call('markdown-formatter', { input: code })).text.split('\n').filter((l) => l === 'x').length, n);
  const pre = `<pre>${'y\n'.repeat(n)}</pre>`;
  assert.equal((await call('html-to-markdown', { input: pre })).text.split('\n').filter((l) => l === 'y').length, n);
});
