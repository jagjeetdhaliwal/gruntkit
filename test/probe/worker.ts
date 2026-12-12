// Runs probe cases for one tool at a time in a worker thread, so the main thread can stop a case that
// hangs or runs out of memory and carry on. It reports each case as it starts and finishes.
import { parentPort } from 'node:worker_threads';
import { ToolError, UnsupportedError } from '../../src/errors.ts';
import { nodePlatform } from '../../src/node/platform.ts';
import { runTool } from '../../src/registry.ts';
import { runExample } from '../../src/selftest.ts';
import { getTool } from '../../src/tools.ts';
import { buildArgs } from './inputs.ts';
import type { CaseRun, ProbeCase, Verdict } from './types.ts';

export interface Job { tool: string; origin: CaseRun['origin']; cases: ProbeCase[] }
export type WorkerMessage = { type: 'start'; caseId: string } | { type: 'done'; run: CaseRun } | { type: 'finished' };

// Probing never talks to other services: only the pinned downloads (npm tarballs, gruntkit.com/vendor) go through.
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return realFetch(input, init); // file: and data: are local
  if (url.hostname === 'registry.npmjs.org' || (url.hostname === 'gruntkit.com' && url.pathname.startsWith('/vendor/'))) return realFetch(input, init);
  throw new TypeError(`fetch failed (the network is off while probing: ${url.hostname})`);
}) as typeof fetch;
// Libraries that print would drown the report.
for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) console[method] = () => {};

const ODD = /\bNaN\b|\bundefined\b|\[object Object\]|(?<![\w-])-?Infinity\b/;
const firstLines = (text: string, lines = 3) => text.split('\n').slice(0, lines).join(' | ').slice(0, 500);
const describe = (error: unknown) => (error instanceof Error ? firstLines(error.stack ?? `${error.name}: ${error.message}`) : String(error));

/** A refusal message that would confuse whoever reads it. */
function garbled(message: string): boolean {
  return message.trim().length < 6 || /\bundefined\b|\[object Object\]|Cannot read propert|is not a function|is not iterable|Maximum call stack/.test(message);
}

/** NaN, undefined and the like in the output, when the input did not contain them. */
function oddOutput(text: string, data: unknown, args: Record<string, unknown>): string | undefined {
  const input = JSON.stringify(args) ?? '';
  const output = `${text}\n${JSON.stringify(data) ?? ''}`;
  const match = ODD.exec(output);
  if (!match || input.includes(match[0].replace(/^-/, ''))) return undefined;
  const at = Math.max(0, match.index - 60);
  return `output contains "${match[0]}": …${output.slice(at, match.index + 60).replace(/\s+/g, ' ')}…`;
}

async function runCase(job: Job, test: ProbeCase): Promise<CaseRun> {
  const tool = getTool(job.tool)!;
  const platform = await nodePlatform();
  const base = { tool: job.tool, caseId: test.id, kind: test.kind, title: test.title, origin: job.origin };
  const started = performance.now();
  const done = (verdict: Verdict, detail?: string, answered?: boolean): CaseRun => ({ ...base, verdict, detail, answered, ms: Math.round(performance.now() - started) });
  let args: Record<string, unknown>;
  try {
    args = await buildArgs(test.args, platform);
  } catch (error) {
    return done('skipped', `the case's arguments could not be built: ${describe(error)}`);
  }
  if (test.expect) {
    const problem = await runExample(tool, { args, expect: test.expect }, platform);
    if (problem === undefined) return done('pass', undefined, test.expect.error === undefined);
    if (problem.startsWith('skipped:')) return done('skipped', problem);
    if (problem.startsWith('crashed:')) return done('crash', firstLines(problem));
    return done('wrong', firstLines(problem, 6));
  }
  try {
    const result = await runTool(tool, args, platform);
    if (test.outcome === 'refused') return done('wrong', `answered where a refusal was expected: ${firstLines(result.text)}`, true);
    const odd = oddOutput(result.text, result.data, test.args);
    return odd ? done('suspicious', odd, true) : done('pass', undefined, true);
  } catch (error) {
    if (error instanceof UnsupportedError) return done('skipped', error.message, false);
    if (error instanceof ToolError) {
      if (garbled(error.message)) return done('bad-message', error.message, false);
      if (test.outcome === 'ok') return done('wrong', `refused where an answer was expected: ${error.message}`, false);
      return done('pass', error.message, false);
    }
    return done('crash', describe(error), false);
  }
}

parentPort!.on('message', async (job: Job) => {
  for (const test of job.cases) {
    parentPort!.postMessage({ type: 'start', caseId: test.id } satisfies WorkerMessage);
    parentPort!.postMessage({ type: 'done', run: await runCase(job, test) } satisfies WorkerMessage);
  }
  parentPort!.postMessage({ type: 'finished' } satisfies WorkerMessage);
});
