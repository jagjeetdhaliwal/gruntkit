// A small ASN.1 DER reader and writer for PDF signatures: CMS (PKCS #7) SignedData and
// X.509 certificates. The reader keeps every element's byte offsets, so signed parts
// (signed attributes, the TBSCertificate) are checked over the bytes exactly as stored.
// It also reads BER indefinite lengths, which some signing tools write.

import { ToolError } from '../../errors.ts';

export interface Asn1 {
  /** The whole identifier octet: class, constructed bit and tag number (tag numbers below 31). */
  tag: number;
  /** Where the element starts and ends in `buf`, and where its content starts and ends. */
  start: number;
  contentStart: number;
  contentEnd: number;
  end: number;
  buf: Uint8Array;
  children: Asn1[];
}

export class Asn1Error extends Error {}

const fail = (message: string): never => { throw new Asn1Error(message); };

const MAX_DEPTH = 64;

function readElement(buf: Uint8Array, at: number, limit: number, depth: number): Asn1 {
  if (depth > MAX_DEPTH) fail('ASN.1 nesting is too deep');
  if (at + 2 > limit) fail('ASN.1 element is truncated');
  const tag = buf[at]!;
  if ((tag & 0x1f) === 0x1f) fail('ASN.1 high tag numbers are not supported');
  let pos = at + 1;
  const first = buf[pos++]!;
  const constructed = (tag & 0x20) !== 0;
  const children: Asn1[] = [];
  if (first === 0x80) {
    // BER indefinite length: children until an end-of-contents marker (00 00).
    if (!constructed) fail('indefinite length on a primitive ASN.1 element');
    const contentStart = pos;
    for (;;) {
      if (pos + 2 > limit) fail('ASN.1 indefinite-length element is not terminated');
      if (buf[pos] === 0 && buf[pos + 1] === 0) break;
      const child = readElement(buf, pos, limit, depth + 1);
      children.push(child);
      pos = child.end;
    }
    return { tag, start: at, contentStart, contentEnd: pos, end: pos + 2, buf, children };
  }
  let length = first;
  if (first & 0x80) {
    const count = first & 0x7f;
    if (count > 4) fail('ASN.1 length is too large');
    length = 0;
    for (let i = 0; i < count; i++) {
      if (pos >= limit) fail('ASN.1 length is truncated');
      length = length * 256 + buf[pos++]!;
    }
  }
  const contentStart = pos;
  const contentEnd = pos + length;
  if (contentEnd > limit) fail('ASN.1 element runs past the end of its container');
  if (constructed) {
    let p = contentStart;
    while (p < contentEnd) {
      const child = readElement(buf, p, contentEnd, depth + 1);
      children.push(child);
      p = child.end;
    }
  }
  return { tag, start: at, contentStart, contentEnd, end: contentEnd, buf, children };
}

/** Parse one element at the start of `bytes`; bytes after it (such as zero padding) are ignored. */
export const parseDer = (bytes: Uint8Array): Asn1 => readElement(bytes, 0, bytes.length, 0);

export const content = (node: Asn1): Uint8Array => node.buf.subarray(node.contentStart, node.contentEnd);
export const raw = (node: Asn1): Uint8Array => node.buf.subarray(node.start, node.end);

/** The child at `index`, or an error naming what was expected. */
export function child(node: Asn1 | undefined, index: number, what: string): Asn1 {
  const found = node?.children[index];
  if (!found) fail(`missing ${what}`);
  return found!;
}

export function expectTag(node: Asn1, tag: number, what: string): Asn1 {
  if (node.tag !== tag) fail(`${what} has tag 0x${node.tag.toString(16)}, expected 0x${tag.toString(16)}`);
  return node;
}

/** An OCTET STRING's bytes, joining the pieces of a BER constructed one. */
export function octets(node: Asn1): Uint8Array {
  if (node.tag === 0x04) return content(node);
  if (node.tag === 0x24) return concat(...node.children.map(octets));
  return fail('expected an OCTET STRING');
}

export function readOid(node: Asn1): string {
  expectTag(node, 0x06, 'object identifier');
  const bytes = content(node);
  const parts: number[] = [];
  let value = 0;
  for (const byte of bytes) {
    value = value * 128 + (byte & 0x7f);
    if (!(byte & 0x80)) {
      if (parts.length === 0) parts.push(value < 80 ? Math.floor(value / 40) : 2, value < 80 ? value % 40 : value - 80);
      else parts.push(value);
      value = 0;
    }
  }
  return parts.join('.');
}

export const toHex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/** An INTEGER's value as unsigned hex, without leading zero bytes (for serial numbers). */
export function integerHex(node: Asn1): string {
  expectTag(node, 0x02, 'integer');
  let bytes = content(node);
  while (bytes.length > 1 && bytes[0] === 0) bytes = bytes.subarray(1);
  return toHex(bytes);
}

export function smallInteger(node: Asn1): number {
  expectTag(node, 0x02, 'integer');
  let value = 0;
  for (const byte of content(node)) value = value * 256 + byte;
  return value;
}

/** UTCTime or GeneralizedTime as a Date. */
export function readTime(node: Asn1): Date {
  const text = new TextDecoder('latin1').decode(content(node));
  let match: RegExpExecArray | null;
  if (node.tag === 0x17) {
    match = /^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?Z$/.exec(text);
    if (!match) return fail(`unreadable UTCTime "${text}"`);
    const yy = Number(match[1]);
    return new Date(Date.UTC(yy >= 50 ? 1900 + yy : 2000 + yy, Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6] ?? 0)));
  }
  if (node.tag === 0x18) {
    match = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?(?:[.,](\d+))?Z$/.exec(text);
    if (!match) return fail(`unreadable GeneralizedTime "${text}"`);
    const ms = match[7] ? Math.round(Number(`0.${match[7]}`) * 1000) : 0;
    return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6] ?? 0), ms));
  }
  return fail('expected a time');
}

/** A directory string (UTF8String, PrintableString, IA5String, T61String, BMPString, UniversalString). */
export function readString(node: Asn1): string {
  const bytes = content(node);
  switch (node.tag) {
    case 0x1e: { // BMPString, UTF-16BE
      let out = '';
      for (let i = 0; i + 1 < bytes.length; i += 2) out += String.fromCharCode((bytes[i]! << 8) | bytes[i + 1]!);
      return out;
    }
    case 0x1c: { // UniversalString, UTF-32BE
      let out = '';
      for (let i = 0; i + 3 < bytes.length; i += 4) out += String.fromCodePoint(((bytes[i]! << 24) | (bytes[i + 1]! << 16) | (bytes[i + 2]! << 8) | bytes[i + 3]!) >>> 0);
      return out;
    }
    case 0x14: // T61String: treat as Latin-1, which covers what is found in practice
      return Array.from(bytes, (b) => String.fromCharCode(b)).join('');
    default:
      return new TextDecoder().decode(bytes);
  }
}

// ---------------------------------------------------------------------------
// Distinguished names

const NAME_KEYS: Record<string, string> = {
  '2.5.4.3': 'CN', '2.5.4.4': 'SN', '2.5.4.5': 'serialNumber', '2.5.4.6': 'C', '2.5.4.7': 'L', '2.5.4.8': 'ST',
  '2.5.4.9': 'street', '2.5.4.10': 'O', '2.5.4.11': 'OU', '2.5.4.12': 'title', '2.5.4.42': 'GN', '2.5.4.97': 'organizationIdentifier',
  '1.2.840.113549.1.9.1': 'emailAddress', '0.9.2342.19200300.100.1.25': 'DC', '0.9.2342.19200300.100.1.1': 'UID',
};

export interface NameAttribute { key: string; value: string }

export function readName(node: Asn1): NameAttribute[] {
  const out: NameAttribute[] = [];
  for (const rdn of node.children) {
    for (const pair of rdn.children) {
      const oid = readOid(child(pair, 0, 'name attribute type'));
      out.push({ key: NAME_KEYS[oid] ?? oid, value: readString(child(pair, 1, 'name attribute value')) });
    }
  }
  return out;
}

/** "CN=Ada Lovelace, O=Example, C=GB": most specific first, as RFC 4514 writes it. */
export const formatName = (name: NameAttribute[]): string =>
  [...name].reverse().map(({ key, value }) => `${key}=${/[,+"\\<>;]/.test(value) ? `"${value.replace(/["\\]/g, '\\$&')}"` : value}`).join(', ');

export const commonName = (name: NameAttribute[]): string | undefined => [...name].reverse().find((attr) => attr.key === 'CN')?.value;

// ---------------------------------------------------------------------------
// X.509 certificates

export interface Certificate {
  der: Uint8Array;
  tbs: Asn1;
  serialHex: string;
  serial: Asn1;
  issuerNode: Asn1;
  subjectNode: Asn1;
  issuer: NameAttribute[];
  subject: NameAttribute[];
  notBefore: Date;
  notAfter: Date;
  spki: Uint8Array;
  spkiNode: Asn1;
  signatureAlgorithm: Asn1;
  signature: Uint8Array;
  extensions: Map<string, { critical: boolean; value: Uint8Array }>;
}

export function readCertificate(der: Uint8Array): Certificate {
  const cert = parseDer(der);
  const own = der.subarray(cert.start, cert.end);
  const tbs = expectTag(child(cert, 0, 'TBSCertificate'), 0x30, 'TBSCertificate');
  const signatureAlgorithm = child(cert, 1, 'certificate signature algorithm');
  const signatureBits = expectTag(child(cert, 2, 'certificate signature'), 0x03, 'certificate signature');
  let i = tbs.children[0]?.tag === 0xa0 ? 1 : 0;
  const serial = child(tbs, i++, 'serial number');
  i++; // the inner signature algorithm
  const issuerNode = child(tbs, i++, 'issuer');
  const validity = child(tbs, i++, 'validity');
  const subjectNode = child(tbs, i++, 'subject');
  const spkiNode = child(tbs, i++, 'subject public key info');
  const extensions = new Map<string, { critical: boolean; value: Uint8Array }>();
  for (const extra of tbs.children.slice(i)) {
    if (extra.tag !== 0xa3) continue;
    for (const ext of child(extra, 0, 'extensions').children) {
      const critical = ext.children.length === 3 && ext.children[1]!.tag === 0x01 && content(ext.children[1]!)[0] !== 0;
      extensions.set(readOid(child(ext, 0, 'extension id')), { critical, value: octets(ext.children[ext.children.length - 1]!) });
    }
  }
  return {
    der: own, tbs, serial, serialHex: integerHex(serial), issuerNode, subjectNode,
    issuer: readName(issuerNode), subject: readName(subjectNode),
    notBefore: readTime(child(validity, 0, 'notBefore')), notAfter: readTime(child(validity, 1, 'notAfter')),
    spki: raw(spkiNode), spkiNode, signatureAlgorithm,
    signature: content(signatureBits).subarray(1), extensions,
  };
}

export const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((value, i) => value === b[i]);

/** The issuer and subject names are byte-for-byte the same. */
export const namesSelfIssued = (cert: Certificate): boolean => sameBytes(raw(cert.issuerNode), raw(cert.subjectNode));

// ---------------------------------------------------------------------------
// Writing DER

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

function lengthBytes(length: number): Uint8Array {
  if (length < 0x80) return Uint8Array.of(length);
  const bytes: number[] = [];
  for (let n = length; n > 0; n = Math.floor(n / 256)) bytes.unshift(n & 0xff);
  return Uint8Array.of(0x80 | bytes.length, ...bytes);
}

export const tlv = (tag: number, ...parts: Uint8Array[]): Uint8Array => {
  const body = concat(...parts);
  return concat(Uint8Array.of(tag), lengthBytes(body.length), body);
};

export const seq = (...parts: Uint8Array[]): Uint8Array => tlv(0x30, ...parts);

/** compareBytes for DER SET OF ordering: as octet strings, the shorter padded with zeros. */
function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff) return diff;
  }
  return 0;
}

/** A SET OF, sorted as DER requires; `tag` lets the same content be written as [0] IMPLICIT. */
export const setOf = (items: Uint8Array[], tag = 0x31): Uint8Array => tlv(tag, ...[...items].sort(compareBytes));

export const explicit = (n: number, ...parts: Uint8Array[]): Uint8Array => tlv(0xa0 + n, ...parts);

export function oid(dotted: string): Uint8Array {
  const parts = dotted.split('.').map(Number);
  const values = [parts[0]! * 40 + parts[1]!, ...parts.slice(2)];
  const out: number[] = [];
  for (const value of values) {
    const chunk: number[] = [value & 0x7f];
    for (let n = Math.floor(value / 128); n > 0; n = Math.floor(n / 128)) chunk.unshift(0x80 | (n & 0x7f));
    out.push(...chunk);
  }
  return tlv(0x06, Uint8Array.from(out));
}

/** An unsigned big-endian integer as a DER INTEGER (a zero byte is added when the top bit is set). */
export function uint(bytes: Uint8Array): Uint8Array {
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0) start++;
  const trimmed = bytes.subarray(start);
  return tlv(0x02, trimmed[0]! & 0x80 ? concat(Uint8Array.of(0), trimmed) : trimmed);
}

export const smallInt = (n: number): Uint8Array => uint(Uint8Array.of(n));
export const NULL = Uint8Array.of(0x05, 0x00);
export const octetString = (bytes: Uint8Array): Uint8Array => tlv(0x04, bytes);
export const bitString = (bytes: Uint8Array, unused = 0): Uint8Array => tlv(0x03, Uint8Array.of(unused), bytes);
export const utf8 = (text: string): Uint8Array => tlv(0x0c, new TextEncoder().encode(text));
export const bool = (value: boolean): Uint8Array => Uint8Array.of(0x01, 0x01, value ? 0xff : 0x00);

/**
 * UTCTime for 1950 to 2049 and GeneralizedTime outside those years, as RFC 5280 4.1.2.5 requires
 * (a two-digit year before 1950 would be read back as 20xx). GeneralizedTime has a four-digit year,
 * so a time before year 0 or after 9999 cannot be written.
 */
export function time(date: Date): Uint8Array {
  const year = date.getUTCFullYear();
  if (!Number.isFinite(date.getTime()) || year < 0 || year > 9999) throw new ToolError('A certificate time must fall between the years 0 and 9999 (GeneralizedTime has a four-digit year)');
  const digits = date.toISOString().slice(0, 19).replace(/[-:T]/g, '');
  return year >= 1950 && year < 2050
    ? tlv(0x17, new TextEncoder().encode(`${digits.slice(2)}Z`))
    : tlv(0x18, new TextEncoder().encode(`${digits}Z`));
}

/** A name with one common name. */
export const simpleName = (cn: string): Uint8Array => seq(tlv(0x31, seq(oid('2.5.4.3'), utf8(cn))));
