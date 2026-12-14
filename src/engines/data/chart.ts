// Charts as standalone SVG: bar, line, scatter, pie, donut, histogram and box plot. The same drawing serves the
// chart-maker tool and the CSV workbench's chart view (web/src/apps/csv.ts), so a chart looks the
// same wherever it is made.
import { need } from '../../platform.ts';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { parseCsv } from '../json-csv.ts';
import { decimalCommaIn, detectDelimiter, readAmount } from './csv.ts';

// Kept here too for the pages that import it from the chart module.
export { detectDelimiter };
import { maxOf, minOf, pushAll } from '../extremes.ts';

export const CHART_KINDS = ['bar', 'line', 'scatter', 'pie', 'donut', 'histogram', 'box'] as const;
export type ChartKind = (typeof CHART_KINDS)[number];

export interface ChartSpec {
  kind: ChartKind;
  title?: string;
  xLabel: string;
  yLabel: string;
  /** Bar, line, pie and donut: one label per value. Histogram: one label per bin. */
  labels?: string[];
  /** Scatter: one x per value. */
  xs?: number[];
  /** Box: one value per label, its median; the five-number summary is in `boxes`. */
  ys: number[];
  boxes?: BoxStats[];
}

/** A box plot's figures: quartiles by linear interpolation (as Excel QUARTILE.INC), whiskers to the furthest values within 1.5 IQR. */
export interface BoxStats { count: number; min: number; q1: number; median: number; q3: number; max: number; low: number; high: number; outliers: number[] }

export function boxStats(values: number[]): BoxStats {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) => {
    const pos = (sorted.length - 1) * p;
    const lo = Math.floor(pos);
    return +(sorted[lo]! + (sorted[Math.min(lo + 1, sorted.length - 1)]! - sorted[lo]!) * (pos - lo)).toPrecision(12);
  };
  const q1 = at(0.25), median = at(0.5), q3 = at(0.75);
  const reach = 1.5 * (q3 - q1);
  const inside = sorted.filter((v) => v >= q1 - reach && v <= q3 + reach);
  return { count: sorted.length, min: sorted[0]!, q1, median, q3, max: sorted.at(-1)!, low: inside[0] ?? q1, high: inside.at(-1) ?? q3, outliers: sorted.filter((v) => v < q1 - reach || v > q3 + reach) };
}

export interface ChartTheme { ink: string; dim: string; line: string; accent: string; panel: string }

export const LIGHT_THEME: ChartTheme = { ink: '#1d2329', dim: '#5c6670', line: '#dde2e7', accent: '#2f62d8', panel: '#ffffff' };

/** Slice colours for pie and donut charts, chosen to stay apart from each other in light and dark. */
export const SLICE_COLOURS = ['#2f62d8', '#e07b24', '#2a9d6f', '#c8414b', '#8a5cc2', '#c9a227', '#2b97b8', '#d35f9b', '#6f7d3a', '#7b6a58'];

export const CHART_WIDTH = 760;
export const CHART_HEIGHT = 430;
const SVG_NS = 'http://www.w3.org/2000/svg';
const FONT = 'ui-monospace, Menlo, Consolas, monospace';

const escapeXml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

type Attrs = Record<string, string | number>;
function el(tag: string, attrs: Attrs, ...children: string[]): string {
  const attributes = Object.entries(attrs).map(([key, value]) => ` ${key}="${escapeXml(String(value))}"`).join('');
  return children.length ? `<${tag}${attributes}>${children.join('')}</${tag}>` : `<${tag}${attributes}/>`;
}
const text = (attrs: Attrs, body: string) => el('text', attrs, escapeXml(body));
const tip = (body: string) => el('title', {}, escapeXml(body));

/** A number as a short label: up to 7 significant digits, or exponent form for very large and small values. */
export const tidy = (value: number): string => (Math.abs(value) >= 1e9 || (value !== 0 && Math.abs(value) < 1e-4) ? value.toExponential(3) : String(+value.toPrecision(7)));

/** Round tick values covering min to max; `whole` keeps the step at 1 or more, for counts. */
export function niceTicks(min: number, max: number, target = 5, whole = false): number[] {
  if (min === max) { min -= 1; max += 1; }
  const raw = (max - min) / target;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / magnitude;
  const step = Math.max(whole ? 1 : 0, (unit < 1.5 ? 1 : unit < 3 ? 2 : unit < 7 ? 5 : 10) * magnitude);
  const ticks: number[] = [];
  // Up to the first tick at or above the largest value: stopping at max + step/2 could end below it (273 on an axis
  // to 250), and the tallest bars ran off the top.
  for (let v = Math.floor(min / step) * step; ; v += step) {
    ticks.push(+v.toPrecision(12));
    if (v >= max - step * 1e-9 || ticks.length > 1000) break;
  }
  return ticks;
}

/** What the chart's accessible title counts: a box plot's groups and values, a histogram's bins, else values. */
function count(spec: ChartSpec): string {
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  if (spec.boxes) return `${plural(spec.boxes.length, 'group')}, ${plural(spec.boxes.reduce((sum, b) => sum + b.count, 0), 'value')}`;
  return plural(spec.ys.length, spec.kind === 'histogram' ? 'bin' : 'value');
}

const shorten = (label: string, most = 16) => (label.length > most ? `${label.slice(0, most - 1)}…` : label);
const round1 = (n: number) => +n.toFixed(1);

/** Draw a chart as standalone SVG source, `scale` times its natural 760 x 430 size. */
export function chartSvg(spec: ChartSpec, theme: ChartTheme = LIGHT_THEME, scale = 1): string {
  const W = CHART_WIDTH, H = CHART_HEIGHT;
  const titled = !!spec.title;
  const top = titled ? 44 : 18;
  const parts: string[] = [
    tip(`${spec.kind === 'box' ? 'box plot' : `${spec.kind} chart`} of ${spec.yLabel}${spec.kind === 'histogram' || !spec.xLabel ? '' : ` by ${spec.xLabel}`}, ${count(spec)}`),
    el('rect', { width: W, height: H, fill: theme.panel }),
  ];
  if (titled) parts.push(text({ x: W / 2, y: 28, 'text-anchor': 'middle', fill: theme.ink, 'font-size': 15, 'font-weight': 700 }, spec.title!));
  if (spec.kind === 'pie' || spec.kind === 'donut') pushAll(parts, pie(spec, theme, top));
  else pushAll(parts, axes(spec, theme, top));
  return el('svg', { xmlns: SVG_NS, viewBox: `0 0 ${W} ${H}`, width: W * scale, height: H * scale, role: 'img', 'font-family': FONT, 'font-size': 11 }, ...parts);
}

function axes(spec: ChartSpec, theme: ChartTheme, top: number): string[] {
  const W = CHART_WIDTH, H = CHART_HEIGHT, left = 70, right = 18, bottom = 92;
  const plotW = W - left - right;
  const plotH = H - top - bottom;
  const out: string[] = [];
  const bars = spec.kind === 'bar' || spec.kind === 'histogram';
  const spread = spec.boxes ? spec.boxes.flatMap((b) => [b.min, b.max]) : spec.ys;
  let lo = minOf(spread), hi = maxOf(spread);
  if (bars) { lo = Math.min(0, lo); hi = Math.max(0, hi); }
  const yTicks = niceTicks(lo, hi, 5, spread.every(Number.isInteger));
  const y0 = yTicks[0]!, y1 = yTicks.at(-1)!;
  const y = (v: number) => top + plotH - ((v - y0) / (y1 - y0)) * plotH;
  for (const tick of yTicks) {
    out.push(
      el('line', { x1: left, x2: left + plotW, y1: round1(y(tick)), y2: round1(y(tick)), stroke: theme.line, 'stroke-width': 1 }),
      text({ x: left - 8, y: round1(y(tick) + 4), 'text-anchor': 'end', fill: theme.dim }, tidy(tick)));
  }
  const n = spec.ys.length;
  if (spec.kind === 'scatter') {
    const xs = spec.xs!;
    const xTicks = niceTicks(minOf(xs), maxOf(xs), 6);
    const x0 = xTicks[0]!, x1 = xTicks.at(-1)!;
    const x = (v: number) => left + ((v - x0) / (x1 - x0)) * plotW;
    for (const tick of xTicks) {
      out.push(
        el('line', { x1: round1(x(tick)), x2: round1(x(tick)), y1: top, y2: top + plotH, stroke: theme.line, 'stroke-width': 1 }),
        text({ x: round1(x(tick)), y: top + plotH + 18, 'text-anchor': 'middle', fill: theme.dim }, tidy(tick)));
    }
    xs.forEach((value, i) => out.push(el('circle', { cx: round1(x(value)), cy: round1(y(spec.ys[i]!)), r: 3.5, fill: theme.accent, 'fill-opacity': 0.75 }, tip(`${tidy(value)}, ${tidy(spec.ys[i]!)}`))));
  } else {
    const labels = spec.labels!;
    const band = plotW / n;
    const centre = (i: number) => left + band * (i + 0.5);
    if (spec.boxes) {
      spec.boxes.forEach((b, i) => {
        const cx = centre(i), half = Math.min(40, band * 0.3);
        const figures = `${labels[i]}: median ${tidy(b.median)}, quartiles ${tidy(b.q1)} and ${tidy(b.q3)}, whiskers ${tidy(b.low)} to ${tidy(b.high)}, ${b.count} values`;
        out.push(
          el('line', { x1: round1(cx), x2: round1(cx), y1: round1(y(b.high)), y2: round1(y(b.q3)), stroke: theme.ink, 'stroke-width': 1 }),
          el('line', { x1: round1(cx), x2: round1(cx), y1: round1(y(b.q1)), y2: round1(y(b.low)), stroke: theme.ink, 'stroke-width': 1 }),
          el('line', { x1: round1(cx - half / 2), x2: round1(cx + half / 2), y1: round1(y(b.high)), y2: round1(y(b.high)), stroke: theme.ink, 'stroke-width': 1 }),
          el('line', { x1: round1(cx - half / 2), x2: round1(cx + half / 2), y1: round1(y(b.low)), y2: round1(y(b.low)), stroke: theme.ink, 'stroke-width': 1 }),
          el('rect', { x: round1(cx - half), y: round1(y(b.q3)), width: round1(half * 2), height: round1(Math.max(1, y(b.q1) - y(b.q3))), fill: theme.accent, 'fill-opacity': 0.35, stroke: theme.accent, 'stroke-width': 1.5 }, tip(figures)),
          el('line', { x1: round1(cx - half), x2: round1(cx + half), y1: round1(y(b.median)), y2: round1(y(b.median)), stroke: theme.accent, 'stroke-width': 2.5 }));
        for (const v of b.outliers) out.push(el('circle', { cx: round1(cx), cy: round1(y(v)), r: 3, fill: 'none', stroke: theme.accent, 'stroke-width': 1.5 }, tip(`${labels[i]}: ${tidy(v)} (outlier)`)));
      });
    } else if (bars) {
      // Histogram bins touch; ordinary bars have gaps between them.
      const share = spec.kind === 'histogram' ? 0.98 : 0.76;
      spec.ys.forEach((value, i) => {
        const a = y(Math.max(0, value)), b = y(Math.min(0, value));
        out.push(el('rect', { x: round1(centre(i) - (band * share) / 2), y: round1(a), width: round1(Math.max(1, band * share)), height: round1(Math.max(1, b - a)), fill: theme.accent }, tip(`${labels[i]}: ${tidy(value)}`)));
      });
    } else {
      out.push(el('polyline', { points: spec.ys.map((value, i) => `${centre(i).toFixed(1)},${y(value).toFixed(1)}`).join(' '), fill: 'none', stroke: theme.accent, 'stroke-width': 2, 'stroke-linejoin': 'round' }));
      if (n <= 80) spec.ys.forEach((value, i) => out.push(el('circle', { cx: round1(centre(i)), cy: round1(y(value)), r: 3, fill: theme.accent }, tip(`${labels[i]}: ${tidy(value)}`))));
    }
    const every = Math.ceil(n / 26);
    labels.forEach((label, i) => {
      if (i % every !== 0) return;
      const cx = round1(centre(i));
      out.push(text({ x: cx, y: top + plotH + 14, 'text-anchor': 'end', fill: theme.dim, transform: `rotate(-40 ${cx} ${top + plotH + 14})` }, shorten(label)));
    });
    if (y0 < 0 && y1 > 0) out.push(el('line', { x1: left, x2: left + plotW, y1: round1(y(0)), y2: round1(y(0)), stroke: theme.dim, 'stroke-width': 1 }));
  }
  out.push(
    el('line', { x1: left, x2: left, y1: top, y2: top + plotH, stroke: theme.dim, 'stroke-width': 1 }),
    el('line', { x1: left, x2: left + plotW, y1: top + plotH, y2: top + plotH, stroke: theme.dim, 'stroke-width': 1 }),
    text({ x: left + plotW / 2, y: H - 10, 'text-anchor': 'middle', fill: theme.ink, 'font-weight': 700 }, spec.xLabel),
    text({ x: 16, y: top + plotH / 2, 'text-anchor': 'middle', fill: theme.ink, 'font-weight': 700, transform: `rotate(-90 16 ${top + plotH / 2})` }, spec.yLabel));
  return out;
}

const MAX_LEGEND = 16;

function pie(spec: ChartSpec, theme: ChartTheme, top: number): string[] {
  const out: string[] = [];
  const total = spec.ys.reduce((a, b) => a + b, 0);
  const cx = 250, cy = top + (CHART_HEIGHT - top - 18) / 2;
  const r = Math.min(170, (CHART_HEIGHT - top - 30) / 2);
  const inner = spec.kind === 'donut' ? r * 0.56 : 0;
  const labels = spec.labels!;
  const point = (angle: number, radius: number) => `${(cx + radius * Math.sin(angle)).toFixed(2)} ${(cy - radius * Math.cos(angle)).toFixed(2)}`;
  let start = 0;
  spec.ys.forEach((value, i) => {
    const share = value / total;
    const label = `${labels[i]}: ${tidy(value)} (${tidy(+(share * 100).toFixed(1))}%)`;
    const colour = SLICE_COLOURS[i % SLICE_COLOURS.length]!;
    const end = start + share * 2 * Math.PI;
    if (share >= 0.999999) {
      // A single full slice: a circle (or a ring), since an arc cannot start and end at the same point.
      out.push(inner
        ? el('path', { d: `M ${cx - r} ${cy} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0 M ${cx - inner} ${cy} a ${inner} ${inner} 0 1 1 ${2 * inner} 0 a ${inner} ${inner} 0 1 1 ${-2 * inner} 0 Z`, fill: colour, 'fill-rule': 'evenodd' }, tip(label))
        : el('circle', { cx, cy, r, fill: colour }, tip(label)));
    } else if (share > 0) {
      const large = end - start > Math.PI ? 1 : 0;
      const d = inner
        ? `M ${point(start, r)} A ${r} ${r} 0 ${large} 1 ${point(end, r)} L ${point(end, inner)} A ${inner} ${inner} 0 ${large} 0 ${point(start, inner)} Z`
        : `M ${cx} ${cy} L ${point(start, r)} A ${r} ${r} 0 ${large} 1 ${point(end, r)} Z`;
      out.push(el('path', { d, fill: colour, stroke: theme.panel, 'stroke-width': 1.5 }, tip(label)));
    }
    start = end;
  });
  if (inner) out.push(text({ x: cx, y: cy + 5, 'text-anchor': 'middle', fill: theme.ink, 'font-weight': 700, 'font-size': 14 }, tidy(total)));
  // The legend: one line per slice with its share.
  const shown = Math.min(spec.ys.length, MAX_LEGEND);
  const lineHeight = Math.min(22, (CHART_HEIGHT - top - 30) / Math.max(1, shown + (spec.ys.length > shown ? 1 : 0)));
  const legendTop = cy - (lineHeight * (shown - 1)) / 2;
  for (let i = 0; i < shown; i++) {
    const ly = round1(legendTop + i * lineHeight);
    const share = (spec.ys[i]! / total) * 100;
    out.push(
      el('rect', { x: 470, y: round1(ly - 9), width: 12, height: 12, rx: 2, fill: SLICE_COLOURS[i % SLICE_COLOURS.length]! }),
      text({ x: 490, y: round1(ly + 1), fill: theme.ink }, `${shorten(labels[i]!, 22)}  ${tidy(+share.toFixed(1))}%`));
  }
  if (spec.ys.length > shown) out.push(text({ x: 490, y: round1(legendTop + shown * lineHeight + 1), fill: theme.dim }, `and ${spec.ys.length - shown} more`));
  return out;
}

// ---------------------------------------------------------------------------
// From a table to a chart

/** A cell as a number, written as people write amounts: 1,234.50, $2,000, 15% (as 15), or 1.234,50 when `decimalComma`. */
export const toNumber = (cell: string, decimalComma = false): number | undefined => readAmount(cell, decimalComma)?.value;

export type Combine = 'sum' | 'mean' | 'count' | 'min' | 'max' | 'none';

export interface Columns {
  header: string[];
  rows: string[][];
  /** Numbers are written with a decimal comma (1.234,50), as in a semicolon-separated export. */
  decimalComma?: boolean;
  /** The first line was data, not a header: rows[0] is line 1. */
  noHeader?: boolean;
}

export interface Built {
  spec: ChartSpec;
  /** Rows left out because a needed cell held no number. */
  skipped: number;
  /** Set when only part of the data could be drawn. */
  cut: string;
}

/** Equal-width bins from the smallest to the largest value; `count` 0 picks Sturges' rule (1 + log2 n, rounded up). */
export function histogramBins(values: number[], count: number): { labels: string[]; counts: number[] } {
  const lo = minOf(values), hi = maxOf(values);
  const n = count > 0 ? count : Math.max(1, Math.ceil(Math.log2(values.length)) + 1);
  if (lo === hi) return { labels: [tidy(lo)], counts: [values.length] };
  const width = (hi - lo) / n;
  const counts = Array<number>(n).fill(0);
  for (const value of values) counts[Math.min(n - 1, Math.floor((value - lo) / width))]!++;
  const edge = (i: number) => tidy(+(lo + i * width).toPrecision(4));
  return { labels: counts.map((_, i) => `${edge(i)}–${edge(i + 1)}`), counts };
}

/** Turn table columns into a chart: bars, lines, pies and donuts combine rows that share an X value. */
export function buildChart(table: Columns, kind: ChartKind, xi: number, yi: number, combine: Combine, bins = 0): Built {
  const { header, rows } = table;
  const toNumber = (cell: string) => readAmount(cell, !!table.decimalComma)?.value;
  const xName = header[xi] ?? '', yName = header[yi] ?? '';
  let skipped = 0;
  let cut = '';
  if (kind === 'scatter') {
    const xs: number[] = [], ys: number[] = [];
    for (const r of rows) {
      const x = toNumber(r[xi] ?? ''), y = toNumber(r[yi] ?? '');
      if (x === undefined || y === undefined) skipped++;
      else if (xs.length < 5000) { xs.push(x); ys.push(y); }
      else cut = 'Only the first 5000 points are drawn.';
    }
    return { spec: { kind, xLabel: xName, yLabel: yName, xs, ys }, skipped, cut };
  }
  if (kind === 'box') {
    // One box per X value, or a single box of the whole column when X is the values column itself.
    const groups = new Map<string, number[]>();
    for (const r of rows) {
      const v = toNumber(r[yi] ?? '');
      if (v === undefined) { skipped++; continue; }
      const key = xi === yi ? yName : r[xi] ?? '';
      const list = groups.get(key);
      if (list) list.push(v); else groups.set(key, [v]);
    }
    const kept = [...groups].slice(0, 40);
    if (groups.size > 40) cut = `Only the first 40 of ${groups.size} groups are drawn.`;
    const boxes = kept.map(([, list]) => boxStats(list));
    return { spec: { kind, xLabel: xi === yi ? '' : xName, yLabel: yName, labels: kept.map(([key]) => key || '(empty)'), ys: boxes.map((b) => b.median), boxes }, skipped, cut };
  }
  if (kind === 'histogram') {
    const values: number[] = [];
    for (const r of rows) {
      const v = toNumber(r[yi] ?? '');
      if (v === undefined) skipped++; else values.push(v);
    }
    if (values.length === 0) return { spec: { kind, xLabel: yName, yLabel: 'rows', labels: [], ys: [] }, skipped, cut };
    const { labels, counts } = histogramBins(values, bins);
    return { spec: { kind, xLabel: yName, yLabel: 'rows', labels, ys: counts }, skipped, cut };
  }
  const entries: [string, number[]][] = [];
  const groups = new Map<string, number[]>();
  for (const r of rows) {
    const value = combine === 'count' ? 1 : toNumber(r[yi] ?? '');
    if (value === undefined) { skipped++; continue; }
    const key = r[xi] ?? '';
    if (combine === 'none') { entries.push([key, [value]]); continue; }
    const list = groups.get(key);
    if (list) list.push(value); else { const fresh = [value]; groups.set(key, fresh); entries.push([key, fresh]); }
  }
  const limit = kind === 'bar' ? 60 : kind === 'line' ? 600 : 40;
  const kept = entries.slice(0, limit);
  if (entries.length > limit) cut = `Only the first ${limit} of ${entries.length} ${combine === 'none' ? 'rows' : 'groups'} are drawn.`;
  const fold = (list: number[]) => combine === 'count' ? list.length : combine === 'min' ? minOf(list) : combine === 'max' ? maxOf(list) : list.reduce((a, b) => a + b, 0) / (combine === 'mean' ? list.length : 1);
  const label = combine === 'count' ? 'rows' : combine === 'none' || entries.length === rows.length - skipped ? yName : `${combine} of ${yName}`;
  return { spec: { kind, xLabel: xName, yLabel: label, labels: kept.map(([key]) => key || '(empty)'), ys: kept.map(([, list]) => fold(list)) }, skipped, cut };
}

/**
 * Read typed data: a CSV table with or without a header, "label, value" lines, or bare numbers
 * (one per line, or several on a line separated by commas or spaces).
 */
export function readChartData(source: string, delimiter: string): Columns {
  const trimmed = source.replace(/^﻿/, '').trim();
  if (trimmed === '') throw new ToolError('"data" is empty; paste a CSV table or some numbers');
  // A run of bare numbers, however they are separated, is one column of values.
  const tokens = trimmed.split(/[\s,;]+/).filter(Boolean);
  const lines = trimmed.split(/\r?\n/).filter((line) => line.trim() !== '');
  const oneLineOrOneEach = lines.length === 1 || lines.every((line) => line.split(/[\s,;]+/).filter(Boolean).length === 1);
  if (tokens.every((token) => toNumber(token) !== undefined) && oneLineOrOneEach) {
    return { header: ['item', 'value'], rows: tokens.map((token, i) => [String(i + 1), token]) };
  }
  const sep = delimiter === 'auto' ? detectDelimiter(trimmed) : delimiter;
  const parsed = parseCsv(trimmed, sep).filter((r) => r.length > 1 || r[0] !== '');
  const width = parsed.reduce((max, r) => Math.max(max, r.length), 0);
  // The first row is a header unless it looks like data: a number where the second row has one too.
  const first = parsed[0] ?? [];
  const second = parsed[1];
  const decimalComma = decimalCommaIn(parsed.slice(1).flat(), sep);
  const looksLikeData = !!second && first.some((cell, i) => toNumber(cell, decimalComma) !== undefined && toNumber(second[i] ?? '', decimalComma) !== undefined);
  const header = Array.from({ length: width }, (_, i) => (looksLikeData ? '' : first[i]?.trim()) || `column ${i + 1}`);
  return { header, rows: looksLikeData ? parsed : parsed.slice(1), decimalComma, noHeader: looksLikeData };
}

/** Columns whose filled cells are all numbers. */
export function numericColumns(table: Columns): number[] {
  return table.header.map((_, c) => c).filter((c) => table.rows.length > 0
    && table.rows.every((r) => (r[c] ?? '').trim() === '' || toNumber(r[c] ?? '', table.decimalComma) !== undefined)
    && table.rows.some((r) => (r[c] ?? '').trim() !== ''));
}

function pickColumn(header: string[], name: string, param: string): number {
  let at = header.indexOf(name);
  if (at < 0) at = header.findIndex((h) => h.trim().toLowerCase() === name.trim().toLowerCase());
  if (at < 0 && /^\d+$/.test(name.trim())) at = Number(name) - 1;
  if (at < 0 || at >= header.length) throw new ToolError(`"${param}": there is no column "${name}" (columns: ${header.join(', ')})`);
  return at;
}

export const chartMaker: Engine = {
  id: 'chart-maker',
  outputsFiles: true,
  params: {
    data: { type: 'text', required: true, description: 'The numbers: a CSV table (a header row is detected), "label, value" lines, or bare numbers separated by commas, spaces or line breaks.' },
    kind: { type: 'enum', values: CHART_KINDS, default: 'bar', description: 'bar, line, pie or donut: one value per label. scatter: points from two numeric columns. histogram: how many values fall in each of a run of equal-width bins. box: the spread of the values (quartiles, whiskers and outliers) for each label, or for the whole column.' },
    x: { type: 'string', default: '', description: 'Column for the labels (or, for scatter, the across values), by name or 1-based position; empty picks the first text column, or for scatter the first numeric one.' },
    y: { type: 'string', default: '', description: 'Column for the values, by name or 1-based position; empty picks the first numeric column that is not the labels.' },
    combine: { type: 'enum', values: ['sum', 'mean', 'count', 'min', 'max', 'none'], default: 'sum', description: 'How rows that share a label become one value: added up, averaged, counted, smallest, largest; none draws every row as it is.' },
    bins: { type: 'number', default: 0, description: 'For a histogram: number of bins, 1-100; 0 chooses by Sturges\' rule.' },
    title: { type: 'string', default: '', description: 'A heading drawn above the chart.' },
    format: { type: 'enum', values: ['svg', 'png'], default: 'svg', description: 'svg: a scalable vector file. png: a picture at "scale" times 760 x 430 pixels.' },
    scale: { type: 'number', default: 2, description: 'For PNG: size multiplier, 1-4 (2 gives 1520 x 860 pixels).' },
    delimiter: { type: 'string', default: 'auto', description: 'Field separator of a CSV table, one character, or auto to detect comma, semicolon, tab or pipe.' },
    name: { type: 'string', default: 'chart', description: 'Name of the output file, without the extension.' },
  },
  async run(args, platform) {
    const kind = args.kind as ChartKind;
    const delimiter = args.delimiter === 'auto' ? 'auto' : args.delimiter === '\\t' || args.delimiter === 'tab' ? '\t' : String(args.delimiter);
    if (delimiter !== 'auto' && delimiter.length !== 1) throw new ToolError('"delimiter" must be one character, \\t, or auto');
    const table = readChartData(String(args.data), delimiter);
    if (table.rows.length === 0) throw new ToolError('There are no data rows under the header');
    const numeric = numericColumns(table);
    let xi: number, yi: number;
    if (kind === 'scatter') {
      xi = args.x ? pickColumn(table.header, args.x, 'x') : numeric[0] ?? 0;
      yi = args.y ? pickColumn(table.header, args.y, 'y') : numeric.find((c) => c !== xi) ?? -1;
    } else {
      yi = args.y ? pickColumn(table.header, args.y, 'y') : -1;
      xi = args.x ? pickColumn(table.header, args.x, 'x') : table.header.findIndex((_, c) => !numeric.includes(c) && c !== yi);
      if (xi < 0) xi = numeric.length > 1 && numeric[0] !== yi ? numeric[0]! : 0;
      if (yi < 0) yi = numeric.find((c) => c !== xi) ?? (kind === 'histogram' || kind === 'box' ? numeric[0] ?? -1 : -1);
      // A box plot of a lone column of numbers is one box, not one per row.
      if (kind === 'box' && !args.x && numeric.includes(xi)) xi = yi;
    }
    // The first cell that is not a number, in the column that comes closest to being numbers, says what to fix.
    const firstBad = (c: number) => {
      const r = table.rows.findIndex((row) => (row[c] ?? '').trim() !== '' && toNumber(row[c] ?? '', table.decimalComma) === undefined);
      return r < 0 ? '' : `"${table.rows[r]![c]}" (row ${r + (table.noHeader ? 1 : 2)}) is not read as a number`;
    };
    if (yi < 0 && !(args.combine === 'count' && kind !== 'scatter' && kind !== 'histogram')) {
      const counts = table.header.map((_, c) => table.rows.filter((row) => toNumber(row[c] ?? '', table.decimalComma) !== undefined).length);
      const near = counts.indexOf(maxOf(counts));
      const hint = counts[near]! > 0 ? `; in "${table.header[near]}", ${firstBad(near)}` : '';
      throw new ToolError(`No column of numbers to draw${hint}; name one in "y" (columns: ${table.header.join(', ')})`);
    }
    if (yi < 0) yi = xi;
    const bins = Number(args.bins);
    if (kind === 'histogram' && (!Number.isInteger(bins) || bins < 0 || bins > 100)) throw new ToolError('"bins" must be a whole number from 0 to 100');
    const { spec, skipped, cut } = buildChart(table, kind, xi, yi, args.combine as Combine, bins);
    if (spec.ys.length === 0) {
      const why = firstBad(yi) || (kind === 'scatter' ? firstBad(xi) : '');
      throw new ToolError(`Nothing to draw: "${table.header[yi]}"${kind === 'scatter' ? ` and "${table.header[xi]}" need` : ' needs'} numbers${why ? `, and ${why}` : ''}`);
    }
    if ((kind === 'pie' || kind === 'donut')) {
      if (spec.ys.some((v) => v < 0)) throw new ToolError(`A ${kind} chart cannot show negative values; ${spec.labels![spec.ys.findIndex((v) => v < 0)]} is ${tidy(spec.ys.find((v) => v < 0)!)}`);
      if (spec.ys.every((v) => v === 0)) throw new ToolError(`Every value is 0, so a ${kind} chart has nothing to show`);
    }
    if (args.title) spec.title = String(args.title);
    const scale = Number(args.scale);
    if (!(scale >= 1 && scale <= 4)) throw new ToolError('"scale" must be from 1 to 4');
    const base = String(args.name).replace(/^.*[\\/]/, '').replace(/\.(svg|png)$/i, '').replace(/[\u0000-\u001f<>:"|?*]/g, '_').trim() || 'chart';
    const svg = chartSvg(spec, LIGHT_THEME, args.format === 'png' ? scale : 1);
    const bytes = new TextEncoder().encode(svg);
    let file: FileData = { name: `${base}.svg`, type: 'image/svg+xml', bytes };
    if (args.format === 'png') {
      const graphics = need(platform, 'graphics');
      const surface = await graphics.decode(bytes);
      file = { name: `${base}.png`, type: 'image/png', bytes: await graphics.encode(surface, 'png') };
    }
    const values = spec.kind === 'scatter'
      ? spec.xs!.map((x, i) => `${tidy(x)}, ${tidy(spec.ys[i]!)}`)
      : spec.boxes
        ? spec.boxes.map((b, i) => `${spec.labels![i]}: min ${tidy(b.min)}, Q1 ${tidy(b.q1)}, median ${tidy(b.median)}, Q3 ${tidy(b.q3)}, max ${tidy(b.max)}${b.outliers.length ? `; outliers ${b.outliers.map(tidy).join(', ')}` : ''} (${b.count} values)`)
        : spec.ys.map((value, i) => `${spec.labels![i]}: ${tidy(value)}`);
    const what = kind === 'scatter' ? `${spec.yLabel} against ${spec.xLabel}` : kind === 'histogram' ? `${spec.xLabel} in ${plural(spec.ys.length, 'bin')}` : kind === 'box' ? `${spec.yLabel}${spec.xLabel ? ` by ${spec.xLabel}` : ''}` : `${spec.yLabel} by ${spec.xLabel}`;
    const notes = [skipped ? `${plural(skipped, 'row')} without a number left out${firstBad(yi) ? ` (${firstBad(yi)})` : ''}.` : '', cut].filter(Boolean);
    return {
      text: [`${kind === 'box' ? 'box plot' : `${kind} chart`} of ${what} (${file.name}):`, ...values.slice(0, 200).map((line) => `  ${line}`), ...(values.length > 200 ? [`  ... and ${values.length - 200} more`] : []), ...notes].join('\n'),
      data: { kind, file: file.name, x: spec.xLabel, y: spec.yLabel, points: spec.ys.length, skippedRows: skipped, values: spec.kind === 'scatter' ? spec.xs!.map((x, i) => [x, spec.ys[i]]) : spec.boxes ? spec.boxes.map((b, i) => ({ label: spec.labels![i], ...b })) : spec.ys.map((value, i) => ({ label: spec.labels![i], value })) },
      files: [file],
    };
  },
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
