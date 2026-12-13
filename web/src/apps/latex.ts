import { latexEditorMeta } from './meta.ts';
// LaTeX editor with a live preview of a stated subset. The parsing is in
// latex-parse.ts and has no DOM in it; this file turns its tree into elements
// (createElement, createElementNS and textContent only, never markup built
// from what was typed) and wraps an editor around it.
import { KEYS, readSetting, writeSetting } from '../storage.ts';
import type { WebApp } from './types.ts';
import { Scope, button, fileStamp, filePicker, h, note, row, saveBlob, select, setStatus, statusLine, uid } from './dom.ts';
import { parseLatex, type Block, type Inline, type LatexDoc, type MNode, type Style } from './latex-parse.ts';
import './editors.css';

const MATHML = 'http://www.w3.org/1998/Math/MathML';

function mathElement(node: MNode): Element {
  const el = document.createElementNS(MATHML, node.tag);
  for (const [key, value] of Object.entries(node.attrs ?? {})) el.setAttribute(key, value);
  if (node.text !== undefined) el.textContent = node.text;
  else el.append(...(node.children ?? []).map(mathElement));
  return el;
}

function mathRoot(node: MNode, display: boolean): Element {
  const math = document.createElementNS(MATHML, 'math');
  if (display) math.setAttribute('display', 'block');
  math.append(mathElement(node));
  return math;
}

const STYLE_TAG: Record<Style, keyof HTMLElementTagNameMap> = { b: 'strong', i: 'i', em: 'em', tt: 'code', u: 'u', sc: 'span', sf: 'span', rm: 'span', sup: 'sup', sub: 'sub' };

function inlineNodes(inlines: Inline[]): Node[] {
  return inlines.map((node): Node => {
    switch (node.t) {
      case 'text': return document.createTextNode(node.v);
      case 'style': return h(STYLE_TAG[node.s], { className: `lx-${node.s}` }, ...inlineNodes(node.c));
      case 'math': return mathRoot(node.m, false);
      case 'link': return h('a', { href: node.href, target: '_blank', rel: 'noopener noreferrer' }, ...inlineNodes(node.c));
      case 'footnote': return h('sup', { className: 'lx-fn', textContent: String(node.n) });
      case 'ref': return h('span', { className: node.v.includes('??') ? 'lx-ref lx-bad' : 'lx-ref', textContent: node.v });
      case 'br': return h('br');
      case 'space': {
        const gap = h('span', { className: 'lx-space' });
        gap.style.width = node.width;
        return gap;
      }
      case 'notice': return h('span', { className: 'lx-notice', textContent: node.v, title: `Not supported by this preview (line ${node.line}); shown as written`, attrs: { 'data-line': String(node.line) } });
    }
  });
}

function blockNodes(blocks: Block[]): Node[] {
  return blocks.map((block): Node => {
    switch (block.t) {
      case 'title':
        return h('header', { className: 'lx-title' },
          h('h1', {}, ...inlineNodes(block.title)),
          block.author.length > 0 && h('p', { className: 'lx-author' }, ...inlineNodes(block.author)),
          block.date.length > 0 && h('p', { className: 'lx-date' }, ...inlineNodes(block.date)));
      case 'heading':
        return h(block.level === 1 ? 'h2' : block.level === 2 ? 'h3' : 'h4', { className: 'lx-heading' },
          block.number && h('span', { className: 'lx-number', textContent: block.number }), ...inlineNodes(block.c));
      case 'para': return h('p', {}, ...inlineNodes(block.c));
      case 'list': {
        if (block.kind === 'description') {
          return h('dl', {}, ...block.items.flatMap((item) => [h('dt', {}, ...inlineNodes(item.label ?? [])), h('dd', {}, ...blockNodes(item.c))]));
        }
        return h(block.kind === 'enumerate' ? 'ol' : 'ul', {}, ...block.items.map((item) => (item.label
          ? h('li', { className: 'lx-labelled' }, h('span', { className: 'lx-label' }, ...inlineNodes(item.label)), ...blockNodes(item.c))
          : h('li', {}, ...blockNodes(item.c)))));
      }
      case 'box':
        if (block.kind === 'quote') return h('blockquote', {}, ...blockNodes(block.c));
        if (block.kind === 'abstract') return h('div', { className: 'lx-abstract' }, h('p', { className: 'lx-abstract-name', textContent: 'Abstract' }), ...blockNodes(block.c));
        return h('div', { className: `lx-${block.kind}` }, ...blockNodes(block.c));
      case 'verbatim': return h('pre', { textContent: block.v });
      case 'table': {
        const rows = block.rows.map((line) => {
          let column = 0;
          return h('tr', { className: line.rule ? 'lx-rule' : '' }, ...line.cells.map((cell) => {
            const first = block.cols[column];
            const last = block.cols[column + cell.span - 1];
            column += cell.span;
            const classes = [`lx-${cell.align ?? first?.align ?? 'l'}`, first?.left ? 'lx-bl' : '', last?.right ? 'lx-br' : ''];
            return h('td', { className: classes.filter(Boolean).join(' '), colSpan: cell.span }, ...inlineNodes(cell.c));
          }));
        });
        return h('table', { className: block.ruleBelow ? 'lx-table lx-rule-below' : 'lx-table' }, h('tbody', {}, ...rows));
      }
      case 'math':
        return h('div', { className: 'lx-display' }, mathRoot(block.m, true), block.number !== null && h('span', { className: 'lx-eqno', textContent: `(${block.number})` }));
      case 'skip': {
        const gap = h('div', { className: 'lx-skip' });
        gap.style.height = block.size;
        return gap;
      }
      case 'pagebreak': return h('div', { className: 'lx-pagebreak', attrs: { role: 'separator', 'aria-label': 'Page break' } });
      case 'unsupported':
        return h('div', { className: 'lx-unsupported', attrs: { 'data-line': String(block.line) } },
          h('p', { textContent: `Not supported: the ${block.name || '(unnamed)'} environment on line ${block.line}. Its source is shown below as written, not typeset.` }),
          h('pre', { textContent: block.source }));
    }
  });
}

/** The preview of a parsed document, as detached nodes. */
function renderDocument(doc: LatexDoc): Node[] {
  const out: Node[] = [];
  const outside = doc.problems.filter((problem) => problem.kind === 'unsupported');
  if (outside.length > 0) {
    out.push(h('div', { className: 'lx-summary', attrs: { role: 'note' } },
      h('p', { textContent: `${outside.length === 1 ? 'One thing' : `${outside.length} things`} in this source ${outside.length === 1 ? 'is' : 'are'} outside the subset this preview understands. ${outside.length === 1 ? 'It is' : 'They are'} marked where ${outside.length === 1 ? 'it appears' : 'they appear'} and not typeset:` }),
      h('ul', {}, ...outside.map((problem) => h('li', { textContent: `Line ${problem.line}: ${problem.message}` })))));
  }
  for (const node of blockNodes(doc.blocks)) out.push(node);
  if (doc.footnotes.length > 0) {
    out.push(h('ol', { className: 'lx-footnotes' }, ...doc.footnotes.map((content) => h('li', {}, ...inlineNodes(content)))));
  }
  return out;
}

const SAMPLE = String.raw`\documentclass{article}
\usepackage{amsmath, amssymb}
\usepackage{tikz} % not supported: reported, not drawn

\newcommand{\R}{\mathbb{R}}
\newcommand{\norm}[1]{\left\lVert #1 \right\rVert}

\title{A Short Note on Least Squares}
\author{A. Writer \and B. Reader}
\date{\today}

\begin{document}
\maketitle

\begin{abstract}
This sample shows what the preview understands: structure, lists, a table,
references and a fair amount of mathematics.
\end{abstract}

\section{Introduction}\label{sec:intro}

Given a matrix $A \in \R^{m \times n}$ and a vector $b \in \R^m$, the
\emph{least squares} problem asks for the $x$ that makes $\norm{Ax - b}_2$ as
small as possible.\footnote{Legendre published the method in 1805; Gauss said
he had used it since 1795.} Section~\ref{sec:solution} derives the answer, and
equation~\eqref{eq:normal} is the one to remember.

Text can be \textbf{bold}, \textit{italic}, \texttt{monospaced} or
\underline{underlined}. Accents and ligatures work too: na\"ive caf\'e,
\c{c}a va, Erd\H{o}s --- and ${'``'}quotes'' with an en dash in 1795--1805.
Special characters need a backslash: 50\% of \$10 is \$5, \#1 \& \_.

\section{The solution}\label{sec:solution}

\subsection{Normal equations}

Setting the gradient of $f(x) = \frac{1}{2}\norm{Ax - b}_2^2$ to zero gives
\begin{equation}\label{eq:normal}
  A^{\mathsf{T}} A \, \hat{x} = A^{\mathsf{T}} b .
\end{equation}
When $A$ has full column rank,
\[
  \hat{x} = \left( A^{\mathsf{T}} A \right)^{-1} A^{\mathsf{T}} b ,
  \qquad
  \hat{x}_i = \sum_{j=1}^{n} \left[ (A^{\mathsf{T}} A)^{-1} \right]_{ij} (A^{\mathsf{T}} b)_j .
\]

\subsection{A worked example}

\begin{align}
  A &= \begin{pmatrix} 1 & 0 \\ 1 & 1 \\ 1 & 2 \end{pmatrix}, &
  b &= \begin{pmatrix} 6 \\ 0 \\ 0 \end{pmatrix}, \label{eq:data} \\
  A^{\mathsf{T}} A &= \begin{bmatrix} 3 & 3 \\ 3 & 5 \end{bmatrix}, &
  \hat{x} &= \begin{pmatrix} 5 \\ -3 \end{pmatrix}. \nonumber
\end{align}
The data in \eqref{eq:data} give a residual of $\sqrt{6} \approx 2.449$. Other things that render:
\[
  \int_{-\infty}^{\infty} e^{-x^2} \, dx = \sqrt{\pi}, \qquad
  \lim_{n \to \infty} \left( 1 + \frac{1}{n} \right)^{n} = e, \qquad
  |x| = \begin{cases} x & \text{if } x \ge 0 \\ -x & \text{otherwise} \end{cases}
\]

\section{Lists and tables}

\begin{enumerate}
  \item Form $A^{\mathsf{T}} A$ and $A^{\mathsf{T}} b$.
  \item Solve the system:
  \begin{itemize}
    \item by Cholesky factorisation, or
    \item by QR, which is more stable.
  \end{itemize}
  \item Check the residual.
\end{enumerate}

\begin{description}
  \item[Residual] the vector $r = b - A\hat{x}$.
  \item[Rank] the number of independent columns.
\end{description}

\begin{center}
\begin{tabular}{|l|c|r|}
  \hline
  Method & Stable & Cost \\
  \hline
  Normal equations & no & $mn^2$ \\
  QR & yes & $2mn^2$ \\
  \hline
\end{tabular}
\end{center}

\begin{quote}
More at \url{https://en.wikipedia.org/wiki/Least_squares}, or see
\href{https://www.latex-project.org/}{the \LaTeX{} project}.
\end{quote}

\begin{verbatim}
x = np.linalg.lstsq(A, b)[0]
\end{verbatim}

\begin{tikzpicture}
  \draw (0,0) -- (1,1);
\end{tikzpicture}

\end{document}
`;

const SNIPPETS: readonly (readonly [label: string, before: string, after: string])[] = [
  ['Section', '\\section{', '}\n'],
  ['Subsection', '\\subsection{', '}\n'],
  ['Bold', '\\textbf{', '}'],
  ['Italic', '\\textit{', '}'],
  ['Emphasis', '\\emph{', '}'],
  ['Monospace', '\\texttt{', '}'],
  ['Bulleted list', '\\begin{itemize}\n  \\item ', '\n  \\item \n\\end{itemize}\n'],
  ['Numbered list', '\\begin{enumerate}\n  \\item ', '\n  \\item \n\\end{enumerate}\n'],
  ['Description list', '\\begin{description}\n  \\item[Term] ', '\n\\end{description}\n'],
  ['Table', '\\begin{tabular}{|l|c|r|}\n  \\hline\n  ', 'Left & Centre & Right \\\\\n  \\hline\n  a & b & c \\\\\n  \\hline\n\\end{tabular}\n'],
  ['Quotation', '\\begin{quote}\n', '\n\\end{quote}\n'],
  ['Verbatim', '\\begin{verbatim}\n', '\n\\end{verbatim}\n'],
  ['Link', '\\href{https://example.com}{', 'link text}'],
  ['Footnote', '\\footnote{', '}'],
  ['Label and reference', '\\label{sec:name} ', 'See Section~\\ref{sec:name}.'],
  ['Inline maths', '$', '$'],
  ['Numbered equation', '\\begin{equation}\\label{eq:name}\n  ', '\n\\end{equation}\n'],
  ['Aligned equations', '\\begin{align}\n  a &= b + c \\\\\n  ', 'd &= e\n\\end{align}\n'],
  ['Fraction', '\\frac{', '}{}'],
  ['Square root', '\\sqrt{', '}'],
  ['Sum', '\\sum_{i=1}^{n} ', ''],
  ['Integral', '\\int_{a}^{b} ', ' \\, dx'],
  ['Matrix', '\\begin{pmatrix} ', 'a & b \\\\ c & d \\end{pmatrix}'],
  ['Cases', '\\begin{cases} ', 'a & \\text{if } x > 0 \\\\ b & \\text{otherwise} \\end{cases}'],
  ['New command', '\\newcommand{\\name}[1]{', '#1}\n'],
];

const SUBSET = [
  'Structure: \\documentclass, \\title, \\author, \\date, \\maketitle, abstract, \\section, \\subsection, \\subsubsection (numbered; starred forms are not), \\paragraph, paragraphs, \\\\, \\newpage, \\vspace and \\hspace with simple lengths.',
  'Text: \\textbf, \\textit, \\emph, \\texttt, \\underline, \\textsc, \\textsuperscript, the declarations \\bfseries, \\itshape, \\ttfamily inside a group, \\verb, accents such as \\\'e \\"o \\c{c} \\v{s}, the escapes \\% \\& \\$ \\# \\_ \\{ \\}, dashes (-- and ---), quotes (`` and \'\'), ~ and \\ldots.',
  'Blocks: itemize, enumerate and description (nested, with \\item[label]), quote, center, flushleft, flushright, verbatim, tabular with l, c, r and p columns, |, \\hline and \\multicolumn.',
  'Links and notes: \\href, \\url (http, https and mailto only), \\footnote, \\label with \\ref and \\eqref for sections and equations.',
  'Macros: \\newcommand, \\renewcommand and \\providecommand, with arguments and one optional argument.',
  'Maths ($...$, \\(...\\), \\[...\\], $$...$$, equation, align, gather and their starred forms): \\frac, \\sqrt, \\binom, ^ and _, Greek letters, common operators, relations and arrows, \\sum, \\int, \\prod and \\lim with limits, \\left and \\right, \\big sizes, matrix, pmatrix, bmatrix, vmatrix, cases, array, aligned, \\text, \\mathbb, \\mathcal, \\mathbf, \\mathrm, \\mathsf, \\mathfrak, accents such as \\hat, \\bar, \\vec, \\overline, \\underbrace, and the spacing commands.',
  'Not supported, and reported instead of typeset: packages other than the AMS maths ones, TikZ and other drawings, figures, floats and \\includegraphics, bibliographies and \\cite, \\tableofcontents, font sizes, colours, counters, \\def, new environments, and page layout of any kind.',
];

export const latexEditor: WebApp = {
  ...latexEditorMeta,
  mount(root) {
    const scope = new Scope();
    const editor = h('textarea', { className: 'lx-source', value: readSetting(KEYS.latex) ?? SAMPLE, spellcheck: false, autocapitalize: 'off', autocomplete: 'off', wrap: 'off', id: uid() });
    const gutter = h('div', { className: 'lx-gutter', attrs: { 'aria-hidden': 'true' } });
    const page = h('article', { className: 'lx-page', tabIndex: 0, attrs: { 'aria-label': 'Preview' } });
    const problems = h('ol', { className: 'lx-problems' });
    const status = statusLine();
    let doc: LatexDoc = { blocks: [], footnotes: [], problems: [] };

    const lineStart = (line: number): number => {
      let at = 0;
      for (let n = 1; n < line; n++) {
        const next = editor.value.indexOf('\n', at);
        if (next === -1) break;
        at = next + 1;
      }
      return at;
    };
    const goToLine = (line: number) => {
      const start = lineStart(line);
      const stop = editor.value.indexOf('\n', start);
      editor.focus();
      editor.setSelectionRange(start, stop === -1 ? editor.value.length : stop);
      const lineHeight = parseFloat(getComputedStyle(editor).lineHeight) || 20;
      editor.scrollTop = Math.max(0, (line - 1) * lineHeight - editor.clientHeight / 2);
    };

    let gutterKey = '';
    const drawGutter = () => {
      const count = editor.value.split('\n').length;
      const marked = new Map<number, string>();
      for (const problem of doc.problems) if (marked.get(problem.line) !== 'error') marked.set(problem.line, problem.kind);
      const key = `${count}|${[...marked].join(';')}`;
      if (key === gutterKey) return;
      gutterKey = key;
      gutter.replaceChildren(...Array.from({ length: count }, (_, index) => h('span', { textContent: String(index + 1), className: marked.get(index + 1) ?? '' })));
      gutter.scrollTop = editor.scrollTop;
    };

    const update = () => {
      writeSetting(KEYS.latex, editor.value === SAMPLE ? null : editor.value);
      const started = performance.now();
      try {
        doc = parseLatex(editor.value);
        page.replaceChildren(...renderDocument(doc));
      } catch (error) {
        // The parser is meant never to throw; if it does, say so instead of leaving a stale preview.
        doc = { blocks: [], footnotes: [], problems: [] };
        page.replaceChildren(h('p', { className: 'lx-summary', textContent: `The preview could not be built: ${error instanceof Error ? error.message : String(error)}` }));
        setStatus(status, 'The preview failed on this source.', 'error');
        return;
      }
      problems.replaceChildren(...doc.problems.map((problem) => {
        const jump = button(`Line ${problem.line}`, () => goToLine(problem.line));
        jump.setAttribute('aria-label', `Go to line ${problem.line}`);
        return h('li', { className: problem.kind }, jump, h('span', { textContent: problem.message }));
      }));
      if (doc.problems.length === 0) problems.append(h('li', { className: 'none', textContent: 'No problems found.' }));
      const errors = doc.problems.filter((problem) => problem.kind === 'error').length;
      const outside = doc.problems.length - errors;
      setStatus(status, `Preview updated in ${Math.max(1, Math.round(performance.now() - started))} ms. ${errors} problem${errors === 1 ? '' : 's'}, ${outside} unsupported item${outside === 1 ? '' : 's'}.`, errors > 0 ? 'error' : 'ok');
      drawGutter();
    };

    let pending = 0;
    scope.add(() => clearTimeout(pending));
    editor.addEventListener('input', () => {
      drawGutter();
      clearTimeout(pending);
      pending = window.setTimeout(update, 200);
    });
    editor.addEventListener('scroll', () => { gutter.scrollTop = editor.scrollTop; });

    const snippets = select([['', 'Insert a snippet…'], ...SNIPPETS.map(([label], index) => [String(index), label] as const)]);
    snippets.setAttribute('aria-label', 'Insert a snippet at the cursor');
    snippets.classList.add('lx-snippets');
    snippets.addEventListener('change', () => {
      const snippet = SNIPPETS[Number(snippets.value)];
      if (!snippet || snippets.value === '') return;
      snippets.value = '';
      const [, before, after] = snippet;
      const { selectionStart: from, selectionEnd: to } = editor;
      const chosen = editor.value.slice(from, to);
      editor.focus();
      editor.setRangeText(before + chosen + after, from, to, 'end');
      // Leave the cursor where the text goes: after the opening part and anything that was selected.
      const caret = from + before.length + chosen.length;
      editor.setSelectionRange(caret, caret);
      update();
    });

    // Typed work is anything other than the sample or an empty box; ask before replacing it.
    const mayReplace = (what: string) => editor.value.trim() === '' || editor.value === SAMPLE || confirm(`${what} This replaces the document you have typed.`);

    const open = filePicker('Open a .tex file', '.tex,.ltx,.txt,text/plain,text/x-tex,application/x-tex', async (file) => {
      if (file.size > 2_000_000) { setStatus(status, 'That file is over 2 MB, which is more than this editor is meant for.', 'error'); return; }
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (scope.done) return;
      let text: string;
      try {
        if (bytes.includes(0)) throw new Error('NUL byte');
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        setStatus(status, `${file.name} does not look like a text .tex file, so it was not opened. The current document is unchanged.`, 'error');
        return;
      }
      if (!mayReplace(`Open ${file.name}?`)) return;
      editor.value = text;
      editor.scrollTop = 0;
      update();
    }, root);

    // Printing shows only the preview: a copy is placed at the top of the page for as long as the print dialog is open.
    let printCopy: HTMLElement | null = null;
    const endPrint = () => {
      printCopy?.remove();
      printCopy = null;
      document.documentElement.classList.remove('lx-printing');
    };
    scope.on(window, 'beforeprint', () => {
      endPrint();
      printCopy = h('div', { className: 'lx-print-root' }, page.cloneNode(true));
      document.body.append(printCopy);
      document.documentElement.classList.add('lx-printing');
    });
    scope.on(window, 'afterprint', endPrint);
    scope.add(endPrint);

    root.append(
      h('p', { className: 'lx-disclaimer', attrs: { role: 'note' } },
        h('strong', { textContent: 'This is a preview of a LaTeX subset, not a TeX engine. ' }),
        'Nothing here runs TeX, so line breaks, spacing, fonts, numbering details and page layout will differ from what pdfLaTeX produces. Commands outside the subset are marked in the preview and listed under Problems; they are never typeset as if they were understood.'),
      h('details', { className: 'lx-subset' }, h('summary', { textContent: 'What the preview understands' }), h('ul', {}, ...SUBSET.map((line) => h('li', { textContent: line })))),
      row(snippets,
        button('Download .tex', () => saveBlob(new Blob([editor.value], { type: 'application/x-tex' }), `document-${fileStamp()}.tex`)),
        button('Print or save as PDF', () => { update(); window.print(); }),
        button('Load the sample', () => { if (!mayReplace('Load the sample?')) return; editor.value = SAMPLE; editor.scrollTop = 0; update(); }),
        button('Clear', () => { if (!mayReplace('Clear the editor?')) return; editor.value = ''; update(); editor.focus(); })),
      h('div', { className: 'lx-cols' },
        h('div', {}, h('label', { className: 'lx-caption', htmlFor: editor.id, textContent: 'LaTeX source' }), h('div', { className: 'lx-editor' }, gutter, editor)),
        h('div', {}, h('p', { className: 'lx-caption', textContent: 'Preview' }), page)),
      status,
      h('h3', { textContent: 'Problems' }),
      problems,
      open,
      note('Print or save as PDF opens the browser\'s own print dialog with only the preview on the page. That is the browser laying out HTML, not TeX typesetting: page breaks, margins and hyphenation are the browser\'s. For a real PDF, download the .tex file and run it through a TeX distribution. What you type is kept in this browser until you clear it, and never leaves this page.'),
    );
    update();
    return scope.dispose;
  },
};
