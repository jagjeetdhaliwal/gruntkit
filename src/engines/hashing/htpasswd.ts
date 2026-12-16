import { ToolError, type Engine } from '../../registry.ts';
import { toBase64 } from '../convert/bytes.ts';
import { md5 } from '../developer/crypto.ts';
import { utf8 } from '../developer/util.ts';
import { bcrypt, randomBcryptSalt } from './bcrypt.ts';

// Apache .htpasswd lines: bcrypt ($2y$), Apache's MD5 crypt ($apr1$) and unsalted SHA-1 ({SHA}).

const ITOA64 = './0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

/** The MD5-based crypt of FreeBSD (Poul-Henning Kamp) with Apache's "$apr1$" magic. */
export function apr1(password: string, salt: string): string {
  if (!/^[./0-9A-Za-z]{1,8}$/.test(salt)) throw new ToolError('An apr1 salt is 1 to 8 characters from ./0-9A-Za-z');
  const pw = utf8(password);
  const s = utf8(salt);
  const magic = utf8('$apr1$');
  let final = md5(concat(pw, s, pw));
  const parts: Uint8Array[] = [pw, magic, s];
  for (let left = pw.length; left > 0; left -= 16) parts.push(final.subarray(0, Math.min(16, left)));
  for (let i = pw.length; i; i >>= 1) parts.push(i & 1 ? Uint8Array.of(0) : pw.subarray(0, 1));
  final = md5(concat(...parts));
  for (let i = 0; i < 1000; i++) {
    const round: Uint8Array[] = [i & 1 ? pw : final];
    if (i % 3) round.push(s);
    if (i % 7) round.push(pw);
    round.push(i & 1 ? final : pw);
    final = md5(concat(...round));
  }
  const to64 = (value: number, count: number) => {
    let out = '';
    for (let i = 0; i < count; i++) { out += ITOA64[value & 0x3f]; value >>>= 6; }
    return out;
  };
  const f = final;
  const encoded = to64((f[0]! << 16) | (f[6]! << 8) | f[12]!, 4) + to64((f[1]! << 16) | (f[7]! << 8) | f[13]!, 4)
    + to64((f[2]! << 16) | (f[8]! << 8) | f[14]!, 4) + to64((f[3]! << 16) | (f[9]! << 8) | f[15]!, 4)
    + to64((f[4]! << 16) | (f[10]! << 8) | f[5]!, 4) + to64(f[11]!, 2);
  return `$apr1$${salt}$${encoded}`;
}

async function sha1Hash(password: string): Promise<string> {
  return `{SHA}${toBase64(new Uint8Array(await crypto.subtle.digest('SHA-1', utf8(password))))}`;
}

const randomApr1Salt = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => ITOA64[b & 63]).join('');

async function check(password: string, stored: string): Promise<{ match: boolean; algorithm: string }> {
  const hash = stored.includes(':') && !stored.startsWith('$') && !stored.startsWith('{') ? stored.slice(stored.indexOf(':') + 1) : stored;
  let match: RegExpExecArray | null;
  if ((match = /^\$(2[aby])\$(\d\d)\$([./A-Za-z0-9]{22})[./A-Za-z0-9]{31}$/.exec(hash))) return { match: bcrypt(password, Number(match[2]), match[3]!, match[1]) === hash, algorithm: 'bcrypt' };
  if ((match = /^\$apr1\$([^$]{1,8})\$[./0-9A-Za-z]{22}$/.exec(hash))) return { match: apr1(password, match[1]!) === hash, algorithm: 'apr1' };
  if (hash.startsWith('{SHA}')) return { match: (await sha1Hash(password)) === hash, algorithm: 'sha1' };
  throw new ToolError('verify must be an .htpasswd line or hash in bcrypt ($2y$), apr1 ($apr1$) or {SHA} form; crypt() and plain-text entries are not supported');
}

export const htpasswd: Engine = {
  id: 'htpasswd',
  params: {
    username: { type: 'string', description: 'The user name. It may not contain a colon or a line break.', required: true },
    password: { type: 'string', description: 'The password. It is hashed where the tool runs and is not stored or sent anywhere. For bcrypt it may be at most 72 bytes as UTF-8, since bcrypt ignores the rest.', required: true, secret: true },
    algorithm: { type: 'enum', values: ['bcrypt', 'apr1', 'sha1'], description: 'bcrypt (htpasswd -B, recommended), apr1 (Apache MD5, htpasswd -m) or sha1 ({SHA}, unsalted, htpasswd -s; avoid).', default: 'bcrypt', valueLabels: { bcrypt: 'bcrypt (recommended)', apr1: 'apr1 (Apache MD5)', sha1: 'SHA-1 (unsalted, avoid)' } },
    cost: { type: 'number', description: 'bcrypt cost (4-17): each step doubles the work. htpasswd uses 5 by default; 10 or more is better.', default: 10 },
    salt: { type: 'string', description: 'Salt to use instead of a random one, to reproduce a hash: 22 characters for bcrypt, up to 8 for apr1.', default: '' },
    verify: { type: 'string', description: 'An existing .htpasswd line or hash: the tool then checks the password against it instead of making a new one.', default: '' },
  },
  async run({ username, password, algorithm, cost, salt, verify }) {
    if (String(verify).trim()) {
      const line = String(verify).trim();
      const result = await check(password, line);
      const user = line.includes(':') && !line.startsWith('$') ? line.slice(0, line.indexOf(':')) : '';
      if (user && username && user !== username) throw new ToolError(`The line is for user "${user}", not "${username}"`);
      // A hash made elsewhere (Apache's htpasswd cuts silently) may come from a longer password, so check it, but say so.
      const cut = result.algorithm === 'bcrypt' && utf8(password).length > 72;
      const text = result.match
        ? cut ? 'match on the first 72 bytes: bcrypt ignores the rest of the password, so any password that starts with the same 72 bytes also matches' : 'match: the password is correct'
        : 'no match: the password is wrong';
      return { text, data: { ...result, ...(cut ? { onlyFirst72Bytes: true } : {}) } };
    }
    if (username === '' || /[:\r\n]/.test(username)) throw new ToolError('username must be non-empty and may not contain a colon or a line break');
    if (algorithm === 'bcrypt' && (!Number.isInteger(cost) || cost < 4 || cost > 17)) throw new ToolError('cost must be a whole number from 4 to 17');
    const warnings: string[] = [];
    let hash: string;
    if (algorithm === 'bcrypt') {
      const bytes = utf8(password).length;
      if (bytes > 72) throw new ToolError(`The password is ${bytes} bytes as UTF-8, but bcrypt uses only the first 72 and ignores the rest, so anything starting with the same 72 bytes would also be accepted; use a shorter password (72 bytes is 72 plain letters, but fewer accented letters, CJK characters or emoji), or apr1`);
      hash = bcrypt(password, cost, salt || randomBcryptSalt());
    } else if (algorithm === 'apr1') {
      hash = apr1(password, salt || randomApr1Salt());
    } else {
      if (salt) throw new ToolError('{SHA} hashes are unsalted; leave salt empty');
      warnings.push('{SHA} is unsalted SHA-1, so equal passwords give equal hashes; prefer bcrypt');
      hash = await sha1Hash(password);
    }
    const line = `${username}:${hash}`;
    return { text: line, data: { line, hash, algorithm, warnings } };
  },
};
