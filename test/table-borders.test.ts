// Table borders (the CSS border model) and nested tables in the document layout, checked by reading
// the drawing operators back out of the page content streams and the text positions with pdf.js.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream, type PDFStream } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { compareBorders, reach, resolveBorder, type BorderSide } from '../src/engines/office/borders.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { runTool, type FileData } from '../src/registry.ts';
import { getTool } from '../src/tools.ts';
import { fixtures } from '../src/examples/fixtures.ts';
import '../src/examples/index.ts';

const platform = await nodePlatform();

interface Stroke { x1: number; y1: number; x2: number; y2: number; width: number; color: number[]; dash: number[]; cap: number }
interface Fill { x: number; y: number; width: number; height: number; color: number[] }

/** The straight strokes and filled rectangles drawn on each page, from the content streams pdf-lib writes (one operator per line). */
async function drawing(pdf: Uint8Array): Promise<{ strokes: Stroke[]; fills: Fill[] }[]> {
  const doc = await PDFDocument.load(pdf);
  return doc.getPages().map((page) => {
    const contents = page.node.Contents();
    const streams = (contents instanceof PDFArray ? contents.asArray().map((ref) => doc.context.lookup(ref)) : [contents]) as PDFStream[];
    const source = streams.map((stream) => new TextDecoder().decode(stream instanceof PDFRawStream ? decodePDFRawStream(stream).decode() : stream.getContents())).join('\n');
    const strokes: Stroke[] = [];
    const fills: Fill[] = [];
    let state = { color: [0, 0, 0], fill: [0, 0, 0], width: 1, dash: [] as number[], cap: 0, tx: 0, ty: 0 };
    const stack: (typeof state)[] = [];
    let path: [number, number][] = [];
    for (const line of source.split('\n')) {
      const parts = line.trim().split(/\s+/);
      const op = parts[parts.length - 1];
      const n = parts.slice(0, -1).map(Number);
      if (op === 'q') stack.push({ ...state, dash: [...state.dash] });
      else if (op === 'Q') state = stack.pop()!;
      else if (op === 'RG') state.color = n;
      else if (op === 'rg') state.fill = n;
      else if (op === 'w') state.width = n[0]!;
      else if (op === 'J') state.cap = n[0]!;
      else if (op === 'd') state.dash = (/\[([^\]]*)\]/.exec(line)?.[1] ?? '').trim().split(/\s+/).filter(Boolean).map(Number);
      else if (op === 'cm') { state.tx += n[4]!; state.ty += n[5]!; }
      else if (op === 'm') path = [[n[0]! + state.tx, n[1]! + state.ty]];
      else if (op === 'l') path.push([n[0]! + state.tx, n[1]! + state.ty]);
      else if (op === 'S' && path.length >= 2) {
        const [a, b] = [path[0]!, path[path.length - 1]!];
        strokes.push({ x1: a[0], y1: a[1], x2: b[0], y2: b[1], width: state.width, color: state.color, dash: state.dash, cap: state.cap });
        path = [];
      } else if (op === 'f' && path.length >= 3) {
        const xs = path.map((p) => p[0]);
        const ys = path.map((p) => p[1]);
        fills.push({ x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys), color: state.fill });
        path = [];
      }
    }
    return { strokes, fills };
  });
}

/** Each text item with the position of its baseline start, per page. */
async function texts(pdf: Uint8Array): Promise<{ str: string; x: number; y: number }[][]> {
  const doc = await getDocument({ data: pdf.slice(), verbosity: 0 }).promise;
  try {
    const out: { str: string; x: number; y: number }[][] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const content = await (await doc.getPage(n)).getTextContent();
      out.push(content.items.filter((item) => 'str' in item && item.str.trim() !== '').map((item) => {
        const it = item as { str: string; transform: number[] };
        return { str: it.str, x: it.transform[4]!, y: it.transform[5]! };
      }));
    }
    return out;
  } finally {
    await doc.loadingTask.destroy();
  }
}

async function html(input: string, extra: Record<string, unknown> = {}) {
  const result = await runTool(getTool('html-to-pdf')!, { input, ...extra }, platform);
  const pdf = result.files![0]!.bytes;
  return { result, pdf, pages: await drawing(pdf), text: await texts(pdf) };
}

const near = (a: number, b: number, tolerance = 0.02) => Math.abs(a - b) <= tolerance;
const sameColor = (a: number[], b: number[]) => a.length === 3 && a.every((c, i) => near(c, b[i]!, 0.005));
const horizontal = (s: Stroke) => near(s.y1, s.y2, 1e-6);
const vertical = (s: Stroke) => near(s.x1, s.x2, 1e-6);
const find = (list: { str: string; x: number; y: number }[], str: string) => {
  const found = list.find((item) => item.str.includes(str));
  assert.ok(found, `text "${str}" is on the page`);
  return found;
};

// ---------------------------------------------------------------------------
// The rules, on their own

const solid = (width: number, color: [number, number, number] = [0, 0, 0]): BorderSide => ({ width, style: 'solid', color });

test('borders: conflicts resolve the CSS way (hidden, then width, then double > solid > dashed > dotted, then the first)', () => {
  const red = solid(1, [1, 0, 0]);
  const blue = solid(1, [0, 0, 1]);
  assert.equal(resolveBorder(red, blue), red, 'a full tie keeps the first (the cell to the left or above)');
  assert.equal(resolveBorder(solid(1), solid(2))!.width, 2, 'the wider wins');
  assert.equal(resolveBorder({ width: 1, style: 'dotted', color: [0, 0, 0] }, { width: 1, style: 'double', color: [0, 0, 0] })!.style, 'double');
  assert.equal(resolveBorder({ width: 1, style: 'dashed', color: [0, 0, 0] }, red), red, 'solid beats dashed at the same width');
  assert.equal(resolveBorder(solid(5), { width: 1, style: 'hidden', color: [0, 0, 0] }), undefined, 'hidden suppresses the line');
  assert.equal(resolveBorder({ width: 4, style: 'none', color: [0, 0, 0] }, red), red, 'none loses to anything');
  assert.equal(resolveBorder(undefined, undefined), undefined);
  assert.ok(compareBorders(solid(2), { width: 2, style: 'double', color: [0, 0, 0] }) < 0);
});

test('borders: strokes meeting at a joint are trimmed or extended so that corners close', () => {
  const thin = solid(1);
  const thick = solid(4);
  const double: BorderSide = { width: 3, style: 'double', color: [0, 0, 0] };
  // An L corner of two equal lines: the horizontal one runs over the corner, the vertical one stops at its edge.
  assert.deepEqual(reach({ right: thin, down: thin }, 'right').single, 0.5);
  assert.deepEqual(reach({ right: thin, down: thin }, 'down').single, -0.5);
  // A thin line meeting a thick one that runs through stops at the near edge of the thick one.
  assert.equal(reach({ left: thick, right: thick, down: thin }, 'down').single, -2);
  assert.equal(reach({ left: thick, right: thick, down: thin }, 'left').single, 0.4, 'the halves of a through line overlap a little');
  // A line through a joint whose halves differ: the stronger covers the crossing, the weaker stops at the line across.
  assert.equal(reach({ left: thin, right: thick, up: thick, down: thick }, 'right').single, 2);
  assert.equal(reach({ left: thin, right: thick, up: thick, down: thick }, 'left').single, -2);
  // Two double lines at a corner: outer strokes reach the outer corner, inner strokes the inner one.
  assert.deepEqual(reach({ right: double, down: double }, 'right').double, [1.5, -0.5]);
  assert.deepEqual(reach({ right: double, down: double }, 'down').double, [1.5, -0.5]);
  // Nothing across: no change.
  assert.equal(reach({ right: thin }, 'right').single, 0);
});

// ---------------------------------------------------------------------------
// The collapsing model

const MIXED = `<table style="border-collapse:collapse;border:4px double #000">
<tr><th style="border:1px dashed #888">Item</th><th style="border:1px dashed #888">Qty</th></tr>
<tr><td style="border:1px dashed #888;border-bottom:3px solid #c00000">Pears</td><td style="border:1px dashed #888;border-bottom:3px solid #c00000">5</td></tr>
<tr><td style="border:1px dashed #888">Total</td><td style="border:1px dashed #888">5</td></tr>
</table>`;

test('collapsed borders: a double frame, dashed inner lines and a coloured line, each drawn as declared and joined at the corners', async () => {
  const { pages, text } = await html(MIXED);
  const { strokes } = pages[0]!;
  // The frame: 4px = 3pt double, two strokes of 1pt, 2pt apart (centre to centre).
  const black = strokes.filter((s) => sameColor(s.color, [0, 0, 0]) && near(s.width, 1));
  const tops = black.filter(horizontal).sort((a, b) => b.y1 - a.y1);
  const top = tops[0]!.y1;
  const outerTop = tops.filter((s) => near(s.y1, top));
  const innerTop = tops.filter((s) => near(s.y1, top - 2));
  assert.equal(outerTop.length, 1, 'the outer stroke of the top frame is one line across the table');
  assert.equal(innerTop.length, 1, 'and so is the inner one');
  const lefts = black.filter(vertical).sort((a, b) => a.x1 - b.x1);
  const leftX = lefts[0]!.x1;
  const left = leftX + 1; // The centre of the frame line is the table's left edge.
  // Mitred corners: the outer strokes meet at the outer corner, the inner ones at the inner corner.
  assert.ok(near(Math.min(outerTop[0]!.x1, outerTop[0]!.x2), left - 1.5), `outer top stroke starts at the outer edge: ${outerTop[0]!.x1} vs ${left - 1.5}`);
  assert.ok(near(Math.min(innerTop[0]!.x1, innerTop[0]!.x2), left + 0.5), 'inner top stroke starts at the inner edge of the left frame');
  const outerLeft = lefts.filter((s) => near(s.x1, leftX));
  assert.ok(outerLeft.some((s) => near(Math.max(s.y1, s.y2), top + 0.5)), 'the outer left stroke runs up to the outer edge of the top frame');
  // Dashed inner lines: 1px = 0.75pt, grey #888, dash 2.25 on 1.5 off.
  const dashed = strokes.filter((s) => s.dash.length === 2);
  assert.ok(dashed.length >= 4);
  for (const s of dashed) {
    assert.ok(near(s.width, 0.75) && sameColor(s.color, [0x88 / 255, 0x88 / 255, 0x88 / 255]), 'dashed lines are 0.75pt grey');
    assert.deepEqual(s.dash.map((n) => Math.round(n * 100) / 100), [2.25, 1.5]);
  }
  // A dashed line meeting the double frame stops at its inner edge, not in the gap between the strokes.
  const middle = dashed.filter(vertical).sort((a, b) => b.y1 + b.y2 - a.y1 - a.y2)[0]!;
  assert.ok(near(Math.max(middle.y1, middle.y2), top - 2.5), `the inner vertical line stops at the frame's inner edge: ${Math.max(middle.y1, middle.y2)} vs ${top - 2.5}`);
  // The red line (3px wins over the dashed 1px below it) is one stroke from frame to frame.
  const red = strokes.filter((s) => sameColor(s.color, [0xc0 / 255, 0, 0]));
  assert.equal(red.length, 1);
  assert.ok(near(red[0]!.width, 2.25) && horizontal(red[0]!) && red[0]!.dash.length === 0);
  const right = Math.max(...black.filter(vertical).map((s) => s.x1)) - 1;
  assert.ok(near(Math.min(red[0]!.x1, red[0]!.x2), left + 1.5) && near(Math.max(red[0]!.x1, red[0]!.x2), right - 1.5), 'the red line runs from the frame to the frame');
  // The red line lies between the Pears row and the Total row.
  const pears = find(text[0]!, 'Pears');
  const total = find(text[0]!, 'Total');
  assert.ok(red[0]!.y1 < pears.y && red[0]!.y1 > total.y);
  // Text keeps clear of the frame: padding plus half the frame.
  assert.ok(pears.x >= left + 1.5 + 3.5 - 0.01, `text starts inside the frame and padding: ${pears.x}`);
});

test('collapsed borders: per-side widths, styles and colours from shorthands and longhands; hidden and none', async () => {
  const { pages } = await html(`<table style="border-collapse:collapse"><tr>
<td style="border-width:1px 4px;border-style:solid dotted;border-color:red green">a</td>
<td style="border-left:hidden;border-right:thick solid rgb(0, 0, 255);border-top:2pt dashed;border-bottom-style:double;border-bottom-width:6px;border-bottom-color:#00f">b</td>
</tr></table>`);
  const { strokes } = pages[0]!;
  const green = strokes.filter((s) => sameColor(s.color, [0, 128 / 255, 0]));
  assert.equal(green.length, 1, 'only the left side of cell a is green: its right side is hidden by cell b');
  assert.ok(near(green[0]!.width, 3) && vertical(green[0]!) && green[0]!.cap === 1, 'a 4px dotted line, with round caps');
  assert.equal(strokes.filter((s) => sameColor(s.color, [1, 0, 0]) && horizontal(s)).length, 2, 'red at the top and bottom of cell a');
  const blue = strokes.filter((s) => sameColor(s.color, [0, 0, 1]));
  assert.ok(blue.some((s) => vertical(s) && near(s.width, 3.75)), 'thick = 5px = 3.75pt');
  assert.equal(blue.filter((s) => horizontal(s) && near(s.width, 1.5)).length, 2, 'a 6px double line is two 1.5pt strokes');
  // border-top with no colour takes the text colour (black); 2pt dashed beats a's 1px red top.
  assert.ok(strokes.some((s) => horizontal(s) && near(s.width, 2) && s.dash.length === 2 && sameColor(s.color, [0, 0, 0])));
});

test('borders: unsafe or unknown values are ignored and widths are clamped', async () => {
  const { pages } = await html(`<table style="border-collapse:collapse"><tr>
<td style="border:1px solid url(javascript:alert(1))">a</td><td style="border:1em solid red">b</td><td style="border:500px solid #00ff00">c</td>
<td style="border:2px solid expression(alert(1))">d</td></tr></table>`);
  const { strokes } = pages[0]!;
  assert.ok(strokes.every((s) => sameColor(s.color, [0, 1, 0])), 'only the green border is drawn');
  assert.ok(strokes.length > 0 && strokes.every((s) => near(s.width, 9)), 'clamped to 9pt');
});

// ---------------------------------------------------------------------------
// The separated model and the border attribute

test('separated borders: border and cellspacing attributes give a frame and a box per cell, spaced apart', async () => {
  const { pages } = await html('<table border=2 cellspacing=4><tr><td>a</td><td>b</td></tr></table>');
  const { strokes } = pages[0]!;
  const grey = [0.5, 0.5, 0.5];
  assert.ok(strokes.every((s) => sameColor(s.color, grey) && s.dash.length === 0));
  const frame = strokes.filter((s) => near(s.width, 1.5));
  const cells = strokes.filter((s) => near(s.width, 0.75));
  assert.equal(frame.length, 4, 'the 2px frame has four sides');
  assert.equal(cells.length, 8, 'each cell has its own four sides');
  const frameLeft = Math.min(...frame.filter(vertical).map((s) => s.x1));
  const lines = [...new Set(cells.filter(vertical).map((s) => Math.round(s.x1 * 1000) / 1000))].sort((a, b) => a - b);
  assert.equal(lines.length, 4);
  // Frame line centre + half the frame + 3pt spacing + half the cell line.
  assert.ok(near(lines[0]! - frameLeft, 0.75 + 3 + 0.375), `first cell box: ${lines[0]! - frameLeft}`);
  assert.ok(near(lines[2]! - lines[1]!, 0.375 + 3 + 0.375), 'cells are 3pt (4px) apart');
});

test('border="0" and a table without borders: no lines at all, while a table that says nothing keeps the usual grid', async () => {
  assert.equal((await html('<table border=0><tr><td>a</td><td>b</td></tr></table>')).pages[0]!.strokes.length, 0);
  const plain = (await html('<table><tr><td>a</td><td>b</td></tr></table>')).pages[0]!.strokes;
  assert.equal(plain.length, 6, 'left of each cell, right of the last, over each cell and under the table');
  assert.ok(plain.every((s) => near(s.width, 0.5) && sameColor(s.color, [0.45, 0.45, 0.45])));
});

// ---------------------------------------------------------------------------
// Nested tables

const NESTED = `<table border=1 style="border-collapse:collapse">
<tr><th colspan=3>Header</th></tr>
<tr><td rowspan=2 style="background:#fff3c0">Left</td>
<td>Level two:
  <table style="border-collapse:collapse;border:2px solid #336">
  <tr><td style="border:1px solid #336">A</td><td style="border:1px solid #336">B is longer and wraps in a narrow column of the nested table</td></tr>
  <tr><td colspan=2 style="border:1px solid #336">Level three:
     <table style="border-collapse:collapse;border:1px dashed #a00"><tr><td style="border:1px dashed #a00">x</td><td rowspan=2 style="border:1px dashed #a00;background:#ffdddd">deep</td></tr><tr><td style="border:1px dashed #a00">z</td></tr></table>
     after</td></tr>
  </table>
</td><td>plain</td></tr>
<tr><td colspan=2>Bottom</td></tr>
</table>`;

test('nested tables: three levels laid out inside their cells, with colspan, rowspan, shading and borders', async () => {
  const { pages, text, result } = await html(NESTED);
  assert.equal(pages.length, 1);
  assert.equal((result.data as { tables: number }).tables, 3);
  const t = text[0]!;
  const { strokes, fills } = pages[0]!;
  const outerGrey = strokes.filter((s) => sameColor(s.color, [0.5, 0.5, 0.5]));
  const navy = strokes.filter((s) => sameColor(s.color, [0x33 / 255, 0x33 / 255, 0x66 / 255]));
  const red = strokes.filter((s) => sameColor(s.color, [0xaa / 255, 0, 0]));
  assert.ok(outerGrey.length && navy.length && red.length, 'all three tables draw their own borders');
  const box = (list: Stroke[]) => ({
    left: Math.min(...list.map((s) => Math.min(s.x1, s.x2))), right: Math.max(...list.map((s) => Math.max(s.x1, s.x2))),
    bottom: Math.min(...list.map((s) => Math.min(s.y1, s.y2))), top: Math.max(...list.map((s) => Math.max(s.y1, s.y2))),
  });
  const level2 = box(navy);
  const level3 = box(red);
  // Level three sits inside level two, which sits inside the outer table's middle column.
  assert.ok(level3.left > level2.left && level3.right < level2.right && level3.top < level2.top && level3.bottom > level2.bottom);
  const leftCell = find(t, 'Left');
  const plain = find(t, 'plain');
  assert.ok(level2.left > leftCell.x && level2.right < plain.x, 'level two lies between the outer columns');
  // Text of each level is inside its table.
  for (const word of ['A', 'Level three:', 'after']) {
    const item = find(t, word);
    assert.ok(item.x > level2.left && item.x < level2.right && item.y > level2.bottom && item.y < level2.top, `${word} is inside level two`);
  }
  for (const word of ['x', 'z', 'deep']) {
    const item = t.find((i) => i.str === word)!;
    assert.ok(item.x > level3.left && item.x < level3.right && item.y > level3.bottom && item.y < level3.top, `${word} is inside level three`);
  }
  // The row holding the nested tables grew to fit them: "Bottom" is below level two.
  assert.ok(find(t, 'Bottom').y < level2.bottom);
  // "after" follows the level-three table in its cell.
  assert.ok(find(t, 'after').y < level3.bottom);
  // The cell spanning two rows of level three has no line across it between those rows.
  const deep = t.find((i) => i.str === 'deep')!;
  const z = t.find((i) => i.str === 'z')!;
  assert.ok(!red.some((s) => horizontal(s) && s.y1 < deep.y && s.y1 > z.y - 3 && Math.min(s.x1, s.x2) < deep.x + 5 && Math.max(s.x1, s.x2) > deep.x + 5), 'no line inside the rowspan cell');
  // Shading of the spanning cells, inner and outer.
  assert.ok(fills.some((f) => sameColor(f.color, [1, 0xdd / 255, 0xdd / 255]) && f.x < deep.x && f.x + f.width > deep.x));
  assert.equal(fills.filter((f) => sameColor(f.color, [1, 0xf3 / 255, 0xc0 / 255])).length, 2, 'the outer rowspan cell is shaded in both its rows');
});

test('nested tables: a table without borders inside a table without borders gets the usual grid', async () => {
  const { pages, text } = await html('<table><tr><td>out<table><tr><td>in1</td><td>in2</td></tr></table></td><td>z</td></tr></table>');
  const t = text[0]!;
  assert.ok(find(t, 'in1').y < find(t, 'out').y, 'the nested table is below the text before it, not flattened into one line');
  assert.ok(near(find(t, 'in1').y, find(t, 'in2').y), 'its cells sit side by side');
  assert.ok(pages[0]!.strokes.every((s) => near(s.width, 0.5) && sameColor(s.color, [0.45, 0.45, 0.45])));
  // The inner grid: a line between in1 and in2.
  const in2 = find(t, 'in2');
  assert.ok(pages[0]!.strokes.some((s) => vertical(s) && s.x1 < in2.x && s.x1 > find(t, 'in1').x && Math.min(s.y1, s.y2) < in2.y));
});

test('nested tables: a long nested table splits between its rows across pages, and a nested row taller than a page splits between lines', async () => {
  const para = 'Words that fill a long paragraph inside a nested cell. '.repeat(160);
  const rows = Array.from({ length: 40 }, (_, i) => `<tr><td style="border:1px solid #369">R${i + 1}</td><td style="border:1px solid #369">${i === 9 ? para : `row ${i + 1}`}</td></tr>`).join('');
  const { pages, text } = await html(`<table border=0 width="100%"><tr><td style="background:#f4f4f4"><p>Hello</p><table style="border-collapse:collapse;border:2px solid #369">${rows}</table><p>Regards</p></td></tr></table>`);
  assert.ok(pages.length >= 3, `runs over pages: ${pages.length}`);
  const all = text.flat().map((i) => i.str).join(' ');
  for (let i = 1; i <= 40; i++) assert.ok(all.includes(`R${i} `) || all.endsWith(`R${i}`) || text.flat().some((item) => item.str === `R${i}`), `row ${i} is shown`);
  assert.ok(text[text.length - 1]!.some((i) => i.str.includes('Regards')));
  // Every page keeps its drawing inside the page box (A4, 54pt margins) apart from half a border width.
  for (const page of pages) {
    for (const s of page.strokes) assert.ok(Math.min(s.y1, s.y2) >= 54 - 2 && Math.max(s.y1, s.y2) <= 842 - 54 + 2, `stroke within the margins: ${s.y1}`);
    for (const f of page.fills) assert.ok(f.y >= 54 - 0.01 && f.y + f.height <= 842 - 54 + 0.01, 'shading within the margins');
  }
  // The long paragraph is split between pages: its words appear on two pages at least.
  assert.ok(text.filter((page) => page.some((i) => i.str.includes('Words that fill'))).length >= 2);
  // Rows are kept whole: R11 and "row 11" are on the same page.
  const r11 = text.findIndex((page) => page.some((i) => i.str === 'R11'));
  assert.ok(text[r11]!.some((i) => i.str.includes('row 11')));
});

test('collapsed table over several pages: rows kept whole and the header repeated', async () => {
  const rows = Array.from({ length: 90 }, (_, i) => `<tr><td style="border:1px solid #000">${i + 1}</td><td style="border:1px solid #000">value ${i + 1}</td></tr>`).join('');
  const { text, pages } = await html(`<table style="border-collapse:collapse;border:3px double #000"><thead><tr><th style="border:1px solid #000">No</th><th style="border:1px solid #000">Value</th></tr></thead>${rows}</table>`);
  assert.ok(pages.length >= 2);
  for (const page of text) assert.ok(page.some((i) => i.str === 'No') && page.some((i) => i.str === 'Value'), 'the header is on every page');
  for (const [n, page] of text.entries()) {
    for (const item of page) {
      const m = /^value (\d+)$/.exec(item.str);
      if (m) assert.ok(page.some((i) => i.str === m[1]), `row ${m[1]} is whole on page ${n + 1}`);
    }
  }
  // Each page closes its part of the table with a line under its last row.
  for (const page of pages) {
    const lowestText = Math.min(...page.strokes.filter(vertical).map((s) => Math.min(s.y1, s.y2)));
    assert.ok(page.strokes.some((s) => horizontal(s) && near(s.y1, lowestText, 1.6)), 'a line closes the page');
  }
});

// ---------------------------------------------------------------------------
// RTF from Word, through an Outlook message

test('eml-to-pdf: an Outlook message whose RTF body has a nested table keeps the table and its borders', async () => {
  const file = await fixtures['msg-rtf-nested']!(platform) as FileData;
  const result = await runTool(getTool('eml-to-pdf')!, { input: file }, platform);
  const pdf = result.files![0]!.bytes;
  const [page] = await drawing(pdf);
  const [t] = await texts(pdf);
  const blue = page!.strokes.filter((s) => sameColor(s.color, [68 / 255, 114 / 255, 196 / 255]));
  assert.ok(blue.some((s) => s.cap === 1 && s.dash.length === 2), 'dotted lines between the nested body rows');
  // Solid lines across the nested table: its top, the two strokes of the 1.5pt double line under the header (1pt apart), its bottom.
  const across = blue.filter((s) => horizontal(s) && s.dash.length === 0).map((s) => s.y1).sort((x, y) => y - x);
  assert.equal(across.length, 4, 'each line is one stroke across the table');
  assert.ok(near(across[1]! - across[2]!, 1), 'the double line is two strokes a third of its width apart');
  assert.equal(blue.filter((s) => horizontal(s) && s.dash.length === 2).length, 3, 'the dotted line stops at each solid vertical line');
  // The nested table is inside the outer table's second column, under "Platform"'s row start.
  const platformCell = find(t!, 'Platform');
  const item = find(t!, 'Login page');
  assert.ok(item.x > platformCell.x + 50 && item.y < platformCell.y, 'the nested table is in the second column');
  assert.ok(near(t!.find((i) => i.str === 'Ada')!.y, item.y, 0.5) && near(find(t!, '14 March').y, item.y, 0.5), 'its cells are side by side');
  assert.ok(find(t!, 'Two items left').y < find(t!, 'Search').y);
  assert.ok(find(t!, 'Design').y < find(t!, 'Two items left').y);
});
