// Which file of web/src/apps/ holds each browser app. The site fetches one file for an app's page
// (web/src/app-files.ts) and is told which by the build (scripts/load-apps.ts reads web/src/apps/index.ts), so the
// two lists must name the same files and every app must be in the file it is listed under. The apps' code does not
// load outside a browser, so the files are read as source here; test/browser/site.spec.ts opens every app's page.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { appIdsIn, loadApps } from '../scripts/load-apps.ts';
import { listed, type Index } from '../web/src/index-rows.ts';

const apps = await loadApps();

test('every app is listed once, under a file of web/src/apps/ that the site fetches', () => {
  assert.ok(apps.length > 80, `${apps.length} apps`);
  assert.equal(new Set(apps.map((app) => app.id)).size, apps.length);
  const fetched = new Set([...readFileSync(new URL('../web/src/app-files.ts', import.meta.url), 'utf8').matchAll(/import\('\.\/apps\/([a-z-]+)\.ts'\)/g)].map((match) => match[1]!));
  const files = new Set(apps.map((app) => app.file));
  assert.deepEqual([...files].sort(), [...fetched].sort());
  for (const file of files) assert.ok(existsSync(new URL(`../web/src/apps/${file}.ts`, import.meta.url)), file);
  // The site reads the same answer from the index the catalog script writes.
  const index = listed(JSON.parse(readFileSync(new URL('../web/src/generated/apps-index.json', import.meta.url), 'utf8')) as Index);
  assert.deepEqual(index.map(({ id, group }) => [id, group]), apps.map((app) => [app.id, app.file]));
});

test('an app is found in its own file, whether it says its id there or is made from a -meta.ts file, and in no other', () => {
  // Said in the file; made from clocks-meta.ts; made from meta.ts, which describes apps of ten files.
  assert.ok(appIdsIn('timers').has('stopwatch'));
  assert.ok(appIdsIn('clocks').has('alarm-clock'));
  assert.ok(appIdsIn('latex').has('latex-editor'));
  assert.ok(!appIdsIn('timers').has('alarm-clock'));
  assert.ok(!appIdsIn('photo').has('latex-editor'));
  // Each app is in the file it is listed under, and that is the only file of apps that holds it.
  const held = new Map([...new Set(apps.map((app) => app.file))].map((file) => [file, appIdsIn(file)]));
  for (const app of apps) assert.deepEqual([...held].filter(([, ids]) => ids.has(app.id)).map(([file]) => file), [app.file], app.id);
});
