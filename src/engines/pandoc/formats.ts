// The document formats the converter offers, as pandoc names them, with what
// people call them and the file extensions that go with them. Pandoc itself is
// GPL-2.0-or-later and is never part of Gruntkit's code: the website loads the
// official pandoc.wasm as a separate file, and Node uses a pandoc.wasm or a
// pandoc program found on the system (see src/node/pandoc.ts).

export interface Format {
  /** Pandoc's name for it. */
  id: string;
  label: string;
  /** Lower-case extensions without the dot; the first is used for output files. */
  ext: string[];
  /** A zip package (Word, OpenDocument, EPUB, PowerPoint, Excel): read and written as files, never as text. */
  binary?: boolean;
  /** Media type of an output file. */
  type?: string;
}

const XML = 'application/xml';
export const FORMATS: Record<string, Format> = {
  markdown: { id: 'markdown', label: 'Markdown (Pandoc)', ext: ['md', 'markdown', 'mdown', 'mkd'], type: 'text/markdown' },
  gfm: { id: 'gfm', label: 'GitHub Markdown', ext: ['md'], type: 'text/markdown' },
  commonmark: { id: 'commonmark', label: 'CommonMark', ext: ['md'], type: 'text/markdown' },
  markdown_strict: { id: 'markdown_strict', label: 'Original Markdown', ext: ['md'], type: 'text/markdown' },
  html: { id: 'html', label: 'HTML', ext: ['html', 'htm', 'xhtml'], type: 'text/html' },
  latex: { id: 'latex', label: 'LaTeX', ext: ['tex', 'latex', 'ltx'], type: 'application/x-tex' },
  rst: { id: 'rst', label: 'reStructuredText', ext: ['rst', 'rest'], type: 'text/x-rst' },
  org: { id: 'org', label: 'Org mode', ext: ['org'], type: 'text/org' },
  mediawiki: { id: 'mediawiki', label: 'MediaWiki', ext: ['wiki', 'mediawiki', 'mw'], type: 'text/plain' },
  asciidoc: { id: 'asciidoc', label: 'AsciiDoc', ext: ['adoc', 'asciidoc', 'asc'], type: 'text/asciidoc' },
  textile: { id: 'textile', label: 'Textile', ext: ['textile'], type: 'text/plain' },
  djot: { id: 'djot', label: 'Djot', ext: ['dj', 'djot'], type: 'text/plain' },
  typst: { id: 'typst', label: 'Typst', ext: ['typ'], type: 'text/plain' },
  dokuwiki: { id: 'dokuwiki', label: 'DokuWiki', ext: ['dokuwiki'], type: 'text/plain' },
  jira: { id: 'jira', label: 'Jira wiki', ext: ['jira'], type: 'text/plain' },
  creole: { id: 'creole', label: 'Creole wiki', ext: ['creole'], type: 'text/plain' },
  vimwiki: { id: 'vimwiki', label: 'Vimwiki', ext: ['vimwiki'], type: 'text/plain' },
  twiki: { id: 'twiki', label: 'TWiki', ext: ['twiki'], type: 'text/plain' },
  tikiwiki: { id: 'tikiwiki', label: 'TikiWiki', ext: ['tikiwiki'], type: 'text/plain' },
  xwiki: { id: 'xwiki', label: 'XWiki', ext: ['xwiki'], type: 'text/plain' },
  zimwiki: { id: 'zimwiki', label: 'ZimWiki', ext: ['zim'], type: 'text/plain' },
  muse: { id: 'muse', label: 'Emacs Muse', ext: ['muse'], type: 'text/plain' },
  t2t: { id: 't2t', label: 'txt2tags', ext: ['t2t'], type: 'text/plain' },
  haddock: { id: 'haddock', label: 'Haddock', ext: ['haddock'], type: 'text/plain' },
  plain: { id: 'plain', label: 'Plain text', ext: ['txt'], type: 'text/plain' },
  docbook: { id: 'docbook', label: 'DocBook', ext: ['dbk', 'docbook'], type: XML },
  jats: { id: 'jats', label: 'JATS XML', ext: ['jats'], type: XML },
  tei: { id: 'tei', label: 'TEI Simple', ext: ['tei'], type: XML },
  fb2: { id: 'fb2', label: 'FictionBook 2', ext: ['fb2'], type: 'application/x-fictionbook+xml' },
  opml: { id: 'opml', label: 'OPML', ext: ['opml'], type: 'text/x-opml' },
  ipynb: { id: 'ipynb', label: 'Jupyter notebook', ext: ['ipynb'], type: 'application/x-ipynb+json' },
  rtf: { id: 'rtf', label: 'Rich Text Format', ext: ['rtf'], type: 'application/rtf' },
  man: { id: 'man', label: 'Man page (roff)', ext: ['man', '1', '5', '7', '8'], type: 'text/troff' },
  ms: { id: 'ms', label: 'roff ms', ext: ['ms'], type: 'text/troff' },
  texinfo: { id: 'texinfo', label: 'GNU Texinfo', ext: ['texi', 'texinfo'], type: 'application/x-texinfo' },
  context: { id: 'context', label: 'ConTeXt', ext: ['tex'], type: 'application/x-tex' },
  beamer: { id: 'beamer', label: 'LaTeX Beamer slides', ext: ['tex'], type: 'application/x-tex' },
  revealjs: { id: 'revealjs', label: 'reveal.js slides', ext: ['html'], type: 'text/html' },
  icml: { id: 'icml', label: 'InDesign ICML', ext: ['icml'], type: XML },
  bbcode: { id: 'bbcode', label: 'BBCode', ext: ['bbcode'], type: 'text/plain' },
  csv: { id: 'csv', label: 'CSV table', ext: ['csv'], type: 'text/csv' },
  tsv: { id: 'tsv', label: 'TSV table', ext: ['tsv', 'tab'], type: 'text/tab-separated-values' },
  json: { id: 'json', label: 'Pandoc JSON (AST)', ext: ['json'], type: 'application/json' },
  docx: { id: 'docx', label: 'Word', ext: ['docx'], binary: true, type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  odt: { id: 'odt', label: 'OpenDocument text', ext: ['odt'], binary: true, type: 'application/vnd.oasis.opendocument.text' },
  epub: { id: 'epub', label: 'EPUB', ext: ['epub'], binary: true, type: 'application/epub+zip' },
  pptx: { id: 'pptx', label: 'PowerPoint', ext: ['pptx'], binary: true, type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
  xlsx: { id: 'xlsx', label: 'Excel', ext: ['xlsx'], binary: true, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
};

/** Formats pandoc 3.14 reads, in the order the form lists them. */
export const INPUT_FORMATS = [
  'markdown', 'gfm', 'commonmark', 'markdown_strict', 'html', 'latex', 'rst', 'org', 'mediawiki', 'docx', 'odt', 'epub',
  'asciidoc', 'textile', 'djot', 'typst', 'dokuwiki', 'jira', 'creole', 'vimwiki', 'twiki', 'tikiwiki', 'muse', 't2t', 'haddock',
  'docbook', 'jats', 'fb2', 'opml', 'ipynb', 'rtf', 'man', 'csv', 'tsv', 'json', 'pptx', 'xlsx',
] as const;

/** Formats pandoc 3.14 writes without a TeX engine or other outside program. */
export const OUTPUT_FORMATS = [
  'markdown', 'gfm', 'commonmark', 'markdown_strict', 'html', 'latex', 'rst', 'org', 'mediawiki', 'docx', 'odt', 'epub',
  'plain', 'asciidoc', 'textile', 'djot', 'typst', 'dokuwiki', 'jira', 'xwiki', 'zimwiki', 'muse', 'haddock', 'bbcode',
  'docbook', 'jats', 'tei', 'fb2', 'opml', 'ipynb', 'rtf', 'man', 'ms', 'texinfo', 'context', 'beamer', 'revealjs', 'icml', 'pptx', 'json',
] as const;

const BY_EXTENSION = new Map<string, string>();
for (const id of INPUT_FORMATS) for (const ext of FORMATS[id]!.ext) if (!BY_EXTENSION.has(ext)) BY_EXTENSION.set(ext, id);
// Common names that are not a format's own.
BY_EXTENSION.set('txt', 'markdown').set('text', 'markdown').set('xml', 'docbook');

/** The input format a file name suggests, or undefined. */
export function formatOfName(name: string): string | undefined {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? undefined : BY_EXTENSION.get(name.slice(dot + 1).toLowerCase());
}

/** A best guess for pasted text: HTML, LaTeX, or else Markdown. */
export function formatOfText(text: string): string {
  const head = text.replace(/^﻿/, '').trimStart().slice(0, 2000);
  if (/^<(!doctype\s+html|html|head|body|div|p|h[1-6]|ul|ol|table|article|section)[\s>]/i.test(head)) return 'html';
  if (/\\(documentclass|begin\{document\}|section\*?\{|chapter\*?\{)/.test(head)) return 'latex';
  return 'markdown';
}

export const isBinary = (format: string): boolean => FORMATS[format]?.binary === true;
