import { ToolError, type Engine } from '../../registry.ts';
import { fromBase64Url, randomBytes, toBase64Url, utf8 } from './bytes.ts';

const TAG = 'gkenc1';
const ITERATIONS = 600_000;
const MAX_ITERATIONS = 10_000_000;
const MIN_PASSWORD = 8;

async function deriveKey(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', utf8(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

const MALFORMED = `input is not a ${TAG} message. Expected ${TAG}.<iterations>.<salt>.<iv>.<ciphertext>, exactly as encrypt-text produced it`;

export const textCipher: Engine = {
  id: 'text-cipher',
  params: {
    input: { type: 'text', description: 'encrypt: the text to protect. decrypt: a gkenc1 message; line breaks and spaces inside it are ignored.', required: true },
    password: { type: 'string', description: 'The password. It cannot be recovered; without it the text is lost.', required: true, secret: true },
    direction: { type: 'enum', values: ['encrypt', 'decrypt'], description: 'Encrypt or decrypt.', required: true },
  },
  async run({ input, password, direction }) {
    if (password === '') throw new ToolError('password must not be empty');
    if (direction === 'encrypt') {
      const salt = randomBytes(16);
      const iv = randomBytes(12);
      const header = `${TAG}.${ITERATIONS}`;
      const key = await deriveKey(password, salt, ITERATIONS);
      const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(header) }, key, utf8(input)));
      const message = `${header}.${toBase64Url(salt)}.${toBase64Url(iv)}.${toBase64Url(sealed)}`;
      // The key-derivation settings are public, so a short password is all that stands between a reader and the text.
      const short = [...password].length < MIN_PASSWORD;
      return {
        text: message,
        data: { message, cipher: 'AES-256-GCM', kdf: 'PBKDF2-HMAC-SHA256', iterations: ITERATIONS, ...(short ? { weakPassword: true } : {}) },
        ...(short ? { note: `The password has fewer than ${MIN_PASSWORD} characters, so anyone with this message could guess it; use a longer password or a passphrase of five or more random words.` } : {}),
      };
    }

    // Mail and chat apps wrap long lines; Base64URL never contains whitespace, so all of it can go.
    const parts = String(input).replace(/\s+/g, '').split('.');
    if (parts.length !== 5 || parts[0] !== TAG || !/^[1-9]\d{0,8}$/.test(parts[1]!)) throw new ToolError(MALFORMED);
    const iterations = Number(parts[1]);
    if (iterations > MAX_ITERATIONS) throw new ToolError(`The message asks for ${iterations} key-derivation rounds; more than ${MAX_ITERATIONS} is refused`);
    const [salt, iv, sealed] = [fromBase64Url(parts[2]!), fromBase64Url(parts[3]!), fromBase64Url(parts[4]!)];
    if (!salt || !iv || !sealed || salt.length < 8 || iv.length !== 12 || sealed.length < 16) throw new ToolError(MALFORMED);
    const key = await deriveKey(password, salt, iterations);
    let plain: ArrayBuffer;
    try {
      plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: utf8(`${TAG}.${iterations}`) }, key, sealed);
    } catch {
      throw new ToolError('Decryption failed: the password is wrong, or the message was changed after it was encrypted');
    }
    try {
      return { text: new TextDecoder('utf-8', { fatal: true }).decode(plain) };
    } catch {
      throw new ToolError('The message decrypted, but its content is not UTF-8 text');
    }
  },
};
