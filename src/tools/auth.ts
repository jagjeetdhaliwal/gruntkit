import { defineTool, type Tool } from '../registry.ts';
import { basicAuth, cookieParse, csp } from '../engines/auth/headers.ts';
import { jwtVerify } from '../engines/auth/jwt-verify.ts';
import { pemJwk } from '../engines/auth/keys.ts';
import { oauthUrl, pkce } from '../engines/auth/oauth.ts';
import { samlDecode } from '../engines/auth/saml.ts';
import { sshFingerprint } from '../engines/auth/ssh.ts';
import { csrGenerate, selfSignedCert, x509Decode } from '../engines/auth/x509.ts';

export const authTools: Tool[] = [
  defineTool(jwtVerify, { id: 'jwt-verify', name: 'JWT Verify', category: 'developer',
    description: 'Check a JSON Web Token\'s signature (HS, RS, PS, ES 256/384/512 or EdDSA) with a secret, PEM public key or JWKS, then its exp, nbf and optionally iss and aud.',
    keywords: ['verify jwt', 'jwt signature', 'jwks', 'validate token', 'rs256', 'hs256'] }),
  defineTool(pemJwk, { id: 'pem-jwk-converter', name: 'PEM to JWK Converter', category: 'developer',
    description: 'Convert RSA, EC and Ed25519 keys between PEM (SPKI, PKCS #8, PKCS #1, SEC 1 or a certificate) and JWK or JWK Set, with the RFC 7638 thumbprint as kid.',
    keywords: ['jwk', 'jwks', 'pem to jwk', 'jwk to pem', 'thumbprint', 'kid'] }),
  defineTool(x509Decode, { id: 'x509-decoder', name: 'Certificate Decoder', category: 'developer',
    description: 'Read a PEM certificate, chain or CSR: subject, issuer, alternative names, validity and days left, key type and size, key usages, fingerprints, and whether the chain signatures check out.',
    keywords: ['ssl certificate decoder', 'x509', 'pem', 'csr decoder', 'certificate expiry', 'san'] }),
  defineTool(csrGenerate, { id: 'csr-generator', name: 'CSR Generator', category: 'developer',
    description: 'Make a certificate signing request (PKCS #10) and a new ECDSA, RSA or Ed25519 private key, with subject fields and alternative names, without OpenSSL.',
    keywords: ['csr', 'certificate signing request', 'pkcs10', 'openssl req', 'ssl'] }),
  defineTool(selfSignedCert, { id: 'self-signed-cert', name: 'Self-Signed Certificate Generator', category: 'developer',
    description: 'Make a self-signed X.509 certificate and private key for local HTTPS or testing, with alternative names (localhost, IP addresses), validity days, or as your own small CA.',
    keywords: ['self signed certificate', 'localhost https', 'test certificate', 'openssl x509', 'ca'] }),
  defineTool(sshFingerprint, { id: 'ssh-key-fingerprint', name: 'SSH Key Fingerprint', category: 'developer',
    description: 'Show the SHA256 (and MD5) fingerprint, type and size of OpenSSH public keys from a .pub file, authorized_keys or known_hosts, as ssh-keygen -l does.',
    keywords: ['ssh-keygen -l', 'fingerprint', 'known_hosts', 'authorized_keys', 'host key'] }),
  defineTool(pkce, { id: 'pkce-generator', name: 'PKCE Generator', category: 'developer',
    description: 'Make an OAuth PKCE code_verifier and its S256 code_challenge (RFC 7636), or compute the challenge of a verifier you already have.',
    keywords: ['pkce', 'code verifier', 'code challenge', 'oauth', 's256'] }),
  defineTool(oauthUrl, { id: 'oauth-url-builder', name: 'OAuth Authorization URL Builder', category: 'developer',
    description: 'Build an OAuth 2.0 or OpenID Connect authorisation URL with client_id, redirect_uri, scope, state and PKCE, or take one apart and flag risky choices.',
    keywords: ['oauth', 'authorize url', 'openid connect', 'oidc', 'authorization request'] }),
  defineTool(samlDecode, { id: 'saml-decoder', name: 'SAML Decoder', category: 'developer',
    description: 'Decode a SAMLRequest or SAMLResponse (redirect or POST binding) to XML and summarise issuer, NameID, audience, conditions, status and attributes; signatures are not verified.',
    keywords: ['saml', 'samlresponse', 'sso', 'saml tracer', 'assertion'] }),
  defineTool(basicAuth, { id: 'basic-auth-header', name: 'Basic Auth Header', category: 'developer',
    description: 'Build an "Authorization: Basic ..." header from a user name and password (RFC 7617, UTF-8), or decode one back to the user name and password.',
    keywords: ['basic auth', 'authorization header', 'base64 credentials', 'http auth'] }),
  defineTool(cookieParse, { id: 'cookie-parser', name: 'Cookie Parser', category: 'developer',
    description: 'Parse a Cookie or Set-Cookie header into names, values and attributes (Expires, Max-Age, Domain, Path, Secure, HttpOnly, SameSite), with when it expires and what browsers will reject.',
    keywords: ['set-cookie', 'cookie header', 'samesite', 'httponly', 'parse cookies'] }),
  defineTool(csp, { id: 'csp-builder', name: 'CSP Builder and Checker', category: 'developer',
    description: 'Write a Content-Security-Policy header and meta tag from directives, quoting keywords for you, or check an existing policy for unsafe-inline, missing object-src and other weak spots.',
    keywords: ['content security policy', 'csp header', 'csp generator', 'csp evaluator', 'xss'] }),
];
