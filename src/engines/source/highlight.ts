import { ToolError, type Engine } from '../../registry.ts';
import { lexJs } from './js-lexer.ts';

// Code to highlighted HTML with inline styles, so it survives being pasted
// into an email, a CMS or a slide where no stylesheet can follow it.

type Kind = 'comment' | 'string' | 'number' | 'keyword' | 'literal' | 'tag' | 'attr' | 'property' | 'regex' | 'variable' | 'plain';
interface Piece { kind: Kind; text: string }

const THEMES: Record<string, { background: string; text: string } & Record<Exclude<Kind, 'plain'>, string>> = {
  light: { background: '#f6f8fa', text: '#1f2328', comment: '#6e7781', string: '#0a3069', number: '#0550ae', keyword: '#cf222e', literal: '#0550ae', tag: '#116329', attr: '#0550ae', property: '#953800', regex: '#116329', variable: '#8250df' },
  dark: { background: '#0d1117', text: '#e6edf3', comment: '#8b949e', string: '#a5d6ff', number: '#79c0ff', keyword: '#ff7b72', literal: '#79c0ff', tag: '#7ee787', attr: '#79c0ff', property: '#ffa657', regex: '#7ee787', variable: '#d2a8ff' },
};

type Rule = [Kind, RegExp];
const words = (list: string) => new RegExp(`(?:${list.split(' ').join('|')})(?![\\w$])`, 'y');

const LANGS: Record<string, Rule[]> = {
  python: [
    ['comment', /#.*/y],
    ['string', /[rbuf]{0,2}("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')/iy],
    ['keyword', words('and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case')],
    ['literal', words('True False None self')],
    ['number', /(?:0[xob][\da-f_]+|\d[\d_]*\.?[\d_]*(?:e[+-]?\d+)?j?)/iy],
    ['variable', /@[\w.]+/y],
  ],
  sql: [
    ['comment', /--.*|\/\*[\s\S]*?\*\//y],
    ['string', /'(?:''|[^'])*'/y],
    ['property', /"(?:""|[^"])*"|`[^`]*`|\[[^\]\n]*\]/y],
    ['keyword', new RegExp(`(?:${'select from where and or not insert into values update set delete create table alter drop index view join inner left right full outer cross on as group by order having limit offset union all distinct case when then else end is null like in between exists primary key foreign references default unique check constraint returning with recursive asc desc begin commit rollback transaction if replace'.split(' ').join('|')})(?![\\w$])`, 'iy')],
    ['literal', /(?:true|false|null)(?![\w$])/iy],
    ['number', /\d+(?:\.\d+)?(?:e[+-]?\d+)?/iy],
    ['variable', /[:@$]\w+|\?/y],
  ],
  shell: [
    ['comment', /(?<![\w$])#.*/y],
    ['string', /"(?:\\.|[^"\\])*"|'[^']*'/y],
    ['variable', /\$(?:\{[^}]*\}|\w+|[@*#?$!0-9])/y],
    ['keyword', words('if then else elif fi for while until do done case esac in function return export local readonly declare set unset source alias echo cd exit')],
    ['number', /\d+(?![\w$])/y],
  ],
  yaml: [
    ['comment', /(?<=^|\s)#.*/my],
    ['property', /[\w.-]+(?=\s*:(?:\s|$))|"[^"\n]*"(?=\s*:)|'[^'\n]*'(?=\s*:)/y],
    ['string', /"(?:\\.|[^"\\])*"|'(?:''|[^'])*'/y],
    ['literal', /(?:true|false|null|yes|no|on|off|~)(?=\s*$|\s*#)/imy],
    ['number', /-?\d+(?:\.\d+)?(?=\s*$|\s*#)/my],
    ['variable', /[&*][\w-]+|!\S+/y],
    ['keyword', /^(?:---|\.\.\.)$/my],
  ],
  json: [
    ['property', /"(?:\\.|[^"\\])*"(?=\s*:)/y],
    ['string', /"(?:\\.|[^"\\])*"/y],
    ['literal', words('true false null')],
    ['number', /-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/iy],
  ],
  css: [
    ['comment', /\/\*[\s\S]*?\*\//y],
    ['string', /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/y],
    ['keyword', /@[\w-]+|!important/y],
    ['property', /--[\w-]+(?=\s*:)|[a-z-]+(?=\s*:[^{};]*[;}])/iy],
    ['number', /#[\da-f]{3,8}(?![\w-])|-?\d*\.?\d+(?:%|[a-z]+)?/iy],
    ['tag', /[.#][\w-]+|::?[\w-]+/y],
    ['variable', /var(?=\()/y],
  ],
};

function markup(code: string): Piece[] {
  const out: Piece[] = [];
  let pos = 0;
  while (pos < code.length) {
    const rest = code.slice(pos);
    const comment = /^<!--[\s\S]*?(-->|$)/.exec(rest);
    if (comment) { out.push({ kind: 'comment', text: comment[0] }); pos += comment[0].length; continue; }
    const tag = /^<\/?[\w:-]+/.exec(rest);
    if (tag) {
      out.push({ kind: 'tag', text: tag[0] });
      pos += tag[0].length;
      const attrs = /^(\s+|[\w:@.-]+|=|"[^"]*"|'[^']*'|[^\s>]+?(?=[\s>]))*?(?=\/?>)/.exec(code.slice(pos));
      const body = attrs ? attrs[0] : '';
      for (const m of body.matchAll(/(\s+)|([\w:@.-]+)|(=)|("[^"]*"|'[^']*')|([^\s]+)/g)) {
        out.push({ kind: m[2] ? 'attr' : m[4] ? 'string' : 'plain', text: m[0] });
      }
      pos += body.length;
      const end = /^\/?>/.exec(code.slice(pos));
      if (end) { out.push({ kind: 'tag', text: end[0] }); pos += end[0].length; }
      continue;
    }
    const doctype = /^<![^>]*>/.exec(rest);
    if (doctype) { out.push({ kind: 'keyword', text: doctype[0] }); pos += doctype[0].length; continue; }
    const text = /^[^<]+|^</.exec(rest)!;
    out.push({ kind: 'plain', text: text[0] });
    pos += text[0].length;
  }
  return out;
}

function withRules(code: string, rules: Rule[]): Piece[] {
  const out: Piece[] = [];
  let pos = 0;
  let plain = '';
  while (pos < code.length) {
    let hit: Piece | undefined;
    // Rules only start at a word boundary, so keywords inside names stay plain.
    const boundary = pos === 0 || !/[\w$]/.test(code[pos - 1]!) || !/[\w$]/.test(code[pos]!);
    if (boundary) {
      for (const [kind, regex] of rules) {
        regex.lastIndex = pos;
        const m = regex.exec(code);
        if (m && m[0].length > 0) { hit = { kind, text: m[0] }; break; }
      }
    }
    if (hit) {
      if (plain) { out.push({ kind: 'plain', text: plain }); plain = ''; }
      out.push(hit);
      pos += hit.text.length;
    } else {
      const word = /[\w$]+|[^\w$]/y;
      word.lastIndex = pos;
      const m = word.exec(code)!;
      plain += m[0];
      pos += m[0].length;
    }
  }
  if (plain) out.push({ kind: 'plain', text: plain });
  return out;
}

function javascript(code: string): Piece[] {
  const tokens = lexJs(code);
  const out: Piece[] = [];
  // Re-find each token in the source so the whitespace between them is kept exactly.
  let pos = 0;
  tokens.forEach((t, i) => {
    const at = code.indexOf(t.text, pos);
    if (at > pos) out.push({ kind: 'plain', text: code.slice(pos, at) });
    const next = tokens[i + 1];
    const kind: Kind = t.type === 'line-comment' || t.type === 'block-comment' ? 'comment'
      : t.type === 'string' || t.type === 'template' ? 'string'
        : t.type === 'number' ? 'number' : t.type === 'regex' ? 'regex'
          : t.type === 'keyword' ? (['true', 'false', 'null', 'undefined', 'this', 'super'].includes(t.text) ? 'literal' : 'keyword')
            : t.type === 'name' && next?.text === '(' ? 'property' : 'plain';
    out.push({ kind, text: t.text });
    pos = at + t.text.length;
  });
  if (pos < code.length) out.push({ kind: 'plain', text: code.slice(pos) });
  return out;
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function highlight(code: string, language: string): Piece[] {
  if (language === 'javascript' || language === 'typescript') return javascript(code);
  if (language === 'html' || language === 'xml') return markup(code);
  if (language === 'plain') return [{ kind: 'plain', text: code }];
  return withRules(code, LANGS[language]!);
}

export const syntaxHighlight: Engine = {
  id: 'syntax-highlight',
  params: {
    input: { type: 'text', description: 'The code.', required: true },
    language: { type: 'enum', values: ['javascript', 'typescript', 'json', 'css', 'html', 'xml', 'python', 'sql', 'shell', 'yaml', 'plain'], default: 'javascript', description: 'Language of the code.' },
    theme: { type: 'enum', values: ['light', 'dark'], default: 'light', description: 'Colour scheme.' },
    lineNumbers: { type: 'boolean', default: false, description: 'Number each line.' },
  },
  run({ input, language, theme, lineNumbers }) {
    const code = input.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
    if (!code.trim()) throw new ToolError('"input" is empty');
    const colours = THEMES[theme]!;
    const pieces = highlight(code, language);
    const span = (p: Piece) => (p.kind === 'plain' ? escapeHtml(p.text) : `<span style="color:${colours[p.kind]}${p.kind === 'comment' ? ';font-style:italic' : ''}">${escapeHtml(p.text)}</span>`);
    let body: string;
    if (lineNumbers) {
      // Split pieces at line breaks so every line can carry its number.
      const lines: string[] = [''];
      for (const p of pieces) {
        p.text.split('\n').forEach((part, i) => {
          if (i > 0) lines.push('');
          if (part) lines[lines.length - 1] += span({ kind: p.kind, text: part });
        });
      }
      const width = String(lines.length).length;
      body = lines.map((l, i) => `<span style="color:${colours.comment};user-select:none">${String(i + 1).padStart(width, ' ')}  </span>${l}`).join('\n');
    } else body = pieces.map(span).join('');
    const html = `<pre style="background:${colours.background};color:${colours.text};padding:16px;border-radius:6px;overflow:auto;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;line-height:1.5"><code>${body}</code></pre>`;
    const counts: Record<string, number> = {};
    for (const p of pieces) if (p.kind !== 'plain') counts[p.kind] = (counts[p.kind] ?? 0) + 1;
    return { text: html, data: { tokens: counts } };
  },
};
