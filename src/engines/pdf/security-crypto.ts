import { ToolError } from '../../registry.ts';
import { md5 } from '../developer/crypto.ts';

// The cryptography of the PDF Standard Security Handler (ISO 32000-1 section 7.6 and ISO 32000-2
// section 7.6): password preparation, key derivation and validation for revisions 2 to 6, and the
// RC4 and AES-CBC object ciphers. AES and SHA-2 come from Web Crypto; RC4 is written here and MD5 is
// the project's own. Nothing in this file knows about PDF objects.

export type Bytes = Uint8Array;

const buffer = (bytes: Bytes): Uint8Array<ArrayBuffer> =>
  bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    ? (bytes as Uint8Array<ArrayBuffer>)
    : new Uint8Array(bytes);

export function concat(...parts: Bytes[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export const equalBytes = (a: Bytes, b: Bytes): boolean => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
};

export const randomBytes = (length: number): Uint8Array<ArrayBuffer> => crypto.getRandomValues(new Uint8Array(length));

const EMPTY = new Uint8Array(0);
const ZERO_IV = new Uint8Array(16);

// ---------------------------------------------------------------------------
// Primitives

export function rc4(key: Bytes, data: Bytes): Uint8Array<ArrayBuffer> {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i]! + key[i % key.length]!) & 255;
    const t = s[i]!;
    s[i] = s[j]!;
    s[j] = t;
  }
  const out = new Uint8Array(data.length);
  for (let n = 0, i = 0, j = 0; n < data.length; n++) {
    i = (i + 1) & 255;
    j = (j + s[i]!) & 255;
    const t = s[i]!;
    s[i] = s[j]!;
    s[j] = t;
    out[n] = data[n]! ^ s[(s[i]! + t) & 255]!;
  }
  return out;
}

const sha = async (bits: 256 | 384 | 512, data: Bytes): Promise<Uint8Array<ArrayBuffer>> =>
  new Uint8Array(await crypto.subtle.digest(`SHA-${bits}`, buffer(data)));

export const aesKey = (raw: Bytes): Promise<CryptoKey> => crypto.subtle.importKey('raw', buffer(raw), 'AES-CBC', false, ['encrypt', 'decrypt']);

/** AES-CBC with PKCS#7 padding, as Web Crypto provides it. */
const cbcEncryptPadded = async (key: CryptoKey, iv: Bytes, data: Bytes): Promise<Uint8Array<ArrayBuffer>> =>
  new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv: buffer(iv) }, key, buffer(data)));

/** AES-CBC without padding; `data` is a whole number of blocks. The padding block Web Crypto appends is dropped. */
const cbcEncryptRaw = async (key: CryptoKey, iv: Bytes, data: Bytes): Promise<Uint8Array<ArrayBuffer>> =>
  (await cbcEncryptPadded(key, iv, data)).slice(0, data.length);

/**
 * AES-CBC decryption without padding; `data` is a whole, non-zero number of blocks. Web Crypto insists on
 * valid padding, so a block that decrypts to a full block of padding is appended first: it is the
 * encryption of nothing with the last ciphertext block as the IV.
 */
async function cbcDecryptRaw(key: CryptoKey, iv: Bytes, data: Bytes): Promise<Uint8Array<ArrayBuffer>> {
  const tail = await cbcEncryptPadded(key, data.subarray(data.length - 16), EMPTY);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv: buffer(iv) }, key, concat(data, tail)));
}

/** Encrypt a string or stream as PDF stores it: a random 16-byte IV, then AES-CBC with PKCS#7 padding. */
export async function aesEncrypt(key: CryptoKey, data: Bytes): Promise<Uint8Array<ArrayBuffer>> {
  const iv = randomBytes(16);
  return concat(iv, await cbcEncryptPadded(key, iv, data));
}

/**
 * The reverse of aesEncrypt. Tolerant in the way readers are: trailing bytes that do not fill a block are
 * ignored, and padding is removed only when it is well formed.
 */
export async function aesDecrypt(key: CryptoKey, data: Bytes): Promise<Uint8Array<ArrayBuffer>> {
  const usable = data.length - 16 - ((data.length - 16) % 16);
  if (usable < 16) return new Uint8Array(0);
  const plain = await cbcDecryptRaw(key, data.subarray(0, 16), data.subarray(16, 16 + usable));
  const pad = plain[plain.length - 1]!;
  if (pad < 1 || pad > 16) return plain;
  for (let i = plain.length - pad; i < plain.length; i++) if (plain[i] !== pad) return plain;
  return plain.slice(0, plain.length - pad);
}

// ---------------------------------------------------------------------------
// Passwords

/** The padding string of Algorithm 2. */
const PAD = new Uint8Array([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

const pad32 = (password: Bytes): Uint8Array<ArrayBuffer> => concat(password.subarray(0, 32), PAD).slice(0, 32);

const utf8 = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);

// RFC 3454 tables C.1.2 (non-ASCII spaces) and B.1 (commonly mapped to nothing), as RFC 4013 (SASLprep) uses them.
const NON_ASCII_SPACE = /[\u00a0\u1680\u2000-\u200b\u202f\u205f\u3000]/g;
const MAPPED_TO_NOTHING = /[\u00ad\u034f\u1806\u180b-\u180d\u200b-\u200d\u2060\ufe00-\ufe0f\ufeff]/g;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/** The mapping and normalisation steps of SASLprep: spaces to U+0020, invisible characters removed, then NFKC. */
const saslPrepped = (password: string): string => password.replace(NON_ASCII_SPACE, ' ').replace(MAPPED_TO_NOTHING, '').normalize('NFKC');

export type Family = 'legacy' | 'modern';

/**
 * The bytes of a new password. Revisions 5 and 6 ("modern") take at most 127 bytes of UTF-8 after SASLprep,
 * as PDF 2.0 specifies. Revisions 2 to 4 ("legacy") take at most 32 bytes in PDFDocEncoding, but readers
 * disagree on how they turn typed non-ASCII characters into bytes (pdf.js uses Latin-1, poppler UTF-8,
 * macOS decomposed UTF-8), so only printable ASCII is accepted there: it is the same byte everywhere.
 */
export function newPasswordBytes(password: string, family: Family, label: string): Uint8Array<ArrayBuffer> {
  if (CONTROL.test(password)) throw new ToolError(`"${label}" contains a control character (such as a tab or line break); remove it`);
  if (family === 'modern') {
    const bytes = utf8(saslPrepped(password));
    if (bytes.length > 127) throw new ToolError(`"${label}" is too long: AES-256 passwords are limited to 127 bytes of UTF-8`);
    return bytes;
  }
  if (/[^ -~]/.test(password)) {
    throw new ToolError(`"${label}" contains a character other than printable ASCII, which AES-128 passwords cannot carry portably (readers encode such characters differently); use algorithm "aes-256", or an ASCII password`);
  }
  if (password.length > 32) throw new ToolError(`"${label}" is too long: AES-128 passwords are limited to 32 characters; use algorithm "aes-256" for up to 127 bytes`);
  return utf8(password);
}

/**
 * The byte forms under which a typed password may have been stored, most likely first: the form the
 * standard asks for, then the forms other writers are known to use (plain UTF-8; decomposed UTF-8, as macOS
 * uses; Latin-1 for the older revisions).
 */
export function passwordCandidates(password: string, family: Family): Uint8Array<ArrayBuffer>[] {
  const forms: Uint8Array<ArrayBuffer>[] = [];
  const add = (bytes: Uint8Array<ArrayBuffer>): void => {
    const cut = bytes.slice(0, family === 'modern' ? 127 : 32);
    if (!forms.some((form) => equalBytes(form, cut))) forms.push(cut);
  };
  if (family === 'modern') add(utf8(saslPrepped(password)));
  else if (!/[^\u0000-\u00ff]/.test(password)) add(Uint8Array.from(password, (ch) => ch.charCodeAt(0)));
  add(utf8(password));
  add(utf8(password.normalize('NFC')));
  add(utf8(password.normalize('NFD')));
  return forms;
}

// ---------------------------------------------------------------------------
// The encryption dictionary, reduced to what key derivation needs

export interface KeyParams {
  /** /R: 2, 3 or 4 (MD5 and RC4 key derivation) or 5, 6 (SHA-2 and AES). */
  revision: number;
  /** File key length in bytes. */
  keyLength: number;
  /** /P as a signed 32-bit integer. */
  permissions: number;
  o: Bytes;
  u: Bytes;
  oe?: Bytes;
  ue?: Bytes;
  /** First element of the trailer /ID. */
  id: Bytes;
  encryptMetadata: boolean;
}

export type Role = 'owner' | 'user';

const le32 = (value: number): Uint8Array<ArrayBuffer> => new Uint8Array([value & 255, (value >> 8) & 255, (value >> 16) & 255, (value >>> 24) & 255]);

const xorKey = (key: Bytes, value: number): Uint8Array<ArrayBuffer> => Uint8Array.from(key, (byte) => byte ^ value);

// Revisions 2 to 4 ----------------------------------------------------------

/** Algorithm 2: the file key from the padded user password. */
function legacyFileKey(userPad: Bytes, params: KeyParams): Uint8Array<ArrayBuffer> {
  const { revision, keyLength } = params;
  const noMetadata = revision >= 4 && !params.encryptMetadata ? new Uint8Array([255, 255, 255, 255]) : EMPTY;
  let hash = md5(concat(userPad, params.o.subarray(0, 32), le32(params.permissions), params.id, noMetadata));
  if (revision >= 3) for (let i = 0; i < 50; i++) hash = md5(hash.subarray(0, keyLength));
  return new Uint8Array(hash.subarray(0, keyLength));
}

/** Algorithms 4 and 5: the /U value for a file key. Revision 3 and 4 values are 16 significant bytes plus 16 of filler. */
function legacyU(key: Bytes, params: KeyParams): Uint8Array<ArrayBuffer> {
  if (params.revision === 2) return rc4(key, PAD);
  let value = rc4(key, md5(concat(PAD, params.id)));
  for (let i = 1; i <= 19; i++) value = rc4(xorKey(key, i), value);
  return concat(value, new Uint8Array(16));
}

/** Algorithm 3, steps a to d: the RC4 key that wraps the user password inside /O. */
function ownerWrapKey(ownerPad: Bytes, revision: number, keyLength: number): Uint8Array<ArrayBuffer> {
  let hash = md5(ownerPad);
  if (revision >= 3) for (let i = 0; i < 50; i++) hash = md5(hash);
  return new Uint8Array(hash.subarray(0, keyLength));
}

/** Algorithm 3: /O is the padded user password, RC4-encrypted under a key made from the owner password. */
function legacyO(ownerPad: Bytes, userPad: Bytes, revision: number, keyLength: number): Uint8Array<ArrayBuffer> {
  const key = ownerWrapKey(ownerPad, revision, keyLength);
  let value = rc4(key, userPad);
  if (revision >= 3) for (let i = 1; i <= 19; i++) value = rc4(xorKey(key, i), value);
  return value;
}

/** Algorithm 7: the padded user password recovered from /O with the owner password. */
function userPadFromO(ownerPad: Bytes, params: KeyParams): Uint8Array<ArrayBuffer> {
  const key = ownerWrapKey(ownerPad, params.revision, params.keyLength);
  if (params.revision === 2) return rc4(key, params.o.subarray(0, 32));
  let value = new Uint8Array(params.o.subarray(0, 32));
  for (let i = 19; i >= 0; i--) value = rc4(xorKey(key, i), value);
  return value;
}

/** Algorithm 6: the file key if `userPad` is the user password, otherwise undefined. */
function legacyCheckUser(userPad: Bytes, params: KeyParams): Uint8Array<ArrayBuffer> | undefined {
  const key = legacyFileKey(userPad, params);
  const significant = params.revision === 2 ? 32 : 16;
  if (params.u.length < significant) return undefined;
  return equalBytes(legacyU(key, params).subarray(0, significant), params.u.subarray(0, significant)) ? key : undefined;
}

// Revisions 5 and 6 ---------------------------------------------------------

/** Algorithm 2.B (revision 6), or the single SHA-256 that revision 5 used. */
export async function modernHash(revision: number, password: Bytes, salt: Bytes, userEntry: Bytes): Promise<Uint8Array<ArrayBuffer>> {
  let k = await sha(256, concat(password, salt, userEntry));
  if (revision === 5) return k;
  for (let round = 1; ; round++) {
    const unit = concat(password, k, userEntry);
    const k1 = new Uint8Array(unit.length * 64);
    for (let i = 0; i < 64; i++) k1.set(unit, i * unit.length);
    const e = await cbcEncryptRaw(await aesKey(k.subarray(0, 16)), k.subarray(16, 32), k1);
    // The first 16 bytes as a big-endian number, modulo 3, equals the sum of those bytes modulo 3 (256 = 1 mod 3).
    let sum = 0;
    for (let i = 0; i < 16; i++) sum += e[i]!;
    k = await sha(([256, 384, 512] as const)[sum % 3]!, e);
    if (round >= 64 && e[e.length - 1]! <= round - 32) break;
  }
  return k.slice(0, 32);
}

async function modernAuthenticate(password: Bytes, params: KeyParams): Promise<{ key: Uint8Array<ArrayBuffer>; role: Role } | undefined> {
  const { revision, o, u } = params;
  if (o.length < 48 || u.length < 48 || !params.oe || !params.ue || params.oe.length < 32 || params.ue.length < 32) {
    throw new ToolError('The encryption dictionary of this PDF is incomplete (its /O, /U, /OE or /UE entry is too short), so it cannot be opened');
  }
  const u48 = u.subarray(0, 48);
  // The owner password is tried first, as Algorithm 2.A requires.
  if (equalBytes(await modernHash(revision, password, o.subarray(32, 40), u48), o.subarray(0, 32))) {
    const wrap = await modernHash(revision, password, o.subarray(40, 48), u48);
    return { key: await cbcDecryptRaw(await aesKey(wrap), ZERO_IV, params.oe.subarray(0, 32)), role: 'owner' };
  }
  if (equalBytes(await modernHash(revision, password, u.subarray(32, 40), EMPTY), u.subarray(0, 32))) {
    const wrap = await modernHash(revision, password, u.subarray(40, 48), EMPTY);
    return { key: await cbcDecryptRaw(await aesKey(wrap), ZERO_IV, params.ue.subarray(0, 32)), role: 'user' };
  }
  return undefined;
}

// Both families --------------------------------------------------------------

export const familyOf = (revision: number): Family => (revision >= 5 ? 'modern' : 'legacy');

/**
 * Try one password, as bytes, first as the owner password and then as the user password. Returns the file
 * key and which of the two it was, or undefined when it is neither.
 */
export async function authenticate(password: Bytes, params: KeyParams): Promise<{ key: Uint8Array<ArrayBuffer>; role: Role } | undefined> {
  if (params.revision >= 5) return modernAuthenticate(password, params);
  if (params.o.length < 32) throw new ToolError('The encryption dictionary of this PDF is incomplete (its /O entry is too short), so it cannot be opened');
  const viaOwner = legacyCheckUser(userPadFromO(pad32(password), params), params);
  if (viaOwner) return { key: viaOwner, role: 'owner' };
  const viaUser = legacyCheckUser(pad32(password), params);
  return viaUser ? { key: viaUser, role: 'user' } : undefined;
}

/** Decrypt /Perms (Algorithm 13) and report whether it is intact and agrees with /P. */
export async function permsAgree(key: Bytes, perms: Bytes | undefined, permissions: number): Promise<boolean> {
  if (!perms || perms.length < 16) return false;
  const plain = await cbcDecryptRaw(await aesKey(key), ZERO_IV, perms.subarray(0, 16));
  return plain[9] === 0x61 && plain[10] === 0x64 && plain[11] === 0x62 && equalBytes(plain.subarray(0, 4), le32(permissions));
}

export interface NewKeys {
  key: Uint8Array<ArrayBuffer>;
  o: Uint8Array<ArrayBuffer>;
  u: Uint8Array<ArrayBuffer>;
  oe?: Uint8Array<ArrayBuffer>;
  ue?: Uint8Array<ArrayBuffer>;
  perms?: Uint8Array<ArrayBuffer>;
}

/**
 * Make a file key and the password entries of a new encryption dictionary (Algorithms 3 to 5 for revisions
 * 2 to 4; Algorithms 8 to 10 for revisions 5 and 6). `owner` and `user` are already-prepared password bytes.
 */
export async function createKeys(spec: { revision: number; keyLength: number; permissions: number; id: Bytes; user: Bytes; owner: Bytes }): Promise<NewKeys> {
  const { revision, keyLength, permissions, id, user, owner } = spec;
  if (revision <= 4) {
    const userPad = pad32(user);
    const o = legacyO(pad32(owner.length > 0 ? owner : user), userPad, revision, keyLength);
    const params: KeyParams = { revision, keyLength, permissions, o, u: EMPTY, id, encryptMetadata: true };
    const key = legacyFileKey(userPad, params);
    return { key, o, u: legacyU(key, params) };
  }
  const key = randomBytes(32);
  const fileKey = await aesKey(key);
  const userSalts = randomBytes(16);
  const u = concat(await modernHash(revision, user, userSalts.subarray(0, 8), EMPTY), userSalts);
  const ue = await cbcEncryptRaw(await aesKey(await modernHash(revision, user, userSalts.subarray(8, 16), EMPTY)), ZERO_IV, key);
  const ownerSalts = randomBytes(16);
  const o = concat(await modernHash(revision, owner, ownerSalts.subarray(0, 8), u), ownerSalts);
  const oe = await cbcEncryptRaw(await aesKey(await modernHash(revision, owner, ownerSalts.subarray(8, 16), u)), ZERO_IV, key);
  // Algorithm 10: /P, 0xFFFFFFFF, "T" (metadata is encrypted), "adb", four random bytes; one AES-256 block, no chaining.
  const block = concat(le32(permissions), new Uint8Array([255, 255, 255, 255, 0x54, 0x61, 0x64, 0x62]), randomBytes(4));
  const perms = await cbcEncryptRaw(fileKey, ZERO_IV, block);
  return { key, o, u, oe, ue, perms };
}

// ---------------------------------------------------------------------------
// Object ciphers

export type Method = 'none' | 'rc4' | 'aes128' | 'aes256';

export interface ObjectCipher {
  encrypt(method: Method, objectNumber: number, generation: number, data: Bytes): Promise<Bytes>;
  decrypt(method: Method, objectNumber: number, generation: number, data: Bytes): Promise<Bytes>;
}

const SALT = new Uint8Array([0x73, 0x41, 0x6c, 0x54]); // "sAlT"

/** A cipher for the strings and streams of one file. Algorithm 1 gives each object its own key, except under AES-256. */
export function objectCipher(fileKey: Bytes): ObjectCipher {
  /** Algorithm 1: MD5 of the file key, the low three bytes of the object number, the low two of the generation, and for AES "sAlT". */
  const objectKey = (objectNumber: number, generation: number, aes: boolean): Uint8Array<ArrayBuffer> => {
    const id = new Uint8Array([objectNumber & 255, (objectNumber >> 8) & 255, (objectNumber >> 16) & 255, generation & 255, (generation >> 8) & 255]);
    return new Uint8Array(md5(concat(fileKey, id, aes ? SALT : EMPTY)).subarray(0, Math.min(fileKey.length + 5, 16)));
  };
  let whole: Promise<CryptoKey> | undefined;
  let last: { id: string; key: Promise<CryptoKey> } | undefined;
  const key = (method: Method, objectNumber: number, generation: number): Promise<CryptoKey> => {
    if (method === 'aes256') return (whole ??= aesKey(fileKey));
    const id = `${objectNumber} ${generation}`;
    if (last?.id !== id) last = { id, key: aesKey(objectKey(objectNumber, generation, true)) };
    return last.key;
  };
  return {
    async encrypt(method, objectNumber, generation, data) {
      if (method === 'none') return data;
      if (method === 'rc4') return rc4(objectKey(objectNumber, generation, false), data);
      return aesEncrypt(await key(method, objectNumber, generation), data);
    },
    async decrypt(method, objectNumber, generation, data) {
      if (method === 'none') return data;
      if (method === 'rc4') return rc4(objectKey(objectNumber, generation, false), data);
      return aesDecrypt(await key(method, objectNumber, generation), data);
    },
  };
}
