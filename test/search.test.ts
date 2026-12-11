// The weak-match rule the website uses to decide when to ask its search service.
import assert from 'node:assert/strict';
import test from 'node:test';
import { searchScored, searchTools, typedWords, weakMatches } from '../src/search.ts';
import { tools } from '../src/tools.ts';

const weak = (query: string) => weakMatches(searchScored(tools, query), query);

test('searchScored ranks like searchTools and keeps the unboosted score', () => {
  const boost = (id: string) => (id === 'pdf-split' ? 100 : 0);
  assert.deepEqual(searchScored(tools, 'pdf', { boost }).map((match) => match.entry.id), searchTools(tools, 'pdf', { boost }).map((tool) => tool.id));
  const [top] = searchScored(tools, 'pdf', { boost });
  assert.equal(top?.entry.id, 'pdf-split');
  assert.ok(top!.score < 100, 'the boost is not part of the score');
});

test('a query whose best match hits ids, names or keywords is strong', () => {
  for (const query of ['webp to png', 'merge pdf files', 'json to csv', 'extract audio from video', 'compress a photo']) assert.equal(weak(query), false, query);
});

test('no match, or a best match found mostly in descriptions, is weak', () => {
  for (const query of ['my holiday photo is too big to email', 'make my picture smaller', 'shrink a picture for my passport form', 'count words in text']) assert.equal(weak(query), true, query);
  assert.equal(weakMatches([], ''), true);
});

test('typedWords counts words as typed, split on spaces', () => {
  assert.equal(typedWords('  webp to  png '), 3);
  assert.equal(typedWords('webp-to-png'), 1);
  assert.equal(typedWords(''), 0);
});
