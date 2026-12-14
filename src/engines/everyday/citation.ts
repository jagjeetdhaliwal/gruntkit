// Reference-list entries in four common styles, built only from the fields given.
// Nothing is looked up. Names are used as typed; MLA and Chicago put titles in
// headline-style title case, while APA and Harvard keep the title as typed.
import { ToolError, type Engine } from '../../registry.ts';

// Small words kept lower case inside a title. Both styles lowercase articles, prepositions and
// "to"; MLA 9 (2.90) also coordinating conjunctions (not "so", more often an adverb in titles), Chicago 18 (8.159) and, but, for, or, nor and "as".
// Words that are often adverbs (up, off, out, over, down) are left out: "Giving Up", "Turn Off".
const ARTICLES_AND_PREPOSITIONS = 'a an the about above across after against along amid among around at before behind below beneath beside besides between beyond by despite during except for from in into of on onto per through throughout to toward towards under underneath unlike upon via with within without';
const SMALL: Record<string, Set<string>> = {
  mla: new Set(`${ARTICLES_AND_PREPOSITIONS} and but nor or yet as`.split(' ')),
  chicago: new Set(`${ARTICLES_AND_PREPOSITIONS} and but nor or as`.split(' ')),
};

/**
 * Headline-style title case: the first and last words, the first word after a colon (a subtitle) and every
 * principal word capitalised; small words lower case. Words with a capital past the first letter (DNA, iPhone)
 * or with digits are left as typed.
 */
export function titleCase(text: string, style: 'mla' | 'chicago'): string {
  const small = SMALL[style]!;
  const tokens = text.split(/(\s+)/);
  const words = tokens.map((token, index) => ({ token, index })).filter(({ token }) => /[A-Za-z]/.test(token));
  let subtitle = true;
  return tokens.map((token, index) => {
    if (!/[A-Za-z]/.test(token)) return token;
    const first = subtitle;
    const last = index === words[words.length - 1]!.index;
    subtitle = /[:?!—]["'”’)]*$/.test(token);
    return token.split('-').map((part, at) => {
      const m = /^([^A-Za-z]*)([A-Za-z][A-Za-z'’]*)(.*)$/.exec(part);
      if (!m) return part;
      const [, lead, word, tail] = m as unknown as [string, string, string, string];
      // Acronyms, brand names and words with digits keep their own capitals.
      if (/[A-Z]/.test(word.slice(1)) || /\d/.test(part)) return part;
      const lower = word.toLowerCase();
      const keepSmall = small.has(lower) && !(first && at === 0) && !last && lead === '';
      return lead + (keepSmall ? lower : lower[0]!.toUpperCase() + word.slice(1)) + tail;
    }).join('-');
  }).join('');
}

export interface Person { family: string; given: string; org: boolean }

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MLA_MONTHS = ['Jan.', 'Feb.', 'Mar.', 'Apr.', 'May', 'June', 'July', 'Aug.', 'Sept.', 'Oct.', 'Nov.', 'Dec.'];

export interface When { year: number; month?: number; day?: number }

function readDate(value: string, name: string): When | undefined {
  const text = value.trim();
  if (text === '') return undefined;
  const m = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/.exec(text);
  if (!m) throw new ToolError(`"${name}" must be YYYY, YYYY-MM or YYYY-MM-DD`);
  const when: When = { year: Number(m[1]) };
  if (m[2]) {
    when.month = Number(m[2]);
    if (when.month < 1 || when.month > 12) throw new ToolError(`"${name}" has no month ${m[2]}`);
  }
  if (m[3]) {
    when.day = Number(m[3]);
    if (when.day < 1 || when.day > new Date(Date.UTC(when.year, when.month!, 0)).getUTCDate()) throw new ToolError(`"${name}" has no day ${m[3]} in that month`);
  }
  return when;
}

function readPeople(text: string): Person[] {
  return text.split(/\r\n|\r|\n|;/).map((part) => part.trim()).filter(Boolean).map((part) => {
    const at = part.indexOf(',');
    if (at < 0) return { family: part, given: '', org: true };
    const given = part.slice(at + 1).trim();
    return { family: part.slice(0, at).trim(), given, org: given === '' };
  });
}

/** "John Ronald" -> "J. R."; "Jean-Paul" -> "J.-P.". */
const initials = (given: string) => given.split(/\s+/).filter(Boolean)
  .map((name) => name.split('-').map((piece) => (/^\p{L}\.?$/u.test(piece) || piece.endsWith('.') ? piece.replace(/\.?$/, '.') : `${[...piece][0]}.`)).join('-')).join(' ');
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

/** Join with commas and a final word: "A, B and C". `serial` adds the comma before the word. */
function list(items: string[], word: string, serial: boolean): string {
  if (items.length <= 1) return items.join('');
  if (items.length === 2) return `${items[0]} ${word} ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}${serial ? ',' : ''} ${word} ${items[items.length - 1]}`;
}

/** End a piece with a full stop unless it already ends in punctuation that closes a sentence. */
const stop = (text: string) => (/[.?!]$/.test(text) ? text : `${text}.`);
const stopIn = (text: string, before: string, after: string) => (/[.?!]$/.test(text) ? `${before}${text}${after}` : `${before}${text}.${after}`);
const range = (pages: string, dash: string) => pages.trim().replace(/\s*[-–—]\s*/g, dash);
const isRange = (pages: string) => /[-–—,]/.test(pages);
const doiLink = (doi: string) => (doi.trim() === '' ? '' : /^https?:\/\//i.test(doi.trim()) ? doi.trim() : `https://doi.org/${doi.trim().replace(/^doi:\s*/i, '')}`);

export interface Fields {
  style: string; type: string; people: Person[]; title: string; container: string; publisher: string; place: string;
  date?: When; edition: number; volume: string; issue: string; pages: string; doi: string; url: string; accessed?: When;
}

export interface Out { reference: string; inText: string }
export type Italic = (text: string) => string;

function apa(f: Fields, i: Italic): Out {
  const name = (p: Person) => (p.org ? p.family : `${p.family}, ${initials(p.given)}`);
  const names = f.people.map(name);
  let authors = '';
  if (names.length > 20) authors = `${names.slice(0, 19).join(', ')}, . . . ${names[names.length - 1]}`;
  else if (names.length > 1) authors = `${names.slice(0, -1).join(', ')}, & ${names[names.length - 1]}`;
  else authors = names[0] ?? '';
  const d = f.date;
  const year = d ? String(d.year) : 'n.d.';
  const dated = f.type === 'website' && d?.month ? `${d.year}, ${MONTHS[d.month - 1]}${d.day ? ` ${d.day}` : ''}` : year;
  const link = doiLink(f.doi) || f.url;
  const tail = link ? ` ${link}` : '';
  let body: string;
  if (f.type === 'book') {
    const edition = f.edition > 1 ? ` (${ordinal(f.edition)} ed.)` : '';
    const title = `${i(f.title)}${edition}`;
    body = authors ? `${stop(authors)} (${dated}). ${stop(title)}` : `${stop(title)} (${dated}).`;
    if (f.publisher) body += ` ${stop(f.publisher)}`;
  } else if (f.type === 'journal') {
    const where = [i(f.container), f.volume ? i(f.volume) + (f.issue ? `(${f.issue})` : '') : '', f.pages ? range(f.pages, '–') : ''].filter(Boolean).join(', ');
    body = authors ? `${stop(authors)} (${dated}). ${stop(f.title)}` : `${stop(f.title)} (${dated}).`;
    if (where) body += ` ${where}.`;
  } else {
    body = authors ? `${stop(authors)} (${dated}). ${stop(i(f.title))}` : `${stop(i(f.title))} (${dated}).`;
    if (f.container && f.container !== authors.replace(/\.$/, '')) body += ` ${stop(f.container)}`;
  }
  const family = f.people.map((p) => p.family);
  const who = family.length === 0 ? (f.type === 'journal' ? `"${f.title}"` : i(f.title)) : family.length === 1 ? family[0] : family.length === 2 ? `${family[0]} & ${family[1]}` : `${family[0]} et al.`;
  return { reference: body + tail, inText: `(${who}, ${year})` };
}

function mla(f: Fields, i: Italic): Out {
  const p = f.people;
  const full = (x: Person) => (x.org ? x.family : `${x.given} ${x.family}`.trim());
  const first = p[0] ? (p[0].org ? p[0].family : `${p[0].family}, ${p[0].given}`) : '';
  const authors = p.length === 0 ? '' : p.length === 1 ? first : p.length === 2 ? `${first}, and ${full(p[1]!)}` : `${first}, et al`;
  const d = f.date;
  const day = (w: When) => (w.month ? `${w.day ? `${w.day} ` : ''}${MLA_MONTHS[w.month - 1]} ${w.year}` : String(w.year));
  const bare = (url: string) => url.replace(/^https?:\/\//i, '');
  const parts: string[] = [];
  if (authors) parts.push(stop(authors));
  if (f.type === 'book') {
    parts.push(stop(i(f.title)));
    const facts = [f.edition > 1 ? `${ordinal(f.edition)} ed.` : '', f.publisher, d ? String(d.year) : ''].filter(Boolean);
    if (facts.length) parts.push(stop(facts.join(', ')));
    const link = doiLink(f.doi) || (f.url ? bare(f.url) : '');
    if (link) parts.push(stop(link));
  } else if (f.type === 'journal') {
    parts.push(stopIn(f.title, '“', '”'));
    const pages = f.pages ? `${isRange(f.pages) ? 'pp.' : 'p.'} ${range(f.pages, '-')}` : '';
    const facts = [i(f.container), f.volume ? `vol. ${f.volume}` : '', f.issue ? `no. ${f.issue}` : '', d ? day(d) : '', pages].filter(Boolean);
    const link = doiLink(f.doi) || (f.url ? bare(f.url) : '');
    if (facts.length) parts.push(link ? `${facts.join(', ')},` : stop(facts.join(', ')));
    if (link) parts.push(stop(link));
  } else {
    parts.push(stopIn(f.title, '“', '”'));
    const facts = [f.container ? i(f.container) : '', f.publisher && f.publisher !== f.container ? f.publisher : '', d ? day(d) : '', f.url ? bare(f.url) : ''].filter(Boolean);
    if (facts.length) parts.push(stop(facts.join(', ')));
    if (f.accessed) parts.push(`Accessed ${day(f.accessed)}.`);
  }
  const family = p.map((x) => x.family);
  const who = family.length === 0 ? (f.type === 'book' ? i(f.title) : `“${f.title}”`) : family.length === 1 ? family[0] : family.length === 2 ? `${family[0]} and ${family[1]}` : `${family[0]} et al.`;
  return { reference: parts.join(' '), inText: `(${who})` };
}

function chicago(f: Fields, i: Italic): Out {
  const p = f.people;
  const full = (x: Person) => (x.org ? x.family : `${x.given} ${x.family}`.trim());
  const first = p[0] ? (p[0].org ? p[0].family : `${p[0].family}, ${p[0].given}`) : '';
  let authors = '';
  if (p.length > 6) authors = `${[first, ...p.slice(1, 3).map(full)].join(', ')}, et al`;
  else if (p.length > 0) authors = list([first, ...p.slice(1).map(full)], 'and', true).replace(/^([^,]+, [^,]+) and /, '$1, and ');
  const d = f.date;
  const long = (w: When) => (w.month ? `${MONTHS[w.month - 1]}${w.day ? ` ${w.day}` : ''}, ${w.year}` : String(w.year));
  const parts: string[] = [];
  if (authors) parts.push(stop(authors));
  const link = doiLink(f.doi) || f.url;
  if (f.type === 'book') {
    parts.push(stop(i(f.title)));
    if (f.edition > 1) parts.push(`${ordinal(f.edition)} ed.`);
    const imprint = [f.place && f.publisher ? `${f.place}: ${f.publisher}` : f.publisher || f.place, d ? String(d.year) : ''].filter(Boolean).join(', ');
    if (imprint) parts.push(stop(imprint));
  } else if (f.type === 'journal') {
    parts.push(stopIn(f.title, '“', '”'));
    let where = i(f.container);
    if (f.volume) where += ` ${f.volume}`;
    if (f.issue) where += `, no. ${f.issue}`;
    // With no journal name the year stands on its own, not in brackets after nothing.
    const year = d ? `${d.month ? `${MONTHS[d.month - 1]} ` : ''}${d.year}` : '';
    if (year) where = where.trim() ? `${where} (${year})` : year;
    if (f.pages) where += `: ${range(f.pages, '–')}`;
    if (where.trim()) parts.push(stop(where.trim()));
  } else {
    parts.push(stopIn(f.title, '“', '”'));
    if (f.container) parts.push(stop(f.container));
    if (d) parts.push(stop(long(d)));
    else if (f.accessed) parts.push(stop(`Accessed ${long(f.accessed)}`));
  }
  if (link) parts.push(stop(link));
  // The short form used in later notes: family name(s) and title.
  const family = p.map((x) => x.family);
  const who = family.length === 0 ? '' : family.length === 1 ? family[0] : family.length <= 3 ? list(family, 'and', true) : `${family[0]} et al.`;
  const title = f.type === 'book' ? stop(i(f.title)) : stopIn(f.title, '“', '”');
  return { reference: parts.join(' '), inText: who ? `${who}, ${title}` : title };
}

function harvard(f: Fields, i: Italic): Out {
  const p = f.people;
  const name = (x: Person) => (x.org ? x.family : `${x.family}, ${initials(x.given)}`);
  const authors = p.length >= 4 ? `${name(p[0]!)} et al.` : list(p.map(name), 'and', false);
  const d = f.date;
  const year = d ? String(d.year) : 'no date';
  const long = (w: When) => `${w.day ? `${w.day} ` : ''}${w.month ? `${MONTHS[w.month - 1]} ` : ''}${w.year}`;
  const titled = f.type === 'journal' ? `‘${f.title}’` : i(f.title);
  let out = authors ? `${authors} (${year}) ${titled}` : `${titled} (${year})`;
  if (f.type === 'book') {
    out += '.';
    if (f.edition > 1) out += ` ${ordinal(f.edition)} edn.`;
    const imprint = f.place && f.publisher ? `${f.place}: ${f.publisher}` : f.publisher || f.place;
    if (imprint) out += ` ${stop(imprint)}`;
  } else if (f.type === 'journal') {
    const where = [i(f.container), f.volume ? `${f.volume}${f.issue ? `(${f.issue})` : ''}` : '', f.pages ? `${isRange(f.pages) ? 'pp.' : 'p.'} ${range(f.pages, '–')}` : ''].filter(Boolean);
    out += where.length ? `, ${where.join(', ')}.` : '.';
  } else {
    out += '.';
    if (f.container) out += ` ${stop(f.container)}`;
  }
  const link = doiLink(f.doi) || f.url;
  if (link) out += ` Available at: ${link}${f.accessed ? ` (Accessed: ${long(f.accessed)})` : ''}.`;
  const family = p.map((x) => x.family);
  const who = family.length === 0 ? titled : family.length <= 3 ? list(family, 'and', false) : `${family[0]} et al.`;
  return { reference: out, inText: `(${who}, ${year})` };
}

export const STYLES = { apa, mla, chicago, harvard };

export const citation: Engine = {
  id: 'citation',
  params: {
    style: { type: 'enum', values: ['apa', 'mla', 'chicago', 'harvard'], description: 'apa: APA 7th edition; mla: MLA 9th edition; chicago: Chicago 18th edition bibliography (notes and bibliography); harvard: Harvard author-date as taught in most UK universities.', default: 'apa' },
    type: { type: 'enum', values: ['book', 'journal', 'website'], description: 'What is being cited: a book, a journal article or a web page.', default: 'book' },
    authors: { type: 'text', description: 'One author per line (or separated by semicolons), written "Family, Given", such as "Le Guin, Ursula K.". A line without a comma is an organisation and is used as it is.', default: '' },
    title: { type: 'string', description: 'The title of the book, article or page. APA and Harvard show it as typed (they use sentence case); MLA and Chicago put it and the journal or site name in title case, leaving words such as DNA or iPhone as typed.', required: true },
    container: { type: 'string', description: 'The journal name for an article, or the website name for a page.', default: '' },
    publisher: { type: 'string', description: 'The publisher of a book (or the organisation behind a website, when it differs from its name).', default: '' },
    place: { type: 'string', description: 'Place of publication of a book; used by Harvard and Chicago when given.', default: '' },
    date: { type: 'string', description: 'Publication date: YYYY, YYYY-MM or YYYY-MM-DD. Empty means no date (n.d.).', default: '' },
    edition: { type: 'number', description: 'Edition number of a book; 1 or 0 shows none.', default: 0 },
    volume: { type: 'string', description: 'Journal volume.', default: '' },
    issue: { type: 'string', description: 'Journal issue number.', default: '' },
    pages: { type: 'string', description: 'Page or page range, such as 45-67.', default: '' },
    doi: { type: 'string', label: 'DOI', description: 'DOI, such as 10.1000/xyz123; shown as a https://doi.org/ link and used in place of the URL.', default: '' },
    url: { type: 'string', description: 'Web address, used when there is no DOI.', default: '' },
    accessed: { type: 'string', description: 'Date you viewed a web page (YYYY-MM-DD); shown by MLA, Harvard, and Chicago when the page has no date.', default: '' },
    format: { type: 'enum', values: ['text', 'markdown', 'html'], description: 'text: plain text without italics; markdown: italics as *title*; html: italics as <i>title</i>, with the text escaped.', default: 'text' },
  },
  run(args) {
    const title = String(args.title).trim();
    if (title === '') throw new ToolError('"title" is empty');
    if (!Number.isInteger(args.edition) || args.edition < 0 || args.edition > 200) throw new ToolError('"edition" must be a whole number from 0 to 200');
    const escape = (text: string) => (args.format === 'html' ? text.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!) : text);
    const italic: Italic = args.format === 'markdown' ? (t) => (t ? `*${t}*` : '') : args.format === 'html' ? (t) => (t ? `<i>${t}</i>` : '') : (t) => t;
    // MLA and Chicago titles are in title case; APA and Harvard keep the sentence case typed.
    const cased = (text: string) => (args.style === 'mla' || args.style === 'chicago' ? titleCase(text, args.style) : text);
    const fields: Fields = {
      style: args.style, type: args.type, people: readPeople(escape(args.authors)), title: escape(cased(title)),
      container: escape(cased(String(args.container).trim())), publisher: escape(String(args.publisher).trim()), place: escape(String(args.place).trim()),
      date: readDate(args.date, 'date'), edition: args.edition, volume: escape(String(args.volume).trim()), issue: escape(String(args.issue).trim()),
      pages: escape(String(args.pages).trim()), doi: escape(String(args.doi).trim()), url: escape(String(args.url).trim()), accessed: readDate(args.accessed, 'accessed'),
    };
    const out = STYLES[args.style as keyof typeof STYLES](fields, italic);
    const label = args.style === 'chicago' ? 'Short note' : 'In text';
    return { text: `${out.reference}\n\n${label}: ${out.inText}`, data: { reference: out.reference, inText: out.inText } };
  },
};
