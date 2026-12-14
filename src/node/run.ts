// Runs a tool for the CLI and the MCP server: file params arrive as paths,
// and files a tool returns are saved to disk.
import { dirname } from 'node:path';
import { runTool, ToolError, type Args, type Tool } from '../registry.ts';
import { loadFileArgs, saveOutputs } from './files.ts';
import { nodePlatform } from './platform.ts';

/** The extra argument file-producing tools accept outside the browser. */
export const OUTPUT_DIR = 'outputDir';

export interface NodeResult {
  text: string;
  data?: unknown;
  /** A warning or remark about the result, kept apart from the text so the text stays clean to pipe. */
  note?: string;
  /** Absolute paths of the files that were saved. */
  saved: string[];
}

function firstInputPath(tool: Tool, args: Args): string | undefined {
  for (const [key, param] of Object.entries(tool.params)) {
    if (param.type !== 'file') continue;
    const value = Array.isArray(args[key]) ? args[key][0] : args[key];
    if (typeof value === 'string') return value;
  }
  return undefined;
}

export async function runOnNode(tool: Tool, rawArgs: Args): Promise<NodeResult> {
  const { [OUTPUT_DIR]: outputDir, ...args } = rawArgs;
  if (outputDir !== undefined && typeof outputDir !== 'string') throw new ToolError(`${tool.id}: "${OUTPUT_DIR}" must be a directory path`);
  if (outputDir !== undefined && !tool.engine.outputsFiles) throw new ToolError(`${tool.id}: "${OUTPUT_DIR}" is only for tools that write files`);

  const result = await runTool(tool, await loadFileArgs(tool, args), await nodePlatform());
  const note = result.note ? { note: result.note } : {};
  if (!result.files?.length) return { text: result.text, data: result.data, ...note, saved: [] };

  // Default to the folder the input came from, so results land beside it.
  const input = firstInputPath(tool, args);
  const saved = await saveOutputs(result.files, outputDir ?? (input ? dirname(input) : process.cwd()));
  const text = [result.text, ...saved.map((path) => `Saved: ${path}`)].filter(Boolean).join('\n');
  return { text, data: result.data, ...note, saved };
}
