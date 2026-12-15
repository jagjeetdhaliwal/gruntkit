import { ToolError, type Engine } from '../../registry.ts';
import { wholeNumber } from './util.ts';

// ---------- IPv4 ----------

export function parseV4(text: string): number {
  const parts = text.trim().split('.');
  if (parts.length !== 4) throw new ToolError(`"${text.trim()}" is not an IPv4 address; expected four numbers such as 192.168.1.10`);
  let value = 0;
  for (const part of parts) {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(part) || Number(part) > 255) throw new ToolError(`"${part}" in "${text.trim()}" is not an octet: use 0-255 without leading zeros`);
    value = value * 256 + Number(part);
  }
  return value;
}

export const formatV4 = (value: number) => [24, 16, 8, 0].map((shift) => Math.floor(value / 2 ** shift) % 256).join('.');
const maskOf = (prefix: number) => 2 ** 32 - 2 ** (32 - prefix);

function parsePrefix(text: string, max: number): number {
  if (!/^\d{1,3}$/.test(text) || Number(text) > max) throw new ToolError(`"/${text}" is not a prefix length; use /0 to /${max}`);
  return Number(text);
}

/** "a.b.c.d/n", "a.b.c.d/m.m.m.m" or "a.b.c.d m.m.m.m" */
function parseCidr(input: string): { address: number; prefix: number } {
  const parts = input.trim().split(/\s*\/\s*|\s+/);
  if (parts.length !== 2) throw new ToolError('input must be an address with a prefix or netmask, such as 192.168.1.10/24 or 192.168.1.10 255.255.255.0');
  const address = parseV4(parts[0]!);
  if (!parts[1]!.includes('.')) return { address, prefix: parsePrefix(parts[1]!, 32) };
  const mask = parseV4(parts[1]!);
  const prefix = mask === 0xffffffff ? 32 : 32 - Math.log2(2 ** 32 - mask);
  if (!Number.isInteger(prefix)) throw new ToolError(`${parts[1]} is not a netmask: its one-bits must be contiguous from the left (for example 255.255.255.0)`);
  return { address, prefix };
}

function describeSubnet(address: number, prefix: number) {
  const size = 2 ** (32 - prefix);
  const network = Math.floor(address / size) * size;
  const last = network + size - 1;
  // /31 links have no network or broadcast address (RFC 3021); a /32 is a single host.
  const pointToPoint = prefix >= 31;
  return {
    address: formatV4(address),
    cidr: `${formatV4(network)}/${prefix}`,
    network: formatV4(network),
    broadcast: pointToPoint ? null : formatV4(last),
    netmask: formatV4(maskOf(prefix)),
    wildcard: formatV4(size - 1),
    prefix,
    firstHost: formatV4(pointToPoint ? network : network + 1),
    lastHost: formatV4(pointToPoint ? last : last - 1),
    usableHosts: pointToPoint ? size : size - 2,
    totalAddresses: size,
  };
}

const show = (data: Record<string, unknown>) => Object.entries(data).map(([key, value]) => `${key}: ${value ?? 'none'}`).join('\n');

export const subnet: Engine = {
  id: 'subnet',
  formula: {
    lines: ['addresses = 2^(32 − p)', 'hosts = addresses − 2'],
    where: { addresses: 'the number of addresses in the subnet', hosts: 'the addresses that hosts can use', p: 'the prefix length: the number after the slash, or the one-bits of the netmask' },
    assumes: [
      'The first address names the network and the last is its broadcast address, so neither goes to a host.',
      'A /31 and a /32 keep every address: a /31 links two routers (RFC 3021) and a /32 is a single host.',
    ],
    inputs: { p: 'data:prefix' },
    results: { addresses: 'totalAddresses', hosts: 'usableHosts' },
    cases: [{ input: '192.168.1.10/24' }, { input: '10.0.0.0/8' }, { input: '172.16.5.4 255.255.240.0' }, { input: '203.0.113.77/29' }, { input: '198.51.100.0/22' }],
    covers: (args) => !/\/3[12]\s*$|255\.255\.255\.25[45]\s*$/.test(String(args.input)),
  },
  params: { input: { type: 'text', description: 'An IPv4 address with a prefix or netmask: 192.168.1.10/24 or 192.168.1.10 255.255.255.0.', required: true } },
  run({ input }) {
    const { address, prefix } = parseCidr(input);
    const data = describeSubnet(address, prefix);
    return { text: show(data), data };
  },
};

export const cidrSplit: Engine = {
  id: 'cidr-split',
  params: {
    input: { type: 'text', description: 'The IPv4 network to split, such as 10.0.0.0/16.', required: true },
    newPrefix: { type: 'number', description: 'Prefix length of the subnets to produce; must be longer than the network prefix and yield at most 4096 subnets.', required: true },
  },
  run({ input, newPrefix }) {
    const { address, prefix } = parseCidr(input);
    wholeNumber(newPrefix, 'newPrefix', 0, 32);
    if (newPrefix <= prefix) throw new ToolError(`newPrefix must be greater than ${prefix}, the prefix of the network being split`);
    const count = 2 ** (newPrefix - prefix);
    if (count > 4096) throw new ToolError(`Splitting /${prefix} into /${newPrefix} gives ${count} subnets; the limit is 4096. Choose a shorter newPrefix or a smaller network`);
    const size = 2 ** (32 - newPrefix);
    const network = Math.floor(address / 2 ** (32 - prefix)) * 2 ** (32 - prefix);
    const subnets = Array.from({ length: count }, (_, i) => `${formatV4(network + i * size)}/${newPrefix}`);
    return { text: subnets.join('\n'), data: { network: `${formatV4(network)}/${prefix}`, count, addressesPerSubnet: size, subnets } };
  },
};

export const rangeToCidr: Engine = {
  id: 'range-to-cidr',
  params: { input: { type: 'text', description: 'First and last IPv4 address of the range, separated by a hyphen, space or new line: 10.0.0.5 - 10.0.0.20.', required: true } },
  run({ input }) {
    const ends = (input as string).trim().split(/\s*-\s*|\s+|\s*,\s*/).filter(Boolean);
    if (ends.length !== 2) throw new ToolError('input must be two IPv4 addresses: the first and last of the range, such as 10.0.0.5 - 10.0.0.20');
    const [first, last] = [parseV4(ends[0]!), parseV4(ends[1]!)];
    if (first > last) throw new ToolError(`The range runs backwards: ${ends[0]} is above ${ends[1]}`);
    const cidrs: string[] = [];
    let start = first;
    while (start <= last) {
      // Largest block that is aligned at start and does not pass the end.
      let size = 2 ** 32;
      while (start % size !== 0 || start + size - 1 > last) size /= 2;
      cidrs.push(`${formatV4(start)}/${32 - Math.log2(size)}`);
      start += size;
    }
    return { text: cidrs.join('\n'), data: { first: formatV4(first), last: formatV4(last), totalAddresses: last - first + 1, cidrs } };
  },
};

export const ipConvert: Engine = {
  id: 'ip-convert',
  params: { input: { type: 'text', description: 'An IPv4 address as dotted decimal (192.168.1.1), a decimal integer (3232235777), hex (0xC0A80101) or 32 binary digits.', required: true } },
  run({ input }) {
    const text = (input as string).trim();
    let value: number;
    if (/^0x[0-9a-f]{1,8}$/i.test(text)) value = parseInt(text.slice(2), 16);
    else if (/^[01]{8}(?:[. ]?[01]{8}){3}$/.test(text)) value = parseInt(text.replace(/[. ]/g, ''), 2);
    else if (/^\d+$/.test(text)) {
      value = Number(text);
      if (text.length > 10 || value > 0xffffffff) throw new ToolError(`${text} is too large for IPv4; the maximum is 4294967295`);
    } else value = parseV4(text);
    const octets = [24, 16, 8, 0].map((shift) => Math.floor(value / 2 ** shift) % 256);
    const hex = value.toString(16).padStart(8, '0');
    const data = {
      dotted: octets.join('.'),
      decimal: value,
      hex: `0x${hex.toUpperCase()}`,
      binary: octets.map((octet) => octet.toString(2).padStart(8, '0')).join('.'),
      octal: octets.map((octet) => `0${octet.toString(8)}`).join('.'),
      ipv4MappedIpv6: `::ffff:${parseInt(hex.slice(0, 4), 16).toString(16)}:${parseInt(hex.slice(4), 16).toString(16)}`,
      reverseDns: `${[...octets].reverse().join('.')}.in-addr.arpa`,
    };
    return { text: show(data), data };
  },
};

// ---------- IPv6 ----------

export function parseV6(text: string): bigint {
  const fail = (why: string): never => {
    throw new ToolError(`"${text}" is not an IPv6 address: ${why}`);
  };
  let source = text;
  const tail: string[] = [];
  const lastColon = source.lastIndexOf(':');
  if (source.includes('.')) {
    if (lastColon < 0) fail('it has no colons');
    const v4 = parseV4(source.slice(lastColon + 1));
    tail.push(Math.floor(v4 / 65536).toString(16), (v4 % 65536).toString(16));
    source = source.slice(0, lastColon + 1);
    if (source.endsWith('::')) source += '';
    else source = source.slice(0, -1);
  }
  const halves = source.split('::');
  if (halves.length > 2) fail('"::" may appear only once');
  const groups = (part: string) => (part === '' ? [] : part.split(':'));
  const head = groups(halves[0]!);
  const rest = halves.length === 2 ? [...groups(halves[1]!), ...tail] : [];
  if (halves.length === 1) head.push(...tail);
  for (const group of [...head, ...rest]) if (!/^[0-9a-fA-F]{1,4}$/.test(group)) fail(`"${group}" is not a group of 1-4 hex digits`);
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) fail(halves.length === 1 ? 'it needs exactly 8 groups, or "::" to stand for the zero groups' : 'it has too many groups for "::" to stand for anything');
  const all = [...head, ...Array.from({ length: halves.length === 2 ? missing : 0 }, () => '0'), ...rest];
  return all.reduce((value, group) => (value << 16n) | BigInt(parseInt(group, 16)), 0n);
}

const groupsOf = (value: bigint) => Array.from({ length: 8 }, (_, i) => Number((value >> BigInt(112 - i * 16)) & 0xffffn));
const expandV6 = (value: bigint) => groupsOf(value).map((group) => group.toString(16).padStart(4, '0')).join(':');

/** Canonical text form, RFC 5952: lowercase, no leading zeros, the longest run of two or more zero groups (the first, on a tie) as "::". */
export function compressV6(value: bigint): string {
  const groups = groupsOf(value);
  let best = { start: -1, length: 0 };
  for (let i = 0; i < 8; i++) {
    if (groups[i] !== 0) continue;
    let j = i;
    while (j < 8 && groups[j] === 0) j++;
    if (j - i > best.length) best = { start: i, length: j - i };
    i = j;
  }
  const hex = groups.map((group) => group.toString(16));
  if (best.length < 2) return hex.join(':');
  return `${hex.slice(0, best.start).join(':')}::${hex.slice(best.start + best.length).join(':')}`;
}

const V6_TYPES: [string, bigint, number][] = [
  ['unspecified', 0n, 128], ['loopback', 1n, 128], ['IPv4-mapped', 0xffffn << 32n, 96], ['NAT64 well-known prefix (RFC 6052)', 0x64ff9bn << 96n, 96], ['documentation', 0x20010db8n << 96n, 32],
  ['link-local unicast', 0xfe80n << 112n, 10], ['unique local', 0xfc00n << 112n, 7], ['multicast', 0xff00n << 112n, 8], ['global unicast', 0x2000n << 112n, 3],
];
const inPrefix = (value: bigint, base: bigint, prefix: number) => value >> BigInt(128 - prefix) === base >> BigInt(128 - prefix);

export const ipv6: Engine = {
  id: 'ipv6',
  formula: {
    title: 'The addresses in a prefix',
    lines: ['addresses = 2^(128 − p)'],
    where: { addresses: 'the number of addresses in the network', p: 'the prefix length: the number after the slash' },
    assumes: ['An IPv6 address has 128 bits, and the prefix fixes the first p of them.'],
    inputs: { p: 'data:prefix' },
    results: { addresses: 'totalAddresses' },
    cases: [{ input: '2001:db8::/48' }, { input: '2001:db8:abcd:12::/64' }, { input: 'fe80::1/10' }, { input: '2001:db8::1/127' }, { input: 'fd00::/8' }],
    covers: (args) => String(args.input).includes('/'),
  },
  params: { input: { type: 'text', description: 'An IPv6 address, optionally with a prefix length: 2001:db8::1 or 2001:db8::/48.', required: true } },
  run({ input }) {
    const [addressText, prefixText, ...extra] = (input as string).trim().split('/');
    if (extra.length > 0 || !addressText) throw new ToolError('input must be an IPv6 address, optionally followed by /prefix, such as 2001:db8::/48');
    const [bare, zone] = addressText.split('%', 2) as [string, string | undefined];
    const value = parseV6(bare.replace(/^\[|\]$/g, ''));
    const prefix = prefixText === undefined ? null : parsePrefix(prefixText.trim(), 128);
    const mapped = inPrefix(value, 0xffffn << 32n, 96);
    const nat64 = inPrefix(value, 0x64ff9bn << 96n, 96);
    const data: Record<string, unknown> = {
      // RFC 5952 section 5: an IPv4-mapped address keeps its IPv4 part in dotted form.
      compressed: mapped ? `::ffff:${formatV4(Number(value & 0xffffffffn))}` : compressV6(value),
      expanded: expandV6(value),
      type: V6_TYPES.find(([, base, bits]) => inPrefix(value, base, bits))?.[0] ?? 'reserved or unassigned',
      zone: zone ?? null,
      reverseDns: `${[...expandV6(value).replaceAll(':', '')].reverse().join('.')}.ip6.arpa`,
    };
    // Both carry an IPv4 address in their last 32 bits (RFC 4291 2.5.5.2, RFC 6052 2.2).
    if (mapped || nat64) data.ipv4 = formatV4(Number(value & 0xffffffffn));
    if (prefix !== null) {
      const hostBits = BigInt(128 - prefix);
      const network = (value >> hostBits) << hostBits;
      Object.assign(data, {
        prefix,
        cidr: `${compressV6(network)}/${prefix}`,
        network: compressV6(network),
        firstAddress: expandV6(network),
        lastAddress: expandV6(network | ((1n << hostBits) - 1n)),
        totalAddresses: (1n << hostBits).toString(),
      });
    }
    return { text: show(data), data };
  },
};
