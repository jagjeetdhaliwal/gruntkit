import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runTool, ToolError, type Tool } from '../src/index.ts';
import { formatTools } from '../src/tools/format.ts';
import { lexSql, SQL_DIALECTS, type SqlDialect } from '../src/engines/format/sql-lexer.ts';
import { renderMarkdown } from '../src/engines/text/markdown.ts';

const tool = (id: string): Tool => formatTools.find((t) => t.id === id)!;
const call = (id: string, args: Record<string, unknown>) => runTool(tool(id), args);
const text = async (id: string, input: string, args: Record<string, unknown> = {}) => (await call(id, { input, ...args })).text;

/** Deterministic pseudo-random numbers for the fuzz tests. */
function random(seed: number) {
  let s = seed;
  return (n: number) => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return s % n;
  };
}

// ------------------------------------------------------------------ SQL

test('sql-formatter lays out clauses, lists, joins, subqueries and CASE', async () => {
  const input = "select a, b, count(*) as n from t1 join t2 on t1.id = t2.id and t2.x between 1 and 5 left outer join t3 using (id) where a = 1 and (b = 2 or c = 3) and d in (select e from f) group by a, b order by n desc limit 10; insert into t (a,b) values (1,'x'),(2,'y')";
  assert.equal(await text('sql-formatter', input, { keywordCase: 'upper' }), [
    'SELECT', '  a,', '  b,', '  count(*) AS n', 'FROM', '  t1', '  JOIN t2 ON t1.id = t2.id', '    AND t2.x BETWEEN 1 AND 5',
    '  LEFT OUTER JOIN t3 USING (id)', 'WHERE', '  a = 1', '  AND (b = 2 OR c = 3)', '  AND d IN (', '    SELECT', '      e', '    FROM', '      f', '  )',
    'GROUP BY', '  a,', '  b', 'ORDER BY', '  n DESC', 'LIMIT 10;', '', 'INSERT INTO t (a, b)', 'VALUES', '  (1, \'x\'),', '  (2, \'y\')',
  ].join('\n'));
  assert.equal(await text('sql-formatter', 'SELECT CASE WHEN a > 1 THEN \'x\' ELSE \'y\' END AS s, -b FROM t', { indent: 4, keywordCase: 'lower' }),
    "select\n    case\n        when a > 1 then 'x'\n        else 'y'\n    end as s,\n    -b\nfrom\n    t");
  const data = (await call('sql-formatter', { input: 'select 1; select 2;' })).data as { statements: number };
  assert.equal(data.statements, 2);
  // Keyword case leaves names alone, including reserved words used after a dot.
  assert.equal(await text('sql-formatter', 'select t.select, Name from t', { keywordCase: 'upper' }), 'SELECT\n  t.select,\n  Name\nFROM\n  t');
});

test('sql-formatter keeps every dialect\'s literals, names and comments intact', async () => {
  const fmt = (input: string, dialect: SqlDialect) => text('sql-formatter', input, { dialect });
  // PostgreSQL: dollar quotes, E'' escapes, nested comments, string continuation across a newline.
  const pg = await fmt("select $f$ a ;  b $f$, E'it\\'s  ', /* x /* y */ z */ 'a'\n'b', $1::int from t", 'postgresql');
  assert.ok(pg.includes('$f$ a ;  b $f$') && pg.includes("E'it\\'s  '") && pg.includes('/* x /* y */ z */') && pg.includes("'a'\n"));
  assert.ok(pg.includes('$1::int'));
  // MySQL: backslash escapes, # comments, "--" needs a space, no space added or removed before "(".
  const my = await fmt("SELECT 'it\\'s', \"a\\\"b\", `c d` FROM t # note\nWHERE a--1 > 0 AND count (*) > 0 AND max(x) > 1", 'mysql');
  assert.ok(my.includes("'it\\'s'") && my.includes('"a\\"b"') && my.includes('`c d`') && my.includes('# note\n'));
  assert.ok(my.includes('a - -1 > 0') && my.includes('count (*)') && my.includes('max(x)'));
  // SQL Server: brackets with ]], nested comments, GO stays alone on its line.
  const ms = await fmt('SELECT [a ]] b], N\'x\' /* a /* b */ */ FROM t\nGO\nSELECT 2', 'sqlserver');
  assert.ok(ms.includes('[a ]] b]') && ms.includes("N'x'") && /\nGO\n/.test(ms));
  // Oracle: q-quoting and the SQL*Plus "/" line.
  const ora = await fmt("BEGIN\nx := q'[it's ; ]';\nEND;\n/\nSELECT 1 FROM dual", 'oracle');
  assert.ok(ora.includes("q'[it's ; ]'") && /\n\/\n/.test(ora));
  // SQLite and standard.
  assert.ok((await fmt('select [a b], `c`, $v from t', 'sqlite')).includes('[a b],'));
  assert.ok((await fmt("select N'x', U&'d\\0061t\\+000061' from t", 'standard')).includes("N'x',"));
});

test('sql tools reject what they cannot read', async () => {
  await assert.rejects(call('sql-formatter', { input: "select 'abc" }), ToolError);
  await assert.rejects(call('sql-formatter', { input: 'select /* a /* b */', dialect: 'postgresql' }), ToolError);
  await assert.rejects(call('sql-formatter', { input: 'select $tag$ never closed', dialect: 'postgresql' }), ToolError);
  await assert.rejects(call('sql-minifier', { input: 'select `x', dialect: 'mysql' }), ToolError);
  await assert.rejects(call('sql-minifier', { input: "select q'[x' from dual", dialect: 'oracle' }), ToolError);
  await assert.rejects(call('sql-formatter', { input: '\\set x 1', dialect: 'postgresql' }), ToolError);
  await assert.rejects(call('sql-formatter', { input: 'select 1', indent: 0 }), ToolError);
  // In MySQL, a backslash escapes the quote, so this string never ends.
  await assert.rejects(call('sql-formatter', { input: "select 'a\\'", dialect: 'mysql' }), ToolError);
  assert.equal(await text('sql-formatter', "select 'a\\'", { dialect: 'postgresql' }), "select\n  'a\\'");
});

test('sql-minifier keeps tokens apart only where they would merge', async () => {
  const min = (input: string, dialect: SqlDialect = 'standard', args: Record<string, unknown> = {}) => text('sql-minifier', input, { dialect, ...args });
  assert.equal(await min('SELECT a , b FROM t WHERE x = - 1 AND y = 2 / 3'), 'SELECT a,b FROM t WHERE x=-1 AND y=2/3');
  assert.equal(await min('select a - -1, b / *c from t'), 'select a- -1,b/ *c from t');
  assert.equal(await min('select 1 as x, 1 e5, .5 x'), 'select 1 as x,1 e5,.5 x');
  assert.equal(await min("select 'a' 'b'", 'mysql'), "select'a' 'b'");
  assert.equal(await min("select 'a'\n  'b'", 'postgresql'), "select'a'\n'b'");
  assert.equal(await min('select @a := 1 , count (*) from t', 'mysql'), 'select@a:=1,count (*)from t');
  assert.equal(await min('SELECT /*+ INDEX(t i) */ a -- note\nFROM t /* gone */', 'oracle'), 'SELECT/*+ INDEX(t i) */a FROM t');
  assert.equal(await min('SELECT /*!40001 SQL_NO_CACHE */ a # x\nFROM t', 'mysql'), 'SELECT/*!40001 SQL_NO_CACHE */a FROM t');
  assert.equal(await min('SELECT a -- note\nFROM t', 'standard', { removeComments: false }), 'SELECT a-- note\nFROM t');
  assert.equal(await min('SELECT 1\nGO\nSELECT 2', 'sqlserver'), 'SELECT 1\nGO\nSELECT 2');
  assert.equal(await min('select x <> y, a < > b, c||d', 'standard'), 'select x<>y,a< >b,c||d');
  const data = (await call('sql-minifier', { input: 'select 1 -- c', dialect: 'standard' })).data as { commentsRemoved: number };
  assert.equal(data.commentsRemoved, 1);
});

const POOL = ['SELECT', 'FROM', 'WHERE', 'AND', 'OR', 'NOT', 'JOIN', 'LEFT', 'ON', 'GROUP', 'BY', 'ORDER', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'BEGIN',
  'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE', 'WITH', 'AS', 'UNION', 'ALL', 'BETWEEN', 'IN', 'LIMIT', 'a', 'b1', 'x_y', '1', '1.5', '.5', '1e3', '0',
  'e5', "'s'", "'it''s'", '"q"', '(', ')', ',', ';', '.', '+', '-', '*', '/', '%', '=', '<', '>', '<=', '>=', '<>', '!=', '||', '-- c\n', '/* b */', '/*+ h */',
  '?', '::', ':', 'GO', '[', ']'];
const POOL_EXTRA: Record<SqlDialect, string[]> = {
  standard: ["N'n'", "X'0A'", "U&'x'", ':p', '/* a /* n */ b */'],
  postgresql: ['$1', '$$x  y$$', '$t$ a $t$', "E'\\''", '@>', '->>', '#', '~', '!', '?|', '&&', '|/', ':=', '..'],
  mysql: ['`b t`', '"d\\"q"', "'\\''", '# h\n', '@v', '@@g', '<=>', '->', '->>', '&&', '!', '~', '^', '1abc', '0x1F', "_utf8'x'", '/*! 50001 x */'],
  sqlite: ['`b`', '[s]', '$v', '@v', ':v', '?2', '==', '->', "X'0a'"],
  sqlserver: ['[a]]b]', '@v', '@@ROWCOUNT', '#tmp', "N'x'", '$1.5', '$action', '!<', '+=', '0xFF'],
  oracle: ["q'[a'b]'", "nq'{x}'", ':1', ':b', '=>', '**', '1.5f', '@', 'a$b#', '%', '..', 'MINUS', '--+ hint\n'],
};

test('sql fuzz: random token sequences keep their tokens and format idempotently', async () => {
  const pick = random(2024);
  const spaces = ['', ' ', ' ', '\n', '  \n  ', '\t'];
  let checked = 0;
  for (const dialect of SQL_DIALECTS) {
    const pool = [...POOL, ...POOL_EXTRA[dialect]];
    for (let run = 0; run < 400; run++) {
      let input = '';
      for (let k = 1 + pick(25); k > 0; k--) input += pool[pick(pool.length)]! + spaces[pick(spaces.length)]!;
      let tokens;
      try { tokens = lexSql(input, dialect); } catch (error) { assert.ok(error instanceof ToolError); continue; }
      checked++;
      const same = (output: string, loose: boolean, label: string) => {
        const again = lexSql(output, dialect);
        const expected = tokens;
        assert.equal(again.length, expected.length, `${dialect} ${label}: ${JSON.stringify(input)}`);
        again.forEach((t, i) => assert.ok(t.text === expected[i]!.text || (loose && t.text.toUpperCase() === expected[i]!.text.toUpperCase()), `${dialect} ${label}: ${JSON.stringify(input)}`));
      };
      for (const keywordCase of ['preserve', 'upper'] as const) {
        const once = await text('sql-formatter', input, { dialect, keywordCase });
        same(once, keywordCase !== 'preserve', 'format');
        assert.equal(await text('sql-formatter', once, { dialect, keywordCase }), once, `${dialect} not idempotent: ${JSON.stringify(input)}`);
      }
      for (const removeComments of [false, true]) {
        const once = await text('sql-minifier', input, { dialect, removeComments });
        if (!removeComments) same(once, false, 'keep');
        assert.equal(await text('sql-minifier', once, { dialect, removeComments }), once, `${dialect} minify not idempotent: ${JSON.stringify(input)}`);
      }
    }
  }
  assert.ok(checked > 1500);
});

// ------------------------------------------------------------------ HTML

const visible = (html: string) => html.replace(/[\t\n\f\r ]+/g, '');

test('html-formatter indents blocks and leaves inline runs and raw content as written', async () => {
  const input = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>T  x</title><style>p { color:red }</style></head><body><div class="a"><p>Hello <b>bold</b>   <i>it</i>world</p><ul><li>One<li>Two</li></ul><pre>  keep\n   this </pre><table><tr><td>a</td><td>b</td></tr></table><select><option>x</option><option>y</option></select><textarea>\n t </textarea></div><script>if (a < b) {}</script></body></html>';
  assert.equal(await text('html-formatter', input), [
    '<!DOCTYPE html>', '<html>', '  <head>', '    <meta charset="utf-8">', '    <title>T  x</title>', '    <style>p { color:red }</style>', '  </head>', '  <body>',
    '    <div class="a">', '      <p>Hello <b>bold</b>   <i>it</i>world</p>', '      <ul>', '        <li>One', '        <li>Two</li>', '      </ul>',
    '      <pre>  keep\n   this </pre>', '      <table>', '        <tr>', '          <td>a</td>', '          <td>b</td>', '        </tr>', '      </table>',
    '      <select>', '        <option>x</option>', '        <option>y</option>', '      </select><textarea>\n t </textarea>', '    </div>',
    '    <script>if (a < b) {}</script>', '  </body>', '</html>', '',
  ].join('\n'));
  // Whitespace between inline elements, and between text and inline elements, is never added or removed.
  assert.equal(await text('html-formatter', '<span>a</span><span>b</span> <em>c</em>\n<b>d</b>'), '<span>a</span><span>b</span> <em>c</em>\n<b>d</b>');
  assert.equal(await text('html-formatter', '<div>\n        text   <span>s</span>\n</div>'), '<div>\n  text   <span>s</span>\n</div>\n');
  // Attribute values and tag spelling are never touched.
  assert.equal(await text('html-formatter', '<DIV   title="a  b"\nclass=x><P>t</P></DIV>'), '<DIV   title="a  b"\nclass=x>\n  <P>t</P>\n</DIV>\n');
});

test('html-formatter options and malformed input', async () => {
  // A tag listed as inline gets no whitespace next to it.
  assert.equal(await text('html-formatter', '<div><p>a</p><p>b</p></div>', { inline: 'p' }), '<div>\n  <p>a</p><p>b</p>\n</div>\n');
  // A preserved element is copied as written.
  assert.equal(await text('html-formatter', '<section><div>  <p>x</p></div></section>', { preserve: 'div' }), '<section>\n  <div>  <p>x</p></div>\n</section>\n');
  // Inline white-space styles make an element preserved too.
  assert.equal(await text('html-formatter', '<div style="white-space: pre"><p>a</p>  <p>b</p></div>'), '<div style="white-space: pre"><p>a</p>  <p>b</p></div>\n');
  // Table tags outside a table are dropped by the parser, so they are not treated as blocks.
  assert.equal(await text('html-formatter', '<div>x<td>y</td>z</div>'), '<div>x<td>y</td>z</div>\n');
  // Stray and unclosed tags: nothing is dropped or reordered.
  for (const input of ['<div><p>a</span></div></div><b>x', '<ul><li>a<li>b</ul></li><p>c', '<div attr="unterminated', '<p>a<!-- open comment', '<table>t<tr><td>x</table>y']) {
    const out = await text('html-formatter', input);
    assert.equal(visible(out), visible(input), input);
  }
  await assert.rejects(call('html-formatter', { input: '<p>', inline: 'not a tag!' }), ToolError);
  await assert.rejects(call('html-formatter', { input: '<p>', indent: 9 }), ToolError);
});

test('html fuzz: random markup keeps its content and formats idempotently', async () => {
  const pick = random(77);
  const pool = ['<div>', '</div>', '<p>', '</p>', '<span>', '</span>', '<b>', '</b>', '<ul>', '<li>', '</li>', '</ul>', '<table>', '<tr>', '<td>', '</td>', '</tr>', '</table>',
    '<pre>', '</pre>', '<br>', '<img src=x>', 'text', 'a b', '&amp;', '<!-- c -->', '<script>x<y</script>', '<textarea> t </textarea>', '<select>', '<option>o', '</select>',
    '<h1>', '</h1>', '<section class="s">', '</section>', '<svg><text> s </text></svg>', '<html>', '<head>', '<body>', '</body>', '</html>', '<title>t</title>', '<a href="#">', '</a>'];
  const spaces = ['', '', ' ', '\n', '\n    ', '  '];
  for (let run = 0; run < 1500; run++) {
    let input = '';
    for (let k = 1 + pick(20); k > 0; k--) input += pool[pick(pool.length)]! + spaces[pick(spaces.length)]!;
    const once = await text('html-formatter', input);
    assert.equal(visible(once), visible(input), JSON.stringify(input));
    assert.equal(await text('html-formatter', once), once, `not idempotent: ${JSON.stringify(input)}`);
  }
});

// ------------------------------------------------------------------ Markdown

const render = (md: string) => {
  const r = renderMarkdown(md, true);
  return JSON.stringify([r.html, r.links, [...r.references.entries()]]);
};

test('markdown-formatter normalises the safe things', async () => {
  const input = 'Title\n=====\n\nSome *emphasis* and __strong__ text.   \nNext line.  \n\n\n\n* one\n* two\n\n3. three\n4. four\n9. nine\n\n##   Heading ##\n\n~~~js\nconst a = 1;   \n~~~\n\n| a | b |\n|:-|--:|\n| long cell | x |\n\n    code   \n\n[ref]: http://example.com  "T"\nSee [link](http://x.com/a_b_) and `code *c*`.';
  const result = await call('markdown-formatter', { input });
  assert.equal(result.text, '# Title\n\nSome _emphasis_ and **strong** text.  \nNext line.\n\n- one\n- two\n\n3. three\n4. four\n5. nine\n\n## Heading\n\n```js\nconst a = 1;   \n```\n\n| a         | b   |\n| :-------- | --: |\n| long cell | x   |\n\n    code   \n\n[ref]: http://example.com  "T"\nSee [link](http://x.com/a_b_) and `code *c*`.\n');
  const data = result.data as { applied: string[]; blocksLeftAsWritten: number };
  assert.deepEqual(data.applied, ['trailingWhitespace', 'blankLines', 'headings', 'bulletMarkers', 'numbering', 'emphasis', 'fences', 'tables', 'finalNewline']);
  assert.equal(data.blocksLeftAsWritten, 0);
  assert.equal(render(result.text), render(input));
  assert.equal(await text('markdown-formatter', 'a *b*', { emphasis: '*', bullet: '*' }), 'a *b*\n');
  assert.equal(await text('markdown-formatter', '- a\n- b', { bullet: '+' }), '+ a\n+ b\n');
});

test('markdown-formatter leaves a block as written when a change would alter the rendering', async () => {
  // "+" starts a second list here; making it "-" would merge the lists, so this block stays as written.
  const result = await call('markdown-formatter', { input: '* a\n* b\n+ c\n\nx  \n' });
  assert.equal(result.text, '* a\n* b\n+ c\n\nx\n');
  assert.equal((result.data as { blocksLeftAsWritten: number }).blocksLeftAsWritten, 1);
  // HTML blocks are copied as written.
  assert.equal(await text('markdown-formatter', '<div>\n  *x*   \n</div>\n\n\n\npara'), '<div>\n  *x*   \n</div>\n\npara\n');
  assert.equal(await text('markdown-formatter', ''), '');
});

const CORPUS = [
  '# Doc\n\n* one\n    * nested *a*\n        * deeper\n* two\n\n  continued paragraph\n\n1. first\n1. second\n   1. inner\n   1. inner two\n',
  '> quote *a*\nlazy continuation\n> more  \n> - item\n\nPara\nwith lazy *x* line\n- list after para\n',
  'Setext one\n===\n\nSetext two\nline two\n---\n\n    indented code *x*   \n\n      more code\n\nText\n    not code\n',
  '| a | b |\n| --- | --- |\n| 1 | 2 \\| 3 |\n| only |\n| x | y | z |\n\nnot | a table\n',
  '```\ncode ~~~\n```\n\n~~~~py\n```\nx\n~~~~\n\n- item\n\n  ~~~\n  inner\n  ~~~\n',
  'Hard  \nbreak\\\nand *mixed _nest_ ing* **b** __c__ _d_\n\n***\n\n- - -\n\n* * *\n\n__init__ and snake_case_word and 2*3*4\n',
  '[a][ref] and [b]\n\n[ref]: /url "title"\n[b]: <http://x y> \'t\'\n\n<https://auto.link> and <me@example.com>\n',
  '1) one\n2) two\n\n7. seven\n8. eight\n\n- a\n\n\n- b\n\n# H #\n#Not heading\n## \n',
];

test('markdown-formatter corpus renders identically and is idempotent', async () => {
  for (const input of CORPUS) {
    const once = await text('markdown-formatter', input);
    assert.equal(render(once), render(input), input);
    assert.equal(await text('markdown-formatter', once), once, `not idempotent: ${JSON.stringify(input)}`);
  }
});

test('markdown fuzz: mutated documents keep their rendering and format idempotently', async () => {
  const pick = random(4242);
  const pieces = ['*', '_', '**', '__', ' ', '  ', '\n', '\n\n', '#', '- ', '* ', '+ ', '1. ', '2) ', '|', '> ', '`', '```', '~~~', '    ', '\t', '=', '---', '[', ']', '(', ')', 'x', 'word', '<b>', '\\'];
  for (let run = 0; run < 600; run++) {
    let doc = CORPUS[pick(CORPUS.length)]!;
    for (let k = 1 + pick(6); k > 0; k--) {
      const at = pick(doc.length + 1);
      if (pick(3) === 0) doc = doc.slice(0, at) + doc.slice(at + 1 + pick(3));
      else doc = doc.slice(0, at) + pieces[pick(pieces.length)]! + doc.slice(at);
    }
    const once = await text('markdown-formatter', doc);
    assert.equal(render(once), render(doc), JSON.stringify(doc));
    assert.equal(await text('markdown-formatter', once), once, `not idempotent: ${JSON.stringify(doc)}`);
  }
});
