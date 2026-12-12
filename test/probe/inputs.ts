// Turns case arguments into real values: fixtures, built files, cut or corrupted fixtures, long strings.
import { fixtures } from '../../src/examples/fixtures.ts';
import type { Platform } from '../../src/platform.ts';
import type { FileData } from '../../src/registry.ts';

interface FileSpec { name: string; type?: string; text?: string; base64?: string; hex?: string; random?: number; seed?: number }
interface FromFixture { fromFixture: string; truncate?: number; keepBytes?: number; corrupt?: { seed?: number; bytes: number }; rename?: string; type?: string }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A small seeded generator, so random inputs are the same on every run. */
export function seeded(seed = 1): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13; state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5; state >>>= 0;
    return state / 0x100000000;
  };
}

const TYPES: Record<string, string> = {
  csv: 'text/csv', json: 'application/json', txt: 'text/plain', pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', zip: 'application/zip', mp3: 'audio/mpeg', wav: 'audio/wav', mp4: 'video/mp4', html: 'text/html', xml: 'application/xml',
};
const typeOf = (name: string) => TYPES[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';

async function fixture(name: string, platform: Platform): Promise<FileData> {
  const make = fixtures[name];
  if (!make) throw new Error(`unknown fixture "${name}"`);
  return make(platform);
}

function buildFile(spec: FileSpec): FileData {
  let bytes: Uint8Array;
  if (spec.text !== undefined) bytes = new TextEncoder().encode(spec.text);
  else if (spec.base64 !== undefined) bytes = Uint8Array.from(atob(spec.base64), (ch) => ch.charCodeAt(0));
  else if (spec.hex !== undefined) bytes = Uint8Array.from(spec.hex.replace(/\s+/g, '').match(/../g) ?? [], (pair) => parseInt(pair, 16));
  else if (spec.random !== undefined) {
    const next = seeded(spec.seed);
    bytes = Uint8Array.from({ length: spec.random }, () => Math.floor(next() * 256));
  } else bytes = new Uint8Array(0);
  return { name: spec.name, type: spec.type ?? typeOf(spec.name), bytes };
}

async function fromFixture(spec: FromFixture, platform: Platform): Promise<FileData> {
  const base = await fixture(spec.fromFixture, platform);
  let bytes = base.bytes.slice();
  if (spec.truncate !== undefined) bytes = bytes.slice(0, Math.floor(bytes.length * spec.truncate));
  if (spec.keepBytes !== undefined) bytes = bytes.slice(0, spec.keepBytes);
  if (spec.corrupt && bytes.length > 0) {
    const next = seeded(spec.corrupt.seed);
    // Leave the first 16 bytes (the signature) so the file still looks like what it claims to be.
    const from = Math.min(16, bytes.length - 1);
    for (let i = 0; i < spec.corrupt.bytes; i++) bytes[from + Math.floor(next() * (bytes.length - from))] = Math.floor(next() * 256);
  }
  const name = spec.rename ?? base.name;
  return { name, type: spec.type ?? (spec.rename ? typeOf(name) : base.type), bytes };
}

async function one(value: unknown, platform: Platform): Promise<unknown> {
  if (Array.isArray(value)) return Promise.all(value.map((item) => one(item, platform)));
  if (!isObject(value)) return value;
  if (typeof value.fixture === 'string' && Object.keys(value).length === 1) return fixture(value.fixture, platform);
  if (isObject(value.file) && typeof value.file.name === 'string') return buildFile(value.file as unknown as FileSpec);
  if (typeof value.fromFixture === 'string') return fromFixture(value as unknown as FromFixture, platform);
  if (typeof value.repeat === 'string' && typeof value.times === 'number') return value.repeat.repeat(value.times);
  return value;
}

/** Every argument with its builders replaced by real values. */
export async function buildArgs(args: Record<string, unknown>, platform: Platform): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) out[key] = await one(value, platform);
  return out;
}
