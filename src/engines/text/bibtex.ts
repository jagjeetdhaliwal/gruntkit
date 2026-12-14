// BibTeX: read entries (with @string abbreviations, # joins and nested braces), write
// them back tidily, or turn them into a reference list with the citation styles of
// citation.ts. Nothing is looked up online; fields are used as they are.
import { ToolError, type Engine } from '../../registry.ts';
import { STYLES, type Fields, type Italic, type Person, type When } from '../everyday/citation.ts';

export interface BibEntry { type: string; key: string; fields: [string, string][] }
interface Parsed { entries: BibEntry[]; strings: [string, string][]; preambles: string[]; comments: number }

const MONTH_MACROS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Read a .bib file. Field values keep their braces inside but lose the outer delimiters; macros are expanded. */
export function parseBibtex(source: string): Parsed {
  const out: Parsed = { entries: [], strings: [], preambles: [], comments: 0 };
  const macros = new Map<string, string>(MONTH_MACROS.map((m, i) => [m, String(i + 1)]));
  let i = 0;
  const n = source.length;
  const lineAt = (at: number) => source.slice(0, at).split('\n').length;
  const fail = (message: string, at: number): never => { throw new ToolError(`Line ${lineAt(at)}: ${message}`); };
  const skipSpace = () => { while (i < n && /\s/.test(source[i]!)) i++; };
  const readName = () => {
    const start = i;
    while (i < n && /[^\s,={}()"#%]/.test(source[i]!)) i++;
    return source.slice(start, i);
  };
  const readBraced = () => {
    const start = i;
    let depth = 0;
    for (; i < n; i++) {
      const ch = source[i];
      if (ch === '\\') { i++; continue; }
      if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) { i++; return source.slice(start + 1, i - 1); }
    }
    return fail('a { is never closed', start);
  };
  const readQuoted = () => {
    const start = i++;
    let depth = 0;
    for (; i < n; i++) {
      const ch = source[i];
      if (ch === '\\') { i++; continue; }
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      else if (ch === '"' && depth === 0) { i++; return source.slice(start + 1, i - 1); }
    }
    return fail('a " is never closed', start);
  };
  const readValue = () => {
    const parts: string[] = [];
    for (;;) {
      skipSpace();
      const ch = source[i];
      if (ch === '{') parts.push(readBraced());
      else if (ch === '"') parts.push(readQuoted());
      else {
        const start = i;
        const word = readName();
        if (word === '') fail('a field value is missing', start);
        parts.push(/^\d+$/.test(word) ? word : macros.get(word.toLowerCase()) ?? fail(`"${word}" is not a number and no @string defines it`, start));
      }
      skipSpace();
      if (source[i] === '#') { i++; continue; }
      return parts.join('');
    }
  };
  while (i < n) {
    const at = source.indexOf('@', i);
    if (at < 0) break;
    i = at + 1;
    skipSpace();
    const type = readName().toLowerCase();
    skipSpace();
    const open = source[i];
    if (open !== '{' && open !== '(') { if (type === '') continue; fail(`@${type} must be followed by { or (`, i); }
    const close = open === '{' ? '}' : ')';
    i++;
    if (type === 'comment') { i--; if (open === '{') readBraced(); else i = source.indexOf(')', i) + 1 || n; out.comments++; continue; }
    if (type === 'preamble') { skipSpace(); out.preambles.push(readValue()); skipSpace(); if (source[i] === close) i++; continue; }
    if (type === 'string') {
      skipSpace();
      const name = readName();
      skipSpace();
      if (source[i] !== '=') fail(`@string ${name} has no =`, i);
      i++;
      const value = readValue();
      macros.set(name.toLowerCase(), value);
      out.strings.push([name, value]);
      skipSpace();
      if (source[i] === close) i++;
      continue;
    }
    skipSpace();
    const keyStart = i;
    while (i < n && source[i] !== ',' && source[i] !== close && !/\s/.test(source[i]!)) i++;
    const key = source.slice(keyStart, i);
    skipSpace();
    // "@book{b2 title=..." forgets the comma after the key; say so rather than blame a closing brace.
    if (i < n && source[i] !== ',' && source[i] !== close) fail(`entry ${key || type} needs a comma after its key`, i);
    const fields: [string, string][] = [];
    while (i < n && source[i] === ',') {
      i++;
      skipSpace();
      if (source[i] === close) break;
      const nameAt = i;
      const name = readName().toLowerCase();
      if (name === '') fail(`entry ${key || type} has a field without a name`, nameAt);
      skipSpace();
      if (source[i] !== '=') fail(`field "${name}" in ${key} has no =`, i);
      i++;
      fields.push([name, readValue().replace(/\s+/g, ' ').trim()]);
      skipSpace();
    }
    if (source[i] !== close) fail(`entry ${key || type} is not closed with ${close}`, i);
    i++;
    out.entries.push({ type, key, fields });
  }
  return out;
}

// ---------------------------------------------------------------- LaTeX to Unicode

const ACCENTS: Record<string, string> = { "'": '́', '`': '̀', '^': '̂', '"': '̈', '~': '̃', '=': '̄', '.': '̇', u: '̆', v: '̌', H: '̋', c: '̧', k: '̨', r: '̊', d: '̣', b: '̱' };
const SYMBOLS: Record<string, string> = { ss: 'ß', o: 'ø', O: 'Ø', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', aa: 'å', AA: 'Å', l: 'ł', L: 'Ł', i: 'ı', j: 'ȷ', dag: '†', S: '§', P: '¶', copyright: '©', textregistered: '®', texttrademark: '™', ldots: '…', dots: '…', textendash: '–', textemdash: '—', textquoteleft: '‘', textquoteright: '’', LaTeX: 'LaTeX', TeX: 'TeX' };

/** Turn the LaTeX used in .bib files into plain Unicode text: accents, escapes, dashes and font commands. */
export function latexToText(value: string): string {
  let s = value;
  // Accents written \'e, \'{e}, {\'e} or \c{c}.
  s = s.replace(/\\([`'^"~=.]|[uvHckrdb](?=[{\s]))\s*(?:\{\s*(\\?[A-Za-z])\s*\}|(\\?[A-Za-z]))/g, (_, accent: string, a?: string, b?: string) => {
    const base = (a ?? b ?? '').replace(/^\\([ij])$/, '$1');
    return `${base}${ACCENTS[accent] ?? ''}`.normalize('NFC');
  });
  s = s.replace(/\\([A-Za-z]+)\b\s?(?:\{\})?/g, (whole, name: string) => (name in SYMBOLS ? SYMBOLS[name]! : whole));
  s = s.replace(/\\(?:textit|emph|textbf|textsc|textrm|textsf|texttt|mathrm|mbox|text|url)\s*\{/g, '{');
  s = s.replace(/\\([&%$#_{}])/g, '$1');
  s = s.replace(/---/g, '—').replace(/--/g, '–').replace(/``|''/g, '"').replace(/~/g, ' ');
  s = s.replace(/[{}]/g, '');
  return s.replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------- names

/** Split an author field on " and " outside braces. */
function splitNames(field: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < field.length; i++) {
    const ch = field[i];
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    else if (depth === 0 && /\s/.test(ch!) && /^\s+and\s+/i.test(field.slice(i))) {
      parts.push(field.slice(start, i));
      i += /^\s+and\s+/i.exec(field.slice(i))![0].length - 1;
      start = i + 1;
    }
  }
  parts.push(field.slice(start));
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** A BibTeX name as family and given names: "Knuth, Donald E.", "Donald E. Knuth", "{World Health Organization}". */
export function readName(raw: string): Person | undefined {
  const name = raw.trim();
  if (name.toLowerCase() === 'others') return undefined;
  if (/^\{[^{}]*\}$/.test(name)) return { family: latexToText(name), given: '', org: true };
  const commas = name.split(/,(?![^{]*\})/).map((p) => p.trim());
  if (commas.length >= 2) {
    // "von Last, Jr, First" or "von Last, First"
    const given = commas.length >= 3 ? commas[2]! : commas[1]!;
    const family = commas.length >= 3 ? `${commas[0]}, ${commas[1]}` : commas[0]!;
    return { family: latexToText(family), given: latexToText(given), org: false };
  }
  const words = name.split(/\s+(?![^{]*\})/);
  if (words.length === 1) return { family: latexToText(words[0]!), given: '', org: false };
  // The family name starts at the first lower-case particle ("van", "de la") or is the last word.
  let at = words.findIndex((w, k) => k > 0 && k < words.length - 1 && /^[a-z]/.test(w));
  if (at < 0) at = words.length - 1;
  return { family: latexToText(words.slice(at).join(' ')), given: latexToText(words.slice(0, at).join(' ')), org: false };
}

// ---------------------------------------------------------------- tidy output

const FIELD_ORDER = ['author', 'editor', 'title', 'booktitle', 'journal', 'year', 'month', 'volume', 'number', 'pages', 'edition', 'publisher', 'institution', 'school', 'organization', 'address', 'series', 'chapter', 'howpublished', 'doi', 'isbn', 'issn', 'url', 'urldate', 'note'];
const fieldRank = (name: string) => { const k = FIELD_ORDER.indexOf(name); return k < 0 ? FIELD_ORDER.length : k; };

function tidyEntry(entry: BibEntry, sortFields: boolean): string {
  const fields = sortFields ? [...entry.fields].sort((a, b) => fieldRank(a[0]) - fieldRank(b[0]) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)) : entry.fields;
  const width = Math.max(0, ...fields.map(([name]) => name.length));
  // A month number goes back to its macro (jan, feb, ...), which is written without braces.
  const body = fields.map(([name, value]) => `  ${name.padEnd(width)} = ${name === 'month' && MONTH_MACROS[Number(value) - 1] && /^\d+$/.test(value) ? MONTH_MACROS[Number(value) - 1] : `{${value}}`}`);
  return `@${entry.type}{${entry.key}${body.length ? `,\n${body.join(',\n')}` : ''}\n}`;
}

// ---------------------------------------------------------------- reference list

const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

function readMonth(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const text = value.trim().toLowerCase();
  if (/^\d{1,2}$/.test(text) && Number(text) >= 1 && Number(text) <= 12) return Number(text);
  const k = MONTH_NAMES.findIndex((m) => m.startsWith(text.slice(0, 3)) && text.length >= 3);
  return k >= 0 ? k + 1 : undefined;
}

const ORDINAL_WORDS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
function readEdition(value: string | undefined): number {
  if (!value) return 0;
  const text = latexToText(value).toLowerCase();
  const digits = /^(\d+)/.exec(text);
  if (digits) return Number(digits[1]);
  const k = ORDINAL_WORDS.indexOf(text.replace(/\s*edition$/, ''));
  return k >= 0 ? k + 1 : 0;
}

const JOURNAL_LIKE = new Set(['article', 'inproceedings', 'conference', 'incollection', 'inbook']);
const BOOK_LIKE = new Set(['book', 'booklet', 'manual', 'techreport', 'phdthesis', 'mastersthesis', 'thesis', 'proceedings', 'report']);

function toFields(entry: BibEntry, style: string, escape: (t: string) => string): Fields {
  const get = (name: string) => entry.fields.find(([k]) => k === name)?.[1];
  const text = (name: string) => escape(latexToText(get(name) ?? ''));
  const people = splitNames(get('author') ?? get('editor') ?? '').map(readName).filter((p): p is Person => p !== undefined)
    .map((p) => ({ ...p, family: escape(p.family), given: escape(p.given) }));
  const url = text('url');
  const kind = JOURNAL_LIKE.has(entry.type) ? 'journal' : BOOK_LIKE.has(entry.type) ? 'book' : url ? 'website' : 'book';
  const year = /\d{4}/.exec(get('year') ?? get('date') ?? '');
  const month = readMonth(get('month') ?? /^\d{4}-(\d{2})/.exec(get('date') ?? '')?.[1]);
  const date: When | undefined = year ? { year: Number(year[0]), ...(month ? { month } : {}) } : undefined;
  const urldate = /^(\d{4})-(\d{2})-(\d{2})/.exec(get('urldate') ?? '');
  return {
    style, type: kind, people, title: text('title'),
    container: text('journal') || text('booktitle') || text('howpublished'),
    publisher: text('publisher') || text('institution') || text('school') || text('organization'),
    place: text('address') || text('location'),
    date, edition: readEdition(get('edition')), volume: text('volume'), issue: text('number'),
    pages: text('pages'), doi: text('doi'), url,
    accessed: urldate ? { year: Number(urldate[1]), month: Number(urldate[2]), day: Number(urldate[3]) } : undefined,
  };
}

export const bibtexFormatter: Engine = {
  id: 'bibtex-formatter',
  params: {
    input: { type: 'text', required: true, description: 'BibTeX entries, such as the contents of a .bib file or entries copied from Google Scholar.' },
    output: { type: 'enum', values: ['tidy', 'apa', 'mla', 'chicago', 'harvard'], default: 'tidy', description: 'tidy writes clean BibTeX (lower-case names, aligned =, braces, fields in a usual order); apa, mla, chicago and harvard write a reference list in that style.' },
    sort: { type: 'enum', values: ['none', 'key', 'author', 'year'], default: 'none', description: 'Order of tidy entries: as given, by citation key, by first author, or by year. Reference lists are always alphabetical.' },
    format: { type: 'enum', values: ['text', 'markdown', 'html'], default: 'text', description: 'For reference lists: plain text, Markdown with *italics*, or HTML with <i>italics</i>.' },
  },
  run({ input, output, sort, format }) {
    const parsed = parseBibtex(String(input));
    if (parsed.entries.length === 0) throw new ToolError('No BibTeX entries found; each starts with @article{, @book{ or similar');
    const seen = new Map<string, number>();
    for (const entry of parsed.entries) seen.set(entry.key, (seen.get(entry.key) ?? 0) + 1);
    const duplicates = [...seen].filter(([, count]) => count > 1).map(([key]) => key);
    const noKey = parsed.entries.filter((e) => e.key === '').length;
    const warnings = [
      duplicates.length ? `Duplicate keys: ${duplicates.join(', ')}.` : '',
      noKey ? `${noKey} entr${noKey === 1 ? 'y has' : 'ies have'} no citation key.` : '',
    ].filter(Boolean);
    if (output === 'tidy') {
      const firstAuthor = (e: BibEntry) => latexToText(readName(splitNames(e.fields.find(([k]) => k === 'author')?.[1] ?? '')[0] ?? '')?.family ?? '').toLowerCase();
      const yearOf = (e: BibEntry) => e.fields.find(([k]) => k === 'year')?.[1] ?? '';
      const entries = [...parsed.entries];
      const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
      if (sort === 'key') entries.sort((a, b) => cmp(a.key.toLowerCase(), b.key.toLowerCase()));
      else if (sort === 'author') entries.sort((a, b) => cmp(firstAuthor(a), firstAuthor(b)) || cmp(yearOf(a), yearOf(b)));
      else if (sort === 'year') entries.sort((a, b) => cmp(yearOf(a), yearOf(b)) || cmp(a.key, b.key));
      const strings = parsed.strings.map(([name, value]) => `@string{${name} = {${value}}}`);
      const preambles = parsed.preambles.map((p) => `@preamble{{${p}}}`);
      const text = [...preambles, ...strings, ...entries.map((e) => tidyEntry(e, true))].join('\n\n');
      const note = `${parsed.entries.length} entr${parsed.entries.length === 1 ? 'y' : 'ies'}; @string abbreviations are written out in each field.${warnings.length ? ` ${warnings.join(' ')}` : ''}`;
      return { text: `${text}\n\n% ${note}`, data: { bibtex: text, entries: parsed.entries.length, duplicates } };
    }
    const escape = (t: string) => (format === 'html' ? t.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!) : t);
    const italic: Italic = format === 'markdown' ? (t) => (t ? `*${t}*` : '') : format === 'html' ? (t) => (t ? `<i>${t}</i>` : '') : (t) => t;
    const refs = parsed.entries.map((entry) => {
      const fields = toFields(entry, output, escape);
      if (!fields.title) warnings.push(`${entry.key || entry.type} has no title.`);
      return { key: entry.key, ...STYLES[output as keyof typeof STYLES](fields, italic) };
    });
    const sortKey = (r: { reference: string }) => r.reference.replace(/<[^>]+>|\*/g, '').toLowerCase();
    refs.sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : sortKey(a) > sortKey(b) ? 1 : 0));
    const list = refs.map((r) => r.reference).join(format === 'html' ? '\n' : '\n\n');
    const text = format === 'html' ? refs.map((r) => `<p>${r.reference}</p>`).join('\n') : list;
    return {
      text: `${text}${warnings.length ? `\n\n${warnings.join(' ')}` : ''}`,
      data: { references: refs.map((r) => ({ key: r.key, reference: r.reference, inText: r.inText })), duplicates },
    };
  },
};
