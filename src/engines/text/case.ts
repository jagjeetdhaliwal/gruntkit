import type { Engine } from '../../registry.ts';

/** Split on spaces, punctuation and camelCase boundaries, dropping accents. */
function words(input: string): string[] {
  return input
    .normalize('NFKD').replace(/\p{M}/gu, '')
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, '$1 $2')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((word) => word.toLowerCase());
}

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
        return { text: joined.charAt(0).toUpperCase() + joined.slice(1) };
      }
    }
  },
};
