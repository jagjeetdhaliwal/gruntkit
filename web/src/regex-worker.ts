// A module worker that runs a caller's regular expressions over their input off the page's main
// thread, so the page can stop a pattern that backtracks catastrophically. It reports each job as
// it finishes.
import { scanRegexJob } from '../../src/engines/patterns.ts';
import type { RegexJob } from '../../src/platform.ts';

const scope = self as unknown as { postMessage(message: number): void; onmessage: ((event: MessageEvent<RegexJob[]>) => void) | null };

scope.onmessage = (event) => {
  event.data.forEach((job, index) => {
    scanRegexJob(job);
    scope.postMessage(index);
  });
};
