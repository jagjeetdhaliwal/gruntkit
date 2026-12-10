import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { inlineText, mathToString, parseLatex, parseMath, type Block, type Inline } from '../web/src/apps/latex-parse.ts';

const math = (source: string) => mathToString(parseMath(source).node);
const doc = (source: string) => parseLatex(source, { today: 'TODAY' });
const paraText = (block: Block | undefined) => {
  assert.equal(block?.t, 'para');
  return inlineText((block as Extract<Block, { t: 'para' }>).c);
};
const messages = (source: string) => doc(source).problems.map((problem) => `${problem.line} ${problem.kind}: ${problem.message}`);

test('parity file lists both editors', () => {
  const parity = JSON.parse(readFileSync(new URL('../parity/apps-editors.json', import.meta.url), 'utf8')) as { ref: string; status: string }[];
  assert.deepEqual(parity.map((entry) => `${entry.ref}:${entry.status}`), ['photo-editor:done', 'latex-editor:done']);
});

test('maths: fractions, roots, scripts and primes', () => {
  assert.equal(math('\\frac{a}{b}'), '<mfrac><mi>a</mi><mi>b</mi></mfrac>');
  assert.equal(math('\\frac12'), '<mfrac><mn>1</mn><mn>2</mn></mfrac>');
  assert.equal(math('\\sqrt{x}'), '<msqrt><mi>x</mi></msqrt>');
  assert.equal(math('\\sqrt[3]{x}'), '<mroot><mi>x</mi><mn>3</mn></mroot>');
  assert.equal(math('x^2_i'), '<msubsup><mi>x</mi><mi>i</mi><mn>2</mn></msubsup>');
  assert.equal(math('x_{ij}^{n+1}'), '<msubsup><mi>x</mi><mrow><mi>i</mi><mi>j</mi></mrow><mrow><mi>n</mi><mo>+</mo><mn>1</mn></mrow></msubsup>');
  assert.equal(math("f'"), '<msup><mi>f</mi><mo>′</mo></msup>');
  assert.equal(math('3.14'), '<mn>3.14</mn>');
  assert.equal(math('a-b'), '<mrow><mi>a</mi><mo>−</mo><mi>b</mi></mrow>');
});

test('maths: Greek, symbols, fonts and accents', () => {
  assert.equal(math('\\alpha\\Omega'), '<mrow><mi>α</mi><mi mathvariant="normal">Ω</mi></mrow>');
  assert.equal(math('a \\leq b \\to \\infty'), '<mrow><mi>a</mi><mo>≤</mo><mi>b</mi><mo>→</mo><mi mathvariant="normal">∞</mi></mrow>');
  assert.equal(math('\\mathbb{R}'), '<mi mathvariant="normal">ℝ</mi>');
  assert.equal(math('\\mathbb{1}'), '<mn>𝟙</mn>');
  assert.equal(math('\\mathcal{L}'), '<mi mathvariant="normal">ℒ</mi>');
  assert.equal(math('\\mathcal{A}'), '<mi mathvariant="normal">𝒜</mi>');
  assert.equal(math('\\mathbf{v}'), '<mi mathvariant="normal">𝐯</mi>');
  assert.equal(math('\\mathrm{d}x'), '<mrow><mi mathvariant="normal">d</mi><mi>x</mi></mrow>');
  assert.equal(math('\\mathrm{Hom}'), '<mi mathvariant="normal">Hom</mi>');
  assert.equal(math('\\vec{v}'), '<mover accent="true"><mi>v</mi><mo stretchy="false">→</mo></mover>');
  assert.equal(math('\\widehat{xy}'), '<mover accent="true"><mrow><mi>x</mi><mi>y</mi></mrow><mo stretchy="true">ˆ</mo></mover>');
});

test('maths: large operators take limits, functions are upright', () => {
  assert.equal(math('\\sum_{i=1}^{n} i'),
    '<mrow><munderover><mo movablelimits="true">∑</mo><mrow><mi>i</mi><mo>=</mo><mn>1</mn></mrow><mi>n</mi></munderover><mi>i</mi></mrow>');
  assert.equal(math('\\int_0^1'), '<msubsup><mo>∫</mo><mn>0</mn><mn>1</mn></msubsup>');
  assert.equal(math('\\lim_{n \\to \\infty}'),
    '<mrow><munder><mo lspace="0" rspace="0" movablelimits="true">lim</mo><mrow><mi>n</mi><mo>→</mo><mi mathvariant="normal">∞</mi></mrow></munder><mo>\u2061</mo></mrow>');
  assert.equal(math('\\sin x'), '<mrow><mi>sin</mi><mo>⁡</mo><mspace width="0.1667em"></mspace><mi>x</mi></mrow>');
  assert.equal(math('\\sum\\limits_a'), '<munder><mo movablelimits="false">∑</mo><mi>a</mi></munder>');
});

test('maths: \\left and \\right, matrices, cases, \\text and spacing', () => {
  assert.equal(math('\\left( x \\right]'),
    '<mrow><mo fence="true" stretchy="true">(</mo><mi>x</mi><mo fence="true" stretchy="true">]</mo></mrow>');
  assert.equal(math('\\left. x \\right|'), '<mrow><mi>x</mi><mo fence="true" stretchy="true">|</mo></mrow>');
  assert.equal(math('\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}'),
    '<mrow><mo fence="true" stretchy="true">(</mo><mtable class="lx-matrix"><mtr><mtd><mn>1</mn></mtd><mtd><mn>2</mn></mtd></mtr><mtr><mtd><mn>3</mn></mtd><mtd><mn>4</mn></mtd></mtr></mtable><mo fence="true" stretchy="true">)</mo></mrow>');
  const cases = math('\\begin{cases} 1 & x > 0 \\\\ 0 & \\text{otherwise} \\end{cases}');
  assert.match(cases, /^<mrow><mo fence="true" stretchy="true">\{<\/mo><mtable class="lx-cases">/);
  assert.match(cases, /<mtext>otherwise<\/mtext>/);
  assert.equal(math('a\\,b\\quad c'), '<mrow><mi>a</mi><mspace width="0.1667em"></mspace><mi>b</mi><mspace width="1em"></mspace><mi>c</mi></mrow>');
  assert.equal(math('\\text{if $x$}'), '<mrow><mtext>if\u00a0</mtext><mi>x</mi></mrow>');
  assert.equal(math('\\overline{z}'), '<mover accent="true"><mi>z</mi><mo stretchy="true">‾</mo></mover>');
  assert.equal(math('\\binom{n}{k}'),
    '<mrow><mo fence="true" stretchy="true">(</mo><mfrac linethickness="0"><mi>n</mi><mi>k</mi></mfrac><mo fence="true" stretchy="true">)</mo></mrow>');
});

test('maths: markup characters are escaped in the MathML string', () => {
  assert.equal(math('a < b'), '<mrow><mi>a</mi><mo>&lt;</mo><mi>b</mi></mrow>');
  assert.equal(math('\\text{<b>&</b>}'), '<mtext>&lt;b&gt;&amp;&lt;/b&gt;</mtext>');
});

test('maths: unknown commands and broken input are reported, not dropped', () => {
  const unknown = parseMath('\\frobnicate{x}');
  assert.match(mathToString(unknown.node), /<mtext class="lx-bad">\\frobnicate<\/mtext>/);
  assert.deepEqual(unknown.problems.map((p) => p.kind), ['unsupported']);
  assert.match(parseMath('\\left( x').problems[0]!.message, /\\left has no matching \\right/);
  assert.match(parseMath('{x').problems[0]!.message, /never closed/);
  assert.match(parseMath('x^').problems[0]!.message, /no argument/);
});

test('structure: title block, numbered and starred sections, paragraphs', () => {
  const { blocks, problems } = doc(String.raw`\documentclass[11pt]{article}
\title{On \emph{Things}}
\author{A \and B}
\begin{document}
\maketitle
\section{One}
First paragraph
continues here.

Second paragraph.
\subsection{Two}
\subsubsection{Three}
\section*{Unnumbered}
\section{Four}
\subsection{Five}
\end{document}
ignored after the end`);
  assert.deepEqual(problems, []);
  assert.equal(blocks[0]!.t, 'title');
  const title = blocks[0] as Extract<Block, { t: 'title' }>;
  assert.equal(inlineText(title.title), 'On Things');
  assert.equal(inlineText(title.date), 'TODAY');
  const headings = blocks.filter((b): b is Extract<Block, { t: 'heading' }> => b.t === 'heading').map((b) => `${b.level}:${b.number ?? '-'}:${inlineText(b.c)}`);
  assert.deepEqual(headings, ['1:1:One', '2:1.1:Two', '3:1.1.1:Three', '1:-:Unnumbered', '1:2:Four', '2:2.1:Five']);
  assert.equal(paraText(blocks[2]), 'First paragraph continues here.');
  assert.equal(paraText(blocks[3]), 'Second paragraph.');
});

test('text: styles, escapes, accents, ligatures, dashes and quotes', () => {
  const [para] = doc(String.raw`\textbf{b} \textit{i} \emph{e} \texttt{t} \underline{u}: 50\% \$ \# \& \_ \{\} na\"ive caf\'e \c{c} Erd\H{o}s \v{s} --- -- - `+"``q'' `s' ~x \\\\ y").blocks;
  assert.equal(para!.t, 'para');
  const inlines = (para as Extract<Block, { t: 'para' }>).c;
  const styles = inlines.filter((n): n is Extract<Inline, { t: 'style' }> => n.t === 'style').map((n) => n.s);
  assert.deepEqual(styles, ['b', 'i', 'em', 'tt', 'u']);
  assert.equal(inlineText(inlines), 'b i e t u: 50% $ # & _ {} naïve café ç Erdős š — – - “q” ‘s’ \u00a0x \n y');
  assert.ok(inlines.some((n) => n.t === 'br'));
});

test('text: ligatures stay as letters for the font to join', () => {
  assert.equal(paraText(doc('office affluent').blocks[0]), 'office affluent');
});

test('lists nest, description items keep their labels', () => {
  const { blocks, problems } = doc(String.raw`\begin{itemize}
  \item one
  \begin{enumerate}
    \item inner
  \end{enumerate}
  \item two
\end{itemize}
\begin{description}
  \item[Term] meaning
\end{description}`);
  assert.deepEqual(problems, []);
  const list = blocks[0] as Extract<Block, { t: 'list' }>;
  assert.equal(list.kind, 'itemize');
  assert.equal(list.items.length, 2);
  assert.equal(list.items[0]!.c[1]!.t, 'list');
  const description = blocks[1] as Extract<Block, { t: 'list' }>;
  assert.equal(inlineText(description.items[0]!.label!), 'Term');
  assert.equal(paraText(description.items[0]!.c[0]), 'meaning');
});

test('quote, center and verbatim', () => {
  const { blocks } = doc('\\begin{quote}Said.\\end{quote}\n\\begin{center}Mid\\end{center}\n\\begin{verbatim}\n  \\textbf{raw} $x$ %\n\\end{verbatim}');
  assert.deepEqual(blocks.map((b) => (b.t === 'box' ? b.kind : b.t)), ['quote', 'center', 'verbatim']);
  assert.equal((blocks[2] as Extract<Block, { t: 'verbatim' }>).v, '  \\textbf{raw} $x$ %');
});

test('tabular: columns, rules, cells and multicolumn', () => {
  const { blocks, problems } = doc(String.raw`\begin{tabular}{|l|c|r|}
\hline
A & B & C \\
\hline
\multicolumn{2}{c}{wide} & $x$ \\
\hline
\end{tabular}`);
  assert.deepEqual(problems, []);
  const table = blocks[0] as Extract<Block, { t: 'table' }>;
  assert.deepEqual(table.cols.map((c) => c.align), ['l', 'c', 'r']);
  assert.equal(table.rows.length, 2);
  assert.deepEqual(table.rows.map((row) => row.rule), [true, true]);
  assert.equal(table.ruleBelow, true);
  assert.deepEqual(table.rows[0]!.cells.map((cell) => inlineText(cell.c)), ['A', 'B', 'C']);
  assert.equal(table.rows[1]!.cells[0]!.span, 2);
  assert.equal(table.rows[1]!.cells[1]!.c[0]!.t, 'math');
});

test('links: \\href and \\url, and only safe schemes become links', () => {
  const inlines = (doc('\\href{https://example.com/a_b}{site} \\url{https://x.org/%20} \\href{javascript:alert(1)}{bad}').blocks[0] as Extract<Block, { t: 'para' }>).c;
  const links = inlines.filter((n): n is Extract<Inline, { t: 'link' }> => n.t === 'link');
  assert.deepEqual(links.map((l) => l.href), ['https://example.com/a_b', 'https://x.org/%20']);
  assert.ok(messages('\\href{javascript:alert(1)}{bad}').some((m) => /http/.test(m)));
});

test('footnotes are numbered and collected', () => {
  const result = doc('A\\footnote{first} B\\footnote{second}');
  assert.deepEqual(result.footnotes.map(inlineText), ['first', 'second']);
  assert.equal(paraText(result.blocks[0]), 'A[1] B[2]');
});

test('labels and references for sections and equations', () => {
  const result = doc(String.raw`\section{A}\label{s:a}
\section{B}\label{s:b}
\begin{equation}\label{e:one} x = 1 \end{equation}
\begin{align}
a &= b \label{e:two} \\
c &= d \nonumber \\
e &= f \tag{*}
\end{align}
\begin{equation*} y \end{equation*}
See \ref{s:a}, \ref{s:b}, \eqref{e:one}, \ref{e:two} and \ref{missing}.`);
  assert.equal(paraText(result.blocks.at(-1)), 'See 1, 2, (1), 2 and ??.');
  assert.deepEqual(result.problems.map((p) => p.message), ['Reference to "missing", which no \\label defines']);
  const display = result.blocks.filter((b): b is Extract<Block, { t: 'math' }> => b.t === 'math');
  assert.equal(display[0]!.number, '1');
  assert.equal(display[2]!.number, null);
  const rows = mathToString(display[1]!.m);
  assert.match(rows, /<mtext>\(2\)<\/mtext>/);
  assert.match(rows, /<mtext>\(\*\)<\/mtext>/);
  assert.doesNotMatch(rows, /\(3\)/);
});

test('inline and display maths delimiters', () => {
  const { blocks } = doc('a $x$ b \\(y\\) c\n\\[ z \\]\n$$ w $$');
  const para = (blocks[0] as Extract<Block, { t: 'para' }>).c;
  assert.equal(para.filter((n) => n.t === 'math').length, 2);
  assert.deepEqual(blocks.slice(1).map((b) => b.t), ['math', 'math']);
});

test('\\newcommand with and without arguments, and with an optional argument', () => {
  const result = doc(String.raw`\newcommand{\R}{\mathbb{R}}
\newcommand{\pair}[2]{(#1, #2)}
\newcommand{\greet}[1][World]{Hello #1}
$\R^n$ \pair{a}{b} \greet{} \greet[you]`);
  assert.deepEqual(result.problems, []);
  const para = (result.blocks[0] as Extract<Block, { t: 'para' }>).c;
  assert.equal(mathToString((para[0] as Extract<Inline, { t: 'math' }>).m), '<msup><mi mathvariant="normal">ℝ</mi><mi>n</mi></msup>');
  assert.equal(inlineText(para), ' (a, b) Hello World Hello you');
});

test('a macro that calls itself is stopped and reported', () => {
  assert.ok(messages('\\newcommand{\\loop}{\\loop}\\loop').some((m) => /without end/.test(m)));
});

test('comments are dropped, \\% is kept', () => {
  assert.equal(paraText(doc('kept % dropped\nnext 5\\%').blocks[0]), 'kept next 5%');
});

test('anything outside the subset becomes a notice with its line', () => {
  const source = String.raw`\usepackage{tikz}
Text \includegraphics[width=2cm]{cat.png} more.
\begin{tikzpicture}
\draw (0,0);
\end{tikzpicture}
$\frobnicate x$`;
  const result = doc(source);
  const unsupported = result.problems.filter((p) => p.kind === 'unsupported').map((p) => `${p.line}: ${p.message}`);
  assert.deepEqual(unsupported, [
    '1: The package tikz is not supported by this preview',
    '2: \\includegraphics is not supported by this preview',
    '3: The tikzpicture environment is not supported by this preview',
    '6: \\frobnicate (in maths) is not supported by this preview',
  ]);
  const notice = (result.blocks[0] as Extract<Block, { t: 'para' }>).c.find((n) => n.t === 'notice');
  assert.deepEqual(notice, { t: 'notice', v: '\\includegraphics[width=2cm]{cat.png}', line: 2 });
  const env = result.blocks.find((b) => b.t === 'unsupported') as Extract<Block, { t: 'unsupported' }>;
  assert.equal(env.name, 'tikzpicture');
  assert.match(env.source, /\\draw/);
});

test('problems: unbalanced braces, unknown or mismatched environments, stray \\end', () => {
  assert.ok(messages('a {b').some((m) => /^1 error: This \{ is never closed/.test(m)));
  assert.ok(messages('a }b').some((m) => /^1 error: This \} has no matching \{/.test(m)));
  assert.ok(messages('x\n\\begin{itemize}\\item a').some((m) => /^2 error: \\begin\{itemize\} has no matching \\end\{itemize\}/.test(m)));
  assert.ok(messages('\\begin{quote}a\\end{center}').some((m) => /does not match \\begin\{quote\}/.test(m)));
  assert.ok(messages('a\n\\end{quote}').some((m) => /^2 error: \\end\{quote\} has no matching/.test(m)));
  assert.ok(messages('\\begin{mystery}x\\end{mystery}').some((m) => /unsupported: The mystery environment/.test(m)));
});

test('the parser never throws on hostile or truncated input', () => {
  const pieces = ['\\', '{', '}', '$', '$$', '\\[', '\\]', '\\begin{', '\\end{', 'align}', '&', '\\\\', '^', '_', '\\frac', '\\left', '\\right', '%', '\n\n', '#1', '\\newcommand{\\a}{\\a}', '\\item', '\\begin{tabular}{', 'x'];
  let seed = 7;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  for (let round = 0; round < 400; round++) {
    let source = '';
    for (let i = 0; i < 25; i++) source += pieces[Math.floor(next() * pieces.length)];
    assert.doesNotThrow(() => doc(source), source);
  }
});
