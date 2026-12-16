import { ToolError, type Engine } from '../../registry.ts';
import { fromBase64Url, toBase64, toBase64Url, utf8 } from '../convert/bytes.ts';
import { describeJsonError } from '../data/json-tools.ts';
import { Asn1Error, child, content, NULL, oid, parseDer, raw, readCertificate, readOid, seq, smallInt, tlv, type Asn1 } from '../pdf/der.ts';
import { algorithmMismatch, derKeyProblem, importFailure, jwkKeyProblem } from './key-problems.ts';

// Public and private keys between PEM (SPKI, PKCS #8, PKCS #1, SEC 1, certificates) and JWK (RFC 7517),
// through Web Crypto's import and export, which does the arithmetic and checks the keys.

export interface PemBlock { label: string; der: Uint8Array<ArrayBuffer> }

const fromBase64 = (text: string, what: string): Uint8Array<ArrayBuffer> => {
  const cleaned = text.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned) || cleaned.length % 4 === 1) throw new ToolError(`${what} is not valid Base64`);
  return Uint8Array.from(atob(cleaned.padEnd(Math.ceil(cleaned.length / 4) * 4, '=')), (ch) => ch.charCodeAt(0));
};

// OpenSSH keys use their own format. ssh-keygen converts RSA and ECDSA keys to PEM, but not Ed25519 ones.
const OPENSSH_PUBLIC = 'This is an OpenSSH public key, which this tool does not read. For an RSA or ECDSA key, convert it with ssh-keygen -e -m PKCS8 -f key.pub, which writes a PEM PUBLIC KEY (ssh-keygen cannot do this for Ed25519). The SSH Key Fingerprint tool reads the line as it is.';
const OPENSSH_PRIVATE = 'This is an OpenSSH private key, which this tool does not read. For an RSA or ECDSA key, convert a copy to PEM with ssh-keygen -p -m PKCS8 -f copy_of_key (it rewrites that file); ssh-keygen cannot do this for Ed25519 keys.';

/** Every -----BEGIN X----- block, or the whole text as Base64 DER when there are none. */
export function parsePem(text: string): PemBlock[] {
  const blocks: PemBlock[] = [];
  if (/^\s*(?:ssh-(?:rsa|dss|ed25519|ed448)|ecdsa-sha2-[\w-]+|sk-[\w@.-]+)\s+AAAA/.test(text)) throw new ToolError(OPENSSH_PUBLIC);
  const pattern = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/g;
  for (const match of text.matchAll(pattern)) {
    if (match[1] === 'OPENSSH PRIVATE KEY') throw new ToolError(OPENSSH_PRIVATE);
    const body = match[2]!.replace(/^[A-Za-z-]+:.*$/gm, ''); // RFC 1421 headers, as in encrypted PKCS #1 keys
    if (/^Proc-Type:.*ENCRYPTED/m.test(match[2]!)) throw new ToolError(`The ${match[1]} is encrypted with a passphrase; decrypt it first (openssl pkey -in key.pem -out plain.pem)`);
    blocks.push({ label: match[1]!, der: fromBase64(body, `The ${match[1]} block`) });
  }
  if (blocks.length) return blocks;
  const trimmed = text.trim();
  if (/^-----BEGIN/.test(trimmed)) throw new ToolError('The PEM block has no matching -----END line');
  if (/^[A-Za-z0-9+/=\s]+$/.test(trimmed) && trimmed.length > 40) return [{ label: '', der: fromBase64(trimmed, 'The input') }];
  return [];
}

export const wrapPem = (label: string, der: Uint8Array): string => `-----BEGIN ${label}-----\n${toBase64(der).match(/.{1,64}/g)!.join('\n')}\n-----END ${label}-----`;

export const CURVES: Record<string, string> = { '1.2.840.10045.3.1.7': 'P-256', '1.3.132.0.34': 'P-384', '1.3.132.0.35': 'P-521', '1.3.132.0.10': 'secp256k1' };
const CURVE_OIDS = Object.fromEntries(Object.entries(CURVES).map(([k, v]) => [v, k]));
const OID_RSA = '1.2.840.113549.1.1.1';
const OID_EC = '1.2.840.10045.2.1';
const OKP: Record<string, string> = { '1.3.101.112': 'Ed25519', '1.3.101.110': 'X25519', '1.3.101.113': 'Ed448', '1.3.101.111': 'X448' };

export interface KeyKind { type: 'RSA' | 'EC' | 'OKP'; curve?: string; name: string }

/** The key type named by an AlgorithmIdentifier. */
export function keyKind(algorithm: Asn1): KeyKind {
  const id = readOid(child(algorithm, 0, 'key algorithm'));
  if (id === OID_RSA) return { type: 'RSA', name: 'RSA' };
  if (id === '1.2.840.113549.1.1.10') throw new ToolError('RSASSA-PSS-only keys (id-RSASSA-PSS) are not supported; use an rsaEncryption key');
  if (id === OID_EC) {
    const params = child(algorithm, 1, 'EC curve');
    if (params.tag === 0x30) throw new ToolError('The EC key spells out its curve\'s numbers instead of naming the curve (ssh-keygen and some old tools write keys this way). Save it with the curve named first: openssl ec -in key.pem -param_enc named_curve -out named.pem (with -pubin -pubout for a public key)');
    const curveOid = readOid(params);
    const curve = CURVES[curveOid];
    if (!curve) throw new ToolError(`The EC curve ${curveOid} is not supported (P-256, P-384 and P-521 are)`);
    return { type: 'EC', curve, name: `EC ${curve}` };
  }
  if (OKP[id]) return { type: 'OKP', curve: OKP[id], name: OKP[id]! };
  throw new ToolError(`The key algorithm ${id} is not supported (RSA, EC P-256/P-384/P-521, Ed25519 and X25519 are)`);
}

export function importParams(kind: KeyKind, hash = 'SHA-256'): RsaHashedImportParams | EcKeyImportParams | Algorithm {
  if (kind.type === 'RSA') return { name: 'RSASSA-PKCS1-v1_5', hash };
  if (kind.type === 'EC') {
    if (kind.curve === 'secp256k1') throw new ToolError('secp256k1 keys cannot be loaded by Web Crypto');
    return { name: 'ECDSA', namedCurve: kind.curve! };
  }
  if (kind.curve === 'Ed448' || kind.curve === 'X448') throw new ToolError(`${kind.curve} keys are not supported`);
  return { name: kind.curve! };
}

const usages = (kind: KeyKind, isPrivate: boolean): KeyUsage[] =>
  kind.curve === 'X25519' ? (isPrivate ? ['deriveBits'] : []) : [isPrivate ? 'sign' : 'verify'];

export interface ParsedKey { kind: KeyKind; isPrivate: boolean; der: Uint8Array<ArrayBuffer>; format: 'spki' | 'pkcs8'; source: string }

/** Turn one PEM block into SPKI or PKCS #8 DER, rewrapping PKCS #1 and SEC 1 keys and taking a certificate's public key. */
export function normaliseBlock(block: PemBlock): ParsedKey {
  try {
    return readBlock(block);
  } catch (error) {
    // The DER parses, but a part a key must have is not there (an EC key with no curve, a certificate cut short).
    if (error instanceof Asn1Error) throw new ToolError(`The ${block.label || 'key'} is damaged or incomplete: ${error.message}`);
    throw error;
  }
}

function readBlock(block: PemBlock): ParsedKey {
  let node: Asn1;
  try {
    node = parseDer(block.der);
  } catch (error) {
    if (error instanceof Asn1Error) throw new ToolError(`The ${block.label || 'key'} is not valid DER: ${error.message}`);
    throw error;
  }
  const label = block.label;
  const asSpki = (der: Uint8Array<ArrayBuffer>, source: string): ParsedKey => ({ kind: keyKind(child(parseDer(der), 0, 'key algorithm')), isPrivate: false, der, format: 'spki', source });
  if (label === 'CERTIFICATE' || label === 'TRUSTED CERTIFICATE') {
    const cert = readCertificate(block.der);
    return asSpki(Uint8Array.from(cert.spki), 'certificate');
  }
  if (label === 'RSA PRIVATE KEY') {
    const der = seq(smallInt(0), seq(oid(OID_RSA), NULL), tlv(0x04, block.der));
    return { kind: { type: 'RSA', name: 'RSA' }, isPrivate: true, der: Uint8Array.from(der), format: 'pkcs8', source: 'PKCS #1' };
  }
  if (label === 'RSA PUBLIC KEY') {
    const der = seq(seq(oid(OID_RSA), NULL), tlv(0x03, Uint8Array.of(0), block.der));
    return asSpki(Uint8Array.from(der), 'PKCS #1');
  }
  if (label === 'EC PRIVATE KEY') {
    const params = node.children.find((c) => c.tag === 0xa0);
    if (!params) throw new ToolError('The EC PRIVATE KEY does not name its curve');
    const curveOid = readOid(child(params, 0, 'EC curve'));
    if (!CURVES[curveOid]) throw new ToolError(`The EC curve ${curveOid} is not supported`);
    // PKCS #8 names the curve once, outside; WebKit rejects the key if the inner ECPrivateKey
    // repeats it in its [0] field, so that field is dropped (as openssl pkcs8 -topk8 does).
    const inner = seq(...node.children.filter((c) => c.tag !== 0xa0).map((c) => raw(c)));
    const der = seq(smallInt(0), seq(oid(OID_EC), oid(curveOid)), tlv(0x04, inner));
    return { kind: { type: 'EC', curve: CURVES[curveOid], name: `EC ${CURVES[curveOid]}` }, isPrivate: true, der: Uint8Array.from(der), format: 'pkcs8', source: 'SEC 1' };
  }
  if (label === 'ENCRYPTED PRIVATE KEY') throw new ToolError('The private key is encrypted with a passphrase; decrypt it first (openssl pkey -in key.pem -out plain.pem)');
  if (label === 'CERTIFICATE REQUEST' || label === 'NEW CERTIFICATE REQUEST') {
    return asSpki(Uint8Array.from(raw(child(child(node, 0, 'request info'), 2, 'public key'))), 'certificate request');
  }
  // PUBLIC KEY (SPKI), PRIVATE KEY (PKCS #8), or bare DER of either.
  const first = node.children[0];
  if (first?.tag === 0x02) {
    const kind = keyKind(child(node, 1, 'key algorithm'));
    return { kind, isPrivate: true, der: kind.type === 'EC' ? withoutInnerCurve(node, block.der) : block.der, format: 'pkcs8', source: 'PKCS #8' };
  }
  if (first?.tag === 0x30 && node.children[1]?.tag === 0x03) return asSpki(block.der, 'SPKI');
  // A known label whose contents are not that kind of key, or a label this tool does not read.
  if (label === 'PUBLIC KEY' || label === 'PRIVATE KEY' || !label) throw new ToolError(`The ${label ? `${label} block` : 'DER'} does not hold a ${label === 'PRIVATE KEY' ? 'PKCS #8 private key' : label === 'PUBLIC KEY' ? 'SubjectPublicKeyInfo public key' : 'key this tool reads'}; it may be damaged or a different kind of data`);
  throw new ToolError(`"${label}" is not a key this tool reads: use PUBLIC KEY, PRIVATE KEY, RSA PRIVATE KEY, EC PRIVATE KEY or CERTIFICATE`);
}

/**
 * A PKCS #8 EC key whose inner ECPrivateKey names the curve again in its [0] field (some libraries write it;
 * openssl does not): WebKit refuses such a key, so the repeat is dropped, as it is for a SEC 1 key above. A key
 * that names two different curves is left as it is, for the import to refuse.
 */
function withoutInnerCurve(node: Asn1, der: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  try {
    const holder = child(node, 2, 'private key');
    const inner = parseDer(content(holder));
    const repeat = inner.children.find((c) => c.tag === 0xa0);
    if (holder.tag !== 0x04 || !repeat || readOid(child(repeat, 0, 'EC curve')) !== readOid(child(child(node, 1, 'key algorithm'), 1, 'EC curve'))) return der;
    const rebuilt = seq(...inner.children.filter((c) => c !== repeat).map((c) => raw(c)));
    return Uint8Array.from(seq(...node.children.map((c) => (c === holder ? tlv(0x04, rebuilt) : raw(c)))));
  } catch {
    return der;
  }
}

/**
 * Import a parsed key. A refusal is explained in this tool's words, read from the key (see key-problems.ts):
 * Web Crypto's own message differs in every engine and says nothing of the cause.
 */
export async function importParsed(key: ParsedKey, params?: Algorithm, extractable = true): Promise<CryptoKey> {
  const mismatch = params && algorithmMismatch(key.kind, params);
  if (mismatch) throw new ToolError(mismatch);
  try {
    return await crypto.subtle.importKey(key.format, key.der, params ?? importParams(key.kind), extractable, usages(key.kind, key.isPrivate));
  } catch (error) {
    throw importFailure(error, `The ${key.kind.name} ${key.isPrivate ? 'private' : 'public'} key`, key.kind, () => derKeyProblem(key.der, key.format, key.kind));
  }
}

// ---------------------------------------------------------------------------
// JWK

const MEMBERS: Record<string, string[]> = {
  RSA: ['kty', 'n', 'e', 'd', 'p', 'q', 'dp', 'dq', 'qi'],
  EC: ['kty', 'crv', 'x', 'y', 'd'],
  OKP: ['kty', 'crv', 'x', 'd'],
};
const THUMBPRINT: Record<string, string[]> = { RSA: ['e', 'kty', 'n'], EC: ['crv', 'kty', 'x', 'y'], OKP: ['crv', 'kty', 'x'] };

/** The RFC 7638 thumbprint: SHA-256 of the required members in lexicographic order, as Base64URL. */
export async function thumbprint(jwk: JsonWebKey): Promise<string> {
  const members = THUMBPRINT[jwk.kty!];
  if (!members) throw new ToolError(`Unknown JWK kty "${jwk.kty}"`);
  const json = `{${members.map((m) => `${JSON.stringify(m)}:${JSON.stringify((jwk as Record<string, unknown>)[m])}`).join(',')}}`;
  return toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(json))));
}

const tidy = (jwk: JsonWebKey): Record<string, string> =>
  Object.fromEntries(MEMBERS[jwk.kty!]!.filter((m) => (jwk as Record<string, unknown>)[m] !== undefined).map((m) => [m, (jwk as Record<string, string>)[m]!]));

export function jwkKind(jwk: Record<string, unknown>): KeyKind {
  if (jwk.kty === 'RSA') return { type: 'RSA', name: 'RSA' };
  if (jwk.kty === 'EC') {
    if (typeof jwk.crv !== 'string' || !Object.hasOwn(CURVE_OIDS, jwk.crv) || jwk.crv === 'secp256k1') throw new ToolError(`The JWK curve "${String(jwk.crv)}" is not supported (P-256, P-384 and P-521 are)`);
    return { type: 'EC', curve: jwk.crv as string, name: `EC ${jwk.crv}` };
  }
  if (jwk.kty === 'OKP') {
    if (jwk.crv !== 'Ed25519' && jwk.crv !== 'X25519') throw new ToolError(`The OKP curve "${String(jwk.crv)}" is not supported (Ed25519 and X25519 are)`);
    return { type: 'OKP', curve: jwk.crv as string, name: jwk.crv as string };
  }
  if (jwk.kty === 'oct') throw new ToolError('A symmetric ("oct") JWK has no PEM form; its secret is the Base64URL value k');
  throw new ToolError(`Unknown or missing JWK kty "${String(jwk.kty)}" (RSA, EC and OKP are supported)`);
}

/** Members a JWK must have (RFC 7518 section 6), so a missing one is named instead of Web Crypto's "Invalid keyData". */
const REQUIRED: Record<string, { public: string[]; private: string[] }> = {
  RSA: { public: ['n', 'e'], private: ['d', 'p', 'q', 'dp', 'dq', 'qi'] },
  EC: { public: ['crv', 'x', 'y'], private: ['d'] },
  OKP: { public: ['crv', 'x'], private: ['d'] },
};

export async function importJwk(jwk: Record<string, unknown>, params?: Algorithm): Promise<{ key: CryptoKey; kind: KeyKind; isPrivate: boolean }> {
  const kind = jwkKind(jwk);
  const isPrivate = typeof jwk.d === 'string';
  const need = REQUIRED[kind.type]!;
  const missing = [...need.public, ...(isPrivate ? need.private : [])].filter((m) => typeof jwk[m] !== 'string' || jwk[m] === '');
  if (missing.length) {
    const list = missing.map((m) => `"${m}"`).join(missing.length === 2 ? ' and ' : ', ');
    throw new ToolError(`The ${kind.name}${isPrivate ? ' private' : ''} JWK is incomplete: it has no ${list}. ${isPrivate ? 'A private' : 'A public'} ${kind.type} JWK needs ${[...need.public, ...(isPrivate ? need.private : [])].join(', ')}`);
  }
  const clean = { ...tidy(jwk as JsonWebKey), ext: true };
  try {
    return { key: await crypto.subtle.importKey('jwk', clean, params ?? importParams(kind), true, usages(kind, isPrivate)), kind, isPrivate };
  } catch (error) {
    throw importFailure(error, `The ${kind.name}${isPrivate ? ' private' : ''} JWK`, kind, () => jwkKeyProblem(jwk, kind));
  }
}

function parseJson(text: string): Record<string, unknown> {
  try {
    const value = JSON.parse(text);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch (error) {
    throw new ToolError(`The input looks like JSON but does not parse: ${describeJsonError(text) ?? (error as Error).message}`);
  }
  throw new ToolError('A JWK must be a JSON object');
}

/** The JWKs in a JWK or a JWK Set. */
export const jwkList = (text: string): Record<string, unknown>[] => {
  const value = parseJson(text);
  if (!Object.hasOwn(value, 'keys')) return [value];
  if (!Array.isArray(value.keys)) throw new ToolError('"keys" in a JWK Set must be a list of JWK objects');
  if (value.keys.length === 0) throw new ToolError('The JWK Set is empty: its "keys" list has no keys');
  value.keys.forEach((jwk, i) => {
    if (!jwk || typeof jwk !== 'object' || Array.isArray(jwk)) throw new ToolError(`keys[${i}] in the JWK Set is ${jwk === null ? 'null' : Array.isArray(jwk) ? 'a list' : `a ${typeof jwk}`}, not a JWK object`);
  });
  return value.keys as Record<string, unknown>[];
};

async function pemToJwk(text: string, extra: { kid: boolean; use: string; alg: string }) {
  const blocks = parsePem(text);
  if (blocks.length === 0) throw new ToolError('No PEM block found; paste a key that starts with -----BEGIN');
  const keys = [];
  for (const block of blocks) {
    const parsed = normaliseBlock(block);
    const cryptoKey = await importParsed(parsed);
    const exported = await crypto.subtle.exportKey('jwk', cryptoKey);
    const jwk: Record<string, string> = tidy(exported);
    if (extra.use) jwk.use = extra.use;
    if (extra.alg) jwk.alg = extra.alg;
    if (extra.kid) jwk.kid = await thumbprint(jwk);
    keys.push({ jwk, kind: parsed.kind.name, private: parsed.isPrivate, from: parsed.source });
  }
  return keys;
}

async function jwkToPem(text: string) {
  const out = [];
  for (const jwk of jwkList(text)) {
    const { key, kind, isPrivate } = await importJwk(jwk);
    const result: Record<string, unknown> = { kind: kind.name, kid: jwk.kid ?? null, private: isPrivate };
    if (isPrivate) {
      result.privateKey = wrapPem('PRIVATE KEY', new Uint8Array(await crypto.subtle.exportKey('pkcs8', key)));
      // The public half: the same JWK without its private members.
      const publicJwk = Object.fromEntries(Object.entries(jwk).filter(([k]) => !['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth'].includes(k)));
      const pub = await importJwk(publicJwk);
      result.publicKey = wrapPem('PUBLIC KEY', new Uint8Array(await crypto.subtle.exportKey('spki', pub.key)));
    } else {
      result.publicKey = wrapPem('PUBLIC KEY', new Uint8Array(await crypto.subtle.exportKey('spki', key)));
    }
    out.push(result);
  }
  return out;
}

export const pemJwk: Engine = {
  id: 'pem-jwk',
  params: {
    input: { type: 'text', description: 'A PEM key (PUBLIC KEY, PRIVATE KEY, RSA PRIVATE KEY, EC PRIVATE KEY or a CERTIFICATE), or a JWK or JWK Set as JSON. The direction is detected. It is read where the tool runs and is not stored or sent anywhere.', required: true, secret: true },
    kid: { type: 'boolean', description: 'PEM to JWK: add "kid", the key\'s RFC 7638 SHA-256 thumbprint.', default: true },
    use: { type: 'enum', values: ['none', 'sig', 'enc'], description: 'PEM to JWK: the "use" member to add, if any.', default: 'none', valueLabels: { sig: 'sig (signing)', enc: 'enc (encryption)' } },
    alg: { type: 'string', description: 'PEM to JWK: an optional "alg" member, such as RS256, ES256 or EdDSA.', default: '' },
  },
  async run({ input, kid, use, alg }) {
    const text = String(input).trim();
    if (text.startsWith('{')) {
      const keys = await jwkToPem(text);
      const lines = keys.map((k) => [k.privateKey, k.publicKey].filter(Boolean).join('\n')).join('\n\n');
      return { text: lines, data: { direction: 'jwk-to-pem', keys } };
    }
    const keys = await pemToJwk(text, { kid, use: use === 'none' ? '' : use, alg });
    const json = keys.length === 1 ? keys[0]!.jwk : { keys: keys.map((k) => k.jwk) };
    return { text: JSON.stringify(json, null, 2), data: { direction: 'pem-to-jwk', jwk: json, keys } };
  },
};

export { content, fromBase64, fromBase64Url };
