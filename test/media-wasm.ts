// Loads the ffmpeg.wasm core (the file the website serves) in Node, so tests can
// run the media examples on it and compare with the system ffmpeg. Not a test file itself.
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import type { Media } from '../src/platform.ts';
import { coreMedia, fromModule, type CoreFactory } from '../web/src/media-core.ts';

export async function wasmMedia(onProgress?: (text: string) => void): Promise<Media | undefined> {
  let dir: string;
  try {
    // The package exports only its entry points; the ESM build sits beside the UMD one.
    dir = createRequire(import.meta.url).resolve('@ffmpeg/core').replace(/umd[\\/]ffmpeg-core\.js$/, 'esm/');
  } catch {
    return undefined;
  }
  // The core is built for browsers and workers; these are the two globals it reads at start-up.
  const scope = globalThis as Record<string, unknown>;
  scope.self ??= globalThis;
  scope.location ??= { href: pathToFileURL(dir).href };
  const factory = (await import(pathToFileURL(`${dir}ffmpeg-core.js`).href)).default as CoreFactory;
  const module = await WebAssembly.compile(await readFile(`${dir}ffmpeg-core.wasm`));
  return coreMedia(fromModule(factory, module), onProgress);
}
