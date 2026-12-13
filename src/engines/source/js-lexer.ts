import { ToolError } from '../../registry.ts';

// A JavaScript and TypeScript lexer: enough to tell strings, template
// literals, regular expressions, comments, numbers, names and punctuators
// apart, which is all a formatter or highlighter needs. A template literal is
// one token, ${...} parts included, so its text is never touched; the code
// inside each ${ } is lexed too, so it may hold strings, regexes and templates.

export type JsTokenType = 'name' | 'keyword' | 'number' | 'string' | 'template' | 'regex' | 'punct' | 'line-comment' | 'block-comment';
export interface JsToken { type: JsTokenType; text: string; /** A line break came before this token. */ newline: boolean; /** Blank lines came before it. */ blank: boolean; /** Whitespace came before it. */ space: boolean }

export const KEYWORDS = new Set(('break case catch class const continue debugger default delete do else export extends finally for function if import in instanceof let new return super switch this throw try typeof var void while with yield await async of static get set null true false undefined ' +
  'type interface enum implements private protected public readonly abstract declare namespace module keyof infer is as satisfies from').split(' '));
/** After these words a / starts a regular expression. */
const REGEX_AFTER = new Set('return typeof case do else in instanceof new delete void throw yield await of'.split(' '));
/** The ( after these words opens a statement head; after its ), a statement starts. */
const HEAD_KEYWORDS = new Set(['if', 'while', 'for', 'with']);
/** After these words a { is an expression (an object literal), not a block. */
const OBJECT_AFTER = new Set('return typeof case in instanceof new delete void throw yield await of extends'.split(' '));

const PUNCTUATORS = ['>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '**',
  '{', '}', '(', ')', '[', ']', ';', ',', '<', '>', '+', '-', '*', '/', '%', '&', '|', '^', '!', '~', '?', ':', '=', '.', '@', '#'];

const ID_START = /[\p{ID_Start}$_\\]/u;
const ID_PART = /[\p{ID_Continue}$_\\‌‍]/u;

export function lexJs(source: string): JsToken[] {
  let pos = 0;
  const line = () => source.slice(0, pos).split('\n').length;
  const fail = (message: string): never => { throw new ToolError(`Line ${line()}: ${message}`); };
  const quoted = (q: string) => {
    const start = pos++;
    while (pos < source.length && source[pos] !== q) {
      if (source[pos] === '\\') pos++;
      else if (source[pos] === '\n') fail('a string is never closed on its line');
      pos++;
    }
    if (pos >= source.length) fail('a string is never closed');
    pos++;
    return source.slice(start, pos);
  };
  const template = (): string => {
    const start = pos++;
    while (pos < source.length) {
      const c = source[pos]!;
      if (c === '\\') { pos += 2; continue; }
      if (c === '`') { pos++; return source.slice(start, pos); }
      if (c === '$' && source[pos + 1] === '{') {
        pos += 2;
        scan(true);
        if (source[pos] !== '}') fail('a ${ in a template literal is never closed');
        pos++;
        continue;
      }
      pos++;
    }
    return fail('a template literal is never closed with `');
  };

  /** Lex code to the end, or (inside a template) up to the } that closes ${. */
  function scan(inTemplate: boolean): JsToken[] {
    const tokens: JsToken[] = [];
    let newline = false, blank = false, space = false, depth = 0;
    // Which brackets are open: a ( that holds an if/while/for/with head, and whether a { is a block
    // (a statement list) or an object literal. After the ) of a head and the } of a block a statement
    // starts, so a / there begins a regular expression (ECMAScript's InputElementRegExp goal); after
    // any other ) or } it divides.
    const open: { text: string; statement: boolean; functionExpression?: boolean }[] = [];
    const statementEnds = new Set<JsToken>();
    /** The ) that closes the parameters of a function expression: its body's } ends an operand, not a statement. */
    const expressionParams = new Set<JsToken>();
    /** Whether a ( about to open holds the parameters of a function expression (x = function f() {}). */
    const opensFunctionExpression = (): boolean => {
      let i = tokens.length - 1;
      const skip = () => { while (i >= 0 && (tokens[i]!.type === 'line-comment' || tokens[i]!.type === 'block-comment')) i--; };
      skip();
      if (tokens[i]?.type === 'name') { i--; skip(); }
      if (tokens[i]?.text === '*') { i--; skip(); }
      if (!(tokens[i]?.type === 'keyword' && tokens[i]!.text === 'function')) return false;
      i--; skip();
      if (tokens[i]?.type === 'keyword' && tokens[i]!.text === 'async') { i--; skip(); }
      const before = tokens[i];
      if (!before) return false;
      if (before.type === 'keyword') return !['export', 'default', 'else', 'do'].includes(before.text);
      if (before.type !== 'punct') return false;
      return !(before.text === ';' || before.text === '{' || (before.text === '}' && statementEnds.has(before)) || (before.text === ')' && statementEnds.has(before)));
    };
    const lastCode = (): JsToken | undefined => {
      for (let i = tokens.length - 1; i >= 0; i--) if (tokens[i]!.type !== 'line-comment' && tokens[i]!.type !== 'block-comment') return tokens[i];
      return undefined;
    };
    const braceIsBlock = (): boolean => {
      const prev = lastCode();
      if (!prev) return true;
      if (prev.type === 'keyword') return !OBJECT_AFTER.has(prev.text);
      if (prev.type !== 'punct') return true; // class A {, interface X {, a method name before its body
      if (prev.text === ')') return !expressionParams.has(prev);
      if (prev.text === '=>' || prev.text === ';' || prev.text === '{' || prev.text === '}') return true;
      // A label or a case: a block; a property value or the else of a conditional: an object.
      if (prev.text === ':') return open.length > 0 ? open[open.length - 1]!.statement && open[open.length - 1]!.text === '{' : true;
      return false;
    };
    const push = (type: JsTokenType, text: string) => {
      const token: JsToken = { type, text, newline, blank, space: space || newline };
      if (type === 'punct' && (text === '(' || text === '{' || text === '[')) {
        const prev = lastCode();
        open.push({ text, statement: text === '(' ? prev?.type === 'keyword' && HEAD_KEYWORDS.has(prev.text) : text === '{' ? braceIsBlock() : false, functionExpression: text === '(' && opensFunctionExpression() });
      } else if (type === 'punct' && (text === ')' || text === '}' || text === ']')) {
        const opened = open.pop();
        if (opened?.statement) statementEnds.add(token);
        if (opened?.functionExpression) expressionParams.add(token);
      }
      tokens.push(token);
      newline = false;
      blank = false;
      space = false;
    };
    const regexAllowed = () => {
      for (let i = tokens.length - 1; i >= 0; i--) {
        const t = tokens[i]!;
        if (t.type === 'line-comment' || t.type === 'block-comment') continue;
        if (t.type === 'punct') {
          // TypeScript's non-null assertion (x!) ends an operand, so a / after it divides.
          const before = tokens[i - 1];
          if (t.text === '!' && !t.space && before && (/^(name|number|string|template)$/.test(before.type) || before.text === ')' || before.text === ']')) return false;
          if (t.text === ')' || t.text === '}') return statementEnds.has(t);
          return !(t.text === ']' || t.text === '++' || t.text === '--');
        }
        if (t.type === 'keyword') return REGEX_AFTER.has(t.text);
        return false;
      }
      return true;
    };
    while (pos < source.length) {
      const c = source[pos]!;
      if (c === '\n') {
        if (newline) blank = true;
        newline = true;
        pos++;
        continue;
      }
      if (/\s/.test(c)) { space = true; pos++; continue; }
      if (source.startsWith('//', pos) || (pos === 0 && source.startsWith('#!'))) {
        const end = source.indexOf('\n', pos);
        push('line-comment', source.slice(pos, end < 0 ? source.length : end).trimEnd());
        pos = end < 0 ? source.length : end;
        continue;
      }
      if (source.startsWith('/*', pos)) {
        const end = source.indexOf('*/', pos + 2);
        if (end < 0) fail('a /* comment is never closed');
        push('block-comment', source.slice(pos, end + 2));
        pos = end + 2;
        continue;
      }
      if (c === '"' || c === "'") { push('string', quoted(c)); continue; }
      if (c === '`') { push('template', template()); continue; }
      if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(source[pos + 1] ?? ''))) {
        const m = /^(0[xX][0-9a-fA-F_]+n?|0[oO][0-7_]+n?|0[bB][01_]+n?|(\d[\d_]*\.?[\d_]*|\.\d[\d_]*)([eE][+-]?\d[\d_]*)?n?)/.exec(source.slice(pos))!;
        push('number', m[0]);
        pos += m[0].length;
        continue;
      }
      if (ID_START.test(c)) {
        let end = pos + 1;
        while (end < source.length && ID_PART.test(source[end]!)) end++;
        const word = source.slice(pos, end);
        // A word after a dot is a property name, even when it is a keyword.
        const prev = tokens.at(-1);
        push(KEYWORDS.has(word) && !(prev && prev.type === 'punct' && (prev.text === '.' || prev.text === '?.')) ? 'keyword' : 'name', word);
        pos = end;
        continue;
      }
      if (c === '/' && regexAllowed()) {
        const start = pos++;
        let inClass = false;
        while (pos < source.length) {
          const d = source[pos]!;
          if (d === '\n') fail('a regular expression is never closed on its line');
          if (d === '\\') pos++;
          else if (d === '[') inClass = true;
          else if (d === ']') inClass = false;
          else if (d === '/' && !inClass) break;
          pos++;
        }
        if (pos >= source.length) fail('a regular expression is never closed');
        pos++;
        while (pos < source.length && /[a-z]/i.test(source[pos]!)) pos++;
        push('regex', source.slice(start, pos));
        continue;
      }
      if (inTemplate && c === '}' && depth === 0) return tokens;
      let p = PUNCTUATORS.find((x) => source.startsWith(x, pos));
      // "a?.5:b" is a conditional, not optional chaining.
      if (p === '?.' && /[0-9]/.test(source[pos + 2] ?? '')) p = '?';
      if (!p) return fail(`unexpected character "${c}"`);
      if (p === '{') depth++;
      else if (p === '}') depth--;
      push('punct', p);
      pos += p.length;
    }
    return tokens;
  }
  return scan(false);
}
