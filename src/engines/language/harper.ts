// Drives Harper (harper.js, Apache-2.0): one linter per dialect, its lints turned into plain
// GrammarLint records. Shared by Node (src/node/platform.ts) and the website's grammar worker;
// it takes the loaded harper.js module, so nothing here imports it.
import type { Grammar, GrammarLint } from '../../platform.ts';

type Harper = typeof import('harper.js');
type Binary = import('harper.js').BinaryModule;
type Dialect = Parameters<Grammar['check']>[1]['dialect'];

const KINDS = ['replace', 'remove', 'insert-after'] as const;

/** A Grammar that runs Harper in this thread, with `binary` (the WebAssembly, by URL or inlined). */
export function harperGrammar(harper: Harper, binary: Binary): Grammar {
  const dialects: Record<Dialect, number> = {
    american: harper.Dialect.American, british: harper.Dialect.British, australian: harper.Dialect.Australian,
    canadian: harper.Dialect.Canadian, indian: harper.Dialect.Indian,
  };
  const linters = new Map<Dialect, import('harper.js').LocalLinter>();
  return {
    async check(text, { dialect, markdown }) {
      let linter = linters.get(dialect);
      if (!linter) linters.set(dialect, (linter = new harper.LocalLinter({ binary, dialect: dialects[dialect] })));
      const lints = await linter.lint(text, { language: markdown ? 'markdown' : 'plaintext' });
      const out: GrammarLint[] = lints.map((lint) => {
        const span = lint.span();
        const result: GrammarLint = {
          start: span.start, end: span.end, kind: lint.lint_kind(), message: lint.message(),
          suggestions: lint.suggestions().map((s) => ({ kind: KINDS[s.kind()] ?? 'replace', text: s.get_replacement_text() }))
            // Harper sometimes offers the same word twice, once with a trailing space.
            .filter((s, i, all) => all.findIndex((t) => t.kind === s.kind && t.text.trim() === s.text.trim()) === i),
        };
        lint.free();
        return result;
      });
      return out.sort((a, b) => a.start - b.start || a.end - b.end);
    },
  };
}
