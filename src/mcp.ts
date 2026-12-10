import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { VERSION } from './catalog.ts';
import { inputSchema, runTool, ToolError } from './registry.ts';
import { getTool, tools } from './tools.ts';

/** Serve every registry tool over MCP on stdin/stdout. */
export async function serveMcp(): Promise<void> {
  const server = new Server({ name: 'gruntkit', version: VERSION }, { capabilities: { tools: {} } });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((tool) => ({
      name: tool.id,
      title: tool.name,
      description: tool.description,
      inputSchema: inputSchema(tool),
      annotations: { readOnlyHint: true, openWorldHint: false },
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const tool = getTool(request.params.name);
    if (!tool) return { isError: true, content: [{ type: 'text', text: `Unknown tool "${request.params.name}"` }] };
    try {
      const result = await runTool(tool, request.params.arguments ?? {});
      return { content: [{ type: 'text', text: result.text }] };
    } catch (error) {
      // Input mistakes go back to the model as a tool error it can correct.
      if (error instanceof ToolError) return { isError: true, content: [{ type: 'text', text: error.message }] };
      throw error;
    }
  });

  await server.connect(new StdioServerTransport());
}
