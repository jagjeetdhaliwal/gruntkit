import { ToolError } from '../errors.ts';

// Percent-encoding the caller's text. encodeURIComponent throws a bare URIError on a lone UTF-16
// surrogate (half of a pair, with no partner), because such text has no UTF-8 form.

/** Throw a ToolError naming `what` (such as `"subject"`) when `text` holds a lone surrogate. */
export function assertWellFormed(text: string, what: string): void {
  const match = /\p{Cs}/u.exec(text);
  if (!match) return;
  const hex = match[0].charCodeAt(0).toString(16).toUpperCase();
  throw new ToolError(`${what} contains a lone surrogate (U+${hex}, character ${match.index + 1}): half of a UTF-16 surrogate pair without its partner, which has no UTF-8 form and so cannot be encoded; remove it or give the whole character`);
}

/** encodeURIComponent, with a ToolError naming `what` instead of a URIError for text that cannot be encoded. */
export function encodeComponent(text: string, what: string): string {
  assertWellFormed(text, what);
  return encodeURIComponent(text);
}
