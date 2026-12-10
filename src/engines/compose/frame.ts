// Screenshot presentation: backdrop, shadow and simple generic frames drawn
// with canvas shapes. The frames are plain line-and-box drawings, not copies
// of any vendor's window chrome or device.
import { ToolError, type Engine } from '../../registry.ts';
import { need } from '../../platform.ts';
import { splitList } from '../design/util.ts';
import { IMAGE_ACCEPT, PNG_OUTPUT_PARAMS, blank, checkSize, color, load, pickFormat, produce, result, roundedRect, stem, wholeInRange, type Ctx, type Rect } from './util.ts';

export const FRAMES = ['none', 'browser', 'macos', 'windows', 'phone', 'laptop'] as const;
type Frame = (typeof FRAMES)[number];

const CHROME = {
  light: { bar: '#e9ebef', text: '#4b5563', field: '#ffffff', body: '#f2f3f5', edge: '#c5c9d1', dot: '#b4b9c2' },
  dark: { bar: '#2b2d36', text: '#c9ced8', field: '#1b1c22', body: '#1d1e23', edge: '#3d4049', dot: '#5b5f6b' },
} as const;

interface Layout {
  width: number;
  height: number;
  /** Where the screenshot goes, relative to the frame's top-left. */
  screen: Rect;
  screenRadius: number | [number, number, number, number];
  /** Trace the silhouette (used for the shadow and the body fill). */
  outline(context: Ctx, ox: number, oy: number): void;
  /** Draw bars, buttons and labels over the filled body. */
  chrome(context: Ctx, ox: number, oy: number): void;
}

function layout(frame: Frame, w: number, h: number, radius: number, theme: (typeof CHROME)['light' | 'dark'], title: string): Layout {
  const s = Math.min(3, Math.max(0.5, w / 1000));
  const label = (context: Ctx, text: string, x: number, y: number, size: number, align: CanvasTextAlign, maxWidth: number) => {
    if (!text) return;
    context.font = `${size}px sans-serif`;
    context.fillStyle = theme.text;
    context.textAlign = align;
    context.textBaseline = 'middle';
    context.fillText(text, x, y, Math.max(1, maxWidth));
  };
  const dots = (context: Ctx, x: number, y: number, r: number, colors: readonly string[]) => {
    colors.forEach((fill, i) => {
      context.fillStyle = fill;
      context.beginPath();
      context.arc(x + r + i * r * 3.2, y, r, 0, Math.PI * 2);
      context.fill();
    });
  };

  if (frame === 'none') {
    return { width: w, height: h, screen: { x: 0, y: 0, width: w, height: h }, screenRadius: radius,
      outline: (context, ox, oy) => roundedRect(context, ox, oy, w, h, radius), chrome: () => {} };
  }

  if (frame === 'browser' || frame === 'macos' || frame === 'windows') {
    const bar = Math.round((frame === 'browser' ? 46 : 34) * s);
    const r = frame === 'windows' ? Math.min(radius, Math.round(4 * s)) : radius;
    const inset = Math.round(14 * s);
    return {
      width: w, height: h + bar,
      screen: { x: 0, y: bar, width: w, height: h },
      screenRadius: [0, 0, r, r],
      outline: (context, ox, oy) => roundedRect(context, ox, oy, w, h + bar, r),
      chrome(context, ox, oy) {
        const mid = oy + bar / 2;
        if (frame === 'browser') {
          dots(context, ox + inset, mid, 5.5 * s, [theme.dot, theme.dot, theme.dot]);
          const fieldX = ox + inset + 70 * s;
          const fieldW = w - (inset + 70 * s) - inset;
          if (fieldW > 40 * s) {
            context.fillStyle = theme.field;
            roundedRect(context, fieldX, oy + bar * 0.2, fieldW, bar * 0.6, bar * 0.3);
            context.fill();
            label(context, title, fieldX + 14 * s, mid, 13 * s, 'left', fieldW - 28 * s);
          }
        } else if (frame === 'macos') {
          dots(context, ox + inset, mid, 5.5 * s, ['#e5534b', '#e0a82e', '#3fb950']);
          label(context, title, ox + w / 2, mid, 13 * s, 'center', w - 180 * s);
        } else {
          label(context, title, ox + inset, mid, 13 * s, 'left', w - 150 * s);
          const g = 5 * s;
          context.strokeStyle = theme.text;
          context.lineWidth = Math.max(1, 1.2 * s);
          const cx = (n: number) => ox + w - inset - g - n * 40 * s;
          context.beginPath();
          context.moveTo(cx(2) - g, mid); context.lineTo(cx(2) + g, mid);
          context.rect(cx(1) - g, mid - g, g * 2, g * 2);
          context.moveTo(cx(0) - g, mid - g); context.lineTo(cx(0) + g, mid + g);
          context.moveTo(cx(0) + g, mid - g); context.lineTo(cx(0) - g, mid + g);
          context.stroke();
        }
      },
    };
  }

  if (frame === 'phone') {
    const short = Math.min(w, h);
    const bezel = Math.max(6, Math.round(short * 0.045));
    const outer = Math.round(short * 0.15);
    const inner = Math.max(0, outer - bezel);
    return {
      width: w + bezel * 2, height: h + bezel * 2,
      screen: { x: bezel, y: bezel, width: w, height: h },
      screenRadius: inner,
      outline: (context, ox, oy) => roundedRect(context, ox, oy, w + bezel * 2, h + bezel * 2, outer),
      chrome(context, ox, oy) {
        context.strokeStyle = theme.edge;
        context.lineWidth = Math.max(1, Math.round(short * 0.004));
        roundedRect(context, ox, oy, w + bezel * 2, h + bezel * 2, outer);
        context.stroke();
      },
    };
  }

  // laptop: a lid holding the screen, on a wider, thin base.
  const bezel = Math.max(6, Math.round(w * 0.025));
  const lidW = w + bezel * 2;
  const lidH = h + bezel * 2;
  const overhang = Math.round(lidW * 0.08);
  const baseH = Math.max(6, Math.round(lidW * 0.028));
  const lidRadius = Math.round(bezel * 1.2);
  return {
    width: lidW + overhang * 2, height: lidH + baseH,
    screen: { x: overhang + bezel, y: bezel, width: w, height: h },
    screenRadius: Math.round(bezel * 0.3),
    outline(context, ox, oy) {
      roundedRect(context, ox + overhang, oy, lidW, lidH, [lidRadius, lidRadius, 0, 0]);
      // Second sub-path for the base; roundedRect starts a new path, so trace it by hand.
      const y = oy + lidH;
      const r = baseH * 0.8;
      context.moveTo(ox, y);
      context.lineTo(ox + lidW + overhang * 2, y);
      context.arcTo(ox + lidW + overhang * 2, y + baseH, ox + lidW + overhang * 2 - r, y + baseH, r);
      context.lineTo(ox + r, y + baseH);
      context.arcTo(ox, y + baseH, ox, y, r);
      context.closePath();
    },
    chrome(context, ox, oy) {
      const y = oy + lidH;
      context.fillStyle = theme.edge;
      context.fillRect(ox, y, lidW + overhang * 2, Math.max(1, Math.round(baseH * 0.12)));
      const notch = lidW * 0.16;
      roundedRect(context, ox + overhang + (lidW - notch) / 2, y, notch, baseH * 0.4, [0, 0, baseH * 0.3, baseH * 0.3]);
      context.fill();
    },
  };
}

export const screenshotFrame: Engine = {
  id: 'compose-frame',
  outputsFiles: true,
  params: {
    input: { type: 'file', accept: IMAGE_ACCEPT, description: 'Screenshot or image to present. It is kept at its own pixel size.', required: true },
    frame: { type: 'enum', values: FRAMES, description: 'Frame drawn around the image: none, a browser window (bar with an address field), a window with round buttons on the left (macos style), a window with line buttons on the right (windows style), a phone body or a laptop. All are simple generic drawings.', default: 'none' },
    title: { type: 'string', description: 'Text for the window title or the browser address field; ignored by none, phone and laptop.', default: '' },
    theme: { type: 'enum', values: ['light', 'dark'], description: 'Colour of the frame.', default: 'light' },
    padding: { type: 'number', description: 'Backdrop visible around the frame on every side, in pixels (0-2000).', default: 64 },
    background: { type: 'string', description: 'Backdrop: one colour (hex, rgb() or hsl()), two colours separated by a comma for a diagonal gradient from top-left to bottom-right, or "transparent".', default: '#a5b4fc, #f0abfc' },
    radius: { type: 'number', description: 'Corner radius of the image or window in pixels (0-500); phone and laptop use their own.', default: 12 },
    shadow: { type: 'boolean', description: 'Draw a soft drop shadow under the frame (needs padding to be visible).', default: true },
    ...PNG_OUTPUT_PARAMS,
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const padding = wholeInRange('padding', args.padding, 0, 2000);
    const radius = wholeInRange('radius', args.radius, 0, 500);
    const stops = splitList(args.background as string).map((stop) => color(stop, 'background'));
    if (stops.length < 1 || stops.length > 2) throw new ToolError('background takes one colour, or two separated by a comma for a gradient');
    const source = await load(graphics, args.input);
    const theme = CHROME[args.theme as 'light' | 'dark'];
    const frame = args.frame as Frame;
    const plan = layout(frame, source.width, source.height, radius, theme, (args.title as string).trim());
    const width = plan.width + padding * 2;
    const height = plan.height + padding * 2;
    checkSize(width, height, 'The framed image');
    const out = blank(graphics, width, height);
    const context = out.context;
    if (stops.length === 2) {
      const gradient = context.createLinearGradient(0, 0, width, height);
      gradient.addColorStop(0, stops[0] === 'transparent' ? 'rgba(0, 0, 0, 0)' : stops[0]!);
      gradient.addColorStop(1, stops[1] === 'transparent' ? 'rgba(0, 0, 0, 0)' : stops[1]!);
      context.fillStyle = gradient;
      context.fillRect(0, 0, width, height);
    } else if (stops[0] !== 'transparent') {
      context.fillStyle = stops[0]!;
      context.fillRect(0, 0, width, height);
    }
    const body = frame === 'phone' || frame === 'laptop' ? theme.body : theme.bar;
    if (args.shadow && padding > 0) {
      context.save();
      context.shadowColor = 'rgba(0, 0, 0, 0.35)';
      context.shadowBlur = Math.max(4, Math.round(padding * 0.6));
      context.shadowOffsetY = Math.max(1, Math.round(padding * 0.2));
      context.fillStyle = body;
      plan.outline(context, padding, padding);
      context.fill();
      context.restore();
    }
    if (frame !== 'none') {
      context.fillStyle = body;
      plan.outline(context, padding, padding);
      context.fill();
      plan.chrome(context, padding, padding);
    }
    const screen = { x: padding + plan.screen.x, y: padding + plan.screen.y, width: source.width, height: source.height };
    context.save();
    roundedRect(context, screen.x, screen.y, screen.width, screen.height, plan.screenRadius);
    context.clip();
    context.drawImage(source.source, screen.x, screen.y);
    context.restore();
    const suffix = frame === 'none' ? 'framed' : `${frame}-frame`;
    const produced = await produce(graphics, out, `${stem(args.input.name)}-${suffix}`, pickFormat(args.format), args.quality);
    return result(`Placed the ${source.width}x${source.height} image at ${screen.x},${screen.y}${frame === 'none' ? '' : ` in a ${frame} frame`}`, [produced], { frame, screen });
  },
};
