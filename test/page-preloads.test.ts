// The files a built page names for its script (scripts/page-preloads.ts), worked out from a small manifest of the
// shape Vite writes. test/browser/site.spec.ts and static.spec.ts hold the built pages to what their scripts ask for.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appFile, chunksOf, preloadsOf, preloadTags, toolFile, APP_FRAME, ENTRY, TOOL_FRAME, type Manifest } from '../scripts/page-preloads.ts';

// The script every page starts with, a tool frame and an app frame that share a heading, one file of tools with a
// chunk it shares with the first script and a library it fetches later, and one file of apps with two stylesheets.
const manifest: Manifest = {
  'index.html': { file: 'assets/index-AAAA.js', imports: ['_dom-AAAA.js'], css: ['assets/index-AAAA.css'] },
  '_dom-AAAA.js': { file: 'assets/dom-AAAA.js' },
  'src/tool-page.ts': { file: 'assets/tool-page-BBBB.js', imports: ['index.html', '_page-head-CCCC.js', '_registry-DDDD.js'] },
  'src/app-page.ts': { file: 'assets/app-page-EEEE.js', imports: ['index.html', '_page-head-CCCC.js'] },
  'src/app-files.ts': { file: 'assets/app-files-FFFF.js', imports: ['index.html'] },
  '_page-head-CCCC.js': { file: 'assets/page-head-CCCC.js', imports: ['index.html'] },
  '_registry-DDDD.js': { file: 'assets/registry-DDDD.js', imports: ['_dom-AAAA.js'] },
  '../src/tools/core.ts': { file: 'assets/core-GGGG.js', imports: ['_registry-DDDD.js', '_json-HHHH.js'], ...{ dynamicImports: ['_zip-IIII.js'] } },
  '_json-HHHH.js': { file: 'assets/json-HHHH.js', imports: ['_registry-DDDD.js'] },
  '_zip-IIII.js': { file: 'assets/zip-IIII.js' },
  'src/apps/timers.ts': { file: 'assets/timers-JJJJ.js', imports: ['_apps-dom-KKKK.js', 'index.html'], css: ['assets/timers-JJJJ.css'] },
  '_apps-dom-KKKK.js': { file: 'assets/apps-dom-KKKK.js', imports: ['index.html'], css: ['assets/apps-dom-KKKK.css', 'assets/index-AAAA.css'] },
};

test('a chunk is followed through its plain imports, each met once, and not through what it fetches later', () => {
  assert.deepEqual(chunksOf(manifest, ['../src/tools/core.ts']), ['../src/tools/core.ts', '_registry-DDDD.js', '_json-HHHH.js', '_dom-AAAA.js']);
  assert.deepEqual(chunksOf(manifest, [ENTRY]), ['index.html', '_dom-AAAA.js']);
});

test('a tool’s page names its frame, the tool’s file and what they import, and nothing the first script brought', () => {
  const { scripts, styles } = preloadsOf(manifest, [...TOOL_FRAME, toolFile('core')]);
  assert.deepEqual(scripts, ['/assets/tool-page-BBBB.js', '/assets/core-GGGG.js', '/assets/page-head-CCCC.js', '/assets/registry-DDDD.js', '/assets/json-HHHH.js']);
  assert.deepEqual(styles, []);
  // Not the first script or its own imports, which the page's script tag fetches, nor the library fetched on a click.
  for (const never of ['/assets/index-AAAA.js', '/assets/dom-AAAA.js', '/assets/zip-IIII.js']) assert.ok(!scripts.includes(never), never);
});

test('an app’s page names its frame, the list of the apps’ files, the app’s file and its stylesheets, each once', () => {
  const { scripts, styles } = preloadsOf(manifest, [...APP_FRAME, appFile('timers')]);
  assert.deepEqual(scripts, ['/assets/app-page-EEEE.js', '/assets/app-files-FFFF.js', '/assets/timers-JJJJ.js', '/assets/page-head-CCCC.js', '/assets/apps-dom-KKKK.js']);
  // The stylesheet every page already has is not named again.
  assert.deepEqual(styles, ['/assets/timers-JJJJ.css', '/assets/apps-dom-KKKK.css']);
  assert.ok(!scripts.some((file) => /tool-page|registry|core/.test(file)), 'none of a tool’s page');
});

test('the lines are written as Vite writes its own, and a stylesheet is fetched ahead without being applied', () => {
  assert.deepEqual(preloadTags({ scripts: ['/assets/a-1.js'], styles: ['/assets/a-1.css'] }), [
    '<link rel="modulepreload" crossorigin href="/assets/a-1.js">',
    '<link rel="preload" as="style" crossorigin href="/assets/a-1.css">',
  ]);
  assert.deepEqual(preloadTags({ scripts: [], styles: [] }), []);
});

test('a source file the build made no chunk for stops the build instead of leaving the page without its lines', () => {
  assert.throws(() => preloadsOf(manifest, [...TOOL_FRAME, toolFile('renamed')]), /no chunk for \.\.\/src\/tools\/renamed\.ts/);
  assert.throws(() => chunksOf({ 'a.ts': { file: 'assets/a.js', imports: ['_gone.js'] } }, ['a.ts']), /no chunk for _gone\.js/);
});
