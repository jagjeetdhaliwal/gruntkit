// Converters for image formats that browsers and canvases do not read: camera raw,
// HEIC, JPEG XL (both ways), JPEG 2000, OpenEXR and GIMP XCF. The decoding is done by
// WebAssembly libraries (see engines/wasm/codecs.ts), on the device, loaded only when
// one of these tools runs.
import { need, type ImageFormat, type Pixels, type Platform } from '../../platform.ts';
import { ToolError, type Engine, type FileData, type Param } from '../../registry.ts';
import { imagesToPdf } from '../pdf/create.ts';
import { PAPER_NAMES } from '../pdf/util.ts';
import { decodeHeic, decodeJpeg2000, decodeJxl, decodeWithMagick, encodeJxl, hasJpegReconstruction, jpeg2000Container } from '../wasm/codecs.ts';
import { decodeExr } from './exr.ts';
import { parseTiff, sniff } from './formats.ts';
import { exifBlock, withExif } from './exif-edit.ts';
import { encode, FORMAT_LABEL, inRange, loadImage, outputName, rasterOf, surfaceOf, wholeNumber } from './io.ts';

const MIME: Record<ImageFormat, string> = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif' };

const outputParams = (fallback: 'png' | 'jpeg'): Record<string, Param> => ({
  format: { type: 'enum', values: ['png', 'jpeg', 'webp'], default: fallback, description: 'Output format: png keeps every decoded pixel and any transparency; jpeg and webp are smaller (JPEG puts white behind transparency)' },
  quality: { type: 'number', default: 92, description: 'Encoder quality 1-100 for JPEG and WebP; ignored for PNG' },
});

async function writePixels(platform: Platform, pixels: Pixels, source: string, suffix: string, format: ImageFormat, quality: number): Promise<FileData> {
  const graphics = need(platform, 'graphics');
  const data = pixels.data instanceof Uint8ClampedArray ? pixels.data : new Uint8ClampedArray(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength);
  const bytes = await encode(graphics, surfaceOf(graphics, { width: pixels.width, height: pixels.height, data }), format, quality, '#ffffff');
  return { name: outputName(source, suffix, format), type: MIME[format], bytes };
}

const notEmpty = (file: FileData): FileData => {
  if (file.bytes.length === 0) throw new ToolError(`${file.name} is empty`);
  return file;
};

const summary = (out: FileData, pixels: Pixels, format: ImageFormat) => `${out.name}: ${pixels.width} x ${pixels.height} ${FORMAT_LABEL[format]}, ${out.bytes.length} bytes`;

// ------------------------------------------------------------------ camera raw

export const RAW_EXTENSIONS = ['.dng', '.cr2', '.cr3', '.crw', '.nef', '.nrw', '.arw', '.srf', '.sr2', '.raf', '.orf', '.rw2', '.pef', '.srw', '.x3f', '.3fr', '.fff', '.iiq', '.erf', '.kdc', '.dcr', '.mrw', '.mos', '.raw', '.rwl'];

/**
 * Shot details from the raw file's own EXIF, for raw formats built on TIFF (DNG, CR2, NEF, ARW and
 * others); empty for the rest (CR3, RAF and so on) and for values the camera did not record.
 */
function shotDetails(tags: Record<string, string | number>): Record<string, string | number> {
  const shot: Record<string, string | number> = {};
  const put = (key: string, value: string | number | undefined) => { if (value !== undefined && value !== '' && value !== 0) shot[key] = value; };
  // EXIF writes dates as 2020:12:29 14:24:45; shown as 2020-12-29 14:24:45.
  put('taken', typeof tags.dateTimeOriginal === 'string' ? tags.dateTimeOriginal.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3') : tags.dateTimeOriginal);
  put('exposure', tags.exposureTime);
  put('aperture', typeof tags.fNumber === 'number' && tags.fNumber > 0 ? `f/${tags.fNumber}` : undefined);
  put('iso', tags.iso);
  put('focalLength', typeof tags.focalLength === 'number' && tags.focalLength > 0 ? `${tags.focalLength} mm` : undefined);
  put('lens', tags.lensModel);
  return shot;
}

/** The words each shot detail is shown with. */
const SHOT_LABEL: Record<string, string> = { taken: 'Taken', exposure: 'Exposure', aperture: 'Aperture', iso: 'ISO', focalLength: 'Focal length', lens: 'Lens' };

export const rawToImage: Engine = {
  id: 'raw-decode',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: RAW_EXTENSIONS, description: 'Camera raw file: DNG, Canon CR2 or CR3, Nikon NEF, Sony ARW, Fujifilm RAF, Olympus ORF, Panasonic RW2, Pentax PEF and other formats LibRaw reads' },
    whiteBalance: { type: 'enum', values: ['camera', 'auto'], default: 'camera', description: 'camera uses the white balance the camera recorded; auto works it out from the picture' },
    ...outputParams('jpeg'),
  },
  async run(args, platform) {
    const file = notEmpty(args.input as FileData);
    // Options and shot details first: developing a raw file takes seconds.
    inRange(args.quality, 'quality', 1, 100);
    const tiff = parseTiff(file.bytes)?.tags ?? {};
    const shot = shotDetails(tiff);
    const decoded = await decodeWithMagick(file.bytes, file.name, 'raw', platform, { autoWhiteBalance: args.whiteBalance === 'auto' });
    const out = await writePixels(platform, decoded, file.name, '', args.format, args.quality);
    const make = decoded.properties['dng:make']?.trim() || (typeof tiff.make === 'string' ? tiff.make : '');
    const model = decoded.properties['dng:camera.model.name']?.trim() || (typeof tiff.model === 'string' ? tiff.model : '');
    const camera = [make, model.startsWith(make) ? model.slice(make.length).trim() : model].filter(Boolean).join(' ');
    // The shot details go into the JPEG or PNG as EXIF, so photo libraries file it under the day it was taken.
    const number = (value: unknown) => (typeof value === 'number' ? value : undefined);
    const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
    const details = {
      make: make || undefined, model: model || undefined, taken: text(tiff.dateTimeOriginal), exposure: text(tiff.exposureTime),
      fNumber: number(tiff.fNumber), iso: number(tiff.iso), focalLength: number(tiff.focalLength), lens: text(tiff.lensModel),
    };
    const kept = args.format !== 'webp' && Object.values(details).some((value) => value !== undefined);
    if (kept) out.bytes = withExif(out, exifBlock(details));
    return {
      text: [
        `${summary(out, decoded, args.format)} (from ${file.name}: camera raw${camera ? `, ${camera}` : ''}; developed by LibRaw with ${args.whiteBalance === 'auto' ? 'automatic' : 'the camera\'s'} white balance)`,
        ...Object.entries(shot).map(([key, value]) => `  ${SHOT_LABEL[key] ?? key}: ${value}`),
        ...(kept ? ['  These details are written into the file as EXIF.'] : args.format === 'webp' && Object.keys(shot).length ? ['  WebP output carries no EXIF here; choose JPEG or PNG to keep these details in the file.'] : []),
      ].join('\n'),
      data: { name: out.name, width: decoded.width, height: decoded.height, format: args.format, bytes: out.bytes.length, camera: { make, model }, shot },
      files: [out],
    };
  },
};

// ------------------------------------------------------------------ HEIC

const HEIC_ACCEPT = ['.heic', '.heif', '.hif', '.avci', 'image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence'];

export const heicToImage: Engine = {
  id: 'heic-decode',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: HEIC_ACCEPT, description: 'HEIC or HEIF photo, such as one from an iPhone' },
    which: { type: 'enum', values: ['primary', 'all'], default: 'primary', description: 'primary writes the main picture; all writes every picture the file holds (bursts and edits can hold several)' },
    ...outputParams('png'),
  },
  async run(args, platform) {
    const file = notEmpty(args.input as FileData);
    const { images, count } = await decodeHeic(file.bytes, file.name, platform, args.which);
    const files: FileData[] = [];
    for (const [n, image] of images.entries()) files.push(await writePixels(platform, image, file.name, images.length > 1 ? String(n + 1) : '', args.format, args.quality));
    const rows = images.map((image, n) => ({ name: files[n]!.name, width: image.width, height: image.height, primary: image.primary, alpha: image.alpha, bytes: files[n]!.bytes.length }));
    return {
      text: [`${file.name}: HEIF with ${count} picture${count === 1 ? '' : 's'}`, ...rows.map((row) => `  ${row.name}: ${row.width} x ${row.height} ${FORMAT_LABEL[args.format as ImageFormat]}, ${row.bytes} bytes${row.primary ? ' (main picture)' : ''}${row.alpha ? ', with transparency' : ''}`)].join('\n'),
      data: { images: count, files: rows },
      files,
    };
  },
};

export const heicToPdf: Engine = {
  id: 'heic-to-pdf',
  outputsFiles: true,
  params: {
    inputs: { type: 'file', multiple: true, required: true, accept: [...HEIC_ACCEPT, '.jpg', '.jpeg', '.png', 'image/jpeg', 'image/png'], description: 'One or more HEIC or HEIF photos, one page each, in order; JPEG and PNG pictures among them are placed as they are' },
    pageSize: { type: 'enum', values: ['fit', ...PAPER_NAMES], default: 'a4', description: '"fit" makes each page the size of its photo at 72 pixels an inch; a paper size fits the photo inside the margins, centred' },
    orientation: { type: 'enum', values: ['auto', 'portrait', 'landscape'], default: 'auto', description: 'For paper sizes: auto turns each page to match its photo' },
    margin: { type: 'number', default: 18, description: 'Blank border around each photo, in points (1/72 inch)' },
    quality: { type: 'number', default: 90, description: 'JPEG quality 1-100 for the photos in the PDF' },
  },
  async run(args, platform) {
    const files = args.inputs as FileData[];
    const quality = wholeNumber(args.quality, 'quality', 1, 100);
    const pages: FileData[] = [];
    let heic = 0;
    for (const file of files) {
      const kind = sniff(notEmpty(file).bytes);
      // iPhone exports mix in JPEG and PNG (screenshots, edits); those need no decoding.
      if (kind === 'jpeg' || kind === 'png') {
        pages.push(file);
        continue;
      }
      const { images } = await decodeHeic(file.bytes, file.name, platform, 'primary');
      // Keep the uploaded name, so each page line names the photo the user gave.
      pages.push({ ...(await writePixels(platform, images[0]!, file.name, '', 'jpeg', quality)), name: file.name });
      heic++;
    }
    const result = await imagesToPdf.run({ inputs: pages, pageSize: args.pageSize, orientation: args.orientation, margin: args.margin, dpi: 72 }, platform);
    const other = files.length - heic;
    const head = `${heic} HEIC photo${heic === 1 ? '' : 's'} decoded and placed as JPEG (quality ${quality})${other ? `; ${other} JPEG or PNG picture${other === 1 ? '' : 's'} placed as ${other === 1 ? 'it is' : 'they are'}` : ''}`;
    return { ...result, text: `${head}:\n${result.text}` };
  },
};

// ------------------------------------------------------------------ JPEG XL

export const jxlToImage: Engine = {
  id: 'jxl-decode',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['.jxl', 'image/jxl'], description: 'JPEG XL image' },
    ...outputParams('jpeg'),
  },
  async run(args, platform) {
    const file = notEmpty(args.input as FileData);
    const pixels = await decodeJxl(file.bytes, file.name, platform);
    const out = await writePixels(platform, pixels, file.name, '', args.format, args.quality);
    // The decoder here gives pixels only, so a JPEG packed into JPEG XL cannot be rebuilt byte for byte.
    const packed = hasJpegReconstruction(file.bytes);
    const note = packed ? `. ${file.name} holds a JPEG packed losslessly; this tool decodes it to pixels and encodes them afresh, so the result is not the original JPEG (libjxl's djxl can restore that exactly).` : '';
    return {
      text: `${summary(out, pixels, args.format)} (from ${file.name}: JPEG XL, ${file.bytes.length} bytes)${note}`,
      data: { name: out.name, width: pixels.width, height: pixels.height, format: args.format, bytes: out.bytes.length, packedJpeg: packed },
      files: [out],
    };
  },
};

export const imageToJxl: Engine = {
  id: 'jxl-encode',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['image/*'], description: 'Image to convert: JPEG, PNG, WebP, GIF (first frame), BMP or another format this platform decodes' },
    lossless: { type: 'boolean', default: false, description: 'Keep every pixel exactly; quality is then ignored. For a JPEG this is usually 2 to 4 times larger than the JPEG, as its decoded pixels are stored (this encoder cannot repack a JPEG bit for bit)' },
    quality: { type: 'number', default: 90, description: 'Quality 1-100 when not lossless: 90 looks like the original, lower is smaller' },
    effort: { type: 'number', default: 7, description: 'Encoder effort 1-9: higher takes longer and makes a slightly smaller file. Up to 20 megapixels at effort 1-7, 6 at effort 8-9; lossless at 8-9 can take many minutes' },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const file = args.input as FileData;
    const quality = inRange(args.quality, 'quality', 1, 100);
    const effort = wholeNumber(args.effort, 'effort', 1, 9);
    const image = await loadImage(file, graphics);
    const raster = rasterOf(image.surface);
    const bytes = await encodeJxl(raster, { quality, lossless: args.lossless, effort }, platform);
    const note = image.kind === 'jpeg'
      ? (args.lossless ? ' The JPEG\'s decoded pixels are stored exactly, which is larger than the JPEG; this encoder cannot repack a JPEG bit for bit, so for a smaller file untick Lossless.' : ' The pixels are encoded afresh; the JPEG is not repacked bit for bit.')
      : '';
    const base = file.name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'image';
    const name = `${base}.jxl`;
    const saving = file.bytes.length ? Math.round((1 - bytes.length / file.bytes.length) * 1000) / 10 : 0;
    return {
      text: `${name}: ${raster.width} x ${raster.height} JPEG XL (${args.lossless ? 'lossless' : `quality ${quality}`}, effort ${effort}), ${bytes.length} bytes, ${saving >= 0 ? `${saving}% smaller than` : `${-saving}% larger than`} ${file.name} (${file.bytes.length} bytes).${note}`,
      data: { name, width: raster.width, height: raster.height, lossless: args.lossless, quality: args.lossless ? 100 : quality, effort, bytes: bytes.length, inputBytes: file.bytes.length },
      files: [{ name, type: 'image/jxl', bytes }],
    };
  },
};

// ------------------------------------------------------------------ JPEG 2000

export const jpeg2000ToImage: Engine = {
  id: 'jpeg2000-decode',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['.jp2', '.j2k', '.j2c', '.jpc', '.jpf', '.jpx', '.jph', 'image/jp2', 'image/jpx'], description: 'JPEG 2000 image: a .jp2 file or a bare codestream (.j2k, .j2c)' },
    ...outputParams('jpeg'),
  },
  async run(args, platform) {
    const file = notEmpty(args.input as FileData);
    if (!jpeg2000Container(file.bytes)) throw new ToolError(`${file.name} is not a JPEG 2000 image (no JP2 signature or codestream marker)`);
    const decoded = await decodeJpeg2000(file.bytes, file.name, platform);
    const out = await writePixels(platform, decoded, file.name, '', args.format, args.quality);
    const { info } = decoded;
    const channels = info.components === 1 ? 'grey' : info.components === 2 ? 'grey with alpha' : info.components === 3 ? 'colour' : 'colour with alpha';
    return {
      text: `${summary(out, decoded, args.format)} (from ${file.name}: JPEG 2000 ${info.container === 'jp2' ? 'JP2 file' : 'codestream'}, ${channels}, ${info.bitsPerSample} bits per sample${info.bitsPerSample > 8 ? ', scaled to 8' : ''})`,
      data: { name: out.name, width: decoded.width, height: decoded.height, format: args.format, bytes: out.bytes.length, source: info },
      files: [out],
    };
  },
};

// ------------------------------------------------------------------ OpenEXR and XCF

export const exrToImage: Engine = {
  id: 'exr-decode',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['.exr', 'image/x-exr'], description: 'OpenEXR image (scan-line or tiled, any compression OpenEXR has)' },
    ...outputParams('png'),
  },
  async run(args, platform) {
    const file = notEmpty(args.input as FileData);
    // Common scan-line files are read here, in floating point up to the sRGB conversion; the rest by ImageMagick.
    const own = decodeExr(file.bytes);
    const decoded = own ? { ...own, format: 'EXR', properties: {}, layers: [] } : await decodeWithMagick(file.bytes, file.name, 'exr', platform);
    const out = await writePixels(platform, decoded, file.name, '', args.format, args.quality);
    return {
      text: `${summary(out, decoded, args.format)} (from ${file.name}: OpenEXR, linear light converted to sRGB at 8 bits per channel; values brighter than 1.0 are clipped to white)`,
      data: { name: out.name, width: decoded.width, height: decoded.height, format: args.format, bytes: out.bytes.length },
      files: [out],
    };
  },
};

export const xcfToImage: Engine = {
  id: 'xcf-decode',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['.xcf', 'image/x-xcf'], description: 'GIMP image (.xcf)' },
    ...outputParams('png'),
  },
  async run(args, platform) {
    const file = notEmpty(args.input as FileData);
    const decoded = await decodeWithMagick(file.bytes, file.name, 'xcf', platform);
    const out = await writePixels(platform, decoded, file.name, '', args.format, args.quality);
    return {
      text: [`${summary(out, decoded, args.format)} (from ${file.name}: GIMP XCF with ${decoded.layers.length} layer${decoded.layers.length === 1 ? '' : 's'}, flattened; hidden layers left out)`,
        ...decoded.layers.map((layer) => `  layer "${layer.name}": ${layer.width} x ${layer.height} at (${layer.left}, ${layer.top})${layer.visible ? '' : ' (hidden, left out)'}`)].join('\n'),
      data: { name: out.name, width: decoded.width, height: decoded.height, format: args.format, bytes: out.bytes.length, layers: decoded.layers },
      files: [out],
    };
  },
};
