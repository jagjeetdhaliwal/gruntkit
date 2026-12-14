import type { Engine } from '../../registry.ts';
import { caseWords, isProse, sentenceProse } from './shared.ts';

/** Split on spaces, punctuation and camelCase boundaries, dropping Latin-style accents. */
const words = (input: string): string[] => caseWords(input).map((word) => word.toLowerCase());

const styles = ['dot', 'path', 'sentence'] as const;

/** Word-based case styles that `text-case` does not have. */
export const caseStyle: Engine = {
  id: 'text-case-style',
  params: {
    input: { type: 'text', description: 'The text or identifier to convert.', required: true },
    to: { type: 'enum', values: styles, description: 'Target style.', required: true },
  },
  run({ input, to }) {
    if (to === 'sentence' && isProse(input)) return { text: sentenceProse(input) };
    // A list, one name a line, becomes one name a line.
    const text = /[\r\n]/.test(input.trim())
      ? input.split(/(\r\n|\r|\n)/).map((line: string, i: number) => (i % 2 === 0 && line.trim() ? convert(line, to as string) : line)).join('')
      : convert(input, to as string);
    // Only spaces or punctuation typed: say why the result is blank.
    return { text, ...(input.trim() && !text.trim() ? { note: 'No letters or digits found, so there is nothing to convert.' } : {}) };
  },
};

function convert(input: string, to: string): string {
  const parts = words(input);
  switch (to as (typeof styles)[number]) {
    case 'dot': return parts.join('.');
    case 'path': return parts.join('/');
    default: {
      const joined = parts.join(' ');
      const first = String.fromCodePoint(joined.codePointAt(0) ?? 0x20).trim();
      return first.toUpperCase() + joined.slice(first.length);
    }
  }
}
