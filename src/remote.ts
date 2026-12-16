// Which tools the hosted MCP server at https://gruntkit.com/mcp runs (src/mcp-http.ts, in the site's Worker), and
// what it says about the rest. The Worker has no files from the caller's machine, no drawing surface, no threads
// and no WebAssembly compiled at run time, so the rule is read from the registry:
//
// - a tool that takes a file (a `file` param) would need the file uploaded first;
// - a tool that writes files (`outputsFiles`) has nowhere to save them;
// - a tool that needs a program on the machine (`needs`, FFmpeg) has none;
// - a tool in HEAVY (src/heavy-tools.ts: key generation, key stretching, PDF output) can take seconds of CPU time,
//   which a request shared with the website's own traffic should not spend;
// - an engine in LOCAL_ENGINES needs something the Worker does not give it: a data set, a worker thread, or code
//   made from strings at run time (new Function), which Workers refuse. test/remote.test.ts runs every tool's
//   examples on the Worker's platform (src/mcp-http.ts) in a Node process that refuses such code as Workers do,
//   and checks this list is exactly the engines whose examples fail there, so it cannot drift either way.
//
// Every other tool runs remotely. test/remote-worker.test.ts runs each one's first example through the Workers
// runtime (wrangler dev) to show that it does.
import { HEAVY } from './heavy-tools.ts';
import { takesFiles, type Tool } from './registry.ts';

export const REMOTE_URL = 'https://gruntkit.com/mcp';

// The hosted server's limits, which src/mcp-http.ts enforces and the "For agents" page states.
/** The largest request body read: room for a long text or JSON document as an argument. */
export const MAX_BODY_BYTES = 1024 * 1024;
/** The largest result text sent back, measured JSON-escaped; a larger one is cut to its start. */
export const MAX_REPLY_BYTES = 1024 * 1024;
export const PREVIEW_CHARS = 20_000;
/** Requests a minute per IP address: the MCP_RATE_LIMIT binding in wrangler.mcp.jsonc (test/mcp-http.test.ts keeps them equal). */
export const RATE_LIMIT_PER_MINUTE = 120;
/**
 * Requests a minute for each of Anthropic's outbound addresses (MCP_RATE_LIMIT_ANTHROPIC). Claude's connectors call
 * from these few addresses on behalf of every claude.ai user, so the per-address limit above would hold them all to
 * 120 between them. The ranges are the ones Anthropic publishes for connectors: platform.claude.com/docs/en/api/ip-addresses.
 */
export const ANTHROPIC_RATE_LIMIT_PER_MINUTE = 6000;
export const ANTHROPIC_OUTBOUND = ['160.79.104.0/21', '153.61.208.0/20'];

/** Whether an IPv4 address is in one of Anthropic's outbound ranges. */
export function fromAnthropic(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const value = ((parts[0]! << 24) | (parts[1]! << 16) | (parts[2]! << 8) | parts[3]!) >>> 0;
  return ANTHROPIC_OUTBOUND.some((range) => {
    const [base, bits] = range.split('/');
    const start = base!.split('.').map(Number).reduce((sum, part) => sum * 256 + part, 0);
    const size = 2 ** (32 - Number(bits));
    return value >= start && value < start + size;
  });
}
export const LOCAL_INSTALL = 'npx -y gruntkit mcp';

/** What the hosted server's instructions say about where its tools run. */
export const REMOTE_NOTE = `This server runs on gruntkit.com: the arguments of a run are sent there, processed and not stored. It runs the tools that take text and numbers; tools that read or write files run only in the local install (${LOCAL_INSTALL}), which runs every tool on your own machine.`;

const DATA = 'it needs a data set that the hosted server does not load';
const CODE = 'its algebra engine (nerdamer) compiles expressions to code as it runs, which the hosted server does not allow';

/** Engines whose runs need a capability the Worker's platform lacks (see above), each with why. */
export const LOCAL_ENGINES: Readonly<Record<string, string>> = {
  // jq 1.8 as WebAssembly, which the Worker cannot compile at run time, on a worker thread it does not have.
  'jq-filter': 'it runs jq as WebAssembly on a worker thread, which the hosted server does not have',
  // Data sets the npm package reads from disk and the website downloads: the word list, the CMU pronouncing
  // dictionary, US baby names, the Lucide icons, World Bank inflation, Hunspell dictionaries and WordNet.
  'word-unscramble': DATA, 'wordle-help': DATA, 'crossword-help': DATA, 'random-word': DATA, 'rhyme-find': DATA,
  'syllable-counter': DATA, 'baby-names': DATA, 'icon-search': DATA, 'inflation-by-country': DATA, 'spell-check': DATA,
  thesaurus: DATA,
  // Symbolic maths: nerdamer turns expressions into functions with new Function, and Workers refuse code made
  // from strings at run time.
  'cas-derivative': CODE, 'cas-integral': CODE, 'cas-limit': CODE, 'cas-rewrite': CODE,
};

/** Why the hosted server does not run a tool, as the end of a sentence ("…because it reads files"), or undefined when it does. */
export function localOnlyReason(tool: Tool): string | undefined {
  if (takesFiles(tool)) return 'it reads files, which would have to be uploaded';
  if (tool.engine.outputsFiles) return 'it writes files';
  if (tool.needs) return `it needs ${tool.needs === 'ffmpeg' ? 'FFmpeg' : tool.needs} on the machine`;
  if (HEAVY.has(tool.id)) return 'a run can take seconds of computing';
  if (Object.hasOwn(LOCAL_ENGINES, tool.engine.id)) return LOCAL_ENGINES[tool.engine.id];
  return undefined;
}

export const runsRemotely = (tool: Tool): boolean => localOnlyReason(tool) === undefined;
