import { PDFName, StandardFonts } from 'pdf-lib';
import type { PDFDocument, PDFFont, PDFImage, PDFPage, PDFRef } from 'pdf-lib';
import type { Platform } from '../../platform.ts';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { cm, contentStream, num, type Matrix } from '../pdf/geometry.ts';
import { embedImage, newPdf, pdfResult, plural } from '../pdf/util.ts';
import { OfficePackage, elements, type XmlEl } from './xml.ts';
import { pushAll } from '../extremes.ts';

// XPS and OpenXPS (.xps, .oxps) to PDF. An XPS file is a zip of fixed pages: paths, glyph runs and pictures
// at exact positions, which are redrawn here as PDF paths, text and images in the same places. The fonts
// embedded in an XPS file are not reused: text is set in the built-in Helvetica at each glyph's position,
// so it stays readable and selectable but the typeface changes.

const XPS_UNIT = 0.75; // XPS measures in 1/96 inch; PDF in 1/72.

interface Brush { kind: 'solid'; rgb: [number, number, number]; alpha: number }
interface ImageFill { kind: 'image'; source: string; viewport: [number, number, number, number] }

interface Counts { paths: number; glyphRuns: number; images: number; imagesSkipped: number; gradients: number; replaced: number }

function parseColor(value: string | undefined): Brush | undefined {
  if (!value) return undefined;
  const text = value.trim();
  let match = /^#([0-9a-f]{2})?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(text);
  if (match) {
    const alpha = match[1] ? parseInt(match[1], 16) / 255 : 1;
    return { kind: 'solid', rgb: [parseInt(match[2]!, 16) / 255, parseInt(match[3]!, 16) / 255, parseInt(match[4]!, 16) / 255], alpha };
  }
  match = /^sc#\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?$/i.exec(text);
  if (match) {
    // scRGB is linear light; four values mean alpha first.
    const values = match.slice(1).filter((v) => v !== undefined).map(Number);
    const [alpha, r, g, b] = values.length === 4 ? values : [1, ...values];
    const gamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
    return { kind: 'solid', rgb: [gamma(r!), gamma(g!), gamma(b!)].map((c) => Math.max(0, Math.min(1, c))) as [number, number, number], alpha: Math.max(0, Math.min(1, alpha!)) };
  }
  return undefined;
}

const numbers = (text: string | undefined): number[] => (text ?? '').trim().split(/[\s,]+/).filter(Boolean).map(Number);

// ---------------------------------------------------------------------------
// Path geometry: the abbreviated syntax ("F1 M 0,0 L 10,0 ...") and PathGeometry elements, to PDF operators

function arcToBeziers(x1: number, y1: number, rx: number, ry: number, angle: number, large: boolean, sweep: boolean, x2: number, y2: number): number[][] {
  if (rx === 0 || ry === 0) return [[x2, y2]];
  const phi = (angle * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cos * dx + sin * dy;
  const y1p = -sin * dx + cos * dy;
  rx = Math.abs(rx); ry = Math.abs(ry);
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); }
  const sign = large === sweep ? -1 : 1;
  const top = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const coef = sign * Math.sqrt(Math.max(0, top / (rx * rx * y1p * y1p + ry * ry * x1p * x1p)));
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const angleOf = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const theta = angleOf(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let delta = angleOf((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  if (sweep && delta < 0) delta += 2 * Math.PI;
  const segments = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2)));
  const step = delta / segments;
  const k = (4 / 3) * Math.tan(step / 4);
  const out: number[][] = [];
  for (let i = 0; i < segments; i++) {
    const a1 = theta + i * step;
    const a2 = a1 + step;
    const p = (t: number) => [cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos];
    const d = (t: number) => [-rx * Math.sin(t) * cos - ry * Math.cos(t) * sin, -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos];
    const [sx, sy] = p(a1) as [number, number];
    const [ex, ey] = p(a2) as [number, number];
    const [d1x, d1y] = d(a1) as [number, number];
    const [d2x, d2y] = d(a2) as [number, number];
    out.push([sx + k * d1x, sy + k * d1y, ex - k * d2x, ey - k * d2y, ex, ey]);
  }
  return out;
}

interface Geometry { ops: string[]; evenOdd: boolean }

function parsePathData(data: string): Geometry {
  const tokens = data.match(/[A-Za-z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
  const ops: string[] = [];
  let evenOdd = true;
  let i = 0;
  let command = '';
  let [x, y, sx, sy] = [0, 0, 0, 0];
  let lastControl: [number, number] | undefined;
  
  const nextNumber = () => {
    const token = tokens[i++];
    if (token === undefined || /[A-Za-z]/.test(token)) throw new ToolError(`An XPS path has malformed data: "${data.slice(0, 60)}"`);
    return Number(token);
  };
  while (i < tokens.length) {
    if (/[A-Za-z]/.test(tokens[i]!)) command = tokens[i++]!;
    else if (!command) throw new ToolError(`An XPS path has malformed data: "${data.slice(0, 60)}"`);
    const relative = command === command.toLowerCase() && command !== 'F';
    const ox = relative ? x : 0;
    const oy = relative ? y : 0;
    switch (command.toUpperCase()) {
      case 'F': evenOdd = nextNumber() === 0; command = ''; break;
      case 'M': x = ox + nextNumber(); y = oy + nextNumber(); sx = x; sy = y; ops.push(`${num(x)} ${num(y)} m`); command = relative ? 'l' : 'L'; lastControl = undefined; break;
      case 'L': x = ox + nextNumber(); y = oy + nextNumber(); ops.push(`${num(x)} ${num(y)} l`); lastControl = undefined; break;
      case 'H': x = ox + nextNumber(); ops.push(`${num(x)} ${num(y)} l`); lastControl = undefined; break;
      case 'V': y = oy + nextNumber(); ops.push(`${num(x)} ${num(y)} l`); lastControl = undefined; break;
      case 'C': {
        const c = [ox + nextNumber(), oy + nextNumber(), ox + nextNumber(), oy + nextNumber(), ox + nextNumber(), oy + nextNumber()];
        ops.push(`${c.map(num).join(' ')} c`);
        lastControl = [c[2]!, c[3]!]; x = c[4]!; y = c[5]!;
        break;
      }
      case 'S': {
        const c1 = lastControl ? [2 * x - lastControl[0], 2 * y - lastControl[1]] : [x, y];
        const c = [ox + nextNumber(), oy + nextNumber(), ox + nextNumber(), oy + nextNumber()];
        ops.push(`${[...c1, ...c].map(num).join(' ')} c`);
        lastControl = [c[0]!, c[1]!]; x = c[2]!; y = c[3]!;
        break;
      }
      case 'Q': {
        const [qx, qy, ex, ey] = [ox + nextNumber(), oy + nextNumber(), ox + nextNumber(), oy + nextNumber()];
        ops.push(`${[x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), ex + (2 / 3) * (qx - ex), ey + (2 / 3) * (qy - ey), ex, ey].map(num).join(' ')} c`);
        lastControl = undefined; x = ex; y = ey;
        break;
      }
      case 'A': {
        const [rx, ry, angle, large, sweep, ex, ey] = [nextNumber(), nextNumber(), nextNumber(), nextNumber(), nextNumber(), ox + nextNumber(), oy + nextNumber()];
        for (const seg of arcToBeziers(x, y, rx, ry, angle, large !== 0, sweep !== 0, ex, ey)) ops.push(seg.length === 2 ? `${num(seg[0]!)} ${num(seg[1]!)} l` : `${seg.map(num).join(' ')} c`);
        x = ex; y = ey; lastControl = undefined;
        break;
      }
      case 'Z': ops.push('h'); x = sx; y = sy; command = ''; lastControl = undefined; break;
      default: throw new ToolError(`An XPS path uses the unknown command "${command}"`);
    }
  }
  return { ops, evenOdd };
}

/** A <PathGeometry> element: its Figures attribute and its PathFigure children. */
function parseGeometryElement(el: XmlEl): Geometry {
  const base = el.attrs.Figures ? parsePathData(el.attrs.Figures) : { ops: [], evenOdd: true };
  const evenOdd = el.attrs.FillRule ? el.attrs.FillRule !== 'NonZero' : base.evenOdd;
  const ops = [...base.ops];
  for (const figure of elements(el).filter((e) => e.name.endsWith(':PathFigure'))) {
    let [x, y] = numbers(figure.attrs.StartPoint);
    ops.push(`${num(x ?? 0)} ${num(y ?? 0)} m`);
    for (const seg of elements(figure)) {
      const p = numbers(seg.attrs.Points ?? seg.attrs.Point);
      const kind = seg.name.replace(/^.*:/, '');
      if (kind === 'PolyLineSegment') for (let k = 0; k + 1 < p.length; k += 2) ops.push(`${num(p[k]!)} ${num(p[k + 1]!)} l`);
      else if (kind === 'PolyBezierSegment') for (let k = 0; k + 5 < p.length; k += 6) ops.push(`${p.slice(k, k + 6).map(num).join(' ')} c`);
      else if (kind === 'PolyQuadraticBezierSegment') {
        for (let k = 0; k + 3 < p.length; k += 4) {
          const [qx, qy, ex, ey] = p.slice(k, k + 4) as [number, number, number, number];
          ops.push(`${[x! + (2 / 3) * (qx - x!), y! + (2 / 3) * (qy - y!), ex + (2 / 3) * (qx - ex), ey + (2 / 3) * (qy - ey), ex, ey].map(num).join(' ')} c`);
          x = ex; y = ey;
        }
        continue;
      } else if (kind === 'ArcSegment') {
        const [rx, ry] = numbers(seg.attrs.Size);
        for (const s of arcToBeziers(x!, y!, rx ?? 0, ry ?? 0, Number(seg.attrs.RotationAngle ?? 0), seg.attrs.IsLargeArc === 'true', seg.attrs.SweepDirection === 'Clockwise', p[0]!, p[1]!)) {
          ops.push(s.length === 2 ? `${num(s[0]!)} ${num(s[1]!)} l` : `${s.map(num).join(' ')} c`);
        }
      }
      if (p.length >= 2) { x = p[p.length - 2]; y = p[p.length - 1]; }
    }
    if (figure.attrs.IsClosed === 'true') ops.push('h');
  }
  return { ops, evenOdd };
}

// ---------------------------------------------------------------------------
// Pages

interface Context {
  doc: PDFDocument;
  page: PDFPage;
  pkg: OfficePackage;
  partPath: string;
  fonts: { regular: PDFFont; bold: PDFFont };
  fontNames: Map<PDFFont, string>;
  images: Map<string, PDFImage | null>;
  states: Map<string, string>;
  counts: Counts;
  platform: Platform;
  resources: Map<string, XmlEl>;
}

const resolvePart = (base: string, target: string): string => {
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/').slice(0, -1);
  for (const part of target.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.' && part !== '') parts.push(part);
  }
  return parts.join('/');
};

function alphaState(ctx: Context, fill: number, stroke: number): string {
  const tag = `${num(fill)}/${num(stroke)}`;
  let name = ctx.states.get(tag);
  if (!name) {
    const ref = ctx.doc.context.register(ctx.doc.context.obj({ Type: 'ExtGState', ca: fill, CA: stroke }));
    name = ctx.page.node.newExtGState('XpsAlpha', ref).asString();
    ctx.states.set(tag, name);
  }
  return `/${name} gs`;
}

/** The brush of a Fill or Stroke: an attribute, a property element, or a {StaticResource key} reference. */
function brushOf(ctx: Context, el: XmlEl, property: 'Fill' | 'Stroke' | 'OpacityMask'): Brush | ImageFill | undefined {
  const attr = el.attrs[property];
  let brushEl: XmlEl | undefined;
  if (attr) {
    const ref = /^\{StaticResource\s+([^}]+)\}$/.exec(attr.trim());
    if (!ref) return parseColor(attr);
    brushEl = ctx.resources.get(ref[1]!.trim());
  } else {
    const holder = elements(el).find((child) => child.name.endsWith(`.${property}`));
    brushEl = holder ? elements(holder)[0] : undefined;
  }
  if (!brushEl) return undefined;
  const kind = brushEl.name.replace(/^.*:/, '');
  const opacity = Number(brushEl.attrs.Opacity ?? 1);
  if (kind === 'SolidColorBrush') {
    const color = parseColor(brushEl.attrs.Color);
    return color ? { ...color, alpha: color.alpha * opacity } : undefined;
  }
  if (kind === 'LinearGradientBrush' || kind === 'RadialGradientBrush') {
    ctx.counts.gradients++;
    const stops = elements(elements(brushEl).find((c) => c.name.endsWith('.GradientStops'))).map((s) => parseColor(s.attrs.Color)).filter((c): c is Brush => !!c);
    if (!stops.length) return undefined;
    const mean = (i: number) => stops.reduce((sum, s) => sum + s.rgb[i]!, 0) / stops.length;
    return { kind: 'solid', rgb: [mean(0), mean(1), mean(2)], alpha: (stops.reduce((sum, s) => sum + s.alpha, 0) / stops.length) * opacity };
  }
  if (kind === 'ImageBrush') {
    const viewport = numbers(brushEl.attrs.Viewport);
    if (viewport.length !== 4 || !brushEl.attrs.ImageSource) return undefined;
    return { kind: 'image', source: brushEl.attrs.ImageSource, viewport: viewport as [number, number, number, number] };
  }
  return undefined;
}

const fillColor = (b: Brush) => `${b.rgb.map(num).join(' ')} rg`;
const strokeColor = (b: Brush) => `${b.rgb.map(num).join(' ')} RG`;

async function imageName(ctx: Context, source: string): Promise<{ name: string; image: PDFImage } | undefined> {
  const path = resolvePart(ctx.partPath, source.replace(/^\{.*\}$/, ''));
  if (!ctx.images.has(path)) {
    const bytes = ctx.pkg.bytes(path);
    let image: PDFImage | null = null;
    if (bytes) {
      try {
        image = await embedImage(ctx.doc, { name: path, type: 'application/octet-stream', bytes }, ctx.platform);
      } catch {
        image = null;
      }
    }
    ctx.images.set(path, image);
  }
  const image = ctx.images.get(path);
  if (!image) { ctx.counts.imagesSkipped++; return undefined; }
  ctx.counts.images++;
  return { name: ctx.page.node.newXObject('XpsImage', image.ref as PDFRef).asString(), image };
}

function readTransform(el: XmlEl, attribute: string): Matrix | undefined {
  const value = el.attrs[attribute];
  let m = value ? numbers(value) : undefined;
  if (!m) {
    const holder = elements(el).find((child) => child.name.endsWith(`.${attribute}`));
    const matrix = holder ? elements(holder)[0] : undefined;
    m = matrix?.attrs.Matrix ? numbers(matrix.attrs.Matrix) : undefined;
  }
  return m && m.length === 6 && m.every(Number.isFinite) ? (m as unknown as Matrix) : undefined;
}

function geometryOf(el: XmlEl, attribute: string): Geometry | undefined {
  const value = el.attrs[attribute];
  if (value) return value.startsWith('{') ? undefined : parsePathData(value);
  const holder = elements(el).find((child) => child.name.endsWith(`.${attribute}`));
  const geometry = holder ? elements(holder).find((c) => c.name.endsWith(':PathGeometry')) : undefined;
  return geometry ? parseGeometryElement(geometry) : undefined;
}

const WINANSI_EXTRA = new Set([0x152, 0x153, 0x160, 0x161, 0x178, 0x17d, 0x17e, 0x192, 0x2c6, 0x2dc, 0x2013, 0x2014, 0x2018, 0x2019, 0x201a, 0x201c, 0x201d, 0x201e, 0x2020, 0x2021, 0x2022, 0x2026, 0x2030, 0x2039, 0x203a, 0x20ac, 0x2122]);
const drawable = (ch: string): boolean => {
  const code = ch.codePointAt(0)!;
  return (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || WINANSI_EXTRA.has(code);
};

async function drawElement(ctx: Context, el: XmlEl, out: string[], depth: number): Promise<void> {
  if (depth > 64) return;
  const kind = el.name.replace(/^.*:/, '');
  if (kind.includes('.')) return; // Property elements are read by their owner.
  const transform = readTransform(el, 'RenderTransform');
  const clip = geometryOf(el, 'Clip');
  const opacity = Math.max(0, Math.min(1, Number(el.attrs.Opacity ?? 1)));
  out.push('q');
  if (transform) out.push(cm(transform));
  if (clip && clip.ops.length) pushAll(out, clip.ops).push(clip.evenOdd ? 'W* n' : 'W n');
  if (kind === 'Canvas') {
    const local = elements(el).find((c) => c.name.endsWith('.Resources'));
    for (const dict of elements(local)) for (const item of elements(dict)) { const k = item.attrs['_:Key'] ?? item.attrs['x:Key'] ?? item.attrs.Key; if (k) ctx.resources.set(k, item); }
    for (const child of elements(el)) await drawElement(ctx, child, out, depth + 1);
  } else if (kind === 'Path') {
    ctx.counts.paths++;
    const geometry = geometryOf(el, 'Data');
    if (geometry && geometry.ops.length) {
      const fill = brushOf(ctx, el, 'Fill');
      const stroke = brushOf(ctx, el, 'Stroke');
      if (fill?.kind === 'image') {
        const found = await imageName(ctx, fill.source);
        if (found) {
          const [vx, vy, vw, vh] = fill.viewport;
          out.push('q', ...geometry.ops, geometry.evenOdd ? 'W* n' : 'W n', opacity < 1 ? alphaState(ctx, opacity, opacity) : '', cm([vw, 0, 0, -vh, vx, vy + vh]), `/${found.name} Do`, 'Q');
        }
      } else if (fill) {
        out.push('q', fill.alpha * opacity < 1 ? alphaState(ctx, fill.alpha * opacity, 1) : '', fillColor(fill), ...geometry.ops, geometry.evenOdd ? 'f*' : 'f', 'Q');
      }
      if (stroke?.kind === 'solid') {
        const width = Number(el.attrs.StrokeThickness ?? 1);
        const join = { Miter: 0, Round: 1, Bevel: 2 }[el.attrs.StrokeLineJoin ?? 'Miter'] ?? 0;
        const cap = { Flat: 0, Round: 1, Square: 2, Triangle: 1 }[el.attrs.StrokeStartLineCap ?? 'Flat'] ?? 0;
        const dash = numbers(el.attrs.StrokeDashArray).map((d) => d * width);
        out.push('q', stroke.alpha * opacity < 1 ? alphaState(ctx, 1, stroke.alpha * opacity) : '', strokeColor(stroke), `${num(width)} w ${join} j ${cap} J`,
          dash.length ? `[${dash.map(num).join(' ')}] ${num(Number(el.attrs.StrokeDashOffset ?? 0) * width)} d` : '', ...geometry.ops, 'S', 'Q');
      }
    }
  } else if (kind === 'Glyphs') {
    ctx.counts.glyphRuns++;
    let text = el.attrs.UnicodeString ?? '';
    if (text.startsWith('{}')) text = text.slice(2);
    const size = Number(el.attrs.FontRenderingEmSize ?? 0);
    const fill = brushOf(ctx, el, 'Fill');
    if (text && size > 0 && fill?.kind === 'solid') {
      const bold = /Bold/.test(el.attrs.StyleSimulations ?? '');
      const font = bold ? ctx.fonts.bold : ctx.fonts.regular;
      let fontName = ctx.fontNames.get(font);
      if (!fontName) { fontName = ctx.page.node.newFontDictionary('XpsFont', font.ref).asString(); ctx.fontNames.set(font, fontName); }
      const chars = [...text].map((ch) => (drawable(ch) ? ch : (ctx.counts.replaced++, '?')));
      // Advance widths in hundredths of the em size, when the Indices attribute gives them, place each character where the original font put it.
      const advances: (number | undefined)[] = [];
      for (const entry of (el.attrs.Indices ?? '').split(';')) {
        const fields = entry.replace(/^\([^)]*\)/, '').split(',');
        advances.push(fields[1] !== undefined && fields[1] !== '' ? Number(fields[1]) : undefined);
      }
      const x0 = Number(el.attrs.OriginX ?? 0);
      const y0 = Number(el.attrs.OriginY ?? 0);
      out.push('q', fill.alpha * opacity < 1 ? alphaState(ctx, fill.alpha * opacity, 1) : '', fillColor(fill), 'BT', `/${fontName} 1 Tf`);
      const italic = /Italic/.test(el.attrs.StyleSimulations ?? '') ? 0.2 : 0;
      let x = x0;
      const runs: { x: number; text: string }[] = [];
      chars.forEach((ch, n) => {
        const advance = advances[n];
        if (advance === undefined) {
          if (runs.length && runs.at(-1)!.x === -1) runs.at(-1)!.text += ch;
          else runs.push({ x: -1, text: ch });
        } else {
          runs.push({ x, text: ch });
          x += (advance / 100) * size;
        }
      });
      let cursor = x0;
      for (const run of runs) {
        const at = run.x === -1 ? cursor : run.x;
        out.push(`${num(size)} 0 ${num(italic * size)} ${num(-size)} ${num(at)} ${num(y0)} Tm ${font.encodeText(run.text).toString()} Tj`);
        cursor = at + font.widthOfTextAtSize(run.text, size);
      }
      out.push('ET', 'Q');
    }
  }
  out.push('Q');
}

function fixedDocuments(pkg: OfficePackage): string[] {
  let sequence = '';
  for (const rel of elements(pkg.xml('_rels/.rels'), 'rel:Relationship')) {
    if (/fixedrepresentation$/i.test(rel.attrs.Type ?? '')) sequence = (rel.attrs.Target ?? '').replace(/^\//, '');
  }
  if (!sequence) sequence = pkg.has('FixedDocumentSequence.fdseq') ? 'FixedDocumentSequence.fdseq' : 'FixedDocSeq.fdseq';
  const root = pkg.xml(sequence);
  if (!root) throw new ToolError(`${pkg.name} is not an XPS document: it has no fixed document sequence`);
  return elements(root).filter((e) => e.name.endsWith(':DocumentReference')).map((e) => resolvePart(sequence, e.attrs.Source ?? ''));
}

export const xpsToPdf: Engine = {
  id: 'xps-to-pdf',
  outputsFiles: true,
  params: {
    input: { type: 'file', description: 'An XPS or OpenXPS document (.xps, .oxps), such as the output of the Microsoft XPS Document Writer.', required: true, accept: ['.xps', '.oxps', 'application/vnd.ms-xpsdocument', 'application/oxps'] },
  },
  async run({ input }, platform) {
    const file = input as FileData;
    const pkg = new OfficePackage(file, '.xps', 'Windows (Microsoft XPS Document Writer)');
    const doc = await newPdf();
    const fonts = { regular: doc.embedStandardFont(StandardFonts.Helvetica), bold: doc.embedStandardFont(StandardFonts.HelveticaBold) };
    const counts: Counts = { paths: 0, glyphRuns: 0, images: 0, imagesSkipped: 0, gradients: 0, replaced: 0 };
    let pageCount = 0;
    for (const docPath of fixedDocuments(pkg)) {
      const fdoc = pkg.xml(docPath);
      if (!fdoc) continue;
      for (const ref of elements(fdoc).filter((e) => e.name.endsWith(':PageContent'))) {
        const partPath = resolvePart(docPath, ref.attrs.Source ?? '');
        const fixed = pkg.xml(partPath);
        if (!fixed || !fixed.name.endsWith(':FixedPage')) throw new ToolError(`${file.name}: the page ${partPath} is missing or is not a fixed page`);
        if (++pageCount > 2000) throw new ToolError(`${file.name} has more than 2,000 pages`);
        const width = Number(fixed.attrs.Width ?? ref.attrs.Width ?? 816);
        const height = Number(fixed.attrs.Height ?? ref.attrs.Height ?? 1056);
        if (!(width > 0 && height > 0 && width < 200_000 && height < 200_000)) throw new ToolError(`${file.name}: page ${pageCount} has an impossible size`);
        const page = doc.addPage([width * XPS_UNIT, height * XPS_UNIT]);
        const ctx: Context = { doc, page, pkg, partPath, fonts, fontNames: new Map(), images: new Map(), states: new Map(), counts, platform, resources: new Map() };
        const out = [cm([XPS_UNIT, 0, 0, -XPS_UNIT, 0, height * XPS_UNIT])];
        for (const child of elements(fixed)) {
          if (child.name.endsWith('.Resources')) {
            for (const dict of elements(child)) for (const item of elements(dict)) { const k = item.attrs['_:Key'] ?? item.attrs['x:Key'] ?? item.attrs.Key; if (k) ctx.resources.set(k, item); }
            continue;
          }
          await drawElement(ctx, child, out, 0);
        }
        page.node.set(PDFName.of('Contents'), contentStream(doc, out.filter(Boolean).join('\n')));
      }
    }
    if (pageCount === 0) throw new ToolError(`${file.name} has no pages`);
    const notes = [
      `${plural(counts.paths, 'path')}, ${plural(counts.glyphRuns, 'line')} of text, ${plural(counts.images, 'picture')}`,
      'Text is set in Helvetica at the original positions (the fonts inside the XPS file are not reused).',
      ...(counts.gradients ? [`${plural(counts.gradients, 'gradient')} filled with an average colour.`] : []),
      ...(counts.imagesSkipped ? [`${plural(counts.imagesSkipped, 'picture')} in a format that could not be decoded (such as TIFF or JPEG XR) left out.`] : []),
      ...(counts.replaced ? [`${plural(counts.replaced, 'character')} outside the WinAnsi set printed as "?".`] : []),
    ];
    const name = `${file.name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'document'}.pdf`;
    return pdfResult(doc, name, { ...counts }, notes.join('\n'));
  },
};
