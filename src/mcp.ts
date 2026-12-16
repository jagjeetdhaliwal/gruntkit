// The MCP server on stdin/stdout (`gruntkit mcp`). The tools and their answers are in src/mcp-server.ts, shared with
// the hosted server at gruntkit.com/mcp; this side runs tools on this machine, reading and saving files on disk.
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { saveOutputs } from './node/files.ts';
import { runOnNode } from './node/run.ts';
import { createMcpServer, say, type McpOptions, type Reply, type Runner } from './mcp-server.ts';

export { listedTools, listingBytes, mcpSchema, type McpOptions } from './mcp-server.ts';

/**
 * Common MCP clients refuse a message over 10 MB, and closing the connection loses every later call. A reply that big
 * is no use to a model either: the full text goes to a file, and the reply gives its start and where the file is.
 */
const MAX_REPLY_BYTES = 4 * 1024 * 1024;
const PREVIEW_CHARS = 20_000;
async function fitReply(text: string, id: string): Promise<Reply> {
  // JSON escaping can nearly double the bytes of markup-heavy text, so measure the escaped form.
  if (Buffer.byteLength(JSON.stringify(text)) <= MAX_REPLY_BYTES) return say(text);
  const [path] = await saveOutputs([{ name: `${id}-result.txt`, type: 'text/plain', bytes: new TextEncoder().encode(text) }], join(tmpdir(), 'gruntkit'));
  const megabytes = (Buffer.byteLength(text) / 1024 / 1024).toFixed(1);
  const head = Array.from(text.slice(0, PREVIEW_CHARS + 1)).slice(0, PREVIEW_CHARS).join('');
  return say(`The result is ${megabytes} MB, too large to send whole. Full result saved: ${path}\nIts first ${PREVIEW_CHARS.toLocaleString('en')} characters:\n\n${head}`);
}

const runHere: Runner = async (tool, args) => {
  const result = await runOnNode(tool, args);
  // The model sees a warning (a weak password, a file already under the target) along with the result.
  return fitReply(result.note ? `${result.text}\n\nNote: ${result.note}` : result.text, tool.id);
};

/** Serve the registry over MCP on stdin/stdout. */
export async function serveMcp(options: McpOptions = {}): Promise<void> {
  const server = createMcpServer({ ...options, remote: false }, runHere);
  // The SDK reads at most 10 MB per message by default; a large file's text sent inline needs more.
  await server.connect(new StdioServerTransport(undefined, undefined, { maxBufferSize: 64 * 1024 * 1024 }));
}
