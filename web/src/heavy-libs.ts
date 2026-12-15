// How the heavier converters' libraries load in the browser, inside heavy-worker.ts. Each is
// fetched only when a job first needs it, with its download progress reported:
//   - assimpjs (MIT) and occt-import-js (LGPL-2.1): their Emscripten glue and WebAssembly are
//     files of this site's own, emitted as released (never bundled into the site's code);
//   - RNNoise (@jitsi/rnnoise-wasm, Apache-2.0; RNNoise is BSD-3-Clause) likewise;
//   - spessasynth_core (Apache-2.0), bundled into this worker;
//   - LibreDWG (GPL-3.0-or-later) and the FluidR3Mono SoundFont (MIT), from /vendor/ (R2), each
//     checked against the SHA-256 pinned in src/engines/heavy/vendor.ts before use;
//   - ONNX Runtime (onnxruntime-web, MIT) for the AI audio tools (audio-ai-ort.ts), whose models come
//     from /vendor/ too, pinned in src/engines/audio-ai/models.ts.
import assimpJs from 'assimpjs/dist/assimpjs.js?url';
import assimpWasm from 'assimpjs/dist/assimpjs.wasm?url';
import occtJs from 'occt-import-js/dist/occt-import-js.js?url';
import occtWasm from 'occt-import-js/dist/occt-import-js.wasm?url';
import rnnoiseJs from '@jitsi/rnnoise-wasm/dist/rnnoise.js?url';
import rnnoiseWasm from '@jitsi/rnnoise-wasm/dist/rnnoise.wasm?url';
import { UnsupportedError } from '../../src/errors.ts';
import { commonJsFactory, rnnoiseFactory, type AssimpLib, type Factory, type HeavyLibs, type LibreDwgLib, type OcctLib, type SpessaSynth } from '../../src/engines/heavy/jobs.ts';
import { LIBREDWG_FILES, SOUNDFONT_FILE, vendorPath, type VendorFile } from '../../src/engines/heavy/vendor.ts';
import { imported, unavailable } from '../../src/load-failure.ts';
import { browserOrt } from './audio-ai-ort.ts';
import { download, megabytes } from './download.ts';

const quiet = { print: () => {}, printErr: () => {} };

/** Fetches a file, telling the page how far the download has got. */
async function fetchWithProgress(url: string, what: string, progress: (text: string) => void, gzip = false): Promise<Uint8Array> {
  try {
    const bytes = new Uint8Array(await download(new URL(url, self.location.href).href, { gzip, onProgress: (p) => progress(`Downloading ${what} (once): ${megabytes(p)}…`) }));
    progress(`Starting ${what}…`);
    return bytes;
  } catch (error) {
    throw unavailable(what, error);
  }
}

async function sha256(bytes: Uint8Array): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource)), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** A pinned file from /vendor/, refused unless it is exactly the file pinned. */
async function vendorFile(file: VendorFile, what: string, progress: (text: string) => void): Promise<Uint8Array> {
  const bytes = await fetchWithProgress(vendorPath(file), what, progress, file.served.endsWith('.gz'));
  if (bytes.length !== file.size || await sha256(bytes) !== file.sha256) {
    // A server without the file often answers with its own web page; say so rather than blame the file.
    const page = /^\s*<(!doctype|html)/i.test(new TextDecoder().decode(bytes.subarray(0, 64)));
    throw new UnsupportedError(page
      ? `${what} is not available on this server (a web page came back instead of ${file.name}); try again later`
      : `The ${file.name} this site served was not the expected file (its checksum differs), so it was not used; try again later`);
  }
  return bytes;
}

async function commonJs<T>(js: string, wasm: string, what: string, progress: (text: string) => void): Promise<T> {
  const [code, binary] = await Promise.all([fetchWithProgress(js, `${what} (code)`, () => {}), fetchWithProgress(wasm, what, progress)]);
  return commonJsFactory<T>(new TextDecoder().decode(code), js.replace(/^.*\//, ''))({ wasmBinary: binary, ...quiet });
}

export function browserHeavyLibs(progress: (text: string) => void): HeavyLibs {
  return {
    assimp: () => commonJs<AssimpLib>(assimpJs, assimpWasm, 'Assimp', progress),
    occt: () => commonJs<OcctLib>(occtJs, occtWasm, 'Open CASCADE', progress),
    async rnnoise() {
      const [code, wasm] = await Promise.all([fetchWithProgress(rnnoiseJs, 'RNNoise', () => {}), fetchWithProgress(rnnoiseWasm, 'RNNoise', () => {})]);
      return rnnoiseFactory(new TextDecoder().decode(code))({ wasmBinary: wasm, ...quiet });
    },
    async spessasynth() {
      progress('Loading the synthesiser…');
      try {
        return (await imported(import('spessasynth_core'))) as SpessaSynth;
      } catch (error) {
        throw unavailable('the synthesiser', error);
      }
    },
    soundfont: () => vendorFile(SOUNDFONT_FILE, 'the SoundFont', progress),
    ort: () => browserOrt((url, what) => fetchWithProgress(url, what, progress)),
    vendorFile: (file, what) => vendorFile(file, what, progress),
    progress,
    async libredwg() {
      const [glue, wasm] = await Promise.all([vendorFile(LIBREDWG_FILES.glue, 'LibreDWG (code)', () => {}), vendorFile(LIBREDWG_FILES.wasm, 'LibreDWG', progress)]);
      // The checked glue is an ES module; it is imported from a blob: URL of those exact bytes.
      const url = URL.createObjectURL(new Blob([glue as BlobPart], { type: 'text/javascript' }));
      try {
        const factory = (await import(/* @vite-ignore */ url) as { default: Factory<LibreDwgLib> }).default;
        // locateFile only names the file: the glue would otherwise resolve it against the blob: URL. The bytes come from wasmBinary.
        return await factory({ wasmBinary: wasm, locateFile: (name: string) => name, ...quiet });
      } finally {
        URL.revokeObjectURL(url);
      }
    },
  };
}
