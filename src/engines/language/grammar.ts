// English grammar, spelling and style checks with Harper (harper.js, Apache-2.0), which runs
// locally: in a worker in browsers, in-process in Node. The engine numbers each problem by
// line and column and applies the first suggestion of each to give a corrected text.
import { need, type GrammarLint } from '../../platform.ts';
import { ToolError, type Engine } from '../../registry.ts';

export const DIALECTS = ['american', 'british', 'australian', 'canadian', 'indian'] as const;
const MAX_CHARS = 200_000;

export interface GrammarIssue extends GrammarLint {
  line: number;
  column: number;
  /** The text the problem covers. */
  problem: string;
}

/** 1-based line and column (in characters) of each offset. */
function locate(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, offset);
  const lineStart = before.lastIndexOf('\n') + 1;
  return { line: before.split('\n').length, column: [...before.slice(lineStart)].length + 1 };
}

/** The text with one suggestion applied: replaced, removed, or inserted after the problem. */
export function applySuggestion(text: string, issue: Pick<GrammarLint, 'start' | 'end'>, suggestion: GrammarLint['suggestions'][number]): string {
  if (suggestion.kind === 'remove') return text.slice(0, issue.start) + text.slice(issue.end);
  if (suggestion.kind === 'insert-after') return text.slice(0, issue.end) + suggestion.text + text.slice(issue.end);
  return text.slice(0, issue.start) + suggestion.text + text.slice(issue.end);
}

/** Every issue's first suggestion applied, from the end so earlier offsets stay right; overlapping ones are skipped. */
export function applyAll(text: string, issues: GrammarLint[]): string {
  let out = text;
  let limit = Infinity;
  for (const issue of [...issues].sort((a, b) => b.start - a.start)) {
    const first = issue.suggestions[0];
    if (!first || issue.end > limit) continue;
    out = applySuggestion(out, issue, first);
    limit = issue.start;
  }
  return out;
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
    const lints = await need(platform, 'grammar').check(input, { dialect: args.dialect, markdown: args.markdown === true });
    const issues: GrammarIssue[] = lints.map((lint) => ({ ...lint, ...locate(input, lint.start), problem: input.slice(lint.start, lint.end) }));
    const corrected = applyAll(input, issues);
    const lines = issues.map((issue, i) => {
      const fixes = issue.suggestions.slice(0, 3).map(describe);
      return `${i + 1}. Line ${issue.line}, column ${issue.column}, "${issue.problem}" (${issue.kind}): ${issue.message}${fixes.length ? ` Suggestion: ${fixes.join(' or ')}.` : ''}`;
    });
    const text = issues.length === 0
      ? 'No problems found.'
      : `${issues.length} problem${issues.length === 1 ? '' : 's'} found.\n${lines.join('\n')}\n\nWith the first suggestion for each:\n${corrected}`;
    return { text, data: { count: issues.length, issues, corrected } };
  },
};
