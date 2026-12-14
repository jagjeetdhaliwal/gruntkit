import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { readColor } from './colorkit.ts';
import { relativeLuminance } from './color.ts';
import { escapeXml, inRange, toHex } from './util.ts';

// A flat vector mockup: a plain drawing of a T-shirt, hoodie or tote bag in the garment colour,
// with your design placed in the print area. The drawings are simple generic outlines.

interface Product { outline: string; details: string; area: [number, number, number, number] }

const PRODUCTS: Record<string, Product> = {
  tshirt: {
    outline: 'M210 50Q300 112 390 50L472 76L582 182L516 250L470 208V622Q300 640 130 622V208L84 250L18 182L128 76Z',
    details: '<path d="M210 50Q300 112 390 50" fill="none" stroke-width="10"/><path d="M470 208L470 160M130 208L130 160" fill="none" stroke-width="2"/>',
    area: [190, 150, 220, 260],
  },
  hoodie: {
    outline: 'M200 60Q300 20 400 60L480 90L585 420L520 440L470 250V625Q300 642 130 625V250L80 440L15 420L120 90Z',
    details: '<path d="M200 60Q300 175 400 60" fill="none" stroke-width="6"/><path d="M285 120V200M315 120V200" fill="none" stroke-width="3"/><path d="M190 470H410L395 560H205Z" fill="none" stroke-width="3"/>',
    area: [200, 215, 200, 230],
  },
  tote: {
    outline: 'M130 210H470L455 630H145Z',
    details: '<path d="M210 210V160Q210 60 300 60Q390 60 390 160V210" fill="none" stroke-width="16"/>',
    area: [180, 270, 240, 300],
  },
};

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml' };

function base64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

export const merchMockup: Engine = {
  id: 'merch-mockup',
  outputsFiles: true,
  params: {
    design: { type: 'file', accept: ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', '.svg'], description: 'Your design as PNG, JPEG, WebP or SVG (a transparent background looks best). Leave out to use text.' },
    text: { type: 'string', description: 'Text to print instead of (or under) the design.', default: '' },
    product: { type: 'enum', values: Object.keys(PRODUCTS), description: 'What to put it on.', default: 'tshirt' },
    color: { type: 'string', description: 'Garment colour.', default: '#ffffff' },
    textColor: { type: 'string', description: 'Colour of the text; empty picks black or white to suit the garment.', default: '' },
    scale: { type: 'number', description: 'Size of the design within the print area, in percent (10-100).', default: 90 },
    offsetY: { type: 'number', description: 'Move the design down (positive) or up (negative), in percent of the print area height (-50 to 50).', default: 0 },
  },
  run(args) {
    const product = PRODUCTS[args.product]!;
    const design = args.design as FileData | undefined;
    const words = String(args.text).trim();
    if (!design && !words) throw new ToolError('Give a design image or some text');
    const scale = inRange('scale', args.scale, 10, 100) / 100;
    const offset = inRange('offsetY', args.offsetY, -50, 50) / 100;
    const garment = readColor(args.color, 'color');
    const fill = toHex({ ...garment, a: 1 });
    const light = relativeLuminance(garment) > 0.4;
    const line = light ? '#1f2937' : '#e5e7eb';
    const ink = String(args.textColor).trim() ? toHex({ ...readColor(args.textColor, 'textColor'), a: 1 }) : light ? '#111827' : '#f9fafb';
    const [ax, ay, aw, ah] = product.area;
    const w = aw * scale;
    const h = ah * scale;
    const x = ax + (aw - w) / 2;
    const y = ay + (ah - h) / 2 + ah * offset;
    let art = '';
    if (design) {
      const ext = design.name.split('.').pop()?.toLowerCase() ?? '';
      const type = MIME[ext] ?? (design.type.startsWith('image/') ? design.type : '');
      if (!type) throw new ToolError(`${design.name} is not a PNG, JPEG, WebP or SVG image`);
      if (design.bytes.length > 15_000_000) throw new ToolError('The design file is over 15 MB; use a smaller image');
      const imageHeight = words ? h * 0.8 : h;
      art += `<image href="data:${type};base64,${base64(design.bytes)}" x="${x}" y="${y}" width="${w}" height="${imageHeight}" preserveAspectRatio="xMidYMid meet"/>`;
    }
    if (words) {
      const size = Math.min(48, (w / Math.max(1, [...words].length)) * 1.7);
      const ty = design ? y + h * 0.8 + size * 1.1 : y + h / 2;
      art += `<text x="${x + w / 2}" y="${ty}" font-family="Helvetica, Arial, sans-serif" font-weight="bold" font-size="${Math.round(size * 10) / 10}" fill="${ink}" text-anchor="middle" dominant-baseline="middle">${escapeXml(words)}</text>`;
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 680" width="600" height="680"><title>${args.product} mockup</title>`
      + `<rect width="600" height="680" fill="#f3f4f6"/><path d="${product.outline}" fill="${fill}" stroke="${line}" stroke-width="3" stroke-linejoin="round"/>`
      + `<g stroke="${line}" stroke-opacity="0.55">${product.details}</g>${art}</svg>`;
    return {
      text: `A ${args.product} mockup in ${fill}${design ? ` with ${design.name}` : ''}${words ? ` and the text "${words}"` : ''}: mockup-${args.product}.svg (600 x 680, scales to any size).`,
      // The SVG file is the picture: the page shows it beside its Download button, so no data.svg copy.
      data: { product: args.product, area: { x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) } },
      files: [{ name: `mockup-${args.product}.svg`, type: 'image/svg+xml', bytes: new TextEncoder().encode(svg) }],
    };
  },
};
