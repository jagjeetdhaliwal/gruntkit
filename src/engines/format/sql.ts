import { ToolError, type Engine } from '../../registry.ts';
import { canGlue, lexSql, SQL_DIALECTS, type SqlDialect, type SqlToken } from './sql-lexer.ts';

// SQL formatter and minifier. Both work on the dialect's token stream and change nothing but the
// whitespace between tokens (and, when asked, the letter case of reserved words). Before returning,
// the output is lexed again and must give the same tokens; otherwise the tool fails loudly.

// ------------------------------------------------------------------ keyword case

/** Reserved in both MySQL and SQL Server, and keywords everywhere else. */
const COMMON = 'ADD ALL ALTER AND AS ASC BETWEEN BY CASCADE CASE CHECK COLUMN CONSTRAINT CREATE CROSS CURRENT_DATE CURRENT_TIME CURRENT_TIMESTAMP CURRENT_USER DATABASE DECLARE DEFAULT DELETE DESC DISTINCT DROP ELSE EXISTS FETCH FOR FOREIGN FROM FUNCTION GRANT GROUP HAVING IF IN INDEX INNER INSERT INTO IS JOIN KEY LEFT LIKE NOT NULL ON OR ORDER OUTER PRIMARY PROCEDURE REFERENCES REVOKE RIGHT SELECT SET TABLE THEN TO TRIGGER UNION UNIQUE UPDATE VALUES WHEN WHERE WHILE WITH';
const MYSQL_ONLY = 'LIMIT DIV MOD XOR REGEXP RLIKE USING NATURAL INTERVAL TRUE FALSE IGNORE REPLACE SHOW DESCRIBE EXPLAIN ELSEIF LOOP REPEAT LEAVE ITERATE PARTITION';
const TSQL_ONLY = 'BEGIN END COMMIT ROLLBACK TRANSACTION TRAN TOP FULL ANY SOME PIVOT UNPIVOT MERGE EXEC EXECUTE PRINT VIEW TRUNCATE NULLIF COALESCE OF OFF PERCENT INTERSECT EXCEPT OVER';
/** Dialects that fold unquoted names to one case, so changing a keyword's case can never change a name. */
const FOLDING_EXTRA = `${MYSQL_ONLY} ${TSQL_ONLY} OFFSET RETURNING WINDOW RECURSIVE LATERAL ILIKE SIMILAR MINUS ROWS ROW ONLY FIRST NEXT CONFLICT DO NOTHING QUALIFY GLOB ESCAPE ASYMMETRIC SYMMETRIC NULLS LAST`;

const words = (list: string) => new Set(list.split(' '));
const CASE_KEYWORDS: Record<SqlDialect, Set<string>> = {
  standard: words(`${COMMON} ${FOLDING_EXTRA}`),
  postgresql: words(`${COMMON} ${FOLDING_EXTRA}`),
  sqlite: words(`${COMMON} ${FOLDING_EXTRA}`),
  oracle: words(`${COMMON} ${FOLDING_EXTRA}`),
  mysql: words(`${COMMON} ${MYSQL_ONLY}`),
  sqlserver: words(`${COMMON} ${TSQL_ONLY}`),
};

type KeywordCase = 'preserve' | 'upper' | 'lower';

// ------------------------------------------------------------------ shared analysis

const up = (t: SqlToken | undefined) => (t && t.kind === 'word' ? t.text.toUpperCase() : '');
const isComment = (t: SqlToken | undefined) => t !== undefined && (t.kind === 'line-comment' || t.kind === 'block-comment');
const isAtom = (t: SqlToken | undefined) => t !== undefined && (t.kind === 'word' || t.kind === 'number' || t.kind === 'string' || t.kind === 'qident' || t.kind === 'param');

interface Layout {
  tokens: SqlToken[];
  /** gap[i]: the input text between token i-1 and token i (whitespace only). */
  gap: string[];
  /** Gaps whose newline-or-not must survive: string continuations, and around GO and SQL*Plus "/". */
  locked: boolean[];
  /** Tokens that stand alone on their line as a batch separator (GO, or "/" in Oracle). */
  separator: boolean[];
}

function analyse(src: string, dialect: SqlDialect): Layout {
  const tokens = lexSql(src, dialect);
  const n = tokens.length;
  const gap = tokens.map((t, i) => src.slice(i === 0 ? 0 : tokens[i - 1]!.end, t.start));
  gap.push(n === 0 ? src : src.slice(tokens[n - 1]!.end));
  const locked = new Array<boolean>(n + 1).fill(false);
  const separator = new Array<boolean>(n).fill(false);
  const nl = (i: number) => /[\n\r]/.test(gap[i]!);
  for (let i = 0; i < n; i++) {
    const t = tokens[i]!;
    // Two string literals separated only by whitespace (and comments) are one literal in PostgreSQL and
    // standard SQL when a newline separates them; keep the newlines exactly where they were.
    if (t.kind === 'string') {
      let j = i + 1;
      while (j < n && isComment(tokens[j])) j++;
      if (j < n && tokens[j]!.kind === 'string') for (let k = i + 1; k <= j; k++) locked[k] = true;
    }
    const batch = (dialect === 'sqlserver' && up(t) === 'GO') || (dialect === 'oracle' && t.kind === 'op' && t.text === '/');
    if (batch) {
      locked[i] = true;
      let after = i + 1;
      if (up(t) === 'GO' && tokens[after]?.kind === 'number' && !nl(after)) after++;
      locked[after] = true;
      separator[i] = (i === 0 || nl(i)) && (after >= n || nl(after));
    }
  }
  return { tokens, gap, locked, separator };
}

function sameTokens(a: SqlToken[], b: SqlToken[], loose: (t: SqlToken) => boolean): number {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const x = a[i];
    const y = b[i];
    if (!x || !y || x.kind !== y.kind) return i;
    if (x.text !== y.text && !(loose(x) && x.text.toUpperCase() === y.text.toUpperCase())) return i;
  }
  return -1;
}

function verify(output: string, expected: SqlToken[], dialect: SqlDialect, loose: (t: SqlToken) => boolean, tool: string) {
  let actual: SqlToken[];
  try {
    actual = lexSql(output, dialect);
  } catch (error) {
    throw new Error(`${tool}: internal error, the output no longer lexes (${(error as Error).message}); the input was not changed`);
  }
  const at = sameTokens(expected, actual, loose);
  if (at >= 0) throw new Error(`${tool}: internal error, token ${at + 1} changed (${JSON.stringify(expected[at]?.text)} became ${JSON.stringify(actual[at]?.text)}); the input was not changed`);
}

// ------------------------------------------------------------------ formatter

type Brk = 0 | 1 | 2 | 3; // glue, space, newline, blank line

interface Frame {
  kind: 'stmt' | 'block' | 'inline' | 'list' | 'case' | 'begin';
  base: number;
  /** Indent of the line the opening token was on; closing parens of blocks return to it. */
  outer: number;
  first: boolean;
  clause: string;
  blockClause: boolean;
  list: boolean;
  cond: number;
  between: boolean;
  seen: Set<string>;
  flat: boolean;
  createTable: boolean;
  multiline: boolean;
}

interface ClauseDef { words: string[]; name: string; layout: 'block' | 'inline' | 'setop' | 'none'; list?: boolean; cond?: boolean }

const clause = (text: string, layout: ClauseDef['layout'], extra: Partial<ClauseDef> = {}): ClauseDef =>
  ({ words: text.split(' '), name: extra.name ?? text, layout, ...extra });

const CLAUSES: ClauseDef[] = [
  clause('SELECT DISTINCTROW', 'block', { list: true, name: 'SELECT' }), clause('SELECT DISTINCT', 'block', { list: true, name: 'SELECT' }),
  clause('SELECT ALL', 'block', { list: true, name: 'SELECT' }), clause('SELECT', 'block', { list: true }),
  clause('FROM', 'block', { list: true }), clause('WHERE', 'block', { cond: true }), clause('GROUP BY', 'block', { list: true }),
  clause('ORDER BY', 'block', { list: true }), clause('HAVING', 'block', { cond: true }), clause('QUALIFY', 'block', { cond: true }),
  clause('WINDOW', 'block', { list: true }), clause('RETURNING', 'block', { list: true }), clause('VALUES', 'block', { list: true }),
  clause('SET', 'block', { list: true }), clause('WITH RECURSIVE', 'block', { list: true, name: 'WITH' }), clause('WITH', 'block', { list: true }),
  clause('ON DUPLICATE KEY UPDATE', 'block', { list: true, name: 'UPDATE' }),
  clause('LIMIT', 'inline'), clause('OFFSET', 'inline'), clause('FETCH', 'inline'), clause('FOR UPDATE', 'inline'), clause('FOR SHARE', 'inline'),
  clause('INSERT OR REPLACE INTO', 'inline', { name: 'INSERT' }), clause('INSERT OR IGNORE INTO', 'inline', { name: 'INSERT' }),
  clause('INSERT IGNORE INTO', 'inline', { name: 'INSERT' }), clause('INSERT INTO', 'inline', { name: 'INSERT' }), clause('INSERT', 'inline'),
  clause('REPLACE INTO', 'inline', { name: 'INSERT' }), clause('MERGE INTO', 'inline', { name: 'MERGE' }),
  clause('UPDATE', 'inline'), clause('DELETE FROM', 'inline', { name: 'DELETE' }), clause('DELETE', 'inline'),
  clause('ON CONFLICT', 'inline'), clause('DO UPDATE', 'inline', { name: 'UPDATE' }), clause('DO NOTHING', 'inline'),
  clause('ON DELETE', 'none'), clause('ON UPDATE', 'none'),
  clause('UNION ALL', 'setop'), clause('UNION DISTINCT', 'setop'), clause('UNION', 'setop'), clause('INTERSECT ALL', 'setop'),
  clause('INTERSECT', 'setop'), clause('EXCEPT ALL', 'setop'), clause('EXCEPT', 'setop'), clause('MINUS', 'setop'),
  clause('INTO', 'inline'),
];
const CLAUSE_STARTS = new Set(CLAUSES.map((c) => c.words[0]!));
const FUNCTION_LIKE = new Set(['INSERT', 'VALUES', 'UPDATE', 'DELETE', 'REPLACE', 'LEFT', 'RIGHT', 'SET']);
const JOIN_WORDS = new Set(['NATURAL', 'LEFT', 'RIGHT', 'FULL', 'OUTER', 'INNER', 'CROSS', 'JOIN', 'APPLY', 'STRAIGHT_JOIN']);
const NON_VALUE = words('SELECT FROM WHERE AND OR NOT ON AS BY IN IS LIKE ILIKE BETWEEN THEN WHEN ELSE CASE DISTINCT ALL SET VALUES RETURNING HAVING LIMIT OFFSET UNION EXCEPT INTERSECT MINUS JOIN INTO RETURN TOP WITH USING EXISTS ANY SOME DIV MOD XOR REGEXP RLIKE OVER ESCAPE PRIOR SIMILAR GLOB MATCH');
const SPACED_OPS = new Set(['=', '==', '!=', '<>', '<', '>', '<=', '>=', '<=>', ':=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '||', '&&', '<<', '>>', '=>', '!<', '!>', '~=', '^=', '**', '/', '%', '&', '|', '^']);
const NOT_BLOCK_AFTER_BEGIN = new Set(['TRANSACTION', 'TRAN', 'WORK', 'DISTRIBUTED', 'DEFERRED', 'IMMEDIATE', 'EXCLUSIVE', 'ISOLATION', 'READ']);

export interface SqlFormatOptions { indent: number; keywordCase: KeywordCase }

export function formatSql(src: string, dialect: SqlDialect, options: SqlFormatOptions): { text: string; statements: number } {
  const { tokens, gap, locked, separator } = analyse(src, dialect);
  const n = tokens.length;
  const keywords = CASE_KEYWORDS[dialect];
  const unit = ' '.repeat(options.indent);
  const sigAfter = (i: number) => { let j = i + 1; while (j < n && isComment(tokens[j])) j++; return j; };
  const nl = (i: number) => /[\n\r]/.test(gap[i]!);

  const isCaseKeyword = (i: number): boolean => {
    const t = tokens[i]!;
    if (t.kind !== 'word' || !keywords.has(t.text.toUpperCase())) return false;
    let p = i - 1;
    while (p >= 0 && isComment(tokens[p])) p--;
    const next = tokens[sigAfter(i)];
    return !(tokens[p]?.text === '.' && tokens[p]!.kind === 'op') && !(next?.text === '.' && next.kind === 'op');
  };

  const frame = (kind: Frame['kind'], base: number, outer: number, inherit?: Frame): Frame => ({
    kind, base, outer, first: true, clause: '', blockClause: false, list: false, cond: -1, between: false, seen: new Set(),
    flat: inherit?.flat ?? false, createTable: false, multiline: true,
  });
  const stack: Frame[] = [frame('stmt', 0, 0)];
  const top = () => stack[stack.length - 1]!;

  let out = '';
  let lineIndent = 0;
  let pending: { brk: Brk; indent: number } = { brk: 0, indent: 0 };
  let prevSig: SqlToken | undefined;
  let prevValue = false;
  let prevUnary = false;
  let preserveNext = false;
  let consumed = -1; // tokens up to this index belong to a multi-word keyword already handled
  let statements = 0;
  let sawContent = false;
  let pendingAfterClause: { brk: Brk; indent: number } | undefined;
  let caseOpen = false;
  let beginOpen = -1;
  let countPending = false;

  const contIndent = (): number => {
    const f = top();
    switch (f.kind) {
      case 'stmt': case 'block': return f.first ? f.base : f.base + 1;
      case 'case': return f.base + 1;
      case 'inline': return f.base;
      case 'list': return f.base;
      case 'begin': return f.base + 1;
    }
  };

  const emit = (i: number, brk: Brk, indent: number) => {
    const t = tokens[i]!;
    const prev = tokens[i - 1];
    if (prev?.kind === 'line-comment' && brk < 2) { brk = 2; indent = contIndent(); }
    if (prev && (prev.kind === 'word' || prev.kind === 'qident') && t.text === '(' && t.kind === 'op') {
      // Never add or remove the space between a name and "(": MySQL reads "count (" differently from "count(".
      brk = gap[i] === '' ? 0 : (Math.max(brk, 1) as Brk);
    }
    if (locked[i]) {
      if (nl(i) && brk < 2) { brk = 2; indent = separator[i] ? 0 : contIndent(); }
      if (!nl(i) && brk > 1) brk = 1;
    }
    if (out === '') brk = 0;
    else if (brk === 0 && prev && !canGlue(prev, t, dialect)) brk = 1;
    if (brk >= 2) {
      out += brk === 3 ? '\n\n' : '\n';
      out += unit.repeat(indent);
      lineIndent = indent;
    } else if (brk === 1) {
      out += ' ';
    }
    let text = t.text;
    if (options.keywordCase !== 'preserve' && isCaseKeyword(i)) text = options.keywordCase === 'upper' ? text.toUpperCase() : text.toLowerCase();
    out += text;
  };

  /** Combine the break the previous tokens asked for with this token's own. */
  const merge = (brk: Brk, indent: number): [Brk, number] => {
    const p = pending;
    pending = { brk: 0, indent: 0 };
    if (p.brk > brk) return [p.brk, p.indent];
    return [brk, indent];
  };

  const matchClause = (i: number): { def: ClauseDef; last: number } | undefined => {
    const first = up(tokens[i]);
    if (!CLAUSE_STARTS.has(first)) return undefined;
    let best: { def: ClauseDef; last: number } | undefined;
    for (const def of CLAUSES) {
      if (def.words[0] !== first) continue;
      if (def.name === 'MINUS' && dialect !== 'oracle') continue;
      let j = i;
      let ok = true;
      for (let w = 1; w < def.words.length; w++) {
        j = sigAfter(j);
        if (up(tokens[j]) !== def.words[w]) { ok = false; break; }
      }
      if (ok && (!best || def.words.length > best.def.words.length)) best = { def, last: j };
    }
    if (!best) return undefined;
    const next = tokens[best.last + 1];
    if (best.def.words.length === 1 && FUNCTION_LIKE.has(first) && next?.text === '(' && gap[best.last + 1] === '') return undefined;
    return best;
  };

  const resetStatement = () => {
    while (stack.length > 1 && top().kind !== 'begin') stack.pop();
    const parent = stack.length > 1 ? top() : undefined;
    if (parent) stack.push(frame('stmt', parent.base + 1, parent.base));
    else stack[0] = frame('stmt', 0, 0);
    return parent;
  };

  for (let i = 0; i < n; i++) {
    const t = tokens[i]!;

    if (isComment(t)) {
      if (out === '' || nl(i)) {
        let brk: Brk = 2;
        let indent = contIndent();
        if (pending.brk >= 2) ({ brk, indent } = pending);
        pending = { brk: 0, indent: 0 };
        emit(i, brk, indent);
      } else {
        emit(i, gap[i] === '' ? 0 : 1, lineIndent);
      }
      if (tokens[i + 1] && (t.kind === 'line-comment' || nl(i + 1)) && pending.brk < 2) pending = { brk: 2, indent: contIndent() };
      continue;
    }

    const U = up(t);
    const op = t.kind === 'op' ? t.text : '';
    let f = top();
    let brk: Brk = 1;
    let indent = lineIndent;
    let after: Brk = 1;
    let afterIndent = lineIndent;
    let unary = false;
    let value = false;
    let afterPreserve = false;
    const structured = (f.kind === 'stmt' || f.kind === 'block') && !f.flat;

    if (t.kind !== 'op' || op !== ';') sawContent = true;
    if (f.kind === 'stmt' && f.first) {
      if (U === 'GRANT' || U === 'REVOKE') f.flat = true;
      for (let j = i, k = 0; k < 10 && j < n; k++, j = sigAfter(j)) {
        if (up(tokens[j]) === 'TRIGGER') f.flat = true;
        if (U === 'CREATE' && up(tokens[j]) === 'TABLE' && k < 7) f.createTable = true;
        if (tokens[j]!.text === '(') break;
      }
    }

    if (i <= consumed) {
      // Second and later words of a multi-word keyword.
      brk = 1;
      after = 1;
    } else if (separator[i]) {
      brk = 2;
      indent = 0;
    } else if (op === ',') {
      brk = 0;
      if ((f.kind === 'stmt' || f.kind === 'block') && f.list && !f.flat) { after = 2; afterIndent = f.base + 1; }
      else if (f.kind === 'list') { after = 2; afterIndent = f.base; }
    } else if (op === ';') {
      brk = 0;
    } else if (op === ')') {
      let popped: Frame | undefined;
      while (stack.length > 1 && (top().kind === 'case')) stack.pop();
      if (stack.length > 1 && ['block', 'inline', 'list'].includes(top().kind)) popped = stack.pop();
      if (popped && popped.kind !== 'inline') { brk = 2; indent = popped.outer; }
      else brk = 0;
      value = true;
      f = top();
    } else if (op === '(') {
      if (prevSig?.text === '(' || prevUnary || prevSig?.text === '.' || prevSig?.text === '::') brk = 0;
      else if (prevSig && (prevSig.text === ')' || prevSig.text === ']')) brk = gap[i] === '' ? 0 : 1;
      else brk = 1;
    } else if (op === '.' || op === '::' || prevSig?.text === '.' || prevSig?.text === '::' || op === ']') {
      brk = 0;
      value = op === ']';
    } else if (op === '[' || op === '{' || op === '}' || op === '..' || preserveNext) {
      brk = gap[i] === '' ? 0 : 1;
    } else if (prevSig?.text === '(' || prevUnary) {
      brk = 0;
    } else if (isAtom(t) && isAtom(prevSig) && gap[i] === '') {
      brk = 0;
    }

    if (t.kind === 'op' && !['(', ')', ',', ';', '.', '::', '[', ']'].includes(op) && i > consumed && !separator[i]) {
      if (op === '+' || op === '-') {
        if (prevValue) after = 1;
        else { unary = true; if (prevSig?.text === '(' || prevUnary) brk = 0; }
      } else if (op === '*') {
        if (!prevValue) { value = true; if (prevSig?.text === '(' || prevSig?.text === '.') brk = 0; }
      } else if (SPACED_OPS.has(op) && !(dialect === 'oracle' && op === '%')) {
        if (prevSig?.text === '(' ) brk = 0;
        else if (!prevValue && op !== '=' && !(prevSig?.kind === 'op' && SPACED_OPS.has(prevSig.text))) { brk = gap[i] === '' ? 0 : 1; afterPreserve = true; }
      } else if (op !== '..' && op !== '[' && op !== '{' && op !== '}') {
        brk = prevSig?.text === '(' ? 0 : gap[i] === '' ? 0 : 1;
        afterPreserve = true;
      } else {
        afterPreserve = true;
      }
    }

    // Keywords that shape the layout.
    const dotted = prevSig?.text === '.' || tokens[sigAfter(i)]?.text === '.';
    if (t.kind === 'word' && i > consumed && !separator[i] && !dotted) {
      const m = structured ? matchClause(i) : undefined;
      let isClause = false;
      if (m) {
        const { def } = m;
        const name = def.name;
        let allowed = true;
        if (name === 'WITH' && !f.first) allowed = false;
        if (name === 'SET' && !(f.seen.has('UPDATE') || f.seen.has('INSERT') || f.seen.has('MERGE'))) allowed = false;
        if (name === 'FROM' && (up(prevSig) === 'DISTINCT' || !(f.seen.has('SELECT') || f.seen.has('DELETE') || f.seen.has('UPDATE') || f.seen.has('INTO')))) allowed = false;
        if (name === 'VALUES' && prevSig && !(prevSig.text === ')' || prevSig.kind === 'word' || prevSig.kind === 'qident')) allowed = false;
        if (name === 'INTO' && f.clause !== 'SELECT') allowed = false;
        if (def.layout !== 'none' && f.first && name !== 'WITH' && def.layout === 'setop') allowed = false;
        if (allowed) {
          isClause = def.layout !== 'none';
          consumed = m.last;
          if (def.layout !== 'none') {
            if (!f.first) { brk = 2; indent = f.base; }
            f.clause = name;
            f.seen.add(name);
            f.blockClause = def.layout === 'block';
            f.list = !!def.list;
            f.cond = def.cond ? f.base + 1 : -1;
            f.between = false;
          }
          if (def.layout === 'block') { pendingAfterClause = { brk: 2, indent: f.base + 1 }; }
          else if (def.layout === 'setop') { pendingAfterClause = { brk: 2, indent: f.base }; }
          else pendingAfterClause = { brk: 1, indent: 0 };
        }
      }
      if (!isClause && structured && !f.first && JOIN_WORDS.has(U) && i > consumed) {
        let j = i;
        let last = -1;
        for (let k = 0; k < 4 && j < n && JOIN_WORDS.has(up(tokens[j])); k++, j = sigAfter(j)) {
          if (['JOIN', 'APPLY', 'STRAIGHT_JOIN'].includes(up(tokens[j]))) { last = j; break; }
        }
        if (last >= 0) {
          brk = 2;
          indent = f.base + 1;
          consumed = last;
          f.clause = 'JOIN';
          f.list = false;
          f.cond = -1;
          f.between = false;
          isClause = true;
        }
      }
      if (!isClause && structured) {
        if (U === 'ON' && f.clause === 'JOIN') f.cond = f.base + 2;
        else if ((U === 'AND' || U === 'OR') && f.cond >= 0) {
          if (f.between && U === 'AND') f.between = false;
          else { brk = 2; indent = f.cond; }
        } else if (U === 'BETWEEN') f.between = true;
      }
      if (U === 'CASE') caseOpen = true;
      else if ((U === 'WHEN' || U === 'ELSE') && f.kind === 'case' && f.multiline) { brk = 2; indent = f.base + 1; }
      else if (U === 'END') {
        const nextWord = up(tokens[sigAfter(i)]);
        if (f.kind === 'case') {
          stack.pop();
          if (f.multiline) { brk = 2; indent = f.base; }
          value = true;
        } else if (!['IF', 'LOOP', 'WHILE', 'REPEAT', 'FOR'].includes(nextWord)) {
          const at = stack.map((x) => x.kind).lastIndexOf('begin');
          if (at > 0) {
            const begin = stack[at]!;
            stack.length = at;
            brk = 2;
            indent = begin.base;
          }
        }
        f = top();
      } else if (U === 'BEGIN') {
        const next = tokens[sigAfter(i)];
        const nextWord = up(next);
        const block = (nextWord === 'ATOMIC' || ['mysql', 'sqlserver', 'oracle'].includes(dialect))
          && next !== undefined && next.text !== ';' && !NOT_BLOCK_AFTER_BEGIN.has(nextWord);
        if (block) beginOpen = ['ATOMIC', 'TRY', 'CATCH'].includes(nextWord) ? sigAfter(i) : i;
      }
    }

    if (t.kind === 'word' || t.kind === 'number' || t.kind === 'string' || t.kind === 'qident' || t.kind === 'param') {
      value = value || !(t.kind === 'word' && NON_VALUE.has(U));
    }

    // Statement-level rules that the token's own position cannot see.
    if (f.flat && i > 0 && nl(i) && brk < 2 && !f.first) { brk = 2; indent = f.base + 1; }
    if (separator[i]) pending = { brk: 0, indent: 0 };
    const [b, ind] = merge(brk, indent);
    emit(i, b, ind);
    f.first = false;

    // What this token asks of the next one.
    if (separator[i]) {
      const countAfter = up(t) === 'GO' && tokens[i + 1]?.kind === 'number' && !nl(i + 1);
      if (!countAfter) { resetStatement(); pending = { brk: 3, indent: 0 }; }
      else countPending = true;
    } else if (countPending) {
      countPending = false;
      resetStatement();
      pending = { brk: 3, indent: 0 };
    } else if (op === ';') {
      const parent = resetStatement();
      if (!parent && sawContent) statements++;
      if (!parent) sawContent = false;
      pending = parent ? { brk: 2, indent: parent.base + 1 } : { brk: 3, indent: 0 };
    } else if (op === '(') {
      const first = up(tokens[sigAfter(i)]);
      const parent = top();
      let kind: Frame['kind'] = 'inline';
      if (['SELECT', 'WITH', 'VALUES'].includes(first)) kind = 'block';
      else if (parent.kind === 'stmt' && parent.createTable && !parent.seen.has('(')) kind = 'list';
      parent.seen.add('(');
      const child = frame(kind, kind === 'inline' ? lineIndent + 1 : lineIndent + 1, lineIndent, parent);
      if (kind === 'block' || kind === 'list') pending = { brk: 2, indent: child.base };
      else pending = { brk: 0, indent: 0 };
      stack.push(child);
    } else if (pendingAfterClause) {
      if (i === consumed || consumed < i) {
        pending = pendingAfterClause;
        pendingAfterClause = undefined;
      }
    } else if (after === 2) {
      pending = { brk: 2, indent: afterIndent };
    }

    if (caseOpen) {
      caseOpen = false;
      const parent = top();
      const c = frame('case', lineIndent, lineIndent, parent);
      c.multiline = parent.kind !== 'inline' && parent.kind !== 'list' && !(parent.kind === 'case' && !parent.multiline);
      stack.push(c);
    }
    if (beginOpen === i) {
      beginOpen = -1;
      const b = frame('begin', lineIndent, lineIndent, top());
      b.flat = false;
      stack.push(b);
      stack.push(frame('stmt', lineIndent + 1, lineIndent));
      pending = { brk: 2, indent: lineIndent + 1 };
    }

    prevSig = t;
    prevValue = value && !unary;
    prevUnary = unary;
    preserveNext = afterPreserve;
  }
  if (sawContent) statements++;
  return { text: out, statements };
}

function formatChecked(src: string, dialect: SqlDialect, options: SqlFormatOptions) {
  const expected = lexSql(src, dialect);
  const result = formatSql(src, dialect, options);
  const keywords = CASE_KEYWORDS[dialect];
  verify(result.text, expected, dialect, (t) => options.keywordCase !== 'preserve' && t.kind === 'word' && keywords.has(t.text.toUpperCase()), 'sql-formatter');
  return { ...result, tokens: expected.length };
}

// ------------------------------------------------------------------ minifier

const isHint = (t: SqlToken) => /^\/\*[!+]|^\/\*M!|^--\+/.test(t.text);

export function minifySql(src: string, dialect: SqlDialect, removeComments: boolean) {
  const { tokens, gap, locked } = analyse(src, dialect);
  const keep = tokens.map((t, i) => !removeComments || !isComment(t) || isHint(t) || locked[i] || locked[i + 1]);
  const kept: SqlToken[] = [];
  const gaps: { ws: boolean; nl: boolean; lockedNl: boolean; locked: boolean }[] = [];
  let pendingGap = { ws: false, nl: false, lockedNl: false, locked: false };
  for (let i = 0; i < tokens.length; i++) {
    const g = gap[i]!;
    pendingGap.ws ||= g !== '';
    pendingGap.nl ||= /[\n\r]/.test(g);
    if (locked[i]) { pendingGap.locked = true; pendingGap.lockedNl = /[\n\r]/.test(g); }
    if (!keep[i]) { pendingGap.ws = true; continue; }
    kept.push(tokens[i]!);
    gaps.push(pendingGap);
    pendingGap = { ws: false, nl: false, lockedNl: false, locked: false };
  }
  const build = (spaceEverywhere: boolean) => {
    let out = '';
    kept.forEach((t, k) => {
      const prev = kept[k - 1];
      const g = gaps[k]!;
      let sep = '';
      if (prev) {
        if (prev.kind === 'line-comment') sep = '\n';
        else if (g.locked) sep = g.lockedNl ? '\n' : g.ws ? ' ' : '';
        else if (!g.ws) sep = '';
        else if ((prev.kind === 'word' || prev.kind === 'qident') && t.text === '(' && t.kind === 'op') sep = ' ';
        else sep = spaceEverywhere || !canGlue(prev, t, dialect) ? ' ' : '';
      }
      out += sep + t.text;
    });
    return out;
  };
  let text = build(false);
  const sameAsKept = (s: string) => { try { return sameTokens(kept, lexSql(s, dialect), () => false) < 0; } catch { return false; } };
  if (!sameAsKept(text)) text = build(true);
  verify(text, kept, dialect, () => false, 'sql-minifier');
  return { text, removed: tokens.length - kept.length };
}

// ------------------------------------------------------------------ engines

const dialectParam = {
  type: 'enum' as const, values: SQL_DIALECTS, default: 'standard',
  description: 'How to read strings, quoted names, comments and operators: standard (ISO SQL), postgresql (dollar quotes, E\'\' strings, nested comments), mysql (backslash escapes, # comments, backticks; default sql_mode), sqlite, sqlserver ([names], nested comments, GO), oracle (q\'[..]\' strings, SQL*Plus "/").',
};

export const sqlFormat: Engine = {
  id: 'sql-format',
  params: {
    input: { type: 'text', description: 'SQL: one or more statements.', required: true },
    dialect: dialectParam,
    indent: { type: 'number', description: 'Spaces per indent level (1-8).', default: 2 },
    keywordCase: { type: 'enum', values: ['preserve', 'upper', 'lower'], default: 'preserve', description: 'Letter case for reserved words; names are never changed.' },
  },
  run({ input, dialect, indent, keywordCase }) {
    if (!Number.isInteger(indent) || indent < 1 || indent > 8) throw new ToolError('"indent" must be a whole number from 1 to 8');
    const result = formatChecked(input, dialect, { indent, keywordCase });
    return { text: result.text, data: { dialect, statements: result.statements, tokens: result.tokens } };
  },
};

export const sqlMinify: Engine = {
  id: 'sql-minify',
  params: {
    input: { type: 'text', description: 'SQL: one or more statements.', required: true },
    dialect: dialectParam,
    removeComments: { type: 'boolean', default: true, description: 'Remove comments, keeping optimizer hints (/*+ */, --+) and MySQL executable comments (/*! */).' },
  },
  run({ input, dialect, removeComments }) {
    const { text, removed } = minifySql(input, dialect, removeComments);
    const bytes = (s: string) => new TextEncoder().encode(s).length;
    return { text, data: { dialect, commentsRemoved: removed, bytesBefore: bytes(input), bytesAfter: bytes(text) } };
  },
};

