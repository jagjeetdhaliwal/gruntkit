import { ToolError, type Engine } from '../../registry.ts';
import { fromBase32, fromHex } from './bytes.ts';

/** RFC 4226 HOTP: HMAC the 8-byte big-endian counter, then dynamic truncation. */
async function hotp(key: Uint8Array<ArrayBuffer>, counter: number, digits: number, hash: string): Promise<string> {
  const message = new Uint8Array(8);
  const view = new DataView(message.buffer);
  view.setUint32(0, Math.floor(counter / 0x100000000));
  view.setUint32(4, counter % 0x100000000);
  const cryptoKey = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, message));
  const offset = mac[mac.length - 1]! & 0x0f;
  const binary = ((mac[offset]! & 0x7f) * 0x1000000) + (mac[offset + 1]! << 16) + (mac[offset + 2]! << 8) + mac[offset + 3]!;
  return String(binary % 10 ** digits).padStart(digits, '0');
}

export const totp: Engine = {
  id: 'totp',
  params: {
    secret: { type: 'string', description: 'The shared secret, as shown when two-factor login was set up (Base32 unless secretFormat says otherwise).', required: true },
    secretFormat: { type: 'enum', values: ['base32', 'hex'], description: 'Encoding of the secret.', default: 'base32' },
    algorithm: { type: 'enum', values: ['SHA-1', 'SHA-256', 'SHA-512'], description: 'HMAC hash; almost every service uses SHA-1.', default: 'SHA-1' },
    digits: { type: 'number', description: 'Code length (6-8).', default: 6 },
    period: { type: 'number', description: 'Seconds each code is valid for.', default: 30 },
    time: { type: 'number', description: 'Unix time in seconds to compute the code for; omit for the current time.' },
  },
  async run({ secret, secretFormat, algorithm, digits, period, time }) {
    if (!Number.isInteger(digits) || digits < 6 || digits > 8) throw new ToolError('digits must be 6, 7 or 8');
    if (!Number.isInteger(period) || period < 1 || period > 86_400) throw new ToolError('period must be a whole number of seconds from 1 to 86400');
    const at = time ?? Date.now() / 1000;
    if (at < 0 || at > 1e14) throw new ToolError('time must be a Unix time in seconds, zero or later');
    const key = secretFormat === 'hex' ? fromHex(secret) : fromBase32(secret);
    if (key.length === 0) throw new ToolError('secret is empty');
    const counter = Math.floor(at / period);
    const code = await hotp(key, counter, digits, algorithm);
    const validUntil = (counter + 1) * period;
    const secondsRemaining = Math.max(1, Math.ceil(validUntil - at));
    return { text: code, data: { code, counter, validFrom: counter * period, validUntil, secondsRemaining, algorithm, digits, period } };
  },
};
