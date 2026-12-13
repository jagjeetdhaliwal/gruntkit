// A module worker that compiles one Sass or Less stylesheet off the page's main thread, so the page
// can stop a compile that never ends (an @while whose condition stays true) by ending the worker.
import { stylesheetJob } from '../../src/engines/cssgen/preprocess.ts';
import type { StylesheetLanguage } from '../../src/platform.ts';
import type { Args, ToolResult } from '../../src/registry.ts';

export type Request = { language: StylesheetLanguage; args: Args };
export type Reply = { ok: true; result: ToolResult } | { ok: false; refused: boolean; unsupported: boolean; message: string };

const scope = self as unknown as { postMessage(message: Reply): void; onmessage: ((event: MessageEvent<Request>) => void) | null };

scope.onmessage = (event) => {
  const { language, args } = event.data;
  stylesheetJob(language, args)
    .then((result) => scope.postMessage({ ok: true, result }))
    .catch((error: unknown) => {
      const name = error instanceof Error ? error.name : '';
      scope.postMessage({ ok: false, refused: name === 'ToolError' || name === 'UnsupportedError', unsupported: name === 'UnsupportedError', message: error instanceof Error ? error.message : String(error) });
    });
};
