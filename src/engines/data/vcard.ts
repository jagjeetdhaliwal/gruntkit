// vCard contacts (.vcf) to and from CSV. Reads vCard 2.1, 3.0 and 4.0: folded lines, grouped
// properties, TYPE parameters in all their spellings, quoted-printable and character sets.
import { zipSync } from 'fflate';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { readTable, resolveDelimiter, writeCsv } from './csv.ts';
import { maxOf } from '../extremes.ts';

export interface Address { type: string; poBox: string; extended: string; street: string; city: string; region: string; postalCode: string; country: string }
export interface Typed { type: string; value: string }
export interface Contact {
  fullName: string;
  family: string; given: string; additional: string; prefix: string; suffix: string;
  nickname: string;
  organization: string; department: string; title: string;
  emails: Typed[]; phones: Typed[]; addresses: Address[]; urls: Typed[];
  birthday: string;
  note: string;
}

const blank = (): Contact => ({ fullName: '', family: '', given: '', additional: '', prefix: '', suffix: '', nickname: '', organization: '', department: '', title: '', emails: [], phones: [], addresses: [], urls: [], birthday: '', note: '' });

interface Property { name: string; params: Map<string, string[]>; value: string }

/** Split on a separator that is not escaped with a backslash. */
function splitUnescaped(text: string, separator: string): string[] {
  const parts: string[] = [];
  let current = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '\\' && i + 1 < text.length) { current += ch + text[i + 1]; i++; }
    else if (ch === separator) { parts.push(current); current = ''; }
    else current += ch;
  }
  parts.push(current);
  return parts;
}

const unescapeText = (text: string): string => text.replace(/\\([nN,;:\\])/g, (_, ch: string) => (ch === 'n' || ch === 'N' ? '\n' : ch));

function decodeBytes(bytes: Uint8Array, charset: string): string {
  try {
    return new TextDecoder(charset || 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

function quotedPrintable(text: string, charset: string): string {
  const bytes: number[] = [];
  const raw = new TextEncoder().encode(text.replace(/=\r?\n/g, ''));
  for (let i = 0; i < raw.length; i++) {
    const hex = raw[i] === 0x3d ? String.fromCharCode(raw[i + 1] ?? 0, raw[i + 2] ?? 0) : '';
    if (hex && /^[0-9A-Fa-f]{2}$/.test(hex)) { bytes.push(Number.parseInt(hex, 16)); i += 2; }
    else bytes.push(raw[i]!);
  }
  return decodeBytes(Uint8Array.from(bytes), charset);
}

const isQuotedPrintable = (params: string): boolean => /;\s*(ENCODING\s*=\s*)?QUOTED-PRINTABLE\b/i.test(params);

/** Join folded lines: a line starting with a space or tab continues the one before; in 2.1, so does a quoted-printable line ending in "=". */
function unfold(text: string): string[] {
  const lines: string[] = [];
  for (const line of text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)) {
    const last = lines.length - 1;
    if (last >= 0 && /^[ \t]/.test(line)) lines[last] += line.slice(1);
    else if (last >= 0 && lines[last]!.endsWith('=') && isQuotedPrintable(lines[last]!.slice(0, lines[last]!.indexOf(':')))) lines[last] = lines[last]!.slice(0, -1) + line.replace(/^[ \t]+/, '');
    else lines.push(line);
  }
  return lines;
}

/** One content line: [group.]NAME;param=value;...:value */
function parseLine(line: string): Property | undefined {
  let colon = -1;
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ':' && !quoted) { colon = i; break; }
  }
  if (colon < 0) return undefined;
  const head = line.slice(0, colon);
  let value = line.slice(colon + 1);
  const pieces = head.match(/(?:[^;"]|"[^"]*")+/g) ?? [];
  const name = (pieces.shift() ?? '').replace(/^.*\./, '').trim().toUpperCase();
  const params = new Map<string, string[]>();
  const add = (key: string, values: string[]) => params.set(key, [...(params.get(key) ?? []), ...values]);
  for (const piece of pieces) {
    const eq = piece.indexOf('=');
    if (eq < 0) {
      // vCard 2.1 writes bare values: TEL;HOME;VOICE or EMAIL;QUOTED-PRINTABLE.
      const bare = piece.trim().toUpperCase();
      if (bare === 'QUOTED-PRINTABLE' || bare === 'BASE64' || bare === 'B') add('ENCODING', [bare]);
      else add('TYPE', [bare]);
      continue;
    }
    const key = piece.slice(0, eq).trim().toUpperCase();
    const values = piece.slice(eq + 1).split(',').map((v) => v.trim().replace(/^"|"$/g, ''));
    add(key, key === 'TYPE' ? values.flatMap((v) => v.split(',')).map((v) => v.toUpperCase()) : values);
  }
  const encoding = (params.get('ENCODING')?.[0] ?? '').toUpperCase();
  const charset = params.get('CHARSET')?.[0] ?? 'utf-8';
  if (encoding === 'QUOTED-PRINTABLE') value = quotedPrintable(value, charset);
  else if (encoding === 'B' || encoding === 'BASE64') value = '';
  return { name, params, value };
}

const LABELS: Record<string, string> = { CELL: 'Mobile', MOBILE: 'Mobile', IPHONE: 'Mobile', HOME: 'Home', WORK: 'Work', MAIN: 'Main', PAGER: 'Pager', OTHER: 'Other' };

/** A short label such as Mobile, Work or Home Fax from TYPE values. */
function typeLabel(property: Property): string {
  const types = property.params.get('TYPE') ?? [];
  const fax = types.includes('FAX');
  const words = types.map((type) => LABELS[type]).filter((label): label is string => !!label);
  const main = words.find((word) => word !== 'Home' && word !== 'Work') ?? words[0] ?? '';
  if (fax) return main && main !== 'Other' ? `${main} Fax` : 'Fax';
  return main;
}

function isoBirthday(value: string): string {
  const text = value.trim();
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(text);
  if (compact) return `${compact[1]}-${compact[2]}-${compact[3]}`;
  const yearless = /^--(\d{2})-?(\d{2})$/.exec(text);
  if (yearless) return `--${yearless[1]}-${yearless[2]}`;
  const dated = /^(\d{4}-\d{2}-\d{2})(?:T.*)?$/.exec(text);
  return dated ? dated[1]! : text;
}

/** The line of a BEGIN:VCARD whose END:VCARD never comes, or 0 when every card is closed. */
function unclosedCard(text: string): number {
  let depth = 0, start = 0;
  text.split(/\r\n|\r|\n/).forEach((line, i) => {
    const upper = line.trim().toUpperCase();
    if (upper === 'BEGIN:VCARD' && depth++ === 0) start = i + 1;
    else if (upper === 'END:VCARD' && depth > 0) depth--;
  });
  return depth > 0 ? start : 0;
}

/** Every contact in vCard text, in order. */
export function parseVcards(text: string): Contact[] {
  const contacts: Contact[] = [];
  let current: Contact | undefined;
  let depth = 0;
  for (const line of unfold(text)) {
    if (line.trim() === '') continue;
    const property = parseLine(line);
    if (!property) continue;
    const upper = property.value.trim().toUpperCase();
    if (property.name === 'BEGIN' && upper === 'VCARD') {
      // An AGENT property can nest a whole vCard; only the outer one is a contact.
      if (depth++ === 0) current = blank();
      continue;
    }
    if (property.name === 'END' && upper === 'VCARD') {
      if (--depth === 0 && current) contacts.push(current);
      if (depth < 0) depth = 0;
      continue;
    }
    if (!current || depth !== 1) continue;
    const { name, value } = property;
    const text1 = () => unescapeText(value).trim();
    const parts = () => splitUnescaped(value, ';').map((part) => unescapeText(part).trim());
    switch (name) {
      case 'FN': current.fullName = text1(); break;
      case 'N': {
        const [family = '', given = '', additional = '', prefix = '', suffix = ''] = parts();
        Object.assign(current, { family, given, additional, prefix, suffix });
        break;
      }
      case 'NICKNAME': current.nickname = text1(); break;
      case 'ORG': {
        const [organization = '', ...units] = parts();
        current.organization = organization;
        current.department = units.filter(Boolean).join(', ');
        break;
      }
      case 'TITLE': current.title = text1(); break;
      case 'EMAIL': if (text1()) current.emails.push({ type: typeLabel(property), value: text1() }); break;
      case 'TEL': {
        const number = text1().replace(/^tel:/i, '');
        if (number) current.phones.push({ type: typeLabel(property), value: number });
        break;
      }
      case 'ADR': {
        const [poBox = '', extended = '', street = '', city = '', region = '', postalCode = '', country = ''] = parts();
        if ([poBox, extended, street, city, region, postalCode, country].some(Boolean)) current.addresses.push({ type: typeLabel(property), poBox, extended, street, city, region, postalCode, country });
        break;
      }
      case 'URL': if (text1()) current.urls.push({ type: typeLabel(property), value: text1() }); break;
      case 'BDAY': current.birthday = isoBirthday(text1()); break;
      case 'NOTE': current.note = current.note ? `${current.note}\n${text1()}` : text1(); break;
    }
  }
  return contacts;
}

/** The name to show for a contact: FN, else the parts of N, else the organisation, email or phone. */
export function displayName(contact: Contact): string {
  return contact.fullName
    || [contact.prefix, contact.given, contact.additional, contact.family, contact.suffix].filter(Boolean).join(' ')
    || contact.organization || contact.emails[0]?.value || contact.phones[0]?.value || '';
}

const formatAddress = (a: Address): string => [a.poBox, a.extended, a.street, a.city, [a.region, a.postalCode].filter(Boolean).join(' '), a.country].filter(Boolean).join(', ');

// ---------------------------------------------------------------- to CSV

type Layout = 'google' | 'outlook' | 'simple';

function googleTable(contacts: Contact[]): string[][] {
  const most = (pick: (c: Contact) => unknown[]) => maxOf(contacts.map((c) => pick(c).length), 0);
  const emails = Math.max(1, most((c) => c.emails));
  const phones = Math.max(1, most((c) => c.phones));
  const addresses = most((c) => c.addresses);
  const urls = most((c) => c.urls);
  const header = ['Name', 'Given Name', 'Additional Name', 'Family Name', 'Name Prefix', 'Name Suffix', 'Nickname', 'Birthday', 'Notes', 'Organization 1 - Name', 'Organization 1 - Title', 'Organization 1 - Department'];
  for (let i = 1; i <= emails; i++) header.push(`E-mail ${i} - Type`, `E-mail ${i} - Value`);
  for (let i = 1; i <= phones; i++) header.push(`Phone ${i} - Type`, `Phone ${i} - Value`);
  for (let i = 1; i <= addresses; i++) header.push(...['Type', 'Formatted', 'Street', 'City', 'PO Box', 'Region', 'Postal Code', 'Country', 'Extended Address'].map((part) => `Address ${i} - ${part}`));
  for (let i = 1; i <= urls; i++) header.push(`Website ${i} - Type`, `Website ${i} - Value`);
  const rows = contacts.map((c) => {
    const row = [displayName(c), c.given, c.additional, c.family, c.prefix, c.suffix, c.nickname, c.birthday, c.note, c.organization, c.title, c.department];
    for (let i = 0; i < emails; i++) row.push(c.emails[i]?.type ?? '', c.emails[i]?.value ?? '');
    for (let i = 0; i < phones; i++) row.push(c.phones[i]?.type ?? '', c.phones[i]?.value ?? '');
    for (let i = 0; i < addresses; i++) {
      const a = c.addresses[i];
      row.push(...(a ? [a.type, formatAddress(a), a.street, a.city, a.poBox, a.region, a.postalCode, a.country, a.extended] : Array<string>(9).fill('')));
    }
    for (let i = 0; i < urls; i++) row.push(c.urls[i]?.type ?? '', c.urls[i]?.value ?? '');
    return row;
  });
  return [header, ...rows];
}

const OUTLOOK_PHONES: [string, (type: string) => boolean][] = [
  ['Business Phone', (t) => t === 'Work'], ['Business Phone 2', (t) => t === 'Work'],
  ['Home Phone', (t) => t === 'Home'], ['Home Phone 2', (t) => t === 'Home'],
  ['Mobile Phone', (t) => t === 'Mobile'], ['Business Fax', (t) => t === 'Work Fax' || t === 'Fax'], ['Home Fax', (t) => t === 'Home Fax'],
  ['Pager', (t) => t === 'Pager'], ['Other Phone', () => true],
];
const OUTLOOK_PLACES = ['Home', 'Business', 'Other'] as const;

/** Values the Outlook layout has no column left for: they are written into the contact's Notes instead of being lost. */
interface Spilled { contact: string; values: string[] }

function outlookTable(contacts: Contact[], dropped: { emails: number; phones: number; addresses: number }, spilled: Spilled[]): string[][] {
  const header = ['First Name', 'Middle Name', 'Last Name', 'Title', 'Suffix', 'Nickname', 'Company', 'Department', 'Job Title',
    'E-mail Address', 'E-mail 2 Address', 'E-mail 3 Address', ...OUTLOOK_PHONES.map(([name]) => name)];
  for (const place of OUTLOOK_PLACES) header.push(`${place} Street`, `${place} City`, `${place} State`, `${place} Postal Code`, `${place} Country/Region`);
  header.push('Web Page', 'Birthday', 'Notes');
  const rows = contacts.map((c) => {
    // Without parts of the name, the full name goes in First Name so the contact is not nameless.
    const first = c.given || (!c.family && !c.additional ? displayName(c) : '');
    const row = [first, c.additional, c.family, c.prefix, c.suffix, c.nickname, c.organization, c.department, c.title];
    row.push(...[0, 1, 2].map((i) => c.emails[i]?.value ?? ''));
    const extra: string[] = [];
    const label = (item: Typed) => (item.type ? `${item.value} (${item.type})` : item.value);
    for (const email of c.emails.slice(3)) { dropped.emails++; extra.push(label(email)); }
    const slots: string[] = OUTLOOK_PHONES.map(() => '');
    for (const phone of c.phones) {
      const at = OUTLOOK_PHONES.findIndex(([, fits], i) => slots[i] === '' && fits(phone.type));
      if (at < 0) { dropped.phones++; extra.push(label(phone)); } else slots[at] = phone.value;
    }
    row.push(...slots);
    const places = new Map<string, Address>();
    for (const address of c.addresses) {
      const wanted = address.type === 'Home' ? 'Home' : address.type === 'Work' ? 'Business' : 'Other';
      const place = places.has(wanted) ? OUTLOOK_PLACES.find((p) => !places.has(p)) : wanted;
      if (place) places.set(place, address); else { dropped.addresses++; extra.push(formatAddress(address)); }
    }
    for (const place of OUTLOOK_PLACES) {
      const a = places.get(place);
      row.push(a ? [a.poBox, a.extended, a.street].filter(Boolean).join(', ') : '', a?.city ?? '', a?.region ?? '', a?.postalCode ?? '', a?.country ?? '');
    }
    if (extra.length) spilled.push({ contact: displayName(c), values: extra });
    row.push(c.urls[0]?.value ?? '', c.birthday, [c.note, extra.length ? `Also: ${extra.join('; ')}` : ''].filter(Boolean).join('\n'));
    return row;
  });
  return [header, ...rows];
}

function simpleTable(contacts: Contact[]): string[][] {
  const join = (list: Typed[]) => list.map((item) => (item.type ? `${item.value} (${item.type})` : item.value)).join('; ');
  return [
    ['Name', 'First Name', 'Last Name', 'Organization', 'Job Title', 'Email', 'Phone', 'Address', 'Website', 'Birthday', 'Notes'],
    ...contacts.map((c) => [displayName(c), c.given, c.family, c.organization, c.title, c.emails.map((e) => e.value).join('; '), join(c.phones),
      c.addresses.map(formatAddress).join('; '), c.urls.map((u) => u.value).join('; '), c.birthday, c.note]),
  ];
}

const stemOf = (name: string) => name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'contacts';

export const vcfToCsv: Engine = {
  id: 'vcf-to-csv',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['.vcf', '.vcard', 'text/vcard', 'text/x-vcard'], description: 'A .vcf file holding one or more contacts (vCard 2.1, 3.0 or 4.0).' },
    layout: { type: 'enum', values: ['google', 'outlook', 'simple'], default: 'google', description: 'Column headings: google (as Google Contacts imports: E-mail 1 - Type, E-mail 1 - Value, ...), outlook (First Name, E-mail Address, Mobile Phone, Business Street, ...) or simple (one column per field, several values joined with "; ").' },
    delimiter: { type: 'string', default: ',', description: 'Field separator, one character (use \\t for tab, ; for Excel in many European locales).' },
  },
  run({ input, layout, delimiter }) {
    const file = input as FileData;
    const sep = resolveDelimiter(delimiter);
    const bytes = file.bytes;
    // UTF-16 files (some Windows exports) start with a byte order mark.
    const text = bytes[0] === 0xff && bytes[1] === 0xfe ? new TextDecoder('utf-16le').decode(bytes) : bytes[0] === 0xfe && bytes[1] === 0xff ? new TextDecoder('utf-16be').decode(bytes) : new TextDecoder('utf-8').decode(bytes);
    const contacts = parseVcards(text);
    const open = unclosedCard(text);
    const cutOff = open ? `The vCard starting on line ${open} is never closed with END:VCARD (is the file cut off?)` : '';
    if (contacts.length === 0) throw new ToolError(cutOff ? `${file.name}: ${cutOff}` : `${file.name} holds no vCard (no BEGIN:VCARD ... END:VCARD block)`);
    const dropped = { emails: 0, phones: 0, addresses: 0 };
    const spilled: Spilled[] = [];
    const table = (layout as Layout) === 'outlook' ? outlookTable(contacts, dropped, spilled) : layout === 'simple' ? simpleTable(contacts) : googleTable(contacts);
    const csv = writeCsv(table, sep);
    const lost = Object.entries(dropped).filter(([, n]) => n > 0).map(([what, n]) => `${n} ${what === 'addresses' ? (n === 1 ? 'address' : 'addresses') : what.replace(/s$/, n === 1 ? '' : 's')}`);
    const shown = spilled.slice(0, 5).map((s) => `${s.contact || '(no name)'}: ${s.values.join('; ')}`).join('; ');
    const note = [
      lost.length ? `The Outlook layout has no column left for ${lost.join(', ')}, so ${lost.length === 1 && lost[0]!.startsWith('1 ') ? 'it was' : 'they were'} added to the contact's Notes (${shown}${spilled.length > 5 ? `; and ${spilled.length - 5} more contacts` : ''}).` : '',
      cutOff ? `${cutOff}; it was left out.` : '',
    ].filter(Boolean).join(' ');
    return {
      text: csv,
      data: { contacts: contacts.length, columns: table[0]!.length, layout, dropped, ...(spilled.length ? { movedToNotes: spilled } : {}), ...(open ? { unclosedCardLine: open } : {}), note },
      // A byte order mark makes Excel and Outlook's import read the file as UTF-8 (without it, José becomes JosÃ©).
      files: [{ name: `${stemOf(file.name)}.csv`, type: 'text/csv', bytes: new TextEncoder().encode(`\uFEFF${csv}\n`) }],
      ...(note ? { note } : {}),
    };
  },
};

// ---------------------------------------------------------------- from CSV

type Field = 'fullName' | 'given' | 'additional' | 'family' | 'prefix' | 'suffix' | 'nickname' | 'organization' | 'department' | 'title' | 'birthday' | 'note';
type Role =
  | { kind: 'field'; field: Field }
  | { kind: 'email' | 'phone' | 'url'; type: string; slot?: number }
  | { kind: 'typeOf'; of: 'email' | 'phone' | 'url' | 'address'; slot: number }
  | { kind: 'address'; part: keyof Address | 'formatted'; type: string; slot: number };

const FIELD_NAMES: Record<string, Field> = {
  'name': 'fullName', 'full name': 'fullName', 'display name': 'fullName', 'fn': 'fullName', 'contact name': 'fullName', 'contact': 'fullName',
  'given name': 'given', 'first name': 'given', 'first': 'given', 'firstname': 'given', 'forename': 'given',
  'additional name': 'additional', 'middle name': 'additional', 'middle': 'additional',
  'family name': 'family', 'last name': 'family', 'surname': 'family', 'last': 'family', 'lastname': 'family',
  'name prefix': 'prefix', 'prefix': 'prefix', 'name suffix': 'suffix', 'suffix': 'suffix',
  'nickname': 'nickname', 'nick name': 'nickname',
  'organization': 'organization', 'organisation': 'organization', 'company': 'organization', 'company name': 'organization', 'org': 'organization', 'organization 1 - name': 'organization', 'organization name': 'organization',
  'department': 'department', 'organization 1 - department': 'department', 'organization department': 'department',
  'job title': 'title', 'organization 1 - title': 'title', 'position': 'title', 'role': 'title', 'organization title': 'title',
  'birthday': 'birthday', 'bday': 'birthday', 'date of birth': 'birthday', 'dob': 'birthday', 'birth date': 'birthday',
  'notes': 'note', 'note': 'note', 'comments': 'note',
};

/** Home, Work, Mobile and so on, read from the words of a column heading. */
function typeFromHeading(heading: string): string {
  if (/\b(mobile|cell|cellular)\b/.test(heading)) return 'Mobile';
  const fax = /\bfax\b/.test(heading);
  const where = /\b(business|work|office)\b/.test(heading) ? 'Work' : /\b(home|personal|private)\b/.test(heading) ? 'Home' : /\bpager\b/.test(heading) ? 'Pager' : /\bother\b/.test(heading) ? 'Other' : '';
  return fax ? (where ? `${where} Fax` : 'Fax') : where;
}

const ADDRESS_PARTS: [RegExp, keyof Address | 'formatted'][] = [
  [/street|address line 1|address 1$/, 'street'], [/city|town/, 'city'], [/country/, 'country'], [/state|region|province|county/, 'region'],
  [/postal code|postcode|zip/, 'postalCode'], [/po box|p\.o\. box/, 'poBox'], [/extended|address line 2/, 'extended'], [/formatted/, 'formatted'],
];

function roleOf(raw: string, header: string[]): Role | undefined {
  const heading = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  // Outlook's "Title" is the name prefix (Mr, Dr) when the sheet also has a "Job Title" column.
  if (heading === 'title') return header.some((h) => h.trim().toLowerCase() === 'job title') ? { kind: 'field', field: 'prefix' } : { kind: 'field', field: 'title' };
  if (FIELD_NAMES[heading]) return { kind: 'field', field: FIELD_NAMES[heading] };
  let m = /^(e-?mail|phone|website|address) (\d+) - (type|label|value|formatted|street|city|po box|region|postal code|country|extended address)$/.exec(heading);
  if (m) {
    const slot = Number(m[2]);
    const of = m[1]!.startsWith('e') ? 'email' : m[1] === 'phone' ? 'phone' : m[1] === 'website' ? 'url' : 'address';
    if (m[3] === 'type' || m[3] === 'label') return { kind: 'typeOf', of, slot };
    if (of === 'address') return { kind: 'address', part: ADDRESS_PARTS.find(([pattern]) => pattern.test(m![3]!))?.[1] ?? 'formatted', type: '', slot };
    return { kind: of, type: '', slot };
  }
  if (/\be-?mail\b/.test(heading)) return { kind: 'email', type: typeFromHeading(heading) };
  if (/\b(phone|telephone|tel|mobile|cell|fax|pager)\b/.test(heading)) return { kind: 'phone', type: typeFromHeading(heading) };
  if (/\b(website|web page|web site|url|homepage)\b/.test(heading)) return { kind: 'url', type: typeFromHeading(heading) };
  m = /^(home|business|work|other)? ?(street|address|city|state|region|postal code|postcode|zip|zip code|country|country\/region|po box)$/.exec(heading);
  if (m) {
    const part = m[2] === 'address' ? 'formatted' : ADDRESS_PARTS.find(([pattern]) => pattern.test(m![2]!))?.[1] ?? 'formatted';
    const type = m[1] === 'home' ? 'Home' : m[1] === 'business' || m[1] === 'work' ? 'Work' : m[1] === 'other' ? 'Other' : '';
    // Outlook's three address blocks each become one address; a plain "City" joins the first.
    const slot = { home: 101, business: 102, work: 102, other: 103 }[m[1] ?? ''] ?? 1;
    return { kind: 'address', part, type, slot };
  }
  return undefined;
}

const escapeValue = (text: string) => text.replace(/\\/g, '\\\\').replace(/,/g, '\\,').replace(/;/g, '\\;').replace(/\r\n|\r|\n/g, '\\n');

/** Fold a content line to at most 75 octets per line, never inside a UTF-8 character. */
function fold(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const out: string[] = [];
  let current = '';
  let size = 0;
  for (const ch of line) {
    const n = encoder.encode(ch).length;
    const limit = out.length === 0 ? 75 : 74; // Continuation lines start with a space.
    if (size + n > limit) { out.push(current); current = ''; size = 0; }
    current += ch;
    size += n;
  }
  out.push(current);
  return out.join('\r\n ');
}

/** Quoted-printable for vCard 2.1, with soft line breaks so no line passes 76 characters. */
function encodeQuotedPrintable(text: string, start: number): string {
  let out = '';
  let width = start;
  for (const byte of new TextEncoder().encode(text)) {
    const piece = (byte >= 33 && byte <= 126 && byte !== 61) || byte === 32 ? String.fromCharCode(byte) : `=${byte.toString(16).toUpperCase().padStart(2, '0')}`;
    if (width + piece.length > 75) { out += '=\r\n'; width = 0; }
    out += piece;
    width += piece.length;
  }
  return out;
}

type Version = '2.1' | '3.0' | '4.0';

function writeVcard(c: Contact, version: Version): string {
  const lines: string[] = ['BEGIN:VCARD', `VERSION:${version}`];
  const put = (name: string, params: string[], value: string) => {
    if (version === '2.1' && /[^\x20-\x7e]/.test(value)) {
      const head = `${name}${params.map((p) => `;${p}`).join('')};CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:`;
      lines.push(head + encodeQuotedPrintable(value.replace(/\r\n|\r|\n/g, '\r\n'), head.length));
    } else lines.push(fold(`${name}${params.map((p) => `;${p}`).join('')}:${value}`));
  };
  const types = (label: string, extra: string[] = []): string[] => {
    const words = [...extra];
    if (/Mobile/.test(label)) words.push('CELL');
    if (/Home/.test(label)) words.push('HOME');
    if (/Work/.test(label)) words.push('WORK');
    if (/Fax/.test(label)) words.push('FAX');
    if (/Pager/.test(label)) words.push('PAGER');
    if (label === 'Main') words.push(version === '4.0' ? 'VOICE' : 'PREF');
    if (label === 'Other' && version !== '2.1') words.push(version === '4.0' ? 'other' : 'OTHER');
    if (words.length === 0) return [];
    if (version === '2.1') return words;
    return [`TYPE=${(version === '4.0' ? words.map((w) => w.toLowerCase()) : words).join(',')}`];
  };
  put('N', [], [c.family, c.given, c.additional, c.prefix, c.suffix].map(escapeValue).join(';'));
  put('FN', [], escapeValue(displayName(c)));
  if (c.nickname) put('NICKNAME', [], escapeValue(c.nickname));
  if (c.organization || c.department) put('ORG', [], [c.organization, c.department].filter((part, i) => i === 0 || part).map(escapeValue).join(';'));
  if (c.title) put('TITLE', [], escapeValue(c.title));
  for (const email of c.emails) put('EMAIL', types(email.type, version === '4.0' ? [] : ['INTERNET']), version === '2.1' ? email.value : escapeValue(email.value));
  for (const phone of c.phones) put('TEL', types(phone.type), phone.value);
  for (const a of c.addresses) put('ADR', types(a.type), [a.poBox, a.extended, a.street, a.city, a.region, a.postalCode, a.country].map(escapeValue).join(';'));
  for (const url of c.urls) put('URL', types(url.type), url.value);
  if (c.birthday) put('BDAY', [], c.birthday);
  if (c.note) put('NOTE', [], escapeValue(c.note));
  lines.push('END:VCARD');
  return lines.join('\r\n');
}

const MAX_SLOTS = 50;

const SLASHED = /^(\d{1,2})([./-])(\d{1,2})\2(\d{4})$/;

/**
 * Which way round the birthdays of a column are written: day first when some value has a day over 12 there (or the
 * dates use dots, as in 15.04.1990), month first when some value has it the other way, unknown when nothing tells.
 */
function birthdayOrder(values: string[]): 'dmy' | 'mdy' | '' {
  let dmy = false, mdy = false;
  for (const value of values) {
    const m = SLASHED.exec(value.trim());
    if (!m) continue;
    if (m[2] === '.' || Number(m[1]) > 12) dmy = true;
    if (Number(m[3]) > 12) mdy = true;
  }
  return dmy && !mdy ? 'dmy' : mdy && !dmy ? 'mdy' : '';
}

/** A CSV birthday as a vCard date (1990-04-15), or undefined when it cannot be read for sure. */
function csvBirthday(value: string, order: 'dmy' | 'mdy' | ''): string | undefined {
  const text = value.trim();
  const ymd = /^(\d{4})[/.](\d{1,2})[/.](\d{1,2})$/.exec(text);
  const valid = (y: string, m: number, d: number) => {
    if (m < 1 || m > 12 || d < 1 || d > new Date(Date.UTC(Number(y), m, 0)).getUTCDate()) return undefined;
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  };
  if (ymd) return valid(ymd[1]!, Number(ymd[2]), Number(ymd[3]));
  const m = SLASHED.exec(text);
  if (!m) {
    const iso = isoBirthday(text);
    return /^(\d{4}-\d{2}-\d{2}|--\d{2}-\d{2})$/.test(iso) ? iso : undefined;
  }
  const a = Number(m[1]), b = Number(m[3]);
  // Day first when the column says so, the first part is over 12, or the dates use dots; both orders agree when a = b.
  const dayFirst = order === 'dmy' || a > 12 || (order === '' && m[2] === '.');
  const monthFirst = order === 'mdy' || b > 12;
  if (dayFirst && !monthFirst) return valid(m[4]!, b, a);
  if (monthFirst && !dayFirst) return valid(m[4]!, a, b);
  return a === b ? valid(m[4]!, a, b) : undefined;
}

export const csvToVcf: Engine = {
  id: 'csv-to-vcf',
  outputsFiles: true,
  params: {
    input: { type: 'text', required: true, description: 'CSV with a header row, one contact per row. Headings are recognised by name: Google and Outlook exports work as they are, as do plain headings such as Name, First Name, Last Name, Email, Phone, Mobile, Company, Job Title, Address, City, Birthday and Notes.' },
    delimiter: { type: 'string', default: ',', description: 'Field separator, one character (use \\t for tab).' },
    version: { type: 'enum', values: ['3.0', '4.0', '2.1'], default: '3.0', description: 'vCard version to write: 3.0 suits almost every phone and address book; 4.0 is the current standard; 2.1 is for old phones (non-ASCII text is written as quoted-printable UTF-8).' },
    name: { type: 'string', default: 'contacts', description: 'Name of the .vcf file, without the extension.' },
  },
  run({ input, delimiter, version, name }) {
    const sep = resolveDelimiter(delimiter);
    const { header, rows } = readTable(input, sep);
    const roles = header.map((heading) => roleOf(heading, header));
    const ignored = header.filter((_, i) => !roles[i]);
    if (roles.every((role) => !role)) throw new ToolError(`None of the column headings is one this tool knows (${header.join(', ')}); use headings such as Name, Email and Phone`);
    const contacts: Contact[] = [];
    let skipped = 0;
    const skippedRows: number[] = [];
    const birthdayColumns = roles.flatMap((role, i) => (role?.kind === 'field' && role.field === 'birthday' ? [i] : []));
    const order = birthdayOrder(rows.flatMap((row) => birthdayColumns.map((i) => row[i]!)));
    const unread: { row: number; value: string; why: string }[] = [];
    for (const [r, row] of rows.entries()) {
      const c = blank();
      const typed = new Map<string, string>();
      roles.forEach((role, i) => { if (role?.kind === 'typeOf') typed.set(`${role.of}${role.slot}`, row[i]!.trim()); });
      const addresses = new Map<number, Address>();
      roles.forEach((role, i) => {
        const value = row[i]!.trim();
        if (!role || value === '') return;
        if (role.kind === 'field') {
          if (role.field !== 'birthday') c[role.field] = value;
          else {
            // vCard wants 1990-04-15; a date it cannot be sure of is left out and listed, never written as it was.
            const date = csvBirthday(value, order);
            if (date) c.birthday = date;
            else {
              const m = SLASHED.exec(value);
              unread.push({ row: r + 2, value, why: m && Number(m[1]) <= 12 && Number(m[3]) <= 12 ? 'day and month could be either way round' : 'not a date this tool reads' });
            }
          }
        } else if (role.kind === 'email' || role.kind === 'phone' || role.kind === 'url') {
          const type = role.slot !== undefined ? cleanType(typed.get(`${role.kind}${role.slot}`) ?? '') : role.type;
          const list = role.kind === 'email' ? c.emails : role.kind === 'phone' ? c.phones : c.urls;
          // Google puts several values of one field in a cell, separated by " ::: ".
          for (const part of value.split(' ::: ').map((v) => v.trim()).filter(Boolean)) if (list.length < MAX_SLOTS) list.push({ type, value: part });
        } else if (role.kind === 'address') {
          let address = addresses.get(role.slot);
          if (!address) addresses.set(role.slot, (address = { type: role.type || cleanType(typed.get(`address${role.slot}`) ?? ''), poBox: '', extended: '', street: '', city: '', region: '', postalCode: '', country: '' }));
          if (role.part === 'formatted') {
            if (!address.street) address.street = value.replace(/\s*\r?\n\s*/g, ', ');
          } else address[role.part] = value;
        }
      });
      // A formatted address is only used when the row gives no street of its own.
      c.addresses = [...addresses.entries()].sort(([a], [b]) => a - b).map(([, a]) => a).filter((a) => a.street || a.city || a.region || a.postalCode || a.country || a.poBox);
      if (!displayName(c)) { skipped++; skippedRows.push(r + 2); continue; }
      // Phones list contacts by the parts of the name, so a lone full name is split at its last space.
      if (c.fullName && !c.given && !c.family && !c.additional) {
        const words = c.fullName.split(/\s+/);
        if (words.length > 1) { c.family = words.pop()!; c.given = words.join(' '); } else c.given = c.fullName;
      }
      contacts.push(c);
    }
    if (contacts.length === 0) throw new ToolError('No row has a name, organisation, email or phone number, so there are no contacts to write');
    const text = `${contacts.map((c) => writeVcard(c, version as Version)).join('\r\n')}\r\n`;
    const fileName = `${String(name).replace(/^.*[\\/]/, '').replace(/\.vcf$/i, '').replace(/[\u0000-\u001f<>:"|?*]/g, '_').trim() || 'contacts'}.vcf`;
    const note = [
      `${contacts.length} contact${contacts.length === 1 ? '' : 's'} written`,
      ignored.length ? `column${ignored.length === 1 ? '' : 's'} not used: ${ignored.map((h) => `"${h}"`).join(', ')}` : '',
      skipped ? `${skipped} row${skipped === 1 ? '' : 's'} without a name, organisation, email or phone skipped (row${skipped === 1 ? '' : 's'} ${skippedRows.slice(0, 10).join(', ')}${skipped > 10 ? ', ...' : ''})` : '',
      unread.length ? `birthday${unread.length === 1 ? '' : 's'} left out (write ${unread.length === 1 ? 'it' : 'them'} as YYYY-MM-DD): ${unread.slice(0, 5).map((u) => `"${u.value}" in row ${u.row}, ${u.why}`).join('; ')}${unread.length > 5 ? '; ...' : ''}` : '',
    ].filter(Boolean).join('; ');
    return {
      text,
      data: { contacts: contacts.length, skippedRows: skipped, version, ignoredColumns: ignored, ...(unread.length ? { birthdaysLeftOut: unread } : {}) },
      files: [{ name: fileName, type: 'text/vcard', bytes: new TextEncoder().encode(text) }],
      note: `${note}.`,
    };
  },
};

/** "* Mobile" or "mobile" from a Google type column becomes Mobile. */
function cleanType(value: string): string {
  const text = value.replace(/^\*\s*/, '').trim().toLowerCase();
  if (!text) return '';
  return typeFromHeading(text) || text.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

// ---------------------------------------------------------------- merge, split and dedupe

/** A .vcf file's text, read as UTF-16 when it starts with a byte order mark. */
function vcfText(bytes: Uint8Array): string {
  return bytes[0] === 0xff && bytes[1] === 0xfe ? new TextDecoder('utf-16le').decode(bytes) : bytes[0] === 0xfe && bytes[1] === 0xff ? new TextDecoder('utf-16be').decode(bytes) : new TextDecoder('utf-8').decode(bytes);
}

/** Each outer BEGIN:VCARD ... END:VCARD block, exactly as written (line ends made CRLF). */
function rawCards(text: string): string[] {
  const cards: string[] = [];
  let depth = 0;
  let current: string[] = [];
  for (const line of text.replace(/^﻿/, '').split(/\r\n|\r|\n/)) {
    const upper = line.trim().toUpperCase();
    // AGENT:BEGIN:VCARD nests a card inside a property; only bare BEGIN and END lines open and close.
    if (upper === 'BEGIN:VCARD' && depth++ === 0) current = [];
    if (depth > 0) current.push(line);
    if (upper === 'END:VCARD' && depth > 0 && --depth === 0) cards.push(current.join('\r\n'));
  }
  return cards;
}

const digitsOf = (phone: string) => phone.replace(/\D/g, '').replace(/^00/, '');

/** Keys that mark two contacts as the same person, by the chosen rule. */
function matchKeys(c: Contact, raw: string, by: string): string[] {
  if (by === 'exact') return [raw.replace(/\r\n[ \t]/g, '').split('\r\n').map((l) => l.trim()).filter(Boolean).sort().join('\n')];
  if (by === 'name') { const n = displayName(c).trim().toLowerCase().replace(/\s+/g, ' '); return n ? [`n:${n}`] : []; }
  // Phone numbers match on their last 9 digits, so +44 20 7946 0000 and 020 7946 0000 are the same.
  return [...c.emails.map((e) => `e:${e.value.trim().toLowerCase()}`), ...c.phones.map((p) => digitsOf(p.value)).filter((d) => d.length >= 6).map((d) => `p:${d.slice(-9)}`)];
}

/** Fold a duplicate into the first contact: empty fields filled, new emails, phones, addresses and links added. */
function combineContacts(into: Contact, from: Contact): void {
  for (const key of ['fullName', 'family', 'given', 'additional', 'prefix', 'suffix', 'nickname', 'organization', 'department', 'title', 'birthday'] as const) if (!into[key] && from[key]) into[key] = from[key];
  const add = (list: Typed[], extra: Typed[], norm: (v: string) => string) => { for (const item of extra) if (!list.some((x) => norm(x.value) === norm(item.value))) list.push(item); };
  add(into.emails, from.emails, (v) => v.trim().toLowerCase());
  add(into.phones, from.phones, (v) => digitsOf(v).slice(-9));
  add(into.urls, from.urls, (v) => v.trim());
  for (const a of from.addresses) if (!into.addresses.some((b) => formatAddress(a).toLowerCase() === formatAddress(b).toLowerCase())) into.addresses.push(a);
  if (from.note && !into.note.includes(from.note)) into.note = into.note ? `${into.note}\n${from.note}` : from.note;
}

const safeFile = (name: string) => name.replace(/[\u0000-\u001f<>:"/\\|?*]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 60) || 'contact';

export const vcfTools: Engine = {
  id: 'vcf-tools',
  outputsFiles: true,
  params: {
    inputs: { type: 'file', multiple: true, required: true, accept: ['.vcf', '.vcard', 'text/vcard', 'text/x-vcard'], description: 'One or more .vcf files (vCard 2.1, 3.0 or 4.0).' },
    output: { type: 'enum', values: ['merge', 'split'], default: 'merge', description: 'merge: one .vcf holding every contact. split: one .vcf per contact (or per "perFile" contacts).' },
    dedupe: { type: 'enum', values: ['none', 'exact', 'email-phone', 'name'], default: 'email-phone', description: 'Which contacts count as the same: none; exact (the same lines in any order); email-phone (a shared email address, or a phone number whose last 9 digits agree); name (the same name, ignoring case).' },
    duplicates: { type: 'enum', values: ['keep-first', 'combine'], default: 'keep-first', description: 'keep-first: keep the first card as it is and drop the rest. combine: fold every email, phone, address and link of the duplicates into one card, written as vCard 3.0 (photos and other uncommon fields are not kept).' },
    perFile: { type: 'number', default: 1, description: 'For split: contacts per file.' },
    zip: { type: 'boolean', default: false, description: 'For split: return one ZIP archive holding the files.' },
    name: { type: 'string', default: 'contacts', description: 'Name of the merged file (or the start of the split ones), without .vcf.' },
  },
  run({ inputs, output, dedupe, duplicates, perFile, zip, name }) {
    const files = inputs as FileData[];
    const cards: { raw: string; contact: Contact }[] = [];
    for (const file of files) {
      const found = rawCards(vcfText(file.bytes));
      if (found.length === 0) throw new ToolError(`${file.name} holds no vCard (no BEGIN:VCARD ... END:VCARD block)`);
      for (const raw of found) cards.push({ raw, contact: parseVcards(raw)[0] ?? blank() });
    }
    // A card joins the first group that shares any of its keys.
    const groups: { first: number; members: number[] }[] = [];
    const owner = new Map<string, number>();
    // Why each later card was taken for a duplicate, by the key it shared.
    const reasons = new Map<number, string>();
    const REASON: Record<string, string> = { e: 'same email', p: 'same phone', n: 'same name' };
    cards.forEach((card, i) => {
      const keys = dedupe === 'none' ? [] : matchKeys(card.contact, card.raw, String(dedupe));
      const shared = keys.find((k) => owner.has(k));
      const hit = shared === undefined ? undefined : owner.get(shared);
      // Keys are "e:", "p:" or "n:" and the value; the exact rule's key is the whole sorted card.
      if (shared !== undefined) reasons.set(i, (shared[1] === ':' ? REASON[shared[0]!] : undefined) ?? 'identical');
      const group = hit ?? groups.push({ first: i, members: [] }) - 1;
      groups[group]!.members.push(i);
      for (const k of keys) if (!owner.has(k)) owner.set(k, group);
    });
    const outCards = groups.map((g) => {
      if (g.members.length === 1 || duplicates === 'keep-first') return cards[g.first]!.raw;
      const merged: Contact = structuredClone(cards[g.first]!.contact);
      for (const m of g.members.slice(1)) combineContacts(merged, cards[m]!.contact);
      return writeVcard(merged, '3.0');
    });
    const removed = cards.length - groups.length;
    const dupes = groups.filter((g) => g.members.length > 1).map((g) => ({
      kept: displayName(cards[g.first]!.contact), copies: g.members.length - 1,
      others: g.members.slice(1).map((m) => ({ name: displayName(cards[m]!.contact), reason: reasons.get(m)! })),
    }));
    const base = safeFile(String(name).replace(/\.vcf$/i, ''));
    const encoder = new TextEncoder();
    const s = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
    const head = `${s(cards.length, 'contact')} read from ${files.length === 1 ? files[0]!.name : `${files.length} files`}${dedupe === 'none' ? '' : `; ${s(removed, 'duplicate')} ${duplicates === 'combine' ? 'combined' : 'removed'}`}`;
    // Name every card dropped (or folded in) and why, so a contact taken for a duplicate by mistake is seen.
    const dupeLines = dupes.slice(0, 50).map((d) => `  ${d.kept || '(no name)'}: ${duplicates === 'combine' ? 'combined with' : 'dropped'} ${d.others.map((o) => `${o.name || '(no name)'} (${o.reason})`).join(', ')}`);
    if (output === 'merge') {
      return {
        text: [`${head}; ${s(outCards.length, 'contact')} in ${base}.vcf`, ...dupeLines].join('\n'),
        data: { read: cards.length, written: outCards.length, duplicates: dupes },
        files: [{ name: `${base}.vcf`, type: 'text/vcard', bytes: encoder.encode(`${outCards.join('\r\n')}\r\n`) }],
      };
    }
    if (!Number.isInteger(perFile) || perFile < 1) throw new ToolError('"perFile" must be a whole number, 1 or more');
    const out: FileData[] = [];
    const used = new Map<string, number>();
    const width = String(Math.ceil(outCards.length / perFile)).length;
    for (let i = 0; i < outCards.length; i += perFile) {
      const chunk = outCards.slice(i, i + perFile);
      let stem = perFile === 1 ? safeFile(displayName(parseVcards(chunk[0]!)[0] ?? blank()) || `${base}-${i + 1}`) : `${base}-${String(i / perFile + 1).padStart(width, '0')}`;
      const seen = used.get(stem.toLowerCase()) ?? 0;
      used.set(stem.toLowerCase(), seen + 1);
      if (seen) stem = `${stem} (${seen + 1})`;
      out.push({ name: `${stem}.vcf`, type: 'text/vcard', bytes: encoder.encode(`${chunk.join('\r\n')}\r\n`) });
    }
    const lines = [`${head}; ${s(outCards.length, 'contact')} in ${s(out.length, 'file')}`, ...dupeLines];
    const data = { read: cards.length, written: outCards.length, files: out.map((f) => f.name), duplicates: dupes };
    if (zip) {
      const archive = zipSync(Object.fromEntries(out.map((f) => [f.name, f.bytes])), { mtime: new Date(1980, 0, 1) });
      return { text: lines.join('\n'), data, files: [{ name: `${base}.zip`, type: 'application/zip', bytes: archive }] };
    }
    return { text: lines.join('\n'), data, files: out };
  },
};
