// Measures what an MCP client is sent when it asks the server for its tools: starts `gruntkit mcp` from source,
// once as it starts by default and once with --all, speaks JSON-RPC to it over stdin and stdout as a client does,
// and prints the size in bytes of each answer to tools/list.
//
//   node scripts/measure-mcp-listing.ts [path of a tokenizer module]
//
// Tokens depend on the model that reads the listing, so bytes are the measure; "÷ 4" is the usual rough
// conversion and is printed as an estimate. Given the path of a module that exports encode(text) and returns
// tokens (the gpt-tokenizer package's encoding files do), the script also prints that tokenizer's real count.
// The website's "For agents" page states the same byte counts, computed at build time (listingBytes in
// src/mcp.ts); test/mcp.test.ts checks that they equal what the running server sends.
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));

/** The server's whole answer to tools/list, as the one line of JSON it wrote. */
export function toolsListLine(flags: string[] = []): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, 'mcp', ...flags], { stdio: ['pipe', 'pipe', 'inherit'] });
    const send = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`);
    let pending = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      pending += chunk;
      for (let end = pending.indexOf('\n'); end >= 0; end = pending.indexOf('\n')) {
        const line = pending.slice(0, end);
        pending = pending.slice(end + 1);
        const { id } = JSON.parse(line) as { id?: number };
        if (id === 1) {
          send({ jsonrpc: '2.0', method: 'notifications/initialized' });
          send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
        } else if (id === 2) {
          child.kill();
          resolve(line);
        }
      }
    });
    child.on('error', reject);
    child.on('close', (code) => reject(new Error(`the server stopped (exit code ${code}) before it answered tools/list`)));
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'measure-mcp-listing', version: '0' } } });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const tokenizer = process.argv[2] ? (await import(pathToFileURL(process.argv[2]).href)) as { encode?: (text: string) => unknown[]; default?: { encode?: (text: string) => unknown[] } } : undefined;
  const encode = tokenizer?.encode ?? tokenizer?.default?.encode;
  if (process.argv[2] && !encode) throw new Error(`${process.argv[2]} exports no encode(text)`);
  for (const [mode, flags] of [['default', []], ['--all', ['--all']]] as const) {
    const line = await toolsListLine([...flags]);
    const { result } = JSON.parse(line) as { result: { tools: unknown[] } };
    const listing = JSON.stringify(result);
    const bytes = Buffer.byteLength(listing);
    console.log(`${mode}: ${result.tools.length} tools, ${bytes.toLocaleString('en')} bytes of JSON in the tools/list result (${Buffer.byteLength(line).toLocaleString('en')} with the JSON-RPC envelope), about ${Math.round(bytes / 4).toLocaleString('en')} tokens at 4 bytes a token (an estimate)${encode ? `, ${encode(listing).length.toLocaleString('en')} tokens by the given tokenizer` : ''}`);
  }
}
