import { zlibSync } from 'fflate';
import {
  PDFArray, PDFBool, PDFDict, PDFDocument, PDFHexString, PDFInvalidObject, PDFName, PDFNull, PDFNumber, PDFObjectStream, PDFParser,
  PDFRawStream, PDFRef, PDFStream, PDFStreamWriter, PDFString,
} from 'pdf-lib';
import type { PDFContext, PDFObject } from 'pdf-lib';
import { ToolError, type FileData } from '../../registry.ts';
import {
  authenticate, concat, createKeys, familyOf, objectCipher, passwordCandidates, permsAgree, randomBytes,
  type Bytes, type KeyParams, type Method, type ObjectCipher, type Role,
} from './security-crypto.ts';

// Reading and writing encrypted PDFs on top of pdf-lib's object model. pdf-lib parses and serialises
// objects but knows nothing about encryption, so this file adds what is missing: a parser that can get at
// encrypted object streams, a pass that decrypts or encrypts every string and stream, and a writer that
// packs object streams and the cross-reference stream of an encrypted file.

const name = (text: string): PDFName => PDFName.of(text);

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
const hexString = (bytes: Bytes): PDFHexString => {
  let text = '';
  for (let i = 0; i < bytes.length; i++) text += HEX[bytes[i]!];
  return PDFHexString.of(text);
};

const ascii = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(text, (ch) => ch.charCodeAt(0));

// ---------------------------------------------------------------------------
// Permissions (ISO 32000-2 table 22). Bit n of the table is value 1 << (n - 1).

export interface Permissions {
  /** "high" allows any printing, "low" only degraded printing, "none" no printing. */
  print: 'high' | 'low' | 'none';
  /** Copy or extract text and graphics. */
  copy: boolean;
  /** Change the page contents. */
  modify: boolean;
  /** Add or change annotations (and, with `modify`, form fields). */
  annotate: boolean;
  /** Fill in existing form fields, even when `annotate` is off. */
  fillForms: boolean;
  /** Insert, delete and rotate pages, and edit bookmarks. */
  assemble: boolean;
}

export const ALL_ALLOWED: Permissions = { print: 'high', copy: true, modify: true, annotate: true, fillForms: true, assemble: true };

const BIT = { print: 0x004, modify: 0x008, copy: 0x010, annotate: 0x020, fillForms: 0x100, accessibility: 0x200, assemble: 0x400, printHigh: 0x800 };

/**
 * /P for a set of permissions. Bits 7, 8 and 13 to 32 are set and bits 1 and 2 are clear, as the standard
 * requires. Bit 10 (extraction for accessibility) is always set: PDF 2.0 deprecates it and tells writers to set it.
 */
export function permissionsToP(permissions: Permissions): number {
  let p = 0xfffff0c0 | BIT.accessibility;
  if (permissions.print !== 'none') p |= BIT.print;
  if (permissions.print === 'high') p |= BIT.printHigh;
  if (permissions.copy) p |= BIT.copy;
  if (permissions.modify) p |= BIT.modify;
  if (permissions.annotate) p |= BIT.annotate;
  if (permissions.fillForms) p |= BIT.fillForms;
  if (permissions.assemble) p |= BIT.assemble;
  return p | 0;
}

/** Read /P. Revision 2 has only the first four permissions; the later bits then count as allowed. */
export function permissionsFromP(p: number, revision: number): Permissions {
  const on = (bit: number): boolean => (p & bit) !== 0;
  const later = revision >= 3;
  return {
    print: !on(BIT.print) ? 'none' : later && !on(BIT.printHigh) ? 'low' : 'high',
    copy: on(BIT.copy),
    modify: on(BIT.modify),
    annotate: on(BIT.annotate),
    fillForms: later ? on(BIT.fillForms) : on(BIT.annotate),
    assemble: later ? on(BIT.assemble) : on(BIT.modify),
  };
}

export const isRestricted = (permissions: Permissions): boolean =>
  permissions.print !== 'high' || !(permissions.copy && permissions.modify && permissions.annotate && permissions.fillForms && permissions.assemble);

export function describePermissions(permissions: Permissions): string {
  const word = (allowed: boolean): string => (allowed ? 'allowed' : 'not allowed');
  const print = permissions.print === 'high' ? 'allowed' : permissions.print === 'low' ? 'low quality only' : 'not allowed';
  return `printing ${print}; copying ${word(permissions.copy)}; modifying ${word(permissions.modify)}; annotating ${word(permissions.annotate)}; filling forms ${word(permissions.fillForms)}; assembling pages ${word(permissions.assemble)}`;
}

// ---------------------------------------------------------------------------
// The encryption dictionary of an existing file

export interface Security {
  /** For example "AES-256 (V5/R6)". */
  algorithm: string;
  version: number;
  revision: number;
  permissions: Permissions;
  /** /P as stored. */
  p: number;
  keys: KeyParams;
  perms?: Bytes;
  stream: Method;
  string: Method;
  embeddedFile: Method;
  /** Named crypt filters, for streams that pick their own with a /Crypt filter. */
  filters: Map<string, Method>;
}

const unsupported = (file: FileData, why: string): ToolError => new ToolError(`${file.name} is encrypted in a way this tool cannot handle: ${why}`);

const stringBytes = (object: PDFObject | undefined): Uint8Array | undefined =>
  object instanceof PDFString || object instanceof PDFHexString ? object.asBytes() : undefined;

function readSecurity(file: FileData, context: PDFContext): Security {
  const dict = context.lookup(context.trailerInfo.Encrypt);
  if (!(dict instanceof PDFDict)) throw new ToolError(`${file.name} names an encryption dictionary that is missing; the file is damaged`);
  const get = (key: string): PDFObject | undefined => dict.lookup(name(key));
  const number = (key: string): number | undefined => {
    const value = get(key);
    return value instanceof PDFNumber ? value.asNumber() : undefined;
  };
  const filter = get('Filter');
  if (filter !== name('Standard')) {
    const label = filter instanceof PDFName ? filter.decodeText() : 'none';
    throw unsupported(file, `its security handler is "${label}", not the password-based Standard handler (certificate and rights-management encryption are not supported)`);
  }
  const version = number('V') ?? 0;
  const revision = number('R') ?? 0;
  if (![1, 2, 4, 5].includes(version)) throw unsupported(file, `encryption version V=${version} is not one of 1, 2, 4 or 5`);
  if (!(revision >= 2 && revision <= 6) || (version === 5) !== revision >= 5) throw unsupported(file, `revision R=${revision} with V=${version} is not a known combination`);

  const filters = new Map<string, Method>();
  const cf = get('CF');
  const methodOf = (filterDict: PDFObject | undefined): Method => {
    const cfm = filterDict instanceof PDFDict ? filterDict.lookup(name('CFM')) : undefined;
    const label = cfm instanceof PDFName ? cfm.decodeText() : 'None';
    if (label === 'None') return 'none';
    if (version === 5 || label === 'AESV3') return 'aes256';
    if (label === 'V2') return 'rc4';
    if (label === 'AESV2') return 'aes128';
    throw unsupported(file, `crypt filter method "${label}" is unknown`);
  };
  if (version >= 4 && cf instanceof PDFDict) {
    for (const [key] of cf.entries()) filters.set(key.decodeText(), methodOf(cf.lookup(key)));
  }
  const named = (key: string, fallback: Method): Method => {
    const value = get(key);
    if (!(value instanceof PDFName)) return fallback;
    return value === name('Identity') ? 'none' : filters.get(value.decodeText()) ?? 'none';
  };
  const stream = version >= 4 ? named('StmF', 'none') : 'rc4';
  const string = version >= 4 ? named('StrF', 'none') : 'rc4';
  const embeddedFile = version >= 4 ? named('EFF', stream) : 'rc4';

  // Key length in bits, found the way readers find it: /Length, else the stream filter's /Length (which some
  // writers give in bytes), else 40 for V1 and V2 and 128 for V4.
  let bits = number('Length');
  if (version === 5) bits = 256;
  else if (version === 1) bits = 40;
  else if (!bits && version === 4) {
    const stmF = get('StmF');
    const filterDict = cf instanceof PDFDict && stmF instanceof PDFName ? cf.lookup(stmF) : undefined;
    const length = filterDict instanceof PDFDict ? filterDict.lookup(name('Length')) : undefined;
    bits = length instanceof PDFNumber ? length.asNumber() : 128;
    if (bits < 40) bits *= 8;
  }
  bits ??= 40;
  if (!Number.isInteger(bits) || bits < 40 || bits > 256 || bits % 8 !== 0 || (version < 5 && bits > 128)) throw unsupported(file, `key length ${bits} is not valid`);

  const o = stringBytes(get('O'));
  const u = stringBytes(get('U'));
  const rawP = number('P');
  if (!o || !u || rawP === undefined) throw new ToolError(`${file.name} has an encryption dictionary without /O, /U or /P; the file is damaged`);
  const p = rawP | 0;
  const idArray = context.lookup(context.trailerInfo.ID);
  const id = (idArray instanceof PDFArray && idArray.size() > 0 ? stringBytes(idArray.lookup(0)) : undefined) ?? new Uint8Array(0);
  const encryptMetadata = !(version >= 4 && get('EncryptMetadata') === PDFBool.False);

  const cipherName = stream === 'none' && string === 'none' ? 'no cipher' : (stream === 'none' ? string : stream) === 'rc4' ? 'RC4' : 'AES';
  return {
    algorithm: `${cipherName}${cipherName === 'no cipher' ? '' : `-${bits}`} (V${version}/R${revision})`,
    version, revision, p,
    permissions: permissionsFromP(p, revision),
    keys: { revision, keyLength: bits / 8, permissions: p, o, u, oe: stringBytes(get('OE')), ue: stringBytes(get('UE')), id, encryptMetadata },
    perms: stringBytes(get('Perms')),
    stream, string, embeddedFile, filters,
  };
}

// ---------------------------------------------------------------------------
// Parsing an encrypted file

const ENDSTREAM = ascii('endstream');

/**
 * pdf-lib's parser expands every object stream as it meets it, which fails when the stream is encrypted.
 * This parser is run twice. The first run sets object streams aside (and records them) so the encryption
 * dictionary and the stream lengths can be read. The second run is given the decrypted contents of each
 * object stream, in file order, and lets pdf-lib expand them as usual.
 *
 * It also repairs one thing that only matters for encrypted data: when a stream's /Length is an indirect
 * reference, pdf-lib finds the end of the data by searching for "endstream" and drops a line ending before
 * it, which can be a real byte of ciphertext. The declared length is used instead when it checks out.
 */
class EncryptedParser extends PDFParser {
  readonly objectStreams: { ref: PDFRef; stream: PDFRawStream }[] = [];
  /** Objects that came out of object streams: their strings are not encrypted individually. */
  readonly unpacked = new WeakSet<PDFObject>();
  private readonly file: Uint8Array;
  private readonly lengths: PDFContext | undefined;
  private readonly replacements: Bytes[] | undefined;
  private readonly starts = new WeakMap<PDFRawStream, number>();
  private current: PDFRef | undefined;
  private unpacking = false;
  private count = 0;

  constructor(file: Uint8Array, firstRun?: { context: PDFContext; objectStreams: Bytes[] }) {
    super(file, Infinity, false, false);
    this.file = file;
    this.lengths = firstRun?.context;
    this.replacements = firstRun?.objectStreams;
    // The header parser is private to pdf-lib; wrapping it is how the number of the object being read is known.
    const self = this as unknown as { parseIndirectObjectHeader(): PDFRef };
    const parseHeader = self.parseIndirectObjectHeader.bind(this);
    self.parseIndirectObjectHeader = () => {
      this.unpacking = false;
      this.current = undefined;
      return (this.current = parseHeader());
    };
    const context = this.context;
    const assign = context.assign.bind(context);
    context.assign = (ref, object) => {
      if (this.unpacking) this.unpacked.add(object);
      assign(ref, object);
    };
  }

  /** The stream with its data cut by the declared /Length, when that is an indirect number that fits the file. */
  withDeclaredLength(stream: PDFRawStream, lengths: PDFContext): PDFRawStream {
    const start = this.starts.get(stream);
    const lengthRef = stream.dict.get(PDFName.Length);
    if (start === undefined || !(lengthRef instanceof PDFRef)) return stream;
    const declared = lengths.lookup(lengthRef);
    if (!(declared instanceof PDFNumber)) return stream;
    const length = declared.asNumber();
    if (!Number.isInteger(length) || length < 0 || length === stream.contents.length || start + length > this.file.length) return stream;
    let at = start + length;
    while (at < this.file.length && (this.file[at] === 0x0d || this.file[at] === 0x0a || this.file[at] === 0x20 || this.file[at] === 0x09)) at++;
    if (!ENDSTREAM.every((byte, i) => this.file[at + i] === byte)) return stream;
    return PDFRawStream.of(stream.dict, this.file.slice(start, start + length));
  }

  protected override parseDictOrStream(): PDFDict | PDFStream {
    const parsed = super.parseDictOrStream();
    if (!(parsed instanceof PDFRawStream)) return parsed;
    let stream = parsed;
    if (stream.dict.get(PDFName.Length) instanceof PDFRef) {
      // pdf-lib searched for the end: the parser now sits just past "endstream", and the data ends before the line ending in front of it.
      let end = this.bytes.offset() - ENDSTREAM.length;
      if (this.file[end - 2] === 0x0d && this.file[end - 1] === 0x0a) end -= 2;
      else if (this.file[end - 1] === 0x0d || this.file[end - 1] === 0x0a) end -= 1;
      this.starts.set(stream, end - stream.contents.length);
      if (this.lengths) stream = this.withDeclaredLength(stream, this.lengths);
    }
    if (stream.dict.lookup(name('Type')) !== name('ObjStm')) return stream;
    if (!this.replacements) {
      if (this.current) this.objectStreams.push({ ref: this.current, stream });
      return PDFNull as unknown as PDFDict;
    }
    const contents = this.replacements[this.count++];
    if (!contents) return PDFNull as unknown as PDFDict;
    this.unpacking = true;
    return PDFRawStream.of(stream.dict, contents);
  }
}

// ---------------------------------------------------------------------------
// Walking objects to encrypt or decrypt them

interface Transform {
  string(bytes: Uint8Array, ref: PDFRef): Promise<Bytes>;
  /** Returns the new stream data; may edit the dictionary (to remove a /Crypt filter). */
  stream(stream: PDFStream, contents: Uint8Array, ref: PDFRef): Promise<Bytes>;
}

/** A signature dictionary: its /Contents is the one string in a file that is never encrypted. */
const isSignature = (dict: PDFDict): boolean => {
  const type = dict.get(name('Type'));
  return type === name('Sig') || type === name('DocTimeStamp') || (dict.has(name('ByteRange')) && dict.has(name('Contents')));
};

async function transformValue(value: PDFObject, ref: PDFRef, transform: Transform, depth: number): Promise<PDFObject> {
  if (value instanceof PDFString || value instanceof PDFHexString) return hexString(await transform.string(value.asBytes(), ref));
  if (depth > 200) return value;
  if (value instanceof PDFArray) {
    for (let i = 0; i < value.size(); i++) {
      const item = value.get(i);
      const next = await transformValue(item, ref, transform, depth + 1);
      if (next !== item) value.set(i, next);
    }
  } else if (value instanceof PDFDict) {
    const signature = isSignature(value);
    for (const [key, item] of value.entries()) {
      if (signature && key === name('Contents')) continue;
      const next = await transformValue(item, ref, transform, depth + 1);
      if (next !== item) value.set(key, next);
    }
  }
  return value;
}

/** Encrypt or decrypt one indirect object in place; a stream is replaced in the context by a new raw stream. */
async function transformObject(context: PDFContext, ref: PDFRef, object: PDFObject, transform: Transform): Promise<void> {
  if (object instanceof PDFStream) {
    if (object.dict.get(name('Type')) === name('XRef')) return;
    if (!(object instanceof PDFRawStream)) object.updateDict();
    const contents = object instanceof PDFRawStream ? object.contents : object.getContents();
    await transformValue(object.dict, ref, transform, 0);
    context.assign(ref, PDFRawStream.of(object.dict, new Uint8Array(await transform.stream(object, contents, ref))));
    return;
  }
  const next = await transformValue(object, ref, transform, 0);
  if (next !== object) context.assign(ref, next);
}

/**
 * Remove a /Crypt entry from a stream's filter list and return the crypt filter it named ("Identity" when it
 * named none), or undefined when the stream has no /Crypt filter. Encryption is the outermost layer, so
 * taking the entry out leaves the remaining filters correct for the decrypted data.
 */
function takeCryptFilter(dict: PDFDict): string | undefined {
  const filter = dict.lookup(name('Filter'));
  const parms = dict.lookup(name('DecodeParms'));
  const cryptName = (parm: PDFObject | undefined): string => {
    const value = parm instanceof PDFDict ? parm.lookup(name('Name')) : undefined;
    return value instanceof PDFName ? value.decodeText() : 'Identity';
  };
  if (filter === name('Crypt')) {
    dict.delete(name('Filter'));
    dict.delete(name('DecodeParms'));
    return cryptName(parms instanceof PDFArray ? parms.lookup(0) : parms);
  }
  if (!(filter instanceof PDFArray)) return undefined;
  for (let i = 0; i < filter.size(); i++) {
    if (filter.lookup(i) !== name('Crypt')) continue;
    const found = cryptName(parms instanceof PDFArray ? parms.lookup(i) : undefined);
    const keptFilters = filter.asArray().filter((_, index) => index !== i);
    const keptParms = parms instanceof PDFArray ? parms.asArray().filter((_, index) => index !== i) : undefined;
    if (keptFilters.length === 0) {
      dict.delete(name('Filter'));
      dict.delete(name('DecodeParms'));
    } else {
      dict.set(name('Filter'), dict.context.obj(keptFilters));
      if (keptParms) dict.set(name('DecodeParms'), dict.context.obj(keptParms));
    }
    return found;
  }
  return undefined;
}

function decryptor(security: Security, cipher: ObjectCipher): Transform {
  const methodFor = (stream: PDFStream): Method => {
    if (security.version < 4) return 'rc4';
    const explicit = takeCryptFilter(stream.dict);
    if (explicit !== undefined) return explicit === 'Identity' ? 'none' : security.filters.get(explicit) ?? 'none';
    const type = stream.dict.lookup(name('Type'));
    if (type === name('Metadata') && !security.keys.encryptMetadata) return 'none';
    if (type === name('EmbeddedFile')) return security.embeddedFile;
    return security.stream;
  };
  return {
    string: (bytes, ref) => cipher.decrypt(security.string, ref.objectNumber, ref.generationNumber, bytes),
    stream: (stream, contents, ref) => cipher.decrypt(methodFor(stream), ref.objectNumber, ref.generationNumber, contents),
  };
}

// ---------------------------------------------------------------------------
// Opening

export interface Opened {
  context: PDFContext;
  pages: number;
  /** Present when the file was encrypted; the context has then been decrypted. */
  security?: Security;
  /** Which password the caller's password turned out to be. */
  role?: Role;
}

const hasPdfHeader = (bytes: Uint8Array): boolean => {
  const limit = Math.min(bytes.length - 5, 1024);
  for (let i = 0; i <= limit; i++) {
    if (bytes[i] === 0x25 && bytes[i + 1] === 0x50 && bytes[i + 2] === 0x44 && bytes[i + 3] === 0x46 && bytes[i + 4] === 0x2d) return true;
  }
  return false;
};

/** Page count from the page tree's /Count; `undefined` when the catalog or page tree cannot be read. */
function countPages(context: PDFContext): number | undefined {
  const catalog = context.lookup(context.trailerInfo.Root);
  const pages = catalog instanceof PDFDict ? catalog.lookup(name('Pages')) : undefined;
  const count = pages instanceof PDFDict ? pages.lookup(name('Count')) : undefined;
  return count instanceof PDFNumber && Number.isInteger(count.asNumber()) && count.asNumber() >= 0 ? count.asNumber() : undefined;
}

const damaged = (file: FileData): ToolError => new ToolError(`${file.name} could not be parsed as a PDF; the file is damaged or incomplete`);

/**
 * Parse a PDF. If it is encrypted, `password` must be its owner password or a non-empty user password;
 * every string and stream is then decrypted and the encryption dictionary removed from the context, so
 * what is returned is always a plain document.
 *
 * A file that opens without a password but carries owner restrictions is only opened with its owner
 * password: this code does not strip restrictions from a file whose owner password is unknown.
 */
export async function openPdf(file: FileData, password: string | undefined, passwordParam: string): Promise<Opened> {
  if (!hasPdfHeader(file.bytes)) throw new ToolError(`${file.name} is not a PDF (no %PDF- header); pass a PDF file`);
  // The first run also answers whether the file is encrypted at all; a plain file is then loaded the usual way.
  let first: EncryptedParser;
  let firstContext: PDFContext;
  try {
    first = new EncryptedParser(file.bytes);
    firstContext = await first.parseDocument();
  } catch {
    throw damaged(file);
  }
  if (!firstContext.trailerInfo.Encrypt) {
    let plain: PDFDocument;
    try {
      plain = await PDFDocument.load(file.bytes, { updateMetadata: false });
    } catch {
      throw damaged(file);
    }
    try {
      return { context: plain.context, pages: plain.getPageCount() };
    } catch {
      throw new ToolError(`${file.name} could not be parsed as a PDF; its page tree is damaged`);
    }
  }
  const security = readSecurity(file, firstContext);

  // Authenticate. The empty password is tried too, to tell "no open password" apart from "wrong password".
  const family = familyOf(security.revision);
  const empty = await authenticate(new Uint8Array(0), security.keys);
  let match = empty?.role === 'owner' ? empty : undefined;
  if (!match && password) {
    for (const candidate of passwordCandidates(password, family)) {
      if (candidate.length === 0) continue;
      match = await authenticate(candidate, security.keys);
      if (match) break;
    }
  }
  if (!match) {
    const restricted = `${file.name} opens without a password but carries restrictions set with an owner password`;
    if (!password) {
      throw new ToolError(empty
        ? `${restricted}; give that owner password as "${passwordParam}" (restrictions are not removed without it)`
        : `${file.name} is password-protected (${security.algorithm}); give its password as "${passwordParam}"`);
    }
    throw new ToolError(empty
      ? `${restricted}, and "${passwordParam}" is not that owner password (restrictions are not removed without it)`
      : `"${passwordParam}" is not the password of ${file.name}; nothing was changed (this tool checks the password you give and does not search for one)`);
  }
  if (security.revision === 6 && !(await permsAgree(match.key, security.perms, security.p))) {
    throw new ToolError(`${file.name} has an inconsistent encryption dictionary (its /Perms entry does not match its permission flags), so it is not being rewritten`);
  }

  // pdf.js pads a short V4 key to 16 bytes; do the same so such files read the same way here.
  const fileKey = security.version === 4 && match.key.length < 16 ? concat(match.key, new Uint8Array(16 - match.key.length)) : match.key;
  const transform = decryptor(security, objectCipher(fileKey));

  let context: PDFContext;
  let second: EncryptedParser;
  try {
    const objectStreams: Bytes[] = [];
    for (const { ref, stream } of first.objectStreams) {
      const whole = first.withDeclaredLength(stream, firstContext);
      objectStreams.push(await transform.stream(whole, whole.contents, ref));
    }
    second = new EncryptedParser(file.bytes, { context: firstContext, objectStreams });
    context = await second.parseDocument();
  } catch (error) {
    if (error instanceof ToolError) throw error;
    throw damaged(file);
  }
  const encryptRef = context.trailerInfo.Encrypt;
  const encryptDict = context.lookup(encryptRef);
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    if (ref === encryptRef || object === encryptDict || second.unpacked.has(object) || object instanceof PDFInvalidObject) continue;
    await transformObject(context, ref, object, transform);
  }
  if (encryptRef instanceof PDFRef) context.delete(encryptRef);
  context.trailerInfo.Encrypt = undefined;

  const pages = countPages(context);
  if (pages === undefined) throw new ToolError(`${file.name} was decrypted but its page tree cannot be read; the file is damaged`);
  return { context, pages, security, role: match.role };
}

/** Serialise a plain (unencrypted) context the way the other PDF tools do, with object streams. */
export const writePlain = (context: PDFContext): Promise<Uint8Array> => PDFStreamWriter.forContext(context, Infinity, true, 50).serializeToBuffer();

// ---------------------------------------------------------------------------
// Encrypting and writing

/** What the tools write, plus the older handlers that exist so the reader can be tested against other software. */
export type Algorithm = 'aes-256' | 'aes-128' | 'aes-256-r5' | 'rc4-128' | 'rc4-40';

const HANDLERS: Record<Algorithm, { version: number; revision: number; bits: number; method: Method; cfm?: string; label: string }> = {
  'aes-256': { version: 5, revision: 6, bits: 256, method: 'aes256', cfm: 'AESV3', label: 'AES-256 (V5/R6)' },
  'aes-128': { version: 4, revision: 4, bits: 128, method: 'aes128', cfm: 'AESV2', label: 'AES-128 (V4/R4)' },
  'aes-256-r5': { version: 5, revision: 5, bits: 256, method: 'aes256', cfm: 'AESV3', label: 'AES-256 (V5/R5)' },
  'rc4-128': { version: 2, revision: 3, bits: 128, method: 'rc4', label: 'RC4-128 (V2/R3)' },
  'rc4-40': { version: 1, revision: 2, bits: 40, method: 'rc4', label: 'RC4-40 (V1/R2)' },
};

export const algorithmLabel = (algorithm: Algorithm): string => HANDLERS[algorithm].label;
export const algorithmFamily = (algorithm: Algorithm) => familyOf(HANDLERS[algorithm].revision);

export interface EncryptOptions {
  algorithm: Algorithm;
  /** Prepared password bytes (see newPasswordBytes); `user` may be empty. */
  user: Bytes;
  owner: Bytes;
  /** /P, from permissionsToP. */
  p: number;
}

const OBJECTS_PER_STREAM = 50;

/**
 * Encrypt a plain context and serialise it. The context is consumed: its strings and streams are replaced
 * by ciphertext.
 *
 * Layout: every stream, and the encryption dictionary, is written as an object of its own; all other
 * objects are packed into object streams, which are encrypted as a whole (the objects inside are left as
 * they are, as the standard requires). The cross-reference stream is not encrypted, nor are the file
 * identifier, the encryption dictionary and the /Contents of signature dictionaries.
 */
export async function writeEncrypted(context: PDFContext, options: EncryptOptions): Promise<Uint8Array> {
  const handler = HANDLERS[options.algorithm];
  const { method } = handler;

  // The file identifier: revisions 2 to 4 mix its first string into the key, so it must exist and be final before anything is encrypted.
  const oldId = context.lookup(context.trailerInfo.ID);
  const firstId = oldId instanceof PDFArray && oldId.size() > 0 ? stringBytes(oldId.lookup(0)) : undefined;
  const id = firstId && firstId.length > 0 ? firstId : randomBytes(16);
  const idArray = context.obj([hexString(id), hexString(randomBytes(16))]);

  const keys = await createKeys({ revision: handler.revision, keyLength: handler.bits / 8, permissions: options.p, id, user: options.user, owner: options.owner });
  const encrypt = context.obj({ Filter: 'Standard', V: handler.version, R: handler.revision, Length: handler.bits, P: options.p });
  encrypt.set(name('O'), hexString(keys.o));
  encrypt.set(name('U'), hexString(keys.u));
  if (keys.oe && keys.ue && keys.perms) {
    encrypt.set(name('OE'), hexString(keys.oe));
    encrypt.set(name('UE'), hexString(keys.ue));
    encrypt.set(name('Perms'), hexString(keys.perms));
  }
  if (handler.cfm) {
    encrypt.set(name('CF'), context.obj({ StdCF: { AuthEvent: 'DocOpen', CFM: handler.cfm, Length: handler.bits / 8 } }));
    encrypt.set(name('StmF'), name('StdCF'));
    encrypt.set(name('StrF'), name('StdCF'));
  }

  // AES-256 belongs to PDF 2.0. Files that say 1.x declare it the way Acrobat and qpdf do: as Adobe extension level 8 of PDF 1.7.
  const major = Number(/%PDF-(\d+)\./.exec(context.header.toString())?.[1] ?? 1);
  const catalog = context.lookup(context.trailerInfo.Root);
  if (handler.version === 5 && major < 2 && catalog instanceof PDFDict) {
    const existing = catalog.lookup(name('Extensions'));
    const extensions = existing instanceof PDFDict ? existing : context.obj({});
    if (!extensions.has(name('ADBE'))) extensions.set(name('ADBE'), context.obj({ BaseVersion: '1.7', ExtensionLevel: handler.revision === 5 ? 3 : 8 }));
    if (!(existing instanceof PDFDict)) catalog.set(name('Extensions'), extensions);
  }

  const cipher = objectCipher(keys.key);
  const transform: Transform = {
    string: (bytes, ref) => cipher.encrypt(method, ref.objectNumber, ref.generationNumber, bytes),
    stream: (stream, contents, ref) => {
      takeCryptFilter(stream.dict); // meaningless in a plain file, and would name a filter the new dictionary does not have
      return cipher.encrypt(method, ref.objectNumber, ref.generationNumber, contents);
    },
  };

  // Decide where each object goes, then encrypt the ones that stand alone.
  const loose: PDFRef[] = [];
  const packed: [PDFRef, PDFObject][][] = [];
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    if (object instanceof PDFStream || object instanceof PDFInvalidObject || ref.generationNumber !== 0) {
      if (!(object instanceof PDFInvalidObject)) await transformObject(context, ref, object, transform);
      loose.push(ref);
    } else {
      let chunk = packed[packed.length - 1];
      if (!chunk || chunk.length >= OBJECTS_PER_STREAM) packed.push((chunk = []));
      chunk.push([ref, object]);
    }
  }
  const encryptRef = context.register(encrypt);
  loose.push(encryptRef);

  /** Cross-reference entries by object number: [type, field 2, field 3]. */
  const entries = new Map<number, [number, number, number]>([[0, [0, 0, 65535]]]);
  const parts: Uint8Array[] = [];
  let offset = 0;
  const push = (bytes: Uint8Array): void => {
    parts.push(bytes);
    offset += bytes.length;
  };
  const pushObject = (ref: PDFRef, object: PDFObject): void => {
    entries.set(ref.objectNumber, [1, offset, ref.generationNumber]);
    const body = new Uint8Array(object.sizeInBytes());
    object.copyBytesInto(body, 0);
    push(ascii(`${ref.objectNumber} ${ref.generationNumber} obj\n`));
    push(body);
    push(ascii('\nendobj\n\n'));
  };

  push(ascii(`%PDF-${major >= 2 ? '2.0' : '1.7'}\n%`));
  push(new Uint8Array([0x81, 0x81, 0x81, 0x81, 0x0a, 0x0a]));
  for (const ref of loose) pushObject(ref, context.lookup(ref)!);
  for (const chunk of packed) {
    const ref = context.nextRef();
    const objectStream = PDFObjectStream.withContextAndObjects(context, chunk, true);
    const contents = await cipher.encrypt(method, ref.objectNumber, ref.generationNumber, objectStream.getContents());
    chunk.forEach(([member], index) => entries.set(member.objectNumber, [2, ref.objectNumber, index]));
    pushObject(ref, PDFRawStream.of(objectStream.dict, new Uint8Array(contents)));
  }

  // The cross-reference stream, which lists itself.
  const xrefRef = context.nextRef();
  const xrefOffset = offset;
  entries.set(xrefRef.objectNumber, [1, xrefOffset, 0]);
  const numbers = [...entries.keys()].sort((a, b) => a - b);
  const index: number[] = [];
  const table = new Uint8Array(numbers.length * 7);
  const view = new DataView(table.buffer);
  numbers.forEach((number, i) => {
    if (i === 0 || number !== numbers[i - 1]! + 1) index.push(number, 0);
    index[index.length - 1]! += 1;
    const [type, second, third] = entries.get(number)!;
    if (second > 0xffffffff) throw new ToolError('The encrypted PDF would be larger than 4 GB, which this tool does not write');
    view.setUint8(i * 7, type);
    view.setUint32(i * 7 + 1, second);
    view.setUint16(i * 7 + 5, third);
  });
  const xref = context.obj({ Type: 'XRef', Size: context.largestObjectNumber + 1, W: [1, 4, 2], Index: index, Filter: 'FlateDecode' });
  xref.set(name('Root'), context.trailerInfo.Root!);
  if (context.trailerInfo.Info) xref.set(name('Info'), context.trailerInfo.Info);
  xref.set(name('ID'), idArray);
  xref.set(name('Encrypt'), encryptRef);
  const xrefStream = PDFRawStream.of(xref, zlibSync(table));
  const body = new Uint8Array(xrefStream.sizeInBytes());
  xrefStream.copyBytesInto(body, 0);
  push(ascii(`${xrefRef.objectNumber} 0 obj\n`));
  push(body);
  push(ascii(`\nendobj\n\nstartxref\n${xrefOffset}\n%%EOF\n`));
  return concat(...parts);
}
