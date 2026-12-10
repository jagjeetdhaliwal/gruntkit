import type { Examples } from './types.ts';

// Expected outputs written by hand from each tool's stated rules; the formatters also
// re-check their own output and fail rather than change meaning.
export const formatExamples: Examples = {
  'sql-formatter': [
    { args: { input: "select a,b from t where x=1 and y='it''s' order by a", keywordCase: 'upper' },
      expect: { text: "SELECT\n  a,\n  b\nFROM\n  t\nWHERE\n  x = 1\n  AND y = 'it''s'\nORDER BY\n  a" } },
    { title: 'MySQL backslash escapes and # comments are kept as written', args: { input: "SELECT 'a\\'b' # note\nFROM t", dialect: 'mysql' },
      expect: { text: "SELECT\n  'a\\'b' # note\nFROM\n  t" } },
    { title: 'PostgreSQL dollar-quoted body is untouched', args: { input: 'select $$ a  ;  b $$ as body', dialect: 'postgresql' },
      expect: { contains: ['$$ a  ;  b $$'] } },
    { title: 'an unterminated string is an error', args: { input: "select 'oops" }, expect: { error: 'Unterminated string' } },
  ],
  'sql-minifier': [
    { title: 'keeps the space in "- -1" so it does not become a comment', args: { input: 'SELECT a -- c\n,  b FROM  t WHERE x - -1 > 0' },
      expect: { text: 'SELECT a,b FROM t WHERE x- -1>0' } },
    { title: 'optimizer hints survive comment removal', args: { input: 'SELECT /*+ INDEX(t i) */ a /* drop me */ FROM t', dialect: 'oracle' },
      expect: { contains: ['/*+ INDEX(t i) */'], matches: '^(?!.*drop me)' } },
  ],
  'html-formatter': [
    { args: { input: '<div><p>Hello <b>big</b> world</p><ul><li>a</li><li>b</li></ul></div><pre>  keep  </pre>' },
      expect: { text: '<div>\n  <p>Hello <b>big</b> world</p>\n  <ul>\n    <li>a</li>\n    <li>b</li>\n  </ul>\n</div>\n<pre>  keep  </pre>\n' } },
    { title: 'the inline run is never split; only whitespace at the block edges changes, which does not render', args: { input: '<p><span>a</span><span>b</span></p>' },
      expect: { text: '<p>\n  <span>a</span><span>b</span>\n</p>\n' } },
  ],
  'markdown-formatter': [
    { args: { input: 'Title\n=====\n\n- one\n- two\n\n\n\nSome __bold__ text   \n' },
      expect: { text: '# Title\n\n- one\n- two\n\nSome **bold** text\n' } },
    { title: 'different bullet markers start separate lists, so they are kept', args: { input: '* one\n+ two\n' },
      expect: { text: '* one\n+ two\n' } },
    { title: 'code blocks are never touched', args: { input: '```\n__x__   \n```\n' }, expect: { text: '```\n__x__   \n```\n' } },
  ],
};
