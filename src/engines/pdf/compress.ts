// Real PDF compression: pictures are made smaller, text and drawings are left as
// they are. Each image object is decoded (JPEG with the platform's decoder, Flate
// with fflate), shrunk to a target resolution for the largest size it is drawn
// at on any page, re-encoded as JPEG, and swapped in only when that is smaller.
// The pages themselves are never turned into pictures.
import { unzlibSync } from 'fflate';
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, PDFString, decodePDFRawStream } from 'pdf-lib';
import type { PDFDocument, PDFObject } from 'pdf-lib';
import { need, type Graphics, type Platform, type Surface } from '../../platform.ts';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { jpegOrientation } from '../images/formats.ts';
import { resample } from '../images/io.ts';
import { colorSpaceOf, filtersOf, isDefaultDecode, unpredict } from './inspect.ts';
import { describeFile, inputPdf, key, loadPdf, nameOf, numberOf, pdfFile, resolve, savePdf, stem } from './util.ts';

export const LEVELS = ['lossless', 'balanced', 'strong'] as const;
export type Level = (typeof LEVELS)[number];

/** Resolution in pixels per inch of the page, and JPEG quality 1-100. */
export interface Setting { dpi: number; quality: number }

export const LEVEL_SETTINGS: Record<Exclude<Level, 'lossless'>, Setting> = {
  balanced: { dpi: 150, quality: 70 },
  strong: { dpi: 100, quality: 50 },
};

/** Settings tried in turn when a target size is given, from the level's own down to the smallest. */
const LADDER: Setting[] = [
  { dpi: 150, quality: 70 }, { dpi: 150, quality: 55 }, { dpi: 120, quality: 50 }, { dpi: 100, quality: 50 },
  { dpi: 100, quality: 40 }, { dpi: 85, quality: 35 }, { dpi: 72, quality: 30 }, { dpi: 60, quality: 30 }, { dpi: 50, quality: 25 },
];

/** Images drawn nowhere we can see (in annotations, patterns or inline) are capped to this many inches on the longer side. */
const FALLBACK_INCHES = 11;
/** An image is resampled only when that removes more than this share of each side; smaller changes are not worth the blur. */
const MIN_SHRINK = 0.9;

// ---------------------------------------------------------------------------
// Where each image is drawn: a small reader for page content streams.

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
/** m1 then m2, as PDF's "cm" composes: the new CTM is m1 x CTM. */
const times = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
];

const isSpace = (c: number) => c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09 || c === 0x0c || c === 0x00;
const isDelimiter = (c: number) => c === 0x28 || c === 0x29 || c === 0x3c || c === 0x3e || c === 0x5b || c === 0x5d || c === 0x7b || c === 0x7d || c === 0x2f || c === 0x25;

type Token = { kind: 'number'; value: number } | { kind: 'name'; value: string } | { kind: 'op'; value: string } | { kind: 'other' };

/** Tokens of a content stream. Strings, arrays and dictionaries become `other`; inline image data is skipped. */
function* tokens(data: Uint8Array): Generator<Token> {
  let i = 0;
  const n = data.length;
  while (i < n) {
    const c = data[i]!;
    if (isSpace(c)) { i++; continue; }
    if (c === 0x25) { while (i < n && data[i] !== 0x0a && data[i] !== 0x0d) i++; continue; } // % comment
    if (c === 0x28) { // (string) with nesting and escapes
      let depth = 0;
      for (; i < n; i++) {
        const d = data[i]!;
        if (d === 0x5c) { i++; continue; }
        if (d === 0x28) depth++;
        else if (d === 0x29 && --depth === 0) { i++; break; }
      }
      yield { kind: 'other' };
      continue;
    }
    if (c === 0x3c && data[i + 1] !== 0x3c) { while (i < n && data[i] !== 0x3e) i++; i++; yield { kind: 'other' }; continue; } // <hex>
    if ((c === 0x3c && data[i + 1] === 0x3c) || (c === 0x3e && data[i + 1] === 0x3e)) { i += 2; yield { kind: 'other' }; continue; }
    if (c === 0x5b || c === 0x5d || c === 0x7b || c === 0x7d) { i++; yield { kind: 'other' }; continue; }
    if (c === 0x2f) { // /Name
      let j = i + 1;
      while (j < n && !isSpace(data[j]!) && !isDelimiter(data[j]!)) j++;
      let name = '';
      for (let k = i + 1; k < j; k++) name += String.fromCharCode(data[k]!);
      i = j;
      yield { kind: 'name', value: name.replace(/#([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16))) };
      continue;
    }
    let j = i;
    while (j < n && !isSpace(data[j]!) && !isDelimiter(data[j]!)) j++;
    if (j === i) { i++; continue; }
    let word = '';
    for (let k = i; k < j; k++) word += String.fromCharCode(data[k]!);
    i = j;
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) { yield { kind: 'number', value: Number(word) }; continue; }
    if (word === 'ID') {
      // Inline image data runs to whitespace, "EI", whitespace (or the end).
      i++;
      while (i < n && !(isSpace(data[i - 1]!) && data[i] === 0x45 && data[i + 1] === 0x49 && (i + 2 >= n || isSpace(data[i + 2]!)))) i++;
      i += 2;
      yield { kind: 'other' };
      continue;
    }
    yield { kind: 'op', value: word };
  }
}

function streamBytes(stream: PDFStream): Uint8Array | undefined {
  try {
    return stream instanceof PDFRawStream ? decodePDFRawStream(stream).decode() : stream.getContents();
  } catch {
    return undefined;
  }
}

/** Width and height in points of the largest placement of each image object. */
export function imagePlacements(doc: PDFDocument): Map<PDFRef, { width: number; height: number }> {
  const found = new Map<PDFRef, { width: number; height: number }>();
  const record = (ref: PDFRef, ctm: Matrix) => {
    const width = Math.hypot(ctm[0], ctm[1]);
    const height = Math.hypot(ctm[2], ctm[3]);
    const old = found.get(ref);
    found.set(ref, { width: Math.max(width, old?.width ?? 0), height: Math.max(height, old?.height ?? 0) });
  };

  const walk = (content: Uint8Array, resources: PDFDict | undefined, start: Matrix, depth: number, seen: Set<PDFRef>) => {
    const xobjects = resources ? (resolve(doc, resources.get(key('XObject'))) as PDFObject | undefined) : undefined;
    let ctm = start;
    const stack: Matrix[] = [];
    const operands: Token[] = [];
    for (const token of tokens(content)) {
      if (token.kind !== 'op') { operands.push(token); continue; }
      if (token.value === 'q') stack.push(ctm);
      else if (token.value === 'Q') ctm = stack.pop() ?? start;
      else if (token.value === 'cm' && operands.length >= 6) {
        const m = operands.slice(-6).map((t) => (t.kind === 'number' ? t.value : NaN)) as Matrix;
        if (m.every(Number.isFinite)) ctm = times(m, ctm);
      } else if (token.value === 'Do') {
        const nameToken = operands[operands.length - 1];
        const ref = nameToken?.kind === 'name' && xobjects instanceof PDFDict ? xobjects.get(key(nameToken.value)) : undefined;
        const object = ref instanceof PDFRef ? doc.context.lookup(ref) : undefined;
        if (ref instanceof PDFRef && object instanceof PDFStream) {
          const subtype = nameOf(doc, object.dict.get(key('Subtype')));
          if (subtype === 'Image') record(ref, ctm);
          else if (subtype === 'Form' && depth < 12 && !seen.has(ref)) {
            const bytes = streamBytes(object);
            const matrix = resolve(doc, object.dict.get(key('Matrix')));
            const m = matrix instanceof PDFArray && matrix.size() === 6 ? Array.from({ length: 6 }, (_, k) => numberOf(doc, matrix.get(k)) ?? NaN) as Matrix : IDENTITY;
            const own = resolve(doc, object.dict.get(key('Resources')));
            if (bytes) walk(bytes, own instanceof PDFDict ? own : resources, times(m.every(Number.isFinite) ? m : IDENTITY, ctm), depth + 1, new Set([...seen, ref]));
          }
        }
      }
      operands.length = 0;
    }
  };

  for (const page of doc.getPages()) {
    // Resources and Contents can be inherited from the page tree.
    let node: PDFDict | undefined = page.node;
    let resources: PDFDict | undefined;
    while (node && !resources) {
      const value = resolve(doc, node.get(key('Resources')));
      if (value instanceof PDFDict) resources = value;
      const parent = resolve(doc, node.get(key('Parent')));
      node = parent instanceof PDFDict ? parent : undefined;
    }
    const contents = resolve(doc, page.node.get(key('Contents')));
    const parts = contents instanceof PDFArray ? Array.from({ length: contents.size() }, (_, k) => resolve(doc, contents.get(k))) : [contents];
    const chunks = parts.filter((part): part is PDFStream => part instanceof PDFStream).map(streamBytes).filter((bytes): bytes is Uint8Array => !!bytes);
    const total = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length + 1, 0));
    let at = 0;
    for (const chunk of chunks) { total.set(chunk, at); at += chunk.length; total[at++] = 0x0a; }
    walk(total, resources, IDENTITY, 0, new Set());
  }
  return found;
}

// ---------------------------------------------------------------------------
// Decoding and re-encoding one image

interface Candidate { ref: PDFRef; stream: PDFStream; width: number; height: number; components: 1 | 3; keepColorSpace: boolean }

/** Why an image is left alone, or what is needed to re-encode it. */
function inspectImage(doc: PDFDocument, ref: PDFRef, stream: PDFStream, masks: Set<PDFRef>): Candidate | string {
  const dict = stream.dict;
  if (masks.has(ref)) return 'it is a mask';
  if (resolve(doc, dict.get(key('ImageMask')))?.toString() === 'true') return 'it is a stencil mask';
  if (resolve(doc, dict.get(key('Mask'))) instanceof PDFArray) return 'it has colour-key masking, which lossy compression would break';
  const smask = resolve(doc, dict.get(key('SMask')));
  if (smask instanceof PDFStream && smask.dict.has(key('Matte'))) return 'its soft mask is pre-multiplied (Matte)';
  const width = numberOf(doc, dict.get(key('Width'))) ?? 0;
  const height = numberOf(doc, dict.get(key('Height'))) ?? 0;
  if (!(width > 0 && height > 0)) return 'it has no size';
  const filters = filtersOf(doc, dict);
  const dct = filters.length === 1 && (filters[0] === 'DCTDecode' || filters[0] === 'DCT');
  const flate = filters.length === 1 && (filters[0] === 'FlateDecode' || filters[0] === 'Fl');
  if (!dct && !flate) return `filter ${filters.join('+') || 'none'} is not re-encoded`;
  const space = colorSpaceOf(doc, dict.get(key('ColorSpace')));
  const indexed = space.name.startsWith('Indexed');
  if (!(space.components === 1 || space.components === 3) || space.name.startsWith('Separation') || space.name === 'DeviceN' || space.name === 'Lab') return `colour space ${space.name} is not re-encoded`;
  const bits = numberOf(doc, dict.get(key('BitsPerComponent'))) ?? 8;
  if (indexed ? flate && ![1, 2, 4, 8].includes(bits) : bits !== 8) return `${bits} bits per component is not re-encoded`;
  if (!isDefaultDecode(doc, dict, indexed ? 1 : space.components, indexed, bits)) return 'it has a non-default /Decode array';
  if (indexed && dct) return 'an indexed JPEG is not re-encoded';
  // A JPEG keeps its colour space when that has three components; grey and palette images become DeviceRGB.
  return { ref, stream, width, height, components: indexed ? 3 : space.components as 1 | 3, keepColorSpace: !indexed && space.components === 3 };
}

/** Indexed colour: the palette, as RGB triples. */
function palette(doc: PDFDocument, dict: PDFDict): Uint8Array | undefined {
  const space = resolve(doc, dict.get(key('ColorSpace')));
  if (!(space instanceof PDFArray)) return undefined;
  if (colorSpaceOf(doc, space.get(1)).components !== 3) return undefined;
  const lookup = resolve(doc, space.get(3));
  if (lookup instanceof PDFStream) return streamBytes(lookup);
  if (lookup instanceof PDFString || lookup instanceof PDFHexString) return lookup.asBytes();
  return undefined;
}

/** Decode a Flate image to an opaque surface. */
function decodeFlate(doc: PDFDocument, graphics: Graphics, c: Candidate): Surface | undefined {
  const dict = c.stream.dict;
  let data: Uint8Array;
  try {
    data = unzlibSync(c.stream.getContents());
  } catch {
    return undefined;
  }
  const indexed = colorSpaceOf(doc, dict.get(key('ColorSpace'))).name.startsWith('Indexed');
  const bits = numberOf(doc, dict.get(key('BitsPerComponent'))) ?? 8;
  const samples = indexed ? 1 : c.components;
  const rowBytes = Math.ceil((c.width * samples * bits) / 8);
  let parms = resolve(doc, dict.get(key('DecodeParms')));
  if (parms instanceof PDFArray) parms = parms.size() > 0 ? resolve(doc, parms.get(0)) : undefined;
  const predictor = parms instanceof PDFDict ? numberOf(doc, parms.get(key('Predictor'))) ?? 1 : 1;
  let rows: Uint8Array | undefined;
  if (predictor >= 10) rows = unpredict(data, rowBytes, Math.max(1, (samples * bits) / 8), c.height);
  else if (predictor === 1 && data.length >= rowBytes * c.height) rows = data;
  if (!rows) return undefined;
  const colours = indexed ? palette(doc, dict) : undefined;
  if (indexed && !colours) return undefined;
  const surface = graphics.create(c.width, c.height);
  const image = surface.context.createImageData(c.width, c.height);
  const out = image.data;
  for (let y = 0; y < c.height; y++) {
    const row = y * rowBytes;
    for (let x = 0; x < c.width; x++) {
      const o = (y * c.width + x) * 4;
      if (indexed) {
        const bit = x * bits;
        const index = (rows[row + (bit >> 3)]! >> (8 - bits - (bit & 7))) & ((1 << bits) - 1);
        out[o] = colours![index * 3] ?? 0; out[o + 1] = colours![index * 3 + 1] ?? 0; out[o + 2] = colours![index * 3 + 2] ?? 0;
      } else if (samples === 1) {
        out[o] = out[o + 1] = out[o + 2] = rows[row + x]!;
      } else {
        out[o] = rows[row + x * 3]!; out[o + 1] = rows[row + x * 3 + 1]!; out[o + 2] = rows[row + x * 3 + 2]!;
      }
      out[o + 3] = 255;
    }
  }
  surface.context.putImageData(image, 0, 0);
  return surface;
}

async function decodeJpeg(graphics: Graphics, stream: PDFStream): Promise<Surface | undefined> {
  // PDF readers ignore a JPEG's EXIF orientation, so it is hidden from the decoder here too.
  const bytes = stream.getContents();
  try {
    return await graphics.decode(jpegOrientation(bytes)?.neutral ?? bytes);
  } catch {
    return undefined;
  }
}

/** The pixel size for drawing `c` at `dpi` where it appears largest; never more than it has. */
function targetSize(c: Candidate, placed: { width: number; height: number } | undefined, dpi: number): { width: number; height: number } {
  let scale: number;
  if (placed && placed.width > 0 && placed.height > 0) scale = Math.max((placed.width / 72) * dpi / c.width, (placed.height / 72) * dpi / c.height);
  else scale = (FALLBACK_INCHES * dpi) / Math.max(c.width, c.height);
  if (scale >= MIN_SHRINK) return { width: c.width, height: c.height };
  return { width: Math.max(1, Math.round(c.width * scale)), height: Math.max(1, Math.round(c.height * scale)) };
}

interface Pass { bytes: Uint8Array; pages: number; imagesFound: number; imagesChanged: number; imageBytesBefore: number; imageBytesAfter: number; skipped: Record<string, number> }

/** One compression pass over a fresh copy of the document. */
async function compressOnce(file: FileData, graphics: Graphics | undefined, setting: Setting | undefined): Promise<Pass> {
  const doc = await loadPdf(file);
  const pass: Pass = { bytes: file.bytes, pages: doc.getPageCount(), imagesFound: 0, imagesChanged: 0, imageBytesBefore: 0, imageBytesAfter: 0, skipped: {} };
  if (setting && graphics) {
    const images: [PDFRef, PDFStream][] = [];
    const masks = new Set<PDFRef>();
    for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
      if (!(object instanceof PDFStream) || nameOf(doc, object.dict.get(key('Subtype'))) !== 'Image') continue;
      images.push([ref, object]);
      for (const name of ['SMask', 'Mask']) {
        const mask = object.dict.get(key(name));
        if (mask instanceof PDFRef) masks.add(mask);
      }
    }
    const placements = imagePlacements(doc);
    for (const [ref, stream] of images) {
      if (masks.has(ref)) continue;
      pass.imagesFound++;
      const before = stream.getContentsSize();
      pass.imageBytesBefore += before;
      const candidate = inspectImage(doc, ref, stream, masks);
      const skip = (reason: string) => { pass.skipped[reason] = (pass.skipped[reason] ?? 0) + 1; pass.imageBytesAfter += before; };
      if (typeof candidate === 'string') { skip(candidate); continue; }
      const dct = filtersOf(doc, stream.dict)[0]?.startsWith('DCT') ?? false;
      const source = dct ? await decodeJpeg(graphics, stream) : decodeFlate(doc, graphics, candidate);
      if (!source || source.width !== candidate.width || source.height !== candidate.height) { skip('it could not be decoded here'); continue; }
      const size = targetSize(candidate, placements.get(ref), setting.dpi);
      const surface = size.width === source.width && size.height === source.height ? source : resample(graphics, source, size.width, size.height);
      const jpeg = await graphics.encode(surface, 'jpeg', setting.quality / 100);
      if (jpeg.length >= before) { skip('re-encoding did not make it smaller'); continue; }
      const dict = doc.context.obj({});
      dict.set(key('Type'), PDFName.of('XObject'));
      dict.set(key('Subtype'), PDFName.of('Image'));
      dict.set(key('Width'), PDFNumber.of(size.width));
      dict.set(key('Height'), PDFNumber.of(size.height));
      dict.set(key('BitsPerComponent'), PDFNumber.of(8));
      // The encoder writes three-channel JPEG, so grey and palette images become DeviceRGB.
      const space = stream.dict.get(key('ColorSpace'));
      dict.set(key('ColorSpace'), candidate.keepColorSpace && space ? space : PDFName.of('DeviceRGB'));
      dict.set(key('Filter'), PDFName.of('DCTDecode'));
      for (const keep of ['SMask', 'Mask', 'Intent', 'Interpolate', 'Metadata', 'OC', 'Alternates', 'StructParent', 'Name']) {
        const value = stream.dict.get(key(keep));
        if (value !== undefined) dict.set(key(keep), value);
      }
      doc.context.assign(ref, PDFRawStream.of(dict, jpeg));
      pass.imagesChanged++;
      pass.imageBytesAfter += jpeg.length;
    }
  }
  const packed = await savePdf(doc);
  if (packed.length < file.bytes.length) pass.bytes = packed;
  else { pass.imagesChanged = 0; pass.imageBytesAfter = pass.imageBytesBefore; } // The original is returned, unchanged.
  return pass;
}

const kb = (bytes: number) => (bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(2)} MB`);

export const pdfCompress: Engine = {
  id: 'pdf-compress',
  outputsFiles: true,
  params: {
    input: inputPdf,
    level: { type: 'enum', values: LEVELS, default: 'balanced', description: 'lossless only re-packs the file structure (no picture changes); balanced re-encodes pictures as JPEG quality 70 at up to 150 pixels per inch of the largest size they are drawn on a page; strong uses quality 50 at up to 100 pixels per inch. A picture is swapped in only if smaller; pages are never turned into pictures. Masks, colour-keyed, CMYK, JPEG 2000, JBIG2 and CCITT images are left as they are.' },
    targetKb: { type: 'number', default: 0, description: 'Aim for at most this many KB (1000 bytes each): quality and resolution are stepped down from the level’s settings until the file fits, to JPEG quality 25 at 50 pixels per inch at the least; if it still does not fit, the result says how close it got and why. 0 for no target.' },
  },
  async run(args, platform: Platform) {
    const file = args.input as FileData;
    const level = args.level as Level;
    const target = Number(args.targetKb);
    // 10,000,000 KB is 10 GB, far beyond any PDF this can read; Infinity or 1e308 would print as "Infinity bytes".
    if (!(target >= 0) || target > 10_000_000) throw new ToolError('"targetKb" must be from 0 to 10,000,000 (10 GB); 0 sets no target');
    const targetBytes = Math.floor(target * 1000);
    if (level === 'lossless' && target > 0) throw new ToolError('A target size needs pictures to be recompressed; use level balanced or strong with "targetKb"');
    const graphics = level === 'lossless' ? undefined : need(platform, 'graphics');

    let settings: (Setting | undefined)[];
    if (level === 'lossless') settings = [undefined];
    else {
      const start = LEVEL_SETTINGS[level];
      settings = target > 0 ? [start, ...LADDER.filter((s) => s.dpi < start.dpi || (s.dpi === start.dpi && s.quality < start.quality))] : [start];
    }

    let pass: Pass | undefined;
    let used: Setting | undefined;
    for (const setting of settings) {
      pass = await compressOnce(file, graphics, setting);
      used = setting;
      if (target === 0 || pass.bytes.length <= targetBytes) break;
      if (pass.imagesChanged === 0 && pass.imagesFound === 0) break; // Nothing left that a lower setting could change.
    }
    const result = pass!;
    const original = file.bytes.length;
    const after = result.bytes.length;
    const changed = after < original;
    const savedPercent = Math.round(((original - after) / original) * 1000) / 10;
    const fits = target > 0 ? after <= targetBytes : undefined;
    const out = pdfFile(`${stem(file.name)}-compressed.pdf`, result.bytes);
    const skippedText = Object.entries(result.skipped).map(([reason, n]) => `${n} because ${reason}`).join('; ');
    const pictures = result.imagesFound > 0;
    // What is left over besides the pictures, to say truthfully why a target was missed.
    const rest = after - result.imageBytesAfter;
    const missed = !pictures
      ? `this PDF has no pictures to shrink, and the rest of it (text, fonts, drawings) takes ${kb(after)}`
      : rest > targetBytes
        ? `the rest of the file (text, fonts, other content) takes ${kb(rest)} by itself, more than the target`
        : `the pictures still take ${kb(result.imageBytesAfter)} at that setting, and the rest of the file ${kb(rest)}`;
    const lines = [
      describeFile(out, result.pages),
      changed ? `${original} -> ${after} bytes (${kb(original)} -> ${kb(after)}, ${savedPercent}% smaller)` : `Not made smaller (the best result was not below ${original} bytes), so the original bytes are returned unchanged`,
      !used ? 'Lossless: the file structure was re-packed; pictures, fonts and text are unchanged.'
        : !pictures ? `This PDF has no pictures to shrink; only the file structure was re-packed${changed ? ` (${savedPercent}% smaller)` : ''}.`
          : `Pictures: ${result.imagesChanged} of ${result.imagesFound} re-encoded as JPEG quality ${used.quality} at up to ${used.dpi} pixels per inch${result.imagesChanged ? ` (${kb(result.imageBytesBefore)} of picture data became ${kb(result.imageBytesAfter)})` : ''}${skippedText ? `; left as they were: ${skippedText}` : ''}.`,
      ...(used && pictures ? ['Text and drawings are kept as they were (not turned into pictures).'] : []),
      ...(fits === undefined ? [] : [fits ? `Within the target of ${target} KB (${targetBytes} bytes).` : `Could not reach the target of ${target} KB (${targetBytes} bytes)${pictures ? ` even at JPEG quality ${used?.quality} and ${used?.dpi} pixels per inch` : ''}: ${missed}.`]),
    ];
    return {
      text: lines.join('\n'),
      data: {
        file: out.name, pages: result.pages, level, originalBytes: original, bytes: after, savedBytes: original - after, savedPercent, changed,
        imagesFound: result.imagesFound, imagesChanged: result.imagesChanged, imageBytesBefore: result.imageBytesBefore, imageBytesAfter: result.imageBytesAfter,
        ...(used ? { dpi: used.dpi, quality: used.quality } : {}),
        ...(target > 0 ? { targetBytes, fits } : {}),
      },
      files: [out],
    };
  },
};
