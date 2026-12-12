// A module worker that runs the heavier converters (src/engines/heavy/jobs.ts) off the page's
// main thread, so the page stays responsive and a job can be stopped. Libraries stay loaded
// between jobs.
import { UnsupportedError } from '../../src/errors.ts';
import { JobError, keepLoaded, runJob, type HeavyJob } from '../../src/engines/heavy/jobs.ts';
import { browserHeavyLibs } from './heavy-libs.ts';

export type Request = { id: number; job: HeavyJob };
export type Reply =
  | { id: number; progress: string }
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; kind: 'tool' | 'unsupported'; message: string };

const scope = self as unknown as { postMessage(message: Reply, transfer?: Transferable[]): void; onmessage: ((event: MessageEvent<Request>) => void) | null };
let current = -1;
const libs = keepLoaded(browserHeavyLibs((text) => scope.postMessage({ id: current, progress: text })));

/** The audio buffers in a result, handed over rather than copied. */
const transferable = (result: unknown): Transferable[] => {
  const buffers = new Set<ArrayBuffer>();
  for (const value of Object.values(result as Record<string, unknown>)) {
    for (const item of Array.isArray(value) ? value : [value]) if (item instanceof Float32Array && item.buffer instanceof ArrayBuffer) buffers.add(item.buffer);
  }
  return [...buffers];
};

scope.onmessage = async ({ data: { id, job } }) => {
  current = id;
  try {
    const result = await runJob(job, libs);
    scope.postMessage({ id, ok: true, result }, transferable(result));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    scope.postMessage({ id, ok: false, kind: error instanceof UnsupportedError ? 'unsupported' : 'tool', message: error instanceof JobError || error instanceof UnsupportedError ? message : `The converter failed: ${message}` });
  }
};
