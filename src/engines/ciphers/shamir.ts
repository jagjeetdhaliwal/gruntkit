import { ToolError, type Engine } from '../../registry.ts';
import { byteSource } from '../payloads/bytes.ts';

// Shamir's secret sharing over GF(2^8) with the AES polynomial x^8 + x^4 + x^3 + x + 1.
// Each byte of the secret is the constant term of its own random polynomial of
// degree threshold - 1; share n holds every polynomial's value at x = n.
// Shares are written "n-hex": the x value, a dash, then one byte per secret byte.

const EXP = new Uint8Array(510);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    // Multiply by the generator 3: x * 2 xor x.
    x ^= (x << 1) ^ (x & 0x80 ? 0x11b : 0);
    x &= 0xff;
  }
  for (let i = 255; i < 510; i++) EXP[i] = EXP[i - 255]!;
}

const mul = (a: number, b: number) => (a === 0 || b === 0 ? 0 : EXP[LOG[a]! + LOG[b]!]!);
const div = (a: number, b: number) => (a === 0 ? 0 : EXP[LOG[a]! + 255 - LOG[b]!]!);

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

export function splitSecret(secret: Uint8Array, shares: number, threshold: number, random: (n: number) => Uint8Array): Uint8Array[] {
  const out = Array.from({ length: shares }, () => new Uint8Array(secret.length));
  for (let i = 0; i < secret.length; i++) {
    const coefficients = [secret[i]!, ...random(threshold - 1)];
    for (let s = 0; s < shares; s++) {
      const x = s + 1;
      // Horner's rule from the highest coefficient down.
      let y = 0;
      for (let c = coefficients.length - 1; c >= 0; c--) y = mul(y, x) ^ coefficients[c]!;
      out[s]![i] = y;
    }
  }
  return out;
}

export function combineShares(points: { x: number; bytes: Uint8Array }[]): Uint8Array {
  const length = points[0]!.bytes.length;
  const secret = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    let value = 0;
    for (const [j, pj] of points.entries()) {
      // Lagrange basis at 0: product of x_m / (x_m - x_j); subtraction is xor.
      let basis = 1;
      for (const [m, pm] of points.entries()) if (m !== j) basis = mul(basis, div(pm.x, pm.x ^ pj.x));
      value ^= mul(pj.bytes[i]!, basis);
    }
    secret[i] = value;
  }
  return secret;
}

export const shamir: Engine = {
  id: 'shamir',
  params: {
    mode: { type: 'enum', values: ['split', 'combine'], description: 'split a secret into shares, or combine shares to get it back.', default: 'split' },
    input: { type: 'text', description: 'split: the secret. combine: the shares, one per line, each written "n-hex" as split gives them.', required: true, secret: true },
    shares: { type: 'number', description: 'split: how many shares to make (2-255).', default: 5 },
    threshold: { type: 'number', description: 'split: how many shares are needed to recover the secret (2 up to shares). Fewer reveal nothing about it.', default: 3 },
    secretFormat: { type: 'enum', values: ['text', 'hex'], description: 'Whether the secret is UTF-8 text or hex bytes (such as a key). combine returns it the same way.', default: 'text' },
    seed: { type: 'string', description: 'Only for tests: makes the random coefficients repeatable, so anyone who knows the seed can recover the secret from one share. Leave empty.', default: '', agentOnly: true },
  },
  run({ mode, input, shares, threshold, secretFormat, seed }) {
    if (mode === 'split') {
      if (!Number.isInteger(shares) || shares < 2 || shares > 255) throw new ToolError('shares must be a whole number from 2 to 255');
      if (!Number.isInteger(threshold) || threshold < 2 || threshold > shares) throw new ToolError(`threshold must be a whole number from 2 to ${shares}`);
      let secret: Uint8Array;
      if (secretFormat === 'hex') {
        const clean = String(input).replace(/\s+/g, '');
        if (!/^(?:[0-9a-f]{2})+$/i.test(clean)) throw new ToolError('The secret is not hex: use pairs of 0-9 and a-f');
        secret = Uint8Array.from(clean.match(/../g)!, (p) => parseInt(p, 16));
      } else secret = new TextEncoder().encode(input);
      if (secret.length === 0) throw new ToolError('The secret is empty');
      if (secret.length > 65536) throw new ToolError('The secret is longer than 64 KiB; split a key that encrypts it instead');
      const parts = splitSecret(secret, shares, threshold, byteSource(seed));
      const lines = parts.map((bytes, i) => `${i + 1}-${hex(bytes)}`);
      return {
        text: `${lines.join('\n')}\n\nAny ${threshold} of these ${shares} shares recover the secret; ${threshold - 1} or fewer reveal nothing about it.`,
        data: { shares: lines, threshold, total: shares, secretBytes: secret.length, seeded: String(seed) !== '' },
        ...(String(seed) !== '' ? { note: 'Seeded: NOT secure. Anyone who knows the seed can recover the secret from a single share; leave seed empty for real secrets.' } : {}),
      };
    }
    const lines = String(input).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const points = lines.map((line) => {
      const match = /^(\d{1,3})-((?:[0-9a-f]{2})+)$/i.exec(line);
      if (!match) throw new ToolError(`"${line.slice(0, 40)}" is not a share; each line should look like 1-a3f09c...`);
      const x = Number(match[1]);
      if (x < 1 || x > 255) throw new ToolError(`Share number ${x} is outside 1-255`);
      return { x, bytes: Uint8Array.from(match[2]!.match(/../g)!, (p) => parseInt(p, 16)) };
    });
    if (points.length < 2) throw new ToolError('Give at least two shares, one per line');
    if (new Set(points.map((p) => p.x)).size !== points.length) throw new ToolError('Two lines carry the same share number');
    if (new Set(points.map((p) => p.bytes.length)).size !== 1) throw new ToolError('The shares have different lengths, so they do not belong to the same secret');
    const secret = combineShares(points);
    let text: string;
    if (secretFormat === 'hex') text = hex(secret);
    else {
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(secret); }
      catch { throw new ToolError(`The result is not UTF-8 text (hex ${hex(secret).slice(0, 32)}...): too few shares, shares from different secrets, or a hex secret (set secretFormat to hex)`); }
    }
    return { text, data: { sharesUsed: points.map((p) => p.x), secretBytes: secret.length, hex: hex(secret) } };
  },
};
