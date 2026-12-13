// TypeScript (and TSX) to JavaScript with Sucrase's typescript and jsx transforms. Sucrase
// removes type syntax and compiles JSX; it never type-checks, so code with type errors
// converts just the same. Modern JavaScript (optional chaining, class fields...) is left as
// written. About 200 KB, so it is loaded on first use and never at startup.
import { ToolError, type Engine } from '../../registry.ts';

/** The exact library version; worked examples depend on its output. package.json pins the same. */
export const SUCRASE_LIBRARY = 'sucrase 3.35.1';

type Sucrase = typeof import('sucrase');
let sucrase: Promise<Sucrase> | undefined;
const load = (): Promise<Sucrase> => (sucrase ??= import('sucrase'));

const VALUE_WORDS = /\b(const|let|var|function|class|enum)\b|export\s*=/;

/**
 * Sucrase drops a namespace silently, even one that holds values, so refuse those rather
 * than lose code. Namespaces holding only types, and `declare` ones, are safe to remove.
 */
function valueNamespace(code: string): number | null {
  const pattern = /(^|[\n;{}])([ \t]*)(export[ \t]+)?(declare[ \t]+)?(namespace|module)[ \t]+[\w$.]+[ \t\n]*\{/g;
  for (let match = pattern.exec(code); match; match = pattern.exec(code)) {
    if (match[4]) continue;
    let depth = 1;
    let at = match.index + match[0].length;
    const start = at;
    while (at < code.length && depth > 0) {
      const ch = code[at++];
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
    }
    if (VALUE_WORDS.test(code.slice(start, at - 1))) return code.slice(0, match.index + match[1]!.length).split('\n').length;
  }
  return null;
}

export const tsToJs: Engine = {
  id: 'ts-to-js',
  params: {
    input: { type: 'text', description: 'TypeScript or TSX source.', required: true },
    jsx: { type: 'enum', values: ['automatic', 'classic', 'preserve', 'none'], description: 'automatic: JSX becomes react/jsx-runtime calls (React 17 and later); classic: React.createElement calls; preserve: JSX is left as written; none: no JSX, so old-style <Type>value casts can be read.', default: 'automatic' },
    keepUnusedImports: { type: 'boolean', description: 'Keep imports that are unused or used only as types. Off follows TypeScript\'s default and removes them; "import type" is always removed.', default: false },
  },
  async run({ input, jsx, keepUnusedImports }) {
    const code = String(input ?? '');
    if (!code.trim()) throw new ToolError('Paste some TypeScript to convert.');
    if (code.length > 2_000_000) throw new ToolError('The source is too long: keep it under 2,000,000 characters.');
    const namespaceLine = valueNamespace(code);
    if (namespaceLine !== null) {
      throw new ToolError(`Line ${namespaceLine}: a namespace that holds values is not supported, as stripping types cannot turn it into JavaScript. Rewrite it as a module or an object, or mark it "declare" if it only describes code that exists elsewhere.`);
    }
    const { transform } = await load();
    const withJsx = jsx !== 'none';
    let out: string;
    try {
      out = transform(code, {
        transforms: withJsx ? ['typescript', 'jsx'] : ['typescript'],
        jsxRuntime: withJsx ? (jsx as 'automatic' | 'classic' | 'preserve') : undefined,
        production: true,
        disableESTransforms: true,
        keepUnusedImports: Boolean(keepUnusedImports),
      }).code;
    } catch (error) {
      const failure = error as Error & { loc?: { line: number; column: number } };
      // Sucrase's parser recurses once per bracket level, so very deep nesting runs out of stack.
      if (failure instanceof RangeError && /call stack/i.test(failure.message)) throw new ToolError('The code nests brackets too deeply to convert (thousands of levels); flatten it');
      if (!(failure instanceof SyntaxError) && !failure.loc) throw error;
      const message = failure.message.replace(/\s*\(\d+:\d+\)$/, '');
      const at = failure.loc ? `Line ${failure.loc.line}, column ${failure.loc.column + 1}` : 'Syntax error';
      const hint = withJsx && /<\s*[\w$.]+\s*>/.test(code) ? ' If the code uses old-style <Type>value casts, set jsx to none.' : '';
      throw new ToolError(`${at}: ${message}.${hint}`);
    }
    // Sucrase keeps every line where it was, so removed types leave blank lines. Space at the
    // very start and end can go; blank lines elsewhere might sit inside a template literal, so they stay.
    out = out.replace(/^\s+/, '').replace(/\s+$/, '');
    return { text: out, data: { code: out, jsx, library: SUCRASE_LIBRARY } };
  },
};
