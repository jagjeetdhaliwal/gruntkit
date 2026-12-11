// Table layout in the document converters: cell padding, stated widths, backgrounds, rowspan content
// and vertical alignment, nested headers across pages, lines at page breaks, 3-D borders and automatic
// column widths. Checked by reading the drawing operators and the text positions back out of the PDF.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream, type PDFStream } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { strToU8, zipSync } from 'fflate';
import { compareBorders, darkTone, threeDTones, type BorderSide } from '../src/engines/office/borders.ts';
import { parseSize } from '../src/engines/office/html.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { runTool } from '../src/registry.ts';
import { getTool } from '../src/tools.ts';

const platform = await nodePlatform();

interface Stroke { x1: number; y1: number; x2: number; y2: number; width: number; color: number[]; index: number }
interface Fill { x: number; y: number; width: number; height: number; color: number[]; index: number }
interface Text { str: string; x: number; y: number }

/** Straight strokes and filled rectangles per page, in drawing order (`index`), from the content streams pdf-lib writes. */
async function drawing(pdf: Uint8Array): Promise<{ strokes: Stroke[]; fills: Fill[] }[]> {
  const doc = await PDFDocument.load(pdf);
  return doc.getPages().map((page) => {
    const contents = page.node.Contents();
    const streams = (contents instanceof PDFArray ? contents.asArray().map((ref) => doc.context.lookup(ref)) : [contents]) as PDFStream[];
    const source = streams.map((stream) => new TextDecoder().decode(stream instanceof PDFRawStream ? decodePDFRawStream(stream).decode() : stream.getContents())).join('\n');
    const strokes: Stroke[] = [];
    const fills: Fill[] = [];
    let state = { color: [0, 0, 0], fill: [0, 0, 0], width: 1, tx: 0, ty: 0 };
    const stack: (typeof state)[] = [];
    let path: [number, number][] = [];
    let index = 0;
    for (const line of source.split('\n')) {
      const parts = line.trim().split(/\s+/);
      const op = parts[parts.length - 1];
      const n = parts.slice(0, -1).map(Number);
      if (op === 'q') stack.push({ ...state });
      else if (op === 'Q') state = stack.pop()!;
      else if (op === 'RG') state.color = n;
      else if (op === 'rg') state.fill = n;
      else if (op === 'w') state.width = n[0]!;
      else if (op === 'cm') { state.tx += n[4]!; state.ty += n[5]!; }
      else if (op === 'm') path = [[n[0]! + state.tx, n[1]! + state.ty]];
      else if (op === 'l') path.push([n[0]! + state.tx, n[1]! + state.ty]);
      else if (op === 'S' && path.length >= 2) {
        const [a, b] = [path[0]!, path[path.length - 1]!];
        strokes.push({ x1: a[0], y1: a[1], x2: b[0], y2: b[1], width: state.width, color: state.color, index: index++ });
        path = [];
      } else if (op === 'f' && path.length >= 3) {
        const xs = path.map((p) => p[0]);
        const ys = path.map((p) => p[1]);
        fills.push({ x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys), color: state.fill, index: index++ });
        path = [];
      } else if (op === 'Tj' || op === 'TJ') index++;
    }
    return { strokes, fills };
  });
}

async function texts(pdf: Uint8Array): Promise<Text[][]> {
  const doc = await getDocument({ data: pdf.slice(), verbosity: 0 }).promise;
  try {
    const out: Text[][] = [];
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

async function html(input: string) {
  const result = await runTool(getTool('html-to-pdf')!, { input }, platform);
  const pdf = result.files![0]!.bytes;
  return { pages: await drawing(pdf), text: await texts(pdf) };
}

const near = (a: number, b: number, tolerance = 0.02) => Math.abs(a - b) <= tolerance;
const sameColor = (a: number[], b: readonly number[]) => a.length === 3 && a.every((c, i) => near(c, b[i]!, 0.005));
const horizontal = (s: Stroke) => near(s.y1, s.y2, 1e-6);
const vertical = (s: Stroke) => near(s.x1, s.x2, 1e-6);
const find = (list: Text[], str: string) => {
  const found = list.find((item) => item.str === str) ?? list.find((item) => item.str.includes(str));
  assert.ok(found, `text "${str}" is on the page`);
  return found;
};
const hex = (value: string) => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16) / 255);
const MARGIN = 54;
const AVAILABLE = 595.28 - 2 * MARGIN;

// ---------------------------------------------------------------------------
// Values

test('table sizes: px, pt and percent only, clamped; anything else is ignored', () => {
  assert.deepEqual(parseSize('200'), { pt: 150 });
  assert.deepEqual(parseSize('200px'), { pt: 150 });
  assert.deepEqual(parseSize(' 72pt '), { pt: 72 });
  assert.deepEqual(parseSize('50%'), { pct: 50 });
  assert.deepEqual(parseSize('250%'), { pct: 100 });
  assert.deepEqual(parseSize('99999px'), { pt: 2000 });
  for (const bad of ['0', '-5px', '3em', 'calc(100% - 2px)', 'auto', 'expression(alert(1))', '', '10vw']) assert.equal(parseSize(bad), undefined, bad);
});

test('3-D borders: two tones of the border colour, dark on the top and left of inset and groove', () => {
  assert.deepEqual(darkTone([0, 0, 0]).map((c) => Math.round(c * 255)), [0x54, 0x54, 0x54], 'black darkens to dark grey so that the tones differ');
  assert.deepEqual(darkTone([1, 1, 1]).map((c) => Math.round(c * 255)), [0xab, 0xab, 0xab]);
  const red = darkTone([1, 0, 0]);
  assert.ok(near(red[0], 0.67, 0.001) && red[1] === 0 && red[2] === 0, 'a channel loses a third of full brightness');
  const border = (style: BorderSide['style']): BorderSide => ({ width: 3, style, color: [0, 0.5, 1] });
  const dark = darkTone([0, 0.5, 1]);
  const light = [0, 0.5, 1];
  assert.deepEqual(threeDTones(border('inset'), 'top'), [dark, dark]);
  assert.deepEqual(threeDTones(border('inset'), 'bottom'), [light, light]);
  assert.deepEqual(threeDTones(border('outset'), 'left'), [light, light]);
  assert.deepEqual(threeDTones(border('groove'), 'top'), [dark, light], 'groove: the outer half dark at the top');
  assert.deepEqual(threeDTones(border('groove'), 'right'), [light, dark]);
  assert.deepEqual(threeDTones(border('ridge'), 'left'), [light, dark]);
  assert.equal(threeDTones(border('solid'), 'top'), undefined);
  // CSS 2.1: double > solid > dashed > dotted > ridge > outset > groove > inset.
  const order = ['double', 'solid', 'dashed', 'dotted', 'ridge', 'outset', 'groove', 'inset'] as const;
  for (let i = 1; i < order.length; i++) assert.ok(compareBorders(border(order[i - 1]!), border(order[i]!)) > 0, `${order[i - 1]} beats ${order[i]}`);
});

// ---------------------------------------------------------------------------
// Padding

test('cellpadding and CSS padding move the content and grow the rows', async () => {
  const row = (attrs: string, cell = '') => `<table border=1 cellspacing=0 ${attrs}><tr><td${cell}>Alpha</td></tr><tr><td>Beta</td></tr></table>`;
  const none = await html(row('cellpadding=0'));
  const wide = await html(row('cellpadding=20'));
  const gap = (t: Text[]) => find(t, 'Alpha').y - find(t, 'Beta').y;
  const left = (doc: typeof none) => Math.min(...doc.pages[0]!.strokes.filter(vertical).map((s) => s.x1));
  // 20px = 15pt on each side: the text moves 15pt right, and rows are 30pt further apart.
  assert.ok(near(find(wide.text[0]!, 'Alpha').x - left(wide), find(none.text[0]!, 'Alpha').x - left(none) + 15), 'left padding');
  assert.ok(near(gap(wide.text[0]!), gap(none.text[0]!) + 30), `top and bottom padding: ${gap(wide.text[0]!)} vs ${gap(none.text[0]!)}`);
  // A cell's own padding overrides cellpadding side by side; padding is clamped to 36pt.
  const own = await html(row('cellpadding=0', ' style="padding:0 0 0 40px"'));
  assert.ok(near(find(own.text[0]!, 'Alpha').x - left(own), find(none.text[0]!, 'Alpha').x - left(none) + 30));
  assert.ok(near(find(own.text[0]!, 'Beta').x, find(none.text[0]!, 'Beta').x, 0.5), 'only that cell moves');
  const huge = await html(row('', ' style="padding-left:500px"'));
  const base = await html(row(''));
  assert.ok(near(find(huge.text[0]!, 'Alpha').x - left(huge), find(base.text[0]!, 'Alpha').x - left(base) + 36 - 3.5), 'clamped to 36pt');
  // Unsafe or unknown values change nothing.
  const bad = await html(row('', ' style="padding:1em;padding-top:expression(1)"'));
  assert.ok(near(find(bad.text[0]!, 'Alpha').x, find(base.text[0]!, 'Alpha').x) && near(find(bad.text[0]!, 'Alpha').y, find(base.text[0]!, 'Alpha').y));
});

// ---------------------------------------------------------------------------
// Widths

/** The x of every vertical line of the usual grey grid, left to right. */
const gridLines = (strokes: Stroke[]) => [...new Set(strokes.filter(vertical).map((s) => Math.round(s.x1 * 100) / 100))].sort((a, b) => a - b);

test('table width in px, pt and percent of the page; percent and point column widths; cell widths', async () => {
  const half = gridLines((await html('<table width="50%"><tr><td>a</td><td>b</td></tr></table>')).pages[0]!.strokes);
  assert.ok(near(half[0]!, MARGIN) && near(half[half.length - 1]!, MARGIN + AVAILABLE / 2), `half the page: ${half}`);
  const px = gridLines((await html('<table style="width:300px"><tr><td>a</td><td>b</td></tr></table>')).pages[0]!.strokes);
  assert.ok(near(px[px.length - 1]! - px[0]!, 225), '300px = 225pt');
  const pt = gridLines((await html('<table style="width:200pt"><tr><td>a</td><td>b</td></tr></table>')).pages[0]!.strokes);
  assert.ok(near(pt[pt.length - 1]! - pt[0]!, 200));
  // Wider than the page: held to the page.
  const over = gridLines((await html('<table style="width:2000px"><tr><td>a</td></tr></table>')).pages[0]!.strokes);
  assert.ok(near(over[over.length - 1]! - over[0]!, AVAILABLE));
  // A column of 25% of a 400px (300pt) table; the other takes the rest.
  const cols = gridLines((await html('<table width=400><tr><td width="25%">a</td><td>b</td></tr></table>')).pages[0]!.strokes);
  assert.ok(near(cols[1]! - cols[0]!, 75) && near(cols[2]! - cols[0]!, 300), `25% column: ${cols}`);
  // <col> percentages.
  const colEl = gridLines((await html('<table width=400><col style="width:60%"><col><tr><td>a</td><td>b</td></tr></table>')).pages[0]!.strokes);
  assert.ok(near(colEl[1]! - colEl[0]!, 180), `60% col: ${colEl}`);
  // A cell's width is its content width: 100pt plus 3.5pt padding each side.
  const cell = gridLines((await html('<table><tr><td style="width:100pt">a</td><td>b</td></tr></table>')).pages[0]!.strokes);
  assert.ok(near(cell[1]! - cell[0]!, 107), `cell width: ${cell}`);
  // A stated width never squeezes a column below its longest word.
  const squeezed = await html('<table width=400><tr><td width="1%">Extraordinarily</td><td>b</td></tr></table>');
  const lines = gridLines(squeezed.pages[0]!.strokes);
  assert.ok(find(squeezed.text[0]!, 'Extraordinarily').x + 60 < lines[1]!, 'the word fits in its column');
});

test('automatic column widths: short columns keep their words whole while a long column wraps', async () => {
  const heads = ['ID', 'Category', 'Description', 'Amount', 'International', 'Status', 'Reference', 'Owner'];
  const cells = ['1', 'Hardware', 'A long description that goes on for quite a while and wants all the room it can get in the table so that the others are squeezed', '12.00', 'Yes', 'Pending', 'ABC-123456', 'Maintenance'];
  const { text } = await html(`<table border=1><tr>${heads.map((h) => `<th>${h}</th>`).join('')}</tr><tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr></table>`);
  const t = text[0]!;
  for (const word of ['International', 'Maintenance', 'ABC-123456', 'Reference', 'Category', 'Hardware']) assert.ok(t.some((item) => item.str === word), `"${word}" is drawn whole`);
  assert.ok(near(find(t, 'Pending').y, find(t, 'Maintenance').y, 0.01), 'and on one line');
  assert.ok(t.filter((item) => /description|room|squeezed/.test(item.str)).length >= 3, 'the long text wraps onto several lines');
});

// ---------------------------------------------------------------------------
// Backgrounds

test('table and row backgrounds are drawn beneath the cell shading', async () => {
  const { pages } = await html('<table bgcolor="#eeeeff" border=1 cellspacing=4><tr style="background-color:#ffdddd"><th>Name</th><th style="background:#ddffdd">Qty</th></tr><tr><td>Pears</td><td>5</td></tr></table>');
  const { fills } = pages[0]!;
  const table = fills.filter((f) => sameColor(f.color, hex('#eeeeff')));
  const rowFills = fills.filter((f) => sameColor(f.color, hex('#ffdddd')));
  const cell = fills.filter((f) => sameColor(f.color, hex('#ddffdd')));
  assert.ok(table.length >= 2, 'the table background is under each row');
  assert.equal(rowFills.length, 1, 'the row background shows in the cell without its own');
  assert.equal(cell.length, 1, 'a cell background beats its row');
  assert.ok(table[0]!.index < rowFills[0]!.index && table[0]!.index < cell[0]!.index, 'the table background is drawn first');
  // The table background spans the spacing between cells, the row background only its cell.
  const whole = table.reduce((box, f) => ({ x0: Math.min(box.x0, f.x), x1: Math.max(box.x1, f.x + f.width), y0: Math.min(box.y0, f.y), y1: Math.max(box.y1, f.y + f.height) }), { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity });
  assert.ok(whole.x0 < rowFills[0]!.x - 2 && whole.x1 > cell[0]!.x + cell[0]!.width + 2, 'wider than the cells');
  assert.ok(fills.every((f) => !sameColor(f.color, [0.91, 0.91, 0.91])), 'no grey header shading over a table background');
  // Colours other than hex, rgb() and names are ignored.
  const bad = await html('<table style="background:url(x.png)" bgcolor="javascript:1"><tr style="background:hsl(1,2%,3%)"><td>a</td></tr></table>');
  assert.equal(bad.pages[0]!.fills.length, 0);
});

// ---------------------------------------------------------------------------
// Rowspan and vertical alignment

test('a cell across rows lays its content over all of them, aligned top, middle or bottom', async () => {
  const table = (align: string) => `<table border=1 style="border-collapse:collapse"><tr><td rowspan=3 style="vertical-align:${align}">Span</td><td>one</td></tr><tr><td>two</td></tr><tr><td>three</td></tr></table>`;
  const top = (await html(table('top'))).text[0]!;
  assert.ok(near(find(top, 'Span').y, find(top, 'one').y, 0.01), 'top: level with the first row');
  const middle = (await html(table('middle'))).text[0]!;
  assert.ok(near(find(middle, 'Span').y, find(middle, 'two').y, 0.01), `middle: level with the middle row (${find(middle, 'Span').y} vs ${find(middle, 'two').y})`);
  const bottom = (await html(table('bottom'))).text[0]!;
  assert.ok(near(find(bottom, 'Span').y, find(bottom, 'three').y, 0.01), 'bottom: level with the last row');
  // Without a cell across them, the rows are as tall as before: one line each.
  assert.ok(near(find(top, 'one').y - find(top, 'two').y, find(top, 'two').y - find(top, 'three').y, 0.01));
});

test('tall content across rows grows the rows it covers, and the valign attribute aligns an ordinary cell', async () => {
  const lines = Array.from({ length: 8 }, (_, i) => `L${i + 1}`).join('<br>');
  const { text } = await html(`<table border=1 style="border-collapse:collapse"><tr><td rowspan=2>${lines}</td><td>p</td></tr><tr><td valign=bottom>q</td></tr><tr><td>after</td><td>x</td></tr></table>`);
  const t = text[0]!;
  const step = find(t, 'L1').y - find(t, 'L2').y;
  // The rows share the growth: q, aligned to the bottom of the second row, is level with the last line.
  assert.ok(near(find(t, 'q').y, find(t, 'L8').y, 0.01), `q at the bottom (${find(t, 'q').y} vs ${find(t, 'L8').y})`);
  assert.ok(find(t, 'p').y - find(t, 'q').y > 3 * step, 'the two rows are spread apart');
  assert.ok(near(find(t, 'L8').y - find(t, 'after').y, find(t, 'L1').y - find(t, 'L2').y + 7, 1), 'the next row follows the last line, not the first row');
});

test('rows tied together by a cell across them move to the next page together', async () => {
  const filler = Array.from({ length: 31 }, (_, i) => `<tr><td>row ${i + 1}</td><td>x</td></tr>`).join('');
  const { text } = await html(`<table border=1>${filler}<tr><td rowspan=3>Spans three</td><td>a</td></tr><tr><td>b</td></tr><tr><td>c</td></tr></table>`);
  assert.equal(text.length, 2);
  const second = text[1]!;
  for (const str of ['Spans three', 'a', 'b', 'c']) assert.ok(second.some((item) => item.str === str), `"${str}" is on the second page`);
});

// ---------------------------------------------------------------------------
// Page breaks

test('a nested table repeats its header rows on the page it continues on', async () => {
  const rows = Array.from({ length: 60 }, (_, i) => `<tr><td>item ${i + 1}</td><td>${(i + 1) * 3}</td></tr>`).join('');
  const { text } = await html(`<table border=1 style="border-collapse:collapse"><tr><th>Group</th><th>Detail</th></tr><tr><td>Fruit</td><td>Stock:<table border=1 style="border-collapse:collapse"><thead><tr><th>Item</th><th>Count</th></tr></thead><tbody>${rows}</tbody></table></td></tr></table>`);
  assert.equal(text.length, 2);
  const second = text[1]!;
  const head = find(second, 'Item');
  const firstRow = second.filter((item) => /^item \d+$/.test(item.str)).sort((a, b) => b.y - a.y)[0]!;
  assert.ok(head.y > firstRow.y && near(head.x, firstRow.x, 0.5), `the nested header (${head.y}) sits above ${firstRow.str} (${firstRow.y})`);
  assert.ok(text[0]!.filter((item) => item.str === 'Item').length === 1 && second.filter((item) => item.str === 'Item').length === 1);
});

test('a row split between pages is closed at the break and opened again on the next page', async () => {
  const lines = Array.from({ length: 70 }, (_, i) => `line ${i + 1}`).join('<br>');
  const { pages, text } = await html(`<table style="border-collapse:collapse"><tr><td style="border:1px solid #036">Short</td><td style="border:1px solid #036">one</td></tr>`
    + `<tr><td style="border:2px solid #c00">Tall</td><td style="border:2px solid #c00">${lines}</td></tr><tr><td style="border:1px solid #036">After</td><td style="border:1px solid #036">end</td></tr></table>`);
  assert.equal(pages.length, 2);
  const red = (page: number) => pages[page]!.strokes.filter((s) => sameColor(s.color, [0xcc / 255, 0, 0]) && horizontal(s));
  const lastLine = Math.min(...text[0]!.filter((item) => item.str.startsWith('line')).map((item) => item.y));
  assert.ok(red(0).some((s) => s.y1 < lastLine), 'page 1: a red line under the last line of the broken row');
  const firstLine = Math.max(...text[1]!.filter((item) => item.str.startsWith('line')).map((item) => item.y));
  assert.ok(red(1).some((s) => s.y1 > firstLine), 'page 2: a red line over the first line of its continuation');
  // The separated model closes and opens each cell's box.
  const sep = await html(`<table border=1 cellspacing=4><tr><td>x</td><td>${lines}</td></tr></table>`);
  for (const [n, page] of sep.pages.entries()) {
    const cellLines = page.strokes.filter((s) => horizontal(s) && near(s.width, 0.75));
    assert.ok(cellLines.length >= 4, `page ${n + 1}: top and bottom of both cell boxes (${cellLines.length})`);
  }
});

test('3-D border styles are drawn in two tones; inset and outset become ridge and groove when collapsed', async () => {
  const blue = hex('#0088cc');
  const dark = darkTone(blue as [number, number, number]);
  const { pages } = await html('<table style="border-spacing:4px"><tr><td style="border:4px inset #0088cc">inset</td></tr></table>');
  const strokes = pages[0]!.strokes;
  const top = strokes.filter(horizontal).sort((a, b) => b.y1 - a.y1)[0]!;
  const bottom = strokes.filter(horizontal).sort((a, b) => a.y1 - b.y1)[0]!;
  assert.ok(sameColor(top.color, dark) && sameColor(bottom.color, blue), 'inset: dark top, light bottom');
  assert.ok(near(top.width, 1.5), 'each half of a 3pt border is 1.5pt');
  const collapsed = (await html('<table style="border-collapse:collapse"><tr><td style="border:4px inset #0088cc">x</td></tr></table>')).pages[0]!.strokes;
  const tops = collapsed.filter(horizontal).sort((a, b) => b.y1 - a.y1).slice(0, 2);
  assert.ok(sameColor(tops[0]!.color, blue) && sameColor(tops[1]!.color, dark), 'collapsed inset is drawn as ridge: light outer half, dark inner half');
  const groove = (await html('<table style="border:6px groove #888888"><tr><td>g</td></tr></table>')).pages[0]!.strokes;
  const frameTop = groove.filter((s) => horizontal(s) && near(s.width, 2.25)).sort((a, b) => b.y1 - a.y1);
  assert.ok(sameColor(frameTop[0]!.color, darkTone(hex('#888888') as [number, number, number])) && sameColor(frameTop[1]!.color, hex('#888888')), 'groove: dark outer half on top');
});

// ---------------------------------------------------------------------------
// Word

test('docx-to-pdf: a vertically merged cell lays its content across its rows, with w:vAlign', async () => {
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const p = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
  const tc = (body: string, props = '') => `<w:tc><w:tcPr>${props}</w:tcPr>${body}</w:tc>`;
  const body = '<w:tbl><w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid>'
    + `<w:tr>${tc(p('Merged'), '<w:vMerge w:val="restart"/><w:vAlign w:val="center"/>')}${tc(p('one'))}</w:tr>`
    + `<w:tr>${tc(p(''), '<w:vMerge/>')}${tc(p('two'))}</w:tr>`
    + `<w:tr>${tc(p(''), '<w:vMerge/>')}${tc(p('three'))}</w:tr></w:tbl>`;
  const bytes = zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
    '_rels/.rels': strToU8('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    'word/document.xml': strToU8(`<?xml version="1.0"?><w:document xmlns:w="${W}"><w:body>${body}<w:sectPr/></w:body></w:document>`),
  });
  const result = await runTool(getTool('docx-to-pdf')!, { input: { name: 'merge.docx', type: 'application/zip', bytes } }, platform);
  const t = (await texts(result.files![0]!.bytes))[0]!;
  assert.ok(near(find(t, 'Merged').y, find(t, 'two').y, 0.01), `centred on the middle row (${find(t, 'Merged').y} vs ${find(t, 'two').y})`);
});
