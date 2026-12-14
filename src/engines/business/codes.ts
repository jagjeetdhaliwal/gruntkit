// Codes and payment references checked offline: SKUs, Incoterms, SEPA and Swiss payment QR codes,
// BIC, ABA routing numbers, EU VAT numbers, GSTIN and PAN. Nothing is looked up online, so a code
// can pass every check and still not belong to anyone.
import type { Engine } from '../../registry.ts';
import { ToolError } from '../../registry.ts';
import { need, out } from '../calc/util.ts';
import { encodeQr, qrSvg } from '../design/qr.ts';
import { lines, fields } from './shared.ts';

// ----- shared checks -----

const COUNTRIES = new Set(('AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ '
  + 'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR '
  + 'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP '
  + 'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ '
  + 'NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW '
  + 'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ '
  + 'UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW XK').split(' '));

/** The English name of a region code, from the runtime's own data (Intl). */
function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Letters to numbers (A = 10 ... Z = 35) and the remainder mod 97, as for IBANs and RF references. */
function mod97(text: string): number {
  let rest = 0;
  for (const ch of text) {
    const value = ch >= 'A' && ch <= 'Z' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const digit of value) rest = (rest * 10 + Number(digit)) % 97;
  }
  return rest;
}

/** IBAN lengths of the countries in the SEPA scheme. */
// The EPC's list of SEPA scheme countries; Albania and Montenegro joined in November 2024, Moldova and North Macedonia
// in March 2025, Serbia in May 2025.
const SEPA_IBAN: Record<string, number> = {
  AL: 28, MD: 24, ME: 22, MK: 19, RS: 22,
  AD: 24, AT: 20, BE: 16, BG: 22, CH: 21, CY: 28, CZ: 24, DE: 22, DK: 18, EE: 20, ES: 24, FI: 18, FR: 27, GB: 22, GI: 23, GR: 27, HR: 21, HU: 28,
  IE: 22, IS: 26, IT: 27, LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MT: 31, NL: 18, NO: 15, PL: 28, PT: 25, RO: 24, SE: 24, SI: 19, SK: 24, SM: 27, VA: 22,
};

function checkIban(raw: string, what = 'iban'): string {
  const iban = raw.replace(/\s+/g, '').toUpperCase();
  need(/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban), `"${what}" (${raw.trim().slice(0, 40)}) is not an IBAN: two letters, two check digits, then up to 30 letters and digits`);
  const length = SEPA_IBAN[iban.slice(0, 2)];
  need(length, `"${what}": ${iban.slice(0, 2)} is not a SEPA country`);
  need(iban.length === length, `"${what}": a ${iban.slice(0, 2)} IBAN has ${length} characters, this has ${iban.length}`);
  need(mod97(iban.slice(4) + iban.slice(0, 4)) === 1, `"${what}": the check digits are wrong (mod 97 check failed), so there is a typing mistake`);
  return iban;
}

const BIC = /^([A-Z]{4})([A-Z]{2})([A-Z0-9]{2})([A-Z0-9]{3})?$/;

// ----- BIC / SWIFT -----

export const bicValidator: Engine = {
  id: 'business-bic',
  params: { bic: { type: 'string', required: true, description: 'The BIC (SWIFT code), 8 or 11 characters, such as DEUTDEFF or DEUTDEFF500.' } },
  run({ bic }) {
    // Spaces, hyphens and dots are only grouping, as in DEUT-DE-FF.
    const code = String(bic).replace(/[\s.\-]+/g, '').toUpperCase();
    const match = BIC.exec(code);
    if (!match) {
      return out({ valid: false, bic: code, problem: code.length === 8 || code.length === 11 ? 'The first six characters must be letters (bank code, then country) and the rest letters or digits' : `A BIC has 8 or 11 characters; this has ${code.length}` });
    }
    const [, bank, country, location, branch] = match;
    const known = COUNTRIES.has(country!);
    return out({
      valid: known, bic: code, bankCode: bank, country: country, countryName: known ? countryName(country!) : undefined,
      location, branch: branch === undefined || branch === 'XXX' ? 'XXX (head office)' : branch,
      problem: known ? undefined : `${country} is not an ISO 3166 country code`,
      note: location![1] === '0' ? 'A 0 as the second location character marks a test BIC, not used for live payments.' : location![1] === '1' ? 'A 1 as the second location character marks a passive participant, reached through another bank.' : undefined,
      checked: 'format and country code only; whether the bank exists needs the SWIFT directory',
    });
  },
};

// ----- ABA routing number -----

const DISTRICTS = ['', 'Boston', 'New York', 'Philadelphia', 'Cleveland', 'Richmond', 'Atlanta', 'Chicago', 'St. Louis', 'Minneapolis', 'Kansas City', 'Dallas', 'San Francisco'];

export const routingNumber: Engine = {
  id: 'business-aba-routing',
  params: { routingNumber: { type: 'string', required: true, description: 'The nine-digit ABA routing transit number, such as 011000015.' } },
  run({ routingNumber }) {
    const digits = String(routingNumber).replace(/[\s-]/g, '');
    if (!/^\d{9}$/.test(digits)) return out({ valid: false, routingNumber: digits, problem: 'A routing number is exactly nine digits' });
    // All zeros passes the 3-7-1 sum but is a placeholder in forms and test data, not a routing number.
    if (/^0{8}/.test(digits)) return out({ valid: false, routingNumber: digits, problem: `${digits} is not a routing number: the first eight digits are all 0, a placeholder rather than a bank` });
    const d = [...digits].map(Number);
    const sum = 3 * (d[0]! + d[3]! + d[6]!) + 7 * (d[1]! + d[4]! + d[7]!) + (d[2]! + d[5]! + d[8]!);
    const prefix = Number(digits.slice(0, 2));
    let kind: string | undefined;
    if (prefix === 0) kind = 'United States government';
    else if (prefix <= 12) kind = `primary, Federal Reserve district of ${DISTRICTS[prefix]}`;
    else if (prefix >= 21 && prefix <= 32) kind = `thrift institution, Federal Reserve district of ${DISTRICTS[prefix - 20]}`;
    else if (prefix >= 61 && prefix <= 72) kind = `electronic transactions, Federal Reserve district of ${DISTRICTS[prefix - 60]}`;
    else if (prefix === 80) kind = 'traveller\'s cheques';
    const checksum = sum % 10 === 0;
    return out({
      valid: checksum && kind !== undefined, routingNumber: digits, checksum: checksum ? 'passed' : 'failed', prefix: kind ?? `${digits.slice(0, 2)} is not a prefix in use`,
      checkDigit: (10 - ((3 * (d[0]! + d[3]! + d[6]!) + 7 * (d[1]! + d[4]! + d[7]!) + (d[2]! + d[5]!)) % 10)) % 10,
      checked: 'format, prefix and the 3-7-1 checksum only; whether a bank uses it needs the Fedwire or ACH directory',
    });
  },
};

// ----- EU VAT number -----

const digitsOf = (s: string) => [...s].map(Number);
const weighted = (digits: number[], weights: number[]) => weights.reduce((sum, w, i) => sum + w * digits[i]!, 0);

function luhn(s: string): boolean {
  let sum = 0;
  [...s].reverse().forEach((ch, i) => {
    let d = Number(ch);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  });
  return sum % 10 === 0;
}

/** ISO 7064 MOD 11,10, used by Germany and Croatia. */
function mod1110(s: string): boolean {
  let product = 10;
  for (const ch of s.slice(0, -1)) {
    let sum = (Number(ch) + product) % 10;
    if (sum === 0) sum = 10;
    product = (2 * sum) % 11;
  }
  const check = 11 - product === 10 ? 0 : 11 - product;
  return check === Number(s.at(-1));
}

type Check = (n: string) => boolean;

const VAT: Record<string, { name: string; pattern: RegExp; check?: Check }> = {
  AT: { name: 'Austria', pattern: /^U\d{8}$/, check: (n) => {
    const d = digitsOf(n.slice(1));
    let sum = 0;
    for (let i = 0; i < 7; i++) { const p = d[i]! * (i % 2 ? 2 : 1); sum += p > 9 ? p - 9 : p; }
    return (10 - ((sum + 4) % 10)) % 10 === d[7];
  } },
  BE: { name: 'Belgium', pattern: /^[01]\d{9}$/, check: (n) => 97 - (Number(n.slice(0, 8)) % 97) === Number(n.slice(8)) },
  BG: { name: 'Bulgaria', pattern: /^\d{9,10}$/ },
  CY: { name: 'Cyprus', pattern: /^\d{8}[A-Z]$/ },
  CZ: { name: 'Czechia', pattern: /^\d{8,10}$/ },
  DE: { name: 'Germany', pattern: /^\d{9}$/, check: mod1110 },
  DK: { name: 'Denmark', pattern: /^\d{8}$/, check: (n) => weighted(digitsOf(n), [2, 7, 6, 5, 4, 3, 2, 1]) % 11 === 0 },
  EE: { name: 'Estonia', pattern: /^10\d{7}$/, check: (n) => (10 - (weighted(digitsOf(n), [3, 7, 1, 3, 7, 1, 3, 7]) % 10)) % 10 === Number(n[8]) },
  EL: { name: 'Greece', pattern: /^\d{9}$/, check: (n) => (weighted(digitsOf(n), [256, 128, 64, 32, 16, 8, 4, 2]) % 11) % 10 === Number(n[8]) },
  ES: { name: 'Spain', pattern: /^[A-Z0-9]\d{7}[A-Z0-9]$/ },
  FI: { name: 'Finland', pattern: /^\d{8}$/, check: (n) => {
    const r = weighted(digitsOf(n), [7, 9, 10, 5, 8, 4, 2]) % 11;
    return r !== 1 && (r === 0 ? 0 : 11 - r) === Number(n[7]);
  } },
  FR: { name: 'France', pattern: /^[0-9A-HJ-NP-Z]{2}\d{9}$/, check: (n) => !/^\d{2}/.test(n) || (12 + 3 * (Number(n.slice(2)) % 97)) % 97 === Number(n.slice(0, 2)) },
  HR: { name: 'Croatia', pattern: /^\d{11}$/, check: mod1110 },
  HU: { name: 'Hungary', pattern: /^\d{8}$/, check: (n) => (10 - (weighted(digitsOf(n), [9, 7, 3, 1, 9, 7, 3]) % 10)) % 10 === Number(n[7]) },
  IE: { name: 'Ireland', pattern: /^(\d{7}[A-W][A-IW]?|\d[A-Z+*]\d{5}[A-W])$/, check: (n) => {
    // The old form 1X23456Y moves to 0234561Y before checking.
    const s = /^\d[A-Z+*]/.test(n) ? `0${n.slice(2, 7)}${n[0]}${n[7]}` : n;
    const extra = s.length === 9 && s[8] !== 'W' ? (s.charCodeAt(8) - 64) * 9 : 0;
    const r = (weighted(digitsOf(s.slice(0, 7)), [8, 7, 6, 5, 4, 3, 2]) + extra) % 23;
    return 'WABCDEFGHIJKLMNOPQRSTUV'[r] === s[7];
  } },
  IT: { name: 'Italy', pattern: /^\d{11}$/, check: luhn },
  LT: { name: 'Lithuania', pattern: /^(\d{9}|\d{12})$/ },
  LU: { name: 'Luxembourg', pattern: /^\d{8}$/, check: (n) => Number(n.slice(0, 6)) % 89 === Number(n.slice(6)) },
  LV: { name: 'Latvia', pattern: /^\d{11}$/ },
  MT: { name: 'Malta', pattern: /^\d{8}$/ },
  NL: { name: 'Netherlands', pattern: /^[0-9A-Z+*]{9}B\d{2}$/, check: (n) => {
    if (/^\d{9}B\d{2}$/.test(n)) {
      const d = digitsOf(n.slice(0, 9));
      if ((weighted(d, [9, 8, 7, 6, 5, 4, 3, 2]) - d[8]!) % 11 === 0) return true;
    }
    const text = `NL${n}`.replace(/\+/g, '36').replace(/\*/g, '37');
    return mod97(text) === 1;
  } },
  PL: { name: 'Poland', pattern: /^\d{10}$/, check: (n) => weighted(digitsOf(n), [6, 5, 7, 2, 3, 4, 5, 6, 7]) % 11 === Number(n[9]) },
  PT: { name: 'Portugal', pattern: /^\d{9}$/, check: (n) => {
    const r = 11 - (weighted(digitsOf(n), [9, 8, 7, 6, 5, 4, 3, 2]) % 11);
    return (r >= 10 ? 0 : r) === Number(n[8]);
  } },
  RO: { name: 'Romania', pattern: /^[1-9]\d{1,9}$/, check: (n) => {
    const body = n.slice(0, -1).padStart(9, '0');
    return ((weighted(digitsOf(body), [7, 5, 3, 2, 1, 7, 5, 3, 2]) * 10) % 11) % 10 === Number(n.at(-1));
  } },
  SE: { name: 'Sweden', pattern: /^\d{10}01$/, check: (n) => luhn(n.slice(0, 10)) },
  SI: { name: 'Slovenia', pattern: /^[1-9]\d{7}$/, check: (n) => {
    const r = 11 - (weighted(digitsOf(n), [8, 7, 6, 5, 4, 3, 2]) % 11);
    return r !== 11 && (r === 10 ? 0 : r) === Number(n[7]);
  } },
  SK: { name: 'Slovakia', pattern: /^[1-9]\d{9}$/, check: (n) => BigInt(n) % 11n === 0n },
  XI: { name: 'Northern Ireland (UK, for goods)', pattern: /^(\d{9}|\d{12}|GD[0-4]\d{2}|HA[5-9]\d{2})$/, check: (n) => gbCheck(n) },
  GB: { name: 'United Kingdom (not EU)', pattern: /^(\d{9}|\d{12}|GD[0-4]\d{2}|HA[5-9]\d{2})$/, check: (n) => gbCheck(n) },
};

function gbCheck(n: string): boolean {
  if (/^(GD|HA)/.test(n)) return true;
  const d = digitsOf(n.slice(0, 9));
  const total = weighted(d, [8, 7, 6, 5, 4, 3, 2]) + Number(n.slice(7, 9));
  return total % 97 === 0 || (total + 55) % 97 === 0;
}

export const vatNumber: Engine = {
  id: 'business-vat-number',
  params: { vatNumber: { type: 'string', required: true, description: 'The VAT number with its country prefix, such as DE136695976, NL805734958B01 or IE6388047V.' } },
  run({ vatNumber }) {
    const code = String(vatNumber).replace(/[\s.\-]/g, '').toUpperCase();
    if (!code) return out({ valid: false, vatNumber: code, problem: 'Type a VAT number with its country prefix, such as DE136695976' });
    const prefix = code.slice(0, 2) === 'GR' ? 'EL' : code.slice(0, 2);
    const rule = VAT[prefix];
    if (!rule) return out({ valid: false, vatNumber: code, problem: `${code.slice(0, 2)} is not an EU VAT prefix covered here (EU countries use their ISO code, except EL for Greece; XI is Northern Ireland and GB is shown too)` });
    const body = code.slice(2);
    if (!rule.pattern.test(body)) return out({ valid: false, vatNumber: `${prefix}${body}`, country: rule.name, problem: `${body} does not have the format of a ${rule.name} VAT number` });
    const passed = rule.check ? rule.check(body) : undefined;
    return out({
      valid: passed !== false, vatNumber: `${prefix}${body}`, country: rule.name, format: 'passed',
      checksum: passed === undefined ? 'not checked for this country' : passed ? 'passed' : 'failed',
      checked: 'offline: the format and check digits only. Whether the number is registered and active needs the EU VIES service (or HMRC for GB).',
    });
  },
};

// ----- GSTIN and PAN -----

const STATES: Record<string, string> = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan',
  '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya',
  '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat', '25': 'Daman and Diu (before 2020)',
  '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra', '28': 'Andhra Pradesh (before 2014)', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala',
  '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman and Nicobar Islands', '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other Territory', '99': 'Centre Jurisdiction',
};

const HOLDERS: Record<string, string> = {
  P: 'individual', C: 'company', H: 'Hindu undivided family', F: 'firm or LLP', A: 'association of persons', T: 'trust',
  B: 'body of individuals', L: 'local authority', J: 'artificial juridical person', G: 'government',
};

const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** The GSTIN check character: base-36 values times alternating 1 and 2, with the products' base-36 digits summed. */
export function gstinCheck(first14: string): string {
  let sum = 0;
  [...first14].forEach((ch, i) => {
    const product = B36.indexOf(ch) * (i % 2 ? 2 : 1);
    sum += Math.floor(product / 36) + (product % 36);
  });
  return B36[(36 - (sum % 36)) % 36]!;
}

export const gstinValidator: Engine = {
  id: 'india-gstin',
  params: { code: { type: 'string', required: true, description: 'A 15-character GSTIN (such as 27AAPFU0939F1ZV) or a 10-character PAN (such as AAPFU0939F).' } },
  run({ code }) {
    const text = String(code).replace(/\s+/g, '').toUpperCase();
    const pan = text.length === 10 ? text : text.slice(2, 12);
    const panOk = /^[A-Z]{3}[PCHFATBLJG][A-Z]\d{4}[A-Z]$/.test(pan);
    if (text.length === 10) {
      return out({
        valid: panOk, kind: 'PAN', pan: text, holderType: panOk ? HOLDERS[text[3]!] : undefined,
        problem: panOk ? undefined : 'A PAN is five letters (the fourth shows the holder type), four digits and a letter',
        checked: 'format only; a PAN has no public check digit, and whether it is issued needs the Income Tax Department',
      });
    }
    need(text.length === 15, `A GSTIN has 15 characters and a PAN 10; this has ${text.length}`);
    const shape = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(text);
    // IDs the GST system issues to others than regular taxpayers have other layouts; say so rather than call them invalid.
    const other = shape ? undefined
      : /^\d{2}[A-Z0-9]{11}D[0-9A-Z]$/.test(text) ? 'a TDS deductor (D as the 14th character)'
        : /^\d{2}[A-Z0-9]{11}C[0-9A-Z]$/.test(text) ? 'a TCS collector (C as the 14th character)'
          : /^\d{4}[A-Z]{3}\d{5}[A-Z]{3}$/.test(text) ? 'a UN body, embassy or overseas supplier (a unique ID, not PAN-based)' : undefined;
    if (other) {
      return out({
        kind: 'GSTIN (not a regular taxpayer)', gstin: text, state: STATES[text.slice(0, 2)] ? `${text.slice(0, 2)} ${STATES[text.slice(0, 2)]}` : undefined,
        note: `This looks like the ID of ${other}. This checker covers regular, PAN-based GSTINs only, so it is not checked.`,
        checked: 'nothing: check it on the GST portal.',
      });
    }
    const state = STATES[text.slice(0, 2)];
    const expected = shape ? gstinCheck(text.slice(0, 14)) : undefined;
    const problems: string[] = [];
    if (!shape) problems.push('The format is: 2-digit state code, 10-character PAN, entity number (1-9 or A-Z), Z, check character');
    if (shape && !state) problems.push(`${text.slice(0, 2)} is not a GST state code`);
    if (shape && !panOk) problems.push(`The PAN part ${pan} has an unknown holder type`);
    if (expected && expected !== text[14]) problems.push(`The check character should be ${expected}, not ${text[14]}`);
    return out({
      valid: problems.length === 0, kind: 'GSTIN', gstin: text, state: state ? `${text.slice(0, 2)} ${state}` : undefined, pan,
      holderType: panOk ? HOLDERS[pan[3]!] : undefined, registrationNumber: shape ? text[12] : undefined,
      checkCharacter: expected ? (expected === text[14] ? 'passed' : 'failed') : undefined,
      problem: problems.length ? problems.join('; ') : undefined,
      checked: 'offline: format, state code and check character. Whether it is registered and active needs the GST portal.',
    });
  },
};

// ----- SKU generator -----

function abbreviate(text: string, length: number): string {
  const clean = text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9 ]/g, '');
  const words = clean.split(' ').filter(Boolean);
  if (words.length > 1 && words.every((w) => /^[A-Z]/.test(w))) {
    // Several words: initials first, filled out from the last word.
    const initials = words.map((w) => w[0]).join('');
    return (initials.length >= length ? initials : initials + words.at(-1)!.slice(1)).slice(0, length);
  }
  return clean.replace(/ /g, '').slice(0, length);
}

export const skuGenerator: Engine = {
  id: 'business-sku',
  params: {
    base: { type: 'string', required: true, description: 'The product code or name that starts every SKU, such as TSH or "Linen shirt".' },
    options: { type: 'text', default: '', description: 'One attribute per line: "Name: value, value, ...", such as "Colour: Red, Navy Blue" then "Size: S, M, L". Give a value its own code with "=": "Navy Blue=NVY".' },
    codeLength: { type: 'number', default: 3, description: 'Characters taken from each value without its own code (1-8), and from the base when it is a name.' },
    separator: { type: 'string', default: '-', description: 'Between the parts of the SKU: "-", "_", "." or empty.' },
  },
  run({ base, options, codeLength, separator }) {
    need(Number.isInteger(codeLength) && codeLength >= 1 && codeLength <= 8, '"codeLength" must be a whole number from 1 to 8');
    const sep = String(separator ?? '');
    need(['', '-', '_', '.', '/'].includes(sep), '"separator" must be -, _, ., / or empty');
    const rawBase = String(base).trim();
    need(rawBase, 'Give the base code or product name');
    const head = /^[A-Za-z0-9_-]{1,12}$/.test(rawBase) && rawBase === rawBase.toUpperCase() ? rawBase : abbreviate(rawBase, Math.max(codeLength, 3));
    need(head, 'The base needs at least one Latin letter (A-Z) or digit; give a code such as JPN');
    const attributes = lines(options).map(({ line, at }) => {
      const match = /^(.+?)\s*:\s*(.+)$/.exec(line);
      need(match, `Option line ${at} ("${line.slice(0, 40)}") must be "Name: value, value"`);
      const values = fields(match[2]!).filter(Boolean).map((item) => {
        const [label, own] = item.split('=').map((part) => part.trim());
        const code = own ? own.toUpperCase().replace(/[^A-Z0-9]/g, '') : abbreviate(label!, codeLength);
        need(code, `Option line ${at}: "${item}" gives an empty code; add one with "=", such as "${label}=XX"`);
        return { label: label!, code };
      });
      const seen = new Map<string, string>();
      for (const v of values) {
        const other = seen.get(v.code);
        if (other) throw new ToolError(`Option line ${at}: "${other}" and "${v.label}" both give ${v.code}; give one its own code, such as "${v.label}=${v.code.slice(0, -1)}${v.label.toUpperCase().replace(/[^A-Z0-9]/g, '').at(-1) ?? 'X'}"`);
        seen.set(v.code, v.label);
      }
      return { name: match[1]!.trim(), values };
    });
    const names = new Map<string, number>();
    attributes.forEach((a, i) => {
      const key = a.name.toLowerCase();
      const first = names.get(key);
      if (first !== undefined) throw new ToolError(`The attribute "${a.name}" is listed twice; put all its values on one line, such as "${a.name}: ${[...attributes[first]!.values, ...a.values].map((v) => v.label).slice(0, 4).join(', ')}"`);
      names.set(key, i);
    });
    let combos: { sku: string[]; labels: string[] }[] = [{ sku: [head], labels: [] }];
    for (const attr of attributes) combos = combos.flatMap((c) => attr.values.map((v) => ({ sku: [...c.sku, v.code], labels: [...c.labels, v.label] })));
    need(combos.length <= 5000, `That makes ${combos.length} SKUs; the limit is 5,000`);
    // Different variants can still join into the same SKU (A + BC and AB + C with no separator).
    const made = new Map<string, string[]>();
    for (const c of combos) {
      const sku = c.sku.join(sep);
      const other = made.get(sku);
      if (other) throw new ToolError(`Two variants get the same SKU ${sku}: ${other.join(' / ')} and ${c.labels.join(' / ')}; use a separator or give the values codes of the same length`);
      made.set(sku, c.labels);
    }
    const skus = combos.map((c) => ({ sku: c.sku.join(sep), ...Object.fromEntries(attributes.map((a, i) => [a.name, c.labels[i]])) }));
    const quote = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
    const csv = [['sku', ...attributes.map((a) => a.name)].map(quote).join(','), ...combos.map((c) => [c.sku.join(sep), ...c.labels].map(quote).join(','))].join('\n');
    return { text: csv, data: { count: skus.length, skus } };
  },
};

// ----- Incoterms 2020 -----

interface Rule { code: string; name: string; mode: string; risk: string; carriage: string; insurance: string; exportClearance: string; importClearance: string; unloading: string }

const RULES: Rule[] = [
  { code: 'EXW', name: 'Ex Works', mode: 'any', risk: 'when the goods are made available at the seller\'s premises, not loaded', carriage: 'buyer arranges and pays all of it', insurance: 'none required; the buyer bears the risk throughout', exportClearance: 'buyer', importClearance: 'buyer', unloading: 'buyer' },
  { code: 'FCA', name: 'Free Carrier', mode: 'any', risk: 'when handed to the buyer\'s carrier at the named place (loaded, if that is the seller\'s premises)', carriage: 'buyer pays main carriage', insurance: 'none required', exportClearance: 'seller', importClearance: 'buyer', unloading: 'buyer' },
  { code: 'CPT', name: 'Carriage Paid To', mode: 'any', risk: 'when handed to the first carrier, even though the seller pays to the destination', carriage: 'seller pays to the named destination', insurance: 'none required', exportClearance: 'seller', importClearance: 'buyer', unloading: 'buyer, unless the carriage contract includes it' },
  { code: 'CIP', name: 'Carriage and Insurance Paid To', mode: 'any', risk: 'when handed to the first carrier', carriage: 'seller pays to the named destination', insurance: 'seller, at least all-risks cover (Institute Cargo Clauses A) for 110% of the value', exportClearance: 'seller', importClearance: 'buyer', unloading: 'buyer, unless the carriage contract includes it' },
  { code: 'DAP', name: 'Delivered at Place', mode: 'any', risk: 'at the named destination, ready for unloading', carriage: 'seller pays to the destination', insurance: 'none required; the seller bears the risk to the destination', exportClearance: 'seller', importClearance: 'buyer', unloading: 'buyer' },
  { code: 'DPU', name: 'Delivered at Place Unloaded', mode: 'any', risk: 'at the named destination, once unloaded', carriage: 'seller pays to the destination', insurance: 'none required; the seller bears the risk to the destination', exportClearance: 'seller', importClearance: 'buyer', unloading: 'seller' },
  { code: 'DDP', name: 'Delivered Duty Paid', mode: 'any', risk: 'at the named destination, ready for unloading', carriage: 'seller pays to the destination', insurance: 'none required; the seller bears the risk to the destination', exportClearance: 'seller', importClearance: 'seller, including import duties and taxes', unloading: 'buyer' },
  { code: 'FAS', name: 'Free Alongside Ship', mode: 'sea and inland waterway', risk: 'when placed alongside the ship at the port of shipment', carriage: 'buyer pays from the port of shipment', insurance: 'none required', exportClearance: 'seller', importClearance: 'buyer', unloading: 'buyer' },
  { code: 'FOB', name: 'Free on Board', mode: 'sea and inland waterway', risk: 'when the goods are on board the ship at the port of shipment', carriage: 'buyer pays from the port of shipment', insurance: 'none required', exportClearance: 'seller', importClearance: 'buyer', unloading: 'buyer' },
  { code: 'CFR', name: 'Cost and Freight', mode: 'sea and inland waterway', risk: 'when the goods are on board the ship at the port of shipment', carriage: 'seller pays to the port of destination', insurance: 'none required', exportClearance: 'seller', importClearance: 'buyer', unloading: 'buyer, unless the carriage contract includes it' },
  { code: 'CIF', name: 'Cost, Insurance and Freight', mode: 'sea and inland waterway', risk: 'when the goods are on board the ship at the port of shipment', carriage: 'seller pays to the port of destination', insurance: 'seller, at least minimum cover (Institute Cargo Clauses C) for 110% of the value', exportClearance: 'seller', importClearance: 'buyer', unloading: 'buyer, unless the carriage contract includes it' },
];

export const incoterms: Engine = {
  id: 'business-incoterms',
  params: { rule: { type: 'enum', values: ['all', ...RULES.map((r) => r.code)], default: 'all', description: 'One Incoterms 2020 rule, or all for a summary table.' } },
  run({ rule }) {
    const note = 'A plain summary of the Incoterms 2020 rules from the International Chamber of Commerce; Incoterms is an ICC trademark. Name the rule, place and edition in the contract, such as "FCA Rotterdam Incoterms 2020", and read the ICC text before relying on it.';
    if (rule === 'all') {
      // A short block per rule, so it reads on a narrow screen: who pays the main carriage and who clears customs on each side.
      const first = (text: string) => text.split(/[ ,]/)[0]!;
      const blocks = RULES.map((r) => [
        `${r.code}: ${r.name} (${r.mode === 'any' ? 'any transport' : r.mode})`,
        `  risk passes: ${r.risk}`,
        `  main carriage paid by: ${first(r.carriage)}`,
        `  export clearance: ${r.exportClearance}; import clearance and duties: ${first(r.importClearance)}`,
        `  insurance: ${r.insurance.startsWith('seller') ? `seller (${r.code === 'CIP' ? 'all risks, ICC A' : 'minimum, ICC C'})` : 'none required'}`,
      ].join('\n'));
      return {
        text: [...blocks, note].join('\n\n'),
        data: { rules: RULES.map((r) => ({ ...r, mainCarriagePaidBy: first(r.carriage) })) },
      };
    }
    const r = RULES.find((x) => x.code === rule)!;
    return {
      text: [`${r.code}: ${r.name} (Incoterms 2020)`, `transport: ${r.mode}`, `risk passes to the buyer: ${r.risk}`, `main carriage: ${r.carriage}`, `insurance: ${r.insurance}`,
        `export clearance: ${r.exportClearance}`, `import clearance and duties: ${r.importClearance}`, `unloading at destination: ${r.unloading}`, '', note].join('\n'),
      data: r,
    };
  },
};

// ----- SEPA (EPC) QR code -----

const svgParams = { scale: 6, margin: 4, dark: '#000000', light: '#ffffff' };

/** Line breaks of every kind: a payload whose fields are separated by line breaks cannot hold one inside a field. */
const LINE_BREAK = /[\r\n\v\f\u0085\u2028\u2029]/;

/**
 * Refuse a field that would break the line-per-field layout of a payment payload. A line break
 * would move every later field down a line, so a crafted name could put a different IBAN where
 * the payer's app reads the IBAN. Other control characters are refused too.
 */
function oneLine(value: string, field: string): string {
  need(!LINE_BREAK.test(value), `"${field}" must be on one line: a line break would shift every later field of the payment code`);
  need(!/[\u0000-\u001f\u007f]/.test(value), `"${field}" contains a control character (such as a tab); remove it`);
  return value;
}

/**
 * The characters the Swiss QR-bill permits (Implementation Guidelines v2.3, section 4.1.1): Basic
 * Latin, Latin-1 Supplement, Latin Extended-A, Ș ș Ț ț and the euro sign.
 */
function swissText(value: string, field: string): string {
  oneLine(value, field);
  for (const ch of value) {
    const c = ch.codePointAt(0)!;
    const ok = (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0x17f) || (c >= 0x218 && c <= 0x21b) || c === 0x20ac;
    need(ok, `"${field}" contains "${ch}" (U+${c.toString(16).toUpperCase().padStart(4, '0')}), which the Swiss QR-bill does not permit; use Latin letters, digits and common punctuation`);
  }
  return value;
}

export const sepaQr: Engine = {
  id: 'business-epc-qr',
  params: {
    name: { type: 'string', required: true, description: 'Name of the person or business being paid (up to 70 characters).' },
    iban: { type: 'string', required: true, description: 'IBAN of the account being paid; it is checked before the code is made.' },
    bic: { type: 'string', default: '', description: 'BIC of the bank, optional within the EEA.' },
    amount: { type: 'number', description: 'Amount in euros (0.01 to 999,999,999.99). Leave out to let the payer type it.' },
    reference: { type: 'string', default: '', description: 'A structured creditor reference (RF...), up to 35 characters. Give this or text, not both.' },
    text: { type: 'string', default: '', description: 'Remittance text, such as the invoice number (up to 140 characters).' },
    purpose: { type: 'string', default: '', description: 'Optional four-letter purpose code, such as GDDS (goods) or SCVE (services).' },
    information: { type: 'string', default: '', description: 'A note shown to the payer (up to 70 characters).' },
  },
  run(args) {
    for (const key of ['name', 'iban', 'bic', 'reference', 'text', 'purpose', 'information']) oneLine(String(args[key] ?? '').trim(), key);
    const name = String(args.name).trim();
    need(name && name.length <= 70, '"name" must be 1 to 70 characters');
    const iban = checkIban(args.iban);
    const bic = String(args.bic ?? '').replace(/\s+/g, '').toUpperCase();
    need(!bic || BIC.test(bic), '"bic" must be 8 or 11 letters and digits, such as DEUTDEFF');
    let amount = '';
    if (args.amount !== undefined) {
      need(args.amount >= 0.01 && args.amount <= 999999999.99 && Math.round(args.amount * 100) === Number((args.amount * 100).toFixed(6)), '"amount" must be from 0.01 to 999999999.99 with at most two decimals');
      amount = `EUR${(Math.round(args.amount * 100) / 100).toFixed(2)}`;
    }
    const reference = String(args.reference ?? '').replace(/\s+/g, '').toUpperCase();
    const text = String(args.text ?? '').trim();
    need(!(reference && text), 'Give a structured reference or remittance text, not both');
    if (reference) need(/^RF\d{2}[A-Z0-9]{1,21}$/.test(reference) && mod97(reference.slice(4) + reference.slice(0, 4)) === 1, '"reference" must be a valid RF creditor reference (ISO 11649), such as RF18539007547034');
    need(text.length <= 140, '"text" must be at most 140 characters');
    const purpose = String(args.purpose ?? '').trim().toUpperCase();
    need(!purpose || /^[A-Z]{4}$/.test(purpose), '"purpose" must be four letters');
    const info = String(args.information ?? '').trim();
    need(info.length <= 70, '"information" must be at most 70 characters');
    const parts = ['BCD', '002', '1', 'SCT', bic, name, iban, amount, purpose, reference, text, info];
    while (parts.at(-1) === '') parts.pop();
    const payload = parts.join('\n');
    const bytes = new TextEncoder().encode(payload);
    need(bytes.length <= 331, `The payload is ${bytes.length} bytes; an EPC QR code holds at most 331`);
    const symbol = encodeQr(bytes, 'M');
    return {
      text: qrSvg(symbol, svgParams),
      data: { payload, iban, amount: amount || null, version: symbol.version, modules: symbol.size, standard: 'EPC069-12 version 002, UTF-8, error correction M' },
    };
  },
};

// ----- Swiss QR-bill -----

/** The Swiss "modulo 10 recursive" check digit used for QR references. */
export function mod10Recursive(digits: string): number {
  const table = [0, 9, 4, 6, 8, 2, 7, 1, 3, 5];
  let carry = 0;
  for (const ch of digits) carry = table[(carry + Number(ch)) % 10]!;
  return (10 - carry) % 10;
}

function address(prefix: string, a: Record<string, any>, required: boolean): string[] {
  for (const key of ['Name', 'Street', 'BuildingNumber', 'Postcode', 'Town', 'Country']) swissText(String(a[`${prefix}${key}`] ?? '').trim(), `${prefix}${key}`);
  const name = String(a[`${prefix}Name`] ?? '').trim();
  if (!name && !required) {
    // An address without a name cannot go in the code; refuse rather than drop it without a word.
    const typed = ['Street', 'BuildingNumber', 'Postcode', 'Town'].some((key) => String(a[`${prefix}${key}`] ?? '').trim());
    need(!typed, `Give the ${prefix}'s name ("${prefix}Name"), or clear the ${prefix} address`);
    return ['', '', '', '', '', '', ''];
  }
  need(name && name.length <= 70, `"${prefix}Name" must be 1 to 70 characters`);
  const street = String(a[`${prefix}Street`] ?? '').trim();
  const number = String(a[`${prefix}BuildingNumber`] ?? '').trim();
  const postcode = String(a[`${prefix}Postcode`] ?? '').trim();
  const town = String(a[`${prefix}Town`] ?? '').trim();
  const country = String(a[`${prefix}Country`] ?? 'CH').trim().toUpperCase();
  need(street.length <= 70 && number.length <= 16, `"${prefix}Street" is at most 70 characters and the building number 16`);
  need(postcode && postcode.length <= 16 && town && town.length <= 35, `Give "${prefix}Postcode" (up to 16 characters) and "${prefix}Town" (up to 35)`);
  need(COUNTRIES.has(country), `"${prefix}Country" must be a two-letter country code such as CH`);
  return ['S', name, street, number, postcode, town, country];
}

const addressParams = (prefix: string, who: string, required: boolean) => ({
  [`${prefix}Name`]: { type: 'string', ...(required ? { required: true } : { default: '' }), description: `${who}: name.` },
  [`${prefix}Street`]: { type: 'string', default: '', description: `${who}: street.` },
  [`${prefix}BuildingNumber`]: { type: 'string', default: '', description: `${who}: building number.` },
  [`${prefix}Postcode`]: { type: 'string', default: '', description: `${who}: postcode.` },
  [`${prefix}Town`]: { type: 'string', default: '', description: `${who}: town.` },
  [`${prefix}Country`]: { type: 'string', default: 'CH', description: `${who}: two-letter country code.` },
}) as Record<string, { type: 'string'; description: string; required?: boolean; default?: string }>;

export const swissQrBill: Engine = {
  id: 'business-swiss-qr-bill',
  params: {
    iban: { type: 'string', required: true, description: 'The creditor\'s CH or LI IBAN or QR-IBAN.' },
    ...addressParams('creditor', 'Creditor (being paid)', true),
    amount: { type: 'number', description: 'Amount (0.01 to 999,999,999.99). Leave out for the payer to fill in.' },
    currency: { type: 'enum', values: ['CHF', 'EUR'], default: 'CHF', description: 'Currency.' },
    ...addressParams('debtor', 'Debtor (paying), optional', false),
    reference: { type: 'string', default: '', description: 'A 27-digit QR reference (needed with a QR-IBAN) or an RF creditor reference; empty for none.' },
    message: { type: 'string', default: '', description: 'Unstructured message to the payee, such as the invoice number (up to 140 characters).' },
    billingInformation: { type: 'string', default: '', description: 'Optional structured billing information (such as Swico S1), up to 140 characters with the message.' },
  },
  run(args) {
    for (const key of ['iban', 'reference', 'message', 'billingInformation']) swissText(String(args[key] ?? '').trim(), key);
    const iban = String(args.iban).replace(/\s+/g, '').toUpperCase();
    need(/^(CH|LI)\d{19}$/.test(iban.slice(0, 4) + iban.slice(4).replace(/[A-Z]/g, '0')) && iban.length === 21, '"iban" must be a 21-character CH or LI IBAN');
    need(mod97(iban.slice(4) + iban.slice(0, 4)) === 1, '"iban": the check digits are wrong (mod 97 check failed)');
    const iid = Number(iban.slice(4, 9));
    const qrIban = iid >= 30000 && iid <= 31999;
    const reference = String(args.reference ?? '').replace(/\s+/g, '').toUpperCase();
    let type = 'NON';
    if (qrIban) {
      need(/^\d{27}$/.test(reference), 'A QR-IBAN needs a 27-digit QR reference');
      type = 'QRR';
    } else if (reference) {
      need(!/^\d+$/.test(reference), 'A QR reference can only be used with a QR-IBAN; use an RF creditor reference with an ordinary IBAN');
      type = 'SCOR';
    }
    if (type === 'QRR') need(mod10Recursive(reference.slice(0, 26)) === Number(reference[26]), `The QR reference check digit should be ${mod10Recursive(reference.slice(0, 26))}`);
    if (type === 'SCOR') need(/^RF\d{2}[A-Z0-9]{1,21}$/.test(reference) && mod97(reference.slice(4) + reference.slice(0, 4)) === 1, '"reference" must be a valid RF creditor reference (ISO 11649)');
    let amount = '';
    if (args.amount !== undefined) {
      need(args.amount >= 0.01 && args.amount <= 999999999.99 && Math.round(args.amount * 100) === Number((args.amount * 100).toFixed(6)), '"amount" must be from 0.01 to 999999999.99 with at most two decimals');
      amount = (Math.round(args.amount * 100) / 100).toFixed(2);
    }
    const message = String(args.message ?? '').trim();
    const billing = String(args.billingInformation ?? '').trim();
    need(message.length + billing.length <= 140, 'The message and billing information together must be at most 140 characters');
    const parts = ['SPC', '0200', '1', iban, ...address('creditor', args, true), '', '', '', '', '', '', '', amount, args.currency, ...address('debtor', args, false),
      type, type === 'NON' ? '' : reference, message, 'EPD', ...(billing ? [billing] : [])];
    const payload = parts.join('\n');
    const bytes = new TextEncoder().encode(payload);
    need(bytes.length <= 997, `The payload is ${bytes.length} bytes; a Swiss QR code holds at most 997`);
    const symbol = encodeQr(bytes, 'M');
    need(symbol.version <= 25, 'The payload needs a QR code larger than version 25; shorten the texts');
    // The Swiss cross: 7 mm on a 46 mm code, a white square with a black square and a white cross inside.
    const centre = svgParams.margin + symbol.size / 2;
    const outer = (7 / 46) * symbol.size;
    const inner = outer * (6 / 7);
    const long = inner * (20 / 32);
    const short = inner * (6 / 32);
    const sq = (side: number, fill: string, w = side, h = side) => `<rect x="${+(centre - w / 2).toFixed(4)}" y="${+(centre - h / 2).toFixed(4)}" width="${+w.toFixed(4)}" height="${+h.toFixed(4)}" fill="${fill}"/>`;
    const cross = sq(outer, '#ffffff') + sq(inner, '#000000') + sq(0, '#ffffff', long, short) + sq(0, '#ffffff', short, long);
    const svg = qrSvg(symbol, svgParams).replace('</svg>', `${cross}</svg>`);
    return {
      text: svg,
      data: { payload, referenceType: type, qrIban, version: symbol.version, modules: symbol.size, standard: 'Swiss Implementation Guidelines for the QR-bill, version 2.3, structured addresses (S), error correction M', layout: 'Print the code at 46 x 46 mm; this gives the code only, not the receipt and payment part of the slip.' },
    };
  },
};
