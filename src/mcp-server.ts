// The MCP server both ways Gruntkit serves it: on stdin/stdout from the npm package (src/mcp.ts), and over Streamable
// HTTP at https://gruntkit.com/mcp from the site's Worker (src/mcp-http.ts). The tools, their descriptions and what
// each call answers are made here, once; each side brings only the way a tool is run.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { VERSION } from './catalog.ts';
import { unexpectedMessage } from './errors.ts';
import { CATEGORIES, inputSchema, OUTPUT_DIR, ToolError, usesNetwork, type Args, type Tool } from './registry.ts';
import { examples } from './examples/index.ts';
import { searchTools } from './search.ts';
import { aliasesOf, resolveTool, tools } from './tools.ts';
import { localOnlyReason, LOCAL_INSTALL, REMOTE_NOTE } from './remote.ts';

/** A tool's input schema as MCP sees it: file-writing tools also take a save location. */
export function mcpSchema(tool: Tool) {
  const schema = inputSchema(tool);
  if (!tool.engine.outputsFiles) return schema;
  const outputDir = { type: 'string', description: 'Directory to save output files in. Defaults to the input file\'s directory. Existing files are never overwritten.' };
  return { ...schema, properties: { ...schema.properties, [OUTPUT_DIR]: outputDir } };
}

const direct = (tool: Tool) => ({
  name: tool.id,
  title: tool.name,
  description: tool.description,
  inputSchema: mcpSchema(tool),
  // Open-world only where a run can reach the network: fetching exchange rates, or a breach check that is switched on.
  annotations: { readOnlyHint: !tool.engine.outputsFiles, destructiveHint: false, openWorldHint: usesNetwork(tool.engine) },
});

// With over a thousand tools, listing each one puts more than a megabyte of JSON Schema, over 300,000 tokens,
// into an agent's context before it has done anything (the site's "For agents" page states the sizes, from
// listingBytes below). By default the server lists these three instead, and the agent looks up what it needs.
export const SEARCH = 'search_tools';
export const DESCRIBE = 'describe_tool';
export const RUN = 'run_tool';

/** What run_tool says of where tools run: on the caller's machine, or on gruntkit.com for the hosted server. */
const RUN_WHERE = {
  local: 'Tools run on this machine; the few that fetch data (exchange rates, a breach check that is off unless asked for) say so in their description. File parameters take local paths; tools that produce files save them (never overwriting) and report the paths.',
  remote: `Tools run on gruntkit.com: the arguments are sent there, processed and not stored. Tools that read or write files, and a few others, run only in the local install (${LOCAL_INSTALL}); ${DESCRIBE} says which.`,
};

const gateway = (remote: boolean) => [
  {
    name: SEARCH,
    title: 'Search Gruntkit tools',
    description: `Find tools among Gruntkit's ${tools.length} exact, deterministic utilities (hashing, encoding, JSON/CSV/YAML, text, maths, units, dates, colours, QR codes, PDFs, images, zip files and more). Returns matching tool ids with one-line descriptions. Then call ${DESCRIBE} for a tool's parameters and ${RUN} to run it.`,
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What you need, in a few words, e.g. "sha256 hash", "merge pdf", "csv to json". Every word must match. Leave empty to browse a category.' },
        category: { type: 'string', enum: [...CATEGORIES], description: 'Only search this category.' },
        limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Most results to return (default 15).' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: DESCRIBE,
    title: 'Describe a Gruntkit tool',
    description: `Get a tool's full description and the JSON Schema of its arguments. Call this before ${RUN} unless you already know the arguments.`,
    inputSchema: { type: 'object', properties: { tool: { type: 'string', description: `Tool id from ${SEARCH}.` } }, required: ['tool'], additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: RUN,
    title: 'Run a Gruntkit tool',
    description: `Run a tool by id with its arguments. ${RUN_WHERE[remote ? 'remote' : 'local']}`,
    inputSchema: {
      type: 'object',
      properties: {
        tool: { type: 'string', description: `Tool id from ${SEARCH}.` },
        arguments: { type: 'object', description: `The tool's arguments, as given by ${DESCRIBE}.`, additionalProperties: true },
      },
      required: ['tool'],
      additionalProperties: false,
    },
    // It runs any tool, and a few of them reach the network, so it cannot promise a closed world.
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  },
];

export interface McpOptions {
  /** List every tool directly instead of the three lookup tools. */
  all?: boolean;
  /** Also list these tools directly, by id. */
  expose?: string[];
  /**
   * The hosted server at gruntkit.com/mcp: tools that cannot run there (src/remote.ts) are still found and described,
   * marked as running only in the local install, and run_tool answers them with how to install it.
   */
  remote?: boolean;
}

/**
 * What a client may show the model on connect, so it is kept short: when to reach for these tools, then how the listed
 * ones fit together. A client that defers tool descriptions (Claude Code's tool search) starts the model with only
 * this and the tool names.
 */
function instructions(options: McpOptions, listedById: string[]): string {
  const when = 'Gruntkit runs exact, deterministic tools for mechanical work that language models are unreliable at: hashing, encoding and decoding, counting, diffing, sorting, converting formats and units, date and number arithmetic, and work on PDF, image, audio, video and zip files. Use a tool instead of working such a result out yourself.';
  const files = options.remote ? REMOTE_NOTE : 'File arguments are local paths. Tools that write files save them beside the input, or in outputDir, never overwrite, and report the paths.';
  if (options.all) return `${when}\n\nEvery tool is listed under its own id: call it with the arguments in its schema.\n\n${files}`;
  const also = listedById.length ? ` These are also listed under their own ids and can be called directly: ${listedById.join(', ')}.` : '';
  return `${when}\n\nFind a tool with ${SEARCH} (a few words: "sha256 hash", "csv to json", "merge pdf"), read its arguments and examples with ${DESCRIBE}, then run it with ${RUN}.${also}\n\n${files}`;
}

export type Reply = { isError?: boolean; content: { type: 'text'; text: string }[] };
export const say = (text: string): Reply => ({ content: [{ type: 'text', text }] });
export const fail = (text: string): Reply => ({ isError: true, content: [{ type: 'text', text }] });

function unknown(id: string): Reply {
  // Suggest ids that share the most words with the one asked for.
  const parts = id.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const shared = (tool: Tool) => tool.id.split('-').filter((word) => parts.includes(word)).length;
  const near = tools.filter((tool) => shared(tool) > 0).sort((x, y) => shared(y) - shared(x) || x.id.length - y.id.length).slice(0, 5).map((tool) => tool.id);
  return fail(`Unknown tool "${id}".${near.length ? ` Did you mean: ${near.join(', ')}?` : ''} Use ${SEARCH} to find tools.`);
}

/** How one side runs a tool: it gets the tool and the caller's arguments with an alias's preset, and answers with the reply. */
export type Runner = (tool: Tool, args: Args) => Promise<Reply>;

/** What run_tool answers for a tool the hosted server does not run. */
export const localOnlyReply = (tool: Tool, reason: string): Reply =>
  fail(`${tool.id} runs only in the local install, because ${reason}. Install it with: ${LOCAL_INSTALL} (Claude Code: claude mcp add gruntkit -- ${LOCAL_INSTALL}). The local server runs every tool on your own machine.`);

async function runById(id: unknown, args: unknown, run: Runner, remote: boolean): Promise<Reply> {
  if (typeof id !== 'string') return fail('"tool" must be a tool id');
  const found = resolveTool(id);
  if (!found) return unknown(id);
  const { tool, preset } = found;
  if (args !== undefined && (typeof args !== 'object' || args === null || Array.isArray(args))) return fail('"arguments" must be an object');
  const reason = remote ? localOnlyReason(tool) : undefined;
  if (reason) return localOnlyReply(tool, reason);
  try {
    return await run(tool, { ...preset, ...(args ?? {}) as Record<string, unknown> });
  } catch (error) {
    // Input mistakes go back to the model as a tool error it can correct.
    if (error instanceof ToolError) return fail(error.message);
    // A bug, not a refusal: still a tool result (not a protocol error), marked so it reads as one.
    if ((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.GRUNTKIT_DEBUG === '1') console.error(error);
    return fail(unexpectedMessage(tool.id, error));
  }
}

/** The tools listed under their own ids: every tool with --all, otherwise the ones named with --tools. */
export function exposedTools(options: McpOptions): Tool[] {
  return options.all ? tools : (options.expose ?? []).map((id) => {
    const tool = resolveTool(id)?.tool;
    if (!tool) throw new ToolError(`mcp: unknown tool "${id}" in --tools`);
    return tool;
  });
}

/** What the server answers to tools/list: the three lookup tools and any tools named, or every tool with --all. */
export function listedTools(options: McpOptions = {}) {
  return options.all ? tools.map(direct) : [...gateway(options.remote === true), ...exposedTools(options).map(direct)];
}

/**
 * The size in bytes of that answer (the JSON-RPC result, as the server writes it). The "For agents" page states
 * it for the default listing and for --all; test/mcp.test.ts checks that a running server sends exactly this many.
 */
export const listingBytes = (options: McpOptions = {}): number => new TextEncoder().encode(JSON.stringify({ tools: listedTools(options) })).length;

/** What describe_tool answers: the tool, its arguments and up to two worked examples, and, on the hosted server, where it runs. */
function describe(id: string, remote: boolean): Reply {
  const found = resolveTool(id);
  if (!found) return unknown(id);
  const { tool, alias } = found;
  const also = aliasesOf(tool.id).map((other) => other.id);
  const shown = (examples[tool.id] ?? []).filter((example) => !example.expect.error && !JSON.stringify(example.args).includes('"fixture"')).slice(0, 2);
  const sample = shown.map((example) => ({ arguments: example.args, ...(example.expect.text !== undefined ? { result: example.expect.text } : {}) }));
  const reason = remote ? localOnlyReason(tool) : undefined;
  const where = remote ? { runsHere: !reason, ...(reason ? { localOnly: `Runs only in the local install (${LOCAL_INSTALL}), because ${reason}.` } : {}) } : {};
  return say(JSON.stringify({ tool: tool.id, ...(alias ? { note: `${alias.id} is another name for ${tool.id}${alias.preset ? ` with ${JSON.stringify(alias.preset)}` : ''}` } : {}), ...(also.length ? { alsoKnownAs: also } : {}), name: tool.name, description: tool.description, category: tool.category, arguments: mcpSchema(tool), ...where, ...(sample.length ? { examples: sample } : {}) }, null, 2));
}

/** What search_tools answers. On the hosted server a tool it does not run says so after its description. */
function search(args: Record<string, unknown>, remote: boolean): Reply {
  const { query = '', category, limit } = args as { query?: unknown; category?: unknown; limit?: unknown };
  if (typeof query !== 'string') return fail('"query" must be a string');
  if (category !== undefined && !(CATEGORIES as readonly unknown[]).includes(category)) return fail(`"category" must be one of: ${CATEGORIES.join(', ')}`);
  const found = searchTools(tools, query, { category: category as string | undefined, limit: typeof limit === 'number' ? Math.min(50, Math.max(1, Math.floor(limit))) : undefined });
  if (found.length === 0) return say(`No tool matches "${query}". Try fewer or different words, or browse a category: ${CATEGORIES.join(', ')}.`);
  const mark = (tool: Tool) => (remote && localOnlyReason(tool) ? ' [local install only]' : '');
  return say(found.map((tool) => `${tool.id}: ${tool.description}${mark(tool)}`).join('\n'));
}

/** A server with Gruntkit's tools on it, not yet connected to a transport. `run` runs a tool where this server runs. */
export function createMcpServer(options: McpOptions, run: Runner): Server {
  const remote = options.remote === true;
  const exposed = exposedTools(options);
  const listed = listedTools(options);
  const server = new Server(
    { name: 'gruntkit', title: 'Gruntkit', version: VERSION, websiteUrl: 'https://gruntkit.com' },
    { capabilities: { tools: {} }, instructions: instructions(options, exposed.map((tool) => tool.id)) },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: listed }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name } = request.params;
    const args = request.params.arguments ?? {};
    if (!options.all && name === SEARCH) return search(args, remote);
    if (!options.all && name === DESCRIBE) {
      const id = (args as { tool?: unknown }).tool;
      return typeof id === 'string' ? describe(id, remote) : fail('"tool" must be a tool id');
    }
    if (!options.all && name === RUN) return runById((args as { tool?: unknown }).tool, (args as { arguments?: unknown }).arguments, run, remote);
    if (!options.all && !exposed.some((tool) => tool.id === name)) return unknown(name);
    return runById(name, args, run, remote);
  });
  return server;
}
