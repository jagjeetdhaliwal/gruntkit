// The browser side of the `stylesheets` capability: each Sass or Less compile runs in its own worker,
// ended after BROWSER_LIMIT_MS. A browser gives no way to cap a worker's memory, but a worker that
// runs out ends on its own, and the page stays up.
import { ToolError, UnsupportedError } from '../../src/errors.ts';
import type { StylesheetLanguage } from '../../src/platform.ts';
import type { Args, ToolResult } from '../../src/registry.ts';
import type { Reply, Request } from './stylesheet-worker.ts';

const NAMES: Record<StylesheetLanguage, string> = { scss: 'Sass', less: 'Less' };
/**
 * Shorter than Node's 15 s: a browser cannot cap a worker's memory, and a runaway loop takes 200-600 MB a second,
 * enough to bring the tab down with the worker. Real stylesheets, Bootstrap's included, compile in well under this.
 */
const BROWSER_LIMIT_MS = 5_000;

export function browserStylesheets(language: StylesheetLanguage, args: Args): Promise<ToolResult> {
  const compiler = NAMES[language];
  const worker = new Worker(new URL('./stylesheet-worker.ts', import.meta.url), { type: 'module', name: 'stylesheet' });
  return new Promise<ToolResult>((resolve, reject) => {
    const finish = (action: () => void) => {
      clearTimeout(timer);
      worker.terminate();
      action();
    };
    const timer = setTimeout(() => finish(() => reject(new ToolError(`${compiler} was still compiling after ${BROWSER_LIMIT_MS / 1000} seconds, so it was stopped; the stylesheet may loop for ever (an @while whose condition stays true, or a mixin that includes itself)`))), BROWSER_LIMIT_MS);
    worker.onmessage = (event: MessageEvent<Reply>) => finish(() => {
      const reply = event.data;
      if (reply.ok) resolve(reply.result);
      else reject(reply.refused ? (reply.unsupported ? new UnsupportedError(reply.message) : new ToolError(reply.message)) : new Error(reply.message));
    });
    // A worker that dies says so in its engine's words, or in none: neither is shown. It ran out of memory, or its script never arrived.
    worker.onerror = () => finish(() => reject(new ToolError(`${compiler} stopped without an answer, perhaps out of memory: the stylesheet may loop for ever or build something enormous. If it stops like this on a small stylesheet too, check your connection and reload the page`)));
    worker.postMessage({ language, args } satisfies Request);
  });
}
