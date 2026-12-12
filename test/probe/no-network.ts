// Loaded first by every probe process (the engine's worker threads, and through --import the CLI and
// MCP processes): probing never talks to other services. Local files and the pinned downloads (npm
// tarballs, gruntkit.com/vendor/) still go through.
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return realFetch(input, init);
  if (url.hostname === 'registry.npmjs.org' || (url.hostname === 'gruntkit.com' && url.pathname.startsWith('/vendor/'))) return realFetch(input, init);
  throw new TypeError(`fetch failed (the network is off while probing: ${url.hostname})`);
}) as typeof fetch;
