import { ToolError, type Engine } from '../../registry.ts';

// HTML formatter. It cuts the source into items (tags, comments, text, and whole elements whose content
// must stay as written) separated by gaps of whitespace. A gap may be rewritten only where default CSS
// makes whitespace invisible: next to a block-level box, or inside an element whose content ignores
// whitespace between children (table rows, select options, head). Everything else is copied byte for
// byte. The output is analysed again and must give the same items and the same untouchable gaps.

const SPACE = /[\t\n\f\r ]/;
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr', 'keygen', 'basefont', 'bgsound', 'frame', 'image']);
/** Elements whose default display is block-level (block, list-item, table parts, or hidden head content). */
const BLOCK = new Set(('address article aside blockquote body caption center col colgroup dd details dialog dir div dl dt fieldset figcaption figure footer form frameset h1 h2 h3 h4 h5 h6 head header hgroup hr html legend li listing main menu nav ol p plaintext pre search section summary table tbody td tfoot th thead tr ul xmp').split(' '));
const TABLE_PARTS = new Set(['caption', 'col', 'colgroup', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr']);
/** Elements that create no box with default CSS; whitespace may be judged as if they were absent. */
const HIDDEN = new Set(['script', 'style', 'template', 'link', 'meta', 'base', 'title']);
/** Elements whose content model ignores whitespace between child elements. */
const WS_CONTAINERS = new Set(['html', 'head', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'colgroup', 'select', 'datalist', 'optgroup', 'frameset']);
const RAW_TEXT = new Set(['script', 'style', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript', 'textarea', 'title']);
/** Elements kept exactly as written, content and all. */
const KEEP = new Set(['pre', 'listing', 'svg', 'math', 'template', 'plaintext']);
const HEAD_CONTENT = new Set(['html', 'head', 'body', 'base', 'link', 'meta', 'style', 'title', 'script', 'noscript', 'template']);
const SCOPE = new Set(['applet', 'caption', 'html', 'table', 'td', 'th', 'marquee', 'object', 'template']);
const TABLE_SCOPE = new Set(['html', 'table', 'template']);
const P_CLOSERS = new Set(('address article aside blockquote center details dialog dir div dl fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr main menu nav ol p pre listing search section summary table ul li dd dt plaintext xmp').split(' '));
const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

type ItemKind = 'start' | 'end' | 'text' | 'comment' | 'doctype' | 'element' | 'rest';
interface Item { kind: ItemKind; raw: string; name: string; /** Runs to the end of the input without being closed. */ unclosed?: boolean }

const isLetter = (c: string | undefined) => c !== undefined && /[A-Za-z]/.test(c);

/** End of a start or end tag beginning at `at`, following the tokenizer's attribute rules; -1 at end of input. */
function tagEnd(html: string, at: number): number {
  let i = at + 1;
  while (i < html.length && !SPACE.test(html[i]!) && html[i] !== '/' && html[i] !== '>') i++;
  for (;;) {
    while (i < html.length && (SPACE.test(html[i]!) || html[i] === '/')) i++;
    if (i >= html.length) return -1;
    if (html[i] === '>') return i + 1;
    i++; // the first character of a name may be "="
    while (i < html.length && !SPACE.test(html[i]!) && !'/>='.includes(html[i]!)) i++;
    while (i < html.length && SPACE.test(html[i]!)) i++;
    if (html[i] !== '=') continue;
    i++;
    while (i < html.length && SPACE.test(html[i]!)) i++;
    const q = html[i];
    if (q === '"' || q === "'") {
      const close = html.indexOf(q, i + 1);
      if (close < 0) return -1;
      i = close + 1;
    } else {
      while (i < html.length && !SPACE.test(html[i]!) && html[i] !== '>') i++;
    }
  }
}

const tagName = (raw: string) => {
  const m = /^<\/?([^\t\n\f\r />]*)/.exec(raw);
  return (m?.[1] ?? '').replace(/[A-Z]+/g, (s) => s.toLowerCase());
};

/** Where a raw-text element's content ends: the index of its end tag, or -1. */
function rawEnd(lower: string, from: number, name: string): number {
  const endTag = (at: number, tag: string) => lower.startsWith(tag, at) && /[\t\n\f\r />]/.test(lower[at + tag.length] ?? '');
  if (name !== 'script') {
    for (let i = lower.indexOf(`</${name}`, from); i >= 0; i = lower.indexOf(`</${name}`, i + 1)) if (endTag(i, `</${name}`)) return i;
    return -1;
  }
  let state: 'data' | 'escaped' | 'double' = 'data';
  for (let i = from; i < lower.length; i++) {
    if (lower[i] === '<') {
      if (state === 'data' && lower.startsWith('<!--', i)) { state = 'escaped'; i += 1; }
      else if (state === 'escaped' && endTag(i, '<script')) { state = 'double'; i += 6; }
      else if (endTag(i, '</script')) {
        if (state !== 'double') return i;
        state = 'escaped';
        i += 7;
      }
    } else if (state !== 'data' && lower.startsWith('-->', i)) { state = 'data'; i += 2; }
  }
  return -1;
}

function commentEnd(html: string, at: number): number {
  const body = at + 4;
  if (html[body] === '>') return body + 1;
  if (html.startsWith('->', body)) return body + 2;
  const plain = html.indexOf('-->', body);
  const bang = html.indexOf('--!>', body);
  if (plain < 0 && bang < 0) return html.length;
  return bang < 0 || (plain >= 0 && plain < bang) ? plain + 3 : bang + 4;
}

/** One markup token at `i` (which holds "<"), or null when "<" is just text. */
function markup(html: string, i: number, foreign: boolean): { kind: ItemKind; end: number } | null {
  const next = html[i + 1];
  if (html.startsWith('<!--', i)) return { kind: 'comment', end: commentEnd(html, i) };
  if (foreign && html.startsWith('<![CDATA[', i)) {
    const close = html.indexOf(']]>', i);
    return { kind: 'comment', end: close < 0 ? html.length : close + 3 };
  }
  if (next === '!' || next === '?' || (next === '/' && !isLetter(html[i + 2]))) {
    if (html.startsWith('</>', i)) return { kind: 'comment', end: i + 3 };
    const close = html.indexOf('>', i);
    const end = close < 0 ? html.length : close + 1;
    return { kind: /^<!doctype/i.test(html.slice(i, i + 9)) ? 'doctype' : 'comment', end };
  }
  if (isLetter(next) || (next === '/' && isLetter(html[i + 2]))) {
    const end = tagEnd(html, next === '/' ? i + 1 : i);
    return end < 0 ? { kind: 'rest', end: html.length } : { kind: next === '/' ? 'end' : 'start', end };
  }
  return null;
}

/** Where an element kept as written ends (after its end tag), counting nested elements of the same name. */
function keptEnd(html: string, lower: string, from: number, name: string): number | null {
  const foreign = name === 'svg' || name === 'math';
  let depth = 1;
  let boundaries = 0;
  let i = from;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) return null;
    const m = markup(html, lt, foreign);
    if (!m) { i = lt + 1; continue; }
    if (m.kind === 'rest') return null;
    const raw = html.slice(lt, m.end);
    const tag = tagName(raw);
    i = m.end;
    if (m.kind === 'start') {
      if (tag === name) depth++;
      else if (SCOPE.has(tag) && !foreign) boundaries++;
      if (!foreign && tag === 'plaintext') return null;
      if (!foreign && RAW_TEXT.has(tag)) {
        const end = rawEnd(lower, i, tag);
        if (end < 0) return null;
        i = end;
      }
    } else if (m.kind === 'end') {
      if (tag === name && boundaries === 0 && --depth === 0) return m.end;
      if (SCOPE.has(tag) && !foreign && boundaries > 0) boundaries--;
    }
  }
  return null;
}

function tokenize(html: string, keep: Set<string>): Item[] {
  const items: Item[] = [];
  const lower = html.replace(/[A-Z]+/g, (s) => s.toLowerCase());
  let text = '';
  const flush = () => { if (text) items.push({ kind: 'text', raw: text, name: '' }); text = ''; };
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) { text += html.slice(i); break; }
    text += html.slice(i, lt);
    const m = markup(html, lt, false);
    if (!m) { text += '<'; i = lt + 1; continue; }
    flush();
    const raw = html.slice(lt, m.end);
    const name = m.kind === 'start' || m.kind === 'end' ? tagName(raw) : '';
    i = m.end;
    if (m.kind === 'start') {
      const styled = /white-space/i.test(raw) || /\sxml:space\s*=/i.test(raw);
      let end: number | null | undefined;
      if (name === 'plaintext') end = null;
      else if (RAW_TEXT.has(name)) {
        const close = rawEnd(lower, i, name);
        const closeEnd = close < 0 ? -1 : tagEnd(html, close + 1);
        end = closeEnd < 0 ? null : closeEnd;
      } else if ((keep.has(name) || styled) && !VOID.has(name)) end = keptEnd(html, lower, i, name);
      if (end !== undefined) {
        items.push({ kind: 'element', raw: html.slice(lt, end ?? html.length), name, unclosed: end === null });
        i = end ?? html.length;
        continue;
      }
    }
    const closed = raw.startsWith('<!--') ? /--!?>$/.test(raw) || raw === '<!-->' || raw === '<!--->' : raw.endsWith('>');
    items.push({ kind: m.kind, raw, name, unclosed: m.kind === 'rest' || (m.end === html.length && !closed) });
  }
  flush();
  return items;
}

interface Analysis {
  items: Item[];
  /** gaps[k] is the whitespace before items[k]; gaps[items.length] is the trailing whitespace. */
  gaps: string[];
  free: boolean[];
  indent: number[];
  /** The gap lies between a tag and the text it opens or closes. */
  tight: boolean[];
}

function analyse(html: string, inline: Set<string>, keep: Set<string>): Analysis {
  // Split text into leading whitespace, content and trailing whitespace.
  const items: Item[] = [];
  const gaps: string[] = [''];
  for (const token of tokenize(html, keep)) {
    if (token.kind !== 'text') { items.push(token); gaps.push(''); continue; }
    // Found by scanning from both ends: a lazy regex for this takes time quadratic in the text.
    const raw = token.raw;
    const space = (c: string | undefined) => c === ' ' || c === '\t' || c === '\n' || c === '\f' || c === '\r';
    let start = 0;
    let end = raw.length;
    while (start < end && space(raw[start])) start++;
    while (end > start && space(raw[end - 1])) end--;
    gaps[gaps.length - 1] += raw.slice(0, start);
    if (end > start) { items.push({ kind: 'text', raw: raw.slice(start, end), name: '' }); gaps.push(''); }
    gaps[gaps.length - 1] += raw.slice(end);
  }
  const m = items.length;
  const isBlockName = (name: string) => BLOCK.has(name) && !inline.has(name);

  // Walk the items with a model of the open elements, to judge which tags really make block boundaries.
  const block = new Array<boolean>(m).fill(false);
  const hidden = items.map((item) => item.kind === 'comment' || ((item.kind === 'element' || item.kind === 'start') && HIDDEN.has(item.name)));
  const parentBefore: string[] = [];
  const depthBefore: number[] = [];
  // indentAt[k]: nesting depth of items[k] once implied end tags are applied.
  const depthAfter: number[] = [];
  const indentAt: number[] = [];
  const textInTable: boolean[] = [];
  // inOption[k]: items[k] comes while an <option> of a select or datalist is the open element.
  const inOption: boolean[] = [];
  const stack: string[] = [];
  let bodyContent = false;
  const closeTo = (name: string, scope: Set<string>, extra: string[] = []): boolean => {
    for (let j = stack.length - 1; j >= 0; j--) {
      const open = stack[j]!;
      if (open === name) { stack.length = j; return true; }
      if (scope.has(open) || extra.includes(open)) return false;
    }
    return false;
  };
  const closeAny = (names: string[], scope: Set<string>, stopAt: string[]) => {
    for (let j = stack.length - 1; j >= 0; j--) {
      const open = stack[j]!;
      if (names.includes(open)) { stack.length = j; return; }
      if (scope.has(open) || stopAt.includes(open)) return;
    }
  };
  const onlyClosingAfter = (k: number) => items.slice(k + 1).every((item) => item.kind === 'comment' || (item.kind === 'end' && (item.name === 'body' || item.name === 'html')));

  for (let k = 0; k < m; k++) {
    const item = items[k]!;
    const name = item.name;
    parentBefore.push(stack[stack.length - 1] ?? '');
    depthBefore.push(stack.length);
    inOption.push(stack[stack.length - 1] === 'option' && (stack.includes('select') || stack.includes('datalist')));
    textInTable.push(item.kind === 'text' && ['table', 'thead', 'tbody', 'tfoot', 'tr'].includes(stack[stack.length - 1] ?? ''));
    if (item.kind === 'text' || item.kind === 'rest') bodyContent = true;
    else if (item.kind === 'doctype') { block[k] = !bodyContent; hidden[k] = bodyContent; }
    else if (item.kind === 'element') {
      if (!HEAD_CONTENT.has(name)) bodyContent = true;
      block[k] = isBlockName(name);
    } else if (item.kind === 'start') {
      if (name === 'html' || name === 'head' || name === 'body') {
        if (!bodyContent && !stack.includes(name)) {
          if (name === 'body') closeTo('head', TABLE_SCOPE);
          stack.push(name);
          block[k] = !inline.has(name);
        }
      } else {
        if (!HEAD_CONTENT.has(name)) bodyContent = true;
        const tablePart = TABLE_PARTS.has(name);
        if (tablePart && !stack.includes('table')) {
          // Outside a table the parser drops these tags; they make no box.
        } else {
          if (P_CLOSERS.has(name)) closeTo('p', SCOPE, ['button']);
          if (HEADINGS.has(name) && HEADINGS.has(stack[stack.length - 1] ?? '')) stack.pop();
          if (name === 'li') closeAny(['li'], SCOPE, ['ul', 'ol']);
          if (name === 'dd' || name === 'dt') closeAny(['dd', 'dt'], SCOPE, ['dl']);
          if (name === 'option' && stack[stack.length - 1] === 'option') stack.pop();
          if (name === 'optgroup') { if (stack[stack.length - 1] === 'option') stack.pop(); if (stack[stack.length - 1] === 'optgroup') stack.pop(); }
          if (name === 'tr') closeAny(['tr'], TABLE_SCOPE, ['tbody', 'thead', 'tfoot']);
          if (name === 'td' || name === 'th') closeAny(['td', 'th'], TABLE_SCOPE, ['tr']);
          if (name === 'thead' || name === 'tbody' || name === 'tfoot') closeAny(['thead', 'tbody', 'tfoot'], TABLE_SCOPE, []);
          if ((name === 'rt' || name === 'rp') && ['rt', 'rp'].includes(stack[stack.length - 1] ?? '')) stack.pop();
          if (name === 'a' || name === 'button' || name === 'nobr') closeTo(name, SCOPE);
          block[k] = isBlockName(name);
          indentAt[k] = stack.length;
          if (!VOID.has(name)) stack.push(name);
        }
      }
    } else if (item.kind === 'end') {
      if (name === 'body' || name === 'html') {
        if (onlyClosingAfter(k) && stack.includes(name)) { stack.length = stack.indexOf(name); block[k] = !inline.has(name); }
      } else if (name === 'head') {
        if (!bodyContent && closeTo('head', TABLE_SCOPE)) block[k] = true;
      } else {
        const scope = TABLE_PARTS.has(name) || name === 'table' ? TABLE_SCOPE : SCOPE;
        const extra = name === 'p' ? ['button'] : name === 'li' ? ['ul', 'ol'] : [];
        if (closeTo(name, scope, extra)) { block[k] = isBlockName(name); indentAt[k] = stack.length; }
      }
    }
    if (item.kind === 'end' && block[k]) indentAt[k] = stack.length;
    depthAfter.push(stack.length);
  }
  parentBefore.push(stack[stack.length - 1] ?? '');

  const free: boolean[] = [];
  const indent: number[] = [];
  const tight: boolean[] = [];
  for (let k = 0; k <= m; k++) {
    let left = k - 1;
    while (left >= 0 && hidden[left]) left--;
    let right = k;
    while (right < m && hidden[right]) right++;
    const L = left >= 0 ? items[left]! : undefined;
    const R = right < m ? items[right]! : undefined;
    let ok = (left >= 0 && block[left]!) || (right < m && block[right]!);
    if (!ok && WS_CONTAINERS.has(parentBefore[k]!) && L?.kind !== 'text' && R?.kind !== 'text' && L?.kind !== 'rest' && R?.kind !== 'rest' && (L || R)) ok = true;
    // An option's label drops whitespace at its ends, so text in an option may be followed by a line break
    // before the next tag that ends it (another <option>, </select>) when its own end tag was left out.
    if (!ok && L?.kind === 'text' && left === k - 1 && inOption[k] && R && (R.kind === 'start' || (R.kind === 'end' && R.name !== 'option'))) ok = true;
    // Text directly inside a table is moved out of it by the parser, whitespace and all.
    if ((k > 0 && textInTable[k - 1]) || (k < m && textInTable[k])) ok = false;
    if (k > 0 && items[k - 1]!.unclosed) ok = false;
    free.push(ok);
    indent.push(k < m ? indentAt[k] ?? depthBefore[k]! : 0);
    // Keep an inline run tight against its block (<p>text</p>) when it was written that way. An end tag
    // that also closes elements whose end tags were left out (<li>b</ul>) goes on its own line instead.
    tight.push(k > 0 && k < m && ((items[k - 1]!.kind === 'start' && items[k]!.kind === 'text') || (items[k - 1]!.kind === 'text' && items[k]!.kind === 'end' && parentBefore[k] === items[k]!.name)));
  }
  return { items, gaps, free, indent, tight };
}

const canonical = (a: Analysis) => a.items.map((item, k) => [a.free[k] ? '' : a.gaps[k], item.raw]).flat().concat(a.free[a.items.length] ? '' : a.gaps[a.items.length]!);

function names(list: string, what: string): Set<string> {
  const out = new Set<string>();
  for (const name of list.split(/[\s,]+/).filter(Boolean)) {
    if (!/^[A-Za-z][A-Za-z0-9-]*$/.test(name)) throw new ToolError(`"${what}" must list tag names separated by commas or spaces; "${name}" is not a tag name`);
    out.add(name.toLowerCase());
  }
  return out;
}

export function formatHtml(html: string, options: { indent: number; inline: string; preserve: string }) {
  const inline = names(options.inline, 'inline');
  const keep = new Set([...KEEP, ...names(options.preserve, 'preserve')]);
  const a = analyse(html, inline, keep);
  const unit = ' '.repeat(options.indent);
  const m = a.items.length;
  let out = '';
  let changed = 0;
  for (let k = 0; k <= m; k++) {
    const gap = a.gaps[k]!;
    let next = gap;
    if (a.free[k]) {
      if (k === 0) next = '';
      else if (k === m) next = '\n';
      else if (gap === '' && a.tight[k]) next = '';
      else next = `${(gap.match(/\n/g)?.length ?? 0) >= 2 ? '\n\n' : '\n'}${unit.repeat(a.indent[k]!)}`;
    }
    if (next !== gap) changed++;
    out += next;
    if (k < m) out += a.items[k]!.raw;
  }
  const again = analyse(out, inline, keep);
  const before = canonical(a);
  const after = canonical(again);
  const at = before.findIndex((part, i) => part !== after[i]);
  if (at >= 0 || before.length !== after.length) throw new Error('html-formatter: internal error, the output does not re-read as the same markup; the input was not changed');
  return { text: out, gapsChanged: changed, keptElements: a.items.filter((item) => item.kind === 'element').length };
}

export const htmlFormat: Engine = {
  id: 'html-format',
  params: {
    input: { type: 'text', description: 'HTML: a document or a block-level fragment.', required: true },
    indent: { type: 'number', description: 'Spaces per nesting level (1-8).', default: 2 },
    inline: { type: 'string', description: 'Extra tag names your CSS displays inline (comma or space separated); whitespace next to them is left as written.', default: '' },
    preserve: { type: 'string', description: 'Tag names whose elements are copied exactly as written, content included (pre, textarea, script, style, svg, math and template always are).', default: '' },
  },
  run({ input, indent, inline, preserve }) {
    if (!Number.isInteger(indent) || indent < 1 || indent > 8) throw new ToolError('"indent" must be a whole number from 1 to 8');
    const result = formatHtml(input, { indent, inline, preserve });
    return { text: result.text, data: { gapsChanged: result.gapsChanged, elementsKeptAsWritten: result.keptElements } };
  },
};
