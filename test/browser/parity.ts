// A page as it was built ahead of time (the file in web/dist, read before any script runs) against the same
// page once the browser has drawn it: every heading, every link (its text and its address), the text, the
// <title>, description and canonical address, and the number of <h1>. Search engines and AI crawlers read one
// rendering or the other, so the two must say the same thing.
//
// Each page is read twice. Opened at its own address, the browser takes the built page over: it keeps what the
// build drew of the pages around it (the links in the intro, "Also called", Related, Presets: web/src/built-page.ts)
// and draws the rest itself. Reached from another page by a link, it has no built page to take over and draws
// everything from the catalogue (web/src/catalogue.ts), with the functions the build used. The second reading is
// what holds those two drawings to each other, so it is not a repeat of the first.
//
// Used over a wide sample by scripts/parity.ts and over a small one by test/browser/parity.spec.ts.
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { aliases } from '../../src/aliases.ts';
import type { Tool } from '../../src/registry.ts';
import { SECTIONS } from '../../src/taxonomy.ts';
import { tools } from '../../src/tools.ts';
import { appsWithNotices, toolNoticesHtml } from '../../web/src/notices.ts';

const dist = new URL('../../web/dist/', import.meta.url);

/**
 * The parts of a page that are live by nature, set aside in both renderings before they are compared. Everything
 * else in <main> has to match. Each entry says why it cannot be in the file built ahead of time.
 */
export const LIVE: Record<string, string> = {
  '.workbench': 'a tool’s form and its result: form state and results (the pre-built page holds a box of the same size in its place)',
  '.tool-actions': 'the favourite and share buttons, which the browser adds',
  '.app-frame': 'an app’s own interface, which only exists once its code runs (the pre-built page holds an empty frame)',
  'button.copy': 'the Copy button the browser adds to each box of code',
  '[data-live]': 'marked in the page’s own markup as depending on this browser or this address: what is stored here and how big it is, the buttons that erase it, the lists of recent and starred tools, the pages suggested for a mistyped address',
};
/**
 * One more, decided as the page is read: the command in a tool's agent box (`.agent-cli`) once the tool has run.
 * A tool with nothing to fill in runs as it opens, and the box then shows that run and its result in place of the
 * worked example; the line under the box that says the example was one possible result goes with the example.
 * Until a run has finished the box is compared like everything else.
 */
const AFTER_A_RUN = '.agent-cli, .agent-box > .result-note';
/**
 * What a tool page reached by a link does not have, set aside in both renderings of that comparison: its worked
 * examples. They are run when the site is built and travel in the built page alone (its example under the form,
 * the command in the agent box with the line that goes with it, and the section of further examples, formats,
 * limits and options).
 */
export const ONLY_AS_BUILT: Record<string, string> = {
  '.worked': 'the worked example under the form',
  '.agent-cli, .agent-box > .result-note': 'the command in the agent box, which is that example until a tool runs',
  '.details': 'the section of further examples, formats, limits and options',
};

/** What is read off one rendering of a page. */
export interface View {
  /** "H2 Related", in order. */
  headings: string[];
  /** "Merge PDFs pdf-merge -> /pdf-merge", in order. */
  links: string[];
  /** The text, a block (a paragraph, a list item, a heading, a link) at a time, in order. */
  blocks: string[];
  /** All of it as one line. */
  text: string;
}

export interface Head {
  title: string;
  description: string | null;
  canonical: string | null;
  /** Every <h1> in the document, and those of them inside a live part (a document an app is showing). */
  h1s: number;
  liveH1s: number;
}

export interface Compared {
  path: string;
  /** Set when the page was reached from another page by a link, and so drawn from the catalogue. */
  linked?: boolean;
  before: { main: View | null; frame: View | null; head: Head };
  after: { main: View | null; frame: View | null; head: Head };
  /** Page errors and console errors while the page loaded and drew itself. */
  errors: string[];
}

/** One way the two renderings of a page differ. */
export interface Gap { path: string; kind: string; detail: string }

// ----- reading a page -----

/** Runs in the page: reads both renderings with the same code. `built` is the HTML of the file built ahead of time. */
function readBoth({ built, live, afterRun, apart = [] }: { built: string; live: string[]; afterRun: string; apart?: string[] }): { before: Compared['before']; after: Compared['after'] } {
  const BLOCKS = new Set(['P', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'DT', 'DD', 'PRE', 'SUMMARY', 'FIGCAPTION', 'TD', 'TH', 'LABEL', 'BUTTON', 'BLOCKQUOTE', 'A']);
  const squash = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();
  const view = (root: Element | null, drop: string[]): View | null => {
    if (!root) return null;
    const copy = root.cloneNode(true) as Element;
    for (const part of copy.querySelectorAll([...live, ...drop, '[hidden]', 'script', 'style', 'template'].join(', '))) part.remove();
    // The text a block at a time: each piece of text belongs to the nearest paragraph, list item, heading or link around it.
    const owners: Element[] = [];
    const pieces = new Map<Element, string>();
    const walker = copy.ownerDocument.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      let owner = node.parentElement ?? copy;
      for (let up: Element | null = owner; up && up !== copy; up = up.parentElement) if (BLOCKS.has(up.tagName)) { owner = up; break; }
      if (!pieces.has(owner)) owners.push(owner);
      pieces.set(owner, (pieces.get(owner) ?? '') + (node.nodeValue ?? ''));
    }
    return {
      headings: [...copy.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((node) => `${node.tagName} ${squash(node.textContent)}`),
      links: [...copy.querySelectorAll('a[href]')].map((node) => `${squash(node.textContent)} -> ${node.getAttribute('href')}`),
      blocks: owners.map((owner) => squash(pieces.get(owner))).filter(Boolean),
      text: squash(copy.textContent),
    };
  };
  const head = (doc: Document): Head => ({
    title: doc.title,
    description: doc.querySelector('meta[name="description"]')?.getAttribute('content') ?? null,
    canonical: doc.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? null,
    h1s: doc.querySelectorAll('h1').length,
    liveH1s: [...doc.querySelectorAll('h1')].filter((node) => node.closest(live.join(', '))).length,
  });
  const file = new DOMParser().parseFromString(built, 'text/html');
  // The frame is everything around <main>: the sidebar, the breadcrumb, the top bar and the footer. What the
  // browser hangs on <body> for itself (a tooltip, a line for screen readers, the search dialog) is not content.
  const around = ['main', '.side-tip', '[aria-live]', 'dialog', '.skip'];
  const ran = [...(document.querySelector('main .workbench .bar[data-state]') ? [afterRun] : []), ...apart];
  return {
    before: { main: view(file.querySelector('main .prerendered'), ran), frame: view(file.body, around), head: head(file) },
    after: { main: view(document.querySelector('main'), ran), frame: view(document.body, around), head: head(document) },
  };
}

/** The file web/dist holds for a path: the page before any script has run. An address the site does not have gets 404.html. */
export function builtFile(path: string): string {
  const name = path === '/' ? 'index' : path.slice(1);
  try {
    return readFileSync(new URL(`${name}.html`, dist), 'utf8');
  } catch {
    return readFileSync(new URL('404.html', dist), 'utf8');
  }
}

/** True for an address the build wrote no page for. The host answers it with 404.html and the status 404. */
export const unknownPath = (path: string): boolean => {
  try { readFileSync(new URL(`${path === '/' ? 'index' : path.slice(1)}.html`, dist)); return false; } catch { return true; }
};

/**
 * Collects what goes wrong while a page loads and draws: page errors, console errors, and failed requests other
 * than `expected` ones. `stop` returns them and stops listening.
 */
function watch(page: Page, expected: (url: string) => boolean): { stop: () => string[] } {
  const errors: string[] = [];
  let excused = 0;
  const onError = (error: Error) => errors.push(`page error: ${error.message}`);
  const onResponse = (response: { status(): number; url(): string }) => {
    if (response.status() < 400) return;
    if (expected(response.url())) excused += 1;
    else errors.push(`HTTP ${response.status()} for ${new URL(response.url()).pathname}`);
  };
  const consoleErrors: string[] = [];
  const onConsole = (message: { type(): string; text(): string }) => { if (message.type() === 'error') consoleErrors.push(message.text()); };
  page.on('pageerror', onError);
  page.on('response', onResponse);
  page.on('console', onConsole);
  return {
    stop: () => {
      page.off('pageerror', onError);
      page.off('response', onResponse);
      page.off('console', onConsole);
      // Chromium writes one console line for each failed request, without its address: those are counted above.
      const failedLoads = consoleErrors.filter((text) => /^Failed to load resource/.test(text));
      const others = consoleErrors.filter((text) => !/^Failed to load resource/.test(text)).map((text) => `console error: ${text}`);
      const unexplained = Math.max(0, failedLoads.length - excused - errors.filter((line) => line.startsWith('HTTP ')).length);
      return [...errors, ...others, ...failedLoads.slice(0, unexplained).map((text) => `console error: ${text}`)];
    },
  };
}

/**
 * What `vite preview` cannot answer and the site's host does: the routes under /api/ (web/worker.js) and the large
 * files it serves from a bucket. A failed request for one of those says nothing about the page.
 */
const notServedHere = (url: string): boolean => /^\/(api|vendor)\//.test(new URL(url).pathname);

/** Waits until the page on screen has come to rest: an app has mounted (or said it could not), a tool that runs as it opens has finished, and what the page asks for after it is drawn has arrived. */
async function settled(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const app = document.querySelector('main .app-frame .app');
    if (app && app.childElementCount === 0) return false;
    const status = document.querySelector('main .workbench .status');
    return !status || !/^(Working|Loading|Downloading|Starting)/.test(status.textContent ?? '');
  }, undefined, { timeout: 20_000 });
  // Code a page asks for after it is drawn (a preview pane, the list of downloaded models) has arrived.
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => undefined);
}

/**
 * Open `path` in `page`, wait until the page script has drawn it and it has come to rest, and read both renderings.
 * `vite preview` answers an unknown address with the home page; the site's host answers it with 404.html and the
 * status 404 (wrangler.jsonc, "not_found_handling"), so that is what the browser is given here.
 */
export async function compare(page: Page, path: string): Promise<Compared> {
  const built = builtFile(path);
  const missing = unknownPath(path);
  // Nor does the 404 of an unknown address itself say anything about the page.
  const watching = watch(page, (url) => notServedHere(url) || (missing && new URL(url).pathname === path));
  if (missing) await page.route(`**${path}`, (route) => route.fulfill({ status: 404, contentType: 'text/html; charset=utf-8', body: built }));
  try {
    await page.goto(path);
    await page.locator('main .prerendered').waitFor({ state: 'detached', timeout: 20_000 });
    await settled(page);
    const both = await page.evaluate(readBoth, { built, live: Object.keys(LIVE), afterRun: AFTER_A_RUN });
    return { path, ...both, errors: watching.stop() };
  } finally {
    watching.stop();
    if (missing) await page.unroute(`**${path}`);
  }
}

/** Where the link to a page is followed from: a page with no tool on it, so nothing of its own is left running. */
const FROM = ['/agents', '/your-data'];

/**
 * Open another page of the site, follow a link from it to `path` (the site then changes the page without loading
 * a new one, and draws it from the catalogue), wait until it has come to rest, and read it against the file built
 * for `path`, less what only a built page carries (ONLY_AS_BUILT).
 */
export async function compareLinked(page: Page, path: string): Promise<Compared> {
  const built = builtFile(path);
  const watching = watch(page, notServedHere);
  try {
    await page.goto(FROM.find((from) => from !== path)!);
    await page.locator('main .prerendered').waitFor({ state: 'detached', timeout: 20_000 });
    await page.evaluate((to) => {
      // The page being left is marked, so that its going can be waited for.
      for (const child of document.querySelector('main')!.children) child.setAttribute('data-left', '');
      const link = Object.assign(document.createElement('a'), { href: to, textContent: to });
      document.body.append(link);
      link.click();
      link.remove();
    }, path);
    // The page left is gone, and so is the line shown while the next one's code is on its way.
    await page.waitForFunction((to) => {
      const main = document.querySelector('main')!;
      if (location.pathname !== to || main.querySelector(':scope > [data-left]')) return false;
      const only = main.children.length === 1 ? main.firstElementChild! : null;
      return !(only?.matches('p.note') && /^Loading/.test(only.textContent ?? ''));
    }, path, { timeout: 20_000 });
    await settled(page);
    const both = await page.evaluate(readBoth, { built, live: Object.keys(LIVE), afterRun: AFTER_A_RUN, apart: Object.keys(ONLY_AS_BUILT) });
    return { path, linked: true, ...both, errors: watching.stop() };
  } finally {
    watching.stop();
  }
}

// ----- telling the two apart -----

/** What each list has that the other has not, counting repeats. */
function unmatched(a: string[], b: string[]): [onlyA: string[], onlyB: string[]] {
  const left = new Map<string, number>();
  for (const item of b) left.set(item, (left.get(item) ?? 0) + 1);
  const onlyA: string[] = [];
  for (const item of a) {
    const count = left.get(item) ?? 0;
    if (count > 0) left.set(item, count - 1);
    else onlyA.push(item);
  }
  const onlyB = [...left].flatMap(([item, count]) => Array.from({ length: count }, () => item));
  return [onlyA, onlyB];
}

const clip = (text: string, limit = 220): string => (text.length > limit ? `${text.slice(0, limit)}…` : text);

/** Every difference between the two renderings of one page. An empty list means they say the same thing. */
export function gapsOf(result: Compared): Gap[] {
  const gaps: Gap[] = [];
  const gap = (kind: string, detail: string) => gaps.push({ path: result.path, kind, detail: `${result.linked ? 'reached by a link: ' : ''}${detail}` });
  const { before, after } = result;
  if (!before.main) gap('no pre-built content', 'the file has no <div class="prerendered"> in <main>');
  if (!after.main) gap('no drawn content', 'the browser left <main> empty');
  for (const [part, built, drawn] of [['main', before.main, after.main], ['frame', before.frame, after.frame]] as const) {
    if (!built || !drawn) continue;
    const where = part === 'main' ? '' : ' (frame)';
    let textDiffers = false;
    for (const [what, a, b] of [['heading', built.headings, drawn.headings], ['link', built.links, drawn.links], ['text', built.blocks, drawn.blocks]] as const) {
      const [onlyBuilt, onlyDrawn] = unmatched(a, b);
      for (const item of onlyBuilt) gap(`${what} only in the pre-built page${where}`, clip(item));
      for (const item of onlyDrawn) gap(`${what} only in the browser${where}`, clip(item));
      let moved = false;
      if (onlyBuilt.length === 0 && onlyDrawn.length === 0 && a.join('\n') !== b.join('\n')) {
        const at = a.findIndex((item, index) => item !== b[index]);
        gap(`${what}s in a different order${where}`, clip(`from no. ${at + 1}: pre-built "${a[at]}", browser "${b[at]}"`));
        moved = true;
      }
      if (what === 'text' && (onlyBuilt.length > 0 || onlyDrawn.length > 0 || moved)) textDiffers = true;
    }
    // The blocks can agree while the text between them does not (a space that keeps two names apart).
    if (built.text !== drawn.text && !textDiffers) {
      let at = 0;
      while (at < built.text.length && built.text[at] === drawn.text[at]) at += 1;
      gap(`text spaced or joined differently${where}`, clip(`at ${at}: pre-built "…${built.text.slice(Math.max(0, at - 30), at + 50)}", browser "…${drawn.text.slice(Math.max(0, at - 30), at + 50)}"`));
    }
  }
  for (const key of ['title', 'description', 'canonical'] as const) {
    if (before.head[key] !== after.head[key]) gap(`${key} changes when scripts run`, clip(`pre-built "${before.head[key]}", browser "${after.head[key]}"`));
  }
  for (const [when, head] of [['before', before.head], ['after', after.head]] as const) {
    if (head.h1s - head.liveH1s !== 1) gap(`not exactly one <h1> ${when} scripts`, String(head.h1s - head.liveH1s));
    if (head.liveH1s > 0) gap(`a second <h1> inside a live part ${when} scripts`, `${head.liveH1s} more, in the document an app or tool is showing`);
  }
  for (const error of result.errors) gap('console or page error', clip(error, 400));
  return gaps;
}

// ----- which pages -----

/** What a visitor gives a tool: text to type, one file, several files, or nothing (it runs as it opens). */
export type InputKind = 'text' | 'file' | 'files' | 'none';
const INPUT_KINDS: InputKind[] = ['text', 'file', 'files', 'none'];

export function inputKind(tool: Tool): InputKind {
  const shown = Object.values(tool.params).filter((param) => !param.agentOnly && !param.online);
  if (shown.some((param) => param.type === 'file' && param.multiple)) return 'files';
  if (shown.some((param) => param.type === 'file')) return 'file';
  return shown.some((param) => param.required) ? 'text' : 'none';
}

const toolById = new Map(tools.map((tool) => [tool.id, tool]));
/** Which file of src/tools/ each tool is in (the website loads one at a time), from the index the catalog writes. */
const groupOf = new Map((JSON.parse(readFileSync(new URL('../../web/src/generated/tools-index.json', import.meta.url), 'utf8')) as { id: string; group: string }[]).map((entry) => [entry.id, entry.group]));

/** `count` items spread evenly over a list, the first always among them. */
function spread<T>(list: T[], count: number): T[] {
  if (list.length <= count) return [...list];
  return Array.from({ length: count }, (_, index) => list[Math.floor((index * list.length) / count)]!);
}

/**
 * `count` tools of a section, taking each kind of input in turn and, within a kind, a tool from a file of
 * src/tools/ and with an engine not picked yet, from the middle of what is left: the first tools of a section
 * are its best known, and a page nobody looks at is where a gap would sit. `firstKind` says which kind of input
 * the first pick has, so that one tool from each section still covers every kind.
 */
export function toolsOf(slug: string, count: number, firstKind = 0): Tool[] {
  const section = SECTIONS.find((each) => each.slug === slug)!;
  const all = section.groups.flatMap((group) => group.items).map((item) => toolById.get(item.id)).filter((tool): tool is Tool => Boolean(tool));
  const picked: Tool[] = [];
  const engines = new Set<string>();
  const files = new Set<string>();
  for (let turn = 0; picked.length < Math.min(count, all.length); turn += 1) {
    const left = all.filter((tool) => !picked.includes(tool));
    const kind = INPUT_KINDS[(turn + firstKind) % INPUT_KINDS.length]!;
    const ofKind = left.filter((tool) => inputKind(tool) === kind);
    if (ofKind.length === 0 && turn < count * INPUT_KINDS.length) continue;
    const pool = ofKind.length ? ofKind : left;
    const fresh = pool.filter((tool) => !files.has(groupOf.get(tool.id) ?? '') && !engines.has(tool.engine.id));
    const newEngine = pool.filter((tool) => !engines.has(tool.engine.id));
    const from = fresh.length ? fresh : newEngine.length ? newEngine : pool;
    const tool = from[Math.floor(from.length / 2)]!;
    picked.push(tool);
    engines.add(tool.engine.id);
    files.add(groupOf.get(tool.id) ?? '');
  }
  return picked;
}

/**
 * Tools and apps whose page carries a licence or credit note (web/src/notices.ts decides which): for each set of
 * notes a page can carry, the first tools that carry it, so every kind of note is looked at on a page of its own.
 */
export function withNotes(each: number): { tools: string[]; apps: string[] } {
  const ffmpeg = { version: '0', source: 'https://example.invalid/ffmpeg', core: '0', coreSource: 'https://example.invalid/core' };
  const byNotes = new Map<string, string[]>();
  for (const tool of tools) {
    const notes = toolNoticesHtml(tool, ffmpeg);
    if (notes) byNotes.set(notes, [...(byNotes.get(notes) ?? []), tool.id]);
  }
  return { tools: [...byNotes.values()].flatMap((ids) => ids.slice(0, each)), apps: appsWithNotices() };
}

/**
 * Gaps the comparison finds that are known and not closed, each with the reason. scripts/parity.ts lists them
 * apart and does not fail on them; test/browser/parity.spec.ts holds the list to exactly these.
 */
export const KNOWN_GAPS: { path: string; kind: string; why: string }[] = [
  { path: '/latex-editor', kind: 'a second <h1> inside a live part after scripts', why: 'the preview shows the sample document, whose \\title is an <h1> (web/src/apps/latex.ts); test/browser/apps.spec.ts reads it as one' },
  { path: '/markdown-slides', kind: 'a second <h1> inside a live part after scripts', why: 'the preview shows the sample deck, whose first slide starts with "# " (web/src/apps/present.ts); test/browser/apps.spec.ts reads it as a level-1 heading' },
];
export const isKnown = (gap: Gap): boolean => KNOWN_GAPS.some((known) => known.path === gap.path && known.kind === gap.kind);

const toolIds = new Set(tools.map((tool) => tool.id));
/** Every browser app: what the sections list that is not a tool. */
export const appIds = (): string[] => SECTIONS.flatMap((section) => section.groups.flatMap((group) => group.items.map((item) => item.id))).filter((id) => !toolIds.has(id));

export interface Sample { tools: string[]; apps: string[]; presets: string[]; otherNames: string[]; hubs: string[]; others: string[] }

/** An address nobody will ever make a page for. */
export const NO_SUCH_PAGE = '/no-such-page-here';

/**
 * The pages to compare. The wide sample: 8 tools from each section over the four kinds of input, every tool and
 * app with a licence note, 20 apps and more, 20 preset pages, 10 pages under another name (those that point search
 * engines at their tool among them), every section page, the home page, For agents, Your data, Recent, Favourites
 * and an unknown address.
 * The small one, for the test suite, is about 30 pages chosen the same way.
 */
export function samplePages(size: 'wide' | 'small'): Sample {
  const wide = size === 'wide';
  const known = (ids: string[], what: string) => ids.map((id) => { if (!toolIds.has(id) && !appIds().includes(id) && !aliases.some((alias) => alias.id === id)) throw new Error(`parity sample: no ${what} "${id}"`); return id; });
  const unique = (ids: string[]) => [...new Set(ids)];
  const presets = aliases.filter((alias) => alias.preset);
  const names = aliases.filter((alias) => !alias.preset);
  const nameOf = (id: string) => toolById.get(id)?.name;
  // A page under another name with its tool's own name and nothing preset points search engines at the tool.
  const repeats = names.filter((alias) => !alias.app && alias.name === nameOf(alias.target));
  const appNames = names.filter((alias) => alias.app);
  const appPresets = presets.filter((alias) => alias.app);
  return {
    tools: unique([
      ...SECTIONS.flatMap((section, index) => toolsOf(section.slug, wide ? 8 : 1, index).map((tool) => tool.id)),
      ...(wide ? withNotes(2).tools : known(['audio-converter', 'document-converter', 'ip-geolocation-offline', 'change-background'], 'tool')),
    ]),
    // The apps with a note; the two that preview a document with a heading of its own and the one that counts down
    // as it opens (each once drew a head or a heading the pre-built page had not); the map viewer; then a spread.
    apps: unique([...known(wide ? [...withNotes(1).apps, 'latex-editor', 'markdown-slides', 'event-countdown', 'gpx-viewer', 'metronome'] : ['model-viewer-3d', 'remove-object', 'event-countdown'], 'app'), ...spread(appIds(), wide ? 16 : 1)]),
    presets: unique([...spread(presets, wide ? 20 : 2), ...spread(appPresets, wide ? 2 : 1)].map((alias) => alias.id)),
    otherNames: unique([...repeats.slice(0, wide ? 4 : 1), ...spread(appNames, wide ? 2 : 1), ...spread(names, wide ? 6 : 1)].map((alias) => alias.id)),
    hubs: (wide ? SECTIONS : spread(SECTIONS, 2)).map((section) => section.slug),
    // The home page, For agents, Your data, the two lists a browser keeps, and an address the site does not have.
    others: ['', 'agents', 'your-data', 'recent', 'favourites', NO_SUCH_PAGE.slice(1)],
  };
}

export const pathsOf = (sample: Sample): string[] => [...sample.tools, ...sample.apps, ...sample.presets, ...sample.otherNames, ...sample.hubs, ...sample.others].map((id) => `/${id}`);
