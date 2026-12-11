import { ToolError } from '../../registry.ts';

// Apple binary property lists (bplist00), as in an app's Info.plist.

export function parseBinaryPlist(bytes: Uint8Array): unknown {
  if (new TextDecoder().decode(bytes.subarray(0, 8)) !== 'bplist00') throw new ToolError('Not a binary property list');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const trailer = bytes.length - 32;
  const offsetSize = bytes[trailer + 6]!;
  const refSize = bytes[trailer + 7]!;
  const count = Number(view.getBigUint64(trailer + 8));
  const top = Number(view.getBigUint64(trailer + 16));
  const tableAt = Number(view.getBigUint64(trailer + 24));
  const uint = (at: number, size: number) => { let v = 0; for (let i = 0; i < size; i++) v = v * 256 + bytes[at + i]!; return v; };
  const offsets = Array.from({ length: count }, (_, i) => uint(tableAt + i * offsetSize, offsetSize));
  const depth = { n: 0 };
  const read = (ref: number): unknown => {
    if (++depth.n > 10000) throw new ToolError('The property list is too deeply nested or loops');
    const at = offsets[ref];
    if (at === undefined) throw new ToolError('The property list is corrupt');
    const marker = bytes[at]!;
    const kind = marker >> 4;
    const info = marker & 0xf;
    const length = (): [number, number] => {
      if (info !== 0xf) return [info, at + 1];
      const size = 1 << (bytes[at + 1]! & 0xf);
      return [uint(at + 2, size), at + 2 + size];
    };
    switch (kind) {
      case 0x0: return info === 8 ? false : info === 9 ? true : null;
      case 0x1: { const size = 1 << info; return size === 8 ? Number(view.getBigInt64(at + 1)) : uint(at + 1, size); }
      case 0x2: return info === 2 ? view.getFloat32(at + 1) : view.getFloat64(at + 1);
      case 0x3: return new Date((view.getFloat64(at + 1) + 978307200) * 1000).toISOString();
      case 0x4: return `<${length()[0]} bytes of data>`;
      case 0x5: { const [n, start] = length(); return new TextDecoder('latin1').decode(bytes.subarray(start, start + n)); }
      case 0x6: { const [n, start] = length(); let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(view.getUint16(start + 2 * i)); return s; }
      case 0x8: return uint(at + 1, info + 1);
      case 0xa: { const [n, start] = length(); return Array.from({ length: n }, (_, i) => read(uint(start + i * refSize, refSize))); }
      case 0xd: {
        const [n, start] = length();
        const out: Record<string, unknown> = {};
        for (let i = 0; i < n; i++) out[String(read(uint(start + i * refSize, refSize)))] = read(uint(start + (n + i) * refSize, refSize));
        return out;
      }
      default: return null;
    }
  };
  return read(top);
}
