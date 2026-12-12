// Runs a caller's regular expressions over their input for regex.ts, on a thread that can be
// stopped: it reports each job as it finishes, so the job still running when time is up is known.
import { parentPort, workerData } from 'node:worker_threads';
import { scanRegexJob } from '../engines/patterns.ts';
import type { RegexJob } from '../platform.ts';

(workerData as RegexJob[]).forEach((job, index) => {
  scanRegexJob(job);
  parentPort!.postMessage(index);
});
