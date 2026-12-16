// Runs, in this process, every worked example of each tool that src/remote.ts would let the hosted MCP server run if
// LOCAL_ENGINES were empty, on the Worker's platform (src/mcp-http.ts), and prints the failures as JSON:
// { examples, failed: { [engine]: ["tool#index: problem"] } }. test/remote.test.ts starts it with
// --disallow-code-generation-from-strings, so that eval and new Function throw here as they do in Workers.
import { workerPlatform } from '../src/mcp-http.ts';
import { localOnlyReason, LOCAL_ENGINES } from '../src/remote.ts';
import { selftest } from '../src/selftest.ts';
import { getTool, tools } from '../src/tools.ts';

// The rule without its list of engines: what remains is what the list must account for.
const candidates = tools.filter((tool) => {
  const reason = localOnlyReason(tool);
  return reason === undefined || reason === LOCAL_ENGINES[tool.engine.id];
});
const results = await selftest(candidates, workerPlatform(fetch));
const failed: Record<string, string[]> = {};
for (const result of results.filter((one) => !one.ok)) {
  const engine = getTool(result.tool)!.engine.id;
  (failed[engine] ??= []).push(`${result.tool}#${result.index}: ${result.problem ?? ''}`.slice(0, 300));
}
process.stdout.write(JSON.stringify({ tools: candidates.length, examples: results.length, failed }));
