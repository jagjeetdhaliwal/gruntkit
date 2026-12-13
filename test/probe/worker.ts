// Runs probe cases on the engine in Node, one tool at a time in a worker thread, so the main thread can
// stop a case that hangs or runs out of memory and carry on. It reports each case as it starts and ends.
import './no-network.ts';
import { parentPort } from 'node:worker_threads';
import { ToolError, UnsupportedError } from '../../src/errors.ts';
import { nodePlatform } from '../../src/node/platform.ts';
import { runTool, type ToolResult } from '../../src/registry.ts';
import type { Platform } from '../../src/platform.ts';
import { getTool } from '../../src/tools.ts';
import { buildArgs } from './inputs.ts';
import { judge, type Judged, type Outcome } from './judge.ts';
import type { CaseRun, ProbeCase } from './types.ts';

export interface Job { tool: string; origin: CaseRun['origin']; cases: ProbeCase[] }
export type WorkerMessage = { type: 'start'; caseId: string } | { type: 'done'; run: CaseRun } | { type: 'finished' };

// Libraries that print would drown the report.
for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) console[method] = () => {};

export const describeError = (error: unknown): string => (error instanceof Error ? (error.stack ?? `${error.name}: ${error.message}`) : String(error));

/** A case's `then`: the first step's answer goes into a second run, for round trips. */
async function secondStep(job: Job, test: ProbeCase, first: ToolResult, platform: Platform): Promise<Judged> {
  const step = test.then!;
  const tool = getTool(step.tool ?? job.tool);
  if (!tool) return { verdict: 'skipped', detail: `then: no tool "${step.tool}"` };
  let carried: unknown = step.from === 'file' ? first.files?.[0] : step.from === 'files' ? (first.files?.length ? first.files : undefined) : first.text;
  if (carried === undefined) return { verdict: 'wrong', detail: 'then: the first step returned no file to pass on', answered: true };
  // A file passed into a string or text parameter goes in as its text, read as UTF-8.
  const target = tool.params[step.into];
  if (step.from === 'file' && (target?.type === 'string' || target?.type === 'text')) carried = new TextDecoder().decode((carried as { bytes: Uint8Array }).bytes);
  let outcome: Outcome;
  try {
    const args = { ...(await buildArgs(step.args ?? {}, platform)), [step.into]: carried };
    outcome = { kind: 'answer', result: await runTool(tool, args, platform) };
  } catch (error) {
    outcome = error instanceof ToolError ? { kind: 'refused', message: error.message, unsupported: error instanceof UnsupportedError } : { kind: 'crash', detail: describeError(error) };
  }
  const judged = await judge({ ...test, expect: step.expect, then: undefined }, outcome, platform);
  return judged.verdict === 'pass' ? judged : { ...judged, detail: `then (${tool.id}): ${judged.detail ?? judged.verdict}` };
}

async function runCase(job: Job, test: ProbeCase): Promise<CaseRun> {
  const tool = getTool(job.tool)!;
  const platform = await nodePlatform();
  const started = performance.now();
  let outcome: Outcome;
  try {
    const args = await buildArgs(test.args, platform);
    try {
      outcome = { kind: 'answer', result: await runTool(tool, args, platform) };
    } catch (error) {
      outcome = error instanceof ToolError ? { kind: 'refused', message: error.message, unsupported: error instanceof UnsupportedError } : { kind: 'crash', detail: describeError(error) };
    }
  } catch (error) {
    outcome = { kind: 'not-applicable', reason: `the case's arguments could not be built: ${describeError(error)}` };
  }
  let judged = await judge(test, outcome, platform, { trusted: job.origin === 'examples' });
  if (test.then && judged.verdict === 'pass' && outcome.kind === 'answer') judged = await secondStep(job, test, outcome.result, platform);
  return { tool: job.tool, layer: 'engine', caseId: test.id, kind: test.kind, title: test.title, origin: job.origin, ...judged, ms: Math.round(performance.now() - started) };
}

parentPort?.on('message', async (job: Job) => {
  for (const test of job.cases) {
    parentPort!.postMessage({ type: 'start', caseId: test.id } satisfies WorkerMessage);
    parentPort!.postMessage({ type: 'done', run: await runCase(job, test) } satisfies WorkerMessage);
  }
  parentPort!.postMessage({ type: 'finished' } satisfies WorkerMessage);
});
