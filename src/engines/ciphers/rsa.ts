import { UnsupportedError } from '../../errors.ts';
import { ToolError, type Engine } from '../../registry.ts';
import { derKeyProblem, isUnsupported, NO_REASON, rsaModulusBits } from '../auth/key-problems.ts';
import { normaliseBlock, parsePem, type ParsedKey } from '../auth/keys.ts';

// RSA through Web Crypto: OAEP for encryption, PKCS #1 v1.5 or PSS for signatures.
// Keys come as PEM (PUBLIC KEY, PRIVATE KEY, RSA PRIVATE KEY, RSA PUBLIC KEY or a certificate).

const HASHES = ['SHA-256', 'SHA-384', 'SHA-512', 'SHA-1'] as const;
const HASH_BYTES: Record<string, number> = { 'SHA-1': 20, 'SHA-256': 32, 'SHA-384': 48, 'SHA-512': 64 };
// The DigestInfo that PKCS #1 v1.5 puts in front of the hash it signs (RFC 8017 section 9.2).
const DIGEST_INFO_BYTES: Record<string, number> = { 'SHA-1': 15, 'SHA-256': 19, 'SHA-384': 19, 'SHA-512': 19 };

/**
 * The fewest bits a key may have for the padding and the hash to fit in it at all (RFC 8017): OAEP needs
 * 2 hashes and 2 bytes, PKCS #1 v1.5 the DigestInfo, the hash and 11 bytes, PSS (salt as long as the hash)
 * 2 hashes and 2 bytes in one bit less than the key. Web Crypto fails these with an error that says nothing.
 */
function leastBits(padding: 'oaep' | 'pkcs1' | 'pss', hash: string): number {
  const h = HASH_BYTES[hash]!;
  const bytes = padding === 'pkcs1' ? h + DIGEST_INFO_BYTES[hash]! + 11 : 2 * h + 2;
  return (bytes - 1) * 8 + (padding === 'pss' ? 2 : 1);
}

const toBase64 = (bytes: Uint8Array) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };

function fromBase64(text: string, what: string): Uint8Array<ArrayBuffer> {
  const clean = text.replace(/\s+/g, '').replaceAll('-', '+').replaceAll('_', '/');
  if (/^[0-9a-f]+$/i.test(clean) && clean.length % 2 === 0 && clean.length >= 64) return Uint8Array.from(clean.match(/../g)!, (p) => parseInt(p, 16));
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 === 1 || clean === '') throw new ToolError(`The ${what} must be Base64 (or hex)`);
  return Uint8Array.from(atob(clean.padEnd(Math.ceil(clean.length / 4) * 4, '=')), (ch) => ch.charCodeAt(0));
}

function rsaKey(pem: string, wantPrivate: boolean, action: string): ParsedKey {
  const blocks = parsePem(pem);
  if (blocks.length === 0) throw new ToolError('key must be a PEM key, such as -----BEGIN PUBLIC KEY----- or -----BEGIN PRIVATE KEY-----');
  const keys = blocks.map(normaliseBlock);
  const key = keys.find((k) => k.isPrivate === wantPrivate) ?? (wantPrivate ? undefined : keys.find((k) => k.isPrivate));
  if (!key) throw new ToolError(`To ${action} you need the private key; this PEM holds only a public key`);
  if (key.kind.type !== 'RSA') throw new ToolError(`This is an ${key.kind.name} key; this tool works with RSA keys`);
  return key;
}

/** A private key can stand in for its public half: Web Crypto exports the public JWK members from it. */
async function publicFrom(key: ParsedKey, params: RsaHashedImportParams, usage: KeyUsage): Promise<CryptoKey> {
  if (!key.isPrivate) return crypto.subtle.importKey('spki', key.der, params, false, [usage]);
  const priv = await crypto.subtle.importKey('pkcs8', key.der, params, true, [usage === 'encrypt' ? 'decrypt' : 'sign']);
  const jwk = await crypto.subtle.exportKey('jwk', priv);
  return crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, ext: true }, params, false, [usage]);
}

export const rsaTool: Engine = {
  id: 'rsa',
  params: {
    action: { type: 'enum', values: ['encrypt', 'decrypt', 'sign', 'verify'], description: 'encrypt with a public key, decrypt with the private key, sign with the private key, or verify a signature with the public key.', default: 'encrypt' },
    input: { type: 'text', description: 'The message (UTF-8 text). For decrypt: the ciphertext as Base64 or hex.', required: true },
    key: { type: 'text', description: 'The RSA key in PEM. A private key also works where the public key is needed.', required: true, secret: true },
    scheme: { type: 'enum', values: ['pkcs1', 'pss'], description: 'Signature padding for sign and verify: PKCS #1 v1.5 (RS256 and the like; always the same signature) or PSS (PS256; randomised, salt as long as the hash).', default: 'pkcs1' },
    hash: { type: 'enum', values: HASHES, description: 'Hash for OAEP and for signatures.', default: 'SHA-256' },
    signature: { type: 'string', description: 'For verify: the signature as Base64 or hex.', default: '' },
  },
  async run({ action, input, key, scheme, hash, signature }) {
    const text = String(input);
    const encrypts = action === 'encrypt' || action === 'decrypt';
    const label = encrypts ? `RSA-OAEP with ${hash}` : `${scheme === 'pss' ? 'RSA-PSS' : 'RSA PKCS #1 v1.5'} with ${hash}`;
    let parsed: ParsedKey | undefined;
    /** The key for this action, refused here if it is too short for the padding and hash to fit. */
    const keyFor = (wantPrivate: boolean): ParsedKey => {
      const found = (parsed = rsaKey(key, wantPrivate, action));
      const bits = rsaModulusBits(found.der, found.format);
      const least = leastBits(encrypts ? 'oaep' : scheme, hash);
      if (bits !== undefined && bits < least) throw new ToolError(`A ${bits}-bit RSA key is too short for ${label}, which needs a key of at least ${least} bits; use a longer key${hash === 'SHA-1' ? '' : ' or a shorter hash'}`);
      return found;
    };
    try {
      if (action === 'encrypt' || action === 'decrypt') {
        const params: RsaHashedImportParams = { name: 'RSA-OAEP', hash };
        if (action === 'encrypt') {
          const publicKey = await publicFrom(keyFor(false), params, 'encrypt');
          const modulusBytes = ((publicKey.algorithm as RsaHashedKeyAlgorithm).modulusLength) / 8;
          const room = modulusBytes - 2 * HASH_BYTES[hash]! - 2;
          const message = new TextEncoder().encode(text);
          if (message.length > room) throw new ToolError(`RSA-OAEP with a ${modulusBytes * 8}-bit key and ${hash} fits at most ${room} bytes; the message is ${message.length}. RSA only encrypts short messages: to send longer text to the holder of this key, use PGP Encrypt (pgp-encrypt) with their public key, or encrypt the text with a password (encrypt-text) and send that password with RSA`);
          const out = new Uint8Array(await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, publicKey, message));
          return { text: toBase64(out), data: { action, algorithm: `RSA-OAEP with ${hash}`, keyBits: modulusBytes * 8, bytes: out.length } };
        }
        const privateKey = await crypto.subtle.importKey('pkcs8', keyFor(true).der, params, false, ['decrypt']);
        let plain: ArrayBuffer;
        try {
          plain = await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, privateKey, fromBase64(text, 'ciphertext'));
        } catch (error) {
          if (error instanceof ToolError) throw error;
          throw new ToolError(`Decryption failed: the ciphertext was not made for this key with RSA-OAEP and ${hash}, or it was altered`);
        }
        const out = new TextDecoder().decode(plain);
        return { text: out, data: { action, algorithm: `RSA-OAEP with ${hash}`, bytes: plain.byteLength } };
      }
      const name = scheme === 'pss' ? 'RSA-PSS' : 'RSASSA-PKCS1-v1_5';
      const params: RsaHashedImportParams = { name, hash };
      const algorithm = scheme === 'pss' ? { name, saltLength: HASH_BYTES[hash]! } : { name };
      const message = new TextEncoder().encode(text);
      if (action === 'sign') {
        const privateKey = await crypto.subtle.importKey('pkcs8', keyFor(true).der, params, false, ['sign']);
        const out = new Uint8Array(await crypto.subtle.sign(algorithm, privateKey, message));
        return { text: toBase64(out), data: { action, algorithm: label, bytes: out.length } };
      }
      if (String(signature).trim() === '') throw new ToolError('Paste the signature to verify (Base64 or hex)');
      const publicKey = await publicFrom(keyFor(false), params, 'verify');
      const valid = await crypto.subtle.verify(algorithm, publicKey, fromBase64(signature, 'signature'), message);
      return { text: valid ? `Valid: the signature matches this message and key (${label}).` : `Invalid: the signature does not match this message and key (${label}).`, data: { action, valid, algorithm: label } };
    } catch (error) {
      if (error instanceof ToolError) throw error;
      // Web Crypto's own message differs in every engine (Chrome's is empty) and never says what is wrong, so
      // the key is read here for the cause (see key-problems.ts), and a fixed sentence stands in when none is found.
      if (isUnsupported(error)) throw new UnsupportedError(`Web Crypto in this browser or runtime does not support ${label}`);
      let why: string | undefined;
      try { why = parsed && derKeyProblem(parsed.der, parsed.format, parsed.kind); } catch { /* the fixed sentence */ }
      throw new ToolError(`The RSA key could not be used to ${action}: ${why ?? NO_REASON}`);
    }
  },
};
