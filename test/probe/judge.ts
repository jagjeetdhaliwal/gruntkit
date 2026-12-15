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

// NaN and Infinity are caught with a unit stuck to them too (NaN%, NaNpx, Infinitydeg), as CSS generators print them.
const ODD = /(?<![\w-])NaN(?![a-z]{4})|\bundefined\b|\[object Object\]|(?<![\w-])-?Infinity(?![a-z]{4})/;
const lines = (text: string, count = 3) => text.split('\n').slice(0, count).join(' | ').slice(0, 500);

/** A refusal message that would confuse whoever reads it. */
export function garbled(message: string): boolean {
  return message.trim().length < 6 || /\[object Object\]|Cannot read propert|is not a function$|is not a function \(|is not iterable|Maximum call stack|\bundefined is not\b/.test(message);
}

const WORD = /^\p{L}[\p{L}'’-]*$/u;

/**
 * Whether a NaN, undefined or Infinity at `index` is one item of a list of plain words, at least three
 * long: one word per line, words separated by commas, or a JSON array of such words. Word tools (rhymes,
 * anagrams, word finders) list the dictionary word "undefined" there; a value that leaked into a
 * sentence or next to numbers is still reported.
 */
export function inWordList(output: string, index: number, length: number): boolean {
  const start = output.lastIndexOf('\n', index - 1) + 1;
  const stop = output.indexOf('\n', index) < 0 ? output.length : output.indexOf('\n', index);
  const line = output.slice(start, stop).trim();
  // Comma-separated on one line.
  const items = line.split(/\s*,\s*/);
  if (items.length >= 3 && items.every((item) => WORD.test(item))) return true;
  // One per line: this line and its neighbours, as far as they are single words.
  if (WORD.test(line)) {
    const all = output.split('\n').map((l) => l.trim());
    const at = output.slice(0, start).split('\n').length - 1;
    let from = at, to = at;
    while (from > 0 && WORD.test(all[from - 1]!)) from--;
    while (to < all.length - 1 && WORD.test(all[to + 1]!)) to++;
    if (to - from + 1 >= 3) return true;
  }
  // An item of a JSON array of words (the data).
  const open = output.lastIndexOf('[', index), close = output.indexOf(']', index + length);
  if (open < 0 || close < 0) return false;
  const array = output.slice(open + 1, close);
  if (/[[\]{}]/.test(array)) return false;
  const words = array.split(',');
  return words.length >= 3 && words.every((w) => /^"(?:[^"\\])*"$/.test(w) && WORD.test(w.slice(1, -1)));
}

/** NaN, undefined and the like in the output, when the input did not contain them (words in a word list aside). */
export function oddOutput(text: string, data: unknown, args: Record<string, unknown>, allowWords: readonly string[] = []): string | undefined {
  const input = JSON.stringify(args) ?? '';
  const output = `${text}\n${JSON.stringify(data) ?? ''}`;
  const allowed = (word: string) => allowWords.includes(word) || allowWords.includes(word.replace(/^-/, ''));
  const match = [...output.matchAll(new RegExp(ODD.source, 'g'))].find((m) => !allowed(m[0]) && !inWordList(output, m.index, m[0].length));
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
/**
 * The web page shows a parameter by its label ("customDelimiter" as “Custom delimiter”), so on the page an
 * expected error is matched ignoring quote marks, case and camelCase word breaks.
 */
const loosely = (text: string) => text.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/["“”]/g, '').toLowerCase();

export async function judge(test: ProbeCase, outcome: Outcome, platform: Platform, options: { noData?: boolean; noFileType?: boolean; trusted?: boolean; loose?: boolean; relabel?: (text: string) => string } = {}): Promise<Judged> {
  // `relabel` names fields the way the page does (volumeDb as “Volume dB”, pA as “P(A)”), for labels that are
  // more than the name split into words.
  const has = (message: string, part: string) => (options.loose
    ? loosely(message).includes(loosely(part)) || (options.relabel !== undefined && loosely(message).includes(loosely(options.relabel(part))))
    : message.includes(part));
  if (outcome.kind === 'not-applicable') return { verdict: 'skipped', detail: outcome.reason };
  if (outcome.kind === 'crash') return { verdict: 'crash', detail: lines(outcome.detail), answered: false };
  // allowWords only tunes the odd-output check; a case with nothing else in expect expects nothing more.
  const { allowWords = [], ...expected } = test.expect ?? {};
  // With outcome "either", a refusal is as good as an answer: `expect` grades the answer when there
  // is one (and `error` the refusal when there is one), never a refusal against an answer's checks.
  const either = test.outcome === 'either';
  if (either && outcome.kind === 'answer') delete expected.error;
  const given = test.expect && Object.keys(expected).length ? expected : undefined;
  const expect = options.noFileType && given?.files ? { ...given, files: { ...given.files, type: undefined } } : given;
  if (outcome.kind === 'refused') {
    const { message, unsupported } = outcome;
    // The adapters mark these crashes themselves; this catches one that reached here as a refusal anyway.
    if (UNEXPECTED.test(message)) return { verdict: 'crash', detail: lines(message), answered: false };
    // A missing capability skips, unless that very refusal is what the case expects.
    if (unsupported && !(expect?.error !== undefined && has(message, expect.error))) return { verdict: 'skipped', detail: message, answered: false };
    if (garbled(message)) return { verdict: 'bad-message', detail: message, answered: false };
    if (expect?.error !== undefined) {
      return has(message, expect.error) ? { verdict: 'pass', detail: message, answered: false } : { verdict: 'wrong', detail: `error ${JSON.stringify(message)} does not contain ${JSON.stringify(expect.error)}`, answered: false };
    }
    if ((expect && !either) || test.outcome === 'ok') return { verdict: 'wrong', detail: `refused where an answer was expected: ${message}`, answered: false };
    return { verdict: 'pass', detail: message, answered: false };
  }
  const { result } = outcome;
  if (expect) {
    let problem: string | undefined;
    try {
      problem = await checkResult(result, expect, platform, options);
    } catch (error) {
      // A case whose own expectation cannot be read (a `matches` pattern with an unsupported flag) is the case's fault.
      return { verdict: 'skipped', detail: `the case's expectation is broken: ${error instanceof Error ? error.message : String(error)}`, answered: true };
    }
    if (problem?.startsWith('skipped:')) return { verdict: 'skipped', detail: problem, answered: true };
    if (problem) return { verdict: 'wrong', detail: lines(problem, 6), answered: true };
  } else if (test.outcome === 'refused') {
    return { verdict: 'wrong', detail: `answered where a refusal was expected: ${lines(result.text)}`, answered: true };
  }
  const odd = options.trusted || test.fromExample ? undefined : oddOutput(result.text, result.data, test.args, allowWords);
  return odd ? { verdict: 'suspicious', detail: odd, answered: true } : { verdict: 'pass', answered: true };
}
