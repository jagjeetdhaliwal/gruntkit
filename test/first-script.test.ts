// What a page's first script reaches by plain imports. Every plain import ends up in front of the page: the
// bundler puts it in the file that imports it, or makes that file wait for another. So the script a page starts
// with (web/src/main.ts) and the frame of a tool's page (web/src/tool-page.ts) must reach none of the catalogue (the
// list of every page: web/src/catalogue.ts), which is fetched after the page is drawn, and no app or tool may reach
// the whole registry (src/tools.ts): the 3D model viewer once did, and opening it fetched 5 MB of script, every
// tool on the site. test/browser/site.spec.ts weighs what a built tool page asks for; this reads the source, so
// it needs no build and no browser, and names the import that did it.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';

const root = resolve(import.meta.dirname, '..');
/** An import or re-export that is still there once types are erased: `import type` and `export type` are not. */
const PLAIN = /^[ \t]*(?:import|export)\s+(?!type\b)(?:[^'"]*?\sfrom\s+)?['"](\.[^'"]+)['"]/gm;

const read = new Map<string, string[]>();
/** The files `file` imports plainly, as paths from the repository's root. A `import('…')` is a fetch for later, and is not followed. */
function importsOf(file: string): string[] {
  if (!read.has(file)) {
    const source = file.endsWith('.ts') && existsSync(join(root, file)) ? readFileSync(join(root, file), 'utf8') : '';
    read.set(file, [...source.matchAll(PLAIN)].map((match) => relative(root, join(root, dirname(file), match[1]!.replace(/\?.*$/, '')))));
  }
  return read.get(file)!;
}

/** Everything `start` reaches by plain imports, each with the chain of imports that leads to it. */
function reached(start: string): Map<string, string[]> {
  const chains = new Map<string, string[]>([[start, [start]]]);
  const queue = [start];
  for (let file = queue.shift(); file; file = queue.shift()) {
    for (const next of importsOf(file)) {
      if (chains.has(next)) continue;
      chains.set(next, [...chains.get(file)!, next]);
      queue.push(next);
    }
  }
  return chains;
}

/** The catalogue's own modules and data: fetched together, after the first page is drawn. */
const CATALOGUE = [
  'src/aliases.ts', 'src/taxonomy.ts', 'src/search.ts',
  'web/src/catalogue.ts', 'web/src/catalogue-views.ts', 'web/src/entries.ts', 'web/src/related.ts', 'web/src/search-rank.ts',
  'web/src/generated/tools-index.json', 'web/src/generated/apps-index.json',
];
const REGISTRY = 'src/tools.ts';

/** The chains by which `start` reaches any of `kept`, as text: empty when it reaches none. */
const waysTo = (start: string, kept: string[]): string[] => {
  const chains = reached(start);
  return kept.filter((file) => chains.has(file)).map((file) => chains.get(file)!.join(' -> '));
};

test('the reading of imports sees a plain import, a re-export and a side-effect import, and leaves out types and fetches for later', () => {
  const found = (source: string) => [...source.matchAll(PLAIN)].map((match) => match[1]);
  assert.deepEqual(found("import { a } from './a.ts';\nimport b, { type C } from '../b.ts';\nimport './draws.ts';\nexport { d } from './d.ts';\nexport * from './e.ts';\nimport {\n  f,\n  g,\n} from './f.ts';"),
    ['./a.ts', '../b.ts', './draws.ts', './d.ts', './e.ts', './f.ts']);
  assert.deepEqual(found("import type { A } from './a.ts';\nexport type { B } from './b.ts';\nconst c = await import('./c.ts');\n// import { d } from './d.ts';\nexport const e = 'from ./e.ts';"), []);
  // The catalogue is made of the files named here, and the script a page starts with does fetch it later.
  assert.deepEqual(waysTo('web/src/catalogue.ts', CATALOGUE).length, CATALOGUE.length);
  assert.match(readFileSync(join(root, 'web/src/catalogue-load.ts'), 'utf8'), /import\('\.\/catalogue\.ts'\)/);
  assert.ok(reached('web/src/main.ts').has('web/src/catalogue-load.ts'));
});

test('the script a page starts with reaches none of the catalogue, no app and no tool page frame by a plain import', () => {
  assert.deepEqual(waysTo('web/src/main.ts', [...CATALOGUE, REGISTRY, 'web/src/apps/index.ts', 'web/src/tool-page.ts']), []);
});

test('the frame of a tool’s page reaches none of the catalogue by a plain import', () => {
  assert.deepEqual(waysTo('web/src/tool-page.ts', [...CATALOGUE, REGISTRY]), []);
});

test('no app, and no file of tools, reaches the whole registry or the catalogue by a plain import', () => {
  const files = [
    ...readdirSync(join(root, 'web/src/apps')).filter((name) => name.endsWith('.ts')).map((name) => `web/src/apps/${name}`),
    ...readdirSync(join(root, 'src/tools')).filter((name) => name.endsWith('.ts')).map((name) => `src/tools/${name}`),
  ];
  assert.ok(files.length > 100, 'apps and files of tools were found');
  assert.deepEqual(files.flatMap((file) => waysTo(file, [...CATALOGUE, REGISTRY])), []);
});
