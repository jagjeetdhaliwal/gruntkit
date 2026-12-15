// CMS (PKCS #7) SignedData for PDF signatures, with Web Crypto doing the arithmetic:
// building a detached signature, and reading and checking one. Works the same in Node
// and browsers. No network: no timestamps, certificate chains or revocation are fetched.
import {
  Asn1Error, NULL, bitString, bool, child, concat, content, explicit, integerHex, octetString, octets, oid, parseDer,
  raw, readCertificate, readOid, readTime, sameBytes, seq, setOf, simpleName, smallInt, time, tlv, uint, type Asn1, type Certificate,
} from './der.ts';

export const OID = {
  data: '1.2.840.113549.1.7.1',
  signedData: '1.2.840.113549.1.7.2',
  tstInfo: '1.2.840.113549.1.9.16.1.4',
  contentType: '1.2.840.113549.1.9.3',
  messageDigest: '1.2.840.113549.1.9.4',
  signingTime: '1.2.840.113549.1.9.5',
  signingCertificateV2: '1.2.840.113549.1.9.16.2.47',
  timestampToken: '1.2.840.113549.1.9.16.2.14',
  rsaEncryption: '1.2.840.113549.1.1.1',
  rsaPss: '1.2.840.113549.1.1.10',
  sha256WithRsa: '1.2.840.113549.1.1.11',
  ecPublicKey: '1.2.840.10045.2.1',
  ed25519: '1.3.101.112',
  sha256: '2.16.840.1.101.3.4.2.1',
  basicConstraints: '2.5.29.19',
  keyUsage: '2.5.29.15',
  subjectKeyIdentifier: '2.5.29.14',
} as const;

const DIGESTS: Record<string, string> = {
  '1.3.14.3.2.26': 'SHA-1',
  '2.16.840.1.101.3.4.2.1': 'SHA-256',
  '2.16.840.1.101.3.4.2.2': 'SHA-384',
  '2.16.840.1.101.3.4.2.3': 'SHA-512',
};
const DIGEST_OIDS: Record<string, string> = Object.fromEntries(Object.entries(DIGESTS).map(([k, v]) => [v, k]));

/** RSA with a fixed hash, and ECDSA with a fixed hash. */
const SIGNATURE_HASH: Record<string, { kind: 'rsa' | 'ecdsa'; hash: string }> = {
  '1.2.840.113549.1.1.5': { kind: 'rsa', hash: 'SHA-1' },
  '1.2.840.113549.1.1.11': { kind: 'rsa', hash: 'SHA-256' },
  '1.2.840.113549.1.1.12': { kind: 'rsa', hash: 'SHA-384' },
  '1.2.840.113549.1.1.13': { kind: 'rsa', hash: 'SHA-512' },
  '1.2.840.10045.4.1': { kind: 'ecdsa', hash: 'SHA-1' },
  '1.2.840.10045.4.3.2': { kind: 'ecdsa', hash: 'SHA-256' },
  '1.2.840.10045.4.3.3': { kind: 'ecdsa', hash: 'SHA-384' },
  '1.2.840.10045.4.3.4': { kind: 'ecdsa', hash: 'SHA-512' },
};

const CURVES: Record<string, { name: string; size: number; hash: string }> = {
  '1.2.840.10045.3.1.7': { name: 'P-256', size: 32, hash: 'SHA-256' },
  '1.3.132.0.34': { name: 'P-384', size: 48, hash: 'SHA-384' },
  '1.3.132.0.35': { name: 'P-521', size: 66, hash: 'SHA-512' },
};

const subtle = (): SubtleCrypto => {
  const value = globalThis.crypto?.subtle;
  if (!value) throw new Error('Web Crypto (crypto.subtle) is not available here');
  return value;
};

const buf = (bytes: Uint8Array): ArrayBuffer => bytes.slice().buffer as ArrayBuffer;

export async function digest(hash: string, ...parts: Uint8Array[]): Promise<Uint8Array> {
  return new Uint8Array(await subtle().digest(hash, buf(concat(...parts))));
}

export const digestName = (oidValue: string): string | undefined => DIGESTS[oidValue];

export const keyLabel = (spki: Uint8Array): string => {
  try {
    const node = parseDer(spki);
    const algorithm = child(node, 0, 'key algorithm');
    const kind = readOid(child(algorithm, 0, 'key algorithm id'));
    if (kind === OID.rsaEncryption || kind === OID.rsaPss) {
      const key = parseDer(content(child(node, 1, 'key')).subarray(1));
      const modulus = content(child(key, 0, 'modulus'));
      let bits = modulus.length * 8;
      for (let i = 0; i < modulus.length && modulus[i] === 0; i++) bits -= 8;
      return `RSA ${Math.round(bits / 8) * 8}`;
    }
    if (kind === OID.ecPublicKey) return `ECDSA ${CURVES[readOid(child(algorithm, 1, 'curve'))]?.name ?? 'unknown curve'}`;
    if (kind === OID.ed25519) return 'Ed25519';
    return kind;
  } catch {
    return 'unknown';
  }
};

// ---------------------------------------------------------------------------
// Verifying

/** ECDSA in DER (SEQUENCE of r and s) to the fixed-width r || s that Web Crypto takes. */
function ecdsaRaw(der: Uint8Array, size: number): Uint8Array {
  const node = parseDer(der);
  const fit = (n: Asn1): Uint8Array => {
    let bytes = content(n);
    while (bytes.length > size && bytes[0] === 0) bytes = bytes.subarray(1);
    if (bytes.length > size) throw new Asn1Error('ECDSA value is too long for its curve');
    const out = new Uint8Array(size);
    out.set(bytes, size - bytes.length);
    return out;
  };
  return concat(fit(child(node, 0, 'r')), fit(child(node, 1, 's')));
}

function ecdsaDer(rawSig: Uint8Array): Uint8Array {
  const half = rawSig.length / 2;
  return seq(uint(rawSig.subarray(0, half)), uint(rawSig.subarray(half)));
}

export class UnsupportedAlgorithm extends Error {}

/**
 * Check `signature` over `data` with the public key in `spki`. `algorithm` is the AlgorithmIdentifier the
 * signer stated; `digestHash` is the hash to use when the algorithm does not fix one (plain rsaEncryption).
 */
export async function verifyWith(spki: Uint8Array, algorithm: Asn1, digestHash: string | undefined, data: Uint8Array, signature: Uint8Array): Promise<boolean> {
  const algOid = readOid(child(algorithm, 0, 'signature algorithm'));
  const keyAlgorithm = child(parseDer(spki), 0, 'key algorithm');
  const keyOid = readOid(child(keyAlgorithm, 0, 'key algorithm id'));
  const fixed = SIGNATURE_HASH[algOid];
  if (algOid === OID.ed25519) {
    // Only an engine with no Ed25519 at all says NotSupportedError; a key it will not take is a different failure.
    const key = await subtle().importKey('spki', buf(spki), { name: 'Ed25519' }, false, ['verify']).catch((error: unknown) => {
      throw (error as { name?: unknown } | undefined)?.name === 'NotSupportedError' ? new UnsupportedAlgorithm('Ed25519 is not supported by this environment\'s Web Crypto') : error;
    });
    return subtle().verify({ name: 'Ed25519' }, key, buf(signature), buf(data));
  }
  if (algOid === OID.rsaPss) {
    const params = algorithm.children[1];
    let hash = 'SHA-1';
    let saltLength = 20;
    for (const part of params?.children ?? []) {
      if (part.tag === 0xa0) hash = DIGESTS[readOid(child(child(part, 0, 'PSS hash'), 0, 'PSS hash id'))] ?? 'unsupported';
      if (part.tag === 0xa2) saltLength = Number.parseInt(integerHex(child(part, 0, 'PSS salt length')), 16);
    }
    if (hash === 'unsupported') throw new UnsupportedAlgorithm('RSASSA-PSS with an unsupported hash');
    const key = await subtle().importKey('spki', buf(rsaSpki(spki, keyOid)), { name: 'RSA-PSS', hash }, false, ['verify']);
    return subtle().verify({ name: 'RSA-PSS', saltLength }, key, buf(signature), buf(data));
  }
  const kind = fixed?.kind ?? (algOid === OID.rsaEncryption ? 'rsa' : algOid === OID.ecPublicKey ? 'ecdsa' : undefined);
  const hash = fixed?.hash ?? digestHash;
  if (!kind || !hash) throw new UnsupportedAlgorithm(`unsupported signature algorithm ${algOid}`);
  if (kind === 'rsa') {
    if (keyOid !== OID.rsaEncryption) throw new UnsupportedAlgorithm('an RSA signature with a key that is not RSA');
    const key = await subtle().importKey('spki', buf(spki), { name: 'RSASSA-PKCS1-v1_5', hash }, false, ['verify']);
    return subtle().verify('RSASSA-PKCS1-v1_5', key, buf(signature), buf(data));
  }
  if (keyOid !== OID.ecPublicKey) throw new UnsupportedAlgorithm('an ECDSA signature with a key that is not EC');
  const curve = CURVES[readOid(child(keyAlgorithm, 1, 'curve'))];
  if (!curve) throw new UnsupportedAlgorithm('an elliptic curve other than P-256, P-384 or P-521');
  const key = await subtle().importKey('spki', buf(spki), { name: 'ECDSA', namedCurve: curve.name }, false, ['verify']);
  let rawSig: Uint8Array;
  try { rawSig = ecdsaRaw(signature, curve.size); } catch { return false; }
  return subtle().verify({ name: 'ECDSA', hash }, key, buf(rawSig), buf(data));
}

/** Web Crypto imports RSA-PSS keys from an rsaEncryption SPKI; rewrite an id-RSASSA-PSS one. */
function rsaSpki(spki: Uint8Array, keyOid: string): Uint8Array {
  if (keyOid === OID.rsaEncryption) return spki;
  const node = parseDer(spki);
  return seq(seq(oid(OID.rsaEncryption), NULL), raw(child(node, 1, 'key')));
}

/** The certificate's own signature checks out with its own key (it signed itself). */
export async function signedBySelf(cert: Certificate): Promise<boolean> {
  try {
    return await verifyWith(cert.spki, cert.signatureAlgorithm, undefined, raw(cert.tbs), cert.signature);
  } catch {
    return false;
  }
}

export interface SignerInfoRead {
  digestOid: string;
  digestHash?: string;
  signedAttrs?: Asn1;
  attributes: Map<string, Asn1[]>;
  unsignedAttributes: Map<string, Asn1[]>;
  signatureAlgorithm: Asn1;
  signature: Uint8Array;
  signer?: Certificate;
}

export interface SignedDataRead {
  certificates: Certificate[];
  eContentType: string;
  eContent?: Uint8Array;
  signer: SignerInfoRead;
  signerCount: number;
}

function attributeMap(node: Asn1 | undefined): Map<string, Asn1[]> {
  const map = new Map<string, Asn1[]>();
  for (const attribute of node?.children ?? []) {
    map.set(readOid(child(attribute, 0, 'attribute type')), child(attribute, 1, 'attribute values').children);
  }
  return map;
}

/** Read a CMS ContentInfo holding SignedData; the first signer is the one reported. */
export function readSignedData(bytes: Uint8Array): SignedDataRead {
  const info = parseDer(bytes);
  if (readOid(child(info, 0, 'content type')) !== OID.signedData) throw new Asn1Error('the signature is not CMS SignedData');
  const signed = child(child(info, 1, 'SignedData wrapper'), 0, 'SignedData');
  let i = 2;
  const encap = child(signed, i++, 'encapsulated content');
  const eContentType = readOid(child(encap, 0, 'content type'));
  const eContentNode = encap.children[1];
  const certificates: Certificate[] = [];
  let next = signed.children[i];
  if (next?.tag === 0xa0) {
    for (const certNode of next.children) {
      if (certNode.tag !== 0x30) continue;
      try { certificates.push(readCertificate(raw(certNode).slice())); } catch { /* skip certificates this reader cannot parse */ }
    }
    next = signed.children[++i];
  }
  if (next?.tag === 0xa1) next = signed.children[++i];
  if (!next || next.tag !== 0x31) throw new Asn1Error('missing signer infos');
  const signerInfo = child(next, 0, 'signer info');
  let j = 1;
  const sid = child(signerInfo, j++, 'signer identifier');
  const digestAlgorithm = child(signerInfo, j++, 'digest algorithm');
  let signedAttrs: Asn1 | undefined;
  if (signerInfo.children[j]?.tag === 0xa0) signedAttrs = signerInfo.children[j++];
  const signatureAlgorithm = child(signerInfo, j++, 'signature algorithm');
  const signature = octets(child(signerInfo, j++, 'signature value'));
  const unsigned = signerInfo.children[j]?.tag === 0xa1 ? signerInfo.children[j] : undefined;
  const digestOid = readOid(child(digestAlgorithm, 0, 'digest algorithm id'));

  let signer: Certificate | undefined;
  if (sid.tag === 0x30) {
    const issuer = raw(child(sid, 0, 'issuer'));
    const serial = integerHex(child(sid, 1, 'serial'));
    signer = certificates.find((cert) => cert.serialHex === serial && sameBytes(raw(cert.issuerNode), issuer));
  } else if (sid.tag === 0x80) {
    const ski = content(sid);
    signer = certificates.find((cert) => {
      const ext = cert.extensions.get(OID.subjectKeyIdentifier);
      if (!ext) return false;
      try { return sameBytes(content(parseDer(ext.value)), ski); } catch { return false; }
    });
  }
  return {
    certificates, eContentType,
    eContent: eContentNode ? octets(child(eContentNode, 0, 'encapsulated content')) : undefined,
    signerCount: next.children.length,
    signer: {
      digestOid, digestHash: DIGESTS[digestOid], signedAttrs, attributes: attributeMap(signedAttrs), unsignedAttributes: attributeMap(unsigned),
      signatureAlgorithm, signature, signer,
    },
  };
}

/** The signed attributes as they are signed: the stored bytes, with the [0] tag turned back into SET. */
export function signedAttributesInput(attrs: Asn1): Uint8Array {
  const bytes = raw(attrs).slice();
  bytes[0] = 0x31;
  return bytes;
}

export interface TimestampRead {
  time: Date;
  imprintHash?: string;
  imprint: Uint8Array;
  authority?: Certificate;
}

/** The TSTInfo of an RFC 3161 timestamp token (a SignedData). Its own signature is not checked here. */
export function readTimestamp(token: Uint8Array): TimestampRead {
  const signed = readSignedData(token);
  if (signed.eContentType !== OID.tstInfo || !signed.eContent) throw new Asn1Error('not a timestamp token');
  const tst = parseDer(signed.eContent);
  const imprint = child(tst, 2, 'message imprint');
  const genTime = tst.children.find((node) => node.tag === 0x18);
  if (!genTime) throw new Asn1Error('timestamp has no time');
  return {
    time: readTime(genTime),
    imprintHash: DIGESTS[readOid(child(child(imprint, 0, 'imprint algorithm'), 0, 'imprint algorithm id'))],
    imprint: octets(child(imprint, 1, 'imprint')),
    authority: signed.signer.signer,
  };
}

// ---------------------------------------------------------------------------
// Signing

export interface SigningKey {
  key: CryptoKey;
  /** Web Crypto parameters for `sign`. */
  params: AlgorithmIdentifier | EcdsaParams;
  hash: string;
  /** The signature AlgorithmIdentifier to write. */
  algorithm: Uint8Array;
  ecdsa: boolean;
  label: string;
}

/** Import a PKCS #8 private key for signing: RSA (PKCS #1 v1.5 with SHA-256) or ECDSA on P-256, P-384 or P-521. */
export async function importSigningKey(pkcs8: Uint8Array, extractable = false): Promise<SigningKey> {
  const info = parseDer(pkcs8);
  const algorithm = child(info, 1, 'private key algorithm');
  const kind = readOid(child(algorithm, 0, 'private key algorithm id'));
  if (kind === OID.rsaEncryption) {
    const key = await subtle().importKey('pkcs8', buf(pkcs8), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, extractable, ['sign']);
    return { key, params: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256', algorithm: seq(oid(OID.sha256WithRsa), NULL), ecdsa: false, label: 'RSA' };
  }
  if (kind === OID.ecPublicKey) {
    const curveOid = algorithm.children[1] ? readOid(algorithm.children[1]) : '';
    const curve = CURVES[curveOid];
    if (!curve) throw new UnsupportedAlgorithm('the private key uses an elliptic curve other than P-256, P-384 or P-521');
    const key = await subtle().importKey('pkcs8', buf(pkcs8), { name: 'ECDSA', namedCurve: curve.name }, extractable, ['sign']);
    const sigOid = { 'SHA-256': '1.2.840.10045.4.3.2', 'SHA-384': '1.2.840.10045.4.3.3', 'SHA-512': '1.2.840.10045.4.3.4' }[curve.hash]!;
    return { key, params: { name: 'ECDSA', hash: curve.hash }, hash: curve.hash, algorithm: seq(oid(sigOid)), ecdsa: true, label: `ECDSA ${curve.name}` };
  }
  throw new UnsupportedAlgorithm(kind === OID.rsaPss ? 'RSASSA-PSS-only keys are not supported; use an RSA or ECDSA key' : kind === OID.ed25519 ? 'Ed25519 keys are not supported for PDF signing here; use an RSA or ECDSA key' : `unsupported private key type ${kind}`);
}

export async function signBytes(key: SigningKey, data: Uint8Array): Promise<Uint8Array> {
  const signature = new Uint8Array(await subtle().sign(key.params, key.key, buf(data)));
  return key.ecdsa ? ecdsaDer(signature) : signature;
}

/** The public key of a private key, as JWK, to match a certificate to it. */
export async function publicJwkOfPrivate(pkcs8: Uint8Array): Promise<JsonWebKey | undefined> {
  try {
    const key = await importSigningKey(pkcs8, true);
    const jwk = await subtle().exportKey('jwk', key.key);
    return jwk.kty === 'RSA' ? { kty: 'RSA', n: jwk.n, e: jwk.e } : { kty: 'EC', crv: jwk.crv, x: jwk.x, y: jwk.y };
  } catch {
    return undefined;
  }
}

/** True when the certificate holds the public half of `jwk`. */
export async function certificateMatchesKey(cert: Certificate, jwk: JsonWebKey): Promise<boolean> {
  try {
    const algorithm = jwk.kty === 'RSA' ? { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } : { name: 'ECDSA', namedCurve: jwk.crv! };
    const key = await subtle().importKey('spki', buf(cert.spki), algorithm, true, ['verify']);
    const exported = await subtle().exportKey('jwk', key);
    return jwk.kty === 'RSA' ? exported.n === jwk.n && exported.e === jwk.e : exported.x === jwk.x && exported.y === jwk.y;
  } catch {
    return false;
  }
}

export interface SelfSigned {
  key: SigningKey;
  certificate: Certificate;
}

/** A fresh RSA 2048 key pair and a self-signed certificate for `name`, made on this device. */
/** The key a self-signed certificate is made with, and how long before the signing it is valid from. */
export const SELF_SIGNED_KEY = { bits: 2048, hash: 'SHA-256', minutesBefore: 5 } as const;

export async function makeSelfSigned(name: string, now: Date, days: number): Promise<SelfSigned> {
  const pair = await subtle().generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: SELF_SIGNED_KEY.bits, publicExponent: Uint8Array.of(1, 0, 1), hash: SELF_SIGNED_KEY.hash }, false, ['sign', 'verify'],
  ) as CryptoKeyPair;
  const spki = new Uint8Array(await subtle().exportKey('spki', pair.publicKey));
  const key: SigningKey = { key: pair.privateKey, params: 'RSASSA-PKCS1-v1_5', hash: SELF_SIGNED_KEY.hash, algorithm: seq(oid(OID.sha256WithRsa), NULL), ecdsa: false, label: 'RSA' };
  const serial = crypto.getRandomValues(new Uint8Array(16));
  serial[0] = (serial[0]! & 0x7f) | 0x01; // positive, and no leading zero byte
  const notBefore = new Date(Math.floor(now.getTime() / 1000) * 1000 - SELF_SIGNED_KEY.minutesBefore * 60_000);
  const notAfter = new Date(notBefore.getTime() + days * 86_400_000);
  const subjectName = simpleName(name);
  const keyBits = content(child(parseDer(spki), 1, 'public key')).subarray(1);
  const extensions = seq(
    seq(oid(OID.basicConstraints), bool(true), octetString(seq())),
    // digitalSignature and nonRepudiation (contentCommitment)
    seq(oid(OID.keyUsage), bool(true), octetString(bitString(Uint8Array.of(0xc0), 6))),
    seq(oid(OID.subjectKeyIdentifier), octetString(octetString(await digest('SHA-1', keyBits)))),
  );
  const tbs = seq(explicit(0, smallInt(2)), uint(serial), key.algorithm, subjectName, seq(time(notBefore), time(notAfter)), subjectName, spki, explicit(3, extensions));
  const signature = await signBytes(key, tbs);
  return { key, certificate: readCertificate(seq(tbs, key.algorithm, bitString(signature))) };
}

export interface CmsOptions {
  key: SigningKey;
  certificate: Certificate;
  chain: Certificate[];
  /** The hash of the signed byte ranges, computed with `key.hash`. */
  contentDigest: Uint8Array;
  /** adbe.pkcs7.detached carries a signing-time attribute; PAdES (ETSI.CAdES.detached) must not. */
  signingTime?: Date;
}

/** A detached CMS SignedData, with the ESS signing-certificate-v2 attribute PAdES asks for. */
export async function buildCms({ key, certificate, chain, contentDigest, signingTime }: CmsOptions): Promise<Uint8Array> {
  const digestAlgorithm = seq(oid(DIGEST_OIDS[key.hash]!));
  const attribute = (type: string, value: Uint8Array) => seq(oid(type), tlv(0x31, value));
  const certHash = await digest('SHA-256', certificate.der);
  const issuerSerial = seq(seq(tlv(0xa4, raw(certificate.issuerNode))), raw(certificate.serial));
  const attributes = [
    attribute(OID.contentType, oid(OID.data)),
    attribute(OID.messageDigest, octetString(contentDigest)),
    attribute(OID.signingCertificateV2, seq(seq(seq(octetString(certHash), issuerSerial)))),
    ...(signingTime ? [attribute(OID.signingTime, time(signingTime))] : []),
  ];
  const signature = await signBytes(key, setOf(attributes));
  const signerInfo = seq(
    smallInt(1),
    seq(raw(certificate.issuerNode), raw(certificate.serial)),
    digestAlgorithm,
    setOf(attributes, 0xa0),
    key.algorithm,
    octetString(signature),
  );
  const signedData = seq(
    smallInt(1),
    tlv(0x31, digestAlgorithm),
    seq(oid(OID.data)),
    tlv(0xa0, certificate.der, ...chain.filter((cert) => cert !== certificate).map((cert) => cert.der)),
    tlv(0x31, signerInfo),
  );
  return seq(oid(OID.signedData), explicit(0, signedData));
}
