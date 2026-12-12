// Runs the heavier converters (engines/heavy/jobs.ts) on their own thread for heavy.ts, so a
// long conversion never stalls the MCP server. Libraries stay loaded between jobs.
import { parentPort } from 'node:worker_threads';
import { UnsupportedError } from '../errors.ts';
import { JobError, keepLoaded, runJob, type HeavyJob } from '../engines/heavy/jobs.ts';
import { nodeHeavyLibs } from './heavy-libs.ts';

export type HeavyReply = { ok: true; result: unknown } | { ok: false; kind: 'tool' | 'unsupported'; message: string };

const libs = keepLoaded(nodeHeavyLibs);

parentPort!.on('message', async ({ id, job }: { id: number; job: HeavyJob }) => {
  let reply: HeavyReply;
  try {
    reply = { ok: true, result: await runJob(job, libs) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    reply = { ok: false, kind: error instanceof UnsupportedError ? 'unsupported' : 'tool', message: error instanceof JobError || error instanceof UnsupportedError ? message : `The converter failed: ${message}` };
  }
  parentPort!.postMessage({ id, reply });
});
