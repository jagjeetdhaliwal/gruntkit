import { ToolError } from '../errors.ts';
import { REGEX_LIMIT_MS, type Platform, type RegexJob } from '../platform.ts';
import { regexSyntaxError } from './regex-syntax.ts';

// Patterns that come from the caller: regular expressions and simple globs.

/**
 * The engine's own reason for refusing a pattern, without the (possibly huge) source: V8 says
 * "Invalid regular expression: /source/flags: reason", JavaScriptCore "Invalid regular expression: reason",
 * SpiderMonkey the reason alone.
 */
function reasonOf(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const lead = 'Invalid regular expression: ';
  if (!message.startsWith(lead)) return message;
  if (message[lead.length] !== '/') return message.slice(lead.length);
  const at = message.lastIndexOf(': ');
  return at < 0 ? message : message.slice(at + 2);
}

/**
 * Compile a regular expression built from the caller's input, or throw a ToolError naming `what`
 * (such as `"pattern"`) and saying why it is invalid. The engine compiles lazily, on the first
 * match, so the expression is run once on an empty string here: a pattern too large to compile
 * fails now, not halfway through the tool.
 *
 * The engine decides whether the pattern is valid; why it is not is read from the pattern itself
 * (regexSyntaxError), so the message is the same in Node and in every browser. The engine's own
 * wording is used only where that finds nothing to say.
 */
export function userRegExp(source: string, flags: string, what: string): RegExp {
  let regex: RegExp;
  try {
    regex = new RegExp(source, flags);
    regex.test('');
    regex.lastIndex = 0;
  } catch (error) {
    const reason = reasonOf(error);
    // V8 says "too large" in a SyntaxError; Firefox throws InternalError ("too much recursion") or runs out of memory.
    if (!(error instanceof SyntaxError) || /too large/i.test(reason)) {
      throw new ToolError(`${what} is too long to search for: the regular-expression engine cannot compile a pattern this large; shorten it or split it into several smaller ones`);
    }
    throw new ToolError(`${what} is not a valid regular expression: ${regexSyntaxError(source, flags) ?? reason}`);
  }
  return regex;
}

/**
 * Rewrite the line anchors of a regular expression that is compiled with the m flag so that CRLF is
 * one line break: JavaScript's ^ also matches between CR and LF, and $ before the LF of a CRLF. Each
 * ^ and $ outside a character class becomes a lookaround that treats \r\n, \r and \n as breaks.
 * The source must already be valid (check it with userRegExp first) and use the u flag.
 */
export function crlfLineAnchors(source: string): string {
  const START = '(?:(?<![\\s\\S])|(?<=\\n)|(?<=\\r)(?!\\n))';
  const END = '(?:(?![\\s\\S])|(?=\\r)|(?<!\\r)(?=\\n))';
  let out = '';
  let inClass = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i]!;
    if (c === '\\') { out += c + (source[i + 1] ?? ''); i++; continue; }
    if (inClass) { if (c === ']') inClass = false; out += c; continue; }
    if (c === '[') { inClass = true; out += c; continue; }
    out += c === '^' ? START : c === '$' ? END : c;
  }
  return out;
}

/** Find every match of a job's pattern in each of its inputs: the work a tool will do, timed by regexTimer. */
export function scanRegexJob(job: RegexJob): void {
  const regex = new RegExp(job.source, `${job.flags.replace(/[gy]/g, '')}g`);
  for (const input of job.inputs) {
    regex.lastIndex = 0;
    // Stop after enough matches to show the pattern is not stuck.
    let count = 0;
    for (let match = regex.exec(input); match && count < 100_000; match = regex.exec(input), count++) if (match[0] === '') regex.lastIndex++;
  }
}

/**
 * Refuse a caller's regular expression that takes too long on the input, before the tool runs it:
 * the jobs run on a thread that can be stopped (platform.regexTimer), and a pattern still running
 * after REGEX_LIMIT_MS is refused, named by its `what`. Without regexTimer this does nothing.
 */
export async function checkRegexTime(platform: Platform | undefined, jobs: (RegexJob & { what: string })[]): Promise<void> {
  const timer = platform?.regexTimer;
  const work = jobs.filter((job) => job.inputs.length > 0);
  if (!timer || work.length === 0) return;
  const slow = await timer(work.map(({ source, flags, inputs }) => ({ source, flags, inputs })), REGEX_LIMIT_MS);
  if (slow >= 0) {
    throw new ToolError(`${work[slow]!.what} was still running after ${REGEX_LIMIT_MS / 1000} seconds on this input, so it was stopped: it backtracks catastrophically (nested repeats such as (a+)+ or (a|a)* try exponentially many ways to match); rewrite it so each part of the text can match in only one way`);
  }
}

/**
 * A matcher for a glob where `*` matches any run of characters (including "/") and `?` matches one
 * character; the whole text must match and case counts. It runs without a regular expression, so a
 * glob of any length works.
 */
export function globMatcher(glob: string): (text: string) => boolean {
  const pattern = Array.from(glob);
  return (text) => {
    const chars = Array.from(text);
    let i = 0;
    let j = 0;
    let star = -1;
    let resume = 0;
    while (i < chars.length) {
      if (j < pattern.length && pattern[j] !== '*' && (pattern[j] === '?' || pattern[j] === chars[i])) { i++; j++; }
      else if (j < pattern.length && pattern[j] === '*') { star = j++; resume = i; }
      else if (star >= 0) { j = star + 1; i = ++resume; }
      else return false;
    }
    while (pattern[j] === '*') j++;
    return j === pattern.length;
  };
}
