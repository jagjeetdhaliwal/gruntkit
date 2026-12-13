import type { Engine } from '../../registry.ts';
import { compareCodePoints, foldCase, joinLines, randomBelow, removeStrayJoiners, splitLines } from './shared.ts';
import { htmlToText } from './html.ts';

const input = { type: 'text', description: 'The text, one item per line.', required: true } as const;

const STRAIGHTEN: [RegExp, string][] = [[/[‘’‚‛]/g, "'"], [/[“”„‟]/g, '"']];
export const straightenQuotes = (text: string) => STRAIGHTEN.reduce((out, [from, to]) => out.replace(from, to), text);

const simpleOps = ['remove-empty', 'reverse', 'shuffle', 'trim', 'collapse-spaces', 'straight-quotes'] as const;

/** Line and whitespace operations that need no options. */
export const lineOps: Engine = {
  id: 'line-ops',
  params: {
    input: { ...input, description: 'The text to change.' },
    op: { type: 'enum', values: simpleOps, description: 'The operation.', required: true },
  },
  run({ input: text, op }) {
    const split = splitLines(text);
    const { lines } = split;
    switch (op as (typeof simpleOps)[number]) {
      case 'remove-empty': {
        const kept = lines.filter((line) => line.trim() !== '');
        return { text: joinLines(kept, split), data: { removed: lines.length - kept.length, lines: kept.length } };
      }
      case 'reverse': return { text: joinLines([...lines].reverse(), split) };
      case 'shuffle': {
        // Fisher-Yates with unbiased random indices.
        const out = [...lines];
        for (let i = out.length - 1; i > 0; i--) {
          const j = randomBelow(i + 1);
          [out[i], out[j]] = [out[j]!, out[i]!];
        }
        return { text: joinLines(out, split) };
      }
      case 'trim': return { text: joinLines(lines.map((line) => line.trim()), split) };
      case 'collapse-spaces': return { text: joinLines(lines.map((line) => line.replace(/[ \t]{2,}/g, ' ')), split) };
      default: return { text: straightenQuotes(text) };
    }
  },
};

export const dedupeLines: Engine = {
  id: 'dedupe-lines',
  params: {
    input,
    caseSensitive: { type: 'boolean', description: 'Treat "A" and "a" as different lines.', default: true },
    ignoreWhitespace: { type: 'boolean', description: 'Compare lines with leading and trailing whitespace removed.', default: false },
  },
  run({ input: text, caseSensitive, ignoreWhitespace }) {
    const split = splitLines(text);
    const seen = new Set<string>();
    const kept = split.lines.filter((line) => {
      let key = ignoreWhitespace ? line.trim() : line;
      if (!caseSensitive) key = foldCase(key);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return { text: joinLines(kept, split), data: { removed: split.lines.length - kept.length, lines: kept.length } };
  },
};

/** Split into digit runs and the text between them. */
const chunks = (line: string) => line.match(/\d+|\D+/g) ?? [];

function compareNatural(a: string, b: string): number {
  const x = chunks(a);
  const y = chunks(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const p = x[i]!;
    const q = y[i]!;
    const bothDigits = /^\d/.test(p) && /^\d/.test(q);
    let d: number;
    if (bothDigits) {
      const m = p.replace(/^0+(?=\d)/, '');
      const n = q.replace(/^0+(?=\d)/, '');
      d = m.length - n.length || compareCodePoints(m, n);
    } else {
      d = compareCodePoints(p, q);
    }
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
/** A number with thousands commas, such as 1,000 or -12,345.6. */
const GROUPED = /^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/;
const numberOf = (line: string): number | undefined => {
  const text = line.trim();
  return NUMBER.test(text) ? Number(text) : GROUPED.test(text) ? Number(text.replace(/,/g, '')) : undefined;
};
const sortModes = ['dictionary', 'alphabetical', 'natural', 'length', 'numeric'] as const;
/** Root-locale Unicode collation: accented letters sort with their base letter (ápple beside apple, not after Z). */
const COLLATOR = new Intl.Collator('und', { sensitivity: 'variant', numeric: false });
const FOLDED = new Intl.Collator('und', { sensitivity: 'accent', numeric: false });

export const sortLines: Engine = {
  id: 'sort-lines',
  params: {
    input,
    by: { type: 'enum', values: sortModes, description: 'dictionary: as a dictionary orders words, accented letters beside their plain ones (Unicode collation); alphabetical: by Unicode code point (exact and the same everywhere, but É comes after Z); natural: digit runs compare as numbers ("item2" before "item10"); length: by character count; numeric: lines that are numbers by value (1,000 counts as a thousand), other lines last.', default: 'dictionary' },
    descending: { type: 'boolean', description: 'Reverse the order.', default: false },
    caseSensitive: { type: 'boolean', description: 'When false, lines are compared in lower case.', default: false },
  },
  run({ input: text, by, descending, caseSensitive }) {
    const split = splitLines(text);
    const fold = (line: string) => (caseSensitive ? line : line.toLowerCase());
    const direction = descending ? -1 : 1;
    let sorted: string[];
    if (by === 'numeric') {
      const numbers = split.lines.filter((line) => numberOf(line) !== undefined);
      const rest = split.lines.filter((line) => numberOf(line) === undefined);
      numbers.sort((a, b) => direction * (numberOf(a)! - numberOf(b)!));
      sorted = [...numbers, ...rest];
    } else {
      const compare = by === 'natural'
        ? (a: string, b: string) => compareNatural(fold(a), fold(b))
        : by === 'length'
          ? (a: string, b: string) => [...a].length - [...b].length
          : by === 'dictionary'
            // Case-sensitive ties broken by code point so the order is total; otherwise equal lines keep their order.
            ? (a: string, b: string) => (caseSensitive ? COLLATOR.compare(a, b) || compareCodePoints(a, b) : FOLDED.compare(a, b))
            : (a: string, b: string) => compareCodePoints(fold(a), fold(b));
      // Array.prototype.sort is stable, so equal lines keep their input order.
      sorted = [...split.lines].sort((a, b) => direction * compare(a, b));
    }
    return { text: joinLines(sorted, split), data: { lines: sorted.length } };
  },
};

export const stripHtml: Engine = {
  id: 'strip-html',
  params: { input: { type: 'text', description: 'HTML markup.', required: true } },
  run({ input: html }) {
    return { text: htmlToText(html) };
  },
};

const flag = (description: string, enabled: boolean) => ({ type: 'boolean', description, default: enabled }) as const;

/** Several clean-up steps in one call, applied in the order the params are listed. */
export const textCleaner: Engine = {
  id: 'text-cleaner',
  params: {
    input: { type: 'text', description: 'The text to clean.', required: true },
    stripHtml: flag('Step 1: remove HTML tags and decode entities.', false),
    removeInvisible: flag('Step 2: delete zero-width characters, byte order marks and soft hyphens (U+200B-U+200D, U+2060, U+FEFF, U+00AD). A zero-width joiner or non-joiner is kept where it joins: inside an emoji sequence, or between Indic, Arabic-script or other letters that use it.', true),
    normalizeSpaces: flag('Step 3: turn no-break and other Unicode space characters into plain spaces.', true),
    straightQuotes: flag('Step 4: replace curly quotes and apostrophes with straight ones.', false),
    trimLines: flag('Step 5: remove whitespace at the start and end of every line.', true),
    collapseSpaces: flag('Step 6: collapse runs of spaces and tabs inside a line into one space.', true),
    collapseBlankLines: flag('Step 7: reduce runs of blank lines to a single blank line and drop blank lines at the start and end.', true),
    removeEmptyLines: flag('Step 8: delete every blank line.', false),
    removeDuplicateLines: flag('Step 9: keep only the first of each repeated line.', false),
  },
  run(args) {
    let text: string = args.input;
    if (args.stripHtml) text = htmlToText(text);
    if (args.removeInvisible) text = removeStrayJoiners(text.replace(/[\u200b\u2060\ufeff\u00ad]/g, ''));
    if (args.normalizeSpaces) text = text.replace(/[   -   　]/g, ' ');
    if (args.straightQuotes) text = straightenQuotes(text);
    const split = splitLines(text);
    let lines = split.lines;
    if (args.trimLines) lines = lines.map((line) => line.trim());
    if (args.collapseSpaces) lines = lines.map((line) => line.replace(/[ \t]{2,}/g, ' '));
    const blank = (line: string | undefined) => line !== undefined && line.trim() === '';
    if (args.collapseBlankLines) {
      lines = lines.filter((line, i) => !(blank(line) && (i === 0 || blank(lines[i - 1]))));
      while (blank(lines[lines.length - 1])) lines.pop();
    }
    if (args.removeEmptyLines) lines = lines.filter((line) => !blank(line));
    if (args.removeDuplicateLines) {
      lines = [...new Set(lines)];
      // Dropping a repeated line can leave the one blank line last; keep step 7's promise.
      if (args.collapseBlankLines) while (blank(lines[lines.length - 1])) lines.pop();
    }
    const out = joinLines(lines, split);
    return { text: out, data: { lines: lines.length, charactersBefore: [...args.input].length, charactersAfter: [...out].length } };
  },
};
