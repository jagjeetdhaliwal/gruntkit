// Small SVG pictures of a design result for the web page (data.svg), which loads them as an
// image, so nothing in them runs and nothing outside them loads. CSS results are drawn with an
// HTML box inside <foreignObject>, styled with the generated declarations themselves.
import { toLinear } from './spaces.ts';
import { escapeXml, type Rgba } from './util.ts';

export type Declarations = Array<[property: string, value: string]>;

/** A whole picture: explicit size (the page scales it down) and a title the page uses as alt text. */
export const picture = (width: number, height: number, title: string, body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><title>${escapeXml(title)}</title>${body}</svg>`;

/** A light grey and white checkerboard fill, `url(#check)`, so see-through colours look see-through. */
export const CHECKER = '<defs><pattern id="check" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="16" height="16" fill="#ffffff"/><rect width="8" height="8" fill="#d4d4d8"/><rect x="8" y="8" width="8" height="8" fill="#d4d4d8"/></pattern></defs>';

/** The same checkerboard as CSS, for backdrops inside HTML boxes. */
export const CHECKER_CSS = 'background-color: #ffffff; background-image: conic-gradient(#e4e4e7 90deg, #ffffff 90deg 180deg, #e4e4e7 180deg 270deg, #ffffff 270deg); background-size: 16px 16px';

/** Declarations as the text of a style attribute (escaped for XML). */
export const styleOf = (declarations: Declarations | string): string =>
  escapeXml(typeof declarations === 'string' ? declarations : declarations.map(([property, value]) => `${property}: ${value}`).join('; '));

/** An HTML element for a foreignObject: `tag` with a style and already-escaped content. */
export const element = (style: Declarations | string, content = '', tag = 'div'): string => `<${tag} style="${styleOf(style)}">${content}</${tag}>`;

/** A box of HTML at x, y in the picture. Fonts are the system's own; nothing is fetched. */
export const html = (x: number, y: number, width: number, height: number, content: string, style: Declarations | string = ''): string =>
  `<foreignObject x="${x}" y="${y}" width="${width}" height="${height}"><div xmlns="http://www.w3.org/1999/xhtml" style="${styleOf(`box-sizing: border-box; width: ${width}px; height: ${height}px; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; ${typeof style === 'string' ? style : style.map(([p, v]) => `${p}: ${v}`).join('; ')}`)}">${content}</div></foreignObject>`;

/** Black or white, whichever reads better on an opaque colour. */
export const inkOn = (color: { r: number; g: number; b: number }): string =>
  (0.2126 * toLinear(color.r) + 0.7152 * toLinear(color.g) + 0.0722 * toLinear(color.b) > 0.179 ? '#000000' : '#ffffff');

/** An SVG fill for a colour: hex plus fill-opacity when it is see-through. */
export function fill(color: Rgba): string {
  const pair = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0');
  const hex = `#${pair(color.r)}${pair(color.g)}${pair(color.b)}`;
  return color.a < 1 ? `fill="${hex}" fill-opacity="${Math.round(color.a * 1000) / 1000}"` : `fill="${hex}"`;
}
