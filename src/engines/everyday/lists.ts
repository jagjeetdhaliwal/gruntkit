// Reflowing text and turning lists into separated values and back.
import { ToolError, type Engine } from '../../registry.ts';

const LINE = /\r\n|\r|\n/;
/** A line that begins a list item: a bullet, or a number or single letter followed by . or ) ("1.", "2)", "a)"). */
const LIST_ITEM = /^(?:[-*\u2022\u2023\u25e6\u25aa\u2013\u2014]\s|\d{1,3}[.)]\s|\(?[a-z]\)\s)/u;

export const removeLineBreaks: Engine = {
  id: 'remove-line-breaks',
  params: {
    input: { type: 'text', description: 'The text, for example copied from a PDF or an email with a break at the end of every line.', required: true },
    keepParagraphs: { type: 'boolean', description: 'Keep blank lines as paragraph breaks and join only the lines inside each paragraph; a line that starts a list item (-, *, \u2022, 1., a)) also keeps its own line. When false, everything becomes one line.', default: true },
    joinHyphens: { type: 'boolean', description: 'When a line ends in a letter and a hyphen and the next starts with a lower-case letter, join the word without the hyphen ("exam-\\nple" becomes "example"). When false such a word keeps its hyphen with no space ("self-service").', default: false },
  },
  run({ input, keepParagraphs, joinHyphens }) {
    const lines = String(input).split(LINE).map((line) => line.trim());
    const paragraphs: string[][] = [[]];
    for (const line of lines) {
      if (line === '') { if (paragraphs[paragraphs.length - 1]!.length > 0) paragraphs.push([]); }
      else paragraphs[paragraphs.length - 1]!.push(line);
    }
    if (paragraphs[paragraphs.length - 1]!.length === 0) paragraphs.pop();
    // Built from pieces, looking only at the previous line's end: testing the whole text built so far on every
    // line made 200,000 lines take minutes.
    const join = (parts: string[]) => {
      const out: string[] = [];
      parts.forEach((line, i) => {
        const before = parts[i - 1];
        if (before === undefined) out.push(line);
        else if (/\p{L}-$/u.test(before) && /^\p{Ll}/u.test(line)) {
          // A word broken over two lines: joined without the hyphen when asked, else kept as a hyphenated word
          // ("self-" and "service" is "self-service", never "self- service").
          if (joinHyphens) out[out.length - 1] = out[out.length - 1]!.slice(0, -1);
          out.push(line);
        } else out.push(' ', line);
      });
      return out.join('');
    };
    // A list item starts its own line (with its wrapped continuation lines joined to it), so a bullet list copied
    // from a PDF is not merged into the paragraph above.
    const items = (lines: string[]) => lines.reduce<string[][]>((runs, line) => {
      if (runs.length === 0 || LIST_ITEM.test(line)) runs.push([line]); else runs[runs.length - 1]!.push(line);
      return runs;
    }, []);
    const text = keepParagraphs ? paragraphs.map((p) => items(p).map(join).join('\n')).join('\n\n') : join(paragraphs.flat());
    return { text, data: { linesBefore: lines.filter(Boolean).length, paragraphs: keepParagraphs ? paragraphs.length : Math.min(1, paragraphs.length) } };
  },
};

/** "\t" and "\n" typed as two characters mean a tab and a line break. */
const unescape = (value: string) => value.replace(/\\([tn\\])/g, (_, ch: string) => (ch === 't' ? '\t' : ch === 'n' ? '\n' : '\\'));

const QUOTES: Record<string, string> = { none: '', double: '"', single: "'", backtick: '`' };

/** Split on `separator`, honouring `quote`d items in which a doubled quote stands for one. */
function splitQuoted(text: string, separator: string, quote: string): string[] {
  if (!quote) return text.split(separator);
  const items: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === quote) {
      if (quoted && text[i + 1] === quote) { current += quote + quote; i++; continue; }
      quoted = !quoted;
      current += ch;
    } else if (!quoted && text.startsWith(separator, i)) {
      items.push(current);
      current = '';
      i += separator.length - 1;
    } else current += ch;
  }
  items.push(current);
  return items;
}

export const listJoin: Engine = {
  id: 'list-join',
  params: {
    input: { type: 'text', description: 'With join: one item per line. With split: the separated values.', required: true },
    direction: { type: 'enum', values: ['join', 'split'], description: 'join: lines to one separated line; split: separated values to one item per line.', default: 'join' },
    separator: { type: 'string', description: 'What goes between items, such as ", " or ";" or " | ". Type \\t for a tab. When splitting, spaces around the separator are ignored.', default: ', ' },
    quote: { type: 'enum', values: ['none', 'double', 'single', 'backtick'], description: 'Wrap each item in quotes when joining (a quote inside an item is doubled), or remove them when splitting.', default: 'none', valueLabels: { double: 'Double (")', single: "Single (')", backtick: 'Backtick (`)' } },
    trim: { type: 'boolean', description: 'Remove spaces around each item.', default: true },
    skipEmpty: { type: 'boolean', description: 'Leave out empty items.', default: true },
    unique: { type: 'boolean', description: 'Keep only the first of each repeated item.', default: false },
  },
  run({ input, direction, separator, quote, trim, skipEmpty, unique }) {
    const sep = unescape(String(separator));
    if (sep === '') throw new ToolError('"separator" is empty; use ", " or another separator');
    const mark = QUOTES[quote as string] ?? '';
    const text = String(input);
    let items: string[];
    if (direction === 'join') {
      items = text.split(LINE);
    } else {
      // Spaces around the separator are not part of it when splitting ("a, b" and "a,b" read the same).
      const bare = sep.trim() === '' ? sep : sep.trim();
      items = splitQuoted(text.replace(/(\r\n|\r|\n)+$/, ''), bare, mark);
      // Also with trim off: only the spaces next to a separator go, not those at the start or end of the text.
      if (bare !== sep || !trim) items = items.map((item, i) => (i > 0 ? item.replace(/^[ \t]+/, '') : item)).map((item, i, all) => (i < all.length - 1 ? item.replace(/[ \t]+$/, '') : item));
      if (mark) {
        items = items.map((item) => {
          const t = item.trim();
          return t.length >= 2 && t.startsWith(mark) && t.endsWith(mark) ? t.slice(1, -1).replaceAll(mark + mark, mark) : item;
        });
      }
    }
    if (trim) items = items.map((item) => item.trim());
    if (skipEmpty) items = items.filter((item) => item !== '');
    if (unique) items = [...new Set(items)];
    const out = direction === 'join'
      ? items.map((item) => (mark ? mark + item.replaceAll(mark, mark + mark) + mark : item)).join(sep)
      : items.join('\n');
    return { text: out, data: { items: items.length } };
  },
};
