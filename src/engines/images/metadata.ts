// Reading and removing image metadata. Viewing parses the file's own bytes;
// removal either cuts metadata blocks out of the container (image data is
// copied unchanged) or, on request, decodes and re-encodes the pixels.
import { need } from '../../platform.ts';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { inspect, KIND_LABEL, stripJpeg, stripPng, stripWebp, type ImageInfo, type StripResult } from './formats.ts';
import { encode, FORMAT_LABEL, loadImage, outputName, sameFormat } from './io.ts';

const ORIENTATION: Record<number, string> = {
  1: 'upright as stored',
  2: 'mirror horizontally to display',
  3: 'rotate 180 degrees to display',
  4: 'mirror vertically to display',
  5: 'transpose (swap x and y) to display',
  6: 'rotate 90 degrees clockwise to display',
  7: 'transverse (swap x and y, then rotate 180 degrees) to display',
  8: 'rotate 270 degrees clockwise to display',
};

const TAG_LABEL: Record<string, string> = {
  description: 'Description', make: 'Camera make', model: 'Camera model', orientation: 'Orientation', resolution: 'Resolution', software: 'Software',
  dateTime: 'Modified (camera local time)', artist: 'Artist', copyright: 'Copyright', dateTimeOriginal: 'Taken (camera local time)',
  dateTimeDigitized: 'Digitized (camera local time)', offsetTimeOriginal: 'UTC offset when taken', exposureTime: 'Exposure time', fNumber: 'Aperture (f-number)',
  iso: 'ISO', exposureBias: 'Exposure bias (EV)', flash: 'Flash', focalLength: 'Focal length (mm)', focalLength35mm: 'Focal length, 35 mm equivalent (mm)',
  colorSpace: 'Colour space', pixelWidth: 'EXIF pixel width', pixelHeight: 'EXIF pixel height', cameraOwner: 'Camera owner',
  bodySerialNumber: 'Camera serial number', lensMake: 'Lens make', lensModel: 'Lens model',
};

/** Plain labels for the format details; a yes/no value reads as yes or no. */
const DETAIL_LABEL: Record<string, string> = {
  encoding: 'Encoding', bitsPerSample: 'Bits per sample', components: 'Colour channels', density: 'Density', photoshopIptcBlock: 'Photoshop/IPTC block',
  scans: 'Progressive scans', bitDepth: 'Bit depth', colorType: 'Colour type', interlaced: 'Interlaced', transparency: 'Transparency',
  animated: 'Animated', modified: 'Modified', frames: 'Frames', alpha: 'Alpha channel', version: 'Version', hasComment: 'Comment',
  bitsPerPixel: 'Bits per pixel', rowOrder: 'Row order', images: 'Images', sizes: 'Sizes', colourPrimaries: 'Colour primaries',
};
const detailLine = (key: string, value: string | number | boolean) => `${DETAIL_LABEL[key] ?? key}: ${value === true ? 'yes' : value === false ? 'no' : value}`;

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

export const imageMetadata: Engine = {
  id: 'image-metadata',
  params: {
    input: { type: 'file', required: true, accept: ['image/*'], description: 'Image file (JPEG, PNG, WebP, GIF, BMP, TIFF, ICO, AVIF or HEIC)' },
    focus: { type: 'enum', values: ['all', 'dimensions', 'exif'], default: 'all', description: 'What to report: everything, only the pixel dimensions, or only EXIF and other embedded metadata' },
  },
  async run(args, platform) {
    const file: FileData = args.input;
    if (file.bytes.length === 0) throw new ToolError(`${file.name} is empty`);
    const info: ImageInfo = inspect(file.bytes);
    if (info.format === 'svg') throw new ToolError(`${file.name} is an SVG, which is text rather than pixels; use svg-inspector for it`);
    if (info.format === 'unknown') throw new ToolError(`${file.name} is not a recognised image (checked for JPEG, PNG, WebP, GIF, BMP, TIFF, ICO, AVIF and HEIC signatures)`);
    let { width, height } = info;
    let measuredByDecoding = false;
    if ((width === undefined || height === undefined) && platform.graphics) {
      // A header that gives no size (an AVIF or HEIC without an ispe box, say): ask the decoder.
      try {
        const surface = await platform.graphics.decode(file.bytes);
        [width, height, measuredByDecoding] = [surface.width, surface.height, true];
      } catch (error) {
        if (!(error instanceof ToolError)) throw error;
      }
    }
    const orientation = info.exif?.orientation ?? 1;
    // The tag is honoured for JPEG everywhere; a decoder that measured the size has already applied whatever it honours.
    const swaps = orientation >= 5 && info.format === 'jpeg';
    const known = width !== undefined && height !== undefined;
    const divisor = known ? gcd(width!, height!) || 1 : 1;
    const aspectRatio = known ? `${width! / divisor}:${height! / divisor}` : undefined;
    // Two decimals, or two significant digits for a picture under 0.01 megapixels (40 x 30 is 0.0012, not 0).
    const mp = known ? (width! * height!) / 1e6 : 0;
    const megapixels = known ? (mp >= 0.01 ? Number(mp.toFixed(2)) : Number(mp.toPrecision(2))) : undefined;
    const dimensions = known ? { width, height, aspectRatio, megapixels, ...(swaps ? { displayWidth: height, displayHeight: width } : {}) } : {};
    const format = KIND_LABEL[info.format];
    const dimensionLine = known
      ? `${width} x ${height} px (aspect ratio ${aspectRatio}, ${megapixels} megapixels)${measuredByDecoding ? ', measured by decoding' : ''}`
      : 'unknown (this format\'s header is not parsed and it could not be decoded here)';
    const orientationLine = info.exif?.orientation !== undefined
      ? `EXIF orientation: ${orientation} (${ORIENTATION[orientation]})${swaps ? `, so it displays as ${height} x ${width}` : ''}`
      : undefined;

    const tags = info.exif?.tags ?? {};
    const gps = info.exif?.gps;
    const exifLines = Object.entries(tags).filter(([key]) => key !== 'orientation').map(([key, value]) => `  ${TAG_LABEL[key] ?? key}: ${value}`);
    const gpsLine = gps
      ? `GPS location: ${gps.latitude}, ${gps.longitude}${gps.altitude !== undefined ? `, altitude ${gps.altitude} m` : ''}${gps.timestamp ? `, at ${gps.timestamp}` : ''}`
      : undefined;
    const embedded = [
      ...(exifLines.length > 0 ? ['EXIF:', ...exifLines] : [info.exif ? 'EXIF: present, with none of the tags this tool reads' : 'EXIF: none']),
      ...(orientationLine ? [orientationLine] : []),
      gpsLine ?? 'GPS location: none',
      `XMP packet: ${info.hasXmp ? 'present (not parsed)' : 'none'}`,
      `ICC colour profile: ${info.hasIccProfile ? 'present' : 'none'}`,
      ...info.texts.map((entry) => `Text "${entry.key}": ${entry.value}`),
    ];
    const data = {
      name: file.name, format: info.format, bytes: info.bytes, ...dimensions,
      ...(info.exif?.orientation !== undefined ? { orientation } : {}),
      details: info.details,
      hasExif: info.exif !== undefined, hasGps: gps !== undefined, hasXmp: info.hasXmp, hasIccProfile: info.hasIccProfile,
      exif: tags, ...(gps ? { gps } : {}), texts: info.texts,
    };

    if (args.focus === 'dimensions') {
      return {
        text: [`${file.name}: ${dimensionLine}, ${format}`, ...(swaps && orientationLine ? [orientationLine] : [])].join('\n'),
        data: { name: file.name, format: info.format, ...dimensions, ...(info.exif?.orientation !== undefined ? { orientation } : {}) },
      };
    }
    // A location is the privacy risk people look for here: say so, and where to remove it.
    const gpsNote = gps ? { note: 'This photo records where it was taken (GPS). Remove Metadata (remove-metadata) strips the location before you share it.' } : {};
    if (args.focus === 'exif') return { text: [`${file.name} (${format})`, ...embedded].join('\n'), data, ...gpsNote };
    return {
      text: [
        `File: ${file.name}`,
        `Format: ${format}`,
        `Size: ${info.bytes} bytes`,
        `Dimensions: ${dimensionLine}`,
        ...Object.entries(info.details).map(([key, value]) => detailLine(key, value)),
        ...embedded,
      ].join('\n'),
      data,
      ...gpsNote,
    };
  },
};

const MIME: Record<string, string> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

export const removeMetadata: Engine = {
  id: 'image-remove-metadata',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['image/*'], description: 'Image file; lossless removal needs JPEG, PNG or WebP' },
    method: { type: 'enum', values: ['lossless', 'reencode'], default: 'lossless', description: 'lossless cuts metadata blocks out of the file and copies the image data unchanged (JPEG, PNG, WebP only); reencode decodes the pixels and writes a new file, which works for any readable format but recompresses lossy formats' },
    keepOrientation: { type: 'boolean', default: true, description: 'Lossless only: when the EXIF orientation is not 1, keep just that one tag so the picture still displays the right way up' },
    keepColorProfile: { type: 'boolean', default: true, description: 'Lossless only: keep an embedded ICC colour profile, which affects how colours display' },
    quality: { type: 'number', default: 92, description: 'Reencode only: encoder quality 1-100 for JPEG, WebP and AVIF' },
  },
  async run(args, platform) {
    const file: FileData = args.input;
    if (file.bytes.length === 0) throw new ToolError(`${file.name} is empty`);
    if (args.method === 'reencode') {
      const graphics = need(platform, 'graphics');
      const image = await loadImage(file, graphics);
      const format = sameFormat(image.kind);
      // The decoder gives one picture: an animation keeps only its first frame.
      const details = inspect(file.bytes).details;
      const frames = details.animated ? Number(details.frames ?? 0) : 0;
      const bytes = await encode(graphics, image.surface, format, args.quality, '#ffffff');
      const name = outputName(file.name, 'clean', format);
      const text = `${name}: ${image.surface.width} x ${image.surface.height} ${FORMAT_LABEL[format]}, ${bytes.length} bytes (from ${file.bytes.length} bytes). `
        + 'Re-encoded from decoded pixels: none of the original\'s metadata blocks remain, including any ICC colour profile (pixel values were not converted; the encoder may add its own standard sRGB profile)'
        + (format === 'png' ? '' : `; ${FORMAT_LABEL[format]} was recompressed at quality ${args.quality}, so the pixels are not identical`)
        + (image.orientation !== 1 ? `. EXIF orientation ${image.orientation} was applied to the pixels` : '')
        + (details.animated ? `. The image is animated${frames > 1 ? ` (${frames} frames)` : ''}: only the first frame was kept; use lossless to keep the animation` : '') + '.';
      return {
        text,
        data: {
          name, method: 'reencode', format, width: image.surface.width, height: image.surface.height, bytes: bytes.length, originalBytes: file.bytes.length, orientationApplied: image.orientation,
          ...(details.animated ? { animated: true, framesKept: 1, ...(frames > 1 ? { frames } : {}) } : {}),
        },
        files: [{ name, type: `image/${format}`, bytes }],
      };
    }
    const info = inspect(file.bytes);
    const options = { keepColorProfile: args.keepColorProfile, keepOrientation: args.keepOrientation };
    let result: StripResult;
    if (info.format === 'jpeg') result = stripJpeg(file.bytes, options);
    else if (info.format === 'png') result = stripPng(file.bytes, options);
    else if (info.format === 'webp') result = stripWebp(file.bytes, options);
    else if (info.format === 'unknown') throw new ToolError(`${file.name} is not an image file: its contents are not JPEG, PNG or WebP (nor another image format this site reads)`);
    // HEIC usually cannot be decoded where this runs, so "reencode" would be a dead end: convert it first.
    else if (info.format === 'heic') throw new ToolError(`${file.name} is HEIC, which cannot be cleaned here. Convert it with the HEIC to PNG tool first (it can also write JPEG), then remove the metadata from the file it gives`);
    else throw new ToolError(`Lossless removal works on JPEG, PNG and WebP; ${file.name} is ${KIND_LABEL[info.format]}. Set method to "reencode" to rebuild the file from its pixels instead`);
    const format = info.format;
    const name = outputName(file.name, 'clean', format);
    const removedBytes = result.removed.reduce((sum, item) => sum + item.bytes, 0);
    const text = `${name}: ${result.bytes.length} bytes (from ${file.bytes.length} bytes). `
      + (result.removed.length > 0
        ? `Removed ${result.removed.map((item) => `${item.what} (${item.bytes} bytes)`).join(', ')}`
        : 'No metadata blocks were found, so nothing was removed')
      + (result.kept.length > 0 ? `. Kept ${result.kept.join(', ')}` : '')
      + '. Image data was copied unchanged (not re-encoded).';
    return {
      text,
      data: { name, method: 'lossless', format, bytes: result.bytes.length, originalBytes: file.bytes.length, removedBytes, removed: result.removed, kept: result.kept },
      files: [{ name, type: MIME[format]!, bytes: result.bytes }],
    };
  },
};
