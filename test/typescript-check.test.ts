import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { zipSync, strToU8 } from 'fflate';
import { formatDiagnostic } from '../src/engines/source/ts-check.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { parseDiagnostics, typescriptCheck } from '../src/node/typescript.ts';
import { runTool, UnsupportedError, type FileData } from '../src/registry.ts';
import { tools } from '../src/tools.ts';
import { examples } from '../src/examples/index.ts';
import { fixtures } from '../src/examples/fixtures.ts';
import { runExample } from '../src/selftest.ts';
import type { Platform } from '../src/platform.ts';
import { checkWith } from '../web/src/typescript-host.ts';

const tool = tools.find((t) => t.id === 'typescript-check')!;
const file = (name: string, text: string): FileData => ({ name, type: 'text/plain', bytes: strToU8(text) });
// The website's path, TypeScript 5.9 over files in memory, with its lib files read from the package.
const js59: Platform = {
  typescriptCheck: async (job) => {
    const ts = (await import('typescript-js')).default;
    const libDir = new URL('lib/', import.meta.resolve('typescript-js/package.json'));
    return checkWith(ts, (name) => readFile(new URL(name, libDir), 'utf8').catch(() => undefined), job);
  },
};
/**
 * Runs `work` with the system's temporary folder pointed at an empty one of the test's own, and gives what was left
 * in it. The shared one cannot be counted before and after: another run of these tests on the same machine makes
 * and removes folders of the same name there at the same moment, and a run that was stopped leaves one behind.
 */
async function leftBy<T>(work: () => Promise<T>): Promise<{ result: T; left: string[] }> {
  const own = await mkdtemp(join(tmpdir(), 'gruntkit-test-tmp-'));
  const keys = ['TMPDIR', 'TMP', 'TEMP'];
  const saved = keys.map((key) => process.env[key]);
  for (const key of keys) process.env[key] = own;
  try {
    assert.equal(tmpdir(), own);
    const result = await work();
    return { result, left: await readdir(own) };
  } finally {
    keys.forEach((key, i) => { if (saved[i] === undefined) delete process.env[key]; else process.env[key] = saved[i]; });
    await rm(own, { recursive: true, force: true });
  }
}

test('tsc output is read into file, line, column, code and message, with chained messages kept', () => {
  const output = [
    "src/a.ts(8,11): error TS2352: Conversion of type '{ a: number; }' to type '{ a: string; }' may be a mistake.",
    "  Types of property 'a' are incompatible.",
    "    Type 'number' is not comparable to type 'string'.",
    "error TS2318: Cannot find global type 'Array'.",
    'b.ts(1,1): error TS1005: \';\' expected.',
    '',
  ].join('\r\n');
  const found = parseDiagnostics(output);
  assert.deepEqual(found.map((d) => [d.file, d.line, d.column, d.code]), [['src/a.ts', 8, 11, 'TS2352'], [null, null, null, 'TS2318'], ['b.ts', 1, 1, 'TS1005']]);
  assert.equal(found[0]!.message, "Conversion of type '{ a: number; }' to type '{ a: string; }' may be a mistake.\n  Types of property 'a' are incompatible.\n    Type 'number' is not comparable to type 'string'.");
  assert.equal(formatDiagnostic(found[0]!).split('\n')[1], "    Types of property 'a' are incompatible.");
  assert.equal(formatDiagnostic(found[1]!), "error TS2318: Cannot find global type 'Array'.");
});

test('without a compiler the tool reports that it is unsupported', async () => {
  await assert.rejects(runTool(tool, { input: 'const a = 1;' }, {}), (error: unknown) => error instanceof UnsupportedError && /needs "typescriptCheck" support/.test(error.message));
});

test('a .zip project is checked in a temporary folder that is removed afterwards', async () => {
  const zip = zipSync({
    'app/src/index.ts': strToU8("import { add } from './math';\nimport { missing } from '../../outside';\nexport const four: string = add(2, 2);\n"),
    'app/src/math.ts': strToU8('export const add = (a: number, b: number): number => a + b;\n'),
    'app/tsconfig.json': strToU8('{}'),
  });
  const platform = await nodePlatform();
  const { result, left } = await leftBy(() => runTool(tool, { files: [{ name: 'app.zip', type: 'application/zip', bytes: zip }] }, platform));
  const data = result.data as { errors: number; files: string[]; diagnostics: { file: string; code: string; line: number }[] };
  assert.deepEqual(data.files, ['src/index.ts', 'src/math.ts']);
  // An import that climbs out of the project is never followed onto the disk.
  assert.deepEqual(data.diagnostics.map((d) => `${d.file}:${d.line} ${d.code}`), ['src/index.ts:2 TS2307', 'src/index.ts:3 TS2322']);
  assert.deepEqual(left, []);
});

test('options reach the compiler: lib, target, jsx and strict', async () => {
  const platform = await nodePlatform();
  const run = (args: Record<string, unknown>) => runTool(tool, args, platform).then((r) => r.data as { errors: number; diagnostics: { code: string }[] });
  assert.equal((await run({ input: 'const ok = [1, 2].at(-1);\n', target: 'es2015', lib: 'es2015' })).diagnostics[0]?.code, 'TS2550');
  assert.equal((await run({ input: 'const ok = [1, 2].at(-1);\n', target: 'es2022', lib: 'es2022' })).errors, 0);
  assert.ok((await run({ input: 'export const x = <div />;\n', jsx: 'react' })).diagnostics.some((d) => d.code === 'TS2874'), 'react mode wants React in scope');
  assert.equal((await run({ input: 'function f(a) { return a; }\n', strict: false })).errors, 0);
  await assert.rejects(runTool(tool, { input: 'let a = 1;', lib: 'es2022, nodom' }, platform), /^ToolError: "nodom" is not a TypeScript lib name; common ones: es2022, esnext, dom/);
  await assert.rejects(runTool(tool, { input: 'let a = 1;', lib: '../x' }, platform), /is not a library name/);
  await assert.rejects(runTool(tool, { input: 'x', files: [file('input.ts', 'y')] }, platform), /also named input\.ts/);
  await assert.rejects(runTool(tool, { files: [file('notes.md', '# hi')] }, platform), /notes\.md is not a TypeScript file/);
});

test('the compiler only ever gets paths inside its folder', async () => {
  await assert.rejects(typescriptCheck({ files: [{ path: '../escape.ts', text: '' }], compilerOptions: {} }), /unsafe job file path/);
  await assert.rejects(typescriptCheck({ files: [{ path: '/etc/x.ts', text: '' }], compilerOptions: {} }), /unsafe job file path/);
});

test('the website\'s TypeScript 5.9 passes the same worked examples as TypeScript 7', async () => {
  for (const [index, example] of examples['typescript-check']!.entries()) {
    assert.equal(await runExample(tool, example, js59), undefined, `example ${index}: ${example.title}`);
  }
});

test('both compilers give the same codes and positions on a mixed project', async () => {
  const project = [
    file('a.ts', "import { b } from './b';\nimport { c } from './c';\nexport const n: number = b;\nconst o = { a: 1 } as { a: string; b: { c: number } };\nfunction f(x) { return x.y; }\n"),
    file('b.ts', "export const b = 'text';\nlet u: undefined = null;\n"),
  ];
  const shape = async (platform: Platform) => {
    const data = (await runTool(tool, { files: project }, platform)).data as { diagnostics: { file: string; line: number; column: number; code: string }[] };
    return data.diagnostics.map((d) => `${d.file}:${d.line}:${d.column} ${d.code}`);
  };
  const native = await shape(await nodePlatform());
  assert.ok(native.length >= 4, native.join(', '));
  assert.deepEqual(await shape(js59), native);
});
