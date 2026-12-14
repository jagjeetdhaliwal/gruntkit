import { ToolError, type Engine, type FileData, parseDecimal } from '../../registry.ts';
import { num } from '../design/util.ts';
import { escapeXml } from './preview.ts';
import { maxOf, minOf } from '../extremes.ts';
import { stripSvgScripts } from '../design/svg.ts';

// SVG for the web: inline data URIs, <symbol> sprites and path data editing.

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes).replace(/^﻿/, '');

function svgRoot(text: string, label: string): { attrs: string; body: string } {
  const clean = text.replace(/<\?xml[\s\S]*?\?>/g, '').replace(/<!DOCTYPE[\s\S]*?>/gi, '').replace(/<!--[\s\S]*?-->/g, '').trim();
  const empty = /^<svg\b([^>]*?)\/>$/i.exec(clean);
  if (empty) return { attrs: empty[1]!, body: '' };
  const m = /^<svg\b([^>]*)>([\s\S]*)<\/svg>\s*$/i.exec(clean);
  if (!m) throw new ToolError(`${label} is not an SVG document (it should start with <svg and end with </svg>)`);
  return { attrs: m[1]!, body: m[2]! };
}

const attr = (attrs: string, name: string): string | undefined => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attrs)?.slice(1).find((v) => v !== undefined);
/** A raw attribute value (entities left as written) made safe to put back between double quotes. */
const requote = (raw: string): string => raw.replace(/"/g, '&quot;').replace(/</g, '&lt;');

// ------------------------------------------------------------------ data URI

/**
 * Percent-encode only what a data URI in CSS or HTML needs, keeping it readable and short. Attribute
 * values move from double to single quotes (an apostrophe inside becomes &apos;), so the URI fits in
 * url("…") and src="…"; any other double quote, as in text, is percent-encoded rather than changed.
 */
export function svgDataUri(svg: string): string {
  const text = svg.replace(/<!--[\s\S]*?-->/g, '').replace(/<\?xml[\s\S]*?\?>/g, '').replace(/>\s+</g, '><').replace(/\s{2,}/g, ' ').trim()
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>|<(?:[^>"']|"[^"]*"|'[^']*')*>/g, (tag) => (tag.startsWith('<![CDATA[') ? tag : tag.replace(/"([^"]*)"|'[^']*'/g, (quoted, inner: string | undefined) => (inner === undefined ? quoted : `'${inner.replace(/'/g, '&apos;')}'`))));
  return `data:image/svg+xml,${text.replace(/[\r\n"%#()<>?[\\\]^`{|}]/g, encodeURIComponent)}`;
}

export const svgToDataUri: Engine = {
  id: 'svg-data-uri',
  params: {
    input: { type: 'text', description: 'SVG markup.', required: true },
    encoding: { type: 'enum', values: ['url', 'base64'], description: 'url keeps the SVG readable and is usually smaller; base64 is what some older tools expect.', default: 'url' },
    output: { type: 'enum', values: ['uri', 'css', 'html', 'all'], description: 'The bare data URI, a CSS background-image, an <img> tag, or all three.', default: 'all' },
  },
  run({ input, encoding, output }) {
    const text = String(input).trim();
    const { attrs } = svgRoot(text, 'The input');
    let svg = text;
    if (!/\sxmlns\s*=/.test(attrs)) svg = svg.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    const uri = encoding === 'base64'
      ? `data:image/svg+xml;base64,${btoa(Array.from(new TextEncoder().encode(svg), (b) => String.fromCharCode(b)).join(''))}`
      : svgDataUri(svg);
    const css = `background-image: url("${uri}");`;
    // In an HTML attribute, & starts a character reference: escape it so &amp; in the SVG survives.
    const html = `<img src="${uri.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}" alt="">`;
    const text2 = output === 'uri' ? uri : output === 'css' ? css : output === 'html' ? html : `${uri}\n\n${css}\n\n${html}`;
    return { text: text2, data: { uri, css, html, length: uri.length, svgBytes: new TextEncoder().encode(text).length } };
  },
};

// ------------------------------------------------------------------ sprite

export const svgSprite: Engine = {
  id: 'svg-sprite',
  outputsFiles: true,
  params: {
    inputs: { type: 'file', multiple: true, required: true, accept: ['.svg', 'image/svg+xml'], description: 'SVG icons; each becomes a <symbol> named after its file.' },
    prefix: { type: 'string', description: 'Text put before each symbol id, such as icon-.', default: 'icon-' },
    removeColors: { type: 'boolean', description: 'Replace fill and stroke colours with currentColor, so icons take the text colour.', default: false },
  },
  run({ inputs, prefix, removeColors }) {
    const files = inputs as FileData[];
    if (!files.length) throw new ToolError('Add at least one SVG file');
    const pre = String(prefix).trim();
    if (pre && !/^[A-Za-z_][\w-]*$/.test(pre)) throw new ToolError('prefix may use letters, digits, - and _, and must start with a letter');
    const used = new Set<string>();
    let scriptsRemoved = 0;
    const symbols = files.map((file) => {
      const { attrs, body } = svgRoot(decode(file.bytes), file.name);
      let id = pre + file.name.replace(/\.svg$/i, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
      if (!/^[A-Za-z_]/.test(id)) id = `i-${id}`;
      for (let n = 2, base = id; used.has(id); n++) id = `${base}-${n}`;
      used.add(id);
      const width = attr(attrs, 'width');
      const height = attr(attrs, 'height');
      const viewBox = attr(attrs, 'viewBox') ?? (width && height ? `0 0 ${parseFloat(width)} ${parseFloat(height)}` : undefined);
      if (!viewBox) throw new ToolError(`${file.name} has no viewBox, width or height, so it cannot be scaled`);
      // Ids inside icons would clash once they share a document: prefix them.
      // The sprite is pasted into the page, so nothing in an icon may run script there.
      const stripped = stripSvgScripts(body.replace(/<title>[\s\S]*?<\/title>/i, '').trim());
      let inner = stripped.markup;
      scriptsRemoved += stripped.removed;
      const ids = [...inner.matchAll(/\sid\s*=\s*"([^"]+)"/g)].map((m) => m[1]!);
      for (const old of ids) {
        const fresh = `${id}-${old}`;
        inner = inner.replaceAll(`id="${old}"`, `id="${fresh}"`).replaceAll(`url(#${old})`, `url(#${fresh})`).replaceAll(`href="#${old}"`, `href="#${fresh}"`);
      }
      if (removeColors) {
        inner = inner.replace(/\s(fill|stroke)\s*=\s*"(?!none|currentColor|url\()[^"]*"/gi, ' $1="currentColor"');
        // A colour in a style attribute beats the presentation attribute, so it changes too.
        inner = inner.replace(/(\sstyle\s*=\s*)("[^"]*"|'[^']*')/gi, (_, lead: string, quoted: string) =>
          lead + quoted.replace(/(^["']|;)(\s*)(fill|stroke)(\s*:\s*)(?!none\b|currentColor\b|url\()[^;"']*/gi, '$1$2$3$4currentColor'));
      }
      const fill = removeColors && !attr(attrs, 'fill') ? '' : attr(attrs, 'fill') ? ` fill="${requote(attr(attrs, 'fill')!)}"` : '';
      const rawTitle = /<title>([\s\S]*?)<\/title>/i.exec(body)?.[1]?.trim();
      const title = rawTitle ? stripSvgScripts(rawTitle) : undefined;
      if (title) scriptsRemoved += title.removed;
      return { id, viewBox, markup: `  <symbol id="${id}" viewBox="${requote(viewBox)}"${fill}>${title ? `<title>${title.markup}</title>` : ''}\n    ${inner.replace(/\n\s*/g, '\n    ')}\n  </symbol>` };
    });
    // Hidden by size, not display: none: gradients, clip paths and masks inside a display: none SVG do not render.
    // Icons that use xlink:href need the prefix declared, or the file is not well-formed XML.
    const xlink = symbols.some((s) => s.markup.includes('xlink:')) ? ' xmlns:xlink="http://www.w3.org/1999/xlink"' : '';
    const sprite = `<svg xmlns="http://www.w3.org/2000/svg"${xlink} width="0" height="0" style="position: absolute" aria-hidden="true">\n${symbols.map((s) => s.markup).join('\n')}\n</svg>\n`;
    // Picture of the result: every symbol drawn through <use>, its id under it.
    const perRow = Math.min(symbols.length, 6);
    const [cellW, cellH] = [96, 76];
    const cells = symbols.map((s, i) => {
      const [x, y] = [(i % perRow) * cellW, Math.floor(i / perRow) * cellH];
      const label = s.id.length > 14 ? `${s.id.slice(0, 13)}…` : s.id;
      return `<use href="#${s.id}" x="${x + 32}" y="${y + 10}" width="32" height="32"/><text x="${x + 48}" y="${y + 62}" text-anchor="middle">${escapeXml(label)}</text>`;
    });
    const [pw, ph] = [perRow * cellW, Math.ceil(symbols.length / perRow) * cellH];
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"${xlink} width="${pw}" height="${ph}" viewBox="0 0 ${pw} ${ph}" color="#1f2933" font-family="system-ui, sans-serif" font-size="11" fill="#1f2933"><title>Sprite: ${symbols.length} icon${symbols.length === 1 ? '' : 's'}</title><rect width="100%" height="100%" fill="#ffffff"/><defs>\n${symbols.map((s) => s.markup).join('\n')}\n</defs>${cells.join('')}</svg>`;
    const usage = symbols.map((s) => `<svg class="icon" aria-hidden="true"><use href="#${s.id}"></use></svg>`).join('\n');
    const external = `<svg class="icon" aria-hidden="true"><use href="sprite.svg#${symbols[0]!.id}"></use></svg>`;
    const css = '.icon { width: 1em; height: 1em; fill: currentColor; vertical-align: -0.125em; }';
    return {
      text: `${symbols.length} symbol${symbols.length === 1 ? '' : 's'}: ${symbols.map((s) => s.id).join(', ')}\n\n${scriptsRemoved ? `Removed ${scriptsRemoved} script element${scriptsRemoved === 1 ? '' : 's'} or attribute${scriptsRemoved === 1 ? '' : 's'} (event handlers, javascript: links) that would run in the page.\n\n` : ''}Paste sprite.svg at the start of <body>, then use:\n${usage}\n\nOr keep it as a file on the same site:\n${external}\n\n${css}`,
      data: { symbols: symbols.map(({ id, viewBox }) => ({ id, viewBox })), usage, css, scriptsRemoved, svg },
      files: [{ name: 'sprite.svg', type: 'image/svg+xml', bytes: new TextEncoder().encode(sprite) }],
    };
  },
};

// ------------------------------------------------------------------ path data

interface Segment { cmd: string; values: number[] }
const ARITY: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

export function parsePath(d: string): Segment[] {
  const tokens = String(d).match(/[MLHVCSQTAZmlhvcsqtaz]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g) ?? [];
  const stray = String(d).replace(/[MLHVCSQTAZmlhvcsqtaz]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[\s,]/g, '');
  if (stray) throw new ToolError(`Path data has characters it cannot read: "${stray.slice(0, 20)}"`);
  const segments: Segment[] = [];
  let i = 0;
  let cmd = '';
  while (i < tokens.length) {
    // A command is a lone letter; 1e2 is a number in exponent form.
    if (/^[a-z]$/i.test(tokens[i]!)) cmd = tokens[i++]!;
    else if (!cmd) throw new ToolError('Path data must start with a move command (M or m)');
    const n = ARITY[cmd.toUpperCase()]!;
    if (n === 0) { segments.push({ cmd, values: [] }); continue; }
    const values: number[] = [];
    // Arc flags may be written without separators (a1 1 0 00 1 1).
    while (values.length < n) {
      const token = tokens[i];
      if (token === undefined || /^[a-z]$/i.test(token)) throw new ToolError(`${cmd} needs ${n} numbers`);
      if (cmd.toUpperCase() === 'A' && (values.length === 3 || values.length === 4) && /^[01]{2,}/.test(token)) {
        values.push(Number(token[0]));
        tokens[i] = token.slice(1);
        continue;
      }
      values.push(Number(token));
      i++;
    }
    segments.push({ cmd, values });
    // Extra coordinate pairs after M are line-tos.
    if (cmd === 'M') cmd = 'L'; else if (cmd === 'm') cmd = 'l';
  }
  if (segments.length && segments[0]!.cmd.toUpperCase() !== 'M') throw new ToolError('Path data must start with a move command (M or m)');
  return segments;
}

/** Make every segment absolute, tracking the current point and subpath start. */
function toAbsolute(segments: Segment[]): Segment[] {
  let [x, y, sx, sy] = [0, 0, 0, 0];
  return segments.map(({ cmd, values }) => {
    const up = cmd.toUpperCase();
    const rel = cmd !== up;
    let v = values.slice();
    if (rel) {
      if (up === 'H') v = [v[0]! + x];
      else if (up === 'V') v = [v[0]! + y];
      else if (up === 'A') v = [v[0]!, v[1]!, v[2]!, v[3]!, v[4]!, v[5]! + x, v[6]! + y];
      else v = v.map((n, i) => n + (i % 2 === 0 ? x : y));
    }
    if (up === 'Z') { [x, y] = [sx, sy]; }
    else if (up === 'H') x = v[0]!;
    else if (up === 'V') y = v[0]!;
    else { x = v[v.length - 2]!; y = v[v.length - 1]!; }
    if (up === 'M') { [sx, sy] = [x, y]; }
    return { cmd: up, values: v };
  });
}

function toRelative(abs: Segment[]): Segment[] {
  let [x, y, sx, sy] = [0, 0, 0, 0];
  return abs.map(({ cmd, values }, index) => {
    let v: number[];
    if (cmd === 'Z') v = [];
    else if (cmd === 'H') v = [values[0]! - x];
    else if (cmd === 'V') v = [values[0]! - y];
    else if (cmd === 'A') v = [values[0]!, values[1]!, values[2]!, values[3]!, values[4]!, values[5]! - x, values[6]! - y];
    else v = values.map((n, i) => n - (i % 2 === 0 ? x : y));
    if (cmd === 'Z') [x, y] = [sx, sy];
    else if (cmd === 'H') x = values[0]!;
    else if (cmd === 'V') y = values[0]!;
    else { x = values[values.length - 2]!; y = values[values.length - 1]!; }
    if (cmd === 'M') [sx, sy] = [x, y];
    // The first move is absolute either way; keep it upper case for clarity.
    return { cmd: index === 0 ? 'M' : cmd.toLowerCase(), values: index === 0 ? values : v };
  });
}

/** Apply x' = a*x + e, y' = d*y + f to absolute segments (scale and translate only). */
function transformAbs(abs: Segment[], sx: number, sy: number, tx: number, ty: number): Segment[] {
  return abs.map(({ cmd, values }) => {
    if (cmd === 'Z') return { cmd, values };
    if (cmd === 'H') return { cmd, values: [values[0]! * sx + tx] };
    if (cmd === 'V') return { cmd, values: [values[0]! * sy + ty] };
    if (cmd === 'A') {
      // A mirror reverses the direction the arc turns.
      const sweep = sx * sy < 0 ? 1 - values[4]! : values[4]!;
      const [rx, ry, rotation] = scaleEllipse(values[0]!, values[1]!, values[2]!, sx, sy);
      return { cmd, values: [rx, ry, rotation, values[3]!, sweep, values[5]! * sx + tx, values[6]! * sy + ty] };
    }
    return { cmd, values: values.map((n, i) => (i % 2 === 0 ? n * sx + tx : n * sy + ty)) };
  });
}

/**
 * The ellipse that diag(sx, sy) makes of one with radii rx, ry turned by `degrees`. A mirror negates the
 * turn; a uniform scale keeps it. Otherwise the new radii and turn are the singular values and axes of
 * the matrix diag(sx, sy) * R(degrees) * diag(rx, ry), found from its symmetric square T Tᵀ. The radius
 * nearest the image of the old x radius stays first, so a small stretch keeps rx and ry in their places.
 */
function scaleEllipse(rxIn: number, ryIn: number, degrees: number, sx: number, sy: number): [number, number, number] {
  const [rx, ry] = [Math.abs(rxIn), Math.abs(ryIn)];
  const target = sx * sy < 0 ? -degrees : degrees;
  if (Math.abs(sx) === Math.abs(sy) || rx === 0 || ry === 0) return [rx * Math.abs(sx), ry * Math.abs(sy), target === 0 ? 0 : target];
  const phi = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(phi), Math.sin(phi)];
  // Columns of T: the images of the two radius vectors.
  const [ux, uy, vx, vy] = [sx * rx * cos, sy * rx * sin, -sx * ry * sin, sy * ry * cos];
  const a = ux * ux + vx * vx;
  const b = ux * uy + vx * vy;
  const c = uy * uy + vy * vy;
  const mean = (a + c) / 2;
  const spread = Math.hypot((a - c) / 2, b);
  const major = Math.atan2(2 * b, a - c) / 2;
  const radii = [Math.sqrt(mean + spread), Math.sqrt(Math.max(0, mean - spread))];
  // Which singular axis lies nearer the image of the old x radius.
  const along = Math.abs(ux * Math.cos(major) + uy * Math.sin(major)) >= Math.abs(-ux * Math.sin(major) + uy * Math.cos(major));
  let turn = ((along ? major : major + Math.PI / 2) * 180) / Math.PI;
  // An axis has no direction: pick the turn, a multiple of 180 degrees away, nearest the mirrored original.
  turn += Math.round((target - turn) / 180) * 180;
  return along ? [radii[0]!, radii[1]!, turn] : [radii[1]!, radii[0]!, turn];
}

/** Bounding box of absolute segments, including curve extremes (arcs are sampled). */
function bounds(abs: Segment[]): { x: number; y: number; width: number; height: number } {
  const xs: number[] = [];
  const ys: number[] = [];
  let [x, y, sx, sy] = [0, 0, 0, 0];
  let prevCtrl: [number, number] | null = null;
  let prevCmd = '';
  const point = (px: number, py: number) => { xs.push(px); ys.push(py); };
  const cubic = (p0: number, p1: number, p2: number, p3: number) => {
    const found = [0, 1];
    const a = -p0 + 3 * p1 - 3 * p2 + p3;
    const b = 2 * (p0 - 2 * p1 + p2);
    const c = p1 - p0;
    if (Math.abs(a) < 1e-12) { if (Math.abs(b) > 1e-12) found.push(-c / b); } else {
      const disc = b * b - 4 * a * c;
      if (disc >= 0) found.push((-b + Math.sqrt(disc)) / (2 * a), (-b - Math.sqrt(disc)) / (2 * a));
    }
    return found.filter((t) => t >= 0 && t <= 1).map((t) => (1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t ** 2 * p2 + t ** 3 * p3);
  };
  for (const { cmd, values: v } of abs) {
    if (cmd === 'M') { [x, y, sx, sy] = [v[0]!, v[1]!, v[0]!, v[1]!]; point(x, y); }
    else if (cmd === 'L' || cmd === 'T' && !prevCtrl) { [x, y] = [v[0]!, v[1]!]; point(x, y); }
    else if (cmd === 'H') { x = v[0]!; point(x, y); }
    else if (cmd === 'V') { y = v[0]!; point(x, y); }
    else if (cmd === 'Z') { [x, y] = [sx, sy]; }
    else if (cmd === 'C' || cmd === 'S') {
      const [c1x, c1y] = cmd === 'C' ? [v[0]!, v[1]!] : prevCtrl && /[CS]/.test(prevCmd) ? [2 * x - prevCtrl[0], 2 * y - prevCtrl[1]] : [x, y];
      const [c2x, c2y, ex, ey] = cmd === 'C' ? [v[2]!, v[3]!, v[4]!, v[5]!] : [v[0]!, v[1]!, v[2]!, v[3]!];
      xs.push(...cubic(x, c1x, c2x, ex)); ys.push(...cubic(y, c1y, c2y, ey));
      prevCtrl = [c2x, c2y]; [x, y] = [ex, ey]; prevCmd = cmd; continue;
    } else if (cmd === 'Q' || cmd === 'T') {
      const [qx, qy]: number[] = cmd === 'Q' ? [v[0]!, v[1]!] : prevCtrl && /[QT]/.test(prevCmd) ? [2 * x - prevCtrl[0], 2 * y - prevCtrl[1]] : [x, y];
      const [ex, ey] = cmd === 'Q' ? [v[2]!, v[3]!] : [v[0]!, v[1]!];
      // A quadratic as a cubic: control points two thirds of the way to the quadratic control.
      xs.push(...cubic(x, x + (2 / 3) * (qx! - x), ex + (2 / 3) * (qx! - ex), ex)); ys.push(...cubic(y, y + (2 / 3) * (qy! - y), ey + (2 / 3) * (qy! - ey), ey));
      prevCtrl = [qx!, qy!]; [x, y] = [ex, ey]; prevCmd = cmd; continue;
    } else if (cmd === 'A') {
      for (const [px, py] of arcPoints(x, y, v)) point(px, py);
      [x, y] = [v[5]!, v[6]!];
    }
    prevCtrl = null;
    prevCmd = cmd;
  }
  if (!xs.length) return { x: 0, y: 0, width: 0, height: 0 };
  const [minX, maxX, minY, maxY] = [minOf(xs), maxOf(xs), minOf(ys), maxOf(ys)];
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Points along an SVG arc (endpoint to centre parameterisation, SVG 1.1 appendix F.6). */
function arcPoints(x1: number, y1: number, [rxIn, ryIn, rot, large, sweep, x2, y2]: number[]): [number, number][] {
  let [rx, ry] = [Math.abs(rxIn!), Math.abs(ryIn!)];
  if (rx === 0 || ry === 0 || (x1 === x2 && y1 === y2)) return [[x2!, y2!]];
  const phi = (rot! * Math.PI) / 180;
  const [cos, sin] = [Math.cos(phi), Math.sin(phi)];
  const dx = (x1 - x2!) / 2;
  const dy = (y1 - y2!) / 2;
  const x1p = cos * dx + sin * dy;
  const y1p = -sin * dx + cos * dy;
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); }
  const sign = large === sweep ? -1 : 1;
  const num2 = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const coef = sign * Math.sqrt(Math.max(0, num2 / (rx * rx * y1p * y1p + ry * ry * x1p * x1p)));
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2!) / 2;
  const cy = sin * cxp + cos * cyp + (y1 + y2!) / 2;
  const angle = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const theta = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let delta = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  if (sweep && delta < 0) delta += 2 * Math.PI;
  return Array.from({ length: 65 }, (_, i) => {
    const t = theta + (delta * i) / 64;
    return [cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos] as [number, number];
  });
}

function serializePath(segments: Segment[], precision: number): string {
  const out: string[] = [];
  let last = '';
  for (const { cmd, values } of segments) {
    const nums = values.map((n) => num(n, precision)).map((s) => (s === '-0' ? '0' : s));
    // Repeat the letter unless it is the same as before (M followed by L is written as L).
    const implicit = cmd === last && cmd.toUpperCase() !== 'M';
    out.push(`${implicit ? '' : cmd}${implicit ? ' ' : ''}${nums.join(' ')}`.trim());
    last = cmd;
  }
  return out.join(' ').replace(/ (?=[A-Za-z])/g, ' ');
}

export const svgPathEdit: Engine = {
  id: 'svg-path-edit',
  params: {
    input: { type: 'text', description: 'Path data (the d attribute), or a whole <path d="..."> element.', required: true },
    to: { type: 'enum', values: ['absolute', 'relative', 'unchanged'], description: 'Write every command in absolute (upper case) or relative (lower case) form.', default: 'absolute' },
    translate: { type: 'string', description: 'Move by x,y (such as 10,-5).', default: '0,0' },
    scale: { type: 'string', description: 'Scale by one factor or x,y factors (2 or 1,-1 to flip vertically). Applied before translate.', default: '1' },
    fit: { type: 'number', description: 'Scale and move the path to fit a square of this size with its corner at 0,0 (0 leaves it).', default: 0 },
    precision: { type: 'number', description: 'Decimal places to keep (0-8).', default: 3 },
  },
  run({ input, to, translate, scale, fit, precision }) {
    const raw = String(input).trim();
    const d = /\bd\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(raw)?.slice(1).find((v) => v !== undefined) ?? raw;
    if (!Number.isInteger(precision) || precision < 0 || precision > 8) throw new ToolError('precision must be a whole number from 0 to 8');
    const segments = parsePath(d);
    if (!segments.length) throw new ToolError('No path commands found');
    const pair = (text: string, label: string, single: boolean) => {
      const parts = String(text).split(/[\s,]+/).filter(Boolean).map((t) => parseDecimal(t) ?? NaN);
      if (parts.some((n) => !Number.isFinite(n)) || parts.length < 1 || parts.length > 2 || (!single && parts.length !== 2 && !(parts.length === 1 && parts[0] === 0))) throw new ToolError(`${label} must be ${single ? 'one number or two numbers x,y' : 'two numbers x,y'}`);
      return parts.length === 1 ? [parts[0]!, single ? parts[0]! : parts[0]!] : parts;
    };
    const [sx, sy] = pair(scale, 'scale', true);
    const [tx, ty] = pair(translate, 'translate', false);
    if (sx === 0 || sy === 0) throw new ToolError('scale must not be 0');
    let abs = transformAbs(toAbsolute(segments), sx!, sy!, tx!, ty!);
    if (fit) {
      if (!(fit > 0)) throw new ToolError('fit must be a positive size');
      const box = bounds(abs);
      const factor = fit / Math.max(box.width, box.height || 0, 1e-9);
      abs = transformAbs(abs, factor, factor, 0, 0);
      const moved = bounds(abs);
      abs = transformAbs(abs, 1, 1, -moved.x + (fit - moved.width) / 2, -moved.y + (fit - moved.height) / 2);
    }
    if (abs.some((segment) => segment.values.some((n) => !Number.isFinite(n)))) throw new ToolError('The scaled path has coordinates too large to write as numbers; use a smaller scale, translate or fit');
    const original = to === 'unchanged' && sx === 1 && sy === 1 && tx === 0 && ty === 0 && !fit;
    const outSegments = original ? segments : to === 'relative' ? toRelative(abs) : abs;
    const path = serializePath(outSegments, precision);
    const box = bounds(abs);
    const r = (n: number) => Number(num(n, precision));
    const viewBox = `${r(box.x)} ${r(box.y)} ${r(box.width)} ${r(box.height)}`;
    const pad = Math.max(box.width, box.height) * 0.05 || 1;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="${num(box.x - pad, 3)} ${num(box.y - pad, 3)} ${num(box.width + pad * 2, 3)} ${num(box.height + pad * 2, 3)}"><title>Path preview</title><path d="${escapeXml(path)}" fill="#c7d2fe" fill-rule="evenodd" stroke="#4338ca" stroke-width="${num(Math.max(box.width, box.height) / 120 || 1, 3)}"/></svg>`;
    const counts = outSegments.reduce<Record<string, number>>((all, s) => ({ ...all, [s.cmd.toUpperCase()]: (all[s.cmd.toUpperCase()] ?? 0) + 1 }), {});
    return {
      text: `${path}\n\nbounding box: x ${r(box.x)}, y ${r(box.y)}, width ${r(box.width)}, height ${r(box.height)}\nviewBox="${viewBox}"\ncommands: ${outSegments.length} (${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')})\nlength: ${path.length} characters (was ${d.trim().length})`,
      data: { d: path, bbox: { x: r(box.x), y: r(box.y), width: r(box.width), height: r(box.height) }, viewBox, commands: outSegments.length, svg },
    };
  },
};
