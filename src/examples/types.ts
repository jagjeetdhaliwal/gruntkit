// A worked example for a tool: arguments and what the result must look like.
// Every tool has at least one. `gruntkit selftest` runs them in Node and the
// website's /#/selftest page runs the same ones in the browser.
import type { AudioExpect, MediaExpect } from '../engines/media/measure.ts';

/** Stands in for a file argument; built in memory by `fixtures.ts`. */
export interface FixtureRef {
  fixture: string;
}

export interface FileExpect {
  /** Exact number of files returned. */
  count?: number;
  /** Media type every returned file must have, e.g. "image/png". */
  type?: string;
  /** Each returned image decodes to this size. */
  image?: { width: number; height: number };
  /**
   * Each returned image, decoded, has these colours at these pixels: each of red, green, blue and alpha
   * within `tolerance` (default 0) of the value given. For lossy outputs and decoders that may round differently.
   */
  pixels?: { x: number; y: number; rgba: [number, number, number, number]; tolerance?: number }[];
  /** Each returned PDF has this many pages. */
  pdfPages?: number;
  /** Each returned PDF, read with pdf.js (opened with `pdfPassword` if given), has text containing these. */
  pdfText?: string[];
  /** Each returned PDF's text, read the same way, contains none of these (e.g. after redaction). */
  pdfTextAbsent?: string[];
  /** Password to open returned PDFs with when checking `pdfText` or `pdfPages`. */
  pdfPassword?: string;
  /** Each returned PDF needs a password to open (`true`) or opens without one (`false`). */
  pdfLocked?: boolean;
  /** Each returned file's text (UTF-8) contains these. */
  contains?: string[];
  /** Each returned file is a zip package (Word, ODT, EPUB) with these entries, each containing these strings (UTF-8). */
  zip?: Record<string, string[]>;
  /** Each returned file, read with ffprobe: streams, size, duration, frame count. */
  media?: MediaExpect;
  /** Each returned file's audio, decoded and measured: peak, loudness, pitch, first and last samples. */
  audio?: AudioExpect;
}

export interface Expect {
  /** The whole text output, exactly. */
  text?: string;
  /** Substrings the text output must contain. */
  contains?: string[];
  /** A regular expression (source) the text output must match. */
  matches?: string;
  /** Fields that `data` must have; objects match partially, arrays and values exactly (numbers within 1e-9, unless `exact`). */
  data?: unknown;
  /** Compare the numbers in `data` exactly, with no 1e-9 tolerance. */
  exact?: boolean;
  files?: FileExpect;
  /** The call must fail with a ToolError whose message contains this. */
  error?: string;
}

export interface Example {
  /** What this example shows, if not obvious. */
  title?: string;
  /** Arguments; a file argument is `{ fixture: name }` or an array of them. */
  args: Record<string, unknown>;
  expect: Expect;
  /**
   * Run the same tool again on this result's text, put into argument `into`, and check that result too.
   * For output that is random by nature, such as encryption: the round trip is what gets checked.
   */
  then?: { args: Record<string, unknown>; into: string; expect: Expect };
  /** Where the expected value comes from when it was checked against something independent (e.g. "RFC 6238 vector", "shasum"). */
  source?: string;
  /**
   * Show this example on the tool's page though its result is long. A result over 1,200 characters is otherwise
   * left off the page; this is for the one that is the page's whole job, such as a size chart on a page named for it.
   */
  wholeOnPage?: boolean;
}

/** Examples for one group, keyed by tool id. */
export type Examples = Record<string, Example[]>;
