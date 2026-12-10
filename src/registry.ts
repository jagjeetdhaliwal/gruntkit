// The registry is the single source of truth. An engine does the work; a tool
// is an engine plus a preset. MCP, the CLI, the catalog and the website are
// all generated from the same records.

export type ParamType = 'string' | 'text' | 'number' | 'boolean' | 'enum';

export interface Param {
  /** `text` is a string that is usually long or multi-line. */
  type: ParamType;
  description: string;
  required?: boolean;
  default?: string | number | boolean;
  /** Allowed values when type is `enum`. */
  values?: readonly string[];
}

export interface ToolResult {
  /** Human- and model-readable output. */
  text: string;
  /** The same result as structured data, when that is useful. */
  data?: unknown;
}

export type Args = Record<string, any>;

export interface Engine {
  id: string;
  params: Record<string, Param>;
  run(args: Args): ToolResult | Promise<ToolResult>;
}

export type Category = 'data' | 'encoding' | 'security' | 'text' | 'time';

export interface ToolSpec {
  id: string;
  name: string;
  description: string;
  category: Category;
  keywords?: string[];
  /** Engine arguments fixed by this tool; they are hidden from callers. */
  preset?: Args;
}

export interface Tool extends Required<ToolSpec> {
  engine: Engine;
  /** Engine params minus the ones the preset fixes. */
  params: Record<string, Param>;
}

/** An error caused by the caller's input, safe to show as-is. */
export class ToolError extends Error {
  override name = 'ToolError';
}

export function defineTool(engine: Engine, spec: ToolSpec): Tool {
  const preset = spec.preset ?? {};
  for (const key of Object.keys(preset)) {
    if (!(key in engine.params)) throw new Error(`${spec.id}: preset key "${key}" is not a param of ${engine.id}`);
  }
  const params = Object.fromEntries(Object.entries(engine.params).filter(([key]) => !(key in preset)));
  return { keywords: [], ...spec, preset, engine, params };
}

function coerce(tool: Tool, key: string, param: Param, value: unknown): unknown {
  const fail = (expected: string): never => {
    throw new ToolError(`${tool.id}: "${key}" must be ${expected}`);
  };
  switch (param.type) {
    case 'string':
    case 'text':
      return typeof value === 'string' ? value : fail('a string');
    case 'number': {
      const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
      return typeof n === 'number' && Number.isFinite(n) ? n : fail('a number');
    }
    case 'boolean':
      if (typeof value === 'boolean') return value;
      if (value === 'true') return true;
      if (value === 'false') return false;
      return fail('true or false');
    case 'enum':
      return typeof value === 'string' && param.values?.includes(value)
        ? value
        : fail(`one of: ${param.values?.join(', ')}`);
  }
}

/** Check and normalise caller arguments, then merge in defaults and the preset. */
export function resolveArgs(tool: Tool, raw: Args = {}): Args {
  const args: Args = {};
  for (const key of Object.keys(raw)) {
    if (!(key in tool.params)) {
      const known = Object.keys(tool.params).join(', ') || 'none';
      throw new ToolError(`${tool.id}: unknown parameter "${key}" (accepted: ${known})`);
    }
  }
  for (const [key, param] of Object.entries(tool.params)) {
    const value = raw[key];
    if (value === undefined || value === null) {
      if (param.default !== undefined) args[key] = param.default;
      else if (param.required) throw new ToolError(`${tool.id}: missing required parameter "${key}"`);
      continue;
    }
    args[key] = coerce(tool, key, param, value);
  }
  return { ...args, ...tool.preset };
}

export async function runTool(tool: Tool, raw: Args = {}): Promise<ToolResult> {
  return tool.engine.run(resolveArgs(tool, raw));
}

/** JSON Schema for a tool's input, as MCP and the catalog expect it. */
export function inputSchema(tool: Tool) {
  const properties: Record<string, object> = {};
  const required: string[] = [];
  for (const [key, param] of Object.entries(tool.params)) {
    const type = param.type === 'text' || param.type === 'enum' ? 'string' : param.type;
    properties[key] = {
      type,
      description: param.description,
      ...(param.type === 'enum' ? { enum: param.values } : {}),
      ...(param.default !== undefined ? { default: param.default } : {}),
    };
    if (param.required) required.push(key);
  }
  return { type: 'object' as const, properties, required, additionalProperties: false };
}
