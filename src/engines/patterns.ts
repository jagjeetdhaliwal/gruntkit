import { ToolError } from '../errors.ts';

// Patterns that come from the caller: regular expressions and simple globs.

/** The reason in a V8 "Invalid regular expression: /source/flags: reason" message, without the (possibly huge) source. */
function reasonOf(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (!message.startsWith('Invalid regular expression: /')) return message;
  const at = message.lastIndexOf(': ');
  return at < 0 ? message : message.slice(at + 2);
}

/**
 * Compile a regular expression built from the caller's input, or throw a ToolError naming `what`
 * (such as `"pattern"`) and saying why it is invalid. The engine compiles lazily, on the first
 * match, so the expression is run once on an empty string here: a pattern too large to compile
 * fails now, not halfway through the tool.
 */
export function userRegExp(source: string, flags: string, what: string): RegExp {
  let regex: RegExp;
  try {
    regex = new RegExp(source, flags);
    regex.test('');
    regex.lastIndex = 0;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    const reason = reasonOf(error);
    if (/too large/i.test(reason)) {
      throw new ToolError(`${what} is too long to search for: the regular-expression engine cannot compile a pattern this large; shorten it or split it into several smaller ones`);
    }
    throw new ToolError(`${what} is not a valid regular expression: ${reason}`);
  }
  return regex;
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
