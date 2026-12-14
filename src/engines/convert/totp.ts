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

const URI_ALGORITHMS: Record<string, string> = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA512: 'SHA-512' };

/** The settings in an otpauth://totp/ link (Google's Key Uri Format); a missing one takes the format's default. */
function fromUri(raw: string) {
  let uri: URL;
  try { uri = new URL(raw); } catch { throw new ToolError('The otpauth:// link is malformed'); }
  if (uri.host.toLowerCase() === 'hotp') throw new ToolError('This is an otpauth://hotp/ link, for counter-based codes; this tool makes time-based (TOTP) codes');
  if (uri.host.toLowerCase() !== 'totp') throw new ToolError('An otpauth link must start otpauth://totp/');
  const get = (name: string) => uri.searchParams.get(name) ?? undefined;
  const secret = get('secret');
  if (!secret) throw new ToolError('The otpauth:// link has no secret= parameter');
  const name = (get('algorithm') ?? 'SHA1').toUpperCase().replace('-', '');
  const algorithm = URI_ALGORITHMS[name];
  if (!algorithm) throw new ToolError(`The otpauth:// link asks for algorithm ${get('algorithm')}; SHA1, SHA256 and SHA512 are supported`);
  const number = (key: string, fallback: number) => {
    const text = get(key);
    if (text === undefined) return fallback;
    if (!/^\d+$/.test(text)) throw new ToolError(`The otpauth:// link's ${key} must be a whole number, not "${text}"`);
    return Number(text);
  };
  return { secret, secretFormat: 'base32', algorithm, digits: number('digits', 6), period: number('period', 30) };
}

export const totp: Engine = {
  id: 'totp',
  params: {
    secret: { type: 'string', description: 'The shared secret, as shown when two-factor login was set up (Base32 unless secretFormat says otherwise), or the whole otpauth://totp/ link from the set-up QR code, whose algorithm, digits and period then apply.', required: true, secret: true },
    secretFormat: { type: 'enum', values: ['base32', 'hex'], description: 'Encoding of the secret.', default: 'base32' },
    algorithm: { type: 'enum', values: ['SHA-1', 'SHA-256', 'SHA-512'], description: 'HMAC hash; almost every service uses SHA-1.', default: 'SHA-1' },
    digits: { type: 'number', description: 'Code length (6-8).', default: 6 },
    period: { type: 'number', description: 'Seconds each code is valid for.', default: 30 },
    time: { type: 'number', description: 'Unix time in seconds to compute the code for; omit for the current time.' },
  },
  async run(args) {
    // A pasted otpauth:// link carries its own settings, which take the place of the options.
    const { secret, secretFormat, algorithm, digits, period } = /^otpauth:/i.test(String(args.secret).trim()) ? fromUri(String(args.secret).trim()) : args;
    const { time } = args;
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
    // Clock times rather than "N seconds left", which would be stale a moment later.
    const clock = (seconds: number) => new Date(seconds * 1000).toISOString().slice(period >= 3600 ? 0 : 11, 19).replace('T', ' ');
    return {
      text: code,
      note: `Valid from ${clock(counter * period)} to ${clock(validUntil)} UTC (${secondsRemaining} second${secondsRemaining === 1 ? '' : 's'} left when made).`,
      data: { code, counter, validFrom: counter * period, validUntil, secondsRemaining, algorithm, digits, period },
    };
  },
};
