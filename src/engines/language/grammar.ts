// English grammar, spelling and style checks with Harper (harper.js, Apache-2.0), which runs
// locally: in a worker in browsers, in-process in Node. The engine numbers each problem by
// line and column and applies the first suggestion of each to give a corrected text.
import { need, type GrammarLint } from '../../platform.ts';
import { ToolError, type Engine } from '../../registry.ts';

export const DIALECTS = ['american', 'british', 'australian', 'canadian', 'indian'] as const;
const MAX_CHARS = 200_000;
/**
 * Longest run of non-space characters given to Harper. Its spelling suggestions take time growing
 * with a word's length (seconds at 1,000 characters), and at about 5,000 its WebAssembly aborts.
 * No English word comes near this, so longer runs (long numbers, encoded data) are left out.
 */
export const MAX_WORD = 100;
/** Most characters given to Harper at once; longer text is checked a group of paragraphs at a time. */
const CHUNK = 20_000;

export interface GrammarIssue extends GrammarLint {
  line: number;
  column: number;
  /** The text the problem covers. */
  problem: string;
}

/**
 * 1-based line and column (in characters) of offsets given in increasing order: each call
 * moves on from the last one, so locating every issue reads the text once.
 */
function locator(text: string): (offset: number) => { line: number; column: number } {
  let line = 1;
  let lineStart = 0;
  let column = 1;
  let reached = 0;
  return (offset) => {
    for (; reached < offset; reached++) {
      const code = text.charCodeAt(reached);
      if (code === 10 || (code === 13 && text.charCodeAt(reached + 1) !== 10)) { line++; lineStart = reached + 1; column = 1; continue; }
      // The low half of a surrogate pair does not start a new character.
      const low = code >= 0xdc00 && code <= 0xdfff;
      if (!(low && reached > lineStart && (text.charCodeAt(reached - 1) & 0xfc00) === 0xd800)) column++;
    }
    return { line, column };
  };
}

/**
 * The stretches of `text` to give Harper, as [start, end) offsets: runs of non-space characters
 * longer than MAX_WORD are left out, and the rest is cut at paragraph breaks (or, failing those,
 * line breaks or spaces) into pieces of at most CHUNK characters.
 */
export function segments(text: string): { pieces: [number, number][]; skipped: number } {
  const pieces: [number, number][] = [];
  let skipped = 0;
  const long = new RegExp(`\\S{${MAX_WORD + 1},}`, 'g');
  let from = 0;
  const add = (start: number, end: number) => {
    while (end - start > CHUNK) {
      const window = text.slice(start, start + CHUNK);
      const cut = [window.lastIndexOf('\n\n'), window.lastIndexOf('\n'), window.lastIndexOf(' ')].find((at) => at > CHUNK / 2);
      const stop = start + (cut === undefined ? CHUNK : cut + 1);
      pieces.push([start, stop]);
      start = stop;
    }
    if (text.slice(start, end).trim() !== '') pieces.push([start, end]);
  };
  for (const match of text.matchAll(long)) {
    add(from, match.index);
    from = match.index + match[0].length;
    skipped++;
  }
  add(from, text.length);
  return { pieces, skipped };
}

/** The text with one suggestion applied: replaced, removed, or inserted after the problem. */
export function applySuggestion(text: string, issue: Pick<GrammarLint, 'start' | 'end'>, suggestion: GrammarLint['suggestions'][number]): string {
  if (suggestion.kind === 'remove') return text.slice(0, issue.start) + text.slice(issue.end);
  if (suggestion.kind === 'insert-after') return text.slice(0, issue.end) + suggestion.text + text.slice(issue.end);
  return text.slice(0, issue.start) + suggestion.text + text.slice(issue.end);
}

/** Every issue's first suggestion applied, from the end so earlier offsets stay right; overlapping ones are skipped. */
export function applyAll(text: string, issues: GrammarLint[]): string {
  // Pieces are gathered from the end and joined once, rather than the whole text rebuilt per issue.
  const parts: string[] = [];
  let limit = text.length;
  for (const issue of [...issues].sort((a, b) => b.start - a.start)) {
    const first = issue.suggestions[0];
    if (!first || issue.end > limit) continue;
    parts.push(text.slice(issue.end, limit));
    if (first.kind === 'remove') parts.push('');
    else if (first.kind === 'insert-after') parts.push(text.slice(issue.start, issue.end) + first.text);
    else parts.push(first.text);
    limit = issue.start;
  }
  parts.push(text.slice(0, limit));
  return parts.reverse().join('');
}

const describe = (s: GrammarLint['suggestions'][number]) => (s.kind === 'remove' ? 'remove it' : s.kind === 'insert-after' ? `add "${s.text}" after it` : `"${s.text}"`);

export const grammarCheck: Engine = {
  id: 'grammar-check',
  params: {
    input: { type: 'text', required: true, description: 'English text to check.' },
    dialect: { type: 'enum', values: DIALECTS, default: 'british', description: 'Which English spelling and usage to expect.' },
    markdown: { type: 'boolean', default: false, description: 'Read the text as Markdown, so code, links and other markup are not checked.' },
  },
  async run(args, platform) {
    const input = String(args.input);
    if (input.trim() === '') throw new ToolError('There is no text to check');
    if (input.length > MAX_CHARS) throw new ToolError(`The text is ${input.length.toLocaleString('en-GB')} characters; the most is ${MAX_CHARS.toLocaleString('en-GB')}`);
    const grammar = need(platform, 'grammar');
    const options = { dialect: args.dialect, markdown: args.markdown === true };
    const { pieces, skipped } = segments(input);
    const lints: GrammarLint[] = [];
    for (const [start, end] of pieces) {
      for (const lint of await grammar.check(input.slice(start, end), options)) lints.push({ ...lint, start: lint.start + start, end: lint.end + start });
    }
    const locate = locator(input);
    const issues: GrammarIssue[] = lints.map((lint) => ({ ...lint, ...locate(lint.start), problem: input.slice(lint.start, lint.end) }));
    const corrected = applyAll(input, issues);
    const lines = issues.map((issue, i) => {
      const fixes = issue.suggestions.slice(0, 3).map(describe);
      return `${i + 1}. Line ${issue.line}, column ${issue.column}, "${issue.problem}" (${issue.kind}): ${issue.message}${fixes.length ? ` Suggestion: ${fixes.join(' or ')}.` : ''}`;
    });
    const note = skipped ? `\n(${skipped} run${skipped === 1 ? '' : 's'} of more than ${MAX_WORD} characters without a space ${skipped === 1 ? 'was' : 'were'} not checked.)` : '';
    const text = issues.length === 0
      ? `No problems found.${note}`
      : `${issues.length} problem${issues.length === 1 ? '' : 's'} found.\n${lines.join('\n')}${note}\n\nWith the first suggestion for each:\n${corrected}`;
    return { text, data: { count: issues.length, issues, corrected, ...(skipped ? { skippedLongRuns: skipped } : {}) } };
  },
};
