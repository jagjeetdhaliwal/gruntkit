import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer, type ViteDevServer } from 'vite';
import { aliases } from '../src/aliases.ts';
import { COMMON_JOBS, HEAVY, SECTIONS, listedIds, placeOf } from '../src/taxonomy.ts';
import { tools } from '../src/tools.ts';

// The browser apps can only be loaded through Vite, as scripts/prerender.ts does.
let server: ViteDevServer;
let appIds: string[] = [];
let appCategories: [string, string][] = [];
before(async () => {
  server = await createServer({ root: 'web', logLevel: 'error', server: { middlewareMode: true }, appType: 'custom' });
  const { apps } = (await server.ssrLoadModule('/src/apps/index.ts')) as { apps: { id: string; category: string }[] };
  appIds = apps.map((app) => app.id);
  appCategories = apps.map((app) => [app.id, app.category]);
});
after(() => server?.close());

test('every tool and every browser app is in exactly one job group', () => {
  const listed = listedIds();
  const seen = new Map<string, number>();
  for (const id of listed) seen.set(id, (seen.get(id) ?? 0) + 1);
  assert.deepEqual([...seen].filter(([, count]) => count > 1).map(([id]) => id), [], 'listed more than once');
  const known = new Set([...tools.map((tool) => tool.id), ...appIds]);
  assert.ok(appIds.length > 30);
  assert.deepEqual([...known].filter((id) => !seen.has(id)).sort(), [], 'not listed');
  assert.deepEqual(listed.filter((id) => !known.has(id)), [], 'listed but not a tool or app');
});

test('no section or group is empty, and ids and slugs are unique', () => {
  const slugs = SECTIONS.map((section) => section.slug);
  assert.equal(new Set(slugs).size, slugs.length);
  for (const section of SECTIONS) {
    assert.ok(section.groups.length > 0, section.slug);
    const groupIds = section.groups.map((group) => group.id);
    assert.equal(new Set(groupIds).size, groupIds.length, `${section.slug} group ids`);
    for (const group of section.groups) {
      assert.ok(group.items.length > 0, `${section.slug}/${group.id} is empty`);
      for (const item of group.items) assert.match(item.id, /^[a-z0-9-]+$/, `${section.slug}/${group.id}: ${item.id}`);
    }
  }
});

test('each section holds the tools and apps of its registry category', () => {
  for (const tool of tools) assert.equal(placeOf(tool.id)?.section.category, tool.category, tool.id);
  for (const [id, category] of appCategories) assert.equal(placeOf(id)?.section.category, category, id);
});

test('category pages do not clash with tool, app or alias addresses', () => {
  const taken = new Set([...tools.map((tool) => tool.id), ...appIds, ...aliases.map((alias) => alias.id)]);
  for (const section of SECTIONS) assert.ok(!taken.has(section.slug), section.slug);
});

test('featured, common-job and heavy ids name real pages', () => {
  const pages = new Set([...tools.map((tool) => tool.id), ...appIds, ...aliases.map((alias) => alias.id)]);
  for (const section of SECTIONS) for (const featured of section.featured) assert.ok(pages.has(featured.id), `${section.slug}: ${featured.id}`);
  for (const job of COMMON_JOBS) assert.ok(pages.has(job.id), job.id);
  for (const id of HEAVY) assert.ok(tools.some((tool) => tool.id === id), id);
});
