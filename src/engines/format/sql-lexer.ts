import { ToolError } from '../../registry.ts';

// One lexer, configured per dialect. The formatter and minifier only ever change the whitespace
// between the tokens produced here, and re-lex their output to prove it; so this file decides what
// counts as a string, a quoted name, a comment or an operator in each dialect.

export const SQL_DIALECTS = ['standard', 'postgresql', 'mysql', 'sqlite', 'sqlserver', 'oracle'] as const;
export type SqlDialect = (typeof SQL_DIALECTS)[number];

export type SqlKind = 'word' | 'qident' | 'string' | 'number' | 'param' | 'op' | 'line-comment' | 'block-comment';
export interface SqlToken { kind: SqlKind; text: string; start: number; end: number }

interface Rules {
  /** Backslash escapes a character inside '...' (and "..." when that is a string). */
  backslash: boolean;
  doubleQuote: 'ident' | 'string';
  backtick: boolean;
  /** [name] quoting: T-SQL doubles ]] inside; SQLite ends at the first ]. */
  brackets: 'tsql' | 'sqlite' | false;
  hashComment: boolean;
  /** MySQL: "--" starts a comment only when followed by whitespace, a control character or the end. */
  dashNeedsSpace: boolean;
  nestedComments: boolean;
  /** Letters that may prefix a '...' literal, and whether that literal takes backslash escapes. */
  prefixes: Record<string, boolean>;
  unicodePrefix: boolean;
  dollarQuotes: boolean;
  qQuote: boolean;
  identStart: string;
  identPart: string;
  digitIdents: boolean;
  hex: boolean;
  binaryNumbers: boolean;
  floatSuffix: boolean;
  money: boolean;
  question: boolean;
  colonParam: boolean;
  atParam: boolean;
  dollarParam: 'number' | 'name' | false;
  pgOperators: boolean;
  /** Multi-character operators, matched longest first (not used with pgOperators). */
  ops: string[];
  /** Single-character operators and punctuation. */
  singles: string;
}

const BASE_SINGLES = '(),;.+-*/%=<>';

const RULES: Record<SqlDialect, Rules> = {
  standard: {
    backslash: false, doubleQuote: 'ident', backtick: false, brackets: false, hashComment: false, dashNeedsSpace: false,
    nestedComments: true, prefixes: { N: false, X: false, B: false }, unicodePrefix: true, dollarQuotes: false, qQuote: false,
    identStart: '', identPart: '', digitIdents: false, hex: false, binaryNumbers: false, floatSuffix: false, money: false,
    question: true, colonParam: true, atParam: false, dollarParam: false, pgOperators: false,
    ops: ['<>', '<=', '>=', '||', '!=', '=>', '->', '::', '..'], singles: `${BASE_SINGLES}:?[]{}|&^!~`,
  },
  postgresql: {
    backslash: false, doubleQuote: 'ident', backtick: false, brackets: false, hashComment: false, dashNeedsSpace: false,
    nestedComments: true, prefixes: { E: true, N: false, X: false, B: false }, unicodePrefix: true, dollarQuotes: true, qQuote: false,
    identStart: '', identPart: '$', digitIdents: false, hex: true, binaryNumbers: false, floatSuffix: false, money: false,
    question: false, colonParam: false, atParam: false, dollarParam: 'number', pgOperators: true,
    ops: ['::', ':=', '..'], singles: '(),;.:[]',
  },
  mysql: {
    backslash: true, doubleQuote: 'string', backtick: true, brackets: false, hashComment: true, dashNeedsSpace: true,
    nestedComments: false, prefixes: { N: true, X: false, B: false }, unicodePrefix: false, dollarQuotes: false, qQuote: false,
    identStart: '$', identPart: '$', digitIdents: true, hex: true, binaryNumbers: true, floatSuffix: false, money: false,
    question: true, colonParam: false, atParam: true, dollarParam: false, pgOperators: false,
    ops: ['<=>', '->>', '<=', '>=', '<>', '!=', '<<', '>>', '&&', '||', ':=', '->'], singles: `${BASE_SINGLES}!~^&|:@{}`,
  },
  sqlite: {
    backslash: false, doubleQuote: 'ident', backtick: true, brackets: 'sqlite', hashComment: false, dashNeedsSpace: false,
    nestedComments: false, prefixes: { X: false }, unicodePrefix: false, dollarQuotes: false, qQuote: false,
    identStart: '', identPart: '$', digitIdents: false, hex: true, binaryNumbers: false, floatSuffix: false, money: false,
    question: true, colonParam: true, atParam: true, dollarParam: 'name', pgOperators: false,
    ops: ['->>', '||', '<=', '>=', '==', '!=', '<>', '<<', '>>', '->'], singles: `${BASE_SINGLES}~&|`,
  },
  sqlserver: {
    backslash: false, doubleQuote: 'ident', backtick: false, brackets: 'tsql', hashComment: false, dashNeedsSpace: false,
    nestedComments: true, prefixes: { N: false }, unicodePrefix: false, dollarQuotes: false, qQuote: false,
    identStart: '@#', identPart: '@#$', digitIdents: false, hex: true, binaryNumbers: false, floatSuffix: false, money: true,
    question: true, colonParam: false, atParam: false, dollarParam: false, pgOperators: false,
    ops: ['<>', '!=', '!<', '!>', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '::'], singles: `${BASE_SINGLES}!~^&|:{}`,
  },
  oracle: {
    backslash: false, doubleQuote: 'ident', backtick: false, brackets: false, hashComment: false, dashNeedsSpace: false,
    nestedComments: false, prefixes: { N: false }, unicodePrefix: false, dollarQuotes: false, qQuote: true,
    identStart: '', identPart: '$#', digitIdents: false, hex: false, binaryNumbers: false, floatSuffix: true, money: false,
    question: true, colonParam: true, atParam: false, dollarParam: false, pgOperators: false,
    ops: ['||', '<=', '>=', '<>', '!=', '^=', '~=', ':=', '=>', '..', '**'], singles: `${BASE_SINGLES}:@!^~[]{}|&?`,
  },
};

for (const rules of Object.values(RULES)) rules.ops.sort((a, b) => b.length - a.length);

const PG_OP_CHARS = '~!@#^&|`?+-*/%<>=';
const isDigit = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9';
const isLetter = (c: string | undefined) => c !== undefined && ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_' || c.charCodeAt(0) >= 0x80);
const isSpace = (c: string | undefined) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f' || c === '\v';

export function position(src: string, at: number): string {
  const before = src.slice(0, at);
  const line = before.split('\n').length;
  return `line ${line}, column ${at - before.lastIndexOf('\n')}`;
}

export function lexSql(src: string, dialect: SqlDialect): SqlToken[] {
  const r = RULES[dialect];
  const n = src.length;
  const out: SqlToken[] = [];
  const fail = (what: string, at: number): never => {
    throw new ToolError(`${what} at ${position(src, at)} (${dialect} dialect); fix the SQL or choose the dialect it is written in`);
  };
  const identStart = (c: string | undefined) => isLetter(c) || (c !== undefined && r.identStart.includes(c));
  const identPart = (c: string | undefined) => isLetter(c) || isDigit(c) || (c !== undefined && r.identPart.includes(c));
  const quoted = (at: number, q: string, backslash: boolean, what: string): number => {
    for (let j = at + 1; j < n; j++) {
      const c = src[j];
      if (backslash && c === '\\') { j++; continue; }
      if (c === q) {
        if (src[j + 1] === q) { j++; continue; }
        return j + 1;
      }
    }
    return fail(`Unterminated ${what} starting`, at);
  };
  const push = (kind: SqlKind, start: number, end: number) => { out.push({ kind, text: src.slice(start, end), start, end }); return end; };

  let i = 0;
  while (i < n) {
    const c = src[i]!;
    const c2 = src[i + 1];
    if (isSpace(c)) { i++; continue; }
    const start = i;

    // Comments.
    if ((c === '-' && c2 === '-' && (!r.dashNeedsSpace || i + 2 >= n || src.charCodeAt(i + 2) <= 32)) || (c === '#' && r.hashComment)) {
      let j = i;
      while (j < n && src[j] !== '\n' && src[j] !== '\r') j++;
      i = push('line-comment', start, j);
      continue;
    }
    if (c === '/' && c2 === '*') {
      let depth = 1;
      let j = i + 2;
      while (j < n && depth > 0) {
        if (src[j] === '*' && src[j + 1] === '/') { depth--; j += 2; }
        else if (r.nestedComments && src[j] === '/' && src[j + 1] === '*') { depth++; j += 2; }
        else j++;
      }
      if (depth > 0) fail('Unterminated block comment starting', start);
      i = push('block-comment', start, j);
      continue;
    }

    // Strings and quoted names.
    if (c === "'") { i = push('string', start, quoted(i, "'", r.backslash, 'string')); continue; }
    if (c === '"') {
      i = r.doubleQuote === 'string'
        ? push('string', start, quoted(i, '"', r.backslash, 'string'))
        : push('qident', start, quoted(i, '"', false, 'quoted identifier'));
      continue;
    }
    if (c === '`' && r.backtick) { i = push('qident', start, quoted(i, '`', false, 'quoted identifier')); continue; }
    if (c === '[' && r.brackets) {
      let j = i + 1;
      for (;; j++) {
        if (j >= n) fail('Unterminated [identifier] starting', start);
        if (src[j] === ']') {
          if (r.brackets === 'tsql' && src[j + 1] === ']') { j++; continue; }
          break;
        }
      }
      i = push('qident', start, j + 1);
      continue;
    }

    // Dollar signs.
    if (c === '$' && r.dollarQuotes) {
      if (isDigit(c2)) {
        let j = i + 1;
        while (isDigit(src[j])) j++;
        i = push('param', start, j);
        continue;
      }
      const tag = /^\$(?:[A-Za-z_\u0080-￿][A-Za-z0-9_\u0080-￿]*)?\$/.exec(src.slice(i, i + 200));
      if (!tag) fail('Unexpected "$"', start);
      const close = src.indexOf(tag![0], i + tag![0].length);
      if (close < 0) fail(`Unterminated dollar-quoted string ${tag![0]} starting`, start);
      i = push('string', start, close + tag![0].length);
      continue;
    }
    if (c === '$' && r.dollarParam === 'name' && identPart(c2)) {
      let j = i + 1;
      while (identPart(src[j])) j++;
      i = push('param', start, j);
      continue;
    }
    if (c === '$' && r.money && (isDigit(c2) || (c2 === '.' && isDigit(src[i + 2])))) {
      const m = /^\$(?:\d+(?:\.\d*)?|\.\d+)/.exec(src.slice(i, i + 400))!;
      i = push('number', start, i + m[0].length);
      continue;
    }
    if (c === '$' && r.money && isLetter(c2)) {
      // T-SQL pseudo-columns such as $action and $identity.
      let j = i + 1;
      while (identPart(src[j])) j++;
      i = push('word', start, j);
      continue;
    }

    // Numbers.
    if (isDigit(c) || (c === '.' && isDigit(c2))) {
      const rest = src.slice(i, i + 400);
      const m = (r.hex && /^0[xX][0-9a-fA-F]+/.exec(rest)) || (r.binaryNumbers && /^0[bB][01]+/.exec(rest))
        || /^(?:\d+(?:\.(?!\.)\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest)!;
      let end = i + m[0].length;
      if (r.floatSuffix && /[fFdD]/.test(src[end] ?? '')) end++;
      if (r.digitIdents && identPart(src[end]) && !m[0].includes('.')) {
        // MySQL: a run of identifier characters that starts with a digit is a name unless it is a number.
        let j = i;
        while (identPart(src[j])) j++;
        i = push('word', start, j);
        continue;
      }
      i = push('number', start, end);
      continue;
    }

    // Words, and literals introduced by a prefix letter (N'..', E'..', X'..', q'[..]', U&'..').
    if (identStart(c)) {
      let j = i + 1;
      while (identPart(src[j])) j++;
      const word = src.slice(i, j).toUpperCase();
      if (src[j] === "'") {
        if (r.qQuote && (word === 'Q' || word === 'NQ')) {
          const open = src[j + 1];
          if (open === undefined || isSpace(open)) fail('Invalid q-quoted string delimiter', j);
          const close = ({ '[': ']', '{': '}', '<': '>', '(': ')' } as Record<string, string>)[open!] ?? open!;
          const endAt = src.indexOf(`${close}'`, j + 2);
          if (endAt < 0) fail('Unterminated q-quoted string starting', start);
          i = push('string', start, endAt + 2);
          continue;
        }
        if (word in r.prefixes) {
          i = push('string', start, quoted(j, "'", r.prefixes[word]!, 'string'));
          continue;
        }
      }
      if (r.unicodePrefix && word === 'U' && src[j] === '&' && (src[j + 1] === "'" || src[j + 1] === '"')) {
        const q = src[j + 1]!;
        i = push(q === "'" ? 'string' : 'qident', start, quoted(j + 1, q, false, q === "'" ? 'string' : 'quoted identifier'));
        continue;
      }
      i = push('word', start, j);
      continue;
    }

    // Parameters.
    if (c === '?' && r.question) {
      let j = i + 1;
      if (dialect === 'sqlite') while (isDigit(src[j])) j++;
      i = push('param', start, j);
      continue;
    }
    if (c === ':' && r.colonParam && (identStart(c2) || isDigit(c2))) {
      let j = i + 1;
      while (identPart(src[j])) j++;
      i = push('param', start, j);
      continue;
    }
    if (c === '@' && r.atParam) {
      let j = i + 1;
      if (dialect === 'mysql' && src[j] === '@') j++;
      if (identPart(src[j])) {
        while (identPart(src[j])) j++;
        i = push('param', start, j);
        continue;
      }
      if (dialect === 'sqlite') fail('Unexpected "@"', start);
    }

    // Operators and punctuation.
    if (r.pgOperators) {
      const fixed = r.ops.find((op) => src.startsWith(op, i));
      if (fixed) { i = push('op', start, i + fixed.length); continue; }
      if (r.singles.includes(c)) { i = push('op', start, i + 1); continue; }
      if (PG_OP_CHARS.includes(c)) {
        let j = i;
        while (j < n && PG_OP_CHARS.includes(src[j]!)) {
          if (j > i && (src.startsWith('--', j) || src.startsWith('/*', j))) break;
          j++;
        }
        let len = j - i;
        if (len > 1 && (src[i + len - 1] === '+' || src[i + len - 1] === '-')) {
          let special = false;
          for (let k = i; k < i + len - 1; k++) if ('~!@#^&|`?%'.includes(src[k]!)) special = true;
          if (!special) {
            do len--; while (len > 1 && (src[i + len - 1] === '+' || src[i + len - 1] === '-'));
          }
        }
        i = push('op', start, i + len);
        continue;
      }
    } else {
      const fixed = r.ops.find((op) => src.startsWith(op, i));
      if (fixed) { i = push('op', start, i + fixed.length); continue; }
      if (r.singles.includes(c)) { i = push('op', start, i + 1); continue; }
    }
    fail(`Unexpected character ${JSON.stringify(c)}`, start);
  }
  return out;
}

/** True when `a` written directly before `b`, with nothing between, still lexes as exactly those two tokens. */
export function canGlue(a: SqlToken, b: SqlToken, dialect: SqlDialect): boolean {
  if (a.kind === 'line-comment') return false;
  // A number directly followed by a name is "trailing junk" in PostgreSQL 16 and a different name in MySQL.
  if (a.kind === 'number' && (isLetter(b.text[0]) || isDigit(b.text[0]) || b.text[0] === '$' || b.text[0] === '.')) return false;
  try {
    const tokens = lexSql(a.text + b.text, dialect);
    return tokens.length === 2 && tokens[0]!.text === a.text && tokens[0]!.kind === a.kind && tokens[1]!.text === b.text && tokens[1]!.kind === b.kind;
  } catch {
    return false;
  }
}
