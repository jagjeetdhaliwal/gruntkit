import { CASE_STYLE_LABELS } from '../value-labels.ts';
import { ToolError, type Engine } from '../registry.ts';
import { capitalise, caseWords, graphemeCount, isProse, titleProse } from './text/shared.ts';

export const textStats: Engine = {
  id: 'text-stats',
  params: { input: { type: 'text', description: 'The text to measure.', required: true } },
  run({ input }) {
    // Characters as people see them (grapheme clusters): an emoji with a skin tone, a flag or e plus a
    // combining accent is one. A CRLF line ending still counts as its two characters, as editors count it.
    const crlf = input.match(/\r\n/g)?.length ?? 0;
    const shown = {
      characters: graphemeCount(input) + crlf,
      charactersNoSpaces: graphemeCount(input.replace(/\s/g, '')),
      words: input.match(/\S+/g)?.length ?? 0,
      lines: input === '' ? 0 : input.split(/\r\n|\r|\n/).length,
      bytesUtf8: new TextEncoder().encode(input).length,
    };
    // Unicode code points too, for limits that count them; in the data only, so the text stays as it was.
    return { text: Object.entries(shown).map(([key, value]) => `${key}: ${value}`).join('\n'), data: { ...shown, codePoints: [...input].length } };
  },
};


const styles = ['lower', 'upper', 'title', 'camel', 'pascal', 'snake', 'kebab', 'constant'] as const;

export const textCase: Engine = {
  id: 'text-case',
  params: {
    input: { type: 'text', description: 'The text to convert.', required: true },
    to: { type: 'enum', values: styles, description: 'Target style: lower (hello world), upper (HELLO WORLD), title (Hello World), camel (helloWorld), pascal (HelloWorld), snake (hello_world), kebab (hello-world) or constant (HELLO_WORLD).', required: true, valueLabels: CASE_STYLE_LABELS },
  },
  run({ input, to }) {
    if (to === 'lower') return { text: input.toLowerCase() };
    if (to === 'upper') return { text: input.toUpperCase() };
    if (to === 'title' && isProse(input)) return { text: titleProse(input) };
    // A list, one name a line, becomes one identifier a line rather than one long joined identifier.
    const text = /[\r\n]/.test(input.trim())
      ? input.split(/(\r\n|\r|\n)/).map((line: string, i: number) => (i % 2 === 0 && line.trim() ? identifier(line, to as string) : line)).join('')
      : identifier(input, to as string);
    // Only spaces or punctuation typed: say why the result is blank.
    return { text, ...(input.trim() && !text.trim() ? { note: 'No letters or digits found, so there is nothing to convert.' } : {}) };
  },
};

function identifier(input: string, to: string): string {
  {
    const parts = caseWords(input);
    const lower = parts.map((word) => word.toLowerCase());
    switch (to as (typeof styles)[number]) {
      case 'title': return parts.map(capitalise).join(' ');
      case 'pascal': return parts.map(capitalise).join('');
      case 'camel': return lower.map((word, i) => (i === 0 ? word : capitalise(word))).join('');
      case 'snake': return lower.join('_');
      case 'kebab': return lower.join('-');
      default: return lower.join('_').toUpperCase();
    }
  }
}

const MAX_DIFF_CELLS = 4_000_000;

export const textDiff: Engine = {
  id: 'text-diff',
  params: {
    before: { type: 'text', description: 'The original text.', required: true },
    after: { type: 'text', description: 'The changed text.', required: true },
  },
  run({ before, after }) {
    // CRLF, LF and a lone CR all end a line, as in the other line tools; an empty text has no lines.
    const lineList = (text: string): string[] => (text === '' ? [] : text.split(/\r\n|\r|\n/));
    const a = lineList(before);
    const b = lineList(after);
    if (a.length * b.length > MAX_DIFF_CELLS) {
      throw new ToolError(`Too many lines to compare (${a.length.toLocaleString('en-US')} × ${b.length.toLocaleString('en-US')}). Compare up to about 2,000 lines each, or split the text into parts.`);
    }

    // Longest common subsequence table, filled from the end.
    const width = b.length + 1;
    const table = new Uint32Array((a.length + 1) * width);
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        table[i * width + j] = a[i] === b[j]
          ? table[(i + 1) * width + j + 1]! + 1
          : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
      }
    }
    const lines: string[] = [];
    let added = 0, removed = 0, i = 0, j = 0;
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j]) { lines.push(`  ${a[i]}`); i++; j++; }
      else if (j < b.length && (i === a.length || table[i * width + j + 1]! > table[(i + 1) * width + j]!)) { lines.push(`+ ${b[j]}`); added++; j++; }
      else { lines.push(`- ${a[i]}`); removed++; i++; }
    }
    // Same lines but different text: only the line endings changed (CRLF, LF or CR).
    const endingsOnly = added === 0 && removed === 0 && before !== after;
    if (endingsOnly) lines.push('(only the line endings differ)');
    const plural = (n: number) => `${n} line${n === 1 ? '' : 's'}`;
    const note = before === after ? (before === '' ? 'Both texts are empty.' : 'No differences: the two texts are the same.')
      : endingsOnly ? 'Only the line endings differ.' : `${plural(added)} added, ${plural(removed)} removed.`;
    return { text: lines.join('\n'), data: { added, removed, identical: before === after }, note };
  },
};
