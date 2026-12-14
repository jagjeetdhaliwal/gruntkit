import { UnsupportedError } from '../../errors.ts';
import { ToolError, type Engine } from '../../registry.ts';
import { concat, fromBase64Url, randomBytes, toBase64, utf8 } from './bytes.ts';

const wrap = (text: string, width: number) => text.match(new RegExp(`.{1,${width}}`, 'g'))!.join('\n');
const pem = (label: string, der: ArrayBuffer | Uint8Array, width = 64) =>
  `-----BEGIN ${label}-----\n${wrap(toBase64(new Uint8Array(der)), width)}\n-----END ${label}-----`;

// SSH wire encoding (RFC 4251 section 5).
function sshString(value: Uint8Array | string): Uint8Array {
  const bytes = typeof value === 'string' ? utf8(value) : value;
  const out = new Uint8Array(4 + bytes.length);
  new DataView(out.buffer).setUint32(0, bytes.length);
  out.set(bytes, 4);
  return out;
}

/** An unsigned big-endian integer as an SSH mpint: minimal length, leading zero when the top bit is set. */
function sshMpint(value: Uint8Array): Uint8Array {
  let start = 0;
  while (start < value.length - 1 && value[start] === 0) start++;
  const trimmed = value.subarray(start);
  return sshString(trimmed[0]! & 0x80 ? concat(Uint8Array.of(0), trimmed) : trimmed);
}

const uint32 = (value: number) => {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value);
  return out;
};

/** The unencrypted openssh-key-v1 container for an Ed25519 key (OpenSSH PROTOCOL.key). */
function opensshEd25519Private(publicKey: Uint8Array, seed: Uint8Array, publicBlob: Uint8Array, comment: string): string {
  const check = randomBytes(4);
  let body = concat(check, check, sshString('ssh-ed25519'), sshString(publicKey), sshString(concat(seed, publicKey)), sshString(comment));
  const padding = (8 - (body.length % 8)) % 8;
  body = concat(body, Uint8Array.from({ length: padding }, (_, i) => i + 1));
  const container = concat(
    utf8('openssh-key-v1\0'), sshString('none'), sshString('none'), sshString(''), uint32(1), sshString(publicBlob), sshString(body),
  );
  return pem('OPENSSH PRIVATE KEY', container, 70);
}

const CURVES: Record<string, string> = { 'P-256': 'nistp256', 'P-384': 'nistp384' };

async function generate(algorithm: AlgorithmIdentifier | RsaHashedKeyGenParams | EcKeyGenParams, label: string): Promise<CryptoKeyPair> {
  try {
    return (await crypto.subtle.generateKey(algorithm, true, ['sign', 'verify'])) as CryptoKeyPair;
  } catch {
    throw new UnsupportedError(`This runtime's Web Crypto cannot generate ${label} keys; choose another type`);
  }
}

const pemFile = (name: string, text: string) => ({ name, type: 'application/x-pem-file', bytes: utf8(`${text}\n`) });

/** The text and files for a new pair: each key under its own label and in its own file, so the public one can be shared alone. */
function pairOutput(privateKey: string, publicKey: string, names: [string, string], publicUse: string, extra = '') {
  const [privateName, publicName] = names;
  return {
    text: `Private key (keep it secret; also in the file ${privateName}):\n${privateKey}\n\nPublic key (${publicUse}; also in the file ${publicName}):\n${publicKey}${extra}`,
    files: [pemFile(privateName, privateKey), { ...pemFile(publicName, publicKey), type: publicName.endsWith('.pem') ? 'application/x-pem-file' : 'text/plain' }],
  };
}

export const keyPair: Engine = {
  id: 'key-pair',
  outputsFiles: true,
  params: {
    type: { type: 'enum', values: ['ed25519', 'ecdsa', 'rsa'], description: 'Key algorithm.', default: 'ed25519' },
    bits: { type: 'number', description: 'RSA modulus size: 2048, 3072 or 4096. Ignored for other types.', default: 3072 },
    curve: { type: 'enum', values: Object.keys(CURVES), description: 'ECDSA curve. Ignored for other types.', default: 'P-256' },
    format: { type: 'enum', values: ['pem', 'ssh'], description: 'pem: PKCS#8 private key and SPKI public key. ssh: OpenSSH public-key line and a private key OpenSSH can load.', default: 'pem' },
    comment: { type: 'string', description: 'Comment at the end of the OpenSSH public key, usually user@host.', default: '' },
  },
  async run({ type, bits, curve, format, comment }) {
    if (type === 'rsa' && ![2048, 3072, 4096].includes(bits)) throw new ToolError('bits must be 2048, 3072 or 4096');
    const note = String(comment).trim();
    if (/[\r\n]/.test(note)) throw new ToolError('comment must be a single line');

    const pair = type === 'rsa'
      ? await generate({ name: 'RSASSA-PKCS1-v1_5', modulusLength: bits, publicExponent: Uint8Array.of(1, 0, 1), hash: 'SHA-256' }, 'RSA')
      : type === 'ecdsa'
        ? await generate({ name: 'ECDSA', namedCurve: curve }, `ECDSA ${curve}`)
        : await generate({ name: 'Ed25519' }, 'Ed25519');
    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
    const spki = await crypto.subtle.exportKey('spki', pair.publicKey);
    const algorithm = type === 'rsa' ? `RSA ${bits}` : type === 'ecdsa' ? `ECDSA ${curve}` : 'Ed25519';

    if (format === 'pem') {
      const privateKey = pem('PRIVATE KEY', pkcs8);
      const publicKey = pem('PUBLIC KEY', spki);
      return {
        ...pairOutput(privateKey, publicKey, ['private.pem', 'public.pem'], 'safe to share'),
        data: { algorithm, privateKey, publicKey, privateKeyFormat: 'PKCS#8 PEM', publicKeyFormat: 'SPKI PEM' },
      };
    }

    let keyType: string;
    let blob: Uint8Array;
    let privateKey = pem('PRIVATE KEY', pkcs8);
    let privateKeyFormat = 'PKCS#8 PEM';
    if (type === 'rsa') {
      const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
      keyType = 'ssh-rsa';
      blob = concat(sshString(keyType), sshMpint(fromBase64Url(jwk.e!)!), sshMpint(fromBase64Url(jwk.n!)!));
    } else if (type === 'ecdsa') {
      const point = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
      const name = CURVES[curve as string]!;
      keyType = `ecdsa-sha2-${name}`;
      blob = concat(sshString(keyType), sshString(name), sshString(point));
    } else {
      const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
      keyType = 'ssh-ed25519';
      blob = concat(sshString(keyType), sshString(raw));
      // An Ed25519 PKCS#8 key is a fixed 16-byte header followed by the 32-byte seed.
      if (pkcs8.length !== 48) throw new ToolError('This runtime exported the Ed25519 key in an unexpected layout');
      privateKey = opensshEd25519Private(raw, pkcs8.subarray(16), blob, note);
      privateKeyFormat = 'OpenSSH private key';
    }
    const publicKey = `${keyType} ${toBase64(blob)}${note ? ` ${note}` : ''}`;
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', blob as Uint8Array<ArrayBuffer>));
    const fingerprint = `SHA256:${toBase64(digest).replace(/=+$/, '')}`;
    // The file names ssh-keygen would use.
    const fileName = `id_${type}`;
    return {
      ...pairOutput(privateKey, publicKey, [fileName, `${fileName}.pub`], 'for authorized_keys, safe to share', `\nfingerprint: ${fingerprint}`),
      data: { algorithm, privateKey, publicKey, fingerprint, privateKeyFormat, publicKeyFormat: 'OpenSSH' },
    };
  },
};
