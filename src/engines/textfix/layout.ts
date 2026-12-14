import { ToolError, type Engine } from '../../registry.ts';

// Line endings, indentation and folder trees: small text chores that editors
// and terminals otherwise do.

export const lineEndings: Engine = {
  id: 'line-endings',
  params: {
    input: { type: 'text', description: 'The text.', required: true },
    to: { type: 'enum', values: ['lf', 'crlf', 'cr'], description: 'LF: Unix, Linux and macOS (\\n). CR LF: Windows (\\r\\n). CR: classic Mac OS (\\r).', default: 'lf' },
    finalNewline: { type: 'enum', values: ['keep', 'add', 'remove'], description: 'Whether the text should end with a line ending.', default: 'keep' },
  },
  run({ input, to, finalNewline }) {
    const text = String(input);
    const before = { crlf: (text.match(/\r\n/g) ?? []).length, lf: (text.match(/(?<!\r)\n/g) ?? []).length, cr: (text.match(/\r(?!\n)/g) ?? []).length };
    const ending = to === 'crlf' ? '\r\n' : to === 'cr' ? '\r' : '\n';
    let out = text.replace(/\r\n|\r|\n/g, ending);
    if (finalNewline === 'add' && out !== '' && !out.endsWith(ending)) out += ending;
    if (finalNewline === 'remove') while (out.endsWith(ending)) out = out.slice(0, -ending.length);
    const mixed = [before.crlf, before.lf, before.cr].filter(Boolean).length > 1;
    const found = ([['CR LF', before.crlf], ['LF', before.lf], ['CR', before.cr]] as const).filter(([, n]) => n > 0).map(([name, n]) => `${n} ${name}`);
    const target = to === 'crlf' ? 'CR LF (Windows)' : to === 'cr' ? 'CR (classic Mac)' : 'LF (Unix, macOS)';
    const note = found.length === 0 ? `No line endings found; the text is one line.`
      : `${mixed ? 'Mixed line endings' : 'Line endings'} found: ${found.join(', ')}. All are now ${target}.`;
    return { text: out, data: { before, mixed, to, lines: out === '' ? 0 : out.split(ending).length }, note };
  },
};

/** Column after a tab at `column` with tab stops every `size`. */
const nextStop = (column: number, size: number) => (Math.floor(column / size) + 1) * size;

export const tabsSpaces: Engine = {
  // Columns and trees line up only when lines are not wrapped.
  display: { pre: true },
  id: 'tabs-spaces',
  params: {
    input: { type: 'text', description: 'The text or code.', required: true },
    to: { type: 'enum', values: ['spaces', 'tabs'], description: 'spaces expands tabs (like expand); tabs turns indentation into tabs (like unexpand).', default: 'spaces' },
    tabSize: { type: 'number', description: 'Columns per tab stop (1-16).', default: 4 },
    scope: { type: 'enum', values: ['indentation', 'all'], description: 'indentation changes only leading whitespace; all also converts tabs and runs of spaces inside lines, keeping columns aligned.', default: 'indentation' },
  },
  run({ input, to, tabSize, scope }) {
    if (!Number.isInteger(tabSize) || tabSize < 1 || tabSize > 16) throw new ToolError('tabSize must be a whole number from 1 to 16');
    let changedLines = 0;
    const lines = String(input).split(/(\r\n|\r|\n)/);
    const out = lines.map((line, index) => {
      if (index % 2 === 1) return line; // the captured line ending
      const lead = /^[ \t]*/.exec(line)![0];
      const limit = scope === 'all' ? line.length : lead.length;
      // Work out the column of every character in the converted part.
      let column = 0;
      let result = '';
      if (to === 'spaces') {
        for (let i = 0; i < limit; i++) {
          if (line[i] === '\t') { const stop = nextStop(column, tabSize); result += ' '.repeat(stop - column); column = stop; }
          else { result += line[i]; column++; }
        }
      } else {
        // A run of blanks from column `start` to `column` becomes a tab for every tab stop it reaches
        // (a single space stays a space), then spaces for what is left.
        let start = -1;
        let sawTab = false;
        const flush = () => {
          if (start < 0) return;
          let at = start;
          while (nextStop(at, tabSize) <= column && (nextStop(at, tabSize) - at > 1 || sawTab)) { result += '\t'; at = nextStop(at, tabSize); }
          result += ' '.repeat(column - at);
          start = -1;
          sawTab = false;
        };
        for (let i = 0; i < limit; i++) {
          const ch = line[i]!;
          if (ch === ' ' || ch === '\t') {
            if (start < 0) start = column;
            if (ch === '\t') sawTab = true;
            column = ch === '\t' ? nextStop(column, tabSize) : column + 1;
          } else { flush(); result += ch; column++; }
        }
        flush();
      }
      const converted = result + line.slice(limit);
      if (converted !== line) changedLines++;
      return converted;
    }).join('');
    return { text: out, data: { changedLines, to, tabSize, scope } };
  },
};

// ----------------------------------------------------------------- folder tree

interface TreeNode { name: string; children: Map<string, TreeNode>; dir: boolean }

function addPath(root: TreeNode, path: string, dir: boolean): void {
  const parts = path.split('/').filter((p) => p !== '' && p !== '.');
  let node = root;
  parts.forEach((part, i) => {
    let next = node.children.get(part);
    if (!next) { next = { name: part, children: new Map(), dir: false }; node.children.set(part, next); }
    if (i < parts.length - 1 || dir) next.dir = true;
    node = next;
  });
}

/** Lines indented by spaces or tabs (as in an outline) turned into paths. */
function indentedToPaths(lines: string[]): { path: string; dir: boolean }[] {
  const stack: { indent: number; name: string }[] = [];
  const out: { path: string; dir: boolean }[] = [];
  for (const raw of lines) {
    const indent = /^[ \t]*/.exec(raw)![0].replace(/\t/g, '    ').length;
    const name = raw.trim().replace(/^[-*+]\s+/, '');
    while (stack.length && stack[stack.length - 1]!.indent >= indent) stack.pop();
    stack.push({ indent, name: name.replace(/\/$/, '') });
    out.push({ path: stack.map((s) => s.name).join('/'), dir: name.endsWith('/') });
  }
  return out;
}

export const folderTree: Engine = {
  // Columns and trees line up only when lines are not wrapped.
  display: { pre: true },
  id: 'folder-tree',
  params: {
    input: { type: 'text', description: 'Paths, one per line (as from find . or git ls-files; a trailing / marks an empty folder), or an indented outline of names.', required: true },
    style: { type: 'enum', values: ['unicode', 'ascii'], description: 'unicode draws ├── └── │ like the tree command; ascii uses |-- and `-- for plain-text places.', default: 'unicode' },
    sort: { type: 'enum', values: ['folders-first', 'name', 'as-given'], description: 'Order within each folder.', default: 'folders-first' },
    root: { type: 'string', description: 'Name shown on the first line; "." when empty.', default: '.' },
  },
  run({ input, style, sort, root }) {
    const lines = String(input).split(/\r\n|\r|\n/).filter((l) => l.trim() !== '');
    if (lines.length === 0) throw new ToolError('Give some paths, one per line');
    const outline = !lines.some((l) => l.includes('/') && !/\/\s*$/.test(l)) && lines.some((l) => /^[ \t]+\S/.test(l));
    const entries = outline ? indentedToPaths(lines) : lines.map((l) => {
      const p = l.trim().replace(/\\/g, '/').replace(/^\.\//, '');
      return { path: p, dir: p.endsWith('/') };
    });
    const tree: TreeNode = { name: root || '.', children: new Map(), dir: true };
    // The drawing grows with the square of the depth (each line repeats the guides of its parents).
    const MAX_DEPTH = 1000;
    for (const e of entries) {
      if (e.path.split('/').length > MAX_DEPTH + 1) throw new ToolError(`A path is more than ${MAX_DEPTH} folders deep; that tree is too deep to draw`);
      addPath(tree, e.path, e.dir);
    }
    const [branch, last, pipe, blank] = style === 'ascii' ? ['|-- ', '`-- ', '|   ', '    '] : ['├── ', '└── ', '│   ', '    '];
    const out: string[] = [tree.name];
    let dirs = 0;
    let files = 0;
    const walk = (node: TreeNode, prefix: string) => {
      let kids = [...node.children.values()];
      const byName = (x: TreeNode, y: TreeNode) => x.name.localeCompare(y.name, 'en', { numeric: true, sensitivity: 'base' });
      if (sort === 'name') kids.sort(byName);
      if (sort === 'folders-first') kids = [...kids.filter((k) => k.dir).sort(byName), ...kids.filter((k) => !k.dir).sort(byName)];
      kids.forEach((kid, i) => {
        const end = i === kids.length - 1;
        out.push(`${prefix}${end ? last : branch}${kid.name}${kid.dir ? '/' : ''}`);
        if (kid.dir) { dirs++; walk(kid, prefix + (end ? blank : pipe)); } else files++;
      });
    };
    walk(tree, '');
    out.push('', `${dirs} director${dirs === 1 ? 'y' : 'ies'}, ${files} file${files === 1 ? '' : 's'}`);
    return { text: out.join('\n'), data: { directories: dirs, files } };
  },
};
