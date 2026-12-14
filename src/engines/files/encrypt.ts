import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { concat, randomBytes, utf8 } from '../convert/bytes.ts';
import { detect } from './detect.ts';
import { buffer, describeSize } from './util.ts';

// The binary counterpart of the `gkenc1` text format in ../convert/encrypt.ts:
// the same cipher and key derivation, in a container with no Base64 overhead.
//
//   offset  size  field
//   0       8     magic "GKENCF1" followed by a zero byte
//   8       4     PBKDF2 iteration count, unsigned big-endian
//   12      16    salt
//   28      12    AES-GCM nonce
//   40      n+16  AES-256-GCM ciphertext followed by its 16-byte tag
//
// Key = PBKDF2-HMAC-SHA256(UTF-8 password, salt, iterations) -> 256 bits.
// The first 12 bytes (magic and iteration count) are the additional
// authenticated data, so changing them makes decryption fail.

const MAGIC = utf8('GKENCF1\0');
const HEADER_LENGTH = 40;
const ITERATIONS = 600_000;
const MAX_ITERATIONS = 10_000_000;
const EXTENSION = '.gkenc';
/** Shorter passwords can be guessed by anyone holding the file (the same limit as encrypt-text). */
const MIN_PASSWORD = 8;

async function deriveKey(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', utf8(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export const fileCipher: Engine = {
  id: 'file-cipher',
  outputsFiles: true,
  params: {
    input: { type: 'file', description: `encrypt: any file. decrypt: a ${EXTENSION} file made by encrypt-file.`, required: true },
    password: { type: 'string', description: 'The password. Use at least 8 characters, or several random words. It cannot be recovered; without it the file is lost.', required: true, secret: true },
    direction: { type: 'enum', values: ['encrypt', 'decrypt'], description: 'Encrypt or decrypt.', required: true },
  },
  async run({ input, password, direction }) {
    const file = input as FileData;
    if (password === '') throw new ToolError('password must not be empty');

    if (direction === 'encrypt') {
      const salt = randomBytes(16);
      const iv = randomBytes(12);
      const prefix = new Uint8Array(12);
      prefix.set(MAGIC);
      new DataView(prefix.buffer).setUint32(8, ITERATIONS);
      const key = await deriveKey(password, salt, ITERATIONS);
      const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: prefix }, key, buffer(file.bytes)));
      const bytes = concat(prefix, salt, iv, sealed);
      const name = `${file.name}${EXTENSION}`;
      return {
        text: `${name}: ${describeSize(bytes.length)}, AES-256-GCM, key from PBKDF2-HMAC-SHA256 with ${ITERATIONS} iterations. Decrypt it with decrypt-file and the same password.`,
        data: { name, size: bytes.length, originalSize: file.bytes.length, cipher: 'AES-256-GCM', kdf: 'PBKDF2-HMAC-SHA256', iterations: ITERATIONS },
        files: [{ name, type: 'application/octet-stream', bytes }],
        ...([...String(password)].length < MIN_PASSWORD ? { note: `The password has fewer than ${MIN_PASSWORD} characters, so anyone with this file could guess it; use a longer password or a passphrase of five or more random words.` } : {}),
      };
    }

    const { bytes } = file;
    if (bytes.length < HEADER_LENGTH + 16 || !MAGIC.every((byte, i) => bytes[i] === byte)) {
      throw new ToolError(`${file.name} is not a file made by encrypt-file (it does not start with the GKENCF1 header). Text encrypted with encrypt-text is decrypted with decrypt-text instead`);
    }
    const iterations = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(8);
    if (iterations === 0) throw new ToolError(`${file.name} has a damaged header`);
    if (iterations > MAX_ITERATIONS) throw new ToolError(`The file asks for ${iterations} key-derivation rounds; more than ${MAX_ITERATIONS} is refused`);
    const key = await deriveKey(password, bytes.slice(12, 28), iterations);
    let plain: ArrayBuffer;
    try {
      plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(28, 40), additionalData: bytes.slice(0, 12) }, key, bytes.slice(HEADER_LENGTH));
    } catch {
      throw new ToolError('Decryption failed: the password is wrong, or the file was changed after it was encrypted');
    }
    const name = file.name.toLowerCase().endsWith(EXTENSION) && file.name.length > EXTENSION.length ? file.name.slice(0, -EXTENSION.length) : `${file.name}.decrypted`;
    const out = new Uint8Array(plain);
    // The container does not store a type: take it from the content, so browsers can open the file.
    const type = detect(out).detected?.mime ?? 'application/octet-stream';
    return {
      text: `${name}: ${describeSize(plain.byteLength)}, decrypted and verified`,
      data: { name, size: plain.byteLength, type },
      files: [{ name, type, bytes: out }],
    };
  },
};
