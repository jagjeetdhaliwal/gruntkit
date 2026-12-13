import { ToolError, type Engine } from '../../registry.ts';
import { toBase64 } from '../convert/bytes.ts';
import { md5 } from '../developer/crypto.ts';

// SSH public key fingerprints as ssh-keygen -l prints them: SHA256 (Base64, unpadded) and the older
// colon-separated MD5, from .pub files, authorized_keys and known_hosts lines.

const TYPES: Record<string, string> = {
  'ssh-ed25519': 'ED25519', 'ssh-rsa': 'RSA', 'ssh-dss': 'DSA', 'ecdsa-sha2-nistp256': 'ECDSA', 'ecdsa-sha2-nistp384': 'ECDSA', 'ecdsa-sha2-nistp521': 'ECDSA',
  'sk-ssh-ed25519@openssh.com': 'ED25519-SK', 'sk-ecdsa-sha2-nistp256@openssh.com': 'ECDSA-SK', 'ssh-ed448': 'ED448',
};
const CERT = /-cert-v01@openssh\.com$/;

/** Read SSH wire strings (RFC 4251): a 4-byte big-endian length, then that many bytes. */
function strings(blob: Uint8Array, count: number): Uint8Array[] {
  const out: Uint8Array[] = [];
  let at = 0;
  for (let i = 0; i < count; i++) {
    if (at + 4 > blob.length) throw new ToolError('The key data is truncated: it ends before the key does, so it is not a public key');
    const length = ((blob[at]! << 24) | (blob[at + 1]! << 16) | (blob[at + 2]! << 8) | blob[at + 3]!) >>> 0;
    if (at + 4 + length > blob.length) throw new ToolError('The key data is truncated: it ends before the key does, so it is not a public key');
    out.push(blob.subarray(at + 4, at + 4 + length));
    at += 4 + length;
  }
  return out;
}

/**
 * The wire strings a plain public key holds (RFC 4253 6.6, RFC 5656 3.1, RFC 8709 4, PROTOCOL.u2f), and
 * the sizes some must have. Certificates hold other fields too and are not checked this way.
 */
const SHAPES: Record<string, { count: number; sizes?: Record<number, number> }> = {
  'ssh-rsa': { count: 3 }, 'ssh-dss': { count: 5 },
  'ecdsa-sha2-nistp256': { count: 3 }, 'ecdsa-sha2-nistp384': { count: 3 }, 'ecdsa-sha2-nistp521': { count: 3 },
  'ssh-ed25519': { count: 2, sizes: { 1: 32 } }, 'ssh-ed448': { count: 2, sizes: { 1: 57 } },
  'sk-ssh-ed25519@openssh.com': { count: 3, sizes: { 1: 32 } }, 'sk-ecdsa-sha2-nistp256@openssh.com': { count: 4 },
};

/** Refuse key data that is cut short, has bytes left over, or holds a key of the wrong size, as ssh-keygen does. */
function checkShape(type: string, blob: Uint8Array): void {
  if (!Object.hasOwn(SHAPES, type)) return;
  const shape = SHAPES[type]!;
  const parts = strings(blob, shape.count);
  const used = parts.reduce((sum, part) => sum + 4 + part.length, 0);
  if (used !== blob.length) throw new ToolError(`The ${type} key data has ${blob.length - used} bytes too many; it is not a public key`);
  for (const [index, size] of Object.entries(shape.sizes ?? {})) {
    if (parts[Number(index)]!.length !== size) throw new ToolError(`The ${type} key is ${parts[Number(index)]!.length} bytes long, not ${size}; the key data is damaged`);
  }
  if (type.startsWith('ecdsa-') || type.startsWith('sk-ecdsa-')) {
    const curve = new TextDecoder().decode(parts[1]);
    if (!type.includes(curve)) throw new ToolError(`The ${type} key data names the curve "${curve}"`);
  }
}

function bitLength(mpint: Uint8Array): number {
  let i = 0;
  while (i < mpint.length && mpint[i] === 0) i++;
  if (i === mpint.length) return 0;
  return (mpint.length - i) * 8 - (Math.clz32(mpint[i]!) - 24);
}

function bits(type: string, blob: Uint8Array): number {
  const base = type.replace(CERT, '');
  if (base === 'ssh-rsa') return bitLength(strings(blob, 3)[2]!);
  if (base === 'ssh-dss') return bitLength(strings(blob, 2)[1]!);
  if (base.includes('nistp256')) return 256;
  if (base.includes('nistp384')) return 384;
  if (base.includes('nistp521')) return 521;
  if (base.includes('ed448')) return 456;
  return 256;
}

interface Found { type: string; blob: Uint8Array; comment: string; prefix: string }

function parseLine(line: string): Found | undefined {
  const tokens = line.trim().split(/\s+/);
  const at = tokens.findIndex((t, i) => (Object.hasOwn(TYPES, t) || CERT.test(t)) && /^[A-Za-z0-9+/]+={0,3}$/.test(tokens[i + 1] ?? ''));
  if (at < 0) return undefined;
  const type = tokens[at]!;
  let blob: Uint8Array;
  try {
    blob = Uint8Array.from(atob(tokens[at + 1]!), (c) => c.charCodeAt(0));
  } catch {
    throw new ToolError(`The key data after ${type} is not valid Base64`);
  }
  const inner = new TextDecoder().decode(strings(blob, 1)[0]);
  if (inner !== type) throw new ToolError(`The line says ${type} but the key data holds a ${inner} key`);
  checkShape(type, blob);
  // Host names (known_hosts) or options (authorized_keys) may come before the key.
  return { type, blob, comment: tokens.slice(at + 2).join(' '), prefix: tokens.slice(0, at).join(' ') };
}

export const sshFingerprint: Engine = {
  id: 'ssh-fingerprint',
  params: {
    input: { type: 'text', description: 'One or more OpenSSH public keys, one per line: a .pub file, authorized_keys or known_hosts lines. Lines that hold no key (comments, blank lines) are skipped.', required: true },
    hash: { type: 'enum', values: ['sha256', 'md5', 'both'], description: 'Fingerprint form: SHA256 (what OpenSSH 6.8 and later print), the older colon-separated MD5, or both.', default: 'sha256' },
  },
  async run({ input, hash }) {
    const keys = [];
    for (const line of String(input).split(/\r\n|\r|\n/)) {
      if (/^-----BEGIN/.test(line.trim())) throw new ToolError('This is a PEM block; paste the one-line OpenSSH public key (the .pub file) instead, or use pem-jwk-converter for PEM keys');
      if (!line.trim() || line.trim().startsWith('#')) continue;
      const found = parseLine(line);
      if (!found) continue;
      const sha = `SHA256:${toBase64(new Uint8Array(await crypto.subtle.digest('SHA-256', Uint8Array.from(found.blob)))).replace(/=+$/, '')}`;
      const md = `MD5:${Array.from(md5(found.blob), (b) => b.toString(16).padStart(2, '0')).join(':')}`;
      const label = (Object.hasOwn(TYPES, found.type.replace(CERT, '')) ? TYPES[found.type.replace(CERT, '')]! : found.type) + (CERT.test(found.type) ? '-CERT' : '');
      keys.push({ type: found.type, label, bits: bits(found.type, found.blob), sha256: sha, md5: md, comment: found.comment, ...(found.prefix ? { prefix: found.prefix } : {}) });
    }
    if (keys.length === 0) throw new ToolError('No OpenSSH public key found; a key line looks like "ssh-ed25519 AAAAC3Nza... user@host"');
    const text = keys.flatMap((k) => {
      const tail = `${k.comment || k.prefix || 'no comment'} (${k.label})`;
      if (hash === 'both') return [`${k.bits} ${k.sha256} ${tail}`, `${k.bits} ${k.md5} ${tail}`];
      return [`${k.bits} ${hash === 'md5' ? k.md5 : k.sha256} ${tail}`];
    }).join('\n');
    return { text, data: { keys } };
  },
};
