import { LineCapStyle, rgb, type PDFPage } from 'pdf-lib';

// Table borders as CSS describes them: one border per side of a cell or table, with a width, a
// style and a colour; how two borders that meet on one line are resolved in the collapsing model;
// and how the strokes of borders that meet at a corner are trimmed or extended so that they join.

export type BorderStyle = 'solid' | 'dashed' | 'dotted' | 'double' | 'groove' | 'ridge' | 'inset' | 'outset' | 'hidden' | 'none';
export type Side = 'top' | 'right' | 'bottom' | 'left';
export const SIDES: readonly Side[] = ['top', 'right', 'bottom', 'left'];

/** One side's border. The width is in points; the colour has channels 0-1. */
export interface BorderSide { width: number; style: BorderStyle; color: readonly [number, number, number] }
export type Borders = Partial<Record<Side, BorderSide>>;

/** True for a border that draws something. */
export const visible = (border: BorderSide | undefined): border is BorderSide =>
  border !== undefined && border.width > 0 && border.style !== 'none' && border.style !== 'hidden';

const STYLE_RANK: Record<BorderStyle, number> = { double: 8, solid: 7, dashed: 6, dotted: 5, ridge: 4, outset: 3, groove: 2, inset: 1, hidden: 0, none: 0 };

/** Positive when `a` wins over `b`: the wider border, then double, solid, dashed, dotted, ridge, outset, groove, inset in that order. */
export function compareBorders(a: BorderSide, b: BorderSide): number {
  if (Math.abs(a.width - b.width) > 1e-6) return a.width - b.width;
  return STYLE_RANK[a.style] - STYLE_RANK[b.style];
}

/**
 * The border drawn where two borders fall on the same line of a collapsed table (CSS 2.1, 17.6.2.1):
 * "hidden" on either side suppresses the line, a missing or "none" border loses, then the wider
 * border and then the higher style wins; on a full tie the first (the cell to the left or above,
 * or the cell rather than the table) wins.
 */
export function resolveBorder(first: BorderSide | undefined, second: BorderSide | undefined): BorderSide | undefined {
  if (first?.style === 'hidden' || second?.style === 'hidden') return undefined;
  const a = visible(first) ? first : undefined;
  const b = visible(second) ? second : undefined;
  if (!a || !b) return a ?? b;
  return compareBorders(b, a) > 0 ? b : a;
}

/** The borders that leave a point where lines meet, by direction (`up` is towards the top of the page). */
export interface Joint { left?: BorderSide; right?: BorderSide; up?: BorderSide; down?: BorderSide }
export type Arm = keyof Joint;

/**
 * How far past the centre of a joint each stroke of one of its arms runs (negative: stops short of
 * it). `single` is for a one-stroke border; `double` is for the two strokes of a double border, the
 * one on the up or left side first.
 *
 * The rule: at a joint the stronger direction (by compareBorders; horizontal on a tie) is drawn
 * through, and the other stops at its near edge, so a thin inner line never crosses a thick or double
 * frame. Where the stronger line ends (a corner) it runs on to the far edge of the other line, so
 * the corner is filled; between two double lines the outer strokes meet at the outer corner and the
 * inner strokes at the inner corner.
 */
export function reach(joint: Joint, arm: Arm): { single: number; double: [number, number] } {
  const horizontal = arm === 'left' || arm === 'right';
  const self = joint[arm];
  const opposite = joint[arm === 'left' ? 'right' : arm === 'right' ? 'left' : arm === 'up' ? 'down' : 'up'];
  const across = horizontal ? [joint.up, joint.down] : [joint.left, joint.right];
  const has = [visible(across[0]), visible(across[1])];
  const acrossBest = strongest(across);
  const same = (n: number): Reach => ({ single: n, double: [n, n] });
  if (!visible(self)) return same(0);
  if (!acrossBest) {
    // A line that only continues: the two halves overlap a little so that no seam shows.
    return same(visible(opposite) ? OVERLAP : 0);
  }
  const ownBest = strongest([self, opposite])!;
  const w = acrossBest.width;
  const acrossDouble = acrossBest.style === 'double';
  const versus = compareBorders(ownBest, acrossBest);
  const dominant = versus > 0 || (versus === 0 && horizontal);
  if (dominant) {
    if (visible(opposite)) {
      // Drawn through: the stronger half covers the crossing, the weaker stops at the line across.
      const order = compareBorders(self, opposite);
      return same(order > 0 ? w / 2 : order < 0 ? -w / 2 : OVERLAP);
    }
    // Ends here (a corner, or the stem of a T): run on over the line across.
    const side = (i: number) => (has[i] && acrossDouble ? -w / 6 : w / 2);
    return { single: w / 2, double: [side(0), side(1)] };
  }
  if (has[0] && has[1]) return same(-w / 2);
  // A corner whose other line is stronger: stop at its near edge; between two double lines the outer
  // strokes meet at the outer corner and the inner ones at the inner corner.
  const side = (i: number) => (acrossDouble ? (has[i] ? -w / 6 : w / 2) : -w / 2);
  return { single: -w / 2, double: [side(0), side(1)] };
}

/** True for two borders that draw the same line. */
export const sameBorder = (a: BorderSide | undefined, b: BorderSide | undefined): boolean =>
  visible(a) && visible(b) && a.style === b.style && Math.abs(a.width - b.width) < 1e-6 && a.color.every((c, i) => Math.abs(c - b.color[i]!) < 1e-6);

/** True when a line runs on through the joint unchanged (the same border beyond it, nothing stronger across), so that both halves can be one stroke. */
export const runsThrough = (joint: Joint, arm: Arm): boolean =>
  sameBorder(joint[arm], joint[arm === 'left' ? 'right' : arm === 'right' ? 'left' : arm === 'up' ? 'down' : 'up']) && reach(joint, arm).single === OVERLAP;

/** How far the two halves of a line drawn through a joint overlap. */
const OVERLAP = 0.4;

function strongest(pair: readonly (BorderSide | undefined)[]): BorderSide | undefined {
  return pair.reduce<BorderSide | undefined>((best, b) => (visible(b) && (!best || compareBorders(b, best) > 0) ? b : best), undefined);
}

export type Reach = ReturnType<typeof reach>;
export const NO_REACH: Reach = { single: 0, double: [0, 0] };

/**
 * The darker of the two tones of a 3-D border, as browsers make it: each channel scaled down so that
 * the brightest loses a third of full brightness; black becomes dark grey and white light grey, so
 * that the two tones still differ.
 */
export function darkTone(color: readonly [number, number, number]): [number, number, number] {
  const [r, g, b] = color;
  if (r === 0 && g === 0 && b === 0) return [0x54 / 255, 0x54 / 255, 0x54 / 255];
  if (r === 1 && g === 1 && b === 1) return [0xab / 255, 0xab / 255, 0xab / 255];
  const v = Math.max(r, g, b);
  const k = Math.max(0, (v - 0.33) / v);
  return [r * k, g * k, b * k];
}

/**
 * The two tones of a 3-D border on one side: the outer half first, then the inner half. Inset and
 * outset are one tone across the whole width. Top and left sides of an inset or groove border are
 * the darker tone (light falls from the top left); outset and ridge are the reverse.
 */
export function threeDTones(border: BorderSide, side: Side): [[number, number, number], [number, number, number]] | undefined {
  const light: [number, number, number] = [border.color[0], border.color[1], border.color[2]];
  const dark = darkTone(border.color);
  const topLeft = side === 'top' || side === 'left';
  switch (border.style) {
    case 'inset': return topLeft ? [dark, dark] : [light, light];
    case 'outset': return topLeft ? [light, light] : [dark, dark];
    case 'groove': return topLeft ? [dark, light] : [light, dark];
    case 'ridge': return topLeft ? [light, dark] : [dark, light];
    default: return undefined;
  }
}

/**
 * Draw one border along a straight edge. A horizontal edge runs from x = `from` to x = `to` at
 * y = `at`; a vertical one from y = `from` (bottom) to y = `to` (top) at x = `at`. `start` and `end`
 * are the reaches at the two ends (left or bottom first). `side` is the side of the box the border
 * belongs to, which sets the tones of a 3-D style; without it a horizontal edge counts as a top and
 * a vertical one as a left.
 */
export function strokeEdge(page: PDFPage, border: BorderSide, horizontal: boolean, at: number, from: number, to: number, start: Reach, end: Reach, side?: Side): void {
  if (!visible(border)) return;
  const color = rgb(border.color[0], border.color[1], border.color[2]);
  const line = (offset: number, a: number, b: number, thickness: number, extra: Record<string, unknown> = {}) => {
    if (b - a < 1e-3) return;
    const c = at + offset;
    page.drawLine({ start: horizontal ? { x: a, y: c } : { x: c, y: a }, end: horizontal ? { x: b, y: c } : { x: c, y: b }, thickness, color, ...extra });
  };
  const w = border.width;
  const tones = threeDTones(border, side ?? (horizontal ? 'top' : 'left'));
  if (tones) {
    // Two strokes of half the width each, the outer half first: away from the box on its side.
    const s = side ?? (horizontal ? 'top' : 'left');
    const outward = s === 'top' || s === 'right' ? 1 : -1;
    const a = from - start.single;
    const b = to + end.single;
    const [outer, inner] = tones.map((tone) => rgb(tone[0], tone[1], tone[2]));
    line((outward * w) / 4, a, b, w / 2, { color: outer });
    line((-outward * w) / 4, a, b, w / 2, { color: inner });
    return;
  }
  if (border.style === 'double') {
    // Two strokes of a third of the width each, a third apart: up/left first.
    const sign = horizontal ? 1 : -1;
    line((sign * w) / 3, from - start.double[0], to + end.double[0], w / 3);
    line((-sign * w) / 3, from - start.double[1], to + end.double[1], w / 3);
    return;
  }
  const a = from - start.single;
  const b = to + end.single;
  if (border.style === 'dashed') line(0, a, b, w, { dashArray: [Math.max(3 * w, 2.25), Math.max(2 * w, 1.5)] });
  else if (border.style === 'dotted') {
    // Round dots of the line's width, centre to centre twice the width; the caps add half a dot at each end.
    line(0, a + w / 2, b - w / 2, w, { dashArray: [0, Math.max(2 * w, 1.2)], lineCap: LineCapStyle.Round });
  } else line(0, a, b, w);
}
