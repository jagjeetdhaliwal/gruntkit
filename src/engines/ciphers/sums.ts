import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { md5 } from '../developer/crypto.ts';
import { buffer, toHex } from '../files/util.ts';

// SHA256SUMS-style checksum lists, as sha256sum and friends write and check them:
// "<hex>  <name>" per line (two spaces, or " *" for binary mode), or the BSD
// "SHA256 (name) = <hex>" form that shasum --tag and macOS write.

const ALGORITHMS = ['SHA-256', 'SHA-512', 'SHA-384', 'SHA-1', 'MD5'] as const;
const HEX_LENGTH: Record<string, number> = { 'MD5': 32, 'SHA-1': 40, 'SHA-256': 64, 'SHA-384': 96, 'SHA-512': 128 };
const BSD_NAME: Record<string, string> = { 'MD5': 'MD5', 'SHA-1': 'SHA1', 'SHA-256': 'SHA256', 'SHA-384': 'SHA384', 'SHA-512': 'SHA512' };
const FILE_NAME: Record<string, string> = { 'MD5': 'MD5SUMS', 'SHA-1': 'SHA1SUMS', 'SHA-256': 'SHA256SUMS', 'SHA-384': 'SHA384SUMS', 'SHA-512': 'SHA512SUMS' };

async function digest(algorithm: string, bytes: Uint8Array): Promise<string> {
  if (algorithm === 'MD5') return toHex(md5(bytes));
  return toHex(new Uint8Array(await crypto.subtle.digest(algorithm, buffer(bytes))));
}

interface Line { hex: string; name: string; algorithm: string }

/**
 * The lines to read, with their line numbers. In a PGP clear-signed list (RFC 4880
 * section 7) only the signed text counts: the armor headers ("Hash: ...") and the
 * signature block are skipped, and dash-escaped lines ("- text") are unescaped.
 */
function sumsLines(text: string): { n: number; raw: string }[] {
  const all = text.split(/\r?\n/).map((raw, n) => ({ n, raw }));
  const begin = all.findIndex((l) => l.raw.trim() === '-----BEGIN PGP SIGNED MESSAGE-----');
  if (begin < 0) return all;
  let i = begin + 1;
  while (i < all.length && all[i]!.raw.trim() !== '') i++; // armor headers end at the first blank line
  const out: { n: number; raw: string }[] = [];
  for (i++; i < all.length; i++) {
    const { n, raw } = all[i]!;
    if (raw.trim() === '-----BEGIN PGP SIGNATURE-----') break;
    out.push({ n, raw: raw.startsWith('- ') ? raw.slice(2) : raw });
  }
  return out;
}

function parseSums(text: string): Line[] {
  const out: Line[] = [];
  for (const { n, raw } of sumsLines(text)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#') || line.startsWith('-----') || /^Hash: /.test(line)) continue;
    const bsd = /^(MD5|SHA1|SHA256|SHA384|SHA512) \((.+)\) = ([0-9a-fA-F]+)$/.exec(line);
    if (bsd) {
      const algorithm = Object.keys(BSD_NAME).find((k) => BSD_NAME[k] === bsd[1])!;
      out.push({ hex: bsd[3]!.toLowerCase(), name: bsd[2]!, algorithm });
      continue;
    }
    const gnu = /^\\?([0-9a-fA-F]+) [ *](.+)$/.exec(line);
    if (!gnu) throw new ToolError(`Line ${n + 1} is not a checksum line: "${line.slice(0, 60)}"`);
    const algorithm = Object.keys(HEX_LENGTH).find((k) => HEX_LENGTH[k] === gnu[1]!.length);
    if (!algorithm) throw new ToolError(`Line ${n + 1}: a ${gnu[1]!.length}-digit checksum is not MD5, SHA-1, SHA-256, SHA-384 or SHA-512`);
    out.push({ hex: gnu[1]!.toLowerCase(), name: gnu[2]!, algorithm });
  }
  return out;
}

const SIGNATURE_UNCHECKED = 'The list is PGP-signed, but its signature was NOT checked: anyone could have edited it. Check it first with PGP Sign and Verify (pgp-verify) and the publisher\'s public key.';

const baseName = (name: string) => name.replace(/^\.\//, '').replace(/^.*[\\/]/, '');

export const checksumList: Engine = {
  id: 'checksum-list',
  outputsFiles: true,
  params: {
    inputs: { type: 'file', multiple: true, description: 'The files to list or check.', required: true },
    mode: { type: 'enum', values: ['create', 'verify'], description: 'create writes a checksum list for the files; verify checks them against a list you paste.', default: 'create' },
    sums: { type: 'text', description: 'verify: the contents of SHA256SUMS (or MD5SUMS, SHA512SUMS, or BSD-style "SHA256 (file) = ..." lines). A PGP-signed list is read too; its signature is not checked.', default: '' },
    algorithm: { type: 'enum', values: ALGORITHMS, description: 'create: the hash to use. verify takes each line\'s hash from its length or tag.', default: 'SHA-256' },
    style: { type: 'enum', values: ['gnu', 'bsd'], description: 'create: gnu writes "hash  name" (sha256sum); bsd writes "SHA256 (name) = hash" (shasum --tag, macOS).', default: 'gnu', valueLabels: { gnu: 'GNU (sha256sum)', bsd: 'BSD (shasum --tag)' } },
  },
  async run({ inputs, mode, sums, algorithm, style }) {
    const files = inputs as FileData[];
    if (mode === 'create') {
      const sorted = [...files].sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
      const rows: { name: string; hex: string }[] = [];
      for (const file of sorted) rows.push({ name: file.name, hex: await digest(algorithm, file.bytes) });
      const text = rows.map((r) => (style === 'bsd' ? `${BSD_NAME[algorithm]} (${r.name}) = ${r.hex}` : `${r.hex}  ${r.name}`)).join('\n');
      return { text, data: { algorithm, files: rows }, files: [{ name: FILE_NAME[algorithm]!, type: 'text/plain', bytes: new TextEncoder().encode(`${text}\n`) }] };
    }
    const lines = parseSums(String(sums));
    const signed = /^-----BEGIN PGP SIGNED MESSAGE-----\s*$/m.test(String(sums));
    if (lines.length === 0) throw new ToolError('Paste the checksum list to verify against');
    const byName = new Map(files.map((f) => [baseName(f.name), f]));
    const results: { name: string; status: 'OK' | 'FAILED' | 'MISSING'; algorithm: string }[] = [];
    for (const line of lines) {
      const file = byName.get(baseName(line.name));
      if (!file) { results.push({ name: line.name, status: 'MISSING', algorithm: line.algorithm }); continue; }
      const actual = await digest(line.algorithm, file.bytes);
      results.push({ name: line.name, status: actual === line.hex ? 'OK' : 'FAILED', algorithm: line.algorithm });
    }
    const listed = new Set(lines.map((l) => baseName(l.name)));
    const unlisted = files.filter((f) => !listed.has(baseName(f.name))).map((f) => f.name);
    const failed = results.filter((r) => r.status === 'FAILED').length;
    const ok = results.filter((r) => r.status === 'OK').length;
    const missing = results.filter((r) => r.status === 'MISSING').length;
    const summary = failed ? `WARNING: ${failed} computed checksum${failed === 1 ? '' : 's'} did NOT match` : ok ? `All ${ok} checked file${ok === 1 ? '' : 's'} match` : 'None of the listed files were given';
    const text = [
      ...results.filter((r) => r.status !== 'MISSING').map((r) => `${r.name}: ${r.status}`),
      '',
      summary + (missing ? `; ${missing} listed file${missing === 1 ? ' was' : 's were'} not given` : '') + (unlisted.length ? `; not in the list: ${unlisted.join(', ')}` : ''),
      // A match only shows the files agree with the list; the signature is what shows the list is the publisher's.
      ...(signed ? ['', SIGNATURE_UNCHECKED] : []),
    ].join('\n').replace(/^\n/, '');
    return { text, data: { ok, failed, missing, unlisted, results, allMatch: failed === 0 && ok > 0, pgpSigned: signed, signatureChecked: false } };
  },
};
