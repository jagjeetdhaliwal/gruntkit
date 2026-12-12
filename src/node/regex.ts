// The Node side of the `regexTimer` capability: a caller's regular expressions run over their input
// on a worker thread (regex-worker.ts), which is stopped when it runs past the time limit, as a
// pattern that backtracks catastrophically would otherwise hang the command line or MCP server.
import { Worker } from 'node:worker_threads';
import type { RegexJob } from '../platform.ts';

export function nodeRegexTimer(jobs: RegexJob[], limitMs: number): Promise<number> {
  return new Promise((resolve, reject) => {
    // Under node src/cli.ts this file is .ts; in the published package it is .js.
    const worker = new Worker(new URL(`./regex-worker${import.meta.url.endsWith('.ts') ? '.ts' : '.js'}`, import.meta.url), { workerData: jobs });
    let done = -1;
    const finish = (result: number) => { clearTimeout(timer); void worker.terminate(); resolve(result); };
    const timer = setTimeout(() => finish(done + 1), limitMs);
    worker.on('message', (index: number) => {
      done = index;
      if (done === jobs.length - 1) finish(-1);
    });
    worker.once('error', (error) => { clearTimeout(timer); void worker.terminate(); reject(error); });
  });
}
