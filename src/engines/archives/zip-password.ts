import { deflateSync, inflateSync } from 'fflate';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { byteSource } from '../payloads/bytes.ts';
import { readZipDirectory } from '../files/zip.ts';
import { buffer, crc32, describeSize, splitName } from '../files/util.ts';
import { winzipCtr } from './aes.ts';
import { flatNames, safePath } from './tar.ts';

// Password-protected ZIP files. Writing uses WinZip AES-256 (AE-2), which 7-Zip,
// WinZip, WinRAR, Keka, The Unarchiver and macOS's ditto open; or the old
// "ZipCrypto" that Windows Explorer and every unzip open but that is easily broken.
// Reading handles both.

const enc = new TextEncoder();
const ITERATIONS = 1000; // fixed by the WinZip AES specification
const AES_KEY_BYTES: Record<number, number> = { 1: 16, 2: 24, 3: 32 };

async function deriveAes(password: string, salt: Uint8Array, keyBytes: number) {
  const base = await crypto.subtle.importKey('raw', buffer(enc.encode(password)), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-1', salt: buffer(salt), iterations: ITERATIONS }, base, (2 * keyBytes + 2) * 8));
  return { encKey: bits.subarray(0, keyBytes), authKey: bits.subarray(keyBytes, 2 * keyBytes), verifier: bits.subarray(2 * keyBytes) };
}

async function hmacSha1(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey('raw', buffer(key), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, buffer(data)));
}

// ---------------------------------------------------------------- ZipCrypto

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}

class ZipCrypto {
  private k0 = 0x12345678;
  private k1 = 0x23456789;
  private k2 = 0x34567890;
  constructor(password: Uint8Array) { for (const b of password) this.update(b); }
  private update(b: number) {
    this.k0 = (CRC_TABLE[(this.k0 ^ b) & 0xff]! ^ (this.k0 >>> 8)) >>> 0;
    this.k1 = (Math.imul((this.k1 + (this.k0 & 0xff)) >>> 0, 134775813) + 1) >>> 0;
    this.k2 = (CRC_TABLE[(this.k2 ^ (this.k1 >>> 24)) & 0xff]! ^ (this.k2 >>> 8)) >>> 0;
  }
  private stream() { const t = (this.k2 | 2) & 0xffff; return (Math.imul(t, t ^ 1) >>> 8) & 0xff; }
  encrypt(data: Uint8Array): Uint8Array {
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) { out[i] = data[i]! ^ this.stream(); this.update(data[i]!); }
    return out;
  }
  decrypt(data: Uint8Array): Uint8Array {
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) { out[i] = data[i]! ^ this.stream(); this.update(out[i]!); }
    return out;
  }
}

// ------------------------------------------------------------------ writing

interface Built { local: Uint8Array; central: Uint8Array }

function dosTime(): { time: number; date: number } {
  return { time: 0, date: (0 << 9) | (1 << 5) | 1 }; // 1980-01-01 00:00, fixed so output is repeatable
}

function le16(n: number) { return [n & 0xff, (n >>> 8) & 0xff]; }
function le32(n: number) { return [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff]; }

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

async function buildEntry(path: string, data: Uint8Array, password: string, method: 'aes' | 'zipcrypto', level: number, random: (n: number) => Uint8Array, offset: number): Promise<Built> {
  const name = enc.encode(path);
  const crc = crc32(data);
  const deflated = level > 0 ? deflateSync(data, { level: level as 1 }) : data;
  const useDeflate = level > 0 && deflated.length < data.length;
  const packed = useDeflate ? deflated : data;
  const realMethod = useDeflate ? 8 : 0;
  const { time, date } = dosTime();
  let payload: Uint8Array;
  let zipMethod: number;
  let extra = new Uint8Array(0);
  let storedCrc = crc;
  let version = 20;
  if (method === 'aes') {
    const salt = random(16);
    const keys = await deriveAes(password, salt, 32);
    const cipher = winzipCtr(keys.encKey, packed);
    const mac = (await hmacSha1(keys.authKey, cipher)).subarray(0, 10);
    payload = concat([salt, keys.verifier, cipher, mac]);
    zipMethod = 99;
    // AE-2 leaves the CRC at zero: the HMAC protects the data instead, and the CRC would leak a hint about it.
    storedCrc = 0;
    version = 51;
    extra = Uint8Array.from([...le16(0x9901), ...le16(7), ...le16(2), 0x41, 0x45, 3, ...le16(realMethod)]);
  } else {
    const head = random(12);
    head[11] = crc >>> 24;
    payload = new ZipCrypto(enc.encode(password)).encrypt(concat([head, packed]));
    zipMethod = realMethod;
  }
  const flags = 0x0001 | 0x0800; // encrypted, UTF-8 names
  const common = [...le16(version), ...le16(flags), ...le16(zipMethod), ...le16(time), ...le16(date), ...le32(storedCrc), ...le32(payload.length), ...le32(data.length), ...le16(name.length), ...le16(extra.length)];
  const local = concat([Uint8Array.from([...le32(0x04034b50), ...common]), name, extra, payload]);
  const central = concat([Uint8Array.from([...le32(0x02014b50), ...le16(0x033f), ...common, ...le16(0), ...le16(0), ...le16(0), ...le32(0x81a40000), ...le32(offset)]), name, extra]);
  return { local, central };
}

// ------------------------------------------------------------------ reading

async function readEntry(archive: Uint8Array, entry: ReturnType<typeof readZipDirectory>[number], password: string): Promise<{ bytes: Uint8Array; method: string }> {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const at = entry.localOffset;
  if (view.getUint32(at, true) !== 0x04034b50) throw new ToolError('The ZIP archive is corrupt');
  const flags = view.getUint16(at + 6, true);
  const nameLength = view.getUint16(at + 26, true);
  const extraLength = view.getUint16(at + 28, true);
  const extra = archive.subarray(at + 30 + nameLength, at + 30 + nameLength + extraLength);
  const start = at + 30 + nameLength + extraLength;
  const raw = archive.subarray(start, start + entry.compressedSize);
  let packed: Uint8Array;
  let method = entry.method;
  let label = 'not encrypted';
  if (!entry.encrypted) packed = raw;
  else if (entry.method === 99) {
    let strength = 0;
    let vendorVersion = 2;
    for (let i = 0; i + 4 <= extra.length;) {
      const id = extra[i]! | (extra[i + 1]! << 8);
      const size = extra[i + 2]! | (extra[i + 3]! << 8);
      if (id === 0x9901 && size >= 7) { vendorVersion = extra[i + 4]! | (extra[i + 5]! << 8); strength = extra[i + 8]!; method = extra[i + 9]! | (extra[i + 10]! << 8); }
      i += 4 + size;
    }
    const keyBytes = AES_KEY_BYTES[strength];
    if (!keyBytes) throw new ToolError(`"${entry.path}" uses AES but its strength field is missing or unknown`);
    const saltBytes = keyBytes / 2;
    const salt = raw.subarray(0, saltBytes);
    const verifier = raw.subarray(saltBytes, saltBytes + 2);
    const cipher = raw.subarray(saltBytes + 2, raw.length - 10);
    const mac = raw.subarray(raw.length - 10);
    const keys = await deriveAes(password, salt, keyBytes);
    if (keys.verifier[0] !== verifier[0] || keys.verifier[1] !== verifier[1]) throw new ToolError(`Wrong password for "${entry.path}"`);
    const expected = (await hmacSha1(keys.authKey, cipher)).subarray(0, 10);
    if (expected.some((b, i) => b !== mac[i])) throw new ToolError(`"${entry.path}" failed its authentication check: the file is damaged or was altered`);
    packed = winzipCtr(keys.encKey, cipher);
    label = `AES-${keyBytes * 8} (AE-${vendorVersion})`;
  } else {
    if (flags & 0x40) throw new ToolError(`"${entry.path}" uses PKWARE strong encryption, which is not supported`);
    const plain = new ZipCrypto(enc.encode(password)).decrypt(raw);
    // The 12th header byte repeats the CRC's top byte (or the time's, when sizes follow in a data descriptor).
    const check = flags & 0x08 ? view.getUint16(at + 10, true) >>> 8 : entry.crc32 >>> 24;
    if (plain[11] !== check) throw new ToolError(`Wrong password for "${entry.path}"`);
    packed = plain.subarray(12);
    label = 'ZipCrypto';
  }
  let bytes: Uint8Array;
  if (method === 0) bytes = packed.slice();
  else if (method === 8) {
    try { bytes = inflateSync(packed, { out: new Uint8Array(entry.size + 1) }); }
    catch { throw new ToolError(`"${entry.path}" could not be decompressed: wrong password or damaged data`); }
  } else throw new ToolError(`"${entry.path}" uses compression method ${method}; only stored and deflate are supported`);
  if (bytes.length !== entry.size) throw new ToolError(`"${entry.path}" has the wrong size after extraction: wrong password or damaged data`);
  // AE-2 entries store no CRC; everything else is checked against it.
  if (!(entry.method === 99 && entry.crc32 === 0) && crc32(bytes) !== entry.crc32) throw new ToolError(`"${entry.path}" failed its CRC-32 check: wrong password or damaged data`);
  return { bytes, method: label };
}

export const zipPassword: Engine = {
  id: 'zip-password',
  outputsFiles: true,
  params: {
    mode: { type: 'enum', values: ['create', 'extract'], description: 'create packs files into a password-protected ZIP; extract opens one (AES or ZipCrypto).', default: 'create' },
    inputs: { type: 'file', multiple: true, description: 'create: the files to pack. extract: the ZIP archive.', required: true },
    password: { type: 'string', description: 'The password. For create, use a long one and send it by another channel than the file.', required: true, secret: true },
    encryption: { type: 'enum', values: ['aes-256', 'zipcrypto'], description: 'create: aes-256 is strong but Windows Explorer cannot open it (7-Zip, WinZip, Keka and The Unarchiver can). zipcrypto opens everywhere but can be cracked; use it only for convenience.', default: 'aes-256' },
    name: { type: 'string', description: 'create: the archive\'s file name.', default: 'protected.zip' },
    level: { type: 'number', description: 'create: deflate level 0 (store) to 9.', default: 6 },
    seed: { type: 'string', description: 'Only for tests: makes the random salts repeatable. Leave empty.', default: '', agentOnly: true },
  },
  async run({ mode, inputs, password, encryption, name, level, seed }) {
    const files = inputs as FileData[];
    if (String(password) === '') throw new ToolError('Type a password');
    if (mode === 'extract') {
      if (files.length !== 1) throw new ToolError('Give one ZIP archive to extract');
      const archive = files[0]!;
      const entries = readZipDirectory(archive.bytes).filter((e) => !e.directory);
      if (entries.length === 0) throw new ToolError('The archive holds no files');
      const names = flatNames(entries.map((e) => e.path));
      const out: FileData[] = [];
      const rows: string[] = [];
      for (const [i, entry] of entries.entries()) {
        const { bytes, method } = await readEntry(archive.bytes, entry, password);
        out.push({ name: names[i]!, type: 'application/octet-stream', bytes });
        rows.push(`${entry.path}${names[i] === entry.path ? '' : ` -> ${names[i]}`}  ${bytes.length} bytes, ${method}`);
      }
      return { text: [`Extracted ${out.length} file${out.length === 1 ? '' : 's'} from ${archive.name}; each checked`, ...rows].join('\n'), data: { files: entries.map((e, i) => ({ path: e.path, name: names[i], size: e.size })) }, files: out };
    }
    if (!Number.isInteger(level) || level < 0 || level > 9) throw new ToolError('level must be a whole number from 0 to 9');
    const archiveName = String(name).trim().replace(/[/\\]/g, '') || 'protected.zip';
    const outName = /\.zip$/i.test(archiveName) ? archiveName : `${archiveName}.zip`;
    const random = byteSource(seed);
    const taken = new Set<string>();
    const locals: Uint8Array[] = [];
    const centrals: Uint8Array[] = [];
    let offset = 0;
    const rows: string[] = [];
    for (const file of files) {
      let path = safePath(file.name);
      const [stem, ext] = splitName(path);
      for (let n = 2; taken.has(path); n++) path = `${stem}-${n}${ext}`;
      taken.add(path);
      const built = await buildEntry(path, file.bytes, password, encryption === 'aes-256' ? 'aes' : 'zipcrypto', level, random, offset);
      locals.push(built.local);
      centrals.push(built.central);
      offset += built.local.length;
      rows.push(`${path}  ${file.bytes.length} bytes`);
    }
    const directory = concat(centrals);
    const end = Uint8Array.from([...le32(0x06054b50), 0, 0, 0, 0, ...le16(files.length), ...le16(files.length), ...le32(directory.length), ...le32(offset), 0, 0]);
    const bytes = concat([...locals, directory, end]);
    const label = encryption === 'aes-256' ? 'AES-256' : 'ZipCrypto (weak)';
    return {
      text: [`${outName}: ${files.length} file${files.length === 1 ? '' : 's'}, ${label}, ${describeSize(bytes.length)}`, ...rows].join('\n'),
      data: { name: outName, encryption, size: bytes.length, files: rows.length },
      files: [{ name: outName, type: 'application/zip', bytes }],
    };
  },
};
