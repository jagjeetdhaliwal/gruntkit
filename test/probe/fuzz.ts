// Generated cases for every tool, from its parameter definitions and worked examples: each starts from a
// valid example and changes one argument to something empty, huge, malformed or of the wrong kind. A
// good tool answers or refuses with a clear message; it never crashes, hangs, runs out of memory, or
// prints NaN or undefined. Online parameters are never switched on.
import { examples } from '../../src/examples/index.ts';
import type { Param, Tool } from '../../src/registry.ts';
import type { ProbeCase } from './types.ts';

const STRINGS: [string, unknown][] = [
  ['empty', ''],
  ['spaces', '   \t  '],
  ['newlines', '\n\n\r\n'],
  ['long', { repeat: 'abcdefghij', times: 10_000 }],
  ['long-line-of-digits', { repeat: '9', times: 50_000 }],
  ['unicode', 'Ž𝔘 é‮مرحبا🙂👩‍👩‍👧 ́'],
  ['nul', 'a\u0000b'],
  ['lone-surrogate', 'x\uD800y'],
  ['number-like', '-1e309'],
  ['json-broken', '{"a": [1, 2'],
  ['html', '<script>alert(1)</script><b>'],
  ['path', '../../../etc/passwd'],
];
const NUMBERS: [string, unknown][] = [
  ['zero', 0], ['negative', -1], ['fraction', 0.5], ['tiny', 1e-300], ['huge', 1e308], ['unsafe-integer', 2 ** 53 + 1],
  ['negative-huge', -1e308], ['text', 'abc'], ['text-number', '12abc'], ['overflow', '1e999'],
];
const BOOLEANS: [string, unknown][] = [['word', 'maybe'], ['number', 2]];

function fileMutations(name: string, accept: readonly string[] | undefined, fixture: string | undefined): [string, unknown][] {
  const ext = accept?.find((a) => a.startsWith('.')) ?? (name.includes('.') ? `.${name.split('.').pop()}` : '.bin');
  const list: [string, unknown][] = [
    ['empty-file', { file: { name: `empty${ext}`, text: '' } }],
    ['text-as-file', { file: { name: `notes${ext}`, text: 'this is not really that kind of file\n' } }],
    ['random-bytes', { file: { name: `noise${ext}`, random: 4096, seed: 7 } }],
    ['one-byte', { file: { name: `one${ext}`, hex: '00' } }],
  ];
  if (fixture) {
    list.push(['truncated-half', { fromFixture: fixture, truncate: 0.5 }]);
    list.push(['truncated-head', { fromFixture: fixture, keepBytes: 24 }]);
    list.push(['corrupted', { fromFixture: fixture, corrupt: { seed: 3, bytes: 64 } }]);
    list.push(['wrong-name', { fromFixture: fixture, rename: 'renamed.weird-extension' }]);
  }
  return list;
}

const fixtureOf = (value: unknown): string | undefined => {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === 'object' && first !== null && 'fixture' in first ? String((first as { fixture: string }).fixture) : undefined;
};

function mutations(key: string, param: Param, base: unknown): [string, unknown][] {
  switch (param.type) {
    case 'string': case 'text': return STRINGS;
    case 'number': return NUMBERS;
    case 'boolean': return BOOLEANS;
    case 'enum': return [['unknown-value', 'zz-not-a-choice'], ['empty', ''], ['upper-case', (param.values?.[0] ?? 'x').toUpperCase()]];
    case 'file': {
      const list = fileMutations(key, param.accept, fixtureOf(base));
      if (param.multiple) list.push(['no-files', []]);
      return param.multiple ? list.map(([name, value]) => [name, Array.isArray(value) ? value : [value]]) : list;
    }
  }
}

/** Arguments that switch on something that sends data out. */
export const online = (tool: Tool, args: Record<string, unknown>) => Object.entries(args).some(([key, value]) => tool.params[key]?.online && value);

/** The generated cases for one tool. Ids are stable from run to run, so findings can be followed. */
export function fuzzCases(tool: Tool): ProbeCase[] {
  const valid = (examples[tool.id] ?? []).filter((example) => example.expect.error === undefined && !online(tool, example.args));
  const base = valid[0]?.args ?? {};
  const cases: ProbeCase[] = [
    { id: 'no-arguments', kind: 'breaking', title: 'called with no arguments', args: {} },
    { id: 'unknown-argument', kind: 'breaking', title: 'an argument it does not have', args: { ...base, zzNotAParameter: 1 } },
  ];
  for (const [key, param] of Object.entries(tool.params)) {
    if (param.online) continue;
    cases.push({ id: `${key}:missing`, kind: 'edge', title: `${key} left out`, args: Object.fromEntries(Object.entries(base).filter(([k]) => k !== key)) });
    for (const [name, value] of mutations(key, param, base[key])) {
      cases.push({ id: `${key}:${name}`, kind: param.type === 'file' || name === 'empty' ? 'breaking' : 'edge', title: `${key} set to ${name.replace(/-/g, ' ')}`, args: { ...base, [key]: value } });
    }
  }
  // The other valid examples, as they are, catch tools that only fail on a second call in the same process.
  for (const [index, example] of valid.slice(1, 3).entries()) cases.push({ id: `example-again-${index + 1}`, kind: 'normal', title: example.title ?? `worked example ${index + 2}`, args: example.args, outcome: 'ok', fromExample: true });
  return cases;
}
