// The Worker behind https://gruntkit.com/mcp (wrangler.mcp.jsonc). The site's Worker (web/worker.js) passes it each
// request for /mcp through a service binding; it has no address of its own. src/mcp-http.ts answers the request.
import { handleMcp, type RateLimit } from './mcp-http.ts';

interface Env {
  /** Requests a minute per IP address (wrangler.mcp.jsonc "ratelimits"). */
  MCP_RATE_LIMIT?: RateLimit;
  /** A higher limit for each of Anthropic's outbound addresses, which Claude's connectors share (src/remote.ts). */
  MCP_RATE_LIMIT_ANTHROPIC?: RateLimit;
  /** The site's Worker, for its /api/ routes: exchange-rate tables and the breach check's hash ranges. */
  SITE?: { fetch: typeof fetch };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const site = env.SITE;
    const siteFetch: typeof fetch = async (input, init) => {
      if (!site) throw new Error('The site is not bound to this Worker');
      const inner = new Request(input, init);
      // The routes limit requests per address: the caller's, not one shared by every MCP client.
      inner.headers.set('CF-Connecting-IP', request.headers.get('CF-Connecting-IP') ?? 'unknown');
      return site.fetch(inner);
    };
    return handleMcp(request, { rateLimit: env.MCP_RATE_LIMIT, anthropicRateLimit: env.MCP_RATE_LIMIT_ANTHROPIC, siteFetch });
  },
};
