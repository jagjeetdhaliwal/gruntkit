// Rule-based background removal. Nothing here recognises subjects: each tool
// keys on a colour, on brightness or on green/blue dominance, as documented.
import { ToolError, type Engine } from '../../registry.ts';
import { need, type Graphics, type Surface } from '../../platform.ts';
import { IMAGE_ACCEPT, blank, fromPixels, getPixels, load, numberInRange, produce, result, rgb, stem } from './util.ts';

/** Crop a surface to the bounding box of pixels that are not fully transparent. */
function trimmed(graphics: Graphics, image: ImageData): { surface: Surface; box: { x: number; y: number; width: number; height: number } | null } {
  const { data, width, height } = image;
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] === 0) continue;
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
  }
  const full = fromPixels(graphics, image);
  if (maxX < 0) return { surface: full, box: null };
  const box = { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
  const out = blank(graphics, box.width, box.height);
  out.context.drawImage(full.source, -box.x, -box.y);
  return { surface: out, box };
}

async function finish(graphics: Graphics, image: ImageData, name: string, trim: boolean, cleared: number, headline: string, extra: Record<string, unknown>) {
  const total = image.width * image.height;
  const { surface, box } = trim ? trimmed(graphics, image) : { surface: fromPixels(graphics, image), box: null };
  const produced = await produce(graphics, surface, `${stem(name)}-transparent`, 'png');
  const percent = Math.round((cleared / total) * 10000) / 100;
  // Pixels that were clear in the input are not counted as cleared, so say how many there were.
  let clear = 0;
  for (let i = 3; i < image.data.length; i += 4) if (image.data[i] === 0) clear++;
  const already = clear - cleared;
  const alreadyNote = already > 0 ? `; ${already} more ${already === 1 ? 'was' : 'were'} already transparent` : '';
  const trimNote = trim ? (box ? ` Trimmed to the remaining content at ${box.x},${box.y}.` : ' Nothing was left to trim to.') : '';
  return result(`${headline} ${cleared} of ${total} pixels (${percent}%) made fully transparent${alreadyNote}.${trimNote}`, [produced], { ...extra, clearedPixels: cleared, clearedPercent: percent, alreadyTransparent: already, trimmedTo: box });
}

function removeColor(id: string, defaults: { scope: 'connected' | 'everywhere'; tolerance: number }): Engine {
  return {
    id,
    outputsFiles: true,
    params: {
      input: { type: 'file', accept: IMAGE_ACCEPT, description: 'Image with a flat, single-colour background.', required: true },
      color: { type: 'string', description: 'Background colour to remove as hex, rgb() or hsl(). Empty detects it: the most frequent colour among the four corner pixels (top-left wins ties).', default: '' },
      tolerance: { type: 'number', description: 'How far a pixel may be from the background colour and still be removed: the largest difference in any of red, green or blue, 0-255.', default: defaults.tolerance },
      softness: { type: 'number', description: 'Width of the soft edge (0-255): pixels between tolerance and tolerance + softness away become partly transparent in proportion, which smooths anti-aliased outlines.', default: 0 },
      scope: { type: 'enum', values: ['connected', 'everywhere'], description: 'connected: only removes background that reaches the edge of the picture, so the same colour inside the subject is kept; everywhere: also removes that colour inside the picture (for example inside letters).', default: defaults.scope },
      trim: { type: 'boolean', description: 'Crop the result to what is left.', default: false },
    },
    async run(args, platform) {
      const graphics = need(platform, 'graphics');
      const tolerance = numberInRange('tolerance', args.tolerance, 0, 255);
      const softness = numberInRange('softness', args.softness, 0, 255);
      const source = await load(graphics, args.input);
      const image = getPixels(source);
      const { data, width, height } = image;
      let key: [number, number, number];
      if (args.color.trim() !== '') {
        key = rgb(args.color, 'color');
      } else {
        const corners = [0, width - 1, (height - 1) * width, height * width - 1].map((p) => [data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!, data[p * 4 + 3]!] as const);
        const opaque = corners.filter((c) => c[3] > 0);
        if (opaque.length === 0) throw new ToolError('The corners are already transparent, so the background colour cannot be detected; pass color');
        let best = opaque[0]!;
        let bestCount = 0;
        for (const corner of opaque) {
          const count = opaque.filter((c) => c[0] === corner[0] && c[1] === corner[1] && c[2] === corner[2]).length;
          if (count > bestCount) { best = corner; bestCount = count; }
        }
        key = [best[0], best[1], best[2]];
      }
      /** 0 = remove, 1 = keep, between = partly transparent. */
      const keep = (at: number): number => {
        const distance = Math.max(Math.abs(data[at]! - key[0]), Math.abs(data[at + 1]! - key[1]), Math.abs(data[at + 2]! - key[2]));
        if (distance <= tolerance) return 0;
        return distance >= tolerance + softness ? 1 : (distance - tolerance) / softness;
      };
      let cleared = 0;
      let changed = 0;
      const apply = (p: number, factor: number) => {
        const alpha = Math.round(data[p * 4 + 3]! * factor);
        if (alpha === 0 && data[p * 4 + 3] !== 0) cleared++;
        if (alpha !== data[p * 4 + 3]) changed++;
        data[p * 4 + 3] = alpha;
      };
      if (args.scope === 'everywhere') {
        for (let p = 0; p < width * height; p++) { const factor = keep(p * 4); if (factor < 1) apply(p, factor); }
      } else {
        const seen = new Uint8Array(width * height);
        const stack: number[] = [];
        const visit = (p: number) => { if (!seen[p]) { seen[p] = 1; stack.push(p); } };
        for (let x = 0; x < width; x++) { visit(x); visit((height - 1) * width + x); }
        for (let y = 0; y < height; y++) { visit(y * width); visit(y * width + width - 1); }
        while (stack.length > 0) {
          const p = stack.pop()!;
          const factor = keep(p * 4);
          if (factor >= 1) continue;
          apply(p, factor);
          // Soft-edge pixels are faded but do not carry the fill further.
          if (factor > 0) continue;
          const x = p % width;
          if (x > 0) visit(p - 1);
          if (x < width - 1) visit(p + 1);
          if (p >= width) visit(p - width);
          if (p < width * (height - 1)) visit(p + width);
        }
      }
      const hex = `#${key.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
      // Nothing matched: say what to change rather than hand back an unchanged copy as if it had worked.
      if (changed === 0) {
        // Remove White Background fixes the colour, so "leave color empty" is only advice for the flat-background tool.
        throw new ToolError(`No background of ${hex} was found${args.scope === 'connected' ? ' touching the edge of the picture' : ''}, so nothing was made transparent. Raise tolerance${args.color.trim() !== '' && id !== 'compose-remove-color' ? ', leave color empty to detect it from the corners' : ''}${args.scope === 'connected' ? ', or set scope to everywhere' : ''}`);
      }
      return finish(graphics, image, args.input.name, args.trim, cleared, `Removed ${hex} (tolerance ${tolerance}, ${args.scope}).`, { color: hex, tolerance, softness, scope: args.scope });
    },
  };
}

export const removeBackground = removeColor('compose-remove-flat-background', { scope: 'connected', tolerance: 24 });
// Remove White Background: connected by default too, so white inside the subject (a badge's centre, teeth) is kept.
export const removeEverywhere = removeColor('compose-remove-color', { scope: 'connected', tolerance: 24 });

export const inkExtract: Engine = {
  id: 'compose-ink-extract',
  outputsFiles: true,
  params: {
    input: { type: 'file', accept: IMAGE_ACCEPT, description: 'Scan or photo of dark handwriting on light paper.', required: true },
    threshold: { type: 'number', description: 'Brightness (0-255, luma = 0.2126R + 0.7152G + 0.0722B) at or below which a pixel is solid ink.', default: 120 },
    softness: { type: 'number', description: 'Brightness range above the threshold (0-255) over which ink fades out; pixels brighter than threshold + softness become fully transparent. Raise the threshold if strokes are lost, lower it if paper shadows survive.', default: 80 },
    ink: { type: 'string', description: 'Recolour the ink to this colour (hex, rgb() or hsl()); empty keeps the original pixel colours.', default: '' },
    trim: { type: 'boolean', description: 'Crop the result to the ink that is left.', default: true },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const threshold = numberInRange('threshold', args.threshold, 0, 255);
    const softness = numberInRange('softness', args.softness, 0, 255);
    const ink = args.ink.trim() === '' ? undefined : rgb(args.ink, 'ink');
    const source = await load(graphics, args.input);
    const image = getPixels(source);
    const { data } = image;
    let cleared = 0;
    for (let at = 0; at < data.length; at += 4) {
      const luma = 0.2126 * data[at]! + 0.7152 * data[at + 1]! + 0.0722 * data[at + 2]!;
      const strength = luma <= threshold ? 1 : luma >= threshold + softness ? 0 : 1 - (luma - threshold) / softness;
      const alpha = Math.round(data[at + 3]! * strength);
      if (alpha === 0 && data[at + 3] !== 0) cleared++;
      data[at + 3] = alpha;
      if (ink && alpha > 0) { data[at] = ink[0]; data[at + 1] = ink[1]; data[at + 2] = ink[2]; }
    }
    if (cleared === image.width * image.height) throw new ToolError('Nothing darker than the threshold was found, so no ink is left; raise threshold');
    return finish(graphics, image, args.input.name, args.trim, cleared, `Kept pixels darker than luma ${threshold}${softness ? ` (fading out up to ${Math.min(255, threshold + softness)})` : ''}.`, { threshold, softness });
  },
};

export const chromaKey: Engine = {
  id: 'compose-chroma-key',
  outputsFiles: true,
  params: {
    input: { type: 'file', accept: IMAGE_ACCEPT, description: 'Image shot against a green or blue screen.', required: true },
    screen: { type: 'enum', values: ['green', 'blue'], description: 'Screen colour. A pixel\'s key value is that channel minus the larger of the other two (green: G - max(R, B)).', default: 'green' },
    threshold: { type: 'number', description: 'Key value (0-255) up to which a pixel is kept fully opaque.', default: 40 },
    softness: { type: 'number', description: 'Range above the threshold (0-255) over which pixels fade out; a key value of threshold + softness or more is fully transparent.', default: 40 },
    despill: { type: 'boolean', description: 'On pixels that are kept, lower the screen channel to the larger of the other two, which removes the coloured fringe (it also mutes genuinely green or blue details).', default: true },
    trim: { type: 'boolean', description: 'Crop the result to what is left.', default: false },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const threshold = numberInRange('threshold', args.threshold, 0, 255);
    const softness = numberInRange('softness', args.softness, 0, 255);
    const source = await load(graphics, args.input);
    const image = getPixels(source);
    const { data } = image;
    const channel = args.screen === 'green' ? 1 : 2;
    const other = args.screen === 'green' ? 2 : 1;
    let cleared = 0;
    for (let at = 0; at < data.length; at += 4) {
      const rest = Math.max(data[at]!, data[at + other]!);
      const keyValue = data[at + channel]! - rest;
      const keep = keyValue <= threshold ? 1 : keyValue >= threshold + softness ? 0 : 1 - (keyValue - threshold) / softness;
      const alpha = Math.round(data[at + 3]! * keep);
      if (alpha === 0 && data[at + 3] !== 0) cleared++;
      data[at + 3] = alpha;
      if (args.despill && alpha > 0 && keyValue > 0) data[at + channel] = rest;
    }
    return finish(graphics, image, args.input.name, args.trim, cleared, `Keyed out ${args.screen} (key value above ${threshold}${softness ? `, fading to ${Math.min(255, threshold + softness)}` : ''}).`, { screen: args.screen, threshold, softness, despill: args.despill });
  },
};

