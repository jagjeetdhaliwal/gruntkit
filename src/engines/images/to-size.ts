// Compress an image until its file fits a size limit, as upload forms ask
// ("photo between 20 KB and 50 KB"). The quality is found by binary search with
// the platform's own encoder; when even the lowest quality is too big, the
// picture is made about 10% smaller per step and searched again. Never enlarged.
import { need, type Graphics, type ImageFormat, type Surface } from '../../platform.ts';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { KIND_LABEL } from './formats.ts';
import { encode, FORMAT_LABEL, loadImage, outputName, resample, sameFormat, wholeNumber } from './io.ts';

const MIME: Record<ImageFormat, string> = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif' };

/** The quality search runs between these; below 30 JPEG and WebP look visibly blocky. */
export const LOWEST_QUALITY = 30;
export const HIGHEST_QUALITY = 95;
/** The picture is not made smaller than this on its longer side. */
const SMALLEST_SIDE = 16;

// A limit is met under both ways of counting a kilobyte: the maximum in thousands of
// bytes (the smaller reading) and the minimum in 1024s (the larger reading).
export const maxBytesOf = (kb: number): number => Math.floor(kb * 1000);
export const minBytesOf = (kb: number): number => Math.ceil(kb * 1024);

const kb = (bytes: number): string => `${(bytes / 1024).toFixed(1)} KB`;

interface Attempt { bytes: Uint8Array; quality: number | undefined; width: number; height: number }

/** The highest quality from LOWEST to HIGHEST whose encoding fits; when even the lowest does not, `fits` is false. */
async function bestQuality(encodeAt: (quality: number) => Promise<Uint8Array>, maxBytes: number): Promise<{ bytes: Uint8Array; quality: number; fits: boolean }> {
  const lowest = await encodeAt(LOWEST_QUALITY);
  if (lowest.length > maxBytes) return { bytes: lowest, quality: LOWEST_QUALITY, fits: false };
  let best = { bytes: lowest, quality: LOWEST_QUALITY, fits: true };
  let low = LOWEST_QUALITY + 1;
  let high = HIGHEST_QUALITY;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const bytes = await encodeAt(mid);
    if (bytes.length <= maxBytes) { best = { bytes, quality: mid, fits: true }; low = mid + 1; }
    else high = mid - 1;
  }
  return best;
}

export const imageCompressToSize: Engine = {
  id: 'image-compress-to-size',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['image/*'], description: 'Image file (PNG, JPEG, WebP, AVIF, GIF first frame, BMP)' },
    maxKb: { type: 'number', required: true, description: 'Largest file size allowed, in KB. Counted as thousands of bytes, so the result also fits a form that counts 1 KB as 1024 bytes.' },
    minKb: { type: 'number', default: 0, description: 'Smallest file size allowed, in KB (some forms give a range such as 20 to 50 KB); 0 for none. Counted as 1024 bytes per KB, so the result also fits a form that counts 1000.' },
    format: { type: 'enum', values: ['jpeg', 'webp', 'same'], default: 'jpeg', description: 'Output format: jpeg (what most forms accept), webp, or "same" to keep the input’s PNG, JPEG, WebP or AVIF (PNG is lossless, so only its pixel size can change).' },
    maxSide: { type: 'number', default: 0, description: 'Also shrink so the longer side is at most this many pixels; 0 for no limit. Never enlarges.' },
    background: { type: 'string', default: '#ffffff', description: 'Colour placed behind transparent pixels when the output is JPEG, which has no alpha channel' },
  },
  async run(args, platform) {
    const graphics: Graphics = need(platform, 'graphics');
    const file = args.input as FileData;
    if (!(args.maxKb > 0 && args.maxKb <= 1_000_000)) throw new ToolError('"maxKb" must be more than 0 and at most 1000000');
    if (!(args.minKb >= 0)) throw new ToolError('"minKb" must be 0 or more');
    const maxBytes = maxBytesOf(args.maxKb);
    const minBytes = args.minKb > 0 ? minBytesOf(args.minKb) : 0;
    if (minBytes > maxBytes) throw new ToolError(`"minKb" (${args.minKb}) must be below "maxKb" (${args.maxKb}); counted safely that is ${minBytes} bytes against ${maxBytes}`);
    const maxSide = wholeNumber(args.maxSide, 'maxSide', 0, 100000);

    const image = await loadImage(file, graphics);
    const format: ImageFormat = args.format === 'same' ? sameFormat(image.kind) : args.format;
    const lossy = format !== 'png';
    const W = image.surface.width;
    const H = image.surface.height;
    const longer = Math.max(W, H);

    const sizeAt = (scale: number) => ({ width: Math.max(1, Math.round(W * scale)), height: Math.max(1, Math.round(H * scale)) });
    const surfaceAt = (scale: number): Surface => (scale === 1 ? image.surface : resample(graphics, image.surface, sizeAt(scale).width, sizeAt(scale).height));

    // Already within the limit, in the format asked for, at an allowed size and the right way up: re-encoding could
    // only make it worse (a 3.8 KB PNG under a 10 KB limit came back smaller in pixels and bigger in bytes).
    const fitsAsIs = file.bytes.length <= maxBytes && file.bytes.length >= minBytes && image.kind === format
      && !(maxSide > 0 && longer > maxSide) && image.orientation === 1;
    if (fitsAsIs) {
      const name = outputName(file.name, 'compressed', format);
      return {
        text: `${name}: ${file.bytes.length} bytes (${kb(file.bytes.length)}), ${W} x ${H}, unchanged: ${file.name} is already within the limit of ${minBytes > 0 ? `${args.minKb} to ` : 'at most '}${args.maxKb} KB (${minBytes > 0 ? `${minBytes} to ` : 'at most '}${maxBytes} bytes), so it was not re-encoded.`,
        data: { name, format, bytes: file.bytes.length, quality: null, width: W, height: H, resized: false, inRange: true, unchanged: true, maxBytes, minBytes, source: { name: file.name, format: image.kind, width: W, height: H, bytes: file.bytes.length } },
        files: [{ name, type: MIME[format], bytes: file.bytes }],
      };
    }

    let scale = maxSide > 0 && longer > maxSide ? maxSide / longer : 1;
    let found: Attempt | undefined;
    let steps = 0;
    let smallest: Attempt | undefined;
    for (;;) {
      const surface = surfaceAt(scale);
      const encodeAt = (quality: number) => encode(graphics, surface, format, quality, args.background);
      const attempt = lossy ? await bestQuality(encodeAt, maxBytes) : { bytes: await encodeAt(100), quality: undefined, fits: false };
      if (!lossy) attempt.fits = attempt.bytes.length <= maxBytes;
      const tried: Attempt = { bytes: attempt.bytes, quality: attempt.quality, width: surface.width, height: surface.height };
      if (attempt.fits) { found = tried; break; }
      // Too big even at the lowest quality: make the picture 10% smaller on each side and search again.
      smallest = tried;
      const next = scale * 0.9;
      if (Math.max(W, H) * next < SMALLEST_SIDE) break;
      scale = next;
      steps++;
    }
    if (!found) {
      throw new ToolError(`${file.name} cannot be made as small as ${args.maxKb} KB as ${FORMAT_LABEL[format]}: even at ${smallest?.width} x ${smallest?.height} px${lossy ? ` and quality ${LOWEST_QUALITY}` : ''} it is ${smallest?.bytes.length} bytes, against a limit of ${maxBytes} bytes${format === 'png' ? '. Choose jpeg or webp, which can be compressed further' : ''}`);
    }

    const bytes = found.bytes;
    const inRange = bytes.length <= maxBytes && bytes.length >= minBytes;
    const resized = found.width !== W || found.height !== H;
    const name = outputName(file.name, 'compressed', format);
    const notes: string[] = [];
    if (image.orientation !== 1) notes.push(`EXIF orientation ${image.orientation} was applied to the pixels`);
    if (resized) notes.push(`Resized from ${W} x ${H}${steps > 0 ? ` (${steps} step${steps === 1 ? '' : 's'} down) to fit` : ''}`);
    if (bytes.length < minBytes) {
      notes.push(`It is below the ${args.minKb} KB minimum (${minBytes} bytes) even at quality ${found.quality ?? 'lossless'}${resized ? '' : ' and full size'}; this image is too small or too plain to reach it without being enlarged, which this tool does not do`);
    }
    const qualityText = found.quality === undefined ? 'lossless' : `quality ${found.quality}`;
    const text = `${name}: ${bytes.length} bytes (${kb(bytes.length)}), ${FORMAT_LABEL[format]} ${qualityText}, ${found.width} x ${found.height}`
      + ` (from ${file.name}: ${file.bytes.length} bytes, ${W} x ${H} ${KIND_LABEL[image.kind]}).`
      + `\n${inRange ? 'Within' : 'Outside'} the limit of ${minBytes > 0 ? `${args.minKb} to ` : 'at most '}${args.maxKb} KB (${minBytes > 0 ? `${minBytes} to ` : 'at most '}${maxBytes} bytes).`
      + (notes.length ? `\n${notes.join('. ')}.` : '');
    return {
      text,
      data: {
        name, format, bytes: bytes.length, quality: found.quality ?? null, width: found.width, height: found.height,
        resized, inRange, maxBytes, minBytes, source: { name: file.name, format: image.kind, width: W, height: H, bytes: file.bytes.length },
      },
      files: [{ name, type: MIME[format], bytes }],
    };
  },
};
