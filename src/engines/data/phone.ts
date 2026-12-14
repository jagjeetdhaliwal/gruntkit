// Phone numbers: parse, format, check and find them, with Google's numbering-plan
// data as packaged by libphonenumber-js ("max" metadata, which knows number types).
// The library is about 150 KB, so it is loaded on first use and never at startup.
import type { CountryCode, NumberType, PhoneNumber } from 'libphonenumber-js/max';
import { ToolError, type Engine } from '../../registry.ts';

/** The exact library version; worked examples depend on its metadata. package.json pins the same. */
export const PHONE_LIBRARY = 'libphonenumber-js 1.13.18';

type Lib = typeof import('libphonenumber-js/max');
let lib: Promise<Lib> | undefined;
const load = (): Promise<Lib> => (lib ??= import('libphonenumber-js/max'));

const TYPES: Record<NonNullable<NumberType>, string> = {
  FIXED_LINE: 'fixed line',
  MOBILE: 'mobile',
  FIXED_LINE_OR_MOBILE: 'fixed line or mobile',
  TOLL_FREE: 'toll free',
  PREMIUM_RATE: 'premium rate',
  SHARED_COST: 'shared cost',
  VOIP: 'VoIP',
  PERSONAL_NUMBER: 'personal number',
  PAGER: 'pager',
  UAN: 'company number (UAN)',
  VOICEMAIL: 'voicemail',
};

let regionNames: Intl.DisplayNames | undefined;
function countryName(code: string | undefined): string | undefined {
  if (!code) return undefined;
  try {
    regionNames ??= new Intl.DisplayNames(['en-GB'], { type: 'region' });
    const name = regionNames.of(code);
    return name && name !== code ? name : undefined;
  } catch {
    return undefined;
  }
}

/** Read the default-country argument: blank, or a two-letter code the metadata knows. */
async function defaultCountry(value: unknown): Promise<CountryCode | undefined> {
  const typed = String(value ?? '').trim().toUpperCase();
  if (!typed) return undefined;
  // Common names that are not the ISO code: the United Kingdom's is GB, not UK.
  const code = ({ UK: 'GB', EL: 'GR' } as Record<string, string>)[typed] ?? typed;
  const { isSupportedCountry } = await load();
  if (!isSupportedCountry(code)) throw new ToolError(`Unknown country "${code}": give a two-letter ISO 3166 code such as GB, US, DE or IN, or leave it blank.`);
  return code;
}

export interface PhoneInfo {
  /** The line as typed. */
  input: string;
  /** The number exists in the numbering plan of its country. */
  valid: boolean;
  /** The number has a length that its calling code allows. */
  possible: boolean;
  e164?: string;
  international?: string;
  national?: string;
  rfc3966?: string;
  /** ISO 3166 code, when the number belongs to one country or territory. */
  country?: string;
  countryName?: string;
  callingCode?: string;
  /** Plain words such as "mobile" or "fixed line"; absent when the data does not say. */
  type?: string;
  extension?: string;
  /** Why the number is not valid, in plain words. */
  reason?: string;
}

const describe = (country: CountryCode | undefined) => (country ? ` for ${countryName(country) ?? country}` : '');

const KEYPAD = '22233344455566677778889999';

/**
 * A vanity number (1-800-FLOWERS) with its letters turned into the keypad digits they are on (ITU E.161),
 * as libphonenumber does. Only a number that starts with digits and has letters in its body is changed;
 * an extension written "ext. 12" or "x12" keeps its letters.
 */
function vanityDigits(input: string): string {
  const m = /^([+\d\s().-]*\d[+\d\s().-]*)([A-Za-z][A-Za-z\d\s().-]*?)(\s*(?:(?:ext\.?|extension|x|#)\s*\d+))?$/i.exec(input);
  if (!m || /^(?:ext\.?|extension|x)\s*\d/i.test(m[2]!.trim())) return input;
  return m[1]! + m[2]!.replace(/[A-Za-z]/g, (ch) => KEYPAD[ch.toUpperCase().charCodeAt(0) - 65]!) + (m[3] ?? '');
}

/** Parse one number, explaining any problem in plain words. */
export async function phoneInfo(text: string, country?: CountryCode): Promise<PhoneInfo> {
  const { parsePhoneNumberFromString, validatePhoneNumberLength } = await load();
  const input = text.trim();
  // With no default country, "00 44 ..." is the usual way to dial out, so read it as "+44 ...".
  const dialled = vanityDigits(input);
  const source = !country && /^00[1-9]/.test(dialled.replace(/[\s().-]/g, '')) ? dialled.replace(/^0\s*0/, '+') : dialled;
  const parsed = parsePhoneNumberFromString(source, country);
  if (!parsed) {
    const problem = validatePhoneNumberLength(source, country);
    const digits = source.replace(/\D/g, '');
    let reason: string;
    if (problem === 'INVALID_COUNTRY') {
      reason = source.trimStart().startsWith('+')
        ? 'the digits after + do not begin with a country calling code in use'
        : 'no country: start with + and the country calling code, or choose a default country';
    } else if (problem === 'TOO_SHORT') reason = `too short${describe(country)}`;
    else if (problem === 'TOO_LONG') reason = `too long${describe(country)}`;
    else reason = digits.length === 0 ? 'not a phone number (no digits)' : 'not a phone number';
    return { input, valid: false, possible: false, reason };
  }
  const info = details(parsed, input);
  if (!info.valid) {
    const problem = validatePhoneNumberLength(source, country);
    const where = info.country ? ` for ${info.countryName ?? info.country}` : ` for +${info.callingCode}`;
    info.reason = problem === 'TOO_SHORT' ? `too short${where}`
      : problem === 'TOO_LONG' ? `too long${where}`
      : problem === 'INVALID_LENGTH' ? `not a length used${where}`
      : `right length, but not in any number range allocated${where}`;
  }
  return info;
}

function details(parsed: PhoneNumber, input: string): PhoneInfo {
  const valid = parsed.isValid();
  const possible = parsed.isPossible();
  const type = valid ? parsed.getType() : undefined;
  const info: PhoneInfo = { input, valid, possible };
  if (possible || valid) {
    info.e164 = parsed.number;
    info.international = parsed.formatInternational();
    info.national = parsed.formatNational();
    info.rfc3966 = parsed.getURI();
  }
  if (parsed.country) {
    info.country = parsed.country;
    const name = countryName(parsed.country);
    if (name) info.countryName = name;
  }
  info.callingCode = parsed.countryCallingCode;
  if (type) info.type = TYPES[type] ?? type.toLowerCase();
  if (parsed.ext) info.extension = parsed.ext;
  return info;
}

const OUTPUTS = ['details', 'check', 'e164', 'international', 'national', 'rfc3966'] as const;
type Output = (typeof OUTPUTS)[number];
const FORMAT_KEY = { e164: 'e164', international: 'international', national: 'national', rfc3966: 'rfc3966' } as const;

const where = (info: PhoneInfo) => (info.country ? `${info.country} (${info.countryName ?? info.country})` : info.callingCode ? `calling code +${info.callingCode}, no single country` : 'unknown');

function detailBlock(info: PhoneInfo): string {
  const lines = [info.input];
  const row = (label: string, value: string) => lines.push(`  ${`${label}:`.padEnd(15)}${value}`);
  if (info.e164) {
    row('E.164', info.e164);
    row('International', info.international!);
    row('National', info.national!);
    row('RFC 3966', info.rfc3966!);
  }
  if (info.callingCode) row('Country', where(info));
  if (info.valid) row('Type', info.type ?? 'not known');
  if (info.extension) row('Extension', info.extension);
  row('Valid', info.valid ? 'yes' : `no: ${info.reason}`);
  return lines.join('\n');
}

function checkLine(info: PhoneInfo): string {
  if (!info.valid) return `invalid   ${info.input}: ${info.reason}`;
  const extra = [info.country ?? `+${info.callingCode}`, info.type].filter(Boolean).join(', ');
  return `valid     ${info.international} (${extra})`;
}

export const phoneFormat: Engine = {
  id: 'phone-format',
  params: {
    input: { type: 'text', description: 'Phone numbers, one per line, in any common style: +44 20 7946 0958, (212) 555-0199, 0049 30 901820, tel:+1-201-555-0123. An extension such as "ext. 12" is kept.', required: true },
    country: { type: 'string', description: 'Two-letter ISO country code (GB, US, DE, IN...) used for numbers written without +; blank means every number must start with + or 00.', default: '' },
    output: { type: 'enum', values: OUTPUTS, description: 'details: every format, the country, type and validity of each number; check: one line per number saying valid or why not; e164, international, national, rfc3966: only that format, one line per input line (a number that is not valid gives "invalid: reason", followed by how it would be written if it can be).', default: 'details' },
  },
  async run({ input, country, output }) {
    const fallback = await defaultCountry(country);
    const lines = String(input).split(/\r?\n/);
    const numbers: PhoneInfo[] = [];
    const out: string[] = [];
    const mode = output as Output;
    for (const line of lines) {
      if (!line.trim()) {
        if (mode in FORMAT_KEY) out.push('');
        continue;
      }
      const info = await phoneInfo(line, fallback);
      numbers.push(info);
      if (mode === 'details') out.push(detailBlock(info));
      else if (mode === 'check') out.push(checkLine(info));
      else {
        // A number that is not valid is flagged even when it can be written out, so no made-up number passes as good.
        const value = info[FORMAT_KEY[mode as keyof typeof FORMAT_KEY]];
        out.push(info.valid && value ? value : `invalid: ${info.reason}${value ? ` (${value})` : ''}`);
      }
    }
    if (numbers.length === 0) throw new ToolError('Enter at least one phone number.');
    const valid = numbers.filter((info) => info.valid).length;
    const text = mode === 'details' ? out.join('\n\n') : mode === 'check' ? out.join('\n') : out.join('\n').replace(/\n+$/, '');
    return { text, data: { count: numbers.length, valid, invalid: numbers.length - valid, numbers, library: PHONE_LIBRARY } };
  },
};

export interface FoundPhone extends PhoneInfo {
  /** Where the number starts in the text (UTF-16 offset), and how it was written. */
  index: number;
}

// A match that directly follows "+<digits>" is the tail of an international number that
// failed validation (for example "+1 (555) 123-4567"); reading it as a national number would be wrong.
const AFTER_PLUS = /\+[\d\s().-]*$/;

export const phoneExtract: Engine = {
  id: 'phone-extract',
  params: {
    input: { type: 'text', description: 'The text to search.', required: true },
    country: { type: 'string', description: 'Two-letter ISO country code (GB, US, DE, IN...) for numbers written without +; blank finds only numbers that start with + or a country code.', default: '' },
    format: { type: 'enum', values: ['e164', 'international', 'national', 'rfc3966'], description: 'How to write each number found.', default: 'e164' },
    unique: { type: 'boolean', description: 'List each number once, in order of first appearance, even if it was written in different ways.', default: true },
  },
  async run({ input, country, format, unique }) {
    const fallback = await defaultCountry(country);
    const { findNumbers } = await load();
    const text = String(input);
    // Only numbers that are valid in their country's numbering plan, so dates, prices and
    // order numbers are left alone.
    const found = findNumbers(text, { defaultCountry: fallback, v2: true, leniency: 'VALID' } as { defaultCountry?: CountryCode; v2: true });
    const numbers: FoundPhone[] = [];
    const seen = new Set<string>();
    for (const match of found) {
      if (AFTER_PLUS.test(text.slice(Math.max(0, match.startsAt - 12), match.startsAt))) continue;
      const info: FoundPhone = { ...details(match.number, text.slice(match.startsAt, match.endsAt)), index: match.startsAt };
      const key = info.rfc3966!;
      if (unique && seen.has(key)) continue;
      seen.add(key);
      numbers.push(info);
    }
    const key = format as keyof typeof FORMAT_KEY;
    const lines = numbers.map((info) => info[FORMAT_KEY[key]]!);
    return { text: lines.join('\n'), data: { count: numbers.length, matches: lines, numbers, library: PHONE_LIBRARY } };
  },
};
