import { defineTool, type Tool } from '../registry.ts';
import { htmlFormat } from '../engines/format/html.ts';
import { markdownFormat } from '../engines/format/markdown.ts';
import { sqlFormat, sqlMinify } from '../engines/format/sql.ts';

// Formatters that are checked, not trusted: each one re-reads its own output and fails rather than
// return something that means anything different from the input.
export const formatTools: Tool[] = [
  defineTool(sqlFormat, {
    id: 'sql-formatter', name: 'SQL Format', category: 'developer',
    description: 'Lay out SQL with major clauses on their own lines, indented column lists, conditions, joins, subqueries and CASE blocks, and a blank line between statements, using a lexer for the chosen dialect; guarantee: only whitespace between tokens (and, if asked, the case of reserved words) changes, never a string, quoted name or comment, and the output is re-lexed to prove it.',
    keywords: ['beautify', 'pretty print', 'query', 'postgres', 'mysql', 'sqlite', 't-sql', 'oracle'],
  }),
  defineTool(sqlMinify, {
    id: 'sql-minifier', name: 'SQL Minify', category: 'developer',
    description: 'Shrink SQL to the least whitespace that keeps every token separate in the chosen dialect, optionally dropping comments but keeping optimizer hints and MySQL /*! */ comments; guarantee: the output lexes to the same tokens as the input (minus removed comments), which is checked before it is returned.',
    keywords: ['compress', 'compact', 'one line', 'query'],
  }),
  defineTool(htmlFormat, {
    id: 'html-formatter', name: 'HTML Format', category: 'developer',
    description: 'Re-indent HTML, assuming default CSS display types, by changing whitespace only next to block-level elements and inside elements that ignore it (head, table rows, select), leaving inline runs, attributes, comments and pre, textarea, script, style, svg and math content exactly as written; guarantee: the output re-reads as the same tags, text and untouched whitespace, which is checked before it is returned.',
    keywords: ['beautify', 'pretty print', 'indent', 'markup'],
  }),
  defineTool(markdownFormat, {
    id: 'markdown-formatter', name: 'Markdown Format', category: 'text',
    description: 'Tidy Markdown without reflowing paragraphs: trailing whitespace (hard breaks kept), blank-line runs, ATX headings, bullet markers, ordered numbering, emphasis markers, ``` fences, table padding and the final newline, never touching code, HTML, link destinations or reference definitions; guarantee: every change is kept only if the rendered HTML stays identical, and data reports what was applied and how many blocks were left as written.',
    keywords: ['prettier', 'lint', 'tidy', 'normalize', 'commonmark', 'gfm'],
  }),
];
