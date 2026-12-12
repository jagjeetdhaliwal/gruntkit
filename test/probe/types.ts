// Shared shapes for the probe harness: test cases written by testers (agents or people) and the
// fuzzer, what one run of a case found, and the ledger and findings files that track it all.
import type { Expect } from '../../src/examples/types.ts';

/** normal: an ordinary use with a known answer. edge: unusual but valid input. breaking: input meant to make it fail. */
export type CaseKind = 'normal' | 'edge' | 'breaking';

/**
 * One test case. Argument values may be plain JSON, or a builder (see inputs.ts):
 *   { "fixture": "sample-pdf" }                                   one of the examples' fixture files
 *   { "file": { "name": "a.csv", "text": "a,b\n1,2" } }            a file from text, base64, hex or random bytes
 *   { "fromFixture": "sample-pdf", "truncate": 0.5 }              a fixture cut short, corrupted or renamed
 *   { "repeat": "ab", "times": 100000 }                           a long string
 */
export interface ProbeCase {
  /** Unique within the tool and stable between runs, e.g. "n1", "edge-empty-row". */
  id: string;
  kind: CaseKind;
  title: string;
  args: Record<string, unknown>;
  /** What the result must be, in the worked-example format (text, contains, matches, data, files, error). */
  expect?: Expect;
  /** Without `expect`: whether the tool should answer ("ok"), refuse with a clear message ("refused"), or either. */
  outcome?: 'ok' | 'refused' | 'either';
  /** Where the expected answer comes from, when it was worked out independently. */
  source?: string;
  /** Allow longer than the default 20 seconds (heavy tools). */
  timeoutMs?: number;
}

export interface CaseFile {
  tool: string;
  /** Who wrote the cases and when, for the ledger. */
  testedBy?: string;
  updated?: string;
  /** What the tester checked by reading the tool, and anything they could not test. */
  notes?: string;
  /** Fuzz findings on this tool judged acceptable, by fuzz case id, with the reason (e.g. "text:long": "..."). */
  fuzzAccepted?: Record<string, string>;
  cases: ProbeCase[];
}

/**
 * pass: as expected. wrong: an answer, but not the expected one (or a refusal where an answer was due).
 * crash: an exception other than a ToolError (an unhandled input). hang: over its time limit.
 * oom: ran out of memory. skipped: needs something this machine lacks.
 * suspicious: answered, but the text shows NaN, undefined, Infinity or [object Object] the input did not have.
 * bad-message: refused with an empty, garbled or internal-looking message.
 */
export type Verdict = 'pass' | 'wrong' | 'crash' | 'hang' | 'oom' | 'skipped' | 'suspicious' | 'bad-message';

export interface CaseRun {
  tool: string;
  caseId: string;
  kind: CaseKind;
  title: string;
  /** "fuzz" for generated cases, "cases" for written ones. */
  origin: 'fuzz' | 'cases';
  verdict: Verdict;
  /** What happened: the refusal message, the mismatch, the stack's first line. */
  detail?: string;
  /** Whether the tool answered or refused, whatever the verdict. */
  answered?: boolean;
  ms: number;
}

export type ToolStatus = 'not tested' | 'fuzzed' | 'tested' | 'issues';

export interface LedgerEntry {
  section: string;
  group: string;
  status: ToolStatus;
  fuzz?: { at: string; commit: string; cases: number; counts: Partial<Record<Verdict, number>> };
  cases?: { at: string; commit: string; total: number; byKind: Record<CaseKind, number>; counts: Partial<Record<Verdict, number>>; testedBy?: string };
  openFindings: number;
}

export interface Ledger {
  updated: string;
  tools: Record<string, LedgerEntry>;
}

export interface Finding {
  id: string;
  tool: string;
  origin: 'fuzz' | 'cases';
  caseId: string;
  verdict: Verdict;
  summary: string;
  /** open: still happens. fixed: the case passes now. wontfix: judged acceptable, with a reason. */
  status: 'open' | 'fixed' | 'wontfix';
  reason?: string;
  firstSeen: string;
  lastSeen: string;
}
