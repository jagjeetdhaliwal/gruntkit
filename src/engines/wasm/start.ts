// Starting the WebAssembly libraries behind `platform.libraries`, shared by the Node
// (src/node/libraries.ts) and browser (web/src/libraries.ts) sides. Each side finds
// the files its own way; what happens once a library's code and bytes are in hand
// is the same, and lives here.
import type { OpenCv, QpdfInstance } from '../../platform.ts';

/** An Emscripten module factory, as the libraries export it. */
export type EmscriptenFactory = (options: Record<string, unknown>) => Promise<unknown>;

/**
 * A fresh qpdf for one command, from its factory and the address of qpdf.wasm (a file path under
 * Node, a URL of this site's in a browser). This build has no hook for an already compiled module,
 * so each instance loads the file again; the browser's cache and Node's file cache keep that cheap.
 */
export async function startQpdf(factory: EmscriptenFactory, wasm: string): Promise<QpdfInstance> {
  const output: string[] = [];
  const print = (...parts: unknown[]) => { output.push(parts.map(String).join(' ')); };
  // This build ignores the print options and binds console.log and console.error as the module
  // starts (synchronously, inside the factory call), so they are swapped for that moment only.
  const { log, error } = console;
  let starting: Promise<unknown>;
  try {
    console.log = print;
    console.error = print;
    starting = factory({ noInitialRun: true, print, printErr: print, locateFile: () => wasm });
  } finally {
    console.log = log;
    console.error = error;
  }
  const instance = (await starting) as Omit<QpdfInstance, 'output'>;
  // Under Node an Emscripten program that exits sets process.exitCode, which would make the
  // whole command line (or test run) fail after qpdf merely reported a bad password.
  const host = (globalThis as { process?: { exitCode?: number | string } }).process;
  const callMain = instance.callMain.bind(instance);
  instance.callMain = (args) => {
    const kept = host?.exitCode;
    try {
      return callMain(args);
    } finally {
      if (host) host.exitCode = kept;
    }
  };
  return Object.assign(instance, { output });
}

/**
 * OpenCV.js once its runtime has started. Its module object is "thenable", which would make
 * a promise that resolves with it wait for ever; the `then` is removed once it is ready.
 */
export function opencvReady(cv: OpenCv): Promise<OpenCv> {
  return new Promise((resolve) => {
    const done = () => {
      if (Object.hasOwn(cv, 'then')) delete cv.then;
      resolve(cv);
    };
    if (typeof cv.Mat === 'function') done();
    else cv.onRuntimeInitialized = done;
  });
}

/** Remembers a library once it has started; a failed start is forgotten so that the next call tries again. */
export function once<T>(start: () => Promise<T>): () => Promise<T> {
  let started: Promise<T> | undefined;
  return () => (started ??= start().catch((error: unknown) => {
    started = undefined;
    throw error;
  }));
}
