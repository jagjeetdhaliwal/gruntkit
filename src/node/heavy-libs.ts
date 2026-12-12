// How the heavier converters' libraries load in Node, inside heavy-worker.ts. The npm ones
// (assimpjs, occt-import-js, @jitsi/rnnoise-wasm, spessasynth_core) are used from beside
// Gruntkit or fetched on first use (on-demand.ts); LibreDWG and the SoundFont are pinned
// files from gruntkit.com (vendor-files.ts), as are the AI audio models, which run on onnxruntime-web
// (audio-ai.ts).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rnnoiseFactory, type AssimpLib, type Factory, type HeavyLibs, type LibreDwgLib, type OcctLib, type SpessaSynth } from '../engines/heavy/jobs.ts';
import { LIBREDWG_FILES, LIBREDWG_VERSION, SOUNDFONT_FILE } from '../engines/heavy/vendor.ts';
import { nodeOrt } from './audio-ai.ts';
import { importOnDemand, resolveOnDemand } from './on-demand.ts';
import { vendorBytes, vendorCacheDir } from './vendor-files.ts';

const quiet = { print: () => {}, printErr: () => {} };

export const nodeHeavyLibs: HeavyLibs = {
  async assimp() {
    const factory = (await importOnDemand<{ default: Factory<AssimpLib> }>('assimpjs')).default;
    return factory({ ...quiet });
  },
  async occt() {
    const factory = (await importOnDemand<{ default: Factory<OcctLib> }>('occt-import-js')).default;
    return factory({ ...quiet });
  },
  async rnnoise() {
    const glue = fileURLToPath((await resolveOnDemand('@jitsi/rnnoise-wasm/dist/rnnoise.js', (s) => import.meta.resolve(s))).url);
    const [code, wasm] = await Promise.all([readFile(glue, 'utf8'), readFile(join(glue, '..', 'rnnoise.wasm'))]);
    return rnnoiseFactory(code)({ wasmBinary: wasm, ...quiet });
  },
  spessasynth: () => importOnDemand<SpessaSynth>('spessasynth_core'),
  soundfont: () => vendorBytes(SOUNDFONT_FILE, 'the General MIDI SoundFont (FluidR3Mono, MIT)'),
  ort: nodeOrt,
  vendorFile: (file, what) => vendorBytes(file, what),
  progress: () => {},
  async libredwg() {
    const about = `LibreDWG ${LIBREDWG_VERSION} (GPL-3.0-or-later, not bundled with Gruntkit)`;
    const [glue, wasm] = await Promise.all([vendorBytes(LIBREDWG_FILES.glue, about), vendorBytes(LIBREDWG_FILES.wasm, about)]);
    // The glue is an ES module; it is imported from a checked copy named .mjs so Node reads it as one.
    const dir = vendorCacheDir(LIBREDWG_FILES.glue);
    const path = join(dir, `libredwg-web.${LIBREDWG_FILES.glue.sha256.slice(0, 12)}.mjs`);
    const verified = existsSync(path) && createHash('sha256').update(await readFile(path)).digest('hex') === LIBREDWG_FILES.glue.sha256;
    if (!verified) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(path, glue);
    }
    const factory = (await import(pathToFileURL(path).href) as { default: Factory<LibreDwgLib> }).default;
    return factory({ wasmBinary: wasm, ...quiet });
  },
};
