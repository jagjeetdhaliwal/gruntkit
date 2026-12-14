import { ToolError, type Engine } from '../../registry.ts';
import { fromBase32 } from '../convert/bytes.ts';
import { encodeQr, qrSvg, type EccLevel } from '../design/qr.ts';
import { encodeComponent } from '../uri.ts';

// The otpauth:// URI that authenticator apps scan (Google's Key Uri Format),
// drawn as a QR code. Useful to move a two-factor secret to a new phone or app
// from the Base32 key a service showed, or to re-draw a URI you saved.

const WARNING = 'Anyone who scans this code can make your login codes. Do not share or store the image.';

/** "Example Co: ada@example.com (TOTP, 6 digits, every 30 seconds)": what the URI holds, without its secret. */
function describe(uri: string): string {
  let url: URL;
  try { url = new URL(uri); } catch { return '2FA code'; }
  const kind = url.host.toLowerCase();
  const decode = (text: string) => { try { return decodeURIComponent(text); } catch { return text; } };
  const label = decode(url.pathname.replace(/^\//, ''));
  const colon = label.indexOf(':');
  const issuer = url.searchParams.get('issuer') ?? (colon >= 0 ? label.slice(0, colon) : '');
  const account = (colon >= 0 ? label.slice(colon + 1) : label).trim();
  const name = [issuer, account].filter(Boolean).join(': ') || '(no name)';
  const digits = url.searchParams.get('digits') ?? '6';
  const algorithm = url.searchParams.get('algorithm') ?? 'SHA1';
  const timing = kind === 'hotp' ? `counter from ${url.searchParams.get('counter') ?? '0'}` : `every ${url.searchParams.get('period') ?? '30'} seconds`;
  return `${name} (${kind.toUpperCase()}, ${digits} digits, ${timing}, ${algorithm})`;
}

export const otpauthQr: Engine = {
  id: 'otpauth-qr',
  outputsFiles: true,
  params: {
    secret: { type: 'string', description: 'The Base32 secret the service gave you (spaces and lower case are fine), or a whole otpauth:// URI to re-draw.', required: true, secret: true },
    account: { type: 'string', description: 'Account name shown in the app, usually your email or user name.', default: '' },
    issuer: { type: 'string', description: 'Service name shown in the app, such as GitHub.', default: '' },
    type: { type: 'enum', values: ['totp', 'hotp'], description: 'totp: time-based codes (almost every service). hotp: counter-based.', default: 'totp' },
    algorithm: { type: 'enum', values: ['SHA1', 'SHA256', 'SHA512'], description: 'HMAC hash; leave at SHA1 unless the service says otherwise (many apps ignore other values).', default: 'SHA1' },
    digits: { type: 'number', description: 'Code length, 6 or 8.', default: 6 },
    period: { type: 'number', description: 'totp: seconds each code lasts.', default: 30 },
    counter: { type: 'number', description: 'hotp: the starting counter.', default: 0 },
    scale: { type: 'number', description: 'Pixels per QR module in the SVG (1-100).', default: 6 },
  },
  run(args) {
    let uri: string;
    const raw = String(args.secret).trim();
    if (/^otpauth:\/\//i.test(raw)) {
      let parsed: URL;
      try { parsed = new URL(raw); } catch { throw new ToolError('The otpauth:// URI is malformed'); }
      const secret = parsed.searchParams.get('secret');
      if (!secret) throw new ToolError('The otpauth:// URI has no secret parameter');
      fromBase32(secret);
      uri = raw;
    } else {
      const secret = raw.replace(/[\s-]+/g, '').toUpperCase().replace(/=+$/, '');
      if (!/^[A-Z2-7]+$/.test(secret)) throw new ToolError('The secret must be Base32: letters A-Z and digits 2-7');
      if (fromBase32(secret).length < 10) throw new ToolError('The secret is shorter than 80 bits (16 Base32 characters); check you copied all of it');
      if (![6, 7, 8].includes(args.digits)) throw new ToolError('digits must be 6, 7 or 8');
      const account = String(args.account).trim();
      const issuer = String(args.issuer).trim();
      if (account === '' && issuer === '') throw new ToolError('Give an account name or an issuer, so the code can be told apart in the app');
      if (issuer.includes(':') || account.includes(':')) throw new ToolError('The account and issuer must not contain a colon');
      const enc = (text: string, what: string) => encodeComponent(text, what);
      const label = issuer ? `${enc(issuer, 'The issuer')}:${enc(account, 'The account')}` : enc(account, 'The account');
      const params = [`secret=${secret}`];
      if (issuer) params.push(`issuer=${enc(issuer, 'The issuer')}`);
      if (args.algorithm !== 'SHA1') params.push(`algorithm=${args.algorithm}`);
      if (args.digits !== 6) params.push(`digits=${args.digits}`);
      if (args.type === 'totp' && args.period !== 30) {
        if (!Number.isInteger(args.period) || args.period < 1) throw new ToolError('period must be a whole number of seconds');
        params.push(`period=${args.period}`);
      }
      if (args.type === 'hotp') {
        if (!Number.isInteger(args.counter) || args.counter < 0) throw new ToolError('counter must be a whole number, 0 or more');
        params.push(`counter=${args.counter}`);
      }
      uri = `otpauth://${args.type}/${label}?${params.join('&')}`;
    }
    if (!Number.isInteger(args.scale) || args.scale < 1 || args.scale > 100) throw new ToolError('scale must be a whole number from 1 to 100');
    const symbol = encodeQr(new TextEncoder().encode(uri), 'M' as EccLevel);
    const svg = qrSvg(symbol, { scale: args.scale, margin: 4, dark: '#000000', light: '#ffffff' });
    // The text names the account but leaves out the secret; the QR (and data.uri) carry it.
    return {
      text: `QR code for ${describe(uri)}, in otpauth-qr.svg.\n${WARNING}`,
      data: { uri, version: symbol.version, modules: symbol.size, svg },
      files: [{ name: 'otpauth-qr.svg', type: 'image/svg+xml', bytes: new TextEncoder().encode(svg) }],
      note: WARNING,
    };
  },
};
