// The Node side of the `fontTools` capability: Pyodide (downloaded once from npm if it is not installed
// beside Gruntkit; see on-demand.ts) in a worker thread that is stopped after FONTTOOLS_LIMIT_MS, with
// the fontTools wheel unpacked into it. The wheel comes from gruntkit.com once, checked against its
// pinned SHA-256 (see vendor-files.ts). Each conversion starts a fresh worker, about 2 seconds.
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { ToolError, UnsupportedError } from '../errors.ts';
import { FONTTOOLS_LIMIT_MS, FONTTOOLS_VERSION, FONTTOOLS_WHEEL, OTF_TO_TTF_PY, fontToolsError } from '../engines/design/fonttools.ts';
import type { FontTools } from '../platform.ts';
import { resolveOnDemand } from './on-demand.ts';
import { pinnedVendorFile, type PinnedFile } from './vendor-files.ts';

export const FONTTOOLS_FILE: PinnedFile = { set: 'fonttools', version: FONTTOOLS_VERSION, ...FONTTOOLS_WHEEL, about: `the fontTools ${FONTTOOLS_VERSION} wheel (MIT, 1.1 MB)` };

const CODE = `
const { parentPort, workerData } = require('node:worker_threads');
(async () => {
  const { loadPyodide } = await import(workerData.module);
  const py = await loadPyodide({ indexURL: workerData.indexURL, stdout: () => {}, stderr: () => {} });
  py.unpackArchive(workerData.wheel, 'wheel');
  await py.runPythonAsync(workerData.code);
  let result;
  try {
    result = py.globals.get('otf_to_ttf')(workerData.font, workerData.maxError);
  } catch (error) {
    return { python: String(error && error.message || error) };
  }
  const [bytes, glyphs] = result.toJs();
  result.destroy();
  return { bytes, glyphs };
})().then((value) => parentPort.postMessage({ ok: true, ...value }), (error) => parentPort.postMessage({ ok: false, message: String(error && error.message || error) }));
`;

type Reply = { ok: true; bytes?: Uint8Array; glyphs?: number; python?: string } | { ok: false; message: string };

export function nodeFontTools(): FontTools {
  return {
    async otfToTtf(font, maxError, name) {
      const [{ url }, wheel] = await Promise.all([resolveOnDemand('pyodide', (s) => import.meta.resolve(s)), pinnedVendorFile(FONTTOOLS_FILE)]);
      return new Promise((resolve, reject) => {
        const worker = new Worker(CODE, { eval: true, workerData: { module: url, indexURL: fileURLToPath(new URL('./', url)), wheel, code: OTF_TO_TTF_PY, font: Uint8Array.from(font), maxError } });
        const timer = setTimeout(() => { void worker.terminate(); reject(new ToolError(`fontTools took longer than ${FONTTOOLS_LIMIT_MS / 60_000} minutes and was stopped`)); }, FONTTOOLS_LIMIT_MS);
        worker.once('message', (reply: Reply) => {
          clearTimeout(timer);
          void worker.terminate();
          if (!reply.ok) reject(new UnsupportedError(`fontTools could not be started in Pyodide: ${reply.message}`));
          else if (reply.python !== undefined) reject(fontToolsError(reply.python, name));
          else resolve({ bytes: new Uint8Array(reply.bytes!), glyphs: reply.glyphs! });
        });
        worker.once('error', (error: Error) => { clearTimeout(timer); reject(new UnsupportedError(`fontTools could not be started in Pyodide: ${error.message}`)); });
      });
    },
  };
}
