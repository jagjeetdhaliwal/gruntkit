// The browser side of the `regexTimer` capability: a caller's regular expressions run over their
// input in a Web Worker (regex-worker.ts), ended when it runs past the time limit.
import type { RegexJob } from '../../src/platform.ts';

export function browserRegexTimer(jobs: RegexJob[], limitMs: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./regex-worker.ts', import.meta.url), { type: 'module', name: 'regex' });
    let done = -1;
    const finish = (result: number) => { clearTimeout(timer); worker.terminate(); resolve(result); };
    const timer = setTimeout(() => finish(done + 1), limitMs);
    worker.onmessage = (event: MessageEvent<number>) => {
      done = event.data;
      if (done === jobs.length - 1) finish(-1);
    };
    worker.onerror = (event) => { clearTimeout(timer); worker.terminate(); reject(new Error(`The pattern check failed to start: ${event.message || 'unknown error'}`)); };
    worker.postMessage(jobs);
  });
}
