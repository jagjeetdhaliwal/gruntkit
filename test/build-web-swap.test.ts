// scripts/build-web-swap.sh builds the site into web/dist-next and swaps it in for web/dist. Run here with the three
// programs it calls replaced by stand-ins, so only the swap is exercised: on a fresh checkout, which has no web/dist
// yet (it once left the build in web/dist-next and reported success), and over an earlier build.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('the swap build leaves the new site in web/dist, with or without an earlier build there', () => {
  const root = mkdtempSync(join(tmpdir(), 'gruntkit-swap-'));
  try {
    mkdirSync(join(root, 'scripts'));
    mkdirSync(join(root, 'web'));
    mkdirSync(join(root, 'bin'));
    cpSync(new URL('../scripts/build-web-swap.sh', import.meta.url), join(root, 'scripts/build-web-swap.sh'));
    // `npx vite build` writes the site; `npm run catalog` and the prerender have nothing to do here.
    const stand = (name: string, body: string) => { writeFileSync(join(root, 'bin', name), `#!/bin/sh\n${body}\n`); chmodSync(join(root, 'bin', name), 0o755); };
    stand('npm', 'exit 0');
    stand('node', 'exit 0');
    stand('npx', 'mkdir -p web/dist-next && echo "build $BUILD" > web/dist-next/index.html');
    const build = (name: string) => execFileSync('/bin/sh', [join(root, 'scripts/build-web-swap.sh')], { env: { PATH: `${join(root, 'bin')}:/usr/bin:/bin`, BUILD: name }, stdio: 'pipe' });
    const built = () => readFileSync(join(root, 'web/dist/index.html'), 'utf8').trim();

    build('one');
    assert.equal(built(), 'build one');
    assert.equal(existsSync(join(root, 'web/dist-next')), false);

    writeFileSync(join(root, 'web/dist/left-over.html'), 'from the build before');
    build('two');
    assert.equal(built(), 'build two');
    assert.equal(existsSync(join(root, 'web/dist/left-over.html')), false, 'the earlier build is replaced whole');
    assert.equal(existsSync(join(root, 'web/dist-next')), false);
    assert.equal(existsSync(join(root, 'web/dist-old')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
