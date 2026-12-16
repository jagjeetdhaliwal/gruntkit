import { ToolError, type Engine } from '../../registry.ts';
import { byteSource, randomBelow } from './bytes.ts';
import { compressV6 } from '../developer/network.ts';

// Test addresses: MAC addresses (generated or reformatted) and IP addresses
// drawn from a range. Randomness comes from the secure generator, or from a
// seed when the same output is wanted again.

const MAC_STYLES = ['colon', 'hyphen', 'dot', 'none'] as const;

function formatMac(bytes: Uint8Array, style: string, upper: boolean): string {
  const h = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const out = style === 'colon' ? h.match(/../g)!.join(':') : style === 'hyphen' ? h.match(/../g)!.join('-') : style === 'dot' ? h.match(/..../g)!.join('.') : h;
  return upper ? out.toUpperCase() : out;
}

function parseMac(text: string): Uint8Array {
  const clean = text.trim().replace(/[:\-.\s]/g, '');
  if (!/^[0-9a-fA-F]{12}$/.test(clean)) throw new ToolError(`"${text.trim()}" is not a MAC address; expected 12 hex digits, such as 00:1A:2B:3C:4D:5E or 001a.2b3c.4d5e`);
  return Uint8Array.from(clean.match(/../g)!, (pair) => parseInt(pair, 16));
}

/** The modified EUI-64 interface identifier (RFC 4291 appendix A) and the link-local address built from it. */
function eui64(mac: Uint8Array): { eui64: string; linkLocal: string } {
  const id = [mac[0]! ^ 0x02, mac[1]!, mac[2]!, 0xff, 0xfe, mac[3]!, mac[4]!, mac[5]!];
  const interfaceId = id.reduce((value, byte) => (value << 8n) | BigInt(byte), 0n);
  // Written in the RFC 5952 canonical form: fe80::ff:fe00:1, not fe80::0:ff:fe00:1.
  return { eui64: id.map((b) => b.toString(16).padStart(2, '0')).join(':'), linkLocal: compressV6((0xfe80n << 112n) | interfaceId) };
}

export const macAddress: Engine = {
  id: 'mac-address',
  params: {
    input: { type: 'text', description: 'MAC addresses to reformat and explain, one per line. Leave empty to generate random ones.', default: '' },
    count: { type: 'number', description: 'When generating: how many (1-1000).', default: 5 },
    kind: { type: 'enum', values: ['local', 'universal', 'any'], description: 'When generating: local sets the locally administered bit (safe for test networks and VMs); universal leaves it clear, as vendor addresses have it; any leaves both flag bits random. All but any are unicast.', default: 'local' },
    prefix: { type: 'string', description: 'When generating: fixed leading bytes in hex, such as an OUI (00:1A:2B); the rest is random. Overrides kind.', default: '' },
    format: { type: 'enum', values: MAC_STYLES, description: 'colon (00:1a:2b:...), hyphen (Windows), dot (Cisco 001a.2b3c.4d5e) or none.', default: 'colon', valueLabels: { colon: 'Colon (00:1a:2b:…)', hyphen: 'Hyphen (Windows)', dot: 'Dot (Cisco)', none: 'None' } },
    uppercase: { type: 'boolean', description: 'Write hex digits in upper case.', default: false },
    seed: { type: 'string', description: 'Any text: the same seed gives the same addresses. Empty uses the secure random generator.', default: '' },
  },
  run({ input, count, kind, prefix, format, uppercase, seed }) {
    if (input.trim() !== '') {
      const results = input.split(/\r\n|\r|\n/).filter((line: string) => line.trim()).map((line: string) => {
        const mac = parseMac(line);
        const multicast = Boolean(mac[0]! & 1);
        const local = Boolean(mac[0]! & 2);
        const broadcast = mac.every((b) => b === 0xff);
        return {
          mac: formatMac(mac, format, uppercase), colon: formatMac(mac, 'colon', uppercase), hyphen: formatMac(mac, 'hyphen', uppercase), dot: formatMac(mac, 'dot', uppercase),
          oui: formatMac(mac, 'colon', true).slice(0, 8), cast: broadcast ? 'broadcast' : multicast ? 'multicast' : 'unicast',
          administered: local ? 'locally administered' : 'universally administered (vendor OUI)', ...(multicast ? {} : eui64(mac)),
        };
      });
      const text = results.map((r: Record<string, string>) => [`${r.mac}`, `colon: ${r.colon}`, `hyphen: ${r.hyphen}`, `dot: ${r.dot}`, `OUI: ${r.oui}`, `type: ${r.cast}, ${r.administered}`,
        ...(r.eui64 ? [`modified EUI-64: ${r.eui64}`, `IPv6 link-local: ${r.linkLocal}`] : [])].join('\n')).join('\n\n');
      return { text, data: results.length === 1 ? results[0] : { addresses: results } };
    }
    if (!Number.isInteger(count) || count < 1 || count > 1000) throw new ToolError('count must be a whole number from 1 to 1000');
    const fixed = prefix.trim() === '' ? new Uint8Array(0) : (() => {
      const clean = String(prefix).trim().replace(/[:\-.\s]/g, '');
      if (!/^([0-9a-fA-F]{2}){1,5}$/.test(clean)) throw new ToolError('prefix must be 1 to 5 whole bytes in hex, such as 00:1A:2B');
      return Uint8Array.from(clean.match(/../g)!, (pair) => parseInt(pair, 16));
    })();
    const random = byteSource(seed);
    const list: string[] = [];
    for (let i = 0; i < count; i++) {
      const mac = random(6);
      mac.set(fixed);
      if (fixed.length === 0 && kind !== 'any') mac[0] = (mac[0]! & 0xfc) | (kind === 'local' ? 0x02 : 0);
      list.push(formatMac(mac, format, uppercase));
    }
    const multicast = fixed.length > 0 && Boolean(fixed[0]! & 1);
    const note = multicast ? `The prefix sets the multicast bit (its first byte, ${formatMac(fixed.subarray(0, 1), 'none', uppercase)}, is odd), so these are multicast addresses, which a network interface cannot use as its own.` : undefined;
    return { text: list.join('\n'), data: { addresses: list, ...(multicast ? { multicast } : {}) }, ...(note ? { note } : {}) };
  },
};

// ------------------------------------------------------------------ IP addresses

const V4_SPECIAL: [string, string][] = [
  ['0.0.0.0/8', 'this network'], ['10.0.0.0/8', 'private'], ['100.64.0.0/10', 'shared (CGNAT)'], ['127.0.0.0/8', 'loopback'],
  ['169.254.0.0/16', 'link-local'], ['172.16.0.0/12', 'private'], ['192.0.0.0/24', 'IETF protocol'], ['192.0.2.0/24', 'documentation'],
  ['192.88.99.0/24', '6to4 relay'], ['192.168.0.0/16', 'private'], ['198.18.0.0/15', 'benchmarking'], ['198.51.100.0/24', 'documentation'],
  ['203.0.113.0/24', 'documentation'], ['224.0.0.0/4', 'multicast'], ['240.0.0.0/4', 'reserved'],
];
const V6_SPECIAL: [string, string][] = [
  ['::/8', 'reserved'], ['64:ff9b::/96', 'NAT64'], ['100::/64', 'discard'], ['2001::/23', 'IETF protocol'], ['2001:db8::/32', 'documentation'],
  ['2002::/16', '6to4'], ['fc00::/7', 'unique local'], ['fe80::/10', 'link-local'], ['ff00::/8', 'multicast'],
];

interface Block { start: bigint; size: bigint; bits: 32 | 128 }

function parseV4(text: string): bigint {
  const parts = text.split('.');
  if (parts.length !== 4 || !parts.every((p) => /^(0|[1-9]\d{0,2})$/.test(p) && Number(p) < 256)) throw new ToolError(`"${text}" is not an IPv4 address`);
  return parts.reduce((acc, p) => (acc << 8n) | BigInt(p), 0n);
}

function parseV6(text: string): bigint {
  let body = text.toLowerCase();
  const v4 = /(?:^|:)(\d+\.\d+\.\d+\.\d+)$/.exec(body);
  if (v4) {
    // An embedded IPv4 address stands for the last two groups.
    const value = parseV4(v4[1]!);
    body = `${body.slice(0, -v4[1]!.length)}${(value >> 16n).toString(16)}:${(value & 0xffffn).toString(16)}`;
  }
  const tail: number[] = [];
  const halves = body.split('::');
  if (halves.length > 2) throw new ToolError(`"${text}" is not an IPv6 address: "::" appears twice`);
  const read = (part: string) => (part === '' ? [] : part.split(':').map((group) => {
    if (!/^[0-9a-f]{1,4}$/.test(group)) throw new ToolError(`"${text}" is not an IPv6 address`);
    return parseInt(group, 16);
  }));
  const head = read(halves[0]!);
  const rest = halves.length === 2 ? read(halves[1]!) : [];
  const total = head.length + rest.length + tail.length;
  if (halves.length === 1 ? total !== 8 : total > 7) throw new ToolError(`"${text}" is not an IPv6 address: it needs 8 groups`);
  const groups = [...head, ...Array(8 - total).fill(0), ...rest, ...tail];
  return groups.reduce((acc: bigint, g: number) => (acc << 16n) | BigInt(g), 0n);
}

function formatV4(value: bigint): string {
  return [24n, 16n, 8n, 0n].map((shift) => String((value >> shift) & 255n)).join('.');
}

/** RFC 5952 text: lower case, leading zeros dropped, the longest run of two or more zero groups as "::". */
function formatV6(value: bigint): string {
  const groups = Array.from({ length: 8 }, (_, i) => Number((value >> BigInt(112 - i * 16)) & 0xffffn));
  let best = -1;
  let bestLength = 1;
  for (let i = 0; i < 8;) {
    if (groups[i] !== 0) { i++; continue; }
    let j = i;
    while (j < 8 && groups[j] === 0) j++;
    if (j - i > bestLength) { best = i; bestLength = j - i; }
    i = j;
  }
  const hexes = groups.map((g) => g.toString(16));
  if (best < 0) return hexes.join(':');
  return `${hexes.slice(0, best).join(':')}::${hexes.slice(best + bestLength).join(':')}`;
}

function parseCidr(text: string, version: 4 | 6): Block {
  const [address, prefixText] = text.trim().split('/');
  const bits = version === 4 ? 32 : 128;
  const prefix = prefixText === undefined ? bits : Number(prefixText);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > bits || !/^\d+$/.test(prefixText ?? String(bits))) throw new ToolError(`"${text}" has a bad prefix length; use 0 to ${bits}`);
  const value = version === 4 ? parseV4(address!) : parseV6(address!);
  const size = 1n << BigInt(bits - prefix);
  return { start: (value / size) * size, size, bits };
}

const inBlock = (value: bigint, block: Block) => value >= block.start && value < block.start + block.size;

export const randomIp: Engine = {
  id: 'random-ip',
  params: {
    version: { type: 'enum', values: ['4', '6'], description: 'IPv4 or IPv6.', default: '4', valueLabels: { 4: 'IPv4', 6: 'IPv6' } },
    count: { type: 'number', description: 'How many addresses (1-1000).', default: 5 },
    kind: { type: 'enum', values: ['public', 'private', 'documentation', 'any'], description: 'public leaves out every special-purpose range (private, loopback, multicast, documentation...); private draws from 10/8, 172.16/12 and 192.168/16, or fc00::/7; documentation from the ranges set aside for examples (192.0.2.0/24 and friends, 2001:db8::/32). Ignored when a range is given.', default: 'public' },
    range: { type: 'string', description: 'Draw only from this CIDR block instead, such as 10.20.0.0/16 or 2001:db8:1::/48; the IP version follows the block. In an IPv4 block of more than 2 addresses, the network and broadcast addresses are left out.', default: '' },
    seed: { type: 'string', description: 'Any text: the same seed gives the same addresses. Empty uses the secure random generator.', default: '' },
  },
  run({ version, count, kind, range, seed }) {
    if (!Number.isInteger(count) || count < 1 || count > 1000) throw new ToolError('count must be a whole number from 1 to 1000');
    const cidr = range.trim();
    // A block written with colons is IPv6 whatever version says, and one with dots IPv4.
    const v = cidr ? (cidr.includes(':') ? 6 : 4) : version === '6' ? 6 : 4;
    const special = (v === 4 ? V4_SPECIAL : V6_SPECIAL).map(([block]) => parseCidr(block, v));
    let pools: Block[];
    let exclude: Block[] = [];
    if (cidr !== '') pools = [parseCidr(cidr, v)];
    else if (kind === 'private') pools = (v === 4 ? ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'] : ['fc00::/7']).map((c) => parseCidr(c, v));
    else if (kind === 'documentation') pools = (v === 4 ? ['192.0.2.0/24', '198.51.100.0/24', '203.0.113.0/24'] : ['2001:db8::/32']).map((c) => parseCidr(c, v));
    else if (kind === 'public' && v === 6) pools = [parseCidr('2000::/3', 6)];
    else pools = [{ start: 0n, size: v === 4 ? 1n << 32n : 1n << 128n, bits: v === 4 ? 32 : 128 }];
    if (kind === 'public' && cidr === '') exclude = special;
    // The first and last address of an IPv4 subnet name the network and its broadcast, not hosts.
    const ends = cidr !== '' && v === 4 && pools[0]!.size > 2n;
    if (ends) pools = [{ start: pools[0]!.start + 1n, size: pools[0]!.size - 2n, bits: 32 }];
    const total = pools.reduce((sum, block) => sum + block.size, 0n);
    const random = byteSource(seed);
    const format = (value: bigint) => (v === 4 ? formatV4(value) : formatV6(value));
    let list: string[];
    let note: string | undefined;
    if (total <= BigInt(count) && exclude.length === 0) {
      // No more addresses than asked for: each once, in random order.
      const all = pools.flatMap((block) => Array.from({ length: Number(block.size) }, (_, i) => block.start + BigInt(i)));
      for (let i = all.length - 1; i > 0; i--) {
        const j = Number(randomBelow(random, BigInt(i + 1)));
        [all[i], all[j]] = [all[j]!, all[i]!];
      }
      list = all.map(format);
      if (all.length < count) {
        const where = cidr || `the ${kind} ranges`;
        note = `Only ${all.length} address${all.length === 1 ? '' : 'es'} in ${where}${ends ? ' once the network and broadcast addresses are left out' : ''}, so ${all.length === 1 ? 'it is' : 'each is'} listed once rather than ${count}.`;
      }
    } else {
      const seen = new Set<bigint>();
      list = [];
      for (let tries = 0; list.length < count;) {
        if (++tries > count * 1000) throw new ToolError('Could not find enough addresses outside the excluded ranges');
        let pick = randomBelow(random, total);
        let value = 0n;
        for (const block of pools) {
          if (pick < block.size) { value = block.start + pick; break; }
          pick -= block.size;
        }
        if (seen.has(value) || exclude.some((b) => inBlock(value, b))) continue;
        seen.add(value);
        list.push(format(value));
      }
    }
    return { text: list.join('\n'), data: { addresses: list }, ...(note ? { note } : {}) };
  },
};

export { formatV6, parseV6 };
