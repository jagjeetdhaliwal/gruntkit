import { need, type Platform } from '../../platform.ts';
import { textDiff } from '../text.ts';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { startsBlock, type LinePlace } from './structure.ts';
import { formatPages, inputPdf, lockedPdf, noPages, pageSet, plural, refuseEmpty, stem } from './util.ts';

// Text extraction with pdf.js. Text comes out in the order the PDF stores it, one output line per line of
// text on the page; scanned pages hold pictures of text and so give nothing.

/**
 * CJK Radicals Supplement characters and the unified ideographs they stand for, in pairs. Some fonts (those
 * macOS prints with, for one) map glyphs to the radical code points, which look the same but are not found
 * by search. Radicals with no single equivalent ideograph stay as they are.
 */
const SUPPLEMENT_PAIRS = '⺂乛⺃乚⺅亻⺉刂⺏尣⺐尢⺒巳⺓幺⺔彑⺕彐⺖忄⺘扌⺙攵⺛旡⺞歺⺟母⺠民⺡氵⺢氺⺣灬⺤爫⺦丬⺨犭⺩王⺭礻⺯糹⺰纟⺱罓⺲罒⺴网⺹耂⺺肀⺽臼⺾艹⻁虎⻂衤⻃覀⻄西⻅见⻆角⻈讠⻉贝⻋车⻌辶⻎辶⻐钅⻑長⻒镸⻓长⻔门⻖阝⻘青⻙韦⻚页⻛风⻜飞⻝食⻟飠⻠饣⻢马⻣骨⻤鬼⻥鱼⻦鸟⻨麦⻩黄⻪黾⻫斉⻬齐⻭歯⻮齿⻰龙⻱龜⻲亀⻳龟';
const RADICALS = new Map<string, string>();
for (let i = 0; i < SUPPLEMENT_PAIRS.length; i += 2) RADICALS.set(SUPPLEMENT_PAIRS[i]!, SUPPLEMENT_PAIRS[i + 1]!);

/** Replace CJK radicals (U+2E80-U+2EF3, and the Kangxi radicals U+2F00-U+2FD5 by NFKC) with their unified ideographs; nothing else changes. */
export const unifyRadicals = (text: string): string =>
  text.replace(/[\u2E80-\u2EF3\u2F00-\u2FD5]/g, (ch) => RADICALS.get(ch) ?? ch.normalize('NFKC'));

/** A page's text, and where each of its lines sits (undefined for a line with no inked text). */
interface PageText { page: number; text: string; places: (LinePlace | undefined)[] }

interface TextItemLike { str?: string; hasEOL?: boolean; transform?: number[]; width?: number; height?: number }

function joinItems(items: TextItemLike[]): { text: string; places: (LinePlace | undefined)[] } {
  let out = '';
  let row = 0; // the line of `out` being written
  const rows: (LinePlace | undefined)[] = [];
  let lastY: number | undefined;
  let lastEnd: number | undefined;
  let lastHeight = 0;
  let endedLine = true;
  for (const item of items) {
    if (typeof item.str !== 'string') continue; // Marked-content markers carry no text.
    const [a = 1, b = 0, , , x, y] = item.transform ?? [];
    const height = item.height ?? 0;
    const upright = Math.abs(b) < 1e-6 && a > 0;
    if (!endedLine && item.str !== '' && y !== undefined && lastY !== undefined) {
      const tall = Math.max(height, lastHeight, 1);
      // pdf.js flags most line ends itself; also break when the baseline moves by more than half a line.
      if (Math.abs(y - lastY) > 0.5 * tall) { out += '\n'; row++; }
      // Text drawn by separate objects on one line (side-by-side pages, table cells) arrives with no space between.
      else if (upright && x !== undefined && lastEnd !== undefined && x - lastEnd > 0.2 * tall && !/\s$/.test(out) && !/^\s/.test(item.str)) out += ' ';
    }
    out += unifyRadicals(item.str);
    endedLine = false;
    if (item.str.trim() !== '' && y !== undefined) {
      const place = rows[row];
      if (place) place.size = Math.max(place.size, height);
      else rows[row] = { y, size: height };
    }
    row += item.str.split('\n').length - 1;
    if (item.hasEOL) { out += '\n'; row++; endedLine = true; }
    if (item.str.trim() !== '' && y !== undefined) {
      lastY = y;
      lastHeight = height;
      lastEnd = upright && x !== undefined ? x + (item.width ?? 0) : undefined;
    } else if (item.str !== '') {
      lastEnd = undefined; // A space item already separates its neighbours.
    }
  }
  const lines = out.split('\n').map((line) => line.replace(/\s+$/, ''));
  const first = lines.findIndex((line) => line !== '');
  if (first < 0) return { text: '', places: [] };
  const last = lines.findLastIndex((line) => line !== '');
  return { text: lines.slice(first, last + 1).join('\n'), places: Array.from({ length: last + 1 - first }, (_, i) => rows[first + i]) };
}

interface DocText { pages: PageText[]; title: string | undefined; language: string | undefined }

/** Extract the text of every page, with the document's title and language when it gives them. */
async function readText(file: FileData, platform: Platform): Promise<DocText> {
  refuseEmpty(file);
  const pdfjs = await need(platform, 'pdfReader')();
  // pdf.js takes ownership of the buffer it is given, so hand it a copy.
  const task = pdfjs.getDocument({ data: file.bytes.slice(), verbosity: 0, useSystemFonts: false, disableFontFace: true });
  try {
    let doc;
    try {
      doc = await task.promise;
    } catch (error) {
      if ((error as Error)?.name === 'PasswordException') throw lockedPdf(file.name);
      throw new ToolError(`${file.name} could not be read as a PDF; the file is damaged or is not a PDF`);
    }
    if (doc.numPages === 0) throw noPages(file.name);
    try {
      const pages: PageText[] = [];
      for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n);
        const content = await page.getTextContent();
        pages.push({ page: n, ...joinItems(content.items as TextItemLike[]) });
        page.cleanup();
      }
      const { info, metadata } = await doc.getMetadata().catch(() => ({ info: {}, metadata: null }));
      const fields = info as { Title?: unknown; Language?: unknown };
      const clean = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined);
      return { pages, title: clean(fields.Title) ?? clean(metadata?.get('dc:title')), language: clean(fields.Language) };
    } catch {
      throw new ToolError(`${file.name} could not be read as a PDF; the file is damaged or is not a PDF`);
    }
  } finally {
    await task.destroy();
  }
}

/** Extract the text of every page. */
export const extractText = async (file: FileData, platform: Platform): Promise<PageText[]> => (await readText(file, platform)).pages;

/** A sentence naming the pages that gave no text, or '' when every page did. */
function noTextNote(pages: number[]): string {
  if (pages.length === 0) return '';
  const which = pages.length === 1 ? `Page ${pages[0]} has` : `Pages ${formatPages(pages.map((n) => n - 1))} have`;
  return `${which} no text layer (probably scanned images); this tool reads only text stored as text and does not do OCR.`;
}

const pagesParam = { type: 'string' as const, description: 'Pages to read, 1-based, such as "1-3,5,8-"; empty means every page.', default: '' };

async function selected(file: FileData, pages: string, platform: Platform): Promise<DocText & { chosen: PageText[] }> {
  const doc = await readText(file, platform);
  const indices = pageSet(pages, doc.pages.length);
  return { ...doc, chosen: indices.map((i) => doc.pages[i]!) };
}

export const pdfToText: Engine = {
  id: 'pdf-to-text',
  params: {
    input: inputPdf,
    pages: pagesParam,
    pageMarkers: { type: 'boolean', description: 'Put a "--- Page N ---" line before each page; without it pages are separated by one blank line.', default: false },
  },
  async run({ input, pages, pageMarkers }, platform) {
    const file = input as FileData;
    const { chosen } = await selected(file, pages, platform);
    const text = pageMarkers
      ? chosen.map((p) => `--- Page ${p.page} ---\n${p.text}`).join('\n\n')
      : chosen.map((p) => p.text).join('\n\n');
    const empty = chosen.filter((p) => p.text === '').map((p) => p.page);
    const note = noTextNote(empty);
    return { text, data: { file: file.name, pages: chosen, pagesWithoutText: empty }, ...(note ? { note } : {}) };
  },
};

// A word is a run of non-whitespace characters that contains at least one letter or digit.
const countWords = (text: string): number => text.split(/\s+/u).filter((token) => /[\p{L}\p{N}]/u.test(token)).length;

export const pdfWordCount: Engine = {
  id: 'pdf-word-count',
  params: {
    input: inputPdf,
    pages: pagesParam,
    focus: { type: 'enum', values: ['counts', 'time'], description: '"counts" lists words, characters and lines; "time" gives the reading and speaking time.', default: 'counts' },
    wordsPerMinute: { type: 'number', description: 'Silent reading speed used for the reading time.', default: 200 },
    speakingWordsPerMinute: { type: 'number', description: 'Speaking speed used for the speaking time.', default: 130 },
  },
  async run({ input, pages, focus, wordsPerMinute, speakingWordsPerMinute }, platform) {
    const file = input as FileData;
    for (const [name, value] of [['wordsPerMinute', wordsPerMinute], ['speakingWordsPerMinute', speakingWordsPerMinute]] as const) {
      if (!(value > 0 && value <= 2000)) throw new ToolError(`"${name}" must be greater than 0 and at most 2000`);
    }
    const { chosen } = await selected(file, pages, platform);
    const rows = chosen.map((p) => ({
      page: p.page,
      words: countWords(p.text),
      characters: [...p.text.replace(/\n/g, '')].length,
      charactersNoSpaces: [...p.text.replace(/\s/gu, '')].length,
      lines: p.text === '' ? 0 : p.text.split('\n').filter((line) => line.trim() !== '').length,
    }));
    const sum = (pick: (row: (typeof rows)[number]) => number) => rows.reduce((total, row) => total + pick(row), 0);
    const totals = { words: sum((r) => r.words), characters: sum((r) => r.characters), charactersNoSpaces: sum((r) => r.charactersNoSpaces), lines: sum((r) => r.lines) };
    const readingSeconds = Math.ceil((totals.words * 60) / wordsPerMinute);
    const speakingSeconds = Math.ceil((totals.words * 60) / speakingWordsPerMinute);
    // Seconds matter under an hour; past it, whole minutes are enough.
    const duration = (seconds: number) => {
      if (seconds < 60) return `${seconds} s`;
      if (seconds < 3600) return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
      const minutes = Math.round(seconds / 60);
      return `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
    };
    const time = { readingSeconds, speakingSeconds, wordsPerMinute, speakingWordsPerMinute };
    if (focus === 'time') {
      return {
        text: `reading: ${duration(readingSeconds)} (${totals.words} words at ${wordsPerMinute} wpm)\nspeaking: ${duration(speakingSeconds)} (at ${speakingWordsPerMinute} wpm)\npages: ${rows.length}`,
        data: { file: file.name, words: totals.words, pages: rows.length, ...time },
      };
    }
    const lines = [
      `pages: ${rows.length}`, `words: ${totals.words}`, `characters: ${totals.characters}`, `characters without spaces: ${totals.charactersNoSpaces}`, `lines: ${totals.lines}`,
      ...(rows.length > 1 ? ['words per page:', ...rows.map((r) => `  page ${r.page}: ${r.words}`)] : []),
    ];
    return { text: lines.join('\n'), data: { file: file.name, ...totals, ...time, pages: rows } };
  },
};

const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const pdfToHtml: Engine = {
  id: 'pdf-to-html',
  outputsFiles: true,
  params: { input: inputPdf, pages: pagesParam },
  async run({ input, pages }, platform) {
    const file = input as FileData;
    const { chosen, title, language } = await selected(file, pages, platform);
    const sections = chosen.map((p) => {
      // A blank line, or a gap or change of size between lines (as pdf-to-markdown finds blocks), starts a
      // new paragraph; line breaks within a block are kept as <br>.
      const blocks: string[][] = [];
      let previous: LinePlace | undefined;
      for (const [i, line] of p.text.split('\n').entries()) {
        if (line.trim() === '') { previous = undefined; blocks.push([]); continue; }
        const place = p.places[i];
        if (!blocks.length || (previous && place && startsBlock(previous, place))) blocks.push([]);
        blocks.at(-1)!.push(line);
        previous = place;
      }
      const paragraphs = blocks.filter((block) => block.length)
        .map((block) => `    <p>${block.map(escapeHtml).join('<br>\n      ')}</p>`);
      return `  <section id="page-${p.page}" data-page="${p.page}">\n${paragraphs.join('\n')}${paragraphs.length ? '\n' : ''}  </section>`;
    });
    // The PDF's own title and language (its /Lang, a BCP 47 tag) when it has them.
    const lang = language && /^[A-Za-z]{1,8}(-[A-Za-z0-9]{1,8})*$/.test(language) ? ` lang="${language}"` : '';
    const html = `<!doctype html>\n<html${lang}>\n<head>\n<meta charset="utf-8">\n<title>${escapeHtml(title ?? stem(file.name))}</title>\n</head>\n<body>\n${sections.join('\n')}\n</body>\n</html>\n`;
    const out: FileData = { name: `${stem(file.name)}.html`, type: 'text/html', bytes: new TextEncoder().encode(html) };
    const empty = chosen.filter((p) => p.text === '').map((p) => p.page);
    const note = noTextNote(empty);
    return {
      text: `${out.name} (${plural(chosen.length, 'page')}, ${out.bytes.length} bytes)${note ? `\n${note}` : ''}`,
      data: { file: out.name, pages: chosen.length, bytes: out.bytes.length, title: title ?? null, language: language ?? null, pagesWithoutText: empty },
      files: [out],
      ...(note ? { note } : {}),
    };
  },
};

export const pdfCompare: Engine = {
  id: 'pdf-compare',
  params: {
    inputs: { type: 'file', multiple: true, description: 'Exactly two PDF files: the original, then the changed one.', required: true, accept: ['.pdf'] },
  },
  async run({ inputs }, platform) {
    const files = inputs as FileData[];
    if (files.length !== 2) throw new ToolError(`Give exactly two PDF files to compare; got ${files.length}`);
    const [before, after] = [await extractText(files[0]!, platform), await extractText(files[1]!, platform)];
    const textless = (pages: PageText[]): number[] => pages.filter((p) => p.text === '').map((p) => p.page);
    const [blankBefore, blankAfter] = [textless(before), textless(after)];
    const scanned = (pages: PageText[], blank: number[]): boolean => blank.length === pages.length;
    // Text cannot tell two scans apart: say so rather than call them identical.
    if (scanned(before, blankBefore) && scanned(after, blankAfter)) {
      throw new ToolError(`There is no text to compare: neither ${files[0]!.name} nor ${files[1]!.name} has a text layer on any page (both look like scans), so compare them as images with the Compare PDFs Visually tool (pdf-visual-compare)`);
    }
    const count = Math.max(before.length, after.length);
    const pages: { page: number; status: 'same' | 'changed' | 'added' | 'removed' | 'no text'; added: number; removed: number }[] = [];
    const lines: string[] = [];
    for (let i = 0; i < count; i++) {
      const a = before[i];
      const b = after[i];
      if (a && b && a.text === '' && b.text === '') { pages.push({ page: i + 1, status: 'no text', added: 0, removed: 0 }); continue; }
      if (a && b && a.text === b.text) { pages.push({ page: i + 1, status: 'same', added: 0, removed: 0 }); continue; }
      const diff = await textDiff.run({ before: a?.text ?? '', after: b?.text ?? '' }, platform);
      const changed = diff.text.split('\n').filter((line) => /^[+-] /.test(line) && line.length > 2);
      const added = changed.filter((line) => line.startsWith('+')).length;
      const removed = changed.length - added;
      const status = !a ? 'added' : !b ? 'removed' : 'changed';
      pages.push({ page: i + 1, status, added, removed });
      lines.push(`Page ${i + 1} (${status === 'added' ? 'only in the second file' : status === 'removed' ? 'only in the first file' : 'changed'}):`, ...changed.map((line) => `  ${line}`));
    }
    const different = pages.filter((p) => p.status !== 'same' && p.status !== 'no text');
    const unread = pages.filter((p) => p.status === 'no text').map((p) => p.page);
    const identical = different.length === 0 && unread.length === 0;
    const compared = count - unread.length;
    const head = different.length === 0
      ? `The extracted text is identical on ${unread.length ? `the ${plural(compared, 'page')} that have text` : `all ${plural(count, 'page')}`}`
      : `The extracted text differs on ${different.length} of ${plural(count, 'page')} (${before.length} in ${files[0]!.name}, ${after.length} in ${files[1]!.name})`;
    const notes: string[] = [];
    if (unread.length) notes.push(`${unread.length === 1 ? `Page ${unread[0]} has` : `Pages ${formatPages(unread.map((n) => n - 1))} have`} no text in either file (probably scans), so ${unread.length === 1 ? 'it was' : 'they were'} not compared.`);
    for (const [file, pagesOf, blank] of [[files[0]!, before, blankBefore], [files[1]!, after, blankAfter]] as const) {
      if (scanned(pagesOf, blank)) notes.push(`${file.name} has no text layer on any page (it looks like a scan), so its pages cannot be compared by text; compare the files as images with the Compare PDFs Visually tool (pdf-visual-compare).`);
    }
    return { text: [head, ...notes, ...lines].join('\n'), data: { identical, pagesBefore: before.length, pagesAfter: after.length, pages, pagesWithoutText: { before: blankBefore, after: blankAfter } }, ...(notes.length ? { note: notes[0] } : {}) };
  },
};
