// OpenPGP encryption, signatures and keys, with OpenPGP.js (LGPL-3.0-or-later; see
// src/data/README.md). The platform loads the library unmodified on first use (see
// platform.ts); on the website it is a separate file fetched only by these tools.
import type * as OpenPGP from 'openpgp';
import { loadFailureMessage } from '../../load-failure.ts';
import { need, type Platform } from '../../platform.ts';
import { ToolError, type Engine, type FileData } from '../../registry.ts';

type Pgp = typeof OpenPGP;
type VerificationResult = Awaited<ReturnType<Pgp['verify']>>['signatures'][number];

async function load(platform: Platform): Promise<Pgp> {
  const loader = need(platform, 'openpgp');
  try { return await loader(); } catch (error) {
    // The loader is an import of the library, on a page and under Node alike: what the engine says of one that failed is not quoted.
    throw error instanceof ToolError ? error : new ToolError(loadFailureMessage('OpenPGP.js', { kind: 'code' }));
  }
}

const CREDIT = 'OpenPGP.js (LGPL-3.0)';

/** "47DE DE7A 7EA6 96AF BC8B  8DFE 93DA BBED B5B8 9F25", as GnuPG prints it. */
export function formatFingerprint(hex: string): string {
  const groups = hex.toUpperCase().match(/.{1,4}/g) ?? [];
  return groups.length === 10 ? `${groups.slice(0, 5).join(' ')}  ${groups.slice(5).join(' ')}` : groups.join(' ');
}

const BLOCK = (kind: string) => new RegExp(`-----BEGIN PGP ${kind}-----[\\s\\S]*?-----END PGP ${kind}-----`, 'g');

/** OpenPGP.js errors, said plainly. */
function explain(error: unknown, doing: string): ToolError {
  if (error instanceof ToolError) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (/Incorrect key passphrase/i.test(message)) return new ToolError('The passphrase does not unlock this private key');
  if (/Session key decryption failed|No (decryption key|symmetrically encrypted session key) packets|Error decrypting message/i.test(message)) {
    return new ToolError('The message could not be decrypted: it was not encrypted to this key or this password');
  }
  if (/Misformed armored text|Unknown ASCII armor|armor/i.test(message)) return new ToolError(`${doing}: the text is not valid ASCII-armoured OpenPGP data`);
  if (/Modification detected|modified|integrity/i.test(message)) return new ToolError('The message has been altered: its integrity check failed');
  return new ToolError(`${doing}: ${message}`);
}

async function publicKeys(pgp: Pgp, text: string, what: string): Promise<OpenPGP.Key[]> {
  // A private key pasted here by mistake would sit in a visible box and be repeated in example commands.
  if (BLOCK('PRIVATE KEY BLOCK').test(String(text))) throw new ToolError(`This is a private key; paste ${what} (-----BEGIN PGP PUBLIC KEY BLOCK-----) here instead, and keep the private key secret`);
  const blocks = [...String(text).matchAll(BLOCK('PUBLIC KEY BLOCK'))].map((m) => m[0]);
  if (blocks.length === 0) throw new ToolError(`Paste ${what} (-----BEGIN PGP PUBLIC KEY BLOCK-----)`);
  const keys: OpenPGP.Key[] = [];
  for (const block of blocks) {
    try { keys.push(...await pgp.readKeys({ armoredKeys: block })); } catch (error) { throw explain(error, 'The public key could not be read'); }
  }
  return keys;
}

async function privateKey(pgp: Pgp, text: string, passphrase: string): Promise<OpenPGP.PrivateKey> {
  const block = String(text).match(BLOCK('PRIVATE KEY BLOCK'))?.[0];
  if (!block) throw new ToolError(String(text).includes('PUBLIC KEY BLOCK') ? 'This is a public key; this needs your private key (-----BEGIN PGP PRIVATE KEY BLOCK-----)' : 'Paste your private key (-----BEGIN PGP PRIVATE KEY BLOCK-----)');
  let key: OpenPGP.PrivateKey;
  try { key = await pgp.readPrivateKey({ armoredKey: block }); } catch (error) { throw explain(error, 'The private key could not be read'); }
  if (key.isDecrypted()) return key;
  if (!passphrase) throw new ToolError('This private key is protected: give its passphrase');
  try { return await pgp.decryptKey({ privateKey: key, passphrase }); } catch { throw new ToolError('The passphrase does not unlock this private key'); }
}

const who = (key: OpenPGP.Key) => key.getUserIDs()[0] ?? '(no user ID)';
const keyInfo = (key: OpenPGP.Key) => ({ userId: who(key), fingerprint: formatFingerprint(key.getFingerprint()), keyId: key.getKeyID().toHex().toUpperCase() });
const utc = (date: Date) => `${date.toISOString().slice(0, 19).replace('T', ' ')} UTC`;

/** `keyMissing`: made by a key that was not given, so it could not be checked at all. */
interface SignatureCheck { valid: boolean; keyId: string; userId?: string; fingerprint?: string; created?: string; problem?: string; keyMissing?: boolean }

/** Signature results hold promises that reject for unknown keys; settle them all so none goes unhandled. */
const quiet = (results: VerificationResult[]) => { for (const r of results) { r.verified.catch(() => {}); Promise.resolve(r.signature).catch(() => {}); } };

async function checkSignatures(results: VerificationResult[], keys: OpenPGP.Key[], signedWhat = 'the text'): Promise<SignatureCheck[]> {
  quiet(results);
  const out: SignatureCheck[] = [];
  for (const result of results) {
    const keyId = result.keyID.toHex().toUpperCase();
    const key = keys.find((k) => k.getKeys(result.keyID).length > 0);
    let created: string | undefined;
    try { const packet = (await result.signature).packets[0]; if (packet?.created) created = utc(packet.created); } catch { /* unreadable: reported below */ }
    const base = { keyId, ...(key ? { userId: who(key), fingerprint: formatFingerprint(key.getFingerprint()) } : {}), ...(created ? { created } : {}) };
    if (!key) { out.push({ ...base, valid: false, keyMissing: true, problem: `made by key ID ${keyId}, which is not among the public keys given` }); continue; }
    try {
      await result.verified;
      out.push({ ...base, valid: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      out.push({ ...base, valid: false, problem: /expired/i.test(message) ? 'the key or signature has expired' : `the signature does not match ${signedWhat}` });
    }
  }
  return out;
}

const givenKeys = (keys: OpenPGP.Key[]) => keys.map((k) => `${who(k)} (${formatFingerprint(k.getFingerprint())})`).join(', ');

const describeCheck = (c: SignatureCheck, keys: OpenPGP.Key[]) => {
  const made = c.created ? `\nMade: ${c.created}` : '';
  if (c.valid) return `Good signature from ${c.userId}\nKey fingerprint: ${c.fingerprint} (key ID ${c.keyId})${made}`;
  // As gpg's "Can't check signature: No public key": not forged, just not checkable with the keys given.
  if (c.keyMissing) return `Can't check: signed by key ID ${c.keyId}, which you didn't give (the key given is ${givenKeys(keys)}). Paste the signer's public key.${made}`;
  return `BAD signature: ${c.problem}${c.userId ? `\nKey: ${c.userId}, ${c.fingerprint}` : ''}${made}`;
};

/** The signature lines pgp-encrypt adds after a decrypted message when the sender's key is given. */
function signatureLines(checks: SignatureCheck[], keys: OpenPGP.Key[], signedBy: string[]): string[] {
  if (keys.length === 0) return signedBy.length ? [`Signature: signed by key ID ${signedBy.join(', ')}; give the sender's public key to check it`] : [];
  if (checks.length === 0) return ['Signature: not signed, so who wrote it cannot be checked'];
  return checks.map((c) => c.valid ? `Signature: good, by ${c.userId} (${c.fingerprint})`
    : c.keyMissing ? `Signature: does not match this key: signed by key ID ${c.keyId}, but the key given is ${givenKeys(keys)}`
    : `Signature: BAD, ${c.problem} (key ${c.userId}, ${c.fingerprint})`);
}

/** Shorter passwords can be guessed by anyone holding the message (as encrypt-text warns). */
const MIN_PASSWORD = 8;
const shortPasswordNote = `The password has fewer than ${MIN_PASSWORD} characters, so anyone with this message could guess it; use a longer password or a passphrase of five or more random words.`;

// ---------------------------------------------------------------- encrypt / decrypt

export const pgpEncrypt: Engine = {
  id: 'pgp-encrypt',
  params: {
    action: { type: 'enum', values: ['encrypt', 'decrypt'], description: 'encrypt a message, or decrypt a PGP message.', default: 'encrypt' },
    input: { type: 'text', description: 'The message. For decrypt: the armoured PGP message (-----BEGIN PGP MESSAGE-----).', required: true },
    publicKey: { type: 'text', description: 'For encrypt: the recipient\'s public key (armoured); paste several to encrypt to each. For decrypt: optional, the sender\'s key, to check a signature.', default: '' },
    privateKey: { type: 'text', description: 'For decrypt: your private key (armoured). For encrypt: optional, to sign the message too.', default: '', secret: true },
    passphrase: { type: 'string', description: 'The passphrase that unlocks the private key, if it has one.', default: '', secret: true },
    password: { type: 'string', description: 'Encrypt or decrypt with a password instead of keys (or as well as them, when encrypting). Use at least 8 characters, or several random words: anyone with the message can try to guess it.', default: '', secret: true },
  },
  async run({ action, input, publicKey, privateKey: secretKey, passphrase, password }, platform) {
    const pgp = await load(platform);
    const text = String(input);
    if (action === 'encrypt') {
      if (!String(publicKey).trim() && !password) throw new ToolError('Give the recipient\'s public key, or a password, to encrypt to');
      const encryptionKeys = String(publicKey).trim() ? await publicKeys(pgp, publicKey, 'the recipient\'s public key') : [];
      const signingKeys = String(secretKey).trim() ? [await privateKey(pgp, secretKey, passphrase)] : [];
      try {
        const armored = await pgp.encrypt({
          message: await pgp.createMessage({ text }),
          ...(encryptionKeys.length ? { encryptionKeys } : {}),
          ...(password ? { passwords: [password] } : {}),
          ...(signingKeys.length ? { signingKeys } : {}),
        });
        return {
          text: armored,
          data: { action, recipients: encryptionKeys.map(keyInfo), password: !!password, signed: signingKeys.length > 0, library: CREDIT },
          ...(password && [...String(password)].length < MIN_PASSWORD ? { note: shortPasswordNote } : {}),
        };
      } catch (error) { throw explain(error, 'Encryption failed'); }
    }
    if (!text.includes('-----BEGIN PGP MESSAGE-----')) throw new ToolError('Paste the PGP message to decrypt (-----BEGIN PGP MESSAGE-----)');
    if (!String(secretKey).trim() && !password) throw new ToolError('Give your private key, or the password, to decrypt with');
    const decryptionKeys = String(secretKey).trim() ? [await privateKey(pgp, secretKey, passphrase)] : [];
    const verificationKeys = String(publicKey).trim() ? await publicKeys(pgp, publicKey, 'the sender\'s public key') : [];
    let message: OpenPGP.Message<string>;
    try { message = await pgp.readMessage({ armoredMessage: text.slice(text.indexOf('-----BEGIN PGP MESSAGE-----')) }); } catch (error) { throw explain(error, 'The message could not be read'); }
    try {
      const result = await pgp.decrypt({
        message,
        ...(decryptionKeys.length ? { decryptionKeys } : {}),
        ...(password ? { passwords: [password] } : {}),
        ...(verificationKeys.length ? { verificationKeys } : {}),
      });
      quiet(result.signatures);
      const signatures = verificationKeys.length ? await checkSignatures(result.signatures, verificationKeys) : [];
      const signedBy = result.signatures.map((s) => s.keyID.toHex().toUpperCase());
      // Say what became of the signature in the text itself, so an unsigned or forged message is not taken as checked.
      const lines = signatureLines(signatures, verificationKeys, signedBy);
      const plain = String(result.data);
      return { text: lines.length ? `${plain}${plain.endsWith('\n') ? '\n' : '\n\n'}${lines.join('\n')}` : plain, data: { action, signedBy, signatures, library: CREDIT } };
    } catch (error) { throw explain(error, 'Decryption failed'); }
  },
};

// ---------------------------------------------------------------- sign / verify

export const pgpSignVerify: Engine = {
  id: 'pgp-sign-verify',
  params: {
    action: { type: 'enum', values: ['verify', 'sign'], description: 'verify a signature with the signer\'s public key, or sign text with your private key.', default: 'verify' },
    input: { type: 'text', description: 'For verify: a clear-signed message (-----BEGIN PGP SIGNED MESSAGE-----), a signed PGP message, or the signed text when the signature is separate. For sign: the text. Leave empty when giving a file.', default: '' },
    file: { type: 'file', description: 'Or a file: for verify, the signed file (such as a downloaded release.tar.gz) that a detached signature belongs to, or a clear-signed .asc file; for sign, a file to make a detached signature for.' },
    signature: { type: 'text', description: 'For verify: a detached signature (-----BEGIN PGP SIGNATURE-----, the .asc or .sig file\'s text) when the text or file and its signature are separate.', default: '' },
    publicKey: { type: 'text', description: 'For verify: the signer\'s public key (armoured).', default: '' },
    privateKey: { type: 'text', description: 'For sign: your private key (armoured).', default: '', secret: true },
    passphrase: { type: 'string', description: 'For sign: the passphrase that unlocks the private key, if it has one.', default: '', secret: true },
    format: { type: 'enum', values: ['cleartext', 'detached'], description: 'For sign: a clear-signed message (text and signature together) or a detached signature to send alongside the text. A file is always signed detached.', default: 'cleartext' },
  },
  async run({ action, input, file, signature, publicKey, privateKey: secretKey, passphrase, format }, platform) {
    const signedFile = file as FileData | undefined;
    const text = String(input ?? '');
    if (signedFile && text.trim()) throw new ToolError('Give the text or a file, not both');
    if (!signedFile && text.trim() === '') {
      throw new ToolError(action === 'sign' ? 'Give the text or file to sign'
        : String(signature).trim() ? 'Give the text or file that the detached signature belongs to' : 'Paste the signed message, or give the signed text or file and its detached signature');
    }
    const pgp = await load(platform);
    if (action === 'sign') {
      const signingKeys = [await privateKey(pgp, secretKey, passphrase)];
      try {
        // A file is signed as its exact bytes (a binary signature), as gpg --detach-sign does.
        const armored = signedFile
          ? await pgp.sign({ message: await pgp.createMessage({ binary: signedFile.bytes }), signingKeys, detached: true })
          : format === 'detached'
            ? await pgp.sign({ message: await pgp.createMessage({ text }), signingKeys, detached: true })
            : await pgp.sign({ message: await pgp.createCleartextMessage({ text }), signingKeys });
        return { text: armored, data: { action, format: signedFile ? 'detached' : format, ...(signedFile ? { file: signedFile.name } : {}), signer: keyInfo(signingKeys[0]!), library: CREDIT } };
      } catch (error) { throw explain(error, 'Signing failed'); }
    }
    const verificationKeys = await publicKeys(pgp, publicKey, 'the signer\'s public key');
    let results: VerificationResult[];
    let signed: string | undefined;
    try {
      const detached = String(signature).match(BLOCK('SIGNATURE'))?.[0];
      const content = signedFile ? new TextDecoder().decode(signedFile.bytes) : text;
      if (detached) {
        const sig = await pgp.readSignature({ armoredSignature: detached });
        // A binary signature (type 0) covers the exact bytes; a text one (type 1) the text with CRLF line ends.
        const binary = sig.packets[0]?.signatureType === pgp.enums.signature.binary;
        const bytes = signedFile ? signedFile.bytes : new TextEncoder().encode(text);
        const message = binary ? await pgp.createMessage({ binary: bytes }) : await pgp.createMessage({ text: content });
        results = (await pgp.verify({ message, signature: sig, verificationKeys })).signatures;
        signed = signedFile ? undefined : text;
      } else if (content.includes('-----BEGIN PGP SIGNED MESSAGE-----')) {
        const message = await pgp.readCleartextMessage({ cleartextMessage: content.slice(content.indexOf('-----BEGIN PGP SIGNED MESSAGE-----')) });
        const result = await pgp.verify({ message, verificationKeys });
        results = result.signatures;
        signed = String(result.data);
      } else if (content.includes('-----BEGIN PGP MESSAGE-----')) {
        const message = await pgp.readMessage({ armoredMessage: content.slice(content.indexOf('-----BEGIN PGP MESSAGE-----')) });
        const result = await pgp.verify({ message, verificationKeys });
        results = result.signatures;
        signed = String(result.data);
      } else {
        throw new ToolError(signedFile
          ? `${signedFile.name} is not a signed message: paste its detached signature (the .asc or .sig file's text) in signature`
          : 'Paste a clear-signed or signed PGP message, or the text with its detached signature in signature');
      }
    } catch (error) { throw explain(error, 'The signature could not be read'); }
    if (results.length === 0) throw new ToolError('No signature was found');
    const checks = await checkSignatures(results, verificationKeys, signedFile && String(signature).trim() ? `the file ${signedFile.name}` : 'the text');
    const valid = checks.length > 0 && checks.every((c) => c.valid);
    return { text: checks.map((c) => describeCheck(c, verificationKeys)).join('\n\n'), data: { action, valid, signatures: checks, ...(signed === undefined ? {} : { signedText: signed }), ...(signedFile ? { file: signedFile.name } : {}), library: CREDIT } };
  },
};

// ---------------------------------------------------------------- key generation

const KEY_TYPES = ['curve25519', 'rsa-3072', 'rsa-4096'] as const;

/** OpenPGP.js's default maxUserIDLength. */
const MAX_USER_ID = 5 * 1024;

export const pgpKeyGen: Engine = {
  id: 'pgp-key-generator',
  params: {
    name: { type: 'string', description: 'Your name, for the key\'s user ID.', default: '' },
    email: { type: 'string', description: 'Your email address, for the key\'s user ID.', default: '' },
    type: { type: 'enum', values: KEY_TYPES, description: 'curve25519: small, fast EdDSA signing key with a Curve25519 encryption subkey, read by GnuPG 2.1 and later. RSA for older software.', default: 'curve25519' },
    passphrase: { type: 'string', description: 'Protects the private key; empty leaves it unprotected (not recommended).', default: '', secret: true },
    expires: { type: 'number', description: 'Days until the key expires; 0 = never.', default: 0 },
  },
  async run({ name, email, type, passphrase, expires }, platform) {
    const userName = String(name).trim();
    const userEmail = String(email).trim();
    if (!userName && !userEmail) throw new ToolError('Give a name or an email address for the key');
    if (userEmail && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(userEmail)) throw new ToolError(`"${userEmail}" does not look like an email address`);
    if (!Number.isInteger(expires) || expires < 0 || expires > 36500) throw new ToolError('expires must be a whole number of days from 0 (never) to 36500');
    // OpenPGP.js (and so this tool, reading the key back) refuses a user ID longer than this.
    const userId = [userName, userEmail && `<${userEmail}>`].filter(Boolean).join(' ');
    if (userId.length > MAX_USER_ID) throw new ToolError(`The user ID "name <email>" would be ${userId.length.toLocaleString('en-US')} characters; the limit is ${MAX_USER_ID.toLocaleString('en-US')}, so shorten the name or the email address`);
    const pgp = await load(platform);
    const rsaBits = type === 'rsa-4096' ? 4096 : 3072;
    let generated;
    try {
      generated = await pgp.generateKey({
        ...(type === 'curve25519' ? { type: 'ecc' as const, curve: 'curve25519Legacy' as const } : { type: 'rsa' as const, rsaBits }),
        userIDs: [{ ...(userName ? { name: userName } : {}), ...(userEmail ? { email: userEmail } : {}) }],
        ...(passphrase ? { passphrase } : {}),
        keyExpirationTime: expires * 86400,
        format: 'armored',
      });
    } catch (error) { throw explain(error, 'The key could not be made'); }
    const key = await pgp.readKey({ armoredKey: generated.publicKey });
    const info = keyInfo(key);
    const algorithm = type === 'curve25519' ? 'EdDSA (Ed25519) with a Curve25519 (ECDH) encryption subkey' : `RSA ${rsaBits}-bit with an RSA ${rsaBits}-bit encryption subkey`;
    const expiry = expires ? utc(new Date(key.getCreationTime().getTime() + expires * 86400000)) : 'never';
    return {
      text: [
        `User ID: ${info.userId}`, `Fingerprint: ${info.fingerprint}`, `Algorithm: ${algorithm}`, `Expires: ${expiry}`,
        `Private key: ${passphrase ? 'protected by the passphrase' : 'NOT protected by a passphrase'}`, '',
        generated.publicKey.trim(), '', generated.privateKey.trim(), '',
        'Revocation certificate (keep it safe; publishing it cancels the key):', generated.revocationCertificate.trim(),
      ].join('\n'),
      data: { ...info, algorithm, expires: expiry, protected: !!passphrase, publicKey: generated.publicKey, privateKey: generated.privateKey, revocationCertificate: generated.revocationCertificate, library: CREDIT },
    };
  },
};
