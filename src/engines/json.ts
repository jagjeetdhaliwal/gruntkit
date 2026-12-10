import { ToolError, type Engine } from '../registry.ts';
import { assertExactNumbers } from './json-number.ts';

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

/** Where a JSON.parse failure happened, when the runtime reports a position. */
function locate(input: string, message: string) {
  const match = /position (\d+)/.exec(message);
  if (!match) return {};
  const position = Number(match[1]);
  const before = input.slice(0, position);
  const line = before.split('\n').length;
  return { position, line, column: position - before.lastIndexOf('\n') };
}

export const json: Engine = {
  id: 'json',
  params: {
    input: { type: 'text', description: 'The JSON document.', required: true },
    mode: { type: 'enum', values: ['format', 'minify', 'validate'], description: 'What to do.', default: 'format' },
    indent: { type: 'number', description: 'Spaces per indent level (0-10).', default: 2 },
    sortKeys: { type: 'boolean', description: 'Sort object keys alphabetically.', default: false },
  },
  run({ input, mode, indent, sortKeys: sort }) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(input);
    } catch (error) {
      const message = (error as Error).message;
      const where = locate(input, message);
      if (mode === 'validate') return { text: `invalid: ${message}`, data: { valid: false, error: message, ...where } };
      throw new ToolError(`Invalid JSON: ${message}`);
    }
    // Validation only reports syntax; formatting would re-print, so it must not round big integers.
    if (mode !== 'validate') assertExactNumbers(input);
    if (mode === 'validate') return { text: 'valid', data: { valid: true } };
    if (sort) parsed = sortKeys(parsed);
    const spaces = Math.min(10, Math.max(0, Math.trunc(indent)));
    return { text: JSON.stringify(parsed, null, mode === 'minify' ? 0 : spaces) };
  },
};
