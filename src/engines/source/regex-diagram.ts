import { ToolError, type Engine } from '../../registry.ts';
import { userRegExp } from '../patterns.ts';

// A railroad diagram of a JavaScript regular expression, as SVG, with the
// same structure written out as an indented outline. The pattern is parsed
// here (and also compiled by the engine, so invalid ones are rejected the
// same way JavaScript rejects them).

type Node =
  | { t: 'alt'; options: Node[] }
  | { t: 'seq'; items: Node[] }
  | { t: 'text'; text: string }
  | { t: 'class'; negated: boolean; body: string }
  | { t: 'escape'; label: string }
  | { t: 'anchor'; label: string }
  | { t: 'any' }
  | { t: 'backref'; label: string }
  | { t: 'group'; label: string; body: Node }
  | { t: 'repeat'; min: number; max: number; lazy: boolean; body: Node };

const ESCAPES: Record<string, string> = {
  d: 'digit', D: 'not a digit', w: 'word character', W: 'not a word character', s: 'whitespace', S: 'not whitespace',
  n: 'line feed', r: 'carriage return', t: 'tab', v: 'vertical tab', f: 'form feed', '0': 'NUL',
};

/** Capturing groups in a pattern: ( not followed by ?, and (?<name>, outside classes and escapes. */
function countGroups(source: string): number {
  let count = 0;
  let inClass = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === '\\') { i++; continue; }
    if (inClass) { if (c === ']') inClass = false; continue; }
    if (c === '[') inClass = true;
    else if (c === '(' && (source[i + 1] !== '?' || (source[i + 2] === '<' && source[i + 3] !== '=' && source[i + 3] !== '!'))) count++;
  }
  return count;
}

export function parseRegex(source: string, flags: string): Node {
  userRegExp(source, flags, 'The pattern');
  let pos = 0;
  let groups = 0;
  // Without the u flag, \N is a back reference only when the pattern has N groups; otherwise it is a
  // legacy octal escape (\1 is U+0001) or, for \8 and \9, the digit itself (ECMAScript Annex B.1.2).
  const totalGroups = countGroups(source);
  // Without u or v, \p{Lu} is the text p{Lu}, \u{41} is u repeated 41 times, and \k<x> is the
  // text k<x> unless the pattern names a group (Annex B.1.2), as engines read them.
  const unicode = flags.includes('u') || flags.includes('v');
  const named = /\(\?<[A-Za-z_$]/.test(source);
  const alternation = (): Node => {
    const options: Node[] = [sequence()];
    while (source[pos] === '|') { pos++; options.push(sequence()); }
    return options.length === 1 ? options[0]! : { t: 'alt', options };
  };
  const sequence = (): Node => {
    const items: Node[] = [];
    while (pos < source.length && source[pos] !== '|' && source[pos] !== ')') {
      let atom = atomic();
      const q = /^(\*|\+|\?|\{(\d+)(,(\d*))?\})(\?)?/.exec(source.slice(pos));
      if (q) {
        pos += q[0].length;
        const [min, max] = q[1] === '*' ? [0, Infinity] : q[1] === '+' ? [1, Infinity] : q[1] === '?' ? [0, 1]
          : [Number(q[2]), q[3] === undefined ? Number(q[2]) : q[4] === '' ? Infinity : Number(q[4])];
        atom = { t: 'repeat', min: min!, max: max!, lazy: !!q[5], body: atom };
      }
      const last = items.at(-1);
      if (atom.t === 'text' && last?.t === 'text') last.text += atom.text;
      else items.push(atom);
    }
    return items.length === 1 ? items[0]! : { t: 'seq', items };
  };
  const atomic = (): Node => {
    const c = source[pos]!;
    if (c === '(') {
      pos++;
      let label: string;
      const ahead = /^\?(<([A-Za-z_$][\w$]*)>|:|=|!|<=|<!)/.exec(source.slice(pos));
      if (!ahead) label = `group #${++groups}`;
      else {
        pos += ahead[0].length;
        label = ahead[2] ? `group #${++groups} "${ahead[2]}"` : ({ ':': 'group', '=': 'followed by', '!': 'not followed by', '<=': 'preceded by', '<!': 'not preceded by' } as Record<string, string>)[ahead[1]!]!;
      }
      const body = alternation();
      pos++; // the ")" (the RegExp constructor has already checked it is there)
      return { t: 'group', label, body };
    }
    if (c === '[') {
      let end = pos + 1;
      if (source[end] === '^') end++;
      if (source[end] === ']') end++;
      for (; end < source.length && source[end] !== ']'; end++) if (source[end] === '\\') end++;
      const body = source.slice(pos + 1, end);
      pos = end + 1;
      const negated = body.startsWith('^');
      return { t: 'class', negated, body: negated ? body.slice(1) : body };
    }
    if (c === '.') { pos++; return { t: 'any' }; }
    if (c === '^') { pos++; return { t: 'anchor', label: flags.includes('m') ? 'start of line' : 'start of input' }; }
    if (c === '$') { pos++; return { t: 'anchor', label: flags.includes('m') ? 'end of line' : 'end of input' }; }
    if (c === '\\') {
      const e = source[pos + 1]!;
      if (e === 'b' || e === 'B') { pos += 2; return { t: 'anchor', label: e === 'b' ? 'word boundary' : 'not a word boundary' }; }
      if (/[1-9]/.test(e)) {
        const m = /^\d+/.exec(source.slice(pos + 1))!;
        if (Number(m[0]) <= totalGroups || flags.includes('u') || flags.includes('v')) { pos += 1 + m[0].length; return { t: 'backref', label: `same as group #${m[0]}` }; }
        if (e === '8' || e === '9') { pos += 2; return { t: 'text', text: e }; }
        const octal = /^(?:[0-3][0-7]{0,2}|[4-7][0-7]?)/.exec(source.slice(pos + 1))![0];
        pos += 1 + octal.length;
        const code = parseInt(octal, 8);
        return { t: 'escape', label: `character U+${code.toString(16).toUpperCase().padStart(4, '0')} (octal escape \\${octal})` };
      }
      if (e === 'k' && (unicode || named)) { const m = /^k<([^>]+)>/.exec(source.slice(pos + 1)); if (m) { pos += 1 + m[0].length; return { t: 'backref', label: `same as "${m[1]}"` }; } }
      if (e in ESCAPES && e !== '0') { pos += 2; return { t: 'escape', label: ESCAPES[e]! }; }
      const special = (unicode ? /^(x[\da-fA-F]{2}|u\{[\da-fA-F]+\}|u[\da-fA-F]{4}|c[A-Za-z]|[pP]\{[^}]+\}|0)/ : /^(x[\da-fA-F]{2}|u[\da-fA-F]{4}|c[A-Za-z]|0)/).exec(source.slice(pos + 1));
      if (special) {
        pos += 1 + special[0].length;
        const s = special[0];
        if (s[0] === 'p' || s[0] === 'P') return { t: 'escape', label: `${s[0] === 'P' ? 'not ' : ''}Unicode ${s.slice(2, -1)}` };
        if (s === '0') return { t: 'escape', label: 'NUL' };
        if (s[0] === 'c') return { t: 'escape', label: `Ctrl-${s[1]!.toUpperCase()}` };
        return { t: 'text', text: String.fromCodePoint(parseInt(s.replace(/^[xu]\{?|\}$/g, ''), 16)) };
      }
      pos += 2;
      return { t: 'text', text: e };
    }
    pos += c.length;
    // Keep surrogate pairs together.
    if (/[\uD800-\uDBFF]/.test(c) && flags.includes('u')) { pos++; return { t: 'text', text: c + source[pos - 1] }; }
    return { t: 'text', text: c };
  };
  const tree = alternation();
  return tree;
}

// ------------------------------------------------------------------ outline

const times = (min: number, max: number, lazy: boolean) => {
  const range = max === Infinity ? (min === 0 ? 'any number of times' : `${min} or more times`) : min === max ? `exactly ${min} time${min === 1 ? '' : 's'}` : `${min} to ${max} times`;
  return `${range}${lazy ? ' (as few as possible)' : ''}`;
};

function outline(node: Node, depth: number, out: string[]): void {
  const pad = '  '.repeat(depth);
  switch (node.t) {
    case 'alt': out.push(`${pad}one of:`); node.options.forEach((o) => { out.push(`${pad}  - option:`); outline(o, depth + 2, out); }); break;
    case 'seq': node.items.forEach((i) => outline(i, depth, out)); break;
    case 'text': out.push(`${pad}"${node.text}"`); break;
    case 'class': out.push(`${pad}${node.negated ? 'any character except' : 'one of'} [${node.body}]`); break;
    case 'escape': out.push(`${pad}${node.label}`); break;
    case 'anchor': out.push(`${pad}${node.label}`); break;
    case 'any': out.push(`${pad}any character`); break;
    case 'backref': out.push(`${pad}${node.label}`); break;
    case 'group': out.push(`${pad}${node.label}:`); outline(node.body, depth + 1, out); break;
    case 'repeat': out.push(`${pad}${times(node.min, node.max, node.lazy)}:`); outline(node.body, depth + 1, out); break;
  }
}

// ------------------------------------------------------------------ diagram

interface Box { w: number; up: number; down: number; draw: (x: number, y: number) => string }
const CHAR = 7.4;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const visible = (s: string) => s.replace(/ /g, '␣').replace(/\n/g, '\\n').replace(/\t/g, '\\t');

function terminal(label: string, kind: 'text' | 'class' | 'meta' | 'anchor'): Box {
  const w = Math.max(28, [...label].length * CHAR + 18);
  const fill = { text: '#e8f1ff', class: '#fff4d6', meta: '#e9f7ec', anchor: '#f1e9ff' }[kind];
  const stroke = { text: '#3b6fb6', class: '#b7861b', meta: '#3f8f52', anchor: '#7a52b3' }[kind];
  return {
    w, up: 13, down: 13,
    draw: (x, y) => `<rect x="${x}" y="${y - 12}" width="${w}" height="24" rx="${kind === 'text' ? 12 : 4}" fill="${fill}" stroke="${stroke}"/><text x="${x + w / 2}" y="${y + 4.5}" text-anchor="middle">${esc(label)}</text>`,
  };
}

function layout(node: Node): Box {
  switch (node.t) {
    case 'text': return terminal(`"${visible(node.text)}"`, 'text');
    case 'class': return terminal(`${node.negated ? 'none of' : 'one of'} [${node.body}]`, 'class');
    case 'escape': return terminal(node.label, 'meta');
    case 'any': return terminal('any character', 'meta');
    case 'backref': return terminal(node.label, 'meta');
    case 'anchor': return terminal(node.label, 'anchor');
    case 'seq': {
      const parts = node.items.map(layout);
      const gap = 12;
      const w = parts.reduce((s, p) => s + p.w, 0) + gap * (parts.length - 1);
      return {
        w, up: Math.max(...parts.map((p) => p.up)), down: Math.max(...parts.map((p) => p.down)),
        draw: (x, y) => {
          let cx = x;
          return parts.map((p, i) => {
            const piece = p.draw(cx, y) + (i < parts.length - 1 ? `<path d="M${cx + p.w} ${y}h${gap}"/>` : '');
            cx += p.w + gap;
            return piece;
          }).join('');
        },
      };
    }
    case 'alt': {
      const parts = node.options.map((o) => (o.t === 'seq' && o.items.length === 0 ? { w: 20, up: 4, down: 4, draw: (x: number, y: number) => `<path d="M${x} ${y}h20"/>` } : layout(o)));
      const inner = Math.max(...parts.map((p) => p.w));
      const w = inner + 48;
      const gap = 10;
      const heights = parts.map((p) => p.up + p.down);
      const total = heights.reduce((a, b) => a + b, 0) + gap * (parts.length - 1);
      const up = parts[0]!.up;
      return {
        w, up, down: total - up,
        draw: (x, y) => {
          let top = y - up;
          return parts.map((p) => {
            const py = top + p.up;
            top += p.up + p.down + gap;
            const px = x + 24 + (inner - p.w) / 2;
            const r = 10;
            const left = py === y ? `M${x} ${y}H${px}` : `M${x} ${y}q${r} 0 ${r} ${r * Math.sign(py - y)}V${py - r * Math.sign(py - y)}q0 ${r * Math.sign(py - y)} ${r} ${r * Math.sign(py - y)}H${px}`;
            const right = py === y ? `M${px + p.w} ${py}H${x + w}` : `M${px + p.w} ${py}H${x + w - 2 * r}q${r} 0 ${r} ${-r * Math.sign(py - y)}V${y + r * Math.sign(py - y)}q0 ${-r * Math.sign(py - y)} ${r} ${-r * Math.sign(py - y)}`;
            return `<path d="${left}"/><path d="${right}"/>${p.draw(px, py)}`;
          }).join('');
        },
      };
    }
    case 'group': {
      const body = layout(node.body);
      const label = node.label;
      const w = Math.max(body.w + 24, [...label].length * 6.4 + 12);
      return {
        w, up: body.up + 22, down: body.down + 8,
        draw: (x, y) => `<rect x="${x}" y="${y - body.up - 14}" width="${w}" height="${body.up + body.down + 20}" rx="6" fill="none" stroke="#9aa4b2" stroke-dasharray="4 3"/><text x="${x + 4}" y="${y - body.up - 17}" class="label">${esc(label)}</text>`
          + `<path d="M${x} ${y}h${(w - body.w) / 2}M${x + (w + body.w) / 2} ${y}H${x + w}"/>${body.draw(x + (w - body.w) / 2, y)}`,
      };
    }
    case 'repeat': {
      const body = layout(node.body);
      const skip = node.min === 0;
      const loop = node.max > 1;
      // The same words as the outline; the box widens to fit them.
      const label = node.min === 0 && node.max === 1 ? '' : times(node.min, node.max, node.lazy);
      const w = Math.max(body.w + 40, label.length * 6.5 + 12);
      const up = body.up + (skip ? 16 : 0);
      const down = body.down + (loop ? 16 : 0) + (label ? 16 : 0);
      return {
        w, up, down,
        draw: (x, y) => {
          const bx = x + (w - body.w) / 2;
          let s = `<path d="M${x} ${y}H${bx}M${bx + body.w} ${y}H${x + w}"/>${body.draw(bx, y)}`;
          if (skip) { const top = y - body.up - 8; s += `<path d="M${x} ${y}q10 0 10 -10V${top + 10}q0 -10 10 -10H${bx + body.w}q10 0 10 10V${y - 10}q0 10 10 10"/>`; }
          if (loop) { const bottom = y + body.down + 8; s += `<path d="M${bx + body.w} ${y}q10 0 10 10V${bottom - 10}q0 10 -10 10H${bx}q-10 0 -10 -10V${y + 10}q0 -10 10 -10" marker-mid="none"/>`; }
          if (label) s += `<text x="${x + w / 2}" y="${y + body.down + (loop ? 30 : 18)}" text-anchor="middle" class="label">${esc(label)}</text>`;
          return s;
        },
      };
    }
  }
}

export function regexSvg(tree: Node, title: string): string {
  const box = layout(tree);
  const margin = 20;
  const width = Math.ceil(box.w + margin * 2 + 40);
  const height = Math.ceil(box.up + box.down + margin * 2);
  const y = margin + box.up;
  const body = box.draw(margin + 20, y);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(title)}">`
    + '<style>path{fill:none;stroke:#555;stroke-width:1.5}text{font:12px ui-monospace,Menlo,Consolas,monospace;fill:#1f2328}.label{font:11px system-ui,sans-serif;fill:#57606a}</style>'
    + `<rect width="${width}" height="${height}" fill="#fff"/>`
    + `<circle cx="${margin + 6}" cy="${y}" r="6" fill="#555"/><path d="M${margin + 12} ${y}H${margin + 20}"/>`
    + body
    + `<path d="M${margin + 20 + box.w} ${y}h8"/><circle cx="${margin + 34 + box.w}" cy="${y}" r="6" fill="none" stroke="#555" stroke-width="2"/>`
    + '</svg>';
}

export const regexDiagram: Engine = {
  id: 'regex-diagram',
  outputsFiles: true,
  params: {
    pattern: { type: 'text', description: 'The regular expression, without slashes (or as /pattern/flags).', required: true },
    flags: { type: 'string', description: 'Flags such as gimsuy; m changes what ^ and $ mean.', default: '' },
  },
  run({ pattern, flags }) {
    let source = String(pattern);
    let f = String(flags);
    const literal = /^\/([\s\S]+)\/([a-z]*)$/.exec(source.trim());
    if (literal) { source = literal[1]!; f = f || literal[2]!; }
    if (!source) throw new ToolError('"pattern" is empty');
    const tree = parseRegex(source, f);
    const lines: string[] = [];
    outline(tree, 0, lines);
    const svg = regexSvg(tree, `/${source}/${f}`);
    const property = !/[uv]/.test(f) && /\\[pP]\{/.test(source.replace(/\\\\/g, ''));
    return {
      text: `/${source}/${f} matches, in order:\n${lines.join('\n')}`,
      data: { svg },
      ...(property ? { note: 'Without the u flag, \\p{...} is the plain text p{...}; add the u flag for Unicode properties such as \\p{Lu}.' } : {}),
      files: [{ name: 'regex-diagram.svg', type: 'image/svg+xml', bytes: new TextEncoder().encode(svg) }],
    };
  },
};
