import type { Engine } from '../../registry.ts';
import { bytesParam, plainBytes } from '../developer/basen.ts';

/** The standards' data, which only a page's tables use: imported when the build asks for them, never in the browser. */
const standards = () => import('./standards.ts');

// CRCs by their Rocksoft model parameters, named as in Greg Cook's catalogue of parametrised CRC
// algorithms, plus Adler-32 (RFC 1950). Each model is checked against the catalogue's check value,
// the CRC of the ASCII bytes "123456789".

interface Model { width: number; poly: bigint; init: bigint; refin: boolean; refout: boolean; xorout: bigint; check: string; note: string }

const M = (width: number, poly: string, init: string, ref: boolean, xorout: string, check: string, note: string): Model =>
  ({ width, poly: BigInt(`0x${poly}`), init: BigInt(`0x${init}`), refin: ref, refout: ref, xorout: BigInt(`0x${xorout}`), check, note });

export const MODELS: Record<string, Model> = {
  'CRC-32': M(32, '04c11db7', 'ffffffff', true, 'ffffffff', 'cbf43926', 'ZIP, gzip, PNG, Ethernet'),
  'CRC-32C': M(32, '1edc6f41', 'ffffffff', true, 'ffffffff', 'e3069283', 'Castagnoli: iSCSI, ext4, SCTP'),
  'CRC-32/BZIP2': M(32, '04c11db7', 'ffffffff', false, 'ffffffff', 'fc891918', 'bzip2, AAL5'),
  'CRC-32/MPEG-2': M(32, '04c11db7', 'ffffffff', false, '00000000', '0376e6e7', 'MPEG transport streams, STM32 hardware CRC'),
  'CRC-16/ARC': M(16, '8005', '0000', true, '0000', 'bb3d', 'the classic "CRC-16", LHA'),
  'CRC-16/MODBUS': M(16, '8005', 'ffff', true, '0000', '4b37', 'Modbus RTU'),
  'CRC-16/CCITT-FALSE': M(16, '1021', 'ffff', false, '0000', '29b1', 'also IBM-3740'),
  'CRC-16/XMODEM': M(16, '1021', '0000', false, '0000', '31c3', 'XMODEM, ZMODEM'),
  'CRC-16/KERMIT': M(16, '1021', '0000', true, '0000', '2189', 'Kermit, Bluetooth'),
  'CRC-16/X-25': M(16, '1021', 'ffff', true, 'ffff', '906e', 'HDLC, X.25, IrDA'),
  'CRC-8': M(8, '07', '00', false, '00', 'f4', 'SMBus'),
  'CRC-8/MAXIM': M(8, '31', '00', true, '00', 'a1', 'Dallas 1-Wire'),
  'CRC-64/ECMA-182': M(64, '42f0e1eba9ea3693', '0000000000000000', false, '0000000000000000', '6c40df5f0b497347', 'ECMA-182'),
  'CRC-64/XZ': M(64, '42f0e1eba9ea3693', 'ffffffffffffffff', true, 'ffffffffffffffff', '995dc9bbdf1939fa', 'xz, also CRC-64/GO-ECMA'),
};

const ALGORITHMS = [...Object.keys(MODELS), 'Adler-32'];

function reflect(value: bigint, width: number): bigint {
  let out = 0n;
  for (let i = 0; i < width; i++) if (value & (1n << BigInt(i))) out |= 1n << BigInt(width - 1 - i);
  return out;
}

const tables = new Map<string, bigint[]>();

/** A byte-at-a-time table-driven CRC; reflected models shift right with the reflected polynomial. */
export function crc(bytes: Uint8Array, name: string): bigint {
  const model = MODELS[name]!;
  const width = BigInt(model.width);
  const mask = (1n << width) - 1n;
  const reflected = model.refin;
  let table = tables.get(name);
  if (!table) {
    const poly = reflected ? reflect(model.poly, model.width) : model.poly;
    const top = 1n << (width - 1n);
    table = Array.from({ length: 256 }, (_, n) => {
      let r = reflected ? BigInt(n) : BigInt(n) << (width - 8n);
      for (let k = 0; k < 8; k++) {
        if (reflected) r = r & 1n ? (r >> 1n) ^ poly : r >> 1n;
        else r = r & top ? ((r << 1n) ^ poly) & mask : (r << 1n) & mask;
      }
      return r;
    });
    tables.set(name, table);
  }
  let r = reflected ? reflect(model.init, model.width) : model.init;
  for (const byte of bytes) {
    if (reflected) r = (r >> 8n) ^ table[Number((r ^ BigInt(byte)) & 0xffn)]!;
    else r = ((r << 8n) & mask) ^ table[Number(((r >> (width - 8n)) ^ BigInt(byte)) & 0xffn)]!;
  }
  if (model.refout !== model.refin) r = reflect(r, model.width);
  return (r ^ model.xorout) & mask;
}

export function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i += 3800) {
    const end = Math.min(i + 3800, bytes.length);
    for (let j = i; j < end; j++) { a += bytes[j]!; b += a; }
    a %= 65521;
    b %= 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function compute(name: string, bytes: Uint8Array) {
  const value = name === 'Adler-32' ? BigInt(adler32(bytes)) : crc(bytes, name);
  const width = name === 'Adler-32' ? 32 : MODELS[name]!.width;
  return { algorithm: name, hex: value.toString(16).padStart(width / 4, '0'), decimal: value.toString(), usedBy: name === 'Adler-32' ? 'zlib streams' : MODELS[name]!.note };
}

export const checksum: Engine = {
  id: 'checksum',
  params: {
    input: { type: 'text', description: 'The data to checksum, as text or hex.', required: true },
    algorithm: { type: 'enum', values: [...ALGORITHMS, 'all'], description: 'Checksum: a CRC by its catalogue name (CRC-32 is the one ZIP, gzip and PNG use), Adler-32 (zlib), or all of them.', default: 'CRC-32' },
    bytes: { ...bytesParam, description: 'How the input is written: text (its UTF-8 bytes) or hex (for binary data, such as a firmware dump).' },
  },
  /** Each checksum's size, the document that defines it and its check value (see standards.ts). */
  tables: async (fixed) => (await standards()).digestTables(fixed.algorithm === 'all' ? undefined : fixed.algorithm, ALGORITHMS),
  run({ input, algorithm, bytes }) {
    const data = plainBytes(input, bytes);
    if (algorithm !== 'all') {
      const result = compute(algorithm, data);
      return { text: result.hex, data: { ...result, length: data.length } };
    }
    const results = ALGORITHMS.map((name) => compute(name, data));
    const pad = Math.max(...ALGORITHMS.map((name) => name.length)) + 2;
    return { text: results.map((r) => `${`${r.algorithm}:`.padEnd(pad)}${r.hex}`).join('\n'), data: { checksums: results, length: data.length } };
  },
};

/** The catalogue check value of every model, for tests. */
export const checkValues = (): [string, string, string][] =>
  Object.entries(MODELS).map(([name, model]) => [name, crc(new TextEncoder().encode('123456789'), name).toString(16).padStart(model.width / 4, '0'), model.check]);
