import { ToolError, type Engine } from '../../registry.ts';
import { fromBase64Url, utf8 } from '../convert/bytes.ts';
import { importJwk, importParsed, jwkList, normaliseBlock, parsePem } from './keys.ts';
import { isoDate, assertRealDate } from '../iso-date.ts';

// Verify a JSON Web Token (RFC 7519) signed with a JWS algorithm (RFC 7518, RFC 8037): HMAC, RSA,
// RSA-PSS, ECDSA or Ed25519, then check its time claims and, if asked, its issuer and audience.

const HASH: Record<string, string> = { 256: 'SHA-256', 384: 'SHA-384', 512: 'SHA-512' };
const EC_CURVE: Record<string, string> = { ES256: 'P-256', ES384: 'P-384', ES512: 'P-521' };

function decodePart(part: string, what: string): Record<string, unknown> {
  const bytes = fromBase64Url(part);
  if (!bytes) throw new ToolError(`The token's ${what} is not Base64URL`);
  try {
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* reported below */ }
  throw new ToolError(`The token's ${what} is not a JSON object`);
}

function secretBytes(secret: string, encoding: string): Uint8Array<ArrayBuffer> {
  if (encoding === 'utf8') return utf8(secret);
  if (encoding === 'hex') {
    if (!/^(?:[0-9a-fA-F]{2})+$/.test(secret)) throw new ToolError('the secret is not hex (keyEncoding is hex)');
    return Uint8Array.from(secret.match(/../g)!, (h) => Number.parseInt(h, 16));
  }
  const bytes = fromBase64Url(secret.replace(/=+$/, '').replaceAll('+', '-').replaceAll('/', '_'));
  if (!bytes) throw new ToolError('the secret is not valid Base64 or Base64URL (keyEncoding is base64)');
  return bytes;
}

function algorithmFor(alg: string): { params: Algorithm; verify: Algorithm | EcdsaParams | RsaPssParams; family: 'HS' | 'RS' | 'PS' | 'ES' | 'EdDSA' } {
  const bits = alg.slice(2);
  const hash = HASH[bits];
  if (/^HS(256|384|512)$/.test(alg)) return { params: { name: 'HMAC', hash } as HmacImportParams, verify: { name: 'HMAC' }, family: 'HS' };
  if (/^RS(256|384|512)$/.test(alg)) return { params: { name: 'RSASSA-PKCS1-v1_5', hash } as RsaHashedImportParams, verify: { name: 'RSASSA-PKCS1-v1_5' }, family: 'RS' };
  if (/^PS(256|384|512)$/.test(alg)) return { params: { name: 'RSA-PSS', hash } as RsaHashedImportParams, verify: { name: 'RSA-PSS', saltLength: Number(bits) / 8 }, family: 'PS' };
  if (EC_CURVE[alg]) return { params: { name: 'ECDSA', namedCurve: EC_CURVE[alg] } as EcKeyImportParams, verify: { name: 'ECDSA', hash }, family: 'ES' };
  if (alg === 'EdDSA' || alg === 'Ed25519') return { params: { name: 'Ed25519' }, verify: { name: 'Ed25519' }, family: 'EdDSA' };
  if (alg === 'none') throw new ToolError('The token is unsigned (alg "none"); there is no signature to verify, so it must not be trusted');
  throw new ToolError(`The algorithm "${alg}" is not supported (HS, RS, PS and ES 256/384/512, and EdDSA with Ed25519 are)`);
}

/** Every key the input holds, imported for this algorithm, with its kid when known. */
async function candidateKeys(key: string, alg: string, keyEncoding: string): Promise<{ key: CryptoKey; kid?: string }[]> {
  const { params, family } = algorithmFor(alg);
  const text = key.trim();
  if (family === 'HS') {
    if (text.startsWith('{')) {
      const keys = jwkList(text).filter((jwk) => jwk.kty === 'oct');
      if (!keys.length) throw new ToolError(`${alg} needs a shared secret; the JWK has no "oct" key`);
      return Promise.all(keys.map(async (jwk) => {
        // RFC 7518 6.4.1: k, the Base64URL secret, is required.
        const secret = typeof jwk.k === 'string' ? fromBase64Url(jwk.k) : undefined;
        if (!secret?.length) throw new ToolError(`The "oct" JWK${typeof jwk.kid === 'string' ? ` "${jwk.kid}"` : ''} has no secret: its "k" member must be the key in Base64URL`);
        return { key: await crypto.subtle.importKey('raw', secret, params, false, ['verify']), kid: jwk.kid as string | undefined };
      }));
    }
    if (/-----BEGIN/.test(text)) throw new ToolError(`${alg} is an HMAC algorithm, which uses a shared secret, but the key given is a PEM key. If the token should be signed with that key, a token claiming ${alg} is a forgery attempt (algorithm confusion)`);
    const bytes = secretBytes(key, keyEncoding);
    if (!bytes.length) throw new ToolError('the secret is empty');
    return [{ key: await crypto.subtle.importKey('raw', bytes, params, false, ['verify']) }];
  }
  if (text.startsWith('{')) {
    const out = [];
    for (const jwk of jwkList(text)) {
      if (jwk.kty === 'oct') continue;
      const { d: _d, p: _p, q: _q, dp: _dp, dq: _dq, qi: _qi, ...publicJwk } = jwk;
      const wantKty = family === 'ES' ? 'EC' : family === 'EdDSA' ? 'OKP' : 'RSA';
      if (publicJwk.kty !== wantKty || (family === 'ES' && publicJwk.crv !== (params as EcKeyImportParams).namedCurve) || (family === 'EdDSA' && publicJwk.crv !== 'Ed25519')) continue;
      out.push({ key: (await importJwk(publicJwk, params)).key, kid: jwk.kid as string | undefined });
    }
    if (!out.length) throw new ToolError(`No key in the JWK set fits ${alg}`);
    return out;
  }
  const blocks = parsePem(text);
  if (!blocks.length) throw new ToolError(`${alg} needs a public key: paste a PEM PUBLIC KEY or CERTIFICATE, or a JWK or JWKS`);
  return Promise.all(blocks.map(async (block) => {
    const parsed = normaliseBlock(block);
    if (parsed.isPrivate) throw new ToolError('key is a private key; paste the public key (or certificate) instead, which is all verification needs');
    return { key: await importParsed(parsed, params) };
  }));
}

function parseTime(text: string): number {
  if (!text) return Math.floor(Date.now() / 1000);
  if (/^\d+$/.test(text)) return Number(text);
  assertRealDate(text, 'at');
  const ms = Date.parse(text);
  if (Number.isNaN(ms)) throw new ToolError(`at "${text}" is not a date; use ISO 8601 or Unix seconds`);
  return Math.floor(ms / 1000);
}

export const jwtVerify: Engine = {
  id: 'jwt-verify',
  params: {
    token: { type: 'text', description: 'The JWT (header.payload.signature). A leading "Bearer " or "Authorization: Bearer ", surrounding quotes and line breaks are ignored.', required: true },
    key: { type: 'text', description: 'For RS, PS, ES and EdDSA tokens: the public key, as PEM (PUBLIC KEY or CERTIFICATE) or a JWK or JWK Set, picked by kid when there are several. Public keys are not secret, so this box is not masked.', default: '' },
    secret: { type: 'text', description: 'For HS256/384/512 tokens: the shared secret (or an "oct" JWK). It is used where the tool runs and is not stored or sent anywhere.', default: '', secret: true },
    keyEncoding: { type: 'enum', values: ['utf8', 'base64', 'hex'], description: 'HMAC secrets only: whether the secret is text, or Base64/Base64URL or hex bytes.', default: 'utf8' },
    algorithm: { type: 'string', description: 'The algorithm you expect, such as RS256 (capitals or not). The token is rejected if its header says otherwise. Empty trusts the header (but never "none").', default: '' },
    at: { type: 'string', description: 'The time to check exp and nbf against, as ISO 8601 or Unix seconds. Empty means now.', default: '' },
    leeway: { type: 'number', description: 'Seconds of clock skew to allow for exp and nbf (0-3600).', default: 0 },
    issuer: { type: 'string', description: 'If given, the iss claim must equal it.', default: '' },
    audience: { type: 'string', description: 'If given, the aud claim must be or contain it.', default: '' },
  },
  async run({ token, key, secret, keyEncoding, algorithm, at, leeway, issuer, audience }) {
    if (!Number.isInteger(leeway) || leeway < 0 || leeway > 3600) throw new ToolError('leeway must be a whole number of seconds from 0 to 3600');
    // Base64URL has no quotes or whitespace, so a token copied from JSON or wrapped in a log is cleaned up.
    let cleaned = String(token).trim();
    if (/^(["'`]).*\1$/s.test(cleaned)) cleaned = cleaned.slice(1, -1).trim();
    cleaned = cleaned.replace(/^Authorization:\s*/i, '').replace(/^Bearer\s+/i, '').replace(/\s+/g, '');
    const parts = cleaned.split('.');
    if (parts.length === 5) throw new ToolError('This is an encrypted JWT (JWE, five parts); it cannot be verified without decrypting it');
    if (parts.length !== 3) throw new ToolError('A signed JWT has three dot-separated parts');
    const header = decodePart(parts[0]!, 'header');
    const payload = decodePart(parts[1]!, 'payload');
    const alg = String(header.alg ?? '');
    const expected = String(algorithm).trim();
    // JOSE names are fixed (ES384, EdDSA), so "es384" can only mean ES384.
    if (expected && expected.toLowerCase() !== alg.toLowerCase()) throw new ToolError(`The token says alg "${alg}" but ${expected} was expected; it is rejected`);
    const signature = fromBase64Url(parts[2]!);
    if (!signature) throw new ToolError("The token's signature is not Base64URL");
    const { verify } = algorithmFor(alg);
    const signed = utf8(`${parts[0]}.${parts[1]}`);
    // HMAC tokens take the secret and the others the public key; either box is accepted, for callers that use only key.
    const hmac = /^HS/.test(alg);
    const material = String((hmac ? secret || key : key || secret) ?? '');
    if (!material.trim()) throw new ToolError(hmac ? `${alg} needs the shared secret: put it in secret` : `${alg} needs a public key: put it in key, as a PEM PUBLIC KEY or CERTIFICATE, or a JWK or JWKS`);
    let keys = await candidateKeys(material, alg, keyEncoding);
    if (typeof header.kid === 'string' && keys.some((k) => k.kid === header.kid)) keys = keys.filter((k) => k.kid === header.kid);
    let signatureValid = false;
    for (const candidate of keys) {
      if (await crypto.subtle.verify(verify, candidate.key, signature, signed).catch(() => false)) { signatureValid = true; break; }
    }
    const now = parseTime(String(at).trim());
    const problems: string[] = [];
    if (!signatureValid) problems.push('the signature does not match: the token was altered or signed with a different key');
    const claimTime = (name: string) => {
      if (!(name in payload)) return undefined;
      if (typeof payload[name] !== 'number') { problems.push(`${name} is not a number of seconds`); return undefined; }
      return payload[name] as number;
    };
    const exp = claimTime('exp');
    const nbf = claimTime('nbf');
    const iat = claimTime('iat');
    if (exp !== undefined && now >= exp + leeway) problems.push(`expired at ${isoDate(exp * 1000)}`);
    if (nbf !== undefined && now < nbf - leeway) problems.push(`not valid before ${isoDate(nbf * 1000)}`);
    if (issuer && payload.iss !== issuer) problems.push(`iss is ${JSON.stringify(payload.iss ?? null)}, not "${issuer}"`);
    if (audience) {
      const aud = payload.aud;
      if (!(aud === audience || (Array.isArray(aud) && aud.includes(audience)))) problems.push(`aud ${JSON.stringify(aud ?? null)} does not include "${audience}"`);
    }
    const valid = problems.length === 0;
    const dates = Object.fromEntries([['exp', exp], ['nbf', nbf], ['iat', iat]].filter(([, v]) => v !== undefined).map(([k, v]) => [`${k}Date`, isoDate((v as number) * 1000)]));
    const text = valid
      ? `valid: signature verified (${alg})${exp !== undefined ? `, expires ${dates.expDate}` : ''}`
      : `invalid: ${problems.join('; ')}`;
    return { text, data: { valid, signatureValid, problems, algorithm: alg, header, payload, ...dates } };
  },
};
