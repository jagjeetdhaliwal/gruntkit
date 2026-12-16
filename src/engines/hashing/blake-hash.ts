import { ToolError, type Engine } from '../../registry.ts';
import { bytesParam, plainBytes } from '../developer/basen.ts';
import { toHex, utf8 } from '../developer/util.ts';
import { blake2b, blake2s, blake3 } from './blake.ts';

/** The standards' data, which only a page's tables use: imported when the build asks for them, never in the browser. */
const standards = () => import('./standards.ts');

const LIMITS: Record<string, { default: number; max: number; key: number }> = {
  BLAKE3: { default: 32, max: 1024, key: 32 },
  'BLAKE2b': { default: 64, max: 64, key: 64 },
  'BLAKE2s': { default: 32, max: 32, key: 32 },
};

export const blakeHash: Engine = {
  id: 'blake-hash',
  params: {
    input: { type: 'text', description: 'The data to hash, as text or hex.', required: true },
    algorithm: { type: 'enum', values: Object.keys(LIMITS), description: 'BLAKE3, BLAKE2b (as b2sum uses) or BLAKE2s.', default: 'BLAKE3' },
    length: { type: 'number', description: 'Digest length in bytes; 0 means the usual size (32 for BLAKE3 and BLAKE2s, 64 for BLAKE2b). BLAKE3 can give up to 1024 bytes, BLAKE2b up to 64 and BLAKE2s up to 32.', default: 0 },
    bytes: { ...bytesParam, description: 'How the input is written: text (its UTF-8 bytes) or hex.' },
    key: { type: 'string', description: 'Optional key for a keyed hash (a MAC), as UTF-8 text or hex, see keyEncoding. BLAKE3 needs exactly 32 bytes; BLAKE2b takes up to 64 and BLAKE2s up to 32.', default: '', secret: true },
    keyEncoding: { type: 'enum', values: ['utf8', 'hex'], description: 'How the key is written.', default: 'utf8' },
    context: { type: 'string', description: 'BLAKE3 only: a context string for key derivation (derive_key mode), such as "example.com 2025-01-01 session tokens v1". The input is then the key material.', default: '' },
  },
  /** The algorithms' sizes, standards and test vectors, at their usual length, unkeyed (see standards.ts). */
  tables: async (fixed) => (fixed.key || fixed.context || fixed.length ? undefined : (await standards()).digestTables(fixed.algorithm, Object.keys(LIMITS))),
  run({ input, algorithm, length, bytes, key, keyEncoding, context }) {
    const limit = LIMITS[algorithm]!;
    const size = length === 0 ? limit.default : length;
    if (!Number.isInteger(size) || size < 1 || size > limit.max) throw new ToolError(`length must be a whole number from 1 to ${limit.max} for ${algorithm} (or 0 for ${limit.default})`);
    const data = plainBytes(input, bytes);
    const keyBytes = key === '' ? new Uint8Array(0) : keyEncoding === 'hex' ? plainBytes(key, 'hex') : utf8(key);
    if (keyBytes.length > limit.key || (algorithm === 'BLAKE3' && keyBytes.length && keyBytes.length !== 32)) {
      throw new ToolError(algorithm === 'BLAKE3' ? `A BLAKE3 key must be exactly 32 bytes; this one is ${keyBytes.length}` : `A ${algorithm} key may be at most ${limit.key} bytes; this one is ${keyBytes.length}`);
    }
    if (context && algorithm !== 'BLAKE3') throw new ToolError('context is for BLAKE3 key derivation only');
    if (context && keyBytes.length) throw new ToolError('Use either key (keyed hash) or context (key derivation), not both');
    let digest: Uint8Array;
    let mode = 'hash';
    if (algorithm === 'BLAKE3') {
      digest = blake3(data, size, keyBytes.length ? { key: keyBytes } : context ? { context } : {});
      mode = keyBytes.length ? 'keyed_hash' : context ? 'derive_key' : 'hash';
    } else {
      digest = (algorithm === 'BLAKE2b' ? blake2b : blake2s)(data, size, keyBytes);
      if (keyBytes.length) mode = 'keyed';
    }
    const hex = toHex(digest);
    return { text: hex, data: { algorithm, mode, length: size, hex } };
  },
};
