// A module worker that runs symbolic-maths jobs (src/engines/calc/cas.ts) off the page's main thread,
// so the page can stop one that runs too long.
import { symbolicJob, type SymbolicKind } from '../../src/engines/calc/cas.ts';
import type { Args, ToolResult } from '../../src/registry.ts';

export type Request = { kind: SymbolicKind; args: Args };
export type Reply = { ok: true; result: ToolResult } | { ok: false; name: string; message: string };

const scope = self as unknown as { postMessage(message: Reply): void; onmessage: ((event: MessageEvent<Request>) => void) | null };

scope.onmessage = (event) => {
  const { kind, args } = event.data;
  symbolicJob(kind, args).then(
    (result) => scope.postMessage({ ok: true, result }),
    (error: unknown) => scope.postMessage({ ok: false, name: error instanceof Error ? error.name : 'Error', message: error instanceof Error ? error.message : String(error) }),
  );
};
