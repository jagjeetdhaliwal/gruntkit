// Split full names into title, first, middle, last and suffix, for CRM and mailing-list
// imports. Handles "Last, First", nicknames in quotes, titles such as Dr, suffixes such as
// Jr or PhD, and surname particles such as van der or de la.
import type { Engine } from '../../registry.ts';
import { need } from '../calc/util.ts';
import { columnIndex, readTable, resolveDelimiter, writeCsv } from './csv.ts';

const TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'mx', 'dr', 'prof', 'professor', 'sir', 'dame', 'rev', 'revd', 'reverend', 'fr', 'father', 'hon', 'lord', 'lady', 'capt', 'captain', 'col', 'gen', 'lt', 'maj', 'sgt', 'rabbi', 'imam', 'sheikh', 'judge', 'pastor', 'madam', 'mme', 'mlle', 'herr', 'frau', 'sr', 'sra', 'srta']);
const SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'v', 'vi', 'phd', 'md', 'dds', 'dmd', 'do', 'esq', 'mba', 'cpa', 'rn', 'jd', 'llm', 'obe', 'mbe', 'cbe', 'kbe', 'dbe', 'qc', 'kc', 'frs', 'pe', 'cfa', 'retd', 'ret']);
const PARTICLES = new Set(['van', 'von', 'de', 'del', 'della', 'der', 'den', 'di', 'da', 'du', 'des', 'la', 'le', 'lo', 'st', 'st.', 'ste', 'bin', 'binti', 'ibn', 'al', 'el', 'ter', 'ten', 'dos', 'das', 'do', 'y', 'mac', 'ap', 'zu', 'af']);

const bare = (token: string) => token.toLowerCase().replace(/\./g, '');
// "Sr" is a suffix after a name (John Smith Sr) but a title before one (Sr. Maria), so position decides.
const isTitle = (token: string) => TITLES.has(bare(token));
const isSuffix = (token: string) => SUFFIXES.has(bare(token).replace(/,$/, ''));

export interface NameParts { title: string; first: string; middle: string; last: string; suffix: string; nickname: string }

export function splitName(full: string): NameParts {
  const parts: NameParts = { title: '', first: '', middle: '', last: '', suffix: '', nickname: '' };
  let text = full.replace(/\s+/g, ' ').trim();
  // Nicknames: Robert "Bob" Smith, Robert (Bob) Smith.
  text = text.replace(/\s*(?:"([^"]+)"|“([^”]+)”|\(([^)]+)\))\s*/g, (_, a, b, c) => {
    parts.nickname ||= (a ?? b ?? c).trim();
    return ' ';
  }).trim();
  let pieces = text.split(',').map((piece) => piece.trim()).filter(Boolean);
  // Trailing comma pieces made only of suffixes: "John Smith, Jr., PhD".
  const suffixes: string[] = [];
  while (pieces.length > 1 && pieces.at(-1)!.split(' ').every(isSuffix)) suffixes.unshift(pieces.pop()!);
  let tokens: string[];
  let lastFirst: string[] | null = null;
  if (pieces.length >= 2) {
    // "Last, First Middle".
    lastFirst = pieces[0]!.split(' ');
    tokens = pieces.slice(1).join(' ').split(' ');
  } else {
    tokens = (pieces[0] ?? '').split(' ').filter(Boolean);
  }
  const titles: string[] = [];
  // Titles, joined by "&" or "and" for a couple ("Mr. & Mrs. John Smith").
  const joiner = (t: string | undefined) => t === '&' || t?.toLowerCase() === 'and';
  while (tokens.length > 1 && (isTitle(tokens[0]!) || (titles.length > 0 && joiner(tokens[0]) && tokens.length > 2 && isTitle(tokens[1]!)))) titles.push(tokens.shift()!);
  if (lastFirst) while (lastFirst.length > 1 && isTitle(lastFirst[0]!)) titles.push(lastFirst.shift()!);
  while (tokens.length > (lastFirst ? 1 : 2) && isSuffix(tokens.at(-1)!)) suffixes.unshift(tokens.pop()!);
  parts.title = titles.join(' ');
  parts.suffix = suffixes.join(', ');
  if (lastFirst) {
    parts.last = lastFirst.join(' ');
    parts.first = tokens[0] ?? '';
    parts.middle = tokens.slice(1).join(' ');
    return parts;
  }
  // An empty name (a blank CSV cell) has no parts.
  if (tokens.length === 0) return parts;
  if (tokens.length === 1) {
    parts.first = tokens[0]!;
    return parts;
  }
  // The surname is the last word plus any lower-case particles before it (van der Berg, de la Cruz).
  let start = tokens.length - 1;
  while (start > 1 && PARTICLES.has(tokens[start - 1]!.toLowerCase())) start--;
  parts.first = tokens[0]!;
  parts.middle = tokens.slice(1, start).join(' ');
  parts.last = tokens.slice(start).join(' ');
  return parts;
}

const COLUMNS = ['Title', 'First Name', 'Middle Name', 'Last Name', 'Suffix', 'Nickname'];
const row = (p: NameParts) => [p.title, p.first, p.middle, p.last, p.suffix, p.nickname];

export const nameSplitter: Engine = {
  id: 'name-splitter',
  params: {
    input: { type: 'text', required: true, description: 'Full names, one per line; or a CSV with a header row when "column" is set.' },
    column: { type: 'string', default: '', description: 'The CSV column holding the full names; the split parts are added as new columns after the existing ones. Empty means the input is a plain list.' },
    delimiter: { type: 'string', default: ',', description: 'Field separator for CSV input and the output (use \\t for tab).' },
  },
  run({ input, column, delimiter }) {
    const sep = resolveDelimiter(delimiter);
    if (column.trim() !== '') {
      const { header, rows } = readTable(input, sep);
      const at = columnIndex(header, column);
      const table = [[...header, ...COLUMNS], ...rows.map((cells) => [...cells, ...row(splitName(cells[at] ?? ''))])];
      return { text: writeCsv(table, sep), data: { rows: rows.length, column } };
    }
    const names = (input as string).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    need(names.length > 0, 'Give at least one name, one per line');
    const split = names.map(splitName);
    return {
      text: writeCsv([['Full Name', ...COLUMNS], ...names.map((name, i) => [name, ...row(split[i]!)])], sep),
      data: { rows: names.length, names: split },
    };
  },
};
