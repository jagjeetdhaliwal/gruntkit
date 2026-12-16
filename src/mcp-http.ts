// The hosted MCP server: https://gruntkit.com/mcp, answered by the site's Worker (web/worker.js loads this module
// the first time /mcp is asked for, so the website's own requests never load it). It speaks MCP's Streamable HTTP
// transport statelessly: each POST is answered on its own with JSON, nothing is kept between requests, there are no
// sessions or accounts, and nothing about the arguments is stored or logged. It lists the same three tools as the
// stdio server (src/mcp-server.ts), and runs the tools src/remote.ts allows.
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { fetchRates } from './engines/money/rates-fetch.ts';
import { UnsupportedError } from './errors.ts';
import { createMcpServer, fail, say, type Reply, type Runner } from './mcp-server.ts';
import type { Platform } from './platform.ts';
import { runTool } from './registry.ts';

import { LOCAL_INSTALL, MAX_BODY_BYTES, MAX_REPLY_BYTES, PREVIEW_CHARS, fromAnthropic } from './remote.ts';

export { MAX_BODY_BYTES, MAX_REPLY_BYTES, PREVIEW_CHARS };
export const MCP_PATH = '/mcp';

/** The Workers rate limiting binding (wrangler.jsonc "ratelimits"). */
export interface RateLimit { limit(options: { key: string }): Promise<{ success: boolean }> }

export interface McpContext {
  /** Per IP address; without it (the Node tests), requests are not limited. */
  rateLimit?: RateLimit;
  /** Per IP address for Anthropic's outbound ranges (src/remote.ts), a higher limit; without it they use rateLimit. */
  anthropicRateLimit?: RateLimit;
  /** Answers this site's own /api/ routes in-process: the exchange-rate tables and the breach check's hash ranges. */
  siteFetch: typeof fetch;
}

// Browsers may call the endpoint from any page (an MCP inspector, a web client): it takes no credentials and reads
// nothing of the caller's, so every origin is allowed. A request whose Origin is not a web origin at all ("null" from
// a sandboxed frame or a file, or a scheme other than http and https) is refused, as the transport's specification
// asks servers to check the Origin of each request.
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Authorization, MCP-Protocol-Version, Mcp-Session-Id, Last-Event-ID',
  'Access-Control-Expose-Headers': 'MCP-Protocol-Version, Mcp-Session-Id',
  'Access-Control-Max-Age': '86400',
};

/** Whether a request's Origin header, when it has one, names a web page that may call the endpoint. */
export function allowedOrigin(origin: string | null): boolean {
  if (origin === null) return true;
  try {
    const url = new URL(origin);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === origin;
  } catch {
    return false;
  }
}

const finish = (response: Response): Response => {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(CORS)) headers.set(name, value);
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Robots-Tag', 'noindex');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
};

/** A JSON-RPC error answered before the transport sees the request (the id is unknown then, so it is null). */
const rpcError = (status: number, code: number, message: string, headers: Record<string, string> = {}): Response =>
  finish(new Response(JSON.stringify({ jsonrpc: '2.0', error: { code, message }, id: null }), { status, headers: { 'Content-Type': 'application/json', ...headers } }));

/** The body as text, or undefined when it is over MAX_BODY_BYTES; reading stops there. */
async function readCapped(request: Request): Promise<string | undefined> {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return undefined;
    }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.byteLength;
  }
  return new TextDecoder().decode(all);
}

/** A result too large to send is cut to its start, with what was cut and how to get all of it. */
export function fitReply(text: string): Reply {
  const bytes = new TextEncoder().encode(JSON.stringify(text)).length;
  if (bytes <= MAX_REPLY_BYTES) return say(text);
  const megabytes = (new TextEncoder().encode(text).length / 1024 / 1024).toFixed(1);
  const head = Array.from(text.slice(0, PREVIEW_CHARS + 1)).slice(0, PREVIEW_CHARS).join('');
  return say(`The result is ${megabytes} MB, more than the hosted server sends (${MAX_REPLY_BYTES / 1024 / 1024} MB). The local install (${LOCAL_INSTALL}) saves a result this large to a file. Its first ${PREVIEW_CHARS.toLocaleString('en')} characters:\n\n${head}`);
}

/** What the Worker gives engines: the exchange-rate tables and the breach check, both from this site's own routes. Nothing else. */
export function workerPlatform(siteFetch: typeof fetch): Platform {
  return {
    exchangeRates: (path) => fetchRates(path, siteFetch),
    pwnedRange: async (prefix) => {
      const response = await siteFetch(`https://gruntkit.com/api/pwned/${prefix}`, { headers: { Accept: 'text/plain' } });
      if (!response.ok) throw new UnsupportedError(`The breach check is unavailable right now (gruntkit.com answered ${response.status})`);
      return response.text();
    },
  };
}

/** Runs a tool in the Worker, with the result's note after its text as the stdio server sends it. */
export const workerRunner = (platform: Platform): Runner => async (tool, args) => {
  try {
    const result = await runTool(tool, args, platform);
    return fitReply(result.note ? `${result.text}\n\nNote: ${result.note}` : result.text);
  } catch (error) {
    if (error instanceof UnsupportedError) return fail(`${error.message}. The local install (${LOCAL_INSTALL}) runs every tool.`);
    throw error;
  }
};

/** Answers one request for /mcp. */
export async function handleMcp(request: Request, context: McpContext): Promise<Response> {
  if (request.method === 'OPTIONS') return finish(new Response(null, { status: 204 }));
  if (!allowedOrigin(request.headers.get('Origin'))) return rpcError(403, -32000, 'Forbidden: the Origin header is not a web origin');
  // Stateless: there is no stream to open with GET and no session to end with DELETE.
  if (request.method !== 'POST') return rpcError(405, -32000, 'Method not allowed: send JSON-RPC messages with POST', { Allow: 'POST, OPTIONS' });

  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  const limiter = (fromAnthropic(ip) && context.anthropicRateLimit) || context.rateLimit;
  if (limiter) {
    const { success } = await limiter.limit({ key: ip });
    if (!success) return rpcError(429, -32000, 'Too many requests: try again in a minute', { 'Retry-After': '60' });
  }

  const declared = Number(request.headers.get('Content-Length') ?? '0');
  if (declared > MAX_BODY_BYTES) return rpcError(413, -32000, `Request body too large: at most ${MAX_BODY_BYTES / 1024 / 1024} MB`);
  const body = await readCapped(request);
  if (body === undefined) return rpcError(413, -32000, `Request body too large: at most ${MAX_BODY_BYTES / 1024 / 1024} MB`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return rpcError(400, -32700, 'Parse error: the body is not JSON');
  }

  const server = createMcpServer({ remote: true }, workerRunner(workerPlatform(context.siteFetch)));
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return finish(await transport.handleRequest(request, { parsedBody: parsed }));
  } finally {
    await server.close();
  }
}
