import { ToolError } from '../../registry.ts';

// A picture of generated CSS at work: an SVG whose foreignObject holds a small
// XHTML document styled by that CSS. The site shows it as an <img>, so nothing
// in it can run or load anything.

export function cssPreview(css: string, html: string, options: { width?: number; height?: number; title: string; background?: string }): string {
  const width = options.width ?? 320;
  const height = options.height ?? 200;
  if (css.includes(']]>')) throw new ToolError('The CSS cannot contain "]]>"');
  const page = '.gk-stage{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#1f2933}';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><title>${escapeXml(options.title)}</title>`
    + `<foreignObject x="0" y="0" width="${width}" height="${height}"><div xmlns="http://www.w3.org/1999/xhtml" class="gk-stage" style="box-sizing:border-box;width:${width}px;height:${height}px;padding:12px;overflow:hidden;background:${options.background ?? '#f8fafc'}">`
    + `<style><![CDATA[${page}.gk-stage *{box-sizing:border-box}${css}]]></style>${html}</div></foreignObject></svg>`;
}

export const escapeXml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A CSS length: a bare number is pixels; anything else must look like a length. */
export function length(value: string | number, label: string): string {
  const text = String(value).trim();
  if (/^-?\d+(\.\d+)?$/.test(text)) return text === '0' ? '0' : `${text}px`;
  if (/^-?\d*\.?\d+(px|rem|em|%|vh|vw|vmin|vmax|ch|ex|fr|pt|cm|mm|in|svh|dvh|lvh|cqw|cqh)$/.test(text) || /^(calc|min|max|clamp|var)\([^;{}<>]*\)$/.test(text)) return text;
  throw new ToolError(`${label} must be a CSS length such as 16px, 1rem or 5%`);
}

/** Collapse the declarations of a rule into lines. */
export const rule = (selector: string, declarations: [string, string | undefined][]): string =>
  `${selector} {\n${declarations.filter(([, v]) => v !== undefined && v !== '').map(([p, v]) => `  ${p}: ${v};`).join('\n')}\n}`;
