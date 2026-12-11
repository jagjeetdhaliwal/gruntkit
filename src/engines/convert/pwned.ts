// Checking a password against Have I Been Pwned's Pwned Passwords without sending it
// (https://haveibeenpwned.com/API/v3#PwnedPasswords). Only the first 5 hex characters of
// the password's SHA-1 leave: the service answers with every suffix it knows under that
// prefix (padded to 800-1,000 lines with count-0 fakes, so the answer's size gives nothing
// away), and the match is made here. The network call is the platform's (see platform.ts),
// so this file works the same in Node and in browsers.
import type { Platform } from '../../platform.ts';
import { need } from '../../platform.ts';
import { ToolError } from '../../registry.ts';

export const PWNED_SOURCE = 'Have I Been Pwned’s Pwned Passwords';
export const PWNED_URL = 'https://haveibeenpwned.com/Passwords';
/** Sent with every request to the service, ours or the CLI's: names the site, nothing about the person. */
export const PWNED_USER_AGENT = 'Gruntkit password checker (+https://gruntkit.com)';
export const PREFIX = /^[0-9A-F]{5}$/;

/** The SHA-1 of the password's UTF-8 bytes, as 40 upper-case hex characters. */
export async function sha1Hex(text: string): Promise<string> {
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-1', new TextEncoder().encode(text)));
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** The count listed for a suffix in a range answer; 0 when it is absent, or present only as padding. */
export function countInRange(range: string, suffix: string): number {
  const want = suffix.toUpperCase();
  for (const line of range.split('\n')) {
    const [found, count] = line.trim().split(':');
    if (found?.toUpperCase() === want) return Number(count) || 0;
  }
  return 0;
}

/** How many times the password appears in known breaches (0 when not found). */
export async function breachCount(password: string, platform: Platform): Promise<number> {
  const hash = await sha1Hex(password);
  let range: string;
  try {
    range = await need(platform, 'pwnedRange')(hash.slice(0, 5));
  } catch (error) {
    if (error instanceof ToolError) throw error;
    throw new ToolError(`Could not check known breaches: ${(error as Error).message.replace(/\.$/, '')}.`);
  }
  return countInRange(range, hash.slice(5));
}

/** One sentence for the result: the same words on the website, the CLI and MCP. */
export function breachVerdict(count: number): string {
  return count > 0
    ? `Found ${count.toLocaleString('en-US')} time${count === 1 ? '' : 's'} in known breaches: don't use it.`
    : 'Not found in known breaches. That does not make it safe: a password can be easy to guess without ever having leaked.';
}

/** Fetches a range from the service directly, with padding (the CLI and MCP server use this). */
export async function fetchPwnedRange(prefix: string, fetcher: typeof fetch = fetch): Promise<string> {
  if (!PREFIX.test(prefix)) throw new ToolError('The prefix must be 5 hex characters');
  const response = await fetcher(`https://api.pwnedpasswords.com/range/${prefix}`, { headers: { 'Add-Padding': 'true', 'User-Agent': PWNED_USER_AGENT } });
  if (!response.ok) throw new Error(`api.pwnedpasswords.com answered ${response.status}`);
  return response.text();
}
