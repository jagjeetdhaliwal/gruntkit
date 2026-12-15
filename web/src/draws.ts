// Counts the random numbers this page asks its browser for, without changing one of them.
//
// A tool page needs to know whether a tool's result follows random numbers (a password, a coin, a pick from a
// list): such a result gets a "Generate again" button, and the agent box does not repeat a value an agent making
// the same call would not get. Running the tool twice and comparing cannot tell: a coin lands the same way twice
// half the time, and the page then took it for a tool that always answers heads. The count says that numbers were
// drawn; tool-page.ts then knows to keep comparing runs until one differs.
//
// Every call goes straight through to the browser's own source, so nothing here can weaken a key or a password.
// The stand-ins are put in place as this module loads, which main.ts does before any tool's code, so a library
// that keeps its own reference to crypto.getRandomValues keeps this one. Code in a worker has its own globals and
// is not counted; for a tool that runs there the page falls back on comparing two runs.

let count = 0;

/** How many times this page has asked for random numbers since it loaded. */
export const draws = (): number => count;

try {
  const web = globalThis.crypto;
  const real = { random: Math.random, getRandomValues: web.getRandomValues, randomUUID: web.randomUUID, generateKey: web.subtle?.generateKey };
  Math.random = () => { count += 1; return real.random(); };
  const own = (target: object, name: string, value: unknown) => Object.defineProperty(target, name, { configurable: true, writable: true, value });
  own(web, 'getRandomValues', <T extends ArrayBufferView | null>(array: T): T => { count += 1; return real.getRandomValues.call(web, array as never) as T; });
  // Absent on a page served without https by some browsers; then there is nothing to count.
  if (real.randomUUID) own(web, 'randomUUID', () => { count += 1; return real.randomUUID.call(web); });
  // A new key is random too, and no other count sees it: the browser makes it without calling the two above.
  if (real.generateKey) own(web.subtle, 'generateKey', (...given: unknown[]) => { count += 1; return (real.generateKey as (...all: unknown[]) => unknown).apply(web.subtle, given); });
} catch {
  // A browser that will not have its crypto object given new properties: nothing is counted, and the page
  // compares two runs as it always did.
}
