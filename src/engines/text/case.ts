import type { Engine } from '../../registry.ts';
import { caseWords } from './shared.ts';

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
    const parts = words(input);
    switch (to as (typeof styles)[number]) {
      case 'dot': return { text: parts.join('.') };
      case 'path': return { text: parts.join('/') };
      default: {
        const joined = parts.join(' ');
        const first = String.fromCodePoint(joined.codePointAt(0) ?? 0x20).trim();
        return { text: first.toUpperCase() + joined.slice(first.length) };
      }
    }
  },
};
