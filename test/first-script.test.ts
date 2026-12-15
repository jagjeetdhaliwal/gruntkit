// What a page's first script reaches by plain imports. Every plain import ends up in front of the page: the
// bundler puts it in the file that imports it, or makes that file wait for another. So the script a page starts
// with (web/src/main.ts) and the frame of a tool's page (web/src/tool-page.ts) must reach none of the catalogue (the
// list of every page: web/src/catalogue.ts), which is fetched after the page is drawn, and no app or tool may reach
// the whole registry (src/tools.ts): the 3D model viewer once did, and opening it fetched 5 MB of script, every
// tool on the site. An app's page must reach its own app and no other: the frame of an app's page
// (web/src/app-page.ts) none of a tool's, and a file of apps no other file of apps. test/browser/site.spec.ts
// weighs what a built page asks for; this reads the source, so it needs no build and no browser, and names the
// import that did it.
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

/** The build's list of every app (scripts/load-apps.ts reads it): a plain import of it puts every app it loads in front of the page. */
const EVERY_APP = 'web/src/apps/index.ts';
/** What an app's page is made of besides the app: its frame, and the short list of which file holds which app. */
const APP_FRAME = ['web/src/app-page.ts', 'web/src/app-files.ts'];
/** The files of web/src/apps/ the site fetches an app from, as app-files.ts names them. */
const APP_FILES = [...readFileSync(join(root, 'web/src/app-files.ts'), 'utf8').matchAll(/import\('\.\/apps\/([a-z-]+)\.ts'\)/g)].map((match) => `web/src/apps/${match[1]}.ts`);

test('the script a page starts with reaches none of the catalogue, no app, no list of apps and no page frame by a plain import', () => {
  assert.deepEqual(waysTo('web/src/main.ts', [...CATALOGUE, REGISTRY, EVERY_APP, 'web/src/tool-page.ts', ...APP_FRAME, ...APP_FILES]), []);
  // It does fetch each of them later.
  const main = readFileSync(join(root, 'web/src/main.ts'), 'utf8');
  for (const later of ['./tool-page.ts', './app-page.ts', './app-files.ts']) assert.ok(main.includes(`import('${later}')`), later);
});

test('the frame of an app’s page reaches none of a tool’s page, the tools’ notes, the catalogue or any app by a plain import', () => {
  for (const file of APP_FRAME) {
    assert.deepEqual(waysTo(file, [...CATALOGUE, REGISTRY, EVERY_APP, 'web/src/tool-page.ts', 'web/src/notices.ts', 'web/src/platform.ts', ...APP_FILES]), [], file);
  }
});

test('a file of apps reaches no other file of apps by a plain import, so an app’s page fetches that app’s code and no other app’s', () => {
  assert.ok(APP_FILES.length > 30, 'the files of apps were read from web/src/app-files.ts');
  for (const file of APP_FILES) assert.ok(existsSync(join(root, file)), file);
  // The PDF studio is the editor and the page organiser in one page, so the editors' file needs the organiser's.
  const SHARED: Record<string, string[]> = { 'web/src/apps/pdf-edit.ts': ['web/src/apps/pdf-organize.ts'] };
  const others = (file: string) => APP_FILES.filter((other) => other !== file && !SHARED[file]?.includes(other));
  assert.deepEqual(APP_FILES.flatMap((file) => waysTo(file, [...others(file), EVERY_APP])), []);
  // The exception is still needed: the day the editors stop importing the organiser, this fails and it goes.
  assert.equal(waysTo('web/src/apps/pdf-edit.ts', ['web/src/apps/pdf-organize.ts']).length, 1);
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
