import { ToolError, type Engine } from '../registry.ts';
import { assertExactNumbers } from './json-number.ts';
import { stringifyJson } from './json-deep.ts';
import { locateJsonError } from './data/json-tools.ts';

/** Where a JSON.parse failure happened: the runtime's position when it gives one, else the first error a JSON scanner finds. */
function locate(input: string, message: string): { position?: number; line?: number; column?: number } {
  const match = /position (\d+)/.exec(message);
  if (!match) {
    const found = locateJsonError(input);
    return found ? { position: found.position, line: found.line, column: found.column } : {};
  }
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
      const at = where.line !== undefined && !/line \d+/.test(message) ? ` (line ${where.line}, column ${where.column})` : '';
      if (mode === 'validate') return { text: `invalid: ${message}${at}`, data: { valid: false, error: message, ...where } };
      throw new ToolError(`Invalid JSON: ${message}${at}`);
    }
    // Validation only reports syntax; formatting would re-print, so it must not round big integers.
    if (mode !== 'validate') assertExactNumbers(input);
    if (mode === 'validate') return { text: 'valid', data: { valid: true } };
    const spaces = Math.min(10, Math.max(0, Math.trunc(indent)));
    return { text: stringifyJson(parsed, mode === 'minify' ? 0 : spaces, sort) };
  },
};
