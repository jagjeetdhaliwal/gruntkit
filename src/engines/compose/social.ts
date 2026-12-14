// Fit an image to the canvas sizes social platforms ask for.
import { ToolError, type Engine } from '../../registry.ts';
import { need } from '../../platform.ts';
import { GRAVITIES, IMAGE_ACCEPT, PNG_OUTPUT_PARAMS, blank, color, drawFit, load, pickFormat, produce, result, stem, wholeInRange } from './util.ts';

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
  'youtube-thumbnail': [1280, 720],
  'youtube-banner': [2560, 1440],
  'pinterest-pin': [1000, 1500],
  profile: [400, 400],
} as const satisfies Record<string, readonly [number, number]>;

export const SOCIAL_PLATFORMS = Object.keys(SOCIAL_SIZES) as (keyof typeof SOCIAL_SIZES)[];

export const socialImage: Engine = {
  id: 'compose-social-image',
  outputsFiles: true,
  params: {
    input: { type: 'file', accept: IMAGE_ACCEPT, description: 'Image to fit.', required: true },
    platform: { type: 'enum', values: [...SOCIAL_PLATFORMS, 'custom'], description: `Target canvas: ${Object.entries(SOCIAL_SIZES).map(([key, [w, h]]) => `${key} ${w}x${h}`).join(', ')}, or custom (set width and height).`, default: 'instagram-post' },
    width: { type: 'number', description: 'Override the canvas width in pixels (1-8000); 0 uses the preset. Platforms revise their sizes, so check the current recommendation when it matters.', default: 0 },
    height: { type: 'number', description: 'Override the canvas height in pixels (1-8000); 0 uses the preset.', default: 0 },
    fit: { type: 'enum', values: ['cover', 'contain', 'stretch'], description: 'cover fills the canvas and crops the overflow, contain shows the whole image with background bars, stretch distorts it to fill.', default: 'cover' },
    gravity: { type: 'enum', values: GRAVITIES, description: 'Part of the image kept by cover, or where the image sits with contain.', default: 'center' },
    background: { type: 'string', description: 'Colour of the bars left by contain, as hex, rgb() or hsl(), or "transparent".', default: '#ffffff' },
    shape: { type: 'enum', values: ['rectangle', 'circle'], description: 'circle clears everything outside the largest centred circle (transparent corners in PNG and WebP), as avatars are usually displayed.', default: 'rectangle' },
    ...PNG_OUTPUT_PARAMS,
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
    const produced = await produce(graphics, out, `${stem(args.input.name)}-${label}`, pickFormat(args.format), args.quality);
    return result(`Fitted ${source.width}x${source.height} to ${width}x${height} (${custom ? `custom ${label}` : label}, ${args.fit}).${enlarged}`, [produced], { platform: custom ? 'custom' : args.platform, width, height, fit: args.fit });
  },
};
