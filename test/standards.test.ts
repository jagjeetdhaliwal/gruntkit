// The test vectors and definition facts on the pages of the hash, checksum and encoding tools (standards.ts), held
// to what their sources publish. Each table is made as the build makes it, from the tool's own runs, on every page
// that shows one. A row that names where its result is published must hold the value written below, copied from that
// publication; the sizes, groups and alphabets each page states must hold for every answer it shows.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aliases } from '../src/aliases.ts';
import { DIGESTS, ENCODINGS, NIST_448, NIST_896 } from '../src/engines/hashing/standards.ts';
import { runTool, tableRun, type Args, type PageTable, type Tool } from '../src/registry.ts';
import { tools } from '../src/tools.ts';

/** Results as published, by algorithm and input. */
const PUBLISHED_DIGESTS: Record<string, Record<string, string>> = {
  // RFC 1321, appendix A.5.
  MD5: {
    '': 'd41d8cd98f00b204e9800998ecf8427e',
    a: '0cc175b9c0f1b6a831c399e269772661',
    abc: '900150983cd24fb0d6963f7d28e17f72',
    'message digest': 'f96b697d7cb7938d525a2f31aaf161d0',
    abcdefghijklmnopqrstuvwxyz: 'c3fcd3d76192e4007dfb496cca67e13b',
  },
  // NIST's examples for FIPS 180-4 ("abc" and the two-block messages), and the zero-length message of NIST's CAVP files.
  'SHA-1': {
    '': 'da39a3ee5e6b4b0d3255bfef95601890afd80709',
    abc: 'a9993e364706816aba3e25717850c26c9cd0d89d',
    [NIST_448]: '84983e441c3bd26ebaae4aa1f95129e5e54670f1',
  },
  'SHA-256': {
    '': 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    abc: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    [NIST_448]: '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
  },
  'SHA-384': {
    '': '38b060a751ac96384cd9327eb1b1e36a21fdb71114be07434c0cc7bf63f6e1da274edebfe76f65fbd51ad2f14898b95b',
    abc: 'cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7',
    [NIST_896]: '09330c33f71147e83d192fc782cd1b4753111b173b3b05d22fa08086e3b0f712fcc7c71a557e2db966c3e9fa91746039',
  },
  'SHA-512': {
    '': 'cf83e1357eefb8bdf1542850d66d8007d620e4050b5715dc83f4a921d36ce9ce47d0d13c5d85f2b0ff8318d2877eec2f63b931bd47417a81a538327af927da3e',
    abc: 'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f',
    [NIST_896]: '8e959b75dae313da8cf4f72814fc143f8f7779c6eb9f7fa17299aeadb6889018501d289e4900f7e4331b99dec4b5433ac7d329eeb6dd26545e96e55b874be909',
  },
  // NIST's examples for FIPS 202, the zero-length message.
  'SHA3-224': { '': '6b4e03423667dbb73b6e15454f0eb1abd4597f9a1b078e3f5b5a6bc7' },
  'SHA3-256': { '': 'a7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a' },
  'SHA3-384': { '': '0c63a75b845e4f7d01107d852e4c2485c51a50aaaa94fc61995e71bbee983a2ac3713831264adb47fb6bd1e058d5f004' },
  'SHA3-512': { '': 'a69f73cca23a9ac5c8b567dc185a756e97c982164fe25859e0d1dcc1475c80a615b2123af1f5f94c11e3e9402c3ac558f500199d95b6d3e301758586281dcd26' },
  // The Keccak team's known-answer tests (ShortMsgKAT_256, Len = 0).
  'Keccak-256': { '': 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470' },
  // Dobbertin, Bosselaers and Preneel, "RIPEMD-160: A Strengthened Version of RIPEMD", its table of test values.
  'RIPEMD-160': {
    '': '9c1185a5c5e9fc54612808977ee8f548b2258d31',
    a: '0bdc9d2d256b3ee9daae347be6f4dc835a467ffe',
    abc: '8eb208f7e05d987a9b044a8e98c6b087f15a0bfc',
    'message digest': '5d0689ef49d2fae572b881b123a85ffa21595f36',
  },
  // The BLAKE3 team's test_vectors.json, input_len 0.
  BLAKE3: { '': 'af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262' },
  // RFC 7693, appendices A and B.
  BLAKE2b: { abc: 'ba80a53f981c4d0d6a2797b69f12f6e94c212f14685ac4b74b12bb6fdbffa2d17d87c5392aab792dc252d5de4533cc9518d38aa8dbf1925ab92386edd4009923' },
  BLAKE2s: { abc: '508c5e8c327c14e2e1a72ba34eeb452f37458b209ed63a294d999b4c86675982' },
  // Greg Cook's catalogue of parametrised CRC algorithms: each model's check value, its CRC of "123456789".
  'CRC-32': { 123456789: 'cbf43926' },
  'CRC-32C': { 123456789: 'e3069283' },
  'CRC-32/BZIP2': { 123456789: 'fc891918' },
  'CRC-32/MPEG-2': { 123456789: '0376e6e7' },
  'CRC-16/ARC': { 123456789: 'bb3d' },
  'CRC-16/MODBUS': { 123456789: '4b37' },
  'CRC-16/CCITT-FALSE': { 123456789: '29b1' },
  'CRC-16/XMODEM': { 123456789: '31c3' },
  'CRC-16/KERMIT': { 123456789: '2189' },
  'CRC-16/X-25': { 123456789: '906e' },
  'CRC-8': { 123456789: 'f4' },
  'CRC-8/MAXIM': { 123456789: 'a1' },
  'CRC-64/ECMA-182': { 123456789: '6c40df5f0b497347' },
  'CRC-64/XZ': { 123456789: '995dc9bbdf1939fa' },
};

/** Encodings as published, by encoding and the plain side (text, or hex for bytes). */
const PUBLISHED_ENCODINGS: Record<string, Record<string, string>> = {
  // RFC 4648, section 10.
  base64: { f: 'Zg==', fo: 'Zm8=', foo: 'Zm9v', foob: 'Zm9vYg==', fooba: 'Zm9vYmE=', foobar: 'Zm9vYmFy' },
  base32: { f: 'MY======', fo: 'MZXQ====', foo: 'MZXW6===', foob: 'MZXW6YQ=', fooba: 'MZXW6YTB', foobar: 'MZXW6YTBOI======' },
  hex: { f: '66', fo: '666F', foo: '666F6F', foob: '666F6F62', fooba: '666F6F6261', foobar: '666F6F626172' },
  // draft-msporny-base58, its examples.
  base58: { 'Hello World!': '2NEpo7TZRRrLZSi2U', 'The quick brown fox jumps over the lazy dog.': 'USm3fpXnKG5EUBx2ndxBDMPVciP5hGey2Jh4NDv6gmeo1LkMeiKrLJUUBk6Z' },
  // ZeroMQ RFC 32 (Z85), its test case.
  z85: { '864fd26fb559f75b': 'HelloWorld' },
  // RFC 9285, section 4.
  base45: { AB: 'BB8', 'Hello!!': '%69 VD92EX0', 'base-45': 'UJCLQE7W581', 'ietf!': 'QED8WEX0' },
};

/** Every page of a tool, with the options it fixes. */
const pages = [
  ...tools.map((tool) => ({ id: tool.id, tool, fixed: { ...tool.preset } as Args })),
  ...aliases.filter((alias) => !alias.app).flatMap((alias) => {
    const tool = tools.find((each) => each.id === alias.target);
    return tool ? [{ id: alias.id, tool, fixed: { ...alias.preset, ...tool.preset } as Args }] : [];
  }),
];

interface Made { page: string; tool: Tool; table: PageTable; runs: { args: Args; text: string }[] }

/** The general tables of every page (TablePlan.general) that are read from runs of the tool, made as the build makes them. */
async function generalTables(): Promise<Made[]> {
  const made: Made[] = [];
  for (const { id, tool, fixed } of pages) {
    for (const plan of (await tool.engine.tables?.(fixed)) ?? []) {
      // A codec table (codec-table.ts) is read from the engine's arguments for FFmpeg, with no run.
      if (!plan.general || plan.runs.length === 0) continue;
      const runs = [];
      const data = [];
      for (const args of plan.runs) {
        const result = await runTool(tool, tableRun(tool, args));
        runs.push({ args, text: result.text });
        data.push(result.data);
      }
      made.push({ page: id, tool, table: plan.read(data, runs.map((run) => run.text)), runs });
    }
  }
  return made;
}
const made = await generalTables();
const encodingOf = (table: PageTable) => Object.entries(ENCODINGS).find(([, facts]) => table.title === `${facts.name} test vectors` || table.title === `${facts.name} examples`)?.[0];

test('every row that names a source holds the value published there, and the tool gives every published value', async () => {
  const checked = new Set<string>();
  for (const { page, table, runs } of made) {
    const encoding = encodingOf(table);
    // A table says where each result is published, unless none is: then its note says the standard publishes none.
    const sourceAt = table.head.indexOf('Published in');
    if (sourceAt < 0) assert.equal(table.note, 'Each is this tool\'s answer, not a published test value.', `/${page}: "${table.title}"`);
    else assert.ok(table.rows.some((row) => row[sourceAt] !== '—'), `/${page}: "${table.title}" names a source`);
    table.rows.forEach((row, at) => {
      const { args, text } = runs[at]!;
      // The last cell is the tool's answer: as it printed it, or, decoded, in quotes or as bytes.
      const cell = row.at(-1)!;
      assert.ok(cell === text || cell === `"${text}"` || cell === `bytes ${text.match(/../g)?.join(' ')}`, `/${page}: "${cell}" is what the tool printed, "${text}"`);
      if (sourceAt < 0 || row[sourceAt] === '—') return;
      if (encoding) {
        const decode = table.head.at(-1) === 'Decoded';
        const vector = ENCODINGS[encoding]!.vectors.find((each) => (decode ? each.encoded === args.input : each.input === args.input))!;
        const published = PUBLISHED_ENCODINGS[encoding]?.[vector.input];
        assert.ok(published, `/${page}: ${encoding} of ${JSON.stringify(vector.input)} is said to be published in ${row[sourceAt]}, and no published value is written here`);
        // RFC 4648 writes Base16 in capitals; the tool writes small letters, as its page says.
        if (decode) assert.equal(text, vector.input, `/${page}: ${published} decodes to ${JSON.stringify(vector.input)}`);
        else assert.equal(encoding === 'hex' ? text.toUpperCase() : text, published, `/${page}: ${encoding} of ${JSON.stringify(vector.input)}`);
        assert.equal(vector.encoded, published);
        checked.add(`${encoding} ${vector.input}`);
      } else {
        const algorithm = args.algorithm as string;
        const published = PUBLISHED_DIGESTS[algorithm]?.[args.input as string];
        assert.ok(published, `/${page}: ${algorithm} of ${JSON.stringify(args.input)} is said to be published in ${row[sourceAt]}, and no published value is written here`);
        assert.equal(text, published, `/${page}: ${algorithm} of ${JSON.stringify(args.input)}`);
        checked.add(`${algorithm} ${args.input}`);
      }
    });
  }
  const written = [
    ...Object.entries(PUBLISHED_DIGESTS).flatMap(([algorithm, values]) => Object.keys(values).map((input) => `${algorithm} ${input}`)),
    ...Object.entries(PUBLISHED_ENCODINGS).flatMap(([encoding, values]) => Object.keys(values).map((input) => `${encoding} ${input}`)),
  ];
  // Those no page shows (SHA3-512 of "", which only a page fixing SHA3-512 would) are held to the tool that offers the algorithm.
  for (const [algorithm, values] of Object.entries(PUBLISHED_DIGESTS)) {
    for (const [input, published] of Object.entries(values)) {
      if (checked.has(`${algorithm} ${input}`)) continue;
      const tool = tools.find((each) => ['hash-generator', 'hash-blake3'].includes(each.id) && (each.engine.params.algorithm!.values as string[]).includes(algorithm))!;
      assert.equal((await runTool(tool, { input, algorithm })).text, published, `${tool.id}: ${algorithm} of ${JSON.stringify(input)}`);
      checked.add(`${algorithm} ${input}`);
    }
  }
  assert.deepEqual(written.filter((each) => !checked.has(each)), [], 'every published value written here is checked');
  // And the data names a source for exactly those.
  const named = [
    ...Object.entries(DIGESTS).flatMap(([algorithm, facts]) => facts.vectors.filter((vector) => vector.from).map((vector) => `${algorithm} ${vector.input}`)),
    ...Object.entries(ENCODINGS).flatMap(([encoding, facts]) => facts.vectors.filter((vector) => vector.from).map((vector) => `${encoding} ${vector.input}`)),
  ];
  assert.deepEqual(named.sort(), written.sort());
});

test('a digest is as long as its page says, and every algorithm the tools offer has its facts', () => {
  for (const { page, table, runs } of made) {
    if (encodingOf(table)) continue;
    for (const { args, text } of runs) {
      const facts = DIGESTS[args.algorithm as string]!;
      assert.match(text, new RegExp(`^[0-9a-f]{${facts.bits / 4}}$`), `/${page}: ${args.algorithm} gives ${facts.bits} bits`);
    }
    if (table.lead) {
      const algorithm = runs[0]!.args.algorithm as string;
      assert.equal(table.lead, `${algorithm} gives ${DIGESTS[algorithm]!.bits} bits, written as ${DIGESTS[algorithm]!.bits / 4} hex digits. Defined in ${DIGESTS[algorithm]!.standard}.`);
    }
  }
  for (const id of ['hash-generator', 'hash-sha256', 'hash-blake3', 'crc32-checksum']) {
    const tool = tools.find((each) => each.id === id)!;
    const offered = (tool.engine.params.algorithm!.values as string[]).filter((value) => value !== 'all');
    assert.deepEqual(offered.filter((name) => !DIGESTS[name]), [], `${id}: every algorithm it offers has its facts`);
  }
  // MD5 and SHA-1 say they are broken; every cryptographic hash points to the page for passwords, and a checksum says what it is for.
  const shown = (page: string) => made.filter((each) => each.page === page).map((each) => each.table);
  assert.match(shown('hash-md5')[0]!.note!, /MD5 is broken for collision resistance/);
  assert.match(shown('hash-sha1')[0]!.note!, /SHA-1 is broken for collision resistance/);
  assert.doesNotMatch(shown('hash-sha256')[0]!.note!, /broken/);
  for (const page of ['hash-md5', 'hash-sha256', 'hash-generator', 'hash-blake3', 'hash-sha3']) assert.equal(shown(page)[0]!.see?.path, 'argon2-hash');
  assert.ok(tools.some((tool) => tool.id === 'argon2-hash'));
  assert.equal(shown('crc32-checksum')[0]!.see, undefined);
  assert.match(shown('crc32-checksum')[0]!.note!, /A checksum catches accidental changes only/);
});

test('each encoding writes what its page says: whole groups, from its alphabet, and back again', async () => {
  const byTool: Record<string, [encode: string, decode?: string, args?: Args]> = {
    base64: ['base64-encode', 'base64-decode'], base32: ['base32-encoder'], hex: ['hex-encoder', 'hex-decoder'], base58: ['base58-encoder'],
    ascii85: ['base85-encoder', undefined, { variant: 'ascii85' }], z85: ['base85-encoder', undefined, { variant: 'z85' }], base45: ['base45-encoder'],
    url: ['url-encode', 'url-decode'], 'quoted-printable': ['quoted-printable'],
  };
  assert.deepEqual(Object.keys(byTool).sort(), Object.keys(ENCODINGS).sort());
  const tool = (id: string) => tools.find((each) => each.id === id)!;
  for (const [key, facts] of Object.entries(ENCODINGS)) {
    const [encoder, decoder, extra = {}] = byTool[key]!;
    for (const vector of facts.vectors) {
      const bytes = vector.hex ? { bytes: 'hex' } : {};
      const encoded = (await runTool(tool(encoder), { ...extra, ...bytes, input: vector.input, ...('direction' in tool(encoder).params ? { direction: 'encode' } : {}) })).text;
      assert.equal(key === 'hex' ? encoded.toUpperCase() : encoded, vector.encoded, `${key} of ${JSON.stringify(vector.input)}`);
      const decoded = (await runTool(tool(decoder ?? encoder), { ...extra, ...bytes, input: vector.encoded, ...(decoder ? {} : { direction: 'decode' }) })).text;
      assert.equal(decoded, vector.input, `${key}: ${vector.encoded} decodes back`);
      const length = vector.hex ? vector.input.length / 2 : new TextEncoder().encode(vector.input).length;
      if (facts.alphabet) {
        const strayed = [...encoded].filter((ch) => !facts.alphabet.includes(ch) && ch !== facts.pad);
        assert.deepEqual(strayed, [], `${key}: ${encoded} is written from its alphabet`);
      }
      if (facts.group) {
        const [inGroup, outGroup] = facts.group;
        const expected = facts.pad ? Math.ceil(length / inGroup) * outGroup : Math.floor(length / inGroup) * outGroup + (length % inGroup ? length % inGroup + 1 : 0);
        assert.equal(encoded.length, expected, `${key}: ${length} bytes make ${expected} characters`);
      }
    }
  }
  // Percent-encoding and quoted-printable say which bytes they keep; the vectors hold them to it.
  assert.equal((await runTool(tool('url-encode'), { input: "AZaz09-_.!~*'()" })).text, "AZaz09-_.!~*'()");
  assert.equal((await runTool(tool('url-encode'), { input: ' "#$&+,/:;<=>?@[\\]^`{|}' })).text, '%20%22%23%24%26%2B%2C%2F%3A%3B%3C%3D%3E%3F%40%5B%5C%5D%5E%60%7B%7C%7D');
  assert.equal((await runTool(tool('quoted-printable'), { input: 'a =\tb \t' })).text, 'a =3D\tb =09');
  const long = (await runTool(tool('quoted-printable'), { input: 'é'.repeat(40) })).text.split('\n');
  assert.ok(long.length > 1 && long.slice(0, -1).every((line) => line.endsWith('=') && line.length <= 76), 'a long line breaks with = before 76 characters');
});

test('the pages that show the vectors', async () => {
  const titled = (title: string) => made.filter((each) => each.table.title === title).map((each) => each.page).sort();
  assert.deepEqual(titled('SHA-256 test vectors'), ['hash-sha256']);
  assert.deepEqual(titled('SHA-384 test vectors'), ['hash-sha384']);
  assert.deepEqual(titled('Base64 test vectors'), ['base64', 'base64-decode', 'base64-encode']);
  assert.deepEqual(titled('Hex test vectors'), ['hex-decoder', 'hex-encoder', 'hex-to-text', 'text-to-hex']);
  // A page that changes what the tool writes (URL-safe Base64, Base58Check, a keyed hash) shows none.
  const base64 = tools.find((each) => each.id === 'base64-encode')!;
  assert.equal(await base64.engine.tables!({ direction: 'encode', urlSafe: true }), undefined);
  assert.equal(await tools.find((each) => each.id === 'base58-encoder')!.engine.tables!({ check: true }), undefined);
  assert.equal(await tools.find((each) => each.id === 'hash-blake3')!.engine.tables!({ key: 'k' }), undefined);
});
