// scripts/build-web-swap.sh builds into web/dist-next and then swaps it in for web/dist. The swap is run here as
// the script writes it (its lines after the build), in a scratch folder: over a site built before, and in a fresh
// checkout or worktree, which has no web/dist to move aside and used to stop the script at that step.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const script = readFileSync(new URL('../scripts/build-web-swap.sh', import.meta.url), 'utf8');
const built = 'GRUNTKIT_DIST=dist-next node scripts/prerender.ts\n';
assert.ok(script.includes(built), 'the script builds into web/dist-next before it swaps');
const swap = `set -e\n${script.slice(script.indexOf(built) + built.length)}`;

function swapIn(before: Record<string, string>): string {
  const folder = mkdtempSync(join(tmpdir(), 'gruntkit-swap-'));
  try {
    for (const [path, text] of Object.entries(before)) {
      mkdirSync(join(folder, path, '..'), { recursive: true });
      writeFileSync(join(folder, path), text);
    }
    execFileSync('sh', ['-c', swap], { cwd: folder, stdio: 'pipe' });
    for (const left of ['web/dist-next', 'web/dist-old']) assert.ok(!existsSync(join(folder, left)), `${left} is gone after the swap`);
    return readFileSync(join(folder, 'web/dist/index.html'), 'utf8');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

test('the new build replaces the one before it', () => {
  assert.equal(swapIn({ 'web/dist/index.html': 'old', 'web/dist/gone.html': 'old', 'web/dist-next/index.html': 'new' }), 'new');
});

test('a first build, with no web/dist yet, is put in place', () => {
  assert.equal(swapIn({ 'web/dist-next/index.html': 'new' }), 'new');
});

test('a web/dist-old left by a build that was stopped does not get in the way', () => {
  assert.equal(swapIn({ 'web/dist-old/index.html': 'older', 'web/dist/index.html': 'old', 'web/dist-next/index.html': 'new' }), 'new');
});
