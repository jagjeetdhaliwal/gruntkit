// jq filters over JSON, run by jq 1.8 itself compiled to WebAssembly (jq-wasm, MIT; jq is MIT),
// loaded on first use. jq here has no access to files or the real environment: $ENV holds only
// WebAssembly placeholders, and modules cannot be imported.
import { ToolError, type Engine, type ToolResult } from '../../registry.ts';
import { need, type Platform } from '../../platform.ts';
import { describeJsonError } from './json-tools.ts';

export interface JqOptions { raw?: boolean; compact?: boolean; slurp?: boolean; nullInput?: boolean; sortKeys?: boolean; tab?: boolean; variables?: string }

/** The jq command-line flags for a set of options; throws on badly written variables. */
export function jqFlags(options: JqOptions): string[] {
  const flags: string[] = [];
  if (options.raw) flags.push('-r');
  if (options.compact) flags.push('-c');
  else if (options.tab) flags.push('--tab');
  if (options.slurp) flags.push('-s');
  if (options.nullInput) flags.push('-n');
  if (options.sortKeys) flags.push('-S');
  const text = options.variables?.trim();
  if (text) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new ToolError(`variables must be a JSON object such as {"min": 3}: ${describeJsonError(text) ?? (error as Error).message}`);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new ToolError('variables must be a JSON object such as {"min": 3, "name": "Ada"}');
    for (const [name, value] of Object.entries(parsed)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new ToolError(`"${name}" cannot be a jq variable name; use letters, digits and _`);
      flags.push('--argjson', name, JSON.stringify(value));
    }
  }
  return flags;
}

/** Tidy jq's error text: drop the "jq: error" prefix noise but keep the position and caret lines. */
export const jqMessage = (stderr: string): string => stderr.trim().replace(/^jq: error(?: \(at [^)]*\))?: /, '').replace(/^jq: /, '');

export const jqFilter: Engine = {
  id: 'jq-filter',
  params: {
    filter: { type: 'text', required: true, description: 'The jq filter, such as .items[] | select(.price > 10) | .name' },
    input: { type: 'text', default: '', description: 'The JSON input: one value, or several one after another (JSON Lines). Leave empty with nullInput.' },
    raw: { type: 'boolean', default: false, description: 'Write strings without quotes (jq -r).' },
    compact: { type: 'boolean', default: false, description: 'One line per result (jq -c).' },
    slurp: { type: 'boolean', default: false, description: 'Read all input values into one array first (jq -s).' },
    nullInput: { type: 'boolean', default: false, description: 'Run the filter once with null as input, ignoring the input (jq -n).' },
    sortKeys: { type: 'boolean', default: false, description: 'Sort the keys of every object in the output (jq -S).' },
    variables: { type: 'text', default: '', description: 'Optional JSON object of variables, such as {"min": 3}, used in the filter as $min (jq --argjson).' },
  },
  async run({ filter, input, raw, compact, slurp, nullInput, sortKeys, variables }, platform: Platform): Promise<ToolResult> {
    if (!String(filter).trim()) throw new ToolError('The filter is empty; use . to print the input unchanged');
    if (!nullInput && !String(input).trim()) throw new ToolError('The JSON input is empty; paste some JSON, or turn on nullInput');
    const flags = jqFlags({ raw, compact, slurp, nullInput, sortKeys, variables });
    const jq = need(platform, 'jq');
    const source = nullInput ? 'null' : String(input);
    const result = await jq(source, filter, flags);
    if (result.exitCode !== 0 && result.stderr) throw new ToolError(jqMessage(result.stderr));
    // The values as data: jq -c prints exactly one JSON value per line.
    const compactRun = raw || result.stdout === '' ? undefined : await jq(source, filter, [...flags.filter((f) => f !== '-c' && f !== '-r' && f !== '--tab'), '-c']);
    const outputs = result.stdout === '' ? [] : compactRun ? compactRun.stdout.split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as unknown) : undefined;
    const warnings = result.stderr.trim();
    return {
      text: result.stdout + (warnings ? `${result.stdout ? '\n' : ''}stderr: ${warnings}` : ''),
      data: { ...(outputs ? { results: outputs, count: outputs.length } : {}), jq: result.version, ...(warnings ? { stderr: warnings } : {}) },
    };
  },
};
