// Grades what one layer did with a case, the same way for every layer: the engine in Node, the CLI, the
// MCP server, the browser's own platform. Each layer turns its result into an Outcome first.
import type { Platform } from '../../src/platform.ts';
import type { ToolResult } from '../../src/registry.ts';
import { checkResult } from '../../src/selftest.ts';
import type { ProbeCase, Verdict } from './types.ts';

export type Outcome =
  | { kind: 'answer'; result: ToolResult }
  /** A ToolError; `unsupported` when the layer could tell it was an UnsupportedError (a missing capability). */
  | { kind: 'refused'; message: string; unsupported?: boolean }
  /** Anything else that escaped: an exception, a process that died, a protocol error. */
  | { kind: 'crash'; detail: string }
  /** The layer cannot express this case at all (a NUL character on a command line): not the tool's fault. */
  | { kind: 'not-applicable'; reason: string };

export interface Judged { verdict: Verdict; detail?: string; answered?: boolean }

/**
 * Whether a layer's error message is the one the CLI, MCP and tool pages give for an exception other
 * than a ToolError ("<tool> failed unexpectedly: ...", see src/errors.ts): a crash, not a refusal.
 */
export const isUnexpected = (message: string, toolId: string): boolean => message.startsWith(`${toolId} failed unexpectedly: `);
const UNEXPECTED = /^[a-z0-9-]+ failed unexpectedly: /;

const ODD = /\bNaN\b|\bundefined\b|\[object Object\]|(?<![\w-])-?Infinity\b/;
const lines = (text: string, count = 3) => text.split('\n').slice(0, count).join(' | ').slice(0, 500);

/** A refusal message that would confuse whoever reads it. */
export function garbled(message: string): boolean {
  return message.trim().length < 6 || /\[object Object\]|Cannot read propert|is not a function$|is not a function \(|is not iterable|Maximum call stack|\bundefined is not\b/.test(message);
}

/** NaN, undefined and the like in the output, when the input did not contain them. */
export function oddOutput(text: string, data: unknown, args: Record<string, unknown>): string | undefined {
  const input = JSON.stringify(args) ?? '';
  const output = `${text}\n${JSON.stringify(data) ?? ''}`;
  const match = ODD.exec(output);
  if (!match || input.includes(match[0].replace(/^-/, ''))) return undefined;
  const at = Math.max(0, match.index - 60);
  return `output contains "${match[0]}": …${output.slice(at, match.index + 60).replace(/\s+/g, ' ')}…`;
}

/**
 * `noData`: the layer returns no `data` (MCP, the page). `noFileType`: files come back from disk, where only
 * the name says what they are, so the media type the tool gave them is not checked (the engine layer does).
 * `trusted`: the expectation was written with the tool (a worked example), so words like "undefined" in the
 * output are meant.
 */
export async function judge(test: ProbeCase, outcome: Outcome, platform: Platform, options: { noData?: boolean; noFileType?: boolean; trusted?: boolean } = {}): Promise<Judged> {
  if (outcome.kind === 'not-applicable') return { verdict: 'skipped', detail: outcome.reason };
  if (outcome.kind === 'crash') return { verdict: 'crash', detail: lines(outcome.detail), answered: false };
  const expect = options.noFileType && test.expect?.files ? { ...test.expect, files: { ...test.expect.files, type: undefined } } : test.expect;
  if (outcome.kind === 'refused') {
    const { message, unsupported } = outcome;
    // The adapters mark these crashes themselves; this catches one that reached here as a refusal anyway.
    if (UNEXPECTED.test(message)) return { verdict: 'crash', detail: lines(message), answered: false };
    // A missing capability skips, unless that very refusal is what the case expects.
    if (unsupported && !(expect?.error !== undefined && message.includes(expect.error))) return { verdict: 'skipped', detail: message, answered: false };
    if (garbled(message)) return { verdict: 'bad-message', detail: message, answered: false };
    if (expect?.error !== undefined) {
      return message.includes(expect.error) ? { verdict: 'pass', detail: message, answered: false } : { verdict: 'wrong', detail: `error ${JSON.stringify(message)} does not contain ${JSON.stringify(expect.error)}`, answered: false };
    }
    if (expect || test.outcome === 'ok') return { verdict: 'wrong', detail: `refused where an answer was expected: ${message}`, answered: false };
    return { verdict: 'pass', detail: message, answered: false };
  }
  const { result } = outcome;
  if (expect) {
    const problem = await checkResult(result, expect, platform, options);
    if (problem?.startsWith('skipped:')) return { verdict: 'skipped', detail: problem, answered: true };
    if (problem) return { verdict: 'wrong', detail: lines(problem, 6), answered: true };
  } else if (test.outcome === 'refused') {
    return { verdict: 'wrong', detail: `answered where a refusal was expected: ${lines(result.text)}`, answered: true };
  }
  const odd = options.trusted ? undefined : oddOutput(result.text, result.data, test.args);
  return odd ? { verdict: 'suspicious', detail: odd, answered: true } : { verdict: 'pass', answered: true };
}
