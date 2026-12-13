// The Node side of the `stylesheets` capability: each SCSS or Less compile runs in a worker thread
// with its own memory limit, stopped if it has not answered within STYLESHEET_LIMIT_MS. Dart Sass
// runs `@while true {}` until memory runs out (some 4 GB), which would take the MCP server down
// with it; here the worker dies alone and the caller gets a refusal.
import { Worker } from 'node:worker_threads';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ToolError } from '../errors.ts';
import { STYLESHEET_LIMIT_MS, STYLESHEET_MEMORY_MB, type StylesheetLanguage } from '../platform.ts';
import type { Args, ToolResult } from '../registry.ts';

// The engine module: preprocess.ts when run from source, preprocess.js once built.
const ENGINE = new URL(`../engines/cssgen/preprocess${extname(fileURLToPath(import.meta.url))}`, import.meta.url).href;

const CODE = `
const { parentPort, workerData } = require('node:worker_threads');
import(workerData.engine)
  .then((m) => m.stylesheetJob(workerData.language, workerData.args))
  .then((result) => parentPort.postMessage({ ok: true, result }),
        (error) => parentPort.postMessage({ ok: false, name: error && error.name, message: String(error && error.message || error) }));
`;

type Reply = { ok: true; result: ToolResult } | { ok: false; name: string; message: string };

const NAMES: Record<StylesheetLanguage, string> = { scss: 'Sass', less: 'Less' };

export function nodeStylesheets(language: StylesheetLanguage, args: Args): Promise<ToolResult> {
  const compiler = NAMES[language];
  return new Promise((resolve, reject) => {
    const worker = new Worker(CODE, {
      eval: true,
      workerData: { engine: ENGINE, language, args },
      resourceLimits: { maxOldGenerationSizeMb: STYLESHEET_MEMORY_MB, maxYoungGenerationSizeMb: 64, stackSizeMb: 8 },
    });
    let settled = false;
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      action();
    };
    const timer = setTimeout(() => finish(() => reject(new ToolError(`${compiler} was still compiling after ${STYLESHEET_LIMIT_MS / 1000} seconds, so it was stopped; the stylesheet may loop for ever (an @while whose condition stays true, or a mixin that includes itself)`))), STYLESHEET_LIMIT_MS);
    worker.once('message', (reply: Reply) => finish(() => {
      if (reply.ok) resolve(reply.result);
      else reject(reply.name === 'ToolError' || reply.name === 'UnsupportedError' ? new ToolError(reply.message) : new Error(reply.message));
    }));
    worker.once('error', (error: Error & { code?: string }) => finish(() => reject(error.code === 'ERR_WORKER_OUT_OF_MEMORY'
      ? new ToolError(`${compiler} needed more than ${STYLESHEET_MEMORY_MB} MB of memory, so it was stopped; the stylesheet may loop for ever (an @while whose condition stays true) or build something enormous`)
      : error)));
    worker.once('exit', (code) => finish(() => reject(new Error(`the ${compiler} worker stopped (exit code ${code}) without an answer`))));
  });
}
