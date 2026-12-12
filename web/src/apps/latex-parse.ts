// A LaTeX subset parser with no DOM in it: source text goes in, a plain tree
// (blocks, inlines and MathML-shaped nodes) and a list of problems come out.
// It is not TeX. There is no expansion engine, no boxes and no page builder;
// commands outside the subset become notices instead of being guessed at.

/** A MathML element as plain data: `text` for token elements, `children` otherwise. */
export interface MNode { tag: string; attrs?: Record<string, string>; children?: MNode[]; text?: string }

export type Style = 'b' | 'i' | 'em' | 'tt' | 'u' | 'sc' | 'sf' | 'rm' | 'sup' | 'sub';
export type Align = 'l' | 'c' | 'r';

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'style'; s: Style; c: Inline[] }
  | { t: 'math'; m: MNode }
  | { t: 'link'; href: string; c: Inline[] }
  | { t: 'footnote'; n: number }
  | { t: 'ref'; label: string; v: string }
  | { t: 'br' }
  | { t: 'space'; width: string }
  /** Source that was not understood, shown as it was written. */
  | { t: 'notice'; v: string; line: number };

export interface Cell { c: Inline[]; span: number; align: Align | null }
export interface ListItem { label: Inline[] | null; c: Block[] }
export interface Column { align: Align; left: boolean; right: boolean }

export type Block =
  | { t: 'title'; title: Inline[]; author: Inline[]; date: Inline[] }
  | { t: 'heading'; level: 1 | 2 | 3; number: string | null; c: Inline[] }
  | { t: 'para'; c: Inline[] }
  | { t: 'list'; kind: 'itemize' | 'enumerate' | 'description'; items: ListItem[] }
  | { t: 'box'; kind: 'quote' | 'center' | 'left' | 'right' | 'abstract'; c: Block[] }
  | { t: 'verbatim'; v: string }
  | { t: 'table'; cols: Column[]; rows: { cells: Cell[]; rule: boolean }[]; ruleBelow: boolean }
  | { t: 'math'; m: MNode; number: string | null }
  | { t: 'skip'; size: string }
  | { t: 'pagebreak' }
  | { t: 'unsupported'; name: string; line: number; source: string };

export interface Problem { line: number; message: string; kind: 'error' | 'unsupported' }
export interface LatexDoc { blocks: Block[]; footnotes: Inline[][]; problems: Problem[] }

// ------------------------------------------------------------------- tables

/** A lookup table with no inherited keys, so a command named after an Object method finds nothing. */
const dict = <T>(entries: Record<string, T>): Record<string, T> => Object.assign(Object.create(null) as Record<string, T>, entries);
const pairs = (text: string): Record<string, string> => dict(Object.fromEntries(text.trim().split(/\s+/).map((pair) => {
  const cut = pair.indexOf(':', 1);
  return [pair.slice(0, cut), pair.slice(cut + 1)];
})));

const TEXT_SYMBOLS: Record<string, string> = dict({
  ...pairs('%:% &:& $:$ #:# _:_ {:{ }:} textbackslash:\\ textasciitilde:~ textasciicircum:^ ldots:… dots:… textellipsis:… LaTeX:LaTeX TeX:TeX S:§ P:¶ copyright:© dag:† ddag:‡ pounds:£ textbar:| textless:< textgreater:> ss:ß ae:æ AE:Æ oe:œ OE:Œ o:ø O:Ø aa:å AA:Å l:ł L:Ł i:ı j:ȷ textendash:– textemdash:— textregistered:® texttrademark:™ textdegree:° texteuro:€ slash:/ textquoteleft:‘ textquoteright:’ textquotedblleft:“ textquotedblright:” lq:‘ rq:’ guillemotleft:« guillemotright:» textbullet:• textperiodcentered:· textdollar:$ textunderscore:_'),
  ' ': ' ', ',': ' ', thinspace: ' ', enspace: ' ', quad: ' ', qquad: '  ', '/': '', '-': '­', '@': '', noindent: '', and: '   ',
});
const TEXT_ACCENTS: Record<string, string> = dict({
  "'": '́', '`': '̀', '^': '̂', '"': '̈', '~': '̃', '=': '̄', '.': '̇',
  u: '̆', v: '̌', H: '̋', c: '̧', k: '̨', r: '̊', d: '̣', b: '̱',
});
const TEXT_STYLES: Record<string, Style> = dict({ textbf: 'b', textit: 'i', textsl: 'i', emph: 'em', texttt: 'tt', underline: 'u', textsc: 'sc', textsf: 'sf', textrm: 'rm', textsuperscript: 'sup', textsubscript: 'sub' });
const DECLARATIONS: Record<string, Style> = dict({ bfseries: 'b', itshape: 'i', slshape: 'i', ttfamily: 'tt', scshape: 'sc', sffamily: 'sf', rmfamily: 'rm', em: 'em' });
/** Packages whose commands in this subset work without them, so loading them needs no notice. */
const QUIET_PACKAGES = new Set(['amsmath', 'amssymb', 'amsfonts', 'inputenc', 'fontenc', 'hyperref', 'url', 'lmodern', 'textcomp', 'latexsym']);
const BOXES = dict<'quote' | 'center' | 'left' | 'right' | 'abstract'>({ quote: 'quote', quotation: 'quote', center: 'center', flushleft: 'left', flushright: 'right', abstract: 'abstract' });
const SKIPS: Record<string, string> = dict({ smallskip: '0.25em', medskip: '0.5em', bigskip: '1em' });
const UNITS: Record<string, string> = dict({ pt: 'pt', bp: 'pt', em: 'em', ex: 'ex', cm: 'cm', mm: 'mm', in: 'in', pc: 'pc' });

const GREEK = pairs('alpha:α beta:β gamma:γ delta:δ epsilon:ϵ varepsilon:ε zeta:ζ eta:η theta:θ vartheta:ϑ iota:ι kappa:κ lambda:λ mu:μ nu:ν xi:ξ pi:π varpi:ϖ rho:ρ varrho:ϱ sigma:σ varsigma:ς tau:τ upsilon:υ phi:ϕ varphi:φ chi:χ psi:ψ omega:ω');
/** Identifiers set upright: capital Greek and letter-like symbols. */
const UPRIGHT = pairs('Gamma:Γ Delta:Δ Theta:Θ Lambda:Λ Xi:Ξ Pi:Π Sigma:Σ Upsilon:Υ Phi:Φ Psi:Ψ Omega:Ω infty:∞ emptyset:∅ varnothing:∅ partial:∂ nabla:∇ hbar:ℏ ell:ℓ Re:ℜ Im:ℑ aleph:ℵ wp:℘ imath:ı jmath:ȷ top:⊤ bot:⊥ angle:∠ triangle:△ square:□ Box:□ diamond:⋄ prime:′ degree:°');
const OPERATORS = pairs('times:× cdot:⋅ div:÷ pm:± mp:∓ leq:≤ le:≤ geq:≥ ge:≥ neq:≠ ne:≠ approx:≈ equiv:≡ sim:∼ simeq:≃ cong:≅ propto:∝ ll:≪ gg:≫ in:∈ notin:∉ ni:∋ subset:⊂ supset:⊃ subseteq:⊆ supseteq:⊇ cup:∪ cap:∩ setminus:∖ forall:∀ exists:∃ nexists:∄ neg:¬ lnot:¬ land:∧ wedge:∧ lor:∨ vee:∨ to:→ rightarrow:→ leftarrow:← gets:← leftrightarrow:↔ Rightarrow:⇒ Leftarrow:⇐ Leftrightarrow:⇔ implies:⟹ impliedby:⟸ iff:⟺ mapsto:↦ longrightarrow:⟶ longleftarrow:⟵ uparrow:↑ downarrow:↓ nearrow:↗ searrow:↘ hookrightarrow:↪ ldots:… dots:… cdots:⋯ vdots:⋮ ddots:⋱ circ:∘ bullet:∙ star:⋆ ast:∗ oplus:⊕ ominus:⊖ otimes:⊗ odot:⊙ perp:⊥ parallel:∥ mid:∣ nmid:∤ vdash:⊢ dashv:⊣ models:⊨ therefore:∴ because:∵ colon:: dagger:† ddagger:‡ langle:⟨ rangle:⟩ lfloor:⌊ rfloor:⌋ lceil:⌈ rceil:⌉ lbrace:{ rbrace:} vert:| Vert:‖ lvert:| rvert:| lVert:‖ rVert:‖ backslash:\\ sqcup:⊔ sqcap:⊓ uplus:⊎ amalg:⨿ triangleleft:◁ triangleright:▷ prec:≺ succ:≻ preceq:⪯ succeq:⪰ asymp:≍ doteq:≐ lesssim:≲ gtrsim:≳ subsetneq:⊊ supsetneq:⊋ nsubseteq:⊈ sqsubseteq:⊑ sqsupseteq:⊒ smile:⌣ frown:⌢ bowtie:⋈ ltimes:⋉ rtimes:⋊ wr:≀ cdotp:⋅ lt:< gt:>');
const DELIMITERS: Record<string, string> = dict({ ...pairs('langle:⟨ rangle:⟩ lfloor:⌊ rfloor:⌋ lceil:⌈ rceil:⌉ lbrace:{ rbrace:} vert:| Vert:‖ lvert:| rvert:| lVert:‖ rVert:‖ backslash:\\ uparrow:↑ downarrow:↓ lbrack:[ rbrack:] {:{ }:}'), '|': '‖' });
/** Large operators; true when sub- and superscripts go under and over in display style. */
const BIG: Record<string, [string, boolean]> = dict({
  sum: ['∑', true], prod: ['∏', true], coprod: ['∐', true], bigcup: ['⋃', true], bigcap: ['⋂', true], bigoplus: ['⨁', true], bigotimes: ['⨂', true],
  bigvee: ['⋁', true], bigwedge: ['⋀', true], bigsqcup: ['⨆', true], int: ['∫', false], iint: ['∬', false], iiint: ['∭', false], oint: ['∮', false],
});
const FUNCTIONS = new Set('sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh coth log ln lg exp det dim ker deg arg hom'.split(' '));
const LIMIT_FUNCTIONS: Record<string, string> = dict({ lim: 'lim', limsup: 'lim sup', liminf: 'lim inf', max: 'max', min: 'min', sup: 'sup', inf: 'inf', gcd: 'gcd', Pr: 'Pr', argmax: 'arg max', argmin: 'arg min' });
const MATH_SPACES: Record<string, string> = dict({ ',': '0.1667em', ':': '0.2222em', '>': '0.2222em', ';': '0.2778em', '!': '-0.1667em', ' ': '0.25em', quad: '1em', qquad: '2em', enspace: '0.5em', thinspace: '0.1667em', medspace: '0.2222em', thickspace: '0.2778em', negthinspace: '-0.1667em' });
type Font = 'bb' | 'cal' | 'frak' | 'bf' | 'bi' | 'sf' | 'tt' | 'rm' | 'it';
const FONTS: Record<string, Font> = dict({ mathbb: 'bb', mathcal: 'cal', mathscr: 'cal', mathfrak: 'frak', mathbf: 'bf', boldsymbol: 'bi', bm: 'bi', mathsf: 'sf', mathtt: 'tt', mathrm: 'rm', mathit: 'it', mathnormal: 'it' });
/** Accent commands: the accent character and whether it stretches over its base. */
const MATH_ACCENTS: Record<string, [string, boolean]> = dict({
  hat: ['ˆ', false], widehat: ['ˆ', true], tilde: ['˜', false], widetilde: ['˜', true], bar: ['¯', false], vec: ['→', false], dot: ['˙', false], ddot: ['¨', false],
  check: ['ˇ', false], breve: ['˘', false], acute: ['´', false], grave: ['`', false], mathring: ['˚', false], overrightarrow: ['→', true], overleftarrow: ['←', true], overbrace: ['⏞', true],
});
const BIG_SIZES: Record<string, string> = dict({ big: '1.2em', Big: '1.8em', bigg: '2.4em', Bigg: '3em' });
/** Matrix-like environments inside maths: fences, column alignment pattern, and whether cells use display style. */
const MATH_ENVS: Record<string, { open?: string; close?: string; cols?: string; display?: boolean; small?: boolean }> = dict({
  matrix: {}, pmatrix: { open: '(', close: ')' }, bmatrix: { open: '[', close: ']' }, Bmatrix: { open: '{', close: '}' }, vmatrix: { open: '|', close: '|' }, Vmatrix: { open: '‖', close: '‖' },
  smallmatrix: { small: true }, cases: { open: '{', cols: 'l' }, array: {}, aligned: { cols: 'rl', display: true }, split: { cols: 'rl', display: true }, gathered: { display: true },
});

/** Letters and digits of the Unicode mathematical alphabets: [capital A, small a, digit 0] code points and the holes filled from elsewhere. */
const ALPHABETS: Record<Exclude<Font, 'rm' | 'it'>, { upper: number; lower: number; digit: number; holes: Record<string, string> }> = {
  bb: { upper: 0x1d538, lower: 0x1d552, digit: 0x1d7d8, holes: { C: 'ℂ', H: 'ℍ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' } },
  cal: { upper: 0x1d49c, lower: 0x1d4b6, digit: 0, holes: { B: 'ℬ', E: 'ℰ', F: 'ℱ', H: 'ℋ', I: 'ℐ', L: 'ℒ', M: 'ℳ', R: 'ℛ', e: 'ℯ', g: 'ℊ', o: 'ℴ' } },
  frak: { upper: 0x1d504, lower: 0x1d51e, digit: 0, holes: { C: 'ℭ', H: 'ℌ', I: 'ℑ', R: 'ℜ', Z: 'ℨ' } },
  bf: { upper: 0x1d400, lower: 0x1d41a, digit: 0x1d7ce, holes: {} },
  bi: { upper: 0x1d468, lower: 0x1d482, digit: 0x1d7ce, holes: {} },
  sf: { upper: 0x1d5a0, lower: 0x1d5ba, digit: 0x1d7e2, holes: {} },
  tt: { upper: 0x1d670, lower: 0x1d68a, digit: 0x1d7f6, holes: {} },
};

function inAlphabet(char: string, font: Font | null): string {
  if (!font || font === 'rm' || font === 'it') return char;
  const set = ALPHABETS[font];
  if (set.holes[char]) return set.holes[char];
  const code = char.charCodeAt(0);
  if (code >= 65 && code <= 90) return String.fromCodePoint(set.upper + code - 65);
  if (code >= 97 && code <= 122) return String.fromCodePoint(set.lower + code - 97);
  if (code >= 48 && code <= 57 && set.digit) return String.fromCodePoint(set.digit + code - 48);
  return char;
}

// ------------------------------------------------------------------ reading

interface Macro { args: number; optional: string | null; body: string }
type Range = [start: number, end: number];

class Context {
  macros = new Map<string, Macro>();
  labels = new Map<string, string>();
  problems: Problem[] = [];
  footnotes: Inline[][] = [];
  refs: { node: Extract<Inline, { t: 'ref' }>; line: number; paren: boolean }[] = [];
  counters = { section: 0, subsection: 0, subsubsection: 0, equation: 0 };
  /** What a \label in text refers to: the number of the last numbered heading. */
  current = '';
  title: Inline[] | null = null;
  author: Inline[] | null = null;
  date: Inline[] | null = null;
  today: string;
  envs: string[] = [];
  depth = 0;
  expansions = 0;
  /** Labels seen inside the equation being read, and what \tag or \nonumber asked for. */
  mathLabels: { name: string; line: number }[] | null = null;
  mathTag: string | null = null;
  mathNoNumber = false;
  private seen = new Set<string>();

  constructor(today: string) { this.today = today; }

  problem(line: number, message: string, kind: Problem['kind'] = 'error'): void {
    const key = `${line}\n${message}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.problems.push({ line, message, kind });
  }
  unsupported(line: number, what: string): void {
    this.problem(line, `${what} is not supported by this preview`, 'unsupported');
  }
  label(name: string, value: string, line: number): void {
    if (this.labels.has(name)) this.problem(line, `Label "${name}" is defined more than once`);
    this.labels.set(name, value);
  }
}

const isLetter = (char: string): boolean => (char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z');

/** A cursor over part of a string that knows which source line it is on. */
class Reader {
  src: string;
  pos: number;
  end: number;
  /** Offsets where each line starts, or one fixed line number for text that came from a macro. */
  lines: number[] | number;

  constructor(src: string, start: number, end: number, lines: number[] | number) {
    this.src = src;
    this.pos = start;
    this.end = end;
    this.lines = lines;
  }
  get eof(): boolean { return this.pos >= this.end; }
  get ch(): string { return this.pos < this.end ? this.src[this.pos]! : ''; }
  line(at = this.pos): number {
    if (typeof this.lines === 'number') return this.lines;
    let low = 0;
    let high = this.lines.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (this.lines[mid]! <= at) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  }
  sub(start: number, end: number): Reader { return new Reader(this.src, start, Math.min(end, this.end), this.lines); }
  raw(range: Range): string { return this.src.slice(range[0], range[1]); }
  at(text: string): boolean { return this.pos + text.length <= this.end && this.src.startsWith(text, this.pos); }
  atCommand(name: string): boolean {
    return this.at(`\\${name}`) && !isLetter(this.src[this.pos + name.length + 1] ?? '') ;
  }
  /** Skip white space and comments. */
  skipWs(): void {
    while (this.pos < this.end) {
      const char = this.src[this.pos]!;
      if (char === ' ' || char === '\t' || char === '\n' || char === '\r') this.pos++;
      else if (char === '%') this.skipComment();
      else break;
    }
  }
  skipComment(): void {
    const stop = this.src.indexOf('\n', this.pos);
    this.pos = stop === -1 || stop >= this.end ? this.end : stop + 1;
  }
  /** At a backslash: read the command name (letters, or one other character) and move past it. */
  command(): string {
    let at = this.pos + 1;
    if (at >= this.end) { this.pos = this.end; return ''; }
    if (!isLetter(this.src[at]!)) { this.pos = at + 1; return this.src[at]!; }
    while (at < this.end && isLetter(this.src[at]!)) at++;
    const name = this.src.slice(this.pos + 1, at);
    this.pos = at;
    return name;
  }
  /** Index of the } that closes the { at `open`, or -1. */
  matchBrace(open: number): number {
    let depth = 0;
    for (let i = open + 1; i < this.end; i++) {
      const char = this.src[i]!;
      if (char === '\\') i++;
      else if (char === '%') { const stop = this.src.indexOf('\n', i); if (stop === -1) return -1; i = stop; }
      else if (char === '{') depth++;
      else if (char === '}') { if (depth === 0) return i; depth--; }
    }
    return -1;
  }
  /** The next argument: the inside of a { } group, or a single command or character. Null at the end or at an unclosed brace. */
  group(): Range | null {
    this.skipWs();
    if (this.eof) return null;
    const start = this.pos;
    if (this.ch === '{') {
      const close = this.matchBrace(start);
      if (close === -1) return null;
      this.pos = close + 1;
      return [start + 1, close];
    }
    if (this.ch === '}') return null;
    if (this.ch === '\\') this.command();
    else this.pos++;
    return [start, this.pos];
  }
  /** A { } argument taken literally, where % is not a comment (URLs). */
  rawGroup(): string | null {
    this.skipWs();
    if (this.ch !== '{') return null;
    let depth = 0;
    for (let i = this.pos; i < this.end; i++) {
      const char = this.src[i]!;
      if (char === '\\') i++;
      else if (char === '{') depth++;
      else if (char === '}' && --depth === 0) {
        const text = this.src.slice(this.pos + 1, i);
        this.pos = i + 1;
        return text;
      }
    }
    return null;
  }
  /** An optional [ ] argument, if one comes next. */
  optional(): Range | null {
    const save = this.pos;
    while (this.pos < this.end && (this.ch === ' ' || this.ch === '\t')) this.pos++;
    if (this.src[this.pos] === '\n') { this.pos++; while (this.pos < this.end && (this.src[this.pos] === ' ' || this.src[this.pos] === '\t')) this.pos++; }
    if (this.ch !== '[') { this.pos = save; return null; }
    let depth = 0;
    for (let i = this.pos + 1; i < this.end; i++) {
      const char = this.src[i]!;
      if (char === '\\') i++;
      else if (char === '{') depth++;
      else if (char === '}') depth--;
      else if (char === ']' && depth <= 0) { const range: Range = [this.pos + 1, i]; this.pos = i + 1; return range; }
    }
    this.pos = save;
    return null;
  }
}

function lineStarts(source: string): number[] {
  const starts = [0];
  for (let i = source.indexOf('\n'); i !== -1; i = source.indexOf('\n', i + 1)) starts.push(i + 1);
  return starts;
}

/** Where the \end{name} that closes an already opened \begin{name} is. */
function findEnd(ctx: Context, r: Reader, name: string, line: number, nested = true): { start: number; after: number } {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`\\\\(begin|end)\\s*\\{${escaped}\\}`, 'g');
  pattern.lastIndex = r.pos;
  let depth = 1;
  for (let match = pattern.exec(r.src); match && match.index < r.end; match = pattern.exec(r.src)) {
    if (match[1] === 'begin') { if (nested) depth++; }
    else if (--depth === 0) return { start: match.index, after: Math.min(r.end, match.index + match[0].length) };
  }
  ctx.problem(line, `\\begin{${name}} has no matching \\end{${name}}`);
  return { start: r.end, after: r.end };
}

/** Split an alignment into rows (at \\) and cells (at &), ignoring both inside braces and nested environments. */
function splitTable(r: Reader): Reader[][] {
  const rows: Reader[][] = [[]];
  let cell = r.pos;
  let depth = 0;
  let env = 0;
  let i = r.pos;
  while (i < r.end) {
    const char = r.src[i]!;
    if (char === '%') { const stop = r.src.indexOf('\n', i); i = stop === -1 ? r.end : stop + 1; continue; }
    if (char === '\\') {
      if (r.src[i + 1] === '\\' && depth === 0 && env === 0) {
        rows.at(-1)!.push(r.sub(cell, i));
        rows.push([]);
        i += 2;
        if (r.src[i] === '*') i++;
        const spacing = /^\s*\[\s*-?[\d.]+\s*[a-z]{2}\s*\]/.exec(r.src.slice(i, Math.min(r.end, i + 40)));
        if (spacing) i += spacing[0].length;
        cell = i;
        continue;
      }
      if (r.src.startsWith('\\begin', i)) env++;
      else if (r.src.startsWith('\\end', i)) env--;
      i += 2;
      continue;
    }
    if (char === '{') depth++;
    else if (char === '}') depth--;
    else if (char === '&' && depth === 0 && env === 0) { rows.at(-1)!.push(r.sub(cell, i)); cell = i + 1; }
    i++;
  }
  rows.at(-1)!.push(r.sub(cell, r.end));
  const last = rows.at(-1)!;
  if (rows.length > 1 && last.length === 1 && r.src.slice(last[0]!.pos, last[0]!.end).replace(/%.*$/gm, '').trim() === '') rows.pop();
  return rows;
}

function expand(ctx: Context, macro: Macro, r: Reader, name: string, line: number): Reader | null {
  if (ctx.depth >= 40 || ++ctx.expansions > 20000) {
    ctx.problem(line, `\\${name} expands without end (is it defined in terms of itself?)`);
    return null;
  }
  const args: string[] = [];
  let count = macro.args;
  if (macro.optional !== null) {
    const given = r.optional();
    args.push(given ? r.raw(given) : macro.optional);
    count--;
  }
  for (let i = 0; i < count; i++) {
    const given = r.group();
    if (!given) ctx.problem(line, `\\${name} needs ${macro.args} argument${macro.args === 1 ? '' : 's'}`);
    args.push(given ? r.raw(given) : '');
  }
  const text = macro.body.replace(/#([1-9])/g, (_, digit: string) => args[Number(digit) - 1] ?? '');
  return new Reader(text, 0, text.length, line);
}

// -------------------------------------------------------------------- maths

const mo = (text: string, attrs?: Record<string, string>): MNode => (attrs ? { tag: 'mo', attrs, text } : { tag: 'mo', text });
const mspace = (width: string): MNode => ({ tag: 'mspace', attrs: { width } });
const emptyRow = (): MNode => ({ tag: 'mrow', children: [] });
const one = (nodes: MNode[]): MNode => (nodes.length === 1 ? nodes[0]! : { tag: 'mrow', children: nodes });
const fence = (text: string, stretchy: boolean): MNode => mo(text, { fence: 'true', stretchy: String(stretchy) });
const THIN = '0.1667em';
const PLAIN_OPERATORS: Record<string, string> = dict({ '-': '−', '*': '∗', "'": '′' });
type Kind = 'limits' | 'scripts' | 'function' | 'limit-function';

class MathParser {
  ctx: Context;
  font: Font | null = null;
  private kinds = new WeakMap<MNode, Kind>();
  private untilRight = false;

  constructor(ctx: Context) { this.ctx = ctx; }

  /** Everything up to the end of the reader (or up to a \right that closes the current \left). */
  row(r: Reader, untilRight = false): MNode[] {
    const outer = this.untilRight;
    this.untilRight = untilRight;
    const out: MNode[] = [];
    for (;;) {
      r.skipWs();
      if (r.eof || (untilRight && r.atCommand('right'))) break;
      const node = this.item(r);
      if (!node) continue;
      const kind = this.kinds.get(node);
      if (kind !== 'function' && kind !== 'limit-function') { out.push(node); continue; }
      // A named function is set off from its neighbours by thin spaces, as TeX does for operator atoms.
      const before = out.at(-1);
      if (before && before.tag !== 'mo' && before.tag !== 'mspace') out.push(mspace(THIN));
      out.push(node, mo('⁡'));
      r.skipWs();
      if (!r.eof && !'([)]}^_|,.;:'.includes(r.ch) && !r.atCommand('left') && !r.atCommand('right') && !r.at('\\{')) out.push(mspace(THIN));
    }
    this.untilRight = outer;
    return out;
  }

  /** One atom with any primes, subscripts and superscripts attached. */
  private item(r: Reader): MNode | null {
    r.skipWs();
    const scriptFirst = r.ch === '^' || r.ch === '_' || r.ch === "'";
    const base = scriptFirst ? emptyRow() : this.atom(r, false);
    if (!base) return null;
    let kind = this.kinds.get(base);
    let sub: MNode | undefined;
    let sup: MNode | undefined;
    let primes = '';
    let fixed = false;
    for (;;) {
      r.skipWs();
      const line = r.line();
      if (r.ch === "'") { primes += '′'; r.pos++; }
      else if (r.ch === '^') {
        r.pos++;
        const script = this.arg(r);
        if (sup) this.ctx.problem(line, 'Two superscripts on the same base; group one of them with { }');
        sup = script;
      } else if (r.ch === '_') {
        r.pos++;
        const script = this.arg(r);
        if (sub) this.ctx.problem(line, 'Two subscripts on the same base; group one of them with { }');
        sub = script;
      } else if (r.atCommand('limits')) { r.command(); kind = 'limits'; fixed = true; }
      else if (r.atCommand('nolimits')) { r.command(); kind = 'scripts'; }
      else break;
    }
    if (primes) sup = sup ? { tag: 'mrow', children: [mo(primes), sup] } : mo(primes);
    if (!sub && !sup) return base;
    const stacked = kind === 'limits' || kind === 'limit-function';
    // movablelimits lets the browser put the limits beside the operator in inline maths, as TeX does.
    if (stacked && base.tag === 'mo') base.attrs = { ...base.attrs, movablelimits: String(!fixed) };
    const node: MNode = sub && sup
      ? { tag: stacked ? 'munderover' : 'msubsup', children: [base, sub, sup] }
      : sub ? { tag: stacked ? 'munder' : 'msub', children: [base, sub] } : { tag: stacked ? 'mover' : 'msup', children: [base, sup!] };
    if (kind === 'function' || kind === 'limit-function') this.kinds.set(node, 'function');
    return node;
  }

  /** A script or command argument: a { } group, or the single token that follows. */
  private arg(r: Reader): MNode {
    r.skipWs();
    if (r.eof || r.ch === '}') {
      this.ctx.problem(r.line(), 'Something is missing here: a command or a ^ or _ has no argument');
      return emptyRow();
    }
    if (r.ch === '{') {
      const line = r.line();
      const range = r.group();
      if (!range) { this.ctx.problem(line, 'This { is never closed'); r.pos = r.end; return emptyRow(); }
      return one(this.row(r.sub(range[0], range[1])));
    }
    return this.atom(r, true) ?? emptyRow();
  }

  private letter(text: string): MNode {
    if (this.font === 'rm') return { tag: 'mi', attrs: { mathvariant: 'normal' }, text };
    if (this.font && this.font !== 'it') return { tag: 'mi', attrs: { mathvariant: 'normal' }, text: inAlphabet(text, this.font) };
    return { tag: 'mi', text };
  }

  private atom(r: Reader, single: boolean): MNode | null {
    const char = r.ch;
    const line = r.line();
    if (char === '\\') return this.command(r);
    if (char === '{') {
      const range = r.group();
      if (!range) { this.ctx.problem(line, 'This { is never closed'); r.pos = r.end; return null; }
      return { tag: 'mrow', children: this.row(r.sub(range[0], range[1])) };
    }
    r.pos++;
    if (char === '}') { this.ctx.problem(line, 'This } has no matching {'); return null; }
    if ((char >= '0' && char <= '9') || (char === '.' && /\d/.test(r.ch) && !single)) {
      let text = char;
      if (!single) {
        while (/\d/.test(r.ch)) text += r.src[r.pos++];
        if (r.ch === '.' && /\d/.test(r.src[r.pos + 1] ?? '') && r.pos + 1 < r.end && !text.includes('.')) {
          text += r.src[r.pos++];
          while (/\d/.test(r.ch)) text += r.src[r.pos++];
        }
      }
      return { tag: 'mn', text: [...text].map((digit) => inAlphabet(digit, this.font)).join('') };
    }
    if (isLetter(char)) {
      let text = char;
      // Upright text such as \mathrm{Hom} is one identifier, not a product of letters.
      if (this.font === 'rm' && !single) while (isLetter(r.ch)) text += r.src[r.pos++];
      return this.letter(text);
    }
    if (char === '&') { this.ctx.problem(line, '& only separates columns inside a matrix or alignment; write \\& for the character'); return null; }
    if (char === '$') { this.ctx.problem(line, '$ inside maths; write \\$ for the character'); return null; }
    if (char === '#') { this.ctx.problem(line, '# outside a macro definition; write \\# for the character'); return null; }
    if (char === '~') return mspace('0.25em');
    if (char === '|') return mo('|', { fence: 'true', stretchy: 'false', lspace: '0', rspace: '0' });
    if ('()[]'.includes(char)) return fence(char, false);
    if (char === '/') return mo('/', { stretchy: 'false' });
    return mo(PLAIN_OPERATORS[char] ?? char);
  }

  private delimiter(r: Reader): string {
    r.skipWs();
    const line = r.line();
    if (r.eof) { this.ctx.problem(line, 'A delimiter is missing after \\left, \\right or \\big'); return ''; }
    if (r.ch !== '\\') {
      const char = r.src[r.pos++]!;
      return char === '.' ? '' : char === '<' ? '⟨' : char === '>' ? '⟩' : char;
    }
    const name = r.command();
    const found = DELIMITERS[name];
    if (found === undefined) this.ctx.problem(line, `\\${name} is not a delimiter this preview knows`);
    return found ?? '';
  }

  /** The contents of \text{...}: literal words, with $...$ inside read as maths. */
  private text(r: Reader, name: string): MNode {
    const range = r.group();
    if (!range) return emptyRow();
    const raw = r.raw(range);
    const attrs = name === 'textbf' ? { class: 'lx-b' } : name === 'textit' ? { class: 'lx-i' } : name === 'texttt' ? { class: 'lx-tt' } : undefined;
    const out: MNode[] = [];
    let from = range[0];
    const words = (to: number) => {
      const value = r.src.slice(from, to).replace(/\\([%&$#_{} ])/g, '$1').replace(/\\,/g, ' ').replace(/[{}]/g, '').replace(/~/g, ' ').replace(/\s+/g, ' ').replace(/ /g, ' ');
      if (value) out.push(attrs ? { tag: 'mtext', attrs, text: value } : { tag: 'mtext', text: value });
    };
    for (let i = raw.indexOf('$'); i !== -1; i = raw.indexOf('$', i + 1)) {
      if (raw[i - 1] === '\\') continue;
      const close = raw.indexOf('$', i + 1);
      if (close === -1) break;
      words(range[0] + i);
      const font = this.font;
      this.font = null;
      out.push(one(this.row(r.sub(range[0] + i + 1, range[0] + close))));
      this.font = font;
      from = range[0] + close + 1;
      i = close;
    }
    words(range[1]);
    return one(out);
  }

  private table(rows: Reader[][], cols: string, attrs: Record<string, string>): MNode {
    return {
      tag: 'mtable', attrs,
      children: rows.map((cells) => ({
        tag: 'mtr',
        children: cells.map((cell, index) => {
          const align = cols ? (cols[index % cols.length] ?? 'c') : 'c';
          const node: MNode = { tag: 'mtd', children: this.row(cell) };
          if (align !== 'c') node.attrs = { class: `lx-${align}`, columnalign: align === 'l' ? 'left' : 'right' };
          return node;
        }),
      })),
    };
  }

  private environment(r: Reader, line: number): MNode | null {
    const range = r.group();
    const name = range ? r.raw(range).trim() : '';
    const spec = MATH_ENVS[name.replace(/\*$/, '')];
    if (!spec) {
      const { after } = findEnd(this.ctx, r, name, line);
      r.pos = after;
      this.ctx.unsupported(line, `The ${name || '(unnamed)'} environment inside maths`);
      return { tag: 'mtext', attrs: { class: 'lx-bad' }, text: `\\begin{${name}}…` };
    }
    let cols = spec.cols ?? '';
    if (name === 'array') {
      const given = r.group();
      cols = (given ? r.raw(given) : '').replace(/[^lcr]/g, '') || 'c';
    }
    const { start, after } = findEnd(this.ctx, r, name, line);
    const rows = splitTable(r.sub(r.pos, start));
    r.pos = after;
    const attrs: Record<string, string> = { class: `lx-${name === 'array' || name.endsWith('matrix') ? 'matrix' : name}` };
    if (spec.display) attrs.displaystyle = 'true';
    let table = this.table(rows, cols, attrs);
    if (spec.small) table = { tag: 'mstyle', attrs: { scriptlevel: '1' }, children: [table] };
    if (!spec.open && !spec.close) return table;
    return { tag: 'mrow', children: [...(spec.open ? [fence(spec.open, true)] : []), table, ...(spec.close ? [fence(spec.close, true)] : [])] };
  }

  private command(r: Reader): MNode | null {
    const line = r.line();
    const name = r.command();
    const ctx = this.ctx;
    const macro = ctx.macros.get(name);
    if (macro) {
      const body = expand(ctx, macro, r, name, line);
      if (!body) return null;
      ctx.depth++;
      const nodes = this.row(body);
      ctx.depth--;
      return nodes.length === 0 ? null : one(nodes);
    }
    if (GREEK[name]) return { tag: 'mi', text: GREEK[name] };
    if (UPRIGHT[name]) return { tag: 'mi', attrs: { mathvariant: 'normal' }, text: UPRIGHT[name] };
    if (OPERATORS[name]) return 'lr'.includes(name[0]!) && DELIMITERS[name] ? fence(OPERATORS[name], false) : mo(OPERATORS[name]);
    if (BIG[name]) {
      const node = mo(BIG[name][0]);
      this.kinds.set(node, BIG[name][1] ? 'limits' : 'scripts');
      return node;
    }
    if (FUNCTIONS.has(name)) {
      const node: MNode = { tag: 'mi', text: name };
      this.kinds.set(node, 'function');
      return node;
    }
    if (LIMIT_FUNCTIONS[name]) {
      const node = mo(LIMIT_FUNCTIONS[name].replace(' ', ' '), { lspace: '0', rspace: '0', movablelimits: 'true' });
      this.kinds.set(node, 'limit-function');
      return node;
    }
    if (MATH_SPACES[name]) return mspace(MATH_SPACES[name]);
    if (FONTS[name]) {
      const outer = this.font;
      this.font = FONTS[name];
      const node = this.arg(r);
      this.font = outer;
      return node;
    }
    if (MATH_ACCENTS[name]) {
      const [accent, stretchy] = MATH_ACCENTS[name];
      return { tag: 'mover', attrs: { accent: 'true' }, children: [this.arg(r), mo(accent, { stretchy: String(stretchy) })] };
    }
    const size = BIG_SIZES[name.replace(/[lrm]$/, '')];
    if (size && /^[Bb]igg?[lrm]?$/.test(name)) {
      const text = this.delimiter(r);
      return text ? mo(text, { fence: 'true', stretchy: 'true', symmetric: 'true', minsize: size, maxsize: size }) : null;
    }
    switch (name) {
      case 'frac': case 'dfrac': case 'tfrac': {
        const node: MNode = { tag: 'mfrac', children: [this.arg(r), this.arg(r)] };
        return name === 'frac' ? node : { tag: 'mstyle', attrs: { displaystyle: String(name === 'dfrac') }, children: [node] };
      }
      case 'binom': case 'dbinom': case 'tbinom':
        return { tag: 'mrow', children: [fence('(', true), { tag: 'mfrac', attrs: { linethickness: '0' }, children: [this.arg(r), this.arg(r)] }, fence(')', true)] };
      case 'sqrt': {
        const index = r.optional();
        const degree = index ? one(this.row(r.sub(index[0], index[1]))) : null;
        const body = this.arg(r);
        return degree ? { tag: 'mroot', children: [body, degree] } : { tag: 'msqrt', children: [body] };
      }
      case 'left': {
        const open = this.delimiter(r);
        const inner = this.row(r, true);
        let close = '';
        if (r.atCommand('right')) { r.command(); close = this.delimiter(r); }
        else ctx.problem(line, '\\left has no matching \\right');
        return { tag: 'mrow', children: [...(open ? [fence(open, true)] : []), ...inner, ...(close ? [fence(close, true)] : [])] };
      }
      case 'right':
        ctx.problem(line, '\\right has no matching \\left');
        this.delimiter(r);
        return null;
      case 'middle': {
        const text = this.delimiter(r);
        return text ? fence(text, true) : null;
      }
      case 'text': case 'textrm': case 'textnormal': case 'mbox': case 'textbf': case 'textit': case 'texttt': case 'textsf':
        return this.text(r, name);
      case 'overline': return { tag: 'mover', attrs: { accent: 'true' }, children: [this.arg(r), mo('‾', { stretchy: 'true' })] };
      case 'underline': return { tag: 'munder', attrs: { accentunder: 'true' }, children: [this.arg(r), mo('_', { stretchy: 'true' })] };
      case 'boxed':
        return { tag: 'mrow', attrs: { class: `lx-${name}` }, children: [this.arg(r)] };
      case 'underbrace':
        return { tag: 'munder', children: [this.arg(r), mo('⏟', { stretchy: 'true' })] };
      case 'overset': case 'stackrel': case 'underset': {
        const mark = this.arg(r);
        return { tag: name === 'underset' ? 'munder' : 'mover', children: [this.arg(r), mark] };
      }
      case 'operatorname': {
        const starred = r.ch === '*';
        if (starred) r.pos++;
        const range = r.group();
        const text = (range ? r.raw(range) : '').replace(/\\[,;: ]/g, ' ').replace(/[{}\s]/g, '');
        const node: MNode = starred ? mo(text, { lspace: '0', rspace: '0', movablelimits: 'true' }) : { tag: 'mi', attrs: { mathvariant: 'normal' }, text };
        this.kinds.set(node, starred ? 'limit-function' : 'function');
        return node;
      }
      case 'begin': return this.environment(r, line);
      case 'end': {
        const range = r.group();
        ctx.problem(line, `\\end{${range ? r.raw(range) : ''}} has no matching \\begin`);
        return null;
      }
      case 'substack': {
        const range = r.group();
        return range ? this.table(splitTable(r.sub(range[0], range[1])), '', { class: 'lx-substack' }) : null;
      }
      case 'displaystyle': case 'textstyle': case 'scriptstyle': case 'scriptscriptstyle': {
        const level = name === 'scriptstyle' ? '1' : name === 'scriptscriptstyle' ? '2' : '0';
        return { tag: 'mstyle', attrs: { displaystyle: String(name === 'displaystyle'), scriptlevel: level }, children: this.row(r, this.untilRight) };
      }
      case 'not': {
        const next = this.arg(r);
        if (next.text !== undefined) next.text += '̸';
        return next;
      }
      case 'label': {
        const range = r.group();
        const label = range ? r.raw(range).trim() : '';
        if (ctx.mathLabels) ctx.mathLabels.push({ name: label, line });
        else ctx.problem(line, `\\label{${label}} is in maths that has no number; use equation or align`);
        return null;
      }
      case 'tag': {
        if (r.ch === '*') r.pos++;
        const range = r.group();
        ctx.mathTag = range ? r.raw(range).trim() : '';
        return null;
      }
      case 'nonumber': case 'notag': ctx.mathNoNumber = true; return null;
      case 'bmod': return mo('mod', { lspace: '0.2222em', rspace: '0.2222em' });
      case 'mod': return { tag: 'mrow', children: [mspace('1em'), { tag: 'mi', text: 'mod' }, mspace(THIN)] };
      case 'pmod': return { tag: 'mrow', children: [mspace('1em'), fence('(', false), { tag: 'mi', text: 'mod' }, mspace(THIN), this.arg(r), fence(')', false)] };
      case 'phantom': return { tag: 'mphantom', children: [this.arg(r)] };
      case '{': case '}': return fence(name, false);
      case '|': return fence('‖', false);
      case '%': case '$': case '#': case '&': case '_': return { tag: 'mtext', text: name };
      case '\\':
        ctx.problem(line, 'A line break (\\\\) in maths only works inside align, gather, cases and the matrix environments');
        return null;
      case '': return null;
      default:
        ctx.unsupported(line, `\\${name} (in maths)`);
        return { tag: 'mtext', attrs: { class: 'lx-bad' }, text: `\\${name}` };
    }
  }
}

// --------------------------------------------------------------------- text

const blank = (inlines: Inline[]): boolean => inlines.every((node) => (node.t === 'text' ? node.v.trim() === '' : node.t === 'style' ? blank(node.c) : false));

function trim(inlines: Inline[]): Inline[] {
  const out = inlines.filter((node) => !(node.t === 'style' && node.c.length === 0));
  const first = out[0];
  if (first?.t === 'text') first.v = first.v.replace(/^ +/, '');
  const last = out.at(-1);
  if (last?.t === 'text') last.v = last.v.replace(/ +$/, '');
  return out.filter((node) => !(node.t === 'text' && node.v === ''));
}

function length(text: string): string | null {
  const match = /^\s*(-?\d*\.?\d+)\s*([a-z]{2})\s*$/.exec(text);
  const unit = match ? UNITS[match[2]!] : undefined;
  return match && unit ? `${Number(match[1])}${unit}` : null;
}

interface Mode { top?: boolean; list?: boolean; table?: boolean }

class TextParser {
  ctx: Context;
  math: MathParser;

  constructor(ctx: Context) {
    this.ctx = ctx;
    this.math = new MathParser(ctx);
  }

  /** Read a whole range as running text; anything that is not a paragraph is flagged. */
  inline(r: Reader): Inline[] {
    const out: Inline[] = [];
    while (!r.eof) {
      this.flatten(this.flow(r, {}), out, r.line());
      if (!r.eof) this.strayEnd(r);
    }
    return trim(out);
  }

  private flatten(blocks: Block[], out: Inline[], line: number): void {
    for (const block of blocks) {
      if (block.t === 'para') {
        if (out.length > 0) out.push({ t: 'text', v: ' ' });
        for (const inline of block.c) out.push(inline);
      } else if (block.t === 'math') out.push({ t: 'math', m: block.m });
      else if (block.t === 'unsupported') out.push({ t: 'notice', v: block.source, line: block.line });
      else {
        this.ctx.problem(line, `A ${block.t === 'box' ? block.kind : block.t} block cannot go inside running text here, so it is not shown`);
        out.push({ t: 'notice', v: `[${block.t === 'box' ? block.kind : block.t}]`, line });
      }
    }
  }

  private inlineArg(r: Reader, what: string, line: number): Inline[] {
    const range = r.group();
    if (!range) {
      this.ctx.problem(line, `${what} has no argument, or its { is never closed`);
      return [];
    }
    return this.inline(r.sub(range[0], range[1]));
  }

  private strayEnd(r: Reader): void {
    const line = r.line();
    r.command();
    const range = r.group();
    const name = range ? r.raw(range).trim() : '';
    this.ctx.problem(line, `\\end{${name}} has no matching \\begin{${name}}`);
  }

  /** After the body of an environment: take its \end, or report what is there instead. */
  private close(r: Reader, env: string, line: number): void {
    this.ctx.envs.pop();
    if (r.eof || !r.atCommand('end')) {
      this.ctx.problem(line, `\\begin{${env}} has no matching \\end{${env}}`);
      return;
    }
    const save = r.pos;
    const endLine = r.line();
    r.command();
    const range = r.group();
    const name = range ? r.raw(range).trim() : '';
    if (name === env) return;
    if (this.ctx.envs.includes(name) || name === 'document') {
      // It closes something further out, so this environment was left open.
      this.ctx.problem(line, `\\begin{${env}} has no matching \\end{${env}}`);
      r.pos = save;
    } else this.ctx.problem(endLine, `\\end{${name}} does not match \\begin{${env}} on line ${line}`);
  }

  private mathInline(r: Reader, start: number, end: number): MNode {
    return one(this.math.row(r.sub(start, end)));
  }

  /** A numbered or unnumbered display: equation, align, gather and their starred forms. */
  private mathEnv(env: string, body: Reader): Block {
    const ctx = this.ctx;
    const base = env.replace(/\*$/, '');
    const numbered = !env.endsWith('*') && base !== 'displaymath';
    const line = (cell: Reader | Reader[]): { nodes: MNode[][]; number: string | null } => {
      ctx.mathLabels = [];
      ctx.mathTag = null;
      ctx.mathNoNumber = false;
      const nodes = (Array.isArray(cell) ? cell : [cell]).map((part) => this.math.row(part));
      let number: string | null = null;
      if (ctx.mathTag !== null) number = ctx.mathTag;
      else if (numbered && !ctx.mathNoNumber) number = String(++ctx.counters.equation);
      for (const label of ctx.mathLabels) {
        if (number === null) ctx.problem(label.line, `\\label{${label.name}} is on an equation that has no number`);
        ctx.label(label.name, number ?? '??', label.line);
      }
      ctx.mathLabels = null;
      return { nodes, number };
    };
    if (base === 'equation' || base === 'displaymath') {
      const { nodes, number } = line(body);
      return { t: 'math', m: one(nodes[0]!), number };
    }
    const aligned = base !== 'gather';
    const rows = splitTable(body).map((cells) => {
      const { nodes, number } = line(cells);
      const children: MNode[] = nodes.map((cell, index) => {
        if (!aligned) return { tag: 'mtd', children: cell };
        // Columns alternate right and left, so each & marks where the rows line up.
        const right = index % 2 === 0;
        // Later pairs of columns are set apart, as align does.
        return { tag: 'mtd', attrs: { class: right ? (index > 0 ? 'lx-r lx-gap' : 'lx-r') : 'lx-l', columnalign: right ? 'right' : 'left' }, children: cell };
      });
      // An empty cell on each side takes up the spare width, so the equations sit centred and the number sits at the right edge.
      children.unshift({ tag: 'mtd', attrs: { class: 'lx-pad' }, children: [] });
      children.push({ tag: 'mtd', attrs: { class: 'lx-eqno' }, children: number === null ? [] : [{ tag: 'mtext', text: `(${number})` }] });
      return { tag: 'mtr', children } satisfies MNode;
    });
    return { t: 'math', m: { tag: 'mtable', attrs: { class: aligned ? 'lx-align' : 'lx-gather', displaystyle: 'true' }, children: rows }, number: null };
  }

  private list(r: Reader, kind: 'itemize' | 'enumerate' | 'description', line: number): Block {
    const items: ListItem[] = [];
    for (;;) {
      const body = this.flow(r, { list: true });
      const item = items.at(-1);
      if (item) item.c = body;
      else if (body.length > 0) {
        this.ctx.problem(line, `Text in ${kind} before the first \\item`);
        items.push({ label: null, c: body });
      }
      if (!r.atCommand('item')) break;
      r.command();
      const label = r.optional();
      items.push({ label: label ? this.inline(r.sub(label[0], label[1])) : null, c: [] });
    }
    this.close(r, kind, line);
    return { t: 'list', kind, items };
  }

  private table(r: Reader, line: number): Block {
    const ctx = this.ctx;
    const specRange = r.group();
    const spec = specRange ? r.raw(specRange) : '';
    const cols: Column[] = [];
    let bar = false;
    for (let i = 0; i < spec.length; i++) {
      const char = spec[i]!;
      if (char === 'l' || char === 'c' || char === 'r' || char === 'p' || char === 'm' || char === 'b') {
        cols.push({ align: char === 'c' ? 'c' : char === 'r' ? 'r' : 'l', left: bar, right: false });
        bar = false;
      } else if (char === '|') {
        bar = true;
        if (cols.length > 0) cols.at(-1)!.right = true;
      } else if (char === ' ' || char === '\n') continue;
      else ctx.unsupported(line, `"${char}" in the tabular column specification`);
      // p{width}, @{...} and similar carry an argument that is skipped: column widths are left to the browser.
      if (spec[i + 1] === '{') {
        let depth = 0;
        for (i++; i < spec.length; i++) {
          if (spec[i] === '{') depth++;
          else if (spec[i] === '}' && --depth === 0) break;
        }
      }
    }
    const rows: { cells: Cell[]; rule: boolean }[] = [];
    let row: { cells: Cell[]; rule: boolean } = { cells: [], rule: false };
    let ruleBelow = false;
    for (;;) {
      r.skipWs();
      if (r.atCommand('hline')) {
        r.command();
        if (row.cells.length === 0) row.rule = true;
        continue;
      }
      let cell: Cell;
      if (r.atCommand('multicolumn')) {
        const at = r.line();
        r.command();
        const count = r.group();
        const align = r.group();
        const span = Math.max(1, Math.floor(Number(count ? r.raw(count) : 1)) || 1);
        const side = /[lcr]/.exec(align ? r.raw(align) : '')?.[0] as Align | undefined;
        cell = { c: this.inlineArg(r, '\\multicolumn', at), span, align: side ?? 'c' };
        r.skipWs();
      } else {
        const content: Inline[] = [];
        this.flatten(this.flow(r, { table: true }), content, r.line());
        cell = { c: trim(content), span: 1, align: null };
      }
      if (r.ch === '&') { r.pos++; row.cells.push(cell); continue; }
      if (r.at('\\\\')) {
        r.pos += 2;
        r.optional();
        row.cells.push(cell);
        rows.push(row);
        row = { cells: [], rule: false };
        continue;
      }
      if (r.atCommand('hline') || r.atCommand('multicolumn')) {
        // Unusual, but not an error: the top of the loop takes it from here.
        if (!blank(cell.c)) row.cells.push(cell);
        continue;
      }
      if (!blank(cell.c) || row.cells.length > 0) { row.cells.push(cell); rows.push(row); }
      else if (row.rule) ruleBelow = true;
      break;
    }
    this.close(r, 'tabular', line);
    if (cols.length === 0) ctx.problem(line, 'tabular needs a column specification such as {lcr}');
    return { t: 'table', cols, rows, ruleBelow };
  }

  private define(r: Reader, line: number): void {
    const ctx = this.ctx;
    if (r.ch === '*') r.pos++;
    const nameRange = r.group();
    const name = nameRange ? r.raw(nameRange).trim() : '';
    const count = r.optional();
    const fallback = count ? r.optional() : null;
    const body = r.group();
    if (!/^\\([A-Za-z]+|.)$/.test(name) || !body) {
      ctx.problem(line, 'A command definition needs a name and a body: \\newcommand{\\name}[arguments]{body}');
      return;
    }
    const args = count ? Number(r.raw(count)) : 0;
    if (!Number.isInteger(args) || args < 0 || args > 9) {
      ctx.problem(line, `The number of arguments of ${name} must be a whole number from 0 to 9`);
      return;
    }
    ctx.macros.set(name.slice(1), { args, optional: fallback ? r.raw(fallback) : null, body: r.raw(body) });
  }

  /**
   * Read blocks until the range ends or something the caller must handle comes
   * up: an \end, an \item inside a list, or a cell or row break inside a table.
   */
  flow(r: Reader, mode: Mode): Block[] {
    const ctx = this.ctx;
    const blocks: Block[] = [];
    const declared: Style[] = [];
    let para: Inline[] = [];
    let target = para;
    let text = '';
    const emit = () => {
      if (text) target.push({ t: 'text', v: text });
      text = '';
    };
    const push = (node: Inline) => { emit(); target.push(node); };
    const open = () => {
      para = [];
      target = para;
      // A declaration such as \bfseries lasts to the end of its group, across paragraphs.
      for (const s of declared) {
        const node: Inline = { t: 'style', s, c: [] };
        target.push(node);
        target = node.c;
      }
    };
    const flush = () => {
      emit();
      if (!blank(para)) blocks.push({ t: 'para', c: trim(para) });
      open();
    };
    const block = (node: Block) => { flush(); blocks.push(node); };
    const splice = (inner: Block[]) => {
      inner.forEach((node, index) => {
        if (node.t !== 'para') { block(node); return; }
        if (index > 0) flush();
        for (const child of node.c) push(child);
      });
    };
    const space = () => { if (!text.endsWith(' ')) text += ' '; };

    reading: while (!r.eof) {
      const char = r.ch;
      const line = r.line();
      const start = r.pos;
      switch (char) {
        case '%': r.skipComment(); continue;
        case '\r': r.pos++; continue;
        case '\n': {
          const breakHere = /^\n[ \t\r]*\n/.test(r.src.slice(r.pos, Math.min(r.end, r.pos + 200)));
          if (!breakHere) { r.pos++; space(); continue; }
          while (!r.eof && /\s/.test(r.ch)) r.pos++;
          flush();
          continue;
        }
        case ' ': case '\t': r.pos++; space(); continue;
        case '~': r.pos++; text += ' '; continue;
        case '{': {
          const close = r.matchBrace(start);
          if (close === -1) {
            ctx.problem(line, 'This { is never closed');
            r.pos++;
            continue;
          }
          r.pos = close + 1;
          for (const node of this.inline(r.sub(start + 1, close))) push(node);
          continue;
        }
        case '}': ctx.problem(line, 'This } has no matching {'); r.pos++; continue;
        case '&':
          if (mode.table) break reading;
          ctx.problem(line, '& only separates columns inside tabular; write \\& for the character');
          text += '&'; r.pos++; continue;
        case '#': ctx.problem(line, '# is only for macro arguments; write \\# for the character'); text += '#'; r.pos++; continue;
        case '^': case '_': ctx.problem(line, `${char} only works inside maths; write \\${char}${char === '^' ? '{}' : ''} for the character`); text += char; r.pos++; continue;
        case '-': {
          const run = r.at('---') ? 3 : r.at('--') ? 2 : 1;
          text += run === 3 ? '—' : run === 2 ? '–' : '-';
          r.pos += run;
          continue;
        }
        case '`': if (r.at('``')) { text += '“'; r.pos += 2; } else { text += '‘'; r.pos++; } continue;
        case "'": if (r.at("''")) { text += '”'; r.pos += 2; } else { text += '’'; r.pos++; } continue;
        case '"': text += '”'; r.pos++; continue;
        case '?': case '!': if (r.at(`${char}\``)) { text += char === '?' ? '¿' : '¡'; r.pos += 2; } else { text += char; r.pos++; } continue;
        case '$': {
          const display = r.at('$$');
          const from = start + (display ? 2 : 1);
          let close = -1;
          for (let i = from; i < r.end; i++) {
            const c = r.src[i]!;
            if (c === '\\') i++;
            else if (c === '$' && (!display || r.src[i + 1] === '$')) { close = i; break; }
            else if (!display && c === '\n' && /^\n[ \t]*\n/.test(r.src.slice(i, i + 80))) break;
          }
          if (close === -1) {
            ctx.problem(line, `This ${display ? '$$' : '$'} is never closed; write \\$ for a dollar sign`);
            text += display ? '$$' : '$';
            r.pos = from;
            continue;
          }
          r.pos = close + (display ? 2 : 1);
          if (display) block({ t: 'math', m: this.mathInline(r, from, close), number: null });
          else push({ t: 'math', m: this.mathInline(r, from, close) });
          continue;
        }
        case '\\': break;
        default: text += char; r.pos++; continue;
      }

      // A command.
      const name = r.command();
      const word = isLetter(name[0] ?? '');
      if (name === 'end') {
        if (!mode.top) { r.pos = start; break; }
        const range = r.group();
        const env = range ? r.raw(range).trim() : '';
        if (env === 'document') { r.pos = r.end; break; }
        ctx.problem(line, `\\end{${env}} has no matching \\begin{${env}}`);
        continue;
      }
      if (name === 'item' && mode.list) { r.pos = start; break; }
      if (mode.table && (name === '\\' || name === 'hline' || name === 'multicolumn')) { r.pos = start; break; }
      const afterName = r.pos;
      if (word) {
        // TeX drops the spaces that follow a command word (but a blank line still ends the paragraph).
        while (r.ch === ' ' || r.ch === '\t') r.pos++;
        if (r.ch === '\n' && !/^\n[ \t\r]*\n/.test(r.src.slice(r.pos, r.pos + 200))) {
          r.pos++;
          while (r.src[r.pos] === ' ' || r.src[r.pos] === '\t') r.pos++;
        }
      }

      const macro = ctx.macros.get(name);
      if (macro) {
        const body = expand(ctx, macro, r, name, line);
        if (body) {
          ctx.depth++;
          const inner: Block[] = [];
          while (!body.eof) {
            for (const block of this.flow(body, {})) inner.push(block);
            if (!body.eof) this.strayEnd(body);
          }
          ctx.depth--;
          splice(inner);
        }
        continue;
      }
      if (TEXT_SYMBOLS[name] !== undefined) { text += TEXT_SYMBOLS[name]; continue; }
      if (TEXT_ACCENTS[name]) {
        const range = r.group();
        const base = (range ? r.raw(range) : '').replace(/\\i\b/g, 'i').replace(/\\j\b/g, 'j').replace(/[{}\s]/g, '') || ' ';
        const [first = '', ...rest] = [...base];
        text += (first + TEXT_ACCENTS[name]).normalize('NFC') + rest.join('');
        continue;
      }
      if (TEXT_STYLES[name]) { push({ t: 'style', s: TEXT_STYLES[name], c: this.inlineArg(r, `\\${name}`, line) }); continue; }
      if (DECLARATIONS[name]) {
        emit();
        declared.push(DECLARATIONS[name]);
        const node: Inline = { t: 'style', s: DECLARATIONS[name], c: [] };
        target.push(node);
        target = node.c;
        continue;
      }
      if (SKIPS[name]) { block({ t: 'skip', size: SKIPS[name] }); continue; }

      switch (name) {
        case '\\': case 'newline': case 'linebreak':
          if (r.ch === '*') r.pos++;
          r.optional();
          push({ t: 'br' });
          continue;
        case 'par': flush(); continue;
        case '(': case '[': {
          const closer = name === '(' ? '\\)' : '\\]';
          let close = -1;
          for (let i = r.pos; i < r.end - 1; i++) {
            if (r.src[i] !== '\\') continue;
            if (r.src.startsWith(closer, i)) { close = i; break; }
            i++;
          }
          if (close === -1) {
            ctx.problem(line, `\\${name} has no matching ${closer}`);
            continue;
          }
          const m = this.mathInline(r, r.pos, close);
          r.pos = close + 2;
          if (name === '[') block({ t: 'math', m, number: null });
          else push({ t: 'math', m });
          continue;
        }
        case 'documentclass': r.optional(); r.group(); continue;
        case 'usepackage': {
          r.optional();
          const range = r.group();
          for (const pack of (range ? r.raw(range) : '').split(',').map((item) => item.trim()).filter(Boolean)) {
            if (!QUIET_PACKAGES.has(pack)) ctx.unsupported(line, `The package ${pack}`);
          }
          continue;
        }
        case 'title': ctx.title = this.inlineArg(r, '\\title', line); continue;
        case 'author': ctx.author = this.inlineArg(r, '\\author', line); continue;
        case 'date': ctx.date = this.inlineArg(r, '\\date', line); continue;
        case 'today': text += ctx.today; continue;
        case 'maketitle':
          if (!ctx.title) ctx.problem(line, '\\maketitle comes before any \\title');
          block({ t: 'title', title: ctx.title ?? [], author: ctx.author ?? [], date: ctx.date ?? [{ t: 'text', v: ctx.today }] });
          continue;
        case 'footnote': case 'thanks':
          ctx.footnotes.push(this.inlineArg(r, `\\${name}`, line));
          push({ t: 'footnote', n: ctx.footnotes.length });
          continue;
        case 'section': case 'subsection': case 'subsubsection': {
          const starred = r.ch === '*';
          if (starred) r.pos++;
          r.optional();
          const level = name === 'section' ? 1 : name === 'subsection' ? 2 : 3;
          let number: string | null = null;
          if (!starred) {
            const n = ctx.counters;
            if (level === 1) { n.section++; n.subsection = 0; n.subsubsection = 0; }
            else if (level === 2) { n.subsection++; n.subsubsection = 0; }
            else n.subsubsection++;
            number = [n.section, n.subsection, n.subsubsection].slice(0, level).join('.');
            ctx.current = number;
          }
          block({ t: 'heading', level, number, c: this.inlineArg(r, `\\${name}`, line) });
          continue;
        }
        case 'paragraph': case 'subparagraph':
          if (r.ch === '*') r.pos++;
          flush();
          push({ t: 'style', s: 'b', c: this.inlineArg(r, `\\${name}`, line) });
          text += ' ';
          continue;
        case 'label': {
          const range = r.group();
          const label = range ? r.raw(range).trim() : '';
          if (!ctx.current) ctx.problem(line, `\\label{${label}} comes before any numbered section, so it has nothing to refer to`);
          ctx.label(label, ctx.current || '??', line);
          continue;
        }
        case 'ref': case 'eqref': {
          const range = r.group();
          const node: Extract<Inline, { t: 'ref' }> = { t: 'ref', label: range ? r.raw(range).trim() : '', v: '' };
          ctx.refs.push({ node, line, paren: name === 'eqref' });
          push(node);
          continue;
        }
        case 'href': case 'url': {
          const address = (r.rawGroup() ?? '').replace(/\\([%#_&~])/g, '$1').trim();
          const label: Inline[] = name === 'href' ? this.inlineArg(r, '\\href', line) : [{ t: 'style', s: 'tt', c: [{ t: 'text', v: address }] }];
          if (/^(https?:\/\/|mailto:)/i.test(address)) push({ t: 'link', href: address, c: label });
          else {
            ctx.problem(line, `Links must start with http://, https:// or mailto:, so "${address}" is shown as plain text`);
            for (const node of label) push(node);
          }
          continue;
        }
        case 'mbox': case 'textnormal': case 'textup': case 'textmd':
          for (const node of this.inlineArg(r, `\\${name}`, line)) push(node);
          continue;
        case 'verb': {
          const mark = r.ch;
          const close = r.src.indexOf(mark, r.pos + 1);
          if (!mark || close === -1 || close >= r.end) { ctx.problem(line, '\\verb needs the same character before and after its text, as in \\verb|text|'); continue; }
          push({ t: 'style', s: 'tt', c: [{ t: 'text', v: r.src.slice(r.pos + 1, close) }] });
          r.pos = close + 1;
          continue;
        }
        case 'newcommand': case 'renewcommand': case 'providecommand': this.define(r, line); continue;
        case 'newpage': case 'clearpage': case 'pagebreak': block({ t: 'pagebreak' }); continue;
        case 'vspace': case 'hspace': {
          if (r.ch === '*') r.pos++;
          const range = r.group();
          const size = length(range ? r.raw(range) : '');
          if (!size) {
            ctx.unsupported(line, `\\${name} with the length "${range ? r.raw(range) : ''}"`);
            push({ t: 'notice', v: r.src.slice(start, r.pos), line });
          } else if (name === 'vspace') block({ t: 'skip', size });
          else push({ t: 'space', width: size });
          continue;
        }
        case 'item': ctx.problem(line, '\\item outside itemize, enumerate or description'); continue;
        case 'begin': break;
        default: {
          // Unknown: keep its arguments with it, so the notice shows the whole thing as written.
          r.pos = afterName;
          for (;;) {
            if (r.ch === '[') { if (!r.optional()) break; }
            else if (r.ch === '{') { const close = r.matchBrace(r.pos); if (close === -1) break; r.pos = close + 1; }
            else break;
          }
          ctx.unsupported(line, `\\${name}`);
          push({ t: 'notice', v: r.src.slice(start, r.pos), line });
          continue;
        }
      }

      // \begin{...}
      const range = r.group();
      const env = range ? r.raw(range).trim() : '';
      if (env === 'document') {
        if (!mode.top) { ctx.problem(line, '\\begin{document} inside another environment'); continue; }
        emit();
        if (!blank(para) || blocks.some((node) => node.t === 'para')) ctx.problem(line, 'Text before \\begin{document} is not part of the document and is left out');
        blocks.length = 0;
        text = '';
        open();
        continue;
      }
      if (env === 'itemize' || env === 'enumerate' || env === 'description') {
        ctx.envs.push(env);
        block(this.list(r, env, line));
      } else if (BOXES[env]) {
        ctx.envs.push(env);
        const inner = this.flow(r, {});
        this.close(r, env, line);
        block({ t: 'box', kind: BOXES[env], c: inner });
      } else if (env === 'verbatim' || env === 'verbatim*') {
        const { start: stop, after } = findEnd(ctx, r, env, line, false);
        block({ t: 'verbatim', v: r.src.slice(r.pos, stop).replace(/^[ \t]*\r?\n/, '').replace(/\r?\n[ \t]*$/, '') });
        r.pos = after;
      } else if (env === 'tabular') {
        ctx.envs.push(env);
        block(this.table(r, line));
      } else if (/^(equation|align|gather|displaymath)\*?$/.test(env)) {
        const { start: stop, after } = findEnd(ctx, r, env, line);
        block(this.mathEnv(env, r.sub(r.pos, stop)));
        r.pos = after;
      } else if (env === 'math') {
        const { start: stop, after } = findEnd(ctx, r, env, line);
        push({ t: 'math', m: this.mathInline(r, r.pos, stop) });
        r.pos = after;
      } else {
        const { after } = findEnd(ctx, r, env, line);
        r.pos = after;
        ctx.unsupported(line, `The ${env || '(unnamed)'} environment`);
        block({ t: 'unsupported', name: env, line, source: r.src.slice(start, after) });
      }
    }
    flush();
    return blocks;
  }
}

// ---------------------------------------------------------------- interface

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Parse a LaTeX document or fragment. `today` is what \today prints; it defaults to the current date. */
export function parseLatex(source: string, options: { today?: string } = {}): LatexDoc {
  const now = new Date();
  const ctx = new Context(options.today ?? `${MONTHS[now.getMonth()]} ${now.getDate()}, ${now.getFullYear()}`);
  const parser = new TextParser(ctx);
  const blocks = parser.flow(new Reader(source, 0, source.length, lineStarts(source)), { top: true });
  for (const { node, line, paren } of ctx.refs) {
    const value = ctx.labels.get(node.label);
    if (value === undefined) ctx.problem(line, `Reference to "${node.label}", which no \\label defines`);
    node.v = paren ? `(${value ?? '??'})` : value ?? '??';
  }
  ctx.problems.sort((a, b) => a.line - b.line);
  return { blocks, footnotes: ctx.footnotes, problems: ctx.problems };
}

/** Convert one piece of LaTeX maths (without its $ signs) to a MathML tree. */
export function parseMath(source: string): { node: MNode; problems: Problem[] } {
  const ctx = new Context('');
  const node = one(new MathParser(ctx).row(new Reader(source, 0, source.length, lineStarts(source))));
  return { node, problems: ctx.problems };
}

const escapeXml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** MathML markup for a tree, for tests and for copying; the page itself builds elements, not markup. */
export function mathToString(node: MNode): string {
  const attrs = Object.entries(node.attrs ?? {}).map(([key, value]) => ` ${key}="${escapeXml(value)}"`).join('');
  const inner = node.text !== undefined ? escapeXml(node.text) : (node.children ?? []).map(mathToString).join('');
  return `<${node.tag}${attrs}>${inner}</${node.tag}>`;
}

/** The plain text of some inlines, for tests and for labels. */
export function inlineText(inlines: Inline[]): string {
  return inlines.map((node) => {
    switch (node.t) {
      case 'text': return node.v;
      case 'style': case 'link': return inlineText(node.c);
      case 'ref': return node.v;
      case 'footnote': return `[${node.n}]`;
      case 'br': return '\n';
      case 'notice': return node.v;
      default: return '';
    }
  }).join('');
}
