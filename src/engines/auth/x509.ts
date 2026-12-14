import { ToolError, type Engine } from '../../registry.ts';
import { assertRealDate } from '../iso-date.ts';
import { fromBase64Url, toHex } from '../convert/bytes.ts';
import {
  Asn1Error, bitString, bool, child, concat, content, explicit, formatName, integerHex, namesSelfIssued, NULL, octets, octetString, oid,
  parseDer, raw, readCertificate, readName, readOid, sameBytes, seq, setOf, smallInt, time, tlv, uint, type Asn1,
} from '../pdf/der.ts';
import { domainToAscii } from '../developer/punycode.ts';
import { ed25519Sign } from './ed25519.ts';
import { importJwk, importParsed, keyKind, normaliseBlock, parsePem, wrapPem, type KeyKind } from './keys.ts';

// X.509 certificates and PKCS #10 certificate requests (RFC 5280, RFC 2986): read them, and make
// requests and self-signed certificates with keys from Web Crypto.

const SIGNATURES: Record<string, { name: string; hash?: string; kind?: 'RSA' | 'EC' | 'Ed25519' }> = {
  '1.2.840.113549.1.1.4': { name: 'md5WithRSAEncryption' },
  '1.2.840.113549.1.1.5': { name: 'sha1WithRSAEncryption', hash: 'SHA-1', kind: 'RSA' },
  '1.2.840.113549.1.1.11': { name: 'sha256WithRSAEncryption', hash: 'SHA-256', kind: 'RSA' },
  '1.2.840.113549.1.1.12': { name: 'sha384WithRSAEncryption', hash: 'SHA-384', kind: 'RSA' },
  '1.2.840.113549.1.1.13': { name: 'sha512WithRSAEncryption', hash: 'SHA-512', kind: 'RSA' },
  '1.2.840.113549.1.1.10': { name: 'RSASSA-PSS' },
  '1.2.840.10045.4.1': { name: 'ecdsa-with-SHA1', hash: 'SHA-1', kind: 'EC' },
  '1.2.840.10045.4.3.2': { name: 'ecdsa-with-SHA256', hash: 'SHA-256', kind: 'EC' },
  '1.2.840.10045.4.3.3': { name: 'ecdsa-with-SHA384', hash: 'SHA-384', kind: 'EC' },
  '1.2.840.10045.4.3.4': { name: 'ecdsa-with-SHA512', hash: 'SHA-512', kind: 'EC' },
  '1.3.101.112': { name: 'Ed25519', kind: 'Ed25519' },
};

const EKU: Record<string, string> = {
  '1.3.6.1.5.5.7.3.1': 'serverAuth', '1.3.6.1.5.5.7.3.2': 'clientAuth', '1.3.6.1.5.5.7.3.3': 'codeSigning', '1.3.6.1.5.5.7.3.4': 'emailProtection',
  '1.3.6.1.5.5.7.3.8': 'timeStamping', '1.3.6.1.5.5.7.3.9': 'OCSPSigning', '2.5.29.37.0': 'anyExtendedKeyUsage', '1.3.6.1.4.1.311.10.3.12': 'documentSigning',
};
const KEY_USAGE = ['digitalSignature', 'nonRepudiation', 'keyEncipherment', 'dataEncipherment', 'keyAgreement', 'keyCertSign', 'cRLSign', 'encipherOnly', 'decipherOnly'];
const POLICIES: Record<string, string> = { '2.23.140.1.2.1': 'domain validated', '2.23.140.1.2.2': 'organisation validated', '2.23.140.1.2.3': 'individual validated', '2.23.140.1.1': 'extended validation' };
const EXTENSION_NAMES: Record<string, string> = {
  '2.5.29.17': 'subjectAltName', '2.5.29.15': 'keyUsage', '2.5.29.37': 'extKeyUsage', '2.5.29.19': 'basicConstraints', '2.5.29.14': 'subjectKeyIdentifier',
  '2.5.29.35': 'authorityKeyIdentifier', '2.5.29.31': 'cRLDistributionPoints', '1.3.6.1.5.5.7.1.1': 'authorityInfoAccess', '2.5.29.32': 'certificatePolicies',
  '1.3.6.1.4.1.11129.2.4.2': 'signedCertificateTimestamps', '2.5.29.30': 'nameConstraints', '1.3.6.1.5.5.7.1.24': 'tlsFeature (OCSP must-staple)',
};

const colonHex = (bytes: Uint8Array) => toHex(bytes).toUpperCase().match(/../g)?.join(':') ?? '';

function ip(bytes: Uint8Array): string {
  if (bytes.length === 4) return Array.from(bytes).join('.');
  if (bytes.length === 16) {
    const groups = Array.from({ length: 8 }, (_, i) => ((bytes[2 * i]! << 8) | bytes[2 * i + 1]!).toString(16));
    // RFC 5952: compress the longest run of two or more zero groups.
    let best = [-1, 0];
    for (let i = 0; i < 8;) {
      if (groups[i] !== '0') { i++; continue; }
      let j = i;
      while (j < 8 && groups[j] === '0') j++;
      if (j - i > best[1]! && j - i > 1) best = [i, j - i];
      i = j;
    }
    if (best[0]! < 0) return groups.join(':');
    return `${groups.slice(0, best[0]).join(':')}::${groups.slice(best[0]! + best[1]!).join(':')}`;
  }
  return colonHex(bytes);
}

const ascii = (node: Asn1) => new TextDecoder('latin1').decode(content(node));

function generalName(node: Asn1): { type: string; value: string } {
  switch (node.tag) {
    case 0x81: return { type: 'email', value: ascii(node) };
    case 0x82: return { type: 'DNS', value: ascii(node) };
    case 0x86: return { type: 'URI', value: ascii(node) };
    case 0x87: return { type: 'IP', value: ip(content(node)) };
    case 0xa4: return { type: 'DirName', value: formatName(readName(child(node, 0, 'directory name'))) };
    case 0x88: return { type: 'RID', value: readOid({ ...node, tag: 0x06 }) };
    default: return { type: 'other', value: `[${node.tag & 0x1f}] ${toHex(content(node))}` };
  }
}

function uris(node: Asn1, out: string[] = []): string[] {
  if (node.tag === 0x86) out.push(ascii(node));
  for (const c of node.children) uris(c, out);
  return out;
}

type Extensions = Map<string, { critical: boolean; value: Uint8Array }>;

function readExtensions(extensions: Extensions): { summary: Record<string, unknown>; unknown: string[] } {
  const summary: Record<string, unknown> = {};
  const unknown: string[] = [];
  for (const [id, { critical, value }] of extensions) {
    const node = parseDer(value);
    const name = EXTENSION_NAMES[id];
    switch (id) {
      case '2.5.29.17': summary.subjectAltName = node.children.map(generalName); break;
      case '2.5.29.15': {
        const bits = content(node);
        const used: string[] = [];
        for (let i = 0; i < KEY_USAGE.length; i++) if (bits[1 + (i >> 3)] !== undefined && bits[1 + (i >> 3)]! & (0x80 >> (i & 7))) used.push(KEY_USAGE[i]!);
        summary.keyUsage = used;
        break;
      }
      case '2.5.29.37': summary.extKeyUsage = node.children.map((c) => { const o = readOid(c); return EKU[o] ?? o; }); break;
      case '2.5.29.19': {
        const ca = node.children[0]?.tag === 0x01 && content(node.children[0])[0] !== 0;
        const path = node.children.find((c) => c.tag === 0x02);
        summary.basicConstraints = { ca, ...(path ? { pathLength: Number.parseInt(integerHex(path), 16) } : {}) };
        break;
      }
      case '2.5.29.14': summary.subjectKeyIdentifier = colonHex(content(node)); break;
      case '2.5.29.35': { const id0 = node.children.find((c) => c.tag === 0x80); if (id0) summary.authorityKeyIdentifier = colonHex(content(id0)); break; }
      case '2.5.29.31': summary.crlDistributionPoints = uris(node); break;
      case '1.3.6.1.5.5.7.1.1':
        summary.authorityInfoAccess = node.children.map((d) => {
          const method = readOid(child(d, 0, 'access method'));
          return { method: method === '1.3.6.1.5.5.7.48.1' ? 'OCSP' : method === '1.3.6.1.5.5.7.48.2' ? 'caIssuers' : method, ...generalName(child(d, 1, 'access location')) };
        });
        break;
      case '2.5.29.32': summary.certificatePolicies = node.children.map((p) => { const o = readOid(child(p, 0, 'policy')); return POLICIES[o] ? `${o} (${POLICIES[o]})` : o; }); break;
      case '1.3.6.1.4.1.11129.2.4.2': summary.signedCertificateTimestamps = true; break;
      default: if (!name) unknown.push(id);
    }
    if (critical) ((summary.critical ??= []) as string[]).push(name ?? id);
  }
  return { summary, unknown };
}

function publicKeyInfo(spki: Asn1): Record<string, unknown> {
  const kind = (() => { try { return keyKind(child(spki, 0, 'key algorithm')); } catch { return undefined; } })();
  const algorithmOid = readOid(child(child(spki, 0, 'key algorithm'), 0, 'key algorithm'));
  if (!kind) return { algorithm: algorithmOid };
  if (kind.type === 'RSA') {
    const rsa = parseDer(content(child(spki, 1, 'public key')).subarray(1));
    let n = content(child(rsa, 0, 'modulus'));
    while (n.length > 1 && n[0] === 0) n = n.subarray(1);
    const bits = n.length * 8 - Math.clz32(n[0]!) + 24;
    return { algorithm: 'RSA', bits, exponent: Number.parseInt(integerHex(child(rsa, 1, 'exponent')), 16) };
  }
  const bits: Record<string, number> = { 'P-256': 256, 'P-384': 384, 'P-521': 521, secp256k1: 256, Ed25519: 256, X25519: 256, Ed448: 456, X448: 448 };
  return { algorithm: kind.type === 'EC' ? 'EC' : kind.curve, curve: kind.curve, bits: bits[kind.curve!] };
}

/** ECDSA signatures are DER SEQUENCE { r, s } in X.509 and r || s in Web Crypto. */
function derToRaw(signature: Uint8Array, size: number): Uint8Array<ArrayBuffer> {
  const node = parseDer(signature);
  const part = (i: number) => {
    let bytes = content(child(node, i, 'ECDSA signature'));
    while (bytes.length > size && bytes[0] === 0) bytes = bytes.subarray(1);
    const out = new Uint8Array(size);
    out.set(bytes, size - bytes.length);
    return out;
  };
  return Uint8Array.from([...part(0), ...part(1)]);
}

function rawToDer(signature: Uint8Array): Uint8Array {
  const half = signature.length / 2;
  return seq(uint(signature.subarray(0, half)), uint(signature.subarray(half)));
}

const CURVE_SIZE: Record<string, number> = { 'P-256': 32, 'P-384': 48, 'P-521': 66 };

/** True or false when the signature could be checked, null when this runtime cannot check it. */
async function verifySignature(algorithm: Asn1, signed: Uint8Array, signature: Uint8Array, spki: Uint8Array): Promise<boolean | null> {
  const info = SIGNATURES[readOid(child(algorithm, 0, 'signature algorithm'))];
  if (!info?.kind) return null;
  let kind: KeyKind;
  try { kind = keyKind(child(parseDer(spki), 0, 'key algorithm')); } catch { return null; }
  try {
    const parsed = { kind, isPrivate: false, der: Uint8Array.from(spki), format: 'spki' as const, source: '' };
    if (info.kind === 'RSA' && kind.type === 'RSA') {
      const key = await importParsed(parsed, { name: 'RSASSA-PKCS1-v1_5', hash: info.hash } as RsaHashedImportParams);
      return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, Uint8Array.from(signature), Uint8Array.from(signed));
    }
    if (info.kind === 'EC' && kind.type === 'EC' && CURVE_SIZE[kind.curve!]) {
      const key = await importParsed(parsed);
      // An ECDSA signature that is not a well-formed DER pair of integers cannot verify: it is invalid, not unchecked.
      let rawSignature: Uint8Array;
      try { rawSignature = derToRaw(signature, CURVE_SIZE[kind.curve!]!); } catch { return false; }
      return await crypto.subtle.verify({ name: 'ECDSA', hash: info.hash! }, key, Uint8Array.from(rawSignature), Uint8Array.from(signed));
    }
    if (info.kind === 'Ed25519' && kind.curve === 'Ed25519') {
      const key = await importParsed(parsed);
      return await crypto.subtle.verify('Ed25519', key, Uint8Array.from(signature), Uint8Array.from(signed));
    }
  } catch {
    return null;
  }
  return false;
}

const DAY = 86_400_000;

/** `label` names the field as the page shows it, for the error message. */
function parseAt(at: string, label = 'at'): Date {
  if (!at) return new Date();
  if (!/^\d+$/.test(at)) assertRealDate(at, label);
  const date =/^\d+$/.test(at) ? new Date(Number(at) * 1000) : new Date(at);
  if (Number.isNaN(date.getTime())) throw new ToolError(`${label} "${at}" is not a date; use ISO 8601 such as 2025-06-01T00:00:00Z, or Unix seconds`);
  return date;
}

/** Whether a certificate names itself as issuer and, if so, whether its own key verifies its signature. */
async function selfSignature(cert: ReturnType<typeof readCertificate>, selfIssued: boolean): Promise<{ selfSigned: boolean; selfIssued?: true; selfSignatureValid?: boolean | null }> {
  if (!selfIssued) return { selfSigned: false };
  const valid = await verifySignature(cert.signatureAlgorithm, raw(cert.tbs), cert.signature, cert.spki);
  return { selfSigned: valid === true, selfIssued: true, selfSignatureValid: valid };
}

async function describeCertificate(der: Uint8Array<ArrayBuffer>, at: Date) {
  const cert = readCertificate(der);
  const versionNode = cert.tbs.children[0]?.tag === 0xa0 ? child(cert.tbs.children[0], 0, 'version') : undefined;
  const { summary: extensions, unknown } = readExtensions(cert.extensions);
  const sigOid = readOid(child(cert.signatureAlgorithm, 0, 'signature algorithm'));
  const selfIssued = namesSelfIssued(cert);
  const daysLeft = Math.floor((cert.notAfter.getTime() - at.getTime()) / DAY);
  const status = at < cert.notBefore ? 'not yet valid' : at > cert.notAfter ? 'expired' : 'valid';
  return {
    cert,
    info: {
      type: 'certificate',
      version: versionNode ? Number.parseInt(integerHex(versionNode), 16) + 1 : 1,
      serial: colonHex(Uint8Array.from(integerHex(cert.serial).match(/../g) ?? [], (h) => Number.parseInt(h, 16))),
      subject: formatName(cert.subject),
      issuer: formatName(cert.issuer),
      notBefore: cert.notBefore.toISOString(),
      notAfter: cert.notAfter.toISOString(),
      status,
      daysLeft,
      signatureAlgorithm: SIGNATURES[sigOid]?.name ?? sigOid,
      publicKey: publicKeyInfo(cert.spkiNode),
      ...await selfSignature(cert, selfIssued),
      fingerprintSha256: colonHex(new Uint8Array(await crypto.subtle.digest('SHA-256', der))),
      fingerprintSha1: colonHex(new Uint8Array(await crypto.subtle.digest('SHA-1', der))),
      ...extensions,
      ...(unknown.length ? { otherExtensions: unknown } : {}),
    } as Record<string, unknown>,
  };
}

async function describeRequest(der: Uint8Array<ArrayBuffer>) {
  const node = parseDer(der);
  const info = child(node, 0, 'certification request info');
  const algorithm = child(node, 1, 'signature algorithm');
  const signature = content(child(node, 2, 'signature')).subarray(1);
  const spki = child(info, 2, 'subject public key info');
  const extensions: Extensions = new Map();
  const attributes: string[] = [];
  const attrs = info.children.find((c) => c.tag === 0xa0);
  for (const attr of attrs?.children ?? []) {
    const id = readOid(child(attr, 0, 'attribute type'));
    if (id === '1.2.840.113549.1.9.14') {
      for (const ext of child(child(attr, 1, 'attribute values'), 0, 'extensions').children) {
        const critical = ext.children.length === 3 && content(ext.children[1]!)[0] !== 0;
        extensions.set(readOid(child(ext, 0, 'extension id')), { critical, value: octets(ext.children[ext.children.length - 1]!) });
      }
    } else attributes.push(id === '1.2.840.113549.1.9.7' ? 'challengePassword' : id);
  }
  const { summary, unknown } = readExtensions(extensions);
  const sigOid = readOid(child(algorithm, 0, 'signature algorithm'));
  return {
    type: 'certificate request',
    subject: formatName(readName(child(info, 1, 'subject'))),
    signatureAlgorithm: SIGNATURES[sigOid]?.name ?? sigOid,
    signatureValid: await verifySignature(algorithm, raw(info), signature, raw(spki)),
    publicKey: publicKeyInfo(spki),
    ...summary,
    ...(attributes.length ? { attributes } : {}),
    ...(unknown.length ? { otherExtensions: unknown } : {}),
  } as Record<string, unknown>;
}

function textOf(info: Record<string, unknown>): string {
  const lines: string[] = [];
  const show = (label: string, value: unknown) => { if (value !== undefined && value !== null && !(Array.isArray(value) && value.length === 0)) lines.push(`${label}: ${value}`); };
  show('Type', info.type);
  show('Subject', info.subject);
  show('Issuer', info.issuer);
  const san = info.subjectAltName as { type: string; value: string }[] | undefined;
  show('Alternative names', san?.map((n) => `${n.type}:${n.value}`).join(', '));
  if (info.notBefore) show('Valid', `${info.notBefore} to ${info.notAfter} (${info.status}, ${info.daysLeft} days left)`);
  const key = info.publicKey as Record<string, unknown>;
  show('Public key', key.algorithm === 'RSA' ? `RSA ${key.bits} bits` : key.algorithm === 'EC' ? `EC ${key.curve}` : key.algorithm);
  show('Signature', info.signatureAlgorithm);
  if ('signatureValid' in info) show('Signature valid', info.signatureValid === null ? 'not checked' : info.signatureValid ? 'yes' : 'NO');
  show('Serial', info.serial);
  if (info.type === 'certificate') {
    // Issuer and subject the same, but the certificate's own key does not verify it: forged or damaged.
    show('Self-signed', info.selfSigned ? 'yes' : info.selfIssued && info.selfSignatureValid === false ? 'NO: issuer and subject are the same, but the signature does not verify with the certificate\'s own key'
      : info.selfIssued && info.selfSignatureValid === null ? 'issuer and subject are the same; signature not checked' : 'no');
  }
  const bc = info.basicConstraints as { ca: boolean; pathLength?: number } | undefined;
  if (bc) show('CA', bc.ca ? `yes${bc.pathLength !== undefined ? `, path length ${bc.pathLength}` : ''}` : 'no');
  show('Key usage', (info.keyUsage as string[] | undefined)?.join(', '));
  show('Extended key usage', (info.extKeyUsage as string[] | undefined)?.join(', '));
  show('OCSP', (info.authorityInfoAccess as { method: string; value: string }[] | undefined)?.filter((a) => a.method === 'OCSP').map((a) => a.value).join(', '));
  show('CA issuers', (info.authorityInfoAccess as { method: string; value: string }[] | undefined)?.filter((a) => a.method === 'caIssuers').map((a) => a.value).join(', '));
  show('CRL', (info.crlDistributionPoints as string[] | undefined)?.join(', '));
  show('Policies', (info.certificatePolicies as string[] | undefined)?.join(', '));
  show('SHA-256 fingerprint', info.fingerprintSha256);
  show('SHA-1 fingerprint', info.fingerprintSha1);
  return lines.join('\n');
}

export const x509Decode: Engine = {
  id: 'x509-decode',
  params: {
    input: { type: 'text', description: 'One or more PEM certificates (a chain, leaf first) or a certificate request (CSR); Base64 DER also works.', required: true },
    at: { type: 'string', description: 'When to check validity against, as ISO 8601 or Unix seconds. Empty means now.', default: '' },
  },
  async run({ input, at }) {
    const when = parseAt(String(at).trim());
    const blocks = parsePem(input).filter((b) => /CERTIFICATE|^$/.test(b.label));
    if (blocks.length === 0) throw new ToolError('No certificate found; paste a PEM block starting with -----BEGIN CERTIFICATE----- or -----BEGIN CERTIFICATE REQUEST-----');
    const items: Record<string, unknown>[] = [];
    const certs: ReturnType<typeof readCertificate>[] = [];
    try {
      for (const block of blocks) {
        const first = block.label === '' ? parseDer(block.der).children[0] : undefined;
        const csr = /REQUEST/.test(block.label) || (first?.children.length === 4 && first.children[0]?.tag === 0x02 && first.children[3]?.tag === 0xa0);
        if (csr) items.push(await describeRequest(block.der));
        else {
          const { cert, info } = await describeCertificate(block.der, when);
          items.push(info);
          certs.push(cert);
        }
      }
    } catch (error) {
      if (error instanceof Asn1Error) throw new ToolError(`The certificate is not valid DER: ${error.message}`);
      throw error;
    }
    // A chain: does each certificate's issuer match the next one's subject, and does its key verify the signature?
    for (let i = 0; i + 1 < certs.length; i++) {
      const [lower, upper] = [certs[i]!, certs[i + 1]!];
      const nameMatch = sameBytes(raw(lower.issuerNode), raw(upper.subjectNode));
      const verified = nameMatch ? await verifySignature(lower.signatureAlgorithm, raw(lower.tbs), lower.signature, upper.spki) : false;
      (items[i] as Record<string, unknown>).issuedByNext = verified === null ? 'issuer name matches; signature not checked' : verified;
    }
    const text = items.map((info) => {
      const chain = info.issuedByNext;
      return textOf(info) + (chain !== undefined ? `\nSigned by the next certificate: ${chain === true ? 'yes' : chain === false ? 'NO' : chain}` : '');
    }).map((t, i) => (items.length > 1 ? `[${i + 1}]\n${t}` : t)).join('\n\n');
    return { text, data: items.length === 1 ? items[0] : { certificates: items } };
  },
};

// ---------------------------------------------------------------------------
// Making requests and certificates

const KEY_TYPES = ['ecdsa-p256', 'ecdsa-p384', 'rsa-2048', 'rsa-3072', 'rsa-4096', 'ed25519'] as const;

interface Signer { kind: KeyKind; privateKey: CryptoKey; spki: Uint8Array; algorithm: Uint8Array; generatedPem?: string }

async function signerFrom(keyType: string, pem: string): Promise<Signer> {
  let kind: KeyKind;
  let privateKey: CryptoKey;
  let publicKey: CryptoKey;
  let generatedPem: string | undefined;
  if (pem.trim()) {
    const blocks = parsePem(pem);
    if (blocks.length !== 1) throw new ToolError('privateKey must be exactly one PEM private key');
    const parsed = normaliseBlock(blocks[0]!);
    if (!parsed.isPrivate) throw new ToolError('privateKey holds a public key; a private key is needed to sign');
    kind = parsed.kind;
    if (kind.curve === 'X25519') throw new ToolError('X25519 keys cannot sign; use Ed25519, ECDSA or RSA');
    privateKey = await importParsed(parsed);
    // Web Crypto cannot derive the public key directly, but a private JWK carries it.
    const jwk = await crypto.subtle.exportKey('jwk', privateKey) as Record<string, unknown>;
    const { d: _d, p: _p, q: _q, dp: _dp, dq: _dq, qi: _qi, ...publicJwk } = jwk;
    publicKey = (await importJwk(publicJwk)).key;
  } else {
    const [family, size] = keyType.split('-') as [string, string];
    const params = family === 'rsa'
      ? { name: 'RSASSA-PKCS1-v1_5', modulusLength: Number(size), publicExponent: Uint8Array.of(1, 0, 1), hash: 'SHA-256' }
      : family === 'ecdsa' ? { name: 'ECDSA', namedCurve: size === 'p256' ? 'P-256' : 'P-384' } : { name: 'Ed25519' };
    kind = family === 'rsa' ? { type: 'RSA', name: 'RSA' } : family === 'ecdsa' ? { type: 'EC', curve: params.namedCurve as string, name: `EC ${params.namedCurve}` } : { type: 'OKP', curve: 'Ed25519', name: 'Ed25519' };
    try {
      const pair = await crypto.subtle.generateKey(params, true, ['sign', 'verify']) as CryptoKeyPair;
      privateKey = pair.privateKey;
      publicKey = pair.publicKey;
    } catch {
      throw new ToolError(`This runtime's Web Crypto cannot generate ${kind.name} keys; choose another keyType`);
    }
    generatedPem = wrapPem('PRIVATE KEY', new Uint8Array(await crypto.subtle.exportKey('pkcs8', privateKey)));
  }
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', publicKey));
  const algorithm = kind.type === 'RSA' ? seq(oid('1.2.840.113549.1.1.11'), NULL)
    : kind.type === 'EC' ? seq(oid(kind.curve === 'P-256' ? '1.2.840.10045.4.3.2' : kind.curve === 'P-384' ? '1.2.840.10045.4.3.3' : '1.2.840.10045.4.3.4'))
      : seq(oid('1.3.101.112'));
  return { kind, privateKey, spki, algorithm, generatedPem };
}

async function sign(signer: Signer, data: Uint8Array): Promise<Uint8Array> {
  const bytes = Uint8Array.from(data);
  const { kind, privateKey } = signer;
  if (kind.type === 'RSA') return new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, bytes));
  if (kind.type === 'EC') {
    const hash = kind.curve === 'P-256' ? 'SHA-256' : kind.curve === 'P-384' ? 'SHA-384' : 'SHA-512';
    return rawToDer(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash }, privateKey, bytes)));
  }
  // Our own RFC 8032 signer, not Web Crypto's: Safari's Ed25519 signatures are randomised.
  const { d } = await crypto.subtle.exportKey('jwk', privateKey);
  return ed25519Sign(fromBase64Url(d!)!, bytes);
}

// Name attributes in the conventional order, most general first.
const NAME_FIELDS: [string, string, number][] = [
  ['country', '2.5.4.6', 0x13], ['state', '2.5.4.8', 0x0c], ['locality', '2.5.4.7', 0x0c], ['organization', '2.5.4.10', 0x0c],
  ['organizationalUnit', '2.5.4.11', 0x0c], ['commonName', '2.5.4.3', 0x0c], ['email', '1.2.840.113549.1.9.1', 0x16],
];

function buildName(fields: Record<string, string>): Uint8Array {
  const rdns: Uint8Array[] = [];
  for (const [key, id, tag] of NAME_FIELDS) {
    let value = (fields[key] ?? '').trim();
    if (!value) continue;
    if (key === 'country') value = value.toUpperCase();
    if (key === 'country' && !/^[A-Z]{2}$/.test(value)) throw new ToolError('country must be a two-letter ISO 3166 code, such as GB');
    if (key === 'email' && !/^[\x21-\x7e]+@[\x21-\x7e]+$/.test(value)) throw new ToolError('email must be a plain ASCII address');
    if (value.length > 64 && key !== 'email') throw new ToolError(`${key} may be at most 64 characters`);
    rdns.push(tlv(0x31, seq(oid(id), tlv(tag, new TextEncoder().encode(value)))));
  }
  if (!rdns.length) throw new ToolError('Give at least a commonName');
  return seq(...rdns);
}

function ipBytes(text: string): Uint8Array | undefined {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(text)) {
    const parts = text.split('.').map(Number);
    return parts.every((p) => p <= 255) ? Uint8Array.from(parts) : undefined;
  }
  if (!text.includes(':')) return undefined;
  try {
    const host = new URL(`http://[${text}]/`).hostname.slice(1, -1);
    const [head, tail] = host.includes('::') ? host.split('::') as [string, string] : [host, undefined];
    const left = head ? head.split(':') : [];
    const right = tail ? tail.split(':') : [];
    const groups = [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
    return Uint8Array.from(groups.flatMap((g) => { const n = Number.parseInt(g, 16); return [n >> 8, n & 0xff]; }));
  } catch {
    return undefined;
  }
}

const HOST_LIKE = /^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i;

/** A host name with non-ASCII labels in the xn-- form certificates use, or undefined when it is not a host name. */
function asciiHost(name: string): string | undefined {
  if (!/[^\x00-\x7f]/.test(name) || /[\s@/:]/.test(name)) return undefined;
  const wildcard = name.startsWith('*.') ? '*.' : '';
  try {
    const ascii = wildcard + domainToAscii(name.slice(wildcard.length));
    return HOST_LIKE.test(ascii) ? ascii : undefined;
  } catch {
    return undefined;
  }
}

/** The common name as written into the certificate: a Unicode host name in its xn-- form, as the CA/Browser Forum requires. */
function subjectCommonName(commonName: string): string {
  return asciiHost(commonName.trim()) ?? commonName.trim();
}

function parseSans(text: string, commonName: string): { names: Uint8Array[]; list: string[] } {
  const entries = text.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
  const hostLike = HOST_LIKE;
  if (commonName && (hostLike.test(commonName) || ipBytes(commonName)) && !entries.some((e) => (asciiHost(e) ?? e).toLowerCase() === commonName.toLowerCase())) entries.unshift(commonName);
  const names: Uint8Array[] = [];
  const list: string[] = [];
  for (const entry of entries) {
    const address = ipBytes(entry);
    if (address) { names.push(tlv(0x87, address)); list.push(`IP:${entry}`); continue; }
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(entry)) { names.push(tlv(0x86, new TextEncoder().encode(entry))); list.push(`URI:${entry}`); continue; }
    if (entry.includes('@')) { names.push(tlv(0x81, new TextEncoder().encode(entry))); list.push(`email:${entry}`); continue; }
    const ascii = (asciiHost(entry) ?? entry).toLowerCase();
    if (!hostLike.test(ascii)) throw new ToolError(`"${entry}" is not a DNS name, IP address, email address or URI`);
    names.push(tlv(0x82, new TextEncoder().encode(ascii)));
    list.push(`DNS:${ascii}`);
  }
  return { names, list };
}

const extension = (id: string, critical: boolean, value: Uint8Array) => seq(oid(id), ...(critical ? [bool(true)] : []), octetString(value));

/** keyUsage as a DER BIT STRING with the unused bits counted. */
function keyUsage(bits: number[]): Uint8Array {
  let value = 0;
  for (const bit of bits) value |= 0x8000 >> bit;
  const bytes = value & 0xff ? Uint8Array.of(value >> 8, value & 0xff) : Uint8Array.of(value >> 8);
  const last = bytes[bytes.length - 1]!;
  let unused = 0;
  while (unused < 8 && !(last & (1 << unused))) unused++;
  return bitString(bytes, unused);
}

const subjectParams = {
  commonName: { type: 'string', description: 'The common name (CN), usually the main host name, such as www.example.com. It is also added to the alternative names when it looks like a host name or IP address. A host name with non-ASCII letters (bücher.de) is written in its xn-- form, as certificates require.', required: true },
  altNames: { type: 'string', description: 'Subject alternative names, separated by commas or spaces: host names (wildcards like *.example.com allowed; non-ASCII ones are written in their xn-- form), IP addresses, email addresses and URIs.', default: '' },
  organization: { type: 'string', description: 'Organisation (O).', default: '' },
  organizationalUnit: { type: 'string', description: 'Organisational unit (OU).', default: '' },
  locality: { type: 'string', description: 'City or locality (L).', default: '' },
  state: { type: 'string', description: 'State or province (ST), written out in full.', default: '' },
  country: { type: 'string', description: 'Country (C), a two-letter code such as GB or US (small letters are made capitals).', default: '' },
  email: { type: 'string', description: 'Email address in the subject (emailAddress). Most CAs ignore it.', default: '' },
  keyType: { type: 'enum', values: KEY_TYPES, description: 'Key to generate: ECDSA P-256 (small and fast, accepted everywhere), P-384, RSA 2048/3072/4096, or Ed25519 (not accepted by browsers for HTTPS). Ignored when privateKey is given.', default: 'ecdsa-p256' },
  privateKey: { type: 'text', description: 'An existing private key in PEM (PKCS #8, PKCS #1 or SEC 1) to use instead of generating one. It is used where the tool runs and is not stored or sent anywhere.', default: '', secret: true },
} as const;

function subjectFields(args: Record<string, string>) {
  return { commonName: subjectCommonName(args.commonName!), organization: args.organization!, organizationalUnit: args.organizationalUnit!, locality: args.locality!, state: args.state!, country: args.country!, email: args.email! };
}

/**
 * The text, files and note for a CSR or certificate and, when one was made here, its new private key: each as
 * its own file, and in the text with a line saying the key must be saved now.
 */
function withKey(pem: string, fileName: string, generatedKey: string | undefined, commonName: string) {
  const pemFile = { name: fileName, type: 'application/x-pem-file', bytes: new TextEncoder().encode(`${pem}\n`) };
  const cn = subjectCommonName(commonName);
  const converted = cn !== commonName.trim() ? `The common name is written as ${cn}, the xn-- form certificates use. ` : '';
  if (!generatedKey) return { text: pem, files: [pemFile], ...(converted ? { note: converted.trim() } : {}) };
  return {
    text: `${pem}\n\nNew private key: save it now (as private.key); it is not kept anywhere and cannot be shown again.\n${generatedKey}`,
    files: [pemFile, { name: 'private.key', type: 'application/x-pem-file', bytes: new TextEncoder().encode(`${generatedKey}\n`) }],
    note: `${converted}A new private key was made: it follows the ${fileName.endsWith('.csr') ? 'request' : 'certificate'} and is in its own file. Save it now; it cannot be shown again.`,
  };
}

export const csrGenerate: Engine = {
  id: 'csr-generate',
  outputsFiles: true,
  params: { ...subjectParams },
  async run(args) {
    const name = buildName(subjectFields(args));
    const sans = parseSans(args.altNames, subjectCommonName(String(args.commonName)));
    const signer = await signerFrom(args.keyType, args.privateKey);
    const attributes = sans.names.length
      ? setOf([seq(oid('1.2.840.113549.1.9.14'), tlv(0x31, seq(extension('2.5.29.17', false, seq(...sans.names)))))], 0xa0)
      : tlv(0xa0);
    const info = seq(smallInt(0), name, signer.spki, attributes);
    const signature = await sign(signer, info);
    const der = seq(info, signer.algorithm, bitString(signature));
    const csr = wrapPem('CERTIFICATE REQUEST', der);
    return {
      ...withKey(csr, 'request.csr', signer.generatedPem, args.commonName),
      data: { csr, privateKey: signer.generatedPem ?? null, keyType: signer.kind.name, subject: formatName(readName(parseDer(name))), altNames: sans.list },
    };
  },
};

export const selfSignedCert: Engine = {
  id: 'self-signed-cert',
  outputsFiles: true,
  params: {
    ...subjectParams,
    days: { type: 'number', description: 'How many days the certificate is valid (1-3650). Apple platforms reject server certificates valid for more than 825 days.', default: 365 },
    notBefore: { type: 'string', description: 'Start of validity, as ISO 8601 or Unix seconds. Empty means now.', default: '' },
    serial: { type: 'string', description: 'Serial number in hex. Empty means 16 random bytes.', default: '' },
    ca: { type: 'boolean', description: 'Make a certificate authority (CA:TRUE, keyCertSign) that can sign other certificates, instead of a server certificate.', default: false },
  },
  async run(args) {
    const { days, ca } = args;
    if (!Number.isInteger(days) || days < 1 || days > 3650) throw new ToolError('days must be a whole number from 1 to 3650');
    const start = parseAt(String(args.notBefore).trim(), 'Not before');
    start.setUTCMilliseconds(0);
    const end = new Date(start.getTime() + days * DAY);
    if (start.getUTCFullYear() < 0 || end.getUTCFullYear() > 9999) throw new ToolError(`The validity would run ${start.getUTCFullYear() < 0 ? 'from before the year 0' : 'past the end of the year 9999'}, which a certificate cannot hold (RFC 5280 GeneralizedTime has a four-digit year); choose an earlier notBefore or fewer days`);
    let serialHex = String(args.serial).trim().replace(/^0x/i, '').replace(/[:\s]/g, '');
    if (serialHex) {
      if (!/^[0-9a-fA-F]{1,40}$/.test(serialHex)) throw new ToolError('serial must be 1 to 40 hex digits');
      if (/^0+$/.test(serialHex)) throw new ToolError('serial must not be zero');
    } else {
      const random = crypto.getRandomValues(new Uint8Array(16));
      random[0] = (random[0]! & 0x7f) | 0x01;
      serialHex = toHex(random);
    }
    const serialBytes = Uint8Array.from(serialHex.padStart(serialHex.length + (serialHex.length % 2), '0').match(/../g)!, (h) => Number.parseInt(h, 16));
    const name = buildName(subjectFields(args));
    const sans = parseSans(args.altNames, subjectCommonName(String(args.commonName)));
    const signer = await signerFrom(args.keyType, args.privateKey);
    const keyId = new Uint8Array(await crypto.subtle.digest('SHA-1', Uint8Array.from(content(child(parseDer(signer.spki), 1, 'public key')).subarray(1))));
    const usage = ca ? [0, 5, 6] : signer.kind.type === 'RSA' ? [0, 2] : [0];
    const extensions = [
      extension('2.5.29.19', true, ca ? seq(bool(true)) : seq()),
      extension('2.5.29.15', true, keyUsage(usage)),
      ...(ca ? [] : [extension('2.5.29.37', false, seq(oid('1.3.6.1.5.5.7.3.1'), oid('1.3.6.1.5.5.7.3.2')))]),
      ...(sans.names.length ? [extension('2.5.29.17', false, seq(...sans.names))] : []),
      extension('2.5.29.14', false, octetString(keyId)),
      extension('2.5.29.35', false, seq(tlv(0x80, keyId))),
    ];
    const tbs = seq(explicit(0, smallInt(2)), uint(serialBytes), signer.algorithm, name, seq(time(start), time(end)), name, signer.spki, explicit(3, seq(...extensions)));
    const signature = await sign(signer, tbs);
    const der = concat(seq(tbs, signer.algorithm, bitString(signature)));
    const certificate = wrapPem('CERTIFICATE', der);
    return {
      ...withKey(certificate, 'certificate.crt', signer.generatedPem, args.commonName),
      data: {
        certificate, privateKey: signer.generatedPem ?? null, keyType: signer.kind.name, subject: formatName(readName(parseDer(name))), altNames: sans.list,
        notBefore: start.toISOString(), notAfter: end.toISOString(), serial: colonHex(serialBytes),
        fingerprintSha256: colonHex(new Uint8Array(await crypto.subtle.digest('SHA-256', Uint8Array.from(der)))),
      },
    };
  },
};
