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

/**
 * A CSS string in double quotes (CSS Syntax 3): quote and backslash are escaped, control characters
 * become hex escapes, and < and > become \3c and \3e so the CSS can be pasted into a <style> element
 * without "</style>" closing it.
 */
export const cssString = (text: string): string =>
  `"${text.replace(/[\\"]/g, (c) => `\\${c}`).replace(/[\0-\x1f\x7f<>]/g, (c) => (c === '\0' ? '\\fffd ' : `\\${c.charCodeAt(0).toString(16)} `))}"`;

const hexEscape = (c: string): string => `\\${c.codePointAt(0)!.toString(16)} `;

/**
 * A value that stays inside its declaration: brackets and quotes that do not pair up, and any
 * ; { } at the top level, become hex escapes (so "red; } body {" cannot close the rule), as do
 * < and > (so "</style>" cannot close a style element) and line breaks. Valid values come back
 * unchanged, apart from < and >, which no CSS value needs bare.
 */
export function cssValue(text: string): string {
  const chars = [...text];
  const escape = new Set<number>();
  const stack: { char: string; at: number }[] = [];
  const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]!;
    if (c === '\\') { if (i === chars.length - 1 || chars[i + 1] === '\n') escape.add(i); i++; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < chars.length && chars[j] !== c && chars[j] !== '\n') j += chars[j] === '\\' ? 2 : 1;
      if (chars[j] !== c) { escape.add(i); continue; }
      i = j;
      continue;
    }
    if (c === '/' && chars[i + 1] === '*') { escape.add(i); continue; }
    if (c === '(' || c === '[' || c === '{') { stack.push({ char: c, at: i }); continue; }
    if (c === ')' || c === ']' || c === '}') {
      if (stack.length && stack[stack.length - 1]!.char === pairs[c]) stack.pop();
      else escape.add(i);
      continue;
    }
    if (c === ';' && !stack.some((s) => s.char === '(' || s.char === '[')) escape.add(i);
  }
  for (const open of stack) escape.add(open.at);
  // Braces never belong in a declaration value, paired or not.
  return chars.map((c, i) => (escape.has(i) || /[<>\n\r\f{}]/.test(c) ? hexEscape(c) : c)).join('');
}

/** A CSS identifier written without escapes (CSS Syntax 3, 4.3.9): non-ASCII letters are allowed. */
const IDENT = /^(?:--|-?[A-Za-z_\u0080-\u{10FFFF}])[\w\u0080-\u{10FFFF}-]*$/u;

export const isIdent = (name: string): boolean => IDENT.test(name);

/** What to say when a name is not an identifier: the start rule is the one people miss. */
export const identRule = (name: string): string =>
  (/^-?\d/.test(name) ? 'it cannot start with a digit, or with a hyphen and a digit' : 'use letters, digits, - and _');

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
