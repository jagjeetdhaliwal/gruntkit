import { ToolError, type Engine } from '../../registry.ts';
import { compareVersions, parseVersion, type Version } from '../developer/git-tools.ts';
import { assertWellFormed } from '../uri.ts';
import { LICENSE_TEXTS } from './license-texts.ts';
import { encodeComponent } from '../uri.ts';

// Project files: LICENSE texts, README badges, npm version ranges and patches.

const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ------------------------------------------------------------------ licences

interface LicenseInfo { name: string; kind: string; summary: string; holder: boolean }
const LICENSES: Record<string, LicenseInfo> = {
  'MIT': { name: 'MIT License', kind: 'permissive', summary: 'Do almost anything, keep the copyright and licence notice. No patent grant.', holder: true },
  'Apache-2.0': { name: 'Apache License 2.0', kind: 'permissive', summary: 'Like MIT, plus an explicit patent grant and a NOTICE file to keep; changed files must say so.', holder: true },
  'BSD-2-Clause': { name: 'BSD 2-Clause "Simplified" License', kind: 'permissive', summary: 'Keep the notice in source and binary copies.', holder: true },
  'BSD-3-Clause': { name: 'BSD 3-Clause "New" or "Revised" License', kind: 'permissive', summary: 'As BSD 2-Clause, and others may not use your name to promote their product.', holder: true },
  'ISC': { name: 'ISC License', kind: 'permissive', summary: 'Functionally the same as MIT, in simpler words; npm\'s default.', holder: true },
  '0BSD': { name: 'Zero-Clause BSD', kind: 'public-domain-like', summary: 'Do anything; not even the notice has to be kept.', holder: true },
  'MPL-2.0': { name: 'Mozilla Public License 2.0', kind: 'weak copyleft', summary: 'Changes to MPL files must stay open under the MPL; they can sit in a larger closed work. Patent grant.', holder: false },
  'Unlicense': { name: 'The Unlicense', kind: 'public domain', summary: 'Dedicates the work to the public domain, with a fallback permission.', holder: false },
  'BSL-1.0': { name: 'Boost Software License 1.0', kind: 'permissive', summary: 'Like MIT, but compiled binaries need not carry the notice.', holder: false },
};

const COMMENT: Record<string, [string, string, string]> = { slash: ['', '// ', ''], hash: ['', '# ', ''], block: ['/*', ' * ', ' */'], html: ['<!--', '  ', '-->'] };

export const licenseGenerate: Engine = {
  id: 'license-generate',
  outputsFiles: true,
  params: {
    license: { type: 'enum', values: Object.keys(LICENSES), description: 'The licence, by SPDX identifier.', default: 'MIT' },
    holder: { type: 'string', description: 'The copyright holder: your name or organisation.', default: '' },
    year: { type: 'string', description: 'Year or range for the copyright line, such as 2024 or 2019-2024. Empty uses the current year.', default: '' },
    output: { type: 'enum', values: ['license', 'header', 'compare'], description: 'license gives the LICENSE file; header gives a short notice for the top of each source file; compare lists the licences on offer and what each asks of you.', default: 'license' },
    comment: { type: 'enum', values: Object.keys(COMMENT), description: 'For header: the comment style (// or # lines, a /* */ block, or <!-- -->).', default: 'slash', valueLabels: { slash: '// lines', hash: '# lines', block: '/* */ block', html: '<!-- --> (HTML)' } },
  },
  run({ license, holder, year, output, comment }) {
    if (output === 'compare') {
      const lines = Object.entries(LICENSES).map(([id, info]) => `${id.padEnd(13)} ${info.kind.padEnd(19)} ${info.summary}`);
      return { text: lines.join('\n'), data: { licenses: LICENSES } };
    }
    const info = LICENSES[license]!;
    const when = year.trim() || String(new Date().getUTCFullYear());
    if (!/^\d{4}(\s*[-–]\s*\d{4})?(,\s*\d{4})*$/.test(when)) throw new ToolError('year must be a year such as 2024, or a range such as 2019-2024');
    const range = /^(\d{4})\s*[-–]\s*(\d{4})/.exec(when);
    if (range && Number(range[2]) < Number(range[1])) throw new ToolError(`the year range ${when} runs backwards; write the earlier year first, such as ${range[2]}-${range[1]}`);
    const who = holder.trim();
    if (/[\r\n\u2028\u2029]/.test(who)) throw new ToolError('holder must be one line');
    if (info.holder && who === '') throw new ToolError(`The ${license} licence names a copyright holder: fill in holder with your name or organisation`);
    if (output === 'header') {
      // The holder goes inside a comment: text that ends the comment would turn the rest into code.
      if (comment === 'block' && who.includes('*/')) throw new ToolError('holder contains */, which would end the /* */ comment; remove it or pick another comment style');
      if (comment === 'html' && /--!?>|<!--/.test(who)) throw new ToolError('holder contains --> or <!--, which would end or nest the HTML comment; remove it or pick another comment style');
      const body = license === 'MPL-2.0'
        ? ['This Source Code Form is subject to the terms of the Mozilla Public', 'License, v. 2.0. If a copy of the MPL was not distributed with this', 'file, You can obtain one at https://mozilla.org/MPL/2.0/.']
        : license === 'Apache-2.0'
          ? [`Copyright ${when} ${who}`, '', 'Licensed under the Apache License, Version 2.0 (the "License");', 'you may not use this file except in compliance with the License.', 'You may obtain a copy of the License at', '', '    http://www.apache.org/licenses/LICENSE-2.0', '', 'Unless required by applicable law or agreed to in writing, software', 'distributed under the License is distributed on an "AS IS" BASIS,', 'WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.', 'See the License for the specific language governing permissions and', 'limitations under the License.']
          : [...(who ? [`Copyright (c) ${when} ${who}`] : [])];
      // The SPDX tag that licence scanners look for, after the standard notice where there is one.
      if (license === 'MPL-2.0' || license === 'Apache-2.0') body.push('');
      body.push(`SPDX-License-Identifier: ${license}`);
      const [open, prefix, close] = COMMENT[comment]!;
      const lines = [...(open ? [open] : []), ...body.map((line) => (line ? prefix + line : prefix.trimEnd())), ...(close ? [close] : [])];
      return { text: lines.join('\n'), data: { license, spdx: license } };
    }
    const text = LICENSE_TEXTS[license]!.replaceAll('{year}', when).replaceAll('{holder}', who);
    return { text, data: { license, name: info.name, kind: info.kind }, files: [{ name: 'LICENSE', type: 'text/plain', bytes: new TextEncoder().encode(text) }] };
  },
};

// ------------------------------------------------------------------ badges

// Advance widths of Verdana at 11px for printable ASCII, in hundredths of a pixel.
const VERDANA: Record<string, number> = {};
' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~'.split('').forEach((ch, i) => {
  VERDANA[ch] = [387, 433, 506, 922, 700, 1193, 801, 296, 500, 500, 700, 922, 403, 463, 403, 718, 700, 700, 700, 700, 700, 700, 700, 700, 700, 700, 463, 463, 922, 922, 922, 596,
    1100, 753, 755, 768, 847, 695, 633, 853, 827, 463, 501, 762, 620, 923, 822, 864, 668, 864, 769, 755, 668, 813, 753, 1088, 755, 668, 755, 500, 718, 500, 922, 700, 700,
    660, 686, 573, 686, 656, 387, 686, 696, 302, 363, 649, 302, 1070, 696, 668, 686, 686, 470, 573, 434, 696, 649, 903, 649, 649, 565, 702, 500, 702, 922][i]!;
});

function textWidth(text: string, scale = 1): number {
  let width = 0;
  for (const ch of text) width += VERDANA[ch] ?? (/\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}/u.test(ch) ? 1100 : 700);
  return (width / 100) * scale;
}

const COLOURS: Record<string, string> = {
  brightgreen: '#44cc11', green: '#97ca00', yellowgreen: '#a4a61d', yellow: '#dfb317', orange: '#fe7d37', red: '#e05d44',
  blue: '#007ec6', lightgrey: '#9f9f9f', grey: '#555555', gray: '#555555', black: '#222222', purple: '#8250df', pink: '#e44c9a',
  success: '#44cc11', important: '#fe7d37', critical: '#e05d44', informational: '#007ec6', inactive: '#9f9f9f',
};

function badgeColour(text: string, label: string): string {
  const value = text.trim().toLowerCase();
  if (Object.hasOwn(COLOURS, value)) return COLOURS[value]!;
  const hex = value.replace(/^#/, '');
  if (/^([0-9a-f]{3}|[0-9a-f]{6})$/.test(hex)) return `#${hex}`;
  throw new ToolError(`${label} must be a colour name (${Object.keys(COLOURS).slice(0, 10).join(', ')}...) or a hex colour such as #4c1`);
}

/** Relative luminance, to pick dark or light text. */
function isLight(hex: string): boolean {
  const full = hex.length === 4 ? hex.replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3') : hex;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(full.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! > 0.45;
}

export const badge: Engine = {
  id: 'badge',
  outputsFiles: true,
  params: {
    label: { type: 'string', description: 'Left-hand text, such as build or licence. Empty makes a one-part badge.', default: 'build' },
    message: { type: 'string', description: 'Right-hand text, such as passing or MIT.', required: true },
    color: { type: 'string', description: 'Colour of the message part: a name (brightgreen, green, yellow, orange, red, blue, lightgrey...) or hex.', default: 'brightgreen' },
    labelColor: { type: 'string', description: 'Colour of the label part.', default: 'grey' },
    style: { type: 'enum', values: ['flat', 'flat-square', 'for-the-badge'], description: 'flat has rounded corners and a soft gradient; flat-square is square; for-the-badge is taller with capitals.', default: 'flat' },
    link: { type: 'string', description: 'Optional URL the Markdown and HTML snippets link to.', default: '' },
  },
  run({ label, message, color, labelColor, style, link }) {
    if (message.trim() === '') throw new ToolError('message must not be empty');
    let href = '';
    if (link.trim()) {
      let url: URL;
      try { url = new URL(link.trim()); } catch { throw new ToolError(`link "${link}" is not a full URL; start it with https://`); }
      if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new ToolError(`link "${link}" must use http or https`);
      href = link.trim();
    }
    assertWellFormed(label, 'The label');
    assertWellFormed(message, 'The message');
    const big = style === 'for-the-badge';
    const [left, right] = big ? [label.toUpperCase(), message.toUpperCase()] : [label, message];
    const height = big ? 28 : 20;
    const pad = big ? 9 : 5;
    const scale = big ? 10 / 11 : 1;
    const spacing = big ? 1.25 : 0;
    const width = (text: string) => Math.round(textWidth(text, scale) + spacing * Math.max(0, [...text].length - 1));
    const lw = left ? width(left) + pad * 2 : 0;
    const rw = width(right) + pad * 2;
    const total = lw + rw;
    const [lc, rc] = [badgeColour(labelColor, 'labelColor'), badgeColour(color, 'color')];
    const radius = style === 'flat' ? 3 : 0;
    const title = left ? `${left}: ${right}` : right;
    const baseline = big ? 18 : 14;
    const fontSize = big ? 10 : 11;
    const weight = big ? ' font-weight="bold"' : '';
    const text = (content: string, x: number, w: number, fill: string) => {
      const light = isLight(fill);
      const shadow = style === 'flat' && !light ? `<text x="${x}" y="${baseline + 1}" fill="#010101" fill-opacity=".3" textLength="${w}">${esc(content)}</text>` : '';
      return `${shadow}<text x="${x}" y="${baseline}" fill="${light ? '#333333' : '#ffffff'}" textLength="${w}">${esc(content)}</text>`;
    };
    const parts = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${total}" height="${height}" role="img" aria-label="${esc(title)}">`,
      `<title>${esc(title)}</title>`,
      style === 'flat' ? `<linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient>` : '',
      `<clipPath id="r"><rect width="${total}" height="${height}" rx="${radius}" fill="#fff"/></clipPath>`,
      `<g clip-path="url(#r)">${lw ? `<rect width="${lw}" height="${height}" fill="${lc}"/>` : ''}<rect x="${lw}" width="${rw}" height="${height}" fill="${rc}"/>${style === 'flat' ? `<rect width="${total}" height="${height}" fill="url(#s)"/>` : ''}</g>`,
      `<g font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="${fontSize}"${weight} text-anchor="start" text-rendering="geometricPrecision">`,
      left ? text(left, pad, lw - pad * 2, lc) : '',
      text(right, lw + pad, rw - pad * 2, rc),
      '</g></svg>',
    ];
    const svg = parts.filter(Boolean).join('');
    const dataUri = `data:image/svg+xml;base64,${btoa(unescape(encodeComponent(svg, 'The badge text')))}`;
    // Markdown: brackets and backslashes in the alt text are escaped, and parentheses, spaces and
    // angle brackets in the link are percent-encoded, so neither can end its part early. <, > and &
    // in the alt text are written as entities so it cannot hold raw HTML (CommonMark 6.6).
    const image = `![${title.replace(/[\\[\]]/g, '\\$&').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}](badge.svg)`;
    const mdHref = href.replace(/[()<> ]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    const markdown = href ? `[${image}](${mdHref})` : image;
    const html = `${href ? `<a href="${esc(href)}">` : ''}<img src="badge.svg" alt="${esc(title)}">${href ? '</a>' : ''}`;
    return {
      // The SVG to save, then the snippets that show it from a README or page.
      text: `${svg}\n\nMarkdown:\n${markdown}\n\nHTML:\n${html}`,
      data: { svg, width: total, height, markdown, html, dataUri },
      files: [{ name: 'badge.svg', type: 'image/svg+xml', bytes: new TextEncoder().encode(svg) }],
    };
  },
};

// ------------------------------------------------------------------ npm ranges

type Comparator = { op: '<' | '<=' | '>' | '>=' | '='; v: Version };
const PARTIAL = /^v?(\d+|[xX*])(?:\.(\d+|[xX*])(?:\.(\d+|[xX*])(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?)?)?$/;

interface Partial { major: bigint | null; minor: bigint | null; patch: bigint | null; prerelease: string[] }

function parsePartial(text: string): Partial {
  const m = PARTIAL.exec(text);
  if (!m) throw new ToolError(`"${text}" is not a version or partial version`);
  const n = (part: string | undefined) => (part === undefined || /^[xX*]$/.test(part) ? null : BigInt(part));
  const major = n(m[1]);
  const minor = major === null ? null : n(m[2]);
  const patch = minor === null ? null : n(m[3]);
  return { major, minor, patch, prerelease: patch !== null && m[4] ? m[4].split('.') : [] };
}

const ver = (major: bigint, minor: bigint, patch: bigint, prerelease: string[] = []): Version => ({ major, minor, patch, prerelease, build: [] });
const ZERO = ['0'];

function desugar(text: string): Comparator[] {
  const one = (token: string): Comparator[] => {
    const m = /^(\^|~>?|<=|>=|<|>|=)?(.*)$/.exec(token)!;
    const op = m[1] ?? '';
    const p = parsePartial(m[2]!);
    const { major, minor, patch } = p;
    if (op === '^') {
      if (major === null) return [];
      const lo = ver(major, minor ?? 0n, patch ?? 0n, p.prerelease);
      const hi = major > 0n || minor === null ? ver(major + 1n, 0n, 0n, ZERO) : minor > 0n || patch === null ? ver(0n, minor + 1n, 0n, ZERO) : ver(0n, 0n, patch + 1n, ZERO);
      return [{ op: '>=', v: lo }, { op: '<', v: hi }];
    }
    if (op === '~' || op === '~>') {
      if (major === null) return [];
      const lo = ver(major, minor ?? 0n, patch ?? 0n, p.prerelease);
      const hi = minor === null ? ver(major + 1n, 0n, 0n, ZERO) : ver(major, minor + 1n, 0n, ZERO);
      return [{ op: '>=', v: lo }, { op: '<', v: hi }];
    }
    if (op === '' || op === '=') {
      if (major === null) return [];
      if (minor === null) return [{ op: '>=', v: ver(major, 0n, 0n) }, { op: '<', v: ver(major + 1n, 0n, 0n, ZERO) }];
      if (patch === null) return [{ op: '>=', v: ver(major, minor, 0n) }, { op: '<', v: ver(major, minor + 1n, 0n, ZERO) }];
      return [{ op: '=', v: ver(major, minor, patch, p.prerelease) }];
    }
    if (major === null) return op === '<' || op === '>' ? [{ op: '<', v: ver(0n, 0n, 0n, ZERO) }] : [];
    if (op === '>') return minor === null ? [{ op: '>=', v: ver(major + 1n, 0n, 0n) }] : patch === null ? [{ op: '>=', v: ver(major, minor + 1n, 0n) }] : [{ op: '>', v: ver(major, minor, patch, p.prerelease) }];
    if (op === '>=') return [{ op: '>=', v: ver(major, minor ?? 0n, patch ?? 0n, p.prerelease) }];
    if (op === '<') return minor === null ? [{ op: '<', v: ver(major, 0n, 0n, ZERO) }] : patch === null ? [{ op: '<', v: ver(major, minor, 0n, ZERO) }] : [{ op: '<', v: ver(major, minor, patch, p.prerelease) }];
    // <=
    return minor === null ? [{ op: '<', v: ver(major + 1n, 0n, 0n, ZERO) }] : patch === null ? [{ op: '<', v: ver(major, minor + 1n, 0n, ZERO) }] : [{ op: '<=', v: ver(major, minor, patch, p.prerelease) }];
  };
  const set = text.trim();
  if (set === '') return [];
  const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(set);
  if (hyphen) {
    const [from, to] = [parsePartial(hyphen[1]!), parsePartial(hyphen[2]!)];
    const lo: Comparator[] = from.major === null ? [] : [{ op: '>=', v: ver(from.major, from.minor ?? 0n, from.patch ?? 0n, from.prerelease) }];
    const hi: Comparator[] = to.major === null ? [] : to.minor === null ? [{ op: '<', v: ver(to.major + 1n, 0n, 0n, ZERO) }] : to.patch === null ? [{ op: '<', v: ver(to.major, to.minor + 1n, 0n, ZERO) }] : [{ op: '<=', v: ver(to.major, to.minor, to.patch, to.prerelease) }];
    return [...lo, ...hi];
  }
  return set.replace(/(<=|>=|<|>|=|\^|~>?)\s+/g, '$1').split(/\s+/).flatMap(one);
}

const showVersion = (v: Version) => `${v.major}.${v.minor}.${v.patch}${v.prerelease.length ? `-${v.prerelease.join('.')}` : ''}`;
const showSet = (set: Comparator[]) => (set.length ? set.map((c) => `${c.op === '=' ? '' : c.op}${showVersion(c.v)}`).join(' ') : '*');

function satisfiesSet(v: Version, set: Comparator[], includePrerelease: boolean): boolean {
  for (const c of set) {
    const order = compareVersions(v, c.v);
    const ok = c.op === '=' ? order === 0 : c.op === '<' ? order < 0 : c.op === '<=' ? order <= 0 : c.op === '>' ? order > 0 : order >= 0;
    if (!ok) return false;
  }
  if (v.prerelease.length && !includePrerelease) {
    // A prerelease only matches a set that names a prerelease of the same major.minor.patch.
    return set.some((c) => c.v.prerelease.length > 0 && c.v.major === v.major && c.v.minor === v.minor && c.v.patch === v.patch);
  }
  return true;
}

export const semverRange: Engine = {
  id: 'semver-range',
  params: {
    range: { type: 'string', description: 'An npm version range: ^1.2.3, ~1.2, 1.x, >=1.2 <2, 1.2.3 - 2.3.4, joined with || as needed.', required: true },
    versions: { type: 'text', description: 'Versions to test, one per line (or separated by spaces or commas).', default: '' },
    includePrerelease: { type: 'boolean', description: 'Let prereleases such as 2.0.0-beta.1 match any range they fall inside (npm\'s --include-prerelease). Off, a prerelease only matches when the range names a prerelease of the same version.', default: false },
  },
  run({ range, versions, includePrerelease }) {
    const sets = String(range).split('||').map(desugar);
    const normalised = sets.map(showSet).join(' || ');
    const list = String(versions).split(/[\s,]+/).filter(Boolean);
    const results = list.map((text) => {
      const v = parseVersion(text);
      return { version: text, satisfies: sets.some((set) => satisfiesSet(v, set, includePrerelease)), parsed: v };
    });
    const matching = results.filter((r) => r.satisfies).sort((a, b) => compareVersions(a.parsed, b.parsed));
    const lines = [`range: ${range.trim()}`, `means: ${normalised}`];
    if (results.length) {
      lines.push('', ...results.map((r) => `${r.satisfies ? 'yes' : 'no '}  ${r.version}`));
      lines.push('', `highest match: ${matching.length ? matching[matching.length - 1]!.version : 'none'}`, `lowest match: ${matching.length ? matching[0]!.version : 'none'}`);
    }
    return {
      text: lines.join('\n'),
      data: { range: range.trim(), normalised, results: results.map(({ version, satisfies }) => ({ version, satisfies })), max: matching.at(-1)?.version ?? null, min: matching[0]?.version ?? null },
    };
  },
};
