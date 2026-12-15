// A tool that needs a program on the machine (FFmpeg) says so with `needs`. Its description ends with the sentence
// about it for whoever runs the tool themselves (the command line, the MCP server, catalog.json, llms.txt); the
// website brings its own FFmpeg, so a page shows the description without the sentence. Search finds the same
// tools either way.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildCatalog, buildLlmsTxt } from '../src/catalog.ts';
import { NEED_NOTES, pageBlurb, withNeed } from '../src/needs.ts';
import { defineTool } from '../src/registry.ts';
import { searchScored } from '../src/search.ts';
import { tools } from '../src/tools.ts';
import { listed, type Index } from '../web/src/index-rows.ts';

const needing = tools.filter((tool) => tool.needs);

test('a tool that needs FFmpeg says so once, at the end of its description, and only such a tool does', () => {
  assert.ok(needing.length >= 60, `${needing.length} tools need FFmpeg`);
  for (const tool of tools) {
    const note = NEED_NOTES.ffmpeg;
    if (tool.needs) {
      assert.ok(tool.description.endsWith(` ${note}`), tool.id);
      assert.equal(tool.description.split(note).length, 2, `${tool.id} says it once`);
      assert.equal(tool.category, 'media', tool.id);
    } else {
      // Written by hand, the sentence would stay on the tool's page.
      assert.ok(!/needs ffmpeg|installed on the system/i.test(tool.description), `${tool.id} says it needs FFmpeg without needs: 'ffmpeg'`);
    }
  }
});

test('a page says what the tool does without the sentence for the command line', () => {
  for (const tool of needing) {
    const blurb = pageBlurb(tool);
    assert.ok(!blurb.includes('FFmpeg (the CLI'), tool.id);
    assert.match(blurb, /[.!?)]$/, `${tool.id} still ends as a sentence`);
    assert.equal(withNeed(blurb, tool.needs), tool.description, tool.id);
  }
  const plain = tools.find((tool) => !tool.needs)!;
  assert.equal(pageBlurb(plain), plain.description);
  // A description that does not end with the sentence is left whole, whatever it is marked with.
  assert.equal(pageBlurb({ description: 'Trim a clip.', needs: 'ffmpeg' }), 'Trim a clip.');
  const made = defineTool(needing[0]!.engine, { id: 'x', name: 'X', category: 'media', description: 'Trim a clip.', needs: 'ffmpeg' });
  assert.equal(made.description, `Trim a clip. ${NEED_NOTES.ffmpeg}`);
  assert.equal(pageBlurb(made), 'Trim a clip.');
});

test('the catalog and llms.txt keep the sentence, and the list the website searches does not', () => {
  const catalog = buildCatalog();
  for (const tool of needing) assert.ok(catalog.tools.find((each) => each.id === tool.id)!.description.endsWith(NEED_NOTES.ffmpeg), tool.id);
  assert.ok(buildLlmsTxt().includes('FFmpeg'));
  const index = listed(JSON.parse(readFileSync(new URL('../web/src/generated/tools-index.json', import.meta.url), 'utf8')) as Index);
  assert.equal(index.filter((each) => each.needs === 'ffmpeg').length, needing.length);
  for (const each of index) assert.ok(!each.description.includes(NEED_NOTES.ffmpeg), each.id);
});

test('search finds the same tools, in the same order, whether or not the description given ends with the sentence', () => {
  const forPages = tools.map((tool) => ({ id: tool.id, name: tool.name, description: pageBlurb(tool), category: tool.category, keywords: tool.keywords, needs: tool.needs }));
  for (const query of ['ffmpeg', 'needs ffmpeg', 'ffmpeg trim', 'installed', 'cli', 'system', 'trim audio', 'video to gif', 'compress video', 'json']) {
    const asked = (list: readonly { id: string; name: string; description: string }[]) => searchScored(list, query, { limit: 200 }).map((match) => `${match.entry.id} ${match.score.toFixed(3)}`);
    assert.deepEqual(asked(forPages), asked(tools), query);
  }
  assert.ok(searchScored(forPages, 'ffmpeg', { limit: 200 }).length >= needing.length);
});
