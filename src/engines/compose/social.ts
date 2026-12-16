// Fit an image to the canvas sizes social platforms ask for.
import { ToolError, type Engine } from '../../registry.ts';
import { need } from '../../platform.ts';
import { labelWith } from '../../value-labels.ts';
import { FIT_LABELS, GRAVITIES, IMAGE_ACCEPT, PNG_OUTPUT_PARAMS, blank, color, drawFit, kb, load, pickFormat, produce, result, stem, wholeInRange } from './util.ts';

/** Pixel sizes as commonly recommended by each platform. They change over time; width and height override them. */
export const SOCIAL_SIZES = {
  'instagram-post': [1080, 1080],
  'instagram-portrait': [1080, 1350],
  'instagram-story': [1080, 1920],
  'linkedin-post': [1200, 627],
  'linkedin-banner': [1584, 396],
  'og-image': [1200, 630],
  'x-post': [1600, 900],
  'x-header': [1500, 500],
  // YouTube Help, "Add video thumbnails" (https://support.google.com/youtube/answer/72431, read 2026-12-14):
  // 3840x2160 for videos, minimum width 640, up to 50 MB. 1280x720 was the long-standing size and still works.
  'youtube-thumbnail': [3840, 2160],
  'youtube-thumbnail-720': [1280, 720],
  'youtube-banner': [2560, 1440],
  'pinterest-pin': [1000, 1500],
  profile: [400, 400],
} as const satisfies Record<string, readonly [number, number]>;

export const SOCIAL_PLATFORMS = Object.keys(SOCIAL_SIZES) as (keyof typeof SOCIAL_SIZES)[];

/**
 * Upload size caps in bytes, from YouTube Help: "Manage your channel branding"
 * (https://support.google.com/youtube/answer/10456525: banners 6 MB or smaller) and "Add video thumbnails"
 * (https://support.google.com/youtube/answer/72431: 50 MB). Read 2026-12-14; MB taken as 1,000,000 bytes, the stricter reading.
 */
const FILE_CAPS: Partial<Record<keyof typeof SOCIAL_SIZES, { bytes: number; label: string }>> = {
  'youtube-banner': { bytes: 6e6, label: 'YouTube\'s 6 MB limit for banners' },
  'youtube-thumbnail': { bytes: 50e6, label: 'YouTube\'s 50 MB limit for thumbnails' },
  'youtube-thumbnail-720': { bytes: 50e6, label: 'YouTube\'s 50 MB limit for thumbnails' },
};

export const socialImage: Engine = {
  id: 'compose-social-image',
  outputsFiles: true,
  params: {
    input: { type: 'file', accept: IMAGE_ACCEPT, description: 'Image to fit.', required: true },
    platform: { type: 'enum', values: [...SOCIAL_PLATFORMS, 'custom'], description: `Target canvas: ${Object.entries(SOCIAL_SIZES).map(([key, [w, h]]) => `${key} ${w}x${h}`).join(', ')}, or custom (set width and height).`, default: 'instagram-post',
      valueLabels: { ...Object.fromEntries(Object.entries(SOCIAL_SIZES).map(([key, [w, h]]) => [key, labelWith(key === 'youtube-thumbnail-720' ? 'youtube-thumbnail' : key, `${w} × ${h}`)])), custom: 'Custom size' },
      hint: 'The canvas each platform asks for, in pixels; custom uses the width and height below.' },
    width: { type: 'number', description: 'Override the canvas width in pixels (1-8000); 0 uses the preset. Platforms revise their sizes, so check the current recommendation when it matters.', default: 0 },
    height: { type: 'number', description: 'Override the canvas height in pixels (1-8000); 0 uses the preset.', default: 0 },
    fit: { type: 'enum', values: ['cover', 'contain', 'stretch'], description: 'cover fills the canvas and crops the overflow, contain shows the whole image with background bars, stretch distorts it to fill.', default: 'cover', valueLabels: FIT_LABELS },
    gravity: { type: 'enum', values: GRAVITIES, description: 'Part of the image kept by cover, or where the image sits with contain.', default: 'center' },
    background: { type: 'string', description: 'Colour of the bars left by contain, as hex, rgb() or hsl(), or "transparent".', default: '#ffffff' },
    shape: { type: 'enum', values: ['rectangle', 'circle'], description: 'circle clears everything outside the largest centred circle (transparent corners in PNG and WebP), as avatars are usually displayed.', default: 'rectangle' },
    format: { type: 'enum', values: ['auto', 'png', 'jpeg', 'webp'], description: 'Output format. auto makes JPEG for a YouTube banner (YouTube takes banners up to 6 MB, which a PNG photo often exceeds) and PNG otherwise, or whenever the image has transparency (shape circle or a transparent background). JPEG has no transparency: transparent areas become white.', default: 'auto' },
    quality: PNG_OUTPUT_PARAMS.quality,
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const preset: readonly number[] = args.platform === 'custom' ? [0, 0] : SOCIAL_SIZES[args.platform as keyof typeof SOCIAL_SIZES];
    const width = wholeInRange('width', args.width, 0, 8000) || preset[0]!;
    const height = wholeInRange('height', args.height, 0, 8000) || preset[1]!;
    if (!width || !height) throw new ToolError('A custom size needs both width and height (1-8000 pixels)');
    // Once width or height replace the platform's size, the platform name no longer describes the file.
    const custom = width !== preset[0] || height !== preset[1];
    const label = custom ? `${width}x${height}` : args.platform;
    const fill = color(args.background, 'background');
    const source = await load(graphics, args.input);
    if (source.width < 1 || source.height < 1) throw new ToolError('The image has no pixels');
    const out = blank(graphics, width, height);
    const context = out.context;
    if (args.shape === 'circle') {
      context.beginPath();
      context.arc(width / 2, height / 2, Math.min(width, height) / 2, 0, Math.PI * 2);
      context.clip();
    }
    if (args.fit === 'contain' && fill !== 'transparent') { context.fillStyle = fill; context.fillRect(0, 0, width, height); }
    if (source.width === width && source.height === height) context.drawImage(source.source, 0, 0);
    else drawFit(context, source, { x: 0, y: 0, width, height }, args.fit, args.gravity);
    const scale = Math.max(width / source.width, height / source.height);
    const enlarged = scale <= 1 || args.fit === 'contain' ? ''
      : source.width < width && source.height < height ? ' The source is smaller than the canvas, so it was enlarged.'
      : ` The image was enlarged ${Number(scale.toFixed(2))}x to fill the canvas, so it may look soft.`;
    const transparent = args.shape === 'circle' || (args.fit === 'contain' && fill === 'transparent');
    const format = args.format !== 'auto' ? pickFormat(args.format) : args.platform === 'youtube-banner' && !transparent ? 'jpeg' : 'png';
    const produced = await produce(graphics, out, `${stem(args.input.name)}-${label}`, format, args.quality);
    const cap = FILE_CAPS[args.platform as keyof typeof SOCIAL_SIZES];
    const over = cap && produced.info.bytes > cap.bytes ? ` Warning: ${kb(produced.info.bytes)} is over ${cap.label}; choose JPEG or a lower quality.` : '';
    const sizeNote = args.platform === 'youtube-thumbnail' && !custom ? ' 3840x2160 is the size YouTube Help recommends for video thumbnails (minimum width 640, up to 50 MB); set width 1280 and height 720 for the long-standing smaller size, which YouTube still takes.' : '';
    return result(`Fitted ${source.width}x${source.height} to ${width}x${height} (${custom ? `custom ${label}` : label}, ${args.fit}).${enlarged}${sizeNote}${over}`, [produced], { platform: custom ? 'custom' : args.platform, width, height, fit: args.fit, format, ...(cap ? { overLimit: !!over } : {}) });
  },
};
