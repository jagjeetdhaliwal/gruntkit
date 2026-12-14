import { ToolError, type Engine } from '../../registry.ts';
import { maxOf } from '../extremes.ts';

// Read a unified diff or git patch (git diff, git format-patch, diff -u) and
// show it file by file with line numbers, as text or as a standalone HTML page.

type LineKind = 'context' | 'add' | 'del' | 'note';
interface Line { kind: LineKind; text: string; old?: number; new?: number }
interface Hunk { header: string; oldStart: number; oldLines: number; newStart: number; newLines: number; section: string; lines: Line[] }
interface FileDiff { oldPath: string; newPath: string; status: 'modified' | 'added' | 'deleted' | 'renamed' | 'copied'; binary: boolean; added: number; removed: number; hunks: Hunk[]; mode?: string; similarity?: string }

/**
 * A path as git writes it: names with special or non-ASCII bytes are C-quoted ("sp ace\303\251.txt",
 * core.quotePath), with \ooo octal bytes of the UTF-8 name and \t \n \" \\ escapes.
 */
export function unquotePath(path: string): string {
  if (!/^".*"$/s.test(path)) return path;
  const bytes: number[] = [];
  const body = path.slice(1, -1);
  const simple: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92 };
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!;
    if (ch !== '\\') { bytes.push(...new TextEncoder().encode(ch)); continue; }
    const octal = /^[0-3][0-7]{2}/.exec(body.slice(i + 1));
    if (octal) { bytes.push(parseInt(octal[0], 8)); i += 3; continue; }
    const next = body[i + 1] ?? '';
    if (!Object.hasOwn(simple, next)) throw new ToolError(`The file name ${path} has an unknown escape \\${next}`);
    bytes.push(simple[next]!);
    i++;
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

const stripPrefix = (path: string) => {
  const clean = unquotePath(path.replace(/\t.*$/, ''));
  return clean === '/dev/null' ? clean : clean.replace(/^[ab]\//, '');
};

/** The two paths of a "diff --git" line; either may be C-quoted. */
function gitHeaderPaths(line: string): [string, string] | null {
  const quoted = /^diff --git ("(?:[^"\\]|\\.)*"|a\/\S+) ("(?:[^"\\]|\\.)*"|b\/\S+)$/.exec(line);
  if (quoted) return [stripPrefix(quoted[1]!), stripPrefix(quoted[2]!)];
  const plain = /^diff --git a\/(.+?) b\/(.+?)$/.exec(line);
  return plain ? [plain[1]!, plain[2]!] : null;
}

export function parsePatch(text: string): FileDiff[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const files: FileDiff[] = [];
  let file: FileDiff | null = null;
  let hunk: Hunk | null = null;
  let oldLine = 0;
  let newLine = 0;
  const start = (oldPath = '', newPath = '') => {
    file = { oldPath, newPath, status: 'modified', binary: false, added: 0, removed: 0, hunks: [] };
    files.push(file);
    hunk = null;
    return file;
  };
  // A hunk header counts the old and new lines that follow; a hunk that ends early is corrupt
  // (git apply refuses it), and reading on would show lines that are not there.
  const closeHunk = (h: Hunk) => {
    const seenOld = oldLine - h.oldStart;
    const seenNew = newLine - h.newStart;
    if (seenOld < h.oldLines || seenNew < h.newLines) {
      throw new ToolError(`The hunk "${h.header.slice(0, 60)}" promises ${h.oldLines} old and ${h.newLines} new line${h.newLines === 1 ? '' : 's'} but holds ${seenOld} and ${seenNew}; the patch is cut short or was edited by hand`);
    }
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const git = gitHeaderPaths(line);
    if (git) { if (hunk) closeHunk(hunk); start(git[0], git[1]); continue; }
    if (hunk && file) {
      const h: Hunk = hunk;
      const f: FileDiff = file;
      const remainingOld = h.oldStart + h.oldLines - oldLine;
      const remainingNew = h.newStart + h.newLines - newLine;
      if (line.startsWith('\\')) { h.lines.push({ kind: 'note', text: line.slice(2) }); continue; }
      if (remainingOld > 0 || remainingNew > 0) {
        const mark = line[0];
        if (mark === '+' && remainingNew > 0) { h.lines.push({ kind: 'add', text: line.slice(1), new: newLine++ }); f.added++; continue; }
        if (mark === '-' && remainingOld > 0) { h.lines.push({ kind: 'del', text: line.slice(1), old: oldLine++ }); f.removed++; continue; }
        // An empty line is a context line whose space an editor removed, unless it is the end of the text.
        const blank = line === '' && i < lines.length - 1;
        if ((mark === ' ' || blank) && remainingOld > 0 && remainingNew > 0) { h.lines.push({ kind: 'context', text: line.slice(1), old: oldLine++, new: newLine++ }); continue; }
        closeHunk(h);
      }
      hunk = null;
    }
    const range = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/.exec(line);
    if (range) {
      const f = file ?? start();
      hunk = { header: line, oldStart: Number(range[1]), oldLines: range[2] === undefined ? 1 : Number(range[2]), newStart: Number(range[3]), newLines: range[4] === undefined ? 1 : Number(range[4]), section: range[5] ?? '', lines: [] };
      f.hunks.push(hunk);
      oldLine = hunk.oldStart;
      newLine = hunk.newStart;
      continue;
    }
    if (line.startsWith('--- ') && lines[i + 1]?.startsWith('+++ ')) {
      const [from, to] = [stripPrefix(line.slice(4)), stripPrefix(lines[i + 1]!.slice(4))];
      const current = file as FileDiff | null;
      const f: FileDiff = current && current.hunks.length === 0 && !current.binary && (current.oldPath === '' || current.oldPath === from || from === '/dev/null' || current.oldPath === to) ? current : start();
      if (from !== '/dev/null') f.oldPath = from;
      if (to !== '/dev/null') f.newPath = to;
      if (from === '/dev/null') { f.status = 'added'; f.oldPath = to; }
      if (to === '/dev/null') { f.status = 'deleted'; f.newPath = from; }
      i++;
      continue;
    }
    if (!file) continue;
    const f: FileDiff = file;
    let m: RegExpExecArray | null;
    if ((m = /^new file mode (\d+)/.exec(line))) { f.status = 'added'; f.mode = m[1]; }
    else if ((m = /^deleted file mode (\d+)/.exec(line))) { f.status = 'deleted'; f.mode = m[1]; }
    else if ((m = /^rename from (.+)$/.exec(line))) { f.status = 'renamed'; f.oldPath = unquotePath(m[1]!); }
    else if ((m = /^rename to (.+)$/.exec(line))) f.newPath = unquotePath(m[1]!);
    else if ((m = /^copy from (.+)$/.exec(line))) { f.status = 'copied'; f.oldPath = unquotePath(m[1]!); }
    else if ((m = /^copy to (.+)$/.exec(line))) f.newPath = unquotePath(m[1]!);
    else if ((m = /^(?:similarity|dissimilarity) index (\d+%)/.exec(line))) f.similarity = m[1];
    else if (/^Binary files .* differ$/.test(line) || line === 'GIT binary patch') f.binary = true;
  }
  if (hunk) closeHunk(hunk);
  return files;
}

const fileName = (f: FileDiff) => (f.status === 'renamed' || f.status === 'copied' ? `${f.oldPath} → ${f.newPath}` : f.status === 'deleted' ? f.oldPath : f.newPath || f.oldPath);

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function htmlPage(files: FileDiff[], layout: string): string {
  const totals = files.reduce((t, f) => ({ added: t.added + f.added, removed: t.removed + f.removed }), { added: 0, removed: 0 });
  const num = (n?: number) => `<td class="n">${n ?? ''}</td>`;
  const body = files.map((f) => {
    const rows: string[] = [];
    for (const h of f.hunks) {
      rows.push(`<tr class="h"><td colspan="${layout === 'split' ? 4 : 3}">${escapeHtml(h.header)}</td></tr>`);
      if (layout === 'split') {
        // Pair runs of deletions with the additions that follow them.
        for (let i = 0; i < h.lines.length;) {
          const line = h.lines[i]!;
          if (line.kind === 'context' || line.kind === 'note') {
            rows.push(line.kind === 'note' ? `<tr class="h"><td colspan="4">\\ ${escapeHtml(line.text)}</td></tr>` : `<tr>${num(line.old)}<td class="c">${escapeHtml(line.text)}</td>${num(line.new)}<td class="c">${escapeHtml(line.text)}</td></tr>`);
            i++;
            continue;
          }
          const dels: Line[] = [];
          const adds: Line[] = [];
          while (h.lines[i]?.kind === 'del') dels.push(h.lines[i++]!);
          while (h.lines[i]?.kind === 'add') adds.push(h.lines[i++]!);
          for (let k = 0; k < Math.max(dels.length, adds.length); k++) {
            const [d, a] = [dels[k], adds[k]];
            rows.push(`<tr>${num(d?.old)}<td class="${d ? 'd' : 'e'}">${d ? escapeHtml(d.text) : ''}</td>${num(a?.new)}<td class="${a ? 'a' : 'e'}">${a ? escapeHtml(a.text) : ''}</td></tr>`);
          }
        }
      } else {
        for (const line of h.lines) {
          if (line.kind === 'note') { rows.push(`<tr class="h"><td colspan="3">\\ ${escapeHtml(line.text)}</td></tr>`); continue; }
          const cls = line.kind === 'add' ? 'a' : line.kind === 'del' ? 'd' : 'c';
          const sign = line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' ';
          rows.push(`<tr>${num(line.old)}${num(line.new)}<td class="${cls}">${sign}${escapeHtml(line.text)}</td></tr>`);
        }
      }
    }
    const badge = `<span class="s">${f.status}${f.similarity ? ` ${f.similarity}` : ''}</span>`;
    const content = f.binary ? '<p class="bin">Binary file; no text changes to show.</p>' : `<table>${rows.join('')}</table>`;
    return `<section><h2>${escapeHtml(fileName(f))} ${badge} <span class="plus">+${f.added}</span> <span class="minus">-${f.removed}</span></h2>${content}</section>`;
  }).join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Patch: ${files.length} file${files.length === 1 ? '' : 's'}</title>
<style>
body{font:14px/1.4 system-ui,sans-serif;margin:2rem;color:#1f2328;background:#fff}
h1{font-size:1.2rem}h2{font-size:.95rem;margin:0;padding:.5rem .75rem;background:#f6f8fa;border-bottom:1px solid #d0d7de;font-family:ui-monospace,Menlo,Consolas,monospace}
section{border:1px solid #d0d7de;border-radius:6px;margin:1rem 0;overflow:auto}
table{border-collapse:collapse;width:100%;font:12px/1.5 ui-monospace,Menlo,Consolas,monospace}
td{padding:0 .5rem;white-space:pre;vertical-align:top}td.n{color:#6e7781;text-align:right;width:1%;user-select:none;border-right:1px solid #eaeef2}
td.a{background:#e6ffec}td.d{background:#ffebe9}td.e{background:#f6f8fa}tr.h td{background:#ddf4ff;color:#57606a}
.s{font:600 11px system-ui;text-transform:uppercase;color:#57606a;margin-left:.5rem}.plus{color:#1a7f37}.minus{color:#cf222e}.bin{padding:.75rem;margin:0;color:#57606a}
</style></head><body>
<h1>${files.length} file${files.length === 1 ? '' : 's'} changed, <span class="plus">${totals.added} addition${totals.added === 1 ? '' : 's'}</span>, <span class="minus">${totals.removed} deletion${totals.removed === 1 ? '' : 's'}</span></h1>
${body}
</body></html>
`;
}

export const patchView: Engine = {
  id: 'patch-view',
  outputsFiles: true,
  // One row per diff line: wrapping a long line would hide where the next one starts.
  display: { pre: true },
  params: {
    input: { type: 'text', description: 'A unified diff or git patch: the output of git diff, git show, git format-patch or diff -u.', required: true },
    output: { type: 'enum', values: ['text', 'summary', 'html'], description: 'text lists every hunk with old and new line numbers; summary lists the files with their counts; html also makes a standalone page to open in a browser.', default: 'text' },
    layout: { type: 'enum', values: ['unified', 'split'], description: 'For html: one column, or old and new side by side.', default: 'unified' },
  },
  run({ input, output, layout }) {
    const files = parsePatch(input);
    if (files.length === 0 || files.every((f) => f.hunks.length === 0 && !f.binary && f.status === 'modified')) {
      throw new ToolError('No changes found: paste a unified diff, with --- and +++ lines and @@ hunk headers');
    }
    const added = files.reduce((sum, f) => sum + f.added, 0);
    const removed = files.reduce((sum, f) => sum + f.removed, 0);
    const summary = [`${files.length} file${files.length === 1 ? '' : 's'} changed, +${added} -${removed}`, ...files.map((f) => `  ${f.status.padEnd(8)} +${String(f.added).padEnd(4)} -${String(f.removed).padEnd(4)} ${fileName(f)}${f.binary ? ' (binary)' : ''}`)].join('\n');
    const data = { files: files.map((f) => ({ path: fileName(f), oldPath: f.oldPath, newPath: f.newPath, status: f.status, binary: f.binary, added: f.added, removed: f.removed, hunks: f.hunks.length })), added, removed };
    if (output === 'summary') return { text: summary, data };
    if (output === 'html') {
      const page = htmlPage(files, layout);
      return { text: summary, data, files: [{ name: 'patch.html', type: 'text/html', bytes: new TextEncoder().encode(page) }] };
    }
    const width = String(maxOf(files.flatMap((f) => f.hunks.flatMap((h) => [h.oldStart + h.oldLines, h.newStart + h.newLines])), 1)).length;
    const pad = (n?: number) => (n === undefined ? ' '.repeat(width) : String(n).padStart(width));
    const blocks = files.map((f) => {
      const head = `${fileName(f)} (${f.status}${f.similarity ? ` ${f.similarity}` : ''}) +${f.added} -${f.removed}`;
      if (f.binary) return `${head}\n  binary file`;
      const hunks = f.hunks.map((h) => [h.header, ...h.lines.map((l) => (l.kind === 'note' ? `${' '.repeat(width * 2 + 2)}\\ ${l.text}` : `${pad(l.old)} ${pad(l.new)} ${l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' '}${l.text}`))].join('\n'));
      return [head, ...hunks].join('\n');
    });
    return { text: `${summary}\n\n${blocks.join('\n\n')}`, data };
  },
};
