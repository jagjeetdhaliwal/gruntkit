import { defineTool, type Tool } from '../registry.ts';
import { argon2Hash } from '../engines/hashing/argon2.ts';
import { blakeHash } from '../engines/hashing/blake-hash.ts';
import { checksum } from '../engines/hashing/crc.ts';
import { htpasswd } from '../engines/hashing/htpasswd.ts';
import { pbkdf2, scrypt } from '../engines/hashing/kdf.ts';
import { sriHash } from '../engines/hashing/sri.ts';

export const hashingTools: Tool[] = [
  defineTool(blakeHash, { id: 'hash-blake3', name: 'BLAKE3 and BLAKE2 Hash Generator', category: 'developer',
    description: 'Hash text or hex with BLAKE3, BLAKE2b or BLAKE2s, at any digest length they allow, optionally keyed (a MAC) or, for BLAKE3, in key-derivation mode with a context string.',
    keywords: ['b3sum', 'b2sum', 'blake2b', 'blake2s', 'fast hash', 'checksum'] }),
  defineTool(checksum, { id: 'crc32-checksum', name: 'CRC-32 / CRC-16 / Adler-32 Checksum', category: 'developer',
    description: 'Compute CRC-32 (as ZIP and PNG use), CRC-32C, CRC-16 variants (Modbus, XMODEM, CCITT-FALSE...), CRC-8, CRC-64 or Adler-32 of text or hex bytes.',
    keywords: ['crc32', 'crc16', 'adler32', 'modbus crc', 'firmware checksum', 'crc64'] }),
  defineTool(sriHash, { id: 'sri-hash', name: 'SRI Hash Generator', category: 'developer',
    description: 'Make the Subresource Integrity value (sha384-...) of a script or stylesheet file, with a ready <script> or <link> tag carrying integrity and crossorigin.',
    keywords: ['subresource integrity', 'integrity attribute', 'sha384', 'cdn', 'srihash'] }),
  defineTool(argon2Hash, { id: 'argon2-hash', name: 'Argon2 Hash and Verify', category: 'developer',
    description: 'Hash a password with Argon2id, Argon2i or Argon2d (RFC 9106) into the $argon2id$v=19$... form, choosing memory, iterations and lanes, or check a password against such a hash.',
    keywords: ['argon2id', 'password hash', 'phc', 'kdf', 'verify password'] }),
  defineTool(scrypt, { id: 'scrypt-hash', name: 'scrypt Key Derivation', category: 'developer',
    description: 'Derive a key from a password with scrypt (RFC 7914), choosing N, r, p, salt and length; returns the key as hex or Base64 with the salt used.',
    keywords: ['scrypt', 'kdf', 'password hash', 'key derivation'] }),
  defineTool(pbkdf2, { id: 'pbkdf2-hash', name: 'PBKDF2 Key Derivation', category: 'developer',
    description: 'Derive a key from a password with PBKDF2 (RFC 8018) using HMAC-SHA-256, SHA-384, SHA-512 or SHA-1, a salt and an iteration count; returns hex or Base64.',
    keywords: ['pbkdf2', 'kdf', 'password hash', 'key stretching'] }),
  defineTool(htpasswd, { id: 'htpasswd-generator', name: '.htpasswd Generator', category: 'developer',
    description: 'Make an Apache or nginx .htpasswd line (user:hash) with bcrypt ($2y$), Apache MD5 ($apr1$) or {SHA}, or check a password against an existing line.',
    keywords: ['htpasswd', 'basic auth', 'apache', 'nginx', 'bcrypt', 'password protect folder'] }),
];
