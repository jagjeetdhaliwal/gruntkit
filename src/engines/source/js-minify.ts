import { ToolError, type Engine } from '../../registry.ts';
import { lexJs, type JsToken } from './js-lexer.ts';

// A JavaScript minifier that removes comments and whitespace and nothing else:
// no renaming, no rewriting. A line break is dropped only where automatic
// semicolon insertion cannot depend on it, and the result is lexed again and
// must give the same tokens as the input, less the comments.

/** After these, a line break can never end a statement, so it can go. */
const JOINS_NEXT = new Set(['{', '(', '[', ',', ';', ':', '?', '=', '=>', '==', '===', '!=', '!==', '<', '>', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '**=', '<<=', '>>=', '>>>=', '&=', '|=', '^=', '&&=', '||=', '??=', '&&', '||', '??', '*', '%', '**', '<<', '>>', '>>>', '&', '|', '^', '!', '~', '.', '?.', '...']);
/** Before these, a line break can never matter either. */
const JOINS_PREV = new Set([')', ']', '}', ',', ';', ':', '?', '.', '?.', '=', '==', '===', '!=', '!==', '=>', '&&', '||', '??', '*', '%', '**', '&', '|', '^', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '>', '<', '>>', '>>>', '<<']);
const JOINABLE = ['>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '**', '//', '/*'];

const isLegal = (t: JsToken) => t.type === 'block-comment' && (t.text.startsWith('/*!') || /@license|@preserve/.test(t.text));

function separator(prev: JsToken, t: JsToken, newline: boolean): string {
  if (prev.type === 'block-comment') return newline ? '\n' : ' ';
  if (newline) {
    const keep = !(prev.type === 'punct' && JOINS_NEXT.has(prev.text)) && !(t.type === 'punct' && JOINS_PREV.has(t.text));
    if (keep) return '\n';
  }
  const joined = prev.text + t.text;
  if (/[\w$\\\u0080-￿]$/.test(prev.text) && /^[\w$\\\u0080-￿]/.test(t.text)) return ' ';
  if ((prev.type === 'punct' || prev.type === 'regex') && JOINABLE.some((p) => joined.startsWith(p) && p.length > prev.text.length) && (t.type === 'punct' || t.type === 'regex')) return ' ';
  if (prev.type === 'regex' && /^[\w$]/.test(t.text)) return ' ';
  // "1 .toString()" must not become "1.toString()".
  if (prev.type === 'number' && t.text.startsWith('.') && /^\d+$/.test(prev.text)) return ' ';
  if (prev.type === 'punct' && prev.text.endsWith('/') && t.type === 'regex') return ' ';
  if (prev.type === 'line-comment') return '\n';
  return '';
}

export function minifyJs(source: string, keepLicense: boolean): string {
  const tokens = lexJs(source.replace(/\r\n?/g, '\n'));
  const keptList = tokens.filter((t) => (t.type !== 'line-comment' && t.type !== 'block-comment') || (keepLicense && isLegal(t)));
  const kept = new Set(keptList);
  let out = '';
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (!kept.has(t)) continue;
    // A removed comment between two tokens still counts as the line break it held.
    let newline = t.newline;
    for (let j = i - 1; j >= 0 && !kept.has(tokens[j]!); j--) {
      if (tokens[j]!.newline || tokens[j]!.type === 'line-comment' || (tokens[j]!.type === 'block-comment' && tokens[j]!.text.includes('\n'))) newline = true;
    }
    const prev = out ? lastKept(tokens, i, kept) : undefined;
    if (prev) out += separator(prev, t, newline);
    out += t.text;
  }
  const before = keptList.map((x) => `${x.type}\u0000${x.text}`);
  const after = lexJs(out).map((x) => `${x.type}\u0000${x.text}`);
  if (before.length !== after.length || before.some((x, k) => x !== after[k])) {
    throw new ToolError('Minifying would change how this code reads, so it was stopped; the input may use syntax this tool does not know (such as JSX)');
  }
  return out.replace(/\n+$/, '');
}

function lastKept(tokens: JsToken[], i: number, kept: Set<JsToken>): JsToken | undefined {
  for (let j = i - 1; j >= 0; j--) if (kept.has(tokens[j]!)) return tokens[j];
  return undefined;
}

export const jsMinify: Engine = {
  id: 'js-minify',
  params: {
    input: { type: 'text', description: 'The JavaScript source.', required: true },
    keepLicense: { type: 'boolean', default: true, description: 'Keep /*! ... */ comments and those with @license or @preserve.' },
  },
  run({ input, keepLicense }) {
    if (!input.trim()) throw new ToolError('"input" is empty');
    const text = minifyJs(input, keepLicense);
    const before = new TextEncoder().encode(input).length;
    const after = new TextEncoder().encode(text).length;
    const saved = before ? `${(100 - (after / before) * 100).toFixed(1)}%` : '0%';
    const note = `${before.toLocaleString('en-US')} → ${after.toLocaleString('en-US')} bytes (${after < before ? `${saved} smaller` : 'no smaller: there was nothing to remove'}).`;
    return { text, data: { bytesBefore: before, bytesAfter: after, saved }, note };
  },
};
