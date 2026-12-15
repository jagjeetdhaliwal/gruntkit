// Builds the service worker (web/src/offline-sw.ts and the rules it imports) into one plain script, /sw.js, in the
// built site. scripts/prerender.ts calls it once the site's own files are built.
//
// A service worker is one script (a worker written as a module is not taken by every browser yet), so it is bundled
// apart from the site, as an IIFE. Its build name is a hash of its own code and of the names of every file in
// /assets/, which Vite names by their content: a build that changes any file the site serves gets a new worker
// (browsers compare /sw.js byte for byte), and so new cache names; two builds of the same source get the same bytes.
import { createHash } from 'node:crypto';
import { readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build, type Rollup } from 'vite';

const PLACEHOLDER = '__offline_build_name__';

/** Writes sw.js into the built site `dist` and returns the build name it carries. */
export async function buildServiceWorker(dist: URL): Promise<string> {
  const result = await build({
    configFile: false,
    logLevel: 'warn',
    publicDir: false,
    root: fileURLToPath(new URL('../web/', import.meta.url)),
    define: { __OFFLINE_BUILD__: JSON.stringify(PLACEHOLDER) },
    build: {
      write: false,
      minify: false,
      target: 'es2022',
      lib: { entry: fileURLToPath(new URL('../web/src/offline-sw.ts', import.meta.url)), formats: ['iife'], name: 'gruntkitOffline', fileName: () => 'sw.js' },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]) as Rollup.RollupOutput[];
  const chunk = outputs.flatMap((out) => out.output).find((item): item is Rollup.OutputChunk => item.type === 'chunk');
  if (!chunk || !chunk.code.includes(PLACEHOLDER)) throw new Error('build-sw: the service worker was not built, or does not carry its build name');
  const assets = readdirSync(new URL('assets/', dist)).sort();
  const name = createHash('sha256').update(chunk.code).update('\n').update(assets.join('\n')).digest('hex').slice(0, 12);
  writeFileSync(new URL('sw.js', dist), chunk.code.replaceAll(PLACEHOLDER, name));
  return name;
}
