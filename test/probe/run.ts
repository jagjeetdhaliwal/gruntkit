// Runs probe jobs (one tool's cases each) across a few worker threads. A case over its time limit is
// recorded as a hang and its worker replaced; a worker that runs out of memory records an oom.
import { execFileSync } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import type { Job, WorkerMessage } from './worker.ts';
import type { CaseRun, ProbeCase } from './types.ts';

export const DEFAULT_TIMEOUT_MS = 20_000;
const MEMORY_MB = 1536;

interface Options { workers?: number; timeoutMs?: number; onRun?: (run: CaseRun) => void }

/** Runs every job and returns every case's result, in no particular order. */
/**
 * Stops the programs this process started (ffmpeg, mostly). A stopped worker thread leaves its child
 * processes running, and a hung ffmpeg would otherwise spin on after the probe ends.
 */
export function stopChildren(): void {
  try { execFileSync('pkill', ['-KILL', '-P', String(process.pid)], { stdio: 'ignore' }); } catch { /* none left */ }
}
process.on('exit', stopChildren);

export async function runJobs(jobs: Job[], options: Options = {}): Promise<CaseRun[]> {
  const queue = jobs.filter((job) => job.cases.length > 0).map((job) => ({ ...job, cases: [...job.cases] }));
  const results: CaseRun[] = [];
  const record = (run: CaseRun) => { results.push(run); options.onRun?.(run); };

  async function lane(): Promise<void> {
    for (let job = queue.shift(); job; job = queue.shift()) {
      // A job's remaining cases go to a fresh worker each time one is stopped.
      while (job.cases.length > 0) await runInWorker(job);
    }
  }

  function runInWorker(job: Job): Promise<void> {
    return new Promise((resolve) => {
      // The same stack as a CLI or MCP process (about 1 MB), so deep recursion fails here as it would there.
      const worker = new Worker(new URL('./worker.ts', import.meta.url), { resourceLimits: { maxOldGenerationSizeMb: MEMORY_MB, stackSizeMb: 1 } });
      let current: ProbeCase | undefined;
      let timer: NodeJS.Timeout | undefined;
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        void worker.terminate();
        // With one worker, whatever is still running belongs to the case that just ended.
        if ((options.workers ?? 2) === 1) stopChildren();
        resolve();
      };
      const lose = (verdict: 'hang' | 'oom' | 'crash', detail: string) => {
        if (settled) return;
        if (current) {
          record({ tool: job.tool, layer: 'engine', caseId: current.id, kind: current.kind, title: current.title, origin: job.origin, verdict, detail, ms: 0 });
          job.cases.shift();
        } else job.cases.length = 0; // The worker failed before starting: give up on this tool.
        finish();
      };
      worker.on('message', (message: WorkerMessage) => {
        if (message.type === 'start') {
          current = job.cases[0];
          const limit = current?.timeoutMs ?? options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
          clearTimeout(timer);
          timer = setTimeout(() => lose('hang', `no answer within ${limit / 1000} s`), limit);
        } else if (message.type === 'done') {
          clearTimeout(timer);
          job.cases.shift();
          current = undefined;
          record(message.run);
        } else finish();
      });
      worker.on('error', (error: Error & { code?: string }) => {
        if (error.code === 'ERR_WORKER_OUT_OF_MEMORY') lose('oom', `ran out of memory (over ${MEMORY_MB} MB)`);
        else lose('crash', `the worker failed: ${error.message}`);
      });
      worker.on('exit', () => { if (!settled) lose('crash', 'the worker exited unexpectedly'); });
      worker.postMessage({ tool: job.tool, origin: job.origin, cases: job.cases } satisfies Job);
    });
  }

  await Promise.all(Array.from({ length: Math.max(1, options.workers ?? 2) }, lane));
  return results;
}
