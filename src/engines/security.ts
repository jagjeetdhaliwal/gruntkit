import { ToolError, type Engine } from '../registry.ts';

export const hash: Engine = {
  id: 'hash',
  params: {
    input: { type: 'text', description: 'Text to hash (as UTF-8 bytes).', required: true },
    algorithm: { type: 'enum', values: ['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512'], description: 'Hash algorithm.', default: 'SHA-256' },
  },
  async run({ input, algorithm }) {
    const digest = await crypto.subtle.digest(algorithm, new TextEncoder().encode(input));
    const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    return { text: hex, data: { algorithm, hex } };
  },
};

/** Uniform random index below `limit`, without modulo bias. */
function randomIndex(limit: number): number {
  const ceiling = Math.floor(0x100000000 / limit) * limit;
  const buffer = new Uint32Array(1);
  do crypto.getRandomValues(buffer); while (buffer[0]! >= ceiling);
  return buffer[0]! % limit;
}

export const password: Engine = {
  id: 'password',
  params: {
    length: { type: 'number', description: 'Characters per password (4-256).', default: 20 },
    count: { type: 'number', description: 'How many to generate (1-100).', default: 1 },
    symbols: { type: 'boolean', description: 'Include punctuation.', default: true },
  },
  run({ length, count, symbols }) {
    if (!Number.isInteger(length) || length < 4 || length > 256) throw new ToolError('length must be a whole number from 4 to 256');
    if (!Number.isInteger(count) || count < 1 || count > 100) throw new ToolError('count must be a whole number from 1 to 100');
    const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789' + (symbols ? '!@#$%^&*-_=+?' : '');
    const passwords = Array.from({ length: count }, () =>
      Array.from({ length }, () => alphabet[randomIndex(alphabet.length)]).join(''),
    );
    return { text: passwords.join('\n'), data: { passwords } };
  },
};

export const uuid: Engine = {
  id: 'uuid',
  params: { count: { type: 'number', description: 'How many UUIDs to generate (1-1000).', default: 1 } },
  run({ count }) {
    if (!Number.isInteger(count) || count < 1 || count > 1000) throw new ToolError('count must be a whole number from 1 to 1000');
    const uuids = Array.from({ length: count }, () => crypto.randomUUID());
    return { text: uuids.join('\n'), data: { uuids } };
  },
};

function decodeSegment(segment: string, label: string): unknown {
  try {
    const binary = atob(segment.replaceAll('-', '+').replaceAll('_', '/').padEnd(Math.ceil(segment.length / 4) * 4, '='));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (ch) => ch.charCodeAt(0))));
  } catch {
    throw new ToolError(`The token's ${label} is not Base64URL-encoded JSON`);
  }
}

export const jwt: Engine = {
  id: 'jwt',
  params: { input: { type: 'text', description: 'The JWT. The signature is NOT verified.', required: true } },
  run({ input }) {
    const parts = input.trim().replace(/^Bearer\s+/i, '').split('.');
    if (parts.length !== 3) throw new ToolError('A JWT has three dot-separated parts');
    const header = decodeSegment(parts[0]!, 'header');
    const payload = decodeSegment(parts[1]!, 'payload') as Record<string, unknown>;
    const data: Record<string, unknown> = { header, payload, signatureVerified: false };
    for (const claim of ['iat', 'nbf', 'exp'] as const) {
      const seconds = payload?.[claim];
      if (typeof seconds !== 'number') continue;
      // A Date reaches 8.64e15 ms either side of 1970 (years -271821 to 275760); past that there is no date to show.
      const date = new Date(seconds * 1000);
      data[`${claim}Date`] = Number.isNaN(date.getTime())
        ? `out of range: ${seconds} seconds is beyond the dates that can be shown (8,640,000,000,000 seconds either side of 1970, about year 275760)`
        : date.toISOString();
    }
    if (typeof payload?.exp === 'number') data.expired = payload.exp * 1000 < Date.now();
    return { text: JSON.stringify(data, null, 2), data };
  },
};
