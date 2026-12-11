import { ToolError } from '../../registry.ts';
import type { BookSpec, Resource } from './epub.ts';
import { bodyOf, parseHtml, toXhtml } from './xhtml.ts';

// Mobipocket (.mobi, .prc, and the MOBI part of .azw files): a Palm database
// whose text records hold HTML, usually PalmDOC-compressed, with images in
// later records. DRM-protected books are refused. Books that hold only the
// newer KF8 format (most .azw3) are not supported.

export function palmDocDecompress(input: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  while (i < input.length) {
    const c = input[i++]!;
    if (c === 0 || (c >= 0x09 && c <= 0x7f)) out.push(c);
    else if (c >= 0x01 && c <= 0x08) for (let n = 0; n < c && i < input.length; n++) out.push(input[i++]!);
    else if (c >= 0xc0) out.push(0x20, c ^ 0x80);
    else {
      // 0x80-0xBF: a back-reference of 3-10 bytes, up to 2047 bytes back.
      const pair = (c << 8) | input[i++]!;
      const distance = (pair >> 3) & 0x7ff;
      const length = (pair & 7) + 3;
      const start = out.length - distance;
      if (distance === 0 || start < 0) throw new ToolError('The MOBI text is corrupt (a back-reference points before the start)');
      for (let n = 0; n < length; n++) out.push(out[start + n]!);
    }
  }
  return Uint8Array.from(out);
}

/** Bytes at the end of a text record that are not text (MOBI "extra data"). */
function trailingSize(record: Uint8Array, flags: number): number {
  let size = 0;
  for (let bit = 15; bit >= 1; bit--) {
    if (!(flags & (1 << bit))) continue;
    // A backward-encoded variable-length integer at the end gives this entry's size.
    let value = 0;
    let shift = 0;
    for (let i = record.length - size - 1, n = 0; i >= 0 && n < 4; i--, n++) {
      const b = record[i]!;
      value |= (b & 0x7f) << shift;
      shift += 7;
      if (b & 0x80) break;
    }
    size += value;
  }
  if (flags & 1) size += (record[record.length - size - 1]! & 3) + 1;
  return size;
}

const IMAGE_TYPES: [number[], string, string][] = [[[0xff, 0xd8], 'image/jpeg', 'jpg'], [[0x89, 0x50, 0x4e, 0x47], 'image/png', 'png'], [[0x47, 0x49, 0x46, 0x38], 'image/gif', 'gif'], [[0x42, 0x4d], 'image/bmp', 'bmp']];
const imageType = (b: Uint8Array) => IMAGE_TYPES.find(([sig]) => sig.every((v, i) => b[i] === v));

export function readMobi(bytes: Uint8Array): BookSpec & { notes: string[] } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = new TextDecoder('latin1').decode(bytes.subarray(60, 68));
  if (bytes.length < 86 || !['BOOKMOBI', 'TEXtREAd'].includes(type)) throw new ToolError('This is not a MOBI or PalmDOC e-book (no BOOKMOBI or TEXtREAd header)');
  const count = view.getUint16(76);
  const offsets = Array.from({ length: count }, (_, i) => view.getUint32(78 + i * 8));
  const record = (n: number) => bytes.subarray(offsets[n]!, n + 1 < count ? offsets[n + 1]! : bytes.length);
  const r0 = record(0);
  const r0v = new DataView(r0.buffer, r0.byteOffset, r0.byteLength);
  const compression = r0v.getUint16(0);
  const textRecords = r0v.getUint16(8);
  const textLength = r0v.getUint32(4);
  const encryption = r0v.getUint16(12);
  if (encryption !== 0) throw new ToolError('This book is DRM-protected; only DRM-free books can be converted');
  if (compression === 17480) throw new ToolError('This book uses HUFF/CDIC compression, which is not supported (it is rare outside Amazon\'s own files)');
  const notes: string[] = [];
  let title = new TextDecoder('latin1').decode(bytes.subarray(0, 32)).replace(/\0.*$/, '').replace(/_/g, ' ');
  let encoding = 'windows-1252';
  let firstImage = -1;
  let extraFlags = 0;
  const meta: Record<number, string[]> = {};
  let coverOffset = -1;
  if (type === 'BOOKMOBI' && new TextDecoder('latin1').decode(r0.subarray(16, 20)) === 'MOBI') {
    const headerLength = r0v.getUint32(20);
    const version = r0v.getUint32(36);
    if (version >= 8 && r0v.getUint32(24) !== 2 && headerLength < 0xe8) notes.push('This looks like a KF8 book');
    if (r0v.getUint32(28) === 65001) encoding = 'utf-8';
    if (version === 8) throw new ToolError('This is a KF8-only book (.azw3), which is not supported; MOBI files, including ones that hold both formats, are');
    const nameOffset = r0v.getUint32(84);
    const nameLength = r0v.getUint32(88);
    if (nameLength > 0 && nameOffset + nameLength <= r0.length) title = new TextDecoder(encoding).decode(r0.subarray(nameOffset, nameOffset + nameLength));
    firstImage = r0v.getUint32(108);
    if (headerLength >= 0xe4) extraFlags = r0v.getUint16(16 + 0xe2);
    if (r0v.getUint32(128) & 0x40) {
      const exth = 16 + headerLength;
      if (new TextDecoder('latin1').decode(r0.subarray(exth, exth + 4)) === 'EXTH') {
        const n = r0v.getUint32(exth + 8);
        let p = exth + 12;
        for (let i = 0; i < n && p + 8 <= r0.length; i++) {
          const t = r0v.getUint32(p);
          const len = r0v.getUint32(p + 4);
          const data = r0.subarray(p + 8, p + len);
          if (t === 201 && data.length >= 4) coverOffset = new DataView(data.buffer, data.byteOffset).getUint32(0);
          else (meta[t] ??= []).push(new TextDecoder(encoding).decode(data));
          p += len;
        }
      }
    }
  }
  if (compression !== 1 && compression !== 2) throw new ToolError(`Unknown MOBI compression type ${compression}`);
  const parts: Uint8Array[] = [];
  for (let n = 1; n <= textRecords && n < count; n++) {
    let rec = record(n);
    if (extraFlags) rec = rec.subarray(0, rec.length - trailingSize(rec, extraFlags));
    parts.push(compression === 2 ? palmDocDecompress(rec) : rec);
  }
  let raw = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) { raw.set(p, at); at += p.length; }
  if (textLength && raw.length > textLength) raw = raw.subarray(0, textLength);

  // filepos links point at byte offsets in the text; mark those places with anchors before decoding.
  const latin = new TextDecoder('latin1').decode(raw);
  const targets = [...new Set([...latin.matchAll(/filepos\s*=\s*["']?0*(\d+)/gi)].map((m) => Number(m[1])))].filter((n) => n < raw.length).sort((a, b) => b - a);
  const pieces: Uint8Array[] = [];
  let end = raw.length;
  for (const pos of targets) {
    // Do not split inside a tag.
    let insert = pos;
    const lt = latin.lastIndexOf('<', pos);
    if (lt >= 0 && latin.indexOf('>', lt) >= pos) insert = lt;
    pieces.unshift(raw.subarray(insert, end));
    pieces.unshift(new TextEncoder().encode(`<a id="filepos${pos}"></a>`));
    end = insert;
  }
  pieces.unshift(raw.subarray(0, end));
  const marked = new Uint8Array(pieces.reduce((s, p) => s + p.length, 0));
  at = 0;
  for (const p of pieces) { marked.set(p, at); at += p.length; }
  const decoded = new TextDecoder(encoding).decode(marked);
  // PalmDOC books hold plain text: blank lines separate paragraphs.
  const html = type === 'TEXtREAd' && !/<(p|br|h\d|div)\b/i.test(decoded)
    ? decoded.replace(/\r\n?/g, '\n').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${p.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br/>')}</p>`).join('\n')
    : bodyOf(decoded);

  // Images live in the records from firstImage on; recindex counts from 1.
  const resources: Resource[] = [];
  const imagePaths = new Map<number, string>();
  if (firstImage > 0 && firstImage < count) {
    for (let n = firstImage, index = 1; n < count; n++, index++) {
      const rec = record(n);
      const kind = imageType(rec);
      // Records that are not pictures (FLIS, FCIS, fonts, the end marker...) are skipped but still counted.
      if (!kind) continue;
      const path = `images/image${String(index).padStart(4, '0')}.${kind[2]}`;
      imagePaths.set(index, path);
      resources.push({ path, type: kind[1], bytes: rec.slice() });
    }
  }
  const coverPath = coverOffset >= 0 ? imagePaths.get(coverOffset + 1) : undefined;

  // Split into chapters at page breaks, and point filepos links at the right file.
  const chunks = html.split(/<mbp:pagebreak\s*\/?>/i).map((c) => c.trim()).filter((c) => c.replace(/<[^>]+>/g, '').trim() !== '' || /<img/i.test(c));
  const anchorFile = new Map<string, number>();
  chunks.forEach((c, i) => { for (const m of c.matchAll(/id="(filepos\d+)"/g)) anchorFile.set(m[1]!, i); });
  const file = (i: number) => `ch${String(i + 1).padStart(3, '0')}.xhtml`;
  const chapters = chunks.map((chunk, i) => {
    const body = toXhtml(parseHtml(chunk), (el, name, value) => {
      if (el === 'img' && name === 'recindex') return null;
      if (name === 'filepos') return null;
      if (['id', 'class', 'href', 'alt', 'title', 'lang', 'colspan', 'rowspan', 'align'].includes(name)) return value;
      return null;
    });
    const heading = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(body)?.[1]?.replace(/<[^>]+>/g, '').trim();
    return { title: heading || (i === 0 ? title : `Section ${i + 1}`), body, source: chunk, index: i };
  });
  // Rebuild img src and link targets from the original attributes (lost by the attribute filter above).
  for (const ch of chapters) {
    const srcs = [...ch.source.matchAll(/<img\b[^>]*recindex\s*=\s*["']?0*(\d+)/gi)].map((m) => imagePaths.get(Number(m[1])));
    let k = 0;
    ch.body = ch.body.replace(/<img\b([^>]*)\/>/g, (_, attrs: string) => {
      const src = srcs[k++];
      return src ? `<img src="../${src}"${attrs.replace(/\ssrc="[^"]*"/, '')}/>` : '';
    });
    const links = [...ch.source.matchAll(/<a\b[^>]*filepos\s*=\s*["']?0*(\d+)/gi)].map((m) => `filepos${Number(m[1])}`);
    let l = 0;
    ch.body = ch.body.replace(/<a\b(?![^>]*\sid="filepos)([^>]*)>/g, (whole, attrs: string) => {
      if (/\shref=/.test(attrs) || !links.length) return whole;
      const target = links[l++];
      if (!target) return whole;
      const where = anchorFile.get(target);
      return where === undefined ? whole : `<a href="${where === ch.index ? '' : file(where)}#${target}"${attrs}>`;
    });
  }
  if (meta[503]?.[0]) title = meta[503][0];
  return {
    metadata: {
      title: title.trim() || 'Untitled',
      creators: meta[100] ?? [],
      publisher: meta[101]?.[0] ?? '',
      description: (meta[103]?.[0] ?? '').replace(/<[^>]+>/g, ''),
      subjects: meta[105] ?? [],
      date: meta[106]?.[0] ?? '',
      language: meta[524]?.[0] ?? '',
      identifier: meta[104]?.[0] ? `urn:isbn:${meta[104][0]}` : '',
    },
    chapters: chapters.map(({ title: t, body }) => ({ title: t, body })),
    resources,
    coverPath,
    notes,
  };
}
